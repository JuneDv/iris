/**
 * 바닥 골조 생성
 *
 * 장선은 지정 방향으로 걸치고, 그 방향에 직각인 내력벽을 중간 지지점으로 인식해
 * 스팬을 분할한다(장선이 내력벽 위에서 이어지는 실제 시공과 일치).
 */

import { FLOOR } from '../kds/code-data';
import { SECTIONS } from '../lumber';
import type { FloorSpec, Member, Pt, Vec3, WallSpec } from '../model/types';
import { wallDirection, wallLength } from '../model/geometry';
import { planBounds } from '../model/plan';
import { type FramingContext, horizontalMember } from './common';

export interface FloorFramingResult {
  members: Member[];
  warnings: string[];
  /** 산정된 최대 장선 스팬 mm */
  maxSpan: number;
}

/**
 * 장선 방향에 직각인 내력벽의 좌표를 중간 지지점으로 모은다.
 * @param along 장선 길이방향 ('X' 이면 x 좌표가 스팬 축)
 */
function supportCoords(
  walls: WallSpec[],
  along: 'X' | 'Y',
  lo: number,
  hi: number,
): number[] {
  const coords = new Set<number>([lo, hi]);
  for (const w of walls) {
    if (w.role === 'PARTITION') continue;
    if (wallLength(w) < 1) continue;
    const d = wallDirection(w);
    // 장선 길이방향이 X 이면, 지지벽은 Y 방향(= d.x ≈ 0)이어야 한다
    const perpendicular = along === 'X' ? Math.abs(d.x) < 0.02 : Math.abs(d.y) < 0.02;
    if (!perpendicular) continue;
    const c = along === 'X' ? w.start.x : w.start.y;
    if (c > lo + 1 && c < hi - 1) coords.add(c);
  }
  return [...coords].sort((a, b) => a - b);
}

export function generateFloorFraming(
  walls: WallSpec[],
  spec: FloorSpec,
  ctx: FramingContext,
  /** 바닥 골조 상단 레벨 mm (= 해당 층 벽체 하단) */
  zTopOfFloor: number,
  /** 모듈러: 이 바닥이 속한 유닛 */
  unitId?: string,
): FloorFramingResult {
  const members: Member[] = [];
  const warnings: string[] = [];
  const unit = unitId ? { unitId } : {};

  const sec = SECTIONS[spec.joistSection]!;
  const b = planBounds(walls);
  // 장선 하단 = 바닥 상단 − 장선 춤
  const zJoistBottom = zTopOfFloor - sec.d;
  const zCenter = zJoistBottom + sec.d / 2;

  const along = spec.direction; // 장선 길이방향
  const spanLo = along === 'X' ? b.minX : b.minY;
  const spanHi = along === 'X' ? b.maxX : b.maxY;
  const layLo = along === 'X' ? b.minY : b.minX;
  const layHi = along === 'X' ? b.maxY : b.maxX;

  const supports = supportCoords(walls, along, spanLo, spanHi);
  /**
   * 장선은 **세워서** 건다 — 춤(d)이 수직이다.
   *
   * `faceNormal` 은 두께(b) 방향이므로, 장선·테두리장선·블로킹 모두 수평
   * 직각방향을 줘야 한다. 전에는 깔도리처럼 `UP3` 를 줘서 b 가 수직이 되는
   * 바람에 2×10 장선이 **눕혀진 채** 서 있었다 (춤 235 가 옆으로 누워,
   * z 배치는 235 를 수직으로 잡아 둔 것과도 어긋났다). 눕힌 장선은 폭이
   * 235mm 라 옆 블로킹·테두리장선을 그대로 집어삼켰다.
   */
  const alongAxis: Pt = along === 'X' ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const crossAxis: Pt = along === 'X' ? { x: 0, y: 1 } : { x: 1, y: 0 };
  const joistFace: Vec3 = along === 'X' ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const crossFace: Vec3 = along === 'X' ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  // 테두리장선이 차지하는 두께 — 장선은 그 안쪽 면에 맞댄다 (관통하면 안 된다)
  const rimB = sec.b;

  let maxSpan = 0;
  const spacing = spec.joistSpacing;

  // 장선 — 배치 축을 따라 간격 배치, 지지점 사이 구간마다 1본
  const layStations: number[] = [];
  for (let s = layLo; s <= layHi + 1e-6; s += spacing) layStations.push(s);
  const lastLay = layStations[layStations.length - 1] ?? layLo;
  if (layHi - lastLay > 1) layStations.push(layHi);

  for (const lay of layStations) {
    for (let i = 0; i < supports.length - 1; i++) {
      const a = supports[i]!;
      const c = supports[i + 1]!;
      const span = c - a;
      if (span < 1) continue;
      maxSpan = Math.max(maxSpan, span);
      // 바깥 끝에서는 테두리장선 안쪽 면에 맞댄다 (가운데 지지점에서는 맞댐 그대로)
      const cut0 = i === 0 ? rimB / 2 : 0;
      const cut1 = i === supports.length - 2 ? rimB / 2 : 0;
      const from0 = a + cut0;
      const len = span - cut0 - cut1;
      if (len < 1) continue;
      const from = along === 'X' ? { x: from0, y: lay } : { x: lay, y: from0 };
      members.push(
        horizontalMember(ctx, {
          kind: 'JOIST',
          section: spec.joistSection,
          from,
          dir: alongAxis,
          length: len,
          z: zCenter,
          faceNormal: joistFace,
          ...unit,
          note: `바닥 장선 (스팬 ${Math.round(span)}mm)`,
        }),
      );
    }
  }

  // 테두리장선 — 장선 단부를 막는다 (장선 직각방향)
  for (const c of [spanLo, spanHi]) {
    const from = along === 'X' ? { x: c, y: layLo } : { x: layLo, y: c };
    members.push(
      horizontalMember(ctx, {
        kind: 'RIM_JOIST',
        section: spec.joistSection,
        from,
        dir: crossAxis,
        length: layHi - layLo,
        z: zCenter,
        faceNormal: crossFace,
        ...unit,
        note: '테두리장선 — 장선 단부 전도 방지 및 하부 깔도리 지지',
      }),
    );
  }

  // 바닥 블로킹 — 장선 길이방향으로 일정 간격
  const blockSpacing = FLOOR.blockingSpacing.value;
  for (let i = 0; i < supports.length - 1; i++) {
    const a = supports[i]!;
    const c = supports[i + 1]!;
    for (let z = a + blockSpacing; z < c - 1; z += blockSpacing) {
      for (let k = 0; k < layStations.length - 1; k++) {
        const p = layStations[k]!;
        const q = layStations[k + 1]!;
        const clear = q - p - sec.b;
        if (clear <= 0) continue;
        const from =
          along === 'X' ? { x: z, y: p + sec.b / 2 } : { x: p + sec.b / 2, y: z };
        members.push(
          horizontalMember(ctx, {
            kind: 'FLOOR_BLOCKING',
            section: spec.joistSection,
            from,
            dir: crossAxis,
            length: clear,
            z: zCenter,
            faceNormal: crossFace,
            ...unit,
            note: '바닥 블로킹 — 장선 횡좌굴 방지',
          }),
        );
      }
    }
  }

  // 검토
  const limit = FLOOR.maxSpanToDepth.value * sec.d;
  if (maxSpan > limit) {
    warnings.push(
      `바닥 장선 ${sec.nominal}: 최대 스팬 ${Math.round(maxSpan)}mm 가 ` +
        `개략 상한 ${Math.round(limit)}mm (춤의 ${FLOOR.maxSpanToDepth.value}배)를 초과한다. ` +
        `장선 춤을 키우거나 중간 내력벽/보를 추가해야 한다.`,
    );
  }
  if (spec.joistSpacing > FLOOR.maxJoistSpacing.value) {
    warnings.push(
      `바닥 장선 간격 ${spec.joistSpacing}mm 가 최대 간격 ` +
        `${FLOOR.maxJoistSpacing.value}mm 를 초과한다.`,
    );
  }

  return { members, warnings, maxSpan };
}
