const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const { redact, normalizeDiagnostics, sourceKey } = require('../server/services/progressionEvidence');
const { signProgress } = require('../server/services/progressAuth');
const { ProgressCopy } = require('../server/services/progression.service');
const { eleve } = require('../server/services/progression.routes');

const fixture = {
    category: 'skill', finding: 'difficulty', label: 'Justifier',
    observation: 'Tu cites la source sans expliquer ce qu’elle montre.',
    quote: 'Il a quitté la ville.',
    objective: 'Explique en quoi la citation appuie ton argument.'
};

test('redacts identity, email and links before Albert receives text', () => {
    assert.equal(redact('Prénom : Ilyana\nIlyana DUMONT : a@exemple.fr https://example.com/copiedrive',
        { firstName: 'Ilyana', lastName: 'Dumont' }), '[masqué]\n[masqué] [masqué] : [masqué] [masqué]');
});

test('accepts only supported separate knowledge and skill diagnostics; determines source location', () => {
    const text = 'Page 2\nQuestion 3\nIl a quitté la ville.\nIl est arrivé en 622.';
    const rows = normalizeDiagnostics([
        { ...fixture, quote: 'Citation inventée !' },
        fixture, fixture,
        { ...fixture, category: 'knowledge', finding: 'strength', label: 'Repère : 622', quote: 'Il est arrivé en 622.' },
        { ...fixture, category: 'other' },
        { ...fixture, objective: '' }
    ], text, 'L’Hégire');
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0].evidence, { assignment: 'L’Hégire', quote: 'Il a quitté la ville.', line: 3, page: '2', question: 'Question / exercice 3' });
    assert.equal(rows[1].category, 'knowledge');
    assert.equal(rows[1].finding, 'strength');
    assert.equal(normalizeDiagnostics([fixture], 'Il a quitté la ville.\nIl a quitté la ville.', 'L’Hégire')[0].evidence.line, null);
});

test('the same copy has a stable key that does not expose the URL', () => {
    assert.equal(sourceKey('scan', 'a', '/proxy/one'), sourceKey('scan', 'a', '/proxy/one'));
    assert.notEqual(sourceKey('scan', 'a', '/proxy/one'), sourceKey('scan', 'a', '/proxy/two'));
    assert.match(sourceKey('scan', 'a', '/proxy/one'), /^[a-f0-9]{64}$/);
});

test('student endpoint ignores foreign ID, rejects teacher/no token, and returns only confirmed public evidence', async (t) => {
    const previous = process.env.PROGRESS_AUTH_SECRET;
    process.env.PROGRESS_AUTH_SECRET = 'synthetic-secret-for-local-tests-no-production';
    t.after(() => {
        if (previous === undefined) delete process.env.PROGRESS_AUTH_SECRET;
        else process.env.PROGRESS_AUTH_SECRET = previous;
    });
    const studentId = String(new mongoose.Types.ObjectId());
    const foreignId = String(new mongoose.Types.ObjectId());
    const query = [];
    const scripted = { select() { return this; }, sort() { return this; }, limit() { return this; },
        lean: async () => [{ sourceLabel: 'Copie nº 2', diagnostics: ['pending', 'confirmed', 'contested', 'withdrawn'].map(status => ({
            ...fixture, status, _id: status, evidence: { quote: fixture.quote }, teacherFeedback: 'réservé au prof'
        })) }] };
    t.mock.method(ProgressCopy, 'find', q => { query.push(q); return scripted; });
    const app = express().use('/api/eleve/progression', eleve);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}/api/eleve/progression?studentId=${foreignId}`;
    const request = token => fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
    assert.equal((await request()).status, 401);
    assert.equal((await request(signProgress('teacher', studentId))).status, 401);
    const response = await request(signProgress('student', studentId));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(query, [{ studentId, 'diagnostics.status': 'confirmed' }]);
    const { diagnostics } = await response.json();
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].status, 'confirmed');
    assert.equal(diagnostics[0].evidence.sourceLabel, 'Copie nº 2');
    assert.equal(diagnostics[0].teacherFeedback, undefined);
});
