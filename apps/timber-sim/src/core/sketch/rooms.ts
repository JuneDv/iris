/**
 * 공간(방) 추출
 *
 * 벽이 둘러싼 고리를 찾아 방으로 삼는다. 평면그래프의 내부 면이 곧 방이다.
 *
 * 면적은 벽 중심선이 아니라 **벽 안쪽면까지 들여낸 다각형**으로 낸다.
 * 중심선으로 재면 벽 두께의 절반만큼 넓게 나와 실제 쓰는 면적과 어긋난다.
 * 내부 면은 반시계로 돌므로, 진행방향 왼쪽이 방 안쪽이다.
 */

import { SECTIONS } from '../lumber';
import type { Pt, WallRole } from '../model/types';
import { exteriorEdgeIds, faces, type Sketch } from './sketch';

export interface Room {
  /** 경계 벽 id 를 정렬해 만든 키. 벽을 옮겨도 유지된다. */
  id: string;
  /** 벽 중심선 다각형 */
  outline: Pt[];
  /** 벽 안쪽면까지 들여낸 다각형 */
  inner: Pt[];
  /** 안목 면적 m² */
  area: number;
  /** 둘레 m */
  perimeter: number;
  centroid: Pt;
  edgeIds: string[];
  name: string;
}

/** 벽 두께 — 역할에 따른 기본 단면 */
function wallThicknessOf(s: Sketch, edgeId: string, ext: Set<string>): number {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return 140;
  const role: WallRole = e.role ?? (ext.has(edgeId) ? 'EXTERIOR_BEARING' : 'PARTITION');
  const sec = e.studSection ?? (role === 'EXTERIOR_BEARING' ? '2x6' : '2x4');
  return SECTIONS[sec]?.d ?? 140;
}

/** 두 직선의 교점. 평행하면 null. */
function lineIntersect(p1: Pt, d1: Pt, p2: Pt, d2: Pt): Pt | null {
  const den = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / den;
  return { x: p1.x + d1.x * t, y: p1.y + d1.y * t };
}

function shoelace(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function centroidOf(poly: Pt[]): Pt {
  const a = shoelace(poly);
  if (Math.abs(a) < 1e-6) {
    const n = poly.length || 1;
    return {
      x: poly.reduce((s, p) => s + p.x, 0) / n,
      y: poly.reduce((s, p) => s + p.y, 0) / n,
    };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

export function detectRooms(s: Sketch): Room[] {
  const ext = exteriorEdgeIds(s);
  const out: Room[] = [];

  for (const f of faces(s)) {
    // 내부 면만 방이 된다 (외곽 면은 음수)
    if (f.area2 <= 1) continue;
    // 가지만 왕복한 퇴화 면 제외
    if (f.loop.length < 3) continue;

    const outline = f.loop.map((h) => h.from);

    // 각 경계변을 안쪽(진행방향 왼쪽)으로 벽두께 절반만큼 민 직선들
    const lines = f.loop.map((h) => {
      const dx = h.to.x - h.from.x;
      const dy = h.to.y - h.from.y;
      const L = Math.hypot(dx, dy) || 1;
      const u = { x: dx / L, y: dy / L };
      const nIn = { x: -u.y, y: u.x };
      const off = wallThicknessOf(s, h.edgeId, ext) / 2;
      return {
        p: { x: h.from.x + nIn.x * off, y: h.from.y + nIn.y * off },
        d: u,
      };
    });

    const inner: Pt[] = [];
    for (let i = 0; i < lines.length; i++) {
      const a = lines[i]!;
      const b = lines[(i + 1) % lines.length]!;
      const hit = lineIntersect(a.p, a.d, b.p, b.d);
      // 평행(일직선으로 이어지는 벽)이면 꼭짓점이 생기지 않으므로 건너뛴다
      if (hit) inner.push(hit);
    }
    const poly = inner.length >= 3 ? inner : outline;

    const area = Math.abs(shoelace(poly)) / 1e6;
    if (area < 0.5) continue; // 0.5m² 미만은 방으로 보지 않는다

    let perim = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      perim += Math.hypot(q.x - p.x, q.y - p.y);
    }

    const id = [...f.edgeIds].sort().join('|');
    out.push({
      id,
      outline,
      inner: poly,
      area,
      perimeter: perim / 1000,
      centroid: centroidOf(poly),
      edgeIds: f.edgeIds,
      name: s.roomNames?.[id] ?? '',
    });
  }

  // 큰 방부터
  return out.sort((a, b) => b.area - a.area);
}

/** 점이 다각형 안에 있는지 */
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const hit =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || 1e-12) + a.x;
    if (hit) inside = !inside;
  }
  return inside;
}

export function roomAt(rooms: Room[], p: Pt): Room | null {
  // 작은 방이 큰 방 안에 들어있을 수 있으니 작은 쪽을 먼저 본다
  const sorted = [...rooms].sort((a, b) => a.area - b.area);
  return sorted.find((r) => pointInPolygon(p, r.inner)) ?? null;
}

/** 기본 이름 — 면적 순으로 거실/방1/방2… */
export function autoName(rooms: Room[], id: string): string {
  const i = rooms.findIndex((r) => r.id === id);
  if (i < 0) return '공간';
  if (i === 0) return '거실';
  return `방 ${i}`;
}

export interface RoomSummary {
  count: number;
  totalArea: number;
}

export function roomSummary(rooms: Room[]): RoomSummary {
  return {
    count: rooms.length,
    totalArea: rooms.reduce((s, r) => s + r.area, 0),
  };
}

/**
 * 평면이 바뀌어도 방 이름을 잇는다.
 *
 * 방의 신분(id)은 둘레 벽 id 를 모은 것이라, 벽 하나를 나누거나 지우면
 * 같은 방인데도 다른 방이 된다. 그래서 "거실"이라 적어 둔 이름이 말없이
 * 사라졌다. 여기서는 **자리**로 잇는다 — 옛 방 한가운데가 새 방 안에
 * 들어오면 그 이름을 물려준다. 한 방이 둘로 갈리면 넓은 쪽이 이름을 받는다.
 */
export function carryRoomNames(before: Sketch, after: Sketch): Sketch {
  const named = detectRooms(before).filter((r) => r.name);
  if (named.length === 0) return after;
  const next = detectRooms(after);
  const names: Record<string, string> = { ...(after.roomNames ?? {}) };
  const used = new Set<string>();
  // 넓은 방부터 이름을 가져간다 (detectRooms 가 이미 넓은 순으로 준다)
  for (const r of next) {
    if (r.id in names) continue; // 사용자가 일부러 지운 이름을 되살리지 않는다
    const cand =
      // ① 옛 방 한가운데가 새 방 안에 들어오면 같은 방으로 본다
      named.find((o) => !used.has(o.id) && pointInPolygon(o.centroid, r.inner)) ??
      // ② 방 한가운데를 가로질러 나눈 경우엔 ①이 맞지 않는다.
      //    (옛 중심이 새 벽 위에 놓인다.) 거꾸로 새 방 한가운데가 옛 방 안에
      //    들어오는지 본다. next 는 넓은 순이라 넓은 조각이 이름을 받는다.
      named.find((o) => !used.has(o.id) && pointInPolygon(r.centroid, o.inner));
    if (!cand) continue;
    names[r.id] = cand.name;
    used.add(cand.id);
  }
  return { ...after, roomNames: names };
}
