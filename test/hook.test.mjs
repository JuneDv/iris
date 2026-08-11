import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/iris', import.meta.url));

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'iris-hook-'));
  const run = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@test');
  run('config', 'user.name', 'test');
  writeFileSync(join(dir, 'a.js'), 'base\n');
  run('add', '.');
  run('commit', '-q', '-m', 'init');
  return dir;
}

/** Run the real binary the way Claude Code would: payload on stdin, JSON on stdout. */
function runHook(cwd, payload, env = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [BIN, 'hook', 'stop'],
      { cwd, env: { ...process.env, GEMINI_API_KEY: '', GOOGLE_API_KEY: '', ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '', ANTHROPIC_BASE_URL: '', ...env }, timeout: 30000 },
      (error, stdout, stderr) => {
        if (error && error.code !== 0) return reject(new Error(`exit ${error.code}: ${stderr}`));
        resolve({ stdout, stderr, code: child.exitCode });
      },
    );
    child.stdin.end(JSON.stringify(payload));
  });
}

test('hook exits 0 and stays silent when there is nothing to review', async () => {
  const dir = makeRepo();
  try {
    const { stdout, code } = await runHook(dir, { session_id: 's', prompt_id: 'p', cwd: dir });
    assert.equal(code, 0);
    assert.equal(stdout.trim(), '', 'no changes -> no output at all');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook exits 0 with a warning systemMessage when no provider is configured', async () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'a.js'), 'line1\nline2\nline3\nline4\n');
    const { stdout, code } = await runHook(dir, { session_id: 's', prompt_id: 'p', cwd: dir });
    assert.equal(code, 0, 'a failed review must never break the session');
    const output = JSON.parse(stdout);
    assert.equal(output.decision, undefined, 'must not block on an error');
    assert.match(output.systemMessage, /did not run/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook respects IRIS_AUTO_REVIEW=0', async () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'a.js'), 'line1\nline2\nline3\nline4\n');
    const { stdout, code } = await runHook(dir, { session_id: 's', prompt_id: 'p', cwd: dir }, { IRIS_AUTO_REVIEW: '0' });
    assert.equal(code, 0);
    assert.equal(stdout.trim(), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook skips plan mode', async () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'a.js'), 'line1\nline2\nline3\nline4\n');
    const { stdout } = await runHook(dir, { session_id: 's', prompt_id: 'p', cwd: dir, permission_mode: 'plan' });
    assert.equal(stdout.trim(), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook exits silently inside a subreview (recursion guard)', async () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, 'a.js'), 'line1\nline2\nline3\nline4\n');
    const { stdout, code } = await runHook(dir, { session_id: 's', prompt_id: 'p', cwd: dir }, { IRIS_SUBREVIEW: '1', GEMINI_API_KEY: 'fake' });
    assert.equal(code, 0);
    assert.equal(stdout.trim(), '', 'a nested claude session must never trigger a review');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook tolerates garbage on stdin', async () => {
  const dir = makeRepo();
  try {
    const result = await new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        [BIN, 'hook', 'stop'],
        { cwd: dir, env: { ...process.env, GEMINI_API_KEY: '', GOOGLE_API_KEY: '', ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '' }, timeout: 30000 },
        (error, stdout, stderr) => (error && error.code !== 0 ? reject(error) : resolve({ stdout, code: child.exitCode })),
      );
      child.stdin.end('this is not json{{{');
    });
    assert.equal(result.code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
