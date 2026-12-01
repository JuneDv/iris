/**
 * 창호 — 문짝·문틀·창틀·유리
 *
 * 골조 부재가 아니라 개구부에 달리는 물건이다. 물량·IFC 부재 집계에 섞이면 안 되므로
 * Member 와 따로 둔다. 형상 표현 규약은 Member 와 같다
 * (origin = 축방향 시작점, axis = 길이방향, faceNormal = 두께 b 방향).
 * 다만 단면이 제재목 규격이 아니므로 b·d 를 직접 들고 있다.
 */

import type { Opening, StoreySpec, Vec3, WallSpec } from '../model/types';
import { perp, wallDirection, wallThickness } from '../model/geometry';
import { lift } from '../model/geometry';

export type FixtureKind =
  | 'DOOR_FRAME'
  | 'DOOR_LEAF'
  | 'WINDOW_FRAME'
  | 'WINDOW_GLASS';

export const FIXTURE_LABEL: Record<FixtureKind, string> = {
  DOOR_FRAME: '문틀',
  DOOR_LEAF: '문짝',
  WINDOW_FRAME: '창틀',
  WINDOW_GLASS: '유리',
};

export interface Fixture {
  id: string;
  kind: FixtureKind;
  wallId: string;
  openingId: string;
  storey: number;
  unitId?: string;
  origin: Vec3;
  axis: Vec3;
  faceNormal: Vec3;
  /** 축방향 길이 */
  length: number;
  /** faceNormal 방향 두께 */
  b: number;
  /** 나머지 방향 춤 */
  d: number;
}

/** 틀 부재 두께 */
const FRAME = 45;
/** 문짝 두께 */
const LEAF = 40;
/** 유리 두께 */
const GLASS = 10;
/** 문짝과 틀 사이 틈 */
const GAP = 4;

const UP: Vec3 = { x: 0, y: 0, z: 1 };

export function openingFixtures(
  wall: WallSpec,
  st: StoreySpec,
  o: Opening,
): Fixture[] {
  const out: Fixture[] = [];
  const dir = wallDirection(wall);
  const n = perp(dir);
  const th = wallThickness(wall);
  const unit = wall.unitId ? { unitId: wall.unitId } : {};

  const at = (station: number, offset = 0): { x: number; y: number } => ({
    x: wall.start.x + dir.x * station + n.x * offset,
    y: wall.start.y + dir.y * station + n.y * offset,
  });

  const z0 = st.elevation + o.sillHeight;
  const z1 = z0 + o.height;
  const s0 = o.offset;
  const s1 = o.offset + o.width;
  const isDoor = o.kind === 'DOOR';
  const mk = (
    kind: FixtureKind,
    suffix: string,
    origin: Vec3,
    axis: Vec3,
    faceNormal: Vec3,
    length: number,
    b: number,
    d: number,
  ): void => {
    out.push({
      id: `${o.id}-${suffix}`,
      kind,
      wallId: wall.id,
      openingId: o.id,
      storey: st.index,
      ...unit,
      origin,
      axis,
      faceNormal,
      length,
      b,
      d,
    });
  };

  const frameKind: FixtureKind = isDoor ? 'DOOR_FRAME' : 'WINDOW_FRAME';

  // 양 옆 세로틀 — 개구부 안쪽에 붙는다
  for (const [i, station] of [s0 + FRAME / 2, s1 - FRAME / 2].entries()) {
    const p = at(station);
    mk(
      frameKind,
      `jamb${i}`,
      { x: p.x, y: p.y, z: z0 },
      UP,
      lift(dir),
      z1 - z0,
      FRAME,
      th,
    );
  }

  // 윗틀
  {
    const p = at(s0 + FRAME);
    mk(
      frameKind,
      'head',
      { x: p.x, y: p.y, z: z1 - FRAME / 2 },
      lift(dir),
      UP,
      Math.max(0, o.width - 2 * FRAME),
      FRAME,
      th,
    );
  }

  // 창은 아래틀도 있다
  if (!isDoor) {
    const p = at(s0 + FRAME);
    mk(
      frameKind,
      'sill',
      { x: p.x, y: p.y, z: z0 + FRAME / 2 },
      lift(dir),
      UP,
      Math.max(0, o.width - 2 * FRAME),
      FRAME,
      th,
    );
  }

  // 문짝 / 유리
  const clearW = o.width - 2 * FRAME - 2 * GAP;
  const clearH = isDoor ? o.height - FRAME - GAP : o.height - 2 * FRAME - 2 * GAP;
  if (clearW > 50 && clearH > 50) {
    const p = at(s0 + FRAME + GAP);
    const zc = isDoor ? z0 + clearH / 2 : z0 + FRAME + GAP + clearH / 2;
    mk(
      isDoor ? 'DOOR_LEAF' : 'WINDOW_GLASS',
      isDoor ? 'leaf' : 'glass',
      { x: p.x, y: p.y, z: zc },
      lift(dir),
      lift(n),
      clearW,
      isDoor ? LEAF : GLASS,
      clearH,
    );
  }

  return out;
}

export function storeyFixtures(st: StoreySpec): Fixture[] {
  const out: Fixture[] = [];
  for (const w of st.walls) {
    for (const o of w.openings) out.push(...openingFixtures(w, st, o));
  }
  return out;
}
