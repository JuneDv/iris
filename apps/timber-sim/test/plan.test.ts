import { describe, it, expect } from 'vitest';
import { detectJunctions, validatePlan } from '../src/core/model/plan';
import { wall, rectWalls, opening, SHEATHING } from './helpers';

describe('접합부 자동 판별', () => {
  it('직사각형 외벽 4면에서 모서리 4개를 찾는다', () => {
    const js = detectJunctions(rectWalls(), 0);
    expect(js).toHaveLength(4);
    expect(js.every((j) => j.kind === 'CORNER')).toBe(true);
    for (const j of js) {
      expect(j.angleDeg).toBeCloseTo(90, 1);
      expect(j.members).toHaveLength(2);
    }
  });

  it('내부벽이 외벽 중간에 붙으면 T 교차로 판별한다', () => {
    const walls = [...rectWalls(6000, 4000), wall('I', 3000, 0, 3000, 4000)];
    const js = detectJunctions(walls, 0);
    const tees = js.filter((j) => j.kind === 'TEE');
    expect(tees).toHaveLength(2); // 남벽 중간, 북벽 중간
    expect(js.filter((j) => j.kind === 'CORNER')).toHaveLength(4);
    // T 교차 구성원: 내부벽 단부 1 + 관통벽 양방향 2
    expect(tees[0]!.members).toHaveLength(3);
  });

  it('일직선으로 이어지는 두 벽은 이음(SPLICE)으로 판별한다', () => {
    const js = detectJunctions([wall('A', 0, 0, 3000, 0), wall('B', 3000, 0, 6000, 0)], 0);
    expect(js).toHaveLength(1);
    expect(js[0]!.kind).toBe('SPLICE');
  });

  it('서로 가로지르는 두 벽은 십자 교차로 판별한다', () => {
    const js = detectJunctions(
      [wall('A', 0, 2000, 6000, 2000), wall('B', 3000, 0, 3000, 4000)],
      0,
    );
    expect(js).toHaveLength(1);
    expect(js[0]!.kind).toBe('CROSS');
    expect(js[0]!.position.x).toBeCloseTo(3000, 1);
    expect(js[0]!.position.y).toBeCloseTo(2000, 1);
  });

  it('세 벽이 한 점에 모이면 다중 교차로 판별한다', () => {
    const js = detectJunctions(
      [
        wall('A', 0, 0, 3000, 0),
        wall('B', 3000, 0, 3000, 3000),
        wall('C', 3000, 0, 6000, 0),
      ],
      0,
    );
    expect(js).toHaveLength(1);
    expect(js[0]!.kind).toBe('MULTI');
    expect(js[0]!.members).toHaveLength(3);
  });

  it('자유단은 접합부로 보지 않는다', () => {
    const js = detectJunctions([wall('A', 0, 0, 3000, 0)], 0);
    expect(js).toHaveLength(0);
  });

  it('비스듬한 모서리의 내각을 계산한다', () => {
    const js = detectJunctions(
      [wall('A', 0, 0, 3000, 0), wall('B', 3000, 0, 5000, 2000)],
      0,
    );
    expect(js).toHaveLength(1);
    expect(js[0]!.kind).toBe('CORNER');
    expect(js[0]!.angleDeg).toBeCloseTo(135, 1);
  });
});

describe('평면 검증', () => {
  it('개구부가 벽 범위를 벗어나면 오류', () => {
    const w = wall('A', 0, 0, 3000, 0, {
      openings: [opening('O1', 'WINDOW', 2500, 1000, 900, 1200)],
    });
    const issues = validatePlan([w]);
    expect(issues.some((i) => i.severity === 'error' && i.message.includes('벗어난다'))).toBe(
      true,
    );
  });

  it('개구부가 서로 겹치면 오류', () => {
    const w = wall('A', 0, 0, 6000, 0, {
      openings: [
        opening('O1', 'WINDOW', 1000, 1500, 900, 1200),
        opening('O2', 'WINDOW', 2000, 1500, 900, 1200),
      ],
    });
    const issues = validatePlan([w]);
    expect(issues.some((i) => i.message.includes('겹친다'))).toBe(true);
  });

  it('덮개 없는 전단벽은 오류 — 전단벽에는 구조용 목질판재를 사용해야 한다', () => {
    const w = wall('A', 0, 0, 3000, 0, { isShearWall: true });
    const issues = validatePlan([w]);
    expect(issues.some((i) => i.message.includes('구조용 목질판재'))).toBe(true);
  });

  it('덮개가 있는 전단벽은 통과', () => {
    const w = wall('A', 0, 0, 3000, 0, { isShearWall: true, sheathing: SHEATHING });
    expect(validatePlan([w])).toHaveLength(0);
  });

  it('벽 ID 중복을 잡는다', () => {
    const issues = validatePlan([wall('A', 0, 0, 1000, 0), wall('A', 0, 1000, 1000, 1000)]);
    expect(issues.some((i) => i.message.includes('중복'))).toBe(true);
  });
});
