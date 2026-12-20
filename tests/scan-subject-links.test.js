const test = require('node:test');
const assert = require('node:assert/strict');
const { verifiedSubjectLinks, rebuildMissingSubjectLinks, saveScanUpload } = require('../server/prof/scans/scan-subject-links');

const copy = '/api/structure/proxy/copiefictive';
const link = '/api/structure/proxy/sujetfictif';
const session = { _id: 'session-test', teacherId: 'prof-demo', classId: 'classe-demo', term: 2, copyUrls: [copy], subjectUrls: [] };
const row = { imageUrl: copy, teacherId: 'prof-demo', classId: 'classe-demo', term: 2,
    assignmentInstanceId: 'exercice-demo', correctionPromptImageUrl: link, correctionPromptImageDriveId: 'sujetfictif' };
const upload = { sessionId: session._id, type: 'SUBJECT', file: { originalname: 'sujet.png', path: '/tmp/mock' } };
const lean = (result) => ({ lean: async () => result });
const selected = (result) => ({ select: () => lean(result) });

test('a proven link follows the same copy, teacher, class, term and assignment', () => {
    assert.deepEqual(verifiedSubjectLinks(session, [row, row]), [link]);
    for (const different of [
        { teacherId: 'another' }, { classId: 'another' }, { term: 1 }, { imageUrl: '/other' },
        { correctionPromptImageDriveId: '' }, { correctionPromptImageUrl: copy, correctionPromptImageDriveId: 'copiefictive' }
    ]) assert.deepEqual(verifiedSubjectLinks(session, [{ ...row, ...different }]), []);
    assert.deepEqual(verifiedSubjectLinks({ ...session, classroomAssignmentKey: 'classe-demo::autre' }, [row]), []);
    assert.deepEqual(verifiedSubjectLinks(session, [row, { ...row, assignmentInstanceId: 'autre' }]), []);
});

test('an already linked subject is preserved without querying Drive or copying nearby files', async () => {
    const already = { ...session, subjectUrls: ['/origin'] };
    assert.deepEqual(await rebuildMissingSubjectLinks(already), already);
    assert.deepEqual(verifiedSubjectLinks(session, [{ name: 'image.png', id: 'random' }]), []);
});

test('recovery stores the exact links atomically only while the target is empty', async () => {
    const result = await rebuildMissingSubjectLinks(session, { scanRows: [row], ScanSession: {
        findOneAndUpdate: (query, update, options) => {
            assert.equal(query._id, session._id);
            assert.equal(query.teacherId, session.teacherId);
            assert.deepEqual(query.$or, [{ subjectUrls: { $exists: false } }, { subjectUrls: { $size: 0 } }]);
            assert.deepEqual(update, { $addToSet: { subjectUrls: { $each: [link] } } });
            assert.equal(options.new, true);
            return lean({ ...session, subjectUrls: [link] });
        }
    } });
    assert.deepEqual(result.subjectUrls, [link]);
});

test('wrong type or unknown session does not create any Drive file', async () => {
    const deps = { isSessionId: () => true, ScanSession: { exists: async () => false },
        ProfDrive: { getOrCreateFolder: () => assert.fail('must not access Drive') } };
    await assert.rejects(saveScanUpload({ ...upload, type: 'MAYBE' }, deps), { status: 400 });
    await assert.rejects(saveScanUpload(upload, deps), { status: 404 });
});

test('upload returns fresh subject links and appends without overwriting other pages', async () => {
    const result = await saveScanUpload(upload, { isSessionId: () => true,
        ScanSession: {
            exists: async (query) => query._id === session._id,
            findOneAndUpdate: (query, update, options) => {
                assert.deepEqual(update, { $addToSet: { subjectUrls: link } });
                assert.equal(options.new, true);
                return selected({ subjectUrls: ['/previous', link] });
            }
        },
        ProfDrive: { getOrCreateFolder: async () => 'fictif', uploadFile: async () => ({ id: 'sujetfictif' }) }
    });
    assert.deepEqual(result, { url: link, subjectUrls: ['/previous', link] });
});

test('a session disappearing during upload is reported rather than claiming success', async () => {
    await assert.rejects(saveScanUpload(upload, { isSessionId: () => true,
        ScanSession: { exists: async () => true, findOneAndUpdate: () => selected(null) },
        ProfDrive: { getOrCreateFolder: async () => 'fictif', uploadFile: async () => ({ id: 'sujetfictif' }) }
    }), { status: 409 });
});

test('actual answer-key route restores a verified subject and passes it to Albert', async () => {
    const Module = require('node:module');
    const actualLoad = Module._load;
    const filename = require.resolve('../server/prof/scans/scans.prof');
    const handlers = new Map();
    const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'delete', 'head', 'use'].map((method) =>
        [method, (route, ...registered) => handlers.set(`${method} ${route}`, registered.at(-1))]
    ));
    let saved = { ...session };
    const ScanSession = {
        findById: () => lean(saved),
        findOneAndUpdate: (_query, update) => {
            saved = { ...saved, subjectUrls: update.$addToSet.subjectUrls.$each };
            return lean(saved);
        },
        findByIdAndUpdate: (_id, update) => {
            saved = { ...saved, ...update.$set };
            return lean(saved);
        }
    };
    const fakeModel = {
        ScanSession,
        ClassroomScan: { find: () => lean([row]) },
        Student: {},
        Classroom: {}
    };
    let handedToAlbert;
    const mongoose = { models: { ScanSessionShare: {} }, Types: { ObjectId: { isValid: () => true } } };
    Module._load = function (request, parent, ...args) {
        if (parent?.filename === filename) {
            if (request === 'express') return { Router: () => router };
            if (request === 'mongoose') return mongoose;
            if (request === 'multer') return () => ({ single: () => () => {} });
            if (request.endsWith('/prof.models')) return fakeModel;
            if (request.endsWith('/scan.ai')) return { generateAnswerKey: async (urls) => {
                handedToAlbert = urls;
                return 'Corrigé fictif de la Méditerranée.';
            } };
            if (request.endsWith('/drive.prof') || request.endsWith('/structure.drive') || request.endsWith('/mistake.service')) return {};
            if (request === 'sharp') throw new Error('not needed');
        }
        return actualLoad.call(this, request, parent, ...args);
    };
    try { require(filename); } finally { Module._load = actualLoad; delete require.cache[filename]; }
    const res = { status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
    await handlers.get('post /answer-key/:sessionId')({ params: { sessionId: session._id }, body: { level: '5e' } }, res);
    assert.equal(res.body.ok, true);
    assert.deepEqual(handedToAlbert, [link]);
    assert.deepEqual(res.body.session.subjectUrls, [link]);
});
