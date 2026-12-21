// 건축주마다 달라지는 선택사항: 품질 기준의 우선순위, 대안 유형, 지침 밖 판단.
// 요구사항에 적힌 것은 지키게 하고, 비워 둔 것은 에이전트가 정해 평면에 밝히게 한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cornerCount } from './geometry.mjs';
import { HABITABLE } from './model.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function loadCatalog(path) {
  const file = path || fileURLToPath(new URL('../standards/design-options.json', import.meta.url));
  return JSON.parse(readFileSync(file, 'utf8'));
}

function checkPriorities(list, catalog, path, errors) {
  if (list === undefined) return;
  if (!Array.isArray(list)) { errors.push(`${path}는 기준 키 배열이어야 한다.`); return; }
  const seen = new Set();
  for (const key of list) {
    if (!catalog.criteria[key]) errors.push(`${path}의 "${key}"는 없는 품질 기준이다. 쓸 수 있는 키: ${Object.keys(catalog.criteria).join(', ')}`);
    else if (seen.has(key)) errors.push(`${path}에 "${key}"가 두 번 나온다.`);
    seen.add(key);
  }
}

function checkDecisions(decisions, catalog, path, errors) {
  if (decisions === undefined) return;
  if (!isObj(decisions)) { errors.push(`${path}는 {항목: 값} 객체여야 한다.`); return; }
  for (const [item, value] of Object.entries(decisions)) {
    const def = catalog.decisions[item];
    if (!def) errors.push(`${path}의 "${item}"은 없는 판단 항목이다. 쓸 수 있는 항목: ${Object.keys(catalog.decisions).join(', ')}`);
    else if (!(String(value) in def.values)) errors.push(`${path}.${item}의 값 "${value}"는 쓸 수 없다. 쓸 수 있는 값: ${Object.keys(def.values).join(', ')}`);
  }
}

/** brief.options의 형식 오류 목록. 비어 있으면 문제없다. */
export function checkBriefOptions(brief, catalog = loadCatalog()) {
  const errors = [];
  const options = brief.options;
  if (options === undefined) return errors;
  if (!isObj(options)) return ['options는 객체여야 한다.'];
  checkPriorities(options.priorities, catalog, 'options.priorities', errors);
  checkDecisions(options.decisions, catalog, 'options.decisions', errors);
  if (options.alternatives === undefined) return errors;
  if (!Array.isArray(options.alternatives) || options.alternatives.length === 0) return [...errors, 'options.alternatives는 1개 이상의 대안 배열이어야 한다.'];

  const ids = new Set();
  options.alternatives.forEach((alt, i) => {
    const path = `options.alternatives[${i}]`;
    if (!isObj(alt)) { errors.push(`${path}는 객체여야 한다.`); return; }
    if (typeof alt.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(alt.id)) errors.push(`${path}.id는 영문, 숫자, -, _로 된 이름이어야 한다. 결과 폴더 이름으로 쓴다.`);
    else if (ids.has(alt.id)) errors.push(`${path}.id "${alt.id}"가 중복된다.`);
    ids.add(alt.id);
    if (alt.type !== undefined && !catalog.types[alt.type]) errors.push(`${path}.type "${alt.type}"은 없는 대안 유형이다. 쓸 수 있는 유형: ${Object.keys(catalog.types).join(', ')}`);
    if (alt.type === undefined && !alt.strategy && !alt.priorities && !alt.decisions) errors.push(`${path}에는 type, strategy, priorities, decisions 중 하나가 필요하다.`);
    checkPriorities(alt.priorities, catalog, `${path}.priorities`, errors);
    checkDecisions(alt.decisions, catalog, `${path}.decisions`, errors);
  });
  return errors;
}

/**
 * 대안마다 에이전트에게 줄 요구사항을 만든다. 대안에 적힌 값(유형의 기본값 포함)이 공통 값보다 앞선다.
 * 대안을 지정하지 않았으면 요구사항 그대로 한 안만 돌려준다.
 */
export function resolveAlternatives(brief, catalog = loadCatalog()) {
  const errors = checkBriefOptions(brief, catalog);
  if (errors.length) throw new Error(`요구사항의 선택사항에 오류가 있다.\n- ${errors.join('\n- ')}`);
  const base = brief.options;
  if (!base?.alternatives) return [{ id: null, name: null, brief }];

  return base.alternatives.map((alt) => {
    const type = alt.type ? catalog.types[alt.type] : {};
    const name = alt.name || type.name || alt.id;
    const options = { alternative: { id: alt.id, name } };
    const strategy = alt.strategy || type.strategy;
    if (strategy) options.strategy = strategy;
    const priorities = alt.priorities || type.priorities || base.priorities;
    if (priorities) options.priorities = priorities;
    const decisions = { ...base.decisions, ...type.decisions, ...alt.decisions };
    if (Object.keys(decisions).length) options.decisions = decisions;
    return { id: alt.id, name, brief: { ...brief, options } };
  });
}

/** 개방 연결로 이어진 거실류 공간의 묶음에 거실과 주방이 함께 있는지. */
function livingKitchenOpen(plan) {
  let hasLiving = false;
  let hasKitchen = false;
  let together = false;
  for (const level of plan.levels) {
    const habitable = level.spaces.filter((s) => HABITABLE.has(s.use));
    const parent = new Map(habitable.map((s) => [s.id, s.id]));
    const find = (id) => (parent.get(id) === id ? id : find(parent.get(id)));
    for (const c of level.connections || []) {
      if (c.kind === 'open' && parent.has(c.a) && parent.has(c.b)) parent.set(find(c.a), find(c.b));
    }
    const living = new Set(habitable.filter((s) => s.use === '거실').map((s) => find(s.id)));
    const kitchen = habitable.filter((s) => s.use === '주방').map((s) => find(s.id));
    hasLiving ||= living.size > 0;
    hasKitchen ||= kitchen.length > 0;
    together ||= kitchen.some((root) => living.has(root));
  }
  if (!hasLiving || !hasKitchen) return null;
  return together ? 'open' : 'separate';
}

/** 평면에서 판단 항목의 실제 값을 읽는다. 읽을 수 없으면 null. */
export function detectDecisions(plan, model) {
  const ground = plan.levels[0];
  const doors = (ground.openings || []).filter((o) => o.kind === 'door');
  const entryUse = new Set(ground.spaces.filter((s) => s.use === '현관').map((s) => s.id));
  const door = doors.find((o) => entryUse.has(o.space)) || doors[0];

  let master = null;
  for (const s of model.spaces.values()) {
    if (s.use === '침실' && (!master || s.w * s.h > master.w * master.h)) master = s;
  }
  const corners = cornerCount(model.levels[0].grid);
  return {
    massing: corners === 4 ? 'box' : corners === 6 ? 'L' : 'other',
    entry_side: door ? door.side : null,
    ldk: livingKitchenOpen(plan),
    master_level: master ? String(master.level + 1) : null,
  };
}

const metricValue = (metrics, path) => path.split('.').reduce((value, key) => (value === null || value === undefined ? value : value[key]), metrics) ?? null;

/**
 * 선택사항 검토. 정해진 판단을 어겼는지, 맡겨진 판단과 우선순위를 평면에 밝혔는지 확인하고,
 * 화면과 비교표에 쓸 요약을 돌려준다. 보고 의무는 요구사항에 options가 있을 때만 건다.
 */
export function reviewOptions({ plan, brief, model, metrics, catalog, must }) {
  const options = isObj(brief.options) ? brief.options : null;
  const required = options !== null;
  const fixedOrder = options?.priorities || [];
  const fixedDecisions = options?.decisions || {};

  // 우선순위: 요구사항이 정한 순서가 앞서고, 에이전트가 적은 나머지가 뒤에 붙는다.
  const declared = Array.isArray(plan.priorities) ? plan.priorities : [];
  const unknown = declared.filter((key) => !catalog.criteria[key]);
  if (unknown.length) must('O-PRIORITY', `priorities의 "${unknown.join(', ')}"는 없는 품질 기준이다. 쓸 수 있는 키: ${Object.keys(catalog.criteria).join(', ')}`);
  const order = fixedOrder.map((key) => ({ key, by: 'brief' }));
  for (const key of declared) if (catalog.criteria[key] && !order.some((o) => o.key === key)) order.push({ key, by: 'agent' });
  if (required && order.length === 0) must('O-PRIORITY', '품질 기준의 우선순위가 정해져 있지 않다. 직접 정해 plan.priorities에 기준 키 배열로 적어야 한다.');

  const ranked = [...order.map((o) => o.key), ...Object.keys(catalog.criteria).filter((key) => !order.some((o) => o.key === key))];
  const criteria = ranked.map((key) => {
    const def = catalog.criteria[key];
    const found = order.find((o) => o.key === key);
    return { key, label: def.label, unit: def.unit, better: def.better, value: metricValue(metrics, def.metric), rank: found ? order.indexOf(found) + 1 : null, by: found?.by ?? null };
  });

  // 판단 항목: 평면에서 읽은 값을 기준으로 삼고, 에이전트가 적은 값과 이유를 대조한다.
  const detected = detectDecisions(plan, model);
  const reports = Array.isArray(plan.decisions) ? plan.decisions : [];
  const decisions = Object.entries(catalog.decisions).map(([item, def]) => {
    const value = detected[item];
    const label = (v) => (v === null || v === undefined ? '읽을 수 없음' : def.values[String(v)] ?? String(v));
    const report = reports.find((r) => r.item === item);
    const fixed = item in fixedDecisions ? String(fixedDecisions[item]) : null;
    if (fixed !== null && value !== fixed) {
      must('O-FIXED', `${def.label}은 "${label(fixed)}"(${fixed})로 정해져 있는데 평면에서 읽힌 값은 "${label(value)}"이다. 읽는 방법: ${def.read}.`);
    }
    if (fixed === null && required && value !== null) {
      if (!report || !String(report.reason ?? '').trim()) {
        must('O-REPORT', `맡겨진 판단 "${def.label}"(${item})의 선택과 이유가 plan.decisions에 없다. 평면에서 읽힌 값은 "${label(value)}"(${value})이다.`);
      } else if (String(report.choice) !== value) {
        must('O-MISMATCH', `${def.label}을 "${report.choice}"라고 적었는데 평면에서 읽힌 값은 "${label(value)}"(${value})이다. 읽는 방법: ${def.read}.`);
      }
    }
    return {
      item, label: def.label, value, value_label: label(value),
      by: fixed !== null ? 'brief' : report ? 'agent' : null,
      reason: fixed !== null ? null : report?.reason ?? null,
    };
  });
  const extra = reports.filter((r) => !catalog.decisions[r.item]).map((r) => ({ item: String(r.item), choice: String(r.choice ?? ''), reason: String(r.reason ?? '') }));

  return {
    alternative: options?.alternative ?? null,
    strategy: options?.strategy ?? null,
    priorities: order,
    criteria,
    decisions,
    extra_decisions: extra,
  };
}
