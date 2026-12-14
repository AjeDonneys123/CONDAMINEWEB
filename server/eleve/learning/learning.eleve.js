const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const crypto = require('crypto');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');
const FormData = require('form-data');
const multer = require('multer');
const AIEngine = require('../../core/ai.engine');
const ProfDrive = require('../../prof/core/drive.prof');
const { synchronizeLinkedSheetQuestions } = require('../../prof/learning/linked-sheet-questions');
const CollaborativeSheet = require('../../models/CollaborativeSheet');

const learningAudioUpload = multer({
    dest: path.join(process.cwd(), 'public', 'uploads', 'temp'),
    limits: { fileSize: 10 * 1024 * 1024 }
});

const traceEcriteUploadDir = path.join(process.cwd(), 'public', 'uploads', 'traces-ecrites');
fs.mkdirSync(traceEcriteUploadDir, { recursive: true });
const traceEcriteUpload = multer({
    dest: traceEcriteUploadDir,
    limits: { fileSize: 15 * 1024 * 1024 }
});

const parseSlideSelection = (raw = '') => {
    const text = String(raw || '').trim();
    if (!text) return [];
    const out = new Set();
    text.split(',').map((x) => x.trim()).filter(Boolean).forEach((part) => {
        const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
        if (range) {
            const start = parseInt(range[1], 10);
            const end = parseInt(range[2], 10);
            const low = Math.min(start, end);
            const high = Math.max(start, end);
            for (let i = low; i <= high; i += 1) out.add(i);
        } else {
            const n = parseInt(part, 10);
            if (Number.isFinite(n) && n > 0) out.add(n);
        }
    });
    return Array.from(out).sort((a, b) => a - b);
};

const isCoursePlanLearningStep = (step = {}) => {
    const title = String(step?.title || '').trim();
    return step?.autoLinkedSheetMode === 'plan'
        || /plan\s+des\s+grandes\s+parties/i.test(title)
        || /restituer\s+le\s+plan/i.test(title);
};

const isStudentVisibleLearningStep = (step = {}) => String(step?.type || '') !== 'quiz'
    && step?.hiddenFromLearning !== true
    && !isCoursePlanLearningStep(step);

const getTutorSessionSecret = () => String(
    process.env.TUTOR_SESSION_SECRET
    || process.env.GPT_INBOX_TOKEN
    || process.env.JWT_SECRET
    || process.env.SESSION_SECRET
    || 'condaweb-local-tutor-session-secret'
).trim();

const base64UrlJson = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

const signTutorPayload = (payload) => {
    const encoded = base64UrlJson(payload);
    const sig = crypto.createHmac('sha256', getTutorSessionSecret()).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
};

const verifyTutorToken = (token = '') => {
    const raw = String(token || '').trim();
    const [encoded, sig] = raw.split('.');
    if (!encoded || !sig) throw new Error('Token session invalide');
    const expected = crypto.createHmac('sha256', getTutorSessionSecret()).update(encoded).digest('base64url');
    if (Buffer.byteLength(sig) !== Buffer.byteLength(expected)) throw new Error('Signature session invalide');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new Error('Signature session invalide');
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (Number(payload?.exp || 0) < Date.now()) throw new Error('Session expiree');
    return payload;
};

const buildPublicBaseUrl = (req) => {
    const envBase = String(process.env.PUBLIC_APP_URL || process.env.CLIENT_URL || '').trim().replace(/\/+$/, '');
    if (envBase) return envBase;
    return `${req.protocol}://${req.get('host')}`;
};

function addClassTarget(set, value) {
    const normalized = String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    if (!normalized) return;
    set.add(normalized);
    const levelLetter = normalized.match(/^(\d)(?:E|EME|ER|ERE|DE|NDE)?([A-Z])$/);
    if (levelLetter) {
        set.add(`${levelLetter[1]}${levelLetter[2]}`);
        set.add(`${levelLetter[1]}E${levelLetter[2]}`);
    }
}

function normalizeTargetKey(value = '') {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
}

function matchesClassTargets(itemTargets, targetKeys) {
    return (itemTargets || []).some(t => targetKeys.has(normalizeTargetKey(t)));
}

function inferAcademicLevel(value = '') {
    const normalized = normalizeTargetKey(value);
    const match = normalized.match(/^([1-6])/);
    if (match) return match[1];
    if (/^(T|TERM|TERMINALE)/.test(normalized)) return 'T';
    return '';
}

function isLyceeLevel(value = '') {
    const normalized = normalizeTargetKey(value);
    const match = normalized.match(/^([1-6])/);
    if (match && (match[1] === '2' || match[1] === '1')) return true;
    if (/^(T|TERM|TERMINALE)/.test(normalized)) return true;
    if (/^(2|2DE|2NDE|SECONDE|1|1ERE|1ER|PREMIERE)/.test(normalized)) return true;
    return false;
}

const compactRealtimeStepText = (step = {}) => {
    const parts = [
        step.sheetText,
        step.materialText,
        step.videoTranscript,
        step.lessonText,
        step.sourceText,
        step.text,
        step.content
    ];
    ['sheetSlideTextMap', 'questionSlideTextMap'].forEach((key) => {
        if (!step[key] || typeof step[key] !== 'object') return;
        Object.keys(step[key])
            .sort((a, b) => String(a).localeCompare(String(b), 'fr', { numeric: true }))
            .slice(0, 12)
            .forEach((slideKey) => parts.push(step[key][slideKey]));
    });
    return parts
        .map((part) => String(part || '').trim())
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 7000);
};

const extractRealtimeQuestions = (step = {}) => {
    const rows = [];
    if (Array.isArray(step.questionAnswerPairs)) rows.push(...step.questionAnswerPairs);
    if (step.questionSectionQuestions && typeof step.questionSectionQuestions === 'object') {
        Object.keys(step.questionSectionQuestions)
            .sort((a, b) => Number(a) - Number(b))
            .forEach((key) => {
                if (Array.isArray(step.questionSectionQuestions[key])) rows.push(...step.questionSectionQuestions[key]);
            });
    }
    return rows
        .map((row, idx) => ({
            index: idx + 1,
            question: String(row?.question || row?.q || row?.prompt || '').trim().slice(0, 500)
        }))
        .filter((row) => row.question)
        .slice(0, 12);
};

const findSourceTextForQuestionStep = (steps = [], currentIndex = 0, questionStep = {}) => {
    const ownText = compactRealtimeStepText(questionStep);
    if (ownText) return ownText;
    const sourceSheetRef = String(questionStep?.sourceSheetUrl || '').trim();
    const sourceVideoRef = String(questionStep?.sourceVideoRef || '').trim();
    const refId = (sourceSheetRef || sourceVideoRef).split(':')[1] || '';
    if (refId) {
        const refStep = steps.find((candidate) => String(candidate?.id || '') === refId);
        const refText = compactRealtimeStepText(refStep);
        if (refText) return refText;
    }
    for (let i = Number(currentIndex || 0) - 1; i >= 0; i -= 1) {
        const candidate = steps[i];
        if (!candidate || !['sheet', 'video', 'question'].includes(String(candidate.type || ''))) continue;
        const text = compactRealtimeStepText(candidate);
        if (text) return text;
    }
    return '';
};

async function buildStudentClassTargets(student) {
    const Classroom = mongoose.model('Classroom');
    const Enrollment = mongoose.models.Enrollment ? mongoose.model('Enrollment') : null;
    const targets = new Set();

    addClassTarget(targets, student?.currentClass);

    const classId = student?.classId && String(student.classId);
    if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        const cls = await Classroom.findById(classId, 'name').lean();
        addClassTarget(targets, cls?.name);
    } else if (classId) {
        addClassTarget(targets, classId);
    }

    const groupRaw = (student?.assignedGroups || [])
        .map(g => String((g && g._id) ? g._id : g))
        .filter(Boolean);
    const groupIds = groupRaw.filter(id => mongoose.Types.ObjectId.isValid(id));
    const groupNames = groupRaw.filter(id => !mongoose.Types.ObjectId.isValid(id));

    if (groupIds.length > 0) {
        const groups = await Classroom.find({ _id: { $in: groupIds } }, 'name').lean();
        groups.forEach(g => addClassTarget(targets, g?.name));
    }
    groupNames.forEach(name => addClassTarget(targets, name));

    const studentId = student?._id ? String(student._id) : '';
    if (Enrollment && studentId && mongoose.Types.ObjectId.isValid(studentId)) {
        const enrollments = await Enrollment.find({ studentId }, 'classId').lean();
        const enrollClassIds = enrollments
            .map(e => String(e?.classId || ''))
            .filter(id => mongoose.Types.ObjectId.isValid(id));
        if (enrollClassIds.length > 0) {
            const enrollClasses = await Classroom.find({ _id: { $in: enrollClassIds } }, 'name').lean();
            enrollClasses.forEach(c => addClassTarget(targets, c?.name));
        }
    }

    return [...targets];
}

const buildLearningChatTitle = ({ student = null, module = null }) => {
    const s = student ? `${student.firstName || ''} ${student.lastName || ''}`.trim() : 'Élève';
    const t = String(module?.title || 'Apprentissage').trim();
    return `${t} - Chat IA ${s}`.slice(0, 170);
};

async function ensureLearningChatDoc({ moduleDoc, student, previous = null }) {
    if (previous?.chatDocId) return previous;
    const folderId = await ProfDrive.getOrCreateFolder('CONDA_LEARNING_CHATLOGS');
    const doc = await ProfDrive.createGoogleDoc(buildLearningChatTitle({ student, module: moduleDoc }), folderId);
    return {
        ...(previous || {}),
        chatDocId: String(doc?.docId || ''),
        chatDocUrl: String(doc?.editUrl || ''),
        chatDocEmbedUrl: String(doc?.embedUrl || '')
    };
}

const streamToBuffer = (stream) => new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
});

const parseProxyFileId = (url = '') => {
    const raw = String(url || '').trim();
    const m = raw.match(/\/api\/structure\/proxy\/([^/?#]+)/i);
    return m?.[1] ? decodeURIComponent(m[1]) : '';
};

const fetchSheetBinary = async (sheetUrl = '') => {
    const raw = String(sheetUrl || '').trim();
    if (!raw) return { ok: false, error: 'URL vide' };
    const proxyFileId = parseProxyFileId(raw);
    if (proxyFileId) {
        const driveRes = await ProfDrive.getFileResponse(proxyFileId);
        const buff = await streamToBuffer(driveRes.stream);
        const mime = String(driveRes.headers?.['content-type'] || 'application/pdf').split(';')[0].trim();
        return { ok: true, mime, buffer: buff };
    }
    const res = await fetch(raw);
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const arr = await res.arrayBuffer();
    const buffer = Buffer.from(arr);
    const mime = String(res.headers.get('content-type') || 'application/pdf').split(';')[0].trim();
    return { ok: true, mime, buffer };
};

const extractSheetTextFromUrl = async (sheetUrl = '') => {
    const file = await fetchSheetBinary(sheetUrl);
    if (!file.ok) throw new Error(file.error || 'Impossible de lire la fiche');
    const mime = String(file.mime || 'application/pdf').toLowerCase();
    if (mime.startsWith('text/')) {
        const text = file.buffer.toString('utf8').trim();
        return text.slice(0, 60000);
    }
    const promptParts = [
        { text: "Extrait le texte lisible de ce document pédagogique en français. Réponds uniquement avec le texte brut extrait, sans commentaire." },
        { inlineData: { mimeType: file.mime || 'application/pdf', data: file.buffer.toString('base64') } }
    ];
    const extracted = String(await AIEngine.ask(promptParts, "Tu es un extracteur OCR strict. Renvoie uniquement le texte brut du document.") || '').trim();
    return extracted.slice(0, 60000);
};

const parseAiSynonymDecision = (raw = '') => {
    const text = String(raw || '').trim();
    if (!text) return { accept: false, reason: 'Réponse IA vide' };
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end !== -1 && end > start) {
        try {
            const obj = JSON.parse(text.slice(start, end + 1));
            return {
                accept: Boolean(obj?.accept === true || obj?.accepted === true),
                reason: String(obj?.reason || obj?.comment || '').trim()
            };
        } catch (_) {}
    }
    const low = text.toLowerCase();
    if (/(^|\b)(oui|yes|accept|valide|équivalent|equivalent)(\b|$)/.test(low)) {
        return { accept: true, reason: text.slice(0, 300) };
    }
    return { accept: false, reason: text.slice(0, 300) };
};

const buildOfflineTutorAnswer = (question = '') => {
    const q = String(question || '').toLowerCase();
    if (q.includes('pays en developpement') || q.includes('pays en développement')) {
        return "Oui, ils sont nombreux. On parle de pays en développement pour des pays qui ont encore un niveau de vie plus faible et des inégalités fortes, même si leur situation progresse parfois rapidement. Il existe aussi des écarts importants entre ces pays: certains avancent vite (pays émergents), d'autres restent en grande difficulté.";
    }
    return "Bonne question. En géographie, la réponse dépend souvent du contexte, de l'échelle (monde, région, pays) et des indicateurs utilisés. Donne-moi un mot-clé ou une partie du cours et je te réponds de façon plus précise.";
};

const isInvalidCourseText = (value = '') => {
    const txt = String(value || '').trim();
    if (!txt) return true;
    const low = txt.toLowerCase();
    return low === '[]' || low === '{}' || low === 'null' || low === 'undefined';
};

const collectSheetSourceText = (step = {}) => {
    const direct = [
        step?.sheetText,
        step?.materialText,
        step?.extractedSheetText,
        step?.transcription,
        step?.text
    ]
        .map((v) => String(v || '').trim())
        .filter((v) => !isInvalidCourseText(v));
    if (direct.length > 0) return direct.join('\n').trim();

    const map = step?.sheetSlideTextMap;
    if (map && typeof map === 'object') {
        const merged = Object.values(map)
            .map((v) => String(v || '').trim())
            .filter((v) => !isInvalidCourseText(v));
        if (merged.length > 0) return merged.join('\n\n').trim();
    }
    return '';
};

const getStudentGptCode = (student = {}) => {
    const raw = String(student?._id || student?.id || '').replace(/[^a-f0-9]/gi, '').slice(-8);
    if (!raw) return '';
    return String((parseInt(raw, 16) % 900000) + 100000);
};

const findStudentByTutorCode = async (code = '') => {
    const Student = mongoose.model('Student');
    const clean = String(code || '').replace(/\D/g, '').trim();
    if (!clean) return null;
    const candidates = await Student.find({}, 'firstName lastName nickname currentClass activeTutorSession').lean();
    const matches = candidates.filter((student) => getStudentGptCode(student) === clean);
    return matches.length === 1 ? matches[0] : null;
};

const ensureLearningAccess = async ({ studentId = '', moduleId = '' }) => {
    const LearningModule = mongoose.model('LearningModule');
    const Student = mongoose.model('Student');
    if (!mongoose.Types.ObjectId.isValid(studentId) || !mongoose.Types.ObjectId.isValid(moduleId)) {
        const err = new Error('studentId/moduleId invalides');
        err.status = 400;
        throw err;
    }
    const [student, moduleDoc] = await Promise.all([
        Student.findById(studentId).lean(),
        LearningModule.findById(moduleId).lean()
    ]);
    if (!student || !moduleDoc || moduleDoc.active === false || moduleDoc.isEnabled === false) {
        const err = new Error('Session CondaWeb introuvable');
        err.status = 404;
        throw err;
    }
    const classTargets = await buildStudentClassTargets(student);
    const classTargetKeys = new Set(classTargets.map(normalizeTargetKey).filter(Boolean));
    const assigned = (moduleDoc.assignedStudents || []).some((id) => String(id) === String(student._id));
    const allowed = assigned || (moduleDoc.isAllClass && matchesClassTargets(moduleDoc.targetClassrooms || [], classTargetKeys));
    if (!allowed) {
        const err = new Error('Acces refuse a cet apprentissage');
        err.status = 403;
        throw err;
    }
    return { student, moduleDoc };
};

const findTutorStep = (moduleDoc = {}, stepId = '', stepIndex = 0) => {
    const steps = Array.isArray(moduleDoc.steps) ? moduleDoc.steps : [];
    return steps.find((step) => String(step?.id || '') === String(stepId || '')) || steps[Math.max(0, Number(stepIndex || 0))] || {};
};

const collectTutorLessonText = (steps = [], currentStep = {}, stepIndex = 0) => {
    if (String(currentStep?.autoLinkedSheetId || '').trim()) {
        const structuredRevision = (Array.isArray(currentStep?.questionAnswerPairs) ? currentStep.questionAnswerPairs : [])
            .filter((pair) => pair?.validationType === 'fill_blanks')
            .map((pair) => String(pair?.question || pair?.q || '').trim())
            .filter(Boolean)
            .join('\n\n');
        if (structuredRevision) return structuredRevision;
    }
    return findSourceTextForQuestionStep(steps, Number(stepIndex || 0), currentStep)
        || collectSheetSourceText(currentStep)
        || steps.map(collectSheetSourceText).filter(Boolean).join('\n\n');
};

const buildTutorSessionContextText = ({ req, token, student, moduleDoc, stepId = '', stepIndex = 0 }) => {
    const steps = Array.isArray(moduleDoc.steps) ? moduleDoc.steps : [];
    const currentStep = findTutorStep(moduleDoc, stepId, stepIndex);
    const lessonText = collectTutorLessonText(steps, currentStep, stepIndex);
    const baseUrl = buildPublicBaseUrl(req);
    const attemptActionUrl = `${baseUrl}/api/eleve/learning/tutor-session/${encodeURIComponent(token)}/attempt`;
    const fullName = `${student.firstName || ''} ${student.lastName || ''}`.trim() || student.nickname || 'utilisateur';
    const moduleTitle = String(moduleDoc.title || moduleDoc.chapterTitle || 'Apprentissage').trim();
    return [
        'SESSION CONDAMINE RECITATION DIFFICILE',
        '',
        'IMPORTANT',
        '- Cette source remplace toute identification par nom/classe.',
        '- Tu dois utiliser exclusivement les informations ci-dessous.',
        '- Les expressions entre guillemets sont les seuls elements obligatoires.',
        '- L eleve recite librement avec ses propres phrases.',
        '- Les lignes 1-, 2-, 3- sont les points principaux. Les lignes commencant par un tiret sont leurs sous-points.',
        '- Apres chaque tentative, liste les expressions oubliees en indiquant toujours leur numero de point principal.',
        '- Formule le retour ainsi: "Dans le point 2, tu as oublie le mot-cle ...". Precise le sous-point si cela aide.',
        '- Apres ce retour, appelle l Action GPT.',
        '- Ne fabrique jamais toi-meme un lien de validation.',
        '',
        'SESSION',
        `studentName: ${fullName}`,
        `studentClass: ${student.currentClass || ''}`,
        `studentCode: ${getStudentGptCode(student)}`,
        `moduleId: ${moduleDoc._id}`,
        `stepId: ${String(currentStep?.id || stepId || '')}`,
        `lessonTitle: ${moduleTitle}`,
        `sessionToken: ${token}`,
        '',
        'ACTION A APPELER APRES CHAQUE TENTATIVE',
        `POST ${attemptActionUrl}`,
        'Corps: { foundWords: string[], missingWords: string[], complete: boolean }',
        '',
        'REGLE DE FIN',
        '- complete=false tant qu une expression entre guillemets reste absente.',
        '- complete=true uniquement lorsque toutes les expressions ont ete recitees au fil des tentatives.',
        '- Quand complete=true, l Action renvoie returnUrl. Donne ce lien a l eleve et demande-lui de cliquer dessus.',
        '',
        'LECON COMPLETE A RECITER',
        String(lessonText || 'Aucune fiche textuelle disponible. Interroge seulement sur le titre et demande au professeur de verifier la fiche.').trim().slice(0, 25000)
    ].join('\n');
};

const buildTutorInstructionDocTitle = (student = {}) => {
    const fullName = `${student.firstName || ''} ${student.lastName || ''}`.trim() || student.nickname || 'utilisateur';
    return `CondaTuteur - ${fullName} - ${getStudentGptCode(student)}`.slice(0, 170);
};

const updateTutorInstructionDoc = async ({ student, text }) => {
    const previous = student?.activeTutorSession || {};
    let instructionDocId = String(previous.instructionDocId || '').trim();
    let instructionDocUrl = String(previous.instructionDocUrl || '').trim();
    if (!instructionDocId) {
        const folderId = await ProfDrive.getOrCreateFolder('CONDA_TUTEUR_INSTRUCTIONS');
        const doc = await ProfDrive.createGoogleDoc(buildTutorInstructionDocTitle(student), folderId);
        instructionDocId = String(doc?.docId || '');
        instructionDocUrl = String(doc?.editUrl || '');
    }
    await ProfDrive.replaceGoogleDocContent(instructionDocId, String(text || ''));
    const instructionDocTextUrl = instructionDocId
        ? `https://docs.google.com/document/d/${encodeURIComponent(instructionDocId)}/export?format=txt`
        : '';
    return { instructionDocId, instructionDocUrl, instructionDocTextUrl };
};

const markLearningCompletedByTutorToken = async ({ studentId = '', moduleId = '', stepIndex = null }) => {
    const LearningModule = mongoose.model('LearningModule');
    const moduleDoc = await LearningModule.findById(moduleId);
    if (!moduleDoc || moduleDoc.active === false || moduleDoc.isEnabled === false) return false;
    const now = new Date();
    const sid = String(studentId);
    const stepsLength = Array.isArray(moduleDoc.steps) ? moduleDoc.steps.length : 0;
    const requestedNextStep = stepIndex !== null && stepIndex !== '' && Number.isFinite(Number(stepIndex))
        ? Math.min(stepsLength, Math.max(0, Math.floor(Number(stepIndex)) + 1))
        : stepsLength;
    const completions = Array.isArray(moduleDoc.completions) ? [...moduleDoc.completions] : [];
    const idx = completions.findIndex((entry) => String(entry?.studentId || '') === sid);
    if (idx >= 0) {
        const base = typeof completions[idx]?.toObject === 'function' ? completions[idx].toObject() : completions[idx];
        const nextStep = Math.max(Number(base?.currentStep || 0), requestedNextStep);
        completions[idx] = {
            ...base,
            currentStep: nextStep,
            completedAt: nextStep >= stepsLength ? (base?.completedAt || now) : base?.completedAt,
            lastUpdateAt: now
        };
    } else {
        completions.push({
            studentId,
            currentStep: requestedNextStep,
            completedAt: requestedNextStep >= stepsLength ? now : undefined,
            lastUpdateAt: now
        });
    }
    moduleDoc.completions = completions;
    await moduleDoc.save();
    return true;
};

const requireTutorActionKey = (req) => {
    const expected = String(process.env.CONDAMINE_GPT_ACTION_KEY || process.env.GPT_INBOX_TOKEN || '').trim();
    if (!expected) return;
    const received = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const valid = received
        && Buffer.byteLength(received) === Buffer.byteLength(expected)
        && crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
    if (!valid) {
        const err = new Error('Action GPT non autorisee');
        err.status = 401;
        throw err;
    }
};

const saveRecitationAttempt = async ({ studentId = '', moduleId = '', stepId = '', foundWords = [], missingWords = [], complete = false }) => {
    const LearningModule = mongoose.model('LearningModule');
    const moduleDoc = await LearningModule.findById(moduleId);
    if (!moduleDoc || moduleDoc.active === false || moduleDoc.isEnabled === false) throw Object.assign(new Error('Apprentissage introuvable'), { status: 404 });
    const sid = String(studentId);
    const completions = Array.isArray(moduleDoc.completions) ? [...moduleDoc.completions] : [];
    let idx = completions.findIndex((entry) => String(entry?.studentId || '') === sid);
    if (idx < 0) {
        completions.push({ studentId, currentStep: 0, recitationAttempts: [], recitationValidatedWords: [] });
        idx = completions.length - 1;
    }
    const base = typeof completions[idx]?.toObject === 'function' ? completions[idx].toObject() : { ...(completions[idx] || {}) };
    const cleanFound = [...new Set((foundWords || []).map((word) => String(word || '').trim()).filter(Boolean))].slice(0, 100);
    const cleanMissing = [...new Set((missingWords || []).map((word) => String(word || '').trim()).filter(Boolean))].slice(0, 100);
    const alreadyValidated = Array.isArray(base.recitationValidatedWords) ? base.recitationValidatedWords : [];
    const validatedWords = [...new Set([...alreadyValidated, ...cleanFound])].slice(0, 200);
    const attempts = Array.isArray(base.recitationAttempts) ? [...base.recitationAttempts] : [];
    attempts.push({ stepId, foundWords: cleanFound, missingWords: cleanMissing, complete: complete === true, at: new Date() });
    completions[idx] = {
        ...base,
        studentId,
        recitationValidatedWords: validatedWords,
        recitationAttempts: attempts.slice(-40),
        lastUpdateAt: new Date()
    };
    moduleDoc.completions = completions;
    await moduleDoc.save();
    return { validatedWords, attemptCount: attempts.length };
};

router.post('/tutor-session', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const moduleId = String(req.body?.moduleId || '').trim();
        const stepId = String(req.body?.stepId || '').trim();
        const stepIndex = Math.max(0, Number(req.body?.stepIndex || 0));
        const { student, moduleDoc } = await ensureLearningAccess({ studentId, moduleId });
        const exp = Date.now() + (24 * 60 * 60 * 1000);
        const token = signTutorPayload({ studentId, moduleId, stepId, stepIndex, exp, kind: 'learning_tutor' });
        const baseUrl = buildPublicBaseUrl(req);
        const sourceUrl = `${baseUrl}/api/eleve/learning/tutor-session/${encodeURIComponent(token)}/context`;
        const validationUrl = `${baseUrl}/api/eleve/learning/tutor-session/${encodeURIComponent(token)}/validate`;
        const preview = buildTutorSessionContextText({ req, token, student, moduleDoc, stepId, stepIndex });
        let docInfo = {
            instructionDocId: String(student?.activeTutorSession?.instructionDocId || ''),
            instructionDocUrl: String(student?.activeTutorSession?.instructionDocUrl || ''),
            instructionDocTextUrl: ''
        };
        if (docInfo.instructionDocId) {
            docInfo.instructionDocTextUrl = `https://docs.google.com/document/d/${encodeURIComponent(docInfo.instructionDocId)}/export?format=txt`;
        }
        try {
            docInfo = await updateTutorInstructionDoc({ student, text: preview });
        } catch (docError) {
            console.error('[tutor-session][instruction-doc]', docError?.message || docError);
        }
        const Student = mongoose.model('Student');
        await Student.updateOne(
            { _id: studentId },
            {
                $set: {
                    activeTutorSession: {
                        moduleId,
                        stepId,
                        stepIndex,
                        token,
                        sourceUrl,
                        validationUrl,
                        instructionDocId: docInfo.instructionDocId,
                        instructionDocUrl: docInfo.instructionDocUrl,
                        expiresAt: new Date(exp),
                        updatedAt: new Date()
                    }
                }
            }
        );
        return res.json({
            ok: true,
            token,
            sourceUrl,
            validationUrl,
            instructionDocUrl: docInfo.instructionDocUrl,
            instructionDocTextUrl: docInfo.instructionDocTextUrl,
            expiresAt: new Date(exp).toISOString(),
            preview
        });
    } catch (e) {
        return res.status(e.status || 500).json({ ok: false, error: String(e?.message || 'Session tuteur impossible') });
    }
});

router.get('/tutor-action-openapi.json', (req, res) => {
    const baseUrl = buildPublicBaseUrl(req);
    return res.json({
        openapi: '3.1.0',
        info: {
            title: 'Condamine Recitation',
            version: '1.0.0',
            description: 'Enregistre chaque tentative de recitation et genere le lien de retour final.'
        },
        servers: [{ url: baseUrl }],
        paths: {
            '/api/eleve/learning/tutor-session/{token}/attempt': {
                post: {
                    operationId: 'saveRecitationAttempt',
                    summary: 'Enregistrer une tentative de recitation',
                    description: 'Appeler apres chaque tentative. Mettre complete a true uniquement lorsque toutes les expressions entre guillemets ont ete retrouvees.',
                    parameters: [{ name: 'token', in: 'path', required: true, schema: { type: 'string' } }],
                    requestBody: {
                        required: true,
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    required: ['foundWords', 'missingWords', 'complete'],
                                    properties: {
                                        foundWords: { type: 'array', items: { type: 'string' } },
                                        missingWords: { type: 'array', items: { type: 'string' } },
                                        complete: { type: 'boolean' }
                                    }
                                }
                            }
                        }
                    },
                    responses: {
                        200: {
                            description: 'Tentative enregistree. Si complete=true, returnUrl doit etre montre a l eleve.',
                            content: {
                                'application/json': {
                                    schema: {
                                        type: 'object',
                                        properties: {
                                            ok: { type: 'boolean' }, complete: { type: 'boolean' },
                                            validatedWords: { type: 'array', items: { type: 'string' } },
                                            missingWords: { type: 'array', items: { type: 'string' } },
                                            attemptCount: { type: 'integer' }, returnUrl: { type: 'string', format: 'uri' }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    security: [{ bearerAuth: [] }],
                    'x-openai-isConsequential': false
                }
            }
        },
        components: {
            securitySchemes: {
                bearerAuth: { type: 'http', scheme: 'bearer' }
            }
        }
    });
});

router.post('/tutor-session/:token/attempt', async (req, res) => {
    try {
        requireTutorActionKey(req);
        const sessionToken = String(req.params.token || '').trim();
        const payload = verifyTutorToken(sessionToken);
        if (payload.kind !== 'learning_tutor') throw new Error('Type de session invalide');
        const { student, moduleDoc } = await ensureLearningAccess({ studentId: payload.studentId, moduleId: payload.moduleId });
        const foundWords = Array.isArray(req.body?.foundWords) ? req.body.foundWords : [];
        const missingWords = Array.isArray(req.body?.missingWords) ? req.body.missingWords : [];
        const complete = req.body?.complete === true;
        const progress = await saveRecitationAttempt({
            studentId: payload.studentId,
            moduleId: payload.moduleId,
            stepId: String(payload.stepId || ''),
            foundWords,
            missingWords,
            complete
        });
        const GptInboxMessage = mongoose.model('GptInboxMessage');
        const fullName = `${student.firstName || ''} ${student.lastName || ''}`.trim() || student.nickname || 'utilisateur';
        await GptInboxMessage.create({
            receivedAt: new Date(),
            moduleId: String(moduleDoc._id),
            stepId: String(payload.stepId || ''),
            studentId: String(student._id),
            studentName: fullName,
            studentClass: String(student.currentClass || ''),
            type: complete ? 'recitation_complete_pending_return' : 'recitation_attempt',
            message: complete ? 'Recitation complete' : 'Tentative de recitation',
            feedback: missingWords.length ? `Oublis: ${missingWords.map(String).join(', ')}`.slice(0, 2000) : 'Aucun oubli signale.',
            mastered: false,
            source: 'gpt_recitation_action',
            raw: JSON.stringify({ foundWords, missingWords, complete, attemptCount: progress.attemptCount }).slice(0, 5000)
        });
        const response = {
            ok: true,
            complete,
            validatedWords: progress.validatedWords,
            missingWords: missingWords.map(String),
            attemptCount: progress.attemptCount
        };
        if (complete) {
            const returnToken = signTutorPayload({
                studentId: payload.studentId,
                moduleId: payload.moduleId,
                stepId: payload.stepId,
                stepIndex: payload.stepIndex,
                sessionToken,
                exp: Date.now() + (20 * 60 * 1000),
                kind: 'learning_tutor_return'
            });
            response.returnUrl = `${buildPublicBaseUrl(req)}/api/eleve/learning/tutor-return/${encodeURIComponent(returnToken)}`;
        }
        return res.json(response);
    } catch (e) {
        return res.status(e.status || 400).json({ ok: false, error: String(e?.message || e) });
    }
});

router.get('/tutor-return/:token', async (req, res) => {
    try {
        const payload = verifyTutorToken(String(req.params.token || ''));
        if (payload.kind !== 'learning_tutor_return') throw new Error('Lien de retour invalide');
        const { student, moduleDoc } = await ensureLearningAccess({ studentId: payload.studentId, moduleId: payload.moduleId });
        if (String(student?.activeTutorSession?.token || '') !== String(payload.sessionToken || '')) {
            throw new Error('Ce lien de retour a deja ete utilise ou remplace');
        }
        await markLearningCompletedByTutorToken({ studentId: payload.studentId, moduleId: payload.moduleId, stepIndex: payload.stepIndex });
        const GptInboxMessage = mongoose.model('GptInboxMessage');
        const fullName = `${student.firstName || ''} ${student.lastName || ''}`.trim() || student.nickname || 'utilisateur';
        await GptInboxMessage.create({
            receivedAt: new Date(), moduleId: String(moduleDoc._id), stepId: String(payload.stepId || ''),
            studentId: String(student._id), studentName: fullName, studentClass: String(student.currentClass || ''),
            type: 'learning_validated', message: 'Apprentissage valide', feedback: 'Recitation GPT terminee et retour confirme.',
            mastered: true, source: 'gpt_recitation_return_link'
        });
        await mongoose.model('Student').updateOne({ _id: student._id }, { $unset: { activeTutorSession: 1 } });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Récitation validée</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f3ff;font-family:Arial;color:#111827}main{max-width:680px;margin:20px;padding:34px;border:3px solid #86efac;border-radius:26px;background:white;text-align:center;box-shadow:0 20px 60px #312e8130}h1{color:#15803d;font-size:36px}p{font-size:18px;font-weight:700;line-height:1.5}</style></head><body><main><h1>✓ Récitation validée</h1><p>${fullName}, ton résultat a bien été enregistré dans Condamine.</p><p>Tu peux fermer cet onglet et revenir à l’exercice.</p></main></body></html>`);
    } catch (e) {
        return res.status(e.status || 400).type('text/plain').send(`Validation impossible: ${String(e?.message || e)}`);
    }
});

router.get('/tutor-code/:code/context', async (req, res) => {
    try {
        const student = await findStudentByTutorCode(req.params.code);
        if (!student) return res.status(404).type('text/plain').send('Code CondaWeb introuvable.');
        const active = student.activeTutorSession || {};
        const token = String(active.token || '').trim();
        if (!token) {
            return res.status(404).type('text/plain').send("Aucune session CondaWeb active. Ouvre d'abord l'apprentissage sur CondaWeb puis clique sur Ouvrir GPT externe.");
        }
        const payload = verifyTutorToken(token);
        if (payload.kind !== 'learning_tutor') throw new Error('Type de session invalide');
        if (String(payload.studentId) !== String(student._id)) throw new Error('Session non associee a ce code');
        const access = await ensureLearningAccess({ studentId: payload.studentId, moduleId: payload.moduleId });
        const text = buildTutorSessionContextText({
            req,
            token,
            student: access.student,
            moduleDoc: access.moduleDoc,
            stepId: payload.stepId,
            stepIndex: payload.stepIndex
        });
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(text);
    } catch (e) {
        return res.status(e.status || 400).type('text/plain').send(`Session CondaWeb indisponible: ${String(e?.message || e)}`);
    }
});

router.get('/tutor-session/:token/context', async (req, res) => {
    try {
        const token = String(req.params.token || '').trim();
        const payload = verifyTutorToken(token);
        if (payload.kind !== 'learning_tutor') throw new Error('Type de session invalide');
        const { student, moduleDoc } = await ensureLearningAccess({ studentId: payload.studentId, moduleId: payload.moduleId });
        const text = buildTutorSessionContextText({ req, token, student, moduleDoc, stepId: payload.stepId, stepIndex: payload.stepIndex });
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(text);
    } catch (e) {
        return res.status(e.status || 400).type('text/plain').send(`Session CondaWeb indisponible: ${String(e?.message || e)}`);
    }
});

router.get('/tutor-session/:token/validate', async (req, res) => {
    try {
        const GptInboxMessage = mongoose.model('GptInboxMessage');
        const token = String(req.params.token || '').trim();
        const payload = verifyTutorToken(token);
        if (payload.kind !== 'learning_tutor') throw new Error('Type de session invalide');
        const { student, moduleDoc } = await ensureLearningAccess({ studentId: payload.studentId, moduleId: payload.moduleId });
        await markLearningCompletedByTutorToken({ studentId: payload.studentId, moduleId: payload.moduleId });
        const fullName = `${student.firstName || ''} ${student.lastName || ''}`.trim() || student.nickname || 'utilisateur';
        await GptInboxMessage.create({
            receivedAt: new Date(),
            teacherName: 'JP Vuillet',
            teacherEmail: 'vuillet.jean@condamine.edu.ec',
            moduleId: String(moduleDoc._id),
            stepId: String(payload.stepId || ''),
            studentId: String(student._id),
            studentName: fullName,
            studentClass: String(student.currentClass || ''),
            type: 'learning_validated',
            message: 'Apprentissage valide',
            feedback: 'Validation confirmee par lien CondaTuteur.',
            mastered: true,
            source: 'tutor_validation_link',
            raw: JSON.stringify({ tokenKind: payload.kind, stepIndex: payload.stepIndex }).slice(0, 5000)
        });
        const title = String(moduleDoc.title || 'Apprentissage').trim();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(`<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>CondaWeb - fiche apprise</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fdf2f8;font-family:Arial,sans-serif;color:#111827}
    main{width:min(720px,calc(100vw - 32px));background:#fff;border:3px solid #bbf7d0;border-radius:24px;padding:32px;box-shadow:0 22px 60px rgba(15,23,42,.16)}
    h1{margin:0 0 12px;font-size:34px;color:#166534}
    p{font-size:18px;font-weight:800;line-height:1.5}
    .muted{color:#64748b;font-size:14px}
  </style>
</head>
<body>
  <main>
    <h1>Fiche apprise</h1>
    <p>${fullName} - ${title}</p>
    <p>Validation recue par CondaWeb.</p>
    <p class="muted">Tu peux revenir sur ton onglet CondaWeb et cliquer sur "Verifier la validation" si la page d'apprentissage est encore ouverte.</p>
  </main>
</body>
</html>`);
    } catch (e) {
        return res.status(e.status || 400).type('text/plain').send(`Validation impossible: ${String(e?.message || e)}`);
    }
});

router.get('/list/:studentId', async (req, res) => {
    try {
        const Student = mongoose.model('Student');
        const Chapter = mongoose.model('Chapter');
        const LearningModule = mongoose.model('LearningModule');

        // Dans les jeux, l'élève peut réviser tout chapitre actif de son niveau,
        // même si l'apprentissage n'a pas été affecté à sa classe précise.
        const forGames = String(req.query.forGames || '') === '1';
        const requestedStudentId = String(req.params.studentId || '');
        const student = mongoose.Types.ObjectId.isValid(requestedStudentId)
            ? await Student.findById(requestedStudentId).lean()
            : (forGames ? { _id: null, currentClass: String(req.query.level || '') } : null);
        if (!student) return res.json([]);

        const classTargets = await buildStudentClassTargets(student);
        const classTargetKeys = new Set(classTargets.map(normalizeTargetKey).filter(Boolean));

        const moduleQuery = { active: { $ne: false }, isEnabled: { $ne: false } };
        if (!forGames) {
            moduleQuery.$or = [
                { isAllClass: true },
                { assignedStudents: student._id },
                { todoClassrooms: { $in: classTargets } }
            ];
        }
        const storedModules = await LearningModule.find(moduleQuery).sort({ createdAt: -1 }).lean();
        const repairs = [];
        const rawModules = storedModules.map((module) => {
            const synchronized = synchronizeLinkedSheetQuestions(module.steps);
            if (!synchronized.changed) return module;
            repairs.push({
                updateOne: {
                    filter: { _id: module._id },
                    update: { $set: { steps: synchronized.steps } }
                }
            });
            return { ...module, steps: synchronized.steps };
        });
        // Répare paresseusement les anciennes questions dès leur prochaine
        // consultation. La réponse envoyée à l'élève est déjà corrigée, sans
        // attendre l'écriture MongoDB.
        if (repairs.length > 0) {
            LearningModule.bulkWrite(repairs, { ordered: false }).catch((error) => {
                console.error('Learning lazy repair error:', error);
            });
        }

        const modules = rawModules.filter(m => {
            if (forGames) return true;
            const assigned = (m.assignedStudents || []).some(id => String(id) === String(student._id));
            if (assigned) return true;
            const assignedAsTodo = (m.todoClassrooms || []).some((name) => classTargetKeys.has(normalizeTargetKey(name)));
            if (assignedAsTodo) return true;
            if (!m.isAllClass) return false;
            return matchesClassTargets(m.targetClassrooms, classTargetKeys);
        });

        const chapterIds = [...new Set(modules.map(m => String(m.chapterId || '')).filter(Boolean))];
        const chapters = chapterIds.length > 0
            ? await Chapter.find({ _id: { $in: chapterIds }, active: { $ne: false } }, '_id title section classroom sharedLevel active isArchived').lean()
            : [];
        const chapterById = new Map(chapters.map(ch => [String(ch._id), ch]));

        const studentLevel = inferAcademicLevel(student.currentClass);
        const isChapterAvailableToStudent = (chapter) => {
            if (!chapter || chapter.isArchived === true) return false;
            const chapterLevel = inferAcademicLevel(chapter.sharedLevel || chapter.classroom);
            if (chapterLevel && studentLevel && chapterLevel !== studentLevel) return false;
            // Un dossier partagé au niveau (ex. toutes les 5e) peut avoir conservé
            // la classe depuis laquelle il a été créé (ex. 5B). Dans ce cas cette
            // classe d'origine ne doit pas masquer le contenu aux autres 5e.
            if (!forGames && !chapter.sharedLevel && chapter.classroom && !classTargetKeys.has(normalizeTargetKey(chapter.classroom))) return false;
            return true;
        };

        const isLycee = isLyceeLevel(student.currentClass || req.query.level || '');
        const withChapter = modules
            .filter(m => isChapterAvailableToStudent(chapterById.get(String(m.chapterId))))
            .map(m => {
                const chapter = chapterById.get(String(m.chapterId));
                const completion = (m.completions || []).find(c => String(c.studentId) === String(student._id));
                const traceEcrite = completion?.traceEcrite || null;
                const isTraceEcriteValidated = true;
                return {
                    ...m,
                    chapterId: String(chapter?._id || m.chapterId || ''),
                    chapterTitle: chapter?.title || m.chapterTitle || m.title || 'APPRENTISSAGE',
                    chapterSection: chapter?.section || m.subject || 'GÉNÉRAL',
                    chapterLevel: inferAcademicLevel(chapter?.sharedLevel || chapter?.classroom),
                    chapterIsActive: chapter?.isArchived !== true,
                    completion: completion || null,
                    isLycee,
                    isTraceEcriteValidated,
                    traceEcrite,
                    traceEcriteKeywords: Array.isArray(m.traceEcriteKeywords) ? m.traceEcriteKeywords : []
                };
            });

        res.json(withChapter);
    } catch (e) {
        res.status(500).json([]);
    }
});

const mergeMasteryPathServer = (baseMp = null, incomingMp = null) => {
    const base = baseMp && typeof baseMp === 'object' ? baseMp : {};
    const inc = incomingMp && typeof incomingMp === 'object' ? incomingMp : {};

    const mergedTierLevels = {};
    const applyTierLevels = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([tierKey, levels]) => {
            if (!tierKey || !levels || typeof levels !== 'object') return;
            const target = mergedTierLevels[tierKey] ? { ...mergedTierLevels[tierKey] } : {};
            Object.entries(levels).forEach(([lvl, val]) => {
                if (val === true) target[lvl] = true;
                else if (target[lvl] === undefined && val !== undefined) target[lvl] = val;
            });
            mergedTierLevels[tierKey] = target;
        });
    };
    applyTierLevels(base.tierLevels);
    applyTierLevels(inc.tierLevels);

    const mergedTierDates = {};
    const applyTierDates = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([tierKey, dates]) => {
            if (!tierKey || !dates || typeof dates !== 'object') return;
            const target = mergedTierDates[tierKey] ? { ...mergedTierDates[tierKey] } : {};
            Object.entries(dates).forEach(([lvl, day]) => {
                const cleanDay = String(day || '').trim();
                if (!cleanDay) return;
                if (!target[lvl] || cleanDay < String(target[lvl])) target[lvl] = cleanDay;
            });
            mergedTierDates[tierKey] = target;
        });
    };
    applyTierDates(base.tierLevelDates);
    applyTierDates(inc.tierLevelDates);

    const mergedPartReviews = {};
    const applyPartReviews = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([partKey, levels]) => {
            if (!partKey || !levels || typeof levels !== 'object') return;
            const target = mergedPartReviews[partKey] ? { ...mergedPartReviews[partKey] } : {};
            Object.entries(levels).forEach(([lvl, val]) => {
                if (val === true) target[lvl] = true;
            });
            mergedPartReviews[partKey] = target;
        });
    };
    applyPartReviews(base.partReviews);
    applyPartReviews(inc.partReviews);

    const mergedPartReviewDates = {};
    const applyPartReviewDates = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([partKey, dates]) => {
            if (!partKey || !dates || typeof dates !== 'object') return;
            const target = mergedPartReviewDates[partKey] ? { ...mergedPartReviewDates[partKey] } : {};
            Object.entries(dates).forEach(([lvl, day]) => {
                const cleanDay = String(day || '').trim();
                if (!cleanDay) return;
                if (!target[lvl] || cleanDay < String(target[lvl])) target[lvl] = cleanDay;
            });
            mergedPartReviewDates[partKey] = target;
        });
    };
    applyPartReviewDates(base.partReviewDates);
    applyPartReviewDates(inc.partReviewDates);

    const mergeBoolMapTrueWins = (a, b) => {
        const out = { ...(a && typeof a === 'object' ? a : {}) };
        if (b && typeof b === 'object') {
            Object.entries(b).forEach(([k, v]) => {
                if (v === true || out[k] !== true) out[k] = v;
            });
        }
        return out;
    };

    const mergeObjMap = (a, b) => ({
        ...(a && typeof a === 'object' ? a : {}),
        ...(b && typeof b === 'object' ? b : {})
    });

    const mergeMissedQuestions = (a, b) => {
        const out = {};
        const apply = (src) => {
            if (!src || typeof src !== 'object') return;
            Object.entries(src).forEach(([k, v]) => {
                if (!k || !v || typeof v !== 'object') return;
                const prev = out[k];
                const prevAt = String(prev?.updatedAt || '');
                const nextAt = String(v?.updatedAt || '');
                if (!prev || nextAt >= prevAt) {
                    out[k] = {
                        ...v,
                        count: Math.max(0, Number(v.count || 0))
                    };
                }
            });
        };
        apply(a);
        apply(b);
        return out;
    };

    const baseScore = Number(base.difficultyScore);
    const incScore = Number(inc.difficultyScore);
    const mergedScore = Number.isFinite(baseScore) || Number.isFinite(incScore)
        ? Math.max(Number.isFinite(baseScore) ? baseScore : 0, Number.isFinite(incScore) ? incScore : 0)
        : undefined;

    return {
        ...base,
        ...inc,
        learned: mergeObjMap(base.learned, inc.learned),
        validated: mergeBoolMapTrueWins(base.validated, inc.validated),
        halfGames: mergeBoolMapTrueWins(base.halfGames, inc.halfGames),
        finalPassed: mergeBoolMapTrueWins(base.finalPassed, inc.finalPassed),
        errors: mergeObjMap(base.errors, inc.errors),
        wordsToLearn: mergeObjMap(base.wordsToLearn, inc.wordsToLearn),
        missedQuestions: mergeMissedQuestions(base.missedQuestions, inc.missedQuestions),
        studentSunoSongs: mergeObjMap(base.studentSunoSongs, inc.studentSunoSongs),
        attempts: Math.max(Number(base.attempts || 0), Number(inc.attempts || 0)),
        ...(mergedScore !== undefined ? { difficultyScore: mergedScore } : {}),
        tierLevels: mergedTierLevels,
        tierLevelDates: mergedTierDates,
        ...(Object.keys(mergedPartReviews).length > 0 ? { partReviews: mergedPartReviews } : {}),
        ...(Object.keys(mergedPartReviewDates).length > 0 ? { partReviewDates: mergedPartReviewDates } : {})
    };
};

router.post('/progress', async (req, res) => {
    try {
        const LearningModule = mongoose.model('LearningModule');
        const { moduleId, studentId, currentStep, completed = false, sheetTimesMs = {}, validatedStepIndexes = [], masteryPath = null, completionDifficulty = '', loginSessionId = '' } = req.body || {};
        if (!moduleId || !studentId) return res.status(400).json({ error: 'moduleId et studentId requis' });

        // Mode visiteur / prévisualisation : ne pas écrire un faux ObjectId en base (évite HTTP 500 CastError).
        if (!mongoose.Types.ObjectId.isValid(String(studentId)) || !mongoose.Types.ObjectId.isValid(String(moduleId))) {
            return res.json({ ok: true, preview: true });
        }

        const sid = String(studentId);
        const studentObjectId = new mongoose.Types.ObjectId(sid);
        const hasExplicitStep = currentStep !== undefined && currentStep !== null && currentStep !== '' && Number.isFinite(Number(currentStep));
        const awardAchievementFlame = async () => {
            if (!completed || String(completionDifficulty).toLowerCase() !== 'hard' || !String(loginSessionId).trim()) return null;
            const rewardedStudent = await Student.findOneAndUpdate(
                { _id: studentObjectId, achievementSessionId: String(loginSessionId), lastAchievementSessionId: { $ne: String(loginSessionId) } },
                { $inc: { achievementFlamesCount: 1 }, $set: { lastAchievementSessionId: String(loginSessionId) } },
                { new: true }
            ).lean();
            return rewardedStudent ? { awarded: true, count: Number(rewardedStudent.achievementFlamesCount || 0) } : { awarded: false };
        };

        // Mises à jour atomiques sur completions afin d'éviter toute Mongoose VersionError
        // lorsque plusieurs élèves d'une même classe (ou deux requêtes rapprochées sur mobile)
        // sauvegardent en même temps sur le même module.
        for (let attempt = 0; attempt < 4; attempt += 1) {
            const row = await LearningModule.findById(moduleId, 'active isEnabled steps completions').lean();
            if (!row || row.active === false || row.isEnabled === false) {
                return res.status(404).json({ error: 'Apprentissage introuvable' });
            }

            const now = new Date();
            const stepsArr = Array.isArray(row.steps) ? row.steps : [];
            const visibleStepsLength = stepsArr.filter(isStudentVisibleLearningStep).length;
            const existing = (Array.isArray(row.completions) ? row.completions : []).find(
                (c) => String(c?.studentId || '') === sid
            );

            const incomingValidated = [...new Set(
                (Array.isArray(validatedStepIndexes) ? validatedStepIndexes : [])
                    .map(Number)
                    .filter((value) => Number.isInteger(value) && value >= 0 && value < stepsArr.length)
            )];

            const cleanTimes = {};
            if (sheetTimesMs && typeof sheetTimesMs === 'object') {
                Object.keys(sheetTimesMs).forEach((k) => {
                    const key = String(k || '').trim();
                    if (!key) return;
                    cleanTimes[key] = Math.max(0, Number(sheetTimesMs[k] || 0));
                });
            }

            if (existing) {
                const prevTimes = existing?.sheetTimesMs && typeof existing.sheetTimesMs === 'object' ? existing.sheetTimesMs : {};
                const mergedTimes = { ...prevTimes };
                Object.keys(cleanTimes).forEach((k) => {
                    mergedTimes[k] = Math.max(Number(prevTimes[k] || 0), Number(cleanTimes[k] || 0));
                });
                const mergedValidated = [...new Set([
                    ...(Array.isArray(existing?.validatedStepIndexes) ? existing.validatedStepIndexes : []),
                    ...incomingValidated
                ].map(Number).filter((value) => Number.isInteger(value) && value >= 0 && value < stepsArr.length))];

                const mergedMastery = (masteryPath && typeof masteryPath === 'object')
                    ? mergeMasteryPathServer(existing.masteryPath, masteryPath)
                    : (existing.masteryPath || {});

                const mergedEntry = {
                    ...existing,
                    studentId: existing.studentId || studentObjectId,
                    currentStep: hasExplicitStep ? Number(currentStep) : Number(existing.currentStep || 0),
                    lastUpdateAt: now,
                    validatedStepIndexes: mergedValidated,
                    sheetTimesMs: mergedTimes,
                    masteryPath: mergedMastery
                };
                if (completed && mergedValidated.length >= visibleStepsLength) {
                    mergedEntry.completedAt = existing.completedAt || now;
                }

                const upd = await LearningModule.updateOne(
                    { _id: moduleId, 'completions.studentId': existing.studentId },
                    { $set: { 'completions.$': mergedEntry } }
                );
                if (upd.matchedCount > 0) {
                    return res.json({ ok: true, completion: mergedEntry, achievementFlame: await awardAchievementFlame() });
                }
            } else {
                const newEntry = {
                    studentId: studentObjectId,
                    currentStep: hasExplicitStep ? Number(currentStep) : 0,
                    lastUpdateAt: now,
                    validatedStepIndexes: incomingValidated,
                    sheetTimesMs: cleanTimes,
                    masteryPath: (masteryPath && typeof masteryPath === 'object')
                        ? mergeMasteryPathServer({}, masteryPath)
                        : {}
                };
                if (completed && incomingValidated.length >= visibleStepsLength) {
                    newEntry.completedAt = now;
                }

                const upd = await LearningModule.updateOne(
                    { _id: moduleId, 'completions.studentId': { $ne: studentObjectId } },
                    { $push: { completions: newEntry } }
                );
                if (upd.modifiedCount > 0) {
                    return res.json({ ok: true, completion: newEntry, achievementFlame: await awardAchievementFlame() });
                }
            }
        }

        return res.status(503).json({ error: 'Conflit de sauvegarde temporaire, réessaie.' });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

router.post('/:moduleId/verify-trace-ecrite', traceEcriteUpload.single('photo'), async (req, res) => {
    try {
        const LearningModule = mongoose.model('LearningModule');
        const Student = mongoose.model('Student');
        const { moduleId } = req.params;
        const studentId = String(req.body?.studentId || req.query?.studentId || '').trim();

        if (!mongoose.Types.ObjectId.isValid(moduleId)) {
            return res.status(400).json({ error: 'moduleId invalide' });
        }

        const moduleDoc = await LearningModule.findById(moduleId);
        if (!moduleDoc || moduleDoc.active === false || moduleDoc.isEnabled === false) {
            return res.status(404).json({ error: 'Apprentissage introuvable' });
        }

        const student = mongoose.Types.ObjectId.isValid(studentId)
            ? await Student.findById(studentId).lean()
            : null;

        // Récupération de l'image (upload multipart ou base64)
        let imageBuffer = null;
        let mimeType = 'image/jpeg';
        let photoUrl = '';

        if (req.file) {
            const ext = path.extname(req.file.originalname || '') || '.jpg';
            const finalName = `te_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
            const finalPath = path.join(traceEcriteUploadDir, finalName);
            fs.renameSync(req.file.path, finalPath);
            photoUrl = `/uploads/traces-ecrites/${finalName}`;
            imageBuffer = fs.readFileSync(finalPath);
            mimeType = String(req.file.mimetype || 'image/jpeg');
        } else if (req.body?.photoBase64) {
            const raw = String(req.body.photoBase64 || '').trim();
            const match = raw.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
                mimeType = match[1];
                imageBuffer = Buffer.from(match[2], 'base64');
            } else {
                imageBuffer = Buffer.from(raw, 'base64');
            }
            const ext = mimeType.includes('png') ? '.png' : (mimeType.includes('webp') ? '.webp' : '.jpg');
            const finalName = `te_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
            const finalPath = path.join(traceEcriteUploadDir, finalName);
            fs.writeFileSync(finalPath, imageBuffer);
            photoUrl = `/uploads/traces-ecrites/${finalName}`;
        }

        if (!imageBuffer || imageBuffer.length < 100) {
            return res.status(400).json({ error: 'Aucune photo valide fournie. Prends une photo nette de ton cahier.' });
        }

        // Collecte des mots-clés et du contexte de la leçon
        const keywordsSet = new Set();
        (moduleDoc.traceEcriteKeywords || []).forEach((k) => {
            const s = String(k || '').trim();
            if (s) keywordsSet.add(s);
        });

        const contextSnippets = [];
        (moduleDoc.steps || []).forEach((step) => {
            (step.sheetKeywords || []).forEach((k) => keywordsSet.add(String(k).trim()));
            (step.sheetPinkHighlights || []).forEach((k) => keywordsSet.add(String(k).trim()));
            if (step.title) contextSnippets.push(step.title);
            if (step.sheetText) contextSnippets.push(step.sheetText.slice(0, 300));
        });

        if (keywordsSet.size === 0 && moduleDoc.presentationUrl && moduleDoc.presentationSlidesFocus) {
            try {
                const selected = parseSlideSelection(moduleDoc.presentationSlidesFocus);
                const slidesData = await ProfDrive.getGoogleSlidesText(moduleDoc.presentationUrl, selected);
                if (slidesData?.combinedText) {
                    contextSnippets.push(slidesData.combinedText.slice(0, 1000));
                }
            } catch (_) {}
        }

        const expectedKeywordsList = Array.from(keywordsSet).filter(Boolean);
        const contextSummary = contextSnippets.join('\n').slice(0, 1500) || moduleDoc.title;

        // Appel Gemini Multimodal Vision
        const promptParts = [
            {
                inlineData: {
                    mimeType: mimeType || 'image/jpeg',
                    data: imageBuffer.toString('base64')
                }
            },
            {
                text: `Tu es un professeur de lycée exigeant et bienveillant qui vérifie la trace écrite d'un élève dans son cahier (classe de Seconde / Lycée).

CONTEXTE DU COURS :
- Titre de la leçon : "${moduleDoc.title || 'Cours'}"
- Éléments et notions du cours : ${contextSummary}
- Mots-clés / Notions attendus des documents : ${expectedKeywordsList.length > 0 ? expectedKeywordsList.join(', ') : 'Notions clés du cours ci-dessus'}

RÈGLE PÉDAGOGIQUE DU CAHIER :
1. Le cours est écrit au stylo BLEU et/ou NOIR.
2. L'élève doit avoir complété la trace écrite en exploitant les documents des slides de cours.
3. Ces compléments ou réponses doivent être rédigés impérativement au STYLO VERT.
4. Il doit y avoir PLUSIEURS LIGNES manuscrites écrites en VERT (au moins 2 ou 3 lignes en vert au milieu ou à la suite du texte bleu/noir).
5. Dans la partie écrite en vert, il doit y avoir au moins UN mot-clé ou notion essentielle en lien avec les documents ou le cours (${expectedKeywordsList.slice(0, 15).join(', ')}).

CONSIGNE D'ÉVALUATION :
- Repère s'il y a du texte manuscrit au stylo bleu ou noir.
- Repère avec soin le texte manuscrit écrit à l'encre VERTE.
- Évalue s'il y a plusieurs lignes écrites en vert (au moins 2 lignes visibles).
- Transcris ce qui est écrit en vert et cherche s'il contient au moins 1 mot-clé ou notion clé correspondant au cours / documents.
- Règle de décision :
  valid = true SI ET SEULEMENT SI :
    plusieurs lignes en vert sont présentes (greenLinesCount >= 2 ou hasSeveralGreenLines = true)
    ET au moins 1 mot-clé ou notion pertinente du cours est présent dans la partie verte (matchedKeywords.length >= 1).

RÉPONDS UNIQUEMENT AU FORMAT JSON STRICT (aucun texte autour, pas de balise markdown) :
{
  "hasBlueOrBlackText": true,
  "hasGreenText": true,
  "greenLinesCount": 3,
  "hasSeveralGreenLines": true,
  "greenExtractedText": "mots transcrits écrits en vert",
  "matchedKeywords": ["mot1", "mot2"],
  "valid": true,
  "feedback": "Explication claire et encourageante pour l'élève en français"
}`
            }
        ];

        let aiRaw = '';
        try {
            aiRaw = await AIEngine.ask(promptParts, "Tu es un évaluateur OCR et enseignant de lycée strict. Réponds impérativement en JSON strict.");
        } catch (aiErr) {
            console.error('[verify-trace-ecrite] AI error:', aiErr);
            return res.status(500).json({ error: "Le service d'analyse IA est momentanément indisponible. Réessaie dans quelques instants." });
        }

        let parsed = AIEngine.sanitizeJSON(aiRaw);
        if (!parsed || typeof parsed !== 'object') {
            try {
                const match = String(aiRaw).match(/\{[\s\S]*\}/);
                if (match) parsed = JSON.parse(match[0]);
            } catch (_) {}
        }

        if (!parsed) {
            return res.status(500).json({ error: "L'IA n'a pas pu analyser l'image. Assure-toi que la photo est bien éclairée et bien nette." });
        }

        const valid = Boolean(parsed.valid === true || (parsed.hasSeveralGreenLines && Array.isArray(parsed.matchedKeywords) && parsed.matchedKeywords.length > 0));
        const matchedKeywords = Array.isArray(parsed.matchedKeywords) ? parsed.matchedKeywords : [];
        const greenLinesCount = Number(parsed.greenLinesCount || (parsed.hasSeveralGreenLines ? 3 : (parsed.hasGreenText ? 1 : 0)));
        const feedback = String(parsed.feedback || (valid ? 'Trace écrite validée avec succès !' : 'La trace écrite ne remplit pas tous les critères attendus.')).trim();

        if (valid) {
            const sid = studentId || String(student?._id || '');
            if (sid) {
                const completions = Array.isArray(moduleDoc.completions) ? [...moduleDoc.completions] : [];
                const cIdx = completions.findIndex(c => String(c.studentId) === sid);
                const traceEcriteRecord = {
                    validated: true,
                    validatedAt: new Date(),
                    photoUrl,
                    greenLinesCount,
                    greenExtractedText: String(parsed.greenExtractedText || '').slice(0, 500),
                    matchedKeywords,
                    feedback
                };

                if (cIdx >= 0) {
                    const base = typeof completions[cIdx]?.toObject === 'function' ? completions[cIdx].toObject() : completions[cIdx];
                    completions[cIdx] = { ...base, traceEcrite: traceEcriteRecord, lastUpdateAt: new Date() };
                } else {
                    completions.push({
                        studentId: sid,
                        currentStep: 0,
                        validatedStepIndexes: [],
                        traceEcrite: traceEcriteRecord,
                        lastUpdateAt: new Date()
                    });
                }

                moduleDoc.completions = completions;
                await moduleDoc.save();
            }

            return res.json({
                ok: true,
                unlocked: true,
                matchedKeywords,
                greenLinesCount,
                photoUrl,
                feedback
            });
        } else {
            return res.json({
                ok: false,
                unlocked: false,
                greenLinesCount,
                matchedKeywords,
                photoUrl,
                feedback: feedback || "Ton cahier doit comporter plusieurs lignes écrites en vert au milieu du texte bleu/noir, avec au moins un mot-clé des documents du cours."
            });
        }
    } catch (e) {
        console.error('[verify-trace-ecrite] error:', e);
        res.status(500).json({ error: e.message || 'Erreur lors de la vérification de la trace écrite.' });
    }
});

router.post('/realtime-session', express.text({ type: ['application/sdp', 'text/plain'], limit: '1mb' }), async (req, res) => {
    try {
        const apiKey = String(process.env.OPENAI_API_KEY || '').trim();
        if (!apiKey) return res.status(503).send('OPENAI_API_KEY manquant côté serveur.');

        const sdp = String(req.body || '').trim();
        if (!sdp) return res.status(400).send('SDP WebRTC manquant.');

        const LearningModule = mongoose.model('LearningModule');
        const Student = mongoose.model('Student');
        const moduleId = String(req.query.moduleId || '').trim();
        const studentId = String(req.query.studentId || '').trim();
        const stepId = String(req.query.stepId || '').trim();
        const stepIndex = Math.max(0, Number(req.query.stepIndex || 0));

        if (!mongoose.Types.ObjectId.isValid(moduleId) || !mongoose.Types.ObjectId.isValid(studentId)) {
            return res.status(400).send('moduleId/studentId invalides.');
        }

        const [moduleDoc, student] = await Promise.all([
            LearningModule.findById(moduleId).lean(),
            Student.findById(studentId).lean()
        ]);
        if (!moduleDoc || moduleDoc.active === false || moduleDoc.isEnabled === false || !student) return res.status(404).send('Apprentissage ou utilisateur introuvable.');

        const steps = Array.isArray(moduleDoc.steps) ? moduleDoc.steps : [];
        const currentStep = steps.find((candidate) => String(candidate?.id || '') === stepId) || steps[stepIndex] || {};
        const questions = extractRealtimeQuestions(currentStep);
        const lessonText = findSourceTextForQuestionStep(steps, stepIndex, currentStep);
        const fullName = `${student.firstName || ''} ${student.lastName || ''}`.trim() || 'utilisateur';
        const moduleTitle = String(moduleDoc.title || 'apprentissage').trim();
        const questionList = questions.length
            ? questions.map((q) => `${q.index}. ${q.question}`).join('\n')
            : 'Aucune question professeur fournie. Ne crée pas de question.';

        const instructions = [
            `Tu es CondaTuteur, un tuteur vocal de révision intégré à CondaWeb pour JP Vuillet.`,
            `Tu travailles avec ${fullName}, classe ${student.currentClass || 'inconnue'}.`,
            `Leçon: ${moduleTitle}.`,
            `Règles: pose une seule question à la fois, attends la réponse, corrige brièvement, puis continue.`,
            `Utilise exclusivement les questions professeur ci-dessous. Ne crée jamais tes propres questions.`,
            `Ne valide pas après une seule bonne réponse si plusieurs connaissances sont nécessaires.`,
            `Quand la fiche est réellement maîtrisée, dis exactement: "Fiche apprise." puis ajoute sur une nouvelle ligne le marqueur CONDA_LEARNING_VALIDATED.`,
            ``,
            `Questions professeur obligatoires:`,
            questionList,
            ``,
            `Fiche de révision:`,
            lessonText || 'Aucune fiche textuelle disponible. Demande au professeur de fournir une fiche.'
        ].join('\n');

        const fd = new FormData();
        fd.append('sdp', sdp);
        fd.append('session', JSON.stringify({
            type: 'realtime',
            model: String(process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2.1').trim(),
            instructions,
            audio: {
                input: {
                    turn_detection: { type: 'server_vad' }
                },
                output: {
                    voice: String(process.env.OPENAI_REALTIME_VOICE || 'marin').trim()
                }
            }
        }));

        const response = await fetch('https://api.openai.com/v1/realtime/calls', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'OpenAI-Safety-Identifier': String(student._id),
                ...fd.getHeaders()
            },
            body: fd
        });

        const answerSdp = await response.text();
        if (!response.ok) return res.status(response.status).send(answerSdp || `Realtime OpenAI HTTP ${response.status}`);
        res.setHeader('Content-Type', 'application/sdp');
        return res.send(answerSdp);
    } catch (e) {
        console.error('[learning realtime-session]', e);
        return res.status(500).send(e.message || 'Session vocale impossible.');
    }
});

router.post('/transcribe-audio', learningAudioUpload.single('audio'), async (req, res) => {
    const tempPath = req.file?.path || '';
    try {
        const apiKey = String(process.env.OPENAI_API_KEY || '').trim();
        if (!apiKey) return res.status(400).json({ ok: false, error: 'OPENAI_API_KEY absente' });
        if (!req.file || !tempPath) return res.status(400).json({ ok: false, error: 'Audio manquant' });

        const durationMs = Math.max(0, Number(req.body?.durationMs || 0));
        if (durationMs > 47000) {
            return res.status(400).json({ ok: false, error: 'Audio trop long. Maximum 45 secondes.' });
        }

        const stat = fs.statSync(tempPath);
        if (!stat.size || stat.size < 800) return res.status(400).json({ ok: false, error: 'Audio trop court ou vide' });

        const model = String(process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe').trim();
        const form = new FormData();
        form.append('model', model);
        const requestedLanguage = String(req.body?.language || 'fr').trim().toLowerCase();
        form.append('language', /^[a-z]{2}$/.test(requestedLanguage) ? requestedLanguage : 'fr');
        form.append('response_format', 'json');
        const uploadedMime = String(req.file.mimetype || 'audio/webm').split(';')[0] || 'audio/webm';
        form.append('file', fs.createReadStream(tempPath), {
            filename: req.file.originalname || `learning-answer-${Date.now()}.webm`,
            contentType: uploadedMime
        });

        const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                ...form.getHeaders()
            },
            body: form
        });
        const body = await response.json().catch(async () => ({ raw: await response.text().catch(() => '') }));
        if (!response.ok) {
            return res.status(response.status).json({
                ok: false,
                error: String(body?.error?.message || body?.raw || `OpenAI HTTP ${response.status}`).slice(0, 500)
            });
        }

        const text = String(body?.text || '').replace(/\s+/g, ' ').trim();
        return res.json({
            ok: true,
            text: text.slice(0, 4000),
            model,
            durationMs,
            bytes: stat.size
        });
    } catch (e) {
        return res.status(500).json({ ok: false, error: String(e?.message || 'Transcription impossible') });
    } finally {
        if (tempPath) {
            try { fs.unlinkSync(tempPath); } catch (_) {}
        }
    }
});

router.post('/sheet-chat', async (req, res) => {
    try {
        const LearningModule = mongoose.model('LearningModule');
        const Student = mongoose.model('Student');
        const {
            moduleId,
            studentId,
            stepId = '',
            stepIndex = null,
            question = '',
            mode = 'deep'
        } = req.body || {};

        const userQuestion = String(question || '').trim();
        if (!moduleId || !studentId) return res.status(400).json({ error: 'moduleId et studentId requis' });
        if (!userQuestion) return res.status(400).json({ error: 'Question vide' });

        const student = await Student.findById(studentId).lean();
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });

        const classTargets = await buildStudentClassTargets(student);
        const classTargetKeys = new Set(classTargets.map(normalizeTargetKey).filter(Boolean));

        const module = await LearningModule.findById(moduleId);
        if (!module || module.active === false || module.isEnabled === false) return res.status(404).json({ error: 'Module introuvable' });

        const assigned = (module.assignedStudents || []).some(id => String(id) === String(student._id));
        const allowed = assigned || (module.isAllClass && matchesClassTargets(module.targetClassrooms || [], classTargetKeys));
        if (!allowed) return res.status(403).json({ error: "Accès refusé à ce module" });

        const steps = Array.isArray(module.steps) ? module.steps : [];
        let targetStep = null;
        if (stepId) {
            targetStep = steps.find((s) => {
                const type = String(s?.type || '');
                return String(s?.id || '') === String(stepId) && (type === 'sheet' || type === 'video');
            }) || null;
        }
        if (!targetStep && Number.isInteger(Number(stepIndex))) {
            const idx = Math.max(0, Number(stepIndex));
            const byIndex = steps[idx];
            if (byIndex && ['sheet', 'video'].includes(String(byIndex?.type || ''))) targetStep = byIndex;
        }
        if (!targetStep) {
            const completion = (module.completions || []).find(c => String(c?.studentId || '') === String(student._id));
            const idx = Math.max(0, Number(completion?.currentStep || 0));
            const byCurrent = steps[idx];
            if (byCurrent && ['sheet', 'video'].includes(String(byCurrent?.type || ''))) targetStep = byCurrent;
        }
        if (!targetStep) return res.status(400).json({ error: 'Aucune ressource active trouvée.' });

        const sourceType = String(targetStep?.type || '');
        let sourceText = sourceType === 'video'
            ? String(targetStep?.videoTranscript || targetStep?.materialText || '').trim()
            : collectSheetSourceText(targetStep);
        if (isInvalidCourseText(sourceText)) sourceText = '';
        if (!sourceText && sourceType === 'sheet') {
            const sheetUrl = String(targetStep?.sheetUrl || '').trim();
            if (sheetUrl) {
                try {
                    sourceText = String(await extractSheetTextFromUrl(sheetUrl) || '').trim();
                } catch (_) {}
            }
        }
        if (isInvalidCourseText(sourceText)) sourceText = '';
        const safeMode = String(mode || 'deep').toLowerCase() === 'strict' ? 'strict' : 'deep';
        const hasCourseContext = !isInvalidCourseText(sourceText);
        const contextText = hasCourseContext ? sourceText.slice(0, 18000) : '';
        const systemInstruction = hasCourseContext
            ? (safeMode === 'strict'
                ? "Tu es un assistant pédagogique. Réponds uniquement avec les informations du cours fourni. Si une information n'est pas dans le cours, dis clairement que le cours ne le précise pas."
                : "Tu es un assistant pédagogique pour élèves de lycée. Utilise d'abord le cours fourni, puis élargis intelligemment avec culture générale claire, simple et rigoureuse. Reste concret, structuré, sans jargon inutile.")
            : "Tu es un professeur d'histoire-géographie pour collège et lycée. Réponds à la question de l'élève clairement, avec pédagogie, en français simple, sans inventer des chiffres précis non sûrs.";

        const prompt = hasCourseContext
            ? [
                `Titre module: ${String(module.title || '').trim() || 'Apprentissage'}`,
                `Étape source: ${String(targetStep.title || '').trim() || (sourceType === 'video' ? 'Vidéo' : 'Fiche')}`,
                'Cours (source principale):',
                contextText,
                '',
                `Question élève: ${userQuestion}`,
                '',
                safeMode === 'strict'
                    ? "Consignes réponse: 4-8 lignes, en français simple, citer brièvement la partie du cours utilisée."
                    : "Consignes réponse: 6-10 lignes, en français simple, 1) réponse directe, 2) explication, 3) exemple concret, 4) lien avec le cours."
            ].join('\n')
            : [
                `Titre module: ${String(module.title || '').trim() || 'Apprentissage'}`,
                `Étape source: ${String(targetStep.title || '').trim() || (sourceType === 'video' ? 'Vidéo' : 'Fiche')}`,
                "Contexte: la fiche liée est une image/photo sans texte exploitable automatiquement.",
                `Question élève: ${userQuestion}`,
                '',
                "Consignes réponse: réponds comme un professeur d'histoire-géographie de collège/lycée, en 5 à 8 lignes, avec une réponse directe puis une explication simple."
            ].join('\n');

        let answer = '';
        try {
            answer = await AIEngine.ask(prompt, systemInstruction);
        } catch (_) {
            answer = '';
        }
        let clean = String(answer || '').trim();
        if (!clean || clean === 'ERROR_KEY' || clean === '[]') {
            const fallbackLines = contextText
                .split('\n')
                .map((l) => String(l || '').trim())
                .filter((l) => l && !isInvalidCourseText(l))
                .slice(0, 3);
            const fallback = fallbackLines.join(' ').trim();
            clean = fallback
                ? `Rappel du cours: ${fallback.slice(0, 900)}`
                : buildOfflineTutorAnswer(userQuestion);
        }

        const sid = String(student._id);
        const now = new Date();
        const rows = Array.isArray(module.completions) ? [...module.completions] : [];
        const idx = rows.findIndex((c) => String(c?.studentId || '') === sid);
        const previous = idx >= 0 ? (typeof rows[idx]?.toObject === 'function' ? rows[idx].toObject() : rows[idx]) : null;
        let chatMeta = previous || {};
        try {
            chatMeta = await ensureLearningChatDoc({ moduleDoc: module, student, previous });
        } catch (_) {
            chatMeta = previous || {};
        }
        const oldLog = String(chatMeta?.chatLogText || previous?.chatLogText || '').trim();
        const lineHeader = `[${now.toISOString()}] ${sourceType === 'video' ? 'VIDÉO' : 'FICHE'} - ${String(targetStep?.title || '').trim() || 'Source'}`;
        const block = [
            lineHeader,
            `Élève: ${userQuestion}`,
            `IA: ${clean}`,
            ''
        ].join('\n');
        const nextLog = `${oldLog}${oldLog ? '\n' : ''}${block}`.slice(-120000);

        const patch = {
            ...(previous || {}),
            studentId: student._id,
            currentStep: Number(previous?.currentStep ?? 0),
            lastUpdateAt: now,
            chatDocId: String(chatMeta?.chatDocId || ''),
            chatDocUrl: String(chatMeta?.chatDocUrl || ''),
            chatDocEmbedUrl: String(chatMeta?.chatDocEmbedUrl || ''),
            chatDocRevisionCount: Math.max(0, Number(previous?.chatDocRevisionCount || 0)),
            chatDocRevisionAt: previous?.chatDocRevisionAt || null,
            chatLogText: nextLog
        };

        if (patch.chatDocId) {
            try {
                const header = [
                    `Journal chat IA - ${String(module.title || 'Apprentissage')}`,
                    `Élève: ${String(student.firstName || '').trim()} ${String(student.lastName || '').trim()}`.trim(),
                    `Classe: ${String(student.currentClass || '').trim() || '-'}`,
                    '',
                    '---',
                    ''
                ].join('\n');
                await ProfDrive.replaceGoogleDocContent(patch.chatDocId, `${header}${nextLog}`.trim());
                const stats = await ProfDrive.getGoogleDocStats(patch.chatDocId);
                patch.chatDocRevisionCount = Number(stats?.revisionCount || 0);
                patch.chatDocRevisionAt = stats?.lastRevisionAt || now;
            } catch (_) {}
        }

        if (idx >= 0) rows[idx] = patch;
        else rows.push(patch);
        module.completions = rows;
        await module.save();

        return res.json({
            ok: true,
            mode: safeMode,
            answer: clean,
            sourceTitle: String(targetStep?.title || (sourceType === 'video' ? 'Vidéo' : 'Fiche')).trim(),
            sourceType,
            chatDocUrl: String(patch?.chatDocUrl || ''),
            chatDocId: String(patch?.chatDocId || '')
        });
    } catch (e) {
        return res.status(200).json({
            ok: false,
            answer: buildOfflineTutorAnswer(req?.body?.question || ''),
            error: String(e?.message || 'Erreur interne')
        });
    }
});

router.post('/validate-synonym', async (req, res) => {
    try {
        const LearningModule = mongoose.model('LearningModule');
        const Student = mongoose.model('Student');
        const {
            moduleId,
            studentId,
            question = '',
            expectedAnswer = '',
            studentAnswer = '',
            missingWords = []
        } = req.body || {};

        const q = String(question || '').trim();
        const expected = String(expectedAnswer || '').trim();
        const answer = String(studentAnswer || '').trim();
        const miss = Array.isArray(missingWords) ? missingWords.map((x) => String(x || '').trim()).filter(Boolean) : [];
        if (!moduleId || !studentId) return res.status(400).json({ error: 'moduleId et studentId requis' });
        if (!q || !expected || !answer) return res.status(400).json({ error: 'question, expectedAnswer et studentAnswer requis' });

        const student = await Student.findById(studentId).lean();
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });

        const classTargets = await buildStudentClassTargets(student);
        const classTargetKeys = new Set(classTargets.map(normalizeTargetKey).filter(Boolean));
        const module = await LearningModule.findById(moduleId).lean();
        if (!module || module.active === false || module.isEnabled === false) return res.status(404).json({ error: 'Module introuvable' });
        const assigned = (module.assignedStudents || []).some((id) => String(id) === String(student._id));
        const allowed = assigned || (module.isAllClass && matchesClassTargets(module.targetClassrooms || [], classTargetKeys));
        if (!allowed) return res.status(403).json({ error: "Accès refusé à ce module" });

        const prompt = [
            "Tu vérifies une réponse d'élève.",
            `Question: ${q}`,
            `Réponse attendue (prof): ${expected}`,
            `Réponse élève: ${answer}`,
            miss.length ? `Mots-clés manquants détectés automatiquement: ${miss.join(', ')}` : '',
            "",
            "Décide si la réponse élève est sémantiquement correcte (synonyme, reformulation, paraphrase acceptable).",
            "Réponds en JSON strict: {\"accept\": true|false, \"reason\": \"courte justification\"}"
        ].filter(Boolean).join('\n');

        const raw = await AIEngine.ask(prompt, "Tu es un correcteur pédagogique strict mais juste.");
        const decision = parseAiSynonymDecision(raw);
        return res.json({
            ok: true,
            accept: Boolean(decision.accept),
            reason: String(decision.reason || '')
        });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

// ==========================================
// SUPERFICHE COLLABORATIVE (2NDE / SECONDE)
// ==========================================

const splitHtmlIntoSections = (html = '', fallbackText = '') => {
    const rawHtml = String(html || '').trim();
    if (!rawHtml) {
        const raw = String(fallbackText || '').replace(/\r/g, '').trim();
        if (!raw) return [];
        const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines.length === 0) return [];
        return lines.map((chunk, idx) => ({
            paragraphId: `p_${idx}`,
            title: chunk.split('\n')[0]?.slice(0, 60) || `Section ${idx + 1}`,
            baseText: chunk,
            baseHtml: '',
            order: idx,
            romanPart: '',
            subpart: '',
            authorRole: 'teacher',
            baseComments: [],
            contributions: []
        }));
    }

    const blockRegex = /<(div|p)[^>]*>([\s\S]*?)<\/\1>/gi;
    const blocks = [];
    let match;
    while ((match = blockRegex.exec(rawHtml)) !== null) {
        blocks.push(match[0]);
    }
    if (blocks.length === 0) {
        return [{
            paragraphId: 'p_0',
            title: 'Fiche de cours',
            baseText: fallbackText || rawHtml.replace(/<[^>]+>/g, ' ').trim(),
            baseHtml: rawHtml,
            order: 0,
            romanPart: '',
            subpart: '',
            authorRole: 'teacher',
            baseComments: [],
            contributions: []
        }];
    }

    const sections = [];
    let currentHtml = [];
    let currentTitle = '';
    let currentRoman = '';
    let currentSubpart = '';
    let inQcm = false;

    for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        const textOnly = block.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (!textOnly) continue;

        const isChapter = /^(?:CH\d+:|CHAPITRE\s*\d*)/i.test(textOnly);
        const isRomanHeading = /^[IVX]+[\.\-\)]\s*/i.test(textOnly);
        const isNumberedSubpart = /^\d+[\.\-\)]\s*/i.test(textOnly);
        const isLetterSubpart = /^[A-Z][\.\-\)]\s*/i.test(textOnly) && !/^[IVX]+[\.\-\)]\s*/i.test(textOnly);
        const isSubpart = isNumberedSubpart || isLetterSubpart;
        const isQcmHeader = /^QCM\s+DE\s+RÉVISION/i.test(textOnly);

        if (isQcmHeader) inQcm = true;

        let shouldSplit = false;

        if (inQcm) {
            if (isQcmHeader && currentHtml.length > 0) {
                shouldSplit = true;
            }
        } else if (isRomanHeading) {
            if (currentHtml.length > 0 && !currentHtml.every(b => /^(?:CH\d+:|CHAPITRE\s*\d*)/i.test(b.replace(/<[^>]+>/g, ' ').trim()))) {
                shouldSplit = true;
            }
        } else if (isSubpart) {
            const hasSubpartAlready = currentHtml.some(b => {
                const t = b.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                return (/^\d+[\.\-\)]\s*/i.test(t) || (/^[A-Z][\.\-\)]\s*/i.test(t) && !/^[IVX]+[\.\-\)]\s*/i.test(t)));
            });
            if (hasSubpartAlready) {
                shouldSplit = true;
            }
        }

        if (shouldSplit) {
            sections.push({
                paragraphId: `p_${sections.length}`,
                title: currentTitle || `Section ${sections.length + 1}`,
                romanPart: currentRoman,
                subpart: currentSubpart,
                baseHtml: currentHtml.join(''),
                baseText: currentHtml.map(b => b.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'),
                order: sections.length,
                authorRole: 'teacher',
                baseComments: [],
                contributions: []
            });
            currentHtml = [block];
            if (isRomanHeading) {
                const rMatch = textOnly.match(/^([IVX]+)/i);
                currentRoman = rMatch ? rMatch[1].toUpperCase() : '';
                currentSubpart = '';
                currentTitle = textOnly;
            } else if (isSubpart) {
                const sMatch = textOnly.match(/^([0-9]+|[A-Z])/i);
                currentSubpart = sMatch ? sMatch[1].toUpperCase() : '';
                currentTitle = textOnly;
            } else if (isQcmHeader) {
                currentRoman = '';
                currentSubpart = '';
                currentTitle = 'QCM DE RÉVISION';
            } else {
                currentTitle = textOnly;
            }
        } else {
            if (isRomanHeading) {
                const rMatch = textOnly.match(/^([IVX]+)/i);
                currentRoman = rMatch ? rMatch[1].toUpperCase() : '';
            } else if (isSubpart) {
                const sMatch = textOnly.match(/^([0-9]+|[A-Z])/i);
                currentSubpart = sMatch ? sMatch[1].toUpperCase() : '';
            }
            if (!currentTitle && textOnly && !isChapter) currentTitle = textOnly;
            else if (isSubpart && (!currentTitle || isRomanHeading)) currentTitle = textOnly;
            currentHtml.push(block);
        }
    }

    if (currentHtml.length > 0) {
        sections.push({
            paragraphId: `p_${sections.length}`,
            title: currentTitle || `Section ${sections.length + 1}`,
            romanPart: inQcm ? '' : currentRoman,
            subpart: inQcm ? '' : currentSubpart,
            baseHtml: currentHtml.join(''),
            baseText: currentHtml.map(b => b.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'),
            order: sections.length,
            authorRole: 'teacher',
            baseComments: [],
            contributions: []
        });
    }

    return sections;
};

router.get('/:moduleId/collaborative-sheet/:stepId', async (req, res) => {
    try {
        const LearningModule = mongoose.model('LearningModule');
        const Student = mongoose.model('Student');
        const { moduleId, stepId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(moduleId)) return res.status(404).json({ error: 'Module ID invalide' });
        const studentId = String(req.query.studentId || '').trim();
        const student = studentId && mongoose.Types.ObjectId.isValid(studentId) ? await Student.findById(studentId).lean() : null;
        const rawClass = String(req.query.classroom || student?.currentClass || '').trim();
        const classroom = rawClass ? rawClass.toUpperCase() : '';
        const classFilter = classroom ? { $regex: new RegExp(`^${classroom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } : { $in: ['', null] };

        const module = await LearningModule.findById(moduleId).lean();
        if (!module) return res.status(404).json({ error: 'Module introuvable' });

        const steps = module.steps || [];
        const masterStep = steps.find((s) => s?.isGeneralSheetMaster === true);
        const requestedStep = steps.find((s) => String(s?.id) === String(stepId));

        let step = requestedStep;
        if (!step || step.informationalOnly || stepId === 'superfiche' || /plan\s+du\s+cours/i.test(step.title || '')) {
            step = masterStep || step || steps.find((s) => s?.type === 'sheet');
        } else if (masterStep && (!step.sheetTextHtml || step.sheetTextHtml.length < 150) && (masterStep.sheetTextHtml?.length || 0) > 250) {
            step = masterStep;
        }
        if (!step) return res.status(404).json({ error: 'Étape de fiche introuvable' });

        const targetStepId = String(step.id || stepId);
        let sheet = await CollaborativeSheet.findOne({ moduleId, stepId: targetStepId, classroom: classFilter }).lean();

        if (!sheet) {
            const initialParagraphs = splitHtmlIntoSections(step.sheetTextHtml, step.sheetText);
            const created = await CollaborativeSheet.create({
                moduleId,
                stepId: targetStepId,
                classroom,
                baseSheetHtml: String(step.sheetTextHtml || ''),
                baseSheetText: String(step.sheetText || ''),
                paragraphs: initialParagraphs,
                updatedAt: new Date()
            });
            sheet = created.toObject();
        } else if (step.sheetTextHtml && (
            sheet.baseSheetHtml !== step.sheetTextHtml ||
            sheet.paragraphs?.length < 3 ||
            sheet.paragraphs.some(p => !p.baseHtml || (p.title?.startsWith('CH') && p.baseHtml.length < 60) || (!p.subpart && /^\s*(\d+|[A-Z])[\.\-\)]/m.test(p.baseText)))
        )) {
            const freshSections = splitHtmlIntoSections(step.sheetTextHtml, step.sheetText);
            const existingContribsByPId = new Map();
            (sheet.paragraphs || []).forEach(p => {
                if (p.contributions?.length) existingContribsByPId.set(String(p.paragraphId), p.contributions);
            });
            freshSections.forEach(s => {
                if (existingContribsByPId.has(String(s.paragraphId))) {
                    s.contributions = existingContribsByPId.get(String(s.paragraphId));
                }
            });
            await CollaborativeSheet.updateOne(
                { _id: sheet._id },
                {
                    $set: {
                        paragraphs: freshSections,
                        baseSheetHtml: String(step.sheetTextHtml || ''),
                        baseSheetText: String(step.sheetText || ''),
                        updatedAt: new Date()
                    }
                }
            );
            sheet = await CollaborativeSheet.findById(sheet._id).lean();
        }

        return res.json({ ok: true, sheet, stepTitle: step.title || module.title });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

router.post('/:moduleId/collaborative-sheet/:stepId/contribution', async (req, res) => {
    try {
        const { moduleId, stepId } = req.params;
        const {
            paragraphId,
            contributionId,
            text,
            html,
            color = '#fef3c7',
            studentId,
            studentName,
            studentFirstName,
            classroom = ''
        } = req.body || {};

        if (!paragraphId || (!text && !html) || !studentId) {
            return res.status(400).json({ error: 'paragraphId, contenu (text ou html) et studentId requis' });
        }

        const rawClass = String(classroom || '').trim();
        const cleanClass = rawClass ? rawClass.toUpperCase() : '';
        const classFilter = cleanClass ? { $regex: new RegExp(`^${cleanClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } : { $in: ['', null] };

        let sheet = await CollaborativeSheet.findOne({ moduleId, stepId, classroom: classFilter });
        if (!sheet) {
            sheet = await CollaborativeSheet.create({
                moduleId,
                stepId,
                classroom: cleanClass,
                paragraphs: [],
                updatedAt: new Date()
            });
        }

        const cleanText = String(text || '').trim();
        const cleanHtml = String(html || cleanText).trim();

        let paragraph = (sheet.paragraphs || []).find((p) => String(p.paragraphId) === String(paragraphId));
        if (!paragraph) {
            // Créer la section si elle n'existe pas encore
            paragraph = {
                paragraphId: String(paragraphId),
                title: 'Section complémentaire',
                baseText: '',
                baseHtml: '',
                order: (sheet.paragraphs || []).length,
                authorRole: 'student',
                createdById: studentId,
                createdByName: studentName || 'Élève',
                baseComments: [],
                contributions: []
            };
            sheet.paragraphs.push(paragraph);
        }

        let existingContrib = null;
        if (contributionId) {
            existingContrib = (paragraph.contributions || []).find(
                (c) => String(c.contributionId) === String(contributionId) || String(c._id) === String(contributionId)
            );
        } else {
            existingContrib = (paragraph.contributions || []).find(
                (c) => String(c.studentId) === String(studentId)
            );
        }

        if (existingContrib) {
            existingContrib.text = cleanText;
            existingContrib.html = cleanHtml;
            existingContrib.color = color || existingContrib.color || '#fef3c7';
            existingContrib.studentName = studentName || existingContrib.studentName;
            existingContrib.studentFirstName = studentFirstName || existingContrib.studentFirstName;
            existingContrib.updatedAt = new Date();
        } else {
            paragraph.contributions.push({
                contributionId: `c_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
                anchorId: String(paragraphId),
                studentId,
                studentName: studentName || 'Élève',
                studentFirstName: studentFirstName || (studentName ? studentName.split(' ')[0] : 'Élève'),
                text: cleanText,
                html: cleanHtml,
                color: color || '#fef3c7',
                createdAt: new Date(),
                updatedAt: new Date(),
                comments: []
            });
        }

        sheet.updatedAt = new Date();
        await sheet.save();

        return res.json({ ok: true, sheet });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

router.delete('/:moduleId/collaborative-sheet/:stepId/contribution/:contribId', async (req, res) => {
    try {
        const { moduleId, stepId, contribId } = req.params;
        const studentId = String(req.query.studentId || '').trim();
        const classroom = String(req.query.classroom || '').trim();
        const cleanClass = classroom ? classroom.toUpperCase() : '';
        const classFilter = cleanClass ? { $regex: new RegExp(`^${cleanClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } : { $in: ['', null] };

        const sheet = await CollaborativeSheet.findOne({ moduleId, stepId, classroom: classFilter });
        if (!sheet) return res.status(404).json({ error: 'Fiche introuvable' });

        let found = false;
        (sheet.paragraphs || []).forEach((p) => {
            const idx = (p.contributions || []).findIndex(
                (c) => String(c.contributionId) === String(contribId) || String(c._id) === String(contribId)
            );
            if (idx !== -1) {
                p.contributions.splice(idx, 1);
                found = true;
            }
        });

        if (!found) return res.status(404).json({ error: 'Contribution introuvable' });

        sheet.updatedAt = new Date();
        await sheet.save();
        return res.json({ ok: true, sheet });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

router.post('/:moduleId/collaborative-sheet/:stepId/new-paragraph', async (req, res) => {
    try {
        const { moduleId, stepId } = req.params;
        const { text, html, studentId, studentName, studentFirstName, classroom = '' } = req.body || {};
        if (!text && !html) {
            return res.status(400).json({ error: 'text ou html requis' });
        }
        if (!studentId) {
            return res.status(400).json({ error: 'studentId requis' });
        }

        const rawClass = String(classroom || '').trim();
        const cleanClass = rawClass ? rawClass.toUpperCase() : '';
        const classFilter = cleanClass ? { $regex: new RegExp(`^${cleanClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } : { $in: ['', null] };

        let sheet = await CollaborativeSheet.findOne({ moduleId, stepId, classroom: classFilter });
        if (!sheet) {
            sheet = await CollaborativeSheet.create({
                moduleId,
                stepId,
                classroom: cleanClass,
                paragraphs: [],
                updatedAt: new Date()
            });
        }

        const cleanText = String(text || '').trim();
        const cleanHtml = String(html || cleanText).trim();
        const newParagraphId = `p_student_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const order = (sheet.paragraphs || []).length;

        sheet.paragraphs.push({
            paragraphId: newParagraphId,
            title: cleanText.split('\n')[0]?.slice(0, 50) || 'Section complémentaire',
            baseText: '',
            baseHtml: '',
            order,
            authorRole: 'student',
            createdById: studentId,
            createdByName: studentName || 'Élève',
            baseComments: [],
            contributions: [{
                contributionId: `c_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
                anchorId: newParagraphId,
                studentId,
                studentName: studentName || 'Élève',
                studentFirstName: studentFirstName || (studentName ? studentName.split(' ')[0] : 'Élève'),
                text: cleanText,
                html: cleanHtml,
                color: '#fef3c7',
                createdAt: new Date(),
                updatedAt: new Date(),
                comments: []
            }]
        });

        sheet.updatedAt = new Date();
        await sheet.save();

        return res.json({ ok: true, sheet });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

router.post('/:moduleId/collaborative-sheet/:stepId/comment', async (req, res) => {
    try {
        const { moduleId, stepId } = req.params;
        const { paragraphId, contributionId, targetVersionKey, text, authorId, authorName, authorRole = 'student', classroom = '' } = req.body || {};
        if (!paragraphId || (!contributionId && !targetVersionKey) || !text || !authorName) {
            return res.status(400).json({ error: 'paragraphId, contributionId, text et authorName requis' });
        }

        const rawClass = String(classroom || '').trim();
        const cleanClass = rawClass ? rawClass.toUpperCase() : '';
        const classFilter = cleanClass ? { $regex: new RegExp(`^${cleanClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } : { $in: ['', null] };

        const sheet = await CollaborativeSheet.findOne({ moduleId, stepId, classroom: classFilter });
        if (!sheet) return res.status(404).json({ error: 'Fiche collaborative introuvable' });

        const paragraph = (sheet.paragraphs || []).find((p) => String(p.paragraphId) === String(paragraphId));
        if (!paragraph) return res.status(404).json({ error: 'Paragraphe introuvable' });

        const commentItem = {
            authorId: authorId || null,
            authorName: String(authorName || 'Utilisateur').trim(),
            authorRole: authorRole === 'teacher' ? 'teacher' : 'student',
            text: String(text || '').trim(),
            createdAt: new Date()
        };

        const cId = contributionId || targetVersionKey;
        if (cId === 'base') {
            paragraph.baseComments = paragraph.baseComments || [];
            paragraph.baseComments.push(commentItem);
        } else {
            const contrib = (paragraph.contributions || []).find(
                (c) => String(c.contributionId) === String(cId) || String(c._id) === String(cId) || String(c.studentId) === String(cId)
            );
            if (!contrib) return res.status(404).json({ error: 'Contribution introuvable' });
            contrib.comments = contrib.comments || [];
            contrib.comments.push(commentItem);
        }

        sheet.updatedAt = new Date();
        await sheet.save();

        return res.json({ ok: true, sheet });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

module.exports = router;
