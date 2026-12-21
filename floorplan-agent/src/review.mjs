// 평면 검토: 외부에서 받은 제약, 요구사항 충족, 경량목구조 성립 여부, 평면 품질 지표.
// 법규 계산은 하지 않는다. brief.constraints에 담겨 온 외부 검토 결과만 대조한다.
import { SIDES, areaOutside, bbox, cornerCount, coverLength, intersectionArea, m2, perimeter } from './geometry.mjs';
import { CIRCULATION, HABITABLE, PRIVATE, WET, buildableRects, connectivity, entrySpaces, loadStandards, reachable, siteRect } from './model.mjs';
import { loadCatalog, reviewOptions } from './options.mjs';
import { maxSpan, spanGaps, unsupportedBearing } from './structure.mjs';
import { validatePlan } from './validate.mjs';

const pct = (v) => Math.round(v * 1000) / 10;
const round2 = (v) => Math.round(v * 100) / 100;

export function reviewPlan(plan, brief, standards = loadStandards(), catalog = loadCatalog()) {
  const validation = validatePlan(plan, brief, standards);
  if (!validation.ok) return { valid: false, pass: false, errors: validation.errors };

  const model = validation.model;
  const issues = [];
  const must = (code, message, where) => issues.push({ code, level: 'must', message, where });
  const advise = (code, message, where) => issues.push({ code, level: 'advise', message, where });

  checkConstraints({ plan, brief, model, standards, must, advise });
  checkProgram({ brief, model, must });
  const structure = checkStructure({ plan, model, standards, must, advise });
  checkRooms({ plan, model, standards, must, advise });

  const metrics = computeMetrics({ plan, brief, model, standards, structure });
  // 보나 공학목재가 필요해지는 곳의 수. 구조 권고 항목으로 센다.
  metrics.structure_extras = issues.filter((i) => i.level === 'advise' && i.code.startsWith('W-')).length;
  const options = reviewOptions({ plan, brief, model, metrics, catalog, must });
  return { valid: true, pass: issues.every((i) => i.level !== 'must'), issues, metrics, options };
}

function checkConstraints({ plan, brief, model, standards, must, advise }) {
  const c = brief.constraints || {};
  const buildable = buildableRects(brief);
  for (const level of model.levels) {
    const outside = areaOutside(level.rects, buildable);
    if (outside > 0) must('C-BUILDABLE', `${level.id}층이 건축 가능 영역을 ${m2(outside)}㎡ 벗어난다.`, level.id);
  }
  if (c.max_footprint_m2 !== undefined && m2(model.footprintArea) > c.max_footprint_m2) {
    must('C-FOOTPRINT', `건축면적 ${m2(model.footprintArea)}㎡가 허용값 ${c.max_footprint_m2}㎡를 넘는다.`);
  }
  if (c.max_gfa_m2 !== undefined && m2(model.gfa) > c.max_gfa_m2) must('C-GFA', `연면적 ${m2(model.gfa)}㎡가 허용값 ${c.max_gfa_m2}㎡를 넘는다.`);
  if (c.max_storeys !== undefined && model.storeys > c.max_storeys) must('C-STOREYS', `${model.storeys}층은 허용 층수 ${c.max_storeys}층을 넘는다.`);
  if (c.max_eave_height_mm !== undefined && model.eaveHeight > c.max_eave_height_mm) {
    must('C-HEIGHT', `처마 높이 ${model.eaveHeight}mm가 허용값 ${c.max_eave_height_mm}mm를 넘는다.`);
  }

  const stalls = plan.parking || [];
  const need = c.parking_stalls ?? 0;
  if (stalls.length < need) must('C-PARKING', `주차구획이 ${stalls.length}개로 필요한 ${need}개에 못 미친다.`);
  const size = standards.parking_stall_mm;
  const ground = model.levels[0].rects;
  const reach = parkingToRoad(plan, brief);
  if (reach !== null && reach > 1000) advise('C-ACCESS', `주차구획이 도로에서 ${reach}mm 떨어져 있어 진입로가 필요하다.`);
  stalls.forEach((stall, i) => {
    const fits = (stall.w >= size.w && stall.h >= size.h) || (stall.w >= size.h && stall.h >= size.w);
    if (!fits) must('C-PARKING', `주차구획 ${i + 1}이 ${size.w}×${size.h}mm보다 작다.`, `parking[${i}]`);
    if (ground.some((r) => intersectionArea(r, stall) > 0)) must('C-PARKING', `주차구획 ${i + 1}이 건물과 겹친다.`, `parking[${i}]`);
  });
}

function checkProgram({ brief, model, must }) {
  const program = brief.program || {};
  const all = [...model.spaces.values()];
  for (const req of program.rooms || []) {
    const minArea = req.min_area_m2 ?? 0;
    const matching = all.filter((s) => s.use === req.use && (req.on_level === undefined || s.level + 1 === req.on_level));
    const big = matching.filter((s) => m2(s.w * s.h) >= minArea);
    if (big.length < req.count) {
      const where = req.on_level === undefined ? '' : `${req.on_level}층에 `;
      const size = minArea ? ` (${minArea}㎡ 이상)` : '';
      must('P-ROOMS', `${where}${req.use}${size} ${req.count}개가 필요한데 ${big.length}개뿐이다.`);
    }
  }
  const target = program.target_gfa_m2;
  if (target) {
    const gfa = m2(model.gfa);
    if (target.min !== undefined && gfa < target.min) must('P-GFA', `연면적 ${gfa}㎡가 목표 하한 ${target.min}㎡에 못 미친다.`);
    if (target.max !== undefined && gfa > target.max) must('P-GFA', `연면적 ${gfa}㎡가 목표 상한 ${target.max}㎡를 넘는다.`);
  }
  if (program.max_storeys !== undefined && model.storeys > program.max_storeys) must('P-STOREYS', `${model.storeys}층은 요구 층수 ${program.max_storeys}층을 넘는다.`);
}

function checkStructure({ plan, model, standards, must, advise }) {
  const result = { floor: null, roof: null, unsupported_mm: 0, bearing_mm: 0 };
  for (const level of model.levels) {
    if (level.source.floor_to_floor_mm > standards.max_floor_to_floor_mm) {
      advise('W-HEIGHT', `${level.id}층 층고 ${level.source.floor_to_floor_mm}mm가 표준 ${standards.max_floor_to_floor_mm}mm를 넘는다.`, level.id);
    }
    const upper = model.levels[level.index + 1];
    const gaps = spanGaps(level, upper ? upper.rects : []);
    for (const [kind, label, limits] of [['floor', '바닥 장선', standards.floor_joist_span_mm], ['roof', '지붕 트러스', standards.roof_truss_span_mm]]) {
      const worst = maxSpan(gaps, kind);
      if (!worst) continue;
      if (!result[kind] || worst.length > result[kind]) result[kind] = worst.length;
      const axis = worst.dir === 'y' ? 'x' : 'y';
      const where = `${axis} ${worst.strip[0]}~${worst.strip[1]}, ${worst.dir} ${worst.from}~${worst.to}`;
      if (worst.length > limits.engineered) {
        must('W-SPAN', `${level.id}층 위 ${label} 스팬 ${worst.length}mm가 한계 ${limits.engineered}mm를 넘는다 (${where}). 내력벽을 추가하거나 실 깊이를 줄여야 한다.`, level.id);
      } else if (worst.length > limits.standard) {
        advise('W-SPAN', `${level.id}층 위 ${label} 스팬 ${worst.length}mm가 표준 ${limits.standard}mm를 넘는다 (${where}). 공학목재나 보가 필요하다.`, level.id);
      }
    }

    if (level.index > 0) {
      const lower = model.levels[level.index - 1];
      const loose = unsupportedBearing(level, lower, standards.stack_tolerance_mm);
      result.bearing_mm += level.bearing.reduce((sum, s) => sum + (s.to - s.from), 0);
      for (const seg of loose) {
        result.unsupported_mm += seg.unsupported;
        const line = seg.orient === 'H' ? `y=${seg.at}, x ${seg.from}~${seg.to}` : `x=${seg.at}, y ${seg.from}~${seg.to}`;
        advise('W-STACK', `${level.id}층 내력선(${line}) 중 ${seg.unsupported}mm 아래에 내력벽이 없다. 아래층에 내력벽이나 보가 필요하다.`, level.id);
      }
      const overhang = areaOutside(level.rects, lower.rects);
      if (overhang > 0) advise('W-OVERHANG', `${level.id}층이 아래층 밖으로 ${m2(overhang)}㎡ 돌출한다.`, level.id);
    }

    // 내부 내력벽을 가로지르는 개방 연결은 그 폭만큼 보가 필요하다.
    for (const c of level.source.connections || []) {
      if (c.kind !== 'open') continue;
      for (const edge of level.shared.filter((e) => (e.a === c.a && e.b === c.b) || (e.a === c.b && e.b === c.a))) {
        const walls = level.bearing.filter((b) => !b.exterior && b.orient === edge.orient && b.at === edge.at).map((b) => [b.from, b.to]);
        const span = coverLength(walls, edge.from, edge.to);
        if (span > standards.opening_width_mm.standard) {
          advise('W-HEADER', `"${c.a}"와 "${c.b}" 사이 개방 연결이 내력벽을 ${span}mm 끊는다. 그 폭을 받칠 보와 기둥이 필요하다.`, c.a);
        }
      }
    }

    const widthBySide = Object.fromEntries(SIDES.map((side) => [side, 0]));
    for (const o of level.source.openings || []) {
      widthBySide[o.side] += o.width_mm;
      const limits = standards.opening_width_mm;
      if (o.width_mm > limits.max) must('W-OPENING', `"${o.space}" ${o.side}면 개구부 폭 ${o.width_mm}mm가 한계 ${limits.max}mm를 넘는다.`, o.space);
      else if (o.width_mm > limits.standard) advise('W-OPENING', `"${o.space}" ${o.side}면 개구부 폭 ${o.width_mm}mm가 표준 ${limits.standard}mm를 넘어 헤더 보강이 필요하다.`, o.space);
    }
    for (const side of SIDES) {
      const face = level.faceLength[side];
      if (!face) continue;
      const solid = (face - widthBySide[side]) / face;
      if (solid < standards.min_solid_wall_ratio) {
        must('W-BRACE', `${level.id}층 ${side}면 외벽의 벽체 비율이 ${pct(solid)}%로 최소 ${pct(standards.min_solid_wall_ratio)}%에 못 미친다.`, level.id);
      }
    }
  }
  return result;
}

/** 개방 연결로 이어진 거실류 공간을 한 묶음으로 본다. */
function openGroups(level) {
  const habitable = level.source.spaces.filter((s) => HABITABLE.has(s.use));
  const parent = new Map(habitable.map((s) => [s.id, s.id]));
  const find = (id) => (parent.get(id) === id ? id : find(parent.get(id)));
  for (const c of level.source.connections || []) {
    if (c.kind === 'open' && parent.has(c.a) && parent.has(c.b)) parent.set(find(c.a), find(c.b));
  }
  const groups = new Map();
  for (const s of habitable) {
    const root = find(s.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(s);
  }
  return [...groups.values()];
}

function checkRooms({ plan, model, standards, must, advise }) {
  const widths = standards.min_room_width_mm;
  for (const level of model.levels) {
    for (const s of level.rects) {
      const short = Math.min(s.w, s.h);
      if (HABITABLE.has(s.use) && short < widths.habitable) advise('R-WIDTH', `"${s.id}"(${s.use})의 짧은 변이 ${short}mm로 ${widths.habitable}mm보다 좁다.`, s.id);
      if (s.use === '욕실' && short < widths.bath) advise('R-WIDTH', `"${s.id}"(욕실)의 짧은 변이 ${short}mm로 ${widths.bath}mm보다 좁다.`, s.id);
      if (s.use === '복도' && short < widths.corridor) advise('R-WIDTH', `"${s.id}"(복도) 폭이 ${short}mm로 ${widths.corridor}mm보다 좁다.`, s.id);
      if (s.use === '계단' && (short < standards.stair.min_width_mm || m2(s.w * s.h) < standards.stair.min_area_m2)) {
        advise('R-STAIR', `"${s.id}"(계단)이 ${s.w}×${s.h}mm로 계단을 넣기에 작다.`, s.id);
      }
    }
    for (const group of openGroups(level)) {
      const ids = new Set(group.map((s) => s.id));
      const windows = (level.source.openings || []).filter((o) => o.kind === 'window' && ids.has(o.space));
      const names = group.map((s) => s.id).join(', ');
      if (windows.length === 0) {
        must('R-WINDOW', `"${names}"에 외부 창이 없다.`, group[0].id);
        continue;
      }
      const glass = windows.reduce((sum, o) => sum + o.width_mm * (o.height_mm ?? 1200), 0);
      const floor = group.reduce((sum, s) => sum + s.w * s.h, 0);
      if (glass / floor < standards.min_window_ratio) {
        advise('R-WINDOW', `"${names}"의 창 면적이 바닥 면적의 ${pct(glass / floor)}%로 참고 기준 ${pct(standards.min_window_ratio)}%보다 작다.`, group[0].id);
      }
    }
  }

  if (model.storeys > 1) {
    for (let k = 0; k + 1 < plan.levels.length; k++) {
      const has = (lv) => lv.spaces.some((s) => s.use === '계단');
      if (!has(plan.levels[k]) || !has(plan.levels[k + 1])) must('R-STAIR', `${plan.levels[k].id}층과 ${plan.levels[k + 1].id}층을 잇는 계단이 없다.`);
    }
  }

  // 침실, 욕실, 드레스룸을 지나야만 갈 수 있는 실.
  const graph = connectivity(plan, model, standards);
  const entries = entrySpaces(plan);
  const free = reachable(graph, entries, (id) => PRIVATE.has(model.spaces.get(id).use));
  for (const [id, space] of model.spaces) {
    if (free.has(id)) continue;
    if (space.use === '욕실' || space.use === '드레스룸') continue;
    advise('R-PASS', `"${id}"(${space.use})은 다른 침실이나 욕실을 지나야만 갈 수 있다.`, id);
  }
}

function computeMetrics({ plan, brief, model, standards, structure }) {
  const site = siteRect(brief);
  const siteArea = site.w * site.h;
  const all = [...model.spaces.values()];

  const facing = all.filter((s) => HABITABLE.has(s.use));
  const southIds = new Set(plan.levels.flatMap((l) => (l.openings || []).filter((o) => o.kind === 'window' && o.side === 'S').map((o) => o.space)));
  const facingArea = facing.reduce((sum, s) => sum + s.w * s.h, 0);
  const southArea = facing.filter((s) => southIds.has(s.id)).reduce((sum, s) => sum + s.w * s.h, 0);

  const grid = standards.grid_mm;
  const lines = new Set();
  for (const s of all) {
    lines.add(`x${s.x - model.bbox.x}`); lines.add(`x${s.x + s.w - model.bbox.x}`);
    lines.add(`y${s.y - model.bbox.y}`); lines.add(`y${s.y + s.h - model.bbox.y}`);
  }
  const onGrid = [...lines].filter((key) => Number(key.slice(1)) % grid === 0).length;

  const ground = model.levels[0];
  const wetByLevel = model.levels.map((l) => l.rects.filter((s) => WET.has(s.use)));
  // 물 쓰는 공간 중 서로 맞닿아 가장 크게 이어진 묶음의 면적 비율.
  let wetTotal = 0;
  let wetLargest = 0;
  for (const level of model.levels) {
    const wet = level.rects.filter((s) => WET.has(s.use));
    const parent = new Map(wet.map((s) => [s.id, s.id]));
    const find = (id) => (parent.get(id) === id ? id : find(parent.get(id)));
    for (const e of level.shared) if (parent.has(e.a) && parent.has(e.b) && e.length >= standards.grid_mm) parent.set(find(e.a), find(e.b));
    const groups = new Map();
    for (const s of wet) groups.set(find(s.id), (groups.get(find(s.id)) || 0) + s.w * s.h);
    wetTotal += wet.reduce((sum, s) => sum + s.w * s.h, 0);
    wetLargest += Math.max(0, ...groups.values());
  }
  let wetStack = null;
  if (model.storeys > 1) {
    const base = wetByLevel[0].length ? bbox(wetByLevel[0]) : null;
    const upperWet = wetByLevel.slice(1).flat();
    const total = upperWet.reduce((sum, s) => sum + s.w * s.h, 0);
    if (total > 0) wetStack = base ? upperWet.reduce((sum, s) => sum + intersectionArea(s, base), 0) / total : 0;
  }

  return {
    gfa_m2: m2(model.gfa),
    footprint_m2: m2(model.footprintArea),
    site_m2: m2(siteArea),
    coverage_pct: pct(model.footprintArea / siteArea),
    floor_area_ratio_pct: pct(model.gfa / siteArea),
    storeys: model.storeys,
    eave_height_mm: model.eaveHeight,
    south_exposure_pct: facingArea ? pct(southArea / facingArea) : 0,
    grid_fit_pct: pct(onGrid / lines.size),
    exterior_corners: cornerCount(ground.grid),
    compactness: round2((4 * Math.sqrt(ground.area)) / perimeter(ground.grid)),
    wet_cluster_pct: wetTotal ? pct(wetLargest / wetTotal) : null,
    wet_stack_pct: wetStack === null ? null : pct(wetStack),
    circulation_pct: pct(all.filter((s) => CIRCULATION.has(s.use)).reduce((sum, s) => sum + s.w * s.h, 0) / model.gfa),
    max_floor_span_mm: structure.floor,
    max_roof_span_mm: structure.roof,
    stacked_bearing_pct: structure.bearing_mm ? pct(1 - structure.unsupported_mm / structure.bearing_mm) : null,
    yard_mm: { N: site.h - (model.bbox.y + model.bbox.h), E: site.w - (model.bbox.x + model.bbox.w), S: model.bbox.y, W: model.bbox.x },
    south_yard_mm: southYardDepth(ground.rects),
    entry_to_road_mm: entryToRoad(plan, brief, model),
    parking_to_road_mm: parkingToRoad(plan, brief),
    rooms: all.map((s) => ({ id: s.id, use: s.use, level: s.levelId, area_m2: m2(s.w * s.h), w: s.w, h: s.h })),
  };
}

/** 건물 폭에 걸쳐 평균한 남쪽 마당 깊이. 꺾인 평면에서는 튀어나온 날개 앞과 물러난 부분 앞을 폭에 비례해 평균한다. */
function southYardDepth(rects) {
  const xs = [...new Set(rects.flatMap((r) => [r.x, r.x + r.w]))].sort((a, b) => a - b);
  let area = 0;
  let width = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const over = rects.filter((r) => r.x <= xs[i] && r.x + r.w >= xs[i + 1]);
    if (!over.length) continue;
    area += (xs[i + 1] - xs[i]) * Math.min(...over.map((r) => r.y));
    width += xs[i + 1] - xs[i];
  }
  return width ? Math.round(area / width) : null;
}

const roadSides = (brief) => Object.entries(brief.site.edges || {}).filter(([, edge]) => edge.kind === 'road').map(([side]) => side);

/** 대지 안의 사각형에서 가장 가까운 도로 변까지의 거리. 도로가 없으면 null. */
function distanceToRoad(rect, brief) {
  const site = siteRect(brief);
  const gap = { S: rect.y, N: site.h - (rect.y + rect.h), W: rect.x, E: site.w - (rect.x + rect.w) };
  const sides = roadSides(brief);
  return sides.length ? Math.min(...sides.map((side) => gap[side])) : null;
}

/** 주차구획 중 도로에서 가장 먼 구획의 거리. */
function parkingToRoad(plan, brief) {
  const distances = (plan.parking || []).map((stall) => distanceToRoad(stall, brief)).filter((d) => d !== null);
  return distances.length ? Math.max(...distances) : null;
}

/** 1층 외부 문이 달린 외벽에서 도로까지의 가장 짧은 거리. */
function entryToRoad(plan, brief, model) {
  const level = model.levels[0];
  const distances = [];
  for (const o of level.source.openings || []) {
    if (o.kind !== 'door') continue;
    const index = level.rects.findIndex((s) => s.id === o.space);
    const seg = level.exteriorByOwner.filter((e) => e.owner === index && e.side === o.side).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0];
    if (!seg) continue;
    const mid = (seg.from + seg.to) / 2;
    const point = seg.side === 'N' || seg.side === 'S' ? { x: mid, y: seg.at, w: 0, h: 0 } : { x: seg.at, y: mid, w: 0, h: 0 };
    const d = distanceToRoad(point, brief);
    if (d !== null) distances.push(d);
  }
  return distances.length ? Math.min(...distances) : null;
}
