/**
 * 지붕 골조 생성 — 맞배(GABLE) / 평지붕(FLAT) / 외쪽(SHED)
 *
 * 맞배지붕: 용마루판 + 서까래 + 천장장선 + 칼라타이
 *
 * 재단
 *   서까래 용마루쪽  수직(플럼컷) — 용마루판 옆면에 전면으로 맞댄다
 *   서까래 처마쪽    버드마우스 따냄(자리받침 + 뒷굽) 뒤 수직 처마 재단
 *   천장장선·칼라타이 서까래 윗면(지붕면)에 맞춘 사선 재단
 *
 * 전에는 끝면을 축에 직각으로만 자를 수 있어, 겹침을 피하려고 서까래를
 * 모자라게 잘라 뒀다. 이제 윤곽(framing/profile.ts)으로 비스듬한 끝면을
 * 담으므로 실제 목공과 같은 자리까지 보낸다.
 */

import { ROOF } from '../kds/code-data';
import { SECTIONS, type SectionId } from '../lumber';
import type { Member, MemberProfile, Pt2, RoofSpec, Vec3 } from '../model/types';
import { type FramingContext, horizontalMember, layoutStations } from './common';
import { cutMember, tidyPoly } from './profile';

export interface RoofBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** 처마에서 서까래가 올라탈 깔도리 — 중심선 경계 기준 */
export interface EaveBearing {
  /**
   * 중심선 경계에서 깔도리 **바깥면**까지 (mm).
   *
   * 보통은 벽 두께의 절반이다. 사재 모서리에서는 깔도리가 그보다 더 뻗으므로
   * 실제 만들어진 깔도리에서 재어 받는다.
   */
  outward: number;
  /** 깔도리 윗면 폭 — 버드마우스 자리받침이 놓일 수 있는 길이 (mm) */
  plateWidth: number;
}

export interface RoofFramingResult {
  members: Member[];
  warnings: string[];
  /** 지붕 최고 높이 mm (용마루판 윗면) */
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
  eave: EaveBearing = { outward: 0, plateWidth: 0 },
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
    // 평지붕 — 서까래를 수평 장선처럼 배치. 끝면은 직각 재단이다.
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
  const p = spec.pitch;
  const nf = Math.sqrt(1 + p * p);
  /** 춤을 **수직으로** 재면 이만큼 — 플럼컷 면의 높이다 */
  const dPlumb = sec.d * nf;

  /** 세계 좌표 만들기 — `along` 은 용마루 방향, `cross` 는 경사 방향 */
  const at = (along: number, cross: number, z: number): Vec3 =>
    ridgeAlongX ? { x: along, y: cross, z } : { x: cross, y: along, z };

  // ── 버드마우스 ────────────────────────────────────────────
  /**
   * 자리받침 길이 — 깔도리 윗면에 얹히는 수평 길이.
   *
   * 따냄 깊이는 `자리받침 × 물매` 다. 깔도리 윗면을 다 덮고 싶지만, 그러면
   * 물매가 급할 때 따냄이 춤의 1/3 을 넘어 서까래 끝이 전단에 진다. 둘 중
   * 작은 쪽을 쓴다 — 짧아진 자리받침은 깔도리 **바깥쪽**에 놓고, 그 안쪽은
   * 서까래 밑면이 깔도리 위로 떠오르므로 부딪히지 않는다.
   */
  const maxNotch = sec.d * ROOF.maxBirdsmouthRatio.value;
  let seatLen = p > 1e-6 ? Math.min(eave.plateWidth, maxNotch / p) : eave.plateWidth;
  if (seatLen > 0 && seatLen < ROOF.minBearingLength.value - 1e-6) {
    warnings.push(
      `버드마우스 자리받침이 ${Math.round(seatLen)}mm 로 최소 지지길이 ` +
        `${ROOF.minBearingLength.value}mm 보다 짧다 — 물매 ${p} 에서 따냄을 ` +
        `춤의 ${(ROOF.maxBirdsmouthRatio.value * 100).toFixed(0)}% 안에 두려면 ` +
        `이만큼밖에 못 얹는다. 서까래 춤을 키우거나 물매를 낮춰야 한다.`,
    );
  }
  const notch = p * seatLen;

  /**
   * 서까래 하나를 만든다.
   *
   * 경사면 안의 2D 좌표 `(t, z)` 로 윤곽을 그린 뒤 부재 지역좌표로 옮긴다.
   * `t` 는 깔도리 바깥면에서 용마루쪽으로 재는 수평거리다 — 목공이 자를 때
   * 쓰는 좌표(수평 run · 수직 높이)가 그대로라서 검산이 쉽다.
   */
  const makeRafter = (
    along: number,
    dirSign: number,
    wallOuterCross: number,
    tRidge: number,
    tTail: number,
    note: string,
  ): Member | null => {
    const dirCross = ridgeAlongX ? { x: 0, y: dirSign } : { x: dirSign, y: 0 };
    const axis: Vec3 = { x: dirCross.x / nf, y: dirCross.y / nf, z: p / nf };
    const faceNormal: Vec3 = ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    // 춤 방향 = axis × faceNormal
    const third: Vec3 = {
      x: axis.y * faceNormal.z - axis.z * faceNormal.y,
      y: axis.z * faceNormal.x - axis.x * faceNormal.z,
      z: axis.x * faceNormal.y - axis.y * faceNormal.x,
    };
    // (t, z) 평면에서 본 축·춤 방향 — t 축의 세계 방향이 dirCross 다
    const e1: Pt2 = { x: axis.x * dirCross.x + axis.y * dirCross.y, y: axis.z };
    const e2: Pt2 = { x: third.x * dirCross.x + third.y * dirCross.y, y: third.z };

    const zBot = (t: number): number => zEave - notch + p * t;
    const tail = Math.min(tTail, 0);
    const vs: Pt2[] = [
      { x: tRidge, y: zBot(tRidge) + dPlumb }, // 용마루쪽 윗점
      { x: tRidge, y: zBot(tRidge) }, //            용마루쪽 아랫점 (플럼컷)
      { x: seatLen, y: zEave }, //                  자리받침 안쪽 끝
      { x: 0, y: zEave }, //                        자리받침 바깥 끝 = 뒷굽 윗점
      { x: 0, y: zEave - notch }, //                뒷굽 아랫점
      { x: tail, y: zBot(tail) }, //                처마 끝 아랫점
      { x: tail, y: zBot(tail) + dPlumb }, //       처마 끝 윗점 (플럼컷)
    ];
    // (t, z) → 부재 지역좌표 (s 축방향, v 춤방향)
    const sv = vs.map((q) => ({
      x: q.x * e1.x + q.y * e1.y,
      y: q.x * e2.x + q.y * e2.y,
    }));
    let sMin = Infinity;
    let sMax = -Infinity;
    let vMin = Infinity;
    for (const q of sv) {
      sMin = Math.min(sMin, q.x);
      sMax = Math.max(sMax, q.x);
      vMin = Math.min(vMin, q.y);
    }
    const length = sMax - sMin;
    if (!(length > 1)) return null;
    const vShift = vMin + sec.d / 2;
    const outline = tidyPoly(sv.map((q) => ({ x: q.x - sMin, y: q.y - vShift })));
    if (outline.length < 3) return null;
    // 지역좌표 (0,0) 이 놓일 (t, z) 자리 — e1·e2 가 정규직교라 내적으로 되돌린다
    const t0 = sMin * e1.x + vShift * e2.x;
    const z0 = sMin * e1.y + vShift * e2.y;
    const profile: MemberProfile = { extrude: 'B', outline };
    return {
      id: ctx.ids.next('RAFTER'),
      kind: 'RAFTER',
      section: spec.rafterSection,
      length,
      origin: at(along, wallOuterCross + dirSign * t0, z0),
      axis,
      faceNormal,
      storey: ctx.storey,
      profile,
      ...unit,
      note,
    };
  };

  if (spec.kind === 'SHED') {
    const rise = p * fullSpan;
    const dirSign = 1;
    const wallOuter = crossLo - eave.outward;
    // 높은 쪽 벽 위를 그대로 지나간다 — 그 벽은 이만큼 높여 세워야 한다
    const highGap = rise;
    const tRidge = fullSpan + eave.outward + oh;
    const tTail = eave.outward - oh;
    for (let a = alongLo; a <= alongHi + 1e-6; a += spec.rafterSpacing) {
      const m = makeRafter(a, dirSign, wallOuter, tRidge, tTail, '외쪽지붕 서까래');
      if (m) members.push(m);
    }
    if (highGap > 1) {
      warnings.push(
        `외쪽지붕은 높은 쪽 벽을 ${Math.round(highGap)}mm 더 높여 세워야 한다 — ` +
          `지금 모형은 두 벽을 같은 높이(${Math.round(zEave)}mm)로 두므로 높은 쪽에서 ` +
          `서까래와 깔도리 사이가 그만큼 벌어진다. 높은 쪽 벽 높이를 따로 ` +
          `받는 것은 아직 안 들어갔다.`,
      );
    }
    return { members, warnings, ridgeLevel: zEave + rise + sec.d };
  }

  // ── 맞배지붕 ──────────────────────────────────────────────
  const halfSpan = fullSpan / 2;
  const ridgeCross = (crossLo + crossHi) / 2;

  /**
   * 용마루판 단면 — 서까래 플럼컷 면을 **다 받아야** 한다.
   *
   * 경사부재를 수직으로 자르면 끝면 높이가 춤보다 커진다(춤 × √(1+물매²)).
   * 같은 단면을 쓰면 서까래 끝이 용마루판 위아래로 삐져나가 못을 칠 자리가
   * 없다. 춤이 충분한 단면으로 한 치수 올린다.
   */
  const ridgeSection = pickRidgeSection(spec.rafterSection, dPlumb);
  const ridgeSec = SECTIONS[ridgeSection]!;
  if (ridgeSec.d + 1e-6 < dPlumb) {
    warnings.push(
      `물매 ${p} 에서 서까래 ${sec.nominal} 의 플럼컷 면 높이가 ` +
        `${Math.round(dPlumb)}mm 인데, 쓸 수 있는 가장 큰 용마루판이 ` +
        `${ridgeSec.nominal}(${ridgeSec.d}mm)다 — 끝면을 다 받지 못한다. ` +
        `구조용 마룻대(ridge beam)나 트러스로 바꿔야 한다.`,
    );
  }
  /**
   * 용마루판이 서까래보다 한 치수 큰 것은 이상한 일이 아니라 **늘 그렇다** —
   * 플럼컷 면 높이 `춤 × √(1+물매²)` 가 춤보다 언제나 크기 때문이다.
   * 경고로 매번 띄우면 경고를 안 읽게 되므로 부재 메모로만 남긴다.
   */
  const ridgeNote =
    ridgeSection === spec.rafterSection
      ? '용마루판 — 서까래 플럼컷 면을 받는다'
      : `용마루판 — 서까래 ${sec.nominal} 의 플럼컷 면 높이 ` +
        `${Math.round(dPlumb)}mm 를 받으려면 ${ridgeSec.nominal} 가 필요하다`;

  const tRidgeFace = halfSpan + eave.outward - ridgeSec.b / 2;
  const tTail = eave.outward - oh;
  if (seatLen > tRidgeFace * 0.5) {
    const was = seatLen;
    seatLen = Math.max(tRidgeFace * 0.5, 0);
    warnings.push(
      `스팬이 좁아 버드마우스 자리받침 ${Math.round(was)}mm 를 ` +
        `${Math.round(seatLen)}mm 로 줄였다 — 자리받침이 서까래 절반을 넘으면 ` +
        `안 된다.`,
    );
  }

  /** 용마루판 옆면에서 서까래 윗점 높이 — 지붕 최고 높이다 */
  const zRidgeTop = zEave - notch + p * tRidgeFace + dPlumb;
  const ridgeLevel = zRidgeTop;

  const rafterStations = layoutStations(alongLo, alongHi, spec.rafterSpacing, sec.b);

  // 서까래 (양쪽 경사면)
  for (const a of rafterStations) {
    for (const side of [-1, 1] as const) {
      const dirSign = side === -1 ? 1 : -1;
      const wallOuter = side === -1 ? crossLo - eave.outward : crossHi + eave.outward;
      const m = makeRafter(
        a,
        dirSign,
        wallOuter,
        tRidgeFace,
        tTail,
        '맞배지붕 서까래 — 용마루쪽 플럼컷, 처마에 버드마우스',
      );
      if (m) members.push(m);
    }
  }

  // 용마루판 — 윗면을 서까래 윗점에 맞춘다
  {
    const from = ridgeAlongX
      ? { x: alongLo, y: ridgeCross }
      : { x: ridgeCross, y: alongLo };
    members.push({
      id: ctx.ids.next('RIDGE_BOARD'),
      kind: 'RIDGE_BOARD',
      section: ridgeSection,
      length: alongHi - alongLo,
      origin: { x: from.x, y: from.y, z: zRidgeTop - ridgeSec.d / 2 },
      axis: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
      faceNormal: ridgeAlongX ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 },
      storey: ctx.storey,
      ...unit,
      note: ridgeNote,
    });
  }

  /**
   * 지붕면(서까래 윗면) 평면 — 이 위로 올라가는 재료는 다 잘라낸다.
   *
   * 천장장선과 칼라타이는 서까래 **옆면**에 덧대 못을 치므로 서까래와는
   * 부딪히지 않지만, 끝이 지붕면 위로 솟으면 덮개를 깔 수 없다. 실제 목공도
   * 이 선에 맞춰 비스듬히 자른다.
   */
  const roofTopPlane = (side: -1 | 1): { q: Vec3; n: Vec3 } => {
    const dirSign = side === -1 ? 1 : -1;
    const wallOuter = side === -1 ? crossLo - eave.outward : crossHi + eave.outward;
    // t = 0 (깔도리 바깥면) 에서 서까래 윗면이 지나는 점
    const q = at(alongLo, wallOuter, zEave - notch + dPlumb);
    // 지붕면 바깥(위)쪽 법선 — 버리는 쪽이다
    const nc = -dirSign * p;
    return { q, n: ridgeAlongX ? { x: 0, y: nc, z: 1 } : { x: nc, y: 0, z: 1 } };
  };
  const roofPlanes = [roofTopPlane(-1), roofTopPlane(1)];
  /** 지붕면이 높이 z 를 지나는 cross 좌표 (side 쪽) */
  const crossAtRoofZ = (side: -1 | 1, z: number): number => {
    const dirSign = side === -1 ? 1 : -1;
    const wallOuter = side === -1 ? crossLo - eave.outward : crossHi + eave.outward;
    const t = (z - (zEave - notch + dPlumb)) / (p || 1e-9);
    return wallOuter + dirSign * t;
  };

  // 천장장선 — 서까래 수평추력 저항.
  // 서까래 **옆에** 나란히 대고 못으로 친다 (같은 자리에 두면 서로 관통한다).
  // 장선이므로 춤을 세운다 — faceNormal 은 용마루 방향(두께 b)이다.
  // 깔도리 바깥면까지 내보내 지지길이를 벌고, 지붕면 위로 솟는 윗모서리는
  // 비스듬히 잘라낸다.
  let joistCut = 0;
  for (const a of rafterStations) {
    const off = sec.b; // 서까래 두께만큼 옆으로
    const lo = crossLo - eave.outward;
    const hi = crossHi + eave.outward;
    const from = ridgeAlongX ? { x: a + off, y: lo } : { x: lo, y: a + off };
    const raw = horizontalMember(ctx, {
      kind: 'CEILING_JOIST',
      section: spec.rafterSection,
      from,
      dir: ridgeAlongX ? { x: 0, y: 1 } : { x: 1, y: 0 },
      length: hi - lo,
      z: zEave + sec.d / 2,
      faceNormal: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
      ...unit,
      note: '천장장선 — 서까래 수평추력 저항 (서까래 옆면에 덧대 못침)',
    });
    const cut = cutMember(raw, roofPlanes);
    if (cut) members.push(cut);
    else joistCut += 1;
  }
  if (joistCut > 0) {
    warnings.push(
      `천장장선 ${joistCut} 본이 지붕면 아래로 들어가지 못한다 — 물매 ${p} 와 ` +
        `서까래 춤 ${sec.d}mm 로는 처마에서 지붕면이 천장장선 밑면보다 낮다. ` +
        `물매를 올리거나 서까래 춤을 키워야 한다.`,
    );
  }

  // 칼라타이 — 서까래 2본마다, 서까래 옆면(천장장선 반대쪽)에 덧댄다.
  // 용마루판 밑에서 멈춰야 한다.
  const collarSec = SECTIONS['2x4']!;
  const ridgeBottom = zRidgeTop - ridgeSec.d;
  const ceilTop = zEave + sec.d;
  if (ridgeBottom < ceilTop) {
    warnings.push(
      `물매 ${p} 로는 용마루판 밑면(처마에서 ${Math.round(ridgeBottom - zEave)}mm)이 ` +
        `천장장선 윗면(${Math.round(sec.d)}mm)보다 낮다 — 용마루판과 천장장선이 ` +
        `같은 자리를 차지한다. 구조용 마룻대(ridge beam)나 트러스로 바꿔야 한다.`,
    );
  }
  const collarZ = Math.min(zEave + (zRidgeTop - zEave) * 0.65, ridgeBottom - collarSec.d / 2);
  // 끝 밑모서리가 지붕면에 닿는 자리까지 내보낸 뒤 지붕면으로 자른다 —
  // 그러면 끝면이 지붕면과 나란해진다 (실제 칼라타이 재단과 같다).
  // 물매가 완만하면 이 자리가 벽 밖으로 나간다 — 칼라타이는 벽 안에 둔다
  const cLo = Math.max(crossAtRoofZ(-1, collarZ - collarSec.d / 2), crossLo);
  const cHi = Math.min(crossAtRoofZ(1, collarZ - collarSec.d / 2), crossHi);
  let collarCut = 0;
  /**
   * 물매가 완만하면 용마루판 밑면이 낮아 칼라타이 자리가 깔도리 아래로
   * 내려간다. 그런 칼라타이는 **걸 수 없다** — 비슷하게 그려 놓는 것이
   * 가장 나쁘므로 빼고 까닭을 댄다.
   */
  const collarFits = collarZ - collarSec.d / 2 >= zEave - 1e-6;
  if (!collarFits) {
    warnings.push(
      `칼라타이를 걸 자리가 없다 — 물매 ${p} 에서 용마루판 밑면이 낮아 ` +
        `칼라타이가 깔도리(처마 레벨 ${Math.round(zEave)}mm) 아래로 내려간다. ` +
        `물매를 올리거나 구조용 마룻대(ridge beam)·트러스로 바꿔야 한다.`,
    );
  }
  for (let i = 0; collarFits && i < rafterStations.length; i += 2) {
    const a = rafterStations[i]!;
    const length = cHi - cLo;
    if (length < 100) continue;
    const off = -(sec.b + collarSec.b) / 2;
    const from = ridgeAlongX ? { x: a + off, y: cLo } : { x: cLo, y: a + off };
    const raw = horizontalMember(ctx, {
      kind: 'COLLAR_TIE',
      section: '2x4',
      from,
      dir: ridgeAlongX ? { x: 0, y: 1 } : { x: 1, y: 0 },
      length,
      z: collarZ,
      faceNormal: ridgeAlongX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 },
      ...unit,
      note: '칼라타이 — 양끝을 지붕면에 맞춰 사선 재단',
    });
    const cut = cutMember(raw, roofPlanes);
    if (cut) members.push(cut);
    else collarCut += 1;
  }
  if (collarCut > 0) {
    warnings.push(`칼라타이 ${collarCut} 본이 지붕면 안에 들어가지 못해 빠졌다.`);
  }

  return { members, warnings, ridgeLevel };
}

/**
 * 서까래 플럼컷 면(높이 `need`)을 다 받을 수 있는 가장 작은 용마루판 단면.
 *
 * 두께는 서까래와 같은 계열로 맞추고 춤만 올린다. 더 큰 것이 없으면 가장
 * 큰 것을 주고, 부르는 쪽에서 경고를 낸다.
 */
function pickRidgeSection(rafter: SectionId, need: number): SectionId {
  const base = SECTIONS[rafter]!;
  const family = (Object.values(SECTIONS) as (typeof base)[])
    .filter((s) => Math.abs(s.b - base.b) < 1e-6)
    .sort((a, c) => a.d - c.d);
  const fit = family.find((s) => s.d + 1e-6 >= need);
  if (fit) return fit.id;
  const biggest = family[family.length - 1];
  return biggest ? biggest.id : rafter;
}
