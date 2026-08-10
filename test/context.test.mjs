import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectContext } from '../src/context.mjs';
import { DEFAULT_CONFIG } from '../src/config.mjs';

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'iris-repo-'));
  const run = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@test');
  run('config', 'user.name', 'test');
  writeFileSync(join(dir, 'app.js'), 'export function add(a, b) {\n  return a + b;\n}\n');
  run('add', '.');
  run('commit', '-q', '-m', 'init');
  return { dir, run };
}

test('worktree mode picks up modified, untracked and excluded files', () => {
  const { dir } = makeRepo();
  try {
    writeFileSync(join(dir, 'app.js'), 'export function add(a, b) {\n  return a - b;\n}\n');
    writeFileSync(join(dir, 'fresh.js'), 'export const token = "value";\n');
    mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'x', 'index.js'), 'junk');
    writeFileSync(join(dir, '.env'), 'SECRET=very-secret-value\n');

    const context = collectContext(DEFAULT_CONFIG, { cwd: dir });

    const paths = context.files.map((file) => file.path);
    assert.deepEqual(paths.sort(), ['app.js', 'fresh.js']);
    assert.ok(context.excludedFiles.includes('.env'), '.env must be excluded from the payload');
    assert.ok(context.excludedFiles.some((path) => path.includes('node_modules')));
    assert.ok(context.diff.includes('return a - b'));
    assert.ok(context.diff.includes('new file (untracked)'), 'untracked file appears as synthetic patch');
    assert.ok(!context.diff.includes('very-secret-value'));
    assert.ok(context.stats.changedLines > 0);
    assert.equal(typeof context.fingerprint, 'string');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('staged mode sees only the index', () => {
  const { dir, run } = makeRepo();
  try {
    writeFileSync(join(dir, 'staged.js'), 'staged\n');
    run('add', 'staged.js');
    writeFileSync(join(dir, 'unstaged.js'), 'unstaged\n');

    const context = collectContext(DEFAULT_CONFIG, { cwd: dir, mode: 'staged' });
    assert.deepEqual(context.files.map((file) => file.path), ['staged.js']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('range mode reviews base...HEAD and requires a base', () => {
  const { dir, run } = makeRepo();
  try {
    run('checkout', '-q', '-b', 'feature');
    writeFileSync(join(dir, 'feature.js'), 'new\n');
    run('add', '.');
    run('commit', '-q', '-m', 'feature work');

    const context = collectContext(DEFAULT_CONFIG, { cwd: dir, mode: 'range', base: 'main' });
    assert.deepEqual(context.files.map((file) => file.path), ['feature.js']);

    assert.throws(() => collectContext(DEFAULT_CONFIG, { cwd: dir, mode: 'range', base: null }), /requires a base/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprint changes when the diff changes and is stable when it does not', () => {
  const { dir } = makeRepo();
  try {
    writeFileSync(join(dir, 'app.js'), 'v1\n');
    const first = collectContext(DEFAULT_CONFIG, { cwd: dir }).fingerprint;
    const again = collectContext(DEFAULT_CONFIG, { cwd: dir }).fingerprint;
    writeFileSync(join(dir, 'app.js'), 'v2\n');
    const changed = collectContext(DEFAULT_CONFIG, { cwd: dir }).fingerprint;
    assert.equal(first, again);
    assert.notEqual(first, changed);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('secrets in file contents are redacted in the payload', () => {
  const { dir } = makeRepo();
  try {
    writeFileSync(join(dir, 'config.js'), 'export const key = "sk-ant-abcdefghijklmnop1234";\n');
    const context = collectContext(DEFAULT_CONFIG, { cwd: dir });
    const payload = JSON.stringify({ diff: context.diff, files: context.fileContents });
    assert.ok(!payload.includes('sk-ant-abcdefghijklmnop1234'));
    assert.ok(Object.keys(context.redactions).length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a non-repo directory throws a clear error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-norepo-'));
  try {
    assert.throws(() => collectContext(DEFAULT_CONFIG, { cwd: dir }), /Not a git repository/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
