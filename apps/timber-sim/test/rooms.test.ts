import { describe, it, expect } from 'vitest';
import {
  addEdge,
  emptySketch,
  rectSketch,
  resetSketchSeq,
  updateEdge,
} from '../src/core/sketch/sketch';
import { detectRooms, pointInPolygon, roomAt, roomSummary } from '../src/core/sketch/rooms';

describe('공간 추출', () => {
  it('닫힌 사각형 하나는 방 하나다', () => {
    const rooms = detectRooms(rectSketch(8000, 6000));
    expect(rooms).toHaveLength(1);
  });

  it('면적은 벽 중심선이 아니라 안목으로 잰다', () => {
    // 외벽 2x6 = 두께 140, 양쪽에서 70씩 들어간다
    const rooms = detectRooms(rectSketch(8000, 6000));
    const r = rooms[0]!;
    const expected = ((8000 - 140) / 1000) * ((6000 - 140) / 1000);
    expect(r.area).toBeCloseTo(expected, 3);
    // 중심선으로 쟀다면 48.0 이 나왔을 것이다
    expect(r.area).toBeLessThan(48);
  });

  it('내부벽으로 나누면 방이 둘이 된다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const rooms = detectRooms(s);
    expect(rooms).toHaveLength(2);
    const sum = roomSummary(rooms);
    expect(sum.count).toBe(2);
    // 두 방 합이 전체보다 작다 (가운데 벽이 자리를 차지한다)
    expect(sum.totalArea).toBeLessThan(((8000 - 140) / 1000) * ((6000 - 140) / 1000));
  });

  it('내부 칸막이는 더 얇아 방이 조금 더 넓다', () => {
    let thin = rectSketch(8000, 6000);
    thin = addEdge(thin, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const thinRooms = detectRooms(thin);

    let thick = rectSketch(8000, 6000);
    thick = addEdge(thick, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const innerId = thick.edges[thick.edges.length - 1]!.id;
    thick = updateEdge(thick, innerId, { studSection: '2x8' });
    const thickRooms = detectRooms(thick);

    expect(roomSummary(thinRooms).totalArea).toBeGreaterThan(
      roomSummary(thickRooms).totalArea,
    );
  });

  it('ㄱ자 평면도 방 하나로 잡는다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    const pts: [number, number][] = [
      [0, 0], [8000, 0], [8000, 3000], [4000, 3000], [4000, 6000], [0, 6000],
    ];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      s = addEdge(s, { x: a[0], y: a[1] }, { x: b[0], y: b[1] });
    }
    const rooms = detectRooms(s);
    expect(rooms).toHaveLength(1);
    // ㄱ자: 8×3 + 4×3 = 36 m² 보다 조금 작아야 한다
    expect(rooms[0]!.area).toBeLessThan(36);
    expect(rooms[0]!.area).toBeGreaterThan(32);
  });

  it('닫히지 않은 선만 있으면 방이 없다', () => {
    resetSketchSeq(0);
    let s = emptySketch();
    s = addEdge(s, { x: 0, y: 0 }, { x: 5000, y: 0 });
    s = addEdge(s, { x: 5000, y: 0 }, { x: 5000, y: 4000 });
    expect(detectRooms(s)).toHaveLength(0);
  });

  it('방 id 는 벽을 옮겨도 유지된다', () => {
    const s = rectSketch(8000, 6000);
    const before = detectRooms(s)[0]!.id;
    const moved = {
      ...s,
      nodes: s.nodes.map((n) => (n.y === 6000 ? { ...n, y: 7000 } : n)),
    };
    const after = detectRooms(moved);
    expect(after[0]!.id).toBe(before);
    expect(after[0]!.area).toBeGreaterThan(detectRooms(s)[0]!.area);
  });

  it('사용자가 붙인 이름을 들고 온다', () => {
    const s = rectSketch(8000, 6000);
    const id = detectRooms(s)[0]!.id;
    const named = { ...s, roomNames: { [id]: '거실' } };
    expect(detectRooms(named)[0]!.name).toBe('거실');
  });

  it('클릭한 점이 어느 방인지 찾는다', () => {
    let s = rectSketch(8000, 6000);
    s = addEdge(s, { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    const rooms = detectRooms(s);
    const left = roomAt(rooms, { x: 2000, y: 3000 });
    const right = roomAt(rooms, { x: 6000, y: 3000 });
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect(left!.id).not.toBe(right!.id);
    expect(roomAt(rooms, { x: -5000, y: 3000 })).toBeNull();
  });

  it('다각형 내부 판정', () => {
    const sq = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
    ];
    expect(pointInPolygon({ x: 5, y: 5 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, sq)).toBe(false);
  });
});
