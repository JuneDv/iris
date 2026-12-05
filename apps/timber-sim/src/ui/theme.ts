/**
 * 색상 역할 정의
 *
 * 색은 검증된 기본 팔레트를 쓴다. 3D 부재 색은 "임의의 두 그룹이 화면에서
 * 맞닿을 수 있다"는 성질 때문에 all-pairs 기준을 적용해야 하므로,
 * 동시에 쓰는 색을 3개로 제한한다(검증 통과: light/dark 양 모드 all-pairs).
 *   · 부위 모드   벽체 / 바닥 / 지붕 → 슬롯 1·2·3
 *   · 강조 모드   선택한 부재군만 슬롯 1, 나머지는 중성색
 *   · 단색 모드   전부 중성색
 * 어느 모드에서도 범례에 텍스트 라벨을 함께 두고, 부재 표(목록)를 제공한다.
 * (팔레트 검증에서 light 모드 일부 색이 3:1 미달 → 라벨·표로 보완)
 */

import type { MemberKind } from '../core/model/types';

export type ThemeMode = 'light' | 'dark';

export interface Palette {
  surface: string;
  surface2: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  /** 검증된 카테고리 슬롯 1·2·3 */
  series: [string, string, string];
  /** 중성 부재색 */
  neutral: string;
  neutralDim: string;
  /** 상태색 (테마 불변) */
  status: { good: string; warning: string; serious: string; critical: string };
  /** 단일 계열 막대 */
  bar: string;
  barTrack: string;
  selection: string;
  /** 고른 것을 3D·평면에서 확실히 구분하는 색. 벽체·바닥·지붕 3색과 겹치지 않는다. */
  pick: string;
  /**
   * 3D 부재 경계선 — 자재끼리 맞닿아 있으면 색만으로는 어디서 끊기는지
   * 알 수 없다. 부재색 위에서 또렷하되 도면처럼 과하지 않은 세기로 둔다.
   */
  edge: string;
}

export const LIGHT: Palette = {
  surface: '#ffffff',
  surface2: '#f7f7f7',
  border: '#e0e0e0',
  textPrimary: '#191919',
  textSecondary: '#666666',
  series: ['#257de0', '#f47230', '#00b894'],
  neutral: '#b9b2a6',
  neutralDim: '#ded8ce',
  status: { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d' },
  bar: '#257de0',
  barTrack: '#efefef',
  selection: '#6a4ce2',
  pick: '#d6219e',
  edge: '#241f18',
};

export const DARK: Palette = {
  surface: '#191919',
  surface2: '#222222',
  border: '#383838',
  textPrimary: '#efefef',
  textSecondary: '#9c9c9c',
  series: ['#338ced', '#e76624', '#00a888'],
  neutral: '#8c8578',
  neutralDim: '#6b655b',
  status: { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d' },
  bar: '#338ced',
  barTrack: '#2e2e2e',
  selection: '#9887ef',
  pick: '#ff61c3',
  edge: '#090806',
};

export const palette = (mode: ThemeMode): Palette => (mode === 'dark' ? DARK : LIGHT);

// ─────────────────────────────────────────────────────────────
// 부재 그룹
// ─────────────────────────────────────────────────────────────

/** 3D 색상용 부위 (동시 3색 — all-pairs 검증 통과) */
export type PartGroup = 'WALL' | 'FLOOR' | 'ROOF';

export const PART_LABEL: Record<PartGroup, string> = {
  WALL: '벽체',
  FLOOR: '바닥',
  ROOF: '지붕',
};

/** 필터·강조용 상세 부재군 (색은 한 번에 1군만 입힌다) */
export type DetailGroup =
  | 'STUDS'
  | 'PLATES'
  | 'OPENING'
  | 'JUNCTION'
  | 'FLOOR'
  | 'ROOF';

export const DETAIL_LABEL: Record<DetailGroup, string> = {
  STUDS: '스터드',
  PLATES: '깔도리',
  OPENING: '개구부 골조',
  JUNCTION: '접합부 상세',
  FLOOR: '바닥 골조',
  ROOF: '지붕 골조',
};

export const DETAIL_GROUPS: DetailGroup[] = [
  'STUDS',
  'PLATES',
  'OPENING',
  'JUNCTION',
  'FLOOR',
  'ROOF',
];

const DETAIL_OF: Record<MemberKind, DetailGroup> = {
  STUD: 'STUDS',
  CRIPPLE_TOP: 'STUDS',
  CRIPPLE_BOTTOM: 'STUDS',
  TOP_PLATE: 'PLATES',
  BOTTOM_PLATE: 'PLATES',
  SILL: 'OPENING',
  HEADER: 'OPENING',
  KING_STUD: 'OPENING',
  TRIMMER: 'OPENING',
  END_STUD: 'JUNCTION',
  CORNER_POST: 'JUNCTION',
  LADDER_BLOCK: 'JUNCTION',
  BLOCKING: 'JUNCTION',
  JOIST: 'FLOOR',
  RIM_JOIST: 'FLOOR',
  FLOOR_BLOCKING: 'FLOOR',
  RAFTER: 'ROOF',
  RIDGE_BOARD: 'ROOF',
  CEILING_JOIST: 'ROOF',
  COLLAR_TIE: 'ROOF',
};

export const detailGroupOf = (k: MemberKind): DetailGroup => DETAIL_OF[k];

const PART_OF: Record<DetailGroup, PartGroup> = {
  STUDS: 'WALL',
  PLATES: 'WALL',
  OPENING: 'WALL',
  JUNCTION: 'WALL',
  FLOOR: 'FLOOR',
  ROOF: 'ROOF',
};

export const partGroupOf = (k: MemberKind): PartGroup => PART_OF[DETAIL_OF[k]];

export const PART_SLOT: Record<PartGroup, 0 | 1 | 2> = {
  WALL: 0,
  FLOOR: 1,
  ROOF: 2,
};

// ─────────────────────────────────────────────────────────────
// 검토 상태 → 상태색 + 아이콘 (색 단독으로 의미를 전달하지 않는다)
// ─────────────────────────────────────────────────────────────

import type { CheckStatus } from '../core/kds/checks';

export function statusStyle(
  s: CheckStatus,
  p: Palette,
): { color: string; icon: string; label: string } {
  switch (s) {
    case 'OK':
      return { color: p.status.good, icon: '✓', label: '적합' };
    case 'NG':
      return { color: p.status.critical, icon: '✕', label: '부적합' };
    case 'WARN':
      return { color: p.status.warning, icon: '!', label: '확인필요' };
    default:
      return { color: p.textSecondary, icon: 'i', label: '참고' };
  }
}

/** 접합부 상세 공법 라벨 */
export const JUNCTION_DETAIL_LABEL: Record<string, string> = {
  THREE_STUD: '3-스터드 코너',
  CALIFORNIA: '캘리포니아 코너',
  TWO_STUD_CLIP: '2-스터드 + 석고보드 클립',
  DOUBLE_STUD: '이중 스터드',
  LADDER_BLOCKING: '래더 블로킹',
};

/** 평면도용 짧은 접합부 이름 */
export const JUNCTION_SHORT: Record<string, string> = {
  CORNER: '모서리',
  TEE: 'T교차',
  CROSS: '십자',
  SPLICE: '이음',
  MULTI: '다중',
};
