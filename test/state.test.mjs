import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readState, recordReview, shouldSkipReview, writeState } from '../src/state.mjs';

test('a reviewed fingerprint is skipped on the next Stop in the same session', () => {
  let state = { version: 1, sessions: {} };
  const first = shouldSkipReview({ state, sessionId: 's1', promptId: 'p1', fingerprint: 'f1' });
  assert.equal(first.skip, false);

  state = recordReview(state, { sessionId: 's1', promptId: 'p1', fingerprint: 'f1', blocked: false });
  const second = shouldSkipReview({ state, sessionId: 's1', promptId: 'p1', fingerprint: 'f1' });
  assert.equal(second.skip, true);

  const changedDiff = shouldSkipReview({ state, sessionId: 's1', promptId: 'p1', fingerprint: 'f2' });
  assert.equal(changedDiff.skip, false, 'a new diff gets a new review');

  const otherSession = shouldSkipReview({ state, sessionId: 's2', promptId: 'p1', fingerprint: 'f1' });
  assert.equal(otherSession.skip, false, 'sessions are independent');
});

test('a prompt is blocked at most maxBlocksPerPrompt times', () => {
  let state = { version: 1, sessions: {} };
  state = recordReview(state, { sessionId: 's1', promptId: 'p1', fingerprint: 'f1', blocked: true });
  state = recordReview(state, { sessionId: 's1', promptId: 'p1', fingerprint: 'f2', blocked: true });

  const third = shouldSkipReview({ state, sessionId: 's1', promptId: 'p1', fingerprint: 'f3', maxBlocksPerPrompt: 2 });
  assert.equal(third.skip, true);
  assert.match(third.reason, /handing control back/);

  const newPrompt = shouldSkipReview({ state, sessionId: 's1', promptId: 'p2', fingerprint: 'f3', maxBlocksPerPrompt: 2 });
  assert.equal(newPrompt.skip, false, 'a fresh user prompt resets the budget');
});

test('skipUnchangedDiff=false re-reviews the same fingerprint', () => {
  let state = { version: 1, sessions: {} };
  state = recordReview(state, { sessionId: 's1', promptId: 'p1', fingerprint: 'f1', blocked: false });
  const result = shouldSkipReview({ state, sessionId: 's1', promptId: 'p1', fingerprint: 'f1', skipUnchangedDiff: false });
  assert.equal(result.skip, false);
});

test('state round-trips through disk and survives corruption', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-state-'));
  try {
    let state = { version: 1, sessions: {} };
    state = recordReview(state, { sessionId: 's1', promptId: 'p1', fingerprint: 'f1', blocked: true, now: Date.now() });
    writeState(dir, state);
    const loaded = readState(dir);
    assert.equal(loaded.sessions.s1.blocksByPrompt.p1, 1);
    assert.deepEqual(loaded.sessions.s1.reviewed, ['f1']);

    // Corrupt file degrades to empty state, never throws.
    writeFileSync(join(dir, '.iris', 'state.json'), '{not json');
    assert.deepEqual(readState(dir).sessions, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stale sessions are pruned on write', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-state-'));
  try {
    const old = Date.now() - 30 * 24 * 60 * 60 * 1000;
    let state = { version: 1, sessions: {} };
    state = recordReview(state, { sessionId: 'stale', promptId: 'p', fingerprint: 'f', blocked: false, now: old });
    state = recordReview(state, { sessionId: 'fresh', promptId: 'p', fingerprint: 'f', blocked: false });
    writeState(dir, state);
    const loaded = readState(dir);
    assert.equal(loaded.sessions.stale, undefined);
    assert.ok(loaded.sessions.fresh);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
