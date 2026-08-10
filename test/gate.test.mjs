import test from 'node:test';
import assert from 'node:assert/strict';
import { applyGate, verdictPasses } from '../src/gate.mjs';

function finding(overrides = {}) {
  return { severity: 'high', verdict: 'confirmed', confidence: 0.8, title: 'x', ...overrides };
}

test('confirmed high-severity findings block; refuted ones never do', () => {
  const result = applyGate([finding(), finding({ verdict: 'refuted', severity: 'critical' })], { blockOn: ['critical', 'high'] });
  assert.equal(result.shouldBlock, true);
  assert.equal(result.blocking.length, 1);
  assert.equal(result.advisory.length, 1);
});

test('severity below the blockOn threshold is advisory even when confirmed', () => {
  const result = applyGate([finding({ severity: 'medium' })], { blockOn: ['critical', 'high'] });
  assert.equal(result.shouldBlock, false);
  assert.equal(result.advisory.length, 1);
});

test('uncertain verdict blocks only under the not-refuted policy', () => {
  const strict = applyGate([finding({ verdict: 'uncertain' })], { blockOn: ['high'], requireVerdict: 'confirmed' });
  assert.equal(strict.shouldBlock, false);
  const lenient = applyGate([finding({ verdict: 'uncertain' })], { blockOn: ['high'], requireVerdict: 'not-refuted' });
  assert.equal(lenient.shouldBlock, true);
});

test('unchallenged findings gate on severity alone (fail-closed)', () => {
  const high = applyGate([finding({ verdict: 'unchallenged' })], { blockOn: ['high'] });
  assert.equal(high.shouldBlock, true, 'no challenge was possible — the finding must not be waved through');
  const low = applyGate([finding({ verdict: 'unchallenged', severity: 'medium' })], { blockOn: ['high'] });
  assert.equal(low.shouldBlock, false);
});

test('uncertain after a failed challenge does not block under the confirmed policy', () => {
  const result = applyGate([finding({ verdict: 'uncertain' })], { blockOn: ['high'], requireVerdict: 'confirmed' });
  assert.equal(result.shouldBlock, false);
});

test('empty blockOn disables blocking entirely', () => {
  const result = applyGate([finding({ severity: 'critical' })], { blockOn: [] });
  assert.equal(result.shouldBlock, false);
});

test('blocking findings sort by severity then confidence', () => {
  const result = applyGate(
    [finding({ severity: 'high', confidence: 0.6, title: 'b' }), finding({ severity: 'critical', title: 'a' }), finding({ severity: 'high', confidence: 0.9, title: 'c' })],
    { blockOn: ['critical', 'high'] },
  );
  assert.deepEqual(result.blocking.map((entry) => entry.title), ['a', 'c', 'b']);
});

test('verdictPasses table', () => {
  assert.equal(verdictPasses('refuted', 'not-refuted'), false);
  assert.equal(verdictPasses('uncertain', 'not-refuted'), true);
  assert.equal(verdictPasses('uncertain', 'confirmed'), false);
  assert.equal(verdictPasses('confirmed', 'confirmed'), true);
  assert.equal(verdictPasses('unchallenged', 'confirmed'), true);
});
