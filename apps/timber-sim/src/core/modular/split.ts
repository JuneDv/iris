/**
 * 모듈러 유닛 분할
 *
 * 분할선(splitX / splitY)을 기준으로 벽을 잘라 각 조각에 unitId 를 부여한다.
 * 분할선을 따라 놓인 벽은 유닛별 독립 벽체(이중벽)로 복제할 수 있다.
 *
 * 제약
 *   · 개구부가 분할선을 가로지르면 유닛을 나눌 수 없다 → 오류로 보고
 *   · 분할선 위에 놓인 벽을 복제하면 벽 두께만큼 전체 치수가 늘어난다
 */

import type {
  BuildingSpec,
  ModularSpec,
  Opening,
  Pt,
  StoreySpec,
  WallSpec,
} from '../model/types';
import {
  TOL,
  intersectSegments,
  normalize,
  perp,
  wallDirection,
  wallLength,
} from '../model/geometry';
import { planBounds } from '../model/plan';
import { wallThickness } from '../model/geometry';

export interface ModuleUnit {
  id: string;
  storey: number;
  ix: number;
  iy: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  wallIds: string[];
}

export interface SplitResult {
  spec: BuildingSpec;
  units: ModuleUnit[];
  warnings: string[];
  errors: string[];
}

/** 정렬된 유닛 경계 좌표 (외곽 포함) */
function gridLines(lo: number, hi: number, splits: number[]): number[] {
  const set = new Set<number>([lo, hi]);
  for (const s of splits) if (s > lo + TOL && s < hi - TOL) set.add(s);
  return [...set].sort((a, b) => a - b);
}

function cellIndex(lines: number[], v: number): number {
  for (let i = 0; i < lines.length - 1; i++) {
    if (v >= lines[i]! - TOL && v <= lines[i + 1]! + TOL) return i;
  }
  return Math.max(0, lines.length - 2);
}

/** 벽을 분할선과의 교점에서 자른다 */
function splitStations(w: WallSpec, xs: number[], ys: number[]): number[] {
  const L = wallLength(w);
  const out: number[] = [];
  const big = 1e7;
  const candidates: [Pt, Pt][] = [
    ...xs.map((x) => [{ x, y: -big }, { x, y: big }] as [Pt, Pt]),
    ...ys.map((y) => [{ x: -big, y }, { x: big, y }] as [Pt, Pt]),
  ];
  for (const [p, q] of candidates) {
    const hit = intersectSegments(w.start, w.end, p, q);
    if (!hit) continue;
    if (hit.t1 > TOL && hit.t1 < L - TOL) out.push(hit.t1);
  }
  return [...new Set(out.map((v) => Math.round(v * 100) / 100))].sort((a, b) => a - b);
}

function sliceOpenings(
  openings: Opening[],
  from: number,
  to: number,
): { kept: Opening[]; straddling: Opening[] } {
  const kept: Opening[] = [];
  const straddling: Opening[] = [];
  for (const o of openings) {
    const a = o.offset;
    const b = o.offset + o.width;
    if (a >= from - TOL && b <= to + TOL) {
      kept.push({ ...o, offset: a - from });
    } else if (b > from + TOL && a < to - TOL) {
      straddling.push(o);
    }
  }
  return { kept, straddling };
}

/** 분할선을 따라 놓인 벽인지 */
function liesOnSplitLine(w: WallSpec, xs: number[], ys: number[]): 'X' | 'Y' | null {
  const d = wallDirection(w);
  if (Math.abs(d.x) < 0.02) {
    // Y 방향 벽 → x 좌표가 분할선과 일치하는지
    if (xs.some((x) => Math.abs(w.start.x - x) < TOL)) return 'X';
  }
  if (Math.abs(d.y) < 0.02) {
    if (ys.some((y) => Math.abs(w.start.y - y) < TOL)) return 'Y';
  }
  return null;
}

function offsetWall(w: WallSpec, amount: number): { start: Pt; end: Pt } {
  const n = perp(normalize(wallDirection(w)));
  return {
    start: { x: w.start.x + n.x * amount, y: w.start.y + n.y * amount },
    end: { x: w.end.x + n.x * amount, y: w.end.y + n.y * amount },
  };
}

export function applyModular(spec: BuildingSpec): SplitResult {
  const mod: ModularSpec | undefined = spec.modular;
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!mod || !mod.enabled) {
    return { spec, units: [], warnings, errors };
  }

  const units: ModuleUnit[] = [];
  const newStoreys: StoreySpec[] = [];

  for (const st of [...spec.storeys].sort((a, b) => a.index - b.index)) {
    const b = planBounds(st.walls);
    const xs = gridLines(b.minX, b.maxX, mod.splitX);
    const ys = gridLines(b.minY, b.maxY, mod.splitY);
    const innerXs = xs.slice(1, -1);
    const innerYs = ys.slice(1, -1);

    // 유닛 셀 생성
    const cellOf = new Map<string, ModuleUnit>();
    for (let ix = 0; ix < xs.length - 1; ix++) {
      for (let iy = 0; iy < ys.length - 1; iy++) {
        const u: ModuleUnit = {
          id: `U${st.index + 1}-${ix + 1}${String.fromCharCode(65 + iy)}`,
          storey: st.index,
          ix,
          iy,
          minX: xs[ix]!,
          minY: ys[iy]!,
          maxX: xs[ix + 1]!,
          maxY: ys[iy + 1]!,
          wallIds: [],
        };
        cellOf.set(`${ix},${iy}`, u);
        units.push(u);
      }
    }

    const outWalls: WallSpec[] = [];

    const assign = (w: WallSpec, mid: Pt): void => {
      const ix = cellIndex(xs, mid.x);
      const iy = cellIndex(ys, mid.y);
      const u = cellOf.get(`${ix},${iy}`);
      if (u) {
        w.unitId = u.id;
        u.wallIds.push(w.id);
      }
    };

    for (const w of st.walls) {
      const onLine = liesOnSplitLine(w, innerXs, innerYs);

      if (onLine && mod.doubleWallAtBoundary) {
        // 유닛 경계벽 → 양쪽 유닛이 각자의 벽을 갖는다
        const th = wallThickness(w);
        for (const sign of [-1, 1] as const) {
          const geo = offsetWall(w, (sign * th) / 2);
          const copy: WallSpec = {
            ...w,
            id: `${w.id}${sign < 0 ? 'a' : 'b'}`,
            start: geo.start,
            end: geo.end,
            openings: w.openings.map((o) => ({ ...o })),
          };
          const mid = {
            x: (copy.start.x + copy.end.x) / 2 + perp(wallDirection(copy)).x * sign * 1,
            y: (copy.start.y + copy.end.y) / 2 + perp(wallDirection(copy)).y * sign * 1,
          };
          outWalls.push(copy);
          assign(copy, mid);
        }
        if (w.openings.length > 0) {
          warnings.push(
            `${st.name} 벽 ${w.id}: 유닛 경계벽을 이중벽으로 복제했다. ` +
              `개구부 ${w.openings.map((o) => o.id).join(', ')} 가 양쪽 벽에 모두 ` +
              `복제되었으므로 실제 개구부 위치를 확인해야 한다.`,
          );
        }
        warnings.push(
          `${st.name} 벽 ${w.id}: 유닛 경계 이중벽으로 전체 치수가 ` +
            `${wallThickness(w)}mm 증가한다.`,
        );
        continue;
      }

      const stations = splitStations(w, innerXs, innerYs);
      if (stations.length === 0) {
        const copy: WallSpec = { ...w, openings: w.openings.map((o) => ({ ...o })) };
        outWalls.push(copy);
        assign(copy, {
          x: (w.start.x + w.end.x) / 2,
          y: (w.start.y + w.end.y) / 2,
        });
        continue;
      }

      // 분할
      const L = wallLength(w);
      const d = wallDirection(w);
      const cuts = [0, ...stations, L];
      for (let i = 0; i < cuts.length - 1; i++) {
        const from = cuts[i]!;
        const to = cuts[i + 1]!;
        if (to - from < TOL) continue;
        const sliced = sliceOpenings(w.openings, from, to);
        if (sliced.straddling.length > 0) {
          errors.push(
            `${st.name} 벽 ${w.id}: 개구부 ` +
              `${sliced.straddling.map((o) => o.id).join(', ')} 가 유닛 분할선을 ` +
              `가로지른다. 개구부를 옮기거나 분할선을 변경해야 한다.`,
          );
        }
        const seg: WallSpec = {
          ...w,
          id: `${w.id}_${i + 1}`,
          start: { x: w.start.x + d.x * from, y: w.start.y + d.y * from },
          end: { x: w.start.x + d.x * to, y: w.start.y + d.y * to },
          openings: sliced.kept,
        };
        outWalls.push(seg);
        assign(seg, {
          x: (seg.start.x + seg.end.x) / 2,
          y: (seg.start.y + seg.end.y) / 2,
        });
      }
    }

    newStoreys.push({ ...st, walls: outWalls });
  }

  return {
    spec: { ...spec, storeys: newStoreys },
    units,
    warnings,
    errors,
  };
}
