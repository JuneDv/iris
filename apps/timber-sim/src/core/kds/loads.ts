/**
 * 하중 산정 — 예비검토(screening) 수준
 *
 * ⚠ 이 모듈은 기준에 적합한 정식 하중산정이 아니다.
 *   KDS 41 12 00(설계하중), KDS 41 17 00(내진설계)의 지형계수·노풍도계수·
 *   가스트영향계수·응답수정계수 등을 생략한 개략식이다.
 *   전단벽 소요량의 자리수를 가늠하는 용도이며, 실무에서는 정식 하중산정으로 교체해야 한다.
 */

import { sourced, type Sourced } from '../provenance';
import type { BuildingSpec, LoadSpec } from '../model/types';
import { planBounds } from '../model/plan';

const C_LOAD = 'KDS 41 12 00';
const C_SEIS = 'KDS 41 17 00';

const NOTE =
  '예비검토용 개략식이다. 기준의 각종 계수를 생략했으므로 정식 하중산정으로 교체해야 한다.';

/** 지진력 계수 Cs 산정용 응답수정계수 R — 경량목조 전단벽 */
export const SEISMIC_R: Sourced<number> = sourced(6.5, C_SEIS, 'practice-default', { clause: '응답수정계수', note: '경량목조 전단벽 시스템의 응답수정계수 자리표시값. ' + NOTE,
});

/** 지반종류별 증폭계수 (개략) */
export const SITE_AMPLIFICATION: Sourced<Record<string, number>> = sourced({ S1: 1.0, S2: 1.2, S3: 1.5, S4: 1.8, S5: 2.0 }, C_SEIS, 'practice-default', { clause: '지반증폭계수', note: NOTE },
);

/** 공기밀도 기반 속도압 계수 — q = 0.613 V^2 (N/m^2, V in m/s) */
export const VELOCITY_PRESSURE_COEFF: Sourced<number> = sourced(0.613, C_LOAD, 'practice-default', { clause: '속도압', note: '표준상태 공기밀도 기준 상수. 지형·노풍도·가스트 계수 미반영. ' + NOTE },
);

/** 풍력계수 (개략) */
export const WIND_FORCE_COEFF: Sourced<number> = sourced(1.3, C_LOAD, 'practice-default', { clause: '풍력계수', note: NOTE },
);

/** 벽체 단위면적 자중 kN/m^2 (덮개·마감 포함 개략) */
export const WALL_SELF_WEIGHT: Sourced<number> = sourced(0.5, C_LOAD, 'practice-default', { clause: '고정하중', note: NOTE },
);

export interface StoreyLoad {
  index: number;
  name: string;
  /** 바닥면적 m^2 */
  area: number;
  /** 층 지진중량 kN */
  seismicWeight: number;
  /** 층 중심 높이 m (기초 상단 기준) */
  height: number;
  /** X 방향 수평력(층전단) kN — 지진 */
  seismicShearX: number;
  seismicShearY: number;
  /** X 방향 수평력 kN — 풍 */
  windShearX: number;
  windShearY: number;
  /** 설계 수평력 kN = max(지진, 풍) */
  designShearX: number;
  designShearY: number;
}

export interface LoadResult {
  storeys: StoreyLoad[];
  /** 전체 지진중량 kN */
  totalSeismicWeight: number;
  /** 지진 밑면전단력 kN */
  baseShear: number;
  /** 지진력계수 Cs */
  cs: number;
  /** 속도압 kN/m^2 */
  velocityPressure: number;
  citations: string[];
  notes: string[];
}

export function computeLoads(spec: BuildingSpec): LoadResult {
  const L: LoadSpec = spec.loads;
  const ordered = [...spec.storeys].sort((a, b) => a.index - b.index);

  const amp = SITE_AMPLIFICATION.value[L.siteClass] ?? 1.5;
  // Cs = (2/3) · S · 2.5 · amp · Ie / R  (개략)
  const cs = ((2 / 3) * L.seismicS * 2.5 * amp * L.importanceFactor) / SEISMIC_R.value;

  // 속도압 kN/m^2
  const q = (VELOCITY_PRESSURE_COEFF.value * L.basicWindSpeed ** 2) / 1000;

  // 층별 중량
  const raw = ordered.map((st) => {
    const b = planBounds(st.walls);
    const areaM2 = ((b.maxX - b.minX) / 1000) * ((b.maxY - b.minY) / 1000);
    const wallLenM =
      st.walls.reduce(
        (s, w) => s + Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y),
        0,
      ) / 1000;
    const wallWeight = wallLenM * (st.wallHeight / 1000) * WALL_SELF_WEIGHT.value;
    const isTop = st.index === ordered[ordered.length - 1]!.index;
    const slabWeight =
      areaM2 * (L.floorDead + (isTop ? L.roofDead : 0)) +
      areaM2 * L.floorLive * 0.25; // 활하중 일부 참여 (개략)
    return {
      st,
      areaM2,
      bounds: b,
      weight: wallWeight + slabWeight,
      height: (st.elevation + st.wallHeight / 2) / 1000,
    };
  });

  const totalW = raw.reduce((s, r) => s + r.weight, 0);
  const baseShear = cs * totalW;
  const sumWh = raw.reduce((s, r) => s + r.weight * r.height, 0) || 1;

  const storeys: StoreyLoad[] = raw.map((r, i) => {
    // 층전단 = 해당 층 이상의 층력 합
    const above = raw.slice(i);
    const seismicShear =
      above.reduce((s, x) => s + (baseShear * x.weight * x.height) / sumWh, 0);

    const widthXm = (r.bounds.maxX - r.bounds.minX) / 1000;
    const widthYm = (r.bounds.maxY - r.bounds.minY) / 1000;
    // 해당 층 이상의 수풍면 높이
    const hAboveM = above.reduce((s, x) => s + x.st.wallHeight / 1000, 0);
    // X 방향 수평력은 Y 면(길이 widthYm)에... 풍은 벽면에 작용
    const windX = q * WIND_FORCE_COEFF.value * widthYm * hAboveM;
    const windY = q * WIND_FORCE_COEFF.value * widthXm * hAboveM;

    return {
      index: r.st.index,
      name: r.st.name,
      area: r.areaM2,
      seismicWeight: r.weight,
      height: r.height,
      seismicShearX: seismicShear,
      seismicShearY: seismicShear,
      windShearX: windX,
      windShearY: windY,
      designShearX: Math.max(seismicShear, windX),
      designShearY: Math.max(seismicShear, windY),
    };
  });

  return {
    storeys,
    totalSeismicWeight: totalW,
    baseShear,
    cs,
    velocityPressure: q,
    citations: [C_LOAD, C_SEIS],
    notes: [NOTE],
  };
}
