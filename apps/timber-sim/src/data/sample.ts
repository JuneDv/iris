/** 예제 건물 — 경량목구조 단층/2층 주택 */

import { SHEAR_WALL, JUNCTION } from '../core/kds/code-data';
import type {
  BuildingSpec,
  LoadSpec,
  Opening,
  SheathingSpec,
  StoreySpec,
  WallSpec,
} from '../core/model/types';

export const DEFAULT_SHEATHING: SheathingSpec = {
  thickness: SHEAR_WALL.minSheathingThickness.value,
  material: 'PLYWOOD',
  sides: 'ONE',
  edgeNailSpacing: SHEAR_WALL.edgeNailSpacing.value,
  fieldNailSpacing: SHEAR_WALL.fieldNailSpacing.value,
  nail: SHEAR_WALL.sheathingNail.value,
  blocked: true,
};

export const DEFAULT_LOADS: LoadSpec = {
  floorDead: 0.6,
  floorLive: 2.0,
  roofDead: 0.8,
  roofLive: 1.0,
  basicWindSpeed: 30,
  seismicS: 0.22,
  siteClass: 'S3',
  importanceFactor: 1.0,
};

function ext(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  openings: Opening[] = [],
): WallSpec {
  return {
    id,
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
    role: 'EXTERIOR_BEARING',
    studSection: '2x6',
    studSpacing: 406,
    isShearWall: true,
    sheathing: DEFAULT_SHEATHING,
    openings,
  };
}

function inner(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bearing: boolean,
  openings: Opening[] = [],
): WallSpec {
  return {
    id,
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
    role: bearing ? 'INTERIOR_BEARING' : 'PARTITION',
    studSection: '2x4',
    studSpacing: 406,
    isShearWall: false,
    openings,
  };
}

const win = (id: string, offset: number, width = 1500): Opening => ({
  id,
  kind: 'WINDOW',
  offset,
  width,
  sillHeight: 900,
  height: 1200,
});

const door = (id: string, offset: number, width = 900): Opening => ({
  id,
  kind: 'DOOR',
  offset,
  width,
  sillHeight: 0,
  height: 2100,
});

/** 8.0 × 6.0 m 단층 — 외벽 4면 + 내부 내력벽 1매 + 칸막이 1매 */
export function sampleStorey(index: number, elevation: number, name: string): StoreySpec {
  const W = 8000;
  const H = 6000;
  return {
    index,
    name,
    elevation,
    wallHeight: 2440,
    walls: [
      ext('S', 0, 0, W, 0, [win('S-W1', 1200), door('S-D1', 3800), win('S-W2', 5600)]),
      ext('E', W, 0, W, H, [win('E-W1', 1500), win('E-W2', 3600)]),
      ext('N', W, H, 0, H, [win('N-W1', 1500), win('N-W2', 5000, 1800)]),
      ext('W', 0, H, 0, 0, [win('W-W1', 2000)]),
      // 내부 내력벽 — 장선 중간 지지
      inner('I1', 4000, 0, 4000, H, true, [door('I1-D1', 2200)]),
      // 칸막이벽 — T 교차 생성
      inner('P1', 4000, 3500, 8000, 3500, false, [door('P1-D1', 1500)]),
    ],
    floor: {
      joistSection: '2x10',
      joistSpacing: 406,
      direction: 'X',
      sheathingThickness: 18,
    },
  };
}

/**
 * 바닥 플랫폼 두께 = 장선 춤(2x10 = 235) + 바닥 덮개(18).
 * z = 0 을 기초 상단으로 보므로 1층 레벨은 이만큼 올라간다.
 */
const FLOOR_PLATFORM = 235 + 18;

export function sampleBuilding(storeyCount = 1): BuildingSpec {
  const storeys: StoreySpec[] = [];
  const storeyHeight = 2440 + FLOOR_PLATFORM; // 벽 + 바닥 플랫폼
  for (let i = 0; i < storeyCount; i++) {
    storeys.push(sampleStorey(i, FLOOR_PLATFORM + i * storeyHeight, `${i + 1}층`));
  }
  return {
    name: `경량목구조 예제 (${storeyCount}층)`,
    storeys,
    roof: {
      kind: 'GABLE',
      pitch: 0.5,
      rafterSection: '2x8',
      rafterSpacing: 610,
      overhang: 600,
      ridgeDirection: 'X',
      sheathingThickness: 11,
    },
    material: { species: 'SPF', grade: 'No2' },
    junctions: {
      corner: JUNCTION.defaultCornerDetail.value,
      tee: JUNCTION.defaultTeeDetail.value,
    },
    loads: DEFAULT_LOADS,
  };
}
