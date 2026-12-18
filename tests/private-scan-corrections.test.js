const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const routeSource = fs.readFileSync(path.join(__dirname, '../server/eleve/corrections/scanCorrections.eleve.js'), 'utf8');

function fakeApp({ profile, studentIds = ['own'], owners = ['own'] } = {}) {
    const middleware = [];
    const routes = {};
    let driveReads = 0;
    const own = { studentId: 'own', studentVisible: true, score20: 0, appreciation: 'Feedback', originalUrl: '/api/structure/proxy/file123' };
    const other = { studentId: 'other', studentVisible: true, appreciation: 'Autre copie' };
    const draft = { studentId: 'own', studentVisible: false, originalUrl: '/api/structure/proxy/draft456' };
    const fixtures = [
        { index: 0, entry: own },
        { index: 1, entry: other },
        { index: 2, entry: draft }
    ];
    const modules = {
        express: { Router: () => ({ use: fn => middleware.push(fn), get: (path, fn) => { routes[path] = fn; } }) },
        googleapis: { google: { auth: { OAuth2: class {
            async verifyIdToken(opts) {
                assert.equal(opts.audience, 'school-config');
                return { getPayload: () => profile };
            }
        } } } },
        sharp: () => ({
            rotate() { return this; }, resize() { return this; }, jpeg() { return this; },
            async toBuffer() { return Buffer.from('image'); }
        }),
        'express-rate-limit': { rateLimit: () => (_req, _res, next) => next() },
        '../models/eleve.models': {
            Student: { find: () => ({ limit: () => ({ lean: async () => studentIds.map(_id => ({ _id })) }) }) },
            ScanSession: {
                aggregate: async () => [{ _id: 'a'.repeat(24), corrections: fixtures }],
                findById: (_id, projection) => ({ lean: async () => ({ corrections: [own, other, draft].slice(projection.corrections.$slice[0], projection.corrections.$slice[0] + 1) }) })
            },
            ClassroomScan: { distinct: async () => owners }
        },
        '../../prof/core/drive.prof': { getFileStream: async () => { driveReads++; return Readable.from([Buffer.from('original')]); } }
    };
    vm.runInNewContext(routeSource, {
        module: {}, require: name => modules[name], process: { env: { GOOGLE_CLIENT_ID: 'school-config' } },
        Buffer, setTimeout, clearTimeout
    });
    return {
        get driveReads() { return driveReads; },
        async get(route, { token = 'test-token', params = {} } = {}) {
            const req = { params, get: () => token ? `Bearer ${token}` : '' };
            const res = {
                code: 200, headers: {},
                status(code) { this.code = code; return this; },
                set(name, value) { this.headers[name] = value; return this; },
                json(body) { this.body = body; return this; },
                sendStatus(code) { this.code = code; return this; },
                type(value) { this.mimeType = value; return this; },
                send(body) { this.body = body; return this; }
            };
            let chain = [...middleware, routes[route]];
            const pending = []; const next = () => { const promise = chain.shift()(req, res, next); pending.push(promise); return promise; };
            next(); for (let i = 0; i < pending.length; i++) await pending[i];
            return res;
        }
    };
}
const schoolProfile = { email_verified: true, hd: 'condamine.edu.ec', email: 'eleve-fictif@condamine.edu.ec' };
const imageRoute = '/:sessionId/:correctionIndex/:page';
const page = (index) => ({ params: { sessionId: 'a'.repeat(24), correctionIndex: String(index), page: '0' } });

test('only the authenticated student’s published correction is returned, preserving zero and omitting original URL', async () => {
    const res = await fakeApp({ profile: schoolProfile }).get('/');
    assert.equal(res.code, 200);
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].score20, 0);
    assert.equal(res.body.entries[0].feedback, 'Feedback');
    assert.doesNotMatch(JSON.stringify(res.body), /file123|draft456|Autre copie/);
    assert.equal(res.headers['Cache-Control'], 'private, no-store');
});

test('missing credential, unverified school account and duplicate records do not grant access', async () => {
    assert.equal((await fakeApp({ profile: schoolProfile }).get('/', { token: '' })).code, 401);
    assert.equal((await fakeApp({ profile: { ...schoolProfile, hd: '' } }).get('/')).code, 403);
    assert.equal((await fakeApp({ profile: schoolProfile, studentIds: ['own', 'other'] }).get('/')).code, 403);
});

test('original pages require matching correction owner and a unique matching scanned-page owner', async () => {
    const own = fakeApp({ profile: schoolProfile });
    assert.equal((await own.get(imageRoute, page(0))).mimeType, 'image/jpeg');
    assert.equal((await own.get(imageRoute, page(1))).code, 404);
    assert.equal((await own.get(imageRoute, page(2))).code, 404);
    assert.equal(own.driveReads, 1);
    const conflict = fakeApp({ profile: schoolProfile, owners: ['own', 'other'] });
    assert.equal((await conflict.get(imageRoute, page(0))).code, 404);
    assert.equal(conflict.driveReads, 0);
});
