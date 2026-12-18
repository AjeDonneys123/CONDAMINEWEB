const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { verifyStudent } = require('./progressAuth');
const { publicPolicy, accessState, reserve } = require('./parentalAccessPolicy');

const model = mongoose.models.ParentAccessPolicy || mongoose.model('ParentAccessPolicy', new mongoose.Schema({
    _id: mongoose.Schema.Types.ObjectId,
    mode: { type: String, enum: ['unlimited', 'limited', 'blocked'], required: true },
    minutesPerDay: { type: Number, default: null },
    changedBy: mongoose.Schema.Types.ObjectId,
    dayKey: String,
    chargedMs: Number,
    leaseEnd: Number,
    revision: { type: Number, default: 0 }
}, { timestamps: true, collection: 'parentAccessPolicies' }));

const validId = value => /^[0-9a-f]{24}$/i.test(String(value || ''));
const modelFind = async id => model.findById(id).lean();
const readPolicy = async id => publicPolicy(await modelFind(id));
const readPupil = async id => accessState(await modelFind(id), Date.now());
const readBearer = req => /^Bearer ([\w.-]{1,2048})$/.exec(req.get('Authorization') || '')?.[1] || '';

async function setPolicy(id, policy, teacherId) {
    // Preserve the same day's accounting when the ceiling/mode is changed.
    // A teacher's concurrent change invalidates an in-flight reservation.
    const update = { $set: { ...policy, changedBy: teacherId }, $inc: { revision: 1 } };
    try {
        return publicPolicy(await model.findByIdAndUpdate(id, update, { new: true, upsert: true, setDefaultsOnInsert: false }).lean());
    } catch (error) {
        if (error.code !== 11000) throw error;
        return publicPolicy(await model.findByIdAndUpdate(id, update, { new: true }).lean());
    }
}

async function tick(id, active) {
    if (!active) return readPupil(id);
    for (let attempt = 0; attempt < 6; attempt += 1) {
        const record = await modelFind(id);
        const now = Date.now();
        const reservation = reserve(record, now);
        if (!reservation) return accessState(record, now);
        const saved = await model.findOneAndUpdate({ _id: id, revision: record.revision },
            { $set: reservation, $inc: { revision: 1 } }, { new: true }).lean();
        if (saved) return accessState(saved, Date.now());
    }
    // Contention may delay a lease but must not extend it unsafely.
    return readPupil(id);
}

function statusKey() {
    const secret = String(process.env.PROGRESS_AUTH_SECRET || '').trim();
    return Buffer.byteLength(secret) >= 32
        ? crypto.createHmac('sha256', secret).update('condaweb:parental-gate-status:v1').digest()
        : null;
}

function signStatusToken(studentId) {
    const key = statusKey();
    if (!key || !validId(studentId)) return '';
    const payload = Buffer.from(JSON.stringify({ sub: String(studentId), exp: Date.now() + 8 * 3600e3 })).toString('base64url');
    const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
    return `p1.${payload}.${sig}`;
}

function verifyStatusToken(token) {
    const key = statusKey();
    const parts = /^p1\.([A-Za-z0-9_-]{1,512})\.([A-Za-z0-9_-]{43})$/.exec(token || '');
    if (!key || !parts) return null;
    const expected = Buffer.from(crypto.createHmac('sha256', key).update(parts[1]).digest('base64url'));
    if (!crypto.timingSafeEqual(expected, Buffer.from(parts[2]))) return null;
    try {
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        return Number.isSafeInteger(claims.exp) && claims.exp > Date.now() && validId(claims.sub) ? claims.sub : null;
    } catch (_) { return null; }
}

async function pupilLogin(studentId, progressAuthToken = '') {
    const parentalAccess = await readPupil(studentId);
    if (verifyStudent(progressAuthToken) === String(studentId)) return { parentalAccess };
    // Do not give a grandfathered/password/shared session access to a
    // constrained account, nor disclose the family's setting to that session.
    if (parentalAccess.mode !== 'unlimited') return null;
    const parentalStatusToken = signStatusToken(studentId);
    return { parentalAccess: { ...parentalAccess, sessionVerified: false },
        ...(parentalStatusToken ? { parentalStatusToken } : {}) };
}

module.exports = { model, validId, readBearer, readPolicy, readPupil, setPolicy, tick, pupilLogin, signStatusToken, verifyStatusToken };
