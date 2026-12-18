const express = require('express');
const { verifyTeacher, verifyStudent, studentInTeacherScope } = require('./progressAuth');
const { parsePolicy } = require('./parentalAccessPolicy');
const Access = require('./parentalAccess.service');
const prof = express.Router();
const eleve = express.Router();
const route = fn => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { await fn(req, res); }
    catch (_) { res.status(503).json({ error: 'Le contrôle du temps est momentanément indisponible.' }); }
};

async function teacherScope(req, res) {
    const teacherId = verifyTeacher(Access.readBearer(req));
    if (!teacherId) res.status(401).json({ error: 'Reconnexion au compte Google de l’établissement nécessaire.' });
    else if (!Access.validId(req.params.studentId) || !await studentInTeacherScope(teacherId, req.params.studentId)) {
        res.status(404).json({ error: 'Élève introuvable dans vos classes.' });
    } else return teacherId;
    return null;
}

prof.get('/:studentId', route(async (req, res) => {
    if (await teacherScope(req, res)) res.json(await Access.readPolicy(req.params.studentId));
}));

prof.patch('/:studentId', route(async (req, res) => {
    const teacherId = await teacherScope(req, res);
    if (!teacherId) return;
    const policy = parsePolicy(req.body);
    if (!policy) return res.status(400).json({ error: 'Choisissez une durée entière de 1 à 1 440 minutes par jour.' });
    res.json(await Access.setPolicy(req.params.studentId, policy, teacherId));
}));

eleve.get('/', route(async (req, res) => {
    const token = Access.readBearer(req);
    const pupil = verifyStudent(token);
    if (pupil) return res.json(await Access.readPupil(pupil));
    const legacy = Access.verifyStatusToken(token);
    if (!legacy) return res.status(401).json({ error: 'Reconnecte-toi avec ton compte Google du lycée.' });
    const restricted = (await Access.readPolicy(legacy)).mode !== 'unlimited';
    res.json({ blocked: restricted, sessionVerified: false, reconnectRequired: restricted });
}));

eleve.post('/tick', route(async (req, res) => {
    const pupil = verifyStudent(Access.readBearer(req));
    if (!pupil) return res.status(401).json({ error: 'Reconnecte-toi avec ton compte Google du lycée.' });
    if (typeof req.body?.active !== 'boolean') return res.status(400).json({ error: 'État d’activité invalide.' });
    res.json(await Access.tick(pupil, req.body.active));
}));

module.exports = { prof, eleve };
