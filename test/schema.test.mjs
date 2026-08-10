import test from 'node:test';
import assert from 'node:assert/strict';
import { FINDINGS_SCHEMA, normalizeChallengePayload, normalizeFindingsPayload, toGeminiSchema } from '../src/schema.mjs';

test('toGeminiSchema uppercases types, keeps enums, drops unsupported keys', () => {
  const converted = toGeminiSchema(FINDINGS_SCHEMA);
  assert.equal(converted.type, 'OBJECT');
  assert.equal(converted.properties.findings.type, 'ARRAY');
  assert.equal(converted.properties.findings.items.properties.severity.type, 'STRING');
  assert.deepEqual(converted.properties.findings.items.properties.severity.enum, ['critical', 'high', 'medium', 'low']);
  assert.ok(Array.isArray(converted.propertyOrdering));
  assert.equal(JSON.stringify(converted).includes('"additionalProperties"'), false);
});

test('normalizeFindingsPayload survives malformed model output', () => {
  const payload = normalizeFindingsPayload(
    {
      summary: 'ok',
      findings: [
        { title: 'x', file: './src/a.ts', line: '12', severity: 'BLOCKER', confidence: '0.9' },
        null,
        { claim: 'only a claim', severity: 'high', line: -5, confidence: 7 },
      ],
    },
    { reviewerId: 'r1' },
  );
  assert.equal(payload.findings.length, 2);
  assert.equal(payload.findings[0].file, 'src/a.ts');
  assert.equal(payload.findings[0].line, 12);
  assert.equal(payload.findings[0].severity, 'medium', 'unknown severity coerces to medium');
  assert.equal(payload.findings[0].confidence, 0.9);
  assert.equal(payload.findings[1].line, 0);
  assert.equal(payload.findings[1].confidence, 1, 'confidence clamps to [0,1]');
  assert.equal(payload.findings[1].title, 'only a claim');
  assert.ok(payload.findings.every((finding) => finding.reviewer === 'r1'));
});

test('a bare array response is treated as the findings list', () => {
  const payload = normalizeFindingsPayload([{ title: 't', severity: 'low', confidence: 0.5 }], { reviewerId: 'r' });
  assert.equal(payload.findings.length, 1);
  assert.equal(payload.summary, '');
});

test('normalizeChallengePayload defaults to uncertain', () => {
  assert.equal(normalizeChallengePayload({ verdict: 'CONFIRMED', severity: 'high' }).verdict, 'confirmed');
  assert.equal(normalizeChallengePayload({ verdict: 'maybe?' }).verdict, 'uncertain');
  assert.equal(normalizeChallengePayload(null).verdict, 'uncertain');
  assert.equal(normalizeChallengePayload({ severity: 'huge' }).severity, null);
});
