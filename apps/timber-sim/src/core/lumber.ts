/**
 * 구조용 제재목 규격 및 재료 상수
 *
 * 치수는 KS F 3020(침엽수 구조용 제재목)의 건조 대패재(dressed) 실치수 기준 mm.
 * 호칭치수(2x4 등)는 북미 관행 표기이며 실치수와 다르다.
 *
 * ⚠ referenceDesignValues(기준허용응력)는 이 세션에서 KDS/KS 원문을 열람할 수 없어
 *   원문 대조를 하지 못했다. verification='practice-default' 로 표시해 두었으며,
 *   실무 적용 전 KDS 41 50 10 및 KS F 3020 의 수종·등급별 기준허용응력으로 교체해야 한다.
 *   교체 지점은 이 파일의 SPECIES_DESIGN_VALUES 한 곳이다.
 */

import { type Sourced, sourced } from './provenance';

// ─────────────────────────────────────────────────────────────
// 단면 규격
// ─────────────────────────────────────────────────────────────

export type SectionId =
  | '1x4'
  | '2x3'
  | '2x4'
  | '2x6'
  | '2x8'
  | '2x10'
  | '2x12'
  | '4x4'
  | '4x6'
  | '6x6';

export interface LumberSection {
  id: SectionId;
  /** 호칭 표기 */
  nominal: string;
  /** 실치수 두께 (약재 방향, mm) */
  b: number;
  /** 실치수 폭 (강축 방향, mm) */
  d: number;
}

export const SECTIONS: Record<SectionId, LumberSection> = {
  '1x4': { id: '1x4', nominal: '1×4', b: 19, d: 89 },
  '2x3': { id: '2x3', nominal: '2×3', b: 38, d: 64 },
  '2x4': { id: '2x4', nominal: '2×4', b: 38, d: 89 },
  '2x6': { id: '2x6', nominal: '2×6', b: 38, d: 140 },
  '2x8': { id: '2x8', nominal: '2×8', b: 38, d: 184 },
  '2x10': { id: '2x10', nominal: '2×10', b: 38, d: 235 },
  '2x12': { id: '2x12', nominal: '2×12', b: 38, d: 286 },
  '4x4': { id: '4x4', nominal: '4×4', b: 89, d: 89 },
  '4x6': { id: '4x6', nominal: '4×6', b: 89, d: 140 },
  '6x6': { id: '6x6', nominal: '6×6', b: 140, d: 140 },
};

export function section(id: SectionId): LumberSection {
  const s = SECTIONS[id];
  if (!s) throw new Error(`알 수 없는 단면 규격: ${id}`);
  return s;
}

/** 단면적 mm^2 */
export function area(id: SectionId): number {
  const s = section(id);
  return s.b * s.d;
}

/** 강축 단면계수 mm^3 (d 방향으로 휨) */
export function sectionModulusStrong(id: SectionId): number {
  const s = section(id);
  return (s.b * s.d * s.d) / 6;
}

/** 강축 단면2차모멘트 mm^4 */
export function momentOfInertiaStrong(id: SectionId): number {
  const s = section(id);
  return (s.b * s.d ** 3) / 12;
}

/** 약축 단면2차모멘트 mm^4 (스터드 좌굴 검토용) */
export function momentOfInertiaWeak(id: SectionId): number {
  const s = section(id);
  return (s.d * s.b ** 3) / 12;
}

/** 단위길이 중량 N/mm (수종 기건비중 기준) */
export function weightPerLength(id: SectionId, densityKgM3: number): number {
  const aM2 = area(id) / 1e6;
  const kgPerM = aM2 * densityKgM3;
  return (kgPerM * 9.81) / 1000; // N/mm
}

// ─────────────────────────────────────────────────────────────
// 유통 길이 (정척)
// ─────────────────────────────────────────────────────────────

/** 국내 유통 정척 길이 mm. BOM 산출 시 이 중에서 고른다. */
export const STOCK_LENGTHS_MM: readonly number[] = [
  2440, 2745, 3050, 3660, 4270, 4880, 6100,
];

/** 요구길이를 덮는 가장 짧은 정척. 최장재보다 길면 null(이어붙이기 필요). */
export function pickStockLength(requiredMm: number): number | null {
  for (const L of STOCK_LENGTHS_MM) {
    if (L >= requiredMm) return L;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────
// 수종 · 등급
// ─────────────────────────────────────────────────────────────

export type SpeciesGroup =
  | 'SPF' // 가문비-소나무-전나무류 (북미)
  | 'HEM_FIR' // 헴-퍼
  | 'DF_LARCH' // 더글라스퍼-라치
  | 'KOR_LARCH' // 국산 낙엽송
  | 'KOR_PINE'; // 국산 소나무

export type Grade = 'No1' | 'No2' | 'No3' | 'STUD';

export interface DesignValues {
  /** 휨 기준허용응력 MPa */
  Fb: number;
  /** 인장 (섬유방향) MPa */
  Ft: number;
  /** 전단 MPa */
  Fv: number;
  /** 압축 (섬유방향) MPa */
  Fc: number;
  /** 압축 (섬유직각방향) MPa */
  FcPerp: number;
  /** 탄성계수 MPa */
  E: number;
  /** 기건 밀도 kg/m^3 (자중 산정용) */
  density: number;
}

export interface SpeciesInfo {
  id: SpeciesGroup;
  nameKo: string;
  grades: Partial<Record<Grade, Sourced<DesignValues>>>;
}

const PLACEHOLDER_NOTE =
  'KDS/KS 원문을 열람하지 못해 대조하지 못한 자리표시값이다. ' +
  'KDS 41 50 10 및 KS F 3020 의 수종군·등급별 기준허용응력으로 반드시 교체할 것. ' +
  '교체 전에는 부재 응력검토 결과를 설계근거로 쓸 수 없다.';

function pd(dv: DesignValues): Sourced<DesignValues> {
  return sourced(dv, 'KDS 41 50 10 / KS F 3020', 'practice-default', {
    clause: '수종군별 기준허용응력표',
    note: PLACEHOLDER_NOTE,
  });
}

export const SPECIES_DESIGN_VALUES: Record<SpeciesGroup, SpeciesInfo> = {
  SPF: {
    id: 'SPF',
    nameKo: '가문비-소나무-전나무류(SPF)',
    grades: {
      No1: pd({ Fb: 8.3, Ft: 5.0, Fv: 0.9, Fc: 9.3, FcPerp: 2.6, E: 9800, density: 450 }),
      No2: pd({ Fb: 7.0, Ft: 4.0, Fv: 0.9, Fc: 7.6, FcPerp: 2.6, E: 9500, density: 450 }),
      No3: pd({ Fb: 4.0, Ft: 2.3, Fv: 0.9, Fc: 4.4, FcPerp: 2.6, E: 8300, density: 450 }),
      STUD: pd({ Fb: 5.5, Ft: 3.2, Fv: 0.9, Fc: 5.9, FcPerp: 2.6, E: 8600, density: 450 }),
    },
  },
  HEM_FIR: {
    id: 'HEM_FIR',
    nameKo: '헴-퍼(Hem-Fir)',
    grades: {
      No1: pd({ Fb: 9.7, Ft: 5.9, Fv: 0.9, Fc: 10.7, FcPerp: 2.9, E: 11000, density: 460 }),
      No2: pd({ Fb: 8.3, Ft: 5.0, Fv: 0.9, Fc: 9.3, FcPerp: 2.9, E: 9700, density: 460 }),
      STUD: pd({ Fb: 6.2, Ft: 3.6, Fv: 0.9, Fc: 6.6, FcPerp: 2.9, E: 9000, density: 460 }),
    },
  },
  DF_LARCH: {
    id: 'DF_LARCH',
    nameKo: '더글라스퍼-라치(Douglas Fir-Larch)',
    grades: {
      No1: pd({ Fb: 11.0, Ft: 6.9, Fv: 1.2, Fc: 11.7, FcPerp: 4.3, E: 12400, density: 530 }),
      No2: pd({ Fb: 9.3, Ft: 5.5, Fv: 1.2, Fc: 10.3, FcPerp: 4.3, E: 11000, density: 530 }),
      STUD: pd({ Fb: 6.9, Ft: 4.0, Fv: 1.2, Fc: 7.2, FcPerp: 4.3, E: 10300, density: 530 }),
    },
  },
  KOR_LARCH: {
    id: 'KOR_LARCH',
    nameKo: '국산 낙엽송',
    grades: {
      No1: pd({ Fb: 10.0, Ft: 6.0, Fv: 1.1, Fc: 10.5, FcPerp: 3.8, E: 11000, density: 550 }),
      No2: pd({ Fb: 8.5, Ft: 5.0, Fv: 1.1, Fc: 9.0, FcPerp: 3.8, E: 10000, density: 550 }),
    },
  },
  KOR_PINE: {
    id: 'KOR_PINE',
    nameKo: '국산 소나무',
    grades: {
      No1: pd({ Fb: 8.5, Ft: 5.0, Fv: 1.0, Fc: 9.0, FcPerp: 3.2, E: 10000, density: 500 }),
      No2: pd({ Fb: 7.2, Ft: 4.2, Fv: 1.0, Fc: 7.8, FcPerp: 3.2, E: 9200, density: 500 }),
    },
  },
};

export function designValues(sp: SpeciesGroup, g: Grade): Sourced<DesignValues> {
  const info = SPECIES_DESIGN_VALUES[sp];
  const dv = info.grades[g];
  if (!dv) {
    throw new Error(`${info.nameKo} 수종에 ${g} 등급 허용응력이 정의되어 있지 않다.`);
  }
  return dv;
}
