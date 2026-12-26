/**
 * KDS 기준 상수 모음 — 단일 교체 지점
 * ════════════════════════════════════════════════════════════
 *
 * 이 파일은 경량목구조(경골목구조) 설계에 쓰이는 모든 기준 유래 수치를 한곳에 모은다.
 * 각 값은 Sourced<T> 로 감싸 출처 기준·조항·검증상태를 들고 있다.
 *
 * 관련 기준 체계
 *   KDS 41 50 05  목구조 일반 (용어 정의 — '스터드' 등)
 *   KDS 41 50 10  목재 및 재료의 허용응력
 *   KDS 41 50 30  목구조 접합부 설계
 *   KDS 41 50 70  경골목구조 세부기준
 *   KDS 41 90 05  소규모건축구조기준 일반 (전단벽 간이설계법)
 *   KDS 41 12 00  설계하중
 *   KDS 41 17 00  건축물 내진설계기준
 *   KDS 41 33 02  구조용 목질판재 (합판/OSB)
 *
 * ⚠ 검증 상태 경고
 *   이 파일이 작성된 세션에서는 국가건설기준센터·국가표준인증포털 등
 *   기준 원문 사이트에 네트워크로 접근할 수 없었다.
 *   따라서 'code-verified' 로 표시된 값은 없다.
 *   - 'secondary-source': 기준 원문을 인용한 2차 자료에서 확인한 값/산정체계
 *   - 'practice-default': 기준에서 확인하지 못해 통용 실무값을 넣은 자리표시값
 *   실무 적용 전 KDS 원문으로 전수 대조하고 verification 을 갱신해야 한다.
 *   audit() 로 설계가 미검증 값에 얼마나 의존하는지 집계할 수 있다.
 */

import { type Sourced, sourced, isCodeVerified } from '../provenance';

const C_SMALL = 'KDS 41 90 05 : 2019'; // 소규모건축구조기준 일반
const C_LIGHT = 'KDS 41 50 70'; // 경골목구조
const C_JOINT = 'KDS 41 50 30'; // 접합부
const C_PANEL = 'KDS 41 33 02'; // 구조용 목질판재
const C_GENERAL = 'KDS 41 50 05 : 2022'; // 목구조 일반

/** 2차 출처(기준 원문 인용 자료)에서 확인한 값 */
function sec<T>(value: T, code: string, clause: string, note?: string): Sourced<T> {
  return sourced(value, code, 'secondary-source', { clause, note });
}

/** 캐나다우드 한국 표준상세 도면에서 직접 읽은 값 */
const C_CWD = '캐나다우드 한국 표준상세';
function cwd<T>(value: T, detail: string, note?: string): Sourced<T> {
  return sourced(value, C_CWD, 'secondary-source', {
    clause: detail,
    note:
      `표준상세 ${detail} 도면에서 직접 읽은 값. ` +
      '기준 원문이 아니라 업계 표준상세집이므로, 기준 수치와 다를 수 있다.' +
      (note ? ' ' + note : ''),
  });
}

/** 기준에서 확인하지 못한 실무 관행 자리표시값 */
function def<T>(value: T, code: string, clause: string, note: string): Sourced<T> {
  return sourced(value, code, 'practice-default', { clause, note });
}

const UNVERIFIED = '기준 원문 미열람. 원문 수치로 교체 필요.';

// ═════════════════════════════════════════════════════════════
// 0. 용어 정의 (KDS 41 50 05)
// ═════════════════════════════════════════════════════════════

/** 기준상 용어 정의. UI 용어집과 검토 메시지에서 참조한다. */
export const TERMS = {
  stud: sec(
    '경골목구조에서 벽체의 뼈대를 구성하는 수직부재',
    C_GENERAL,
    '용어 정의',
    'KDS 41 50 05:2022 의 스터드 정의를 2차 자료에서 확인했다.',
  ),
  shearWall: sec(
    '목구조 벽체 골조에 구조용 목질판재 덮개를 설치하여 수평하중을 지지하는 벽체',
    C_SMALL,
    '용어 정의',
    '소규모건축구조기준의 전단벽 정의를 2차 자료에서 확인했다.',
  ),
  nailSpacingFactor: sec(
    '못박기 간격에 따라 달라지는 계수',
    C_SMALL,
    '용어 정의',
    '2차 자료에서 확인했다.',
  ),
  sheathingFactor: sec(
    '구조용 목질판재를 판재중깃 한쪽에 두는지 양쪽에 두는지에 따라 달라지는 계수',
    C_SMALL,
    '용어 정의',
    '2차 자료에서 확인했다.',
  ),
} as const;

// ═════════════════════════════════════════════════════════════
// 1. 벽체 골조 기하 규정
// ═════════════════════════════════════════════════════════════

export const WALL = {
  /** 스터드 허용 간격 선택지 mm. 406/610 은 16"/24" 환산값. */
  studSpacingOptions: def(
    [300, 400, 406, 450, 500, 600, 610],
    C_LIGHT,
    '벽체 골조',
    '경량목구조에서 통용되는 스터드 간격은 16in(약 406mm) 또는 24in(약 610mm)이며, ' +
      '국내 설계에서는 400/600mm 를 쓰는 경우가 많다. ' +
      '실제 허용 간격은 하중·수종·등급·벽체 구분에 따라 달라지므로 ' +
      'KDS 41 50 70 의 간격 규정과 스팬표로 확정해야 한다. ' +
      UNVERIFIED,
  ),

  /** 스터드 최대 간격 mm */
  maxStudSpacing: def(610, C_LIGHT, '벽체 골조', UNVERIFIED),

  /** 내력벽 스터드 최소 단면 */
  minBearingStudSection: def(
    '2x4' as const,
    C_LIGHT,
    '벽체 골조',
    '내력벽 스터드의 최소 호칭치수. 외벽 단열 두께 요구에 따라 실무상 2x6 를 쓰는 일이 많다. ' +
      UNVERIFIED,
  ),

  /** 스터드 최대 길이(벽 높이) mm */
  maxStudHeight: def(
    3000,
    C_LIGHT,
    '벽체 골조',
    '스터드 1본으로 세울 수 있는 최대 벽높이. 초과 시 세로좌굴 검토와 중간 블로킹이 필요하다. ' +
      UNVERIFIED,
  ),

  /** 상부 깔도리(top plate) 겹 수 — 이중 깔도리 */
  topPlatePlies: def(
    2,
    C_LIGHT,
    '깔도리',
    '이중 상부 깔도리가 표준. 상부 깔도리 이음은 스터드 위에서 어긋나게 배치한다. ' + UNVERIFIED,
  ),

  /** 하부 깔도리(sole plate) 겹 수 */
  bottomPlatePlies: def(1, C_LIGHT, '깔도리', UNVERIFIED),

  /** 상부 깔도리 이음부 최소 엇갈림 길이 mm */
  topPlateSpliceOffset: def(
    1200,
    C_LIGHT,
    '깔도리 이음',
    '2겹 상부 깔도리의 이음 위치를 서로 엇갈리게 하는 최소 거리. ' + UNVERIFIED,
  ),

  /** 벽체 교차부에서 깔도리를 겹쳐 물리는 최소 길이 mm */
  plateLapAtIntersection: def(
    0,
    C_LIGHT,
    '벽체 교차부',
    '교차하는 벽의 상부 깔도리를 서로 겹쳐 물려 수평 연속성을 확보한다. ' +
      '겹침 길이는 교차벽 두께만큼(통상 89 또는 140mm) 적용한다. 0 은 자동산정을 뜻한다. ' +
      UNVERIFIED,
  ),
} as const;

// ═════════════════════════════════════════════════════════════
// 2. 코너 · 벽체 교차부 규정
// ═════════════════════════════════════════════════════════════

/** 코너 상세 공법 */
export type CornerDetail =
  /** 3-스터드 코너: 전통적 상세. 내부 마감 못받이 확보, 단열 결손 큼 */
  | 'THREE_STUD'
  /** 캘리포니아 코너: 1본 + 직각 1본 + 플랫 블록. 단열 연속성 양호 */
  | 'CALIFORNIA'
  /** 2-스터드 + 석고보드 클립: 부재 최소, 못받이는 클립으로 대체 */
  | 'TWO_STUD_CLIP'
  /**
   * 2-스터드 + 블록킹: 스터드는 2본만 세우고, 마감 못받이는 수평 블록으로 댄다.
   * 캐나다우드 D830.08 ③ 의 '블록킹(석고보드 고정용)' 상세.
   * 단열 연속성은 캘리포니아 코너와 비슷하면서 부재가 적다.
   */
  | 'TWO_STUD_BLOCKING'
  /**
   * 3겹 조립 기둥: 2×4 를 3겹 붙인 기둥 하나로 단부 스터드와 못받이를
   * 겸한다. 모듈러 공장 제작에서 쓰는 방식으로, 접합부마다 부재 종류가
   * 달라지지 않아 조립이 단순해진다.
   */
  | 'BUILT_UP_POST';

/** T-교차부(내부벽이 외벽에 붙는 곳) 상세 공법 */
export type TeeDetail =
  /** 외벽에 스터드 2본을 세워 못받이 제공 */
  | 'DOUBLE_STUD'
  /** 래더 블로킹: 외벽 스터드 사이에 수평 블록을 사다리처럼 배치. 단열 연속 */
  | 'LADDER_BLOCKING'
  /**
   * 네일러: 관통벽 안쪽 면에 넓은 면을 맞춘 수직 받침재 1본.
   * 캐나다우드 D712.05~10 · D731.02/03 의 내화·차음 벽체 교차부가 쓰는 방식.
   * 스터드를 2본 더 세우지 않고 가지벽 마감 못받이만 확보한다.
   */
  | 'NAILER'
  /** 3겹 조립 기둥 — 코너와 같은 부재를 교차부에도 쓴다 */
  | 'BUILT_UP_POST';

export const JUNCTION = {
  /**
   * 조립 기둥 겹 수.
   * 사내 골조모델(240628_Z.3ds)에서 3겹 2×4(114×89) 기둥을 234 자리에서 확인했다.
   */
  builtUpPostPlies: sourced(3, '사내 골조모델 240628_Z.3ds', 'user-input', {
    clause: '조립 기둥',
    note:
      '업로드된 모듈러 골조모델에서 코너와 교차부에 3겹 2×4 조립 기둥이 쓰인 것을 ' +
      '좌표로 확인했다. 기준이나 표준상세가 아니라 이 회사의 제작 표준이다.',
  }),

  /** 기본 코너 상세 */
  defaultCornerDetail: def(
    'CALIFORNIA' as CornerDetail,
    C_LIGHT,
    '벽체 모서리',
    '코너 상세는 KDS 에 공법이 열거되어 있지 않으므로 설계자 선택 사항으로 둔다. ' +
      '단열 연속성(열교 저감) 측면에서 캘리포니아 코너를 기본으로 한다. ' +
      '어느 상세든 (1) 양방향 벽의 수평하중 전달 연속성, (2) 내외부 마감재 못받이 확보, ' +
      '(3) 전단벽 단부 스터드의 압축·인장 전달이 성립해야 한다.',
  ),

  /** 기본 T-교차 상세 */
  defaultTeeDetail: def(
    'NAILER' as TeeDetail,
    C_LIGHT,
    '벽체 교차부',
    '백커(네일러) 한 본이면 가지벽 양면 마감 못받이가 확보되고, 가로 블록을 ' +
      '여러 개 넣는 것보다 부재와 공정이 줄어든다. 캐나다우드 D712·D731 의 ' +
      '벽체 교차부가 쓰는 방식이고, 사내 모듈러 골조모델도 가로 블록 대신 ' +
      '수직 기둥·백커로 처리하고 있다. ' + UNVERIFIED,
  ),

  /** 래더 블로킹 수직 간격 mm */
  ladderBlockingSpacing: def(
    610,
    C_LIGHT,
    '벽체 교차부',
    '래더 블로킹의 수직 배치 간격. 석고보드 가장자리 지지 간격을 함께 고려한다. ' + UNVERIFIED,
  ),

  /** 코너부 스터드 상호 결합 못 간격 mm */
  cornerStudStitchSpacing: def(
    600,
    C_JOINT,
    '못접합',
    '코너에서 맞닿은 스터드끼리 결합하는 못의 수직 간격. ' + UNVERIFIED,
  ),

  /** 전단벽 단부(코너 포함)에 요구되는 최소 스터드 본수 */
  minEndStudPlies: def(
    2,
    C_SMALL,
    '전단벽 단부',
    '전단벽 단부는 전도모멘트에 의한 압축·인장을 받으므로 스터드를 겹친다. ' +
      '홀드다운이 붙는 위치에서는 홀드다운 제조사 요구 본수를 따른다. ' +
      UNVERIFIED,
  ),
} as const;

// ═════════════════════════════════════════════════════════════
// 3. 개구부 규정
// ═════════════════════════════════════════════════════════════

export const OPENING = {
  /** 개구부 양측 킹스터드 본수 */
  kingStudCount: def(1, C_LIGHT, '개구부', UNVERIFIED),

  /** 헤더를 받치는 트리머(재크스터드) 본수 — 개구부 폭별 */
  trimmerCountByWidth: def(
    [
      { maxWidth: 1200, count: 1 },
      { maxWidth: 2400, count: 2 },
      { maxWidth: 3600, count: 3 },
    ],
    C_LIGHT,
    '개구부 헤더 지지',
    '헤더 단부 지압력을 받는 트리머 본수. 실제로는 헤더 반력과 ' +
      '스터드 섬유직각방향 압축허용응력(FcPerp)으로 검토해 정해야 한다. ' +
      UNVERIFIED,
  ),

  /** 헤더 최소 단면 — 개구부 폭별 (내력벽) */
  headerSectionByWidth: def(
    [
      { maxWidth: 900, section: '2x6' as const, plies: 2 },
      { maxWidth: 1500, section: '2x8' as const, plies: 2 },
      { maxWidth: 2100, section: '2x10' as const, plies: 2 },
      { maxWidth: 2700, section: '2x12' as const, plies: 2 },
      { maxWidth: 3600, section: '2x12' as const, plies: 3 },
    ],
    C_LIGHT,
    '개구부 헤더',
    '개구부 폭별 헤더 최소 단면의 자리표시표. ' +
      'KDS 41 50 70 의 헤더 스팬표 또는 휨·전단·처짐 검토로 확정해야 한다. ' +
      UNVERIFIED,
  ),

  /** 크리플 스터드(개구부 상하 보조 스터드) 간격은 본 스터드 간격과 일치 */
  crippleFollowsStudSpacing: def(true, C_LIGHT, '개구부', UNVERIFIED),

  /** 개구부 상부·하부 깔도리(sill/header plate) 겹 수 */
  sillPlies: def(2, C_LIGHT, '개구부', UNVERIFIED),

  /** 벽 끝에서 개구부 옆선까지 최소 거리 mm — 코너포스트 + 킹스터드 + 트리머가 들어갈 자리 */
  endClearance: def(
    150,
    C_LIGHT,
    '개구부 단부 여유',
    '벽 끝의 코너포스트(또는 단부 스터드)와 개구부 킹스터드·트리머가 겹치지 않을 최소 거리. ' +
      '2×6 벽 기준 벽두께 절반 70 + 킹스터드 38 + 트리머 38 ≒ 146 에서 올림한 값이다. ' +
      '실제로는 벽두께와 트리머 본수로 산정해야 한다. ' +
      UNVERIFIED,
  ),
} as const;

// ═════════════════════════════════════════════════════════════
// 4. 전단벽 (KDS 41 90 05 간이설계법 체계)
// ═════════════════════════════════════════════════════════════

/**
 * 공칭전단강도 산정 체계 (2차 출처로 확인된 구조)
 *
 *   공칭전단강도 = 기본전단강도 × 목질판재계수 × 못간격계수 × 판재중깃보강계수
 *                  + 골조전단강도
 *
 * 적용 조건
 *   - 전단벽체의 경계가 모두 목골조 또는 세부목골조이고 개구부가 없을 때 적용
 *   - 전단벽체에는 구조용 목질판재를 사용해야 한다
 *   - 목질판재계수·못간격계수·판재중깃보강계수는 건물 전체에 동일한 값을 쓴다
 *   - 설계전단벽길이 >= 요구전단벽길이
 */
export const SHEAR_WALL = {
  /** 산정식 구조 자체는 2차 출처로 확인됨 */
  formula: sec(
    '공칭전단강도 = 기본전단강도 × 목질판재계수 × 못간격계수 × 판재중깃보강계수 + 골조전단강도',
    C_SMALL,
    '전단벽 공칭전단강도',
    '산정식의 구조와 각 계수의 정의는 기준 원문을 인용한 2차 자료에서 확인했다. ' +
      '각 계수의 수치표는 확인하지 못했다.',
  ),

  /** 기본전단강도 N/mm (= kN/m). 기준조건: 한쪽면 11mm 구조용합판, 8d 못, 가장자리 150mm */
  baseShearStrength: def(
    5.2,
    C_SMALL,
    '기본전단강도',
    '기준조건(한쪽면 11mm 구조용합판 + 8d 못 + 가장자리 못간격 150mm)에서의 단위길이 전단강도. ' +
      'KDS 41 90 05 의 기본전단강도 표 값으로 교체해야 한다. ' +
      UNVERIFIED,
  ),

  /** 골조전단강도 N/mm — 덮개 없이 골조만으로 부담하는 몫 */
  frameShearStrength: def(0.3, C_SMALL, '골조전단강도', UNVERIFIED),

  /** 목질판재계수 — 덮개를 판재중깃 한쪽/양쪽에 두는지에 따라 */
  sheathingFactor: {
    oneSide: def(1.0, C_SMALL, '목질판재계수', UNVERIFIED),
    bothSides: def(2.0, C_SMALL, '목질판재계수', '양면 덮개. ' + UNVERIFIED),
  },

  /** 못간격계수 — 가장자리 못박기 간격 mm 별 */
  nailSpacingFactor: def(
    [
      { edgeSpacing: 150, factor: 1.0 },
      { edgeSpacing: 100, factor: 1.4 },
      { edgeSpacing: 75, factor: 1.8 },
      { edgeSpacing: 50, factor: 2.4 },
    ],
    C_SMALL,
    '못간격계수',
    '가장자리 못박기 간격에 따른 증가계수. KDS 41 90 05 의 못간격계수 표로 교체해야 한다. ' +
      UNVERIFIED,
  ),

  /** 판재중깃보강계수 — 판재 가장자리 중깃(블로킹) 보강 유무 */
  blockingFactor: {
    blocked: def(1.0, C_SMALL, '판재중깃보강계수', UNVERIFIED),
    unblocked: def(
      0.5,
      C_SMALL,
      '판재중깃보강계수',
      '판재 가장자리에 중깃 보강이 없을 때의 저감. ' + UNVERIFIED,
    ),
  },

  /** 구조용 목질판재 최소 두께 mm */
  minSheathingThickness: sec(
    11,
    C_PANEL,
    '구조용 목질판재',
    'KDS 41 10 05 가 전단벽 덮개로 "KDS 41 33 02 에서 규정하는 두께 11mm 이상의 ' +
      '구조용합판 또는 구조용OSB"를 요구한다는 내용을 2차 자료에서 확인했다.',
  ),

  /** 전단벽 가장자리 못박기 간격 mm (소규모건축기준 규정값) */
  edgeNailSpacing: sec(
    150,
    C_SMALL,
    '전단벽 못박기',
    '"판재의 가장자리에는 150mm, 내부에는 300mm 이하의 간격으로 8d 못을 사용하여 못박기한다" ' +
      '규정을 2차 자료에서 확인했다.',
  ),

  /** 전단벽 내부(중간) 못박기 간격 mm */
  fieldNailSpacing: sec(300, C_SMALL, '전단벽 못박기', '위와 같은 출처.'),

  /** 전단벽 덮개 못 규격 */
  sheathingNail: sec('8d', C_SMALL, '전단벽 못박기', '위와 같은 출처.'),

  /** 전단벽 최소 길이 mm — 이보다 짧은 벽은 전단벽으로 산정하지 않는다 */
  minLength: def(
    600,
    C_SMALL,
    '전단벽 최소길이',
    '짧은 벽체는 전도에 지배되어 전단벽으로서의 기여를 기대하기 어렵다. ' + UNVERIFIED,
  ),

  /** 전단벽 최대 형상비 (높이/길이) */
  maxAspectRatio: def(
    3.5,
    C_SMALL,
    '전단벽 형상비',
    '높이/길이 비가 이 값을 넘으면 전단벽으로 인정하지 않거나 강도를 저감한다. ' + UNVERIFIED,
  ),

  /** 개구부가 있는 벽체는 간이설계법 적용 대상이 아님 */
  simplifiedMethodRequiresNoOpening: sec(
    true,
    C_SMALL,
    '전단벽 적용조건',
    '"전단벽체의 경계가 모두 목골조 또는 세부목골조이고 개구부가 없을 때 적용한다"를 ' +
      '2차 자료에서 확인했다. 개구부가 있는 벽체는 개구부를 제외한 전단벽 구간(wall pier)으로 ' +
      '분할해 산정하거나 별도 해석이 필요하다.',
  ),

  /** 계수는 건물 전체에 동일한 값을 사용해야 한다 */
  factorsUniformAcrossBuilding: sec(
    true,
    C_SMALL,
    '전단벽 적용조건',
    '"목질판재계수, 못간격계수, 판재중깃보강계수는 건물 전체에 동일한 값을 써야 한다"를 ' +
      '2차 자료에서 확인했다. 이 시뮬레이터는 이 조건 위반을 검토항목으로 보고한다.',
  ),
} as const;

// ═════════════════════════════════════════════════════════════
// 5. 못 · 접합부
// ═════════════════════════════════════════════════════════════

export interface NailSpec {
  /** 북미 d 규격 표기 */
  id: string;
  /** KS F 4505 철못 대응 표기 */
  ks: string;
  /** 축 직경 mm */
  diameter: number;
  /** 길이 mm */
  length: number;
}

export const NAILS = {
  specs: def(
    [
      { id: '6d', ks: 'CN50', diameter: 2.87, length: 50.8 },
      { id: '8d', ks: 'CN65', diameter: 3.33, length: 63.5 },
      { id: '10d', ks: 'CN75', diameter: 3.76, length: 76.2 },
      { id: '16d', ks: 'CN90', diameter: 4.11, length: 88.9 },
    ] as NailSpec[],
    C_JOINT,
    '못 규격',
    '북미 d 규격 보통못(common nail)의 직경·길이와 KS F 4505 철못 규격의 통용 대응표. ' +
      'KDS 41 50 30 의 못 규격표 및 규격별 기준설계강도로 대조해야 한다. ' +
      UNVERIFIED,
  ),

  /** 하중방향 못 간 최소 간격 (못직경 D 배수) */
  minSpacingInRow: def(15, C_JOINT, '못접합 간격', '하중방향 열 내 간격 >= 15D. ' + UNVERIFIED),
  /** 열 간 최소 간격 (D 배수) */
  minRowSpacing: def(5, C_JOINT, '못접합 간격', '열 간격 >= 5D. ' + UNVERIFIED),
  /** 최소 끝면거리 (D 배수) */
  minEndDistance: def(15, C_JOINT, '못접합 간격', '끝면거리 >= 15D. ' + UNVERIFIED),
  /** 최소 측면거리 (D 배수) */
  minEdgeDistance: def(5, C_JOINT, '못접합 간격', '측면거리 >= 5D. ' + UNVERIFIED),

  /** 주부재 최소 관통깊이 (D 배수) */
  minPenetration: def(
    10,
    C_JOINT,
    '관통깊이',
    '못이 주부재에 박혀 들어가는 깊이 >= 10D. 미달 시 설계강도를 저감한다. ' + UNVERIFIED,
  ),

  /** 못 1본 기준 설계전단강도 N — 직경별 (측면하중) */
  lateralCapacityByDiameter: def(
    [
      { diameter: 2.87, Z: 420 },
      { diameter: 3.33, Z: 520 },
      { diameter: 3.76, Z: 640 },
      { diameter: 4.11, Z: 760 },
    ],
    C_JOINT,
    '못접합부 기준설계강도',
    '못 1본의 측면하중 기준설계강도 Z 자리표시값(SPF 급 수종, 단일전단면 기준). ' +
      'KDS 41 50 30 의 항복이론식(항복모드 Im/Is/II/IIIm/IIIs/IV) 또는 ' +
      '규격별 기준설계강도표로 교체해야 한다. ' +
      UNVERIFIED,
  ),
} as const;

/** 부위별 못박기표 (nailing schedule) */
export interface NailingRule {
  /** 접합 부위 식별자 */
  joint: string;
  nail: string;
  /** 개수(정수) 또는 간격(mm) */
  count?: number;
  spacing?: number;
  rows?: number;
  /** 못박기 방식 */
  method: 'END' | 'TOE' | 'FACE';
  description: string;
}

export const NAILING_SCHEDULE = def(
  [
    {
      joint: 'STUD_TO_PLATE_END',
      nail: '16d',
      count: 2,
      method: 'END',
      description: '스터드 → 깔도리 (마구리 못박기)',
    },
    {
      joint: 'STUD_TO_PLATE_TOE',
      nail: '8d',
      count: 4,
      method: 'TOE',
      description: '스터드 → 깔도리 (엇비슷 못박기, 마구리 못박기 불가 시)',
    },
    {
      joint: 'DOUBLE_TOP_PLATE',
      nail: '16d',
      spacing: 600,
      method: 'FACE',
      description: '이중 상부 깔도리 상호 결합',
    },
    {
      joint: 'SOLE_PLATE_TO_FLOOR',
      nail: '16d',
      spacing: 400,
      method: 'FACE',
      description: '하부 깔도리 → 바닥 골조(장선/테두리장선)',
    },
    {
      joint: 'CORNER_STUD_STITCH',
      nail: '16d',
      spacing: 300,
      method: 'FACE',
      description: '코너 스터드 상호 결합',
    },
    {
      joint: 'HEADER_PLY',
      nail: '16d',
      spacing: 400,
      rows: 2,
      method: 'FACE',
      description: '헤더 겹부재 상호 결합 (2열 엇갈림)',
    },
    {
      joint: 'HEADER_TO_KING',
      nail: '16d',
      count: 3,
      method: 'END',
      description: '헤더 → 킹스터드',
    },
    {
      joint: 'TRIMMER_TO_KING',
      nail: '16d',
      spacing: 400,
      method: 'FACE',
      description: '트리머 → 킹스터드',
    },
    {
      joint: 'LADDER_BLOCK',
      nail: '16d',
      count: 2,
      method: 'END',
      description: '래더 블로킹 → 외벽 스터드',
    },
    {
      joint: 'SHEATHING_EDGE',
      nail: '8d',
      spacing: 150,
      method: 'FACE',
      description: '구조용 목질판재 가장자리',
    },
    {
      joint: 'SHEATHING_FIELD',
      nail: '8d',
      spacing: 300,
      method: 'FACE',
      description: '구조용 목질판재 내부(중간 지지재)',
    },
    {
      joint: 'JOIST_TO_PLATE',
      nail: '8d',
      count: 3,
      method: 'TOE',
      description: '장선 → 깔도리',
    },
    {
      joint: 'RAFTER_TO_PLATE',
      nail: '8d',
      count: 3,
      method: 'TOE',
      description: '서까래 → 깔도리 (별도 철물 보강 권장)',
    },
    {
      joint: 'RIM_JOIST_TO_JOIST',
      nail: '16d',
      count: 3,
      method: 'END',
      description: '테두리장선 → 장선',
    },
  ] as NailingRule[],
  C_JOINT,
  '못박기표',
  '부위별 못박기 규격·개수·간격의 자리표시표. ' +
    'KDS 41 50 70 / 41 50 30 의 못박기표로 전수 대조해야 한다. ' +
    UNVERIFIED,
);

// ═════════════════════════════════════════════════════════════
// 6. 정착 (앵커볼트 · 홀드다운)
// ═════════════════════════════════════════════════════════════

export const ANCHORAGE = {
  /** 앵커볼트 최대 간격 mm */
  maxAnchorSpacing: def(1800, C_SMALL, '토대 정착', UNVERIFIED),
  /** 앵커볼트 최소 직경 mm */
  minAnchorDiameter: def(12, C_SMALL, '토대 정착', UNVERIFIED),
  /** 앵커볼트 콘크리트 최소 매입깊이 mm */
  minAnchorEmbedment: def(180, C_SMALL, '토대 정착', UNVERIFIED),
  /** 벽체 단부·이음부에서 앵커볼트 최대 이격 mm */
  maxAnchorFromWallEnd: def(
    300,
    C_SMALL,
    '토대 정착',
    '하부 깔도리 단부와 이음부 근처에는 반드시 앵커볼트를 둔다. ' + UNVERIFIED,
  ),
  /** 전단벽 단부 홀드다운 필요 판정 기준 — 단부 인장력 N */
  holdDownRequiredTension: def(
    5000,
    C_SMALL,
    '전단벽 정착',
    '전도모멘트에 의한 전단벽 단부 인장력이 이 값을 넘으면 홀드다운(인장철물)을 둔다. ' +
      '실제로는 앵커볼트 인발저항과 비교해 판정해야 한다. ' +
      UNVERIFIED,
  ),
} as const;

// ═════════════════════════════════════════════════════════════
// 7. 바닥 · 지붕 골조
// ═════════════════════════════════════════════════════════════

export const FLOOR = {
  joistSpacingOptions: def([300, 400, 406, 450, 500, 600, 610], C_LIGHT, '바닥 골조', UNVERIFIED),
  maxJoistSpacing: def(610, C_LIGHT, '바닥 골조', UNVERIFIED),
  /** 장선 춤 대비 최대 스팬 계수 — 스팬 <= factor × d */
  maxSpanToDepth: def(
    24,
    C_LIGHT,
    '장선 스팬',
    '장선 스팬의 개략 상한을 춤의 배수로 둔 자리표시값. ' +
      'KDS 41 50 70 의 장선 스팬표 또는 휨·전단·처짐 검토로 확정해야 한다. ' +
      UNVERIFIED,
  ),
  /** 처짐 한계 (활하중) — 스팬/L */
  liveDeflectionLimit: def(360, 'KDS 41 50 05', '사용성', '활하중 처짐 <= L/360. ' + UNVERIFIED),
  /** 처짐 한계 (전하중) */
  totalDeflectionLimit: def(240, 'KDS 41 50 05', '사용성', '전하중 처짐 <= L/240. ' + UNVERIFIED),
  /** 블로킹(중간 보강) 최대 간격 mm */
  blockingSpacing: def(2400, C_LIGHT, '바닥 골조', UNVERIFIED),
  /** 장선 최소 지지(걸침) 길이 mm */
  minBearingLength: def(38, C_LIGHT, '바닥 골조', UNVERIFIED),
} as const;

export const ROOF = {
  rafterSpacingOptions: def([400, 406, 450, 500, 600, 610], C_LIGHT, '지붕 골조', UNVERIFIED),
  maxRafterSpacing: def(610, C_LIGHT, '지붕 골조', UNVERIFIED),
  /** 지붕 물매 범위 (경사: 수직/수평) */
  minPitch: def(0.1, C_LIGHT, '지붕 물매', UNVERIFIED),
  maxPitch: def(1.2, C_LIGHT, '지붕 물매', UNVERIFIED),
  /** 서까래 최소 지지 길이 mm */
  minBearingLength: def(38, C_LIGHT, '지붕 골조', UNVERIFIED),
  /**
   * 버드마우스 따냄 깊이의 상한 — 서까래 춤에 대한 비율.
   *
   * 자리받침을 깊이 따내면 남는 단면이 줄어 서까래 끝에서 전단에 진다.
   * 관행은 춤의 1/3 이고, 따냄 깊이는 자리받침 길이 × 물매로 정해지므로
   * 이 상한이 곧 자리받침 길이의 상한이 된다.
   */
  maxBirdsmouthRatio: def(
    1 / 3,
    C_LIGHT,
    '지붕 골조',
    '버드마우스 따냄 깊이 상한(춤의 1/3) 관행값. ' + UNVERIFIED,
  ),
} as const;

export const DIAPHRAGM = {
  /** 바닥·지붕 다이어프램 단위 허용전단력 N/mm */
  unitShearCapacity: def(
    4.0,
    C_SMALL,
    '다이어프램',
    '중깃보강 다이어프램(11mm 구조용합판, 8d, 가장자리 150mm)의 단위길이 허용전단력 ' +
      '자리표시값. ' + UNVERIFIED,
  ),
  /** 다이어프램 최대 형상비 (장변/단변) */
  maxAspectRatio: def(4.0, C_SMALL, '다이어프램', UNVERIFIED),
} as const;

// ═════════════════════════════════════════════════════════════
// 8. 적용범위 제한
// ═════════════════════════════════════════════════════════════


// ═════════════════════════════════════════════════════════════
// 9. 캐나다우드 한국 표준상세에서 읽은 값
//
//    기준 원문이 아니라 업계 표준상세집이다. 원문검증은 아니지만
//    실무관행값보다는 근거가 분명하므로 2차출처로 둔다.
//    도면번호를 그대로 남겨 두어 역추적할 수 있게 한다.
// ═════════════════════════════════════════════════════════════

export const DETAIL = {
  /** 전단벽 덮개 (D830.01) */
  shearPanel: {
    /** 구조용목질판재 최소 두께 mm */
    minThickness: cwd(9.5, 'D830.01'),
    /** 판재 모서리 못 — 6d @150 */
    edgeNail: cwd({ nail: '6d', spacing: 150 }, 'D830.01'),
    /** 판재 내부(중간 중깃) 못 — 6d @300 */
    fieldNail: cwd({ nail: '6d', spacing: 300 }, 'D830.01'),
    /** 브레이싱(LIB) 대안 — 19x89 목재 또는 메탈 스트립, 각 스터드·깔도리에 2-8d */
    letInBracing: cwd(
      { section: '19x89', nail: '8d', count: 2 },
      'D830.01',
      '구조용목질판재 대신 쓰는 대각 브레이싱.',
    ),
  },

  /** 모서리벽 (D830.08) — 코너 스터드 상호 결합 */
  cornerWall: {
    stitchNail: cwd({ nail: '16d', spacing: 300 }, 'D830.08'),
    /** 안 모서리에는 석고보드 고정용 블록킹을 둔다 */
    insideCornerBlocking: cwd(true, 'D830.08'),
  },

  /** 전단벽 ↔ 바닥·천장 장선 접합 (D830.09, D830.10) */
  shearWallToJoist: {
    /** 덮개 → 끝막이/옆막이 장선 */
    sheathingToRim: cwd({ nail: '8d', spacing: 150 }, 'D830.09'),
    /** 깔도리 → 장선·블록킹 */
    plateToJoist: cwd({ nail: '16d', count: 3, spacing: 400 }, 'D830.09'),
    /** 장선이 전단벽과 나란할 때 전단벽을 따라 블록킹을 넣는다 */
    blockingAlongWall: cwd(true, 'D830.09'),
    /** 장선이 전단벽과 직각일 때 블록킹 간격 */
    blockingSpacing: cwd(400, 'D830.10'),
  },

  /**
   * 대체전단벽 (ABW) 최소 나비 (D830.02)
   * 내진설계범주 A·B·C, 풍속 35m/s 기준. 벽 높이별 최소 나비와 홀드다운 강도.
   */
  alternateBracedWall: cwd(
    [
      { height: 2440, minWidth: 710, holdDown1F: 8010, holdDown2F: 13350 },
      { height: 2740, minWidth: 810, holdDown1F: 8010, holdDown2F: 13350 },
      { height: 3050, minWidth: 860, holdDown1F: 8010, holdDown2F: 13350 },
      { height: 3350, minWidth: 970, holdDown1F: 8900, holdDown2F: 14680 },
      { height: 3660, minWidth: 1070, holdDown1F: 9790, holdDown2F: 16010 },
    ],
    'D830.02',
    '1층 건물의 1층 / 2층 건물의 1층 홀드다운 강도(N).',
  ),

  /** 대체전단벽 시공 조건 (D830.02) */
  abwDetail: {
    minStudCount: cwd(2, 'D830.02', '38x89 이상 스터드 2개 이상.'),
    edgeNail1F: cwd({ nail: '8d', spacing: 150 }, 'D830.02', '1층 건물의 1층.'),
    edgeNail2F: cwd({ nail: '8d', spacing: 100 }, 'D830.02', '2층 건물의 1층.'),
    fieldNail: cwd({ nail: '8d', spacing: 150 }, 'D830.02'),
    anchorBoltDiameter: cwd(12, 'D830.02'),
    anchorBoltCount: cwd(2, 'D830.02'),
    anchorFromEndMin: cwd(150, 'D830.02'),
    anchorFromEndMax: cwd(300, 'D830.02'),
  },

  /** 포털 프레임 (D830.03 ~ D830.05) — 아주 큰 개구부 주변 골조 */
  portalFrame: {
    /** 개구부 옆 벽 나비 상한 — 이보다 좁으면 포털 프레임으로 가야 한다 */
    maxPierWidth1F: cwd(400, 'D830.03', '1층 건물의 1층.'),
    maxPierWidth2F: cwd(600, 'D830.03', '2층 건물의 1층.'),
    minHeaderSection: cwd({ b: 76, d: 286 }, 'D830.03'),
    strapForce: cwd(4450, 'D830.03', '구조용목질판재 반대편에 거는 스트랩.'),
    holdDownForce: cwd(18680, 'D830.03'),
    anchorBoltDiameter: cwd(16, 'D830.03'),
    sheathingNail: cwd({ nail: '8d', grid: 76 }, 'D830.03', '헤더 위로 연장된 판재를 모눈형태로 고정.'),
    postPlies: cwd(2, 'D830.03', '조립 기둥 2-38x89 이상.'),
    headerToKingStud: cwd({ nail: '16d', count: 6 }, 'D830.05'),
  },

  /** 홀드다운 배치 (D830.12) */
  holdDown: {
    /** 전단벽 끝면·덮개 모서리·홀드다운을 일직선으로 맞춘다 */
    alignWithPanelEdge: cwd(true, 'D830.12'),
    /** 위아래 층의 홀드다운을 같은 기둥에 맞춘다 */
    stackAcrossStoreys: cwd(true, 'D830.12'),
  },

  /** 연속적 하중 전달 경로에 쓰는 연결철물 (D831.01 ~ D831.04) */
  connectors: cwd(
    [
      { joint: 'RAFTER_TO_TOP_PLATE', hardware: '허리케인 타이', detail: 'D831.02' },
      { joint: 'TOP_PLATE_TO_STUD', hardware: '스터드 플레이트 타이', detail: 'D831.02' },
      { joint: 'STOREY_TO_STOREY', hardware: '스트랩 타이 / 트위스티드 스트랩 / 플로어 타이 앵커', detail: 'D831.03' },
      { joint: 'TOP_PLATE_TO_RIM_JOIST', hardware: '전단 플레이트', detail: 'D831.03' },
      { joint: 'STUD_TO_SILL', hardware: '스터드 플레이트 타이', detail: 'D831.04' },
      { joint: 'SILL_TO_FOUNDATION', hardware: '토대 앵커', detail: 'D831.04' },
      { joint: 'SHEAR_WALL_END', hardware: '홀드다운 / 스트랩 타이 홀드다운', detail: 'D831.04' },
    ],
    'D831.01',
    '지붕에서 기초까지 끊기지 않는 하중 전달 경로를 만드는 철물 목록.',
  ),

  /**
   * 내화·차음 벽체 구성 (D710.01 ~ D710.03)
   * 한국건설기술연구원 인정구조. 인정번호와 유효기간은 도면 작성 시점 기준이므로
   * 실제 적용 전에 현행 인정 여부를 확인해야 한다.
   */
  ratedWalls: cwd(
    [
      {
        kind: 'SINGLE' as const,
        label: '일반벽체 (내력벽)',
        detail: 'D710.01',
        fireRating: '1시간',
        soundGrade: 3,
        fireCert: 'WS11-0719-2 / L-W12DI-1',
        soundCert: 'AS09-0515-1c / L-W12DIA',
        studSection: '38x89',
        maxStudSpacing: 600,
        boardThickness: 12.5,
        boardLayersPerSide: 2,
        insulationThickness: 89,
        resilientChannelSpacing: 600,
      },
      {
        kind: 'STAGGERED' as const,
        label: '엇갈린 벽체 (내력벽)',
        detail: 'D710.02',
        fireRating: '1시간',
        soundGrade: 1,
        fireCert: 'WS11-0719-3 / L-W12DSSI-1',
        soundCert: 'AS09-0515-2c / L-W12DSSIA',
        studSection: '38x89',
        maxStudSpacing: 600,
        boardThickness: 12.5,
        boardLayersPerSide: 2,
        insulationThickness: 89,
        resilientChannelSpacing: 600,
      },
      {
        kind: 'DOUBLE' as const,
        label: '이중벽체 (내력벽)',
        detail: 'D710.03',
        fireRating: '1시간',
        soundGrade: 1,
        fireCert: 'WS11-0719-4 / L-W12DDSI-1',
        soundCert: 'AS09-0515-3c / L-W12DDSIA',
        studSection: '38x89',
        maxStudSpacing: 600,
        boardThickness: 12.5,
        boardLayersPerSide: 2,
        insulationThickness: 89,
        /** 두 벽체 사이 띄움 mm */
        wytheGap: 25,
      },
    ],
    'D710.01',
    '인정번호·유효기간은 도면 작성 시점의 것이다. 현행 인정 여부를 반드시 다시 확인해야 한다.',
  ),

  /** 문 개구부 (D640.01) — 문짝과 R.O. 는 다르다 */
  doorOpening: {
    /** 문짝 양옆 사이드 잼 두께 mm */
    jambThickness: cwd(19, 'D640.01'),
    /** 잼과 골조 사이 쐐기 여유 mm (한쪽) */
    shimGap: cwd(10, 'D640.01'),
  },

  /** 목조바닥 온돌 구성 (D621.01) */
  ondolOnTimberFloor: cwd(
    [
      { layer: '마감재 (온돌마루 / 장판 / 타일)', thickness: 0 },
      { layer: '시멘트 레벨링 몰탈', thickness: 56 },
      { layer: '난방관', thickness: 0 },
      { layer: '압축 스티로폼 w/ 와이어 메시', thickness: 20 },
      { layer: '바닥덮개', thickness: 0 },
    ],
    'D621.01',
    '습식 온돌. 바닥 고정하중 산정에 쓴다.',
  ),
} as const;

export const SCOPE = {
  /** 간이설계법(소규모건축구조기준) 적용 최대 층수 */
  maxStoreys: def(
    3,
    C_SMALL,
    '적용범위',
    '소규모건축구조기준의 적용 층수 상한. 초과 시 일반 구조기준에 따른 구조해석이 필요하다. ' +
      UNVERIFIED,
  ),
  /** 최대 처마높이 mm */
  maxEaveHeight: def(10000, C_SMALL, '적용범위', UNVERIFIED),
  /** 최대 연면적 m^2 */
  maxTotalFloorArea: def(500, C_SMALL, '적용범위', UNVERIFIED),
  /** 최대 1개층 바닥면적 m^2 */
  maxStoreyArea: def(200, C_SMALL, '적용범위', UNVERIFIED),
} as const;

// ═════════════════════════════════════════════════════════════
// 8-b. 모듈러
// ═════════════════════════════════════════════════════════════

export interface ModuleWidthPreset {
  /** 모듈 폭 mm (운송 시 차폭이 되는 짧은 변) */
  value: number;
  /** 운송 구분 */
  transport: string;
  /** 도로 운행허가 필요 여부 */
  permitRequired: boolean;
}

export const MODULAR = {
  /**
   * 모듈 폭 프리셋 — 운송 한계에서 역산한 고정값.
   * 폭은 트럭 적재폭이 결정하므로 자유 입력이 아니라 선택값으로 둔다.
   */
  widthPresets: def(
    [
      { value: 2400, transport: '일반 트럭', permitRequired: false },
      { value: 2700, transport: '제한차량 운행허가', permitRequired: true },
      { value: 3000, transport: '제한차량 운행허가', permitRequired: true },
      { value: 3300, transport: '제한차량 운행허가', permitRequired: true },
      { value: 3500, transport: '특수운송', permitRequired: true },
    ] as ModuleWidthPreset[],
    '도로법 시행령 (운행제한)',
    '제한차량 기준',
    '도로법상 차량 폭 2.5m 를 넘으면 제한차량 운행허가가 필요하다는 통용 기준에서 ' +
      '역산한 모듈 폭 프리셋이다. 실제 허가 기준·절차와 노선별 제약은 ' +
      '도로관리청 기준으로 확인해야 한다. ' +
      UNVERIFIED,
  ),

  /** 모듈 길이 스냅 단위 — 스터드 간격 배수로 맞춰 자투리를 줄인다 */
  lengthSnapToStudSpacing: def(
    true,
    C_LIGHT,
    '모듈 길이',
    '모듈 길이를 스터드 간격의 배수로 맞추면 단부 자투리 스터드가 줄어든다. ' +
      '기준 규정이 아니라 시공 효율을 위한 관행이다.',
  ),

  /** 모듈 최소 길이 mm */
  minLength: def(2400, C_LIGHT, '모듈 길이', '거주 가능한 최소 모듈 길이. ' + UNVERIFIED),

  /** 모듈 간 바닥 레벨 허용오차 mm */
  levelTolerance: def(
    5,
    C_LIGHT,
    '모듈 설치',
    '인접 모듈 바닥 레벨 차이 허용값. 초과 시 전단 전달이 불확실해진다. ' + UNVERIFIED,
  ),
} as const;

// ═════════════════════════════════════════════════════════════
// 9. 검증 상태 집계
// ═════════════════════════════════════════════════════════════

export interface AuditEntry {
  path: string;
  code: string;
  clause?: string;
  verification: string;
  note?: string;
}

function isSourced(x: unknown): x is Sourced<unknown> {
  return (
    typeof x === 'object' &&
    x !== null &&
    'value' in x &&
    'code' in x &&
    'verification' in x
  );
}

/** 이 파일의 모든 기준값을 훑어 검증상태를 집계한다. */
export function audit(): {
  entries: AuditEntry[];
  counts: Record<string, number>;
  verifiedRatio: number;
} {
  const entries: AuditEntry[] = [];

  const roots: Record<string, unknown> = {
    TERMS,
    MODULAR,
    WALL,
    JUNCTION,
    OPENING,
    DETAIL,
    SHEAR_WALL,
    NAILS,
    NAILING_SCHEDULE,
    ANCHORAGE,
    FLOOR,
    ROOF,
    DIAPHRAGM,
    SCOPE,
  };

  const walk = (node: unknown, path: string, depth: number): void => {
    if (depth > 6) return;
    if (isSourced(node)) {
      entries.push({
        path,
        code: node.code,
        clause: node.clause,
        verification: node.verification,
        note: node.note,
      });
      return;
    }
    if (typeof node === 'object' && node !== null && !Array.isArray(node)) {
      for (const [k, child] of Object.entries(node)) {
        walk(child, path ? `${path}.${k}` : k, depth + 1);
      }
    }
  };

  for (const [k, node] of Object.entries(roots)) walk(node, k, 0);

  const counts: Record<string, number> = {};
  for (const e of entries) counts[e.verification] = (counts[e.verification] ?? 0) + 1;

  const verified = entries.filter((e) => e.verification === 'code-verified').length;

  return {
    entries,
    counts,
    verifiedRatio: entries.length === 0 ? 0 : verified / entries.length,
  };
}

/** 기준 원문 대조가 끝나지 않은 값 목록 */
export function unverifiedValues(): AuditEntry[] {
  return audit().entries.filter((e) => e.verification !== 'code-verified');
}

export { isCodeVerified };
