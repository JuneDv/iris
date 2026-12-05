/**
 * 지붕 골조 생성 — 맞배(GABLE) / 평지붕(FLAT) / 외쪽(SHED)
 *
 * 맞배지붕: 용마루판 + 서까래 + 천장장선 + 칼라타이
 */

import { ROOF } from '../kds/code-data';
import { SECTIONS } from '../lumber';
import type { Member, RoofSpec } from '../model/types';
import { type FramingContext, horizontalMember } from './common';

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
  /**
   * 서까래 밑면이 처마 레벨(`zEave`)에 닿아야 하는 자리 — 중심선 경계
   * `bounds` 에서 **바깥으로 얼마나 더 나간 곳**인가 (mm).
   *
   * 보통은 벽 두께의 절반(깔도리 바깥면)이다. 다만 사재 모서리에서는 깔도리가
   * 그보다 더 뻗으므로, 실제 깔도리가 차지한 만큼을 받아 쓴다. 이 값보다
   * 안쪽은 서까래 밑면이 처마 레벨 위로 올라가므로 벽과 부딪히지 않는다.
   */
  eaveBearing = 0,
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
          // 평지붕 서까래도 장선처럼 **세워서** 건다 (춤이 수직)
          faceNormal: along === 'X' ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 },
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
  const slopeFactor = Math.sqrt(1 + spec.pitch * spec.pitch);
  /**
   * 서까래 **밑면**이 깔도리의 바깥 위 모서리를 지나게 올린다.
   *
   * 전에는 중심선이 처마 레벨을 지나게 둬서, 춤의 절반(2×8 이면 92mm)이
   * 깔도리·단부 스터드 속으로 파고들었다. 밑면이 모서리에 걸치면 그 안쪽은
   * 모두 깔도리 위로 올라가므로 벽과 부딪히지 않는다.
   * (실제로는 여기에 버드마우스 따내기가 들어가지만, 따낸 뒤 남는 형상은
   *  이 위치의 부분집합이라 부재가 겹치지 않는 쪽으로 안전하게 잡는다.)
   */
  const bearingRun = eaveBearing; // 중심선 경계에서 깔도리 바깥 끝까지
  const seatRise = (sec.d / 2) * slopeFactor; // 밑면 → 중심선 (수직 거리)
  /** 처마 끝 중심선 높이 — 밑면이 깔도리 바깥 모서리를 지나도록 */
  const zRafterStart = zEave - spec.pitch * (oh - bearingRun) + seatRise;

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
        origin: { x: from.x, y: from.y, z: zRafterStart },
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
  /**
   * 서까래는 용마루판 **옆면**에서 멈춘다.
   *
   * 전에는 용마루 중심선까지 길어서 좌우 서까래가 용마루판을 뚫고 서로를
   * 관통했다. 여기서 한 번 더 빼는 `squareCut` 은 끝면을 경사에 직각으로
   * 자른 탓에 생기는 몫이다 — 실제로는 수직(플럼컷)으로 자르지만, 지금
   * 부재 모델이 직육면체뿐이라 비스듬한 끝면을 담지 못한다. 모자라게
   * 자르는 쪽을 택한다: 재료가 조금 비는 것이 서로 뚫고 들어가는 것보다
   * 도면·물량·3D 어디에서도 덜 틀린다. (끝 따냄 모델링은 docs/todo.md)
   */
  const ridgeHalf = sec.b / 2;
  const squareCut = (sec.d / 2) * spec.pitch;
  const run = halfSpan + oh - ridgeHalf - squareCut;
  const slopeLen = run * slopeFactor;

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
        origin: { x: from.x, y: from.y, z: zRafterStart },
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

  // 천장장선 — 서까래 수평추력 저항.
  // 서까래 **옆에** 나란히 대고 못으로 친다 (같은 자리에 두면 서로 관통한다).
  // 장선이므로 춤을 세운다 — faceNormal 은 용마루 방향(두께 b)이다.
  for (const a of rafterStations) {
    const off = sec.b; // 서까래 두께만큼 옆으로
    const at = a + off;
    const from = ridgeAlongX ? { x: at, y: crossLo } : { x: crossLo, y: at };
    members.push(
      horizontalMember(ctx, {
        kind: 'CEILING_JOIST',
        section: spec.rafterSection,
        from,
        dir: ridgeAlongX ? { x: 0, y: 1 } : { x: 1, y: 0 },
        length: fullSpan,
        z: zEave + sec.d / 2,
        faceNormal: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
        ...unit,
        note: '천장장선 — 서까래 수평추력 저항 (서까래 옆면에 덧대 못침)',
      }),
    );
  }

  // 칼라타이 — 서까래 2본마다.
  // 용마루판 밑에서 멈춰야 한다. 지붕이 낮거나 물매가 급하면 0.65 자리가
  // 용마루판 높이로 올라와 서로 파고들었다 (폭이 좁은 평면에서 드러났다).
  const collarSec = SECTIONS['2x4']!;
  const ridgeBottom = ridgeLevel - sec.d;
  // 천장장선은 깔도리 위에 걸리므로 윗면이 처마 레벨 + 춤이다. 물매가 완만하면
  // 용마루판 밑면이 그보다 낮아져 둘이 같은 자리를 차지한다 — 지을 수 없는 지붕이다.
  const ceilTop = zEave + sec.d;
  if (ridgeBottom < ceilTop) {
    const needRise = 2 * sec.d;
    const needPitch = needRise / halfSpan;
    warnings.push(
      `물매 ${spec.pitch} 로는 용마루판 밑면(${Math.round(ridgeBottom - zEave)}mm)이 ` +
        `천장장선 윗면(${Math.round(sec.d)}mm)보다 낮다 — 용마루판과 천장장선이 ` +
        `같은 자리를 차지한다. 스팬 절반 ${Math.round(halfSpan)}mm 에서는 물매가 ` +
        `최소 ${needPitch.toFixed(2)} 는 돼야 하고, 그보다 완만하게 가려면 ` +
        `구조용 마룻대(ridge beam)나 트러스로 바꿔야 한다.`,
    );
  }
  const collarZ = Math.min(zEave + rise * 0.65, ridgeBottom - collarSec.d / 2);
  const collarHalf = ((ridgeLevel - collarZ) / (spec.pitch || 1)) || 0;
  for (let i = 0; i < rafterStations.length; i += 2) {
    const a = rafterStations[i]!;
    const c1 = ridgeCross - collarHalf;
    // 칼라타이도 서까래 옆면에 덧댄다 (반대쪽, 천장장선과 겹치지 않게)
    const at = a - (sec.b + collarSec.b) / 2;
    const from = ridgeAlongX ? { x: at, y: c1 } : { x: c1, y: at };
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
