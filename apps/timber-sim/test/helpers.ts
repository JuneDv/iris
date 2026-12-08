import type { Opening, SheathingSpec, WallRole, WallSpec } from '../src/core/model/types';
import type { SectionId } from '../src/core/lumber';

export function wall(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  o: Partial<WallSpec> = {},
): WallSpec {
  return {
    id,
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
    role: (o.role ?? 'EXTERIOR_BEARING') as WallRole,
    studSection: (o.studSection ?? '2x6') as SectionId,
    studSpacing: o.studSpacing ?? 406,
    isShearWall: o.isShearWall ?? false,
    openings: o.openings ?? [],
    ...(o.sheathing ? { sheathing: o.sheathing } : {}),
    ...(o.unitId ? { unitId: o.unitId } : {}),
  };
}

export const SHEATHING: SheathingSpec = {
  thickness: 11,
  material: 'PLYWOOD',
  sides: 'ONE',
  edgeNailSpacing: 150,
  fieldNailSpacing: 300,
  nail: '8d',
  blocked: true,
};

export function opening(
  id: string,
  kind: 'DOOR' | 'WINDOW',
  offset: number,
  width: number,
  sillHeight: number,
  height: number,
): Opening {
  return { id, kind, offset, width, sillHeight, height };
}

/** 6000 x 4000 직사각형 외벽 4면 (중심선) */
export function rectWalls(w = 6000, h = 4000, opts: Partial<WallSpec> = {}): WallSpec[] {
  return [
    wall('S', 0, 0, w, 0, opts),
    wall('E', w, 0, w, h, opts),
    wall('N', w, h, 0, h, opts),
    wall('W', 0, h, 0, 0, opts),
  ];
}
