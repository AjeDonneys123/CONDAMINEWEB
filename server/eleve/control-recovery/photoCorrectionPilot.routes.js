const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { Readable } = require('node:stream');
const sharp = require('sharp');
const { google } = require('googleapis');
const pilot = require('../../services/photoCorrectionPilot');
const { sendMail } = require('../../services/punishmentMailer');

const router = express.Router();
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 6, fields: 0, parts: 7 },
}).array('files', 6);
const limit = rateLimit({ windowMs: 15 * 60 * 1000, max: 6, standardHeaders: true,
    legacyHeaders: false, message: { error: 'Trop de tentatives de dépôt pilote.' } });

function getDrive() {
    const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_REDIRECT_URI } = process.env;
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) throw new Error('missing-drive-credentials');
    const auth = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);
    auth.setCredentials({ refresh_token: GOOGLE_REFRESH_TOKEN });
    return google.drive({ version: 'v3', auth });
}

router.post('/submit', (req, res, next) => {
    const options = pilot.config();
    if (!options) return res.sendStatus(404);
    res.locals.photoPilotOptions = options;
    next();
}, limit, (req, res, next) => {
    const code = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
    if (!pilot.authorized(code, res.locals.photoPilotOptions.code)) {
        return res.status(403).json({ error: 'Code du pilote invalide.' });
    }
    upload(req, res, (error) => {
        if (error) return res.status(400).json({ error: 'Envoie au maximum 6 photos de 5 Mo chacune.' });
        next();
    });
}, async (req, res) => {
    if (!req.files?.length) return res.status(400).json({ error: 'Ajoute au moins une photo fictive.' });
    let images;
    try {
        images = [];
        for (const file of req.files) {
            // Decode the actual image, limit pixels, auto-orient it and remove metadata.
            const image = sharp(file.buffer, { limitInputPixels: 25_000_000 });
            if (!['jpeg', 'png', 'webp', 'heif'].includes((await image.metadata()).format)) {
                throw new Error('unsupported-image');
            }
            images.push(await image.rotate().resize({ width: 2200, height: 3000, fit: 'inside', withoutEnlargement: true })
                .flatten({ background: '#fff' }).jpeg({ quality: 86 }).toBuffer());
        }
    } catch {
        return res.status(400).json({ error: 'Photo illisible. Essaie une photo JPEG ou PNG.' });
    }
    try {
        const drive = getDrive();
        const result = await pilot.submit({
            images, options: res.locals.photoPilotOptions,
            checkFolder: async (folder) => {
                const { data } = await drive.files.get({ fileId: folder, supportsAllDrives: true,
                    fields: 'mimeType,trashed' });
                if (data.trashed || data.mimeType !== 'application/vnd.google-apps.folder') throw new Error('not-a-folder');
                let pageToken;
                do {
                    const { data: page } = await drive.permissions.list({ fileId: folder, supportsAllDrives: true,
                        fields: 'nextPageToken,permissions(type)', pageToken });
                    if (page.permissions?.some(({ type }) => type !== 'user')) throw new Error('folder-not-private');
                    pageToken = page.nextPageToken;
                } while (pageToken);
            },
            save: async ({ folder, name, image }) => {
                const { data } = await drive.files.create({ supportsAllDrives: true,
                    requestBody: { name, parents: [folder], mimeType: 'image/jpeg' },
                    media: { mimeType: 'image/jpeg', body: Readable.from(image) }, fields: 'id' });
                return data.id;
            },
            remove: (fileId) => drive.files.update({ fileId, supportsAllDrives: true, requestBody: { trashed: true } }),
            send: sendMail,
        });
        res.status(201).json(result);
    } catch {
        res.status(502).json({ error: 'Le dépôt privé dans Drive n’a pas pu être confirmé.' });
    }
});

module.exports = router;
