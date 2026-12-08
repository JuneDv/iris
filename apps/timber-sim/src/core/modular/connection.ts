/**
 * 유닛 간 접합 및 운송 제약 검토
 *
 * 모듈러에서 경량목구조 전단벽 체계가 성립하려면
 *   (1) 유닛 경계를 가로질러 다이어프램 전단력이 전달되어야 하고,
 *   (2) 유닛 상·하부가 인장·전단 철물로 연속되어야 한다.
 *
 * ⚠ 철물 1개의 설계강도는 제조사 인증값 또는 KDS 41 50 30 에 따라 산정해야 한다.
 *   아래 값은 자리표시값이다.
 */

import { sourced, cite, type Sourced } from '../provenance';
import type {
  BuildingSpec,
  Member,
  ModularSpec,
  ModuleJoinMethod,
  ModuleUnit,
  Pt,
} from '../model/types';
import type { CheckResult } from '../kds/checks';
import { SECTIONS, SPECIES_DESIGN_VALUES } from '../lumber';
import { TOL } from '../model/geometry';
import { computeLoads } from '../kds/loads';

const C_JOINT = 'KDS 41 50 30';

/** 유닛 간 접합철물 1개의 설계전단강도 N */
export const CONNECTOR_SHEAR: Sourced<Record<ModuleJoinMethod, number>> = sourced(
  { BOLTED_PLATE: 12000, STRAP: 7000, SCREW: 3500 },
  C_JOINT,
  'practice-default',
  {
    clause: '접합철물 설계강도',
    note:
      '유닛 간 접합철물 1개의 설계전단강도 자리표시값. ' +
      '실제로는 철물 제조사 인증값 또는 KDS 41 50 30 의 볼트·나사 접합부 ' +
      '설계강도식으로 산정해야 한다.',
  },
);

export const JOIN_METHOD_LABEL: Record<ModuleJoinMethod, string> = {
  BOLTED_PLATE: '볼트 체결판',
  STRAP: '인장 스트랩',
  SCREW: '구조용 목재나사',
};

export interface UnitBoundary {
  id: string;
  storey: number;
  unitA: string;
  unitB: string;
  /** 경계선 양 끝점 */
  from: Pt;
  to: Pt;
  /** 경계선이 뻗은 방향 */
  axis: 'X' | 'Y';
  length: number;
}

/** 같은 층에서 인접한 유닛 쌍의 경계선을 찾는다 */
export function findUnitBoundaries(units: ModuleUnit[]): UnitBoundary[] {
  const out: UnitBoundary[] = [];
  let seq = 0;
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const a = units[i]!;
      const b = units[j]!;
      if (a.storey !== b.storey) continue;

      // X 방향으로 인접 (경계선은 Y 방향으로 뻗음)
      if (Math.abs(a.maxX - b.minX) < TOL || Math.abs(b.maxX - a.minX) < TOL) {
        const x = Math.abs(a.maxX - b.minX) < TOL ? a.maxX : b.maxX;
        const lo = Math.max(a.minY, b.minY);
        const hi = Math.min(a.maxY, b.maxY);
        if (hi - lo > TOL) {
          out.push({
            id: `B${a.storey + 1}-${++seq}`,
            storey: a.storey,
            unitA: a.id,
            unitB: b.id,
            from: { x, y: lo },
            to: { x, y: hi },
            axis: 'Y',
            length: hi - lo,
          });
        }
      }

      // Y 방향으로 인접 (경계선은 X 방향)
      if (Math.abs(a.maxY - b.minY) < TOL || Math.abs(b.maxY - a.minY) < TOL) {
        const y = Math.abs(a.maxY - b.minY) < TOL ? a.maxY : b.maxY;
        const lo = Math.max(a.minX, b.minX);
        const hi = Math.min(a.maxX, b.maxX);
        if (hi - lo > TOL) {
          out.push({
            id: `B${a.storey + 1}-${++seq}`,
            storey: a.storey,
            unitA: a.id,
            unitB: b.id,
            from: { x: lo, y },
            to: { x: hi, y },
            axis: 'X',
            length: hi - lo,
          });
        }
      }
    }
  }
  return out;
}

export interface UnitConnection {
  boundaryId: string;
  storey: number;
  unitA: string;
  unitB: string;
  method: ModuleJoinMethod;
  spacing: number;
  count: number;
  /** 전달해야 할 전단력 N (상한 개략) */
  demandN: number;
  /** 접합부 설계강도 N */
  capacityN: number;
  ratio: number;
}

/**
 * 유닛 경계의 접합철물 수량과 전단 전달 여부를 산정한다.
 *
 * 소요전단력은 상한 개략값이다: 경계 한쪽 유닛들이 받는 관성력 전부가
 * 경계를 가로질러 전달된다고 가정한다(실제 다이어프램 해석보다 보수적).
 */
export function designUnitConnections(
  spec: BuildingSpec,
  units: ModuleUnit[],
  boundaries: UnitBoundary[],
  mod: ModularSpec,
): UnitConnection[] {
  const loads = computeLoads(spec);
  const perStorey = new Map(loads.storeys.map((s) => [s.index, s]));
  const unitArea = (u: ModuleUnit): number =>
    ((u.maxX - u.minX) / 1000) * ((u.maxY - u.minY) / 1000);

  return boundaries.map((bd) => {
    const sl = perStorey.get(bd.storey);
    const sameStorey = units.filter((u) => u.storey === bd.storey);
    const totalArea = sameStorey.reduce((s, u) => s + unitArea(u), 0) || 1;
    const a = sameStorey.find((u) => u.id === bd.unitA);
    const share = a ? unitArea(a) / totalArea : 0.5;

    // 경계선 방향과 평행한 수평력이 경계를 가로질러 전달된다
    const shearKN =
      bd.axis === 'Y' ? (sl?.designShearY ?? 0) : (sl?.designShearX ?? 0);
    const demandN = shearKN * 1000 * share;

    const count = Math.max(2, Math.ceil(bd.length / mod.joinSpacing) + 1);
    const per = CONNECTOR_SHEAR.value[mod.joinMethod];
    const capacityN = count * per;

    return {
      boundaryId: bd.id,
      storey: bd.storey,
      unitA: bd.unitA,
      unitB: bd.unitB,
      method: mod.joinMethod,
      spacing: mod.joinSpacing,
      count,
      demandN,
      capacityN,
      ratio: capacityN > 0 ? demandN / capacityN : Infinity,
    };
  });
}

/** 유닛 간 접합 검토 결과를 CheckResult 로 변환 */
export function unitConnectionChecks(conns: UnitConnection[]): CheckResult[] {
  return conns.map((c) => ({
    id: `modular.join.${c.boundaryId}`,
    category: '접합부' as const,
    title: `유닛 접합 ${c.unitA} ↔ ${c.unitB}`,
    status: c.ratio <= 1 ? ('OK' as const) : ('NG' as const),
    message:
      `${JOIN_METHOD_LABEL[c.method]} ${c.count}개 @${c.spacing}mm → ` +
      `설계강도 ${(c.capacityN / 1000).toFixed(1)} kN / ` +
      `소요전단력 ${(c.demandN / 1000).toFixed(1)} kN. ` +
      `⚠ 소요값은 경계 한쪽의 관성력 전부가 전달된다고 본 상한 개략값이며, ` +
      `철물 설계강도는 자리표시값이므로 제조사 인증값으로 교체해야 한다.`,
    demand: c.demandN / 1000,
    capacity: c.capacityN / 1000,
    ratio: c.ratio,
    unit: 'kN',
    storey: c.storey,
    citations: [cite(CONNECTOR_SHEAR)],
  }));
}

// ─────────────────────────────────────────────────────────────
// 운송 제약
// ─────────────────────────────────────────────────────────────

export interface UnitTransport {
  unitId: string;
  storey: number;
  widthMm: number;
  lengthMm: number;
  heightMm: number;
  weightN: number;
  violations: string[];
}

export function checkTransport(
  spec: BuildingSpec,
  units: ModuleUnit[],
  members: Member[],
): { results: UnitTransport[]; checks: CheckResult[] } {
  const mod = spec.modular;
  const results: UnitTransport[] = [];
  const checks: CheckResult[] = [];
  if (!mod || !mod.enabled) return { results, checks };

  const density =
    SPECIES_DESIGN_VALUES[spec.material.species].grades[spec.material.grade]?.value
      .density ?? 450;

  const storeyOf = new Map(spec.storeys.map((s) => [s.index, s]));

  for (const u of units) {
    const st = storeyOf.get(u.storey);
    const dx = u.maxX - u.minX;
    const dy = u.maxY - u.minY;
    // 운송 시 폭은 짧은 변, 길이는 긴 변으로 둔다
    const widthMm = u.declaredWidth ?? Math.min(dx, dy);
    const lengthMm = u.declaredLength ?? Math.max(dx, dy);
    const heightMm = st ? st.wallHeight : 0;

    const own = members.filter((m) => m.unitId === u.id);
    const volumeM3 = own.reduce((s, m) => {
      const sec = SECTIONS[m.section]!;
      return s + (sec.b * sec.d * m.length) / 1e9;
    }, 0);
    // 골조 + 덮개·마감 개략 가산 50%
    const weightN = volumeM3 * density * 9.81 * 1.5;

    const violations: string[] = [];
    if (widthMm > mod.transport.maxWidth) {
      violations.push(
        `폭 ${Math.round(widthMm)}mm > 한계 ${mod.transport.maxWidth}mm`,
      );
    }
    if (lengthMm > mod.transport.maxLength) {
      violations.push(
        `길이 ${Math.round(lengthMm)}mm > 한계 ${mod.transport.maxLength}mm`,
      );
    }
    if (heightMm > mod.transport.maxHeight) {
      violations.push(
        `높이 ${Math.round(heightMm)}mm > 한계 ${mod.transport.maxHeight}mm`,
      );
    }
    if (weightN > mod.transport.maxWeight) {
      violations.push(
        `중량 ${(weightN / 1000).toFixed(1)}kN > 한계 ` +
          `${(mod.transport.maxWeight / 1000).toFixed(1)}kN`,
      );
    }

    results.push({
      unitId: u.id,
      storey: u.storey,
      widthMm,
      lengthMm,
      heightMm,
      weightN,
      violations,
    });

    checks.push({
      id: `modular.transport.${u.id}`,
      category: '적용범위',
      title: `유닛 ${u.id} 운송 제약`,
      status: violations.length === 0 ? 'OK' : 'NG',
      message:
        `${Math.round(widthMm)} × ${Math.round(lengthMm)} × ${Math.round(heightMm)}mm, ` +
        `골조중량 약 ${(weightN / 1000).toFixed(1)} kN` +
        (violations.length === 0
          ? ' — 운송 한계 이내'
          : ` — 위반: ${violations.join(', ')}`) +
        `. ⚠ 중량은 골조 체적에 마감 50%를 가산한 개략값이다.`,
      demand: weightN / 1000,
      capacity: mod.transport.maxWeight / 1000,
      ratio: weightN / mod.transport.maxWeight,
      unit: 'kN',
      storey: u.storey,
      citations: [],
    });
  }

  return { results, checks };
}


// ─────────────────────────────────────────────────────────────
// 유닛 연결성
// ─────────────────────────────────────────────────────────────

/**
 * 같은 층의 유닛들이 서로 맞닿아 하나로 이어지는지 확인한다.
 * 떨어진 덩어리가 둘 이상이면 구조적으로는 별개의 건물이므로,
 * 지붕·다이어프램을 하나로 산정할 수 없다.
 */
export function connectivityChecks(
  units: ModuleUnit[],
  boundaries: UnitBoundary[],
): CheckResult[] {
  const out: CheckResult[] = [];
  const storeys = [...new Set(units.map((u) => u.storey))].sort((a, b) => a - b);

  for (const st of storeys) {
    const here = units.filter((u) => u.storey === st);
    if (here.length <= 1) continue;

    const adj = new Map<string, string[]>(here.map((u) => [u.id, []]));
    for (const b of boundaries) {
      if (b.storey !== st) continue;
      adj.get(b.unitA)?.push(b.unitB);
      adj.get(b.unitB)?.push(b.unitA);
    }

    const seen = new Set<string>();
    const groups: string[][] = [];
    for (const u of here) {
      if (seen.has(u.id)) continue;
      const stack = [u.id];
      const group: string[] = [];
      seen.add(u.id);
      while (stack.length > 0) {
        const cur = stack.pop()!;
        group.push(cur);
        for (const n of adj.get(cur) ?? []) {
          if (!seen.has(n)) {
            seen.add(n);
            stack.push(n);
          }
        }
      }
      groups.push(group);
    }

    out.push({
      id: `modular.connectivity.${st}`,
      category: '적용범위',
      title: `${st + 1}층 모듈 연결성`,
      status: groups.length === 1 ? 'OK' : 'NG',
      message:
        groups.length === 1
          ? `유닛 ${here.length}개가 모두 맞닿아 하나로 이어진다.`
          : `유닛이 ${groups.length}개의 떨어진 덩어리로 나뉜다 ` +
            `(${groups.map((g) => g.join('+')).join(' / ')}). ` +
            `구조적으로는 별개의 건물이므로 지붕과 다이어프램을 하나로 산정할 수 없다. ` +
            `모듈을 맞붙이거나 연결부를 따로 설계해야 한다.`,
      demand: groups.length,
      capacity: 1,
      ratio: groups.length,
      unit: '덩어리',
      storey: st,
      citations: [],
    });
  }

  return out;
}
