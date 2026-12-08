import { create } from 'zustand';
import type { DesignResult } from '../core/pipeline';
import { runDesign } from '../core/pipeline';
import { buildSpec, DEFAULT_SETTINGS, type Settings } from '../data/settings';
import type { ModuleBox } from '../core/modular/module';
import type { ClipEdge, Sketch, SnapKinds } from '../core/sketch/sketch';
import { ALL_SNAPS, pinnedBlock, removeEdge, setPinned } from '../core/sketch/sketch';
import { carryRoomNames, detectRooms } from '../core/sketch/rooms';
import type { DetailGroup, ThemeMode } from './theme';
import { DETAIL_GROUPS } from './theme';

export type ColorMode = 'PART' | 'HIGHLIGHT' | 'MONO';

/** 리본 도구 */
export type BimTool =
  | 'SELECT'
  | 'MOVE'
  | 'WALL'
  | 'RECT'
  | 'DOOR'
  | 'WINDOW'
  | 'CASED'
  | 'SPLIT'
  | 'SPACE'
  | 'TAPE'
  | 'ERASE';

export const TOOL_LABEL: Record<BimTool, string> = {
  SELECT: '선택',
  MOVE: '이동',
  WALL: '벽',
  RECT: '사각형',
  DOOR: '문',
  WINDOW: '창',
  CASED: '개구부',
  SPLIT: '나누기',
  SPACE: '공간',
  TAPE: '줄자',
  ERASE: '지우기',
};

/**
 * 선택 대상.
 * 기본은 요소 단위(벽·문·창·공간)다. 스터드 같은 하위 부재는
 * 부재 선택 모드를 켜야 집힌다.
 */
export type Selection =
  | { kind: 'WALL'; id: string }
  | { kind: 'WALLS'; ids: string[] }
  | { kind: 'OPENING'; wallId: string; id: string }
  | { kind: 'SPACE'; id: string }
  | { kind: 'JUNCTION'; id: string }
  | { kind: 'MEMBER'; id: string }
  | null;

export interface AppState {
  settings: Settings;
  design: DesignResult;
  theme: ThemeMode;
  colorMode: ColorMode;
  highlight: DetailGroup;
  visibleGroups: DetailGroup[];
  visibleStoreys: number[];
  selectedModuleId: string | null;
  selection: Selection;
  /** 켜면 3D·평면에서 스터드 같은 하위 부재를 직접 집는다 */
  drillToMember: boolean;
  showJunctionLabels: boolean;
  /** 3D 에 접합부 점을 띄울지 — 기본은 끈다 (평소에는 방해가 된다) */
  showJunctions: boolean;
  /**
   * 3D 에 부재 경계선을 그릴지.
   *
   * 자재끼리 맞닿으면 색만으로는 어디서 끊기는지 알 수 없다. 기본으로 켠다 —
   * 다른 BIM 툴에서도 선이 보이는 것이 기본이다.
   */
  showEdges: boolean;
  snapToGrid: boolean;
  /** 켜 둔 객체 스냅 (오토캐드의 OSNAP 설정) */
  snapKinds: SnapKinds;
  setSnapKind: (k: keyof SnapKinds, on: boolean) => void;
  tool: BimTool;
  sketchGrid: number;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * Ctrl+Z 가 무엇을 되돌릴지 · Ctrl+Shift+Z 가 무엇을 다시 할지.
   * 레빗의 `되돌리기: 벽 이동` 처럼 이름을 보여 줘야 안심하고 누른다.
   */
  undoLabel: string | null;
  redoLabel: string | null;
  /** 새 문·창의 기본 치수 */
  doorWidth: number;
  casedWidth: number;
  casedHeight: number;
  doorHeight: number;
  windowWidth: number;
  windowHeight: number;
  windowSill: number;
  tab: 'settings' | 'review' | 'bom' | 'modular' | 'members' | 'export' | 'tree';

  patch: (p: Partial<Settings>) => void;
  setTheme: (t: ThemeMode) => void;
  setColorMode: (m: ColorMode) => void;
  setHighlight: (g: DetailGroup) => void;
  toggleGroup: (g: DetailGroup) => void;
  toggleStorey: (i: number) => void;
  setShowJunctionLabels: (v: boolean) => void;
  setShowJunctions: (v: boolean) => void;
  setShowEdges: (v: boolean) => void;
  setSnapToGrid: (v: boolean) => void;
  selectModule: (id: string | null) => void;
  setModules: (mods: ModuleBox[], label?: string) => void;
  /** 끌는 중 — 되돌리기 칸을 쌓지 않는다 (스케치의 setSketchLive 와 같다) */
  setModulesLive: (mods: ModuleBox[]) => void;
  /** 끌기 한 번을 되돌리기 한 칸으로 묶는다 */
  beginModuleEdit: (label?: string) => void;
  /** 모듈 Ctrl+Z 가 무엇을 되돌릴지 */
  modUndoLabel: string | null;
  modRedoLabel: string | null;
  undoModules: () => void;
  redoModules: () => void;
  canModUndo: boolean;
  canModRedo: boolean;
  select: (sel: Selection) => void;
  /**
   * 벽을 지운다 — 고정된 벽이 끼어 있으면 아무것도 지우지 않고 까닭을 돌려준다.
   *
   * 지우기 길이 여럿이다 (Delete 키 · 지우기 도구 · 속성 패널 · 우클릭 메뉴).
   * 키마다 따로 막으면 반드시 하나가 빠지므로 한 곳으로 모은다.
   */
  deleteWalls: (ids: string[]) => string | null;
  /** 고정을 켜고 끈다 (P) — 켠 매수를 돌려준다 */
  togglePin: (ids: string[]) => { pinned: boolean; n: number } | null;
  /**
   * 리본·3D 에서 띄우는 한 줄 알림.
   *
   * 평면 캔버스의 상태줄(`flash`)은 캔버스가 떠 있을 때만 보인다. 3D 만 띄워
   * 놓고 Delete 를 눌러 거절당했는데 아무 말도 없으면 "고장" 으로 읽히므로,
   * 리본이 직접 띄울 자리를 둔다.
   */
  notice: string | null;
  notify: (m: string | null) => void;
  setDrill: (v: boolean) => void;
  setSketch: (sk: Sketch, label?: string) => void;
  /** 드래그 한 번을 되돌리기 한 칸으로 만든다 — 드래그 시작에서 부른다 */
  beginSketchEdit: (label?: string) => void;
  /** 끌기를 취소한다 — beginSketchEdit 가 쌓은 칸으로 되돌리되 '다시'에는 남기지 않는다 */
  cancelSketchEdit: () => void;
  /** 이력에 쌓지 않고 바꾼다 — 드래그 중 미리보기용 */
  setSketchLive: (sk: Sketch) => void;
  /**
   * 떠낸 벽들 (Ctrl+C). 3D 로 갔다 와도 남아 있어야 하므로 캔버스가 아니라
   * 여기 둔다. 좌표로 들고 있어 원본이 바뀌어도 멀쩡하다.
   */
  clip: { base: { x: number; y: number }; edges: ClipEdge[] } | null;
  setClip: (c: AppState['clip']) => void;
  undoSketch: () => void;
  redoSketch: () => void;
  setTool: (t: BimTool) => void;
  /** 지금 뭔가 그리거나 방향을 정하는 중인가 — Esc 가 무엇을 취소할지 가른다 */
  busy: boolean;
  /**
   * 끌고 있거나 값을 치고 있다 — 도구 글자키가 그 손을 가로채면
   * 치던 숫자가 말없이 버려진다. busy 는 그리는 중(연필)까지 포함하므로
   * 그보다 좁게 본다.
   */
  hold: boolean;
  /**
   * 길이를 고칠 때 붙잡는 끝 — 속성 패널의 '고정할 끝'과 도면 위 치수 편집이
   * 같은 값을 써야 한다. 패널에서 '끝점 고정'을 골라 둔 사람이 도면에서
   * 숫자를 고쳤을 때 반대쪽이 움직이면 설정이 거짓말을 하는 셈이다.
   */
  lenAnchor: 'START' | 'END';
  setBusy: (b: boolean) => void;
  setHold: (b: boolean) => void;
  setLenAnchor: (a: 'START' | 'END') => void;
  setSketchGrid: (g: number) => void;
  setOpeningDefaults: (p: Partial<Pick<AppState,
    'doorWidth' | 'doorHeight' | 'windowWidth' | 'windowHeight' | 'windowSill'
      | 'casedWidth' | 'casedHeight'>>) => void;
  setTab: (t: AppState['tab']) => void;
}

function compute(settings: Settings): DesignResult {
  return runDesign(buildSpec(settings));
}

const initialDesign = compute(DEFAULT_SETTINGS);

/** 스케치 되돌리기 이력 (상태 바깥에 둬서 재계산을 유발하지 않는다) */
interface UndoStep {
  sketch: Sketch;
  /** 이 칸을 되돌리면 어떤 조작이 취소되는지 — 사람에게 보여 줄 이름 */
  label: string;
}
const undoStack: UndoStep[] = [];
const redoStack: UndoStep[] = [];
const EDIT = '평면 편집';
const top = (st: UndoStep[]): string | null => st[st.length - 1]?.label ?? null;
// 모듈 조립 모드의 되돌리기. 모듈에는 개구부·골조 규격이 통째로 들어 있어서
// 한 번 지우면 그 설정이 모두 날아간다 — 스케치와 같은 이력을 둔다.
interface ModStep {
  modules: ModuleBox[];
  label: string;
}
const modUndo: ModStep[] = [];
const modRedo: ModStep[] = [];
const MOD_EDIT = '모듈 편집';
const modTop = (st: ModStep[]): string | null => st[st.length - 1]?.label ?? null;

/**
 * 되돌린 뒤에도 고른 것이 그대로 있으면 선택을 유지한다.
 *
 * 늘 선택을 지우면, 숫자를 고치고 Ctrl+Z 를 누르는 순간 속성 패널이 닫혀
 * 이어서 고칠 수가 없었다. 되돌린 평면에 없는 것만 놓는다.
 */
function keepSelection(sel: Selection | null, sk: Sketch): Selection | null {
  if (!sel) return null;
  if (sel.kind === 'WALL') return sk.edges.some((e) => e.id === sel.id) ? sel : null;
  if (sel.kind === 'WALLS') {
    const ids = sel.ids.filter((id) => sk.edges.some((e) => e.id === id));
    if (ids.length === 0) return null;
    return ids.length === 1 ? { kind: 'WALL', id: ids[0]! } : { kind: 'WALLS', ids };
  }
  if (sel.kind === 'OPENING') {
    const e = sk.edges.find((x) => x.id === sel.wallId);
    return e?.openings.some((o) => o.id === sel.id) ? sel : null;
  }
  // 공간은 둘레 벽이 그대로면 그대로다 (이름만 되돌린 경우가 흔하다)
  if (sel.kind === 'SPACE') return detectRooms(sk).some((r) => r.id === sel.id) ? sel : null;
  // 부재는 평면이 바뀌면 다시 만들어지므로 놓는다
  return sel.kind === 'MEMBER' ? null : sel;
}

export const useApp = create<AppState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  design: initialDesign,
  theme: 'light',
  colorMode: 'PART',
  highlight: 'JUNCTION',
  visibleGroups: [...DETAIL_GROUPS],
  visibleStoreys: initialDesign.spec.storeys.map((s) => s.index),
  selectedModuleId: null,
  selection: null,
  busy: false,
  hold: false,
  lenAnchor: 'START',
  drillToMember: false,
  showJunctionLabels: false,
  showJunctions: false,
  showEdges: true,
  snapToGrid: true,
  snapKinds: { ...ALL_SNAPS },
  setSnapKind: (k, on) => set({ snapKinds: { ...get().snapKinds, [k]: on } }),
  tool: 'SELECT',
  sketchGrid: 100,
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
  doorWidth: 900,
  casedWidth: 1800,
  casedHeight: 2100,
  doorHeight: 2100,
  windowWidth: 1500,
  windowHeight: 1200,
  windowSill: 900,
  tab: 'settings',

  patch: (p) => {
    const settings = { ...get().settings, ...p };
    const design = compute(settings);
    set({
      settings,
      design,
      visibleStoreys: design.spec.storeys.map((s) => s.index),
      selection: null,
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
  setShowJunctionLabels: (showJunctionLabels) => set({ showJunctionLabels }),
  setShowJunctions: (showJunctions) => set({ showJunctions }),
  setShowEdges: (showEdges) => set({ showEdges }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  selectModule: (selectedModuleId) => {
    // 모듈을 고르면 그 속성 패널을 띄운다 — 벽을 고를 때와 같은 규칙.
    // 안 그러면 '설정' 탭에 머물러, 고른 모듈의 폭·길이·개구부가 안 보였다.
    const keep = new Set(['tree', 'review', 'bom', 'export', 'members']);
    const tab = get().tab;
    set(
      selectedModuleId && !keep.has(tab)
        ? { selectedModuleId, tab: 'modular' as const }
        : { selectedModuleId },
    );
  },
  canModUndo: false,
  canModRedo: false,
  modUndoLabel: null,
  modRedoLabel: null,
  setModules: (modules, label = MOD_EDIT) => {
    // 모듈 편집은 선택 상태를 유지한 채 즉시 재계산한다
    const prev = get().settings.modules;
    if (prev === modules) return;
    modUndo.push({ modules: prev, label });
    if (modUndo.length > 80) modUndo.shift();
    modRedo.length = 0;
    const settings = { ...get().settings, modules };
    set({
      settings,
      design: compute(settings),
      canModUndo: true,
      canModRedo: false,
      modUndoLabel: label,
      modRedoLabel: null,
    });
  },
  setModulesLive: (modules) => {
    const settings = { ...get().settings, modules };
    set({ settings, design: compute(settings) });
  },
  beginModuleEdit: (label = MOD_EDIT) => {
    modUndo.push({ modules: get().settings.modules, label });
    if (modUndo.length > 80) modUndo.shift();
    modRedo.length = 0;
    set({ canModUndo: true, canModRedo: false, modUndoLabel: label, modRedoLabel: null });
  },
  undoModules: () => {
    const prev = modUndo.pop();
    if (!prev) return;
    modRedo.push({ modules: get().settings.modules, label: prev.label });
    const settings = { ...get().settings, modules: prev.modules };
    const alive = new Set(prev.modules.map((m) => m.id));
    set({
      settings,
      design: compute(settings),
      canModUndo: modUndo.length > 0,
      canModRedo: modRedo.length > 0,
      modUndoLabel: modTop(modUndo),
      modRedoLabel: prev.label,
      // 없어진 모듈을 고른 채로 두면 패널이 빈 속성을 보여 준다
      selectedModuleId: alive.has(get().selectedModuleId ?? '') ? get().selectedModuleId : null,
    });
  },
  redoModules: () => {
    const next = modRedo.pop();
    if (!next) return;
    modUndo.push({ modules: get().settings.modules, label: next.label });
    const settings = { ...get().settings, modules: next.modules };
    const alive = new Set(next.modules.map((m) => m.id));
    set({
      settings,
      design: compute(settings),
      canModUndo: modUndo.length > 0,
      canModRedo: modRedo.length > 0,
      modUndoLabel: next.label,
      modRedoLabel: modTop(modRedo),
      selectedModuleId: alive.has(get().selectedModuleId ?? '') ? get().selectedModuleId : null,
    });
  },
  notice: null,
  notify: (m) => set({ notice: m }),
  deleteWalls: (ids) => {
    const sk = get().settings.sketch;
    const msg = pinnedBlock(sk, ids, '지울');
    if (msg) return msg;
    let next = sk;
    for (const id of ids) next = removeEdge(next, id);
    get().setSketch(next, ids.length === 1 ? '벽 삭제' : `벽 ${ids.length}매 삭제`);
    get().select(null);
    return null;
  },
  togglePin: (ids) => {
    if (ids.length === 0) return null;
    const sk = get().settings.sketch;
    // 하나라도 안 잠긴 것이 있으면 모두 잠근다 (전부 잠겼을 때만 푼다).
    // 섞여 있을 때 "토글" 로 엇갈리게 바꾸면 손이 결과를 예측할 수 없다.
    const pinned = !ids.every((id) => sk.edges.find((e) => e.id === id)?.pinned);
    get().setSketch(setPinned(sk, ids, pinned), pinned ? '고정' : '고정 풀기');
    return { pinned, n: ids.length };
  },
  select: (selection) => {
    // 무언가를 고르면 속성 패널을 띄운다. 다만 사용자가 구성·검토·물량을
    // 보고 있는 중이라면 가만히 둔다 — 트리에서 연달아 고를 수 없게 된다.
    // 설정 탭은 일부러 뺀다. 벽을 고르면 속성이 떠야 한다 — 레빗·아키캐드와 같다.
    // (설정에서 숫자를 치다 벽을 클릭하면 패널이 바뀌는 불편은 있지만,
    //  고른 것의 속성이 안 뜨는 쪽이 더 나쁘다.)
    const keep = new Set(['tree', 'review', 'bom', 'export', 'members']);
    const tab = get().tab;
    set(
      selection && !keep.has(tab)
        ? { selection, tab: 'modular' as const }
        : { selection },
    );
  },
  setDrill: (drillToMember) => set({ drillToMember, selection: null }),
  setOpeningDefaults: (p) => set(p),
  beginSketchEdit: (label = EDIT) => {
    undoStack.push({ sketch: get().settings.sketch, label });
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
    set({ canUndo: true, canRedo: false, undoLabel: label, redoLabel: null });
  },
  setSketchLive: (sketch) => {
    const prev = get().settings.sketch;
    if (prev === sketch) return;
    const settings = { ...get().settings, sketch: carryRoomNames(prev, sketch) };
    set({ settings, design: compute(settings) });
  },
  setSketch: (sketch0, label = EDIT) => {
    // 되돌리기용 이력. 같은 상태가 연속으로 들어오면 쌓지 않는다.
    const prev = get().settings.sketch;
    if (prev === sketch0) return;
    // 방 이름은 둘레 벽 id 로 신분이 정해진다. 벽을 나누거나 지우면 id 가 바뀌어
    // 같은 자리의 방인데도 이름이 사라졌다. 자리로 이어 준다.
    const sketch = carryRoomNames(prev, sketch0);
    undoStack.push({ sketch: prev, label });
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
    const settings = { ...get().settings, sketch };
    set({
      settings,
      design: compute(settings),
      canUndo: undoStack.length > 0,
      canRedo: false,
      undoLabel: label,
      redoLabel: null,
    });
  },
  clip: null,
  setClip: (c) => set({ clip: c }),
  cancelSketchEdit: () => {
    // 취소한 끌기는 없던 일이다. 되돌리기 칸도, 다시 칸도 남기지 않는다.
    // undoSketch 로 되감으면 끌던 도중의 상태(예: 만들다 만 복사본)가
    // '다시' 칸에 남아, Ctrl+Shift+Z 를 누르면 유령 벽이 튀어나왔다.
    const prev = undoStack.pop();
    if (!prev) return;
    const settings = { ...get().settings, sketch: prev.sketch };
    set({
      settings,
      design: compute(settings),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: top(undoStack),
      redoLabel: top(redoStack),
    });
  },
  undoSketch: () => {
    const prev = undoStack.pop();
    if (!prev) return;
    // 되돌린 칸의 이름이 그대로 '다시' 의 이름이 된다 — 같은 조작이니까.
    redoStack.push({ sketch: get().settings.sketch, label: prev.label });
    const settings = { ...get().settings, sketch: prev.sketch };
    set({
      settings,
      design: compute(settings),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: top(undoStack),
      redoLabel: prev.label,
      selection: keepSelection(get().selection, prev.sketch),
    });
  },
  redoSketch: () => {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push({ sketch: get().settings.sketch, label: next.label });
    const settings = { ...get().settings, sketch: next.sketch };
    set({
      settings,
      design: compute(settings),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: next.label,
      redoLabel: top(redoStack),
      selection: keepSelection(get().selection, next.sketch),
    });
  },
  // 도구를 바꿔도 고른 것은 그대로 둔다.
  // 고르고 → M 눌러 옮기는 흐름이 BIM 툴의 기본이다.
  setTool: (tool) => set({ tool, busy: false }),
  setBusy: (busy) => set({ busy }),
  setHold: (hold) => set({ hold }),
  setLenAnchor: (lenAnchor) => set({ lenAnchor }),
  setSketchGrid: (sketchGrid) => set({ sketchGrid }),
  setTab: (tab) => set({ tab }),
}));
