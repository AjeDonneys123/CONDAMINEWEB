const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');

const SUBJECT = '[CondaWeb] Copie fictive a corriger';
const driveId = /^[A-Za-z0-9_-]{10,200}$/;
const email = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

function config(env = process.env) {
    if (env.CONDA_PHOTO_PILOT !== 'true') return null;
    const { CONDA_PHOTO_PILOT_CODE: code, CONDA_PHOTO_PILOT_DRIVE: folder,
        CONDA_PHOTO_PILOT_RUBRIC: rubric, CONDA_PHOTO_PILOT_TO: to,
        CONDA_PHOTO_PILOT_FROM: from } = env;
    if (!/^[A-Za-z0-9_-]{24,128}$/.test(code || '') || !driveId.test(folder || '')
        || !driveId.test(rubric || '') || !email.test(to || '') || !email.test(from || '')) return null;
    return { code, folder, rubric, to, from };
}

function authorized(actual, expected) {
    if (typeof actual !== 'string' || actual.length > 128) return false;
    const hash = (value) => createHash('sha256').update(value).digest();
    return timingSafeEqual(hash(actual), hash(expected));
}

async function submit({ images, options, save, checkFolder, send, remove, id = randomUUID() }) {
    if (!Array.isArray(images) || images.length < 1 || images.length > 6
        || !images.every((image) => Buffer.isBuffer(image) && image.length > 0)) {
        throw new Error('invalid-pilot-images');
    }
    await checkFolder(options.folder);
    const uploads = [];
    try {
        for (const [index, image] of images.entries()) {
            const fileId = await save({
                folder: options.folder, name: `copie-fictive-${id}-page-${index + 1}.jpg`, image,
            });
            if (!driveId.test(fileId || '')) throw new Error('invalid-drive-id');
            uploads.push(fileId);
        }
    } catch (error) {
        await Promise.allSettled(uploads.map((fileId) => remove(fileId)));
        throw error;
    }
    try {
        const result = await send({
            to: options.to, fromOverride: options.from, subject: SUBJECT,
            text: ['Pilote CondaWeb – copie fictive, sans données d’élève.', `Référence : ${id}`,
                `Barème : https://drive.google.com/open?id=${options.rubric}`,
                ...uploads.map((fileId, index) => `Page ${index + 1} : https://drive.google.com/open?id=${fileId}`),
            ].join('\n'),
        });
        return { id, notified: result?.sent === true };
    } catch {
        // A mail failure doesn't undo a successful deposit. Avoid inviting a duplicate upload.
        return { id, notified: false };
    }
}

module.exports = { config, authorized, submit, SUBJECT };
