import test from 'node:test';
import assert from 'node:assert/strict';
import { pickChallengers, runReview } from '../src/review.mjs';

const CONTEXT = {
  root: '/repo',
  mode: 'worktree',
  base: null,
  head: 'abc1234',
  branch: 'main',
  files: [{ path: 'src/a.ts', added: 10, removed: 2 }],
  excludedFiles: [],
  overflowFiles: 0,
  diff: '+++ b/src/a.ts\n+const id = req.user.id;',
  diffTruncated: false,
  fileContents: [],
  redactions: {},
  stats: { files: 1, added: 10, removed: 2, changedLines: 12 },
  fingerprint: 'deadbeef',
};

function makeFinding(overrides = {}) {
  return {
    title: 'Null user id crashes handler',
    file: 'src/a.ts',
    line: 3,
    severity: 'high',
    category: 'correctness',
    claim: 'req.user is undefined for unauthenticated requests',
    failure_scenario: 'POST without a session throws TypeError',
    evidence: 'const id = req.user.id',
    suggested_fix: 'guard req.user',
    confidence: 0.8,
    ...overrides,
  };
}

function fakeProviders({ geminiFindings = [], anthropicFindings = [], challengeVerdict = 'confirmed', fail = {} } = {}) {
  const calls = { review: [], challenge: [] };
  const makeProvider = (name, findings) => ({
    name,
    envKeys: [`${name.toUpperCase()}_KEY`],
    isConfigured: () => true,
    async complete({ model, system, user }) {
      if (fail[name]) throw new Error(`${name} exploded`);
      if (system.includes('cross-examining')) {
        calls.challenge.push({ provider: name, model });
        return { data: { verdict: challengeVerdict, reasoning: 'traced it', severity: 'high', refutation: '' }, usage: { inputTokens: 10, outputTokens: 5 } };
      }
      calls.review.push({ provider: name, model, user });
      return { data: { summary: `${name} summary`, findings }, usage: { inputTokens: 100, outputTokens: 50 } };
    },
  });
  return {
    calls,
    providers: {
      gemini: makeProvider('gemini', geminiFindings),
      anthropic: makeProvider('anthropic', anthropicFindings),
    },
  };
}

const CONFIG = {
  reviewers: [
    { id: 'g-correct', provider: 'gemini', model: 'g-pro', lens: 'correctness' },
    { id: 'a-intent', provider: 'anthropic', model: 'a-opus', lens: 'intent' },
  ],
  crossExamine: { enabled: true, challengersPerFinding: 1, preferDifferentProvider: true },
  gate: { blockOn: ['critical', 'high'], requireVerdict: 'confirmed' },
  runtime: { concurrency: 2, timeoutMs: 1000, retries: 0 },
};

test('a finding raised by gemini is challenged by anthropic, confirmed, and blocks', async () => {
  const { providers, calls } = fakeProviders({ geminiFindings: [makeFinding()] });
  const report = await runReview({ config: CONFIG, context: CONTEXT, task: 'add auth', env: {}, providers });

  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].verdict, 'confirmed');
  assert.equal(report.findings[0].independentlyChallenged, true);
  assert.equal(report.gate.shouldBlock, true);
  assert.deepEqual(calls.challenge.map((call) => call.provider), ['anthropic'], 'challenger must be the other provider');
  assert.equal(report.usage.inputTokens, 210);
});

test('a refuted finding does not block and is reported as refuted', async () => {
  const { providers } = fakeProviders({ geminiFindings: [makeFinding()], challengeVerdict: 'refuted' });
  const report = await runReview({ config: CONFIG, context: CONTEXT, env: {}, providers });
  assert.equal(report.findings[0].verdict, 'refuted');
  assert.equal(report.gate.shouldBlock, false);
});

test('one provider failing degrades to a partial review instead of an error', async () => {
  const { providers } = fakeProviders({ anthropicFindings: [makeFinding()], fail: { gemini: true } });
  const report = await runReview({ config: CONFIG, context: CONTEXT, env: {}, providers });
  const failed = report.reviewers.find((reviewer) => reviewer.id === 'g-correct');
  assert.equal(failed.ok, false);
  assert.match(failed.error, /exploded/);
  // anthropic raised it; the only other configured provider (gemini) is down, so
  // the challenge fails and the verdict resolves to uncertain — which does not block.
  assert.equal(report.findings[0].verdict, 'uncertain');
  assert.equal(report.gate.shouldBlock, false);
});

test('every reviewer failing throws', async () => {
  const { providers } = fakeProviders({ fail: { gemini: true, anthropic: true } });
  await assert.rejects(() => runReview({ config: CONFIG, context: CONTEXT, env: {}, providers }), /Every reviewer failed/);
});

test('clean review produces no findings, no block, and both summaries', async () => {
  const { providers } = fakeProviders({});
  const report = await runReview({ config: CONFIG, context: CONTEXT, env: {}, providers });
  assert.equal(report.findings.length, 0);
  assert.equal(report.gate.shouldBlock, false);
  assert.equal(report.reviewers.filter((reviewer) => reviewer.ok).length, 2);
});

test('cross-examination disabled: unchallenged high finding still blocks', async () => {
  const { providers, calls } = fakeProviders({ geminiFindings: [makeFinding()] });
  const config = { ...CONFIG, crossExamine: { enabled: false } };
  const report = await runReview({ config, context: CONTEXT, env: {}, providers });
  assert.equal(calls.challenge.length, 0);
  assert.equal(report.findings[0].verdict, 'unchallenged');
  assert.equal(report.gate.shouldBlock, true);
});

test('single-provider setup warns and marks challenges as non-independent', async () => {
  const { providers } = fakeProviders({ geminiFindings: [makeFinding()] });
  const config = {
    ...CONFIG,
    reviewers: [
      { id: 'g-1', provider: 'gemini', model: 'g-pro', lens: 'correctness' },
      { id: 'g-2', provider: 'gemini', model: 'g-flash', lens: 'security' },
    ],
  };
  const report = await runReview({ config, context: CONTEXT, env: {}, providers });
  assert.ok(report.warnings.some((warning) => warning.includes('cannot be independent')));
  assert.equal(report.findings[0].independentlyChallenged, false);
  assert.equal(report.gate.shouldBlock, true, 'still blocks, but the report says the challenge was same-provider');
});

test('the task brief reaches the reviewer prompt', async () => {
  const { providers, calls } = fakeProviders({});
  await runReview({ config: CONFIG, context: CONTEXT, task: 'implement rate limiting on login', env: {}, providers });
  assert.ok(calls.review.every((call) => call.user.includes('implement rate limiting on login')));
});

test('pickChallengers avoids the raising provider and rotates through the pool', () => {
  const reviewers = [
    { id: 'g-1', provider: 'gemini', model: 'g-pro' },
    { id: 'a-1', provider: 'anthropic', model: 'a-opus' },
    { id: 'a-2', provider: 'anthropic', model: 'a-sonnet' },
  ];
  const finding = { reviewers: ['g-1'] };
  const first = pickChallengers(finding, reviewers, { challengersPerFinding: 1 }, 0);
  assert.equal(first.length, 1);
  assert.equal(first[0].provider, 'anthropic');
  const second = pickChallengers(finding, reviewers, { challengersPerFinding: 1 }, 1);
  assert.notEqual(first[0].id, second[0].id, 'rotation spreads challenges across the pool');
});

test('pickChallengers falls back to same-provider when nothing else exists, but never the raiser itself', () => {
  const reviewers = [
    { id: 'g-1', provider: 'gemini', model: 'g-pro' },
    { id: 'g-2', provider: 'gemini', model: 'g-flash' },
  ];
  const picked = pickChallengers({ reviewers: ['g-1'] }, reviewers, { challengersPerFinding: 2 }, 0);
  assert.deepEqual(picked.map((entry) => entry.id), ['g-2']);
  assert.equal(picked[0].sameProvider, true);
});

test('explicit crossExamine.model wins', () => {
  const picked = pickChallengers({ reviewers: ['g-1'] }, [], { model: 'anthropic:claude-opus-5' }, 0);
  assert.deepEqual(picked, [{ id: 'anthropic:claude-opus-5', provider: 'anthropic', model: 'claude-opus-5' }]);
});
