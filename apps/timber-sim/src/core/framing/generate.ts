/**
 * 건물 전체 골조 자동 생성
 *
 * 처리 순서
 *   1) 평면 검증
 *   2) 층별: 접합부 판별 → 접합부 상세 결정 → 벽체 골조 → 래더 블로킹 → 바닥 골조
 *   3) 최상층 위에 지붕 골조
 */

import type {
  BuildingSpec,
  FramingResult,
  Junction,
  Member,
  WallSpec,
} from '../model/types';
import { detectJunctions, planBounds, validatePlan } from '../model/plan';
import { wallDirection, dot, sub, wallThickness } from '../model/geometry';
import { IdGen, type FramingContext } from './common';
import { buildLadderBlocks, planJunctions } from './junction';
import { aabb, findClashes, memberBox, type Clash } from './clash';
import { generateWallFraming } from './wall';
import { generateFloorFraming } from './floor';
import { generateRoofFraming, type EaveBearing } from './roof';
import { storeyFixtures, type Fixture } from './fixtures';

export interface StoreyFraming {
  index: number;
  name: string;
  zBase: number;
  wallHeight: number;
  junctions: Junction[];
  memberIds: string[];
  maxFloorSpan: number;
}

export interface BuildingFraming extends FramingResult {
  /** 창호 — 골조 부재가 아니므로 members 와 따로 둔다 */
  fixtures: Fixture[];
  storeys: StoreyFraming[];
  ridgeLevel: number;
  /** 평면 검증 결과 (오류가 있으면 골조가 불완전할 수 있다) */
  planIssues: { severity: 'error' | 'warning'; message: string; wallIds: string[] }[];
  /**
   * 서로 부피를 나눠 가진 부재 짝 — 비어 있어야 정상이다.
   *
   * 접합부 상세가 아무리 그럴듯해도 결과 모형이 물리적으로 성립하지 않으면
   * 도면도 물량도 거짓이 된다. 마지막에 기하로만 되묻는다.
   */
  clashes: Clash[];
}

/** 수직 부재인지 */
function isVertical(m: Member): boolean {
  return Math.abs(m.axis.z) > 0.99;
}

/** 벽별 수직부재 중심선 station 목록 */
function verticalStations(members: Member[], walls: WallSpec[]): Map<string, number[]> {
  const byId = new Map(walls.map((w) => [w.id, w]));
  const out = new Map<string, number[]>();
  for (const w of walls) out.set(w.id, []);
  for (const m of members) {
    if (!m.wallId || !isVertical(m)) continue;
    const w = byId.get(m.wallId);
    if (!w) continue;
    const d = wallDirection(w);
    const s = dot(sub({ x: m.origin.x, y: m.origin.y }, w.start), d);
    out.get(w.id)?.push(s);
  }
  for (const [k, v] of out) out.set(k, v.sort((a, b) => a - b));
  return out;
}

export function generateBuilding(spec: BuildingSpec): BuildingFraming {
  const ids = new IdGen();
  const allMembers: Member[] = [];
  const allJunctions: Junction[] = [];
  const warnings: string[] = [];
  const planIssues: BuildingFraming['planIssues'] = [];
  const storeys: StoreyFraming[] = [];
  const fixtures: Fixture[] = [];

  const ordered = [...spec.storeys].sort((a, b) => a.index - b.index);

  for (const st of ordered) {
    planIssues.push(...validatePlan(st.walls));

    const ctx: FramingContext = {
      storey: st.index,
      zBase: st.elevation,
      wallHeight: st.wallHeight,
      material: spec.material,
      ids,
    };

    const before = allMembers.length;

    // 1) 접합부 판별 + 상세 결정
    const junctions = detectJunctions(st.walls, st.index);
    const jp = planJunctions({
      walls: st.walls,
      junctions,
      prefs: spec.junctions,
      ctx,
    });
    allMembers.push(...jp.members);
    warnings.push(...jp.warnings);
    allJunctions.push(...junctions);

    // 2) 벽체 골조
    const storeyWallMembers: Member[] = [...jp.members];
    for (const w of st.walls) {
      const res = generateWallFraming(
        w,
        ctx,
        jp.reserved.get(w.id) ?? [],
        jp.endAdjust.get(w.id) ?? {
          start: { bottom: 0, top: [0, 0] },
          end: { bottom: 0, top: [0, 0] },
        },
      );
      allMembers.push(...res.members);
      storeyWallMembers.push(...res.members);
      warnings.push(...res.warnings);
    }

    // 3) 래더 블로킹 (스터드 배치 확정 후)
    if (jp.ladderRequests.length > 0) {
      const lb = buildLadderBlocks({
        requests: jp.ladderRequests,
        walls: st.walls,
        studStations: verticalStations(storeyWallMembers, st.walls),
        ctx,
      });
      allMembers.push(...lb.members);
      warnings.push(...lb.warnings);
    }

    // 4) 바닥 골조 (해당 층 바닥 = 벽체 하단)
    let maxFloorSpan = 0;
    if (st.floor) {
      if (st.floorByUnit) {
        // 모듈러: 모듈마다 바닥 카세트를 따로 짠다
        const byUnit = new Map<string, typeof st.walls>();
        for (const w of st.walls) {
          if (!w.unitId) continue;
          const list = byUnit.get(w.unitId) ?? [];
          list.push(w);
          byUnit.set(w.unitId, list);
        }
        for (const [unitId, walls] of byUnit) {
          const fs = st.floorSpecByUnit?.[unitId] ?? st.floor;
          const ff = generateFloorFraming(walls, fs, ctx, st.elevation, unitId);
          allMembers.push(...ff.members);
          warnings.push(...ff.warnings.map((m) => `[${st.name} ${unitId}] ${m}`));
          maxFloorSpan = Math.max(maxFloorSpan, ff.maxSpan);
        }
      } else {
        const ff = generateFloorFraming(st.walls, st.floor, ctx, st.elevation);
        allMembers.push(...ff.members);
        warnings.push(...ff.warnings.map((m) => `[${st.name}] ${m}`));
        maxFloorSpan = ff.maxSpan;
      }
    }

    fixtures.push(...storeyFixtures(st));

    storeys.push({
      index: st.index,
      name: st.name,
      zBase: st.elevation,
      wallHeight: st.wallHeight,
      junctions,
      memberIds: allMembers.slice(before).map((m) => m.id),
      maxFloorSpan,
    });
  }

  // 5) 지붕
  let ridgeLevel = 0;
  const top = ordered[ordered.length - 1];
  if (top) {
    const ctx: FramingContext = {
      storey: top.index,
      zBase: top.elevation,
      wallHeight: top.wallHeight,
      material: spec.material,
      ids,
    };
    const zEave = top.elevation + top.wallHeight;
    /**
     * 깔도리가 중심선 경계 밖으로 나간 최대 거리 — 서까래 밑면이 처마 레벨에
     * 닿아야 할 자리다.
     *
     * 벽 두께의 절반이 보통이지만, 사재 모서리에서는 깔도리가 그보다 더
     * 뻗는다. 이미 만들어 둔 부재에서 바로 재는 쪽이 어긋날 일이 없다.
     */
    const eaveBearingOf = (ws: WallSpec[]): EaveBearing => {
      const bnd = planBounds(ws);
      const want = new Set(ws.map((w) => w.id));
      let out = 0;
      for (const m of allMembers) {
        if (m.kind !== 'TOP_PLATE' && m.kind !== 'BOTTOM_PLATE') continue;
        if (!m.wallId || !want.has(m.wallId)) continue;
        const bb = aabb(memberBox(m));
        out = Math.max(
          out,
          bnd.minX - bb.lo.x,
          bb.hi.x - bnd.maxX,
          bnd.minY - bb.lo.y,
          bb.hi.y - bnd.maxY,
        );
      }
      const maxTh = ws.reduce((m, w) => Math.max(m, wallThickness(w)), 0);
      // 깔도리를 못 찾았으면 벽 두께의 절반으로 둔다
      const outward = out > 0 ? out : maxTh / 2;
      /**
       * 자리받침이 놓일 깔도리 윗면 폭.
       *
       * 바깥면까지의 거리를 두 배 하면 보통 벽 두께 그대로다. 사재 모서리에서는
       * 깔도리가 더 뻗어 이 값이 실제보다 커지는데, 자리받침이 길어지면 서까래가
       * 그만큼 더 내려앉을 뿐 깔도리를 파고들지는 않는다 (따낸 자리는 비어 있다).
       * 지지길이만 실제보다 넉넉히 잡히므로 경고 쪽에서만 아쉽다.
       */
      return { outward, plateWidth: out > 0 ? 2 * out : maxTh };
    };

    if (spec.roofByUnit) {
      // 모듈러: 모듈마다 지붕을 따로 올린다 (바닥판 위에 지붕판을 얹는 형식)
      const byUnit = new Map<string, typeof top.walls>();
      for (const w of top.walls) {
        if (!w.unitId) continue;
        const list = byUnit.get(w.unitId) ?? [];
        list.push(w);
        byUnit.set(w.unitId, list);
      }
      for (const [unitId, walls] of byUnit) {
        const rs = spec.roofByUnit[unitId] ?? spec.roof;
        const rf = generateRoofFraming(
          planBounds(walls),
          rs,
          ctx,
          zEave,
          unitId,
          eaveBearingOf(walls),
        );
        allMembers.push(...rf.members);
        warnings.push(...rf.warnings.map((m) => `[${unitId}] ${m}`));
        ridgeLevel = Math.max(ridgeLevel, rf.ridgeLevel);
      }
    } else {
      const rf = generateRoofFraming(
        planBounds(top.walls),
        spec.roof,
        ctx,
        zEave,
        undefined,
        eaveBearingOf(top.walls),
      );
      allMembers.push(...rf.members);
      warnings.push(...rf.warnings);
      ridgeLevel = rf.ridgeLevel;
    }
  }

  return {
    members: allMembers,
    fixtures,
    junctions: allJunctions,
    warnings,
    storeys,
    ridgeLevel,
    planIssues,
    clashes: findClashes(allMembers),
  };
}
