import test from 'node:test';
import assert from 'node:assert/strict';
import { PLACEHOLDER, redact } from '../src/redact.mjs';

test('API keys of known shapes are removed', () => {
  const input = [
    'anthropic: sk-ant-abcdefghijklmnop1234',
    'openai: sk-proj-abcdefghijklmnopqrstuv',
    'google: AIzaSyA1234567890abcdefghijklmnopqrstuvw',
    'aws: AKIAIOSFODNN7EXAMPLE',
    'github: ghp_abcdefghijklmnopqrst123456',
  ].join('\n');
  const { text, count } = redact(input);
  assert.ok(!text.includes('sk-ant-abcdefghijklmnop1234'));
  assert.ok(!text.includes('AKIAIOSFODNN7EXAMPLE'));
  assert.ok(!text.includes('ghp_abcdefghijklmnopqrst123456'));
  assert.equal(count >= 5, true);
});

test('private key blocks are removed wholesale', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA7\nmore\n-----END RSA PRIVATE KEY-----';
  const { text } = redact(`before\n${pem}\nafter`);
  assert.ok(!text.includes('MIIEpAIBAAKCAQEA7'));
  assert.ok(text.includes('before'));
  assert.ok(text.includes('after'));
});

test('connection-string passwords are masked but the URL shape survives', () => {
  const { text } = redact('db = "postgres://app:hunter2secret@db.internal:5432/prod"');
  assert.ok(!text.includes('hunter2secret'));
  assert.ok(text.includes('postgres://app:'));
  assert.ok(text.includes('@db.internal'));
});

test('quoted secret assignments are masked, keeping the key name', () => {
  const { text } = redact(`const apiKey = "abcd1234efgh5678"`);
  assert.ok(text.includes('apiKey'));
  assert.ok(!text.includes('abcd1234efgh5678'));
  assert.ok(text.includes(PLACEHOLDER));
});

test('ordinary code is untouched', () => {
  const code = 'function add(a, b) {\n  return a + b; // token of appreciation\n}\n';
  const { text, count } = redact(code);
  assert.equal(text, code);
  assert.equal(count, 0);
});

test('redaction can be disabled', () => {
  const input = 'sk-ant-abcdefghijklmnop1234';
  assert.equal(redact(input, { enabled: false }).text, input);
});
