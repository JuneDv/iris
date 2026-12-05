/**
 * 접합부 상세 생성
 *
 * 코너·교차부에서 KDS 관점의 핵심 요구는 세 가지다.
 *   (1) 양방향 벽체의 수평하중 전달 연속성
 *       → 이중 상부 깔도리를 코너에서 서로 겹쳐 물린다(lapped double top plate).
 *   (2) 내외부 마감재 못받이 확보
 *       → 코너 상세(3-스터드 / 캘리포니아 / 2-스터드+클립)로 해결한다.
 *   (3) 전단벽 단부의 압축·인장 전달
 *       → 전단벽 단부에 스터드를 겹쳐 세운다(JUNCTION.minEndStudPlies).
 *
 * 이 모듈은 2단계로 동작한다.
 *   planJunctions()     접합부 상세를 결정하고, 위치가 확정되는 부재를 생성하며,
 *                       벽별 스터드 금지구간(reserved)과 깔도리 연장량(endAdjust)을 돌려준다.
 *   buildLadderBlocks() 벽 스터드 배치가 확정된 뒤 래더 블로킹을 채운다.
 */
import type {
  CornerDetail,
  TeeDetail,
} from '../kds/code-data';
import { JUNCTION, WALL } from '../kds/code-data';
import { SECTIONS, type SectionId } from '../lumber';
import type {
  Junction,
  JunctionMember,
  JunctionPreferences,
  Member,
  Pt,
  WallSpec,
} from '../model/types';
import {
  angleBetween,
  dot,
  normalize,
  perp,
  wallDirection,
  wallLength,
  wallThickness,
} from '../model/geometry';
import {
  type FramingContext,
  type Interval,
  plateThickness,
  verticalMember,
  wallPoint,
  horizontalMember,
  UP3,
} from './common';
const NAILER_SECTION: SectionId = '2x4';

/** 백커가 가지벽 옆으로 물려야 하는 최소 걸침 (한쪽) mm */
const BACKER_BEARING = 19;

/**
 * 백커(네일러) 단면 고르기.
 *
 * 백커는 가지벽보다 넓어야 한다. 가지벽 두께와 똑같으면 양쪽 마감재가
 * 걸칠 자리가 0 이 되어 못받이 구실을 못 한다. 양쪽에 최소 걸침을 두고
 * 그만큼 넓은 것 중 가장 작은 단면을 고른다.
 */
function pickBackerSection(stemThickness: number): SectionId {
  const need = stemThickness + 2 * BACKER_BEARING;
  const order: SectionId[] = ['2x4', '2x6', '2x8', '2x10', '2x12'];
  for (const id of order) {
    if (SECTIONS[id]!.d >= need) return id;
  }
  return order[order.length - 1]!;
}

/** 일직선으로 볼 각도 허용오차 (deg) */
const angleTolDeg = 3;
export interface WallEndAdjust {
  /** 하부 깔도리 연장량 mm (+ 바깥으로 연장, − 안으로 단축) */
  bottom: number;
  /** 상부 깔도리 겹별 연장량 mm. index 0 = 아래 겹 */
  top: number[];
  /**
   * 깔도리 끝면을 **연귀로 자를 방향** — 재단면이 평행해야 하는 평면 방향
   * (보통 상대 벽의 축방향). 비워 두면 축에 직각으로 자른다.
   *
   * 자리(축방향 거리)는 위의 연장량이 쥔다. 두 값을 합치면 "중심선에서 이만큼
   * 나간 자리를, 상대 벽면과 나란하게 자른다" 가 된다. 직각 모서리에서는
   * 상대 벽 축이 제 축에 직각이라 결과가 직각 재단과 같다.
   */
  cutDir?: Pt;
}
export interface WallAdjust {
  start: WallEndAdjust;
  end: WallEndAdjust;
}
export interface LadderRequest {
  junctionId: string;
  throughWallId: string;
  stemWallId: string;
  /** 관통벽 중심선 상의 교차 위치 */
  station: number;
  /** 블록을 붙일 방향(관통벽 법선 기준 부호) — 가지벽이 뻗어나가는 쪽 */
  towardsSign: number;
  /**
   * 벽 끝(모서리)에 붙이는 블록이면 그 끝을 적는다.
   * T 교차 블록은 교차 위치를 품는 구간을 찾지만, 모서리 블록은
   * 벽의 첫(또는 마지막) 스터드 구간에 바로 넣는다.
   */
  atEnd?: 'START' | 'END';
}
export interface JunctionPlan {
  members: Member[];
  reserved: Map<string, Interval[]>;
  endAdjust: Map<string, WallAdjust>;
  ladderRequests: LadderRequest[];
  warnings: string[];
}
function emptyAdjust(topPlies: number): WallAdjust {
  return {
    start: { bottom: 0, top: Array.from({ length: topPlies }, () => 0) },
    end: { bottom: 0, top: Array.from({ length: topPlies }, () => 0) },
  };
}
/**
 * 두 벽이 비스듬히 만날 때 벽 축을 따라 재는 거리들.
 *
 * CNC 로 연귀 재단을 하므로 깔도리는 상대 **벽면**까지 가면 된다. 그 자리는
 * 중심선 기준 `상대두께/2 ÷ sinθ` 다. 반면 스터드·못받이는 끝면을 축에 직각으로
 * 두므로(세로부재라 연귀로 담을 수 없다) 비스듬히 차지하는 몫까지 봐야 한다.
 *
 *   face()   연귀 재단한 깔도리 끝 — 상대 벽면이 중심선을 지나는 자리
 *   clear()  직각 끝면이 상대 벽 띠를 **완전히 벗어나는** 거리 (맞댐쪽)
 *   inside() 직각 끝면이 연귀 끝면 **안쪽에 완전히 드는** 거리 (관통쪽)
 *
 * 직각(θ=90°)에서는 |cos| = 0 이라 셋이 모두 `상대두께/2` 로 같아진다.
 */
function meetGeometry(
  uSelf: Pt,
  uOther: Pt,
): {
  face: (thOther: number) => number;
  clear: (thOther: number, thSelf: number) => number;
  inside: (thOther: number, thSelf: number) => number;
  sinDeg: number;
} {
  const sn = Math.abs(uSelf.x * uOther.y - uSelf.y * uOther.x);
  const cs = Math.abs(uSelf.x * uOther.x + uSelf.y * uOther.y);
  // 거의 일직선이면 1/sin 이 발산한다 — 그 경우는 SPLICE 로 잡히지만 보호해 둔다
  const sinA = Math.max(sn, 0.1);
  return {
    face: (thOther) => thOther / 2 / sinA,
    clear: (thOther, thSelf) => (thOther / 2 + (thSelf / 2) * cs) / sinA,
    inside: (thOther, thSelf) => Math.max((thOther / 2 - (thSelf / 2) * cs) / sinA, 0),
    sinDeg: sn,
  };
}

/** 길이가 긴 벽을 관통(primary)으로 삼는다. 같으면 id 순. */
function pickPrimary(a: WallSpec, b: WallSpec): [WallSpec, WallSpec] {
  const la = wallLength(a);
  const lb = wallLength(b);
  if (la > lb) return [a, b];
  if (lb > la) return [b, a];
  return a.id <= b.id ? [a, b] : [b, a];
}
/** 벽 단부(at)에서 안쪽을 향하는 부호: START 는 +1, END 는 −1 */
const inwardSign = (at: 'START' | 'END'): number => (at === 'START' ? 1 : -1);
/** 벽 단부의 기준 station */
function endStation(w: WallSpec, at: 'START' | 'END'): number {
  return at === 'START' ? 0 : wallLength(w);
}
type EndRef = JunctionMember & { at: 'START' | 'END' };

/**
 * 한 점에 모인 단부들 중 서로 일직선으로 이어지는 쌍을 찾는다.
 * 분할된 벽 조각 2개가 원래 한 벽이었음을 복원하는 데 쓴다.
 * 여러 쌍이 있으면 두 벽 길이의 합이 가장 큰 쌍을 고른다.
 */
function collinearPair(
  ends: EndRef[],
  byId: Map<string, WallSpec>,
  tolDeg: number,
): [EndRef, EndRef] | null {
  let best: { pair: [EndRef, EndRef]; score: number } | null = null;
  for (let i = 0; i < ends.length; i++) {
    for (let k = i + 1; k < ends.length; k++) {
      const a = ends[i]!;
      const b = ends[k]!;
      if (a.wallId === b.wallId) continue;
      if (Math.abs(angleBetween(a.outward, b.outward) - 180) > tolDeg) continue;
      const wa = byId.get(a.wallId);
      const wb = byId.get(b.wallId);
      if (!wa || !wb) continue;
      const score = wallLength(wa) + wallLength(wb);
      if (!best || score > best.score) best = { pair: [a, b], score };
    }
  }
  return best ? best.pair : null;
}

export interface PlanJunctionsInput {
  walls: WallSpec[];
  junctions: Junction[];
  prefs: JunctionPreferences;
  ctx: FramingContext;
}
export function planJunctions(input: PlanJunctionsInput): JunctionPlan {
  const { walls, junctions, prefs, ctx } = input;
  const topPlies = WALL.topPlatePlies.value;
  const byId = new Map(walls.map((w) => [w.id, w]));
  const members: Member[] = [];
  const reserved = new Map<string, Interval[]>();
  const endAdjust = new Map<string, WallAdjust>();
  const ladderRequests: LadderRequest[] = [];
  const warnings: string[] = [];
  for (const w of walls) {
    reserved.set(w.id, []);
    endAdjust.set(w.id, emptyAdjust(topPlies));
  }
  const reserve = (wallId: string, iv: Interval): void => {
    reserved.get(wallId)?.push(iv);
  };
  const adjustOf = (wallId: string, at: 'START' | 'END'): WallEndAdjust => {
    const a = endAdjust.get(wallId)!;
    return at === 'START' ? a.start : a.end;
  };
  /**
   * 벽 단부에 단부 스터드를 세운다.
   * @param clearance 이웃 벽 때문에 비워야 하는 거리(단부 기준, 바깥 +)
   */
  function placeEndStuds(
    w: WallSpec,
    at: 'START' | 'END',
    outerExt: number,
    junctionId: string,
    plies: number,
  ): void {
    const dir = wallDirection(w);
    const b = SECTIONS[w.studSection]!.b;
    const s0 = endStation(w, at);
    const sgn = inwardSign(at);
    const plateB = plateThickness(w.studSection);
    const zBottom = ctx.zBase + plateB * WALL.bottomPlatePlies.value;
    const studLen = ctx.wallHeight - plateB * (WALL.bottomPlatePlies.value + topPlies);
    // 단부 스터드의 바깥면을 깔도리 끝면에 맞춘다
    const outerFace = s0 - sgn * outerExt;
    for (let i = 0; i < plies; i++) {
      const center = outerFace + sgn * (b / 2 + i * b);
      members.push(
        verticalMember(ctx, {
          kind: 'END_STUD',
          section: w.studSection,
          at: wallPoint(w.start, dir, center, 0),
          zBottom,
          length: studLen,
          faceDir: dir,
          wallId: w.id,
          junctionId,
          ...(w.unitId ? { unitId: w.unitId } : {}),
          note:
            plies > 1
              ? `접합부 단부 스터드 ${i + 1}/${plies}겹 — 전단벽 단부 압축·인장 전달`
              : '접합부 단부 스터드',
        }),
      );
    }
    const lo = Math.min(outerFace, outerFace + sgn * b * plies);
    const hi = Math.max(outerFace, outerFace + sgn * b * plies);
    reserve(w.id, [lo - 1, hi + 1]);
  }
  /** 전단벽이면 단부 겹수를 기준 최소값까지 올린다 */
  function endStudPlies(w: WallSpec): number {
    return w.isShearWall ? Math.max(1, JUNCTION.minEndStudPlies.value) : 1;
  }
  // ── 접합부별 처리 ─────────────────────────────────────────
  for (const j of junctions) {
    const ends = j.members.filter((m) => m.at !== 'MID') as EndRef[];
    const mids = j.members.filter((m) => m.at === 'MID');
    /** 관통벽(중복 제거) */
    const midWallIds = [...new Set(mids.map((m) => m.wallId))];
    switch (j.kind) {
      // ── 모서리 ──────────────────────────────────────────
      case 'CORNER': {
        if (ends.length !== 2) break;
        const wA = byId.get(ends[0]!.wallId);
        const wB = byId.get(ends[1]!.wallId);
        if (!wA || !wB) break;
        const [P, S] = pickPrimary(wA, wB);
        const endP = ends.find((e) => e.wallId === P.id)!;
        const endS = ends.find((e) => e.wallId === S.id)!;
        const thP = wallThickness(P);
        const thS = wallThickness(S);
        /**
         * 모서리에서 한 벽이 **얼마나 더 가야** 상대 벽의 띠를 벗어나는가.
         *
         * 직각이면 상대 두께의 절반이다. 사재(비직각) 모서리에서는 그것으로
         * 모자라 깔도리끼리 몇 mm 씩 파고들었다. 끝면을 축에 직각으로 자르는
         * 지금 모델에서는, 중심선 몫 `thOther/2 / sin` 에 더해 제 폭이
         * 비스듬히 차지하는 몫 `thSelf/2 · |cos| / sin` 까지 빼 줘야 한다.
         *
         * 직각에서는 |cos| = 0, sin = 1 이라 예전 값과 정확히 같다.
         */
        const dirPw = wallDirection(P);
        const dirSw = wallDirection(S);
        const g = meetGeometry(dirPw, dirSw);
        /** 연귀 재단한 깔도리 끝 — P 는 S 의 벽면까지, S 는 P 의 벽면까지 */
        const faceP = g.face(thS);
        const faceS = g.face(thP);
        /** 세로부재(직각 끝면) 자리 */
        const studP = g.inside(thS, thP); // 관통쪽: 연귀 끝면 안으로
        const studS = g.clear(thP, thS); // 맞댐쪽: 상대 띠 바깥으로
        // 깔도리: 하부 + 상부 아래겹은 P 가 관통, S 가 맞댐.
        //         상부 위겹은 반대로 겹쳐 물려 수평 연속성을 만든다.
        // 끝면은 상대 벽면과 나란히 연귀로 자른다 (직각이면 직각 재단과 같다).
        const aP = adjustOf(P.id, endP.at);
        const aS = adjustOf(S.id, endS.at);
        aP.bottom = faceP;
        aS.bottom = -faceS;
        aP.cutDir = dirSw;
        aS.cutDir = dirPw;
        for (let ply = 0; ply < topPlies; ply++) {
          const pRunsThrough = ply % 2 === 0;
          aP.top[ply] = pRunsThrough ? faceP : -faceP;
          aS.top[ply] = pRunsThrough ? -faceS : faceS;
        }
        const detail: CornerDetail = prefs.corner;
        j.detail = detail;
        placeEndStuds(P, endP.at, studP, j.id, endStudPlies(P));
        placeEndStuds(S, endS.at, -studS, j.id, endStudPlies(S));
        // 못받이 부재 — P 벽 안쪽, S 벽 내부 마감면을 받친다
        if (detail === 'BUILT_UP_POST') {
          // 사내 모듈러 표준 — 단부 스터드와 못받이를 3겹 조립 기둥 하나로 겸한다.
          // 관통벽 끝에 세우고, 교차벽 쪽으로 남는 폭이 마감 못받이가 된다.
          const dirP1 = wallDirection(P);
          const sgnP1 = inwardSign(endP.at);
          const s0P1 = endStation(P, endP.at);
          const plies = JUNCTION.builtUpPostPlies.value;
          const pb = SECTIONS[P.studSection]!.b;
          const width = plies * pb;
          // 기둥 바깥면을 벽 끝선에 맞춘다
          const station = s0P1 + sgnP1 * (width / 2);
          members.push(
            verticalMember(ctx, {
              kind: 'CORNER_POST',
              section: P.studSection,
              at: wallPoint(P.start, dirP1, station, 0),
              zBottom: ctx.zBase + plateThickness(P.studSection) * WALL.bottomPlatePlies.value,
              length:
                ctx.wallHeight -
                plateThickness(P.studSection) *
                  (WALL.bottomPlatePlies.value + topPlies),
              faceDir: dirP1,
              wallId: P.id,
              junctionId: j.id,
              ...(P.unitId ? { unitId: P.unitId } : {}),
              note:
                `${plies}겹 조립 기둥 (${SECTIONS[P.studSection]!.nominal} × ${plies} = ` +
                `${Math.round(width)}mm) — 단부 스터드와 못받이 겸용`,
            }),
          );
          reserve(P.id, [
            Math.min(station - width / 2, station + width / 2) - 1,
            Math.max(station - width / 2, station + width / 2) + 1,
          ]);
        } else if (detail === 'TWO_STUD_BLOCKING') {
          // D830.08 ③ — 세 번째 스터드 대신 수평 블록으로 마감 못받이를 만든다
          const dirP0 = wallDirection(P);
          const outwardS0 = normalize(endS.outward);
          const sign0 = Math.sign(dot(outwardS0, perp(dirP0))) || 1;
          ladderRequests.push({
            junctionId: j.id,
            throughWallId: P.id,
            stemWallId: S.id,
            station: endStation(P, endP.at),
            towardsSign: sign0,
            atEnd: endP.at === 'START' ? 'START' : 'END',
          });
        } else if (detail !== 'TWO_STUD_CLIP') {
          const dirP = wallDirection(P);
          const sgnP = inwardSign(endP.at);
          const s0P = endStation(P, endP.at);
          const nailerSection = detail === 'THREE_STUD' ? P.studSection : NAILER_SECTION;
          const nb = SECTIONS[nailerSection]!.b;
          const nd = SECTIONS[nailerSection]!.d;
          // 모서리 **안쪽** 자리에 세운다.
          //
          // 받쳐야 할 것은 관통벽 P 의 실내 마감 끝선이다. P 의 실내면은
          // 가지벽 S 의 실내면(= 끝에서 thS/2 안쪽)에서 끊기는데, 그 자리부터
          // P 의 첫 정규 스터드까지는 못받이가 없다. 그래서 S 의 **실내면**에
          // 바깥면을 맞춰 바로 안쪽에 세운다.
          // (전에는 부호가 반대라 S 의 바깥면, 곧 P 의 단부 스터드와 같은
          //  자리에 겹쳐 세워져 부재끼리 물리적으로 충돌했다.)
          const station = s0P + sgnP * (g.clear(thS, thP) + nb / 2);
          // 횡방향 오프셋: 캘리포니아 코너는 P 벽 외부면에 붙인다
          let offset = 0;
          if (detail === 'CALIFORNIA') {
            // S 벽이 뻗어나가는 쪽이 모서리의 실내쪽이다.
            // 못받이는 그 면에 붙어야 S 벽 내부 마감이 걸린다.
            const outwardS = normalize(endS.outward);
            const sign = Math.sign(dot(outwardS, perp(dirP))) || 1;
            offset = sign * (thP / 2 - nd / 2);
          }
          const plateB = plateThickness(P.studSection);
          members.push(
            verticalMember(ctx, {
              kind: 'CORNER_POST',
              section: nailerSection,
              at: wallPoint(P.start, dirP, station, offset),
              zBottom: ctx.zBase + plateB * WALL.bottomPlatePlies.value,
              length:
                ctx.wallHeight - plateB * (WALL.bottomPlatePlies.value + topPlies),
              faceDir: dirP,
              wallId: P.id,
              junctionId: j.id,
              ...(P.unitId ? { unitId: P.unitId } : {}),
              note:
                detail === 'THREE_STUD'
                  ? '3-스터드 코너의 세 번째 스터드 — 교차벽 내부 마감 못받이'
                  : '캘리포니아 코너 못받이 — 단열 연속성 확보를 위해 2×4 사용',
            }),
          );
          reserve(P.id, [
            Math.min(station - nb / 2, station + nb / 2) - 1,
            Math.max(station - nb / 2, station + nb / 2) + 1,
          ]);
        } else {
          warnings.push(
            `${j.id} 모서리: 2-스터드 코너를 선택했으므로 내부 마감재 지지를 위한 ` +
              `석고보드 클립(또는 동등 철물)을 별도로 명기해야 한다.`,
          );
        }
        if (j.angleDeg !== undefined && Math.abs(j.angleDeg - 90) > 5) {
          warnings.push(
            `${j.id} 모서리의 내각이 ${j.angleDeg.toFixed(1)}° 로 직각이 아니다. ` +
              `사재 코너의 깔도리 겹침과 전단력 전달은 별도 상세 검토가 필요하다.`,
          );
        }
        break;
      }
      // ── T 교차 ──────────────────────────────────────────
      case 'TEE': {
        if (ends.length !== 1 || midWallIds.length !== 1) break;
        const S = byId.get(ends[0]!.wallId);
        const T = byId.get(midWallIds[0]!);
        if (!S || !T) break;
        const endS = ends[0]!;
        const thT = wallThickness(T);
        const midS = mids.find((m) => m.wallId === T.id)!;
        const dirT = wallDirection(T);
        const thS = wallThickness(S);
        // 가지벽 깔도리는 관통벽면에 맞대고, 끝면을 관통벽과 나란히 연귀로 자른다.
        // 비스듬히 붙는 T 교차에서는 직각 재단으로는 벽면에 닿지 않는다.
        const gT = meetGeometry(wallDirection(S), dirT);
        const aS = adjustOf(S.id, endS.at);
        aS.bottom = -gT.face(thT);
        aS.cutDir = dirT;
        for (let ply = 0; ply < topPlies; ply++) aS.top[ply] = -gT.face(thT);
        const detail: TeeDetail = prefs.tee;
        j.detail = detail;
        placeEndStuds(S, endS.at, -gT.clear(thT, thS), j.id, endStudPlies(S));
        const plateB = plateThickness(T.studSection);
        const zBottom = ctx.zBase + plateB * WALL.bottomPlatePlies.value;
        const studLen =
          ctx.wallHeight - plateB * (WALL.bottomPlatePlies.value + topPlies);
        if (detail === 'DOUBLE_STUD') {
          const b = SECTIONS[T.studSection]!.b;
          for (const sign of [-1, 1]) {
            const station = midS.station + sign * (thS / 2 + b / 2);
            members.push(
              verticalMember(ctx, {
                kind: 'STUD',
                section: T.studSection,
                at: wallPoint(T.start, dirT, station, 0),
                zBottom,
                length: studLen,
                faceDir: dirT,
                wallId: T.id,
                junctionId: j.id,
                ...(T.unitId ? { unitId: T.unitId } : {}),
                note: 'T 교차 이중 스터드 — 가지벽 내부 마감 못받이',
              }),
            );
          }
          reserve(T.id, [
            midS.station - thS / 2 - b - 1,
            midS.station + thS / 2 + b + 1,
          ]);
        } else if (detail === 'BUILT_UP_POST') {
          // 교차부에도 코너와 같은 조립 기둥을 쓴다 (부재 종류를 줄인다)
          const plies = JUNCTION.builtUpPostPlies.value;
          const tb = SECTIONS[T.studSection]!.b;
          const width = plies * tb;
          const bearing = (width - thS) / 2;
          members.push(
            verticalMember(ctx, {
              kind: 'CORNER_POST',
              section: T.studSection,
              at: wallPoint(T.start, dirT, midS.station, 0),
              zBottom,
              length: studLen,
              faceDir: dirT,
              wallId: T.id,
              junctionId: j.id,
              ...(T.unitId ? { unitId: T.unitId } : {}),
              note:
                `${plies}겹 조립 기둥 (${SECTIONS[T.studSection]!.nominal} × ${plies} = ` +
                `${Math.round(width)}mm) — 가지벽 양면 못받이, 한쪽 걸침 ${Math.round(bearing)}mm`,
            }),
          );
          if (bearing < BACKER_BEARING) {
            warnings.push(
              `${j.id} 교차부: ${plies}겹 조립 기둥 폭 ${Math.round(width)}mm 로는 ` +
                `가지벽(두께 ${Math.round(thS)}) 양옆 걸침이 ${Math.round(bearing)}mm 뿐이다. ` +
                `마감재 고정을 확인하거나 겹 수를 늘려야 한다.`,
            );
          }
          reserve(T.id, [midS.station - width / 2 - 1, midS.station + width / 2 + 1]);
        } else if (detail === 'NAILER') {
          // D712 / D731 — 관통벽 안쪽 면에 넓은 면을 맞춘 백커 1본.
          // 가지벽이 뻗어나가는 쪽에 붙어야 가지벽 양면 마감이 걸린다.
          const outwardS = normalize(endS.outward);
          const sign = Math.sign(dot(outwardS, perp(dirT))) || 1;
          const backerSection = pickBackerSection(thS);
          const nb = SECTIONS[backerSection]!.b;
          const nd = SECTIONS[backerSection]!.d;
          members.push(
            verticalMember(ctx, {
              kind: 'CORNER_POST',
              section: backerSection,
              // 넓은 면(d)이 관통벽을 따라 눕도록 faceDir 을 벽 법선으로 돌린다
              at: wallPoint(T.start, dirT, midS.station, sign * (thT / 2 - nb / 2)),
              zBottom,
              length: studLen,
              faceDir: perp(dirT),
              wallId: T.id,
              junctionId: j.id,
              ...(T.unitId ? { unitId: T.unitId } : {}),
              note:
                `백커(네일러) ${SECTIONS[backerSection]!.nominal} 눕혀댐 — ` +
                `가지벽(두께 ${Math.round(thS)}) 양면 마감 못받이, ` +
                `한쪽 걸침 ${Math.round((nd - thS) / 2)}mm (D712 / D731)`,
            }),
          );
          reserve(T.id, [midS.station - nd / 2 - 1, midS.station + nd / 2 + 1]);
        } else {
          // 래더 블로킹 — 스터드 배치 확정 후 채운다.
          // outward 는 접합부에서 가지벽이 뻗어나가는 방향이므로,
          // 블록은 그 쪽 면에 붙어야 가지벽 마감이 걸린다.
          const outwardS = normalize(endS.outward);
          const sign = Math.sign(dot(outwardS, perp(dirT))) || 1;
          ladderRequests.push({
            junctionId: j.id,
            throughWallId: T.id,
            stemWallId: S.id,
            station: midS.station,
            towardsSign: sign,
          });
        }
        break;
      }
      // ── 일직선 이음 ─────────────────────────────────────
      case 'SPLICE': {
        if (ends.length !== 2) break;
        const wA = byId.get(ends[0]!.wallId);
        const wB = byId.get(ends[1]!.wallId);
        if (!wA || !wB) break;
        const [P, S] = pickPrimary(wA, wB);
        const endP = ends.find((e) => e.wallId === P.id)!;
        const endS = ends.find((e) => e.wallId === S.id)!;
        const required = WALL.topPlateSpliceOffset.value;
        const lap = Math.min(required, 0.4 * wallLength(S));
        const aP = adjustOf(P.id, endP.at);
        const aS = adjustOf(S.id, endS.at);
        aP.bottom = 0;
        aS.bottom = 0;
        for (let ply = 0; ply < topPlies; ply++) {
          if (ply === 0) {
            aP.top[ply] = 0;
            aS.top[ply] = 0;
          } else {
            aP.top[ply] = lap;
            aS.top[ply] = -lap;
          }
        }
        placeEndStuds(P, endP.at, 0, j.id, endStudPlies(P));
        placeEndStuds(S, endS.at, 0, j.id, endStudPlies(S));
        if (lap < required - 1) {
          warnings.push(
            `${j.id} 일직선 이음: 상부 깔도리 이음 엇갈림을 ${Math.round(lap)}mm 밖에 ` +
              `확보하지 못했다(요구 ${required}mm). 인접 벽 길이가 짧다. ` +
              `이음 위치를 옮기거나 이음판으로 보강해야 한다.`,
          );
        }
        break;
      }
      // ── 십자 교차 ───────────────────────────────────────
      case 'CROSS': {
        warnings.push(
          `${j.id} 십자 교차: 두 벽이 서로의 중간을 가로지른다. ` +
            `한쪽 벽을 교차점에서 두 개로 분할해 T 교차 2개로 모델링해야 ` +
            `깔도리 연속성과 못받이를 정확히 산정할 수 있다.`,
        );
        break;
      }
      // ── 다중 교차 ───────────────────────────────────────
      case 'MULTI': {
        // 긴 벽을 분할선에서 자르면 "일직선 2조각 + 가지벽" 형태의 다중 교차가 생긴다.
        // 이 경우 두 조각을 하나의 관통선으로 보고 T 교차와 동일하게 상세를 확정할 수 있다.
        const pair = collinearPair(ends, byId, angleTolDeg);

        if (pair && ends.length >= 3) {
          const [cA, cB] = pair;
          const wA = byId.get(cA.wallId)!;
          const wB = byId.get(cB.wallId)!;
          const thThrough = Math.max(wallThickness(wA), wallThickness(wB));
          const stems = ends.filter((e) => e !== cA && e !== cB);

          // 관통선 두 조각: 아래겹은 맞댐, 위겹은 엇갈려 겹친다
          const [pLong, pShort] = pickPrimary(wA, wB);
          const eLong = pLong.id === wA.id ? cA : cB;
          const eShort = pShort.id === wA.id ? cA : cB;
          const required = WALL.topPlateSpliceOffset.value;
          const lap = Math.min(required, 0.4 * wallLength(pShort));
          const aL = adjustOf(pLong.id, eLong.at);
          const aS2 = adjustOf(pShort.id, eShort.at);
          aL.bottom = 0;
          aS2.bottom = 0;
          for (let ply = 0; ply < topPlies; ply++) {
            aL.top[ply] = ply === 0 ? 0 : lap;
            aS2.top[ply] = ply === 0 ? 0 : -lap;
          }

          // 가지벽은 관통선에 맞댄다
          const thStem = Math.max(
            ...stems.map((e) => {
              const w = byId.get(e.wallId);
              return w ? wallThickness(w) : 0;
            }),
            0,
          );
          for (const e of stems) {
            const w = byId.get(e.wallId);
            if (!w) continue;
            const a = adjustOf(w.id, e.at);
            a.bottom = -thThrough / 2;
            for (let ply = 0; ply < topPlies; ply++) a.top[ply] = -thThrough / 2;
            placeEndStuds(w, e.at, -thThrough / 2, j.id, endStudPlies(w));
          }

          // 관통선 두 조각의 단부 스터드가 가지벽 양옆을 감싸 못받이가 된다
          for (const e of [cA, cB]) {
            const w = byId.get(e.wallId);
            if (!w) continue;
            placeEndStuds(w, e.at, -thStem / 2, j.id, Math.max(1, endStudPlies(w)));
          }

          j.detail = 'DOUBLE_STUD';
          if (lap < required - 1) {
            warnings.push(
              `${j.id}: 관통선 상부 깔도리 이음 엇갈림을 ${Math.round(lap)}mm 밖에 ` +
                `확보하지 못했다(요구 ${required}mm). 이음판 보강을 검토해야 한다.`,
            );
          }
          break;
        }

        const names = [...new Set(j.members.map((m) => m.wallId))].join(', ');
        warnings.push(
          `${j.id} 다중 교차(${names}): 일직선으로 이어지는 벽 쌍을 찾지 못했다. ` +
            `깔도리 겹침 순서와 못받이 배치를 수동으로 확정해야 한다.`,
        );
        for (const e of ends) {
          const w = byId.get(e.wallId);
          if (!w) continue;
          placeEndStuds(w, e.at, 0, j.id, endStudPlies(w));
          const a = adjustOf(w.id, e.at);
          a.bottom = 0;
          for (let ply = 0; ply < topPlies; ply++) a.top[ply] = 0;
        }
        break;
      }
    }
  }
  return { members, reserved, endAdjust, ladderRequests, warnings };
}
// ─────────────────────────────────────────────────────────────
// 래더 블로킹
// ─────────────────────────────────────────────────────────────
export interface LadderInput {
  requests: LadderRequest[];
  walls: WallSpec[];
  /** 벽별 스터드 중심 station 목록 (정렬됨) */
  studStations: Map<string, number[]>;
  ctx: FramingContext;
}
/**
 * 관통벽 스터드 사이에 수평 블록을 사다리처럼 배치한다.
 * 블록의 넓은 면을 관통벽 내부 마감면에 맞춰 가지벽 내부 코너 못받이를 만든다.
 */
export function buildLadderBlocks(input: LadderInput): {
  members: Member[];
  warnings: string[];
} {
  const { requests, walls, studStations, ctx } = input;
  const byId = new Map(walls.map((w) => [w.id, w]));
  const members: Member[] = [];
  const warnings: string[] = [];
  const spacing = JUNCTION.ladderBlockingSpacing.value;
  const topPlies = WALL.topPlatePlies.value;
  for (const req of requests) {
    const T = byId.get(req.throughWallId);
    if (!T) continue;
    const dirT = wallDirection(T);
    const thT = wallThickness(T);
    const plateB = plateThickness(T.studSection);
    const studB = SECTIONS[T.studSection]!.b;
    const stations = (studStations.get(T.id) ?? []).slice().sort((a, b) => a - b);
    // 교차 위치를 품는 스터드 간 구간(bay)을 찾는다.
    // 모서리 블록은 벽의 첫(또는 마지막) 구간에 바로 넣는다.
    let lo: number | null = null;
    let hi: number | null = null;
    if (req.atEnd && stations.length >= 2) {
      // 단부 스터드는 여러 겹이라 간격이 거의 0 인 쌍이 생긴다.
      // 끝에서부터 훑어 블록이 들어갈 만한 첫 구간을 고른다.
      const MIN_BAY = 150;
      const idx = [...stations.keys()].slice(0, -1);
      const order = req.atEnd === 'START' ? idx : idx.slice().reverse();
      for (const i of order) {
        const a = stations[i]!;
        const b = stations[i + 1]!;
        if (b - a - studB >= MIN_BAY) {
          lo = a;
          hi = b;
          break;
        }
      }
    } else {
      for (let i = 0; i < stations.length - 1; i++) {
        const a = stations[i]!;
        const b = stations[i + 1]!;
        if (req.station >= a && req.station <= b) {
          lo = a;
          hi = b;
          break;
        }
      }
    }
    if (lo === null || hi === null) {
      warnings.push(
        `${req.junctionId} 래더 블로킹: 관통벽 ${T.id} 에서 교차위치를 품는 ` +
          `스터드 구간을 찾지 못했다. 교차부에 스터드가 직접 놓여 있을 수 있으므로 ` +
          `이중 스터드 상세로 전환해 검토해야 한다.`,
      );
      continue;
    }
    const clearStart = lo + studB / 2;
    const clearSpan = hi - lo - studB;
    if (clearSpan <= 0) continue;
    const blockSection: SectionId = NAILER_SECTION;
    const bd = SECTIONS[blockSection]!.d;
    const bb = SECTIONS[blockSection]!.b;
    // 가지벽 쪽 내부 마감면에 넓은 면을 맞춘다
    const offset = req.towardsSign * (thT / 2 - bd / 2);
    const zBottom = ctx.zBase + plateB * WALL.bottomPlatePlies.value;
    const zTop = ctx.zBase + ctx.wallHeight - plateB * topPlies;
    let n = 0;
    for (let z = zBottom + spacing; z < zTop - 1; z += spacing) {
      members.push(
        horizontalMember(ctx, {
          kind: 'LADDER_BLOCK',
          section: blockSection,
          from: wallPoint(T.start, dirT, clearStart, offset),
          dir: dirT,
          length: clearSpan,
          z: z + bb / 2,
          faceNormal: UP3,
          wallId: T.id,
          junctionId: req.junctionId,
          ...(T.unitId ? { unitId: T.unitId } : {}),
          note: `T 교차 래더 블로킹 — 가지벽 ${req.stemWallId} 내부 마감 못받이, 단열 연속성 확보`,
        }),
      );
      n++;
    }
    if (n === 0) {
      warnings.push(
        `${req.junctionId} 래더 블로킹: 벽 높이가 블록 간격(${spacing}mm)보다 작아 ` +
          `블록이 배치되지 않았다.`,
      );
    }
  }
  return { members, warnings };
}
