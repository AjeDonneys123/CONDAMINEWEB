import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseLevel, competencies, criteriaFor, readProfile } from '../client/src/features/prof/students/skillsReference.mjs';

test('the seven competencies have separate expectations in 6e, 5e and 3e', () => {
  assert.equal(competencies.length, 7);
  assert.equal(baseLevel('6eD'), '6');
  assert.equal(baseLevel('3ème AB DNL'), '3');
  assert.equal(baseLevel('2de'), '');
  for (const level of ['6', '5', '3']) assert.ok(criteriaFor(level).every((criterion) => criterion.detail));
  assert.notEqual(criteriaFor('5')[4].detail, criteriaFor('3')[4].detail);
});

test('an exported profile can only be imported for the same class and pupil', () => {
  const context = { classId: 'classe-fictive', studentId: 'eleve-fictif' };
  const file = { version: 1, ...context, skills: { sources: { step: 2, evidence: 'Copie fictive, Q2 : cite la carte.' } }, knowledge: 'Chapitre brouillon.' };
  assert.deepEqual(readProfile(JSON.parse(JSON.stringify(file)), context), { skills: file.skills, knowledge: file.knowledge });
  assert.throws(() => readProfile(file, { ...context, studentId: 'autre-eleve' }));
  assert.throws(() => readProfile(file, { ...context, classId: 'autre-classe' }));
  assert.throws(() => readProfile({ ...file, skills: { sources: { step: 3, evidence: '  ' } } }, context));
});
