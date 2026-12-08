/**
 * 모듈 박스 — 공장 제작 단위
 *
 * 폭(width)  운송 차폭이 결정하므로 고정 프리셋에서 고른다.
 * 길이(length) 평면에 맞춰 자유 조정한다. 스터드 간격 배수로 스냅한다.
 * 높이        층고를 따른다.
 *
 * 모듈 박스는 "운송 외곽(shipping envelope)"이다.
 * 벽체는 그 안쪽에 들어가므로, 벽 중심선 사각형은 외곽에서 벽두께의 절반만큼 들여진다.
 * 모듈 두 개를 맞붙이면 경계에 각 모듈의 벽이 하나씩, 총 두 겹이 생긴다.
 */

import { MODULAR } from '../kds/code-data';
import { SECTIONS, type SectionId } from '../lumber';
import type {
  FloorSpec,
  JoistDirection,
  Opening,
  RoofKind,
  RoofSpec,
  SheathingSpec,
  WallRole,
  WallSpec,
} from '../model/types';

/** 모듈의 네 면 */
export type ModuleFace =
  /** 폭 방향 면 1 (운송 시 앞면) */
  | 'W1'
  /** 폭 방향 면 2 */
  | 'W2'
  /** 길이 방향 면 1 */
  | 'L1'
  /** 길이 방향 면 2 */
  | 'L2';

export const FACE_LABEL: Record<ModuleFace, string> = {
  W1: '폭면 ①',
  W2: '폭면 ②',
  L1: '길이면 ①',
  L2: '길이면 ②',
};

export interface ModuleOpening {
  id: string;
  face: ModuleFace;
  kind: 'DOOR' | 'WINDOW';
  /** 면 길이 대비 중심 위치 0~1 */
  position: number;
  width: number;
  sillHeight: number;
  height: number;
}

/** 모듈 안에서 방향을 가리키는 말 — 모듈을 회전해도 뜻이 변하지 않는다 */
export type ModuleAxis = 'LENGTH' | 'WIDTH';

export const AXIS_LABEL: Record<ModuleAxis, string> = {
  LENGTH: '길이 방향',
  WIDTH: '폭 방향',
};

export interface ModuleRoofSpec {
  kind: RoofKind;
  pitch: number;
  rafterSection: SectionId;
  rafterSpacing: number;
  overhang: number;
  /** 용마루가 모듈의 어느 방향으로 뻗는지 */
  ridgeAlong: ModuleAxis;
}

/**
 * 모듈 하나의 골조 사양.
 * 바닥판 → 벽체 → 지붕판을 쌓아 올리는 구성이라, 세 층 각각의 규격재를 따로 고른다.
 */
export interface ModuleFraming {
  /** 벽체 */
  studSection: SectionId;
  studSpacing: number;
  /** 바닥판 */
  joistSection: SectionId;
  joistSpacing: number;
  joistAlong: ModuleAxis;
  /** 지붕판 */
  roof: ModuleRoofSpec;
}

export interface ModuleBox {
  id: string;
  name: string;
  storey: number;
  /** 운송 외곽 좌하단 모서리 mm */
  x: number;
  y: number;
  /** 폭 — 프리셋 고정값 */
  width: number;
  /** 길이 — 조정 가능 */
  length: number;
  /** 폭이 놓인 축. 'X' 이면 width 가 x 방향 */
  widthAxis: 'X' | 'Y';
  openings: ModuleOpening[];
  /** 이 모듈의 골조 규격 — 모듈마다 다르게 쓸 수 있다 */
  framing: ModuleFraming;
}

export const DEFAULT_FRAMING: ModuleFraming = {
  studSection: '2x6',
  studSpacing: 406,
  joistSection: '2x10',
  joistSpacing: 406,
  joistAlong: 'WIDTH',
  roof: {
    kind: 'GABLE',
    pitch: 0.4,
    rafterSection: '2x8',
    rafterSpacing: 610,
    overhang: 450,
    ridgeAlong: 'LENGTH',
  },
};

/** 모듈 기준 방향을 전역 축으로 바꾼다 */
export function axisToGlobal(m: ModuleBox, a: ModuleAxis): JoistDirection {
  const lengthAxis: JoistDirection = m.widthAxis === 'X' ? 'Y' : 'X';
  const widthAxis: JoistDirection = m.widthAxis;
  return a === 'LENGTH' ? lengthAxis : widthAxis;
}

/** 모듈의 바닥판 사양 */
export function moduleFloorSpec(m: ModuleBox, sheathingThickness = 18): FloorSpec {
  return {
    joistSection: m.framing.joistSection,
    joistSpacing: m.framing.joistSpacing,
    direction: axisToGlobal(m, m.framing.joistAlong),
    sheathingThickness,
  };
}

/**
 * 모듈이 하나도 없을 때 쓰는 바닥판 사양.
 *
 * 모듈을 다 지우면 `mods[0]` 이 없어 설계가 터졌고, 예외가 상태 변경 안에서
 * 나는 바람에 삭제 단추가 말없이 먹통이 됐다. 기본 골조값으로 받아 둔다.
 */
export function defaultFloorSpec(sheathingThickness = 18): FloorSpec {
  return {
    joistSection: DEFAULT_FRAMING.joistSection,
    joistSpacing: DEFAULT_FRAMING.joistSpacing,
    // 모듈이 없으면 폭 방향도 없다 — 기본 배치(widthAxis 'X')로 본다
    direction: DEFAULT_FRAMING.joistAlong === 'LENGTH' ? 'Y' : 'X',
    sheathingThickness,
  };
}

/** 모듈의 지붕판 사양 */
export function moduleRoofSpec(m: ModuleBox, sheathingThickness = 11): RoofSpec {
  const r = m.framing.roof;
  return {
    kind: r.kind,
    pitch: r.pitch,
    rafterSection: r.rafterSection,
    rafterSpacing: r.rafterSpacing,
    overhang: r.overhang,
    ridgeDirection: axisToGlobal(m, r.ridgeAlong),
    sheathingThickness,
  };
}

// ─────────────────────────────────────────────────────────────
// 기하
// ─────────────────────────────────────────────────────────────

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 운송 외곽 사각형 */
export function footprint(m: ModuleBox): Rect {
  const w = m.widthAxis === 'X' ? m.width : m.length;
  const h = m.widthAxis === 'X' ? m.length : m.width;
  return { x0: m.x, y0: m.y, x1: m.x + w, y1: m.y + h };
}

export const footprintSize = (m: ModuleBox): { w: number; h: number } => {
  const f = footprint(m);
  return { w: f.x1 - f.x0, h: f.y1 - f.y0 };
};

/** 폭 프리셋 목록 */
export const widthPresets = () => MODULAR.widthPresets.value;

export function presetOf(width: number) {
  return widthPresets().find((p) => p.value === width);
}

/** 길이를 스터드 간격 배수로 스냅 */
export function snapLength(length: number, studSpacing: number): number {
  const min = MODULAR.minLength.value;
  if (!MODULAR.lengthSnapToStudSpacing.value) return Math.max(min, Math.round(length));
  const n = Math.max(1, Math.round(length / studSpacing));
  return Math.max(min, n * studSpacing);
}

/** 두 모듈이 겹치는지 (경계 접촉은 겹침이 아님) */
export function overlaps(a: ModuleBox, b: ModuleBox, tol = 1): boolean {
  const fa = footprint(a);
  const fb = footprint(b);
  return (
    fa.x0 < fb.x1 - tol &&
    fb.x0 < fa.x1 - tol &&
    fa.y0 < fb.y1 - tol &&
    fb.y0 < fa.y1 - tol
  );
}

export interface FaceAdjacency {
  /** 각 면이 다른 모듈과 맞닿아 있는지 */
  W1: boolean;
  W2: boolean;
  L1: boolean;
  L2: boolean;
}

/** 모듈 면별로 다른 모듈과 맞닿는지 판정 */
export function faceAdjacency(m: ModuleBox, all: ModuleBox[], tol = 1): FaceAdjacency {
  const f = footprint(m);
  const touches = (side: 'S' | 'N' | 'E' | 'W'): boolean =>
    all.some((o) => {
      if (o.id === m.id || o.storey !== m.storey) return false;
      const g = footprint(o);
      if (side === 'S') {
        return Math.abs(g.y1 - f.y0) <= tol && g.x0 < f.x1 - tol && f.x0 < g.x1 - tol;
      }
      if (side === 'N') {
        return Math.abs(g.y0 - f.y1) <= tol && g.x0 < f.x1 - tol && f.x0 < g.x1 - tol;
      }
      if (side === 'W') {
        return Math.abs(g.x1 - f.x0) <= tol && g.y0 < f.y1 - tol && f.y0 < g.y1 - tol;
      }
      return Math.abs(g.x0 - f.x1) <= tol && g.y0 < f.y1 - tol && f.y0 < g.y1 - tol;
    });

  // 면 ↔ 방위 매핑
  if (m.widthAxis === 'X') {
    // 폭이 x 방향 → 폭면은 남/북
    return { W1: touches('S'), W2: touches('N'), L1: touches('E'), L2: touches('W') };
  }
  return { W1: touches('E'), W2: touches('W'), L1: touches('S'), L2: touches('N') };
}

// ─────────────────────────────────────────────────────────────
// 모듈 → 벽
// ─────────────────────────────────────────────────────────────

export interface ModuleWallOptions {
  sheathing: SheathingSpec;
  /** 다른 모듈과 맞닿는 면도 전단벽으로 산정할지 */
  shearOnSharedFaces: boolean;
}

/**
 * 모듈 하나를 네 개의 벽으로 바꾼다.
 * 벽 중심선은 운송 외곽에서 벽두께의 절반만큼 안쪽이다.
 */
export function moduleToWalls(
  m: ModuleBox,
  all: ModuleBox[],
  o: ModuleWallOptions,
): WallSpec[] {
  const sec = SECTIONS[m.framing.studSection];
  if (!sec) throw new Error(`알 수 없는 단면: ${m.framing.studSection}`);
  const th = sec.d;
  const f = footprint(m);
  const x0 = f.x0 + th / 2;
  const y0 = f.y0 + th / 2;
  const x1 = f.x1 - th / 2;
  const y1 = f.y1 - th / 2;

  if (x1 - x0 < 1 || y1 - y0 < 1) return [];

  const adj = faceAdjacency(m, all);

  // 방위별 벽 정의 (반시계)
  const sides = [
    { key: 'S' as const, sx: x0, sy: y0, ex: x1, ey: y0 },
    { key: 'E' as const, sx: x1, sy: y0, ex: x1, ey: y1 },
    { key: 'N' as const, sx: x1, sy: y1, ex: x0, ey: y1 },
    { key: 'W' as const, sx: x0, sy: y1, ex: x0, ey: y0 },
  ];

  const faceOfSide: Record<'S' | 'E' | 'N' | 'W', ModuleFace> =
    m.widthAxis === 'X'
      ? { S: 'W1', N: 'W2', E: 'L1', W: 'L2' }
      : { E: 'W1', W: 'W2', S: 'L1', N: 'L2' };

  return sides.map((s) => {
    const face = faceOfSide[s.key];
    const shared = adj[face];
    const wallLen = Math.hypot(s.ex - s.sx, s.ey - s.sy);

    const openings: Opening[] = m.openings
      .filter((op) => op.face === face)
      .map((op) => {
        const w = Math.min(op.width, Math.max(0, wallLen - 2 * 300));
        const center = op.position * wallLen;
        const offset = Math.min(
          Math.max(300, center - w / 2),
          Math.max(300, wallLen - w - 300),
        );
        return {
          id: `${m.id}-${op.id}`,
          kind: op.kind,
          offset,
          width: w,
          sillHeight: op.sillHeight,
          height: op.height,
        };
      })
      .filter((op) => op.width > 300);

    const role: WallRole = shared ? 'INTERIOR_BEARING' : 'EXTERIOR_BEARING';
    const isShear = shared ? o.shearOnSharedFaces : true;

    return {
      id: `${m.id}-${s.key}`,
      start: { x: s.sx, y: s.sy },
      end: { x: s.ex, y: s.ey },
      role,
      studSection: m.framing.studSection,
      studSpacing: m.framing.studSpacing,
      isShearWall: isShear,
      ...(isShear ? { sheathing: o.sheathing } : {}),
      openings,
      unitId: m.id,
    } satisfies WallSpec;
  });
}

// ─────────────────────────────────────────────────────────────
// 기본 모듈 생성
// ─────────────────────────────────────────────────────────────

let seq = 0;
export function resetModuleSeq(n = 0): void {
  seq = n;
}

export function makeModule(
  partial: Partial<ModuleBox> & { storey: number },
): ModuleBox {
  seq += 1;
  const width = partial.width ?? widthPresets()[0]!.value;
  const length = partial.length ?? 6000;
  const id = partial.id ?? `M${partial.storey + 1}-${seq}`;
  return {
    id,
    name: partial.name ?? `모듈 ${seq}`,
    storey: partial.storey,
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    width,
    length,
    widthAxis: partial.widthAxis ?? 'X',
    openings: partial.openings ?? defaultOpenings(),
    framing: partial.framing
      ? { ...partial.framing, roof: { ...partial.framing.roof } }
      : { ...DEFAULT_FRAMING, roof: { ...DEFAULT_FRAMING.roof } },
  };
}

export function defaultOpenings(): ModuleOpening[] {
  return [
    { id: 'o1', face: 'W1', kind: 'DOOR', position: 0.5, width: 900, sillHeight: 0, height: 2100 },
    { id: 'o2', face: 'L1', kind: 'WINDOW', position: 0.35, width: 1500, sillHeight: 900, height: 1200 },
    { id: 'o3', face: 'L2', kind: 'WINDOW', position: 0.65, width: 1500, sillHeight: 900, height: 1200 },
  ];
}
