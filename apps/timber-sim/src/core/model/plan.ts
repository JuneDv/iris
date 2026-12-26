/**
 * 평면 해석 — 벽 중심선 배치에서 접합부를 자동 판별한다.
 *
 * 판별 규칙
 *   단부 2개가 한 점에 모이고 두 벽이 일직선      → SPLICE (일직선 이음)
 *   단부 2개가 한 점에 모이고 꺾임                 → CORNER (모서리)
 *   단부 1개가 다른 벽의 중간에 닿음               → TEE (T 교차)
 *   두 벽이 서로의 중간에서 가로지름               → CROSS (십자 교차)
 *   단부/관통 합쳐 3개 이상이 한 점에 모임         → MULTI (다중 교차)
 */

import type {
  Junction,
  JunctionKind,
  JunctionMember,
  Pt,
  WallSpec,
} from './types';
import {
  ANGLE_TOL,
  TOL,
  angleBetween,
  dist,
  projectOnSegment,
  intersectSegments,
  scale,
  wallDirection,
  wallLength,
} from './geometry';

interface EndRecord {
  wallId: string;
  at: 'START' | 'END';
  point: Pt;
  /** 접합부에서 벽이 뻗어나가는 방향 */
  outward: Pt;
}

function endRecords(walls: WallSpec[]): EndRecord[] {
  const out: EndRecord[] = [];
  for (const w of walls) {
    if (wallLength(w) < TOL) continue;
    const d = wallDirection(w);
    out.push({ wallId: w.id, at: 'START', point: w.start, outward: d });
    out.push({ wallId: w.id, at: 'END', point: w.end, outward: scale(d, -1) });
  }
  return out;
}

interface Cluster {
  position: Pt;
  ends: EndRecord[];
}

/** 허용오차 내 단부들을 한 점으로 묶는다 */
function clusterEnds(ends: EndRecord[], tol: number): Cluster[] {
  const clusters: Cluster[] = [];
  for (const e of ends) {
    const hit = clusters.find((c) => dist(c.position, e.point) <= tol);
    if (hit) {
      hit.ends.push(e);
      // 위치는 구성원 평균으로 갱신
      const n = hit.ends.length;
      hit.position = {
        x: hit.ends.reduce((s, x) => s + x.point.x, 0) / n,
        y: hit.ends.reduce((s, x) => s + x.point.y, 0) / n,
      };
    } else {
      clusters.push({ position: { ...e.point }, ends: [e] });
    }
  }
  return clusters;
}

/** 해당 점을 중간(단부 제외)으로 관통하는 벽들 */
function wallsThroughPoint(
  walls: WallSpec[],
  p: Pt,
  excludeIds: Set<string>,
  tol: number,
): { wall: WallSpec; station: number }[] {
  const out: { wall: WallSpec; station: number }[] = [];
  for (const w of walls) {
    if (excludeIds.has(w.id)) continue;
    if (wallLength(w) < tol) continue;
    const pr = projectOnSegment(p, w.start, w.end, tol);
    if (pr.distance <= tol && pr.interior) {
      out.push({ wall: w, station: pr.t });
    }
  }
  return out;
}

function memberFromEnd(e: EndRecord, walls: WallSpec[]): JunctionMember {
  const w = walls.find((x) => x.id === e.wallId);
  const L = w ? wallLength(w) : 0;
  return {
    wallId: e.wallId,
    at: e.at,
    station: e.at === 'START' ? 0 : L,
    outward: e.outward,
  };
}

function midMembers(wall: WallSpec, station: number): JunctionMember[] {
  // 관통하는 벽은 접합부를 기준으로 양방향으로 뻗는다
  const d = wallDirection(wall);
  return [
    { wallId: wall.id, at: 'MID', station, outward: d },
    { wallId: wall.id, at: 'MID', station, outward: scale(d, -1) },
  ];
}

export interface DetectOptions {
  tol?: number;
  angleTol?: number;
}

export function detectJunctions(
  walls: WallSpec[],
  storey: number,
  opts: DetectOptions = {},
): Junction[] {
  const tol = opts.tol ?? TOL;
  const angleTol = opts.angleTol ?? ANGLE_TOL;

  const junctions: Junction[] = [];
  let seq = 0;
  const nextId = (): string => `J${storey}-${++seq}`;

  const clusters = clusterEnds(endRecords(walls), tol);
  /** 이미 접합부로 처리한 위치 */
  const handled: Pt[] = [];
  const markHandled = (p: Pt): void => void handled.push(p);
  const isHandled = (p: Pt): boolean => handled.some((q) => dist(p, q) <= tol);

  // ── 1) 단부 클러스터 ──────────────────────────────────────
  for (const c of clusters) {
    const idsHere = new Set(c.ends.map((e) => e.wallId));
    const through = wallsThroughPoint(walls, c.position, idsHere, tol);

    const members: JunctionMember[] = c.ends.map((e) => memberFromEnd(e, walls));
    for (const t of through) members.push(...midMembers(t.wall, t.station));

    const endCount = c.ends.length;
    const throughCount = through.length;

    let kind: JunctionKind | null = null;
    let angleDeg: number | undefined;

    if (throughCount > 0) {
      kind = endCount === 1 && throughCount === 1 ? 'TEE' : 'MULTI';
    } else if (endCount === 2) {
      const [a, b] = c.ends as [EndRecord, EndRecord];
      const ang = angleBetween(a.outward, b.outward);
      if (Math.abs(ang - 180) <= angleTol) {
        kind = 'SPLICE';
      } else {
        kind = 'CORNER';
        angleDeg = ang;
      }
    } else if (endCount >= 3) {
      kind = 'MULTI';
    }
    // endCount === 1 && throughCount === 0 → 자유단, 접합부 아님

    if (kind) {
      junctions.push({
        id: nextId(),
        kind,
        position: c.position,
        storey,
        members,
        ...(angleDeg !== undefined ? { angleDeg } : {}),
      });
      markHandled(c.position);
    }
  }

  // ── 2) 중간-중간 교차 (십자) ──────────────────────────────
  for (let i = 0; i < walls.length; i++) {
    for (let j = i + 1; j < walls.length; j++) {
      const a = walls[i]!;
      const b = walls[j]!;
      if (wallLength(a) < tol || wallLength(b) < tol) continue;
      const hit = intersectSegments(a.start, a.end, b.start, b.end);
      if (!hit) continue;
      const La = wallLength(a);
      const Lb = wallLength(b);
      const aInterior = hit.t1 > tol && hit.t1 < La - tol;
      const bInterior = hit.t2 > tol && hit.t2 < Lb - tol;
      if (!aInterior || !bInterior) continue;
      if (isHandled(hit.point)) continue;

      junctions.push({
        id: nextId(),
        kind: 'CROSS',
        position: hit.point,
        storey,
        members: [...midMembers(a, hit.t1), ...midMembers(b, hit.t2)],
      });
      markHandled(hit.point);
    }
  }

  return junctions;
}

// ─────────────────────────────────────────────────────────────
// 평면 검증
// ─────────────────────────────────────────────────────────────

export interface PlanIssue {
  severity: 'error' | 'warning';
  message: string;
  wallIds: string[];
}

export function validatePlan(walls: WallSpec[], tol = TOL): PlanIssue[] {
  const issues: PlanIssue[] = [];

  const ids = new Set<string>();
  for (const w of walls) {
    if (ids.has(w.id)) {
      issues.push({ severity: 'error', message: `벽 ID 중복: ${w.id}`, wallIds: [w.id] });
    }
    ids.add(w.id);

    const L = wallLength(w);
    if (L < tol) {
      issues.push({
        severity: 'error',
        message: `벽 ${w.id} 의 길이가 0 이다.`,
        wallIds: [w.id],
      });
      continue;
    }

    for (const o of w.openings) {
      if (o.offset < 0 || o.offset + o.width > L) {
        issues.push({
          severity: 'error',
          message: `벽 ${w.id} 의 개구부 ${o.id} 가 벽 범위를 벗어난다.`,
          wallIds: [w.id],
        });
      }
    }

    // 개구부 상호 겹침
    const sorted = [...w.openings].sort((a, b) => a.offset - b.offset);
    for (let k = 1; k < sorted.length; k++) {
      const prev = sorted[k - 1]!;
      const cur = sorted[k]!;
      if (cur.offset < prev.offset + prev.width) {
        issues.push({
          severity: 'error',
          message: `벽 ${w.id} 에서 개구부 ${prev.id} 와 ${cur.id} 가 겹친다.`,
          wallIds: [w.id],
        });
      }
    }

    if (w.isShearWall && !w.sheathing) {
      issues.push({
        severity: 'error',
        message:
          `벽 ${w.id} 를 전단벽으로 지정했으나 구조용 목질판재 덮개가 없다. ` +
          `전단벽에는 구조용 목질판재를 사용해야 한다.`,
        wallIds: [w.id],
      });
    }
  }

  return issues;
}

/** 평면 외곽 경계 */
export function planBounds(walls: WallSpec[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (walls.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const w of walls) {
    for (const p of [w.start, w.end]) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  return { minX, minY, maxX, maxY };
}
