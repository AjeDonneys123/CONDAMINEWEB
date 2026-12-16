const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { Readable } = require('node:stream');
const { makePrivateCopyPage, maskPercent, validGrade, trustedStudentId, scrubKnownNames } = require('../server/domains/scans/privacy/copyPrivacy');

async function fakePage() {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="700"><rect width="500" height="700" fill="#eeeeee"/><rect width="500" height="80" fill="#ff0000"/></svg>');
    return sharp(svg).withMetadata({ exif: { IFD0: { Artist: 'Jeanne EXEMPLE' } } }).jpeg().toBuffer();
}

async function checkNoHeader(buffer) {
    const { data, info } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let reds = 0;
    for (let i = 0; i < data.length; i += info.channels) if (data[i] > 180 && data[i + 1] < 75 && data[i + 2] < 75) reds += 1;
    assert.equal(reds, 0);
    assert.equal((await sharp(buffer).metadata()).exif, undefined);
}

test('opaque numbered banner with irreversible removal, even when 0% requested', async () => {
    const input = await fakePage();
    const output = await makePrivateCopyPage(input, { copyNumber: 7, code: 'Z4AB', maskTopPct: 0 });
    await checkNoHeader(output);
    assert.ok((await sharp(input).metadata()).exif, 'original retained');
    assert.notDeepEqual(output, await makePrivateCopyPage(input, { copyNumber: 8 }));
    assert.equal(maskPercent(0), 12);
    await assert.rejects(makePrivateCopyPage(Buffer.from('broken'), { copyNumber: 7 }));
});

test('one exact recorded owner on every page, never a guessed name', () => {
    const pages = [{ imageUrl: 'a', studentId: 'one' }, { imageUrl: 'b', studentId: 'one' }];
    assert.equal(trustedStudentId(pages, ['a', 'b']), 'one');
    assert.equal(trustedStudentId(pages, ['a', 'missing']), null);
    assert.equal(trustedStudentId([...pages, { imageUrl: 'b', studentId: 'two' }], ['a', 'b']), null);
    assert.equal(validGrade('?', null), false);
    assert.equal(validGrade('', 0), true);
    assert.equal(validGrade('', 21), false);
    assert.equal(scrubKnownNames('Jeanne EXEMPLE', [{ firstName: 'Jeanne', lastName: 'Exemple' }]), '[nom masqué]');
});

test('non-Albert correction sends all pages masked, no roster, and fails closed', async (t) => {
    const engine = require('../server/core/ai.engine');
    const drive = require('../server/prof/core/drive.prof');
    const ai = require('../server/domains/scans/ai/scan.ai');
    const input = await fakePage();
    t.mock.method(drive, 'getFileStream', async (id) => Readable.from([id === 'bad' ? Buffer.from('invalid') : input]));
    const ask = t.mock.method(engine, 'ask', async (parts, system, options) => {
        assert.equal(options.provider, 'gemini');
        assert.doesNotMatch(parts[0].text + system, /Jeanne|EXEMPLE/);
        assert.match(parts[0].text, /Copie #7/);
        const images = parts.filter(x => x.inlineData);
        assert.equal(images.length, 2);
        for (const item of images) await checkNoHeader(Buffer.from(item.inlineData.data, 'base64'));
        return JSON.stringify({ literalTranscription: 'Une réponse lisible.', appreciation: 'Bien justifié.', grade: 'C', score20: 0 });
    });
    const roster = [{ firstName: 'Jeanne', lastName: 'EXEMPLE' }];
    const options = { provider: 'gemini', studentNameHint: 'Jeanne EXEMPLE', copyNumber: 7, ocrMode: 'none' };
    const response = await ai.correctCopy('/proxy/1', [], 'Relire Jeanne EXEMPLE', roster, { ...options, pageUrls: ['/proxy/1', '/proxy/2'] });
    assert.equal(response.score20, 0);
    assert.equal(response.studentName, 'Copie #7');
    await assert.rejects(ai.correctCopy('/proxy/1', [], '', roster, { ...options, pageUrls: ['/proxy/1', '/proxy/bad'] }));
    assert.equal(ask.mock.callCount(), 1);
});
