import { describe, it, expect } from 'vitest';
import { carryRoomNames, detectRooms } from '../src/core/sketch/rooms';
import {
  addEdge,
  isPinned,
  sameSketch,
  pinnedBlock,
  setPinned,
  faces,
  healCrossings,
  autoRole,
  edgeLength,
  emptySketch,
  exteriorEdgeIds,
  mergeNodes,
  moveNode,
  rectSketch,
  remapEdgeIds,
  removeEdge,
  resetSketchSeq,
  segments,
  sketchToWalls,
  snap,
  updateEdge,
  validateSketch,
  wallThicknessOf,
  minWallLength,
  tooShortWalls,
  pushWall,
  splitEdge,
  setEdgeLength,
  detachEdge,
  translateEdge,
  duplicateEdge,
  snapAnchors,
  snapTranslation,
  wallSnapPoints,
  nodePt,
  MIN_WALL_LENGTH,
  collinearChain,
  cornerEdges,
  mirrorEdges,
  rotateEdges,
  edgesBounds,
  collinearOverlaps,
  copyEdges,
  pasteEdges,
  duplicateEdges,
  snapAlongAxis,
  alignEdges,
  distributeEdges,
  matchEdgeProps,
  ALL_SNAPS,
  type Sketch,
  type SnapPoint,
} from '../src/core/sketch/sketch';
import { OPENING } from '../src/core/kds/code-data';
import { SHEATHING } from './helpers';

const OPTS = {
  exteriorSection: '2x6' as const,
  interiorSection: '2x4' as const,
  studSpacing: 406,
  sheathing: SHEATHING,
};

const snapOpts = {
  grid: 100,
  from: null,
  ortho: false,
  nodeTol: 120,
  edgeTol: 100,
};

describe('스케치 그래프', () => {
  it('선을 이으면 절점을 공유한다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    s = addEdge(s, { x: 3000, y: 0 }, { x: 3000, y: 3000 });
    expect(s.edges).toHaveLength(2);
    expect(s.nodes).toHaveLength(3);
  });

  it('허용오차 안의 끝점은 같은 절점으로 본다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    s = addEdge(s, { x: 3050, y: 30 }, { x: 3000, y: 3000 });
    expect(s.nodes).toHaveLength(3);
  });

  it('같은 두 점을 다시 이어도 선이 늘지 않는다', () => {
    let s = rectSketch();
    const before = s.edges.length;
    s = addEdge(s, { x: 0, y: 0 }, { x: 8000, y: 0 });
    expect(s.edges).toHaveLength(before);
  });

  it('절점을 옮기면 붙은 선이 함께 움직인다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    s = addEdge(s, { x: 3000, y: 0 }, { x: 3000, y: 3000 });
    const shared = s.nodes.find((n) => n.x === 3000 && n.y === 0)!;
    s = moveNode(s, shared.id, { x: 4000, y: 500 });
    const segs = segments(s);
    expect(segs[0]!.b).toEqual({ x: 4000, y: 500 });
    expect(segs[1]!.a).toEqual({ x: 4000, y: 500 });
  });

  it('선을 지우면 고아 절점도 사라진다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    s = removeEdge(s, s.edges[0]!.id);
    expect(s.edges).toHaveLength(0);
    expect(s.nodes).toHaveLength(0);
  });

  it('절점 둘을 합치면 중복 선이 정리된다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 900 });
    expect(s.edges).toHaveLength(2);
    const keep = s.edges[0]!.b;
    const drop = s.edges[1]!.b;
    s = mergeNodes(s, keep, drop);
    expect(s.edges).toHaveLength(1);
    expect(s.nodes).toHaveLength(2);
  });
});

describe('스냅', () => {
  it('절점에 먼저 붙는다', () => {
    const s = rectSketch();
    const r = snap(s, { x: 40, y: 60 }, snapOpts);
    expect(r.kind).toBe('NODE');
    expect(r.point).toEqual({ x: 0, y: 0 });
  });

  it('기존 선 위에 붙는다 (T 교차용)', () => {
    const s = rectSketch();
    // 중간점(4000,0)에서 멀리 떨어진 지점을 쓴다
    const r = snap(s, { x: 2000, y: 40 }, snapOpts);
    expect(r.kind).toBe('EDGE');
    expect(r.point.y).toBeCloseTo(0, 3);
    expect(r.point.x).toBeCloseTo(2000, 3);
  });

  it('중간점에 붙는다 (스케치업 추론점)', () => {
    const s = rectSketch(8000, 6000);
    const r = snap(s, { x: 4040, y: 60 }, snapOpts);
    expect(r.kind).toBe('MID');
    expect(r.point).toEqual({ x: 4000, y: 0 });
  });

  it('중간점이 끝점보다 뒤다', () => {
    const s = rectSketch(8000, 6000);
    const r = snap(s, { x: 60, y: 40 }, snapOpts);
    expect(r.kind).toBe('NODE');
  });

  it('직각 고정은 기준점과 축을 맞춘다', () => {
    const r = snap(emptySketch(), { x: 3040, y: 220 }, {
      ...snapOpts,
      ortho: true,
      from: { x: 0, y: 0 },
    });
    expect(r.kind).toBe('ORTHO');
    expect(r.point).toEqual({ x: 3000, y: 0 });
  });

  it('아무것도 없으면 격자에 붙는다', () => {
    const r = snap(emptySketch(), { x: 1234, y: 5678 }, snapOpts);
    expect(r.kind).toBe('GRID');
    expect(r.point).toEqual({ x: 1200, y: 5700 });
  });
});

describe('안팎 자동 판정', () => {
  it('닫힌 사각형의 네 변은 모두 외벽', () => {
    const s = rectSketch();
    for (const e of s.edges) expect(autoRole(s, e)).toBe('EXTERIOR_BEARING');
  });

  it('내부를 가로지르는 선은 칸막이로 본다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const inner = s.edges[s.edges.length - 1]!;
    expect(autoRole(s, inner)).toBe('PARTITION');
    // 외곽은 그대로 외벽
    expect(autoRole(s, s.edges[0]!)).toBe('EXTERIOR_BEARING');
  });

  it('ㄱ자 평면에서도 외곽을 외벽으로 잡는다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    const pts = [
      [0, 0],
      [8000, 0],
      [8000, 3000],
      [4000, 3000],
      [4000, 6000],
      [0, 6000],
    ];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      s = addEdge(s, { x: a[0]!, y: a[1]! }, { x: b[0]!, y: b[1]! });
    }
    expect(s.edges).toHaveLength(6);
    for (const e of s.edges) expect(autoRole(s, e)).toBe('EXTERIOR_BEARING');
  });

  it('사용자가 지정한 역할이 자동 판정보다 우선한다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const inner = s.edges[s.edges.length - 1]!;
    s = { ...s, edges: s.edges.map((e) => (e.id === inner.id ? { ...e, role: 'INTERIOR_BEARING' as const } : e)) };
    const walls = sketchToWalls(s, OPTS);
    const w = walls.find((x) => x.id === inner.id)!;
    expect(w.role).toBe('INTERIOR_BEARING');
  });
});

describe('스케치 → 벽', () => {
  it('외벽에만 덮개가 붙고 전단벽이 된다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const walls = sketchToWalls(s, OPTS);
    expect(walls).toHaveLength(5);
    const ext = walls.filter((w) => w.role === 'EXTERIOR_BEARING');
    expect(ext).toHaveLength(4);
    expect(ext.every((w) => w.isShearWall && w.sheathing)).toBe(true);
    const inner = walls.find((w) => w.role === 'PARTITION')!;
    expect(inner.isShearWall).toBe(false);
    expect(inner.sheathing).toBeUndefined();
    expect(inner.studSection).toBe('2x4');
  });

  it('너무 짧은 선은 벽으로 만들지 않는다', () => {
    resetSketchSeq(0);
    let s: Sketch = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 200, y: 0 });
    expect(sketchToWalls(s, OPTS)).toHaveLength(0);
  });

  it('벽 길이가 스케치 길이와 같다', () => {
    const s = rectSketch(8000, 6000);
    const walls = sketchToWalls(s, OPTS);
    const lens = walls.map((w) => Math.round(Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y)));
    expect(lens.sort((a, b) => a - b)).toEqual([6000, 6000, 8000, 8000]);
    expect(Math.round(edgeLength(s, s.edges[0]!))).toBe(8000);
  });
});

describe('스케치 검증', () => {
  it('닫힌 사각형은 경고가 없다', () => {
    expect(validateSketch(rectSketch())).toHaveLength(0);
  });

  it('끝이 열린 선은 경고한다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    const issues = validateSketch(s);
    expect(issues.some((i) => i.message.includes('닿지 않은'))).toBe(true);
  });

  it('너무 짧은 선은 오류로 잡는다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 200, y: 0 });
    expect(validateSketch(s).some((i) => i.severity === 'error')).toBe(true);
  });
});

describe('T 교차 끝점', () => {
  it('다른 선 위에 얹힌 끝점은 열린 끝으로 보지 않는다', () => {
    let s = rectSketch(8000, 6000);
    // 북쪽 벽 위에 날개 하나를 올린다 (절점을 공유하지 않는 T 교차)
    s = addEdge(s, { x: 2000, y: 6000 }, { x: 2000, y: 9000 });
    s = addEdge(s, { x: 2000, y: 9000 }, { x: 5000, y: 9000 });
    s = addEdge(s, { x: 5000, y: 9000 }, { x: 5000, y: 6000 });
    const issues = validateSketch(s);
    expect(issues.filter((i) => i.message.includes('닿지 않은'))).toHaveLength(0);
  });

  it('진짜로 허공에 뜬 선은 여전히 경고한다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 2000, y: 9000 }, { x: 5000, y: 9000 });
    expect(validateSketch(s).some((i) => i.message.includes('닿지 않은'))).toBe(true);
  });

  it('날개를 붙이면 외곽이 모두 외벽으로 잡힌다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 2000, y: 6000 }, { x: 2000, y: 9000 });
    s = addEdge(s, { x: 2000, y: 9000 }, { x: 5000, y: 9000 });
    s = addEdge(s, { x: 5000, y: 9000 }, { x: 5000, y: 6000 });
    const walls = sketchToWalls(s, OPTS);
    expect(walls).toHaveLength(7);
    expect(walls.every((w) => w.role === 'EXTERIOR_BEARING')).toBe(true);
  });
});

describe('개구부가 있는 벽은 더 줄지 않는다', () => {
  /** 사각형의 동쪽 벽(x=8000)에 문을 달고, 남쪽 벽을 북으로 밀어 동쪽 벽을 줄여본다 */
  const withDoor = (offset: number, width: number): Sketch => {
    const s = rectSketch(8000, 6000);
    const east = segments(s).find(
      (g) => Math.abs(g.a.x - 8000) < 1 && Math.abs(g.b.x - 8000) < 1,
    )!;
    return updateEdge(s, east.id, {
      openings: [
        { id: 'o1', kind: 'DOOR', offset, width, sillHeight: 0, height: 2100 },
      ],
    });
  };

  it('최소길이 = 개구부 끝 + 단부 여유', () => {
    const s = withDoor(1000, 900);
    const east = s.edges.find((e) => e.openings.length > 0)!;
    expect(minWallLength(east)).toBe(1000 + 900 + OPENING.endClearance.value);
  });

  it('개구부가 없으면 기본 한계만 걸린다', () => {
    const s = rectSketch(8000, 6000);
    expect(minWallLength(s.edges[0]!)).toBe(MIN_WALL_LENGTH);
  });

  it('남쪽 벽을 북으로 밀면 개구부 앞에서 멈추고, 개구부는 제자리에 남는다', () => {
    const s = withDoor(1000, 900); // 동쪽 벽 남단에서 1000 떨어진 곳에 문
    const south = segments(s).find(
      (g) => Math.abs(g.a.y) < 1 && Math.abs(g.b.y) < 1,
    )!;
    const east0 = s.edges.find((e) => e.openings.length > 0)!;
    const a0 = nodePt(s, east0.a)!;
    // 문의 세계좌표상 남쪽 옆선
    const worldBefore = a0.y + east0.openings[0]!.offset;

    const pushed = pushWall(s, south.id, 5000, 100);
    const east = pushed.edges.find((e) => e.openings.length > 0)!;
    const a1 = nodePt(pushed, east.a)!;
    const worldAfter = a1.y + east.openings[0]!.offset;

    // 문은 제자리
    expect(worldAfter).toBeCloseTo(worldBefore, 6);
    // 벽 끝이 문 옆선에 단부 여유만 남기고 멈춘다
    expect(east.openings[0]!.offset).toBeGreaterThanOrEqual(OPENING.endClearance.value);
    expect(east.openings[0]!.offset).toBeLessThan(
      OPENING.endClearance.value + 100, // 격자 한 칸 안쪽에서 멈춘다
    );
    expect(tooShortWalls(pushed)).toHaveLength(0);
  });

  it('늘리는 쪽은 막지 않는다', () => {
    const s = withDoor(1000, 900);
    const south = segments(s).find(
      (g) => Math.abs(g.a.y) < 1 && Math.abs(g.b.y) < 1,
    )!;
    const pushed = pushWall(s, south.id, -2000, 100);
    const east = pushed.edges.find((e) => e.openings.length > 0)!;
    expect(edgeLength(pushed, east)).toBe(8000);
  });

  it('개구부가 없으면 한참 줄어든다', () => {
    const s = rectSketch(8000, 6000);
    const south = segments(s).find(
      (g) => Math.abs(g.a.y) < 1 && Math.abs(g.b.y) < 1,
    )!;
    const pushed = pushWall(s, south.id, 5000, 100);
    const east = pushed.edges.find(
      (e) => Math.abs(nodePt(pushed, e.a)!.x - 8000) < 1 && Math.abs(nodePt(pushed, e.b)!.x - 8000) < 1,
    )!;
    expect(edgeLength(pushed, east)).toBe(1000);
  });
});

describe('벽 나누기', () => {
  const south = (s: Sketch) =>
    segments(s).find((g) => Math.abs(g.a.y) < 1 && Math.abs(g.b.y) < 1)!;

  it('둘로 나뉘고 절점이 하나 는다', () => {
    const s = rectSketch(8000, 6000);
    const r = splitEdge(s, south(s).id, 3000);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.sketch.edges).toHaveLength(s.edges.length + 1);
    expect(r.sketch.nodes).toHaveLength(s.nodes.length + 1);
    const e1 = r.sketch.edges.find((x) => x.id === r.edgeIds[0])!;
    const e2 = r.sketch.edges.find((x) => x.id === r.edgeIds[1])!;
    expect(edgeLength(r.sketch, e1)).toBeCloseTo(3000, 6);
    expect(edgeLength(r.sketch, e2)).toBeCloseTo(5000, 6);
  });

  it('개구부는 제 쪽으로 따라가고 뒷조각은 offset 을 다시 잰다', () => {
    let s = rectSketch(8000, 6000);
    const id = south(s).id;
    s = updateEdge(s, id, {
      openings: [
        { id: 'a', kind: 'WINDOW', offset: 500, width: 1000, sillHeight: 900, height: 1200 },
        { id: 'b', kind: 'DOOR', offset: 5000, width: 900, sillHeight: 0, height: 2100 },
      ],
    });
    const r = splitEdge(s, id, 3000);
    if ('error' in r) throw new Error(r.error);
    const e1 = r.sketch.edges.find((q) => q.id === r.edgeIds[0])!;
    const e2 = r.sketch.edges.find((q) => q.id === r.edgeIds[1])!;
    expect(e1.openings.map((o) => o.id)).toEqual(['a']);
    expect(e1.openings[0]!.offset).toBe(500);
    expect(e2.openings.map((o) => o.id)).toEqual(['b']);
    expect(e2.openings[0]!.offset).toBe(2000); // 5000 − 3000
  });

  it('개구부에 걸치는 자리는 거절하고 이유를 말한다', () => {
    let s = rectSketch(8000, 6000);
    const id = south(s).id;
    s = updateEdge(s, id, {
      openings: [{ id: 'a', kind: 'DOOR', offset: 2800, width: 900, sillHeight: 0, height: 2100 }],
    });
    const r = splitEdge(s, id, 3000);
    expect('error' in r).toBe(true);
    if ('error' in r) expect(r.error).toContain('개구부');
  });

  it('끝에 너무 가까우면 거절한다', () => {
    const s = rectSketch(8000, 6000);
    const r = splitEdge(s, south(s).id, 100);
    expect('error' in r).toBe(true);
  });

  it('나눈 뒤에도 외벽 판정이 유지된다', () => {
    const s = rectSketch(8000, 6000);
    const r = splitEdge(s, south(s).id, 3000);
    if ('error' in r) throw new Error(r.error);
    const ext = exteriorEdgeIds(r.sketch);
    expect(ext.size).toBe(r.sketch.edges.length);
  });
});

describe('벽 길이를 숫자로 지정', () => {
  const south = (s: Sketch) =>
    segments(s).find((g) => Math.abs(g.a.y) < 1 && Math.abs(g.b.y) < 1)!;

  it('시작점을 붙잡고 끝점을 민다', () => {
    const s = rectSketch(8000, 6000);
    const r = setEdgeLength(s, south(s).id, 5000);
    if ('error' in r) throw new Error(r.error);
    const id = south(s).id;
    const e = r.sketch.edges.find((x) => x.id === id)!;
    expect(Math.round(edgeLength(r.sketch, e))).toBe(5000);
    // 시작점은 그대로
    expect(nodePt(r.sketch, e.a)).toEqual(nodePt(s, e.a));
  });

  it('끝점을 붙잡으면 개구부가 세계좌표상 제자리에 남는다', () => {
    let s = rectSketch(8000, 6000);
    const id = south(s).id;
    s = updateEdge(s, id, {
      openings: [{ id: 'a', kind: 'DOOR', offset: 6000, width: 900, sillHeight: 0, height: 2100 }],
    });
    const before = nodePt(s, s.edges.find((x) => x.id === id)!.a)!.x + 6000;
    const r = setEdgeLength(s, id, 7000, 'END');
    if ('error' in r) throw new Error(r.error);
    const e = r.sketch.edges.find((x) => x.id === id)!;
    const after = nodePt(r.sketch, e.a)!.x + e.openings[0]!.offset;
    expect(after).toBeCloseTo(before, 6);
  });

  it('개구부가 들어갈 자리보다 짧게는 못 줄인다', () => {
    let s = rectSketch(8000, 6000);
    const id = south(s).id;
    s = updateEdge(s, id, {
      openings: [{ id: 'a', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 }],
    });
    const r = setEdgeLength(s, id, 1500);
    expect('error' in r).toBe(true);
  });
});

describe('이동 도구가 쓰는 조작', () => {
  const south = (s: Sketch) =>
    segments(s).find((g) => Math.abs(g.a.y) < 1 && Math.abs(g.b.y) < 1)!;

  it('떼어 내면 절점이 갈라지고 이웃은 제자리에 남는다', () => {
    const s = rectSketch(8000, 6000);
    const id = south(s).id;
    const d = detachEdge(s, id);
    expect(d.nodes.length).toBe(s.nodes.length + 2);
    const e = d.edges.find((x) => x.id === id)!;
    const before = s.edges.find((x) => x.id === id)!;
    expect(e.a).not.toBe(before.a);
    expect(e.b).not.toBe(before.b);
    // 이웃 벽 길이는 그대로
    const moved = translateEdge(d, id, 0, -1000);
    for (const x of moved.edges) {
      if (x.id === id) continue;
      expect(edgeLength(moved, x)).toBeCloseTo(edgeLength(s, x), 6);
    }
  });

  it('떼지 않고 옮기면 이웃 벽이 따라 늘어난다', () => {
    const s = rectSketch(8000, 6000);
    const id = south(s).id;
    const moved = translateEdge(s, id, 0, -1000);
    const side = moved.edges.find((x) => x.id !== id && edgeLength(moved, x) !== 8000)!;
    expect(edgeLength(moved, side)).toBeCloseTo(7000, 6);
  });

  it('복사하면 벽이 하나 늘고 개구부도 따라온다', () => {
    let s = rectSketch(8000, 6000);
    const id = south(s).id;
    s = updateEdge(s, id, {
      openings: [{ id: 'a', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 }],
    });
    const r = duplicateEdge(s, id, 0, -1500);
    expect(r.sketch.edges).toHaveLength(s.edges.length + 1);
    const copy = r.sketch.edges.find((x) => x.id === r.edgeId)!;
    expect(copy.openings).toHaveLength(1);
    expect(copy.openings[0]!.id).not.toBe('a');
    expect(edgeLength(r.sketch, copy)).toBeCloseTo(8000, 6);
    // 원본은 그대로
    expect(edgeLength(r.sketch, r.sketch.edges.find((x) => x.id === id)!)).toBeCloseTo(8000, 6);
  });
});

describe('속성 입히기', () => {
  const twoWalls = (): Sketch => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 0, y: 3000 }, { x: 4000, y: 3000 });
    return s;
  };

  it('본보기 벽의 역할·단면을 고른 벽에 입힌다', () => {
    let s = twoWalls();
    const [a, b] = [s.edges[0]!.id, s.edges[1]!.id];
    s = updateEdge(s, a, { role: 'INTERIOR_BEARING', studSection: '2x6' });
    const r = matchEdgeProps(s, a, [b]);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.changed).toBe(1);
    expect(r.auto).toBe(false);
    const got = r.sketch.edges.find((e) => e.id === b)!;
    expect(got.role).toBe('INTERIOR_BEARING');
    expect(got.studSection).toBe('2x6');
  });

  it('길이·위치·개구부는 손대지 않는다', () => {
    let s = twoWalls();
    const [a, b] = [s.edges[0]!.id, s.edges[1]!.id];
    s = updateEdge(s, a, { role: 'PARTITION', studSection: '2x4' });
    s = updateEdge(s, b, {
      openings: [{ id: 'o1', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 }],
    });
    const r = matchEdgeProps(s, a, [b]);
    if ('error' in r) throw new Error(r.error);
    const got = r.sketch.edges.find((e) => e.id === b)!;
    expect(got.openings).toHaveLength(1);
    expect(got.openings[0]!.offset).toBe(1000);
    expect(r.sketch.nodes).toEqual(s.nodes);
  });

  it('자동 설정은 자동 그대로 입힌다 (캐드의 ByLayer 와 같다)', () => {
    let s = twoWalls();
    const [a, b] = [s.edges[0]!.id, s.edges[1]!.id];
    // 본보기는 손댄 적 없고(자동), 입힐 벽은 굳혀 둔 상태
    s = updateEdge(s, b, { role: 'INTERIOR_BEARING', studSection: '2x6' });
    const r = matchEdgeProps(s, a, [b]);
    if ('error' in r) throw new Error(r.error);
    expect(r.auto).toBe(true);
    const got = r.sketch.edges.find((e) => e.id === b)!;
    expect(got.role).toBeUndefined();
    expect(got.studSection).toBeUndefined();
  });

  it('이미 같으면 바꾼 매수가 0 이다', () => {
    let s = twoWalls();
    const [a, b] = [s.edges[0]!.id, s.edges[1]!.id];
    s = updateEdge(s, a, { role: 'PARTITION' });
    s = updateEdge(s, b, { role: 'PARTITION' });
    const r = matchEdgeProps(s, a, [b]);
    if ('error' in r) throw new Error(r.error);
    expect(r.changed).toBe(0);
  });

  it('본보기 벽 혼자면 거절하고 까닭을 알린다', () => {
    const s = twoWalls();
    const r = matchEdgeProps(s, s.edges[0]!.id, [s.edges[0]!.id]);
    expect('error' in r).toBe(true);
  });
});

describe('스냅 설정 (OSNAP)', () => {
  const twoRows = (): Sketch => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 0, y: 3000 }, { x: 4000, y: 3000 });
    return s;
  };

  it('중간점을 끄면 중간점에 안 붙는다', () => {
    const s = twoRows();
    const anchors = snapAnchors(s, new Set());
    const at = { x: 2000, y: 3000 }; // 위 벽 중간점
    const near = { x: 2030, y: 3000 };
    const on = snapTranslation([{ x: 0, y: 0 }], anchors, near, 120, ALL_SNAPS);
    expect(on.hits[0]?.kind).toBe('MID');
    expect(on.delta.x).toBeCloseTo(at.x, 6);
    const off = snapTranslation([{ x: 0, y: 0 }], anchors, near, 120, {
      ...ALL_SNAPS,
      mid: false,
    });
    expect(off.hits.some((h) => h.kind === 'MID')).toBe(false);
  });

  it('꼭지점을 끄면 꼭지점에 안 붙는다', () => {
    const s = twoRows();
    const anchors = snapAnchors(s, new Set());
    const near = { x: 3970, y: 20 };
    const on = snapTranslation([{ x: 0, y: 0 }], anchors, near, 120, ALL_SNAPS);
    expect(on.delta.x).toBeCloseTo(4000, 6);
    const off = snapTranslation([{ x: 0, y: 0 }], anchors, near, 120, {
      ...ALL_SNAPS,
      vertex: false,
      mid: false,
      cross: false,
    });
    // 점에는 못 붙고 축 정렬만 남는다
    expect(off.hits.every((h) => h.kind === 'ALIGN_X' || h.kind === 'ALIGN_Y')).toBe(true);
  });

  it('축 정렬을 끄면 정렬선이 아예 안 뜨고 좌표도 안 건드린다', () => {
    const s = twoRows();
    const anchors = snapAnchors(s, new Set());
    const want = { x: 3950, y: 2500 };
    const on = snapTranslation([{ x: 0, y: 0 }], anchors, want, 120, ALL_SNAPS);
    expect(on.hits.some((h) => h.kind === 'ALIGN_X')).toBe(true);
    const off = snapTranslation([{ x: 0, y: 0 }], anchors, want, 120, {
      ...ALL_SNAPS,
      align: false,
    });
    expect(off.hits).toHaveLength(0);
    expect(off.delta.x).toBeCloseTo(3950, 6);
    expect(off.delta.y).toBeCloseTo(2500, 6);
  });

  it('그리는 중의 추론도 설정을 따른다', () => {
    const s = twoRows();
    const o = { grid: 0, ortho: false, nodeTol: 120, edgeTol: 100, from: null };
    // 중간점 근처
    expect(snap(s, { x: 2020, y: 0 }, o).kind).toBe('MID');
    expect(snap(s, { x: 2020, y: 0 }, { ...o, kinds: { ...ALL_SNAPS, mid: false } }).kind)
      .toBe('EDGE');
    // 변 위까지 끄면 아무것도 안 걸린다
    expect(
      snap(s, { x: 2020, y: 0 }, { ...o, kinds: { ...ALL_SNAPS, mid: false, edge: false } }).kind,
    ).toBe('FREE');
    // 절점 근처
    expect(snap(s, { x: 20, y: 0 }, o).kind).toBe('NODE');
    expect(
      snap(s, { x: 20, y: 0 }, { ...o, kinds: { ...ALL_SNAPS, vertex: false, mid: false } }).kind,
    ).toBe('EDGE');
  });

  it('점 스냅을 다 꺼도 축 정렬은 산다', () => {
    const s = twoRows();
    const anchors = snapAnchors(s, new Set());
    const want = { x: 3950, y: 2500 };
    const r = snapTranslation([{ x: 0, y: 0 }], anchors, want, 120, {
      vertex: false,
      mid: false,
      cross: false,
      edge: false,
      align: true,
    });
    // 기준점의 '종류' 는 축 정렬과 상관이 없다 — 같은 X·Y 인지만 본다
    expect(r.hits.some((h) => h.kind === 'ALIGN_X')).toBe(true);
    expect(r.delta.x).toBeCloseTo(4000, 6);
  });

  it('밀기(한 축) 에서도 축 정렬만 켜 두면 산다', () => {
    const s = twoRows();
    const e = s.edges[0]!;
    const mv = wallSnapPoints(s, e.id, 140);
    const anchors = snapAnchors(s, new Set([e.a, e.b]), () => 140);
    const r = snapAlongAxis(mv, anchors, { x: 0, y: 1 }, 2900, 200, {
      vertex: false,
      mid: false,
      cross: false,
      edge: false,
      align: true,
    });
    expect(r.hits.every((h) => h.kind === 'ALIGN_X' || h.kind === 'ALIGN_Y')).toBe(true);
  });

  it('그리면서도 가상 교차점(×)에 붙는다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    // ㄴ 자로 떨어져 있는 두 벽. 늘리면 (6000, 0) 에서 만난다.
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 6000, y: 2000 }, { x: 6000, y: 5000 });
    const o = { grid: 0, ortho: false, nodeTol: 150, edgeTol: 100, from: null };
    const hit = snap(s, { x: 6040, y: 60 }, o);
    expect(hit.kind).toBe('CROSS');
    expect(hit.point.x).toBeCloseTo(6000, 6);
    expect(hit.point.y).toBeCloseTo(0, 6);
    // 교차점만 끄면 안 걸린다
    const off = snap(s, { x: 6040, y: 60 }, { ...o, kinds: { ...ALL_SNAPS, cross: false } });
    expect(off.kind).not.toBe('CROSS');
  });

  it('이미 절점인 자리는 교차점(×)으로 두 번 세지 않는다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 3000 });
    const o = { grid: 0, ortho: false, nodeTol: 150, edgeTol: 100, from: null };
    // 모서리는 ○(절점)이다
    expect(snap(s, { x: 4020, y: 20 }, o).kind).toBe('NODE');
    // 꼭지점을 꺼도 그 자리를 ×로 둔갑시키지 않는다
    expect(
      snap(s, { x: 4020, y: 20 }, { ...o, kinds: { ...ALL_SNAPS, vertex: false } }).kind,
    ).not.toBe('CROSS');
  });

  it('밀기(한 축) 스냅도 설정을 따른다', () => {
    const s = twoRows();
    const e = s.edges[0]!;
    const mv = wallSnapPoints(s, e.id, 140);
    const anchors = snapAnchors(s, new Set([e.a, e.b]), () => 140);
    const nv = { x: 0, y: 1 };
    const on = snapAlongAxis(mv, anchors, nv, 2900, 200, ALL_SNAPS);
    expect(on.hits.length).toBeGreaterThan(0);
    const off = snapAlongAxis(mv, anchors, nv, 2900, 200, {
      vertex: false,
      mid: false,
      cross: false,
      edge: false,
      align: false,
    });
    expect(off.hits).toHaveLength(0);
    expect(off.t).toBe(2900);
  });
});

describe('객체 스냅', () => {
  it('가까이 오면 상대 점에 딱 붙는다', () => {
    const s = rectSketch(8000, 6000);
    const anchors = snapAnchors(s, new Set());
    const moving = [{ x: 0, y: 0 }];
    // (8000, 0) 모서리에서 40mm 떨어진 자리로 끌면 그 점에 붙는다
    const r = snapTranslation(moving, anchors, { x: 7960, y: 30 }, 120);
    expect(['VERTEX','MID','CROSS']).toContain(r.hits[0]!.kind);
    expect(r.delta.x).toBeCloseTo(8000, 6);
    expect(r.delta.y).toBeCloseTo(0, 6);
  });

  it('점에 못 붙으면 축만 맞춰 정렬선을 만든다', () => {
    const s = rectSketch(8000, 6000);
    const anchors = snapAnchors(s, new Set());
    // x 는 8000 근처, y 는 아무 데도 안 걸리는 자리
    const r = snapTranslation([{ x: 0, y: 0 }], anchors, { x: 7950, y: 2500 }, 120);
    expect(r.hits.some((h) => h.kind === 'ALIGN_X')).toBe(true);
    expect(r.delta.x).toBeCloseTo(8000, 6);
    expect(r.delta.y).toBeCloseTo(2500, 6); // y 는 손대지 않는다
  });

  it('떨어진 두 벽을 늘려 만나는 가상 교차점(×)도 잡힌다', () => {
    // 실제로 가로지르는 자리는 commit 때 절점으로 쪼개지므로 × 가 뜰 일이 없었다.
    // 쓸모 있는 × 는 "두 벽을 늘리면 만나는 가상 모서리" 다.
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    s = addEdge(s, { x: 5000, y: 1000 }, { x: 5000, y: 4000 });
    const anchors = snapAnchors(s, new Set());
    const cross = anchors.filter((a) => a.kind === 'CROSS');
    expect(cross).toHaveLength(1);
    expect(cross[0]!.p.x).toBeCloseTo(5000, 6);
    expect(cross[0]!.p.y).toBeCloseTo(0, 6);
  });

  it('너무 멀리 늘려야 만나는 자리는 보지 않는다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    // x = 20000 까지 늘려야 만난다 — 화면 밖 점을 쏟아내지 않는다
    s = addEdge(s, { x: 20000, y: 1000 }, { x: 20000, y: 4000 });
    const anchors = snapAnchors(s, new Set());
    expect(anchors.filter((a) => a.kind === 'CROSS')).toHaveLength(0);
  });

  it('나란한 두 벽은 가상 교차점을 만들지 않는다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 3000, y: 0 });
    s = addEdge(s, { x: 0, y: 2000 }, { x: 3000, y: 2000 });
    const anchors = snapAnchors(s, new Set());
    expect(anchors.filter((a) => a.kind === 'CROSS')).toHaveLength(0);
  });

  it('움직이는 벽 자신의 절점에는 붙지 않는다', () => {
    const s = rectSketch(8000, 6000);
    const e = s.edges[0]!;
    const anchors = snapAnchors(s, new Set([e.a, e.b]));
    const own = [nodePt(s, e.a)!, nodePt(s, e.b)!];
    // 제자리에서 20mm 만 움직여도 제 절점에 도로 붙으면 안 된다
    const r = snapTranslation(own, anchors, { x: 0, y: 20 }, 120);
    expect(r.hits.every((h) => h.kind === 'ALIGN_X' || h.kind === 'ALIGN_Y' || h.to.y !== 0)).toBe(true);
  });

  it('붙을 것이 없으면 이동량을 그대로 둔다', () => {
    const s = rectSketch(8000, 6000);
    const anchors = snapAnchors(s, new Set());
    const r = snapTranslation([{ x: 0, y: 0 }], anchors, { x: 3333, y: 2222 }, 50);
    expect(r.delta).toEqual({ x: 3333, y: 2222 });
    expect(r.hits).toHaveLength(0);
  });
});

describe('경계상자 기준점 스냅', () => {
  const TH = 140;
  it('벽 하나에서 끝점 6 · 중간점 3 이 나온다', () => {
    const s = rectSketch(8000, 6000);
    const pts = wallSnapPoints(s, s.edges[0]!.id, TH);
    // 경계상자 꼭지점 4 + 중심선 끝점 2 — 중심선 끝점은 캐드에서 ○(끝점)이다
    expect(pts.filter((q) => q.kind === 'VERTEX')).toHaveLength(6);
    const a0 = nodePt(s, s.edges[0]!.a)!;
    const onCentre = pts.filter(
      (q) => q.kind === 'VERTEX' && Math.abs(q.p.y - a0.y) < 1e-6,
    );
    expect(onCentre).toHaveLength(2);
    // 긴 변 2 · 중심 1
    expect(pts.filter((q) => q.kind === 'MID')).toHaveLength(3);
    // 꼭지점은 중심선에서 두께 절반만큼 벗어나 있다
    const a = nodePt(s, s.edges[0]!.a)!;
    const vs = pts.filter((q) => q.kind === 'VERTEX');
    expect(vs.some((q) => Math.abs(Math.abs(q.p.y - a.y) - TH / 2) < 1e-6)).toBe(true);
  });

  it('두 벽 중심선이 가로지르면 교차점이 잡힌다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 0, y: 3000 }, { x: 8000, y: 3000 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const anchors = snapAnchors(s, new Set(), () => TH);
    const cross = anchors.filter((q) => q.kind === 'CROSS');
    expect(cross.length).toBeGreaterThan(0);
    expect(cross.some((q) => Math.abs(q.p.x - 4000) < 1 && Math.abs(q.p.y - 3000) < 1)).toBe(true);
  });

  it('같은 거리면 꼭지점이 중간점보다 먼저다', () => {
    const anchors: ReturnType<typeof snapAnchors> = [
      { p: { x: 1000, y: 1000 }, kind: 'MID' },
      { p: { x: 1000, y: 1000 }, kind: 'VERTEX' },
    ];
    const r = snapTranslation([{ x: 0, y: 0 }], anchors, { x: 990, y: 1000 }, 120);
    expect(r.hits[0]!.kind).toBe('VERTEX');
  });

  it('움직이는 벽이 공유하는 절점 자리에는 붙지 않는다', () => {
    const s = rectSketch(8000, 6000);
    const e = s.edges[0]!;
    const anchors = snapAnchors(s, new Set([e.a, e.b]), () => TH);
    const a = nodePt(s, e.a)!;
    expect(anchors.some((q) => Math.hypot(q.p.x - a.x, q.p.y - a.y) < 1)).toBe(false);
  });
});

describe('가로지른 벽 정리', () => {
  it('벽 두 개가 가로지르면 교차점에서 넷으로 나뉜다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 3000 }, { x: 8000, y: 3000 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    expect(s.edges).toHaveLength(2);
    const r = healCrossings(s);
    expect(r.split).toBe(1);
    expect(r.sketch.edges).toHaveLength(4);
    // 교차점에 절점이 하나 생긴다
    const at = r.sketch.nodes.filter(
      (n) => Math.abs(n.x - 4000) < 1 && Math.abs(n.y - 3000) < 1,
    );
    expect(at).toHaveLength(1);
  });

  it('사각형을 가로지르는 벽 둘이면 방이 넷이 된다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 0, y: 3000 }, { x: 8000, y: 3000 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const r = healCrossings(s);
    const rooms = faces(r.sketch).filter((f) => f.area2 > 0);
    expect(rooms).toHaveLength(4);
  });

  it('끝점을 나눠 가진 벽은 건드리지 않는다', () => {
    const s = rectSketch(8000, 6000);
    const r = healCrossings(s);
    expect(r.split).toBe(0);
    expect(r.sketch.edges).toHaveLength(4);
  });

  it('교차점에 개구부가 걸리면 나누지 않고 알린다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 3000 }, { x: 8000, y: 3000 });
    const long = s.edges[0]!;
    s = updateEdge(s, long.id, {
      openings: [
        { id: 'o1', kind: 'DOOR', offset: 3600, width: 900, sillHeight: 0, height: 2100 },
      ],
    });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const r = healCrossings(s);
    expect(r.split).toBe(0);
    expect(r.blocked).toHaveLength(1);
    expect(r.sketch.edges).toHaveLength(2);
  });

  it('방 이름은 절점을 합쳐도 남는다', () => {
    let s = rectSketch(8000, 6000);
    s = { ...s, roomNames: { ...s.roomNames, k1: '거실' } };
    s = addEdge(s, { x: 0, y: 3000 }, { x: 8000, y: 3000 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const r = healCrossings(s);
    expect(r.sketch.roomNames?.k1).toBe('거실');
  });
});

describe('방 이름 잇기', () => {
  it('벽이 나뉘어도 같은 자리의 방 이름이 남는다', () => {
    let s = rectSketch(8000, 6000);
    const before0 = detectRooms(s);
    s = { ...s, roomNames: { [before0[0]!.id]: '거실' } };
    // 가로지르지 않는 벽을 더해 둘레 벽 하나를 나눈다
    let t = addEdge(s, { x: 0, y: 3000 }, { x: 8000, y: 3000 });
    t = addEdge(t, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    t = healCrossings(t).sketch;
    const carried = carryRoomNames(s, t);
    const named = detectRooms(carried).filter((r) => r.name === '거실');
    expect(named).toHaveLength(1);
  });

  it('일부러 지운 이름은 되살리지 않는다', () => {
    let s = rectSketch(8000, 6000);
    const id = detectRooms(s)[0]!.id;
    s = { ...s, roomNames: { [id]: '거실' } };
    const cleared = { ...s, roomNames: { [id]: '' } };
    const r = carryRoomNames(s, cleared);
    expect(r.roomNames?.[id]).toBe('');
  });
});

describe('겹친 벽 합치기', () => {
  // 절점 허용오차 때문에 addEdge 로는 이 상황을 만들 수 없다. 손으로 엮는다.
  const twoWalls = (secondReversed: boolean): Sketch => ({
    nodes: [
      { id: 'n1', x: 0, y: 0 },
      { id: 'n2', x: 4000, y: 0 },
      { id: 'n3', x: 4000, y: 0 },
    ],
    edges: [
      { id: 'w1', a: 'n1', b: 'n2', openings: [] },
      secondReversed
        ? { id: 'w2', a: 'n3', b: 'n1', openings: [] }
        : { id: 'w2', a: 'n1', b: 'n3', openings: [] },
    ],
    roomNames: {},
  });

  it('절점을 합쳐 벽이 겹치면 개구부를 잃지 않는다', () => {
    let s = twoWalls(false);
    s = updateEdge(s, 'w2', {
      openings: [
        { id: 'x1', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 },
      ],
      role: 'PARTITION',
    });
    const merged = mergeNodes(s, 'n2', 'n3');
    expect(merged.edges).toHaveLength(1);
    expect(merged.edges[0]!.id).toBe('w1');
    expect(merged.edges[0]!.openings).toHaveLength(1);
    expect(merged.edges[0]!.openings[0]!.offset).toBe(1000);
    expect(merged.edges[0]!.role).toBe('PARTITION');
  });

  it('방향이 반대면 개구부 위치를 뒤집어 옮긴다', () => {
    let s = twoWalls(true);
    s = updateEdge(s, 'w2', {
      openings: [
        { id: 'x1', kind: 'WINDOW', offset: 500, width: 1000, sillHeight: 900, height: 1200 },
      ],
    });
    const merged = mergeNodes(s, 'n2', 'n3');
    expect(merged.edges).toHaveLength(1);
    // 반대편에서 500mm 이므로 4000 - (500 + 1000) = 2500
    expect(merged.edges[0]!.openings[0]!.offset).toBe(2500);
  });

  it('들어가지 않는 개구부를 지우면 몇 개인지 알려준다', () => {
    let s = twoWalls(false);
    // 4000 벽에 3800 짜리 큰 개구부 둘 — 하나는 자리가 없어 지워진다
    s = updateEdge(s, 'w1', {
      openings: [
        { id: 'a1', kind: 'CASED', offset: 100, width: 3800, sillHeight: 0, height: 2100 },
      ],
    });
    s = updateEdge(s, 'w2', {
      openings: [
        { id: 'b1', kind: 'CASED', offset: 100, width: 3800, sillHeight: 0, height: 2100 },
      ],
    });
    const rep = { dropped: 0 };
    const merged = mergeNodes(s, 'n2', 'n3', rep);
    expect(merged.edges).toHaveLength(1);
    expect(merged.edges[0]!.openings).toHaveLength(1);
    expect(rep.dropped).toBe(1);
  });

  it('벽을 두 번 복사해도 개구부 id 가 겹치지 않는다', () => {
    let s = rectSketch(8000, 6000);
    const id = s.edges[0]!.id;
    s = updateEdge(s, id, {
      openings: [
        { id: `${id}-o1`, kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 },
      ],
    });
    const r1 = duplicateEdge(s, id, 0, -1500);
    const r2 = duplicateEdge(r1.sketch, id, 0, -3000);
    const ids = r2.sketch.edges.flatMap((e) => e.openings.map((o) => o.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('축 스냅 규칙', () => {
  it('가까운 중간점이 멀리 있는 꼭지점을 이긴다', () => {
    const moving = [{ x: 0, y: 0 }];
    const anchors: SnapPoint[] = [
      { p: { x: 2, y: 0 }, kind: 'MID' },
      { p: { x: 140, y: 0 }, kind: 'VERTEX' },
    ];
    const r = snapAlongAxis(moving, anchors, { x: 1, y: 0 }, 0, 300);
    expect(r.hits[0]!.kind).toBe('MID');
    expect(r.t).toBeCloseTo(2);
  });

  it('1mm 안에서 비기면 꼭지점이 이긴다', () => {
    const moving = [{ x: 0, y: 0 }];
    const anchors: SnapPoint[] = [
      { p: { x: 100, y: 0 }, kind: 'MID' },
      { p: { x: 100.5, y: 0 }, kind: 'VERTEX' },
    ];
    const r = snapAlongAxis(moving, anchors, { x: 1, y: 0 }, 0, 300);
    expect(r.hits[0]!.kind).toBe('VERTEX');
  });
});

describe('길이 입력과 이웃 벽', () => {
  it('늘려서 옆 벽을 찌그러뜨리면 거절한다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4600, y: 0 });
    const first = s.edges[0]!.id;
    const bad = setEdgeLength(s, first, 4400);
    expect('error' in bad).toBe(true);
    const ok = setEdgeLength(s, first, 3800);
    expect('sketch' in ok).toBe(true);
  });
});

describe('같은 줄 위에서 겹친 벽', () => {
  it('나란히 겹쳐 놓으면 오류로 잡는다', () => {
    const s: Sketch = {
      nodes: [
        { id: 'n1', x: 0, y: 0 },
        { id: 'n2', x: 4000, y: 0 },
        { id: 'n3', x: 2000, y: 0 },
        { id: 'n4', x: 6000, y: 0 },
      ],
      edges: [
        { id: 'w1', a: 'n1', b: 'n2', openings: [] },
        { id: 'w2', a: 'n3', b: 'n4', openings: [] },
      ],
      roomNames: {},
    };
    expect(collinearOverlaps(s)).toHaveLength(1);
    const hit = validateSketch(s).find((i) => i.message.includes('몸이 겹친다'));
    expect(hit?.severity).toBe('warning');
  });

  it('끝만 맞댄 벽은 겹친 것이 아니다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 8000, y: 0 });
    expect(collinearOverlaps(s)).toHaveLength(0);
  });

  it('직각으로 만난 벽은 겹친 것이 아니다', () => {
    const s = rectSketch(8000, 6000);
    expect(collinearOverlaps(s)).toHaveLength(0);
  });
});

describe('비스듬한 이웃 벽도 한계를 지킨다', () => {
  it('밀기 방향과 많이 기운 이웃 벽이 찌그러지지 않는다', () => {
    const s: Sketch = {
      nodes: [
        { id: 'n1', x: 0, y: 0 },
        { id: 'n2', x: 4000, y: 0 },
        { id: 'n3', x: 6000, y: 650 },
      ],
      edges: [
        { id: 'w1', a: 'n1', b: 'n2', openings: [] },
        { id: 'w2', a: 'n3', b: 'n2', openings: [] },
      ],
      roomNames: {},
    };
    // w1 을 법선 방향으로 크게 민다. w2 는 60° 넘게 기울어 있다.
    for (const d of [-9000, 9000]) {
      const next = pushWall(s, 'w1', d);
      expect(tooShortWalls(next)).toHaveLength(0);
    }
  });
});

describe('여러 매 복사', () => {
  it('고른 벽들이 공유한 절점은 복사본에서도 공유한다', () => {
    const s = rectSketch(8000, 6000);
    const ids = s.edges.slice(0, 2).map((e) => e.id); // 귀가 붙은 두 벽
    const r = duplicateEdges(s, ids, 0, -7000);
    expect(r.edgeIds).toHaveLength(2);
    expect(r.sketch.edges).toHaveLength(6);
    const c0 = r.sketch.edges.find((e) => e.id === r.edgeIds[0]!)!;
    const c1 = r.sketch.edges.find((e) => e.id === r.edgeIds[1]!)!;
    const shared = [c0.a, c0.b].filter((n) => n === c1.a || n === c1.b);
    expect(shared).toHaveLength(1);
    // 새 절점이다 (원본 절점을 그대로 쓰지 않는다)
    expect(s.nodes.some((n) => n.id === shared[0])).toBe(false);
  });

  it('복사본은 옮긴 만큼 떨어져 있고 원본은 제자리다', () => {
    const s = rectSketch(8000, 6000);
    const id = s.edges[0]!.id;
    const before = segments(s).find((x) => x.id === id)!;
    const r = duplicateEdges(s, [id], 0, -1500);
    const after = segments(r.sketch).find((x) => x.id === id)!;
    const copy = segments(r.sketch).find((x) => x.id === r.edgeIds[0]!)!;
    expect(after.a.y).toBe(before.a.y);
    expect(copy.a.y).toBe(before.a.y - 1500);
  });

  it('개구부도 함께 복사되고 id 는 새로 받는다', () => {
    let s = rectSketch(8000, 6000);
    const id = s.edges[0]!.id;
    s = updateEdge(s, id, {
      openings: [
        { id: `${id}-o1`, kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 },
      ],
    });
    const r = duplicateEdges(s, [id], 0, -1500);
    const copy = r.sketch.edges.find((e) => e.id === r.edgeIds[0]!)!;
    expect(copy.openings).toHaveLength(1);
    expect(copy.openings[0]!.id).not.toBe(`${id}-o1`);
  });
});

describe('떠내기와 붙여넣기', () => {
  it('떠낸 뒤 원본을 지워도 붙여넣을 수 있다', () => {
    const s = rectSketch(8000, 6000);
    const ids = s.edges.map((e) => e.id);
    const clip = copyEdges(s, ids);
    expect(clip.edges).toHaveLength(4);
    expect(clip.base).toEqual({ x: 0, y: 0 });
    let gone = s;
    for (const id of ids) gone = removeEdge(gone, id);
    expect(gone.edges).toHaveLength(0);
    const r = pasteEdges(gone, clip.edges, 0, 10000);
    expect(r.sketch.edges).toHaveLength(4);
    expect(detectRooms(r.sketch)).toHaveLength(1); // 네 귀가 붙어 방이 닫힌다
  });

  it('붙여넣은 것은 옮긴 만큼만 떨어져 있다', () => {
    const s = rectSketch(8000, 6000);
    const clip = copyEdges(s, s.edges.map((e) => e.id));
    const r = pasteEdges(s, clip.edges, 0, 10000);
    expect(r.sketch.edges).toHaveLength(8);
    const ys = r.edgeIds
      .flatMap((id) => {
        const seg = segments(r.sketch).find((x) => x.id === id)!;
        return [seg.a.y, seg.b.y];
      })
      .sort((a, b) => a - b);
    expect(ys[0]).toBe(10000);
  });

  it('역할·단면·개구부를 함께 가져간다', () => {
    let s = rectSketch(8000, 6000);
    const id = s.edges[0]!.id;
    s = updateEdge(s, id, {
      role: 'PARTITION',
      studSection: '2x4',
      openings: [
        { id: `${id}-o1`, kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 },
      ],
    });
    const clip = copyEdges(s, [id]);
    const r = pasteEdges(s, clip.edges, 0, 10000);
    const pasted = r.sketch.edges.find((e) => e.id === r.edgeIds[0]!)!;
    expect(pasted.role).toBe('PARTITION');
    expect(pasted.studSection).toBe('2x4');
    expect(pasted.openings).toHaveLength(1);
    expect(pasted.openings[0]!.id).not.toBe(`${id}-o1`);
  });
});

describe('조금 띄운 나란한 벽', () => {
  it('두께보다 멀리 띄우면 겹친 것으로 보지 않는다', () => {
    const s: Sketch = {
      nodes: [
        { id: 'n1', x: 0, y: 0 },
        { id: 'n2', x: 4000, y: 0 },
        { id: 'n3', x: 0, y: 200 },
        { id: 'n4', x: 4000, y: 200 },
      ],
      edges: [
        { id: 'w1', a: 'n1', b: 'n2', openings: [] },
        { id: 'w2', a: 'n3', b: 'n4', openings: [] },
      ],
      roomNames: {},
    };
    // 2×6(140) 두 장이면 몸이 겹치는 한계는 130mm 다 — 200mm 는 안 겹친다
    expect(collinearOverlaps(s)).toHaveLength(0);
  });
});

describe('같은 줄 연쇄 선택', () => {
  it('나뉜 토막을 한 줄로 모은다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 9000, y: 0 });
    const long = s.edges[0]!.id;
    // 두 군데서 나눈다
    const r1 = splitEdge(s, long, 3000);
    expect('sketch' in r1).toBe(true);
    const s1 = (r1 as { sketch: Sketch; edgeIds: string[] }).sketch;
    const second = (r1 as { sketch: Sketch; edgeIds: string[] }).edgeIds[1]!;
    const r2 = splitEdge(s1, second, 3000);
    const s2 = (r2 as { sketch: Sketch; edgeIds: string[] }).sketch;
    expect(s2.edges).toHaveLength(3);
    const chain = collinearChain(s2, s2.edges[0]!.id);
    expect(chain).toHaveLength(3);
  });

  it('꺾이는 데서 멈춘다', () => {
    const s = rectSketch(8000, 6000);
    const chain = collinearChain(s, s.edges[0]!.id);
    expect(chain).toHaveLength(1);
  });

  it('T 접합으로 갈라져도 같은 줄만 따라간다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 8000, y: 0 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 4000 });
    const chain = collinearChain(s, s.edges[0]!.id);
    expect(chain).toHaveLength(2);
  });
});

describe('큰 평면에서도 느려지지 않는다', () => {
  it('벽 120매 점검이 2초 안에 끝난다', () => {
    // 벽 두께를 물을 때마다 면 찾기를 다시 돌리면 여기서 27초가 걸렸다.
    // (두께를 묻는 자리가 모든 벽 쌍을 도는 자리 안에 있었다)
    let s = emptySketch();
    for (let i = 0; i < 30; i++) {
      const y = i * 3000;
      s = addEdge(s, { x: 0, y }, { x: 12000, y });
      s = addEdge(s, { x: 0, y }, { x: 0, y: y + 3000 });
      s = addEdge(s, { x: 6000, y }, { x: 6000, y: y + 3000 });
      s = addEdge(s, { x: 12000, y }, { x: 12000, y: y + 3000 });
    }
    expect(s.edges.length).toBeGreaterThan(110);
    const t0 = performance.now();
    validateSketch(s);
    collinearOverlaps(s);
    for (const e of s.edges) wallThicknessOf(s, e.id);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe('나뉜 뒤에도 고른 것을 놓치지 않는다', () => {
  it('나뉜 벽의 옛 id 를 조각 둘로 바꿔 준다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 8000, y: 0 });
    const long = s.edges[0]!.id;
    s = addEdge(s, { x: 4000, y: -3000 }, { x: 4000, y: 3000 });
    const crossing = s.edges[1]!.id;
    const r = healCrossings(s);
    expect(r.split).toBeGreaterThan(0);
    const moved = remapEdgeIds(s, r.sketch, [long]);
    expect(moved).toHaveLength(2);
    for (const id of moved) expect(r.sketch.edges.some((e) => e.id === id)).toBe(true);
    // 가로지른 쪽도 마찬가지다
    expect(remapEdgeIds(s, r.sketch, [crossing])).toHaveLength(2);
  });

  it('그대로 남은 id 는 그대로 돌려준다', () => {
    const s = rectSketch(8000, 6000);
    const ids = s.edges.map((e) => e.id);
    expect(remapEdgeIds(s, s, ids)).toEqual(ids);
  });
});

describe('모서리로 잇기 (잇기·자르기)', () => {
  it('떨어진 두 벽을 교점까지 늘여 붙인다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 }, 1);
    s = addEdge(s, { x: 5000, y: 500 }, { x: 5000, y: 4000 }, 1);
    const [a, b] = [s.edges[0]!.id, s.edges[1]!.id];
    const r = cornerEdges(s, a, b);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const segs = segments(r.sketch);
    const e1 = segs.find((x) => x.id === a)!;
    const e2 = segs.find((x) => x.id === b)!;
    const meet = (q: { x: number; y: number }): boolean => Math.abs(q.x - 5000) < 1 && Math.abs(q.y) < 1;
    expect(meet(e1.a) || meet(e1.b)).toBe(true);
    expect(meet(e2.a) || meet(e2.b)).toBe(true);
    const ed1 = r.sketch.edges.find((x) => x.id === a)!;
    const ed2 = r.sketch.edges.find((x) => x.id === b)!;
    expect([ed1.a, ed1.b].some((n) => n === ed2.a || n === ed2.b)).toBe(true);
  });

  it('튀어나온 끝은 교점까지 잘라 낸다', () => {
    // 가로벽이 교점보다 2000 더 튀어나왔고, 세로벽은 500 모자란다
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 6000, y: 0 }, 1);
    s = addEdge(s, { x: 4000, y: 500 }, { x: 4000, y: 3000 }, 1);
    const [a, b] = [s.edges[0]!.id, s.edges[1]!.id];
    const r = cornerEdges(s, a, b);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const len = (id: string): number => {
      const sg = segments(r.sketch).find((x) => x.id === id)!;
      return Math.round(Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y));
    };
    expect(len(a)).toBe(4000);
    expect(len(b)).toBe(3000);
  });

  it('나란한 두 벽은 거절한다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 }, 1);
    s = addEdge(s, { x: 0, y: 3000 }, { x: 4000, y: 3000 }, 1);
    const r = cornerEdges(s, s.edges[0]!.id, s.edges[1]!.id);
    expect('error' in r && r.error).toMatch(/나란한/);
  });

  it('이미 이어진 두 벽은 거절한다', () => {
    const s = rectSketch(6000, 4000);
    const r = cornerEdges(s, s.edges[0]!.id, s.edges[1]!.id);
    expect('error' in r && r.error).toMatch(/이미/);
  });

  it('교점이 너무 멀면 잇지 않는다', () => {
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 }, 1);
    s = addEdge(s, { x: 0, y: 3000 }, { x: 40000, y: 2000 }, 1);
    const r = cornerEdges(s, s.edges[0]!.id, s.edges[1]!.id);
    expect('error' in r && r.error).toMatch(/떨어져/);
  });
});

describe('거울 · 대칭 복사', () => {
  it('좌우로 뒤집으면 개구부도 따라 뒤집힌다', () => {
    let s = rectSketch(8000, 6000);
    // 남쪽 벽(아래) 에 시작점에서 1000 떨어진 문
    const south = segments(s).find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    s = updateEdge(s, south.id, {
      openings: [
        { id: 'd1', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 },
      ],
    });
    const before = segments(s).find((x) => x.id === south.id)!;
    const dir = before.b.x > before.a.x ? 1 : -1;
    const doorMidBefore = before.a.x + dir * 1450;
    const b = edgesBounds(s, s.edges.map((e) => e.id))!;
    const mid = (b.minX + b.maxX) / 2;
    const r = mirrorEdges(s, s.edges.map((e) => e.id), 'X', mid, false);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const after = segments(r.sketch).find((x) => x.id === south.id)!;
    const dir2 = after.b.x > after.a.x ? 1 : -1;
    const doorMidAfter = after.a.x + dir2 * 1450;
    // 문이 축을 기준으로 반대편에 가 있다
    expect(Math.round(doorMidAfter)).toBe(Math.round(2 * mid - doorMidBefore));
  });

  it('대칭 복사는 원본을 그대로 두고 한 벌을 만든다', () => {
    const s = rectSketch(4000, 3000);
    const ids = s.edges.map((e) => e.id);
    const b = edgesBounds(s, ids)!;
    const r = mirrorEdges(s, ids, 'X', b.maxX, true);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.sketch.edges).toHaveLength(8);
    expect(r.edgeIds).toHaveLength(4);
    // 복사본은 원본 오른쪽에 붙는다 (4000 ~ 8000)
    const cb = edgesBounds(r.sketch, r.edgeIds)!;
    expect(Math.round(cb.minX)).toBe(4000);
    expect(Math.round(cb.maxX)).toBe(8000);
    // 원본은 그대로
    const ob = edgesBounds(r.sketch, ids)!;
    expect(Math.round(ob.minX)).toBe(0);
    expect(Math.round(ob.maxX)).toBe(4000);
  });

  it('상하 뒤집기도 같은 방식이다', () => {
    const s = rectSketch(4000, 3000);
    const ids = s.edges.map((e) => e.id);
    const b = edgesBounds(s, ids)!;
    const r = mirrorEdges(s, ids, 'Y', b.maxY, true);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const cb = edgesBounds(r.sketch, r.edgeIds)!;
    expect(Math.round(cb.minY)).toBe(3000);
    expect(Math.round(cb.maxY)).toBe(6000);
  });

  it('뒤집으면 문 열림 방향도 뒤집힌다', () => {
    let s = rectSketch(8000, 6000);
    const south = segments(s).find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    s = updateEdge(s, south.id, {
      openings: [
        { id: 'd1', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 },
        { id: 'w1', kind: 'WINDOW', offset: 3000, width: 1200, sillHeight: 900, height: 1200 },
      ],
    });
    const ids = s.edges.map((e) => e.id);
    const b = edgesBounds(s, ids)!;
    const r = mirrorEdges(s, ids, 'X', (b.minX + b.maxX) / 2, false);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const e = r.sketch.edges.find((x) => x.id === south.id)!;
    // 거울은 좌우를 바꾼다 — 문은 거울에 비친 쪽으로 열려야 한다
    expect(e.openings.find((o) => o.id === 'd1')!.swing).toBe('NEG');
    // 창은 열림 방향이 없다 — 손대지 않는다
    expect(e.openings.find((o) => o.id === 'w1')!.swing).toBeUndefined();
    // 두 번 뒤집으면 제자리
    const r2 = mirrorEdges(r.sketch, ids, 'X', (b.minX + b.maxX) / 2, false);
    if ('error' in r2) throw new Error(r2.error);
    const e2 = r2.sketch.edges.find((x) => x.id === south.id)!;
    expect(e2.openings.find((o) => o.id === 'd1')!.swing).toBe('POS');
  });

  it('대칭 복사는 복사본만 열림 방향을 뒤집는다 (원본은 그대로)', () => {
    let s = rectSketch(8000, 6000);
    const south = segments(s).find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    s = updateEdge(s, south.id, {
      openings: [
        { id: 'd1', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100, swing: 'POS' },
      ],
    });
    const ids = s.edges.map((e) => e.id);
    const b = edgesBounds(s, ids)!;
    const r = mirrorEdges(s, ids, 'X', b.maxX, true);
    if ('error' in r) throw new Error(r.error);
    const orig = r.sketch.edges.find((x) => x.id === south.id)!;
    expect(orig.openings[0]?.swing).toBe('POS');
    const copies = r.sketch.edges.filter((x) => r.edgeIds.includes(x.id));
    const copiedDoor = copies.flatMap((x) => x.openings).find((o) => o.kind === 'DOOR');
    expect(copiedDoor?.swing).toBe('NEG');
  });

  it('90° 돌리기는 문 열림 방향을 건드리지 않는다', () => {
    let s = rectSketch(8000, 6000);
    const south = segments(s).find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    s = updateEdge(s, south.id, {
      openings: [
        { id: 'd1', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100, swing: 'NEG' },
      ],
    });
    const ids = s.edges.map((e) => e.id);
    const r = rotateEdges(s, ids, 1, 4000, 3000);
    if ('error' in r) throw new Error(r.error);
    const e = r.sketch.edges.find((x) => x.id === south.id)!;
    expect(e.openings[0]?.swing).toBe('NEG');
  });

  it('이웃 벽과 끝점을 함께 쓰는 선택은 거절한다 (평면이 조용히 망가지는 것을 막는다)', () => {
    const s = rectSketch(6000, 4000);
    const south = segments(s).find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    const r = mirrorEdges(s, [south.id], 'X', 3000, false);
    expect('error' in r && r.error).toMatch(/끝점을 함께 씁니다/);
    // 거절했으므로 벽 수도 그대로다 (가로지르며 쪼개지지 않았다)
    expect(s.edges).toHaveLength(4);
  });

  it('90° 돌리기도 끝점을 함께 쓰면 거절한다', () => {
    const s = rectSketch(6000, 4000);
    const south = segments(s).find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    const r = rotateEdges(s, [south.id], 1, 3000, 0);
    expect('error' in r && r.error).toMatch(/끝점을 함께 씁니다/);
  });

  it('없는 벽만 주면 거절한다', () => {
    const s = rectSketch(4000, 3000);
    const r = mirrorEdges(s, ['없는벽'], 'X', 0, false);
    expect('error' in r && r.error).toMatch(/없습니다/);
  });
});

describe('90° 돌리기', () => {
  it('반시계로 돌리면 가로세로가 바뀐다', () => {
    const s = rectSketch(6000, 3000);
    const ids = s.edges.map((e) => e.id);
    const b = edgesBounds(s, ids)!;
    const r = rotateEdges(s, ids, 1, (b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const nb = edgesBounds(r.sketch, ids)!;
    expect(Math.round(nb.maxX - nb.minX)).toBe(3000);
    expect(Math.round(nb.maxY - nb.minY)).toBe(6000);
  });

  it('네 번 돌리면 제자리로 온다', () => {
    const s = rectSketch(6000, 3000);
    const ids = s.edges.map((e) => e.id);
    const b = edgesBounds(s, ids)!;
    const c = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    let cur = s;
    for (let i = 0; i < 4; i++) {
      const r = rotateEdges(cur, ids, 1, c.x, c.y);
      expect('error' in r).toBe(false);
      if ('error' in r) return;
      cur = r.sketch;
    }
    const nb = edgesBounds(cur, ids)!;
    expect(Math.round(nb.minX)).toBe(Math.round(b.minX));
    expect(Math.round(nb.maxY)).toBe(Math.round(b.maxY));
  });

  it('개구부는 벽을 따라 같은 자리에 남는다', () => {
    let s = rectSketch(6000, 3000);
    const south = segments(s).find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    s = updateEdge(s, south.id, {
      openings: [
        { id: 'd1', kind: 'DOOR', offset: 1000, width: 900, sillHeight: 0, height: 2100 },
      ],
    });
    const b = edgesBounds(s, s.edges.map((e) => e.id))!;
    const r = rotateEdges(s, s.edges.map((e) => e.id), 1, (b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const e = r.sketch.edges.find((x) => x.id === south.id)!;
    expect(e.openings[0]!.offset).toBe(1000);
  });

  it('없는 벽만 주면 거절한다', () => {
    const s = rectSketch(4000, 3000);
    const r = rotateEdges(s, ['없는벽'], 1, 0, 0);
    expect('error' in r && r.error).toMatch(/없습니다/);
  });
});

describe('맞추기 · 간격 벌리기', () => {
  /**
   * 8000×6000 방 안에 세로 칸막이들 — 제각각 어긋나 있다.
   * 바깥벽에 닿으면 교차 치유로 벽이 쪼개져 id 가 흔들리므로,
   * 기본 틀은 바깥벽에서 떨어뜨려 둔다 (닿는 경우는 따로 본다).
   */
  const withPartitions = (xs: number[]): { s: Sketch; ids: string[] } => {
    let s = rectSketch(8000, 6000);
    const ids: string[] = [];
    for (let i = 0; i < xs.length; i++) {
      // 한 줄로 맞춘 뒤에도 서로 겹치지 않도록 y 를 완전히 떼어 둔다
      const y0 = 500 + i * 1300;
      s = addEdge(s, { x: xs[i]!, y: y0 }, { x: xs[i]!, y: y0 + 1000 });
      ids.push(s.edges[s.edges.length - 1]!.id);
    }
    return { s, ids };
  };
  const xOf = (s: Sketch, id: string): number =>
    Math.round(segments(s).find((x) => x.id === id)!.a.x);

  it('세로벽들을 왼쪽에 맞춘다', () => {
    const { s, ids } = withPartitions([2000, 2130, 1950]);
    const r = alignEdges(s, ids, 'X', 'MIN');
    if ('error' in r) throw new Error(r.error);
    for (const id of ids) expect(xOf(r.sketch, id)).toBe(1950);
    expect(r.moved).toBe(2); // 이미 맞아 있던 한 매는 건드리지 않는다
  });

  it('오른쪽·가운데로도 맞춘다', () => {
    const { s, ids } = withPartitions([2000, 3000]);
    const hi = alignEdges(s, ids, 'X', 'MAX');
    if ('error' in hi) throw new Error(hi.error);
    for (const id of ids) expect(xOf(hi.sketch, id)).toBe(3000);
    const mid = alignEdges(s, ids, 'X', 'CENTER');
    if ('error' in mid) throw new Error(mid.error);
    for (const id of ids) expect(xOf(mid.sketch, id)).toBe(2500);
  });

  it('가로벽들은 위아래로 맞춘다', () => {
    let s = rectSketch(8000, 6000);
    const ids: string[] = [];
    for (const [x0, y] of [[1000, 2000], [4000, 2150]] as [number, number][]) {
      s = addEdge(s, { x: x0, y }, { x: x0 + 2000, y });
      ids.push(s.edges[s.edges.length - 1]!.id);
    }
    const r = alignEdges(s, ids, 'Y', 'MIN');
    if ('error' in r) throw new Error(r.error);
    for (const id of ids) {
      expect(Math.round(segments(r.sketch).find((x) => x.id === id)!.a.y)).toBe(2000);
    }
  });

  it('방향이 어긋난 벽을 주면 왜 안 되는지 알린다', () => {
    const s = rectSketch(8000, 6000);
    const r = alignEdges(s, s.edges.map((e) => e.id), 'X', 'MIN');
    expect('error' in r && r.error).toMatch(/세로로 놓인 벽/);
  });

  it('한 매만 주면 거절한다', () => {
    const { s, ids } = withPartitions([2000]);
    const r = alignEdges(s, ids, 'X', 'MIN');
    expect('error' in r && r.error).toMatch(/둘 이상/);
  });

  it('이미 맞아 있으면 그렇다고 알린다', () => {
    const { s, ids } = withPartitions([2000, 2000]);
    const r = alignEdges(s, ids, 'X', 'MIN');
    expect('error' in r && r.error).toMatch(/이미 한 줄/);
  });

  it('바깥벽에 닿은 칸막이도 맞춘다 (이웃 벽이 따라온다)', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 2000, y: 0 }, { x: 2000, y: 6000 });
    s = addEdge(s, { x: 2130, y: 0 }, { x: 2130, y: 6000 });
    const vert = segments(s).filter(
      (x) => Math.abs(x.a.x - x.b.x) < 1 && Math.abs(x.a.x - 2000) < 200,
    );
    const ids = vert.map((x) => x.id);
    expect(ids.length).toBe(2);
    const r = alignEdges(s, ids, 'X', 'MIN');
    if ('error' in r) throw new Error(r.error);
    for (const id of ids) expect(xOf(r.sketch, id)).toBe(2000);
  });

  it('간격을 고르게 벌린다 — 양 끝은 그대로', () => {
    const { s, ids } = withPartitions([1000, 1200, 5000, 7000]);
    const r = distributeEdges(s, ids, 'X');
    if ('error' in r) throw new Error(r.error);
    const xs = ids.map((id) => xOf(r.sketch, id)).sort((p, q) => p - q);
    expect(xs).toEqual([1000, 3000, 5000, 7000]);
  });

  it('셋보다 적으면 벌릴 것이 없다', () => {
    const { s, ids } = withPartitions([1000, 3000]);
    const r = distributeEdges(s, ids, 'X');
    expect('error' in r && r.error).toMatch(/셋 이상/);
  });
});

describe('중심선 점과 면 점을 섞어 물리지 않는다', () => {
  const TH = 140;
  it('옆에 밀어 붙이면 몸이 겹치지 않고 면끼리 닿는다', () => {
    // 가로벽 둘: y=0 과 y=3000. 아래 벽을 위 벽 쪽으로 2900 밀어 본다.
    let s = rectSketch(4000, 3000);
    s = removeEdge(s, segments(s).find((x) => Math.abs(x.a.x) < 1 && Math.abs(x.b.x) < 1)!.id);
    const segs = segments(s);
    const low = segs.find((x) => Math.abs(x.a.y) < 1 && Math.abs(x.b.y) < 1)!;
    const mv = wallSnapPoints(s, low.id, TH);
    const e = s.edges.find((x) => x.id === low.id)!;
    const anchors = snapAnchors(s, new Set([e.a, e.b]), () => TH);
    const r = snapAlongAxis(mv, anchors, { x: 0, y: 1 }, 2900, 200);
    // 2930 이면 몸이 70 겹친다 (중심선 ↔ 면). 2860 이면 면끼리 맞닿는다.
    expect(Math.round(r.t)).toBe(2860);
  });

  it('두께가 없는 점(절점 끌기)은 어느 쪽에도 물린다', () => {
    const s = rectSketch(4000, 3000);
    const anchors = snapAnchors(s, new Set(), () => TH);
    // 분류가 없는 날 점이므로 면 위 기준점에도 붙는다
    const r = snapTranslation([{ x: 0, y: 0 }], anchors, { x: 0, y: 70 }, 120);
    expect(r.hits.length).toBeGreaterThan(0);
  });
});

describe('고정 (pin)', () => {
  const two = (): Sketch => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 4000, y: 0 });
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 3000 });
    return s;
  };

  it('켜고 끈다', () => {
    const s = two();
    const id = s.edges[0]!.id;
    expect(isPinned(s, id)).toBe(false);
    const on = setPinned(s, [id], true);
    expect(isPinned(on, id)).toBe(true);
    // 끈 뒤에는 필드가 남지 않는다 (저장한 평면이 깔끔하도록)
    const off = setPinned(on, [id], false);
    expect(isPinned(off, id)).toBe(false);
    expect(off.edges[0]!.pinned).toBeUndefined();
    // 다른 벽은 건드리지 않는다
    expect(isPinned(on, s.edges[1]!.id)).toBe(false);
  });

  it('막을 때 몇 매가 걸렸는지 알려 준다', () => {
    const s0 = two();
    const ids = s0.edges.map((e) => e.id);
    expect(pinnedBlock(s0, ids)).toBeNull();
    const one = setPinned(s0, [ids[0]!], true);
    expect(pinnedBlock(one, ids)).toContain(ids[0]!);
    const both = setPinned(s0, ids, true);
    expect(pinnedBlock(both, ids)).toContain('2매');
    // 쓰임말이 들어간다 — "지울 수 없습니다" / "움직일 수 없습니다"
    expect(pinnedBlock(both, ids, '지울')).toContain('지울 수 없습니다');
  });

  it('복사본은 고정을 물려받지 않는다', () => {
    const s0 = setPinned(two(), [two().edges[0]!.id], true);
    const id = s0.edges[0]!.id;
    expect(isPinned(s0, id)).toBe(true);
    const d1 = duplicateEdge(s0, id, 0, 2000);
    expect(isPinned(d1.sketch, d1.edgeId)).toBe(false);
    const d2 = duplicateEdges(s0, [id], 0, 4000);
    expect(d2.edgeIds.every((x) => !isPinned(d2.sketch, x))).toBe(true);
  });

  it('나뉘어도 두 쪽 모두 고정이 남는다 (교차 정리로 나뉠 수 있다)', () => {
    const s0 = setPinned(two(), [two().edges[0]!.id], true);
    const r = splitEdge(s0, s0.edges[0]!.id, 2000);
    if ('error' in r) throw new Error(r.error);
    expect(r.edgeIds.every((x) => isPinned(r.sketch, x))).toBe(true);
  });

  it('고정만 바뀌어도 같은 평면으로 보지 않는다 (되돌리기 한 칸이어야 한다)', () => {
    const s0 = two();
    const s1 = setPinned(s0, [s0.edges[0]!.id], true);
    expect(sameSketch(s0, s1)).toBe(false);
    expect(sameSketch(s1, setPinned(s0, [s0.edges[0]!.id], true))).toBe(true);
  });

  it('속성 입히기는 고정을 옮기지 않는다', () => {
    let s0 = two();
    s0 = updateEdge(s0, s0.edges[0]!.id, { role: 'INTERIOR_BEARING' });
    s0 = setPinned(s0, [s0.edges[0]!.id], true);
    const r = matchEdgeProps(s0, s0.edges[0]!.id, [s0.edges[1]!.id]);
    if ('error' in r) throw new Error(r.error);
    expect(r.sketch.edges[1]!.role).toBe('INTERIOR_BEARING');
    expect(isPinned(r.sketch, s0.edges[1]!.id)).toBe(false);
  });
});
