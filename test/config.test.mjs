import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, parseBoolean } from '../src/config.mjs';
import { parseFlags } from '../src/cli.mjs';

const CLEAN_ENV = {};

test('defaults load without any files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-cfg-'));
  try {
    const { config, sources } = loadConfig({ cwd: dir, env: CLEAN_ENV });
    assert.ok(config.reviewers.length >= 2);
    assert.deepEqual(sources, ['defaults']);
    assert.deepEqual(config.gate.blockOn, ['critical', 'high']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('project config overrides defaults and records its source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-cfg-'));
  try {
    writeFileSync(
      join(dir, 'iris.config.json'),
      JSON.stringify({
        '// note': 'comment keys are ignored',
        gate: { blockOn: ['critical'] },
        reviewers: [{ id: 'only', provider: 'gemini', model: 'gemini-2.5-pro', lens: 'correctness' }],
      }),
    );
    const { config, sources } = loadConfig({ cwd: dir, env: CLEAN_ENV });
    assert.deepEqual(config.gate.blockOn, ['critical']);
    assert.equal(config.reviewers.length, 1);
    assert.ok(sources.some((source) => source.endsWith('iris.config.json')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('profiles apply on top and unknown profiles fail loudly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-cfg-'));
  try {
    const { config } = loadConfig({ cwd: dir, env: CLEAN_ENV, profile: 'fast' });
    assert.ok(config.reviewers.every((reviewer) => ['gemini-2.5-flash', 'claude-sonnet-5'].includes(reviewer.model)));
    assert.throws(() => loadConfig({ cwd: dir, env: CLEAN_ENV, profile: 'nope' }), /Unknown profile/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('environment variables override files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-cfg-'));
  try {
    const { config } = loadConfig({ cwd: dir, env: { IRIS_BLOCK_ON: 'critical', IRIS_AUTO_REVIEW: 'false', IRIS_CONCURRENCY: '9' } });
    assert.deepEqual(config.gate.blockOn, ['critical']);
    assert.equal(config.auto.enabled, false);
    assert.equal(config.runtime.concurrency, 9);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid config is rejected with all problems listed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-cfg-'));
  try {
    writeFileSync(
      join(dir, 'iris.config.json'),
      JSON.stringify({ reviewers: [{ id: 'a', provider: 'gemini' }, { id: 'a', provider: 'gemini', model: 'x' }], gate: { blockOn: ['blocker'] } }),
    );
    assert.throws(() => loadConfig({ cwd: dir, env: CLEAN_ENV }), (error) => {
      assert.match(error.message, /missing "model"/);
      assert.match(error.message, /duplicate reviewer id/);
      assert.match(error.message, /unknown severity "blocker"/);
      return true;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('broken JSON names the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-cfg-'));
  try {
    writeFileSync(join(dir, 'iris.config.json'), '{oops');
    assert.throws(() => loadConfig({ cwd: dir, env: CLEAN_ENV }), /iris\.config\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseBoolean accepts the usual spellings', () => {
  for (const truthy of ['1', 'true', 'yes', 'on', 'anything']) assert.equal(parseBoolean(truthy), true, truthy);
  for (const falsy of ['0', 'false', 'no', 'off', '']) assert.equal(parseBoolean(falsy), false, falsy);
});

test('parseFlags handles values, inline values, booleans and positionals', () => {
  const flags = parseFlags(['stop', '--base', 'main', '--profile=deep', '--staged', '--task', 'do the thing', '--no-cross-examine']);
  assert.deepEqual(flags._, ['stop']);
  assert.equal(flags.base, 'main');
  assert.equal(flags.profile, 'deep');
  assert.equal(flags.staged, true);
  assert.equal(flags.task, 'do the thing');
  assert.equal(flags['no-cross-examine'], true);
});
