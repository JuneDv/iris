import { describe, it, expect } from 'vitest';
import { runDesign } from '../src/core/pipeline';
import { sampleBuilding } from '../src/data/sample';
import { buildSpec, DEFAULT_SETTINGS } from '../src/data/settings';
import { updateEdge } from '../src/core/sketch/sketch';
import { audit } from '../src/core/kds/code-data';
import type { BuildingSpec } from '../src/core/model/types';

function modularSpec(): BuildingSpec {
  const b = sampleBuilding(1);
  return {
    ...b,
    modular: {
      enabled: true,
      splitX: [4000],
      splitY: [],
      transport: {
        maxWidth: 3500,
        maxLength: 12000,
        maxHeight: 3200,
        maxWeight: 120000,
      },
      joinMethod: 'BOLTED_PLATE',
      joinSpacing: 1200,
      doubleWallAtBoundary: false,
    },
  };
}

describe('KDS 검토', () => {
  const d = runDesign(sampleBuilding(1));

  it('검토 항목이 생성된다', () => {
    expect(d.review.checks.length).toBeGreaterThan(10);
  });

  it('적용범위 항목이 모두 OK 다', () => {
    const scope = d.review.checks.filter((c) => c.category === '적용범위');
    expect(scope.length).toBeGreaterThanOrEqual(4);
    expect(scope.filter((c) => c.status === 'NG')).toEqual([]);
  });

  it('전단벽 검토가 X/Y 두 방향 모두 수행된다', () => {
    const sw = d.review.checks.filter((c) => c.id.startsWith('shear.0.'));
    expect(sw.map((c) => c.id).sort()).toEqual(['shear.0.X', 'shear.0.Y']);
    for (const c of sw) {
      expect(c.demand).toBeGreaterThan(0);
      expect(c.capacity).toBeGreaterThan(0);
    }
  });

  it('전단벽 계수 균일성 검토가 통과한다 (덮개 사양 1종)', () => {
    const u = d.review.checks.find((c) => c.id === 'shear.uniformFactors');
    expect(u?.status).toBe('OK');
  });

  it('기준 미검증 값 의존을 반드시 경고한다', () => {
    const v = d.review.checks.find((c) => c.id === 'verify.audit');
    expect(v).toBeDefined();
    expect(v!.status).toBe('WARN');
    expect(v!.demand).toBeGreaterThan(0);
  });

  it('하중 산정이 양수 값을 낸다', () => {
    expect(d.review.loads.baseShear).toBeGreaterThan(0);
    expect(d.review.loads.cs).toBeGreaterThan(0);
    expect(d.review.loads.storeys[0]!.designShearX).toBeGreaterThan(0);
  });

  it('모든 검토 항목이 출처 또는 메시지를 갖는다', () => {
    for (const c of d.review.checks) {
      expect(c.message.length).toBeGreaterThan(0);
    }
  });
});

describe('물량 산출', () => {
  const d = runDesign(sampleBuilding(1));

  it('단면별 집계가 생성된다', () => {
    expect(d.bom.lumber.length).toBeGreaterThan(2);
    for (const l of d.bom.lumber) {
      expect(l.memberCount).toBeGreaterThan(0);
      expect(l.totalLengthMm).toBeGreaterThan(0);
      expect(l.volumeM3).toBeGreaterThan(0);
    }
  });

  it('정척 조합이 모든 부재를 덮는다', () => {
    for (const l of d.bom.lumber) {
      if (l.oversized.length > 0) continue;
      expect(l.stockLength).not.toBeNull();
      expect(l.stockCount * l.stockLength!).toBeGreaterThanOrEqual(l.totalLengthMm);
    }
  });

  it('손실률이 0~100% 범위다', () => {
    for (const l of d.bom.lumber) {
      expect(l.wastePercent).toBeGreaterThanOrEqual(0);
      expect(l.wastePercent).toBeLessThan(100);
    }
  });

  it('판재 물량이 벽·바닥·지붕 모두 산출된다', () => {
    expect(d.bom.sheathing.map((s) => s.target).sort()).toEqual(['바닥', '벽체', '지붕']);
    for (const s of d.bom.sheathing) expect(s.panelCount).toBeGreaterThan(0);
  });

  it('못 수량이 산출된다', () => {
    expect(d.bom.nails.length).toBeGreaterThan(5);
    for (const n of d.bom.nails) expect(n.count).toBeGreaterThan(0);
  });

  it('전체 체적·중량이 양수다', () => {
    expect(d.bom.totalVolumeM3).toBeGreaterThan(0);
    expect(d.bom.totalWeightKg).toBeGreaterThan(0);
  });
});

describe('모듈러', () => {
  const d = runDesign(modularSpec());

  it('유닛이 분할된다', () => {
    expect(d.modular).toBeDefined();
    expect(d.modular!.units.length).toBe(2);
  });

  it('모든 벽에 unitId 가 부여된다', () => {
    const walls = d.spec.storeys[0]!.walls;
    expect(walls.every((w) => !!w.unitId)).toBe(true);
  });

  it('분할선을 가로지르는 벽이 잘린다', () => {
    const walls = d.spec.storeys[0]!.walls;
    // 남벽 S 는 x=4000 에서 잘려 S_1, S_2 가 된다
    expect(walls.filter((w) => w.id.startsWith('S_')).length).toBe(2);
  });

  it('유닛 경계와 접합철물이 산정된다', () => {
    expect(d.modular!.boundaries.length).toBe(1);
    const c = d.modular!.connections[0]!;
    expect(c.count).toBeGreaterThan(1);
    expect(c.capacityN).toBeGreaterThan(0);
    expect(c.demandN).toBeGreaterThan(0);
  });

  it('운송 제약이 유닛별로 검토된다', () => {
    expect(d.modular!.transport.length).toBe(2);
    for (const t of d.modular!.transport) {
      expect(t.widthMm).toBeGreaterThan(0);
      expect(t.weightN).toBeGreaterThan(0);
    }
  });

  it('운송 폭 한계를 넘으면 위반으로 잡는다', () => {
    const narrow = modularSpec();
    narrow.modular!.transport.maxWidth = 2000;
    const r = runDesign(narrow);
    const bad = r.modular!.transport.filter((t) => t.violations.length > 0);
    expect(bad.length).toBeGreaterThan(0);
    const ng = r.review.checks.filter(
      (c) => c.id.startsWith('modular.transport.') && c.status === 'NG',
    );
    expect(ng.length).toBeGreaterThan(0);
  });

  it('개구부가 분할선을 가로지르면 오류로 보고한다', () => {
    const bad = modularSpec();
    // 남벽의 문(offset 3800, width 900 → 3800~4700)이 x=4000 분할선을 가로지른다
    const r = runDesign(bad);
    const errs = r.framing.planIssues.filter(
      (i) => i.severity === 'error' && i.message.includes('분할선'),
    );
    expect(errs.length).toBeGreaterThan(0);
  });
});

describe('표준상세에서 가져온 검토', () => {
  it('좁은 개구부 옆 벽은 포털 프레임 경고를 낸다', () => {
    const s = structuredClone(DEFAULT_SETTINGS);
    // 남쪽 벽(8000)에 벽 끝에서 300 떨어진 2400 개구부 → 옆 구간 300mm
    s.sketch = updateEdge(s.sketch, s.sketch.edges[0]!.id, {
      openings: [
        { id: 'big', kind: 'WINDOW', offset: 300, width: 2400, sillHeight: 900, height: 1200 },
      ],
    });
    const r = runDesign(buildSpec(s));
    const c = r.review.checks.find((x) => x.id.startsWith('detail.portal.'));
    expect(c, '포털 프레임 검토가 나와야 한다').toBeTruthy();
    expect(c!.status).toBe('WARN');
    expect(c!.message).toContain('포털 프레임');
  });

  it('기본 평면에는 포털 프레임 경고가 없다', () => {
    const r = runDesign(buildSpec(DEFAULT_SETTINGS));
    expect(r.review.checks.filter((x) => x.id.startsWith('detail.portal.'))).toHaveLength(0);
  });

  it('표준상세 수치가 출처와 함께 장부에 올라간다', () => {
    const a = audit();
    const cwd = a.entries.filter((e) => e.code === '캐나다우드 한국 표준상세');
    expect(cwd.length).toBeGreaterThan(20);
    expect(cwd.every((e) => e.verification === 'secondary-source')).toBe(true);
    // 도면번호가 남아 있어야 역추적할 수 있다
    expect(cwd.every((e) => /^D\d{3}\.\d{2}/.test(e.clause ?? ''))).toBe(true);
  });
});

describe('개구부 (문짝 없는 자리)', () => {
  const withCased = () => {
    const s = structuredClone(DEFAULT_SETTINGS);
    const inner = s.sketch.edges.find((e) => e.openings.some((o) => o.kind === 'DOOR'))!;
    return runDesign(
      buildSpec({
        ...s,
        sketch: updateEdge(s.sketch, inner.id, {
          openings: [
            { id: 'cased', kind: 'CASED', offset: 2000, width: 1800, sillHeight: 0, height: 2100 },
          ],
        }),
      }),
    );
  };

  it('골조는 문과 같다 — 헤더·킹·트리머·상부 크리플이 들어간다', () => {
    const d = withCased();
    const mine = d.framing.members.filter((m) => (m.note ?? '').includes('cased'));
    const kinds = new Set(mine.map((m) => m.kind));
    expect(kinds.has('HEADER')).toBe(true);
    expect(kinds.has('KING_STUD')).toBe(true);
    expect(kinds.has('TRIMMER')).toBe(true);
    expect(kinds.has('CRIPPLE_TOP')).toBe(true);
  });

  it('창대도 하부 크리플도 없다', () => {
    const d = withCased();
    const mine = d.framing.members.filter((m) => (m.note ?? '').includes('cased'));
    expect(mine.some((m) => m.kind === 'SILL')).toBe(false);
    expect(mine.some((m) => m.kind === 'CRIPPLE_BOTTOM')).toBe(false);
  });

  it('문짝도 유리도 달리지 않고 문틀만 생긴다', () => {
    const d = withCased();
    const f = d.framing.fixtures.filter((x) => (x.openingId ?? '').startsWith('cased'));
    expect(f.length).toBeGreaterThan(0);
    expect(f.some((x) => x.kind === 'DOOR_LEAF')).toBe(false);
    expect(f.some((x) => x.kind === 'WINDOW_GLASS')).toBe(false);
  });
});
