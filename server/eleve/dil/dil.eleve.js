const express = require('express');
const multer = require('multer');
const fetch = require('node-fetch');
const mongoose = require('mongoose');
const { Student, DilVocabulary, Classroom } = require('../../prof/models/prof.models');
const AIEngine = require('../../core/ai.engine');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const cleanWord = (value = '') => String(value || '').trim().replace(/\s+/g, ' ').slice(0, 500);
const normalise = (value = '') => cleanWord(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const studyDateKey = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const cleanFocusWords = (value) => (Array.isArray(value) ? value : [])
    .map((word) => cleanWord(word).slice(0, 60))
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .filter((word, index, list) => list.findIndex((item) => normalise(item) === normalise(word)) === index)
    .slice(0, 30);

router.post('/level/correction-pair', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.body?.classId)) return res.status(400).json({ error: 'Classe invalide.' });
    const incorrectSentence = cleanWord(req.body?.incorrectSentence);
    const correctedSentence = cleanWord(req.body?.correctedSentence);
    const grammarRule = cleanWord(req.body?.grammarRule);
    if (!incorrectSentence || !correctedSentence) return res.status(400).json({ error: 'Renseigne l’expression fausse et sa correction.' });
    const classroom = await Classroom.findById(req.body.classId, 'level name').lean();
    if (!classroom) return res.status(404).json({ error: 'Classe introuvable.' });
    const level = cleanWord(classroom.level);
    if (!level) return res.status(400).json({ error: 'Le niveau de cette classe n’est pas renseigné.' });
    const escapedLevel = level.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const classrooms = await Classroom.find({ level: new RegExp(`^\\s*${escapedLevel}\\s*$`, 'i') }, '_id name').lean();
    const classIds = classrooms.map((item) => item._id);
    const classNames = classrooms.map((item) => item.name).filter(Boolean);
    const students = await Student.find({ $or: [{ classId: { $in: classIds } }, { currentClass: { $in: classNames } }] }, '_id').lean();
    if (!students.length) return res.status(404).json({ error: `Aucun élève trouvé pour le niveau ${level}.` });
    await DilVocabulary.bulkWrite(students.map((student) => ({
        updateOne: {
            filter: { studentId: student._id, exerciseType: 'correction', incorrectSentence },
            update: { $set: { french: correctedSentence, spanish: correctedSentence, grammarRule, focusWords: [], incorrectWords: [] }, $setOnInsert: { studentId: student._id, exerciseType: 'correction', incorrectSentence } },
            upsert: true
        }
    })));
    return res.status(201).json({ ok: true, level, classCount: classrooms.length, studentCount: students.length });
});

router.get('/:studentId/vocabulary', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId)) return res.status(400).json({ error: 'Élève invalide.' });
    const words = await DilVocabulary.find({ studentId: req.params.studentId }).sort({ wrongCount: -1, correctCount: 1, createdAt: -1 }).lean();
    res.json(words);
});

router.get('/:studentId/french-help-bot', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId)) return res.status(400).json({ error: 'Élève invalide.' });
    const student = await Student.findById(req.params.studentId, '_id currentClass classId').lean();
    if (!student) return res.status(404).json({ error: 'Élève introuvable.' });
    const classroom = student.classId
        ? await Classroom.findById(student.classId, 'frenchHelpBotShareLink didakbotBots').lean()
        : await Classroom.findOne({ name: new RegExp(`^\\s*${String(student.currentClass || '').replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\s*$`, 'i') }, 'frenchHelpBotShareLink').lean();
    const shareLink = String(classroom?.frenchHelpBotShareLink || '').trim();
    if (!shareLink) return res.status(404).json({ error: 'Aucun chatbot d’aide au français n’est associé à ta classe.' });
    const bot = (classroom?.didakbotBots || []).find((item) => String(item?.shareLink || '').trim() === shareLink);
    const personalSession = bot?.chatbotId ? await mongoose.connection.db.collection('studentbotsessions').findOne({ studentId: student._id, chatbotId: String(bot.chatbotId) }) : null;
    const url = personalSession?.sessionCode
        ? `https://novapeda.eu/didakbot3.php?session=${encodeURIComponent(personalSession.sessionCode)}&pseudo=${encodeURIComponent(personalSession.pseudo || 'Élève')}`
        : `https://novapeda.eu/didakbot3.php?bot=${encodeURIComponent(shareLink)}&iframe=1`;
    return res.json({ url });
});

router.post('/:studentId/vocabulary', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId)) return res.status(400).json({ error: 'Élève invalide.' });
    const french = cleanWord(req.body?.french);
    // Les professeurs peuvent ajouter un mot ou une expression de français à
    // apprendre : dans ce cas il n'y a pas de traduction imposée et l'entrée
    // est volontairement conservée telle quelle des deux côtés.
    const spanish = cleanWord(req.body?.spanish) || french;
    const focusWords = cleanFocusWords(req.body?.focusWords);
    const exerciseType = req.body?.exerciseType === 'correction' ? 'correction' : 'vocabulary';
    const incorrectSentence = exerciseType === 'correction' ? cleanWord(req.body?.incorrectSentence) : '';
    const grammarRule = exerciseType === 'correction' ? cleanWord(req.body?.grammarRule) : '';
    const incorrectWords = exerciseType === 'correction' ? cleanFocusWords(req.body?.incorrectWords) : [];
    if (!french || !spanish || !/[\p{L}]/u.test(french)) return res.status(400).json({ error: 'Mot à traduire invalide.' });
    const student = await Student.findById(req.params.studentId, '_id isDil').lean();
    if (!student) return res.status(404).json({ error: 'Élève introuvable.' });
    const existing = await DilVocabulary.findOne({ studentId: student._id, french: new RegExp(`^${french.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
    if (existing) {
        existing.spanish = spanish;
        existing.focusWords = focusWords;
        existing.exerciseType = exerciseType;
        existing.incorrectSentence = incorrectSentence;
        existing.grammarRule = grammarRule;
        existing.incorrectWords = incorrectWords;
        await existing.save();
        return res.json(existing);
    }
    res.status(201).json(await DilVocabulary.create({ studentId: student._id, french, spanish, focusWords, exerciseType, incorrectSentence, grammarRule, incorrectWords }));
});

router.post('/:studentId/correct-expression', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId)) return res.status(400).json({ error: 'Élève invalide.' });
    const incorrectSentence = String(req.body?.incorrectSentence || '').trim().replace(/\s+/g, ' ').slice(0, 500);
    if (!incorrectSentence || !/[\p{L}]/u.test(incorrectSentence)) return res.status(400).json({ error: 'Écris une expression à corriger.' });
    const student = await Student.findById(req.params.studentId, '_id currentClass').lean();
    if (!student) return res.status(404).json({ error: 'Élève introuvable.' });
    try {
        const raw = await AIEngine.ask(
            `Corrige l’orthographe, la grammaire et la ponctuation de l’expression française ci-dessous. Garde son sens et son style, sans ajouter d’information. Réponds seulement par l’expression corrigée, sans explication, sans guillemets et sans préambule.\n\n${incorrectSentence}`,
            'Tu es un correcteur de français. Ta réponse contient uniquement la version corrigée de l’expression.',
            { route: 'eleve-dil', feature: 'french-expression-correction', temperature: 0, maxOutputTokens: 300 }
        );
        let corrected = String(raw || '').trim()
            .replace(/^```(?:text|markdown)?\s*/i, '').replace(/\s*```$/i, '')
            .replace(/^(?:expression corrigée|correction)\s*:\s*/i, '')
            .replace(/^[«“\"]|[»”\"]$/g, '')
            .trim().replace(/\s+/g, ' ').slice(0, 500);
        if (!corrected || corrected === '[]' || corrected === 'ERROR_KEY' || !/[\p{L}]/u.test(corrected)) {
            return res.status(502).json({ error: corrected === 'ERROR_KEY' ? 'La clé API du correcteur est absente ou invalide.' : 'Le correcteur IA n’a pas renvoyé de texte. Réessaie dans un instant.' });
        }
        let pair = await DilVocabulary.findOne({ studentId: student._id, exerciseType: 'correction', incorrectSentence });
        if (pair) {
            pair.french = corrected;
            pair.spanish = corrected;
            pair.focusWords = [];
            pair.incorrectWords = [];
        } else {
            pair = new DilVocabulary({ studentId: student._id, french: corrected, spanish: corrected, exerciseType: 'correction', incorrectSentence, focusWords: [], incorrectWords: [] });
        }
        await pair.save();
        return res.json({ pair, corrected });
    } catch (error) {
        console.error('[DIL français] Correction IA impossible:', error?.message || error);
        return res.status(502).json({ error: 'La correction IA est momentanément indisponible.' });
    }
});

router.post('/:studentId/correction-pair', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId)) return res.status(400).json({ error: 'Élève invalide.' });
    const incorrectSentence = cleanWord(req.body?.incorrectSentence);
    const correctedSentence = cleanWord(req.body?.correctedSentence);
    const grammarRule = cleanWord(req.body?.grammarRule);
    if (!incorrectSentence || !correctedSentence) return res.status(400).json({ error: 'Renseigne l’expression fausse et sa correction.' });
    const student = await Student.findById(req.params.studentId, '_id').lean();
    if (!student) return res.status(404).json({ error: 'Élève introuvable.' });
    let pair = await DilVocabulary.findOne({ studentId: student._id, exerciseType: 'correction', incorrectSentence });
    if (pair) {
        pair.french = correctedSentence;
        pair.spanish = correctedSentence;
        pair.focusWords = [];
        pair.incorrectWords = [];
        pair.grammarRule = grammarRule;
    } else {
        pair = new DilVocabulary({ studentId: student._id, french: correctedSentence, spanish: correctedSentence, exerciseType: 'correction', incorrectSentence, grammarRule, focusWords: [], incorrectWords: [] });
    }
    await pair.save();
    return res.status(201).json({ pair });
});

router.delete('/:studentId/vocabulary/:wordId', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId) || !mongoose.Types.ObjectId.isValid(req.params.wordId)) {
        return res.status(400).json({ error: 'Mot ou élève invalide.' });
    }
    await DilVocabulary.deleteOne({ _id: req.params.wordId, studentId: req.params.studentId });
    res.json({ ok: true });
});

router.post('/:studentId/answer', async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId)) return res.status(400).json({ error: 'Élève invalide.' });
    const word = await DilVocabulary.findOne({ _id: req.body?.wordId, studentId: req.params.studentId });
    if (!word) return res.status(404).json({ error: 'Mot introuvable.' });
    const correct = normalise(req.body?.answer) === normalise(word.french);
    const today = studyDateKey();
    if (correct) {
        word.correctCount = Number(word.correctCount || 0) + 1;
        const successDates = Array.from(new Set((word.sessionSuccessDates || []).map(String).filter(Boolean)));
        if (word.dailyCorrectDate !== today) {
            if (!successDates.includes(today)) successDates.push(today);
            word.dailyCorrectDate = today;
        }
        word.sessionSuccessDates = successDates.slice(-3);
        word.correctStreak = Math.min(3, word.sessionSuccessDates.length);
        word.mastered = word.sessionSuccessDates.length >= 3;
        word.lastCorrectAt = new Date();
    } else {
        word.wrongCount = Number(word.wrongCount || 0) + 1;
    }
    await word.save();
    const allWords = await DilVocabulary.find({ studentId: req.params.studentId }, 'mastered dailyCorrectDate sessionSuccessDates').lean();
    const sessionComplete = allWords.length > 0 && allWords.every((item) => (item.sessionSuccessDates || []).length >= 3 || item.dailyCorrectDate === today);
    const sessionNumber = Math.max(0, ...allWords.map((item) => Math.min(3, (item.sessionSuccessDates || []).length)));
    res.json({ correct, word, sessionComplete, sessionNumber, studyDate: today });
});

// OCR.Space propose une offre gratuite. La clé de démonstration est volontairement
// limitée : une clé propre peut être fournie dans OCR_SPACE_API_KEY sans changer l'UI.
router.post('/:studentId/ocr', upload.single('image'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Photo manquante.' });
    try {
        const body = new URLSearchParams({
            apikey: String(process.env.OCR_SPACE_API_KEY || 'helloworld'),
            language: 'fre',
            isOverlayRequired: 'true',
            scale: 'true',
            detectOrientation: 'true',
            base64Image: `data:${req.file.mimetype || 'image/jpeg'};base64,${req.file.buffer.toString('base64')}`
        });
        const response = await fetch('https://api.ocr.space/parse/image', { method: 'POST', body });
        const data = await response.json().catch(() => ({}));
        const text = (data?.ParsedResults || []).map((row) => row?.ParsedText || '').join('\n').trim();
        if (!response.ok || !text) throw new Error(data?.ErrorMessage?.join(' ') || 'Aucun texte lisible trouvé.');
        const lines = (data?.ParsedResults || []).flatMap((result) => (result?.TextOverlay?.Lines || []).map((line) => ({
            text: String(line?.LineText || '').trim(),
            height: Number(line?.MaxHeight || 0),
            top: Number(line?.MinTop || 0)
        }))).filter((line) => line.text);
        res.json({ text: text.slice(0, 30000), lines });
    } catch (error) {
        res.status(502).json({ error: error.message || 'OCR indisponible. Saisis le texte manuellement.' });
    }
});

router.get('/translate/fr-es', async (req, res) => {
    const french = cleanWord(req.query?.q);
    if (!french) return res.status(400).json({ error: 'Mot manquant.' });
    try {
        const response = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(french)}&langpair=fr|es`);
        const data = await response.json().catch(() => ({}));
        const spanish = cleanWord(data?.responseData?.translatedText);
        if (!response.ok || !spanish) throw new Error('Traduction indisponible.');
        res.json({ french, spanish });
    } catch (error) {
        res.status(502).json({ error: error.message || 'Traduction indisponible.' });
    }
});

router.get('/translate/es-fr', async (req, res) => {
    const spanish = cleanWord(req.query?.q);
    if (!spanish) return res.status(400).json({ error: 'Mot manquant.' });
    try {
        const response = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(spanish)}&langpair=es|fr`);
        const data = await response.json().catch(() => ({}));
        const french = cleanWord(data?.responseData?.translatedText);
        if (!response.ok || !french) throw new Error('Traduction indisponible.');
        res.json({ french, spanish });
    } catch (error) {
        res.status(502).json({ error: error.message || 'Traduction indisponible.' });
    }
});

// Cache mémoire serveur pour traductions FR -> ES (utilisé par le mode Visiteur Espagnol)
const batchFrEsCache = new Map();
const MAX_FR_ES_CACHE = 5000;

const setFrEsCache = (key, value) => {
    if (!key || !value) return;
    if (batchFrEsCache.size >= MAX_FR_ES_CACHE) {
        const firstKey = batchFrEsCache.keys().next().value;
        if (firstKey !== undefined) batchFrEsCache.delete(firstKey);
    }
    batchFrEsCache.set(key, value);
};

const translateSingleFrToEs = async (text = '') => {
    const source = String(text || '').trim().slice(0, 1400);
    if (!source) return '';
    const cached = batchFrEsCache.get(source);
    if (cached) return cached;

    try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=fr&tl=es&dt=t&q=${encodeURIComponent(source)}`;
        const resp = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (resp.ok) {
            const data = await resp.json().catch(() => null);
            const segments = Array.isArray(data?.[0]) ? data[0] : [];
            const translated = segments.map((part) => String(part?.[0] || '')).join('').trim();
            if (translated) {
                setFrEsCache(source, translated);
                return translated;
            }
        }
    } catch (_) {}

    try {
        const resp = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(source)}&langpair=fr|es`);
        if (resp.ok) {
            const data = await resp.json().catch(() => ({}));
            const translated = String(data?.responseData?.translatedText || '').trim();
            if (translated) {
                setFrEsCache(source, translated);
                return translated;
            }
        }
    } catch (_) {}

    return source;
};

router.post('/translate/batch-fr-es', async (req, res) => {
    try {
        const rawList = Array.isArray(req.body?.texts) ? req.body.texts : [];
        const uniqueTexts = [...new Set(
            rawList
                .map((item) => String(item || '').trim().slice(0, 1400))
                .filter(Boolean)
        )].slice(0, 50);
        if (uniqueTexts.length === 0) {
            return res.json({ ok: true, translations: {} });
        }
        const translations = {};
        const uncached = [];
        uniqueTexts.forEach((txt) => {
            const hit = batchFrEsCache.get(txt);
            if (hit) translations[txt] = hit;
            else uncached.push(txt);
        });

        // Exécution par lots de 6 requêtes parallèles max pour rester rapide et fiable
        for (let i = 0; i < uncached.length; i += 6) {
            const chunk = uncached.slice(i, i + 6);
            const results = await Promise.all(chunk.map((txt) => translateSingleFrToEs(txt)));
            chunk.forEach((txt, idx) => {
                translations[txt] = results[idx] || txt;
            });
        }

        return res.json({ ok: true, translations });
    } catch (error) {
        return res.status(500).json({ error: error.message || 'Traduction indisponible.' });
    }
});

module.exports = router;
