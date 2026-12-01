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

export interface Settings {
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

export const DEFAULT_SETTINGS: Settings = {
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
  joistSection: '2x10',
  joistSpacing: 406,
  joistDirection: 'X',
  roofKind: 'GABLE',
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
      floor: {
        joistSection: s.joistSection,
        joistSpacing: s.joistSpacing,
        direction: s.joistDirection,
        sheathingThickness: 18,
      },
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
