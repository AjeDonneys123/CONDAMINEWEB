const express = require('express');
const { verifyTeacher, verifyStudent, studentInTeacherScope } = require('./progressAuth');
const { readBearer, ProgressCopy, changeDiagnostic } = require('./progression.service');
const { idOk, clean, studentVisible } = require('./progressionEvidence');

const prof = express.Router();
const eleve = express.Router();
for (const router of [prof, eleve]) router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

const catchFailure = (fn) => async (req, res) => {
    try { await fn(req, res); }
    catch (_) { res.status(500).json({ error: 'Impossible de charger la progression.' }); }
};
const namedRows = copy => copy.diagnostics.map(row => ({
    ...row, evidence: { ...row.evidence, sourceLabel: copy.sourceLabel }
}));

prof.get('/', catchFailure(async (req, res) => {
    const teacherId = verifyTeacher(readBearer(req));
    const studentId = req.query.studentId;
    if (!teacherId) return res.status(401).json({ error: 'Reconnectez-vous avec votre compte Google du lycée.' });
    if (typeof studentId !== 'string' || !idOk(studentId)) return res.status(400).json({ error: 'Élève invalide.' });
    if (!await studentInTeacherScope(teacherId, studentId)) return res.status(404).json({ error: 'Élève introuvable dans vos classes.' });
    const copies = await ProgressCopy.find({ teacherId, studentId })
        .select('diagnostics sourceLabel').sort({ updatedAt: -1 }).limit(100).lean();
    res.json({ diagnostics: copies.flatMap(namedRows) });
}));

prof.patch('/:id', catchFailure(async (req, res) => {
    const teacherId = verifyTeacher(readBearer(req));
    if (!teacherId) return res.status(401).json({ error: 'Reconnectez-vous avec votre compte Google du lycée.' });
    const { id } = req.params;
    const action = req.body?.action;
    const feedback = clean(req.body?.feedback, 1500);
    if (!idOk(id) || !['confirm', 'contest'].includes(action) || (action === 'contest' && !feedback)) {
        return res.status(400).json({ error: 'Action ou commentaire invalide.' });
    }
    const { code, row } = await changeDiagnostic({ teacherId, id, action, feedback });
    if (code === 200) return res.json({ diagnostic: row });
    res.status(code).json({ error: ({
        404: 'Diagnostic introuvable.',
        409: 'Le diagnostic a changé. Actualisez puis réessayez.',
        502: 'Contestation enregistrée. Albert n’a pas pu proposer de révision ; vous pouvez réessayer.'
    })[code] });
}));

eleve.get('/', catchFailure(async (req, res) => {
    const studentId = verifyStudent(readBearer(req));
    if (!studentId) return res.status(401).json({ error: 'Reconnecte-toi avec ton compte Google du lycée.' });
    // Identity comes only from the signed token. Never trust a student ID in the request.
    const copies = await ProgressCopy.find({ studentId, 'diagnostics.status': 'confirmed' })
        .select('diagnostics sourceLabel').sort({ updatedAt: -1 }).limit(100).lean();
    res.json({ diagnostics: copies.flatMap(copy => namedRows(copy)
        .filter(row => row.status === 'confirmed').map(studentVisible)) });
}));

module.exports = { prof, eleve };
