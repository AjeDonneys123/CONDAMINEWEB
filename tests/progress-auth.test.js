const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { signProgress, verifyTeacher, verifyStudent, matchingClassIds, googleProgressIdentity } = require('../server/services/progressAuth');

const A = 'a'.repeat(24), B = 'b'.repeat(24), C = 'c'.repeat(24), D = 'd'.repeat(24);
process.env.GOOGLE_CLIENT_ID = 'synthetic-client.apps.googleusercontent.com';
process.env.PROGRESS_AUTH_SECRET = 'synthetic-secret-for-unit-tests-do-not-use';

test('private tokens are role-bound, tamper-resistant, expire, and never reuse legacy control tokens', () => {
    const teacher = signProgress('teacher', A), student = signProgress('student', B);
    assert.equal(verifyTeacher(teacher), A);
    assert.equal(verifyStudent(student), B);
    assert.equal(verifyTeacher(student), null);
    assert.equal(verifyStudent(teacher), null);
    assert.equal(verifyStudent(student.slice(0, -1) + (student.endsWith('a') ? 'b' : 'a')), null);
    assert.equal(verifyStudent(student + '.other'), null);
    assert.equal(verifyStudent('☃'.repeat(43)), null);
    assert.equal(signProgress('student', 'not an ObjectId'), '');
    const oldNow = Date.now;
    try {
        Date.now = () => oldNow() + 8 * 60 * 60 * 1000 + 5;
        assert.equal(verifyTeacher(teacher), null);
    } finally {
        Date.now = oldNow;
    }
});

test('progress requires a present, exact Google OAuth audience', () => {
    const email = 'prof@example.invalid';
    assert.equal(googleProgressIdentity({ email, audience: process.env.GOOGLE_CLIENT_ID }), true);
    assert.equal(googleProgressIdentity({ email, audience: '' }), false);
    assert.equal(googleProgressIdentity({ email, audience: 'unrelated' }), false);
    const saved = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    try {
        assert.equal(googleProgressIdentity({ email, audience: saved }), false);
    } finally {
        process.env.GOOGLE_CLIENT_ID = saved;
    }
});

test('class scope requires actual assignment IDs, respects year and never includes a sibling class or group', () => {
    const teacher = { assignedClasses: [A, B, D] };
    const student = { classId: A, assignedGroups: [], currentClass: '5A' };
    const rooms = [
        { _id: A, type: 'CLASS', name: '5A', yearId: C },
        { _id: B, type: 'GROUP', associatedClasses: [A] },
        { _id: D, type: 'CLASS', name: '5A', yearId: 'e'.repeat(24) }
    ];
    assert.deepEqual(matchingClassIds(teacher, student, rooms, { _id: C }), [
        { id: A, direct: true, canUseEnrollment: false },
        { id: B, direct: false, canUseEnrollment: false }
    ]);
    assert.equal(matchingClassIds(teacher, { ...student, classId: D, assignedGroups: [B] }, rooms, { _id: C })[1].direct, true);
    assert.equal(matchingClassIds(teacher, { currentClass: '5A' }, rooms, { _id: C })[0].direct, false);
    assert.deepEqual(matchingClassIds(teacher, student, rooms, null), []);
});

test('the Google login entry point signs only the matching teacher or student; legacy and impersonated logins do not inherit progress access', async () => {
    const routes = {};
    const doc = (_id, properties) => ({ _id, ...properties, toObject: () => ({ _id, ...properties }) });
    const ownerId = '6971b5a43239caebdd2c1322';
    const owner = doc(ownerId, { firstName: 'Jean', lastName: 'Vuillet' });
    const otherTeacher = doc(A, { firstName: 'Test', lastName: 'Teacher' });
    const pupil = doc(B, { firstName: 'Test', lastName: 'Pupil', email: 'student@example.invalid' });
    const testPupil = doc(C, { isTestAccount: true });
    let email, audience, pupilRestricted = false;
    const load = Module._load;
    Module._load = function (id, parent, isMain) {
        if (parent?.filename.endsWith('/server/prof/auth/auth.prof.js')) {
            if (id === 'express') return { Router: () => ({
                post: (path, fn) => { routes[path] = fn; },
                get: () => {}
            }) };
            if (id === '../models/prof.models') return {
                Teacher: {
                    findById: async (id) => id === ownerId ? owner : id === A ? otherTeacher : null,
                    findOne: async () => email === 'teacher@example.invalid' ? otherTeacher : null
                },
                Admin: { findOne: async () => null, findById: async () => null },
                Student: {
                    findOne: () => ({ populate: async () => email === pupil.email ? pupil : null }),
                    findById: (id) => ({ populate: async () => id === C ? testPupil : pupil })
                }
            };
            if (id === '../../services/parentalAccess.service') return {
                pupilLogin: async (_id, verified) => (pupilRestricted && !verified ? null : { parentalAccess: {
                    mode: pupilRestricted ? 'limited' : 'unlimited', sessionVerified: Boolean(verified)
                } })
            };
            if (id === 'node-fetch') return async () => ({
                ok: true, json: async () => ({ email_verified: true, aud: audience, email })
            });
            if (id === '../core/drive.prof' || id === '../core/profAiKeys' || id === 'bcryptjs') return {};
        }
        return load.call(this, id, parent, isMain);
    };
    try {
        require('../server/prof/auth/auth.prof');
    } finally {
        Module._load = load;
    }

    async function call(path, body = {}) {
        const response = { code: 200, set() { return this; }, status(n) { this.code = n; return this; }, json(payload) { return payload; } };
        const result = await routes[path]({ body }, response);
        return { code: response.code, user: result?.user };
    }
    process.env.CONTROL_AUTH_SECRET = 'synthetic-control-secret';
    audience = process.env.GOOGLE_CLIENT_ID;
    email = 'teacher@example.invalid';
    assert.equal(verifyTeacher((await call('/google-login', { credential: 'synthetic' })).user.progressAuthToken), A);
    email = pupil.email;
    const student = (await call('/google-login', { credential: 'synthetic' })).user;
    assert.equal(verifyStudent(student.progressAuthToken), B);
    assert.equal(verifyStudent(student.controlAuthToken), null);
    assert.equal(student.parentalAccess.sessionVerified, true);
    pupilRestricted = true;
    assert.equal((await call('/google-login', { credential: 'synthetic' })).user.parentalAccess.mode, 'limited');
    audience = '';
    assert.equal((await call('/google-login', { credential: 'synthetic' })).code, 403);
    pupilRestricted = false;
    assert.equal((await call('/google-login', { credential: 'synthetic' })).user.progressAuthToken, undefined);
    audience = process.env.GOOGLE_CLIENT_ID;
    email = 'vuillet.jean@condamine.edu.ec';
    assert.equal((await call('/google-login', { credential: 'synthetic', targetUserId: A })).user.progressAuthToken, undefined);
    assert.equal((await call('/google-login', { credential: 'synthetic', targetUserId: B })).user.progressAuthToken, undefined);
    assert.equal(verifyTeacher((await call('/google-login', { credential: 'synthetic', targetUserId: ownerId })).user.progressAuthToken), ownerId);
    email = 'vuillet433@gmail.com';
    assert.equal((await call('/google-login', { credential: 'synthetic', targetUserId: C })).user.progressAuthToken, undefined);
    const legacy = await call('/login', { firstName: 'Jean', lastName: 'Vuillet', password: 'dev' });
    assert.equal(legacy.code, 200);
    assert.equal(legacy.user.progressAuthToken, undefined);
});
