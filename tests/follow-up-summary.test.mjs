import test from 'node:test';
import assert from 'node:assert/strict';
import { followUpSummary, assignmentRows } from '../client/src/features/prof/students/followUpSummary.mjs';

test('assigns different exercises for two specific weaknesses', () => {
    const source = followUpSummary({ questionFeedback: ['Q2. Il manque une citation du document.'] });
    const proof = followUpSummary({ feedback: 'Bonne copie. Il manque une preuve pour justifier ta réponse.' });
    assert.match(source.weakness, /citation/);
    assert.match(source.exercise, /citation/);
    assert.match(proof.exercise, /Cet exemple montre que/);
    assert.notEqual(source.exercise, proof.exercise);
});

test('does not infer a weakness from a score or praise', () => {
    assert.equal(followUpSummary(undefined), null);
    assert.equal(followUpSummary({ score20: 2, appreciation: 'Pas d’avis.' }), null);
    assert.equal(followUpSummary({ feedback: 'Aucune erreur de syntaxe. Bonne citation.' }), null);
});

test('targets a documented misspelling even when only accents differ', () => {
    const result = followUpSummary({ spellingMistakes: [{ wrong: 'echelle', correct: 'échelle' }] });
    assert.match(result.weakness, /echelle/);
    assert.match(result.exercise, /échelle/);
});

test('lists both assignment sources but never uses another student’s correction', () => {
    const rows = assignmentRows([{ _id: '1', feedback: 'Bons exemples.' }], [{
        _id: '2', corrections: [{ studentId: 'other', appreciation: 'Confond deux dates.' }]
    }], 'student');
    assert.equal(rows.length, 2);
    assert.equal(rows[1].correction, undefined);
});
