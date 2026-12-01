import { create } from 'zustand';
import type { DesignResult } from '../core/pipeline';
import { runDesign } from '../core/pipeline';
import { buildSpec, DEFAULT_SETTINGS, type Settings } from '../data/settings';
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
  showJunctionLabels: boolean;
  tab: 'settings' | 'review' | 'bom' | 'modular' | 'members';

  patch: (p: Partial<Settings>) => void;
  setTheme: (t: ThemeMode) => void;
  setColorMode: (m: ColorMode) => void;
  setHighlight: (g: DetailGroup) => void;
  toggleGroup: (g: DetailGroup) => void;
  toggleStorey: (i: number) => void;
  selectMember: (id: string | null) => void;
  selectJunction: (id: string | null) => void;
  setShowJunctionLabels: (v: boolean) => void;
  setTab: (t: AppState['tab']) => void;
}

function compute(settings: Settings): DesignResult {
  return runDesign(buildSpec(settings));
}

const initialDesign = compute(DEFAULT_SETTINGS);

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
  showJunctionLabels: false,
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
  setTab: (tab) => set({ tab }),
}));
