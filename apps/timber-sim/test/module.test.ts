import { describe, it, expect } from 'vitest';
import {
  faceAdjacency,
  footprint,
  makeModule,
  moduleToWalls,
  overlaps,
  resetModuleSeq,
  snapLength,
  widthPresets,
  type ModuleBox,
} from '../src/core/modular/module';
import { buildSpec, DEFAULT_SETTINGS, type Settings } from '../src/data/settings';
import { runDesign } from '../src/core/pipeline';
import { SHEATHING } from './helpers';

const W = 3000;

function twoModules(): ModuleBox[] {
  resetModuleSeq(0);
  return [
    makeModule({ storey: 0, x: 0, y: 0, width: W, length: 7200, widthAxis: 'X' }),
    makeModule({ storey: 0, x: W, y: 0, width: W, length: 7200, widthAxis: 'X' }),
  ];
}

const wallOpts = {
  sheathing: SHEATHING,
  shearOnSharedFaces: true,
};

describe('모듈 박스', () => {
  it('폭은 프리셋 고정값에서 고른다', () => {
    const presets = widthPresets();
    expect(presets.length).toBeGreaterThanOrEqual(4);
    expect(presets.map((p) => p.value)).toContain(2400);
    // 2.5m 초과는 운행허가 필요로 표시된다
    expect(presets.find((p) => p.value === 2400)!.permitRequired).toBe(false);
    expect(presets.find((p) => p.value === 3000)!.permitRequired).toBe(true);
  });

  it('길이는 스터드 간격 배수로 스냅된다', () => {
    expect(snapLength(7000, 406)).toBe(406 * 17); // 6902
    expect(snapLength(100, 406)).toBeGreaterThanOrEqual(2400); // 최소 길이 보장
  });

  it('폭 방향을 돌리면 외곽이 바뀐다', () => {
    const m = makeModule({ storey: 0, x: 0, y: 0, width: 3000, length: 7200, widthAxis: 'X' });
    expect(footprint(m)).toEqual({ x0: 0, y0: 0, x1: 3000, y1: 7200 });
    const r = { ...m, widthAxis: 'Y' as const };
    expect(footprint(r)).toEqual({ x0: 0, y0: 0, x1: 7200, y1: 3000 });
  });

  it('맞닿은 모듈은 겹침이 아니다', () => {
    const [a, b] = twoModules() as [ModuleBox, ModuleBox];
    expect(overlaps(a, b)).toBe(false);
    expect(overlaps(a, { ...b, x: W - 500 })).toBe(true);
  });
});

describe('모듈 → 벽', () => {
  it('모듈 하나가 벽 4매를 만든다', () => {
    const mods = twoModules();
    const walls = moduleToWalls(mods[0]!, mods, wallOpts);
    expect(walls).toHaveLength(4);
    expect(walls.every((w) => w.unitId === mods[0]!.id)).toBe(true);
  });

  it('벽 중심선은 운송 외곽에서 벽두께 절반만큼 안쪽이다', () => {
    const mods = twoModules();
    const walls = moduleToWalls(mods[0]!, mods, wallOpts);
    const xs = walls.flatMap((w) => [w.start.x, w.end.x]);
    expect(Math.min(...xs)).toBeCloseTo(70, 3); // 2x6 두께 140 의 절반
    expect(Math.max(...xs)).toBeCloseTo(W - 70, 3);
  });

  it('맞붙인 두 모듈은 경계에 벽을 하나씩, 총 두 겹을 만든다', () => {
    const mods = twoModules();
    const all = mods.flatMap((m) => moduleToWalls(m, mods, wallOpts));
    // 경계 x=3000 양쪽에 각 모듈의 벽이 하나씩
    const left = all.filter((w) => Math.abs(w.start.x - (W - 70)) < 1 && Math.abs(w.end.x - (W - 70)) < 1);
    const right = all.filter((w) => Math.abs(w.start.x - (W + 70)) < 1 && Math.abs(w.end.x - (W + 70)) < 1);
    expect(left).toHaveLength(1);
    expect(right).toHaveLength(1);
    expect(left[0]!.unitId).not.toBe(right[0]!.unitId);
  });

  it('맞닿은 면은 내부 내력벽, 바깥 면은 외벽으로 구분한다', () => {
    const mods = twoModules();
    const adj = faceAdjacency(mods[0]!, mods);
    expect(adj.L1).toBe(true); // 동쪽 길이면이 모듈 2와 맞닿음
    expect(adj.L2).toBe(false);
    const walls = moduleToWalls(mods[0]!, mods, wallOpts);
    const shared = walls.find((w) => w.role === 'INTERIOR_BEARING');
    expect(shared).toBeDefined();
    expect(walls.filter((w) => w.role === 'EXTERIOR_BEARING')).toHaveLength(3);
  });

  it('개구부는 면 기준 상대위치로 배치된다', () => {
    const mods = twoModules();
    const walls = moduleToWalls(mods[0]!, mods, wallOpts);
    const withOpenings = walls.filter((w) => w.openings.length > 0);
    expect(withOpenings.length).toBeGreaterThan(0);
    for (const w of walls) {
      const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
      for (const o of w.openings) {
        expect(o.offset).toBeGreaterThanOrEqual(0);
        expect(o.offset + o.width).toBeLessThanOrEqual(L);
      }
    }
  });
});

describe('모듈 조립 모드 전체 파이프라인', () => {
  const settings = (over: Partial<Settings> = {}): Settings => ({
    ...DEFAULT_SETTINGS,
    designMode: 'MODULE',
    modules: twoModules(),
    ...over,
  });

  it('모듈에서 건물이 생성된다', () => {
    const d = runDesign(buildSpec(settings()));
    expect(d.framing.members.length).toBeGreaterThan(200);
    expect(d.framing.planIssues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('유닛이 모듈 개수만큼 생긴다', () => {
    const d = runDesign(buildSpec(settings()));
    expect(d.modular!.units).toHaveLength(2);
    expect(d.modular!.boundaries).toHaveLength(1);
  });

  it('운송 검토는 선언한 폭·길이를 쓴다', () => {
    const d = runDesign(buildSpec(settings()));
    for (const t of d.modular!.transport) {
      expect(t.widthMm).toBe(W);
      expect(t.lengthMm).toBe(7200);
    }
  });

  it('폭 프리셋을 올리면 운송 폭 한계를 넘어 부적합이 된다', () => {
    const mods = twoModules().map((m) => ({ ...m, width: 3500 }));
    mods[1]!.x = 3500;
    const d = runDesign(buildSpec(settings({ modules: mods, maxTransportWidth: 3000 })));
    const ng = d.review.checks.filter(
      (c) => c.id.startsWith('modular.transport.') && c.status === 'NG',
    );
    expect(ng).toHaveLength(2);
  });

  it('길이를 늘리면 운송 길이 한계를 넘어 부적합이 된다', () => {
    const mods = twoModules().map((m) => ({ ...m, length: 13000 }));
    const d = runDesign(buildSpec(settings({ modules: mods, maxTransportLength: 12000 })));
    const ng = d.review.checks.filter(
      (c) => c.id.startsWith('modular.transport.') && c.status === 'NG',
    );
    expect(ng.length).toBeGreaterThan(0);
    expect(ng[0]!.message).toContain('길이');
  });

  it('바닥 골조를 모듈별로 따로 짠다', () => {
    const d = runDesign(buildSpec(settings()));
    const joists = d.framing.members.filter((m) => m.kind === 'JOIST');
    const unitIds = new Set(joists.map((m) => m.unitId));
    expect(unitIds.size).toBe(2);
    expect(unitIds.has(undefined)).toBe(false);
  });

  it('2층으로 적층하면 유닛이 4개가 된다', () => {
    const d = runDesign(buildSpec(settings({ storeyCount: 2 })));
    expect(d.modular!.units).toHaveLength(4);
    expect(d.spec.storeys).toHaveLength(2);
  });

  it('평면 모드에서는 모듈 유닛이 생기지 않는다', () => {
    const d = runDesign(buildSpec({ ...DEFAULT_SETTINGS, designMode: 'PLAN' }));
    expect(d.modular).toBeUndefined();
  });
});

describe('모듈 연결성', () => {
  const base = (): Settings => ({
    ...DEFAULT_SETTINGS,
    designMode: 'MODULE',
    modules: twoModules(),
  });

  it('맞붙은 모듈은 하나로 이어진 것으로 본다', () => {
    const d = runDesign(buildSpec(base()));
    const c = d.review.checks.find((x) => x.id === 'modular.connectivity.0');
    expect(c?.status).toBe('OK');
  });

  it('떨어뜨리면 별개 덩어리로 잡아 부적합 처리한다', () => {
    const mods = twoModules();
    mods[1]!.x = 9000; // 멀리 떨어뜨림
    const d = runDesign(buildSpec({ ...base(), modules: mods }));
    const c = d.review.checks.find((x) => x.id === 'modular.connectivity.0');
    expect(c?.status).toBe('NG');
    expect(c?.message).toContain('떨어진 덩어리');
    expect(d.modular!.boundaries).toHaveLength(0);
  });
});

describe('모듈별 골조 규격', () => {
  const base = (mods: ModuleBox[]): Settings => ({
    ...DEFAULT_SETTINGS,
    designMode: 'MODULE',
    modules: mods,
  });

  it('모듈마다 스터드 단면을 다르게 쓸 수 있다', () => {
    const mods = twoModules();
    mods[0]!.framing = { ...mods[0]!.framing, studSection: '2x4' };
    mods[1]!.framing = { ...mods[1]!.framing, studSection: '2x6' };
    const d = runDesign(buildSpec(base(mods)));
    const studs = d.framing.members.filter((m) => m.kind === 'STUD');
    const byUnit = new Map<string, Set<string>>();
    for (const m of studs) {
      const k = m.unitId ?? '-';
      byUnit.set(k, (byUnit.get(k) ?? new Set()).add(m.section));
    }
    expect([...byUnit.get(`${mods[0]!.id}_1F`)!]).toEqual(['2x4']);
    expect([...byUnit.get(`${mods[1]!.id}_1F`)!]).toEqual(['2x6']);
  });

  it('모듈마다 장선 단면을 다르게 쓸 수 있다', () => {
    const mods = twoModules();
    mods[0]!.framing = { ...mods[0]!.framing, joistSection: '2x8' };
    mods[1]!.framing = { ...mods[1]!.framing, joistSection: '2x12' };
    const d = runDesign(buildSpec(base(mods)));
    const sec = (u: string) =>
      new Set(
        d.framing.members
          .filter((m) => m.kind === 'JOIST' && m.unitId === u)
          .map((m) => m.section),
      );
    expect([...sec(`${mods[0]!.id}_1F`)]).toEqual(['2x8']);
    expect([...sec(`${mods[1]!.id}_1F`)]).toEqual(['2x12']);
  });

  it('모듈마다 지붕을 따로 올리고 서까래 단면도 따로 쓴다', () => {
    const mods = twoModules();
    mods[0]!.framing.roof = { ...mods[0]!.framing.roof, rafterSection: '2x6' };
    mods[1]!.framing.roof = { ...mods[1]!.framing.roof, rafterSection: '2x10' };
    const d = runDesign(buildSpec(base(mods)));
    const raf = d.framing.members.filter((m) => m.kind === 'RAFTER');
    expect(raf.length).toBeGreaterThan(0);
    // 모든 서까래가 어느 모듈 것인지 표시된다
    expect(raf.every((m) => !!m.unitId)).toBe(true);
    const sec = (u: string) =>
      new Set(raf.filter((m) => m.unitId === u).map((m) => m.section));
    expect([...sec(`${mods[0]!.id}_1F`)]).toEqual(['2x6']);
    expect([...sec(`${mods[1]!.id}_1F`)]).toEqual(['2x10']);
  });

  it('지붕 없음을 고르면 그 모듈에는 지붕 부재가 생기지 않는다', () => {
    const mods = twoModules();
    mods[0]!.framing.roof = { ...mods[0]!.framing.roof, kind: 'NONE' };
    const d = runDesign(buildSpec(base(mods)));
    const roofOf = (u: string) =>
      d.framing.members.filter(
        (m) => m.unitId === u && ['RAFTER', 'RIDGE_BOARD', 'CEILING_JOIST'].includes(m.kind),
      );
    expect(roofOf(`${mods[0]!.id}_1F`)).toHaveLength(0);
    expect(roofOf(`${mods[1]!.id}_1F`).length).toBeGreaterThan(0);
  });

  it('모듈별 지붕을 끄면 건물 전체 지붕 하나만 생긴다', () => {
    // 전체 지붕 경로를 보는 시험이므로 지붕 형식을 명시한다
    const d = runDesign(
      buildSpec({ ...base(twoModules()), roofPerModule: false, roofKind: 'GABLE' }),
    );
    const ridge = d.framing.members.filter((m) => m.kind === 'RIDGE_BOARD');
    expect(ridge).toHaveLength(1);
    expect(ridge[0]!.unitId).toBeUndefined();
  });

  it('모듈별 지붕을 켜면 용마루가 모듈 수만큼 생긴다', () => {
    const d = runDesign(buildSpec(base(twoModules())));
    const ridge = d.framing.members.filter((m) => m.kind === 'RIDGE_BOARD');
    expect(ridge).toHaveLength(2);
  });
});

describe('모듈을 다 지워도 터지지 않는다', () => {
  it('모듈 0개로도 설계가 돈다 (마지막 모듈 삭제)', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, designMode: 'MODULE', modules: [] };
    expect(() => buildSpec(s)).not.toThrow();
    const spec = buildSpec(s);
    const st = spec.storeys[0];
    expect(st).toBeDefined();
    expect(st?.walls).toHaveLength(0);
    // 바닥판 사양은 기본 골조값으로 받아 둔다
    expect(st?.floor?.joistSpacing ?? 0).toBeGreaterThan(0);
    expect(() => runDesign(spec)).not.toThrow();
  });
});
