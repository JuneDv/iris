/**
 * 부재 간섭(충돌) 검사
 *
 * 골조 부재는 모두 직육면체다. 둘이 **부피를 나눠 가지면** 그 모형은 지을 수
 * 없다 — 같은 자리에 나무 두 개를 박을 수는 없다. 도면·물량·3D 가 모두 그
 * 모형에서 나오므로, 겹친 채로 두면 물량이 부풀고 도면이 거짓이 된다.
 *
 * 이 검사는 기하만 본다. 접합부 상세가 무엇이든, 어떤 평면을 그리든,
 * 결과 모형이 물리적으로 성립하는지 마지막에 한 번 되묻는 자리다.
 *
 * 맞댐(면끼리 닿음)은 겹침이 아니다. 부동소수점 오차를 넘길 만큼만 여유를
 * 두고(`TOL`), 그보다 깊이 파고든 짝만 센다.
 */
import { SECTIONS } from '../lumber';
import type { Member, Vec3 } from '../model/types';
import { type ConvexPart, memberParts } from './profile';

/** 이만큼까지는 맞댄 것으로 본다 (mm) */
const TOL = 1;

export interface Clash {
  a: Member;
  b: Member;
  /** 겹친 깊이 mm — 분리하는 데 필요한 최소 이동량 */
  depth: number;
}

export interface Obb {
  c: Vec3;
  u: [Vec3, Vec3, Vec3];
  e: [number, number, number];
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
function unit(a: Vec3): Vec3 {
  const L = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / L, y: a.y / L, z: a.z / L };
}

/**
 * 부재를 방향 있는 상자로 바꾼다.
 *
 * `origin` 은 시작 단면의 **중심**이고 `axis` 가 길이방향, `faceNormal` 이
 * 두께(b) 방향이라는 약속을 그대로 쓴다 (common.ts).
 */
export function memberBox(m: Member): Obb {
  const sec = SECTIONS[m.section]!;
  const ax = unit(m.axis);
  const fn = unit(m.faceNormal);
  const third = unit(cross(ax, fn));
  return {
    c: {
      x: m.origin.x + ax.x * (m.length / 2),
      y: m.origin.y + ax.y * (m.length / 2),
      z: m.origin.z + ax.z * (m.length / 2),
    },
    u: [ax, fn, third],
    e: [m.length / 2, sec.b / 2, sec.d / 2],
  };
}

/** 축정렬 경계상자 (브로드페이즈용) */
export function aabb(o: Obb): { lo: Vec3; hi: Vec3 } {
  const r = (k: 'x' | 'y' | 'z'): number =>
    o.e[0] * Math.abs(o.u[0][k]) + o.e[1] * Math.abs(o.u[1][k]) + o.e[2] * Math.abs(o.u[2][k]);
  const rx = r('x');
  const ry = r('y');
  const rz = r('z');
  return {
    lo: { x: o.c.x - rx, y: o.c.y - ry, z: o.c.z - rz },
    hi: { x: o.c.x + rx, y: o.c.y + ry, z: o.c.z + rz },
  };
}

/**
 * 분리축 정리(SAT) — 겹쳤으면 가장 얕은 축의 파고든 깊이를, 아니면 0 을 준다.
 *
 * 15 개 축(각 상자의 면 3 개씩 + 모서리 조합 9 개) 가운데 하나라도 둘을
 * 갈라놓으면 겹치지 않은 것이다.
 */
function penetration(A: Obb, B: Obb): number {
  const R: number[][] = [[], [], []];
  const Abs: number[][] = [[], [], []];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      R[i]![j] = dot(A.u[i]!, B.u[j]!);
      // 평행한 축끼리는 외적이 0 에 가까워 축이 의미를 잃는다 — 작은 값을 더해
      // 그 축에서 '겹침' 으로 잘못 갈라지는 것을 막는다 (Ericson, RTCD 4.4)
      Abs[i]![j] = Math.abs(R[i]![j]!) + 1e-9;
    }
  }
  const d = sub(B.c, A.c);
  const t = [dot(d, A.u[0]!), dot(d, A.u[1]!), dot(d, A.u[2]!)];
  let min = Infinity;
  const seen = (gap: number): boolean => {
    if (gap > -TOL) return true; // 떨어져 있거나 맞댐
    min = Math.min(min, -gap);
    return false;
  };
  for (let i = 0; i < 3; i++) {
    const ra = A.e[i]!;
    const rb = B.e[0]! * Abs[i]![0]! + B.e[1]! * Abs[i]![1]! + B.e[2]! * Abs[i]![2]!;
    if (seen(Math.abs(t[i]!) - (ra + rb))) return 0;
  }
  for (let j = 0; j < 3; j++) {
    const ra = A.e[0]! * Abs[0]![j]! + A.e[1]! * Abs[1]![j]! + A.e[2]! * Abs[2]![j]!;
    const rb = B.e[j]!;
    const tv = Math.abs(t[0]! * R[0]![j]! + t[1]! * R[1]![j]! + t[2]! * R[2]![j]!);
    if (seen(tv - (ra + rb))) return 0;
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const i1 = (i + 1) % 3;
      const i2 = (i + 2) % 3;
      const j1 = (j + 1) % 3;
      const j2 = (j + 2) % 3;
      // 축이 거의 평행하면 이 교차축은 길이가 0 에 가까워 뜻이 없다 — 건너뛴다
      if (Abs[i1]![j]! + Abs[i2]![j]! < 1e-6) continue;
      const ra = A.e[i1]! * Abs[i2]![j]! + A.e[i2]! * Abs[i1]![j]!;
      const rb = B.e[j1]! * Abs[i]![j2]! + B.e[j2]! * Abs[i]![j1]!;
      const tv = Math.abs(t[i2]! * R[i1]![j]! - t[i1]! * R[i2]![j]!);
      if (seen(tv - (ra + rb))) return 0;
    }
  }
  return Number.isFinite(min) ? min : 0;
}

/**
 * 볼록 조각끼리의 분리축 정리 — 재단된 부재를 **정확히** 본다.
 *
 * 비스듬히 자르거나 따낸 부재는 직육면체가 아니라서 위의 OBB 식을 쓸 수
 * 없다. 조각(삼각 각기둥)의 꼭짓점을 후보축에 모두 투사해 본다. 후보축은
 * 두 조각의 면 법선과 모서리 외적이다.
 */
function convexDepth(A: ConvexPart, B: ConvexPart): number {
  let min = Infinity;
  /** 이 축이 둘을 갈라놓으면 true */
  const separated = (ax: Vec3): boolean => {
    const L = Math.hypot(ax.x, ax.y, ax.z);
    if (L < 1e-9) return false;
    const nx = ax.x / L;
    const ny = ax.y / L;
    const nz = ax.z / L;
    let a0 = Infinity;
    let a1 = -Infinity;
    let b0 = Infinity;
    let b1 = -Infinity;
    for (const v of A.verts) {
      const t = v.x * nx + v.y * ny + v.z * nz;
      if (t < a0) a0 = t;
      if (t > a1) a1 = t;
    }
    for (const v of B.verts) {
      const t = v.x * nx + v.y * ny + v.z * nz;
      if (t < b0) b0 = t;
      if (t > b1) b1 = t;
    }
    const gap = Math.max(b0 - a1, a0 - b1);
    if (gap > -TOL) return true;
    if (-gap < min) min = -gap;
    return false;
  };
  for (const f of A.faces) if (separated(f)) return 0;
  for (const f of B.faces) if (separated(f)) return 0;
  for (const e of A.edges) {
    for (const g of B.edges) {
      const c = cross(e, g);
      if (Math.hypot(c.x, c.y, c.z) < 1e-6) continue;
      if (separated(c)) return 0;
    }
  }
  return Number.isFinite(min) ? min : 0;
}

/** 조각끼리 가장 깊이 파고든 값 — 하나도 안 겹치면 0 */
function partsDepth(A: ConvexPart[], B: ConvexPart[]): number {
  let best = 0;
  for (const a of A) {
    for (const b of B) {
      const d = convexDepth(a, b);
      if (d > best) best = d;
    }
  }
  return best;
}

/**
 * 서로 부피를 나눠 가진 부재 짝을 모두 찾는다.
 *
 * 부재가 수천 개여도 쓸 수 있도록, 먼저 x 축으로 훑어(sweep) 겹칠 수 없는
 * 짝을 떨어뜨린 뒤 남은 것만 정밀 검사한다.
 *
 * @param limit 돌려줄 최대 개수. 수백 개를 쏟아내도 사람이 읽지 못한다.
 */
export function findClashes(members: Member[], limit = 50): Clash[] {
  const boxes = members.map(memberBox);
  const items = members.map((m, i) => ({
    m,
    o: boxes[i]!,
    bb: aabb(boxes[i]!),
    cut: m.profile != null,
    /** 재단된 부재만 쪼갠다 — 필요할 때 한 번만 */
    parts: null as ConvexPart[] | null,
  }));
  items.sort((p, q) => p.bb.lo.x - q.bb.lo.x);
  const partsOf = (it: (typeof items)[number]): ConvexPart[] =>
    (it.parts ??= memberParts(it.m));

  const out: Clash[] = [];
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]!;
      // x 로 정렬했으므로 여기서부터는 어느 것도 a 와 겹칠 수 없다
      if (b.bb.lo.x - a.bb.hi.x >= -TOL) break;
      if (
        b.bb.lo.y - a.bb.hi.y >= -TOL ||
        a.bb.lo.y - b.bb.hi.y >= -TOL ||
        b.bb.lo.z - a.bb.hi.z >= -TOL ||
        a.bb.lo.z - b.bb.hi.z >= -TOL
      ) {
        continue;
      }
      // 재단 전 직육면체끼리 안 닿으면 재단 뒤에도 안 닿는다 — 먼저 걸러낸다
      let depth = penetration(a.o, b.o);
      if (depth > 0 && (a.cut || b.cut)) {
        depth = partsDepth(partsOf(a), partsOf(b));
      }
      if (depth > 0) {
        out.push({ a: a.m, b: b.m, depth });
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

/** 사람이 읽을 한 줄 — 어떤 부재 둘이 어디서 얼마나 겹쳤는지 */
export function describeClash(c: Clash): string {
  const where = (m: Member): string =>
    `${m.kind}${m.wallId ? ` (${m.wallId})` : ''}${m.junctionId ? ` [${m.junctionId}]` : ''}`;
  const p = c.a.origin;
  return (
    `${where(c.a)} 와 ${where(c.b)} 가 ${Math.round(c.depth)}mm 겹친다 ` +
    `(약 x${Math.round(p.x)} y${Math.round(p.y)} z${Math.round(p.z)})`
  );
}
