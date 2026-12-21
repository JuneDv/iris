import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkBriefOptions, resolveAlternatives } from '../src/options.mjs';
import { reviewPlan } from '../src/review.mjs';
import { buildViewer } from '../src/viz.mjs';
import { codes, loadBrief, loadPlan, space } from './helpers.mjs';

const withOptions = (options) => ({ ...loadBrief(), options });
const decision = (review, item) => review.options.decisions.find((d) => d.item === item);

test('대안은 유형의 기본값을 받고, 대안에 적은 값이 공통 값보다 앞선다', () => {
  const brief = withOptions({
    priorities: ['wet'],
    decisions: { ldk: 'open', entry_side: 'S' },
    alternatives: [
      { id: 'a', type: 'compact' },
      { id: 'b', type: 'courtyard', priorities: ['south'], decisions: { ldk: 'separate' } },
      { id: 'c', name: '직접 정한 안', strategy: '안방을 1층에 둔다.', decisions: { master_level: 1 } },
    ],
  });
  const [a, b, c] = resolveAlternatives(brief);
  assert.equal(a.name, '시공 단순화');
  assert.deepEqual(a.brief.options.priorities, ['structure', 'simple_form', 'module', 'wet']);
  assert.deepEqual(a.brief.options.decisions, { ldk: 'open', entry_side: 'S', massing: 'box' });
  assert.deepEqual(b.brief.options.priorities, ['south']);
  assert.deepEqual(b.brief.options.decisions, { ldk: 'separate', entry_side: 'S', massing: 'L' });
  assert.deepEqual(c.brief.options.priorities, ['wet']);
  assert.equal(c.brief.options.strategy, '안방을 1층에 둔다.');
  assert.equal(c.brief.options.alternatives, undefined);
  assert.deepEqual(c.brief.options.alternative, { id: 'c', name: '직접 정한 안' });
});

test('대안을 지정하지 않으면 요구사항 그대로 한 안이다', () => {
  const brief = withOptions({ priorities: ['south'] });
  const all = resolveAlternatives(brief);
  assert.equal(all.length, 1);
  assert.equal(all[0].id, null);
  assert.equal(all[0].brief, brief);
});

test('없는 기준, 항목, 값, 유형은 요구사항 단계에서 거른다', () => {
  const errors = checkBriefOptions(withOptions({
    priorities: ['view', 'south', 'south'],
    decisions: { roof: 'gable', entry_side: 'up' },
    alternatives: [{ id: 'a b' }, { id: 'x', type: 'tower' }, { id: 'x', type: 'compact' }],
  }));
  assert.equal(errors.length, 8);
  assert.throws(() => resolveAlternatives(withOptions({ priorities: ['view'] })), /없는 품질 기준/);
  assert.deepEqual(checkBriefOptions(loadBrief()), []);
});

test('정해진 판단을 어기면 필수 항목이 된다', () => {
  const review = reviewPlan(loadPlan(), withOptions({ priorities: ['south'], decisions: { entry_side: 'S', ldk: 'open', master_level: 2, massing: 'box' } }));
  assert.deepEqual(codes(review, 'must'), ['O-FIXED']);
  assert.match(review.issues[0].message, /현관 방향/);
  assert.equal(decision(review, 'entry_side').value, 'E');
  assert.equal(decision(review, 'entry_side').by, 'brief');

  const plan = loadPlan();
  plan.levels[0].connections = plan.levels[0].connections.map((c) => (c.kind === 'open' ? { ...c, kind: 'door' } : c));
  const separate = reviewPlan(plan, withOptions({ priorities: ['south'], decisions: { ldk: 'open', entry_side: 'E', master_level: 2, massing: 'box' } }));
  assert.deepEqual(codes(separate, 'must'), ['O-FIXED']);
  assert.equal(decision(separate, 'ldk').value, 'separate');
});

test('맡겨진 판단과 우선순위는 평면에 적어야 하고, 적은 값은 평면과 맞아야 한다', () => {
  const silent = loadPlan();
  delete silent.priorities;
  delete silent.decisions;
  const review = reviewPlan(silent, withOptions({ decisions: { ldk: 'open' } }));
  assert.deepEqual(codes(review, 'must'), ['O-PRIORITY', 'O-REPORT', 'O-REPORT', 'O-REPORT']);

  const wrong = loadPlan();
  wrong.decisions.find((d) => d.item === 'entry_side').choice = 'S';
  wrong.priorities = ['south', 'view'];
  assert.deepEqual(codes(reviewPlan(wrong, loadBrief()), 'must'), ['O-PRIORITY', 'O-MISMATCH']);

  const bad = loadPlan();
  bad.decisions.push({ item: 'x' });
  assert.equal(reviewPlan(bad, loadBrief()).valid, false);
});

test('선택사항이 없는 요구사항에서는 보고를 요구하지 않는다', () => {
  const brief = loadBrief();
  delete brief.options;
  const plan = loadPlan();
  delete plan.priorities;
  delete plan.decisions;
  const review = reviewPlan(plan, brief);
  assert.equal(review.pass, true);
  assert.deepEqual(review.options.priorities, []);
  assert.equal(decision(review, 'massing').value, 'box');
  assert.equal(decision(review, 'massing').by, null);
});

test('우선순위는 정해진 순서 뒤에 에이전트가 적은 순서가 붙는다', () => {
  const review = reviewPlan(loadPlan(), withOptions({ priorities: ['south_yard', 'south'], decisions: { ldk: 'open' } }));
  assert.equal(review.pass, true);
  assert.deepEqual(review.options.priorities, [
    { key: 'south_yard', by: 'brief' }, { key: 'south', by: 'brief' }, { key: 'structure', by: 'agent' }, { key: 'wet', by: 'agent' },
  ]);
  assert.deepEqual(review.options.criteria.slice(0, 2).map((c) => [c.key, c.value, c.rank]), [['south_yard', 10980, 1], ['south', 76.2, 2]]);
  assert.equal(review.metrics.structure_extras, 0);
});

test('꺾인 평면은 ㄱ자로 읽고, 가장 큰 침실의 층을 안방 층으로 읽는다', () => {
  const brief = loadBrief();
  delete brief.options;
  const plan = loadPlan();
  plan.levels = [plan.levels[0]];
  space(plan, 'kitchen').h -= 1220;
  space(plan, 'kitchen').y += 1220;
  const review = reviewPlan(plan, brief);
  assert.equal(review.valid, true);
  assert.equal(decision(review, 'massing').value, 'L');
  // 폭 4880의 거실 앞은 10980, 같은 폭의 주방 앞은 1220 더 깊다.
  assert.equal(review.metrics.yard_mm.S, 10980);
  assert.equal(review.metrics.south_yard_mm, 11590);
  assert.equal(decision(review, 'master_level').value, '1');
});

test('대안 폴더 묶음으로 뷰어를 만든다', () => {
  const root = mkdtempSync(join(tmpdir(), 'plan-viz-'));
  const brief = loadBrief();
  writeFileSync(join(root, 'brief.json'), JSON.stringify(brief));
  const alternatives = resolveAlternatives(brief);
  writeFileSync(join(root, 'alternatives.json'), JSON.stringify(alternatives.map((a) => ({ id: a.id, name: a.name, dir: a.id }))));
  for (const alt of alternatives) {
    mkdirSync(join(root, alt.id));
    writeFileSync(join(root, alt.id, 'brief.json'), JSON.stringify(alt.brief));
  }
  writeFileSync(join(root, 'compact', 'P1.json'), JSON.stringify(loadPlan()));
  const html = buildViewer([root]);
  const data = JSON.parse(html.match(/<script id="data" type="application\/json">(.*?)<\/script>/s)[1]);
  assert.equal(data.studies.length, 1);
  assert.deepEqual(data.studies[0].runs.map((r) => [r.alt.id, r.attempts.length]), [['south', 0], ['compact', 1], ['court', 0]]);
  assert.equal(data.studies[0].runs[1].attempts[0].pass, true);
  assert.ok(data.catalog.criteria.south);
});
