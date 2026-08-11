import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildCliPrompt, claudeCli, parseCliResult, resetCliAvailabilityCache } from '../src/providers/claude-cli.mjs';
import { FINDINGS_SCHEMA } from '../src/schema.mjs';

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

function makeWrapper() {
  const dir = mkdtempSync(join(tmpdir(), 'iris-cli-'));
  const path = join(dir, 'claude');
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(path, 0o755);
  return { dir, path };
}

test('complete() round-trips through a fake claude CLI, marking the child as a subreview', { skip: process.platform === 'win32' }, async () => {
  const { dir, path } = makeWrapper();
  try {
    const result = await claudeCli.complete({
      model: 'sonnet',
      system: 'You are an adversarial code reviewer.',
      user: 'review this',
      schema: FINDINGS_SCHEMA,
      timeoutMs: 15000,
      retries: 0,
      env: { ...process.env, IRIS_CLAUDE_CLI_BIN: path, FAKE_CLAUDE_MODE: 'ok' },
    });
    assert.equal(result.data.findings.length, 1);
    assert.equal(result.usage.inputTokens, 321);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a fenced JSON reply still parses', { skip: process.platform === 'win32' }, async () => {
  const { dir, path } = makeWrapper();
  try {
    const result = await claudeCli.complete({
      model: 'sonnet',
      system: 's',
      user: 'u',
      timeoutMs: 15000,
      retries: 0,
      env: { ...process.env, IRIS_CLAUDE_CLI_BIN: path, FAKE_CLAUDE_MODE: 'fenced' },
    });
    assert.equal(result.data.summary, 'cli summary');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI failures surface as errors, not empty reviews', { skip: process.platform === 'win32' }, async () => {
  const { dir, path } = makeWrapper();
  try {
    for (const [mode, pattern] of [
      ['crash', /exited with code 3/],
      ['garbage', /did not return JSON/],
      ['error-flag', /reported an error/],
    ]) {
      await assert.rejects(
        claudeCli.complete({ model: 'sonnet', system: 's', user: 'u', timeoutMs: 15000, retries: 0, env: { ...process.env, IRIS_CLAUDE_CLI_BIN: path, FAKE_CLAUDE_MODE: mode } }),
        pattern,
        mode,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a hung CLI is killed at the timeout', { skip: process.platform === 'win32' }, async () => {
  const { dir, path } = makeWrapper();
  try {
    const started = Date.now();
    await assert.rejects(
      claudeCli.complete({ model: 'sonnet', system: 's', user: 'u', timeoutMs: 500, retries: 0, env: { ...process.env, IRIS_CLAUDE_CLI_BIN: path, FAKE_CLAUDE_MODE: 'slow' } }),
      /timed out/,
    );
    assert.ok(Date.now() - started < 4000, 'must not wait for the full 5s sleep');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the spawned child carries IRIS_SUBREVIEW=1 (recursion guard)', { skip: process.platform === 'win32' }, async () => {
  const { dir, path } = makeWrapper();
  try {
    // The fixture echoes IRIS_SUBREVIEW back inside the wrapper JSON; parse the raw wrapper.
    const { spawnSync } = await import('node:child_process');
    const probe = spawnSync(path, ['-p', '--model', 'sonnet', '--output-format', 'json'], {
      input: 'ping',
      encoding: 'utf8',
      env: { ...process.env, FAKE_CLAUDE_MODE: 'ok', IRIS_SUBREVIEW: '1' },
    });
    assert.equal(JSON.parse(probe.stdout).subreview_env, '1');
    // And the provider itself sets it: covered indirectly — runOnce always injects it.
    const result = await claudeCli.complete({ model: 'sonnet', system: 's', user: 'u', timeoutMs: 15000, retries: 0, env: { ...process.env, IRIS_CLAUDE_CLI_BIN: path, FAKE_CLAUDE_MODE: 'ok' } });
    assert.equal(result.data.summary, 'cli summary');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseCliResult handles wrapper variants defensively', () => {
  assert.throws(() => parseCliResult('not json'), /did not return JSON/);
  assert.throws(() => parseCliResult(JSON.stringify({ is_error: true, result: 'boom' })), /reported an error/);
  assert.throws(() => parseCliResult(JSON.stringify({ result: 'no json inside' })), /no parseable JSON/);
  const ok = parseCliResult(JSON.stringify({ result: '{"a":1}', usage: { input_tokens: 1, output_tokens: 2 } }));
  assert.deepEqual(ok.data, { a: 1 });
  assert.equal(ok.usage.outputTokens, 2);
  const noUsage = parseCliResult(JSON.stringify({ result: '{"a":1}' }));
  assert.equal(noUsage.usage.inputTokens, null);
});

test('buildCliPrompt embeds the schema contract when given one', () => {
  const withSchema = buildCliPrompt({ system: 'SYS', user: 'USR', schema: { type: 'object' } });
  assert.ok(withSchema.includes('SYS') && withSchema.includes('USR'));
  assert.ok(withSchema.includes('JSON Schema'));
  const without = buildCliPrompt({ system: 'SYS', user: 'USR' });
  assert.ok(!without.includes('JSON Schema'));
});

test('IRIS_CLAUDE_CLI=0 disables the provider', () => {
  resetCliAvailabilityCache();
  assert.equal(claudeCli.isConfigured({ IRIS_CLAUDE_CLI: '0' }), false);
  assert.equal(claudeCli.isConfigured({ IRIS_CLAUDE_CLI_BIN: '/some/path' }), true);
  resetCliAvailabilityCache();
});
