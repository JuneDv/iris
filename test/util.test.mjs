import test from 'node:test';
import assert from 'node:assert/strict';
import { deepMerge, extractJson, mapWithConcurrency, tokenSimilarity, truncateBytes } from '../src/util.mjs';
import { globToRegExp, matchesAny } from '../src/glob.mjs';

test('extractJson handles fenced, bare, and prose-wrapped JSON', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('Here is the result: {"a": 1}'), { a: 1 });
  assert.deepEqual(extractJson('[1,2]'), [1, 2]);
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson(undefined), null);
});

test('deepMerge merges nested objects and replaces arrays', () => {
  const merged = deepMerge({ a: { b: 1, c: 2 }, list: [1, 2] }, { a: { c: 3 }, list: [9] });
  assert.deepEqual(merged, { a: { b: 1, c: 3 }, list: [9] });
});

test('mapWithConcurrency preserves order and honours the limit', async () => {
  let inFlight = 0;
  let peak = 0;
  const results = await mapWithConcurrency([10, 20, 30, 40, 50], 2, async (value) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight--;
    return value * 2;
  });
  assert.deepEqual(results, [20, 40, 60, 80, 100]);
  assert.ok(peak <= 2, `peak concurrency was ${peak}`);
});

test('tokenSimilarity clusters near-identical claims and separates different ones', () => {
  const high = tokenSimilarity('null user id crashes handler', 'handler crashes on null user id');
  const low = tokenSimilarity('null user id crashes handler', 'sql injection in search query builder');
  assert.ok(high > 0.6, `expected high similarity, got ${high}`);
  assert.ok(low < 0.2, `expected low similarity, got ${low}`);
});

test('truncateBytes marks truncation and stays under budget plus marker', () => {
  const { text, truncated } = truncateBytes('x'.repeat(100), 10, 'diff');
  assert.equal(truncated, true);
  assert.ok(text.includes('iris truncated 90 bytes'));
  const untouched = truncateBytes('short', 100);
  assert.equal(untouched.truncated, false);
  assert.equal(untouched.text, 'short');
});

test('glob matcher covers the config exclude idioms', () => {
  assert.ok(globToRegExp('**/node_modules/**').test('a/b/node_modules/c/d.js'));
  assert.ok(globToRegExp('**/node_modules/**').test('node_modules/c.js'));
  assert.ok(globToRegExp('**/*.min.js').test('dist/app.min.js'));
  assert.ok(globToRegExp('**/*.min.js').test('app.min.js'));
  assert.ok(globToRegExp('**/.env.*').test('config/.env.production'));
  assert.ok(!globToRegExp('**/*.min.js').test('app.js'));
  assert.ok(!globToRegExp('*.js').test('nested/app.js'), 'single star must not cross directories');
  assert.ok(matchesAny('./src/x.lock', ['**/*.lock']));
});
