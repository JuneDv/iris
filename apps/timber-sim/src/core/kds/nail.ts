/**
 * 못접합부 검토
 *
 * ⚠ 못 1본의 기준설계강도는 KDS 41 50 30 의 항복이론식(항복모드별)으로 산정해야 한다.
 *   이 모듈은 직경별 자리표시값 표를 쓰므로, 설계근거로 쓰기 전에 교체해야 한다.
 */

import { NAILS, type NailSpec } from './code-data';
import { cite } from '../provenance';

export function nailSpec(id: string): NailSpec | undefined {
  return NAILS.specs.value.find((n) => n.id === id || n.ks === id);
}

export interface NailIssue {
  ok: boolean;
  message: string;
  required: number;
  provided: number;
  unit: string;
}

export interface NailCheckInput {
  nailId: string;
  /** 하중방향 못 간 간격 mm */
  spacingInRow?: number;
  /** 열 간 간격 mm */
  rowSpacing?: number;
  /** 끝면거리 mm */
  endDistance?: number;
  /** 측면거리 mm */
  edgeDistance?: number;
  /** 주부재 관통깊이 mm */
  penetration?: number;
}

/** 못접합 최소 간격·거리·관통깊이를 못직경 배수 기준으로 검토한다 */
export function checkNailGeometry(input: NailCheckInput): {
  issues: NailIssue[];
  citations: string[];
} {
  const spec = nailSpec(input.nailId);
  const issues: NailIssue[] = [];
  if (!spec) {
    return {
      issues: [
        {
          ok: false,
          message: `알 수 없는 못 규격: ${input.nailId}`,
          required: 0,
          provided: 0,
          unit: '-',
        },
      ],
      citations: [],
    };
  }
  const D = spec.diameter;

  const rule = (
    label: string,
    multiple: number,
    provided: number | undefined,
  ): void => {
    if (provided === undefined) return;
    const required = multiple * D;
    issues.push({
      ok: provided >= required - 1e-6,
      message:
        `${label}: 필요 ${required.toFixed(1)}mm (${multiple}D, D=${D}mm) / ` +
        `적용 ${provided.toFixed(1)}mm`,
      required,
      provided,
      unit: 'mm',
    });
  };

  rule('하중방향 못 간 간격', NAILS.minSpacingInRow.value, input.spacingInRow);
  rule('열 간 간격', NAILS.minRowSpacing.value, input.rowSpacing);
  rule('끝면거리', NAILS.minEndDistance.value, input.endDistance);
  rule('측면거리', NAILS.minEdgeDistance.value, input.edgeDistance);
  rule('주부재 관통깊이', NAILS.minPenetration.value, input.penetration);

  return {
    issues,
    citations: [
      cite(NAILS.minSpacingInRow),
      cite(NAILS.minEndDistance),
      cite(NAILS.minPenetration),
    ],
  };
}

/** 못 1본의 측면하중 기준설계강도 N */
export function nailLateralCapacity(nailId: string): number {
  const spec = nailSpec(nailId);
  if (!spec) return 0;
  const table = NAILS.lateralCapacityByDiameter.value;
  const hit = table.find((r) => Math.abs(r.diameter - spec.diameter) < 0.05);
  return hit?.Z ?? 0;
}

/** 못 n본 접합부의 설계강도 N */
export function nailGroupCapacity(nailId: string, count: number): number {
  return nailLateralCapacity(nailId) * count;
}

/**
 * 간격 s 로 못박기한 접합부의 단위길이 설계강도 N/mm
 * (깔도리-바닥, 코너 스터드 결합 등 선형 접합부)
 */
export function nailLineCapacity(nailId: string, spacingMm: number, rows = 1): number {
  if (spacingMm <= 0) return 0;
  return (nailLateralCapacity(nailId) * rows) / spacingMm;
}
