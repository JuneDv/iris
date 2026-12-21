// 평면 JSON이 도면으로 성립하는지 확인한다. 여기서 걸리면 평면으로 등록하지 않는다.
import { SIDES, isConnected, overlapPairs, rectInside, m2 } from './geometry.mjs';
import { USES, analyzePlan, connectivity, entrySpaces, loadStandards, reachable, siteRect } from './model.mjs';

const isInt = (v) => Number.isInteger(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkShape(plan) {
  const errors = [];
  const err = (path, message) => errors.push({ code: 'SHAPE', path, message });
  if (!isObj(plan)) return [{ code: 'SHAPE', path: '', message: '평면은 객체여야 한다.' }];
  if (!Array.isArray(plan.levels) || plan.levels.length === 0) return [{ code: 'SHAPE', path: 'levels', message: 'levels는 1개 이상의 층 배열이어야 한다.' }];

  const ids = new Set();
  plan.levels.forEach((level, k) => {
    const base = `levels[${k}]`;
    if (!isObj(level)) return err(base, '층은 객체여야 한다.');
    if (typeof level.id !== 'string' || !level.id) err(`${base}.id`, '층 id가 필요하다.');
    if (!isInt(level.floor_to_floor_mm) || level.floor_to_floor_mm <= 0) err(`${base}.floor_to_floor_mm`, '양의 정수(mm)여야 한다.');
    if (level.span_dir !== 'x' && level.span_dir !== 'y') err(`${base}.span_dir`, '"x" 또는 "y"여야 한다.');
    if (!Array.isArray(level.spaces) || level.spaces.length === 0) return err(`${base}.spaces`, '실이 1개 이상 필요하다.');
    level.spaces.forEach((s, i) => {
      const p = `${base}.spaces[${i}]`;
      if (!isObj(s)) return err(p, '실은 객체여야 한다.');
      if (typeof s.id !== 'string' || !s.id) err(`${p}.id`, '실 id가 필요하다.');
      else if (ids.has(s.id)) err(`${p}.id`, `실 id "${s.id}"가 중복된다. 모든 층에 걸쳐 고유해야 한다.`);
      else ids.add(s.id);
      if (!USES.includes(s.use)) err(`${p}.use`, `용도는 ${USES.join(', ')} 중 하나여야 한다.`);
      for (const key of ['x', 'y', 'w', 'h']) if (!isInt(s[key])) err(`${p}.${key}`, '정수(mm)여야 한다.');
      if (isInt(s.w) && s.w <= 0) err(`${p}.w`, '0보다 커야 한다.');
      if (isInt(s.h) && s.h <= 0) err(`${p}.h`, '0보다 커야 한다.');
    });
    (level.bearing_walls || []).forEach((w, i) => {
      const p = `${base}.bearing_walls[${i}]`;
      if (!isObj(w) || !['x1', 'y1', 'x2', 'y2'].every((key) => isInt(w[key]))) return err(p, 'x1, y1, x2, y2 정수(mm)가 필요하다.');
      if (w.x1 !== w.x2 && w.y1 !== w.y2) err(p, '내력벽은 x축 또는 y축에 나란해야 한다.');
      if (w.x1 === w.x2 && w.y1 === w.y2) err(p, '길이가 0이다.');
    });
    (level.openings || []).forEach((o, i) => {
      const p = `${base}.openings[${i}]`;
      if (!isObj(o)) return err(p, '개구부는 객체여야 한다.');
      if (!level.spaces.some((s) => s?.id === o.space)) err(`${p}.space`, `이 층에 실 "${o.space}"가 없다.`);
      if (!SIDES.includes(o.side)) err(`${p}.side`, 'N, E, S, W 중 하나여야 한다.');
      if (o.kind !== 'window' && o.kind !== 'door') err(`${p}.kind`, '"window" 또는 "door"여야 한다.');
      if (!isInt(o.width_mm) || o.width_mm <= 0) err(`${p}.width_mm`, '양의 정수(mm)여야 한다.');
      if (o.height_mm !== undefined && (!isInt(o.height_mm) || o.height_mm <= 0)) err(`${p}.height_mm`, '양의 정수(mm)여야 한다.');
    });
    (level.connections || []).forEach((c, i) => {
      const p = `${base}.connections[${i}]`;
      if (!isObj(c)) return err(p, '연결은 객체여야 한다.');
      for (const key of ['a', 'b']) if (!level.spaces.some((s) => s?.id === c[key])) err(`${p}.${key}`, `이 층에 실 "${c[key]}"가 없다.`);
      if (c.a === c.b) err(p, '같은 실끼리는 연결할 수 없다.');
      if (c.kind !== 'door' && c.kind !== 'open') err(`${p}.kind`, '"door" 또는 "open"이어야 한다.');
    });
  });
  (plan.parking || []).forEach((r, i) => {
    if (!isObj(r) || !['x', 'y', 'w', 'h'].every((key) => isInt(r[key])) || r.w <= 0 || r.h <= 0) err(`parking[${i}]`, 'x, y, w, h 정수(mm)가 필요하다.');
  });
  if (plan.parking !== undefined && !Array.isArray(plan.parking)) err('parking', '배열이어야 한다.');
  if (plan.priorities !== undefined && (!Array.isArray(plan.priorities) || plan.priorities.some((key) => typeof key !== 'string'))) {
    err('priorities', '품질 기준 키의 배열이어야 한다.');
  }
  if (plan.decisions !== undefined && !Array.isArray(plan.decisions)) err('decisions', '{item, choice, reason} 배열이어야 한다.');
  else (plan.decisions || []).forEach((d, i) => {
    if (!isObj(d) || typeof d.item !== 'string' || !d.item || d.choice === undefined || typeof d.reason !== 'string') {
      err(`decisions[${i}]`, 'item(문자열), choice, reason(문자열)이 필요하다.');
    }
  });
  return errors;
}

export function validatePlan(plan, brief, standards = loadStandards()) {
  const shape = checkShape(plan);
  if (shape.length) return { ok: false, errors: shape };

  const errors = [];
  const err = (code, message, where) => errors.push({ code, message, where });
  const model = analyzePlan(plan);
  const lot = siteRect(brief);

  for (const level of model.levels) {
    for (const pair of overlapPairs(level.grid)) {
      const a = level.rects[pair.a];
      const b = level.rects[pair.b];
      err('OVERLAP', `${level.id}층 "${a.id}"와 "${b.id}"가 ${m2(pair.area)}㎡ 겹친다.`, level.id);
    }
    if (!isConnected(level.grid)) err('DISJOINT', `${level.id}층 평면이 한 덩어리로 이어지지 않는다.`, level.id);
    for (const s of level.rects) if (!rectInside(s, lot)) err('OUT_OF_SITE', `"${s.id}"가 대지 밖으로 나간다.`, s.id);

    const used = {};
    for (const o of level.source.openings || []) {
      const key = `${o.space}|${o.side}`;
      used[key] = (used[key] || 0) + o.width_mm;
    }
    for (const [key, width] of Object.entries(used)) {
      const [space, side] = key.split('|');
      const exposed = level.exposure[space][side];
      if (width > exposed) err('OPENING', `"${space}"의 ${side}면 외벽 길이는 ${exposed}mm인데 개구부 폭 합이 ${width}mm이다.`, space);
    }

    const minWidth = standards.min_connection_width_mm;
    for (const c of level.source.connections || []) {
      const length = level.shared.filter((e) => (e.a === c.a && e.b === c.b) || (e.a === c.b && e.b === c.a)).reduce((max, e) => Math.max(max, e.length), 0);
      if (length < minWidth) err('CONNECTION', `"${c.a}"와 "${c.b}"가 맞닿은 길이는 ${length}mm로 ${minWidth}mm에 못 미친다.`, c.a);
    }
  }

  for (const [i, stall] of (plan.parking || []).entries()) {
    if (!rectInside(stall, lot)) err('OUT_OF_SITE', `주차구획 ${i + 1}이 대지 밖으로 나간다.`, `parking[${i}]`);
  }

  const entries = entrySpaces(plan);
  if (entries.length === 0) {
    err('ENTRY', '1층에 외부로 통하는 문(kind "door" 개구부)이 없다.');
  } else {
    const graph = connectivity(plan, model, standards);
    const seen = reachable(graph, entries);
    const lost = [...model.spaces.keys()].filter((id) => !seen.has(id));
    if (lost.length) err('UNREACHABLE', `출입구에서 갈 수 없는 실이 있다: ${lost.join(', ')}. 연결(connections)이나 위아래로 겹치는 계단이 필요하다.`);
  }

  return { ok: errors.length === 0, errors, model };
}
