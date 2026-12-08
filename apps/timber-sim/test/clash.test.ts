/**
 * 부재 간섭 — 어떤 평면을 그려도 두 부재가 같은 자리를 차지하면 안 된다.
 *
 * 이 파일이 지키는 것은 하나다: **지을 수 있는 모형인가.** 접합부 상세가
 * 그럴듯해도 결과 부재가 서로를 파고들면 도면도 물량도 거짓이 된다.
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
import { describeClash, findClashes, memberBox } from '../src/core/framing/clash';
import type { Member } from '../src/core/model/types';

const E = (s: Sketch, ax: number, ay: number, bx: number, by: number): Sketch =>
  addEdge(s, { x: ax, y: ay }, { x: bx, y: by });

function plan(fn: (s: Sketch) => Sketch): Sketch {
  resetSketchSeq(0);
  // 실제 앱은 커밋할 때마다 가로지른 자리를 절점으로 정리한다 — 같은 평면을 쓴다
  return healCrossings(fn(emptySketch())).sketch;
}

const rect = (w: number, h: number): Sketch =>
  plan((s) => {
    s = E(s, 0, 0, w, 0);
    s = E(s, w, 0, w, h);
    s = E(s, w, h, 0, h);
    return E(s, 0, h, 0, 0);
  });

/** 골조 전체(벽·바닥·지붕·2개층)를 켠 설정 — 간섭이 가장 잘 드러난다 */
const FULL = { includeFloor: true, roofKind: 'GABLE' as const, storeyCount: 2 };

function clashesOf(sketch: Sketch, full = true): ReturnType<typeof findClashes> {
  const spec = buildSpec({ ...DEFAULT_SETTINGS, ...(full ? FULL : {}), sketch });
  return runDesign(spec).framing.clashes;
}

const show = (cs: ReturnType<typeof findClashes>): string =>
  cs.slice(0, 5).map(describeClash).join('\n');

describe('부재 간섭 (충돌) 검사기', () => {
  const box = (
    origin: [number, number, number],
    axis: [number, number, number],
    face: [number, number, number],
    length: number,
  ): Member => ({
    id: 'x',
    kind: 'STUD',
    section: '2x4', // b 38 × d 89
    length,
    origin: { x: origin[0], y: origin[1], z: origin[2] },
    axis: { x: axis[0], y: axis[1], z: axis[2] },
    faceNormal: { x: face[0], y: face[1], z: face[2] },
    storey: 0,
  });

  it('맞댄 두 부재는 겹친 것이 아니다', () => {
    // 세로 2×4 둘을 두께(38)만큼 떨어뜨려 나란히 — 면이 딱 닿는다
    const a = box([0, 0, 0], [0, 0, 1], [1, 0, 0], 2400);
    const b = box([38, 0, 0], [0, 0, 1], [1, 0, 0], 2400);
    expect(findClashes([a, b])).toHaveLength(0);
  });

  it('반쯤 파고들면 깊이까지 집어낸다', () => {
    const a = box([0, 0, 0], [0, 0, 1], [1, 0, 0], 2400);
    const b = box([19, 0, 0], [0, 0, 1], [1, 0, 0], 2400);
    const r = findClashes([a, b]);
    expect(r).toHaveLength(1);
    expect(r[0]!.depth).toBeCloseTo(19, 3);
  });

  it('길이방향으로 끝끼리 맞대도 겹친 것이 아니다', () => {
    const a = box([0, 0, 0], [1, 0, 0], [0, 0, 1], 1000);
    const b = box([1000, 0, 0], [1, 0, 0], [0, 0, 1], 1000);
    expect(findClashes([a, b])).toHaveLength(0);
  });

  it('직교해서 가로지르면 잡는다', () => {
    const a = box([0, 0, 0], [1, 0, 0], [0, 0, 1], 1000);
    const b = box([500, -500, 0], [0, 1, 0], [0, 0, 1], 1000);
    expect(findClashes([a, b])).toHaveLength(1);
  });

  it('상자는 origin 을 시작 단면의 중심으로 읽는다', () => {
    const m = box([0, 0, 100], [0, 0, 1], [1, 0, 0], 2000);
    const o = memberBox(m);
    expect(o.c.z).toBeCloseTo(1100, 6);
    expect(o.e).toEqual([1000, 19, 44.5]);
  });
});

describe('어떤 평면을 그려도 부재가 겹치지 않는다', () => {
  it('사각형 — 네 모서리', () => {
    const cs = clashesOf(rect(6000, 4000));
    expect(show(cs)).toBe('');
  });

  it('사각형 — 벽만 (바닥·지붕 없이, 기본 설정)', () => {
    const cs = clashesOf(rect(6000, 4000), false);
    expect(show(cs)).toBe('');
  });

  it('가늘고 긴 사각형', () => {
    const cs = clashesOf(rect(12000, 2400));
    expect(show(cs)).toBe('');
  });

  it('T 교차 — 칸막이 하나', () => {
    const cs = clashesOf(
      plan((s) => {
        s = E(s, 0, 0, 6000, 0);
        s = E(s, 6000, 0, 6000, 4000);
        s = E(s, 6000, 4000, 0, 4000);
        s = E(s, 0, 4000, 0, 0);
        return E(s, 3000, 0, 3000, 4000);
      }),
    );
    expect(show(cs)).toBe('');
  });

  it('ㄴ 자 — 오목 모서리', () => {
    const cs = clashesOf(
      plan((s) => {
        s = E(s, 0, 0, 6000, 0);
        s = E(s, 6000, 0, 6000, 2000);
        s = E(s, 6000, 2000, 3000, 2000);
        s = E(s, 3000, 2000, 3000, 4000);
        s = E(s, 3000, 4000, 0, 4000);
        return E(s, 0, 4000, 0, 0);
      }),
    );
    expect(show(cs)).toBe('');
  });

  it('칸막이 십자 — 가운데 절점에서 네 벽이 만난다', () => {
    const cs = clashesOf(
      plan((s) => {
        s = E(s, 0, 0, 6000, 0);
        s = E(s, 6000, 0, 6000, 6000);
        s = E(s, 6000, 6000, 0, 6000);
        s = E(s, 0, 6000, 0, 0);
        s = E(s, 0, 3000, 3000, 3000);
        s = E(s, 3000, 3000, 6000, 3000);
        s = E(s, 3000, 0, 3000, 3000);
        return E(s, 3000, 3000, 3000, 6000);
      }),
    );
    expect(show(cs)).toBe('');
  });

  it('한 줄로 이어진 벽 둘 (일직선 이음)', () => {
    const cs = clashesOf(
      plan((s) => {
        s = E(s, 0, 0, 3000, 0);
        s = E(s, 3000, 0, 6000, 0);
        s = E(s, 6000, 0, 6000, 4000);
        s = E(s, 6000, 4000, 0, 4000);
        return E(s, 0, 4000, 0, 0);
      }),
    );
    expect(show(cs)).toBe('');
  });

  it('개구부가 있어도', () => {
    const base = rect(6000, 4000);
    const withOpenings: Sketch = {
      ...base,
      edges: base.edges.map((e, i) =>
        i === 0
          ? {
              ...e,
              openings: [
                {
                  id: 'o1',
                  kind: 'WINDOW' as const,
                  offset: 1200,
                  width: 1500,
                  height: 1200,
                  sillHeight: 900,
                },
                {
                  id: 'o2',
                  kind: 'DOOR' as const,
                  offset: 4000,
                  width: 900,
                  height: 2100,
                  sillHeight: 0,
                },
              ],
            }
          : e,
      ),
    };
    expect(show(clashesOf(withOpenings))).toBe('');
  });

  it('외쪽지붕·평지붕에서도', () => {
    for (const roofKind of ['SHED', 'FLAT'] as const) {
      const spec = buildSpec({
        ...DEFAULT_SETTINGS,
        includeFloor: true,
        roofKind,
        sketch: rect(6000, 4000),
      });
      const cs = runDesign(spec).framing.clashes;
      expect(`${roofKind}: ${show(cs)}`).toBe(`${roofKind}: `);
    }
  });

  it('코너 상세를 바꿔도 (다섯 가지 모두)', () => {
    const details = [
      'THREE_STUD',
      'CALIFORNIA',
      'TWO_STUD_CLIP',
      'TWO_STUD_BLOCKING',
      'BUILT_UP_POST',
    ] as const;
    for (const corner of details) {
      const spec = buildSpec({ ...DEFAULT_SETTINGS, ...FULL, corner, sketch: rect(6000, 4000) });
      const cs = runDesign(spec).framing.clashes;
      expect(`${corner}: ${show(cs)}`).toBe(`${corner}: `);
    }
  });

  it('T 교차 상세를 바꿔도 (네 가지 모두)', () => {
    const details = ['LADDER_BLOCKING', 'DOUBLE_STUD', 'NAILER', 'BUILT_UP_POST'] as const;
    const sketch = plan((s) => {
      s = E(s, 0, 0, 6000, 0);
      s = E(s, 6000, 0, 6000, 4000);
      s = E(s, 6000, 4000, 0, 4000);
      s = E(s, 0, 4000, 0, 0);
      return E(s, 3000, 0, 3000, 4000);
    });
    for (const tee of details) {
      const spec = buildSpec({ ...DEFAULT_SETTINGS, ...FULL, tee, sketch });
      const cs = runDesign(spec).framing.clashes;
      expect(`${tee}: ${show(cs)}`).toBe(`${tee}: `);
    }
  });
  it('사재(비직각) 모서리에서도', () => {
    const cs = clashesOf(
      plan((s) => {
        s = E(s, 0, 0, 6000, 0);
        s = E(s, 6000, 0, 7500, 2500);
        s = E(s, 7500, 2500, 1500, 4000);
        return E(s, 1500, 4000, 0, 0);
      }),
    );
    expect(show(cs)).toBe('');
  });

  it('오각형 — 사재 모서리 둘 (박공 모서리)', () => {
    // 이 평면이 `layoutStations` 를 고치게 했다. 사재 벽은 길이가 간격의
    // 배수로 딱 맞지 않아, 마지막 장선을 끝에 **더** 놓으면 바로 앞 장선과
    // 두께 안에서 겹쳤다. 되돌아가지 않게 붙잡아 둔다.
    const cs = clashesOf(
      plan((s) => {
        s = E(s, 0, 0, 5000, 0);
        s = E(s, 5000, 0, 5000, 3000);
        s = E(s, 5000, 3000, 2500, 4500);
        s = E(s, 2500, 4500, 0, 3000);
        return E(s, 0, 3000, 0, 0);
      }),
    );
    expect(show(cs)).toBe('');
  });

  it('아주 작은 방 (2400×2400) 에서도', () => {
    expect(show(clashesOf(rect(2400, 2400)))).toBe('');
  });

  it('물매와 서까래 단면을 바꿔 가며', () => {
    for (const pitch of [0.2, 0.4, 0.5, 0.75, 1.0]) {
      for (const rafterSection of ['2x6', '2x8', '2x10'] as const) {
        const spec = buildSpec({
          ...DEFAULT_SETTINGS,
          ...FULL,
          pitch,
          rafterSection,
          sketch: rect(5400, 3600),
        });
        const f = runDesign(spec).framing;
        const tag = `물매 ${pitch} · ${rafterSection}`;
        // 용마루판이 천장장선 위로 올라갈 만큼 물매가 있어야 지을 수 있다.
        // 못 올라가는 조합은 겹침이 아니라 **까닭을 댄 경고**로 걸러져야 한다.
        const tooFlat = f.warnings.some((w) => w.includes('용마루판 밑면'));
        if (tooFlat) continue;
        expect(`${tag}: ${show(f.clashes)}`).toBe(`${tag}: `);
      }
    }
  });

  it('물매가 너무 완만하면 겹친다고 넘어가지 않고 까닭을 댄다', () => {
    // 2×12 서까래를 물매 0.1 로 눕히면, 용마루판 밑면이 천장장선 윗면보다
    // 낮아진다 — 지을 수 없는 지붕이다. 기하를 억지로 맞추지 않고 까닭을 댄다.
    const spec = buildSpec({
      ...DEFAULT_SETTINGS,
      ...FULL,
      pitch: 0.1,
      rafterSection: '2x12',
      sketch: rect(3000, 2400),
    });
    const f = runDesign(spec).framing;
    const w = f.warnings.find((x) => x.includes('용마루판 밑면'));
    expect(w).toBeTruthy();
    expect(w).toContain('트러스');
    // 경고만 하고 넘어가지 않는다 — 검토에서도 NG 로 잡힌다
    expect(f.clashes.length).toBeGreaterThan(0);
  });

  it('걸 수 없는 칼라타이는 비슷하게 그려 두지 않고 뺀다', () => {
    const spec = buildSpec({
      ...DEFAULT_SETTINGS,
      ...FULL,
      pitch: 0.1,
      rafterSection: '2x10',
      sketch: rect(2800, 2400),
    });
    const f = runDesign(spec).framing;
    expect(f.members.some((m) => m.kind === 'COLLAR_TIE')).toBe(false);
    expect(f.warnings.find((x) => x.includes('칼라타이를 걸 자리가 없다'))).toBeTruthy();
  });

  it('스터드 단면·간격을 바꿔 가며', () => {
    for (const studSection of ['2x4', '2x6', '2x8'] as const) {
      for (const studSpacing of [300, 406, 610]) {
        const spec = buildSpec({
          ...DEFAULT_SETTINGS,
          ...FULL,
          studSection,
          studSpacing,
          sketch: rect(6000, 4000),
        });
        const cs = runDesign(spec).framing.clashes;
        const tag = `${studSection} @${studSpacing}`;
        expect(`${tag}: ${show(cs)}`).toBe(`${tag}: `);
      }
    }
  });

  it('장선 방향·춤을 바꿔 가며', () => {
    for (const joistDirection of ['X', 'Y'] as const) {
      for (const joistSection of ['2x8', '2x10', '2x12'] as const) {
        const spec = buildSpec({
          ...DEFAULT_SETTINGS,
          ...FULL,
          joistDirection,
          joistSection,
          sketch: rect(6000, 4000),
        });
        const cs = runDesign(spec).framing.clashes;
        const tag = `장선 ${joistDirection} ${joistSection}`;
        expect(`${tag}: ${show(cs)}`).toBe(`${tag}: `);
      }
    }
  });
});

describe('모서리에서 관통벽과 맞댐벽이 자리를 나눠 갖는다', () => {
  it('맞대는 쪽 벽은 제 깔도리 밖에 스터드를 세우지 않는다', () => {
    const spec = buildSpec({ ...DEFAULT_SETTINGS, sketch: rect(6000, 4000) });
    const f = runDesign(spec).framing;
    // 벽마다 하부 깔도리가 덮는 구간 안에 모든 수직 부재가 들어와야 한다
    const plates = f.members.filter((m) => m.kind === 'BOTTOM_PLATE');
    expect(plates.length).toBe(4);
    for (const w of spec.storeys[0]!.walls) {
      const plate = plates.find((m) => m.wallId === w.id);
      expect(plate, `${w.id} 깔도리`).toBeTruthy();
      const p = memberBox(plate!);
      const studs = f.members.filter(
        (m) => m.wallId === w.id && Math.abs(m.axis.z) > 0.99,
      );
      expect(studs.length).toBeGreaterThan(0);
      for (const s of studs) {
        const sb = memberBox(s);
        // 스터드 중심이 깔도리 길이방향 구간 안에 있어야 한다
        const d =
          (sb.c.x - p.c.x) * p.u[0]!.x + (sb.c.y - p.c.y) * p.u[0]!.y;
        expect(Math.abs(d), `${w.id} ${s.kind} ${s.id}`).toBeLessThanOrEqual(p.e[0]! + 0.5);
      }
    }
  });
});
