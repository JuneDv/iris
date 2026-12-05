/**
 * KDS 설계검토 집계
 *
 * 검토 항목
 *   적용범위   층수 / 연면적 / 층면적 / 처마높이
 *   전단벽     방향별 소요전단력 vs 설계전단벽길이, 계수 균일성, 형상비
 *   벽체       스터드 간격 / 벽 높이
 *   접합부     코너 스터드 결합 못 간격, 전단벽 단부 겹수, 래더 블로킹 간격
 *   정착       앵커볼트 간격·개수, 홀드다운 필요 판정
 *   기준검증   미검증 기준값 의존도
 */

import {
  ANCHORAGE,
  DETAIL,
  JUNCTION,
  SCOPE,
  SHEAR_WALL,
  WALL,
  audit,
} from './code-data';
import { cite } from '../provenance';
import type { BuildingSpec, WallSpec } from '../model/types';
import { wallDirection, wallLength } from '../model/geometry';
import { planBounds } from '../model/plan';
import { computeLoads, type LoadResult } from './loads';
import { effectiveShearLength, shearWallCapacity } from './shearwall';
import { checkNailGeometry, nailSpec } from './nail';
import type { BuildingFraming } from '../framing/generate';
import { describeClash } from '../framing/clash';

export type CheckStatus = 'OK' | 'NG' | 'WARN' | 'INFO';

export type CheckCategory =
  | '적용범위'
  | '하중'
  | '전단벽'
  | '벽체'
  | '접합부'
  | '정착'
  | '기준검증';

export interface CheckResult {
  id: string;
  category: CheckCategory;
  title: string;
  status: CheckStatus;
  message: string;
  /** 소요값 */
  demand?: number;
  /** 허용/설계값 */
  capacity?: number;
  /** 소요/허용 */
  ratio?: number;
  unit?: string;
  citations: string[];
  storey?: number;
  wallIds?: string[];
}

export interface ReviewResult {
  checks: CheckResult[];
  loads: LoadResult;
  summary: {
    ok: number;
    ng: number;
    warn: number;
    info: number;
    /** 가장 불리한 소요/허용 비 */
    maxRatio: number;
  };
}

/** 벽이 저항하는 수평력 방향 — 벽 길이방향 */
function resistDirection(w: WallSpec): 'X' | 'Y' {
  const d = wallDirection(w);
  return Math.abs(d.x) >= Math.abs(d.y) ? 'X' : 'Y';
}

function statusFromRatio(ratio: number): CheckStatus {
  if (!Number.isFinite(ratio)) return 'NG';
  return ratio <= 1.0 ? 'OK' : 'NG';
}

export interface ReviewOptions {
  /**
   * 공칭전단강도를 설계값으로 환산할 때 적용하는 안전율.
   * ⚠ 기준상 공칭→허용 환산 규정을 확인하지 못해 기본값 1.0 으로 두었다.
   */
  shearSafetyFactor?: number;
}

export function reviewBuilding(
  spec: BuildingSpec,
  framing: BuildingFraming,
  opts: ReviewOptions = {},
): ReviewResult {
  const checks: CheckResult[] = [];
  const loads = computeLoads(spec);
  const safety = opts.shearSafetyFactor ?? 1.0;

  const ordered = [...spec.storeys].sort((a, b) => a.index - b.index);
  const push = (c: CheckResult): void => void checks.push(c);

  // ── 적용범위 ──────────────────────────────────────────────
  {
    const n = ordered.length;
    const maxN = SCOPE.maxStoreys.value;
    push({
      id: 'scope.storeys',
      category: '적용범위',
      title: '층수',
      status: n <= maxN ? 'OK' : 'NG',
      message:
        n <= maxN
          ? `${n}층 — 소규모건축구조기준 적용 층수 상한 ${maxN}층 이내`
          : `${n}층 — 적용 상한 ${maxN}층 초과. 일반 구조기준에 따른 구조해석이 필요하다.`,
      demand: n,
      capacity: maxN,
      ratio: n / maxN,
      unit: '층',
      citations: [cite(SCOPE.maxStoreys)],
    });

    const areas = ordered.map((st) => {
      const b = planBounds(st.walls);
      return ((b.maxX - b.minX) / 1000) * ((b.maxY - b.minY) / 1000);
    });
    const total = areas.reduce((s, a) => s + a, 0);
    const maxStorey = Math.max(...areas, 0);

    push({
      id: 'scope.totalArea',
      category: '적용범위',
      title: '연면적',
      status: total <= SCOPE.maxTotalFloorArea.value ? 'OK' : 'NG',
      message: `연면적 ${total.toFixed(1)} m² / 상한 ${SCOPE.maxTotalFloorArea.value} m²`,
      demand: total,
      capacity: SCOPE.maxTotalFloorArea.value,
      ratio: total / SCOPE.maxTotalFloorArea.value,
      unit: 'm²',
      citations: [cite(SCOPE.maxTotalFloorArea)],
    });

    push({
      id: 'scope.storeyArea',
      category: '적용범위',
      title: '층 바닥면적',
      status: maxStorey <= SCOPE.maxStoreyArea.value ? 'OK' : 'NG',
      message: `최대 층면적 ${maxStorey.toFixed(1)} m² / 상한 ${SCOPE.maxStoreyArea.value} m²`,
      demand: maxStorey,
      capacity: SCOPE.maxStoreyArea.value,
      ratio: maxStorey / SCOPE.maxStoreyArea.value,
      unit: 'm²',
      citations: [cite(SCOPE.maxStoreyArea)],
    });

    const topSt = ordered[ordered.length - 1];
    const eave = topSt ? topSt.elevation + topSt.wallHeight : 0;
    push({
      id: 'scope.eaveHeight',
      category: '적용범위',
      title: '처마높이',
      status: eave <= SCOPE.maxEaveHeight.value ? 'OK' : 'NG',
      message: `처마높이 ${Math.round(eave)}mm / 상한 ${SCOPE.maxEaveHeight.value}mm`,
      demand: eave,
      capacity: SCOPE.maxEaveHeight.value,
      ratio: eave / SCOPE.maxEaveHeight.value,
      unit: 'mm',
      citations: [cite(SCOPE.maxEaveHeight)],
    });
  }

  // ── 하중 요약 ─────────────────────────────────────────────
  push({
    id: 'load.summary',
    category: '하중',
    title: '수평력 산정 (예비검토)',
    status: 'INFO',
    message:
      `지진: Cs=${loads.cs.toFixed(4)}, 지진중량 ${loads.totalSeismicWeight.toFixed(1)} kN, ` +
      `밑면전단력 ${loads.baseShear.toFixed(1)} kN / ` +
      `풍: 속도압 ${loads.velocityPressure.toFixed(2)} kN/m². ` +
      `⚠ 기준의 각종 계수를 생략한 개략식이므로 정식 하중산정으로 교체해야 한다.`,
    citations: loads.citations,
  });

  // ── 좁은 전단벽 구간 (캐나다우드 D830.02 / D830.03) ───────
  //    개구부 사이 구간(pier)이 좁으면 그냥 전단벽으로 셀 수 없다.
  //    표준상세는 그 경우 대체전단벽(ABW)이나 포털 프레임으로 가도록 한다.
  {
    const table = DETAIL.alternateBracedWall.value;
    const storeyCount = ordered.length;
    const maxPier =
      storeyCount >= 2
        ? DETAIL.portalFrame.maxPierWidth2F.value
        : DETAIL.portalFrame.maxPierWidth1F.value;

    for (const st of ordered) {
      // 벽 높이에 해당하는 ABW 최소 나비 (표의 가장 가까운 윗 단계)
      const row =
        table.find((r) => st.wallHeight <= r.height) ?? table[table.length - 1]!;
      const narrow: { id: string; width: number }[] = [];
      const portal: { id: string; width: number }[] = [];

      for (const w of st.walls) {
        if (!w.isShearWall || w.openings.length === 0) continue;
        const L = wallLength(w);
        const sorted = [...w.openings].sort((a, b) => a.offset - b.offset);
        let cursor = 0;
        const piers: number[] = [];
        for (const o of sorted) {
          piers.push(o.offset - cursor);
          cursor = o.offset + o.width;
        }
        piers.push(L - cursor);
        for (const width of piers) {
          if (width <= 1) continue;
          if (width <= maxPier) portal.push({ id: w.id, width });
          else if (width < row.minWidth) narrow.push({ id: w.id, width });
        }
      }

      if (portal.length > 0) {
        push({
          id: `detail.portal.${st.index}`,
          category: '전단벽',
          title: `${st.name} 포털 프레임 필요 구간`,
          status: 'WARN',
          message:
            `개구부 옆 벽 나비가 ${maxPier}mm 이하인 구간이 ${portal.length}곳 있다 ` +
            `(${portal.map((x) => `${x.id} ${Math.round(x.width)}mm`).join(', ')}). ` +
            `표준상세는 이 경우 포털 프레임으로 짜도록 한다 — ` +
            `헤더 ${DETAIL.portalFrame.minHeaderSection.value.b}×` +
            `${DETAIL.portalFrame.minHeaderSection.value.d} 이상, ` +
            `조립기둥 ${DETAIL.portalFrame.postPlies.value}겹, ` +
            `스트랩 ${DETAIL.portalFrame.strapForce.value}N, ` +
            `홀드다운 ${DETAIL.portalFrame.holdDownForce.value}N 이상.`,
          storey: st.index,
          wallIds: [...new Set(portal.map((x) => x.id))],
          citations: [
            cite(DETAIL.portalFrame.maxPierWidth1F),
            cite(DETAIL.portalFrame.minHeaderSection),
          ],
        });
      }

      if (narrow.length > 0) {
        push({
          id: `detail.abw.${st.index}`,
          category: '전단벽',
          title: `${st.name} 좁은 전단벽 구간`,
          status: 'WARN',
          message:
            `벽 높이 ${st.wallHeight}mm 에서 표준상세가 요구하는 대체전단벽 최소 나비는 ` +
            `${row.minWidth}mm 다 (표 기준 높이 ${row.height}mm). ` +
            `그보다 좁은 구간이 ${narrow.length}곳 있다 ` +
            `(${narrow.map((x) => `${x.id} ${Math.round(x.width)}mm`).join(', ')}). ` +
            `대체전단벽으로 쓰려면 홀드다운 ` +
            `${storeyCount >= 2 ? row.holdDown2F : row.holdDown1F}N 이상과 ` +
            `앵커볼트 ⌀${DETAIL.abwDetail.anchorBoltDiameter.value}mm ` +
            `${DETAIL.abwDetail.anchorBoltCount.value}개가 필요하다.`,
          demand: Math.min(...narrow.map((x) => x.width)),
          capacity: row.minWidth,
          unit: 'mm',
          storey: st.index,
          wallIds: [...new Set(narrow.map((x) => x.id))],
          citations: [cite(DETAIL.alternateBracedWall)],
        });
      }
    }
  }

  // ── 전단벽 계수 균일성 ────────────────────────────────────
  {
    const sheathings = ordered
      .flatMap((st) => st.walls)
      .filter((w) => w.isShearWall && w.sheathing)
      .map((w) => w.sheathing!);
    const keys = new Set(
      sheathings.map(
        (s) => `${s.sides}|${s.edgeNailSpacing}|${s.blocked ? 'B' : 'U'}|${s.nail}`,
      ),
    );
    push({
      id: 'shear.uniformFactors',
      category: '전단벽',
      title: '계수 균일성',
      status: keys.size <= 1 ? 'OK' : 'NG',
      message:
        keys.size <= 1
          ? '목질판재계수·못간격계수·판재중깃보강계수가 건물 전체에서 동일하다.'
          : `전단벽 덮개 사양이 ${keys.size} 종류로 혼재한다. 기준은 목질판재계수·` +
            `못간격계수·판재중깃보강계수를 건물 전체에 동일하게 적용하도록 요구한다.`,
      citations: [cite(SHEAR_WALL.factorsUniformAcrossBuilding)],
    });
  }

  // ── 층별 · 방향별 전단벽 ──────────────────────────────────
  for (const st of ordered) {
    const sl = loads.storeys.find((s) => s.index === st.index);
    if (!sl) continue;

    for (const dirKey of ['X', 'Y'] as const) {
      const walls = st.walls.filter(
        (w) => w.isShearWall && resistDirection(w) === dirKey,
      );
      const demandKN = dirKey === 'X' ? sl.designShearX : sl.designShearY;
      const demandN = demandKN * 1000;

      let provided = 0;
      const reasons: string[] = [];
      let capPerLen = 0;
      const capWarnings: string[] = [];

      for (const w of walls) {
        const eff = effectiveShearLength(w, st.wallHeight);
        provided += eff.length;
        for (const r of eff.reasons) reasons.push(`${w.id}: ${r}`);
        if (w.sheathing) {
          const cap = shearWallCapacity(w.sheathing);
          capPerLen = Math.max(capPerLen, cap.nominalPerLength / safety);
          capWarnings.push(...cap.warnings.map((m) => `${w.id}: ${m}`));
        }
      }

      const required = capPerLen > 0 ? demandN / capPerLen : Infinity;
      const ratio = provided > 0 ? required / provided : Infinity;

      push({
        id: `shear.${st.index}.${dirKey}`,
        category: '전단벽',
        title: `${st.name} ${dirKey} 방향 전단벽`,
        status: statusFromRatio(ratio),
        message:
          `소요전단력 ${demandKN.toFixed(1)} kN ` +
          `(지진 ${(dirKey === 'X' ? sl.seismicShearX : sl.seismicShearY).toFixed(1)} / ` +
          `풍 ${(dirKey === 'X' ? sl.windShearX : sl.windShearY).toFixed(1)} kN 중 큰 값), ` +
          `공칭전단강도 ${capPerLen.toFixed(2)} kN/m → ` +
          `요구전단벽길이 ${(required / 1000).toFixed(2)} m, ` +
          `설계전단벽길이 ${(provided / 1000).toFixed(2)} m` +
          (reasons.length > 0 ? ` | ${reasons.join(' / ')}` : '') +
          (capWarnings.length > 0 ? ` | ${capWarnings.join(' / ')}` : ''),
        demand: required / 1000,
        capacity: provided / 1000,
        ratio,
        unit: 'm',
        storey: st.index,
        wallIds: walls.map((w) => w.id),
        citations: [cite(SHEAR_WALL.formula), cite(SHEAR_WALL.minLength)],
      });

      // 홀드다운 필요 판정 — 전도모멘트에 의한 단부 인장력 (자중 복원효과 무시: 보수적)
      if (provided > 0) {
        const unitShear = demandN / provided; // N/mm
        const tension = unitShear * st.wallHeight; // N
        const limit = ANCHORAGE.holdDownRequiredTension.value;
        push({
          id: `anchor.holddown.${st.index}.${dirKey}`,
          category: '정착',
          title: `${st.name} ${dirKey} 방향 전단벽 단부 인장`,
          status: tension <= limit ? 'OK' : 'WARN',
          message:
            `단위전단력 ${(unitShear).toFixed(2)} kN/m × 벽높이 ${st.wallHeight}mm → ` +
            `단부 인장력 약 ${(tension / 1000).toFixed(1)} kN ` +
            (tension <= limit
              ? `(홀드다운 기준값 ${(limit / 1000).toFixed(1)} kN 이내 — 앵커볼트로 처리 가능)`
              : `(기준값 ${(limit / 1000).toFixed(1)} kN 초과 — 홀드다운 인장철물이 필요하다)`) +
            ` ⚠ 자중 복원효과를 무시한 보수적 산정이다.`,
          demand: tension / 1000,
          capacity: limit / 1000,
          ratio: tension / limit,
          unit: 'kN',
          storey: st.index,
          citations: [cite(ANCHORAGE.holdDownRequiredTension)],
        });
      }
    }
  }

  // ── 벽체 기하 ─────────────────────────────────────────────
  for (const st of ordered) {
    const over = st.walls.filter((w) => w.studSpacing > WALL.maxStudSpacing.value);
    push({
      id: `wall.studSpacing.${st.index}`,
      category: '벽체',
      title: `${st.name} 스터드 간격`,
      status: over.length === 0 ? 'OK' : 'NG',
      message:
        over.length === 0
          ? `모든 벽의 스터드 간격이 최대 ${WALL.maxStudSpacing.value}mm 이내다.`
          : `스터드 간격 초과: ${over.map((w) => `${w.id}(${w.studSpacing}mm)`).join(', ')}`,
      capacity: WALL.maxStudSpacing.value,
      unit: 'mm',
      storey: st.index,
      wallIds: over.map((w) => w.id),
      citations: [cite(WALL.maxStudSpacing)],
    });

    push({
      id: `wall.height.${st.index}`,
      category: '벽체',
      title: `${st.name} 벽 높이`,
      status: st.wallHeight <= WALL.maxStudHeight.value ? 'OK' : 'WARN',
      message:
        st.wallHeight <= WALL.maxStudHeight.value
          ? `벽 높이 ${st.wallHeight}mm — 스터드 1본 최대 높이 ${WALL.maxStudHeight.value}mm 이내`
          : `벽 높이 ${st.wallHeight}mm 가 스터드 1본 최대 높이 ` +
            `${WALL.maxStudHeight.value}mm 초과. 세로좌굴 검토와 중간 블로킹이 필요하다.`,
      demand: st.wallHeight,
      capacity: WALL.maxStudHeight.value,
      ratio: st.wallHeight / WALL.maxStudHeight.value,
      unit: 'mm',
      storey: st.index,
      citations: [cite(WALL.maxStudHeight)],
    });
  }

  // ── 접합부 ────────────────────────────────────────────────
  {
    const stitch = JUNCTION.cornerStudStitchSpacing.value;
    const nid = '16d';
    const geo = checkNailGeometry({ nailId: nid, spacingInRow: stitch });
    const bad = geo.issues.filter((i) => !i.ok);
    push({
      id: 'joint.cornerStitch',
      category: '접합부',
      title: '코너 스터드 결합 못 간격',
      status: bad.length === 0 ? 'OK' : 'NG',
      message:
        `${nid} 못, 간격 ${stitch}mm — ` +
        geo.issues.map((i) => i.message).join(' / ') +
        (bad.length === 0 ? ' → 최소 간격 만족' : ' → 최소 간격 미달'),
      citations: geo.citations,
    });

    const spec16 = nailSpec('16d');
    if (spec16) {
      // 깔도리(38mm)를 지나 스터드에 박히는 관통깊이
      const penetration = spec16.length - 38;
      const geo2 = checkNailGeometry({ nailId: '16d', penetration });
      const bad2 = geo2.issues.filter((i) => !i.ok);
      push({
        id: 'joint.penetration',
        category: '접합부',
        title: '깔도리 관통 못 관통깊이',
        status: bad2.length === 0 ? 'OK' : 'NG',
        message:
          `16d(길이 ${spec16.length}mm)이 깔도리 38mm 를 지나 ` +
          `주부재에 ${penetration.toFixed(1)}mm 관통 — ` +
          geo2.issues.map((i) => i.message).join(' / '),
        citations: geo2.citations,
      });
    }

    const shearWallCount = ordered
      .flatMap((st) => st.walls)
      .filter((w) => w.isShearWall).length;
    push({
      id: 'joint.shearEndStud',
      category: '접합부',
      title: '전단벽 단부 스터드 겹수',
      status: 'INFO',
      message:
        `전단벽 ${shearWallCount}개의 접합부 단부에 스터드 ` +
        `${JUNCTION.minEndStudPlies.value}겹을 자동 배치했다. ` +
        `홀드다운을 설치하는 위치에서는 철물 제조사가 요구하는 겹수를 따라야 한다.`,
      citations: [cite(JUNCTION.minEndStudPlies)],
    });

    const multi = framing.junctions.filter(
      (j) => j.kind === 'MULTI' || j.kind === 'CROSS',
    );
    if (multi.length > 0) {
      push({
        id: 'joint.manualReview',
        category: '접합부',
        title: '수동 상세검토가 필요한 접합부',
        status: 'WARN',
        message:
          `${multi.length}개 접합부(${multi
            .map((j) => `${j.id}:${j.kind}`)
            .join(', ')})는 깔도리 겹침 순서와 못받이 배치를 ` +
          `자동으로 확정할 수 없다. 상세를 수동으로 결정해야 한다.`,
        citations: [],
      });
    }
  }

  // ── 정착 (앵커볼트) ───────────────────────────────────────
  for (const st of ordered) {
    if (st.index !== ordered[0]!.index) continue; // 1층 토대만
    const maxSp = ANCHORAGE.maxAnchorSpacing.value;
    let total = 0;
    const perWall: string[] = [];
    for (const w of st.walls) {
      if (w.role === 'PARTITION') continue;
      const L = wallLength(w);
      const n = Math.max(2, Math.ceil(L / maxSp) + 1);
      total += n;
      perWall.push(`${w.id}:${n}개`);
    }
    push({
      id: `anchor.bolts.${st.index}`,
      category: '정착',
      title: '앵커볼트 수량',
      status: 'INFO',
      message:
        `최대 간격 ${maxSp}mm, 최소직경 ${ANCHORAGE.minAnchorDiameter.value}mm, ` +
        `매입깊이 ${ANCHORAGE.minAnchorEmbedment.value}mm 기준으로 총 ${total}개 ` +
        `(${perWall.join(', ')}). ` +
        `벽체 단부·깔도리 이음부에서 ${ANCHORAGE.maxAnchorFromWallEnd.value}mm 이내에 ` +
        `반드시 1개를 배치해야 한다.`,
      demand: total,
      unit: '개',
      storey: st.index,
      citations: [cite(ANCHORAGE.maxAnchorSpacing), cite(ANCHORAGE.minAnchorDiameter)],
    });
  }

  // ── 기준검증 상태 ─────────────────────────────────────────
  {
    const a = audit();
    const unverified = a.entries.length - (a.counts['code-verified'] ?? 0);
    push({
      id: 'verify.audit',
      category: '기준검증',
      title: '기준값 원문 검증 상태',
      status: unverified === 0 ? 'OK' : 'WARN',
      message:
        `기준 유래 상수 ${a.entries.length}건 중 원문검증 ` +
        `${a.counts['code-verified'] ?? 0}건, 2차출처 ${a.counts['secondary-source'] ?? 0}건, ` +
        `실무관행값 ${a.counts['practice-default'] ?? 0}건. ` +
        `원문검증이 끝나지 않은 ${unverified}건에 설계가 의존하고 있으므로, ` +
        `이 결과를 설계근거로 쓰기 전에 KDS 원문 대조와 구조기술사 검토가 필요하다.`,
      demand: unverified,
      capacity: 0,
      unit: '건',
      citations: [],
    });
  }

  // ── 생성 경고 반영 ────────────────────────────────────────
  framing.warnings.forEach((w, i) => {
    push({
      id: `framing.warning.${i}`,
      category: '접합부',
      title: '골조 생성 경고',
      status: 'WARN',
      message: w,
      citations: [],
    });
  });

  // ── 부재 간섭 ────────────────────────────────────────────
  // 접합부 상세가 맞아도 결과 모형이 물리적으로 성립하지 않으면 도면·물량이
  // 모두 거짓이 된다. 겹친 짝이 하나라도 있으면 NG 다.
  if (framing.clashes.length > 0) {
    const head = framing.clashes.slice(0, 5).map(describeClash).join(' · ');
    push({
      id: 'framing.clash',
      category: '접합부',
      title: '부재 간섭 (같은 자리에 두 부재)',
      status: 'NG',
      message:
        `부재 ${framing.clashes.length} 쌍이 서로의 부피를 파고들었다. ` +
        `지을 수 없는 모형이므로 물량·도면도 믿을 수 없다. ${head}` +
        (framing.clashes.length > 5 ? ' …' : ''),
      demand: framing.clashes.length,
      capacity: 0,
      unit: '쌍',
      citations: [],
    });
  } else {
    push({
      id: 'framing.clash',
      category: '접합부',
      title: '부재 간섭 (같은 자리에 두 부재)',
      status: 'OK',
      message: '겹쳐 들어간 부재가 없다 — 모든 부재가 맞대거나 떨어져 있다.',
      demand: 0,
      capacity: 0,
      unit: '쌍',
      citations: [],
    });
  }

  framing.planIssues.forEach((p, i) => {
    push({
      id: `plan.issue.${i}`,
      category: '벽체',
      title: '평면 입력 오류',
      status: p.severity === 'error' ? 'NG' : 'WARN',
      message: p.message,
      wallIds: p.wallIds,
      citations: [],
    });
  });

  const summary = {
    ok: checks.filter((c) => c.status === 'OK').length,
    ng: checks.filter((c) => c.status === 'NG').length,
    warn: checks.filter((c) => c.status === 'WARN').length,
    info: checks.filter((c) => c.status === 'INFO').length,
    maxRatio: checks.reduce(
      (m, c) => (c.ratio !== undefined && Number.isFinite(c.ratio) ? Math.max(m, c.ratio) : m),
      0,
    ),
  };

  return { checks, loads, summary };
}
