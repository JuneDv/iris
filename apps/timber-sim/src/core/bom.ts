/**
 * 물량 산출 (BOM)
 *
 *   제재목   단면별 집계 + 정척 조합 최적화(FFD) + 체적·중량
 *   목질판재 벽/바닥/지붕 덮개 면적 → 판재 장수
 *   못       부위별 개략 산정 (⚠ 못박기표 기반 추정값)
 */

import { SECTIONS, SPECIES_DESIGN_VALUES, STOCK_LENGTHS_MM, type SectionId } from './lumber';
import type { BuildingSpec, Member, MemberKind } from './model/types';
import { MEMBER_LABEL } from './model/types';
import { wallLength } from './model/geometry';
import { memberVolume } from './framing/profile';
import { planBounds } from './model/plan';

/** 구조용 목질판재 1장 규격 mm */
export const PANEL_WIDTH = 1220;
export const PANEL_HEIGHT = 2440;
export const PANEL_AREA_MM2 = PANEL_WIDTH * PANEL_HEIGHT;

/** 절단 손실 여유 mm */
export const KERF = 3;

// ─────────────────────────────────────────────────────────────
// 정척 조합 최적화
// ─────────────────────────────────────────────────────────────

export interface PackResult {
  stockLength: number;
  stockCount: number;
  /** 정척 1본별 절단 목록 */
  bins: number[][];
  /** 총 손실 mm */
  wasteMm: number;
  wastePercent: number;
}

/** First-Fit Decreasing 으로 주어진 정척에 절단 배치 */
function packFFD(lengths: number[], stock: number): number[][] | null {
  if (lengths.some((L) => L > stock)) return null;
  const sorted = [...lengths].sort((a, b) => b - a);
  const bins: { used: number; cuts: number[] }[] = [];
  for (const L of sorted) {
    const need = L + KERF;
    let placed = false;
    for (const bin of bins) {
      if (stock - bin.used >= need) {
        bin.used += need;
        bin.cuts.push(L);
        placed = true;
        break;
      }
    }
    if (!placed) bins.push({ used: need, cuts: [L] });
  }
  return bins.map((b) => b.cuts);
}

/** 손실이 가장 작은 정척을 골라 조합한다 */
export function optimizeStock(lengths: number[]): PackResult | null {
  if (lengths.length === 0) return null;
  let best: PackResult | null = null;
  for (const stock of STOCK_LENGTHS_MM) {
    const bins = packFFD(lengths, stock);
    if (!bins) continue;
    const totalStock = bins.length * stock;
    const totalUsed = lengths.reduce((s, L) => s + L, 0);
    const waste = totalStock - totalUsed;
    const r: PackResult = {
      stockLength: stock,
      stockCount: bins.length,
      bins,
      wasteMm: waste,
      wastePercent: (waste / totalStock) * 100,
    };
    if (!best || r.wasteMm < best.wasteMm) best = r;
  }
  return best;
}

// ─────────────────────────────────────────────────────────────
// 제재목 집계
// ─────────────────────────────────────────────────────────────

export interface LumberLine {
  section: SectionId;
  nominal: string;
  memberCount: number;
  totalLengthMm: number;
  stockLength: number | null;
  stockCount: number;
  wastePercent: number;
  /** 사 와야 할 체적 — 재단 전 단면 × 길이 */
  volumeM3: number;
  /**
   * 실제로 벽에 붙는 체적 — 비스듬히 자르거나 따낸 몫을 뺀 값.
   *
   * 정척 조합·구매는 재단 전 길이로 해야 맞지만, 자중과 톱밥(손실)은 이쪽이다.
   */
  netVolumeM3: number;
  weightKg: number;
  /** 정척보다 긴 부재(이어붙이기 필요) */
  oversized: { id: string; kind: MemberKind; length: number }[];
}

export interface KindLine {
  kind: MemberKind;
  label: string;
  count: number;
  totalLengthMm: number;
}

// ─────────────────────────────────────────────────────────────
// 판재 · 못
// ─────────────────────────────────────────────────────────────

export interface SheathingLine {
  target: '벽체' | '바닥' | '지붕';
  areaM2: number;
  thicknessMm: number;
  panelCount: number;
}

export interface NailLine {
  joint: string;
  nail: string;
  count: number;
  basis: string;
}

export interface Bom {
  lumber: LumberLine[];
  byKind: KindLine[];
  sheathing: SheathingLine[];
  nails: NailLine[];
  totalVolumeM3: number;
  /** 재단 뒤 실제 체적 — 비스듬한 재단·따냄으로 떨어진 몫을 뺀 값 */
  totalNetVolumeM3: number;
  totalWeightKg: number;
  totalStockPieces: number;
  warnings: string[];
}

const VERTICAL_KINDS: MemberKind[] = [
  'STUD',
  'END_STUD',
  'KING_STUD',
  'TRIMMER',
  'CRIPPLE_TOP',
  'CRIPPLE_BOTTOM',
  'CORNER_POST',
];

export function computeBom(spec: BuildingSpec, members: Member[]): Bom {
  const warnings: string[] = [];

  const density =
    SPECIES_DESIGN_VALUES[spec.material.species].grades[spec.material.grade]?.value
      .density ?? 450;

  // ── 단면별 집계 ───────────────────────────────────────────
  const bySection = new Map<SectionId, Member[]>();
  for (const m of members) {
    const list = bySection.get(m.section) ?? [];
    list.push(m);
    bySection.set(m.section, list);
  }

  const lumber: LumberLine[] = [];
  let totalVolume = 0;
  let totalNetVolume = 0;
  let totalWeight = 0;
  let totalStockPieces = 0;

  for (const [sectionId, list] of [...bySection.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const sec = SECTIONS[sectionId]!;
    const maxStock = STOCK_LENGTHS_MM[STOCK_LENGTHS_MM.length - 1]!;
    const oversized = list
      .filter((m) => m.length > maxStock)
      .map((m) => ({ id: m.id, kind: m.kind, length: m.length }));
    const fitting = list.filter((m) => m.length <= maxStock).map((m) => m.length);

    if (oversized.length > 0) {
      warnings.push(
        `${sec.nominal}: 최장 정척 ${maxStock}mm 를 넘는 부재 ${oversized.length}개가 있다 ` +
          `(${oversized
            .slice(0, 3)
            .map((o) => `${MEMBER_LABEL[o.kind]} ${Math.round(o.length)}mm`)
            .join(', ')}${oversized.length > 3 ? ' 등' : ''}). ` +
          `이음 상세(이음판·겹침)를 별도로 설계해야 한다.`,
      );
    }

    const pack = optimizeStock(fitting);
    const totalLength = list.reduce((s, m) => s + m.length, 0);
    const volume = (sec.b * sec.d * totalLength) / 1e9; // m^3
    const netVolume = list.reduce((s, m) => s + memberVolume(m), 0) / 1e9;
    // 자중은 실제로 붙는 몫으로 센다
    const weight = netVolume * density;

    totalVolume += volume;
    totalNetVolume += netVolume;
    totalWeight += weight;
    totalStockPieces += pack?.stockCount ?? 0;

    lumber.push({
      section: sectionId,
      nominal: sec.nominal,
      memberCount: list.length,
      totalLengthMm: totalLength,
      stockLength: pack?.stockLength ?? null,
      stockCount: pack?.stockCount ?? 0,
      wastePercent: pack?.wastePercent ?? 0,
      volumeM3: volume,
      netVolumeM3: netVolume,
      weightKg: weight,
      oversized,
    });
  }

  // ── 부재종류별 ────────────────────────────────────────────
  const kindMap = new Map<MemberKind, KindLine>();
  for (const m of members) {
    const cur =
      kindMap.get(m.kind) ??
      { kind: m.kind, label: MEMBER_LABEL[m.kind], count: 0, totalLengthMm: 0 };
    cur.count++;
    cur.totalLengthMm += m.length;
    kindMap.set(m.kind, cur);
  }
  const byKind = [...kindMap.values()].sort((a, b) => b.count - a.count);

  // ── 목질판재 ──────────────────────────────────────────────
  const sheathing: SheathingLine[] = [];
  const ordered = [...spec.storeys].sort((a, b) => a.index - b.index);

  let wallAreaMm2 = 0;
  let wallThickness = 0;
  for (const st of ordered) {
    for (const w of st.walls) {
      if (!w.sheathing) continue;
      wallThickness = Math.max(wallThickness, w.sheathing.thickness);
      const gross = wallLength(w) * st.wallHeight;
      const openArea = w.openings.reduce((s, o) => s + o.width * o.height, 0);
      const sides = w.sheathing.sides === 'BOTH' ? 2 : 1;
      wallAreaMm2 += Math.max(0, gross - openArea) * sides;
    }
  }
  if (wallAreaMm2 > 0) {
    sheathing.push({
      target: '벽체',
      areaM2: wallAreaMm2 / 1e6,
      thicknessMm: wallThickness,
      panelCount: Math.ceil(wallAreaMm2 / PANEL_AREA_MM2),
    });
  }

  let floorAreaMm2 = 0;
  let floorThickness = 0;
  for (const st of ordered) {
    if (!st.floor) continue;
    const b = planBounds(st.walls);
    floorAreaMm2 += (b.maxX - b.minX) * (b.maxY - b.minY);
    floorThickness = Math.max(floorThickness, st.floor.sheathingThickness);
  }
  if (floorAreaMm2 > 0) {
    sheathing.push({
      target: '바닥',
      areaM2: floorAreaMm2 / 1e6,
      thicknessMm: floorThickness,
      panelCount: Math.ceil(floorAreaMm2 / PANEL_AREA_MM2),
    });
  }

  {
    const top = ordered[ordered.length - 1];
    if (top) {
      const b = planBounds(top.walls);
      const w = b.maxX - b.minX + 2 * spec.roof.overhang;
      const h = b.maxY - b.minY + 2 * spec.roof.overhang;
      const slope =
        spec.roof.kind === 'FLAT' ? 1 : Math.sqrt(1 + spec.roof.pitch * spec.roof.pitch);
      const area = w * h * slope;
      sheathing.push({
        target: '지붕',
        areaM2: area / 1e6,
        thicknessMm: spec.roof.sheathingThickness,
        panelCount: Math.ceil(area / PANEL_AREA_MM2),
      });
    }
  }

  // ── 못 (개략 산정) ────────────────────────────────────────
  const nails: NailLine[] = [];
  const countOf = (kinds: MemberKind[]): number =>
    members.filter((m) => kinds.includes(m.kind)).length;
  const lengthOf = (kinds: MemberKind[]): number =>
    members.filter((m) => kinds.includes(m.kind)).reduce((s, m) => s + m.length, 0);

  const verticalCount = countOf(VERTICAL_KINDS);
  nails.push({
    joint: '스터드 → 깔도리',
    nail: '16d',
    count: verticalCount * 4,
    basis: `수직부재 ${verticalCount}본 × 양단 2개 × 2 (마구리 못박기)`,
  });

  const topPlateLen = lengthOf(['TOP_PLATE']);
  nails.push({
    joint: '이중 상부 깔도리 결합',
    nail: '16d',
    count: Math.ceil(topPlateLen / 2 / 600),
    basis: `상부 깔도리 총길이 ${Math.round(topPlateLen)}mm 의 1겹분 ÷ 600mm`,
  });

  const bottomPlateLen = lengthOf(['BOTTOM_PLATE']);
  nails.push({
    joint: '하부 깔도리 → 바닥골조',
    nail: '16d',
    count: Math.ceil(bottomPlateLen / 400),
    basis: `하부 깔도리 총길이 ${Math.round(bottomPlateLen)}mm ÷ 400mm`,
  });

  const headerLen = lengthOf(['HEADER']);
  nails.push({
    joint: '헤더 겹부재 결합',
    nail: '16d',
    count: Math.ceil((headerLen / 400) * 2),
    basis: `헤더 총길이 ${Math.round(headerLen)}mm ÷ 400mm × 2열`,
  });

  const ladderCount = countOf(['LADDER_BLOCK']);
  if (ladderCount > 0) {
    nails.push({
      joint: '래더 블로킹 → 스터드',
      nail: '16d',
      count: ladderCount * 4,
      basis: `블록 ${ladderCount}개 × 양단 2개`,
    });
  }

  const joistCount = countOf(['JOIST']);
  nails.push({
    joint: '장선 → 깔도리',
    nail: '8d',
    count: joistCount * 6,
    basis: `장선 ${joistCount}본 × 양단 3개 (엇비슷 못박기)`,
  });

  const rafterCount = countOf(['RAFTER']);
  nails.push({
    joint: '서까래 → 깔도리',
    nail: '8d',
    count: rafterCount * 3,
    basis: `서까래 ${rafterCount}본 × 3개 (별도 철물 보강 권장)`,
  });

  // 덮개 못 — 판재 1장당 가장자리 + 내부
  for (const s of sheathing) {
    const panels = s.panelCount;
    const edgeSpacing = 150;
    const fieldSpacing = 300;
    const studSpacing = 406;
    const edgePerPanel = Math.ceil((2 * (PANEL_WIDTH + PANEL_HEIGHT)) / edgeSpacing);
    const interiorSupports = Math.max(0, Math.floor(PANEL_WIDTH / studSpacing) - 1);
    const fieldPerPanel = interiorSupports * Math.ceil(PANEL_HEIGHT / fieldSpacing);
    nails.push({
      joint: `${s.target} 덮개 못박기`,
      nail: '8d',
      count: panels * (edgePerPanel + fieldPerPanel),
      basis:
        `판재 ${panels}장 × (가장자리 ${edgePerPanel}개 @${edgeSpacing}mm + ` +
        `내부 ${fieldPerPanel}개 @${fieldSpacing}mm)`,
    });
  }

  warnings.push(
    '못 수량은 못박기표를 근거로 한 개략 산정값이다. ' +
      '실제 발주 수량은 시공 상세와 여유율을 반영해 결정해야 한다.',
  );

  return {
    lumber,
    byKind,
    sheathing,
    nails,
    totalVolumeM3: totalVolume,
    totalNetVolumeM3: totalNetVolume,
    totalWeightKg: totalWeight,
    totalStockPieces,
    warnings,
  };
}
