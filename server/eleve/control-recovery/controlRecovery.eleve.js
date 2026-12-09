const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const AIEngine = require('../../core/ai.engine');
const OCREngine = require('../../core/ocr.engine');
const router = express.Router();
const { Student, ControlRecovery, Homework, ClassroomScan, Submission } = require('../models/eleve.models');

const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'recoveries');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({ dest: uploadDir });
const uploadBatch = multer({ dest: uploadDir });

function finalizeUpload(file) {
    const ext = path.extname(file.originalname || '') || '.jpg';
    const finalName = `${file.filename}${ext}`;
    const finalPath = path.join(uploadDir, finalName);
    fs.renameSync(file.path, finalPath);
    return `/uploads/recoveries/${finalName}`;
}

async function extractUploadedText(urls = []) {
    const pages = [];
    for (const url of urls) {
        const localPath = path.join(process.cwd(), 'public', String(url || '').replace(/^\//, '').replace(/^uploads\//, 'uploads/'));
        if (!fs.existsSync(localPath)) continue;
        const result = await OCREngine.extractText(fs.readFileSync(localPath).toString('base64'));
        const text = String(result?.filteredText || result?.text || '').trim();
        if (text) pages.push(text);
    }
    return pages.join('\n\n--- PAGE SUIVANTE ---\n\n').slice(0, 24000);
}

async function askJson(prompt, system, fallback, feature) {
    try {
        const raw = await AIEngine.ask(prompt, system, {
            route: 'eleve-control-recovery',
            feature,
            temperature: 0.1,
            maxOutputTokens: 1800,
            responseMimeType: 'application/json'
        });
        return AIEngine.sanitizeJSON(raw) || fallback;
    } catch (error) {
        console.warn(`[Correction IA] ${feature}:`, error?.message || error);
        return fallback;
    }
}

const classLevel = (student) => {
    const cls = normalizeClass(student?.currentClass);
    if (/^5/.test(cls)) return '5e';
    if (/^3/.test(cls)) return '3e';
    return cls || 'collège';
};

async function applyHalfPointBonus(student, assignment, assignmentKey) {
    let updatedGrade = '';
    if (assignment?.type === 'homework') {
        const homeworkId = assignmentKey.split(':')[1];
        const submission = await Submission.findOne({ studentId: student._id, homeworkId }).sort({ createdAt: -1 });
        if (submission) {
            const rawGrade = String(submission.grade || submission.revisedGrade || '').trim();
            const match = rawGrade.match(/(\d+(?:[.,]\d+)?)/);
            if (match) {
                const next = Math.min(20, Number(match[1].replace(',', '.')) + 0.5);
                updatedGrade = `${next.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}/20`;
                submission.revisedGrade = updatedGrade;
                submission.grade = updatedGrade;
                await submission.save();
            }
        }
    }
    await Student.findByIdAndUpdate(student._id, {
        $set: {
            pendingCorrectionBonus: {
                assignmentKey,
                assignmentTitle: assignment?.title || 'Devoir corrigé',
                bonus: 0.5,
                updatedGrade,
                validatedAt: new Date(),
                needsTeacherSync: true
            }
        }
    });
    return updatedGrade;
}

function cleanQuestionRow(row = {}) {
    return {
        question: String(row?.question || '').trim().slice(0, 500),
        expectedAnswer: String(row?.expectedAnswer || '').trim().slice(0, 1200),
        expectedKeywords: Array.isArray(row?.expectedKeywords)
            ? row.expectedKeywords.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 12)
            : String(row?.expectedKeywords || '')
                .split(',')
                .map((k) => String(k || '').trim())
                .filter(Boolean)
                .slice(0, 12),
        studentAnswer: String(row?.studentAnswer || '').trim().slice(0, 2000),
        oralPreferred: row?.oralPreferred !== false
    };
}

const normalizeClass = (value) => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase();

async function correctionOptionsFor(student, requestedTerm = 2) {
    const term = [1, 2, 3].includes(Number(requestedTerm)) ? Number(requestedTerm) : 2;
    const studentId = String(student?._id || '');
    const studentClass = normalizeClass(student?.currentClass);

    // Le T2 vient de commencer : les scans réalisés aujourd'hui en sont les premiers devoirs.
    if (term === 2) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);
        await ClassroomScan.updateMany(
            { createdAt: { $gte: today, $lt: tomorrow }, term: { $ne: 2 } },
            { $set: { term: 2 } }
        );
    }

    const [homeworks, scans] = await Promise.all([
        Homework.find({ term, isEnabled: { $ne: false }, isPunishment: { $ne: true } }).sort({ createdAt: 1 }).lean(),
        ClassroomScan.find({
            term,
            $or: [
                { studentId: student._id },
                { classId: student.classId },
                { className: student.currentClass }
            ]
        }).sort({ createdAt: 1 }).lean()
    ]);

    const homeworkOptions = homeworks.filter((homework) => {
        const assigned = (homework.assignedStudents || []).some((id) => String(id) === studentId);
        if (assigned) return true;
        if (!homework.isAllClass) return false;
        const targets = Array.isArray(homework.targetClassrooms) ? homework.targetClassrooms : [];
        return targets.length === 0 || targets.some((target) => normalizeClass(target) === studentClass);
    }).map((homework) => ({
        key: `homework:${homework._id}`,
        type: 'homework',
        title: String(homework.title || homework.name || 'Devoir').trim(),
        createdAt: homework.createdAt
    }));

    const scanGroups = new Map();
    scans.forEach((scan) => {
        const rawKey = String(scan.assignmentInstanceId || scan.assignmentId || scan.assignmentName || scan.homeworkNumber || scan._id);
        if (!scanGroups.has(rawKey)) scanGroups.set(rawKey, scan);
    });
    const scanOptions = Array.from(scanGroups.entries()).map(([groupKey, scan], index) => ({
        key: `scan:${groupKey}`,
        type: 'scan',
        title: `Scan ${index + 1} · ${String(scan.assignmentName || scan.title || 'Devoir').trim()}`,
        createdAt: scan.createdAt
    }));

    return { term, options: [...homeworkOptions, ...scanOptions] };
}

router.get('/list/:studentId', async (req, res) => {
    try {
        const studentId = String(req.params.studentId || '').trim();
        const rows = await ControlRecovery.find({ studentId }).sort({ updatedAt: -1 }).lean();
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/correction-options/:studentId', async (req, res) => {
    try {
        const student = await Student.findById(String(req.params.studentId || '').trim()).lean();
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });
        res.json(await correctionOptionsFor(student, req.query?.term));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/create', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const student = await Student.findById(studentId).lean();
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });
        const doc = await ControlRecovery.create({
            studentId,
            title: String(req.body?.title || '').trim().slice(0, 160),
            subject: String(req.body?.subject || '').trim().slice(0, 80),
            selfQuestions: [{
                question: '',
                expectedAnswer: '',
                expectedKeywords: [],
                studentAnswer: '',
                oralPreferred: true
            }]
        });
        res.json({ ok: true, item: doc });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/upload-photo', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Fichier manquant' });
        res.json({ ok: true, url: finalizeUpload(req.file) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/submit-correction', uploadBatch.array('files', 6), async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const student = await Student.findById(studentId).lean();
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });
        const assignmentKey = String(req.body?.assignmentKey || '').trim();
        const { term, options } = await correctionOptionsFor(student, req.body?.term);
        const assignment = options.find((option) => option.key === assignmentKey);
        if (!assignment) return res.status(400).json({ error: 'Choisis un devoir attribué pour ce trimestre.' });
        const files = Array.isArray(req.files) ? req.files : [];
        if (files.length === 0) return res.status(400).json({ error: 'Aucune photo envoyée' });
        const urls = files.map(finalizeUpload);
        const alreadyAwarded = await ControlRecovery.findOne({
            studentId,
            subject: 'CORRECTION CONDAAPP',
            assignmentKey,
            awardedBonus: true
        }).lean();
        const transcription = await extractUploadedText(urls);
        const ai = await askJson([
            `Niveau de l'élève : ${classLevel(student)}.`,
            `Devoir corrigé : ${assignment.title}.`,
            'Voici la transcription OCR des pages de correction manuscrites :',
            transcription || '(aucun texte lisible)',
            '',
            "Vérifie si ces pages montrent un véritable travail de correction : erreurs reprises, réponses améliorées, explications ou connaissances corrigées.",
            "Ne valide pas une page vide, illisible, une simple copie du sujet ou quelques mots sans effort réel."
        ].join('\n'), [
            "Tu es un professeur d'histoire-géographie exigeant et juste.",
            'Réponds uniquement en JSON strict :',
            '{"validated":boolean,"score":number,"feedback":"message élève","advice":["conseil 1","conseil 2"]}',
            'score est sur 20. validated vaut true seulement si le travail de correction est réel et suffisant.'
        ].join('\n'), {
            validated: false,
            score: 0,
            feedback: transcription ? "La correction doit être vérifiée de nouveau par l'IA." : "Le texte manuscrit n'est pas assez lisible. Reprends une photo nette et bien cadrée.",
            advice: ['Photographie la page entière avec une bonne lumière.']
        }, 'validate-student-correction');
        const validated = ai?.validated === true && Number(ai?.score || 0) >= 10 && transcription.length >= 40;
        const bonusAwarded = validated && !alreadyAwarded;
        const updatedGrade = bonusAwarded ? await applyHalfPointBonus(student, assignment, assignmentKey) : '';
        const doc = await ControlRecovery.create({
            studentId,
            title: assignment.title.slice(0, 160),
            subject: 'CORRECTION CONDAAPP',
            submissionMode: 'photo',
            uploadedPhotoUrl: urls[0] || '',
            uploadedPhotoUrls: urls,
            nextCourseNote: `CONDAAPP_CORRECTION|T${term}|${assignment.key}`,
            assignmentKey,
            phase: 1,
            status: 'done',
            aiValidated: validated,
            aiScore: Math.max(0, Math.min(20, Number(ai?.score || 0))),
            aiFeedback: String(ai?.feedback || '').slice(0, 1500),
            aiAdvice: Array.isArray(ai?.advice) ? ai.advice.map((item) => String(item).slice(0, 300)).slice(0, 4) : [],
            aiTranscription: transcription,
            awardedBonus: bonusAwarded,
            bonusPoints: bonusAwarded ? 0.5 : 0,
            completedAt: new Date()
        });
        res.json({
            ok: true,
            id: String(doc._id),
            validated,
            bonusAwarded,
            updatedGrade,
            message: bonusAwarded
                ? 'Correction validée : tu as +0,5 sur ton devoir.'
                : validated && alreadyAwarded
                    ? 'Correction validée. Le bonus de ce devoir avait déjà été attribué.'
                    : String(ai?.feedback || "Ta correction n'est pas encore assez complète."),
            advice: doc.aiAdvice
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/rqp-training/generate', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const chapter = String(req.body?.chapter || '').trim().slice(0, 300);
        const student = await Student.findById(studentId).lean();
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });
        if (chapter.length < 3) return res.status(400).json({ error: 'Indique le chapitre sur lequel tu veux travailler.' });
        const level = classLevel(student);
        const isFifth = level === '5e';
        const ai = await askJson([
            `Niveau : ${level}.`,
            `Chapitre demandé : ${chapter}.`,
            isFifth
                ? "Crée un sujet simple de rédaction d'histoire-géographie adapté à une classe de 5e."
                : "Crée un sujet typique de RQP du brevet en histoire-géographie, faisable à la main en 20 à 30 minutes.",
            'Le sujet doit être clair, précis et ne pas donner la réponse.'
        ].join('\n'), [
            "Tu es professeur d'histoire-géographie.",
            'Réponds uniquement en JSON strict :',
            '{"title":"titre","subject":"consigne complète","methodTips":["conseil 1","conseil 2","conseil 3"]}'
        ].join('\n'), {
            title: isFifth ? `Rédaction · ${chapter}` : `RQP Brevet · ${chapter}`,
            subject: isFifth
                ? `Rédige un texte organisé pour expliquer ce que tu as appris dans le chapitre « ${chapter} ». Utilise des exemples précis.`
                : `Dans un développement construit, explique les idées principales du chapitre « ${chapter} » en utilisant des connaissances précises et un plan organisé.`,
            methodTips: ['Prépare un plan au brouillon.', 'Utilise des exemples précis.', 'Relis ton texte avant la photo.']
        }, 'generate-rqp-training');
        res.json({ ok: true, level, kind: isFifth ? 'redaction' : 'rqp', ...ai });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.post('/rqp-training/submit', uploadBatch.array('files', 6), async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const subject = String(req.body?.subject || '').trim().slice(0, 4000);
        const chapter = String(req.body?.chapter || '').trim().slice(0, 300);
        const student = await Student.findById(studentId);
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });
        const files = Array.isArray(req.files) ? req.files : [];
        if (!subject || files.length === 0) return res.status(400).json({ error: 'Sujet ou photo manquant.' });
        const urls = files.map(finalizeUpload);
        const transcription = await extractUploadedText(urls);
        const level = classLevel(student);
        const isFifth = level === '5e';
        const ai = await askJson([
            `Niveau : ${level}.`,
            `Type : ${isFifth ? 'rédaction simple' : 'RQP de type brevet'}.`,
            `Sujet : ${subject}.`,
            'Transcription OCR du travail photographié :',
            transcription || '(aucun texte lisible)',
            '',
            "Évalue si le travail est bien une production manuscrite substantielle et de qualité pour ce niveau.",
            "Sois plutôt exigeant. Si la production ne mérite pas une excellente note, donne clairement les conseils prioritaires pour l'améliorer."
        ].join('\n'), [
            "Tu es un professeur d'histoire-géographie qui corrige une rédaction ou une RQP adaptée au niveau de l'élève.",
            'Réponds uniquement en JSON strict :',
            '{"handwritten":boolean,"qualityValidated":boolean,"score":number,"feedback":"retour détaillé","congratulations":"message si réussi","advice":["conseil 1","conseil 2","conseil 3"]}',
            'score est sur 20. qualityValidated vaut true seulement pour une production manuscrite complète, organisée, précise et de très bonne qualité.'
        ].join('\n'), {
            handwritten: transcription.length >= 80,
            qualityValidated: false,
            score: 0,
            feedback: transcription ? "Le travail est lisible, mais l'évaluation IA doit être relancée." : "La photo ne permet pas de lire suffisamment le travail.",
            congratulations: '',
            advice: ['Prends une photo nette de toute la copie.', 'Rédige un texte complet et organisé.']
        }, 'assess-rqp-training');
        const validated = ai?.handwritten === true && ai?.qualityvalidated === true && Number(ai?.score || 0) >= 15 && transcription.length >= 100;
        const currentPoints = Math.max(0, Math.min(3, Number(student.rqpTrainingPoints || 0)));
        const bonusAwarded = validated && currentPoints < 3;
        if (bonusAwarded) {
            student.rqpTrainingPoints = currentPoints + 1;
            student.trainingStars = Math.max(0, Number(student.trainingStars || 0)) + 1;
            await student.save();
        }
        const doc = await ControlRecovery.create({
            studentId,
            title: `${isFifth ? 'Rédaction' : 'RQP'} · ${chapter || 'Entraînement'}`.slice(0, 160),
            subject: 'RQP TRAINING',
            submissionMode: 'photo',
            uploadedPhotoUrl: urls[0] || '',
            uploadedPhotoUrls: urls,
            typedRedoText: subject,
            status: 'done',
            phase: 1,
            aiValidated: validated,
            aiScore: Math.max(0, Math.min(20, Number(ai?.score || 0))),
            aiFeedback: String(ai?.feedback || '').slice(0, 2000),
            aiAdvice: Array.isArray(ai?.advice) ? ai.advice.map((item) => String(item).slice(0, 300)).slice(0, 5) : [],
            aiTranscription: transcription,
            awardedBonus: bonusAwarded,
            bonusPoints: bonusAwarded ? 1 : 0,
            completedAt: new Date()
        });
        res.json({
            ok: true,
            validated,
            bonusAwarded,
            score: doc.aiScore,
            feedback: doc.aiFeedback,
            advice: doc.aiAdvice,
            message: validated
                ? String(ai?.congratulations || 'Félicitations ! Ta production est de grande qualité.')
                : doc.aiFeedback,
            rqpTrainingPoints: bonusAwarded ? currentPoints + 1 : currentPoints,
            pointsRemaining: Math.max(0, 3 - (bonusAwarded ? currentPoints + 1 : currentPoints))
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.get('/submitted-corrections', async (req, res) => {
    try {
        const classId = String(req.query?.classId || '').trim();
        const className = String(req.query?.className || '').trim();
        const students = await Student.find(classId ? { classId } : className ? { currentClass: className } : {}, 'firstName lastName currentClass classId').lean();
        const studentById = new Map(students.map((student) => [String(student._id), student]));
        const rows = await ControlRecovery.find({ studentId: { $in: students.map((student) => student._id) }, subject: 'CORRECTION CONDAAPP' }).sort({ createdAt: -1 }).lean();
        res.json({ entries: rows.map((row) => {
            const student = studentById.get(String(row.studentId));
            return {
                id: String(row._id),
                studentId: String(row.studentId),
                studentName: `${student?.firstName || ''} ${student?.lastName || ''}`.trim() || 'Élève',
                title: row.title || 'Correction de devoir',
                photoUrls: Array.isArray(row.uploadedPhotoUrls) ? row.uploadedPhotoUrls : [row.uploadedPhotoUrl].filter(Boolean),
                submittedAt: row.createdAt || row.updatedAt
            };
        }) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/mobile-access/:id', async (req, res) => {
    try {
        const doc = await ControlRecovery.findById(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Récupération introuvable' });
        if (!doc.mobileAccessToken) {
            doc.mobileAccessToken = crypto.randomBytes(24).toString('hex');
        }
        doc.mobileAccessEnabledAt = new Date();
        await doc.save();
        res.json({ ok: true, token: doc.mobileAccessToken });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/mobile-session/:token', async (req, res) => {
    try {
        const token = String(req.params.token || '').trim();
        if (!token) return res.status(400).json({ error: 'Token manquant' });
        const doc = await ControlRecovery.findOne({ mobileAccessToken: token }).lean();
        if (!doc) return res.status(404).json({ error: 'Session mobile introuvable' });
        const student = await Student.findById(doc.studentId, 'firstName lastName').lean();
        res.json({
            ok: true,
            item: {
                _id: String(doc._id),
                title: doc.title || 'RÉCUPÉRER CONTRÔLE',
                subject: doc.subject || 'GÉNÉRAL',
                submissionMode: doc.submissionMode || 'photo',
                uploadedPhotoUrl: doc.uploadedPhotoUrl || '',
                uploadedPhotoUrls: Array.isArray(doc.uploadedPhotoUrls) ? doc.uploadedPhotoUrls : [],
                phase: Number(doc.phase || 1)
            },
            student: student || null
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/mobile-upload/:token', uploadBatch.array('files', 6), async (req, res) => {
    try {
        const token = String(req.params.token || '').trim();
        if (!token) return res.status(400).json({ error: 'Token manquant' });
        const doc = await ControlRecovery.findOne({ mobileAccessToken: token });
        if (!doc) return res.status(404).json({ error: 'Session mobile introuvable' });
        const files = Array.isArray(req.files) ? req.files : [];
        if (files.length === 0) return res.status(400).json({ error: 'Aucune photo envoyée' });
        const existing = Array.isArray(doc.uploadedPhotoUrls) ? doc.uploadedPhotoUrls : [];
        if (existing.length + files.length > 6) {
            return res.status(400).json({ error: 'Maximum 6 photos par devoir.' });
        }
        const newUrls = files.map(finalizeUpload);
        doc.submissionMode = 'photo';
        doc.uploadedPhotoUrls = [...existing, ...newUrls].slice(0, 6);
        doc.uploadedPhotoUrl = doc.uploadedPhotoUrls[0] || '';
        if (Number(doc.phase || 1) < 1) doc.phase = 1;
        await doc.save();
        res.json({ ok: true, item: doc });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const doc = await ControlRecovery.findById(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Récupération introuvable' });
        if (doc.teacherValidated === true) {
            return res.status(400).json({ error: 'Impossible de supprimer un devoir déjà validé par le professeur.' });
        }
        await ControlRecovery.findByIdAndDelete(req.params.id);
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/save/:id', async (req, res) => {
    try {
        const doc = await ControlRecovery.findById(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Récupération introuvable' });

        doc.title = String(req.body?.title || doc.title || '').trim().slice(0, 160) || doc.title;
        doc.subject = String(req.body?.subject || doc.subject || '').trim().slice(0, 80) || doc.subject;
        doc.phase = Math.max(1, Math.min(4, Number(req.body?.phase || doc.phase || 1)));
        doc.submissionMode = ['photo', 'keyboard', 'next_course'].includes(String(req.body?.submissionMode || ''))
            ? String(req.body.submissionMode)
            : doc.submissionMode;
        doc.uploadedPhotoUrl = String(req.body?.uploadedPhotoUrl || doc.uploadedPhotoUrl || '').trim().slice(0, 500);
        doc.uploadedPhotoUrls = Array.isArray(req.body?.uploadedPhotoUrls)
            ? req.body.uploadedPhotoUrls.map((url) => String(url || '').trim().slice(0, 500)).filter(Boolean).slice(0, 6)
            : doc.uploadedPhotoUrls;
        if ((!doc.uploadedPhotoUrl || !String(doc.uploadedPhotoUrl).trim()) && Array.isArray(doc.uploadedPhotoUrls) && doc.uploadedPhotoUrls.length > 0) {
            doc.uploadedPhotoUrl = String(doc.uploadedPhotoUrls[0] || '').trim();
        }
        doc.typedRedoText = String(req.body?.typedRedoText || '').trim().slice(0, 12000);
        doc.nextCourseNote = String(req.body?.nextCourseNote || '').trim().slice(0, 1200);
        doc.errorsExplanation = String(req.body?.errorsExplanation || '').trim().slice(0, 12000);
        doc.phase2Mistakes = Array.isArray(req.body?.phase2Mistakes)
            ? req.body.phase2Mistakes.map((row) => ({
                questionNumber: String(row?.questionNumber || '').trim().slice(0, 80),
                whatWasWrong: String(row?.whatWasWrong || '').trim().slice(0, 2000),
                correctionMade: String(row?.correctionMade || '').trim().slice(0, 2000)
            })).filter((row) => row.questionNumber || row.whatWasWrong || row.correctionMade)
            : doc.phase2Mistakes;
        doc.selfQuestions = Array.isArray(req.body?.selfQuestions)
            ? req.body.selfQuestions.map(cleanQuestionRow).filter((row) => row.question || row.expectedAnswer || row.studentAnswer || row.expectedKeywords.length > 0)
            : doc.selfQuestions;
        if (!Array.isArray(doc.selfQuestions) || doc.selfQuestions.length === 0) {
            doc.selfQuestions = [{ question: '', expectedAnswer: '', expectedKeywords: [], studentAnswer: '', oralPreferred: true }];
        }
        doc.status = doc.completedAt ? 'done' : 'todo';
        await doc.save();
        res.json({ ok: true, item: doc });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/complete/:id', async (req, res) => {
    try {
        const doc = await ControlRecovery.findById(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Récupération introuvable' });
        const questionRows = Array.isArray(doc.selfQuestions) ? doc.selfQuestions : [];
        const phase2Mistakes = Array.isArray(doc.phase2Mistakes) ? doc.phase2Mistakes : [];
        const hasRedo = doc.submissionMode === 'photo'
            ? Boolean(doc.uploadedPhotoUrl || (Array.isArray(doc.uploadedPhotoUrls) && doc.uploadedPhotoUrls.length > 0))
            : doc.submissionMode === 'keyboard'
                ? Boolean(String(doc.typedRedoText || '').trim())
                : true;
        const hasErrors = phase2Mistakes.some((row) =>
            String(row?.questionNumber || '').trim()
            && String(row?.whatWasWrong || '').trim()
            && String(row?.correctionMade || '').trim()
        );
        const hasQuestions = questionRows.some((row) => String(row?.question || '').trim() && String(row?.expectedAnswer || '').trim());
        const hasAnswers = questionRows.every((row) => !String(row?.question || '').trim() || Boolean(String(row?.studentAnswer || '').trim()));
        if (!hasRedo || !hasErrors || !hasQuestions || !hasAnswers) {
            const missing = [];
            if (!hasRedo) missing.push('phase1_redo');
            if (!hasErrors) missing.push('phase2_errors');
            if (!hasQuestions) missing.push('phase3_questions');
            if (!hasAnswers) missing.push('phase4_answers');
            return res.status(400).json({
                error: 'Les 4 phases doivent être complétées avant validation.',
                details: {
                    hasRedo,
                    hasErrors,
                    hasQuestions,
                    hasAnswers,
                    questionCount: questionRows.length,
                    phase2MistakeCount: phase2Mistakes.length,
                    submissionMode: doc.submissionMode,
                    missing
                }
            });
        }

        doc.phase = 4;
        doc.status = 'done';
        if (!doc.completedAt) doc.completedAt = new Date();

        if (!doc.awardedBonus) {
            const student = await Student.findById(doc.studentId);
            if (student) {
                if (!Array.isArray(student.behaviorRecords) || student.behaviorRecords.length === 0) {
                    student.behaviorRecords = [{ teacherId: null, crosses: 0, bonuses: 1, weeksToRedemption: 3, nextCrossRemovalAt: null }];
                } else {
                    student.behaviorRecords[0].bonuses = Number(student.behaviorRecords[0].bonuses || 0) + 1;
                }
                student.markModified('behaviorRecords');
                await student.save();
            }
            doc.awardedBonus = true;
        }

        await doc.save();
        res.json({
            ok: true,
            item: doc,
            message: 'Bravo, vous avez terminé le processus de récupération. Votre travail est en cours de validation par le professeur.'
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;
