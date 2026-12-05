/**
 * 골조 생성 공용 헬퍼
 *
 * 부재 배치 규약
 *   Member.origin     : 단면 중심의 축방향 시작점
 *   Member.axis       : 길이방향 단위벡터
 *   Member.faceNormal : 두께(b)방향 단위벡터
 *   춤(d) 방향        : axis × faceNormal
 *
 * 벽체 부재 방향
 *   스터드   axis=+z,        faceNormal=벽방향    → b(38)가 벽 길이방향, d가 벽 두께방향
 *   깔도리   axis=벽방향,     faceNormal=+z        → b(38)가 수직, d가 벽 두께방향
 *   헤더     axis=벽방향,     faceNormal=벽법선    → d가 수직(세워 쓰기), b가 벽 두께방향
 *   래더블록 axis=벽방향,     faceNormal=+z        → 눕혀 쓰기
 */

import type { MemberKind, Member, MemberProfile, Pt, Vec3 } from '../model/types';
import type { MaterialSpec } from '../model/types';
import { SECTIONS, type SectionId } from '../lumber';
import { lift, normalize, perp, scale, add } from '../model/geometry';

export class IdGen {
  private counters = new Map<string, number>();

  next(prefix: string): string {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return `${prefix}-${n}`;
  }
}

export interface FramingContext {
  storey: number;
  /** 해당 층 벽체 하단 레벨 mm */
  zBase: number;
  /** 벽 높이 mm */
  wallHeight: number;
  material: MaterialSpec;
  ids: IdGen;
}

/** 깔도리 겹 두께 mm — 깔도리는 스터드와 같은 단면을 눕혀 쓴다 */
export function plateThickness(studSection: SectionId): number {
  const s = SECTIONS[studSection];
  if (!s) throw new Error(`알 수 없는 단면: ${studSection}`);
  return s.b;
}

export interface VerticalOpts {
  kind: MemberKind;
  section: SectionId;
  /** 평면 위치 (단면 중심) */
  at: Pt;
  zBottom: number;
  length: number;
  /** b(두께) 방향 — 보통 벽 길이방향 단위벡터 */
  faceDir: Pt;
  wallId?: string;
  junctionId?: string;
  unitId?: string;
  /** 비스듬한 재단·따냄이 있으면 윤곽 (framing/profile.ts) */
  profile?: MemberProfile;
  note?: string;
}

export function verticalMember(ctx: FramingContext, o: VerticalOpts): Member {
  return {
    id: ctx.ids.next(o.kind),
    kind: o.kind,
    section: o.section,
    length: o.length,
    origin: { x: o.at.x, y: o.at.y, z: o.zBottom },
    axis: { x: 0, y: 0, z: 1 },
    faceNormal: lift(normalize(o.faceDir)),
    storey: ctx.storey,
    ...(o.wallId ? { wallId: o.wallId } : {}),
    ...(o.junctionId ? { junctionId: o.junctionId } : {}),
    ...(o.unitId ? { unitId: o.unitId } : {}),
    ...(o.profile ? { profile: o.profile } : {}),
    ...(o.note ? { note: o.note } : {}),
  };
}

export interface HorizontalOpts {
  kind: MemberKind;
  section: SectionId;
  /** 축방향 시작점 (단면 중심) */
  from: Pt;
  /** 축방향 단위벡터 */
  dir: Pt;
  length: number;
  z: number;
  /** b(두께) 방향 */
  faceNormal: Vec3;
  wallId?: string;
  junctionId?: string;
  unitId?: string;
  /** 비스듬한 재단·따냄이 있으면 윤곽 (framing/profile.ts) */
  profile?: MemberProfile;
  note?: string;
}

export function horizontalMember(ctx: FramingContext, o: HorizontalOpts): Member {
  return {
    id: ctx.ids.next(o.kind),
    kind: o.kind,
    section: o.section,
    length: o.length,
    origin: { x: o.from.x, y: o.from.y, z: o.z },
    axis: lift(normalize(o.dir)),
    faceNormal: o.faceNormal,
    storey: ctx.storey,
    ...(o.wallId ? { wallId: o.wallId } : {}),
    ...(o.junctionId ? { junctionId: o.junctionId } : {}),
    ...(o.unitId ? { unitId: o.unitId } : {}),
    ...(o.profile ? { profile: o.profile } : {}),
    ...(o.note ? { note: o.note } : {}),
  };
}

export const UP3: Vec3 = { x: 0, y: 0, z: 1 };

/** 벽 중심선 위 station 과 횡방향 offset 으로 평면 좌표를 만든다 */
export function wallPoint(start: Pt, dir: Pt, station: number, offset = 0): Pt {
  return add(add(start, scale(dir, station)), scale(perp(dir), offset));
}

export type Interval = [number, number];

export function overlaps(a: Interval, b: Interval): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

export function overlapsAny(a: Interval, list: Interval[]): boolean {
  return list.some((b) => overlaps(a, b));
}

export function mergeIntervals(list: Interval[]): Interval[] {
  if (list.length === 0) return [];
  const sorted = [...list].sort((p, q) => p[0] - q[0]);
  const out: Interval[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const last = out[out.length - 1]!;
    if (cur[0] <= last[1]) {
      last[1] = Math.max(last[1], cur[1]);
    } else {
      out.push([...cur] as Interval);
    }
  }
  return out;
}

/**
 * 간격 배치 station 목록 — 끝에 부재를 한 본 더 세운다.
 *
 * 마지막 정규 자리가 끝에서 **부재 두께보다 가까우면** 한 본 더 세우지 않고
 * 그 본을 끝으로 옮긴다. 그러지 않으면 두 부재가 같은 자리에서 겹친다 —
 * 간격이 평면 치수로 딱 나누어떨어지지 않을 때 실제로 났다 (장선끼리 4mm).
 *
 * @param memberB 부재 두께 mm — 이보다 좁은 틈에는 한 본을 더 못 세운다
 */
export function layoutStations(
  lo: number,
  hi: number,
  spacing: number,
  memberB: number,
): number[] {
  const out: number[] = [];
  if (!(spacing > 0)) return [lo];
  for (let s = lo; s <= hi + 1e-6; s += spacing) out.push(s);
  if (out.length === 0) out.push(lo);
  const last = out[out.length - 1]!;
  const gap = hi - last;
  if (gap > memberB + 1e-6) out.push(hi);
  else if (gap > 1e-6) out[out.length - 1] = hi;
  return out;
}
