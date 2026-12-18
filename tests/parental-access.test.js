const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const AcademicYear = require('../server/models/AcademicYear');
const { accessState, reserve, parsePolicy, localDay } = require('../server/services/parentalAccessPolicy');
const Access = require('../server/services/parentalAccess.service');
const { Teacher, Student, Classroom } = require('../server/prof/models/prof.models');
const { signProgress, verifyStudent } = require('../server/services/progressAuth');
const routes = require('../server/services/parentalAccess.routes');

const at = value => new Date(value).getTime();
const limited = { mode: 'limited', minutesPerDay: 1, revision: 0 };
const pupil = '000000000000000000000001';
const sibling = '000000000000000000000002';
const teacher = '000000000000000000000003';
const ownClass = '000000000000000000000004';
const otherClass = '000000000000000000000005';

test('accepts only explicit modes with integer quotas; unconfigured is unrestricted', () => {
    assert.equal(parsePolicy({ mode: 'limited', minutesPerDay: '5' }), null);
    assert.equal(parsePolicy({ mode: 'limited', minutesPerDay: 0 }), null);
    assert.equal(parsePolicy({ mode: 'limited', minutesPerDay: 1441 }), null);
    assert.deepEqual(parsePolicy({ mode: 'blocked', minutesPerDay: 10 }), { mode: 'blocked', minutesPerDay: null });
    assert.equal(accessState(null, 0).configured, false);
    assert.equal(accessState(null, 0).blocked, false);
});

test('one live reservation across devices; absent intervals are not charged', () => {
    const now = at('2026-12-18T20:00:00Z');
    const paid = { ...limited, ...reserve(limited, now) };
    assert.equal(paid.chargedMs, 8000);
    assert.equal(reserve(paid, now), null);
    const extended = { ...paid, ...reserve(paid, now + 5000) };
    assert.equal(extended.chargedMs, 13000);
    const resumed = { ...extended, ...reserve(extended, now + 50000) };
    assert.equal(resumed.chargedMs, 21000);
    assert.equal(accessState(resumed, now + 50000).remainingSeconds, 47);
});

test('final prepaid lease is honored, then blocks; Quito midnight resets without a clock from the browser', () => {
    const now = at('2026-12-19T04:59:55Z');
    const final = { ...limited, dayKey: localDay(now).dayKey, chargedMs: 59000, leaseEnd: now };
    const paid = { ...final, ...reserve(final, now) };
    assert.equal(paid.chargedMs, 60000);
    assert.equal(accessState(paid, now + 500).blocked, false);
    assert.equal(accessState(paid, now + 1000).blocked, true);
    assert.equal(accessState(paid, now + 5000).remainingSeconds, 60);
    const beforeReset = { ...limited, ...reserve(limited, now) };
    assert.equal(beforeReset.leaseEnd, now + 5000);
    assert.equal(accessState(beforeReset, now).resetAt, '2026-12-19T05:00:00.000Z');
    assert.equal(localDay(now + 5000).dayKey, '2026-12-19');
});

test('actual HTTP endpoints enforce role and class, heartbeat CAS and legacy reconnect', async t => {
    const key = 'synthetic-secret-for-local-tests-no-production';
    const prev = process.env.PROGRESS_AUTH_SECRET;
    process.env.PROGRESS_AUTH_SECRET = key;
    t.after(() => { if (prev === undefined) delete process.env.PROGRESS_AUTH_SECRET; else process.env.PROGRESS_AUTH_SECRET = prev; });
    let now = at('2026-12-18T21:00:00Z');
    t.mock.method(Date, 'now', () => now);
    let stored;
    const lean = value => ({ lean: async () => value });
    t.mock.method(Access.model, 'findById', id => lean(id === pupil && stored ? { ...stored } : null));
    t.mock.method(Access.model, 'findByIdAndUpdate', (id, update) => {
        assert.equal(id, pupil);
        stored = { ...stored, ...update.$set, revision: (stored?.revision || 0) + 1 };
        return lean({ ...stored });
    });
    t.mock.method(Access.model, 'findOneAndUpdate', (find, update) => {
        if (find._id !== pupil || find.revision !== stored?.revision) return lean(null);
        stored = { ...stored, ...update.$set, revision: stored.revision + 1 };
        return lean({ ...stored });
    });
    t.mock.method(Teacher, 'findById', () => lean({ assignedClasses: [ownClass] }));
    t.mock.method(Student, 'findById', id => lean({ classId: id === pupil ? ownClass : otherClass }));
    t.mock.method(Classroom, 'find', () => lean([{ _id: ownClass, type: 'CLASS' }]));
    t.mock.method(AcademicYear, 'find', () => ({ limit: () => lean([]) }));

    const server = express().use(express.json()).use('/prof', routes.prof).use('/eleve', routes.eleve)
        .listen(0, '127.0.0.1');
    await new Promise(r => server.once('listening', r));
    t.after(() => server.close());
    const root = `http://127.0.0.1:${server.address().port}`;
    const ask = (path, tok, body, method = 'GET') => fetch(root + path, {
        method, headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const studentToken = signProgress('student', pupil);
    const teacherToken = signProgress('teacher', teacher);
    const legacyLogin = await Access.pupilLogin(pupil);
    assert.equal(legacyLogin.parentalAccess.mode, 'unlimited');
    assert.ok(legacyLogin.parentalStatusToken);
    assert.equal(verifyStudent(legacyLogin.parentalStatusToken), null);
    assert.equal((await ask('/prof/' + pupil, studentToken)).status, 401);
    assert.equal((await ask('/prof/' + sibling, teacherToken, limited, 'PATCH')).status, 404);
    assert.equal((await ask('/prof/' + pupil, teacherToken, limited, 'PATCH')).status, 200);
    assert.equal(await Access.pupilLogin(pupil), null);
    assert.equal((await Access.pupilLogin(pupil, studentToken)).parentalAccess.sessionVerified, true);
    let res = await ask('/eleve', legacyLogin.parentalStatusToken);
    assert.deepEqual(await res.json(), { blocked: true, sessionVerified: false, reconnectRequired: true });
    assert.equal((await ask('/eleve/tick', legacyLogin.parentalStatusToken, { active: true }, 'POST')).status, 401);
    assert.equal((await ask('/eleve/tick', studentToken, { active: 'true' }, 'POST')).status, 400);
    const queries = await Promise.all(Array.from({ length: 5 }, () => ask('/eleve/tick', studentToken, { active: true }, 'POST')));
    const states = await Promise.all(queries.map(item => item.json()));
    assert.equal(stored.chargedMs, 8000);
    assert.deepEqual(new Set(states.map(state => state.authorizedUntil)), new Set([new Date(now + 8000).toISOString()]));
    now += 4000;
    res = await ask('/eleve?studentId=' + sibling, studentToken);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal((await res.json()).remainingSeconds, 56);
    res = await ask('/eleve/tick', studentToken, { active: false }, 'POST');
    assert.equal((await res.json()).remainingSeconds, 56);
    assert.equal(stored.chargedMs, 8000);
});
