const { test } = require('node:test');
const assert = require('node:assert/strict');
const { config, authorized, submit, SUBJECT } = require('../server/services/photoCorrectionPilot');

const env = { CONDA_PHOTO_PILOT: 'true', CONDA_PHOTO_PILOT_CODE: 'test_only_0123456789abcdef',
    CONDA_PHOTO_PILOT_DRIVE: 'fixtureFolder_1', CONDA_PHOTO_PILOT_RUBRIC: 'fixtureRubric_1',
    CONDA_PHOTO_PILOT_TO: 'owner@example.test', CONDA_PHOTO_PILOT_FROM: 'sender@example.test' };

function fixture(overrides = {}) {
    const calls = [];
    let index = 0;
    const args = {
        images: [Buffer.from('test-image-1'), Buffer.from('test-image-2')],
        options: config(env), id: 'fixture-ref',
        checkFolder: async (folder) => calls.push(['check', folder]),
        save: async (data) => { calls.push(['save', data]); return `testFileId_${++index}`; },
        send: async (data) => { calls.push(['send', data]); return { sent: true }; },
        remove: async (id) => calls.push(['remove', id]), ...overrides,
    };
    return { args, calls };
}

test('pilot fails closed and rejects a wrong code or malformed mailbox', () => {
    assert.equal(config({}), null);
    assert.equal(config({ ...env, CONDA_PHOTO_PILOT: 'false' }), null);
    assert.equal(config({ ...env, CONDA_PHOTO_PILOT_TO: 'x@example.test\nBcc: a@example.test' }), null);
    assert.equal(config({ ...env, CONDA_PHOTO_PILOT_DRIVE: 'https://example.test' }), null);
    assert.equal(authorized('wrong', env.CONDA_PHOTO_PILOT_CODE), false);
    assert.equal(authorized(undefined, env.CONDA_PHOTO_PILOT_CODE), false);
    assert.equal(authorized(env.CONDA_PHOTO_PILOT_CODE, env.CONDA_PHOTO_PILOT_CODE), true);
});

test('checks the folder, deposits ordered photos, then emails only the configured owner', async () => {
    const { args, calls } = fixture();
    assert.deepEqual(await submit(args), { id: 'fixture-ref', notified: true });
    assert.deepEqual(calls.map(([kind]) => kind), ['check', 'save', 'save', 'send']);
    assert.equal(calls[1][1].name, 'copie-fictive-fixture-ref-page-1.jpg');
    assert.equal(calls[2][1].name, 'copie-fictive-fixture-ref-page-2.jpg');
    const mail = calls[3][1];
    assert.equal(mail.to, env.CONDA_PHOTO_PILOT_TO);
    assert.equal(mail.subject, SUBJECT);
    assert.match(mail.text, /fixtureRubric_1/);
    assert.match(mail.text, /Page 1 : .*testFileId_1\nPage 2 : .*testFileId_2/);
    assert.doesNotMatch(mail.text, /test-image|test_only/);
    assert.equal('attachments' in mail, false);
});

test('does not upload or notify if the folder fails privacy checks', async () => {
    const { args, calls } = fixture({ checkFolder: async () => { throw new Error('folder-not-private'); } });
    await assert.rejects(submit(args), /folder-not-private/);
    assert.deepEqual(calls, []);
});

test('cleans partial uploads without emailing when Drive fails', async () => {
    const { args, calls } = fixture();
    const save = args.save;
    args.save = async (data) => {
        if (data.name.endsWith('page-2.jpg')) throw new Error('drive failed');
        return save(data);
    };
    await assert.rejects(submit(args), /drive failed/);
    assert.deepEqual(calls.map(([kind]) => kind), ['check', 'save', 'remove']);
    assert.equal(calls[2][1], 'testFileId_1');
});

test('keeps the private deposit when Gmail reports failure', async () => {
    const { args, calls } = fixture({ send: async () => ({ sent: false }) });
    assert.deepEqual(await submit(args), { id: 'fixture-ref', notified: false });
    assert.deepEqual(calls.map(([kind]) => kind), ['check', 'save', 'save']);
});
