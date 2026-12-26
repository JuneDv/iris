/**
 * 단위 규약 (Unit conventions)
 *
 * 이 프로젝트의 모든 내부 계산은 아래 단위로 통일한다.
 * UI 표시 단계에서만 변환한다.
 *
 *   길이   mm
 *   면적   mm^2
 *   힘     N
 *   선하중 N/mm  (= kN/m)
 *   응력   MPa   (= N/mm^2)
 *   면하중 N/mm^2 → 실무 표기는 kN/m^2 이므로 변환 헬퍼 제공
 *   각도   deg (내부 삼각함수 호출 시에만 rad 변환)
 */

export const MM = 1;
export const CM = 10;
export const M = 1000;

export const N = 1;
export const KN = 1000;

/** kN/m^2 (실무 표기) → N/mm^2 (내부) */
export function kNPerM2(v: number): number {
  return v / 1000;
}

/** N/mm^2 (내부) → kN/m^2 (표시) */
export function toKNPerM2(v: number): number {
  return v * 1000;
}

/** kN/m (실무 표기) → N/mm (내부) */
export function kNPerM(v: number): number {
  return v;
}

/** N/mm (내부) → kN/m (표시) */
export function toKNPerM(v: number): number {
  return v;
}

/** N → kN */
export function toKN(v: number): number {
  return v / 1000;
}

export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

/** 인치 → mm (제재목 호칭치수 대조용) */
export const INCH = 25.4;

export function round(v: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}
