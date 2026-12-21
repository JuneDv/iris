// 평면 JSON에서 검증과 도면에 쓰는 파생 정보를 계산한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SIDES, bbox, boundarySegments, buildGrid, intersectionArea, sharedEdges, unionArea } from './geometry.mjs';

export const USES = ['거실', '주방', '식당', '침실', '서재', '가족실', '욕실', '현관', '복도', '계단', '다용도실', '드레스룸', '창고', '보일러실'];
export const HABITABLE = new Set(['거실', '주방', '식당', '침실', '서재', '가족실']);
export const WET = new Set(['주방', '욕실', '다용도실', '보일러실']);
export const CIRCULATION = new Set(['현관', '복도', '계단']);
export const PRIVATE = new Set(['침실', '욕실', '드레스룸']);

export function loadStandards(path) {
  const file = path || fileURLToPath(new URL('../standards/light-wood-frame.json', import.meta.url));
  return JSON.parse(readFileSync(file, 'utf8'));
}

export const siteRect = (brief) => ({ x: 0, y: 0, w: brief.site.width_mm, h: brief.site.depth_mm });

export function buildableRects(brief) {
  const area = brief.constraints?.buildable_area;
  if (!area) return [siteRect(brief)];
  return Array.isArray(area) ? area : [area];
}

const wallSegment = (wall) =>
  wall.y1 === wall.y2
    ? { orient: 'H', at: wall.y1, from: Math.min(wall.x1, wall.x2), to: Math.max(wall.x1, wall.x2) }
    : { orient: 'V', at: wall.x1, from: Math.min(wall.y1, wall.y2), to: Math.max(wall.y1, wall.y2) };

export function analyzePlan(plan) {
  let elevation = 0;
  const levels = plan.levels.map((level, index) => {
    const rects = level.spaces;
    const grid = buildGrid(rects);
    const exterior = boundarySegments(grid);
    const exteriorByOwner = boundarySegments(grid, { byOwner: true });
    const exposure = Object.fromEntries(rects.map((s) => [s.id, { N: 0, E: 0, S: 0, W: 0 }]));
    for (const seg of exteriorByOwner) exposure[rects[seg.owner].id][seg.side] += seg.to - seg.from;
    const faceLength = Object.fromEntries(SIDES.map((side) => [side, 0]));
    for (const seg of exterior) faceLength[seg.side] += seg.to - seg.from;
    const shared = sharedEdges(grid).map((e) => ({ ...e, a: rects[e.a].id, b: rects[e.b].id }));
    const bearing = [
      ...exterior.map((s) => ({ orient: s.side === 'N' || s.side === 'S' ? 'H' : 'V', at: s.at, from: s.from, to: s.to, exterior: true })),
      ...(level.bearing_walls || []).map((w) => ({ ...wallSegment(w), exterior: false })),
    ];
    const bottom = elevation;
    elevation += level.floor_to_floor_mm;
    return {
      id: level.id, index, source: level, rects, grid, area: unionArea(grid), exterior, exteriorByOwner,
      exposure, faceLength, shared, bearing, bottom, top: elevation, bbox: bbox(rects),
    };
  });

  const allRects = plan.levels.flatMap((l) => l.spaces);
  const spaces = new Map();
  for (const level of levels) for (const s of level.rects) spaces.set(s.id, { ...s, level: level.index, levelId: level.id });
  return {
    levels,
    spaces,
    storeys: levels.length,
    gfa: levels.reduce((sum, l) => sum + l.area, 0),
    footprintArea: allRects.length ? unionArea(buildGrid(allRects)) : 0,
    eaveHeight: elevation,
    bbox: bbox(allRects),
  };
}

/** 문과 개방 연결, 위아래로 겹치는 계단으로 이어진 실의 그래프. */
export function connectivity(plan, model, standards) {
  const graph = new Map([...model.spaces.keys()].map((id) => [id, new Set()]));
  const link = (a, b) => { graph.get(a)?.add(b); graph.get(b)?.add(a); };
  for (const level of plan.levels) for (const c of level.connections || []) if (graph.has(c.a) && graph.has(c.b)) link(c.a, c.b);
  const minOverlap = (standards?.stair?.min_overlap_m2 ?? 1.5) * 1e6;
  for (let k = 0; k + 1 < plan.levels.length; k++) {
    const lower = plan.levels[k].spaces.filter((s) => s.use === '계단');
    const upper = plan.levels[k + 1].spaces.filter((s) => s.use === '계단');
    for (const a of lower) for (const b of upper) if (intersectionArea(a, b) >= minOverlap) link(a.id, b.id);
  }
  return graph;
}

export function entrySpaces(plan) {
  const first = plan.levels[0];
  if (!first) return [];
  return [...new Set((first.openings || []).filter((o) => o.kind === 'door').map((o) => o.space))];
}

export function reachable(graph, starts, blocked = () => false) {
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length) {
    const id = queue.pop();
    if (blocked(id) && !starts.includes(id)) continue;
    for (const next of graph.get(id) || []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
  }
  return seen;
}
