import { create } from 'zustand';
import type { DesignResult } from '../core/pipeline';
import { runDesign } from '../core/pipeline';
import { buildSpec, DEFAULT_SETTINGS, type Settings } from '../data/settings';
import type { ModuleBox } from '../core/modular/module';
import type { Sketch } from '../core/sketch/sketch';
import type { DetailGroup, ThemeMode } from './theme';
import { DETAIL_GROUPS } from './theme';

export type ColorMode = 'PART' | 'HIGHLIGHT' | 'MONO';

export interface AppState {
  settings: Settings;
  design: DesignResult;
  theme: ThemeMode;
  colorMode: ColorMode;
  highlight: DetailGroup;
  visibleGroups: DetailGroup[];
  visibleStoreys: number[];
  selectedMemberId: string | null;
  selectedJunctionId: string | null;
  selectedModuleId: string | null;
  selectedEdgeId: string | null;
  showJunctionLabels: boolean;
  snapToGrid: boolean;
  sketchTool: 'DRAW' | 'SELECT' | 'ERASE';
  sketchGrid: number;
  sketchOrtho: boolean;
  canUndo: boolean;
  canRedo: boolean;
  tab: 'settings' | 'review' | 'bom' | 'modular' | 'members' | 'export';

  patch: (p: Partial<Settings>) => void;
  setTheme: (t: ThemeMode) => void;
  setColorMode: (m: ColorMode) => void;
  setHighlight: (g: DetailGroup) => void;
  toggleGroup: (g: DetailGroup) => void;
  toggleStorey: (i: number) => void;
  selectMember: (id: string | null) => void;
  selectJunction: (id: string | null) => void;
  setShowJunctionLabels: (v: boolean) => void;
  setSnapToGrid: (v: boolean) => void;
  selectModule: (id: string | null) => void;
  setModules: (mods: ModuleBox[]) => void;
  selectEdge: (id: string | null) => void;
  setSketch: (sk: Sketch) => void;
  undoSketch: () => void;
  redoSketch: () => void;
  setSketchTool: (t: AppState['sketchTool']) => void;
  setSketchGrid: (g: number) => void;
  setSketchOrtho: (v: boolean) => void;
  setTab: (t: AppState['tab']) => void;
}

function compute(settings: Settings): DesignResult {
  return runDesign(buildSpec(settings));
}

const initialDesign = compute(DEFAULT_SETTINGS);

/** 스케치 되돌리기 이력 (상태 바깥에 둬서 재계산을 유발하지 않는다) */
const undoStack: Sketch[] = [];
const redoStack: Sketch[] = [];

export const useApp = create<AppState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  design: initialDesign,
  theme: 'light',
  colorMode: 'PART',
  highlight: 'JUNCTION',
  visibleGroups: [...DETAIL_GROUPS],
  visibleStoreys: initialDesign.spec.storeys.map((s) => s.index),
  selectedMemberId: null,
  selectedJunctionId: null,
  selectedModuleId: null,
  selectedEdgeId: null,
  showJunctionLabels: false,
  snapToGrid: true,
  sketchTool: 'DRAW',
  sketchGrid: 100,
  sketchOrtho: true,
  canUndo: false,
  canRedo: false,
  tab: 'settings',

  patch: (p) => {
    const settings = { ...get().settings, ...p };
    const design = compute(settings);
    set({
      settings,
      design,
      visibleStoreys: design.spec.storeys.map((s) => s.index),
      selectedMemberId: null,
      selectedJunctionId: null,
    });
  },
  setTheme: (theme) => set({ theme }),
  setColorMode: (colorMode) => set({ colorMode }),
  setHighlight: (highlight) => set({ highlight, colorMode: 'HIGHLIGHT' }),
  toggleGroup: (g) =>
    set((s) => ({
      visibleGroups: s.visibleGroups.includes(g)
        ? s.visibleGroups.filter((x) => x !== g)
        : [...s.visibleGroups, g],
    })),
  toggleStorey: (i) =>
    set((s) => ({
      visibleStoreys: s.visibleStoreys.includes(i)
        ? s.visibleStoreys.filter((x) => x !== i)
        : [...s.visibleStoreys, i],
    })),
  selectMember: (selectedMemberId) => set({ selectedMemberId }),
  selectJunction: (selectedJunctionId) => set({ selectedJunctionId }),
  setShowJunctionLabels: (showJunctionLabels) => set({ showJunctionLabels }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  selectModule: (selectedModuleId) => set({ selectedModuleId }),
  setModules: (modules) => {
    // 모듈 편집은 선택 상태를 유지한 채 즉시 재계산한다
    const settings = { ...get().settings, modules };
    set({ settings, design: compute(settings) });
  },
  selectEdge: (selectedEdgeId) => {
    // 벽을 고르면 편집 패널을 바로 띄운다
    const sketchMode = get().settings.designMode === 'SKETCH';
    set(
      selectedEdgeId && sketchMode
        ? { selectedEdgeId, tab: 'modular' as const }
        : { selectedEdgeId },
    );
  },
  setSketch: (sketch) => {
    // 되돌리기용 이력. 같은 상태가 연속으로 들어오면 쌓지 않는다.
    const prev = get().settings.sketch;
    if (prev === sketch) return;
    undoStack.push(prev);
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
    const settings = { ...get().settings, sketch };
    set({
      settings,
      design: compute(settings),
      canUndo: undoStack.length > 0,
      canRedo: false,
    });
  },
  undoSketch: () => {
    const prev = undoStack.pop();
    if (!prev) return;
    redoStack.push(get().settings.sketch);
    const settings = { ...get().settings, sketch: prev };
    set({
      settings,
      design: compute(settings),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      selectedEdgeId: null,
    });
  },
  redoSketch: () => {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push(get().settings.sketch);
    const settings = { ...get().settings, sketch: next };
    set({
      settings,
      design: compute(settings),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      selectedEdgeId: null,
    });
  },
  setSketchTool: (sketchTool) => set({ sketchTool, selectedEdgeId: null }),
  setSketchGrid: (sketchGrid) => set({ sketchGrid }),
  setSketchOrtho: (sketchOrtho) => set({ sketchOrtho }),
  setTab: (tab) => set({ tab }),
}));
