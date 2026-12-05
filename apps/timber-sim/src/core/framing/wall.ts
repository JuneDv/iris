/**
 * 벽체 골조 생성
 *
 * 생성 부재
 *   하부 깔도리 / 상부 깔도리(이중)
 *   스터드 (중심선 start 기준 간격 배치, 접합부·개구부 금지구간은 건너뜀)
 *   개구부: 헤더, 킹스터드, 트리머(재크스터드), 창대, 상·하부 크리플
 *
 * 깔도리 길이는 접합부에서 계산된 연장량(WallAdjust)을 반영한다.
 */

import { OPENING, WALL } from '../kds/code-data';
import { SECTIONS, type SectionId } from '../lumber';
import type { Member, Opening, WallSpec } from '../model/types';
import { perp, wallDirection, wallLength } from '../model/geometry';
import {
  type FramingContext,
  type Interval,
  horizontalMember,
  mergeIntervals,
  overlapsAny,
  plateThickness,
  UP3,
  verticalMember,
  wallPoint,
} from './common';
import type { WallAdjust } from './junction';
import { lift } from '../model/geometry';

export interface WallFramingResult {
  members: Member[];
  warnings: string[];
}

function trimmerCount(width: number): number {
  const table = OPENING.trimmerCountByWidth.value;
  for (const row of table) {
    if (width <= row.maxWidth) return row.count;
  }
  return table[table.length - 1]?.count ?? 1;
}

function headerSpec(width: number): { section: SectionId; plies: number } | null {
  const table = OPENING.headerSectionByWidth.value;
  for (const row of table) {
    if (width <= row.maxWidth) return { section: row.section, plies: row.plies };
  }
  return null;
}

export function generateWallFraming(
  w: WallSpec,
  ctx: FramingContext,
  reserved: Interval[],
  adjust: WallAdjust,
): WallFramingResult {
  const members: Member[] = [];
  const warnings: string[] = [];

  const L = wallLength(w);
  const dir = wallDirection(w);
  const normal = perp(dir);
  const studSec = SECTIONS[w.studSection]!;
  const b = studSec.b;
  const plateB = plateThickness(w.studSection);
  const bottomPlies = WALL.bottomPlatePlies.value;
  const topPlies = WALL.topPlatePlies.value;

  const zWallBottom = ctx.zBase;
  const zWallTop = ctx.zBase + ctx.wallHeight;
  const zStudBottom = zWallBottom + plateB * bottomPlies;
  const zStudTop = zWallTop - plateB * topPlies;
  const studLen = zStudTop - zStudBottom;

  if (studLen <= 0) {
    warnings.push(
      `벽 ${w.id}: 벽 높이 ${ctx.wallHeight}mm 가 깔도리 두께 합계보다 작아 ` +
        `스터드를 배치할 수 없다.`,
    );
    return { members, warnings };
  }

  if (ctx.wallHeight > WALL.maxStudHeight.value) {
    warnings.push(
      `벽 ${w.id}: 벽 높이 ${ctx.wallHeight}mm 가 스터드 1본 최대 높이 ` +
        `${WALL.maxStudHeight.value}mm 를 초과한다. 세로좌굴 검토와 중간 블로킹이 필요하다.`,
    );
  }

  if (w.studSpacing > WALL.maxStudSpacing.value) {
    warnings.push(
      `벽 ${w.id}: 스터드 간격 ${w.studSpacing}mm 가 최대 간격 ` +
        `${WALL.maxStudSpacing.value}mm 를 초과한다.`,
    );
  }

  const unit = w.unitId ? { unitId: w.unitId } : {};

  // ── 깔도리 ────────────────────────────────────────────────
  for (let i = 0; i < bottomPlies; i++) {
    const s0 = -adjust.start.bottom;
    const length = L + adjust.start.bottom + adjust.end.bottom;
    if (length <= 0) continue;
    members.push(
      horizontalMember(ctx, {
        kind: 'BOTTOM_PLATE',
        section: w.studSection,
        from: wallPoint(w.start, dir, s0, 0),
        dir,
        length,
        z: zWallBottom + plateB * i + plateB / 2,
        faceNormal: UP3,
        wallId: w.id,
        ...unit,
        note: bottomPlies > 1 ? `하부 깔도리 ${i + 1}/${bottomPlies}겹` : '하부 깔도리',
      }),
    );
  }

  for (let ply = 0; ply < topPlies; ply++) {
    const s0 = -(adjust.start.top[ply] ?? 0);
    const length = L + (adjust.start.top[ply] ?? 0) + (adjust.end.top[ply] ?? 0);
    if (length <= 0) continue;
    members.push(
      horizontalMember(ctx, {
        kind: 'TOP_PLATE',
        section: w.studSection,
        from: wallPoint(w.start, dir, s0, 0),
        dir,
        length,
        z: zWallTop - plateB * (topPlies - ply) + plateB / 2,
        faceNormal: UP3,
        wallId: w.id,
        ...unit,
        note:
          ply === topPlies - 1
            ? `상부 깔도리 위겹 — 접합부에서 교차벽과 겹쳐 물려 수평 연속성 확보`
            : `상부 깔도리 아래겹`,
      }),
    );
  }

  // ── 개구부 ────────────────────────────────────────────────
  const blocked: Interval[] = [...reserved];
  /** 개구부 상부/하부 크리플을 놓을 구간 */
  const crippleZones: {
    opening: Opening;
    from: number;
    to: number;
    headerTop: number;
    sillBottom: number | null;
  }[] = [];

  for (const o of [...w.openings].sort((a, p) => a.offset - p.offset)) {
    const roughStart = o.offset;
    const roughEnd = o.offset + o.width;
    const tc = trimmerCount(o.width);
    const kc = OPENING.kingStudCount.value;

    const hdr = headerSpec(o.width);
    if (!hdr) {
      warnings.push(
        `벽 ${w.id} 개구부 ${o.id}: 폭 ${o.width}mm 에 대응하는 헤더 단면표가 없다. ` +
          `헤더를 별도 구조계산(휨·전단·처짐)으로 결정해야 한다.`,
      );
      continue;
    }
    const hdrSec = SECTIONS[hdr.section]!;

    // 트리머 (헤더를 받치는 재크스터드)
    for (let side = 0; side < 2; side++) {
      const sgn = side === 0 ? -1 : 1;
      const base = side === 0 ? roughStart : roughEnd;
      for (let i = 0; i < tc; i++) {
        const center = base + sgn * (b / 2 + i * b);
        members.push(
          verticalMember(ctx, {
            kind: 'TRIMMER',
            section: w.studSection,
            at: wallPoint(w.start, dir, center, 0),
            zBottom: zStudBottom,
            length: zWallBottom + o.sillHeight + o.height - zStudBottom,
            faceDir: dir,
            wallId: w.id,
            ...unit,
            note: `개구부 ${o.id} 트리머 ${i + 1}/${tc} — 헤더 단부 지압 전달`,
          }),
        );
      }
      // 킹스터드
      for (let i = 0; i < kc; i++) {
        const center = base + sgn * (tc * b + b / 2 + i * b);
        members.push(
          verticalMember(ctx, {
            kind: 'KING_STUD',
            section: w.studSection,
            at: wallPoint(w.start, dir, center, 0),
            zBottom: zStudBottom,
            length: studLen,
            faceDir: dir,
            wallId: w.id,
            ...unit,
            note: `개구부 ${o.id} 킹스터드`,
          }),
        );
      }
    }

    // 헤더
    const headerBottom = zWallBottom + o.sillHeight + o.height;
    const headerTop = headerBottom + hdrSec.d;
    const headerFrom = roughStart - tc * b;
    const headerLen = o.width + 2 * tc * b;
    const totalPlyThickness = hdr.plies * hdrSec.b;
    for (let i = 0; i < hdr.plies; i++) {
      const offset = -totalPlyThickness / 2 + hdrSec.b / 2 + i * hdrSec.b;
      members.push(
        horizontalMember(ctx, {
          kind: 'HEADER',
          section: hdr.section,
          from: wallPoint(w.start, dir, headerFrom, offset),
          dir,
          length: headerLen,
          z: headerBottom + hdrSec.d / 2,
          faceNormal: lift(normal),
          wallId: w.id,
          ...unit,
          note: `개구부 ${o.id} 헤더 ${i + 1}/${hdr.plies}겹 (${hdrSec.nominal})`,
        }),
      );
    }

    if (headerTop > zStudTop + 1) {
      warnings.push(
        `벽 ${w.id} 개구부 ${o.id}: 헤더 상단(${Math.round(headerTop - zWallBottom)}mm)이 ` +
          `상부 깔도리 하단(${Math.round(zStudTop - zWallBottom)}mm)을 넘는다. ` +
          `개구부 높이를 낮추거나 헤더 단면을 줄여야 한다.`,
      );
    }

    // 창대 (문은 없음)
    let sillBottom: number | null = null;
    if (o.kind === 'WINDOW' && o.sillHeight > 0) {
      const plies = OPENING.sillPlies.value;
      sillBottom = zWallBottom + o.sillHeight - plateB * plies;
      for (let i = 0; i < plies; i++) {
        members.push(
          horizontalMember(ctx, {
            kind: 'SILL',
            section: w.studSection,
            from: wallPoint(w.start, dir, roughStart, 0),
            dir,
            length: o.width,
            z: sillBottom + plateB * i + plateB / 2,
            faceNormal: UP3,
            wallId: w.id,
            ...unit,
            note: `개구부 ${o.id} 창대 ${i + 1}/${plies}겹`,
          }),
        );
      }
    }

    crippleZones.push({
      opening: o,
      from: roughStart,
      to: roughEnd,
      headerTop,
      sillBottom,
    });

    blocked.push([
      roughStart - (tc + kc) * b - 1,
      roughEnd + (tc + kc) * b + 1,
    ]);
  }

  const blockedMerged = mergeIntervals(blocked);

  /**
   * 이 벽이 실제로 차지하는 구간 — 하부 깔도리가 깔린 만큼이다.
   *
   * 벽은 중심선으로 그리지만 모서리·T 교차에서는 한쪽이 관통하고 다른 쪽이
   * 맞댄다. 맞대는 쪽은 깔도리가 상대 벽 두께의 절반만큼 물러나므로
   * (`adjust.*.bottom` 이 음수), 중심선 기준 0~L 을 그대로 쓰면 **깔도리도
   * 없는 자리에 스터드가 서고 그 스터드가 상대 벽 속을 파고든다.**
   * 스터드는 반드시 제 깔도리 위에 서야 한다.
   */
  const plateFrom = -adjust.start.bottom;
  const plateTo = L + adjust.end.bottom;
  const onPlate = (center: number): boolean =>
    center - b / 2 >= plateFrom - 1e-6 && center + b / 2 <= plateTo + 1e-6;

  // ── 스터드 (정규 배치) ────────────────────────────────────
  const spacing = w.studSpacing;
  const gridStations: number[] = [];
  for (let s = 0; s <= L + 1e-6; s += spacing) gridStations.push(s);
  // 마지막 스터드가 벽 끝에서 간격보다 멀면 끝에도 하나 둔다
  const last = gridStations[gridStations.length - 1] ?? 0;
  if (L - last > 1) gridStations.push(L);

  for (const s of gridStations) {
    const iv: Interval = [s - b / 2, s + b / 2];
    if (overlapsAny(iv, blockedMerged)) continue;
    if (!onPlate(s)) continue;
    members.push(
      verticalMember(ctx, {
        kind: 'STUD',
        section: w.studSection,
        at: wallPoint(w.start, dir, s, 0),
        zBottom: zStudBottom,
        length: studLen,
        faceDir: dir,
        wallId: w.id,
        ...unit,
        note: '스터드',
      }),
    );
  }

  // ── 개구부 크리플 ─────────────────────────────────────────
  if (OPENING.crippleFollowsStudSpacing.value) {
    for (const zone of crippleZones) {
      for (const s of gridStations) {
        if (s <= zone.from + b / 2 || s >= zone.to - b / 2) continue;

        // 상부 크리플: 헤더 상단 ~ 상부 깔도리 하단
        const topLen = zStudTop - zone.headerTop;
        if (topLen > 1) {
          members.push(
            verticalMember(ctx, {
              kind: 'CRIPPLE_TOP',
              section: w.studSection,
              at: wallPoint(w.start, dir, s, 0),
              zBottom: zone.headerTop,
              length: topLen,
              faceDir: dir,
              wallId: w.id,
              ...unit,
              note: `개구부 ${zone.opening.id} 상부 크리플`,
            }),
          );
        }

        // 하부 크리플: 하부 깔도리 상단 ~ 창대 하단
        if (zone.sillBottom !== null) {
          const botLen = zone.sillBottom - zStudBottom;
          if (botLen > 1) {
            members.push(
              verticalMember(ctx, {
                kind: 'CRIPPLE_BOTTOM',
                section: w.studSection,
                at: wallPoint(w.start, dir, s, 0),
                zBottom: zStudBottom,
                length: botLen,
                faceDir: dir,
                wallId: w.id,
                ...unit,
                note: `개구부 ${zone.opening.id} 하부 크리플`,
              }),
            );
          }
        }
      }
    }
  }

  return { members, warnings };
}
