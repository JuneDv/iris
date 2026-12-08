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
/** 3D 에서 문짝을 열어 두는 각도 — 열림 방향이 한눈에 보이게 */
const OPEN_DEG = 75;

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
  // 개구부(CASED)는 케이싱만 두르고 문짝도 유리도 없다
  const isCased = o.kind === 'CASED';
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

  const frameKind: FixtureKind = isDoor || isCased ? 'DOOR_FRAME' : 'WINDOW_FRAME';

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

  // 문짝 / 유리 — 개구부는 둘 다 없다
  const clearW = o.width - 2 * FRAME - 2 * GAP;
  const clearH = isDoor || isCased ? o.height - FRAME - GAP : o.height - 2 * FRAME - 2 * GAP;
  if (!isCased && clearW > 50 && clearH > 50) {
    if (isDoor) {
      // 경첩을 축으로 열어 둔다. 평면의 열림 궤적과 같은 방향이어야 한다.
      const hinge = o.hinge ?? 'START';
      const swing = o.swing ?? 'POS';
      const sgnU = hinge === 'START' ? 1 : -1;
      const sgnN = swing === 'POS' ? 1 : -1;
      const th0 = (OPEN_DEG * Math.PI) / 180;
      // 문짝이 뻗는 방향: 벽 방향에서 법선 쪽으로 OPEN_DEG 만큼 돌린다
      const d = {
        x: dir.x * Math.cos(th0) * sgnU + n.x * Math.sin(th0) * sgnN,
        y: dir.y * Math.cos(th0) * sgnU + n.y * Math.sin(th0) * sgnN,
      };
      const dn = { x: -d.y, y: d.x };
      const hingeStation = hinge === 'START' ? s0 + FRAME + GAP : s1 - FRAME - GAP;
      const hp = at(hingeStation);
      mk(
        'DOOR_LEAF',
        'leaf',
        { x: hp.x, y: hp.y, z: z0 + clearH / 2 },
        lift(d),
        lift(dn),
        clearW,
        LEAF,
        clearH,
      );
    } else {
      const p = at(s0 + FRAME + GAP);
      mk(
        'WINDOW_GLASS',
        'glass',
        { x: p.x, y: p.y, z: z0 + FRAME + GAP + clearH / 2 },
        lift(dir),
        lift(n),
        clearW,
        GLASS,
        clearH,
      );
    }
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
