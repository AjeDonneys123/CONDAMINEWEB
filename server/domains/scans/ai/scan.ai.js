// @signatures: getImageData, streamToBuffer
const AIEngine = require('../../../core/ai.engine');
const OCREngine = require('../../../core/ocr.engine'); 
const StructureDrive = require('../../structure/experts/structure.drive');
const ProfDrive = require('../../../prof/core/drive.prof');
const { preprocessForScan, splitIntoZones } = require('./image.preprocess');
let sharpLib = null;
try {
    sharpLib = require('sharp');
} catch (_) {
    sharpLib = null;
}

const prepareVisionJpegB64 = async (base64Image = '', { rotateClassroomLandscape = false, maxSide = 1600 } = {}) => {
    const raw = String(base64Image || '').trim();
    if (!raw || !sharpLib) return raw;
    try {
        const buf = Buffer.from(raw, 'base64');
        const meta = await sharpLib(buf, { failOnError: false }).metadata();
        let pipeline = sharpLib(buf, { failOnError: false }).rotate();
        if (rotateClassroomLandscape && Number(meta?.width || 0) > Number(meta?.height || 0)) {
            pipeline = sharpLib(buf, { failOnError: false }).rotate(-90);
        }
        const out = await pipeline
            .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 88, mozjpeg: true })
            .toBuffer();
        return out.toString('base64');
    } catch (_) {
        return raw;
    }
};

const streamToBuffer = async (stream, timeoutMs = 25000) => {
    const chunks = [];
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try { stream.destroy?.(); } catch (_) {}
            reject(new Error(`Timeout lecture image Drive (${Math.round(timeoutMs / 1000)}s)`));
        }, timeoutMs);
        stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        stream.on('error', (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
        });
        stream.on('end', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(Buffer.concat(chunks));
        });
    });
};

const escapeHtml = (s = '') => String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const ensureRedMarkup = (transcription = '', mistakes = []) => {
    const text = String(transcription || '');
    if (text.includes('ai-red-mark')) return text;
    if (!Array.isArray(mistakes) || mistakes.length === 0) return text;
    const fixes = mistakes
        .filter(m => m && (m.wrong || m.correct))
        .slice(0, 8)
        .map(m => {
            const wrong = escapeHtml(String(m.wrong || '').trim() || '...');
            const correct = escapeHtml(String(m.correct || '').trim() || '...');
            return `<span class="ai-red-mark">${wrong} → ${correct}</span>`;
        });
    if (fixes.length === 0) return text;
    return `${text}\n\n${fixes.join(' ')}`;
};

const stripHtml = (html = '') => String(html || '').replace(/<[^>]*>/g, ' ');
const normalizeTxt = (s = '') => String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const tokenize = (s = '') => normalizeTxt(s).split(' ').filter(Boolean);
const weirdTokenRatio = (text = '') => {
    const tokens = tokenize(text);
    if (!tokens.length) return 1;
    let weird = 0;
    tokens.forEach((t) => {
        if (t.length <= 3) return;
        const vowels = (t.match(/[aeiouy]/g) || []).length;
        const hasLongConsonantRun = /[bcdfghjklmnpqrstvwxz]{5,}/.test(t);
        if (vowels === 0 || hasLongConsonantRun) weird += 1;
    });
    return weird / tokens.length;
};
const confidenceLabel = (confidence) => {
    const n = Number(confidence);
    if (!Number.isFinite(n)) return 'unknown';
    if (n >= 0.8) return 'high';
    if (n >= 0.55) return 'medium';
    return 'low';
};

const buildQualityFlags = ({ substitutionRatio, ocrConfidence, literalText }) => {
    const flags = [];
    if (Number.isFinite(substitutionRatio) && substitutionRatio > 0.2) flags.push('HIGH_SUBSTITUTION');
    if (Number.isFinite(ocrConfidence) && ocrConfidence < 0.55) flags.push('LOW_CONFIDENCE_OCR');
    const ilCount = (String(literalText || '').match(/\[illisible\]/gi) || []).length;
    if (ilCount >= 3) flags.push('HEAVY_ILLEGIBLE');
    return flags;
};

const computeSubstitutionRatio = (literalTranscription = '', correctedTranscription = '', spellingMistakes = []) => {
    const literal = tokenize(literalTranscription);
    const corrected = tokenize(stripHtml(correctedTranscription));
    if (!literal.length || !corrected.length) return 0;

    const literalSet = new Set(literal);
    const tolerated = new Set();
    (Array.isArray(spellingMistakes) ? spellingMistakes : []).forEach((m) => {
        const w = tokenize(m?.wrong || '');
        const c = tokenize(m?.correct || '');
        w.forEach(t => tolerated.add(t));
        c.forEach(t => tolerated.add(t));
    });

    let suspicious = 0;
    corrected.forEach((tok) => {
        if (tok.length < 4) return;
        if (!literalSet.has(tok) && !tolerated.has(tok)) suspicious += 1;
    });
    return suspicious / corrected.length;
};
const tokenCount = (s = '') => tokenize(s).length;

const defaultInstructions = `Comprendre le sens réel écrit par l'élève.
Ne pas corriger l'orthographe pour l'instant.
Rester proche des mots visibles de la copie.`;

const clampNum = (n, min, max, fallback) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return fallback;
    return Math.max(min, Math.min(max, v));
};

const cleanModelText = (raw = '') => {
    const txt = String(raw || '').trim();
    if (!txt) return '';
    return txt
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();
};

const toVariant = (label, text) => ({ label, text: String(text || '').trim() });

const parseOrFirstObject = (raw = '') => {
    const parsedRaw = AIEngine.sanitizeJSON(raw);
    return Array.isArray(parsedRaw) ? (parsedRaw[0] || {}) : (parsedRaw || {});
};

const fallbackText = (raw = '', minLen = 20) => {
    const cleaned = cleanModelText(raw);
    return cleaned && cleaned.length >= minLen ? cleaned : '';
};

const normalizeMistakes = (mistakes = []) => (
    Array.isArray(mistakes)
        ? mistakes
            .filter((m) => m && (m.wrong || m.correct))
            .map((m) => ({
                wrong: String(m.wrong || '').trim(),
                correct: String(m.correct || '').trim(),
                context: String(m.context || '').trim()
            }))
        : []
);

const buildCanonicalVariants = ({ literal = '', orthography = '', feedback = '' }) => ({
    literal_final: toVariant('Transcription fidèle', literal),
    orthography_corrected: toVariant('Orthographe corrigée', orthography),
    content_feedback: toVariant('Feedback fond', feedback)
});

const ScanAI = {
    generateAnswerKey: async (subjectUrls = [], options = {}) => {
        const urls = (Array.isArray(subjectUrls) ? subjectUrls : []).map((u) => String(u || '').trim()).filter(Boolean);
        if (urls.length === 0) {
            throw new Error("Impossible de générer le corrigé sans image du sujet.");
        }
        const levelLabel = String(options?.levelLabel || '').trim() || 'Collège / Lycée';
        const className = String(options?.className || '').trim();
        const title = String(options?.title || '').trim();
        const instructions = String(options?.instructions || '').trim();
        const teacherId = String(options?.teacherId || '').trim();
        const isLycee = /^(?:2|2de|2nde|seconde|1|1re|1ere|premiere|t|term|terminale)/i.test(levelLabel)
            || /^(?:2|2de|2nde|1|1re|1ere|t|term)/i.test(className);

        const extractFileId = (url = '') => {
            const raw = String(url || '');
            const idx = raw.indexOf('/proxy/');
            if (idx === -1) return '';
            return raw.slice(idx + '/proxy/'.length).split('?')[0].split('#')[0].trim();
        };
        const getImageData = async (url) => {
            try {
                const fileId = extractFileId(url);
                if (!fileId) return null;
                let stream = null;
                try {
                    stream = await ProfDrive.getFileStream(fileId);
                } catch (_) {
                    stream = await StructureDrive.getFileStream(fileId);
                }
                const buffer = await streamToBuffer(stream, 25000);
                return buffer.toString('base64');
            } catch (e) {
                console.error('❌ [SCAN-AI][AnswerKey] Image load error:', e.message);
                return null;
            }
        };

        const rawList = await Promise.all(urls.slice(0, 4).map(getImageData));
        const visionList = await Promise.all(
            rawList.filter(Boolean).map((b64) => prepareVisionJpegB64(b64, { maxSide: 1600 }))
        );
        if (visionList.length === 0) {
            throw new Error("Impossible de charger les images du sujet depuis Drive.");
        }

        const systemPrompt = `Tu es un PROFESSEUR EXPERT francophone chargé de rédiger le CORRIGÉ OFFICIEL DE RÉFÉRENCE d'un devoir à partir des images du sujet.

NIVEAU SCOLAIRE VISÉ : ${levelLabel}${className ? ` (classe : ${className})` : ''}.
${isLycee
    ? "ATTENTES LYCÉE : réponses rédigées, argumentées, vocabulaire disciplinaire précis, analyse de documents rigoureuse, barème précis sur 20 et équivalence A+ / A / B / C."
    : "ATTENTES COLLÈGE : réponses claires, accessibles et adaptées à un élève de ce niveau (sans exigences universitaires ni hors programme), notions clés attendues, repères précis et barème clair A+ / A / B / C + note sur 20."}

MISSION :
Produis un CORRIGÉ DE RÉFÉRENCE structuré, lisible et directement utilisable par un correcteur IA (Albert ou ChatGPT) et par le professeur :
1) En-tête : titre du devoir, thème, niveau (${levelLabel}).
2) Pour CHAQUE question / exercice / partie visible sur le sujet (dans l'ordre exact) :
   - Numéro et intitulé résumé de la question
   - Réponse attendue rédigée au niveau ${levelLabel}
   - Mots-clés / idées indispensables pour avoir tous les points
   - Barème précis : nombre de points par élément attendu, possibilités de points partiels et total de la question
3) Synthèse des critères de notation globale (ce qui vaut A+ / 17-20, A / 14-16, B / 10-13, C / <10) et erreurs fréquentes à relever.
4) Vérifie que la somme du barème vaut exactement 20 points. Si le sujet contient déjà un barème, respecte-le et donne son équivalence sur 20.
5) Pour chaque question, ajoute une courte formulation de retour bienveillant : valoriser ce qui est acquis, puis indiquer simplement ce qui manque pour progresser.

RÈGLES STRICTES :
- Appuie-toi UNIQUEMENT sur ce qui est réellement visible sur les images du sujet. N'invente pas de questions absentes.
- Adapte impérativement la longueur, le vocabulaire et le niveau d'exigence à une classe de ${levelLabel}.
- Le barème doit être transparent, juste et tolérant envers les formulations équivalentes qui prouvent la compréhension.
- Ne sois jamais humiliant ni cassant : les remarques doivent être précises, encourageantes et directement utiles à l'élève.
- Rédige en français clair, structuré (titres, tirets, sans JSON).`;

        const userPrompt = [
            title ? `Titre du devoir : ${title}` : '',
            `Niveau scolaire : ${levelLabel}${className ? ` (${className})` : ''}`,
            instructions ? `Consignes / barème du professeur :\n${instructions}` : '',
            `Voici les ${visionList.length} image(s) du sujet. Lis attentivement chaque page et rédige le corrigé de référence adapté au niveau ${levelLabel}.`
        ].filter(Boolean).join('\n\n');

        const parts = [
            { text: userPrompt },
            ...visionList.map((b64) => ({ inlineData: { mimeType: 'image/jpeg', data: b64 } }))
        ];

        const raw = await AIEngine.ask(parts, systemPrompt, {
            provider: 'albert',
            teacherId,
            route: '/api/scans/answer-key',
            feature: 'scan_albert_answer_key',
            temperature: 0.2,
            maxOutputTokens: 2600,
            timeoutMs: 75000,
            throwOnError: true
        });
        const cleaned = cleanModelText(raw);
        if (!cleaned || cleaned === '[]' || cleaned.length < 30) {
            throw new Error("Albert n'a pas pu produire un corrigé exploitable à partir du sujet.");
        }
        return cleaned;
    },

    correctCopy: async (copyUrl, subjectUrls, instructions, studentList, options = {}) => {
        const provider = String(options?.provider || process.env.SCAN_AI_PROVIDER || 'albert').toLowerCase().trim();
        const scanAiV2Enabled = String(process.env.SCAN_AI_V2 || 'true').toLowerCase() !== 'false';
        const zoneSplitEnabled = String(process.env.SCAN_ZONE_SPLIT || 'false').toLowerCase() !== 'false';
        const envOcrMode = String(process.env.SCAN_OCR_MODE || '').trim().toLowerCase();
        const defaultOcrMode = envOcrMode || 'none';
        const ocrMode = String(options.ocrMode || defaultOcrMode).toLowerCase(); // none | light | full
        const useOcrHints = ocrMode !== 'none';
        const zoneCount = clampNum(options.zoneCount, 3, 8, 6);
        const upscale = clampNum(options.upscale, 1, 2.3, 2.1);
        const seedTranscription = String(options.seedTranscription || '').trim();
        const threeTabPipelineEnabled = String(process.env.SCAN_THREE_TAB_PIPELINE || 'true').toLowerCase() !== 'false';
        const teacherId = String(options?.teacherId || '').trim();
        const studentNameHint = String(options?.studentNameHint || '').trim();
        const isClassroomScan = options?.isClassroomScan === true;
        const answerKey = String(options?.answerKey || '').trim();
        const levelLabel = String(options?.levelLabel || '').trim();
        console.log(`👁️ [SCAN-AI] Correction provider=${provider} V2=${scanAiV2Enabled ? 'ON' : 'OFF'} level=${levelLabel || 'auto'} hasAnswerKey=${Boolean(answerKey)}...`);

        const rosterText = studentList.map(s => `${s.firstName} ${s.lastName}`).join(', ');

        const extractFileId = (url = '') => {
            const raw = String(url || '');
            const idx = raw.indexOf('/proxy/');
            if (idx === -1) return '';
            return raw.slice(idx + '/proxy/'.length).split('?')[0].split('#')[0].trim();
        };

        const getImageData = async (url) => {
            try {
                const fileId = extractFileId(url);
                if (!fileId) return null;
                let stream = null;
                try {
                    stream = await ProfDrive.getFileStream(fileId);
                } catch (_) {
                    stream = await StructureDrive.getFileStream(fileId);
                }
                const buffer = await streamToBuffer(stream, 25000);
                return buffer.toString('base64');
            } catch (e) {
                console.error('❌ [SCAN-AI] Image load error:', e.message);
                return null;
            }
        };

        const pageUrlsList = (Array.isArray(options?.pageUrls) && options.pageUrls.length > 0)
            ? options.pageUrls.map((u) => String(u || '').trim()).filter(Boolean)
            : (Array.isArray(copyUrl) ? copyUrl : [copyUrl]).map((u) => String(u || '').trim()).filter(Boolean);
        const rawCopyB64List = (await Promise.all(pageUrlsList.slice(0, 6).map(getImageData))).filter(Boolean);
        const copyB64 = rawCopyB64List[0] || null;
        if (!copyB64) return { studentName: studentNameHint || "Erreur", grade: "?", appreciation: "Image non chargée", source: provider };

        if (provider === 'albert') {
            try {
                const uprightCopyB64List = await Promise.all(
                    rawCopyB64List.map((b64) => prepareVisionJpegB64(b64, {
                        rotateClassroomLandscape: isClassroomScan,
                        maxSide: 1600
                    }))
                );
                const rawSubjectB64List = await Promise.all((subjectUrls || []).slice(0, 2).map(getImageData));
                const subjectVisionB64List = await Promise.all(
                    rawSubjectB64List.filter(Boolean).map((b64) => prepareVisionJpegB64(b64, { maxSide: 1400 }))
                );
                const pageCount = uprightCopyB64List.length;
                const albertSystem = `Tu es un PROFESSEUR CORRECTEUR francophone rigoureux (Albert).
MISSION : lire attentivement la copie manuscrite d'un élève (${pageCount > 1 ? `composée de ${pageCount} PAGES successives appartenant AU MÊME DEVOIR` : '1 page'}) ainsi que le sujet joint, transcrire fidèlement TOUT ce qu'il a écrit${pageCount > 1 ? ' sur l\'ensemble des pages (Page 1 à Page ' + pageCount + ')' : ''}, relever ses fautes d'orthographe/syntaxe, puis évaluer et noter sa copie COMPLÈTE STRICTEMENT par rapport au CORRIGÉ DE RÉFÉRENCE${levelLabel ? ` (adapté au niveau ${levelLabel})` : ''} et aux consignes du professeur.

RÈGLES STRICTES :
1) Priorité absolue à ce qui est réellement écrit sur les images de la copie. N'invente jamais de texte absent.${pageCount > 1 ? `\n1bis) COPIE MULTI-PAGES : les ${pageCount} dernières images sont les pages 1 à ${pageCount} du MÊME devoir d'un seul élève. Combine-les en une seule transcription complète (indique "--- Page 1 ---", "--- Page 2 ---", etc.) et évalue le devoir DANS SON ENSEMBLE sans jamais dire qu'il est incomplet si une partie est sur une autre page.` : ''}
2) Évalue chaque réponse de l'élève EN LA COMPARANT EXPLICITEMENT AU CORRIGÉ DE RÉFÉRENCE${levelLabel ? ` pour le niveau ${levelLabel}` : ''} : relève ce qui est juste, ce qui manque par rapport au corrigé, et les erreurs.
3) "literalTranscription" = transcription fidèle ligne par ligne de TOUTE la copie, sans corriger l'orthographe. Si un mot est incertain : [mot?]. Si illisible : [illisible]. Interdiction de résumer.
4) "orthographyCorrected" = même texte complet avec seulement l'orthographe et la grammaire corrigées (ne pas réécrire les idées).
5) "spellingMistakes" = liste des principales fautes relevées : [{"wrong":"...","correct":"...","context":"..."}].
6) "questionFeedback" = remarques précises et actionnables par question / partie, directement appuyées sur le corrigé de référence.
7) "appreciation" = appréciation globale claire, bienveillante et exploitable pour l'élève et le professeur, cohérente avec le niveau${levelLabel ? ` (${levelLabel})` : ''}.
8) "grade" = une seule note lettre parmi : "A+", "A", "B", "C", cohérente avec le barème du corrigé.
9) "score20" = note sur 20 cohérente avec le barème du corrigé (nombre entre 0 et 20).
10) "studentName" = nom de l'élève lu sur la copie (ou l'indice élève fourni) parmi la liste de la classe si disponible.

Réponds UNIQUEMENT avec un objet JSON strict valide (sans texte avant ni après) :
{
  "studentName": "Prénom Nom",
  "grade": "A+|A|B|C",
  "score20": 14,
  "confidence": 0.85,
  "appreciation": "Appréciation globale concise",
  "literalTranscription": "Transcription fidèle complète ligne par ligne",
  "orthographyCorrected": "Texte complet avec orthographe corrigée",
  "spellingMistakes": [{"wrong": "mot faux", "correct": "mot juste", "context": "extrait"}],
  "questionFeedback": ["Q1 : ...", "Q2 : ..."]
}`;
                const promptLines = [
                    levelLabel ? `NIVEAU DE LA CLASSE : ${levelLabel}` : '',
                    answerKey ? `CORRIGÉ DE RÉFÉRENCE OBLIGATOIRE (base stricte de la correction et de la notation) :\n${answerKey}` : '',
                    `Consignes du professeur :\n${String(instructions || defaultInstructions).trim()}`,
                    studentNameHint ? `Indice élève (scanner de classe) : ${studentNameHint}` : '',
                    rosterText ? `Liste des élèves de la classe : [${rosterText}]` : '',
                    subjectVisionB64List.length > 0
                        ? `Les ${subjectVisionB64List.length} première(s) image(s) correspondent au sujet / barème. ${pageCount > 1 ? `Les ${pageCount} DERNIÈRES images sont les ${pageCount} pages successives de la MÊME copie d'élève à corriger ensemble.` : "La DERNIÈRE image est la copie de l'élève à corriger."}`
                        : (pageCount > 1
                            ? `Les ${pageCount} images jointes sont les ${pageCount} pages successives de la MÊME copie d'élève à corriger ensemble.`
                            : `L'image jointe est la copie de l'élève à corriger.`)
                ].filter(Boolean).join('\n\n');

                const albertParts = [
                    { text: promptLines },
                    ...subjectVisionB64List.map((b64) => ({ inlineData: { mimeType: 'image/jpeg', data: b64 } })),
                    ...uprightCopyB64List.map((b64) => ({ inlineData: { mimeType: 'image/jpeg', data: b64 } }))
                ];

                let raw = await AIEngine.ask(albertParts, albertSystem, {
                    provider: 'albert',
                    teacherId,
                    route: '/api/scans/correct',
                    feature: 'scan_albert_vision',
                    responseMimeType: 'application/json',
                    temperature: 0.15,
                    maxOutputTokens: 2400,
                    timeoutMs: 65000,
                    throwOnError: true
                });
                let parsed = parseOrFirstObject(raw);
                if (!parsed || (!parsed.literaltranscription && !parsed.orthographycorrected && !parsed.appreciation)) {
                    raw = await AIEngine.ask(albertParts, albertSystem, {
                        provider: 'albert',
                        teacherId,
                        route: '/api/scans/correct',
                        feature: 'scan_albert_vision_retry',
                        temperature: 0.1,
                        maxOutputTokens: 2400,
                        timeoutMs: 65000,
                        throwOnError: true
                    });
                    parsed = parseOrFirstObject(raw);
                }

                if (!parsed || (!parsed.literaltranscription && !parsed.orthographycorrected && !parsed.appreciation && raw === '[]')) {
                    throw new Error('Albert Vision n’a renvoyé aucune réponse exploitable.');
                }

                const studentName = String(parsed.studentname || studentNameHint || '').trim() || 'Inconnu';
                let literalTranscription = String(parsed.literaltranscription || parsed.literal_transcription || '').trim();
                let orthographyCorrected = String(parsed.orthographycorrected || parsed.orthography_corrected || parsed.transcription || '').trim();
                if (!literalTranscription) literalTranscription = orthographyCorrected || fallbackText(raw) || '[illisible]';
                if (!orthographyCorrected) orthographyCorrected = literalTranscription;
                const spellingMistakes = normalizeMistakes(parsed.spellingmistakes || parsed.spelling_mistakes || parsed.mistakes);
                const questionFeedback = Array.isArray(parsed.questionfeedback || parsed.question_feedback)
                    ? (parsed.questionfeedback || parsed.question_feedback).map((v) => String(v || '').trim()).filter(Boolean)
                    : [];
                const appreciation = String(parsed.appreciation || '').trim() || 'Pas d’avis.';
                const gradeRaw = String(parsed.grade || 'B').trim().toUpperCase();
                const grade = ['A+', 'A', 'B', 'C'].includes(gradeRaw) ? gradeRaw : 'B';
                const score20 = Number.isFinite(Number(parsed.score20)) ? Number(parsed.score20) : null;
                const confidence = Number.isFinite(Number(parsed.confidence)) ? Number(parsed.confidence) : null;

                const substitutionRatio = computeSubstitutionRatio(literalTranscription, orthographyCorrected, spellingMistakes);
                const qualityFlags = ['ALBERT_VISION', ...buildQualityFlags({
                    substitutionRatio,
                    ocrConfidence: Number(confidence),
                    literalText: literalTranscription
                })];
                const feedbackText = questionFeedback.length
                    ? questionFeedback.map((fb, idx) => `Q${idx + 1}. ${fb}`).join('\n')
                    : appreciation;

                return {
                    source: 'albert',
                    studentName,
                    grade,
                    score20,
                    appreciation,
                    transcription: orthographyCorrected,
                    literalTranscription,
                    spellingMistakes,
                    questionFeedback,
                    transcriptionVariants: buildCanonicalVariants({
                        literal: literalTranscription,
                        orthography: orthographyCorrected,
                        feedback: feedbackText
                    }),
                    qualityFlags,
                    ocrConfidence: confidence
                };
            } catch (albertErr) {
                console.error('❌ [SCAN-AI][Albert] failure:', albertErr.message);
                return {
                    source: 'albert',
                    studentName: studentNameHint || 'Erreur',
                    grade: '?',
                    score20: null,
                    appreciation: `Échec analyse Albert : ${albertErr.message}`,
                    transcription: 'Impossible de générer la correction Albert.',
                    literalTranscription: '',
                    spellingMistakes: [],
                    questionFeedback: [],
                    qualityFlags: ['ALBERT_ERROR'],
                    ocrConfidence: null
                };
            }
        }

        const preprocess = scanAiV2Enabled
            ? await preprocessForScan(copyB64, { upscale })
            : { preprocessedB64: copyB64, meta: { original: {}, preprocessed: {}, ms: 0 }, usedSharp: false };

        const targetForOCR = preprocess?.preprocessedB64 || copyB64;
        const ocrResult = useOcrHints
            ? await OCREngine.extractText(targetForOCR)
            : { success: false, text: '', filteredText: '', confidence: null, wordsCount: 0 };
        const ocrBaseText = String(ocrResult?.filteredText || ocrResult?.text || '').trim();
        const zones = (scanAiV2Enabled && zoneSplitEnabled)
            ? await splitIntoZones(targetForOCR, { zoneCount })
            : [];
        const zoneOcrResults = await Promise.all(
            zones.map(async (z) => {
                if (!useOcrHints) return '';
                const zOcr = await OCREngine.extractText(z.b64);
                return String(zOcr?.filteredText || zOcr?.text || '').trim();
            })
        );
        const zoneTexts = zoneOcrResults.filter(Boolean);
        const zoneLiteralSeed = zoneTexts.join('\n').trim();
        const zoneImageParts = zones
            .filter(z => z?.b64)
            .slice(0, 4)
            .map((z) => ({ inlineData: { mimeType: "image/jpeg", data: z.b64 } }));
        const subjectB64List = await Promise.all((subjectUrls || []).slice(0, 2).map(getImageData));
        const subjectImageParts = subjectB64List
            .filter(Boolean)
            .map((b64) => ({ inlineData: { mimeType: "image/jpeg", data: b64 } }));
        const imagePartsPrimary = [
            { inlineData: { mimeType: "image/jpeg", data: copyB64 } },
            ...(targetForOCR !== copyB64 ? [{ inlineData: { mimeType: "image/jpeg", data: targetForOCR } }] : []),
            ...zoneImageParts
        ];

        const runLegacy = async () => {
            const legacySystem = `Tu es un PROFESSEUR CORRECTEUR francophone.
Mission: corriger la copie en gardant le sens.
Règles:
1) corrections visibles avec <span class="ai-red-mark">...</span>
2) pas d'invention
3) réponse JSON strict:
{
  "studentName":"Nom",
  "grade":"A+, A, B ou C",
  "score20":0,
  "appreciation":"...",
  "transcription":"...",
  "spellingMistakes":[{"wrong":"...","correct":"..."}],
  "questionFeedback":[]
}`;
            const legacyParts = [
                { text: `Consignes prof: "${String(instructions || '').trim()}"` },
                { text: `OCR filtré prioritaire: "${ocrResult.success ? ocrBaseText : 'Non disponible'}"` },
                { text: `OCR complet (secours): "${ocrResult.success ? ocrResult.text : 'Non disponible'}"` },
                ...subjectImageParts,
                { inlineData: { mimeType: "image/jpeg", data: copyB64 } }
            ];
            const legacyRaw = await AIEngine.ask(legacyParts, legacySystem, {
                teacherId,
                route: '/api/scans/correct',
                feature: 'scan_legacy_correction'
            });
            const legacyParsedRaw = AIEngine.sanitizeJSON(legacyRaw);
            const legacyParsed = Array.isArray(legacyParsedRaw) ? (legacyParsedRaw[0] || {}) : (legacyParsedRaw || {});
            const normalizedMistakes = Array.isArray(legacyParsed.spellingMistakes)
                ? legacyParsed.spellingMistakes
                    .filter(m => m && (m.wrong || m.correct))
                    .map(m => ({ wrong: String(m.wrong || '').trim(), correct: String(m.correct || '').trim() }))
                : [];
            return {
                studentName: legacyParsed.studentName || "Inconnu",
                grade: legacyParsed.grade || "B",
                score20: Number.isFinite(Number(legacyParsed.score20)) ? Number(legacyParsed.score20) : null,
                appreciation: legacyParsed.appreciation || "Pas d'avis.",
                transcription: ensureRedMarkup(String(legacyParsed.transcription || "..."), normalizedMistakes),
                literalTranscription: ocrBaseText,
                spellingMistakes: normalizedMistakes,
                questionFeedback: Array.isArray(legacyParsed.questionFeedback) ? legacyParsed.questionFeedback : [],
                transcriptionVariants: buildCanonicalVariants({
                    literal: String(legacyParsed.transcription || ocrBaseText || "..."),
                    orthography: String(legacyParsed.transcription || "..."),
                    feedback: String(legacyParsed.appreciation || "Pas d'avis.")
                }),
                qualityFlags: [],
                ocrConfidence: Number.isFinite(Number(ocrResult.confidence)) ? Number(ocrResult.confidence) : null
            };
        };

        try {
            if (!scanAiV2Enabled || !threeTabPipelineEnabled) return await runLegacy();

            // PASS A - Transcription fidèle
            const passASystem = `Tu es un transcripteur de copies manuscrites françaises.
MISSION: produire une transcription fidèle (pas de correction orthographique).
RÈGLES:
1) Priorité absolue à l'image.
2) OCR seulement comme indice secondaire.
3) Pas de reformulation créative, pas de synonymes.
4) Si mot incertain: [mot?], si illisible: [illisible].
5) Déduis le nom parmi: [${rosterText}].
Réponds en JSON strict:
{
  "studentName":"Nom",
  "literalTranscription":"...",
  "confidence":0.0,
  "uncertainTokens":["..."],
  "illegibleSpans":["..."]
}`;
            const passAParts = [
                { text: `Consignes prof: "${String(instructions || defaultInstructions).trim()}"` },
                ...(seedTranscription ? [{ text: `Candidat base (optionnel): "${seedTranscription}"` }] : []),
                ...(useOcrHints ? [
                    { text: `OCR filtré (indice): "${ocrResult.success ? ocrBaseText : 'Non disponible'}"` },
                    { text: `OCR zones (indice):\n${zoneLiteralSeed || 'non disponible'}` }
                ] : []),
                ...subjectImageParts,
                ...imagePartsPrimary
            ];
            const passARaw = await AIEngine.ask(passAParts, passASystem, {
                teacherId,
                route: '/api/scans/correct',
                feature: 'scan_pass_a'
            });
            const passAParsed = parseOrFirstObject(passARaw);
            const passAConfidence = Number.isFinite(Number(passAParsed.confidence)) ? Number(passAParsed.confidence) : null;
            let literalTranscription = String(passAParsed.literalTranscription || '').trim();
            if (!literalTranscription) literalTranscription = fallbackText(passARaw);
            if (!literalTranscription) literalTranscription = String(seedTranscription || zoneLiteralSeed || ocrBaseText || '').trim();
            if (!literalTranscription) literalTranscription = '[illisible]';
            const uncertainTokens = Array.isArray(passAParsed.uncertainTokens) ? passAParsed.uncertainTokens.map((v) => String(v || '').trim()).filter(Boolean) : [];
            const illegibleSpans = Array.isArray(passAParsed.illegibleSpans) ? passAParsed.illegibleSpans.map((v) => String(v || '').trim()).filter(Boolean) : [];
            const studentName = String(passAParsed.studentName || '').trim() || 'Inconnu';

            // PASS B - Orthographe (comparaison fidèle <-> image)
            const passBSystem = `Tu es correcteur orthographique, sans changer le sens.
MISSION: corriger seulement l'orthographe/grammaire de surface à partir de la transcription fidèle et de l'image.
RÈGLES:
1) Ne pas réécrire les idées.
2) Pas de synonymes non nécessaires.
3) Corrections minimales.
Réponds en JSON strict:
{
  "orthographyCorrected":"...",
  "spellingMistakes":[{"wrong":"...","correct":"...","context":"..."}]
}`;
            const passBParts = [
                { text: `Transcription fidèle: "${literalTranscription}"` },
                ...subjectImageParts,
                ...imagePartsPrimary
            ];
            const passBRaw = await AIEngine.ask(passBParts, passBSystem, {
                teacherId,
                route: '/api/scans/correct',
                feature: 'scan_pass_b'
            });
            const passBParsed = parseOrFirstObject(passBRaw);
            let orthographyCorrected = String(passBParsed.orthographyCorrected || '').trim();
            if (!orthographyCorrected) orthographyCorrected = fallbackText(passBRaw);
            if (!orthographyCorrected) orthographyCorrected = literalTranscription;
            const spellingMistakes = normalizeMistakes(passBParsed.spellingMistakes);

            // PASS C - Feedback fond par question
            const passCSystem = `Tu es professeur correcteur.
MISSION: donner un feedback de fond par question à partir de la copie et du sujet.
RÈGLES:
1) Ne pas corriger l'orthographe ici.
2) Feedback actionnable, par question.
3) Note lettre: A+, A, B, C.
Réponds en JSON strict:
{
  "appreciation":"...",
  "questionFeedback":["..."],
  "grade":"A+|A|B|C",
  "score20":0
}`;
            const passCParts = [
                { text: `Consignes prof: "${String(instructions || defaultInstructions).trim()}"` },
                { text: `Transcription fidèle: "${literalTranscription}"` },
                { text: `Version orthographe corrigée: "${orthographyCorrected}"` },
                ...subjectImageParts,
                ...imagePartsPrimary
            ];
            const passCRaw = await AIEngine.ask(passCParts, passCSystem, {
                teacherId,
                route: '/api/scans/correct',
                feature: 'scan_pass_c'
            });
            const passCParsed = parseOrFirstObject(passCRaw);
            const appreciation = String(passCParsed.appreciation || '').trim() || 'Pas d’avis.';
            const questionFeedback = Array.isArray(passCParsed.questionFeedback)
                ? passCParsed.questionFeedback.map((v) => String(v || '').trim()).filter(Boolean)
                : [];
            const gradeRaw = String(passCParsed.grade || 'B').trim().toUpperCase();
            const grade = ['A+', 'A', 'B', 'C'].includes(gradeRaw) ? gradeRaw : 'B';
            const score20 = Number.isFinite(Number(passCParsed.score20)) ? Number(passCParsed.score20) : null;

            const ocrConfidence = Number.isFinite(Number(ocrResult.confidence))
                ? Number(ocrResult.confidence)
                : passAConfidence;
            const literalNoise = weirdTokenRatio(literalTranscription);
            const literalTokens = tokenCount(literalTranscription);
            const substitutionRatio = computeSubstitutionRatio(literalTranscription, orthographyCorrected, spellingMistakes);
            const qualityFlags = buildQualityFlags({
                substitutionRatio,
                ocrConfidence: Number(ocrConfidence),
                literalText: literalTranscription
            });
            if (literalNoise > 0.22) qualityFlags.push('NOISY_TRANSCRIPTION');
            if (literalTokens < 12) qualityFlags.push('SHORT_TRANSCRIPTION');

            const feedbackText = questionFeedback.length
                ? questionFeedback.map((fb, idx) => `Q${idx + 1}. ${fb}`).join('\n')
                : appreciation;
            const transcriptionVariants = buildCanonicalVariants({
                literal: literalTranscription,
                orthography: orthographyCorrected,
                feedback: feedbackText
            });

            const logPayload = {
                usedSharp: Boolean(preprocess?.usedSharp),
                preprocessMs: preprocess?.meta?.ms || 0,
                originalSize: preprocess?.meta?.original?.size || 0,
                preprocessedSize: preprocess?.meta?.preprocessed?.size || 0,
                ocrWords: ocrResult.wordsCount || 0,
                ocrConfidence: Number.isFinite(Number(ocrConfidence)) ? Number(ocrConfidence) : null,
                confidenceLabel: confidenceLabel(ocrConfidence),
                zonesUsed: zoneTexts.length,
                literalNoise: Number(literalNoise.toFixed(3)),
                literalTokens,
                substitutionRatio: Number(substitutionRatio.toFixed(3)),
                uncertainTokens: uncertainTokens.length,
                illegibleSpans: illegibleSpans.length,
                qualityFlags
            };
            console.log(`[SCAN-AI][metrics] ${JSON.stringify(logPayload)}`);

            return {
                studentName,
                grade,
                score20,
                appreciation,
                transcription: orthographyCorrected,
                literalTranscription,
                spellingMistakes,
                questionFeedback,
                transcriptionVariants,
                qualityFlags,
                ocrConfidence: Number.isFinite(Number(ocrConfidence)) ? Number(ocrConfidence) : null
            };
        } catch (e) {
            console.error("❌ [SCAN-AI] Pipeline failure:", e.message);
            return {
                studentName: "Erreur",
                grade: "?",
                score20: null,
                appreciation: "Échec analyse",
                transcription: "Impossible de générer la correction.",
                literalTranscription: "",
                spellingMistakes: [],
                questionFeedback: [],
                qualityFlags: ["PIPELINE_ERROR"],
                ocrConfidence: null
            };
        }
    },

    correctCopyVariants: async (copyUrl, subjectUrls, instructions, studentList, options = {}) => {
        const common = { zoneCount: 6, upscale: 2.2 };
        const teacherId = String(options?.teacherId || '').trim();
        const imageOnly = await ScanAI.correctCopy(copyUrl, subjectUrls, instructions, studentList, {
            ...common,
            teacherId,
            ocrMode: 'none'
        });
        const hybrid = await ScanAI.correctCopy(copyUrl, subjectUrls, instructions, studentList, {
            ...common,
            teacherId,
            ocrMode: 'light'
        });
        const ocrRefine = await ScanAI.correctCopy(copyUrl, subjectUrls, instructions, studentList, {
            ...common,
            teacherId,
            ocrMode: 'full',
            seedTranscription: imageOnly?.literalTranscription || imageOnly?.transcription || ''
        });
        return { imageOnly, hybrid, ocrRefine };
    }
};

module.exports = ScanAI;
