/** UI 설정 → BuildingSpec 조립 */

import { JUNCTION, SHEAR_WALL } from '../core/kds/code-data';
import type { CornerDetail, TeeDetail } from '../core/kds/code-data';
import type { Grade, SectionId, SpeciesGroup } from '../core/lumber';
import type {
  BuildingSpec,
  JoistDirection,
  LoadSpec,
  ModuleJoinMethod,
  RoofKind,
  SheathingSpec,
  StoreySpec,
} from '../core/model/types';
import { DEFAULT_LOADS, sampleStorey } from './sample';
import {
  DEFAULT_FRAMING,
  footprint,
  makeModule,
  moduleFloorSpec,
  defaultFloorSpec,
  moduleRoofSpec,
  moduleToWalls,
  resetModuleSeq,
  widthPresets,
  type ModuleBox,
} from '../core/modular/module';
import type { FloorSpec, ModuleUnit, RoofSpec, WallSpec } from '../core/model/types';
import {
  defaultSketch,
  sketchToWalls,
  type Sketch,
} from '../core/sketch/sketch';

export type DesignMode = 'PLAN' | 'MODULE' | 'SKETCH';

export interface Settings {
  /** 평면 모드 / 모듈 조립 모드 */
  designMode: DesignMode;
  /** 바닥 골조를 생성할지. 나중에 제대로 넣기 전까지는 꺼둔다. */
  includeFloor: boolean;
  /** 모듈 조립 모드의 모듈 목록 (1층 기준, 상층은 그대로 적층) */
  modules: ModuleBox[];
  /** 선 그리기 모드의 평면 스케치 */
  sketch: Sketch;
  // 건물
  storeyCount: number;
  wallHeight: number;
  // 벽체
  studSection: SectionId;
  studSpacing: number;
  interiorStudSection: SectionId;
  // 접합부
  corner: CornerDetail;
  tee: TeeDetail;
  // 전단벽 덮개
  sheathingThickness: number;
  sheathingMaterial: 'PLYWOOD' | 'OSB';
  sheathingSides: 'ONE' | 'BOTH';
  edgeNailSpacing: number;
  fieldNailSpacing: number;
  blocked: boolean;
  /** 모듈 간 맞닿는 면도 전단벽으로 산정할지 */
  shearOnSharedFaces: boolean;
  /** 모듈마다 지붕을 따로 올릴지 (바닥판 위에 지붕판을 얹는 형식) */
  roofPerModule: boolean;
  // 바닥
  joistSection: SectionId;
  joistSpacing: number;
  joistDirection: JoistDirection;
  // 지붕
  roofKind: RoofKind;
  pitch: number;
  rafterSection: SectionId;
  rafterSpacing: number;
  overhang: number;
  ridgeDirection: JoistDirection;
  // 재료
  species: SpeciesGroup;
  grade: Grade;
  // 하중
  loads: LoadSpec;
  // 모듈러
  modularEnabled: boolean;
  splitX: number[];
  splitY: number[];
  joinMethod: ModuleJoinMethod;
  joinSpacing: number;
  doubleWallAtBoundary: boolean;
  maxTransportWidth: number;
  maxTransportLength: number;
  maxTransportHeight: number;
  maxTransportWeightKN: number;
}

export function defaultModules(): ModuleBox[] {
  resetModuleSeq(0);
  const w = widthPresets()[2]?.value ?? 3000;
  const framing = { ...DEFAULT_FRAMING, roof: { ...DEFAULT_FRAMING.roof } };
  return [
    makeModule({ storey: 0, x: 0, y: 0, width: w, length: 7200, widthAxis: 'X', framing }),
    makeModule({ storey: 0, x: w, y: 0, width: w, length: 7200, widthAxis: 'X', framing }),
  ];
}

export const DEFAULT_SETTINGS: Settings = {
  designMode: 'SKETCH',
  includeFloor: false,
  modules: defaultModules(),
  sketch: defaultSketch(),
  storeyCount: 1,
  wallHeight: 2440,
  studSection: '2x6',
  studSpacing: 406,
  interiorStudSection: '2x4',
  corner: JUNCTION.defaultCornerDetail.value,
  tee: JUNCTION.defaultTeeDetail.value,
  sheathingThickness: SHEAR_WALL.minSheathingThickness.value,
  sheathingMaterial: 'PLYWOOD',
  sheathingSides: 'ONE',
  edgeNailSpacing: SHEAR_WALL.edgeNailSpacing.value,
  fieldNailSpacing: SHEAR_WALL.fieldNailSpacing.value,
  blocked: true,
  shearOnSharedFaces: true,
  roofPerModule: true,
  joistSection: '2x10',
  joistSpacing: 406,
  joistDirection: 'X',
  // 지붕은 뒤로 미룬다 — 공간구획이 먼저다
  roofKind: 'NONE',
  pitch: 0.5,
  rafterSection: '2x8',
  rafterSpacing: 610,
  overhang: 600,
  ridgeDirection: 'X',
  species: 'SPF',
  grade: 'No2',
  loads: DEFAULT_LOADS,
  modularEnabled: false,
  splitX: [4000],
  splitY: [],
  joinMethod: 'BOLTED_PLATE',
  joinSpacing: 1200,
  doubleWallAtBoundary: false,
  maxTransportWidth: 3500,
  maxTransportLength: 12000,
  maxTransportHeight: 3200,
  maxTransportWeightKN: 120,
};

export function buildSpec(s: Settings): BuildingSpec {
  const sheathing: SheathingSpec = {
    thickness: s.sheathingThickness,
    material: s.sheathingMaterial,
    sides: s.sheathingSides,
    edgeNailSpacing: s.edgeNailSpacing,
    fieldNailSpacing: s.fieldNailSpacing,
    nail: SHEAR_WALL.sheathingNail.value,
    blocked: s.blocked,
  };

  const platform = (() => {
    // 바닥 플랫폼 두께 = 장선 춤 + 바닥 덮개
    const depths: Record<string, number> = {
      '2x6': 140,
      '2x8': 184,
      '2x10': 235,
      '2x12': 286,
    };
    return (depths[s.joistSection] ?? 235) + 18;
  })();

  const storeyHeight = s.wallHeight + platform;
  const storeys: StoreySpec[] = [];

  if (s.designMode === 'MODULE') {
    return buildModuleSpec(s, sheathing, platform, storeyHeight);
  }

  if (s.designMode === 'SKETCH') {
    const walls = sketchToWalls(s.sketch, {
      exteriorSection: s.studSection,
      interiorSection: s.interiorStudSection,
      studSpacing: s.studSpacing,
      sheathing,
    });
    for (let i = 0; i < s.storeyCount; i++) {
      storeys.push({
        index: i,
        name: `${i + 1}층`,
        elevation: platform + i * storeyHeight,
        wallHeight: s.wallHeight,
        walls: walls.map((w) => ({
          ...w,
          id: `${w.id}_${i + 1}F`,
          openings: w.openings.map((o) => ({ ...o, id: `${o.id}_${i + 1}F` })),
        })),
        ...(s.includeFloor
          ? {
              floor: {
                joistSection: s.joistSection,
                joistSpacing: s.joistSpacing,
                direction: s.joistDirection,
                sheathingThickness: 18,
              },
            }
          : {}),
      });
    }
    return {
      name: `경량목구조 ${s.storeyCount}층 · 스케치 (벽 ${walls.length}매)`,
      storeys,
      roof: {
        kind: s.roofKind,
        pitch: s.pitch,
        rafterSection: s.rafterSection,
        rafterSpacing: s.rafterSpacing,
        overhang: s.overhang,
        ridgeDirection: s.ridgeDirection,
        sheathingThickness: 11,
      },
      material: { species: s.species, grade: s.grade },
      junctions: { corner: s.corner, tee: s.tee },
      loads: s.loads,
    };
  }

  for (let i = 0; i < s.storeyCount; i++) {
    const base = sampleStorey(i, platform + i * storeyHeight, `${i + 1}층`);
    storeys.push({
      ...base,
      wallHeight: s.wallHeight,
      walls: base.walls.map((w) => {
        const isExterior = w.role === 'EXTERIOR_BEARING';
        return {
          ...w,
          studSection: isExterior ? s.studSection : s.interiorStudSection,
          studSpacing: s.studSpacing,
          ...(isExterior ? { sheathing } : {}),
        };
      }),
      ...(s.includeFloor
        ? {
            floor: {
              joistSection: s.joistSection,
              joistSpacing: s.joistSpacing,
              direction: s.joistDirection,
              sheathingThickness: 18,
            },
          }
        : {}),
    });
  }

  return {
    name: `경량목구조 ${s.storeyCount}층${s.modularEnabled ? ' (모듈러)' : ''}`,
    storeys,
    roof: {
      kind: s.roofKind,
      pitch: s.pitch,
      rafterSection: s.rafterSection,
      rafterSpacing: s.rafterSpacing,
      overhang: s.overhang,
      ridgeDirection: s.ridgeDirection,
      sheathingThickness: 11,
    },
    material: { species: s.species, grade: s.grade },
    junctions: { corner: s.corner, tee: s.tee },
    loads: s.loads,
    ...(s.modularEnabled
      ? {
          modular: {
            enabled: true,
            splitX: s.splitX,
            splitY: s.splitY,
            transport: {
              maxWidth: s.maxTransportWidth,
              maxLength: s.maxTransportLength,
              maxHeight: s.maxTransportHeight,
              maxWeight: s.maxTransportWeightKN * 1000,
            },
            joinMethod: s.joinMethod,
            joinSpacing: s.joinSpacing,
            doubleWallAtBoundary: s.doubleWallAtBoundary,
          },
        }
      : {}),
  };
}


// ─────────────────────────────────────────────────────────────
// 모듈 조립 모드
// ─────────────────────────────────────────────────────────────

/** 모듈 레이아웃을 층마다 그대로 적층한다 */
export function stackedModules(s: Settings): ModuleBox[][] {
  const out: ModuleBox[][] = [];
  for (let i = 0; i < s.storeyCount; i++) {
    out.push(
      s.modules.map((m) => ({
        ...m,
        id: `${m.id}_${i + 1}F`,
        name: `${m.name} ${i + 1}층`,
        storey: i,
        openings: m.openings.map((o) => ({ ...o })),
      })),
    );
  }
  return out;
}

function toUnit(m: ModuleBox, walls: WallSpec[]): ModuleUnit {
  const f = footprint(m);
  return {
    id: m.id,
    storey: m.storey,
    ix: 0,
    iy: 0,
    minX: f.x0,
    minY: f.y0,
    maxX: f.x1,
    maxY: f.y1,
    wallIds: walls.filter((w) => w.unitId === m.id).map((w) => w.id),
    declaredWidth: m.width,
    declaredLength: m.length,
  };
}

function buildModuleSpec(
  s: Settings,
  sheathing: SheathingSpec,
  platform: number,
  storeyHeight: number,
): BuildingSpec {
  const perStorey = stackedModules(s);
  const storeys: StoreySpec[] = [];
  const units: ModuleUnit[] = [];
  const roofByUnit: Record<string, RoofSpec> = {};

  perStorey.forEach((mods, i) => {
    const walls = mods.flatMap((m) =>
      moduleToWalls(m, mods, {
        sheathing,
        shearOnSharedFaces: s.shearOnSharedFaces,
      }),
    );
    for (const m of mods) units.push(toUnit(m, walls));

    const floorSpecByUnit: Record<string, FloorSpec> = {};
    for (const m of mods) floorSpecByUnit[m.id] = moduleFloorSpec(m);

    // 최상층 모듈만 지붕을 얹는다
    if (i === perStorey.length - 1) {
      for (const m of mods) roofByUnit[m.id] = moduleRoofSpec(m);
    }

    storeys.push({
      index: i,
      name: `${i + 1}층`,
      elevation: platform + i * storeyHeight,
      wallHeight: s.wallHeight,
      walls,
      floor: mods[0] ? moduleFloorSpec(mods[0]) : defaultFloorSpec(),
      floorByUnit: true,
      floorSpecByUnit,
    });
  });

  return {
    name: `경량목구조 모듈러 ${s.storeyCount}층 · 모듈 ${s.modules.length}개`,
    storeys,
    roof: {
      kind: s.roofKind,
      pitch: s.pitch,
      rafterSection: s.rafterSection,
      rafterSpacing: s.rafterSpacing,
      overhang: s.overhang,
      ridgeDirection: s.ridgeDirection,
      sheathingThickness: 11,
    },
    ...(s.roofPerModule ? { roofByUnit } : {}),
    material: { species: s.species, grade: s.grade },
    junctions: { corner: s.corner, tee: s.tee },
    loads: s.loads,
    modular: {
      enabled: true,
      units,
      splitX: [],
      splitY: [],
      transport: {
        maxWidth: s.maxTransportWidth,
        maxLength: s.maxTransportLength,
        maxHeight: s.maxTransportHeight,
        maxWeight: s.maxTransportWeightKN * 1000,
      },
      joinMethod: s.joinMethod,
      joinSpacing: s.joinSpacing,
      doubleWallAtBoundary: true,
    },
  };
}
