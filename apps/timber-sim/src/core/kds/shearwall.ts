/**
 * 전단벽 공칭전단강도 산정
 *
 * KDS 41 90 05 의 산정 체계를 따른다.
 *   공칭전단강도 = 기본전단강도 × 목질판재계수 × 못간격계수 × 판재중깃보강계수
 *                  + 골조전단강도
 *
 * 적용 조건
 *   · 전단벽체 경계가 모두 목골조/세부목골조이고 개구부가 없어야 한다
 *   · 전단벽체에는 구조용 목질판재를 사용해야 한다
 *   · 목질판재계수·못간격계수·판재중깃보강계수는 건물 전체에 동일한 값을 쓴다
 */

import { SHEAR_WALL } from './code-data';
import { cite } from '../provenance';
import type { SheathingSpec, WallSpec } from '../model/types';
import { wallLength } from '../model/geometry';

export interface ShearCapacity {
  /** 단위길이 공칭전단강도 N/mm (= kN/m) */
  nominalPerLength: number;
  base: number;
  frame: number;
  fSheathing: number;
  fNail: number;
  fBlocking: number;
  citations: string[];
  warnings: string[];
}

/** 가장자리 못간격에 대응하는 못간격계수 (보수적으로 더 느슨한 쪽 표값 사용) */
export function nailSpacingFactor(edgeSpacing: number): {
  factor: number;
  warning?: string;
} {
  const table = [...SHEAR_WALL.nailSpacingFactor.value].sort(
    (a, b) => b.edgeSpacing - a.edgeSpacing,
  );
  const loosest = table[0]!;
  if (edgeSpacing > loosest.edgeSpacing) {
    return {
      factor: (loosest.factor * loosest.edgeSpacing) / edgeSpacing,
      warning:
        `가장자리 못간격 ${edgeSpacing}mm 가 기준표 최대값 ${loosest.edgeSpacing}mm 보다 ` +
        `넓다. 표 범위를 벗어났으므로 간격 비례로 저감했으나, 기준상 허용되지 않을 수 있다.`,
    };
  }
  // 실제 간격 이상인 표값 중 가장 작은 것 (= 가장 보수적)
  const candidates = table.filter((r) => r.edgeSpacing >= edgeSpacing);
  const chosen = candidates[candidates.length - 1]!;
  const warning =
    chosen.edgeSpacing !== edgeSpacing
      ? `가장자리 못간격 ${edgeSpacing}mm 는 기준표에 없으므로 ` +
        `${chosen.edgeSpacing}mm 표값(계수 ${chosen.factor})을 보수적으로 적용했다.`
      : undefined;
  return { factor: chosen.factor, ...(warning ? { warning } : {}) };
}

export function shearWallCapacity(sh: SheathingSpec): ShearCapacity {
  const warnings: string[] = [];

  const base = SHEAR_WALL.baseShearStrength.value;
  const frame = SHEAR_WALL.frameShearStrength.value;

  const fSheathing =
    sh.sides === 'BOTH'
      ? SHEAR_WALL.sheathingFactor.bothSides.value
      : SHEAR_WALL.sheathingFactor.oneSide.value;

  const ns = nailSpacingFactor(sh.edgeNailSpacing);
  if (ns.warning) warnings.push(ns.warning);

  const fBlocking = sh.blocked
    ? SHEAR_WALL.blockingFactor.blocked.value
    : SHEAR_WALL.blockingFactor.unblocked.value;

  const minT = SHEAR_WALL.minSheathingThickness.value;
  if (sh.thickness < minT) {
    warnings.push(
      `구조용 목질판재 두께 ${sh.thickness}mm 가 최소 두께 ${minT}mm 미달이다. ` +
        `전단벽 덮개로 쓸 수 없다.`,
    );
  }

  const expectedNail = SHEAR_WALL.sheathingNail.value;
  if (sh.nail !== expectedNail) {
    warnings.push(
      `전단벽 덮개 못이 ${sh.nail} 로 지정되었다. 기준이 규정하는 ${expectedNail} 과 ` +
        `다르므로 기본전단강도 표 적용 가능성을 확인해야 한다.`,
    );
  }

  if (sh.fieldNailSpacing > SHEAR_WALL.fieldNailSpacing.value) {
    warnings.push(
      `판재 내부 못간격 ${sh.fieldNailSpacing}mm 가 기준값 ` +
        `${SHEAR_WALL.fieldNailSpacing.value}mm 이하 조건을 만족하지 않는다.`,
    );
  }

  return {
    nominalPerLength: base * fSheathing * ns.factor * fBlocking + frame,
    base,
    frame,
    fSheathing,
    fNail: ns.factor,
    fBlocking,
    citations: [
      cite(SHEAR_WALL.formula),
      cite(SHEAR_WALL.baseShearStrength),
      cite(SHEAR_WALL.nailSpacingFactor),
    ],
    warnings,
  };
}

/** 전단벽으로 유효하게 산정할 수 있는 벽 길이 */
export function effectiveShearLength(w: WallSpec, wallHeight: number): {
  length: number;
  reasons: string[];
} {
  const reasons: string[] = [];
  const L = wallLength(w);

  if (!w.isShearWall) return { length: 0, reasons: ['전단벽으로 지정되지 않음'] };
  if (!w.sheathing) {
    return {
      length: 0,
      reasons: ['구조용 목질판재 덮개가 없어 전단벽으로 산정할 수 없다'],
    };
  }

  // 개구부가 있으면 간이설계법 적용 대상이 아니다 → 개구부 사이 구간(pier)으로 분할
  const segments: number[] = [];
  if (w.openings.length === 0) {
    segments.push(L);
  } else {
    reasons.push(
      '개구부가 있어 간이설계법을 벽 전체에 적용할 수 없다. ' +
        '개구부 사이 구간(전단벽 pier)으로 분할해 산정했다.',
    );
    const sorted = [...w.openings].sort((a, b) => a.offset - b.offset);
    let cursor = 0;
    for (const o of sorted) {
      segments.push(o.offset - cursor);
      cursor = o.offset + o.width;
    }
    segments.push(L - cursor);
  }

  const minLen = SHEAR_WALL.minLength.value;
  const maxAr = SHEAR_WALL.maxAspectRatio.value;

  let total = 0;
  for (const seg of segments) {
    if (seg < minLen) {
      if (seg > 1) {
        reasons.push(
          `구간 길이 ${Math.round(seg)}mm 가 전단벽 최소길이 ${minLen}mm 미달이라 제외했다.`,
        );
      }
      continue;
    }
    const ar = wallHeight / seg;
    if (ar > maxAr) {
      reasons.push(
        `구간 길이 ${Math.round(seg)}mm 의 형상비(높이/길이) ${ar.toFixed(
          2,
        )} 가 상한 ${maxAr} 초과라 제외했다.`,
      );
      continue;
    }
    total += seg;
  }

  return { length: total, reasons };
}
