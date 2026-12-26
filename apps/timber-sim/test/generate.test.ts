import { describe, it, expect } from 'vitest';
import { generateBuilding } from '../src/core/framing/generate';
import { sampleBuilding } from '../src/data/sample';
import { MEMBER_LABEL, type MemberKind } from '../src/core/model/types';

function countByKind(members: { kind: MemberKind }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of members) out[m.kind] = (out[m.kind] ?? 0) + 1;
  return out;
}

describe('건물 전체 골조 자동 생성', () => {
  const framing = generateBuilding(sampleBuilding(1));

  it('평면 검증 오류 없이 생성된다', () => {
    const errors = framing.planIssues.filter((i) => i.severity === 'error');
    expect(errors).toEqual([]);
  });

  it('부재가 생성된다', () => {
    expect(framing.members.length).toBeGreaterThan(200);
  });

  it('필수 부재 종류가 모두 나온다', () => {
    const c = countByKind(framing.members);
    for (const kind of [
      'STUD',
      'END_STUD',
      'CORNER_POST',
      'TOP_PLATE',
      'BOTTOM_PLATE',
      'HEADER',
      'KING_STUD',
      'TRIMMER',
      'CRIPPLE_TOP',
      'SILL',
      'JOIST',
      'RIM_JOIST',
      'RAFTER',
      'RIDGE_BOARD',
    ] as MemberKind[]) {
      expect(c[kind], `${MEMBER_LABEL[kind]}(${kind}) 가 생성되지 않았다`).toBeGreaterThan(0);
    }
  });

  it('모서리 4개 + T 교차가 판별된다', () => {
    const kinds = framing.junctions.map((j) => j.kind);
    expect(kinds.filter((k) => k === 'CORNER')).toHaveLength(4);
    expect(kinds.filter((k) => k === 'TEE').length).toBeGreaterThanOrEqual(2);
  });

  it('부재 길이가 모두 양수다', () => {
    const bad = framing.members.filter((m) => !(m.length > 0));
    expect(bad.map((m) => `${m.id}:${m.length}`)).toEqual([]);
  });

  it('축벡터와 두께방향이 직교한다', () => {
    for (const m of framing.members) {
      const d = m.axis.x * m.faceNormal.x + m.axis.y * m.faceNormal.y + m.axis.z * m.faceNormal.z;
      expect(Math.abs(d), `${m.id} (${m.kind}) 축/두께방향이 직교하지 않는다`).toBeLessThan(1e-6);
    }
  });

  it('모든 부재가 지면 위에 있다', () => {
    const below = framing.members.filter((m) => m.origin.z < -1);
    expect(below.map((m) => m.id)).toEqual([]);
  });

  it('용마루 레벨이 처마보다 높다', () => {
    expect(framing.ridgeLevel).toBeGreaterThan(2440);
  });

  it('2층도 생성된다', () => {
    const two = generateBuilding(sampleBuilding(2));
    expect(two.storeys).toHaveLength(2);
    expect(two.members.length).toBeGreaterThan(framing.members.length * 1.6);
    const s2 = two.members.filter((m) => m.storey === 1);
    expect(s2.length).toBeGreaterThan(100);
  });
});
