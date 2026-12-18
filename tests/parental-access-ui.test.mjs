import test from 'node:test';
import assert from 'node:assert/strict';
import { getParentalView } from '../client/src/features/eleve/parentalAccess/useParentalAccess.js';

test('a short authorization cannot be extended by the UI while offline', () => {
  const sample = { state: 'limited', at: 1000, until: 9000, remainingMs: 60000, countdown: true, problem: true };
  assert.equal(getParentalView(sample, 8999).state, 'limited');
  assert.equal(getParentalView(sample, 9000).state, 'offline');
});

test('the timer uses monotonic time and pauses activity at expiry', () => {
  const sample = { state: 'limited', at: 1000, until: 9000, remainingMs: 60000, countdown: true };
  assert.equal(getParentalView(sample, 6500).remainingSeconds, 55);
  assert.equal(getParentalView(sample, 10000).state, 'paused');
});

test('the end of the last authorized seconds is a daily limit, not another lease', () => {
  const sample = { state: 'limited', at: 1000, until: 4500, remainingMs: 4000, countdown: true };
  assert.equal(getParentalView(sample, 5000).state, 'dailyLimit');
  assert.equal(getParentalView(sample, 5000).remainingSeconds, 0);
});
