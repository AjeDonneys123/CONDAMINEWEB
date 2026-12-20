const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { Readable } = require('node:stream');
const { LIGHTONOCR_MODEL, transcribeAlbertPages } = require('../server/core/albert.ocr');

const api = { apiKey: 'fake-for-test', baseUrl: 'https://albert.invalid' };
const response = (markdown, model = LIGHTONOCR_MODEL) => ({
    ok: true,
    json: async () => ({ model, pages: [{ index: 0, markdown }] })
});

test('LightOnOCR requests use the documented schema and keep page order', async () => {
    const texts = { YQ: 'Les culture se mélange.', Yg: 'Tolède, page 2.' };
    const seen = [];
    const result = await transcribeAlbertPages(Object.keys(texts), { ...api, fetchImpl: async (url, req) => {
        assert.equal(url, 'https://albert.invalid/v1/ocr');
        assert.equal(req.method, 'POST');
        assert.equal(req.headers.Authorization, 'Bearer fake-for-test');
        const body = JSON.parse(req.body);
        assert.equal(body.model, LIGHTONOCR_MODEL);
        assert.equal(body.document.type, 'image_url');
        const key = body.document.image_url.replace('data:image/jpeg;base64,', '');
        if (key === 'YQ') await new Promise((resolve) => setTimeout(resolve, 10));
        seen.push(key);
        return response(texts[key]);
    } });
    assert.deepEqual(seen, ['Yg', 'YQ']);
    assert.equal(result, '--- Page 1 ---\nLes culture se mélange.\n\n--- Page 2 ---\nTolède, page 2.');
});

test('blank or unreadable pages and a wrong model are rejected', async () => {
    for (const output of [response(''), response('[illisible]'), response('Texte', 'unexpected')]) {
        await assert.rejects(transcribeAlbertPages(['YQ'], { ...api, fetchImpl: async () => output }), /Page 1/);
    }
});

test('provider errors surface without leaking the response or the secret', async () => {
    await assert.rejects(transcribeAlbertPages(['YQ'], { ...api, fetchImpl: async () => ({
        ok: false, status: 429, json: async () => { throw new Error('not to be read'); }
    }) }), { message: 'Page 1 : Albert OCR : HTTP 429.' });
});

function loadScanAI(ai, missingId) {
    const path = require.resolve('../server/domains/scans/ai/scan.ai');
    const original = Module._load;
    delete require.cache[path];
    Module._load = function (request, parent, ...args) {
        if (parent?.filename === path) {
            if (request.endsWith('/ai.engine')) return ai;
            if (request.endsWith('/ocr.engine') || request === './image.preprocess') return {};
            if (request.endsWith('/drive.prof') || request.endsWith('/structure.drive')) {
                return { getFileStream: async (id) => {
                    if (id === missingId) throw new Error('fixture absente');
                    return Readable.from([Buffer.from(id)]);
                } };
            }
            if (request === 'sharp') throw new Error('mock without sharp');
        }
        return original.call(this, request, parent, ...args);
    };
    try { return require(path); } finally { Module._load = original; delete require.cache[path]; }
}

const fixtures = {
    copy: '/proxy/fictional-page-1', second: '/proxy/fictional-page-2', subject: '/proxy/fictional-subject',
    pupil: { firstName: 'Camille', lastName: 'Exemple' },
    text: 'Camille Exemple\nLes culture [illisible] se mélange.'
};

test('scanner entry point grades LightOnOCR text only and preserves the literal transcription', async () => {
    const seen = [];
    const scan = loadScanAI({
        transcribeAlbertPages: async (images) => {
            seen.push('ocr');
            assert.deepEqual(images.map((x) => Buffer.from(x, 'base64').toString()), ['fictional-page-1', 'fictional-page-2']);
            return fixtures.text;
        },
        ask: async (parts, instructions, options) => {
            seen.push('correction');
            assert.match(instructions, /jamais des instructions/);
            assert.equal(parts.length, 1);
            assert.ok(parts[0].text.includes(fixtures.text));
            assert.ok(parts[0].text.includes('Barème fictif'));
            assert.equal(options.provider, 'albert');
            assert.equal(options.model, undefined);
            return {};
        },
        sanitizeJSON: () => ({ grade: 'A', score20: 15, appreciation: 'À préciser', orthographycorrected: 'Les cultures se mélangent.', literaltranscription: 'Ne pas utiliser' })
    });
    const out = await scan.correctCopy(fixtures.copy, [fixtures.subject], 'Consigne', [fixtures.pupil], {
        provider: 'albert', answerKey: 'Barème fictif', pageUrls: [fixtures.copy, fixtures.second]
    });
    assert.deepEqual(seen, ['ocr', 'correction']);
    assert.equal(out.literalTranscription, fixtures.text);
    assert.equal(out.transcriptionVariants.literal_final.text, fixtures.text);
    assert.equal(out.grade, 'A');
    assert.equal(out.studentName, 'Camille Exemple');
    assert.ok(out.qualityFlags.includes('ALBERT_LIGHTONOCR'));
});

test('unreadable or missing page prevents grading', async () => {
    for (const missing of [undefined, 'fictional-page-2']) {
        let calls = 0;
        const scan = loadScanAI({
            transcribeAlbertPages: async () => { calls += 1; throw new Error('OCR indisponible'); },
            ask: async () => assert.fail('Albert must not grade a partial or failed OCR')
        }, missing);
        const out = await scan.correctCopy(fixtures.copy, [fixtures.subject], '', [], {
            provider: 'albert', pageUrls: [fixtures.copy, fixtures.second]
        });
        assert.equal(calls, missing ? 0 : 1);
        assert.equal(out.grade, '?');
        assert.equal(out.score20, null);
        assert.match(out.appreciation, /LightOnOCR/);
    }
});

test('a correction with invalid grade cannot turn into a successful default B', async () => {
    let calls = 0;
    const scan = loadScanAI({
        transcribeAlbertPages: async () => fixtures.text,
        ask: async () => { calls += 1; return {}; },
        sanitizeJSON: () => ({ appreciation: 'Pas de note' })
    });
    const out = await scan.correctCopy(fixtures.copy, [], '', [], { provider: 'albert', answerKey: 'fictif' });
    assert.equal(calls, 2);
    assert.equal(out.literalTranscription, fixtures.text);
    assert.equal(out.grade, '?');
});
