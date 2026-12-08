/**
 * 설계 파이프라인
 *
 *   입력 BuildingSpec
 *     → (모듈러 적용 시) 유닛 분할
 *     → 골조 자동 생성
 *     → KDS 검토
 *     → 물량 산출
 *     → (모듈러 적용 시) 유닛 접합 · 운송 검토
 */

import type { BuildingSpec } from './model/types';
import { generateBuilding, type BuildingFraming } from './framing/generate';
import { reviewBuilding, type CheckResult, type ReviewResult, type ReviewOptions } from './kds/checks';
import { computeBom, type Bom } from './bom';
import { applyModular, type ModuleUnit } from './modular/split';
import {
  checkTransport,
  connectivityChecks,
  designUnitConnections,
  findUnitBoundaries,
  unitConnectionChecks,
  type UnitBoundary,
  type UnitConnection,
  type UnitTransport,
} from './modular/connection';

export interface ModularResult {
  units: ModuleUnit[];
  boundaries: UnitBoundary[];
  connections: UnitConnection[];
  transport: UnitTransport[];
}

export interface DesignResult {
  /** 모듈러 분할이 적용된 최종 입력 */
  spec: BuildingSpec;
  framing: BuildingFraming;
  review: ReviewResult;
  bom: Bom;
  modular?: ModularResult;
}

export function runDesign(input: BuildingSpec, opts: ReviewOptions = {}): DesignResult {
  // 1) 유닛 확보
  //    모듈 조립 모드면 유닛이 이미 정의돼 있으므로 평면을 분할하지 않는다.
  const preset = input.modular?.enabled ? (input.modular.units ?? []) : [];
  const split =
    preset.length > 0
      ? { spec: input, units: preset, warnings: [] as string[], errors: [] as string[] }
      : applyModular(input);
  const spec = split.spec;

  // 2) 골조 생성
  const framing = generateBuilding(spec);
  framing.warnings.push(...split.warnings);
  for (const e of split.errors) {
    framing.planIssues.push({ severity: 'error', message: e, wallIds: [] });
  }

  // 3) KDS 검토
  const review = reviewBuilding(spec, framing, opts);

  // 4) 물량
  const bom = computeBom(spec, framing.members);

  // 5) 모듈러 접합 · 운송
  let modular: ModularResult | undefined;
  if (input.modular?.enabled) {
    const boundaries = findUnitBoundaries(split.units);
    const connections = designUnitConnections(
      spec,
      split.units,
      boundaries,
      input.modular,
    );
    const tr = checkTransport(spec, split.units, framing.members);

    const extra: CheckResult[] = [
      ...connectivityChecks(split.units, boundaries),
      ...unitConnectionChecks(connections),
      ...tr.checks,
    ];
    review.checks.push(...extra);
    review.summary.ok += extra.filter((c) => c.status === 'OK').length;
    review.summary.ng += extra.filter((c) => c.status === 'NG').length;
    review.summary.warn += extra.filter((c) => c.status === 'WARN').length;
    review.summary.info += extra.filter((c) => c.status === 'INFO').length;
    review.summary.maxRatio = Math.max(
      review.summary.maxRatio,
      ...extra.map((c) => (c.ratio !== undefined && Number.isFinite(c.ratio) ? c.ratio : 0)),
    );

    modular = {
      units: split.units,
      boundaries,
      connections,
      transport: tr.results,
    };
  }

  return { spec, framing, review, bom, ...(modular ? { modular } : {}) };
}
