import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewPlan } from '../src/review.mjs';
import { validatePlan } from '../src/validate.mjs';
import { codes, loadBrief, loadPlan, space } from './helpers.mjs';

const errorCodes = (plan, brief = loadBrief()) => validatePlan(plan, brief).errors.map((e) => e.code);

test('기준 평면은 오류와 필수 항목 없이 통과한다', () => {
  const review = reviewPlan(loadPlan(), loadBrief());
  assert.equal(review.valid, true);
  assert.equal(review.pass, true);
  assert.deepEqual(review.issues, []);
  assert.equal(review.metrics.gfa_m2, 142.89);
  assert.equal(review.metrics.max_floor_span_mm, 4270);
  assert.equal(review.metrics.max_roof_span_mm, 7320);
  assert.equal(review.metrics.grid_fit_pct, 100);
});

test('형식 오류를 경로와 함께 알려 준다', () => {
  const plan = loadPlan();
  plan.levels[0].spaces[0].use = '테라스';
  plan.levels[0].spaces[1].w = 4880.5;
  delete plan.levels[1].span_dir;
  const { ok, errors } = validatePlan(plan, loadBrief());
  assert.equal(ok, false);
  assert.deepEqual(errors.map((e) => e.path), ['levels[0].spaces[0].use', 'levels[0].spaces[1].w', 'levels[1].span_dir']);
});

test('겹침, 대지 이탈, 끊긴 평면을 잡는다', () => {
  const overlap = loadPlan();
  space(overlap, 'kitchen').x -= 610;
  assert.ok(errorCodes(overlap).includes('OVERLAP'));

  const outside = loadPlan();
  for (const level of outside.levels) for (const s of level.spaces) s.y += 2440;
  assert.ok(errorCodes(outside).includes('OUT_OF_SITE'));

  const split = loadPlan();
  split.levels = [split.levels[0]];
  space(split, 'entry').x += 610;
  space(split, 'entry').y += 610;
  assert.ok(errorCodes(split).includes('DISJOINT'));
});

test('외벽이 아닌 면의 개구부와 맞닿지 않은 연결을 잡는다', () => {
  const plan = loadPlan();
  plan.levels[0].openings.push({ space: 'living', side: 'N', kind: 'window', width_mm: 1220 });
  plan.levels[0].connections.push({ a: 'bed1', b: 'entry', kind: 'door' });
  const found = errorCodes(plan);
  assert.ok(found.includes('OPENING'));
  assert.ok(found.includes('CONNECTION'));
});

test('출입구가 없거나 갈 수 없는 실이 있으면 오류다', () => {
  const noEntry = loadPlan();
  noEntry.levels[0].openings = noEntry.levels[0].openings.filter((o) => o.kind !== 'door');
  assert.ok(errorCodes(noEntry).includes('ENTRY'));

  const cutOff = loadPlan();
  cutOff.levels[1].connections = cutOff.levels[1].connections.filter((c) => c.b !== 'bed3');
  const errors = validatePlan(cutOff, loadBrief()).errors;
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /bed3/);

  // 계단이 위아래로 겹치지 않으면 2층 전체에 갈 수 없다.
  const noStair = loadPlan();
  space(noStair, 'stair2').use = '창고';
  assert.ok(errorCodes(noStair).includes('UNREACHABLE'));
});

test('외부 제약을 어기면 필수 항목이 된다', () => {
  const brief = loadBrief();
  brief.constraints.buildable_area = { x: 500, y: 1000, w: 15000, h: 16000 };
  brief.constraints.max_footprint_m2 = 70;
  brief.constraints.max_storeys = 1;
  brief.constraints.max_eave_height_mm = 5000;
  brief.constraints.parking_stalls = 2;
  const review = reviewPlan(loadPlan(), brief);
  assert.equal(review.pass, false);
  const found = codes(review, 'must');
  for (const code of ['C-BUILDABLE', 'C-FOOTPRINT', 'C-STOREYS', 'C-HEIGHT', 'C-PARKING']) assert.ok(found.includes(code), code);
});

test('건축 가능 영역은 사각형 여러 개의 합집합으로 줄 수 있다', () => {
  const brief = loadBrief();
  brief.constraints.buildable_area = [{ x: 500, y: 1000, w: 7500, h: 17500 }, { x: 8000, y: 1000, w: 7500, h: 17500 }];
  assert.equal(reviewPlan(loadPlan(), brief).pass, true);
  brief.constraints.buildable_area = [{ x: 500, y: 1000, w: 7500, h: 17500 }];
  assert.ok(codes(reviewPlan(loadPlan(), brief), 'must').includes('C-BUILDABLE'));
});

test('주차구획이 건물과 겹치거나 작으면 필수 항목이다', () => {
  const plan = loadPlan();
  plan.parking = [{ x: 4000, y: 9000, w: 2000, h: 5000 }];
  const messages = reviewPlan(plan, loadBrief()).issues.filter((i) => i.code === 'C-PARKING').map((i) => i.message);
  assert.equal(messages.length, 2);
});

test('요구 실과 목표 면적을 확인한다', () => {
  const brief = loadBrief();
  brief.program.rooms.push({ use: '서재', count: 1, min_area_m2: 6 });
  brief.program.rooms.find((r) => r.on_level === 1).count = 2;
  brief.program.target_gfa_m2 = { min: 150, max: 170 };
  const review = reviewPlan(loadPlan(), brief);
  const messages = review.issues.filter((i) => i.level === 'must').map((i) => i.message);
  assert.equal(messages.length, 3);
  assert.ok(messages.some((m) => m.includes('서재')));
  assert.ok(messages.some((m) => m.startsWith('1층에 침실')));
  assert.ok(messages.some((m) => m.includes('목표 하한')));
});

test('내력벽을 빼면 장선 스팬이 한계를 넘는다', () => {
  const plan = loadPlan();
  plan.levels[0].bearing_walls = [];
  const review = reviewPlan(plan, loadBrief());
  const span = review.issues.find((i) => i.code === 'W-SPAN');
  assert.equal(span.level, 'must');
  assert.match(span.message, /7320mm/);

  // 내력벽이 일부만 있으면 받치지 못한 구간만 긴 스팬이 된다.
  const partial = loadPlan();
  partial.levels[0].bearing_walls = [{ x1: 3050, y1: 15250, x2: 7930, y2: 15250 }];
  const issue = reviewPlan(partial, loadBrief()).issues.find((i) => i.code === 'W-SPAN');
  assert.match(issue.message, /x 7930~/);
});

test('표준과 한계 사이의 스팬은 권고다', () => {
  const plan = loadPlan();
  // 중앙 내력벽을 북쪽으로 610 옮기면 남쪽 스팬이 4880, 한 번 더 옮기면 5490이 된다.
  const shift = 1220;
  for (const id of ['living', 'kitchen']) space(plan, id).h += shift;
  for (const id of ['bed1', 'bath1', 'stair1', 'entry']) { space(plan, id).y += shift; space(plan, id).h -= shift; }
  plan.levels[0].bearing_walls = [{ x1: 3050, y1: 15250 + shift, x2: 12810, y2: 15250 + shift }];
  const review = reviewPlan(plan, loadBrief());
  const span = review.issues.find((i) => i.code === 'W-SPAN');
  assert.equal(span.level, 'advise');
  assert.match(span.message, /5490mm/);
});

test('2층이 아래층 내력선에서 벗어나면 권고가 나온다', () => {
  const plan = loadPlan();
  // 2층 동쪽 끝을 2440 줄인다. 새 동쪽 외벽 아래에는 1층 벽이 없다.
  const upper = plan.levels[1];
  upper.spaces = upper.spaces.filter((s) => s.id !== 'dress');
  upper.connections = upper.connections.filter((c) => c.b !== 'dress');
  space(plan, 'family').w -= 2440;
  space(plan, 'hall2').w -= 2440;
  const review = reviewPlan(plan, loadBrief());
  assert.equal(review.valid, true);
  const stack = review.issues.filter((i) => i.code === 'W-STACK');
  assert.equal(stack.length, 1);
  assert.match(stack[0].message, /x=10370/);
  assert.ok(review.metrics.stacked_bearing_pct < 100);
  assert.equal(review.issues.some((i) => i.code === 'W-OVERHANG'), false);
});

test('넓은 개구부와 벽체 부족을 잡는다', () => {
  const wide = loadPlan();
  wide.levels[0].openings[0].width_mm = 3660;
  assert.equal(reviewPlan(wide, loadBrief()).issues.find((i) => i.code === 'W-OPENING').level, 'advise');

  const tooWide = loadPlan();
  tooWide.levels[0].openings[0].width_mm = 4880;
  tooWide.levels[0].openings[2].width_mm = 4270;
  const review = reviewPlan(tooWide, loadBrief());
  assert.ok(codes(review, 'must').includes('W-BRACE'));
});

test('창 없는 거실류와 침실을 지나는 동선을 잡는다', () => {
  const dark = loadPlan();
  dark.levels[1].openings = dark.levels[1].openings.filter((o) => o.space !== 'bed3');
  assert.ok(codes(reviewPlan(dark, loadBrief()), 'must').includes('R-WINDOW'));

  // 열린 구성으로 이어진 거실과 주방은 창을 함께 센다.
  const shared = loadPlan();
  shared.levels[0].openings = shared.levels[0].openings.filter((o) => o.space !== 'kitchen');
  assert.equal(reviewPlan(shared, loadBrief()).issues.some((i) => i.code === 'R-WINDOW' && i.level === 'must'), false);

  const through = loadPlan();
  const links = through.levels[1].connections;
  links.find((c) => c.b === 'family').a = 'bed2';
  const pass = reviewPlan(through, loadBrief()).issues.filter((i) => i.code === 'R-PASS');
  assert.equal(pass.length, 1);
  assert.match(pass[0].message, /family/);
});
