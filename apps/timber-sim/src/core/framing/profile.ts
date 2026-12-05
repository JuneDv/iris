/**
 * 재단 윤곽 — 비스듬한 끝면과 따냄
 *
 * CNC 로 자르는 현장이면 끝면을 직각으로만 둘 이유가 없다. 목공이 실제로
 * 하는 재단은 거의 다 비스듬하다.
 *
 *   서까래 용마루쪽   수직(플럼컷) — 용마루판 옆면에 딱 맞댄다
 *   서까래 처마쪽     버드마우스 따냄 — 자리받침(수평) + 뒷굽(수직)
 *   서까래 끝         수직(플럼컷) — 처마돌림(fascia)을 받는다
 *   천장장선·칼라타이 서까래 윗면선에 맞춘 사선
 *   사재 모서리 깔도리 상대 벽면에 맞춘 연귀
 *
 * 이 재단들에는 공통점이 하나 있다. **톱이 부재를 가로질러 한 번 지나간
 * 형상이라, 단면의 한 방향으로는 곧게 관통한다.** 그래서 부재 형상은
 * "2D 윤곽을 단면의 한 축 방향으로 밀어낸 각기둥" 으로 **정확히** 담긴다.
 * 오목한 버드마우스도 2D 윤곽에서는 L 자 꺾임일 뿐이라 따로 다룰 것이 없다.
 *
 * 부재 지역좌표
 *   x  축방향 — `origin` 에서 `axis` 쪽으로, 0 ~ length
 *   u  두께(b)방향 — `faceNormal` 쪽, 중심 0
 *   v  춤(d)방향 — `axis × faceNormal` 쪽, 중심 0
 *
 * `extrude: 'B'` 면 윤곽은 (x, v) 평면에 있고 u 방향으로 곧다.
 * `extrude: 'D'` 면 윤곽은 (x, u) 평면에 있고 v 방향으로 곧다.
 *
 * 직각 재단만 있는 부재는 `profile` 을 두지 않는다 — 그냥 직육면체다.
 */

import { SECTIONS } from '../lumber';
import type { ExtrudeAxis, Member, MemberProfile, Pt2, Vec3 } from '../model/types';

export type { ExtrudeAxis, MemberProfile, Pt2 };

/** 같은 자리로 보는 거리 (mm) */
const EPS = 1e-6;

// ─────────────────────────────────────────────────────────────
// 2D 윤곽
// ─────────────────────────────────────────────────────────────

/** 재단이 없는 부재의 윤곽 — 길이 × 단면높이 직사각형 (반시계) */
export function rectOutline(length: number, h: number): Pt2[] {
  return [
    { x: 0, y: -h / 2 },
    { x: length, y: -h / 2 },
    { x: length, y: h / 2 },
    { x: 0, y: h / 2 },
  ];
}

/** 부호 있는 면적 — 반시계면 양수 */
export function polyArea(poly: Pt2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** 반시계로 돌려 둔다 */
export function ccw(poly: Pt2[]): Pt2[] {
  return polyArea(poly) < 0 ? [...poly].reverse() : poly;
}

/**
 * 같은 점과 일직선 위의 점을 걷어낸다.
 *
 * 재단이 꼭짓점을 정확히 스치면 길이 0 인 변이 생기고, 그대로 두면
 * 삼각분할이 헛돌거나 경계선이 겹쳐 그려진다.
 */
export function tidyPoly(poly: Pt2[], tol = 1e-4): Pt2[] {
  const pts: Pt2[] = [];
  for (const p of poly) {
    const last = pts[pts.length - 1];
    if (last && Math.abs(last.x - p.x) < tol && Math.abs(last.y - p.y) < tol) continue;
    pts.push(p);
  }
  while (pts.length > 1) {
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    if (Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol) pts.pop();
    else break;
  }
  if (pts.length < 3) return pts;
  const out: Pt2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[(i - 1 + pts.length) % pts.length]!;
    const b = pts[i]!;
    const c = pts[(i + 1) % pts.length]!;
    const crossz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    // 변 길이에 비례해 재야 한다 — 긴 변에서는 작은 외적도 꺾임이다
    const scale = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y);
    if (Math.abs(crossz) > tol * Math.max(scale, 1)) out.push(b);
  }
  return out.length >= 3 ? out : pts;
}

/**
 * 반평면으로 자른다 — `(p − q)·n > 0` 쪽 재료를 **버린다**.
 *
 * 서덜랜드–호지먼. 볼록 윤곽을 자르면 결과도 볼록이다.
 */
export function clipPoly(poly: Pt2[], q: Pt2, n: Pt2): Pt2[] {
  const nl = Math.hypot(n.x, n.y);
  if (nl < EPS) return poly;
  const nx = n.x / nl;
  const ny = n.y / nl;
  const side = (p: Pt2): number => (p.x - q.x) * nx + (p.y - q.y) * ny;
  const out: Pt2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const sa = side(a);
    const sb = side(b);
    if (sa <= 0) out.push(a);
    if ((sa < 0 && sb > 0) || (sa > 0 && sb < 0)) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return tidyPoly(out);
}

/** 윤곽의 x·y 범위 */
export function polyBounds(poly: Pt2[]): { x0: number; x1: number; y0: number; y1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return { x0, x1, y0, y1 };
}

/**
 * 볼록 조각으로 쪼갠다 (귀 자르기).
 *
 * 간섭 검사는 볼록 입체끼리만 정확히 할 수 있다. 버드마우스처럼 오목한
 * 윤곽은 삼각형들로 쪼개 각각을 각기둥으로 본다.
 */
export function triangulate(poly: Pt2[]): Pt2[][] {
  const p = tidyPoly(ccw(poly));
  if (p.length < 3) return [];
  if (p.length === 3) return [p];
  const idx = p.map((_, i) => i);
  const tris: Pt2[][] = [];
  const area2 = (a: Pt2, b: Pt2, c: Pt2): number =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const inside = (a: Pt2, b: Pt2, c: Pt2, q: Pt2): boolean =>
    area2(a, b, q) >= 0 && area2(b, c, q) >= 0 && area2(c, a, q) >= 0;
  // 한 바퀴 돌아도 귀를 못 찾으면 멈춘다 (수치오차로 헛돌지 않게)
  let guard = idx.length * idx.length + 16;
  let i = 0;
  while (idx.length > 3 && guard-- > 0) {
    const n = idx.length;
    const ia = idx[(i + n - 1) % n]!;
    const ib = idx[i % n]!;
    const ic = idx[(i + 1) % n]!;
    const a = p[ia]!;
    const b = p[ib]!;
    const c = p[ic]!;
    if (area2(a, b, c) > EPS) {
      let ok = true;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        if (inside(a, b, c, p[j]!)) {
          ok = false;
          break;
        }
      }
      if (ok) {
        tris.push([a, b, c]);
        idx.splice(i % n, 1);
        i = i % Math.max(idx.length, 1);
        continue;
      }
    }
    i = (i + 1) % n;
  }
  if (idx.length === 3) tris.push(idx.map((j) => p[j]!));
  return tris;
}

// ─────────────────────────────────────────────────────────────
// 부재 ↔ 윤곽
// ─────────────────────────────────────────────────────────────

/** 이 부재의 윤곽 — 재단이 없으면 직사각형을 만들어 준다 */
export function memberProfile(m: Member): MemberProfile {
  if (m.profile) return m.profile;
  const sec = SECTIONS[m.section]!;
  return { extrude: 'B', outline: rectOutline(m.length, sec.d) };
}

/** 윤곽이 곧게 관통하는 거리 (= 압출 두께) */
export function extrudeWidth(m: Member): number {
  const sec = SECTIONS[m.section]!;
  const pr = m.profile;
  return (pr ? pr.extrude : 'B') === 'B' ? sec.b : sec.d;
}

/** 실제 체적 mm³ — 재단으로 떨어진 몫을 뺀 값 */
export function memberVolume(m: Member): number {
  const pr = memberProfile(m);
  return Math.abs(polyArea(pr.outline)) * extrudeWidth(m);
}

/** 재단 없이 통으로 썼다면 들었을 체적 mm³ (손실 산정용) */
export function memberGrossVolume(m: Member): number {
  const sec = SECTIONS[m.section]!;
  return sec.b * sec.d * m.length;
}

export interface MemberFrame {
  o: Vec3;
  /** 축방향 단위벡터 */
  ax: Vec3;
  /** 두께(b)방향 단위벡터 */
  fn: Vec3;
  /** 춤(d)방향 단위벡터 */
  th: Vec3;
}

const unit = (a: Vec3): Vec3 => {
  const L = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / L, y: a.y / L, z: a.z / L };
};

export function memberFrame(m: Member): MemberFrame {
  const ax = unit(m.axis);
  const fn = unit(m.faceNormal);
  const th = unit({
    x: ax.y * fn.z - ax.z * fn.y,
    y: ax.z * fn.x - ax.x * fn.z,
    z: ax.x * fn.y - ax.y * fn.x,
  });
  return { o: m.origin, ax, fn, th };
}

/** 지역좌표 (x 축방향, u 두께방향, v 춤방향) → 세계좌표 */
export function localPoint(f: MemberFrame, x: number, u: number, v: number): Vec3 {
  return {
    x: f.o.x + f.ax.x * x + f.fn.x * u + f.th.x * v,
    y: f.o.y + f.ax.y * x + f.fn.y * u + f.th.y * v,
    z: f.o.z + f.ax.z * x + f.fn.z * u + f.th.z * v,
  };
}

/**
 * 윤곽 점 하나를 세계좌표로.
 *
 * `extrude` 방향에 따라 윤곽의 y 가 춤인지 두께인지 달라진다. `w` 는
 * 압출 방향 좌표 (−width/2 ~ +width/2).
 */
export function profilePoint(
  m: Member,
  f: MemberFrame,
  p: Pt2,
  w: number,
): Vec3 {
  const pr = memberProfile(m);
  return pr.extrude === 'B'
    ? localPoint(f, p.x, w, p.y)
    : localPoint(f, p.x, p.y, w);
}

/**
 * 세계좌표 평면으로 부재를 자른다 — 평면 법선 `n` 쪽 재료를 **버린다**.
 *
 * 재단을 세계좌표 평면으로 적는 쪽이 사람이 검산하기 쉽다. "서까래는
 * 용마루판 옆면에서 멈춘다" 는 말이 그대로 평면 하나가 된다.
 *
 * 윤곽은 단면의 한 방향으로 곧게 관통해야만 담을 수 있으므로, 평면이 그
 * 방향으로 기울어 있으면(= 법선에 그 방향 성분이 있으면) 담지 못하고
 * `null` 을 준다. 부르는 쪽에서 경고를 내야 한다.
 */
export function cutByPlane(m: Member, q: Vec3, n: Vec3): MemberProfile | null {
  const f = memberFrame(m);
  const pr = memberProfile(m);
  const second = pr.extrude === 'B' ? f.th : f.fn;
  const extAxis = pr.extrude === 'B' ? f.fn : f.th;
  const nl = Math.hypot(n.x, n.y, n.z);
  if (nl < EPS) return null;
  const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
  const nn = { x: n.x / nl, y: n.y / nl, z: n.z / nl };
  // 압출 방향으로 기울어 있으면 각기둥으로 담지 못한다
  if (Math.abs(dot3(nn, extAxis)) > 1e-6) return null;
  const d = { x: q.x - f.o.x, y: q.y - f.o.y, z: q.z - f.o.z };
  const outline = clipPoly(
    pr.outline,
    { x: dot3(d, f.ax), y: dot3(d, second) },
    { x: dot3(nn, f.ax), y: dot3(nn, second) },
  );
  if (outline.length < 3) return { extrude: pr.extrude, outline: [] };
  return { extrude: pr.extrude, outline };
}

/**
 * 평면 여러 장으로 잘라 부재에 윤곽을 달아 준다.
 *
 * 하나라도 담을 수 없거나 남는 형상이 없으면 `null` — 부르는 쪽에서
 * 그 부재를 빼고 까닭을 말해야 한다.
 */
export function cutMember(m: Member, planes: { q: Vec3; n: Vec3 }[]): Member | null {
  let cur = m;
  for (const pl of planes) {
    const pr = cutByPlane(cur, pl.q, pl.n);
    if (!pr || pr.outline.length < 3) return null;
    cur = { ...cur, profile: pr };
  }
  // 아무것도 안 떨어졌으면 윤곽을 달지 않는다 — 직육면체로 두는 쪽이 싸다
  if (!cur.profile) return cur;
  const sec = SECTIONS[m.section]!;
  const full = m.length * (cur.profile.extrude === 'B' ? sec.d : sec.b);
  if (Math.abs(Math.abs(polyArea(cur.profile.outline)) - full) < 1) {
    const { profile: _drop, ...rest } = cur;
    return rest as Member;
  }
  return cur;
}

/**
 * 부재를 볼록 각기둥들로 쪼갠다 — 간섭 검사용.
 *
 * 재단이 없으면 조각은 하나(직육면체)다.
 */
export interface ConvexPart {
  verts: Vec3[];
  /** 면 법선 후보 */
  faces: Vec3[];
  /** 모서리 방향 후보 */
  edges: Vec3[];
}

export function memberParts(m: Member): ConvexPart[] {
  const f = memberFrame(m);
  const pr = memberProfile(m);
  const w = extrudeWidth(m) / 2;
  const extAxis = pr.extrude === 'B' ? f.fn : f.th;
  const tris = m.profile ? triangulate(pr.outline) : [tidyPoly(ccw(pr.outline))];
  const parts: ConvexPart[] = [];
  for (const poly of tris) {
    if (poly.length < 3) continue;
    const verts: Vec3[] = [];
    for (const p of poly) {
      verts.push(profilePoint(m, f, p, -w));
      verts.push(profilePoint(m, f, p, +w));
    }
    // 2D 윤곽의 각 변 법선을 세계좌표로 올리면 측면 법선이 된다.
    const faces: Vec3[] = [extAxis];
    const edges: Vec3[] = [extAxis];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const eDir = planeDir(m, f, dx, dy);
      edges.push(eDir);
      // 변의 법선 = 변 방향을 압출축과 외적
      faces.push({
        x: eDir.y * extAxis.z - eDir.z * extAxis.y,
        y: eDir.z * extAxis.x - eDir.x * extAxis.z,
        z: eDir.x * extAxis.y - eDir.y * extAxis.x,
      });
    }
    parts.push({ verts, faces, edges });
  }
  return parts;
}

/** 윤곽 평면 안의 방향 (dx, dy) 을 세계좌표 방향으로 */
function planeDir(m: Member, f: MemberFrame, dx: number, dy: number): Vec3 {
  const pr = memberProfile(m);
  const second = pr.extrude === 'B' ? f.th : f.fn;
  return unit({
    x: f.ax.x * dx + second.x * dy,
    y: f.ax.y * dx + second.y * dy,
    z: f.ax.z * dx + second.z * dy,
  });
}

/**
 * 부재 경계선 — 3D 에서 **자재끼리 붙어 있어도 어디서 끊기는지** 보이게 한다.
 *
 * 윤곽의 각 변을 양쪽 끝면에 한 벌씩, 그리고 꼭짓점마다 두 끝면을 잇는
 * 선 하나씩. 직육면체면 12 개, 버드마우스가 있는 서까래면 21 개다.
 */
export function memberEdges(m: Member): [Vec3, Vec3][] {
  const f = memberFrame(m);
  const pr = memberProfile(m);
  const poly = tidyPoly(pr.outline);
  const w = extrudeWidth(m) / 2;
  const out: [Vec3, Vec3][] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    for (const s of [-w, w]) {
      out.push([profilePoint(m, f, a, s), profilePoint(m, f, b, s)]);
    }
    out.push([profilePoint(m, f, a, -w), profilePoint(m, f, a, w)]);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// 가공 지시 (절단목록·CNC)
// ─────────────────────────────────────────────────────────────

/**
 * 끝면 재단 각도를 윤곽에서 되읽는다.
 *
 * 절단목록에 적을 값이다. 축에 직각인 면을 0° 로 보고, 윤곽이 곧게
 * 관통하는 방향을 축으로 돌린 각을 잰다. 작업자가 톱을 돌릴 각이다.
 */
export interface CutAngle {
  /** 'START' = origin 쪽, 'END' = 반대쪽 */
  at: 'START' | 'END';
  /** 축 직각면에서 돌린 각 (deg, 0 = 직각 재단) */
  deg: number;
  /** 'MITER' = 넓은 면에서 돌린 각, 'BEVEL' = 좁은 면에서 돌린 각 */
  turn: 'MITER' | 'BEVEL';
}

/** 재단 각도 — 양 끝의 가장 바깥 변을 재어 돌려준다 */
export function cutAngles(m: Member): CutAngle[] {
  if (!m.profile) return [];
  const poly = tidyPoly(m.profile.outline);
  const b = polyBounds(poly);
  // 압출 방향으로 곧게 관통하므로, (x, y) 평면에서 돌린 각이 그대로 각도다.
  // 윤곽이 (x, 춤) 평면이면 넓은 면 안에서 돌린 것 = 연귀각.
  const turn: 'MITER' | 'BEVEL' = m.profile.extrude === 'B' ? 'MITER' : 'BEVEL';
  const out: CutAngle[] = [];
  for (const [at, xTarget] of [
    ['START', b.x0],
    ['END', b.x1],
  ] as const) {
    let best: number | null = null;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      // 끝면에 닿아 있고 길이가 있는 변만 본다
      if (Math.abs(p.x - xTarget) > 1 && Math.abs(q.x - xTarget) > 1) continue;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      if (Math.hypot(dx, dy) < 1) continue;
      // 축 직각면(dx = 0)에서 벌어진 각
      const deg = Math.abs((Math.atan2(dx, Math.abs(dy)) * 180) / Math.PI);
      if (deg > 0.5 && deg < 89.5 && (best === null || deg > best)) best = deg;
    }
    if (best !== null) out.push({ at, deg: Math.round(best * 10) / 10, turn });
  }
  return out;
}

/** 이 부재에 따냄(오목 꺾임)이 있는가 — 버드마우스 등 */
export function hasNotch(m: Member): boolean {
  if (!m.profile) return false;
  const poly = tidyPoly(ccw(m.profile.outline));
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i - 1 + poly.length) % poly.length]!;
    const b = poly[i]!;
    const c = poly[(i + 1) % poly.length]!;
    const z = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (z < -1e-3) return true;
  }
  return false;
}
