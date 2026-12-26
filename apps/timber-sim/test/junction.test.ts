import { describe, it, expect } from 'vitest';
import { detectJunctions } from '../src/core/model/plan';
import { planJunctions } from '../src/core/framing/junction';
import { IdGen, type FramingContext } from '../src/core/framing/common';
import { JUNCTION } from '../src/core/kds/code-data';
import type { JunctionPreferences, WallSpec } from '../src/core/model/types';
import { wall, SHEATHING } from './helpers';
import { runDesign } from '../src/core/pipeline';
import { buildSpec, DEFAULT_SETTINGS } from '../src/data/settings';
import { SECTIONS } from '../src/core/lumber';

const ctx = (): FramingContext => ({
  storey: 0,
  zBase: 0,
  wallHeight: 2440,
  material: { species: 'SPF', grade: 'No2' },
  ids: new IdGen(),
});

const prefs = (over: Partial<JunctionPreferences> = {}): JunctionPreferences => ({
  corner: JUNCTION.defaultCornerDetail.value,
  tee: JUNCTION.defaultTeeDetail.value,
  ...over,
});

function plan(walls: WallSpec[], p = prefs()) {
  const junctions = detectJunctions(walls, 0);
  const res = planJunctions({ walls, junctions, prefs: p, ctx: ctx() });
  return { junctions, ...res };
}

describe('코너 상세', () => {
  const corner = (): WallSpec[] => [
    wall('A', 0, 0, 6000, 0),
    wall('B', 6000, 0, 6000, 4000),
  ];

  it('캘리포니아 코너는 2×4 못받이를 1본 세운다', () => {
    const r = plan(corner(), prefs({ corner: 'CALIFORNIA' }));
    const posts = r.members.filter((m) => m.kind === 'CORNER_POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.section).toBe('2x4');
  });

  it('3-스터드 코너는 벽 단면과 같은 스터드를 세워 총 3본이 된다', () => {
    const r = plan(corner(), prefs({ corner: 'THREE_STUD' }));
    const posts = r.members.filter((m) => m.kind === 'CORNER_POST');
    const ends = r.members.filter((m) => m.kind === 'END_STUD');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.section).toBe('2x6');
    expect(posts.length + ends.length).toBe(3);
  });

  it('2-스터드 + 클립은 못받이 부재 없이 경고를 남긴다', () => {
    const r = plan(corner(), prefs({ corner: 'TWO_STUD_CLIP' }));
    expect(r.members.filter((m) => m.kind === 'CORNER_POST')).toHaveLength(0);
    expect(r.warnings.some((w) => w.includes('클립'))).toBe(true);
  });

  it('이중 상부 깔도리를 코너에서 서로 겹쳐 물린다', () => {
    const r = plan(corner());
    const a = r.endAdjust.get('A')!.end;
    const b = r.endAdjust.get('B')!.start;
    // 아래겹과 위겹의 관통/맞댐이 서로 반대여야 겹침이 생긴다
    expect(Math.sign(a.top[0]!)).toBe(-Math.sign(a.top[1]!));
    expect(Math.sign(b.top[0]!)).toBe(-Math.sign(b.top[1]!));
    expect(Math.sign(a.top[0]!)).toBe(-Math.sign(b.top[0]!));
  });

  it('전단벽 단부는 스터드를 기준 최소 겹수만큼 세운다', () => {
    const w = corner().map((x) => ({ ...x, isShearWall: true, sheathing: SHEATHING }));
    const r = plan(w);
    const endsA = r.members.filter((m) => m.kind === 'END_STUD' && m.wallId === 'A');
    expect(endsA.length).toBe(JUNCTION.minEndStudPlies.value);
  });

  it('비직각 코너는 경고를 남긴다', () => {
    const r = plan([wall('A', 0, 0, 3000, 0), wall('B', 3000, 0, 5000, 2000)]);
    expect(r.warnings.some((w) => w.includes('직각이 아니다'))).toBe(true);
  });
});

describe('T 교차 상세', () => {
  const tee = (): WallSpec[] => [
    wall('T', 0, 0, 8000, 0),
    wall('S', 4000, 0, 4000, 4000),
  ];

  it('이중 스터드 상세는 관통벽에 스터드 2본을 추가한다', () => {
    const r = plan(tee(), prefs({ tee: 'DOUBLE_STUD' }));
    const added = r.members.filter((m) => m.kind === 'STUD' && m.wallId === 'T');
    expect(added).toHaveLength(2);
    expect(r.ladderRequests).toHaveLength(0);
  });

  it('래더 블로킹 상세는 관통벽에 스터드를 추가하지 않고 블록을 요청한다', () => {
    const r = plan(tee(), prefs({ tee: 'LADDER_BLOCKING' }));
    expect(r.members.filter((m) => m.kind === 'STUD' && m.wallId === 'T')).toHaveLength(0);
    expect(r.ladderRequests).toHaveLength(1);
    expect(r.ladderRequests[0]!.throughWallId).toBe('T');
  });

  it('가지벽 깔도리는 관통벽 두께의 절반만큼 짧아진다', () => {
    const r = plan(tee());
    const a = r.endAdjust.get('S')!.start;
    expect(a.bottom).toBeLessThan(0);
    expect(a.bottom).toBeCloseTo(-140 / 2, 3);
  });
});

describe('분할된 벽의 다중 교차', () => {
  // 모듈러 분할로 관통벽이 두 조각이 되면 단부 3개가 한 점에 모인다
  const split = (): WallSpec[] => [
    wall('T_1', 0, 0, 4000, 0),
    wall('T_2', 4000, 0, 8000, 0),
    wall('S', 4000, 0, 4000, 4000),
  ];

  it('일직선 벽 쌍을 복원해 T 교차 상세로 확정한다', () => {
    const r = plan(split());
    expect(r.junctions.filter((j) => j.kind === 'MULTI')).toHaveLength(1);
    const j = r.junctions.find((x) => x.kind === 'MULTI')!;
    expect(j.detail).toBe('DOUBLE_STUD');
    expect(r.warnings.some((w) => w.includes('수동으로 확정'))).toBe(false);
  });

  it('관통선 상부 깔도리를 엇갈려 잇는다', () => {
    const r = plan(split());
    const a = r.endAdjust.get('T_1')!.end;
    const b = r.endAdjust.get('T_2')!.start;
    expect(a.top[0]).toBe(0);
    expect(b.top[0]).toBe(0);
    expect(a.top[1]).toBeGreaterThan(0);
    expect(b.top[1]).toBeLessThan(0);
  });

  it('가지벽은 관통선에 맞대고 단부 스터드를 세운다', () => {
    const r = plan(split());
    expect(r.endAdjust.get('S')!.start.bottom).toBeCloseTo(-70, 3);
    expect(r.members.filter((m) => m.kind === 'END_STUD' && m.wallId === 'S').length).toBe(1);
  });

  it('일직선 쌍이 없는 다중 교차는 수동 검토 경고를 남긴다', () => {
    const r = plan([
      wall('A', 0, 0, 3000, 0),
      wall('B', 3000, 0, 3000, 3000),
      wall('C', 3000, 0, 5000, 2000),
    ]);
    expect(r.warnings.some((w) => w.includes('수동으로 확정'))).toBe(true);
  });
});

describe('표준상세에서 가져온 접합부 공법', () => {
  const build = (p: Partial<typeof DEFAULT_SETTINGS>) =>
    runDesign(buildSpec({ ...structuredClone(DEFAULT_SETTINGS), ...p }));

  it('2-스터드 + 블록킹은 세 번째 스터드 대신 블록을 넣는다 (D830.08 ③)', () => {
    const base = build({ corner: 'CALIFORNIA' });
    const blk = build({ corner: 'TWO_STUD_BLOCKING' });
    // 코너 접합부에 붙은 포스트만 센다 (T 교차 백커도 CORNER_POST 로 들어간다)
    const posts = (d: typeof base) =>
      d.framing.members.filter(
        (m) =>
          m.kind === 'CORNER_POST' &&
          d.framing.junctions.some((j) => j.id === m.junctionId && j.kind === 'CORNER'),
      ).length;
    const blocks = (d: typeof base) =>
      d.framing.members.filter((m) => m.kind === 'LADDER_BLOCK').length;
    expect(posts(base)).toBeGreaterThan(0);
    expect(posts(blk)).toBe(0);
    expect(blocks(blk)).toBeGreaterThan(blocks(base));
    // 클립 상세와 달리 못받이가 있으므로 경고가 없다
    expect(blk.framing.warnings).toHaveLength(0);
  });

  it('2-스터드 + 클립만 못받이 경고를 낸다', () => {
    expect(build({ corner: 'TWO_STUD_CLIP' }).framing.warnings.length).toBeGreaterThan(0);
  });

  it('네일러 T 교차는 받침재 1본으로 끝낸다 (D712 · D731)', () => {
    const dbl = build({ tee: 'DOUBLE_STUD' });
    const nail = build({ tee: 'NAILER' });
    const atTee = (d: typeof dbl) =>
      d.framing.members.filter(
        (m) => m.junctionId && d.framing.junctions.some((j) => j.id === m.junctionId && j.kind === 'TEE'),
      );
    // 이중 스터드는 교차마다 2본, 네일러는 1본
    expect(atTee(nail).length).toBeLessThan(atTee(dbl).length);
    expect(nail.framing.members.some((m) => (m.note ?? '').includes('네일러'))).toBe(true);
    expect(nail.framing.warnings).toHaveLength(0);
  });

  it('네일러는 넓은 면이 관통벽을 따라 눕는다', () => {
    const d = build({ tee: 'NAILER' });
    const n = d.framing.members.find((m) => (m.note ?? '').includes('네일러'))!;
    const j = d.framing.junctions.find((x) => x.id === n.junctionId)!;
    const through = d.spec.storeys[0]!.walls.find((w) =>
      j.members.some((jm) => jm.wallId === w.id && jm.at === 'MID'),
    )!;
    const dir = {
      x: through.end.x - through.start.x,
      y: through.end.y - through.start.y,
    };
    const L = Math.hypot(dir.x, dir.y);
    // faceNormal(두께 b 방향)이 벽 방향과 직교해야 넓은 면이 벽을 따라 눕는다
    const along = Math.abs((n.faceNormal.x * dir.x + n.faceNormal.y * dir.y) / L);
    expect(along).toBeLessThan(0.01);
  });
});

describe('못받이(백커)가 제 자리에 제 크기로 들어가는가', () => {
  const build = (p: Partial<typeof DEFAULT_SETTINGS>) =>
    runDesign(buildSpec({ ...structuredClone(DEFAULT_SETTINGS), ...p }));

  /** 부재가 벽 중심선에서 실내쪽으로 치우쳤는가 */
  const towardsInside = (d: ReturnType<typeof build>, kinds: string[]): boolean[] => {
    const walls = d.spec.storeys[0]!.walls;
    const pts = walls.flatMap((w) => [w.start, w.end]);
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    return d.framing.members
      .filter((m) => m.junctionId && kinds.includes(m.kind))
      .map((m) => {
        const w = walls.find((x) => x.id === m.wallId)!;
        const dx = w.end.x - w.start.x;
        const dy = w.end.y - w.start.y;
        const L = Math.hypot(dx, dy);
        const n = { x: -dy / L, y: dx / L };
        const off = (m.origin.x - w.start.x) * n.x + (m.origin.y - w.start.y) * n.y;
        const mid = { x: (w.start.x + w.end.x) / 2, y: (w.start.y + w.end.y) / 2 };
        const inward = (cx - mid.x) * n.x + (cy - mid.y) * n.y;
        return off * inward > 0;
      });
  };

  it('캘리포니아 코너 못받이는 실내쪽 면에 붙는다', () => {
    const r = towardsInside(build({ corner: 'CALIFORNIA', tee: 'DOUBLE_STUD' }), ['CORNER_POST']);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every(Boolean)).toBe(true);
  });

  it('T 교차 백커도 가지벽이 뻗는 쪽(실내)에 붙는다', () => {
    const d = build({ corner: 'TWO_STUD_CLIP', tee: 'NAILER' });
    const r = towardsInside(d, ['CORNER_POST']);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every(Boolean)).toBe(true);
  });

  it('래더 블록도 실내쪽 면에 붙는다', () => {
    const r = towardsInside(build({ corner: 'TWO_STUD_BLOCKING', tee: 'LADDER_BLOCKING' }), [
      'LADDER_BLOCK',
    ]);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every(Boolean)).toBe(true);
  });

  it('백커는 가지벽보다 넓어 양쪽에 걸침이 남는다', () => {
    for (const interiorStudSection of ['2x4', '2x6'] as const) {
      const d = build({ tee: 'NAILER', interiorStudSection });
      const backer = d.framing.members.find((m) => (m.note ?? '').includes('백커'));
      expect(backer, `${interiorStudSection} 에서 백커가 나와야 한다`).toBeTruthy();
      const stem = SECTIONS[interiorStudSection]!.d;
      const face = SECTIONS[backer!.section]!.d;
      // 양쪽에 19mm 이상씩 걸쳐야 마감재가 물린다
      expect(face - stem).toBeGreaterThanOrEqual(38);
    }
  });
});

describe('사내 모듈러 표준 — 3겹 조립 기둥', () => {
  const build = (p: Partial<typeof DEFAULT_SETTINGS>) =>
    runDesign(buildSpec({ ...structuredClone(DEFAULT_SETTINGS), ...p }));

  it('코너와 교차부 모두 같은 조립 기둥 하나로 끝난다', () => {
    const d = build({ corner: 'BUILT_UP_POST', tee: 'BUILT_UP_POST' });
    const posts = d.framing.members.filter((m) => (m.note ?? '').includes('겹 조립 기둥'));
    // 코너 4 + T 교차 2
    expect(posts.length).toBe(d.framing.junctions.filter((j) => j.kind === 'CORNER' || j.kind === 'TEE').length);
    // 블록은 하나도 없다
    expect(d.framing.members.filter((m) => m.kind === 'LADDER_BLOCK')).toHaveLength(0);
  });

  it('조립 기둥 폭 = 스터드 두께 × 겹 수', () => {
    const d = build({ corner: 'BUILT_UP_POST', tee: 'BUILT_UP_POST' });
    const plies = JUNCTION.builtUpPostPlies.value;
    const note = d.framing.members.find((m) => (m.note ?? '').includes('겹 조립 기둥'))!.note!;
    expect(note).toContain(`× ${plies} = ${38 * plies}mm`);
  });

  it('걸침이 모자라면 조용히 넘어가지 않고 경고한다', () => {
    // 2×4 내벽(89)이 2×6 외벽(140)에 붙으면 114 기둥으로는 한쪽 13mm 뿐
    const d = build({ tee: 'BUILT_UP_POST' });
    expect(d.framing.warnings.some((w) => w.includes('걸침'))).toBe(true);
  });

  it('기본 T 교차는 백커다 — 가로 블록을 깔지 않는다', () => {
    const d = runDesign(buildSpec(DEFAULT_SETTINGS));
    expect(d.framing.members.filter((m) => m.kind === 'LADDER_BLOCK')).toHaveLength(0);
    expect(d.framing.members.some((m) => (m.note ?? '').includes('백커'))).toBe(true);
  });
});
