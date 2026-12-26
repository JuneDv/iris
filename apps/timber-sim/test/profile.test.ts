/**
 * 재단 윤곽 — 비스듬한 끝면과 따냄이 형상·물량·도면에 맞게 담기는가.
 *
 * 여기서 지키는 것은 둘이다.
 *   (1) 윤곽 자체가 멀쩡한 도형인가 (닫혀 있고, 꼬이지 않고, 넓이가 있다)
 *   (2) 윤곽이 **부재 안에** 있는가 — 재단은 깎아내는 일이지 키우는 일이 아니다
 */
import { describe, it, expect } from 'vitest';
import { runDesign } from '../src/core/pipeline';
import { buildSpec, DEFAULT_SETTINGS } from '../src/data/settings';
import {
  addEdge,
  emptySketch,
  healCrossings,
  resetSketchSeq,
  type Sketch,
} from '../src/core/sketch/sketch';
import { SECTIONS } from '../src/core/lumber';
import type { Member, Pt2 } from '../src/core/model/types';
import {
  ccw,
  clipPoly,
  cutMember,
  cutAngles,
  extrudeWidth,
  hasNotch,
  memberEdges,
  memberParts,
  memberProfile,
  memberGrossVolume,
  memberVolume,
  polyArea,
  polyBounds,
  rectOutline,
  tidyPoly,
  triangulate,
} from '../src/core/framing/profile';

const E = (s: Sketch, ax: number, ay: number, bx: number, by: number): Sketch =>
  addEdge(s, { x: ax, y: ay }, { x: bx, y: by });

const rect = (w: number, h: number): Sketch => {
  resetSketchSeq(0);
  let s = emptySketch();
  s = E(s, 0, 0, w, 0);
  s = E(s, w, 0, w, h);
  s = E(s, w, h, 0, h);
  s = E(s, 0, h, 0, 0);
  return healCrossings(s).sketch;
};

/** 사재 모서리가 둘 있는 오각형 — 연귀 재단이 생긴다 */
const pentagon = (): Sketch => {
  resetSketchSeq(0);
  let s = emptySketch();
  s = E(s, 0, 0, 5000, 0);
  s = E(s, 5000, 0, 5000, 3000);
  s = E(s, 5000, 3000, 2500, 4500);
  s = E(s, 2500, 4500, 0, 3000);
  s = E(s, 0, 3000, 0, 0);
  return healCrossings(s).sketch;
};

/** 두 선분이 끝점을 빼고 실제로 가로지르는가 */
function crosses(a: Pt2, b: Pt2, c: Pt2, d: Pt2): boolean {
  const o = (p: Pt2, q: Pt2, r: Pt2): number =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const t = 1e-6;
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  return (
    ((d1 > t && d2 < -t) || (d1 < -t && d2 > t)) &&
    ((d3 > t && d4 < -t) || (d3 < -t && d4 > t))
  );
}

function selfIntersects(poly: Pt2[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // 맞닿은 변
      if (crosses(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

describe('2D 윤곽 다루기', () => {
  it('직사각 윤곽은 반시계이고 넓이가 단면 그대로다', () => {
    const p = rectOutline(2000, 184);
    expect(polyArea(p)).toBeCloseTo(2000 * 184, 6);
    expect(polyBounds(p)).toEqual({ x0: 0, x1: 2000, y0: -92, y1: 92 });
  });

  it('반평면으로 자르면 자른 쪽이 없어진다', () => {
    const p = rectOutline(1000, 100);
    // x > 400 을 버린다
    const cut = clipPoly(p, { x: 400, y: 0 }, { x: 1, y: 0 });
    expect(polyBounds(cut).x1).toBeCloseTo(400, 6);
    expect(polyArea(cut)).toBeCloseTo(400 * 100, 6);
  });

  it('비스듬히 자르면 사다리꼴이 된다', () => {
    const p = rectOutline(1000, 100);
    // (900,0) 을 지나는 기울기 −1 인 선으로 x + y > 900 쪽을 버린다.
    // 윗면(y=+50)은 850 에서, 밑면(y=−50)은 950 에서 잘린다.
    const cut = clipPoly(p, { x: 900, y: 0 }, { x: 1, y: 1 });
    expect(cut.length).toBe(4);
    expect(polyBounds(cut).x1).toBeCloseTo(950, 6);
    expect(polyArea(cut)).toBeCloseTo(((950 + 850) / 2) * 100, 6);
  });

  it('모서리만 스치면 꼭짓점이 하나 늘어난다', () => {
    const p = rectOutline(1000, 100);
    // (1000,0) 을 지나는 선은 오른쪽 윗모서리만 삼각형으로 떼어낸다
    const cut = clipPoly(p, { x: 1000, y: 0 }, { x: 1, y: 1 });
    expect(cut.length).toBe(5);
    expect(polyArea(cut)).toBeCloseTo(1000 * 100 - (50 * 50) / 2, 6);
  });

  it('같은 점과 일직선 점을 걷어낸다', () => {
    const p = tidyPoly([
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 1000, y: 0 }, // 일직선
      { x: 1000, y: 100 },
      { x: 1000, y: 100 }, // 같은 점
      { x: 0, y: 100 },
    ]);
    expect(p.length).toBe(4);
  });

  it('삼각분할 넓이 합이 원래 넓이와 같다 (오목 윤곽도)', () => {
    // L 자 — 버드마우스와 같은 모양
    const L = ccw([
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 50 },
      { x: 300, y: 50 },
      { x: 300, y: 200 },
      { x: 0, y: 200 },
    ]);
    const tris = triangulate(L);
    const sum = tris.reduce((s, t) => s + Math.abs(polyArea(t)), 0);
    expect(sum).toBeCloseTo(Math.abs(polyArea(L)), 4);
    expect(tris.length).toBe(L.length - 2);
  });
});

describe('부재에 재단 달기', () => {
  const box = (length: number): Member => ({
    id: 'm',
    kind: 'RAFTER',
    section: '2x8', // b 38 × d 184
    length,
    origin: { x: 0, y: 0, z: 0 },
    axis: { x: 1, y: 0, z: 0 },
    faceNormal: { x: 0, y: 0, z: 1 },
    storey: 0,
  });

  it('아무것도 안 떨어지는 평면으로 자르면 윤곽을 안 단다', () => {
    const m = cutMember(box(1000), [{ q: { x: 5000, y: 0, z: 0 }, n: { x: 1, y: 0, z: 0 } }]);
    expect(m).toBeTruthy();
    expect(m!.profile).toBeUndefined();
  });

  it('축에 직각인 평면으로 자르면 그만큼 짧아진다', () => {
    const m = cutMember(box(1000), [{ q: { x: 600, y: 0, z: 0 }, n: { x: 1, y: 0, z: 0 } }])!;
    expect(polyBounds(m.profile!.outline).x1).toBeCloseTo(600, 6);
    expect(memberVolume(m)).toBeCloseTo(600 * 184 * 38, 3);
  });

  it('압출 방향으로 기운 평면은 담지 못한다 — 조용히 틀리지 않고 null 을 준다', () => {
    // 이 부재의 압출 방향(두께 b)은 세계 z 다. z 성분이 있는 평면은 각기둥으로 못 담는다
    const m = cutMember(box(1000), [{ q: { x: 500, y: 0, z: 0 }, n: { x: 1, y: 0, z: 1 } }]);
    expect(m).toBeNull();
  });

  it('부재가 통째로 없어지면 null 을 준다', () => {
    const m = cutMember(box(1000), [{ q: { x: -10, y: 0, z: 0 }, n: { x: 1, y: 0, z: 0 } }]);
    expect(m).toBeNull();
  });

  it('재단한 부재의 꼭짓점 수가 직육면체보다 많다', () => {
    const m = cutMember(box(1000), [{ q: { x: 600, y: 0, z: 0 }, n: { x: 1, y: 0, z: 0.0 } }])!;
    expect(memberEdges(m).length).toBe(12); // 사다리꼴도 네 변이면 12 선
    expect(memberParts(m).length).toBeGreaterThanOrEqual(1);
  });
});

describe('실제 설계에서 나온 재단', () => {
  const plans: [string, Sketch, Partial<typeof DEFAULT_SETTINGS>][] = [
    ['맞배 물매 0.3', rect(6000, 4000), { roofKind: 'GABLE', pitch: 0.3 }],
    ['맞배 물매 0.7', rect(6000, 4000), { roofKind: 'GABLE', pitch: 0.7 }],
    ['외쪽', rect(6000, 4000), { roofKind: 'SHED', pitch: 0.4 }],
    ['사재 모서리', pentagon(), { roofKind: 'GABLE', pitch: 0.5 }],
  ];

  for (const [name, sketch, extra] of plans) {
    it(`${name} — 윤곽이 멀쩡한 도형이고 부재 안에 든다`, () => {
      const d = runDesign(
        buildSpec({ ...DEFAULT_SETTINGS, includeFloor: true, storeyCount: 2, ...extra, sketch }),
      );
      const cut = d.framing.members.filter((m) => m.profile);
      expect(cut.length).toBeGreaterThan(0);
      for (const m of cut) {
        const poly = tidyPoly(ccw(memberProfile(m).outline));
        const sec = SECTIONS[m.section]!;
        const h = memberProfile(m).extrude === 'B' ? sec.d : sec.b;
        const tag = `${m.id} ${m.kind}`;
        expect(poly.length, tag).toBeGreaterThanOrEqual(3);
        expect(selfIntersects(poly), `${tag} 꼬임`).toBe(false);
        expect(polyArea(poly), `${tag} 넓이`).toBeGreaterThan(0);
        // 재단은 깎아내는 일이다 — 선언한 단면·길이를 넘어설 수 없다
        const b = polyBounds(poly);
        expect(b.x0, `${tag} x0`).toBeGreaterThan(-0.5);
        expect(b.x1, `${tag} x1`).toBeLessThan(m.length + 0.5);
        expect(b.y0, `${tag} y0`).toBeGreaterThan(-h / 2 - 0.5);
        expect(b.y1, `${tag} y1`).toBeLessThan(h / 2 + 0.5);
        // 압출 두께는 단면의 나머지 한 변 그대로다
        expect(extrudeWidth(m), tag).toBeCloseTo(
          memberProfile(m).extrude === 'B' ? sec.b : sec.d,
          6,
        );
        expect(memberVolume(m), `${tag} 체적`).toBeLessThanOrEqual(memberGrossVolume(m) + 1);
      }
    });
  }

  it('서까래는 용마루쪽·처마쪽 모두 물매 각으로 자르고 처마에 따냄이 있다', () => {
    const d = runDesign(
      buildSpec({
        ...DEFAULT_SETTINGS,
        roofKind: 'GABLE',
        pitch: 0.5,
        rafterSection: '2x8',
        sketch: rect(6000, 4000),
      }),
    );
    const rafters = d.framing.members.filter((m) => m.kind === 'RAFTER');
    expect(rafters.length).toBeGreaterThan(0);
    const want = (Math.atan(0.5) * 180) / Math.PI; // 26.57°
    for (const r of rafters) {
      const cs = cutAngles(r);
      expect(cs.length).toBe(2);
      for (const c of cs) {
        expect(c.turn).toBe('MITER');
        expect(c.deg).toBeCloseTo(want, 1);
      }
      expect(hasNotch(r)).toBe(true);
    }
  });

  it('사재 모서리 깔도리는 모서리 각만큼 연귀로 잘린다', () => {
    const d = runDesign(
      buildSpec({ ...DEFAULT_SETTINGS, sketch: pentagon() }),
    );
    const plates = d.framing.members.filter(
      (m) => (m.kind === 'TOP_PLATE' || m.kind === 'BOTTOM_PLATE') && m.profile,
    );
    expect(plates.length).toBeGreaterThan(0);
    // 오각형의 사재 모서리 내각은 121.0° 와 118.1° — 직각에서 벗어난 만큼이 연귀각이다
    const degs = new Set(plates.flatMap((m) => cutAngles(m)).map((c) => Math.round(c.deg)));
    expect([...degs].every((x) => x > 20 && x < 35)).toBe(true);
    for (const m of plates) expect(hasNotch(m)).toBe(false);
  });

  it('재단이 없는 평면에서는 윤곽을 안 단다 — 직육면체가 더 싸다', () => {
    const d = runDesign(buildSpec({ ...DEFAULT_SETTINGS, sketch: rect(6000, 4000) }));
    expect(d.framing.members.every((m) => !m.profile)).toBe(true);
  });
});
