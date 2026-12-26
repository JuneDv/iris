/** 2D/3D 기하 헬퍼. 모든 길이는 mm. */

import type { Pt, Vec3, WallSpec } from './types';
import { SECTIONS } from '../lumber';

export const TOL = 1.0; // mm — 같은 점으로 볼 허용오차
export const ANGLE_TOL = 2.0; // deg

// ── 2D ──────────────────────────────────────────────────────

export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
export const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
export const len = (a: Pt): number => Math.hypot(a.x, a.y);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

export function normalize(a: Pt): Pt {
  const L = len(a);
  if (L < 1e-9) return { x: 0, y: 0 };
  return { x: a.x / L, y: a.y / L };
}

/** 반시계 90도 회전 (평면 법선 방향) */
export const perp = (a: Pt): Pt => ({ x: -a.y, y: a.x });

export const samePoint = (a: Pt, b: Pt, tol = TOL): boolean => dist(a, b) <= tol;

/** 두 단위벡터 사이각 (0~180 deg) */
export function angleBetween(a: Pt, b: Pt): number {
  const c = Math.max(-1, Math.min(1, dot(normalize(a), normalize(b))));
  return (Math.acos(c) * 180) / Math.PI;
}

export interface Projection {
  /** 선분 시작점으로부터의 거리 (clamp 되지 않은 값) */
  t: number;
  /** 선분 위 최근접점 (clamp 적용) */
  point: Pt;
  /** 선분까지의 수직거리 */
  distance: number;
  /** clamp 없이 선분 내부(단부 제외)에 있는지 */
  interior: boolean;
}

/** 점 p 를 선분 a-b 에 투영 */
export function projectOnSegment(p: Pt, a: Pt, b: Pt, tol = TOL): Projection {
  const ab = sub(b, a);
  const L = len(ab);
  if (L < 1e-9) {
    return { t: 0, point: a, distance: dist(p, a), interior: false };
  }
  const u = scale(ab, 1 / L);
  const t = dot(sub(p, a), u);
  const tc = Math.max(0, Math.min(L, t));
  const point = add(a, scale(u, tc));
  return {
    t,
    point,
    distance: dist(p, point),
    interior: t > tol && t < L - tol,
  };
}

export interface SegmentIntersection {
  point: Pt;
  /** 선분1 시작점으로부터의 거리 */
  t1: number;
  /** 선분2 시작점으로부터의 거리 */
  t2: number;
}

/** 두 선분의 교점 (평행하면 null) */
export function intersectSegments(
  a1: Pt,
  a2: Pt,
  b1: Pt,
  b2: Pt,
): SegmentIntersection | null {
  const r = sub(a2, a1);
  const s = sub(b2, b1);
  const denom = cross(r, s);
  if (Math.abs(denom) < 1e-9) return null; // 평행 또는 일직선
  const qp = sub(b1, a1);
  const t = cross(qp, s) / denom;
  const u = cross(qp, r) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return {
    point: add(a1, scale(r, t)),
    t1: t * len(r),
    t2: u * len(s),
  };
}

// ── 벽체 헬퍼 ───────────────────────────────────────────────

export const wallVector = (w: WallSpec): Pt => sub(w.end, w.start);
export const wallLength = (w: WallSpec): number => len(wallVector(w));
export const wallDirection = (w: WallSpec): Pt => normalize(wallVector(w));

/** 벽 두께 mm — 스터드 단면의 춤(d)이 벽 두께가 된다 */
export function wallThickness(w: WallSpec): number {
  const s = SECTIONS[w.studSection];
  if (!s) throw new Error(`알 수 없는 스터드 단면: ${w.studSection}`);
  return s.d;
}

/** 중심선 상의 거리 station 에 해당하는 평면 좌표 */
export function stationPoint(w: WallSpec, station: number): Pt {
  return add(w.start, scale(wallDirection(w), station));
}

// ── 3D ──────────────────────────────────────────────────────

export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const add3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale3 = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
export const len3 = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);

export function normalize3(a: Vec3): Vec3 {
  const L = len3(a);
  if (L < 1e-9) return { x: 0, y: 0, z: 0 };
  return { x: a.x / L, y: a.y / L, z: a.z / L };
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** 평면 벡터를 z=0 의 3D 벡터로 */
export const lift = (p: Pt, z = 0): Vec3 => ({ x: p.x, y: p.y, z });

export const UP: Vec3 = { x: 0, y: 0, z: 1 };
