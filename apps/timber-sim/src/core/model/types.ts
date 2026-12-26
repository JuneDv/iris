/**
 * 설계 모델 타입 정의
 *
 * 좌표계: 평면 x(동) / y(북) / z(상). 단위 mm.
 * 벽은 중심선(centerline)으로 입력하고, 두께는 스터드 단면에서 유도한다.
 */

import type { SectionId, SpeciesGroup, Grade } from '../lumber';
import type { CornerDetail, TeeDetail } from '../kds/code-data';

// ─────────────────────────────────────────────────────────────
// 기하 기본형
// ─────────────────────────────────────────────────────────────

export interface Pt {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const pt = (x: number, y: number): Pt => ({ x, y });
export const vec3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

// ─────────────────────────────────────────────────────────────
// 벽체
// ─────────────────────────────────────────────────────────────

export type WallRole =
  /** 외벽 내력벽 */
  | 'EXTERIOR_BEARING'
  /** 내부 내력벽 */
  | 'INTERIOR_BEARING'
  /** 비내력 칸막이벽 */
  | 'PARTITION';

/**
 * 개구부 종류
 *   DOOR   문 — 문틀과 문짝이 달린다
 *   WINDOW 창 — 창대가 생기고 유리가 들어간다
 *   CASED  개구부 — 문짝 없이 뚫어 두는 자리. 거실·식당 사이처럼
 *          공간을 트되 벽은 남기는 곳에 쓴다. 골조는 문과 같고
 *          (헤더·킹·트리머·상부 크리플) 창대와 문짝만 없다.
 */
export type OpeningKind = 'DOOR' | 'WINDOW' | 'CASED';

export const OPENING_LABEL: Record<OpeningKind, string> = {
  DOOR: '문',
  WINDOW: '창',
  CASED: '개구부',
};

/** 경첩이 달린 쪽 — 벽 시작점에 가까운 쪽이 START */
export type Hinge = 'START' | 'END';
/** 어느 쪽으로 열리는가 — 벽 법선(진행방향 왼쪽)이 POS */
export type Swing = 'POS' | 'NEG';

export interface Opening {
  id: string;
  kind: OpeningKind;
  /** 벽 시작점으로부터 개구부 좌측까지의 거리 mm (중심선 따라) */
  offset: number;
  width: number;
  /** 바닥(벽 하단)에서 개구부 하단까지 mm. 문은 0 */
  sillHeight: number;
  height: number;
  /** 문만 쓴다. 없으면 START */
  hinge?: Hinge;
  /** 문만 쓴다. 없으면 POS */
  swing?: Swing;
}

export interface SheathingSpec {
  /** 구조용 목질판재 두께 mm */
  thickness: number;
  material: 'PLYWOOD' | 'OSB';
  /** 덮개 설치 면 */
  sides: 'ONE' | 'BOTH';
  /** 가장자리 못박기 간격 mm */
  edgeNailSpacing: number;
  /** 내부 못박기 간격 mm */
  fieldNailSpacing: number;
  /** 못 규격 (예: '8d') */
  nail: string;
  /** 판재 가장자리 중깃(블로킹) 보강 유무 */
  blocked: boolean;
}

export interface WallSpec {
  id: string;
  /** 중심선 시작점 */
  start: Pt;
  /** 중심선 끝점 */
  end: Pt;
  role: WallRole;
  studSection: SectionId;
  /** 스터드 간격 mm */
  studSpacing: number;
  /** 전단벽으로 산정할지 여부 */
  isShearWall: boolean;
  sheathing?: SheathingSpec;
  openings: Opening[];
  /** 모듈러 유닛 식별자 (모듈러 모드에서 채워짐) */
  unitId?: string;
}

// ─────────────────────────────────────────────────────────────
// 층 · 건물
// ─────────────────────────────────────────────────────────────

export interface StoreySpec {
  index: number;
  name: string;
  /** 해당 층 바닥 상단 레벨 mm */
  elevation: number;
  /** 벽 높이 (하부 깔도리 하단 ~ 상부 깔도리 상단) mm */
  wallHeight: number;
  walls: WallSpec[];
  floor?: FloorSpec;
  /** 모듈러: 바닥 골조를 유닛별로 따로 생성 (공장에서 모듈마다 바닥 카세트를 짠다) */
  floorByUnit?: boolean;
  /** 모듈러: 유닛별 바닥 사양. 없으면 floor 를 쓴다. */
  floorSpecByUnit?: Record<string, FloorSpec>;
}

export type JoistDirection = 'X' | 'Y';

export interface FloorSpec {
  joistSection: SectionId;
  joistSpacing: number;
  /** 장선이 걸쳐지는 방향 (장선 길이방향) */
  direction: JoistDirection;
  /** 바닥 덮개 두께 mm */
  sheathingThickness: number;
}

export type RoofKind = 'GABLE' | 'FLAT' | 'SHED' | 'NONE';

export interface RoofSpec {
  kind: RoofKind;
  /** 물매 (수직/수평) */
  pitch: number;
  rafterSection: SectionId;
  rafterSpacing: number;
  /** 처마 내밀기 mm */
  overhang: number;
  /** 용마루 방향 */
  ridgeDirection: JoistDirection;
  sheathingThickness: number;
}

export interface MaterialSpec {
  species: SpeciesGroup;
  grade: Grade;
}

export interface JunctionPreferences {
  corner: CornerDetail;
  tee: TeeDetail;
}

export interface LoadSpec {
  /** 바닥 고정하중 kN/m^2 */
  floorDead: number;
  /** 바닥 활하중 kN/m^2 */
  floorLive: number;
  /** 지붕 고정하중 kN/m^2 */
  roofDead: number;
  /** 지붕 활하중(적설 포함) kN/m^2 */
  roofLive: number;
  /** 기본풍속 m/s (KDS 41 12 00) */
  basicWindSpeed: number;
  /** 지반가속도계수 S (KDS 41 17 00) */
  seismicS: number;
  /** 지반종류 */
  siteClass: 'S1' | 'S2' | 'S3' | 'S4' | 'S5';
  /** 중요도계수 */
  importanceFactor: number;
}

export interface BuildingSpec {
  name: string;
  storeys: StoreySpec[];
  /** 건물 전체 지붕 (모듈별 지붕을 쓰지 않을 때) */
  roof: RoofSpec;
  /** 모듈러: 유닛별 지붕. 있으면 모듈마다 따로 지붕을 올린다. */
  roofByUnit?: Record<string, RoofSpec>;
  material: MaterialSpec;
  junctions: JunctionPreferences;
  loads: LoadSpec;
  /** 모듈러 설계 모드 */
  modular?: ModularSpec;
}

// ─────────────────────────────────────────────────────────────
// 모듈러
// ─────────────────────────────────────────────────────────────

export interface TransportLimits {
  /** 운송 가능 최대 폭 mm */
  maxWidth: number;
  /** 최대 길이 mm */
  maxLength: number;
  /** 최대 높이 mm */
  maxHeight: number;
  /** 최대 중량 N */
  maxWeight: number;
}

export type ModuleJoinMethod =
  /** 볼트 체결판 */
  | 'BOLTED_PLATE'
  /** 인장스트랩 */
  | 'STRAP'
  /** 목재나사 */
  | 'SCREW';

export interface ModuleUnit {
  id: string;
  storey: number;
  ix: number;
  iy: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  wallIds: string[];
  /** 모듈 조립 모드에서 설계가 지정한 운송 폭 */
  declaredWidth?: number;
  /** 모듈 조립 모드에서 설계가 지정한 길이 */
  declaredLength?: number;
}

export interface ModularSpec {
  enabled: boolean;
  /**
   * 모듈 조립 모드: 미리 정의된 유닛.
   * 있으면 평면 분할 대신 이 유닛을 그대로 쓴다.
   */
  units?: ModuleUnit[];
  /** 유닛 분할선 — x 좌표 목록 (y축 방향 분할) */
  splitX: number[];
  /** 유닛 분할선 — y 좌표 목록 */
  splitY: number[];
  transport: TransportLimits;
  /** 유닛 간 접합 방식 */
  joinMethod: ModuleJoinMethod;
  /** 유닛 간 접합 철물 간격 mm */
  joinSpacing: number;
  /** 유닛 경계에서 각 유닛이 독립 벽체를 갖는지(이중벽) */
  doubleWallAtBoundary: boolean;
}

// ─────────────────────────────────────────────────────────────
// 생성된 골조 부재
// ─────────────────────────────────────────────────────────────

export type MemberKind =
  | 'STUD'
  | 'KING_STUD'
  | 'TRIMMER'
  | 'CRIPPLE_TOP'
  | 'CRIPPLE_BOTTOM'
  | 'CORNER_POST'
  | 'END_STUD'
  | 'TOP_PLATE'
  | 'BOTTOM_PLATE'
  | 'HEADER'
  | 'SILL'
  | 'BLOCKING'
  | 'LADDER_BLOCK'
  | 'JOIST'
  | 'RIM_JOIST'
  | 'FLOOR_BLOCKING'
  | 'RAFTER'
  | 'RIDGE_BOARD'
  | 'CEILING_JOIST'
  | 'COLLAR_TIE';

export const MEMBER_LABEL: Record<MemberKind, string> = {
  STUD: '스터드',
  KING_STUD: '킹스터드',
  TRIMMER: '트리머',
  CRIPPLE_TOP: '상부 크리플',
  CRIPPLE_BOTTOM: '하부 크리플',
  CORNER_POST: '코너 포스트',
  END_STUD: '단부 스터드',
  TOP_PLATE: '상부 깔도리',
  BOTTOM_PLATE: '하부 깔도리',
  HEADER: '헤더',
  SILL: '창대',
  BLOCKING: '블로킹',
  LADDER_BLOCK: '래더 블록',
  JOIST: '장선',
  RIM_JOIST: '테두리장선',
  FLOOR_BLOCKING: '바닥 블로킹',
  RAFTER: '서까래',
  RIDGE_BOARD: '용마루판',
  CEILING_JOIST: '천장장선',
  COLLAR_TIE: '칼라타이',
};

// ─────────────────────────────────────────────────────────────
// 재단 윤곽
// ─────────────────────────────────────────────────────────────

/** 윤곽이 곧게 관통하는 방향 — 'B' 두께 방향, 'D' 춤 방향 */
export type ExtrudeAxis = 'B' | 'D';

export interface Pt2 {
  x: number;
  y: number;
}

/**
 * 비스듬한 재단과 따냄을 담는 2D 윤곽.
 *
 * 톱이 부재를 가로질러 한 번 지나간 형상이라 단면의 한 방향으로는 곧게
 * 관통한다. 그래서 부재 형상은 "2D 윤곽을 그 방향으로 밀어낸 각기둥" 으로
 * 정확히 담긴다 — 오목한 버드마우스도 윤곽에서는 L 자 꺾임일 뿐이다.
 *
 * 좌표: x 는 축방향(0 ~ length), y 는 남은 단면축(중심 0).
 * 다루는 함수는 framing/profile.ts 에 모여 있다.
 */
export interface MemberProfile {
  extrude: ExtrudeAxis;
  /** 닫힌 윤곽 — 반시계 */
  outline: Pt2[];
}

/**
 * 3D 공간에 놓인 부재 하나.
 *
 * 형상은 축방향 길이 length, faceNormal 방향 두께 b, 나머지 방향 춤 d 의 직육면체.
 * origin 은 부재 단면 중심의 축방향 시작점.
 * 비스듬히 자르거나 따낸 부재는 `profile` 에 윤곽을 둔다.
 */
export interface Member {
  id: string;
  kind: MemberKind;
  section: SectionId;
  length: number;
  origin: Vec3;
  /** 길이방향 단위벡터 */
  axis: Vec3;
  /** 두께(b)방향 단위벡터. axis 와 직교 */
  faceNormal: Vec3;
  storey: number;
  wallId?: string;
  junctionId?: string;
  unitId?: string;
  /**
   * 재단 윤곽 — 비스듬한 끝면·따냄이 있을 때만 둔다. 없으면 직육면체다.
   *
   * `length` 는 재단 **전** 길이(가장 긴 점까지)를 그대로 쥔다. 정척 조합은
   * 그 길이로 해야 맞고, 실제 체적은 윤곽으로 센다. (framing/profile.ts)
   */
  profile?: MemberProfile;
  /** 설계 의도 메모 (접합부 상세 설명 등) */
  note?: string;
}

// ─────────────────────────────────────────────────────────────
// 접합부
// ─────────────────────────────────────────────────────────────

export type JunctionKind =
  /** 두 벽이 단부에서 꺾여 만나는 모서리 */
  | 'CORNER'
  /** 한 벽의 단부가 다른 벽의 중간에 붙는 T 교차 */
  | 'TEE'
  /** 두 벽이 중간에서 서로 가로지르는 십자 교차 */
  | 'CROSS'
  /** 두 벽이 단부에서 일직선으로 이어지는 이음 */
  | 'SPLICE'
  /** 3개 이상의 벽이 한 점에 모임 */
  | 'MULTI';

export const JUNCTION_LABEL: Record<JunctionKind, string> = {
  CORNER: '모서리(코너)',
  TEE: 'T 교차',
  CROSS: '십자 교차',
  SPLICE: '일직선 이음',
  MULTI: '다중 교차',
};

export type WallEndRef = 'START' | 'END' | 'MID';

export interface JunctionMember {
  wallId: string;
  /** 이 접합부가 벽의 어느 지점인지 */
  at: WallEndRef;
  /** 중심선 상의 위치 (0 ~ 벽길이) */
  station: number;
  /** 접합부에서 벽이 뻗어나가는 방향(단위벡터, 평면) */
  outward: Pt;
}

export interface Junction {
  id: string;
  kind: JunctionKind;
  position: Pt;
  storey: number;
  members: JunctionMember[];
  /** CORNER 인 경우 두 벽 사이 내각 (deg) */
  angleDeg?: number;
  /** 적용된 상세 공법 */
  detail?: CornerDetail | TeeDetail;
}

// ─────────────────────────────────────────────────────────────
// 생성 결과
// ─────────────────────────────────────────────────────────────

export interface FramingResult {
  members: Member[];
  junctions: Junction[];
  /** 생성 과정에서 기록된 경고 */
  warnings: string[];
}
