/**
 * 평면 스케치 — 바닥에 선을 그으면 벽이 된다
 *
 * 선은 절점(node)과 변(edge)의 그래프로 들고 있다.
 * 절점을 공유하므로 한 점을 옮기면 거기 붙은 벽이 함께 따라온다.
 *
 * 벽의 안팎은 자동으로 판정한다. 변의 중점에서 양쪽 법선으로 조금 나간 점을 잡고,
 * 그 점에서 반직선을 쏴 다른 변과 몇 번 만나는지 센다. 짝수면 바깥이다.
 * 한쪽이라도 바깥이면 외벽으로 본다.
 */

import type { Opening, Pt, WallRole, WallSpec } from '../model/types';
import type { SectionId } from '../lumber';
import { dist, intersectSegments, projectOnSegment } from '../model/geometry';
import { SECTIONS } from '../lumber';
import { OPENING } from '../kds/code-data';

export interface SketchNode {
  id: string;
  x: number;
  y: number;
}

export interface SketchEdge {
  id: string;
  /** 시작 절점 id */
  a: string;
  /** 끝 절점 id */
  b: string;
  /** 사용자가 지정한 역할. 없으면 자동 판정값을 쓴다. */
  role?: WallRole;
  /** 사용자가 지정한 스터드 단면. 없으면 역할별 기본값 */
  studSection?: SectionId;
  /**
   * 고정 — 기하가 잠긴다 (레빗의 핀).
   *
   * 다 잡아 둔 벽을 실수로 끌거나 지우는 것을 막는 장치다.
   * 잠기는 것은 **자리와 길이**뿐이다. 역할·단면·개구부 설정은 그대로 고칠 수
   * 있고 (레빗도 그렇다), 개구부를 벽 안에서 옮기는 것도 벽 자리를 안 바꾸므로
   * 막지 않는다. 지우기는 막는다 — 핀의 뜻이 "실수로 건드리지 말라" 이므로.
   */
  pinned?: boolean;
  openings: Opening[];
}

export interface Sketch {
  nodes: SketchNode[];
  edges: SketchEdge[];
  /** 공간 이름 — 키는 경계 벽 id 를 정렬해 만든 방 id */
  roomNames?: Record<string, string>;
}

export const emptySketch = (): Sketch => ({ nodes: [], edges: [], roomNames: {} });

/** 절점 좌표 */
export function nodePt(s: Sketch, id: string): Pt | null {
  const n = s.nodes.find((x) => x.id === id);
  return n ? { x: n.x, y: n.y } : null;
}

export interface Seg {
  id: string;
  a: Pt;
  b: Pt;
}

/** 변을 좌표 선분으로 */
export function segments(s: Sketch): Seg[] {
  const out: Seg[] = [];
  for (const e of s.edges) {
    const a = nodePt(s, e.a);
    const b = nodePt(s, e.b);
    if (a && b && dist(a, b) > 1) out.push({ id: e.id, a, b });
  }
  return out;
}

export const edgeLength = (s: Sketch, e: SketchEdge): number => {
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  return a && b ? dist(a, b) : 0;
};

// ─────────────────────────────────────────────────────────────
// 편집
// ─────────────────────────────────────────────────────────────

let seq = 0;
const nid = (): string => `n${++seq}`;
const eid = (): string => `w${++seq}`;
/** 개구부 id — 벽 id 에 일련번호를 붙인다 (시각으로 만들면 같은 밀리초에 겹친다) */
export const openingId = (wallId: string): string => `${wallId}-o${++seq}`;

export function resetSketchSeq(n = 0): void {
  seq = n;
}

/** 허용오차 안에 있는 절점을 찾는다 */
export function findNode(s: Sketch, p: Pt, tol = 120): SketchNode | null {
  let best: SketchNode | null = null;
  let bestD = tol;
  for (const n of s.nodes) {
    const d = dist(p, { x: n.x, y: n.y });
    if (d <= bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

/** 절점을 얻거나 새로 만든다 */
export function ensureNode(s: Sketch, p: Pt, tol = 120): { sketch: Sketch; id: string } {
  const hit = findNode(s, p, tol);
  if (hit) return { sketch: s, id: hit.id };
  const n: SketchNode = { id: nid(), x: p.x, y: p.y };
  return { sketch: { ...s, nodes: [...s.nodes, n] }, id: n.id };
}

/** 선 하나를 추가한다. 같은 두 점을 잇는 선이 이미 있으면 무시한다. */
export function addEdge(s: Sketch, from: Pt, to: Pt, tol = 120): Sketch {
  if (dist(from, to) < 1) return s;
  const r1 = ensureNode(s, from, tol);
  const r2 = ensureNode(r1.sketch, to, tol);
  if (r1.id === r2.id) return s;
  const exists = r2.sketch.edges.some(
    (e) => (e.a === r1.id && e.b === r2.id) || (e.a === r2.id && e.b === r1.id),
  );
  if (exists) return r2.sketch;
  return {
    ...r2.sketch,
    edges: [...r2.sketch.edges, { id: eid(), a: r1.id, b: r2.id, openings: [] }],
  };
}

/**
 * 벽을 한 점에서 둘로 나눈다 (캐드의 break).
 *
 * 개구부는 어느 쪽에 걸치느냐에 따라 나뉘어 따라가고, 뒷조각의 offset 은
 * 새 시작점 기준으로 다시 잰다. 나누는 점에 걸친 개구부는 나눌 수 없으므로
 * 그대로 둔 채 null 을 돌려준다 — 부르는 쪽에서 왜 안 되는지 알려야 한다.
 *
 * station 은 벽 시작점에서 잰 거리.
 */
export function splitEdge(
  s: Sketch,
  edgeId: string,
  station: number,
): { sketch: Sketch; nodeId: string; edgeIds: [string, string] } | { error: string } {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return { error: '그런 벽이 없다' };
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return { error: '벽 끝점을 찾지 못했다' };
  const L = dist(a, b);
  if (L < 2 * MIN_WALL_LENGTH) {
    return { error: `벽이 ${Math.round(L)}mm 라 둘로 나누면 ${MIN_WALL_LENGTH}mm 보다 짧아진다` };
  }
  if (station < MIN_WALL_LENGTH || station > L - MIN_WALL_LENGTH) {
    return {
      error:
        `나누는 자리가 벽 끝에서 ${MIN_WALL_LENGTH}mm 안쪽이어야 한다 ` +
        `(지금 ${Math.round(station)}mm / 벽 길이 ${Math.round(L)}mm)`,
    };
  }
  const clear = OPENING.endClearance.value;
  const straddling = e.openings.find(
    (o) => o.offset - clear < station && station < o.offset + o.width + clear,
  );
  if (straddling) {
    return {
      error:
        `그 자리는 개구부(${Math.round(straddling.offset)}~` +
        `${Math.round(straddling.offset + straddling.width)}mm)와 단부 여유에 걸린다`,
    };
  }

  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const mid = { x: a.x + u.x * station, y: a.y + u.y * station };
  const node: SketchNode = { id: nid(), x: mid.x, y: mid.y };

  const front = e.openings.filter((o) => o.offset + o.width <= station);
  const back = e.openings
    .filter((o) => o.offset >= station)
    .map((o) => ({ ...o, offset: o.offset - station }));

  const e1: SketchEdge = { ...e, id: eid(), b: node.id, openings: front };
  const e2: SketchEdge = { ...e, id: eid(), a: node.id, openings: back };
  return {
    sketch: {
      ...s,
      nodes: [...s.nodes, node],
      edges: s.edges.flatMap((x) => (x.id === edgeId ? [e1, e2] : [x])),
    },
    nodeId: node.id,
    edgeIds: [e1.id, e2.id],
  };
}

/**
 * 벽 길이를 숫자로 지정한다. 캐드에서 치수를 고쳐 넣는 것과 같다.
 *
 * anchor 쪽 끝은 가만히 두고 반대쪽 끝을 축 위에서 민다. 그 끝에 붙어 있는
 * 다른 벽은 절점을 공유하므로 함께 따라온다.
 * 개구부가 들어갈 자리가 모자라면 줄이지 않는다.
 */
export function setEdgeLength(
  s: Sketch,
  edgeId: string,
  length: number,
  anchor: 'START' | 'END' = 'START',
): { sketch: Sketch } | { error: string } {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return { error: '그런 벽이 없다' };
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return { error: '벽 끝점을 찾지 못했다' };
  const L = dist(a, b);
  if (L < 1) return { error: '길이가 0 인 벽' };
  // 시작점을 붙잡으면 개구부는 제자리(offset 그대로)이므로 가장 먼 개구부 끝이 한계다.
  // 끝점을 붙잡으면 개구부가 함께 당겨지므로 그 검사는 아래에서 따로 한다.
  const need = anchor === 'START' ? minWallLength(e) : MIN_WALL_LENGTH;
  if (length < need) {
    return {
      error:
        need > MIN_WALL_LENGTH
          ? `개구부와 단부 여유 때문에 ${Math.round(need)}mm 보다 짧게 할 수 없다`
          : `벽은 ${MIN_WALL_LENGTH}mm 보다 짧게 할 수 없다`,
    };
  }
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  // 끝점을 옮기면 그 절점을 함께 쓰는 이웃 벽도 따라 움직인다.
  // 이웃이 한계보다 짧아지거나 개구부가 끝에 붙어 버리면 거절한다.
  // (예전에는 이 벽만 보고 넘겨, 옆의 짧은 벽이 0 으로 찌그러졌다)
  const wasShort = new Set(tooShortWalls(s).map((x) => x.id));
  const crushed = (next: Sketch): string | null => {
    const now = tooShortWalls(next).filter((x) => x.id !== edgeId && !wasShort.has(x.id));
    return now.length > 0 ? `옆 벽(${now.map((x) => x.id).join(', ')})이 한계보다 짧아진다` : null;
  };
  if (anchor === 'START') {
    const next = moveNode(s, e.b, { x: a.x + u.x * length, y: a.y + u.y * length });
    const bad = crushed(next);
    return bad ? { error: bad } : { sketch: next };
  }
  // 끝점을 붙잡고 시작점을 당기면 개구부가 세계좌표상 제자리에 남도록 offset 을 고친다
  const shift = L - length;
  const next = moveNode(s, e.a, { x: b.x - u.x * length, y: b.y - u.y * length });
  const moved = e.openings.map((o) => ({ ...o, offset: o.offset - shift }));
  const clear = OPENING.endClearance.value;
  if (moved.some((o) => o.offset < clear)) {
    return { error: '시작점을 그만큼 당기면 개구부가 벽 끝에 너무 붙는다' };
  }
  const done = e.openings.length === 0 ? next : updateEdge(next, e.id, { openings: moved });
  const bad = crushed(done);
  return bad ? { error: bad } : { sketch: done };
}

/**
 * 벽을 이웃에서 떼어 낸다 (이동 도구의 Shift).
 * 끝점을 공유하던 다른 벽은 제자리에 남고, 이 벽만 제 절점을 갖는다.
 */
export function detachEdge(s: Sketch, edgeId: string): Sketch {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return s;
  const shared = (nodeId: string): boolean =>
    s.edges.some((x) => x.id !== edgeId && (x.a === nodeId || x.b === nodeId));
  const nodes = [...s.nodes];
  let a = e.a;
  let b = e.b;
  if (shared(e.a)) {
    const p = nodePt(s, e.a);
    if (p) {
      const n: SketchNode = { id: nid(), x: p.x, y: p.y };
      nodes.push(n);
      a = n.id;
    }
  }
  if (shared(e.b)) {
    const p = nodePt(s, e.b);
    if (p) {
      const n: SketchNode = { id: nid(), x: p.x, y: p.y };
      nodes.push(n);
      b = n.id;
    }
  }
  if (a === e.a && b === e.b) return s;
  return { ...s, nodes, edges: s.edges.map((x) => (x.id === edgeId ? { ...x, a, b } : x)) };
}

/** 벽을 통째로 옮긴다. 끝점을 공유하는 이웃 벽은 따라 늘어난다. */
export function translateEdge(s: Sketch, edgeId: string, dx: number, dy: number): Sketch {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return s;
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return s;
  let next = moveNode(s, e.a, { x: a.x + dx, y: a.y + dy });
  next = moveNode(next, e.b, { x: b.x + dx, y: b.y + dy });
  return next;
}

/**
 * 벽을 복사해 옮겨 놓는다 (이동 도구의 Ctrl).
 * 복사본은 제 절점을 갖고 개구부까지 그대로 따라온다.
 */
export function duplicateEdge(
  s: Sketch,
  edgeId: string,
  dx: number,
  dy: number,
): { sketch: Sketch; edgeId: string } {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return { sketch: s, edgeId };
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return { sketch: s, edgeId };
  const na: SketchNode = { id: nid(), x: a.x + dx, y: a.y + dy };
  const nb: SketchNode = { id: nid(), x: b.x + dx, y: b.y + dy };
  const copyId = eid();
  const copy: SketchEdge = {
    ...e,
    id: copyId,
    a: na.id,
    b: nb.id,
    // 복사본은 고정을 물려받지 않는다 (복사·배열 결과는 핀이 풀린 채로 나온다)
    pinned: undefined,
    // 복사본의 개구부는 id 를 새로 받는다. 같은 벽을 두 번 복사하면
    // 예전 방식(`${o.id}c${i}`)은 두 복사본이 같은 id 를 갖게 됐고,
    // 개구부 하나를 고르면 두 벽에서 함께 밝아졌다.
    openings: e.openings.map((o) => ({ ...o, id: openingId(copyId) })),
  };
  return {
    sketch: { ...s, nodes: [...s.nodes, na, nb], edges: [...s.edges, copy] },
    edgeId: copy.id,
  };
}

/**
 * 고른 벽 여러 매를 한꺼번에 옮긴다.
 *
 * 고른 벽들의 절점만 움직인다. 고르지 않은 이웃 벽이 그 절점을 함께 쓰고 있으면
 * 벽 하나를 밀 때와 똑같이 따라 늘어난다 — 평면이 끊어지지 않는 쪽을 택했다.
 * 끊어서 옮기려면 먼저 떼어낸다(Shift).
 */
export function translateEdges(s: Sketch, edgeIds: string[], dx: number, dy: number): Sketch {
  if (dx === 0 && dy === 0) return s;
  const ids = new Set(edgeIds);
  const nodeIds = new Set<string>();
  for (const e of s.edges) {
    if (!ids.has(e.id)) continue;
    nodeIds.add(e.a);
    nodeIds.add(e.b);
  }
  if (nodeIds.size === 0) return s;
  const next: Sketch = {
    ...s,
    nodes: s.nodes.map((n) => (nodeIds.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
  };
  // 고르지 않은 이웃 벽이 따라 늘거나 줄어든다. 더 줄일 수 없는 데까지 가면
  // 거기서 멈춘다. 안 그러면 벽이 0 으로 찌부러져 평면에서 사라지는데,
  // sketch 에는 남아 있어 클릭해 고칠 수도 지울 수도 없게 된다.
  if (tooShortWalls(next).length > tooShortWalls(s).length) return s;
  return next;
}

/**
 * 고른 벽 여러 매를 한꺼번에 복사한다.
 *
 * 고른 벽들이 공유하던 절점은 복사본에서도 공유한다 — 모듈 네 벽을 골라
 * 복사하면 복사본도 네 귀가 붙은 한 덩어리로 남는다.
 * 고르지 않은 이웃 벽에는 손대지 않는다 (복사는 원본을 건드리지 않는다).
 */
export function duplicateEdges(
  s: Sketch,
  edgeIds: string[],
  dx: number,
  dy: number,
): { sketch: Sketch; edgeIds: string[] } {
  const ids = new Set(edgeIds);
  const picked = s.edges.filter((e) => ids.has(e.id));
  if (picked.length === 0) return { sketch: s, edgeIds: [] };
  const map = new Map<string, SketchNode>();
  for (const e of picked) {
    for (const id of [e.a, e.b]) {
      if (map.has(id)) continue;
      const q = s.nodes.find((n) => n.id === id);
      if (q) map.set(id, { id: nid(), x: q.x + dx, y: q.y + dy });
    }
  }
  const copies: SketchEdge[] = [];
  for (const e of picked) {
    const a = map.get(e.a);
    const b = map.get(e.b);
    if (!a || !b) continue;
    const id = eid();
    copies.push({
      ...e,
      id,
      a: a.id,
      b: b.id,
      // 복사본은 고정을 물려받지 않는다 — 막 만든 것은 아직 자리를 잡는 중이다
      // (레빗도 복사·배열 결과는 핀이 풀린 상태로 나온다)
      pinned: undefined,
      openings: e.openings.map((o) => ({ ...o, id: openingId(id) })),
    });
  }
  return {
    sketch: { ...s, nodes: [...s.nodes, ...map.values()], edges: [...s.edges, ...copies] },
    edgeIds: copies.map((e) => e.id),
  };
}

/**
 * 같은 줄로 이어지는 벽들 (더블클릭 연쇄 선택).
 *
 * 벽은 T 접합이나 교차점에서 여러 토막으로 나뉜다. 길이를 고치거나 통째로
 * 옮길 때는 그 줄 전체를 한 번에 잡아야 한다. 절점을 타고 가면서 **같은
 * 방향으로 이어지는**(1° 안) 벽만 모은다. 갈림길(세 갈래 이상)에서도
 * 같은 줄만 따라가므로 평면 전체로 번지지 않는다.
 */
/**
 * 두 벽을 교점까지 늘이거나 잘라 모서리로 만든다 (캐드의 trim/extend, 반지름 0 필렛).
 *
 * 절점을 손으로 겹쳐 놓아야 붙던 것을 명령 하나로 끝낸다.
 * - 교점에 가까운 끝을 옮긴다 (긴 쪽을 남긴다 — 캐드와 같다)
 * - 길이 변경은 `setEdgeLength` 를 쓰므로 개구부·이웃 벽 한계가 그대로 걸린다
 * - 옮긴 두 끝은 한 절점으로 합쳐, 모서리로 진짜 이어 놓는다
 */
export function cornerEdges(
  s: Sketch,
  id1: string,
  id2: string,
): { sketch: Sketch; moved: number; dropped: number } | { error: string } {
  if (id1 === id2) return { error: '서로 다른 두 벽을 고르세요' };
  const e1 = s.edges.find((x) => x.id === id1);
  const e2 = s.edges.find((x) => x.id === id2);
  if (!e1 || !e2) return { error: '그런 벽이 없다' };
  if (e1.a === e2.a || e1.a === e2.b || e1.b === e2.a || e1.b === e2.b) {
    return { error: '두 벽은 이미 한 점에서 만납니다' };
  }
  const a1 = nodePt(s, e1.a);
  const b1 = nodePt(s, e1.b);
  const a2 = nodePt(s, e2.a);
  const b2 = nodePt(s, e2.b);
  if (!a1 || !b1 || !a2 || !b2) return { error: '벽 끝점을 찾지 못했다' };
  const u1 = { x: b1.x - a1.x, y: b1.y - a1.y };
  const u2 = { x: b2.x - a2.x, y: b2.y - a2.y };
  const L1 = Math.hypot(u1.x, u1.y);
  const L2 = Math.hypot(u2.x, u2.y);
  if (L1 < 1 || L2 < 1) return { error: '길이가 0 인 벽' };
  const cr = u1.x * u2.y - u1.y * u2.x;
  if (Math.abs(cr) / (L1 * L2) < 1e-3) {
    return { error: '나란한 두 벽은 모서리로 이을 수 없습니다' };
  }
  const t = ((a2.x - a1.x) * u2.y - (a2.y - a1.y) * u2.x) / cr;
  const X = { x: a1.x + u1.x * t, y: a1.y + u1.y * t };

  // 교점까지 얼마나 끌려가는가 — 엉뚱한 두 벽을 고르면 벽이 수백 m 날아간다
  const MAX_REACH = 20000;
  const reach1 = Math.min(dist(a1, X), dist(b1, X));
  const reach2 = Math.min(dist(a2, X), dist(b2, X));
  if (reach1 > MAX_REACH || reach2 > MAX_REACH) {
    return {
      error: `교점이 ${Math.round(Math.max(reach1, reach2) / 1000)}m 떨어져 있어 잇지 않습니다`,
    };
  }

  let cur = s;
  const movedIds: string[] = [];
  for (const [e, a, b] of [
    [e1, a1, b1],
    [e2, a2, b2],
  ] as [SketchEdge, Pt, Pt][]) {
    const nearA = dist(a, X) <= dist(b, X);
    const fixed = nearA ? b : a;
    const r = setEdgeLength(cur, e.id, dist(fixed, X), nearA ? 'END' : 'START');
    if ('error' in r) return { error: `${e.id}: ${r.error}` };
    cur = r.sketch;
    movedIds.push(nearA ? e.a : e.b);
  }
  // 옮긴 두 끝을 한 절점으로 — 이제 진짜 모서리다.
  // 합치면서 자리를 잃은 개구부가 있으면 부르는 쪽이 알려야 한다
  // (말없이 사라지면 나중에 도면을 보고서야 안다 — 절점 끌어 합치기와 같은 규칙).
  const [n1, n2] = movedIds as [string, string];
  const report = { dropped: 0 };
  const merged = mergeNodes(cur, n1, n2, report);
  return {
    sketch: merged,
    moved: Math.round(Math.max(reach1, reach2)),
    dropped: report.dropped,
  };
}

/**
 * 거울·회전으로 옮기는 절점을 고르지 않은 벽이 함께 쓰는지 본다.
 *
 * 평행이동(밀기)은 이웃 벽이 따라와도 모양이 유지되지만, 거울·회전은 다르다 —
 * 이웃 벽이 비스듬해지거나 다른 벽을 가로질러 평면이 조용히 망가진다.
 * 길이는 그대로이므로 `tooShortWalls` 검사로는 걸리지 않는다.
 * 캐드의 MIRROR/ROTATE 도 고른 것만 옮기므로, 여기서는 아예 거절한다.
 */
function outsideAtNodes(s: Sketch, pick: Set<string>, nodeIds: Set<string>): string[] {
  const out: string[] = [];
  for (const e of s.edges) {
    if (pick.has(e.id)) continue;
    if (nodeIds.has(e.a) || nodeIds.has(e.b)) out.push(e.id);
  }
  return out;
}

/** 이웃 벽 이름을 세 개까지만 적는다 (알림이 길어지면 읽지 않는다) */
function fewIds(ids: string[]): string {
  const head = ids.slice(0, 3).join(', ');
  return ids.length > 3 ? `${head} 외 ${ids.length - 3}매` : head;
}

/**
 * 고른 벽들을 축에 대해 뒤집는다 (거울 · 대칭 복사).
 *
 * 모듈 유닛을 좌우 반전해 붙이는 일이 흔하므로 복사 쪽도 함께 둔다.
 * - axis 'X' 는 세로선 x = at 에 대한 좌우 뒤집기, 'Y' 는 가로선 y = at 에 대한 상하 뒤집기
 * - 개구부 위치(offset)는 시작점에서 재므로, 두 끝점이 함께 뒤집히면 저절로 따라간다
 * - 고른 벽의 절점만 옮긴다 — 그 절점을 함께 쓰는 이웃 벽은 벽을 밀 때처럼 따라온다
 */
export function mirrorEdges(
  s: Sketch,
  edgeIds: string[],
  axis: 'X' | 'Y',
  at: number,
  copy: boolean,
): { sketch: Sketch; edgeIds: string[] } | { error: string } {
  const want = new Set(edgeIds.filter((id) => s.edges.some((e) => e.id === id)));
  if (want.size === 0) return { error: '뒤집을 벽이 없습니다' };
  let cur = s;
  let target = [...want];
  if (copy) {
    const r = duplicateEdges(s, target, 0, 0);
    if (r.edgeIds.length === 0) return { error: '복사하지 못했습니다' };
    cur = r.sketch;
    target = r.edgeIds;
  }
  const pick = new Set(target);
  const nodeIds = new Set<string>();
  for (const e of cur.edges) {
    if (!pick.has(e.id)) continue;
    nodeIds.add(e.a);
    nodeIds.add(e.b);
  }
  const stuck = outsideAtNodes(cur, pick, nodeIds);
  if (stuck.length > 0) {
    return {
      error: `고른 벽이 이웃 벽(${fewIds(
        stuck,
      )})과 끝점을 함께 씁니다 — 둘레를 모두 고르거나 Shift 로 끌어 떼어내세요`,
    };
  }
  const nodes = cur.nodes.map((n) =>
    nodeIds.has(n.id)
      ? axis === 'X'
        ? { ...n, x: 2 * at - n.x }
        : { ...n, y: 2 * at - n.y }
      : n,
  );
  // 거울은 좌우를 바꾼다 — 벽 법선이 뒤집히므로 문 열림 방향도 같이 뒤집어야
  // 거울에 비친 모습 그대로가 된다 (경첩은 offset 이 따라가므로 저절로 맞는다).
  const edges = cur.edges.map((e) => {
    if (!pick.has(e.id)) return e;
    if (!e.openings.some((o) => o.kind === 'DOOR')) return e;
    return {
      ...e,
      openings: e.openings.map((o) =>
        o.kind === 'DOOR' ? { ...o, swing: (o.swing ?? 'POS') === 'POS' ? 'NEG' : 'POS' } : o,
      ) as SketchEdge['openings'],
    };
  });
  const next: Sketch = { ...cur, nodes, edges };
  return { sketch: next, edgeIds: target };
}

/**
 * 고른 벽들을 90° 돌린다 (직각만 다루므로 90° 단위면 충분하다).
 *
 * turns = 1 이면 반시계, -1 이면 시계 방향. 중심은 부르는 쪽이 정한다
 * (보통 선택 경계상자 가운데를 격자에 맞춰 넘긴다).
 */
export function rotateEdges(
  s: Sketch,
  edgeIds: string[],
  turns: 1 | -1,
  cx: number,
  cy: number,
): { sketch: Sketch; edgeIds: string[] } | { error: string } {
  const pick = new Set(edgeIds.filter((id) => s.edges.some((e) => e.id === id)));
  if (pick.size === 0) return { error: '돌릴 벽이 없습니다' };
  const nodeIds = new Set<string>();
  for (const e of s.edges) {
    if (!pick.has(e.id)) continue;
    nodeIds.add(e.a);
    nodeIds.add(e.b);
  }
  const nodes = s.nodes.map((n) => {
    if (!nodeIds.has(n.id)) return n;
    const dx = n.x - cx;
    const dy = n.y - cy;
    // 반시계 90°: (dx, dy) → (−dy, dx)
    const rx = turns > 0 ? -dy : dy;
    const ry = turns > 0 ? dx : -dx;
    return { ...n, x: Math.round(cx + rx), y: Math.round(cy + ry) };
  });
  const stuck = outsideAtNodes(s, pick, nodeIds);
  if (stuck.length > 0) {
    return {
      error: `고른 벽이 이웃 벽(${fewIds(
        stuck,
      )})과 끝점을 함께 씁니다 — 둘레를 모두 고르거나 Shift 로 끌어 떼어내세요`,
    };
  }
  const next: Sketch = { ...s, nodes };
  return { sketch: next, edgeIds: [...pick] };
}

/** 고른 벽들의 중심선 경계상자 */
export function edgesBounds(
  s: Sketch,
  edgeIds: string[],
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const want = new Set(edgeIds);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const e of s.edges) {
    if (!want.has(e.id)) continue;
    for (const q of [nodePt(s, e.a), nodePt(s, e.b)]) {
      if (!q) continue;
      minX = Math.min(minX, q.x);
      minY = Math.min(minY, q.y);
      maxX = Math.max(maxX, q.x);
      maxY = Math.max(maxY, q.y);
    }
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

export function collinearChain(s: Sketch, edgeId: string): string[] {
  const start = s.edges.find((e) => e.id === edgeId);
  if (!start) return [];
  const dirOf = (e: SketchEdge): Pt | null => {
    const a = nodePt(s, e.a);
    const b = nodePt(s, e.b);
    if (!a || !b) return null;
    const L = dist(a, b);
    return L < 1 ? null : { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  };
  const u0 = dirOf(start);
  if (!u0) return [edgeId];
  const picked = new Set<string>([edgeId]);
  const queue: string[] = [edgeId];
  while (queue.length > 0) {
    const id = queue.pop()!;
    const e = s.edges.find((x) => x.id === id);
    if (!e) continue;
    for (const node of [e.a, e.b]) {
      for (const other of s.edges) {
        if (picked.has(other.id)) continue;
        if (other.a !== node && other.b !== node) continue;
        const u = dirOf(other);
        if (!u) continue;
        if (Math.abs(u0.x * u.y - u0.y * u.x) > 0.02) continue; // 꺾인다
        picked.add(other.id);
        queue.push(other.id);
      }
    }
  }
  return [...picked];
}

/**
 * 나누기 전의 변 id 를 나뉜 뒤의 조각들로 다시 가리킨다.
 *
 * 벽을 가로지르면 그 벽은 둘로 나뉘고 id 가 바뀐다. 고른 것이나 방금
 * 붙여넣은 것이 그대로 옛 id 를 들고 있으면, 화살표도 Delete 도 조용히
 * 아무 일도 하지 않는다. 옛 자리 위에 올라앉은 조각을 모두 찾아 돌려준다.
 */
export function remapEdgeIds(before: Sketch, after: Sketch, ids: string[]): string[] {
  const out: string[] = [];
  const segA = segments(after);
  const segB = segments(before);
  for (const id of ids) {
    if (after.edges.some((e) => e.id === id)) {
      out.push(id);
      continue;
    }
    const gone = segB.find((x) => x.id === id);
    if (!gone) continue;
    const L = dist(gone.a, gone.b);
    if (L < 1) continue;
    for (const x of segA) {
      const m = { x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 };
      if (projectOnSegment(m, gone.a, gone.b, 1).distance > 1) continue;
      if (dist(x.a, x.b) > L + 1) continue; // 더 긴 벽은 그 벽의 조각이 아니다
      out.push(x.id);
    }
  }
  return [...new Set(out)];
}

/** 떠낸 벽 한 장 — 좌표로 들고 있으므로 스케치가 바뀌어도 살아 있다 */
export interface ClipEdge {
  a: Pt;
  b: Pt;
  role?: WallRole;
  studSection?: SectionId;
  openings: Opening[];
}

/**
 * 고른 벽들을 좌표로 떠낸다 (Ctrl+C).
 *
 * id 가 아니라 좌표로 들고 있어야 한다. 뜬 뒤에 원본을 지우거나 나눠도
 * 붙여넣기가 멀쩡해야 하기 때문이다. 기준점은 경계상자의 왼아래 귀다.
 */
export function copyEdges(s: Sketch, edgeIds: string[]): { base: Pt; edges: ClipEdge[] } {
  const ids = new Set(edgeIds);
  const out: ClipEdge[] = [];
  let minX = Infinity;
  let minY = Infinity;
  for (const e of s.edges) {
    if (!ids.has(e.id)) continue;
    const a = nodePt(s, e.a);
    const b = nodePt(s, e.b);
    if (!a || !b) continue;
    minX = Math.min(minX, a.x, b.x);
    minY = Math.min(minY, a.y, b.y);
    out.push({
      a,
      b,
      ...(e.role ? { role: e.role } : {}),
      ...(e.studSection ? { studSection: e.studSection } : {}),
      openings: e.openings.map((o) => ({ ...o })),
    });
  }
  if (out.length === 0) return { base: { x: 0, y: 0 }, edges: [] };
  return { base: { x: minX, y: minY }, edges: out };
}

/**
 * 떠낸 벽들을 dx·dy 만큼 옮겨 넣는다 (Ctrl+V).
 *
 * 떠낸 것들끼리 끝점이 같은 자리면 절점을 공유한다 — 모듈 네 벽을 떠서
 * 붙이면 네 귀가 붙은 한 덩어리로 들어온다. 이미 있던 벽에는 붙지 않는다
 * (가로지른 자리는 뒤에서 healCrossings 가 정리한다).
 */
export function pasteEdges(
  s: Sketch,
  clip: ClipEdge[],
  dx: number,
  dy: number,
): { sketch: Sketch; edgeIds: string[] } {
  if (clip.length === 0) return { sketch: s, edgeIds: [] };
  const made = new Map<string, SketchNode>();
  const key = (q: Pt): string => `${Math.round(q.x)},${Math.round(q.y)}`;
  const nodeFor = (q: Pt): SketchNode => {
    const p = { x: q.x + dx, y: q.y + dy };
    const k = key(p);
    const had = made.get(k);
    if (had) return had;
    const made1: SketchNode = { id: nid(), x: p.x, y: p.y };
    made.set(k, made1);
    return made1;
  };
  const edges: SketchEdge[] = [];
  for (const c of clip) {
    const a = nodeFor(c.a);
    const b = nodeFor(c.b);
    if (a.id === b.id) continue;
    const id = eid();
    edges.push({
      id,
      a: a.id,
      b: b.id,
      ...(c.role ? { role: c.role } : {}),
      ...(c.studSection ? { studSection: c.studSection } : {}),
      openings: c.openings.map((o) => ({ ...o, id: openingId(id) })),
    });
  }
  return {
    sketch: { ...s, nodes: [...s.nodes, ...made.values()], edges: [...s.edges, ...edges] },
    edgeIds: edges.map((e) => e.id),
  };
}

/** 고른 벽들의 경계상자 기준점 — 여러 매를 옮길 때 스냅 대상이 된다 */
export function wallsSnapPoints(
  s: Sketch,
  edgeIds: string[],
  thicknessOf: (edgeId: string) => number,
): SnapPoint[] {
  const out: SnapPoint[] = [];
  for (const id of edgeIds) for (const q of wallSnapPoints(s, id, thicknessOf(id))) out.push(q);
  return out;
}

export function removeEdge(s: Sketch, edgeId: string): Sketch {
  const edges = s.edges.filter((e) => e.id !== edgeId);
  const used = new Set(edges.flatMap((e) => [e.a, e.b]));
  return { ...s, nodes: s.nodes.filter((n) => used.has(n.id)), edges };
}

/** 벽을 더 줄일 수 없는 한계 — 개구부와 그 양옆 골조가 들어갈 자리 */
export const MIN_WALL_LENGTH = 300;

/**
 * 이 벽이 가질 수 있는 최소 길이.
 * 개구부가 있으면 가장 먼 개구부의 끝에 단부 여유를 더한 값까지만 줄일 수 있다.
 * 개구부 위치(offset)는 벽 시작점에서 재므로, 어느 쪽 끝을 당기든 같은 식이 된다.
 */
export function minWallLength(e: SketchEdge): number {
  let need = MIN_WALL_LENGTH;
  for (const o of e.openings) {
    need = Math.max(need, o.offset + o.width + OPENING.endClearance.value);
  }
  return need;
}

/** 지금 길이가 한계에 걸린 벽들 */
export function tooShortWalls(s: Sketch): SketchEdge[] {
  return s.edges.filter((e) => {
    const a = nodePt(s, e.a);
    const b = nodePt(s, e.b);
    if (!a || !b) return false;
    if (dist(a, b) < minWallLength(e) - 0.5) return true;
    // 개구부가 벽 밖으로 밀려났거나 끝에 너무 붙었으면 그것도 한계 위반
    const clear = OPENING.endClearance.value;
    return e.openings.some((o) => o.offset < clear - 0.5);
  });
}

/**
 * 절점들이 n 방향으로 d 만큼 움직일 때, 개구부 때문에 못 가는 만큼을 잘라낸다.
 *
 * 한쪽 끝만 움직이는 벽은 축방향으로 늘거나 줄어든다. 축방향 성분을 k = n·u 라 하면
 * 그 끝이 축을 따라 간 거리는 k·d 다.
 *   - 끝점(b)이 움직이면: 개구부는 그대로. 길이가 L + k·d 이므로
 *     L + k·d >= (가장 먼 개구부 끝 + 여유)
 *   - 시작점(a)이 움직이면: 개구부는 제자리에 남고 offset 이 k·d 만큼 줄어든다.
 *     k·d <= (가장 가까운 개구부 옆선 − 여유), 그리고 k·d <= L − 최소길이
 * k 가 0 에 가까우면 그 벽은 회전할 뿐 짧아지지 않으므로 건너뛴다.
 */
function clampByOpenings(s: Sketch, moving: Set<string>, n: Pt, d: number): number {
  const clear = OPENING.endClearance.value;
  let lo = -Infinity;
  let hi = Infinity;
  for (const e of s.edges) {
    const ma = moving.has(e.a);
    const mb = moving.has(e.b);
    if (ma === mb) continue; // 둘 다 움직이거나 둘 다 가만히 → 길이 안 변함
    const a = nodePt(s, e.a);
    const b = nodePt(s, e.b);
    if (!a || !b) continue;
    const L = dist(a, b);
    if (L < 1) continue;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const k = n.x * u.x + n.y * u.y;
    // 축방향 성분이 0 이면 길이가 변하지 않는다. 0 만 건너뛴다.
    // 예전에는 0.5 미만을 건너뛰어, 밀기 방향과 60° 넘게 기운 이웃 벽은
    // 아무리 짧아져도 걸리지 않았다 (k=0.3 이면 1000 밀 때 300 줄어든다).
    if (Math.abs(k) < 1e-6) continue;

    // k·d 에 걸리는 하한/상한을 모은다.
    // tooShortWalls 가 0.5mm 는 눈감아 주므로 여기도 같은 만큼 느슨하게 둔다.
    // 아니면 한계에 딱 걸린 이웃 벽 하나 때문에 밀기가 통째로 거절된다.
    const SLACK = 0.5;
    let kdMin = -Infinity;
    let kdMax = Infinity;
    if (mb) {
      let lmin = MIN_WALL_LENGTH;
      for (const o of e.openings) lmin = Math.max(lmin, o.offset + o.width + clear);
      kdMin = lmin - L - SLACK;
    } else {
      kdMax = L - MIN_WALL_LENGTH + SLACK;
      for (const o of e.openings) kdMax = Math.min(kdMax, o.offset - clear + SLACK);
    }

    // k·d >= kdMin, k·d <= kdMax  →  d 의 구간으로 옮긴다
    if (k > 0) {
      if (kdMin > -Infinity) lo = Math.max(lo, kdMin / k);
      if (kdMax < Infinity) hi = Math.min(hi, kdMax / k);
    } else {
      if (kdMin > -Infinity) hi = Math.min(hi, kdMin / k);
      if (kdMax < Infinity) lo = Math.max(lo, kdMax / k);
    }
  }
  if (lo > 0) lo = 0; // 지금 상태(d = 0)는 언제나 허용한다
  if (hi < 0) hi = 0;
  return Math.min(hi, Math.max(lo, d));
}

/**
 * 벽을 제 법선 방향으로 민다. 직각이 유지된다.
 * 그 벽 위에 끝점을 얹고 있던 다른 벽(T 교차)의 절점도 함께 끌고 가서
 * 접합이 떨어지지 않게 한다.
 *
 * 기준 스케치에 대해 절대값으로 동작하므로, 끌기 중에는 시작 시점의
 * 스케치를 넘기면서 누적 거리를 주면 된다.
 */
/**
 * 벽을 제 법선 방향으로 민다. 직각이 유지된다.
 * 그 벽 위에 끝점을 얹고 있던 다른 벽(T 교차)의 절점도 함께 끌고 간다.
 * 기준 스케치에 대해 절대값으로 동작한다.
 * 개구부가 있는 벽을 한계 아래로 줄이게 되면 거기서 멈춘다.
 */
/** 축과 나란한 벽인지 보고, 그 벽의 축 좌표를 돌려준다 (아니면 null) */
function axisCoord(s: Sketch, edgeId: string, axis: 'X' | 'Y'): number | null {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return null;
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return null;
  // axis 'X' 로 맞춘다 = x 가 일정한 세로벽이어야 한다
  const spread = axis === 'X' ? Math.abs(a.x - b.x) : Math.abs(a.y - b.y);
  if (spread > 1) return null;
  return axis === 'X' ? (a.x + b.x) / 2 : (a.y + b.y) / 2;
}

/** 벽을 제 법선 방향으로 밀어 축 좌표를 target 에 맞춘다 */
function pushToCoord(s: Sketch, edgeId: string, axis: 'X' | 'Y', target: number): Sketch {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return s;
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return s;
  const L = dist(a, b);
  if (L < 1) return s;
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const n = { x: -u.y, y: u.x };
  const cur = axis === 'X' ? (a.x + b.x) / 2 : (a.y + b.y) / 2;
  const comp = axis === 'X' ? n.x : n.y;
  if (Math.abs(comp) < 0.5) return s;
  return pushWall(s, edgeId, (target - cur) * comp);
}

/**
 * 고른 벽들을 한 줄로 맞춘다 (캐드의 AL · 레빗의 정렬).
 *
 * axis 'X' 는 **세로벽들의 x** 를, 'Y' 는 **가로벽들의 y** 를 맞춘다.
 * 벽을 제 법선 방향으로 미는 것이므로 밀기와 규칙이 같다 — 끝점을 공유한
 * 이웃 벽은 따라 늘어나고, 개구부가 벽 끝으로 밀려 나가면 거기서 멈춘다.
 * (거울·회전과 달리 평면이 꼬이지 않으므로 이웃을 끌고 가도 안전하다.)
 */
export function alignEdges(
  s: Sketch,
  edgeIds: string[],
  axis: 'X' | 'Y',
  mode: 'MIN' | 'MAX' | 'CENTER',
): { sketch: Sketch; moved: number; stuck: string[] } | { error: string } {
  const ids = [...new Set(edgeIds)].filter((id) => s.edges.some((e) => e.id === id));
  if (ids.length < 2) return { error: '맞출 벽을 둘 이상 고르세요' };
  const vs: number[] = [];
  for (const id of ids) {
    const v = axisCoord(s, id, axis);
    if (v === null) {
      return {
        error:
          axis === 'X'
            ? '세로로 놓인 벽들만 좌우로 맞출 수 있습니다'
            : '가로로 놓인 벽들만 위아래로 맞출 수 있습니다',
      };
    }
    vs.push(v);
  }
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const target = Math.round(mode === 'MIN' ? lo : mode === 'MAX' ? hi : (lo + hi) / 2);
  let cur = s;
  let moved = 0;
  const stuck: string[] = [];
  for (const id of ids) {
    // 앞의 벽을 밀면서 이웃이 따라왔을 수 있으므로 그때그때 다시 잰다
    const now = axisCoord(cur, id, axis);
    if (now === null || Math.abs(now - target) < 1) continue;
    const next = pushToCoord(cur, id, axis, target);
    if (next === cur) {
      stuck.push(id);
      continue;
    }
    cur = next;
    moved += 1;
  }
  if (moved === 0) {
    return {
      error:
        stuck.length > 0
          ? `개구부에 걸려 ${fewIds(stuck)} 를 옮길 수 없습니다`
          : '이미 한 줄로 맞춰져 있습니다',
    };
  }
  return { sketch: cur, moved, stuck };
}

/**
 * 고른 벽들의 간격을 고르게 벌린다 (캐드·레빗의 분배).
 *
 * 양 끝 두 매는 그대로 두고 가운데 것들만 등간격 자리로 옮긴다.
 * 맞추기와 같은 규칙으로 민다.
 */
export function distributeEdges(
  s: Sketch,
  edgeIds: string[],
  axis: 'X' | 'Y',
): { sketch: Sketch; moved: number; stuck: string[] } | { error: string } {
  const ids = [...new Set(edgeIds)].filter((id) => s.edges.some((e) => e.id === id));
  if (ids.length < 3) return { error: '간격을 벌릴 벽을 셋 이상 고르세요' };
  const rows: { id: string; v: number }[] = [];
  for (const id of ids) {
    const v = axisCoord(s, id, axis);
    if (v === null) {
      return {
        error:
          axis === 'X'
            ? '세로로 놓인 벽들만 좌우로 벌릴 수 있습니다'
            : '가로로 놓인 벽들만 위아래로 벌릴 수 있습니다',
      };
    }
    rows.push({ id, v });
  }
  rows.sort((p, q) => p.v - q.v);
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const span = last.v - first.v;
  if (span < 1) return { error: '벽들이 같은 자리에 있어 벌릴 수 없습니다' };
  const gap = span / (rows.length - 1);
  let cur = s;
  let moved = 0;
  const stuck: string[] = [];
  for (let i = 1; i < rows.length - 1; i++) {
    const row = rows[i]!;
    const target = Math.round(first.v + gap * i);
    const now = axisCoord(cur, row.id, axis);
    if (now === null || Math.abs(now - target) < 1) continue;
    const next = pushToCoord(cur, row.id, axis, target);
    if (next === cur) {
      stuck.push(row.id);
      continue;
    }
    cur = next;
    moved += 1;
  }
  if (moved === 0) {
    return {
      error:
        stuck.length > 0
          ? `개구부에 걸려 ${fewIds(stuck)} 를 옮길 수 없습니다`
          : '이미 고른 간격입니다',
    };
  }
  return { sketch: cur, moved, stuck };
}

/**
 * 속성 입히기 — 오토캐드의 MATCHPROP, 레빗의 유형 일치.
 *
 * 본보기 벽의 **역할**과 **스터드 단면**을 고른 벽들에 그대로 입힌다.
 * 길이·위치·개구부는 손대지 않는다 (그건 벽의 속성이 아니라 그 벽 자체다).
 *
 * 자동 설정은 **자동 그대로** 입힌다. 본보기가 "역할: 자동" 이면 입힌 벽도
 * 자동이 되어, 외벽 자동판정이 다시 돈다. 캐드의 MATCHPROP 가 ByLayer 를
 * ByLayer 로 복사하는 것과 같다 — 보이는 값을 억지로 굳히면, 나중에 벽을
 * 옮겨 바깥이 안이 되어도 역할이 따라오지 않아 도면과 물량이 어긋난다.
 */
export function matchEdgeProps(
  s: Sketch,
  sourceId: string,
  targetIds: string[],
): { sketch: Sketch; changed: number; auto: boolean } | { error: string } {
  const src = s.edges.find((e) => e.id === sourceId);
  if (!src) return { error: '본보기로 삼을 벽을 찾을 수 없습니다' };
  const want = new Set(targetIds.filter((id) => id !== sourceId));
  if (want.size === 0) {
    return { error: '속성을 입힐 벽을 함께 고르세요 — 본보기 벽 하나만으로는 입힐 곳이 없습니다' };
  }
  let changed = 0;
  const edges = s.edges.map((e) => {
    if (!want.has(e.id)) return e;
    if (e.role === src.role && e.studSection === src.studSection) return e;
    changed += 1;
    const next: SketchEdge = { ...e };
    if (src.role === undefined) delete next.role;
    else next.role = src.role;
    if (src.studSection === undefined) delete next.studSection;
    else next.studSection = src.studSection;
    return next;
  });
  return {
    sketch: { ...s, edges },
    changed,
    auto: src.role === undefined && src.studSection === undefined,
  };
}

/**
 * 두 스케치가 **같은 평면**인가 (참조가 아니라 내용으로 본다).
 *
 * 되돌리기 칸을 거두는 데 쓴다. 벽을 제 길이 방향으로 끌면 `pushWall` 이
 * 0 만큼 밀어 새 객체를 돌려주므로 참조 비교로는 "바뀌었다" 가 된다 —
 * 그러면 아무 일도 안 난 끌기가 되돌리기 칸을 하나 차지하고, Ctrl+Z 를
 * 눌러도 화면이 그대로여서 "되돌리기가 고장났다" 로 읽힌다.
 */
export function sameSketch(a: Sketch, b: Sketch): boolean {
  if (a === b) return true;
  if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) return false;
  for (let i = 0; i < a.nodes.length; i++) {
    const p = a.nodes[i]!;
    const q = b.nodes[i]!;
    if (p.id !== q.id || Math.abs(p.x - q.x) > 0.001 || Math.abs(p.y - q.y) > 0.001) return false;
  }
  for (let i = 0; i < a.edges.length; i++) {
    const p = a.edges[i]!;
    const q = b.edges[i]!;
    if (p.id !== q.id || p.a !== q.a || p.b !== q.b) return false;
    if (p.role !== q.role || p.studSection !== q.studSection) return false;
    if (!!p.pinned !== !!q.pinned) return false;
    if (p.openings.length !== q.openings.length) return false;
    for (let k = 0; k < p.openings.length; k++) {
      const o = p.openings[k]!;
      const r = q.openings[k]!;
      if (
        o.id !== r.id ||
        o.kind !== r.kind ||
        Math.abs(o.offset - r.offset) > 0.001 ||
        Math.abs(o.width - r.width) > 0.001 ||
        o.height !== r.height ||
        o.sillHeight !== r.sillHeight ||
        o.hinge !== r.hinge ||
        o.swing !== r.swing
      ) {
        return false;
      }
    }
  }
  return true;
}

/** 그 벽이 고정됐나 */
export const isPinned = (s: Sketch, edgeId: string): boolean =>
  s.edges.find((e) => e.id === edgeId)?.pinned === true;

/**
 * 건드리면 안 되는 벽이 끼어 있나 — 끼어 있으면 사람에게 보여 줄 말을 준다.
 *
 * 말없이 안 움직이면 "고장" 으로 읽힌다. 몇 매가 걸렸는지 같이 알린다.
 */
export function pinnedBlock(s: Sketch, edgeIds: string[], what = '움직일'): string | null {
  const hit = edgeIds.filter((id) => isPinned(s, id));
  if (hit.length === 0) return null;
  const head = hit.length === 1 ? `${hit[0]} 은(는)` : `${hit.length}매가`;
  return `고정된 벽입니다 — ${head} ${what} 수 없습니다 (P 로 고정 풀기)`;
}

/**
 * 고정된 벽인데 **끝점이 움직인** 것들.
 *
 * 옆 벽을 옮기면 끝점을 공유한 벽이 따라 늘어난다. 그것까지 막으면 고정이
 * 쓸 수 없어지므로 막지는 않되, 말없이 지나가지도 않는다 — 고정해 둔 벽이
 * 바뀌었다는 사실은 반드시 눈에 보여야 한다 (레빗도 경고를 띄운다).
 */
export function pinnedDisturbed(before: Sketch, after: Sketch): string[] {
  const at = (s: Sketch, id: string): Pt | null => {
    const q = s.nodes.find((n) => n.id === id);
    return q ? { x: q.x, y: q.y } : null;
  };
  const out: string[] = [];
  for (const e of before.edges) {
    if (!e.pinned) continue;
    const now = after.edges.find((x) => x.id === e.id);
    if (!now) continue; // 지워졌거나 나뉘었다 — 그 길은 따로 막는다
    const a0 = at(before, e.a);
    const b0 = at(before, e.b);
    const a1 = at(after, now.a);
    const b1 = at(after, now.b);
    if (!a0 || !b0 || !a1 || !b1) continue;
    if (dist(a0, a1) > 0.5 || dist(b0, b1) > 0.5) out.push(e.id);
  }
  return out;
}

/** 고정을 켜고 끈다 */
export function setPinned(s: Sketch, edgeIds: string[], pinned: boolean): Sketch {
  const want = new Set(edgeIds);
  return {
    ...s,
    edges: s.edges.map((e) => (want.has(e.id) ? { ...e, pinned: pinned || undefined } : e)),
  };
}

export function pushWall(s: Sketch, edgeId: string, distance: number, grid = 0): Sketch {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return s;
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return s;
  const L = dist(a, b);
  if (L < 1) return s;
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const n = { x: -u.y, y: u.x };
  let d = grid > 0 ? Math.round(distance / grid) * grid : distance;

  const moving = new Set([e.a, e.b]);
  for (const nd of s.nodes) {
    if (moving.has(nd.id)) continue;
    const pr = projectOnSegment({ x: nd.x, y: nd.y }, a, b, 1);
    if (pr.distance <= 2 && pr.interior) moving.add(nd.id);
  }

  const limited = clampByOpenings(s, moving, n, d);
  if (limited !== d) {
    // 한계에 걸리면 격자에 맞춰 안쪽으로 떨어뜨린다
    d = grid > 0
      ? (limited >= 0 ? Math.floor(limited / grid) : Math.ceil(limited / grid)) * grid
      : limited;
  }
  if (Math.abs(d) < 1e-9) return s;

  let next = s;
  for (const id of moving) {
    const q = nodePt(s, id);
    if (!q) continue;
    next = moveNode(next, id, { x: q.x + n.x * d, y: q.y + n.y * d });
  }

  // 시작점이 움직인 벽은 개구부가 끌려간다. offset 을 고쳐 제자리에 붙잡는다.
  for (const e2 of s.edges) {
    if (e2.openings.length === 0) continue;
    const ma = moving.has(e2.a);
    const mb = moving.has(e2.b);
    if (!ma || mb) continue; // 시작점만 움직인 경우에만
    const a2 = nodePt(s, e2.a);
    const b2 = nodePt(s, e2.b);
    if (!a2 || !b2) continue;
    const l2 = dist(a2, b2);
    if (l2 < 1) continue;
    const u2 = { x: (b2.x - a2.x) / l2, y: (b2.y - a2.y) / l2 };
    const shift = (n.x * d) * u2.x + (n.y * d) * u2.y; // 시작점이 축방향으로 간 거리
    if (Math.abs(shift) < 1e-9) continue;
    next = updateEdge(next, e2.id, {
      openings: e2.openings.map((o) => ({ ...o, offset: o.offset - shift })),
    });
  }
  return next;
}

export function moveNode(s: Sketch, nodeId: string, p: Pt): Sketch {
  return {
    ...s,
    nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, x: p.x, y: p.y } : n)),
  };
}

export function updateEdge(s: Sketch, edgeId: string, patch: Partial<SketchEdge>): Sketch {
  return {
    ...s,
    edges: s.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
  };
}

/** 두 절점을 하나로 합친다 (끌어다 붙였을 때) */
export function mergeNodes(
  s: Sketch,
  keep: string,
  drop: string,
  /** 들어가지 않아 지운 개구부 수를 받아 간다 (사용자에게 알리려고) */
  report?: { dropped: number },
): Sketch {
  if (keep === drop) return s;
  const nodes = s.nodes.filter((n) => n.id !== drop);
  const edges = s.edges
    .map((e) => ({
      ...e,
      a: e.a === drop ? keep : e.a,
      b: e.b === drop ? keep : e.b,
    }))
    .filter((e) => e.a !== e.b);
  // 같은 두 절점을 잇는 변이 둘이 되면 하나로 합친다.
  //
  // 예전에는 뒤에 오는 것을 그냥 버렸다. 벽을 끌어다 다른 벽에 겹쳐 놓으면
  // 거기 달린 문·창과 역할·단면이 말없이 사라졌다. 이제 앞의 것에 얹는다.
  // 두 변의 방향이 반대면 개구부 위치를 뒤집어 옮긴다.
  const byKey = new Map<string, SketchEdge>();
  const order: string[] = [];
  const lengthOf = (e: SketchEdge): number => {
    const a = nodes.find((n) => n.id === e.a);
    const b = nodes.find((n) => n.id === e.b);
    return a && b ? dist(a, b) : 0;
  };
  for (const e of edges) {
    const k = [e.a, e.b].sort().join('|');
    const prev = byKey.get(k);
    if (!prev) {
      byKey.set(k, e);
      order.push(k);
      continue;
    }
    const L = lengthOf(prev);
    const flip = prev.a !== e.a;
    const taken = [...prev.openings];
    for (const o of e.openings) {
      const offset = flip ? L - (o.offset + o.width) : o.offset;
      if (offset < 0 || offset + o.width > L) {
        if (report) report.dropped += 1; // 짧아진 벽을 벗어난다
        continue;
      }
      const clash = taken.some((t) => offset < t.offset + t.width && t.offset < offset + o.width);
      if (clash) {
        if (report) report.dropped += 1;
        continue;
      }
      taken.push({ ...o, id: openingId(prev.id), offset });
    }
    byKey.set(k, {
      ...prev,
      ...(prev.role ?? e.role ? { role: prev.role ?? e.role } : {}),
      ...(prev.studSection ?? e.studSection
        ? { studSection: prev.studSection ?? e.studSection }
        : {}),
      openings: taken.sort((x, y) => x.offset - y.offset),
    });
  }
  // 합치면서 벽 하나가 짧아졌으면, 그 벽이 원래 갖고 있던 개구부도
  // 벽을 벗어날 수 있다. 벽 밖에 떠 있는 문·창을 남기지 않는다.
  const out = order.map((k) => byKey.get(k)!).map((e) => {
    if (e.a !== keep && e.b !== keep) return e;
    const L = lengthOf(e);
    const fit = e.openings.filter((o) => o.offset >= -0.5 && o.offset + o.width <= L + 0.5);
    if (fit.length === e.openings.length) return e;
    if (report) report.dropped += e.openings.length - fit.length;
    return { ...e, openings: fit };
  });
  return { ...s, nodes, edges: out };
}

// ─────────────────────────────────────────────────────────────
// 스냅
// ─────────────────────────────────────────────────────────────

export type SnapKind = 'NODE' | 'MID' | 'CROSS' | 'EDGE' | 'ORTHO' | 'GRID' | 'FREE';

export interface SnapResult {
  point: Pt;
  kind: SnapKind;
  /** EDGE 스냅이면 그 변 id */
  edgeId?: string;
  /** NODE 스냅이면 그 절점 id */
  nodeId?: string;
}

/**
 * 어떤 객체 스냅을 쓸지 — 오토캐드의 OSNAP 설정.
 *
 * 늘 모두 켜 두면 잡히지 말아야 할 점이 먼저 잡혀 손이 싸운다. 칸막이를
 * 외벽 중간점이 아니라 "아무 데나" 두고 싶을 때 끌 길이 있어야 한다.
 * (Alt 는 한 번만 끄는 길이고, 이건 계속 끄는 길이다.)
 */
export interface SnapKinds {
  /** ○ 꼭지점 · 절점 */
  vertex: boolean;
  /** △ 중간점 */
  mid: boolean;
  /** × 교차점 (늘려서 만나는 가상 모서리까지) */
  cross: boolean;
  /** ◇ 변 위 */
  edge: boolean;
  /** □ + 점선 축 정렬 (연장선 · 직교) */
  align: boolean;
}

export const ALL_SNAPS: SnapKinds = {
  vertex: true,
  mid: true,
  cross: true,
  edge: true,
  align: true,
};

export interface SnapOptions {
  grid: number;
  /** 직각 고정의 기준점 (선을 이어 그리는 중일 때) */
  from?: Pt | null;
  ortho: boolean;
  nodeTol: number;
  edgeTol: number;
  /** 켜 둔 객체 스냅. 없으면 모두 켜진 것으로 본다. */
  kinds?: SnapKinds;
}

/**
 * 커서 위치를 스냅한다.
 * 우선순위: 절점 → 기존 선 위 → 직각 → 격자
 */
export function snap(s: Sketch, raw: Pt, o: SnapOptions): SnapResult {
  const on = o.kinds ?? ALL_SNAPS;
  if (on.vertex) {
    const n = findNode(s, raw, o.nodeTol);
    if (n) return { point: { x: n.x, y: n.y }, kind: 'NODE', nodeId: n.id };
  }

  // 교차점 — 두 벽이 만나는 자리 (오토캐드의 INT·연장 교차).
  //
  // 실제로 가로지른 자리는 `healCrossings` 가 절점(○)으로 만들어 두므로,
  // 그리면서 쓸모가 있는 것은 늘려야 만나는 **가상 교차점**이다. 칸막이를
  // 외벽 안쪽 선의 연장과 맞춰 세울 때 이 점이 없으면 눈대중이 된다.
  //
  // 커서 근처를 지나는 직선만 모아 짝지으므로, 벽이 많아도 O(n) + 몇 짝이다.
  // 끌기 쪽(`snapAnchors`)과 같은 규칙·같은 범위를 쓴다.
  if (on.cross) {
    const near = segments(s).filter((seg) => lineDistance(raw, seg.a, seg.b) <= o.nodeTol);
    let best: { p: Pt; d: number; id: string } | null = null;
    for (let i = 0; i < near.length; i++) {
      for (let j = i + 1; j < near.length; j++) {
        const s1 = near[i]!;
        const s2 = near[j]!;
        const q = intersectLines(s1.a, s1.b, s2.a, s2.b);
        if (!q) continue;
        const l1 = dist(s1.a, s1.b);
        const l2 = dist(s2.a, s2.b);
        if (q.t1 < -CROSS_EXT || q.t1 > l1 + CROSS_EXT) continue;
        if (q.t2 < -CROSS_EXT || q.t2 > l2 + CROSS_EXT) continue;
        const d = dist(raw, q.point);
        if (d > o.nodeTol) continue;
        // 끝점에서 만나면 그 자리는 이미 절점(○)이다
        if (Math.min(Math.abs(q.t1), Math.abs(q.t1 - l1)) < 1) continue;
        if (Math.min(Math.abs(q.t2), Math.abs(q.t2 - l2)) < 1) continue;
        if (!best || d < best.d) best = { p: q.point, d, id: s1.id };
      }
    }
    if (best) return { point: best.p, kind: 'CROSS', edgeId: best.id };
  }

  // 중간점 — 스케치업의 추론점
  if (on.mid) {
    for (const seg of segments(s)) {
      const m = { x: (seg.a.x + seg.b.x) / 2, y: (seg.a.y + seg.b.y) / 2 };
      if (dist(raw, m) <= o.nodeTol) {
        return { point: m, kind: 'MID', edgeId: seg.id };
      }
    }
  }

  if (on.edge) {
    for (const seg of segments(s)) {
      const pr = projectOnSegment(raw, seg.a, seg.b, 1);
      if (pr.distance <= o.edgeTol && pr.interior) {
        return { point: pr.point, kind: 'EDGE', edgeId: seg.id };
      }
    }
  }

  if (o.ortho && o.from) {
    const dx = raw.x - o.from.x;
    const dy = raw.y - o.from.y;
    const p =
      Math.abs(dx) >= Math.abs(dy)
        ? { x: o.from.x + snapTo(dx, o.grid), y: o.from.y }
        : { x: o.from.x, y: o.from.y + snapTo(dy, o.grid) };
    return { point: p, kind: 'ORTHO' };
  }

  if (o.grid > 0) {
    return {
      point: { x: snapTo(raw.x, o.grid), y: snapTo(raw.y, o.grid) },
      kind: 'GRID',
    };
  }
  return { point: raw, kind: 'FREE' };
}

/** 점에서 두 점을 지나는 **직선**까지의 거리 (선분 밖이어도 된다) */
function lineDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-9) return dist(p, a);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / L;
}

const snapTo = (v: number, g: number): number => (g > 0 ? Math.round(v / g) * g : v);

// ─────────────────────────────────────────────────────────────
// 안팎 판정 — 평면그래프의 외곽 면을 추적한다
// ─────────────────────────────────────────────────────────────

/**
 * 홀짝(ray casting) 판정은 내부 칸막이가 끼면 깨진다.
 * 칸막이 왼쪽 점에서 오른쪽으로 쏘면 칸막이와 외벽을 둘 다 지나 짝수가 되어
 * "바깥"으로 잘못 나온다.
 *
 * 그래서 반쪽변(half-edge)으로 면을 돌아 외곽 면을 직접 찾는다.
 *   각 절점에서 나가는 반쪽변을 각도순으로 정렬하고,
 *   들어온 반쪽변의 역방향 바로 앞(시계방향 이웃)을 다음으로 삼으면
 *   내부 면은 반시계(면적 +), 외곽 면은 시계(면적 −)로 돌게 된다.
 * 면적이 0 이하인 면에 속한 변이 외곽에 닿는 변, 즉 외벽이다.
 * 끊긴 가지도 외곽 면에 포함되므로 자연히 외벽으로 잡힌다.
 */
export interface HalfRef {
  from: Pt;
  to: Pt;
  edgeId: string;
}

export interface Face {
  /** 면을 이루는 반쪽변 (진행 순서) */
  loop: HalfRef[];
  /** 부호 있는 면적 × 2. 양수면 내부(반시계), 0 이하면 외곽 */
  area2: number;
  edgeIds: string[];
}

/**
 * 평면 배열을 만들어 면을 모두 찾는다.
 *
 * T 교차는 끝점이 다른 선의 중간에 얹혀 있을 뿐 절점을 공유하지 않는다.
 * 그대로 두면 그래프가 끊겨 면을 돌 수 없으므로 여기서만 쪼개 쓴다.
 * (실제 벽은 쪼개지 않는다. 관통벽이 하나로 남아야 T 교차 상세가 제대로 붙는다.)
 *
 * 반쪽변으로 면을 돌 때, 들어온 반쪽변의 역방향 바로 앞(시계방향 이웃)을
 * 다음으로 삼으면 내부 면은 반시계(면적 +), 외곽 면은 시계(면적 −)가 된다.
 */
const faceCache = new WeakMap<Sketch, Face[]>();

export function faces(s: Sketch): Face[] {
  const had = faceCache.get(s);
  if (had) return had;
  const out = facesOf(s);
  faceCache.set(s, out);
  return out;
}

function facesOf(s: Sketch): Face[] {
  const key = (p: Pt): string => `${Math.round(p.x * 2)}_${Math.round(p.y * 2)}`;
  const ptOf = new Map<string, Pt>();
  const vid = (p: Pt): string => {
    const k = key(p);
    if (!ptOf.has(k)) ptOf.set(k, p);
    return k;
  };

  const subs: { a: string; b: string; edgeId: string }[] = [];
  const segs = segments(s);

  for (const seg of segs) {
    const cuts: { t: number; p: Pt }[] = [
      { t: 0, p: seg.a },
      { t: dist(seg.a, seg.b), p: seg.b },
    ];
    for (const other of segs) {
      if (other.id === seg.id) continue;
      for (const q of [other.a, other.b]) {
        const pr = projectOnSegment(q, seg.a, seg.b, 1);
        if (pr.distance <= 1 && pr.interior) cuts.push({ t: pr.t, p: pr.point });
      }
    }
    cuts.sort((x, y) => x.t - y.t);
    for (let i = 0; i < cuts.length - 1; i++) {
      const p1 = cuts[i]!.p;
      const p2 = cuts[i + 1]!.p;
      if (dist(p1, p2) < 1) continue;
      const a = vid(p1);
      const b = vid(p2);
      if (a !== b) subs.push({ a, b, edgeId: seg.id });
    }
  }
  if (subs.length === 0) return [];

  interface Half {
    id: number;
    from: string;
    to: string;
    edgeId: string;
    angle: number;
    twin: number;
  }
  const halves: Half[] = [];
  for (const sub of subs) {
    const a = ptOf.get(sub.a)!;
    const b = ptOf.get(sub.b)!;
    const i = halves.length;
    halves.push({
      id: i, from: sub.a, to: sub.b, edgeId: sub.edgeId,
      angle: Math.atan2(b.y - a.y, b.x - a.x), twin: i + 1,
    });
    halves.push({
      id: i + 1, from: sub.b, to: sub.a, edgeId: sub.edgeId,
      angle: Math.atan2(a.y - b.y, a.x - b.x), twin: i,
    });
  }

  const outgoing = new Map<string, Half[]>();
  for (const h of halves) {
    const list = outgoing.get(h.from) ?? [];
    list.push(h);
    outgoing.set(h.from, list);
  }
  for (const list of outgoing.values()) list.sort((x, y) => x.angle - y.angle);

  const nextOf = (h: Half): Half | undefined => {
    const twin = halves[h.twin]!;
    const list = outgoing.get(h.to);
    if (!list || list.length === 0) return undefined;
    const i = list.indexOf(twin);
    if (i < 0) return undefined;
    return list[(i - 1 + list.length) % list.length];
  };

  const out: Face[] = [];
  const visited = new Set<number>();
  for (const startHalf of halves) {
    if (visited.has(startHalf.id)) continue;
    const loopH: Half[] = [];
    let cur: Half | undefined = startHalf;
    let guard = 0;
    while (cur && !visited.has(cur.id) && guard++ <= halves.length) {
      visited.add(cur.id);
      loopH.push(cur);
      cur = nextOf(cur);
    }
    if (loopH.length === 0) continue;
    let area2 = 0;
    for (const h of loopH) {
      const a = ptOf.get(h.from)!;
      const b = ptOf.get(h.to)!;
      area2 += a.x * b.y - b.x * a.y;
    }
    out.push({
      loop: loopH.map((h) => ({
        from: ptOf.get(h.from)!,
        to: ptOf.get(h.to)!,
        edgeId: h.edgeId,
      })),
      area2,
      edgeIds: [...new Set(loopH.map((h) => h.edgeId))],
    });
  }
  return out;
}

/**
 * 외곽 면에 닿는 변 — 스케치 한 벌에 한 번만 센다.
 *
 * 면 찾기는 벽 수의 제곱에 가깝게 든다. 벽 두께를 물을 때마다 이것을 다시
 * 돌리면, 벽 120매짜리 평면에서 점검 한 번이 **27초** 걸렸다 (두께를
 * 묻는 자리가 다시 모든 벽을 도는 자리 안에 있었다). 스케치는 고칠 때마다
 * 새 객체로 만들어지므로 객체를 열쇠로 적어 두면 늘 맞는 답이 나온다.
 */
const extCache = new WeakMap<Sketch, Set<string>>();

export function exteriorEdgeIds(s: Sketch): Set<string> {
  const had = extCache.get(s);
  if (had) return had;
  const out = new Set<string>();
  for (const f of faces(s)) {
    if (f.area2 <= 1) for (const id of f.edgeIds) out.add(id);
  }
  extCache.set(s, out);
  return out;
}

/** 자동 역할 판정 — 외곽 면에 닿는 변은 외벽 */
export function autoRole(s: Sketch, edge: SketchEdge): WallRole {
  if (s.edges.length <= 1) return 'EXTERIOR_BEARING';
  return exteriorEdgeIds(s).has(edge.id) ? 'EXTERIOR_BEARING' : 'PARTITION';
}

export interface SketchIssue {
  severity: 'error' | 'warning';
  message: string;
  edgeIds: string[];
}

/** 스케치 자체의 문제 (닫히지 않음, 끊긴 선 등) */
/**
 * 같은 줄 위에서 겹친 벽 쌍.
 *
 * 나란하고(1° 안), 두 벽의 몸이 실제로 겹치고(중심선 간격 < 두께 합의 절반),
 * 겹친 길이가 100mm 를 넘으면 한 자리에 두 벽이 선 것으로 본다.
 * 두께로 재므로, 일부러 조금 띄워 세운 벽은 걸리지 않는다.
 */
export function collinearOverlaps(s: Sketch): [string, string][] {
  const segs = segments(s);
  const out: [string, string][] = [];
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const p = segs[i]!;
      const q = segs[j]!;
      const L1 = dist(p.a, p.b);
      const L2 = dist(q.a, q.b);
      if (L1 < 1 || L2 < 1) continue;
      const u = { x: (p.b.x - p.a.x) / L1, y: (p.b.y - p.a.y) / L1 };
      const v = { x: (q.b.x - q.a.x) / L2, y: (q.b.y - q.a.y) / L2 };
      if (Math.abs(u.x * v.y - u.y * v.x) > 0.02) continue; // 나란하지 않다
      const n = { x: -u.y, y: u.x };
      const off = (r: Pt): number => Math.abs((r.x - p.a.x) * n.x + (r.y - p.a.y) * n.y);
      const gap = (wallThicknessOf(s, p.id) + wallThicknessOf(s, q.id)) / 2 - 10;
      if (off(q.a) > gap || off(q.b) > gap) continue; // 몸이 겹치지 않는다
      const t = (r: Pt): number => (r.x - p.a.x) * u.x + (r.y - p.a.y) * u.y;
      const lo = Math.max(0, Math.min(t(q.a), t(q.b)));
      const hi = Math.min(L1, Math.max(t(q.a), t(q.b)));
      if (hi - lo > 100) out.push([p.id, q.id]);
    }
  }
  return out;
}

export function validateSketch(s: Sketch): SketchIssue[] {
  const issues: SketchIssue[] = [];
  if (s.edges.length === 0) return issues;

  // 한쪽 끝이 어디에도 붙지 않은 선.
  // 다른 선 위에 얹혀 있으면(T 교차) 절점을 공유하지 않아도 붙은 것으로 본다.
  const degree = new Map<string, number>();
  for (const e of s.edges) {
    degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
    degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
  }
  const segs = segments(s);
  const attached = (nodeId: string, ownEdge: string): boolean => {
    if ((degree.get(nodeId) ?? 0) >= 2) return true;
    const q = nodePt(s, nodeId);
    if (!q) return false;
    return segs.some((seg) => {
      if (seg.id === ownEdge) return false;
      const pr = projectOnSegment(q, seg.a, seg.b, 1);
      return pr.distance <= 2;
    });
  };
  const loose = s.edges.filter((e) => !attached(e.a, e.id) || !attached(e.b, e.id));
  if (loose.length > 0) {
    issues.push({
      severity: 'warning',
      message:
        `끝이 다른 벽에 닿지 않은 선이 ${loose.length}개 있다. ` +
        `외곽이 닫혀야 안팎을 판정하고 지붕·바닥을 올릴 수 있다.`,
      edgeIds: loose.map((e) => e.id),
    });
  }

  // 같은 줄 위에서 겹친 벽.
  //
  // 가로지른 벽은 healCrossings 가 교차점에서 나눠 준다. 나란히 겹친 벽은
  // 교차점이 없어 그 그물에 걸리지 않는다. 벽을 끌어다 옆 벽 위에 얹으면
  // 한 자리에 깔도리·스터드가 두 벌 서는데 아무 말이 없었다.
  const overlaps = collinearOverlaps(s);
  if (overlaps.length > 0) {
    issues.push({
      // 오류가 아니라 경고다. 모듈러에서 모듈끼리 벽을 맞대는 것은 정상이고
      // (각 모듈이 제 벽을 갖는다), 물량이 두 벌인 것도 맞다. 다만 두 벽이
      // 같은 중심선에 겹쳐 있으면 공장에서는 못 만드는 자리가 된다.
      severity: 'warning',
      message:
        `벽 ${overlaps.length}쌍이 같은 자리에서 몸이 겹친다. ` +
        `모듈을 맞붙였다면 두 벽을 두께만큼 띄우고, ` +
        `한 벽을 둘로 그린 것이라면 한 장을 지우세요.`,
      edgeIds: [...new Set(overlaps.flat())],
    });
  }

  // 너무 짧은 선
  const tiny = s.edges.filter((e) => edgeLength(s, e) < 300);
  if (tiny.length > 0) {
    issues.push({
      severity: 'error',
      message: `길이 300mm 미만인 선이 ${tiny.length}개 있다. 벽으로 만들 수 없다.`,
      edgeIds: tiny.map((e) => e.id),
    });
  }

  return issues;
}

// ─────────────────────────────────────────────────────────────
// 스케치 → 벽
// ─────────────────────────────────────────────────────────────

export interface SketchToWallOptions {
  exteriorSection: SectionId;
  interiorSection: SectionId;
  studSpacing: number;
  sheathing: WallSpec['sheathing'];
}

export function sketchToWalls(s: Sketch, o: SketchToWallOptions): WallSpec[] {
  const out: WallSpec[] = [];
  const ext = exteriorEdgeIds(s);
  for (const e of s.edges) {
    const a = nodePt(s, e.a);
    const b = nodePt(s, e.b);
    if (!a || !b || dist(a, b) < 300) continue;
    const role: WallRole =
      e.role ?? (s.edges.length <= 1 || ext.has(e.id) ? 'EXTERIOR_BEARING' : 'PARTITION');
    const isExt = role === 'EXTERIOR_BEARING';
    out.push({
      id: e.id,
      start: a,
      end: b,
      role,
      studSection: e.studSection ?? (isExt ? o.exteriorSection : o.interiorSection),
      studSpacing: o.studSpacing,
      isShearWall: isExt,
      ...(isExt && o.sheathing ? { sheathing: o.sheathing } : {}),
      openings: e.openings.map((op) => ({ ...op })),
    });
  }
  return out;
}

/**
 * 벽 두께 — 평면·3D·스냅이 같은 값을 써야 한다.
 *
 * 단면을 직접 고른 벽은 그 단면을, 아니면 역할(외벽/내벽)의 기본 단면을 쓴다.
 */
export function wallThicknessOf(s: Sketch, edgeId: string): number {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return SECTIONS['2x6']!.d;
  const role: WallRole =
    e.role ?? (exteriorEdgeIds(s).has(edgeId) ? 'EXTERIOR_BEARING' : 'PARTITION');
  return SECTIONS[e.studSection ?? (role === 'EXTERIOR_BEARING' ? '2x6' : '2x4')]!.d;
}

/** 직사각형 스케치 — 기본 예제 */
export function rectSketch(w = 8000, h = 6000): Sketch {
  resetSketchSeq(0);
  let s = emptySketch();
  s = addEdge(s, { x: 0, y: 0 }, { x: w, y: 0 });
  s = addEdge(s, { x: w, y: 0 }, { x: w, y: h });
  s = addEdge(s, { x: w, y: h }, { x: 0, y: h });
  s = addEdge(s, { x: 0, y: h }, { x: 0, y: 0 });
  return s;
}

/** 기본 예제 스케치 — 외곽 + 내부벽 하나 */
export function defaultSketch(): Sketch {
  let s = rectSketch(8000, 6000);
  s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
  const inner = s.edges[s.edges.length - 1]!;
  s = updateEdge(s, inner.id, {
    role: 'INTERIOR_BEARING',
    openings: [
      {
        id: `${inner.id}-o1`,
        kind: 'DOOR',
        offset: 2400,
        width: 900,
        sillHeight: 0,
        height: 2100,
        hinge: 'START',
        swing: 'NEG',
      },
    ],
  });
  // 외벽 개구부
  const south = s.edges[0]!;
  s = updateEdge(s, south.id, {
    openings: [
      {
        id: `${south.id}-o1`,
        kind: 'DOOR',
        offset: 900,
        width: 900,
        sillHeight: 0,
        height: 2100,
        hinge: 'END',
        swing: 'POS',
      },
      { id: `${south.id}-o2`, kind: 'WINDOW', offset: 5200, width: 1800, sillHeight: 900, height: 1200 },
    ],
  });
  const east = s.edges[1]!;
  s = updateEdge(s, east.id, {
    openings: [
      { id: `${east.id}-o1`, kind: 'WINDOW', offset: 1800, width: 1500, sillHeight: 900, height: 1200 },
    ],
  });
  return s;
}

// ─────────────────────────────────────────────────────────────
// 객체 스냅 — 끌고 있는 것을 다른 것에 물린다
// ─────────────────────────────────────────────────────────────

/**
 * 스냅 자리의 종류. 다른 캐드와 같은 뜻으로 쓴다.
 *   VERTEX  꼭지점 — 벽 경계상자의 모서리        표시 ○
 *   MID     중간점 — 경계상자 변의 가운데        표시 △
 *   CROSS   교차점 — 두 벽 중심선이 만나는 자리  표시 ×
 *   ALIGN_* 정렬선 — 점에 못 붙을 때 축만 맞춘다  표시 점선
 */
export type SnapHitKind = 'VERTEX' | 'MID' | 'CROSS' | 'ALIGN_X' | 'ALIGN_Y';

export interface SnapPoint {
  p: Pt;
  kind: 'VERTEX' | 'MID' | 'CROSS';
  /**
   * 그 점이 벽의 **중심선** 위인지 **몸 바깥면** 위인지.
   *
   * 섞어서 물리면 — 한쪽의 중심선을 다른 쪽의 면에 붙이면 — 두 벽의 몸이
   * 반두께만큼 겹친다. 경량목구조 평면에서 그런 자리는 쓸 일이 없는데,
   * 거리로만 고르면 면끼리 맞대는 진짜 자리보다 먼저 걸렸다.
   * 비어 있으면(절점 끌기처럼 두께가 없는 경우) 아무 쪽과도 짝이 된다.
   */
  on?: 'CENTRE' | 'FACE';
}

/** 점 하나 또는 분류까지 붙은 점 */
export type MovingPoint = Pt | SnapPoint;

function asSnapPoint(q: MovingPoint): SnapPoint {
  return 'p' in q ? q : { p: q, kind: 'VERTEX' };
}

/** 중심선 점과 면 점을 섞어 물리면 몸이 반두께 겹친다 — 그런 짝은 버린다 */
function mixedPair(m: SnapPoint, a: SnapPoint): boolean {
  return m.on !== undefined && a.on !== undefined && m.on !== a.on;
}

export interface SnapHit {
  kind: SnapHitKind;
  /** 끌고 있던 점이 최종적으로 놓인 자리 */
  at: Pt;
  /** 붙은 상대 점 */
  to: Pt;
}

export interface SnapTranslation {
  delta: Pt;
  hits: SnapHit[];
}

/**
 * 벽 하나의 기준점 — 평면에서 본 직육면체(경계상자)의 꼭지점과 중간점.
 *
 *   꼭지점 4개   네 모서리
 *   끝점 2개     짧은 변 둘의 가운데(= 벽 중심선의 끝점. 벽이 서로 만나는
 *                자리라 가장 많이 쓴다 — ○ 로 뜬다)
 *   중간점 2개   긴 변 둘의 가운데(= 벽 중심선의 가운데 양옆)
 */
export function wallSnapPoints(s: Sketch, edgeId: string, thickness: number): SnapPoint[] {
  const e = s.edges.find((x) => x.id === edgeId);
  if (!e) return [];
  const a = nodePt(s, e.a);
  const b = nodePt(s, e.b);
  if (!a || !b) return [];
  const L = dist(a, b);
  if (L < 1) return [];
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const n = { x: -u.y, y: u.x };
  const h = thickness / 2;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const off = (q: Pt, k: number): Pt => ({ x: q.x + n.x * k, y: q.y + n.y * k });
  return [
    // 중심선의 끝점 — 벽이 서로 만나는 자리라 가장 많이 쓴다. 캐드·레빗·
    // 아키캐드에서 ○(끝점)인 자리이므로 꼭지점과 같은 등급으로 두고,
    // 똑같이 가까울 때 경계상자 모서리에 지지 않도록 앞에 세운다.
    { p: a, kind: 'VERTEX', on: 'CENTRE' },
    { p: b, kind: 'VERTEX', on: 'CENTRE' },
    { p: off(a, h), kind: 'VERTEX', on: 'FACE' },
    { p: off(a, -h), kind: 'VERTEX', on: 'FACE' },
    { p: off(b, h), kind: 'VERTEX', on: 'FACE' },
    { p: off(b, -h), kind: 'VERTEX', on: 'FACE' },
    { p: off(mid, h), kind: 'MID', on: 'FACE' },
    { p: off(mid, -h), kind: 'MID', on: 'FACE' },
    // 중심선의 한가운데 — 레빗의 벽 중심 기준점에 해당한다
    { p: mid, kind: 'MID', on: 'CENTRE' },
  ];
}

/**
 * `snapAnchors` 를 스케치별로 기억해 둔다.
 *
 * 기준점 수집은 벽 수의 제곱으로 늘어난다 (가짜 교차점을 찾으려면 벽끼리
 * 다 맞대 봐야 한다). 끌기 한 번에 포인터 이동이 수십 번 오는데, 그동안
 * 기준이 되는 스케치는 얼어 있으므로 결과도 똑같다 — 매번 다시 셀 일이 없다.
 * 벽 420매에서 한 번 74ms 였으니, 끌기 내내 다시 세면 손이 끈적해진다.
 *
 * `WeakMap` 이라 스케치가 버려지면 기억도 함께 사라진다.
 * 스케치는 손댈 때마다 새 객체로 만들어지므로, 낡은 값이 남을 일이 없다.
 */
const anchorMemo = new WeakMap<Sketch, Map<string, SnapPoint[]>>();

/** `snapAnchors` 와 같되, 같은 스케치·같은 제외 절점이면 기억해 둔 값을 준다 */
export function snapAnchorsCached(
  s: Sketch,
  skipNodeIds: ReadonlySet<string>,
  thicknessOf?: (edgeId: string) => number,
): SnapPoint[] {
  let per = anchorMemo.get(s);
  if (!per) {
    per = new Map();
    anchorMemo.set(s, per);
  }
  const key = [...skipNodeIds].sort().join(',');
  const hit = per.get(key);
  if (hit) return hit;
  const out = snapAnchors(s, skipNodeIds, thicknessOf);
  per.set(key, out);
  return out;
}

/**
 * 끌고 있는 것이 붙을 만한 자리를 모두 모은다.
 * 움직이는 벽 자신의 절점은 빼야 제자리에 들러붙지 않는다.
 */
export function snapAnchors(
  s: Sketch,
  skipNodeIds: ReadonlySet<string>,
  thicknessOf?: (edgeId: string) => number,
): SnapPoint[] {
  const out: SnapPoint[] = [];
  const live: { id: string; a: Pt; b: Pt }[] = [];
  // 움직이는 절점과 같은 자리에 있는 점은 빼야 한다.
  // 이웃 벽이 그 절점을 함께 쓰고 있어서, 안 빼면 제자리로 도로 끌려간다.
  const skipAt: Pt[] = [];
  for (const id of skipNodeIds) {
    const q = nodePt(s, id);
    if (q) skipAt.push(q);
  }
  const atSkipped = (q: Pt): boolean => skipAt.some((k) => dist(k, q) < 1);
  for (const e of s.edges) {
    if (skipNodeIds.has(e.a) && skipNodeIds.has(e.b)) continue;
    const a = nodePt(s, e.a);
    const b = nodePt(s, e.b);
    if (!a || !b) continue;
    live.push({ id: e.id, a, b });
    if (thicknessOf) {
      for (const q of wallSnapPoints(s, e.id, thicknessOf(e.id))) {
        if (!atSkipped(q.p)) out.push(q);
      }
    } else {
      for (const q of [a, b, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }]) {
        if (!atSkipped(q)) out.push({ p: q, kind: 'MID', on: 'CENTRE' });
      }
    }
  }
  // 중심선끼리 실제로 가로지르는 자리 (끝점에서 만나는 것은 이미 절점이다)
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const r = intersectSegments(live[i]!.a, live[i]!.b, live[j]!.a, live[j]!.b);
      if (!r) continue;
      const l1 = dist(live[i]!.a, live[i]!.b);
      const l2 = dist(live[j]!.a, live[j]!.b);
      if (r.t1 < 1 || r.t1 > l1 - 1 || r.t2 < 1 || r.t2 > l2 - 1) continue;
      if (atSkipped(r.point)) continue;
      out.push({ p: r.point, kind: 'CROSS', on: 'CENTRE' });
    }
  }
  // 연장 교차점 — 캐드의 "가상 교차점(apparent intersection)".
  //
  // 실제로 가로지르는 자리는 commit 때 healCrossings 가 절점으로 쪼개 ○ 가 되므로,
  // 위 고리만으로는 × 가 뜰 일이 거의 없었다. 정작 쓸모 있는 × 는
  // "두 벽을 늘리면 만나는 가상 모서리" 다 — 외벽 두 짝을 늘려 귀를 잡거나,
  // 떨어져 있는 칸막이 축을 다른 벽 축에 맞출 때 쓴다.
  // 무한히 늘리면 화면 밖 점이 쏟아지니 EXT 만큼만 본다.
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const A = live[i]!;
      const B = live[j]!;
      const q = intersectLines(A.a, A.b, B.a, B.b);
      if (!q) continue;
      const l1 = dist(A.a, A.b);
      const l2 = dist(B.a, B.b);
      // 두 선분 안쪽에서 만나는 것은 위에서 이미 넣었다
      const in1 = q.t1 > 1 && q.t1 < l1 - 1;
      const in2 = q.t2 > 1 && q.t2 < l2 - 1;
      if (in1 && in2) continue;
      if (q.t1 < -CROSS_EXT || q.t1 > l1 + CROSS_EXT) continue;
      if (q.t2 < -CROSS_EXT || q.t2 > l2 + CROSS_EXT) continue;
      // 끝점에서 만나면 그 자리는 이미 절점(○)이다
      if (Math.min(Math.abs(q.t1), Math.abs(q.t1 - l1)) < 1) continue;
      if (Math.min(Math.abs(q.t2), Math.abs(q.t2 - l2)) < 1) continue;
      if (atSkipped(q.point)) continue;
      if (out.some((o) => dist(o.p, q.point) < 1)) continue;
      out.push({ p: q.point, kind: 'CROSS', on: 'CENTRE' });
    }
  }
  return out;
}

/** 벽을 늘려 교차점을 볼 범위 mm — 한 칸 너비쯤 */
const CROSS_EXT = 4000;

/**
 * 두 **직선**(선분이 아니라 그 연장선)의 교점.
 * `intersectSegments` 는 선분 밖이면 null 을 주므로 가상 교차점에는 못 쓴다.
 * t1·t2 는 각 선분 시작점에서의 거리(부호 있음)라 뒤로 늘어난 쪽은 음수다.
 */
function intersectLines(
  a1: Pt,
  a2: Pt,
  b1: Pt,
  b2: Pt,
): { point: Pt; t1: number; t2: number } | null {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;
  const denom = rx * sy - ry * sx;
  const lr = Math.hypot(rx, ry);
  const ls = Math.hypot(sx, sy);
  if (lr < 1e-9 || ls < 1e-9) return null;
  // 거의 나란하면 교점이 저 멀리 날아간다 — 약 3도 안쪽이면 버린다
  if (Math.abs(denom) / (lr * ls) < 0.05) return null;
  const qx = b1.x - a1.x;
  const qy = b1.y - a1.y;
  const t = (qx * sy - qy * sx) / denom;
  const u = (qx * ry - qy * rx) / denom;
  return { point: { x: a1.x + rx * t, y: a1.y + ry * t }, t1: t * lr, t2: u * ls };
}

/** 그 종류의 스냅이 켜져 있나 */
function onKind(k: SnapKinds, kind: SnapPoint['kind']): boolean {
  return kind === 'VERTEX' ? k.vertex : kind === 'MID' ? k.mid : k.cross;
}

export function snapTranslation(
  moving: MovingPoint[],
  anchors0: SnapPoint[],
  delta: Pt,
  tol: number,
  kinds: SnapKinds = ALL_SNAPS,
): SnapTranslation {
  // 점에 붙는 것이 축 정렬보다 세다. 같은 거리면 꼭지점 > 교차점 > 중간점.
  const rank: Record<SnapPoint['kind'], number> = { VERTEX: 0, CROSS: 1, MID: 2 };
  // 꺼 둔 종류는 아예 없는 것으로 본다 (OSNAP 설정).
  const anchors = anchors0.filter((a) => onKind(kinds, a.kind));
  // 축 정렬은 "어느 기준점과 같은 X·Y 인가" 만 보므로 점 종류를 가리지 않는다.
  // 가렸더니, 점 스냅을 다 끄면 축 정렬만 켜 놔도 죽어 버렸다 (기준점이 0개).
  const axisAnchors = anchors0;
  let best: { d: number; r: number; fix: Pt; hit: SnapHit } | null = null;
  for (const mp of moving) {
    const ms = asSnapPoint(mp);
    const m = ms.p;
    const q = { x: m.x + delta.x, y: m.y + delta.y };
    for (const t of anchors) {
      if (mixedPair(ms, t)) continue;
      const d = Math.hypot(t.p.x - q.x, t.p.y - q.y);
      if (d > tol) continue;
      const r = rank[t.kind];
      if (!best || d < best.d - 1 || (Math.abs(d - best.d) <= 1 && r < best.r)) {
        best = {
          d,
          r,
          fix: { x: delta.x + (t.p.x - q.x), y: delta.y + (t.p.y - q.y) },
          hit: { kind: t.kind, at: { x: t.p.x, y: t.p.y }, to: t.p },
        };
      }
    }
  }
  if (best) return { delta: best.fix, hits: [best.hit] };
  if (!kinds.align) return { delta, hits: [] };

  // 점에 못 붙으면 축만 맞춘다
  const out: SnapHit[] = [];
  let dx = delta.x;
  let dy = delta.y;
  let bx: { d: number; v: number; hit: SnapHit } | null = null;
  let by: { d: number; v: number; hit: SnapHit } | null = null;
  for (const mp of moving) {
    const ms = asSnapPoint(mp);
    const m = ms.p;
    const q = { x: m.x + delta.x, y: m.y + delta.y };
    for (const t of axisAnchors) {
      if (mixedPair(ms, t)) continue;
      const ex = Math.abs(t.p.x - q.x);
      if (ex <= tol && (!bx || ex < bx.d)) {
        bx = {
          d: ex,
          v: delta.x + (t.p.x - q.x),
          hit: { kind: 'ALIGN_X', at: { x: t.p.x, y: q.y }, to: t.p },
        };
      }
      const ey = Math.abs(t.p.y - q.y);
      if (ey <= tol && (!by || ey < by.d)) {
        by = {
          d: ey,
          v: delta.y + (t.p.y - q.y),
          hit: { kind: 'ALIGN_Y', at: { x: q.x, y: t.p.y }, to: t.p },
        };
      }
    }
  }
  // 보정량이 0 이면 "맞춰 준 것"이 없다 — 직교 잠금으로 세로만 움직이는 동안
  // x 는 늘 그대로라 '세로 정렬' 표식이 상시 떠 있어 아무 뜻도 없었다.
  const MOVED = 0.5;
  if (bx) {
    dx = bx.v;
    if (Math.abs(bx.v - delta.x) > MOVED) out.push(bx.hit);
  }
  if (by) {
    dy = by.v;
    if (Math.abs(by.v - delta.y) > MOVED) out.push(by.hit);
  }
  return { delta: { x: dx, y: dy }, hits: out };
}

/**
 * 한 축(벽 법선)으로만 움직일 때의 스냅.
 *
 * 벽 밀기는 법선 방향으로만 간다. 그래서 기준점에 **완전히** 포개지는 일은 드물고,
 * 대개 "그 점을 지나는 선에 맞춘다"가 된다. 둘을 모두 다룬다.
 *
 * - 옮긴 점이 기준점과 1mm 안으로 겹치면 → 그 점 표식(○ △ ×)
 * - 축 좌표만 같으면 → 그 점을 지나는 정렬선(파선)
 *
 * 점에 포개지는 쪽이 언제나 우선이다.
 */
export function snapAlongAxis(
  moving: MovingPoint[],
  anchors0: SnapPoint[],
  axis: Pt,
  t: number,
  tol: number,
  kinds: SnapKinds = ALL_SNAPS,
): { t: number; hits: SnapHit[] } {
  const rank: Record<SnapPoint['kind'], number> = { VERTEX: 0, CROSS: 1, MID: 2 };
  // OSNAP 은 후보마다 따로 가린다 (아래). 점에 포개지는 후보는 그 종류가 켜져
  // 있어야 하지만, 축 정렬 후보는 "같은 X·Y 인가" 만 보므로 종류를 안 가린다.
  const anchors = anchors0;
  const vertical = Math.abs(axis.x) > Math.abs(axis.y); // 가로로 밀면 세로 정렬선
  let best: { exact: number; r: number; d: number; t: number; hit: SnapHit } | null = null;
  for (const mp of moving) {
    const ms = asSnapPoint(mp);
    const m = ms.p;
    const q = { x: m.x + axis.x * t, y: m.y + axis.y * t };
    for (const a of anchors) {
      if (mixedPair(ms, a)) continue;
      const need = (a.p.x - q.x) * axis.x + (a.p.y - q.y) * axis.y;
      const d = Math.abs(need);
      if (d > tol) continue;
      const land = { x: q.x + axis.x * need, y: q.y + axis.y * need };
      const off = dist(a.p, land); // 축에 직교한 남은 거리
      const exact = off < 1 ? 0 : 1;
      if (exact === 0 ? !onKind(kinds, a.kind) : !kinds.align) continue;
      const r = rank[a.kind];
      // 가까운 쪽이 먼저다. 1mm 안에서 비기면 꼭지점 > 교차점 > 중간점.
      // (예전에는 종류 순위가 거리를 눌러, 2mm 앞의 중간점을 두고 140mm 떨어진
      //  꼭지점으로 끌려갔다. snapTranslation 과 규칙을 맞춘다.)
      const better =
        !best ||
        exact < best.exact ||
        (exact === best.exact && (d < best.d - 1 || (Math.abs(d - best.d) <= 1 && r < best.r)));
      if (!better) continue;
      best = {
        exact,
        r,
        d,
        t: t + need,
        hit:
          exact === 0
            ? { kind: a.kind, at: { x: a.p.x, y: a.p.y }, to: a.p }
            : {
                kind: vertical ? 'ALIGN_X' : 'ALIGN_Y',
                at: { x: land.x, y: land.y },
                to: a.p,
              },
      };
    }
  }
  return best ? { t: best.t, hits: [best.hit] } : { t, hits: [] };
}

// ─────────────────────────────────────────────────────────────
// 가로지른 벽 정리
// ─────────────────────────────────────────────────────────────

interface Crossing {
  e1: string;
  e2: string;
  t1: number;
  t2: number;
  key: string;
}

function firstCrossing(s: Sketch, blocked: Set<string>): Crossing | null {
  const M = MIN_WALL_LENGTH;
  for (let i = 0; i < s.edges.length; i++) {
    for (let j = i + 1; j < s.edges.length; j++) {
      const e1 = s.edges[i]!;
      const e2 = s.edges[j]!;
      // 끝점을 나눠 가진 벽은 이미 만나 있다
      if (e1.a === e2.a || e1.a === e2.b || e1.b === e2.a || e1.b === e2.b) continue;
      const key = `${e1.id}|${e2.id}`;
      if (blocked.has(key)) continue;
      const a1 = nodePt(s, e1.a);
      const b1 = nodePt(s, e1.b);
      const a2 = nodePt(s, e2.a);
      const b2 = nodePt(s, e2.b);
      if (!a1 || !b1 || !a2 || !b2) continue;
      const r = intersectSegments(a1, b1, a2, b2);
      if (!r) continue;
      const l1 = dist(a1, b1);
      const l2 = dist(a2, b2);
      // 끝 가까이에서 스치는 것은 나누지 않는다 — 토막벽만 생긴다
      if (r.t1 < M || r.t1 > l1 - M || r.t2 < M || r.t2 > l2 - M) continue;
      return { e1: e1.id, e2: e2.id, t1: r.t1, t2: r.t2, key };
    }
  }
  return null;
}

/**
 * 가로지른 벽을 교차점에서 서로 나눈다.
 *
 * 캐드·레빗·아키캐드는 벽을 가로질러 그으면 그 자리에 절점이 생긴다.
 * 그래야 방이 넷으로 갈리고, 골조도 그 자리를 T 접합으로 짠다.
 * 이게 없으면 평면은 넷으로 보이는데 방은 하나로 잡히고,
 * 교차부에 스터드가 겹쳐 박힌다.
 *
 * 개구부가 교차점에 걸친 벽은 나눌 수 없으므로 건너뛰고 `blocked` 에 남긴다 —
 * 부르는 쪽에서 왜 안 나뉘었는지 알려야 한다.
 */
export function healCrossings(s: Sketch): {
  sketch: Sketch;
  split: number;
  blocked: string[];
} {
  let cur = s;
  const blocked = new Set<string>();
  let split = 0;
  // 교차 하나를 고칠 때마다 변이 둘 늘어난다. 안전장치로 횟수를 막는다.
  for (let guard = 0; guard < 200; guard++) {
    const x = firstCrossing(cur, blocked);
    if (!x) break;
    const r1 = splitEdge(cur, x.e1, x.t1);
    if ('error' in r1) {
      blocked.add(x.key);
      continue;
    }
    // e2 의 id 와 좌표는 그대로라 station 도 그대로 쓴다
    const r2 = splitEdge(r1.sketch, x.e2, x.t2);
    if ('error' in r2) {
      blocked.add(x.key); // r1 은 버린다 — 한쪽만 나누면 더 나쁘다
      continue;
    }
    cur = mergeNodes(r2.sketch, r1.nodeId, r2.nodeId);
    split += 1;
  }
  return { sketch: cur, split, blocked: [...blocked] };
}
