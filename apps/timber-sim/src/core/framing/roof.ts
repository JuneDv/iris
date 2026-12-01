/**
 * 지붕 골조 생성 — 맞배(GABLE) / 평지붕(FLAT) / 외쪽(SHED)
 *
 * 맞배지붕: 용마루판 + 서까래 + 천장장선 + 칼라타이
 */

import { ROOF } from '../kds/code-data';
import { SECTIONS } from '../lumber';
import type { Member, RoofSpec } from '../model/types';
import { type FramingContext, horizontalMember, UP3 } from './common';

export interface RoofBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface RoofFramingResult {
  members: Member[];
  warnings: string[];
  /** 용마루 레벨 mm */
  ridgeLevel: number;
}

export function generateRoofFraming(
  bounds: RoofBounds,
  spec: RoofSpec,
  ctx: FramingContext,
  /** 최상층 벽체 상단 레벨 = 처마 레벨 */
  zEave: number,
  /** 모듈러: 이 지붕이 올라가는 유닛 */
  unitId?: string,
): RoofFramingResult {
  const members: Member[] = [];
  const warnings: string[] = [];
  const b = bounds;
  const unit = unitId ? { unitId } : {};
  const sec = SECTIONS[spec.rafterSection]!;

  if (spec.pitch < ROOF.minPitch.value || spec.pitch > ROOF.maxPitch.value) {
    warnings.push(
      `지붕 물매 ${spec.pitch} 가 허용 범위 ` +
        `${ROOF.minPitch.value} ~ ${ROOF.maxPitch.value} 를 벗어난다.`,
    );
  }
  if (spec.rafterSpacing > ROOF.maxRafterSpacing.value) {
    warnings.push(
      `서까래 간격 ${spec.rafterSpacing}mm 가 최대 간격 ` +
        `${ROOF.maxRafterSpacing.value}mm 를 초과한다.`,
    );
  }

  if ((spec.kind as string) === 'NONE') {
    return { members, warnings, ridgeLevel: zEave };
  }

  if (spec.kind === 'FLAT') {
    // 평지붕 — 서까래를 수평 장선처럼 배치
    const along = spec.ridgeDirection === 'X' ? 'Y' : 'X';
    const spanLo = along === 'X' ? b.minX : b.minY;
    const spanHi = along === 'X' ? b.maxX : b.maxY;
    const layLo = along === 'X' ? b.minY : b.minX;
    const layHi = along === 'X' ? b.maxY : b.maxX;
    for (let lay = layLo; lay <= layHi + 1e-6; lay += spec.rafterSpacing) {
      const from = along === 'X' ? { x: spanLo, y: lay } : { x: lay, y: spanLo };
      members.push(
        horizontalMember(ctx, {
          kind: 'RAFTER',
          section: spec.rafterSection,
          from,
          dir: along === 'X' ? { x: 1, y: 0 } : { x: 0, y: 1 },
          length: spanHi - spanLo,
          z: zEave + sec.d / 2,
          faceNormal: UP3,
          ...unit,
          note: '평지붕 서까래',
        }),
      );
    }
    return { members, warnings, ridgeLevel: zEave + sec.d };
  }

  // 용마루 방향 X → 서까래는 Y 방향 경사
  const ridgeAlongX = spec.ridgeDirection === 'X';
  const crossLo = ridgeAlongX ? b.minY : b.minX;
  const crossHi = ridgeAlongX ? b.maxY : b.maxX;
  const alongLo = ridgeAlongX ? b.minX : b.minY;
  const alongHi = ridgeAlongX ? b.maxX : b.maxY;

  const fullSpan = crossHi - crossLo;
  const oh = spec.overhang;

  if (spec.kind === 'SHED') {
    const rise = spec.pitch * fullSpan;
    const run = fullSpan + 2 * oh;
    const slopeLen = run * Math.sqrt(1 + spec.pitch * spec.pitch);
    const dirCross = ridgeAlongX ? { x: 0, y: 1 } : { x: 1, y: 0 };
    for (let a = alongLo; a <= alongHi + 1e-6; a += spec.rafterSpacing) {
      const startCross = crossLo - oh;
      const from = ridgeAlongX ? { x: a, y: startCross } : { x: startCross, y: a };
      members.push({
        id: ctx.ids.next('RAFTER'),
        kind: 'RAFTER',
        section: spec.rafterSection,
        length: slopeLen,
        origin: { x: from.x, y: from.y, z: zEave - spec.pitch * oh },
        axis: normalizeSloped(dirCross, spec.pitch),
        faceNormal: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
        storey: ctx.storey,
        ...unit,
        note: '외쪽지붕 서까래',
      });
    }
    return { members, warnings, ridgeLevel: zEave + rise };
  }

  // ── 맞배지붕 ──────────────────────────────────────────────
  const halfSpan = fullSpan / 2;
  const ridgeCross = (crossLo + crossHi) / 2;
  const rise = spec.pitch * halfSpan;
  const ridgeLevel = zEave + rise;
  const run = halfSpan + oh;
  const slopeLen = run * Math.sqrt(1 + spec.pitch * spec.pitch);

  const rafterStations: number[] = [];
  for (let a = alongLo; a <= alongHi + 1e-6; a += spec.rafterSpacing) rafterStations.push(a);
  const lastA = rafterStations[rafterStations.length - 1] ?? alongLo;
  if (alongHi - lastA > 1) rafterStations.push(alongHi);

  // 서까래 (양쪽 경사면)
  for (const a of rafterStations) {
    for (const side of [-1, 1] as const) {
      // side = -1: 낮은 좌표쪽 처마에서 용마루로 올라감
      const eaveCross = side === -1 ? crossLo - oh : crossHi + oh;
      const dirSign = side === -1 ? 1 : -1;
      const dirCross = ridgeAlongX
        ? { x: 0, y: dirSign }
        : { x: dirSign, y: 0 };
      const from = ridgeAlongX ? { x: a, y: eaveCross } : { x: eaveCross, y: a };
      members.push({
        id: ctx.ids.next('RAFTER'),
        kind: 'RAFTER',
        section: spec.rafterSection,
        length: slopeLen,
        origin: { x: from.x, y: from.y, z: zEave - spec.pitch * oh },
        axis: normalizeSloped(dirCross, spec.pitch),
        faceNormal: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
        storey: ctx.storey,
        ...unit,
        note: `맞배지붕 서까래 (경사길이 ${Math.round(slopeLen)}mm)`,
      });
    }
  }

  // 용마루판
  {
    const from = ridgeAlongX
      ? { x: alongLo, y: ridgeCross }
      : { x: ridgeCross, y: alongLo };
    members.push({
      id: ctx.ids.next('RIDGE_BOARD'),
      kind: 'RIDGE_BOARD',
      section: spec.rafterSection,
      length: alongHi - alongLo,
      origin: { x: from.x, y: from.y, z: ridgeLevel - SECTIONS[spec.rafterSection]!.d / 2 },
      axis: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
      faceNormal: ridgeAlongX ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 },
      storey: ctx.storey,
      ...unit,
      note: '용마루판',
    });
  }

  // 천장장선 — 서까래 수평추력 저항
  for (const a of rafterStations) {
    const from = ridgeAlongX ? { x: a, y: crossLo } : { x: crossLo, y: a };
    members.push(
      horizontalMember(ctx, {
        kind: 'CEILING_JOIST',
        section: spec.rafterSection,
        from,
        dir: ridgeAlongX ? { x: 0, y: 1 } : { x: 1, y: 0 },
        length: fullSpan,
        z: zEave + SECTIONS[spec.rafterSection]!.d / 2,
        faceNormal: UP3,
        ...unit,
        note: '천장장선 — 서까래 수평추력 저항',
      }),
    );
  }

  // 칼라타이 — 서까래 2본마다
  const collarZ = zEave + rise * 0.65;
  const collarHalf = ((ridgeLevel - collarZ) / (spec.pitch || 1)) || 0;
  for (let i = 0; i < rafterStations.length; i += 2) {
    const a = rafterStations[i]!;
    const c1 = ridgeCross - collarHalf;
    const from = ridgeAlongX ? { x: a, y: c1 } : { x: c1, y: a };
    const length = collarHalf * 2;
    if (length < 100) continue;
    members.push(
      horizontalMember(ctx, {
        kind: 'COLLAR_TIE',
        section: '2x4',
        from,
        dir: ridgeAlongX ? { x: 0, y: 1 } : { x: 1, y: 0 },
        length,
        z: collarZ,
        faceNormal: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
        ...unit,
        note: '칼라타이',
      }),
    );
  }

  return { members, warnings, ridgeLevel };
}

function normalizeSloped(
  dirCross: { x: number; y: number },
  pitch: number,
): { x: number; y: number; z: number } {
  const n = Math.sqrt(1 + pitch * pitch);
  return { x: dirCross.x / n, y: dirCross.y / n, z: pitch / n };
}
