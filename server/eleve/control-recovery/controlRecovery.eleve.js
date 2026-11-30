const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const { Student, ControlRecovery, Homework, ClassroomScan } = require('../models/eleve.models');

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
        const doc = await ControlRecovery.create({
            studentId,
            title: assignment.title.slice(0, 160),
            subject: 'CORRECTION CONDAAPP',
            submissionMode: 'photo',
            uploadedPhotoUrl: urls[0] || '',
            uploadedPhotoUrls: urls,
            nextCourseNote: `CONDAAPP_CORRECTION|T${term}|${assignment.key}`,
            phase: 1,
            status: 'done',
            completedAt: new Date()
        });
        res.json({ ok: true, id: String(doc._id) });
    } catch (e) {
        res.status(500).json({ error: e.message });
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
