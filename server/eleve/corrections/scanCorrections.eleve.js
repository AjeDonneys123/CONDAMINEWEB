const express = require('express');
const { google } = require('googleapis');
const sharp = require('sharp');
const { rateLimit } = require('express-rate-limit');
const { Student, ScanSession, ClassroomScan } = require('../models/eleve.models');
const ProfDrive = require('../../prof/core/drive.prof');
const StructureDrive = require('../../domains/structure/experts/structure.drive');

const router = express.Router();
const oauth = new google.auth.OAuth2();
const domain = 'condamine.edu.ec';
const objectId = /^[a-f0-9]{24}$/i;
const safeScore = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 20;
const scanFileId = (url) => /^\/api\/structure\/proxy\/([\w-]{1,150})$/.exec(String(url || ''))?.[1];
const visibleFor = (entry, id) => entry?.studentVisible === true && String(entry?.studentId) === String(id);
const pagesFor = (entry) => (entry?.pageUrls?.length ? entry.pageUrls : [entry?.originalUrl]).slice(0, 30);

router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/config', (_req, res) => res.json({ clientId: String(process.env.GOOGLE_CLIENT_ID || '').trim() }));
router.use(rateLimit({ limit: 160, windowMs: 60_000, standardHeaders: 'draft-7', legacyHeaders: false, validate: { trustProxy: false } }));
router.use(async (req, res, next) => {
    const audience = String(process.env.GOOGLE_CLIENT_ID || '').trim();
    const credential = /^Bearer ([\w.-]{1,8192})$/i.exec(req.get('Authorization') || '')?.[1];
    if (!audience || !credential) return res.status(401).json({ error: 'Connecte ton compte Google du lycée.' });

    let profile;
    try {
        profile = (await oauth.verifyIdToken({ idToken: credential, audience })).getPayload();
    } catch (_) {
        return res.status(401).json({ error: 'Connexion Google invalide ou expirée.' });
    }
    const email = String(profile?.email || '').trim().toLowerCase();
    if (profile?.email_verified !== true || profile?.hd !== domain || !email.endsWith('@' + domain) || /^test(?:[.@+-]|$)/i.test(email)) {
        return res.status(403).json({ error: 'Utilise ton compte individuel du lycée.' });
    }
    try {
        const ids = await Student.find({ email }, '_id').limit(2).lean();
        if (ids.length !== 1) return res.status(403).json({ error: 'Ce compte ne correspond pas à un dossier élève unique.' });
        req.verifiedStudent = ids[0]._id;
        return next();
    } catch (_) {
        return res.status(503).json({ error: 'Vérification indisponible.' });
    }
});

router.get('/', async (req, res) => {
    try {
        const id = req.verifiedStudent;
        const sessions = await ScanSession.aggregate([
            { $match: { corrections: { $elemMatch: { studentVisible: true, studentId: { $in: [id, String(id)] } } } } },
            { $sort: { date: -1, _id: -1 } },
            { $limit: 30 },
            { $project: {
                date: 1,
                corrections: { $filter: {
                    input: { $map: {
                        input: { $range: [0, { $size: '$corrections' }] },
                        as: 'index',
                        in: { index: '$$index', entry: { $arrayElemAt: ['$corrections', '$$index'] } }
                    } },
                    as: 'row',
                    cond: { $and: [
                        { $eq: ['$$row.entry.studentVisible', true] },
                        { $in: ['$$row.entry.studentId', [id, String(id)]] }
                    ] }
                } }
            } }
        ]);
        const entries = sessions.flatMap(session => session.corrections.filter(({ entry }) => visibleFor(entry, id)).map(({ index, entry }) => ({
            id: String(session._id) + ':' + index,
            date: session.date,
            pageCount: pagesFor(entry).filter(scanFileId).length,
            grade: ['A+', 'A', 'B', 'C'].includes(entry.grade) ? entry.grade : null,
            score20: safeScore(entry.score20) ? entry.score20 : null,
            feedback: String(entry.appreciation || ''),
            questions: Array.isArray(entry.questionFeedback) ? entry.questionFeedback.filter(q => typeof q === 'string') : []
        })));
        return res.json({ entries });
    } catch (_) {
        return res.status(503).json({ error: 'Corrections indisponibles.' });
    }
});

async function readBoundedImage(source) {
    let length = 0;
    const chunks = [];
    const deadline = setTimeout(() => source.destroy(new Error('Image timeout')), 12000);
    try {
        for await (const chunk of source) {
            length += chunk.length;
            if (length > 16 * 1024 * 1024) throw new Error('Image trop grande');
            chunks.push(chunk);
        }
        return Buffer.concat(chunks);
    } finally {
        clearTimeout(deadline);
        source.destroy();
    }
}

router.get('/:sessionId/:correctionIndex/:page', async (req, res) => {
    const { sessionId, correctionIndex, page } = req.params;
    if (!objectId.test(sessionId) || !/^\d{1,7}$/.test(correctionIndex) || !/^\d{1,2}$/.test(page)) return res.sendStatus(404);
    try {
        const session = await ScanSession.findById(sessionId, {
            corrections: { $slice: [Number(correctionIndex), 1] }
        }).lean();
        const entry = session?.corrections?.[0];
        if (!visibleFor(entry, req.verifiedStudent)) return res.sendStatus(404);
        const url = pagesFor(entry).filter(scanFileId)[Number(page)];
        const fileId = scanFileId(url);
        if (!fileId) return res.sendStatus(404);

        // Require a unique recorded owner for the file, never a client-supplied Drive ID.
        const owners = await ClassroomScan.distinct('studentId', { $or: [{ imageUrl: url }, { driveFileId: fileId }] });
        if (owners.length !== 1 || String(owners[0]) !== String(req.verifiedStudent)) return res.sendStatus(404);

        let source;
        try { source = await ProfDrive.getFileStream(fileId); }
        catch (_) { source = await StructureDrive.getFileStream(fileId); }
        const jpeg = await sharp(await readBoundedImage(source), { limitInputPixels: 30_000_000 })
            .rotate().resize(1900, 1900, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
        return res.type('image/jpeg').set('X-Content-Type-Options', 'nosniff').send(jpeg);
    } catch (_) {
        return res.sendStatus(503);
    }
});

module.exports = router;
