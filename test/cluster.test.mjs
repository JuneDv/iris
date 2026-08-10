import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterFindings, maxSeverity, severityRank } from '../src/cluster.mjs';

function finding(overrides = {}) {
  return {
    title: 'Null user id crashes the handler',
    file: 'src/api.ts',
    line: 40,
    severity: 'high',
    category: 'correctness',
    claim: 'req.user.id is read before the auth guard runs',
    failure_scenario: 'An unauthenticated POST throws a TypeError',
    evidence: 'const id = req.user.id',
    suggested_fix: 'Guard before dereferencing',
    confidence: 0.7,
    reviewer: 'gemini-correctness',
    ...overrides,
  };
}

test('findings describing the same defect from two reviewers merge into one corroborated cluster', () => {
  const clusters = clusterFindings([
    finding(),
    finding({ reviewer: 'claude-intent', line: 44, severity: 'critical', confidence: 0.9, title: 'Handler crashes on null user id' }),
  ]);

  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].corroborated, true);
  assert.deepEqual(clusters[0].reviewers.sort(), ['claude-intent', 'gemini-correctness']);
  assert.equal(clusters[0].severity, 'critical', 'cluster takes the harshest severity');
  assert.equal(clusters[0].confidence, 0.9);
  assert.equal(clusters[0].duplicates.length, 1);
});

test('same wording in a different file stays separate', () => {
  const clusters = clusterFindings([finding(), finding({ reviewer: 'claude-intent', file: 'src/other.ts' })]);
  assert.equal(clusters.length, 2);
  assert.ok(clusters.every((cluster) => cluster.corroborated === false));
});

test('unrelated findings far apart in the same file stay separate', () => {
  const clusters = clusterFindings([
    finding(),
    finding({ reviewer: 'gemini-security', line: 400, title: 'Query is built by string concatenation', claim: 'SQL injection through the search parameter' }),
  ]);
  assert.equal(clusters.length, 2);
});

test('a whole-file finding (line 0) can merge with a located one', () => {
  const clusters = clusterFindings([finding(), finding({ reviewer: 'claude-intent', line: 0 })]);
  assert.equal(clusters.length, 1);
});

test('cluster ids are stable across runs', () => {
  const first = clusterFindings([finding()])[0].id;
  const second = clusterFindings([finding({ reviewer: 'other' })])[0].id;
  assert.equal(first, second);
});

test('severity ordering', () => {
  assert.ok(severityRank('critical') > severityRank('high'));
  assert.ok(severityRank('high') > severityRank('medium'));
  assert.equal(maxSeverity('low', 'medium'), 'medium');
  assert.equal(maxSeverity('critical', 'high'), 'critical');
  assert.equal(severityRank('nonsense'), 0);
});
