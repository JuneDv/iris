import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addEdge,
  emptySketch,
  exteriorEdgeIds,
  mergeNodes,
  moveNode,
  pushWall,
  detachEdge,
  translateEdge,
  translateEdges,
  wallsSnapPoints,
  duplicateEdge,
  collinearChain,
  alignEdges,
  distributeEdges,
  matchEdgeProps,
  sameSketch,
  type SnapOptions,
  cornerEdges,
  mirrorEdges,
  rotateEdges,
  edgesBounds,
  copyEdges,
  duplicateEdges,
  openingId,
  pasteEdges,
  remapEdgeIds,
  nodePt,
  removeEdge,
  segments,
  snap,
  healCrossings,
  snapAlongAxis,
  snapAnchorsCached,
  pinnedBlock,
  pinnedDisturbed,
  type SnapPoint,
  snapTranslation,
  wallSnapPoints,
  wallThicknessOf,
  type SnapHit,
  setEdgeLength,
  splitEdge,
  updateEdge,
  validateSketch,
  minWallLength,
  tooShortWalls,
  type SnapResult,
  type Sketch,
} from '../core/sketch/sketch';
import { autoName, detectRooms, roomAt, type Room } from '../core/sketch/rooms';
import { OPENING_LABEL, type Hinge, type Opening, type Pt, type Swing, type WallRole } from '../core/model/types';
import { dist, projectOnSegment } from '../core/model/geometry';
import { OPENING } from '../core/kds/code-data';
import { useApp, type Selection } from './store';
import { palette } from './theme';

/** 화면 영역 — 세계좌표 mm, y 는 화면 아래가 + (안쪽 g 가 뒤집음) */
interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 이만큼 움직여야 '끌기'로 본다. 손떨림으로 벽이 밀리는 걸 막는다. */
const DRAG_THRESHOLD = 5;
/** 개구부 최소 폭 — 이보다 좁게는 못 줄인다 */
const MIN_OPENING = 300;
/** 벽 끝에서 개구부까지 최소 거리 (골조 단부 여유와 같게) */
const OPENING_CLEAR = OPENING.endClearance.value;

type DragInfo =
  | { kind: 'NODE'; id: string }
  /** 이동 도구 — 고른 벽 여러 매를 한꺼번에 옮긴다 */
  | {
      kind: 'MULTI';
      ids: string[];
      start: Pt;
      base: Sketch;
      noSnap: boolean;
      /** Ctrl 복사로 만들어 둔 복사본들의 id */
      copyIds?: string[];
    }
  /** 이동 도구 — 벽을 통째로 옮기거나 복사한다 */
  | {
      kind: 'MOVE';
      id: string;
      start: Pt;
      base: Sketch;
      /** 이웃에서 떼어 자유롭게 옮긴다 (Shift) 또는 복사한다 (Ctrl) */
      mode: 'PUSH' | 'FREE' | 'COPY';
      /** 격자 무시 (Alt) */
      noSnap: boolean;
      /** 복사본이 만들어졌으면 그 id */
      copyId?: string;
    }
  /** 개구부를 벽 위에서 미끄러뜨린다 */
  | { kind: 'OPENING'; wallId: string; id: string; grab: number }
  /** 개구부 옆선을 끌어 폭을 바꾼다 */
  | { kind: 'OPENING_EDGE'; wallId: string; id: string; side: 'START' | 'END' }
  /** 벽 끝을 축방향으로 늘이고 줄인다 */
  | { kind: 'END'; wallId: string; nodeId: string }
  | { kind: 'PAN'; sx: number; sy: number; vb: ViewBox }
  /** 빈 곳을 끌어 범위로 고른다 */
  /** 범위 선택. roomId 가 있으면 끌지 않고 뗐을 때 그 공간을 고른다 */
  | { kind: 'BAND'; a: Pt; roomId?: string }
  | { kind: 'RECT'; a: Pt }
  | null;

/** 끌기 처리에 필요한 것만. window 이벤트와 React 이벤트를 같이 받는다. */
type PointerLike = {
  clientX: number; clientY: number;
  ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean;
  button: number; buttons: number; pointerId: number;
};

interface ActiveDrag {
  info: NonNullable<DragInfo>;
  /** 임계값을 넘겨 실제로 끌기 시작했는지 */
  armed: boolean;
  /**
   * 이 끌기가 되돌리기 칸을 쌓았는지.
   *
   * 화면이동·범위선택·사각형은 쌓지 않는다. 그런데 Esc 쪽이 끌기 종류를
   * 보지 않고 `cancelSketchEdit()` 를 불러, 쌓지도 않은 남의 칸을 pop 해
   * **직전에 그린 벽이 말없이 사라졌다** (다시 칸에도 안 남아 되살릴 길이 없었다).
   */
  pushed?: boolean;
  /** 칸을 쌓은 순간의 평면 — 뗐을 때 아무것도 안 바뀌었으면 칸을 거둔다 */
  pushedAt?: Sketch;
  downX: number;
  downY: number;
  /** 숫자로 값을 확정했으면 더 이상 마우스를 따라가지 않는다 */
  locked?: boolean;
  /** 지금 끌고 있는 값 — 값 입력 상자에 보여 주고, 숫자 입력의 부호 기준이 된다 */
  live?: { label: string; value: number; sign: number; dir?: Pt };
  /**
   * 벽끝 끌기의 **출발 길이** (축 위 좌표).
   *
   * 끌는 동안 `setSketchLive` 가 평면을 갈아 치우므로, 매번 새로 재면
   * "출발 자리에서 얼마나 움직였나" 가 늘 0 이 되어 스냅 문턱이 영영 안 열린다.
   * 첫 이동 때 한 번만 담아 둔다.
   */
  t0?: number;
}


/** 벽 위 개구부 자리 */
interface HostHit {
  wallId: string;
  /** 벽 시작점에서의 거리 (격자에 맞춘 값) */
  station: number;
  a: Pt;
  b: Pt;
  u: Pt;
  n: Pt;
  thickness: number;
  length: number;
  /**
   * 경첩 쪽과 열리는 쪽을 커서 위치로 정한다.
   * 경첩: 커서가 문 중심보다 어느 쪽에 있는지 (그쪽에 경첩이 달린다)
   * 열림: 커서가 벽의 어느 면에 있는지
   */
  hinge: Hinge;
  swing: Swing;
}

/**
 * 추론점 색은 스케치업 관례를 그대로 쓴다.
 * 끝점 초록 · 중간점 하늘 · 모서리 위 빨강 · 축 정렬 빨강(X)/초록(Y).
 * 팔레트의 계열색이 아니라 도메인 관례라서 따로 둔다.
 */
const SU = {
  endpoint: '#13b413',
  midpoint: '#00b7c3',
  intersection: '#d98300',
  onEdge: '#e4322b',
  axisX: '#e4322b',
  axisY: '#13b413',
  generic: '#7a7a7a',
} as const;

const SNAP_LABEL: Record<string, string> = {
  NODE: '끝점',
  MID: '중간점',
  EDGE: '모서리 위',
  ORTHO: '축에서',
  GRID: '',
  FREE: '',
  VERTEX: '꼭지점',
  CROSS: '교차점',
  ALIGN_X: '세로 정렬',
  ALIGN_Y: '가로 정렬',
};

/**
 * 스냅 표식 — 캐드·스케치업·아키캐드가 공통으로 쓰는 모양을 그대로 쓴다.
 *
 *   꼭지점·끝점 ○ · 중간점 △ · 교차점 × · 모서리 위 ◇
 *
 * 그리기(추론)와 옮기기(객체 스냅)가 **같은 모양**을 써야 손에 붙는다.
 * 그래서 두 곳이 이 한 군데를 함께 쓴다.
 */
function SnapGlyph({
  kind,
  x,
  y,
  fs,
  color,
}: {
  kind: string;
  x: number;
  y: number;
  fs: (v: number) => number;
  color: string;
}): JSX.Element | null {
  const r = fs(7);
  const w = fs(2);
  if (kind === 'NODE' || kind === 'VERTEX') {
    return <circle className="snap-mark snap-vertex" cx={x} cy={y} r={r} fill="none" stroke={color} strokeWidth={w} />;
  }
  if (kind === 'MID') {
    const pts = [
      `${x},${y + r}`,
      `${x - r * 0.92},${y - r * 0.6}`,
      `${x + r * 0.92},${y - r * 0.6}`,
    ].join(' ');
    return <polygon className="snap-mark snap-mid" points={pts} fill="none" stroke={color} strokeWidth={w} />;
  }
  if (kind === 'CROSS') {
    return (
      <g className="snap-mark snap-cross" stroke={color} strokeWidth={w} fill="none">
        <line x1={x - r} y1={y - r} x2={x + r} y2={y + r} />
        <line x1={x - r} y1={y + r} x2={x + r} y2={y - r} />
      </g>
    );
  }
  if (kind === 'EDGE' || kind === 'ORTHO') {
    const pts = [`${x},${y + r}`, `${x + r},${y}`, `${x},${y - r}`, `${x - r},${y}`].join(' ');
    return <polygon className="snap-mark snap-edge" points={pts} fill="none" stroke={color} strokeWidth={w} />;
  }
  // 축 정렬은 ◇(변 위)와 뜻이 달라 모양도 달라야 한다 — 네모로 둔다.
  if (kind === 'ALIGN') {
    const a = r * 0.82;
    return (
      <rect
        className="snap-mark snap-align-mark"
        x={x - a}
        y={y - a}
        width={a * 2}
        height={a * 2}
        fill="none"
        stroke={color}
        strokeWidth={w}
      />
    );
  }
  return null;
}

function Inference({
  snap: sr,
  fs,
}: {
  snap: SnapResult;
  fs: (v: number) => number;
}): JSX.Element | null {
  const color =
    sr.kind === 'NODE'
      ? SU.endpoint
      : sr.kind === 'MID'
        ? SU.midpoint
        : sr.kind === 'CROSS'
          ? SU.intersection
          : sr.kind === 'EDGE'
            ? SU.onEdge
            : SU.generic;
  if (sr.kind === 'GRID' || sr.kind === 'FREE') return null;
  return (
    <g style={{ pointerEvents: 'none' }}>
      <SnapGlyph kind={sr.kind} x={sr.point.x} y={sr.point.y} fs={fs} color={color} />
      <text
        x={sr.point.x + fs(10)}
        y={sr.point.y + fs(10)}
        fontSize={fs(10)}
        fill={color}
        transform={`scale(1,-1) translate(0,${-2 * (sr.point.y + fs(10))})`}
      >
        {SNAP_LABEL[sr.kind]}
      </text>
    </g>
  );
}

/**
 * 포인터 캡처는 환경에 따라 예외를 던진다 (낡은 pointerId, 내장 뷰어 등).
 * 그대로 두면 그 뒤 코드가 통째로 안 돌아 "클릭이 안 먹는" 것처럼 보이므로 감싼다.
 * 캡처는 끌기를 매끄럽게 할 뿐이라 실패해도 기능은 유지된다.
 */
/**
 * 포인터를 붙잡는다.
 *
 * 반드시 **SVG 뿌리**에 붙잡아야 한다. 벽이나 개구부의 작은 선에 붙잡으면,
 * 끌기 중에 그 도형의 좌표가 바뀌면서 React 가 요소를 갈아 끼우고
 * 붙잡음이 풀린다. 그러면 pointermove 가 딱 한 번만 오고 끌기가 멈춘다.
 */
function capture(el: Element | null, pointerId: number): void {
  try {
    (el as Element & { setPointerCapture?: (id: number) => void })?.setPointerCapture?.(
      pointerId,
    );
  } catch {
    /* 캡처가 안 되어도 계속 진행한다 */
  }
}

/**
 * 평면의 문 기호 — 경첩에서 뻗은 문짝과 열림 궤적.
 * 호는 SVG 의 A 명령 대신 점을 찍어 그린다.
 * 안쪽 g 가 y 를 뒤집는 탓에 A 의 sweep 값이 반대로 먹어 호가 뒤집혔다.
 * 점으로 그리면 뒤집힐 여지가 없다.
 */
function doorSymbol(
  oa: Pt,
  ob: Pt,
  n: Pt,
  width: number,
  hinge: Hinge,
  swing: Swing,
): { hingePt: Pt; tip: Pt; other: Pt; arc: string; sector: string } {
  const hingePt = hinge === 'START' ? oa : ob;
  const other = hinge === 'START' ? ob : oa;
  const sgn = swing === 'POS' ? 1 : -1;
  const tip = { x: hingePt.x + n.x * sgn * width, y: hingePt.y + n.y * sgn * width };

  const a0 = Math.atan2(tip.y - hingePt.y, tip.x - hingePt.x);
  const a1 = Math.atan2(other.y - hingePt.y, other.x - hingePt.x);
  // 짧은 쪽으로 돈다 (문은 90도를 넘지 않는다)
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;

  const STEPS = 24;
  const pts: string[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = a0 + (d * i) / STEPS;
    pts.push(`${hingePt.x + Math.cos(t) * width} ${hingePt.y + Math.sin(t) * width}`);
  }

  return {
    hingePt,
    tip,
    other,
    arc: `M ${pts.join(' L ')}`,
    // 열리는 쪽을 한눈에 보이게 하는 부채꼴
    sector: `M ${hingePt.x} ${hingePt.y} L ${pts.join(' L ')} Z`,
  };
}

/** 끌기 중 기준점을 모을 때 쓰는 "제외할 절점 없음" */
const EMPTY_SKIP: ReadonlySet<string> = new Set<string>();
const skipSet = (...ids: string[]): Set<string> => new Set(ids);

/** 끌기 종류별 되돌리기 칸 이름 — 레빗의 `되돌리기: 벽 이동` 처럼 보여 준다 */
const DRAG_LABEL: Record<string, string> = {
  NODE: '절점 이동',
  MULTI: '벽 묶음 이동',
  MOVE: '벽 이동',
  OPENING: '개구부 이동',
  OPENING_EDGE: '개구부 폭',
  END: '벽 길이',
};

/**
 * 글자키 판정 — 한글 입력기가 켜져 있으면 `e.key` 로 자모(ㅎ·ㅂ·ㅓ)가 들어올 수
 * 있다. 물리 키 자리(`e.code`)를 함께 보면 입력기 상태와 무관하게 먹는다
 * (영문 자판이 아닌 배열에서도 `e.key` 쪽이 받아 준다).
 */
function isLetter(e: KeyboardEvent, ch: string): boolean {
  return e.key.toLowerCase() === ch || e.code === `Key${ch.toUpperCase()}`;
}

export function SketchCanvas(): JSX.Element {
  const {
    settings,
    setSketch,
    setSketchLive,
    clip,
    setClip,
    beginSketchEdit,
    undoSketch,
    cancelSketchEdit,
    redoSketch,
    snapKinds,
    canUndo,
    undoLabel,
    redoLabel,
    canRedo,
    selection,
    select,
    theme,
    tool,
    setTool,
    sketchGrid,
    doorWidth,
    casedWidth,
    casedHeight,
    doorHeight,
    windowWidth,
    windowHeight,
    windowSill,
  } = useApp();
  const p = palette(theme);
  const gRef = useRef<SVGGElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const sketch = settings.sketch;

  const [pen, setPen] = useState<Pt | null>(null);
  const [hover, setHover] = useState<SnapResult | null>(null);
  const [hostHit, setHostHit] = useState<HostHit | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  // 키보드 단축키에서도 "지금 커서가 올라가 있는 벽" 을 알아야 한다 (속성 입히기).
  const hoverIdRef = useRef<string | null>(null);
  const hoverWall = (id: string | null): void => {
    hoverIdRef.current = id;
    setHoverId(id);
  };
  const dragRef = useRef<ActiveDrag | null>(null);
  const [dragKind, setDragKind] = useState<string | null>(null);
  /** 값 입력 상자에 띄울 지금 치수 */
  const [vcb, setVcb] = useState<number | null>(null);
  /** 객체 스냅이 물린 자리 — 표식과 정렬선을 그린다 */
  const [snapHits, setSnapHits] = useState<SnapHit[]>([]);
  /** SVG 요소의 실제 가로 픽셀 — 화면 기준 허용오차 계산에 쓴다 */
  const [pxW, setPxW] = useState(1000);
  /** 조작이 거절됐을 때 잠깐 띄우는 말 */
  const [hint, setHint] = useState<string | null>(null);
  const hintTimer = useRef<number | null>(null);
  const flash = useCallback((m: string) => {
    setHint(m);
    if (hintTimer.current) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 2600);
  }, []);
  useEffect(
    () => () => {
      if (hintTimer.current) window.clearTimeout(hintTimer.current);
      if (nudgeTimer.current) window.clearTimeout(nudgeTimer.current);
    },
    [],
  );
  /** 고정해 둔 벽이 따라 움직였다고 리본에 알린다 (상태줄 알림과 겹치지 않게) */
  const notifyPinned = useCallback((ids: string[]): void => {
    useApp
      .getState()
      .notify(
        ids.length === 1
          ? `고정한 ${ids[0]} 의 끝이 이웃을 따라 늘었습니다 — 고정은 그 벽을 직접 옮기는 것만 막습니다`
          : `고정한 벽 ${ids.length}매의 끝이 이웃을 따라 늘었습니다 — 고정은 직접 옮기는 것만 막습니다`,
      );
  }, []);

  /**
   * 벽을 하나 들여놓고 가로지른 자리를 정리해서 반영한다.
   *
   * 캐드·레빗처럼 벽을 가로질러 그으면 그 자리에 절점이 생겨야
   * 방이 갈리고 골조가 T 접합으로 짜인다.
   */
  const commitWalls = useCallback(
    (next: Sketch, live = false, keep?: string[], label?: string): void => {
      const r = healCrossings(next);
      // live: 끌기를 뗀 뒤의 정리. 끌기 한 번은 되돌리기 한 칸이므로
      // 칸을 더 쌓지 않고, 나눌 것이 없으면 아무것도 하지 않는다.
      if (live && r.split === 0 && r.blocked.length === 0 && !keep) return;
      if (r.blocked.length > 0) {
        flash(
          `가로지른 자리 ${r.blocked.length}곳은 개구부에 걸려 나누지 못했습니다 — ` +
            `개구부를 옮기고 다시 그어 주세요`,
        );
      }
      // 나뉜 벽은 id 가 바뀐다. 그대로 두면
      //   - 방 이름이 사라지고 (방 신분이 둘레 벽 id 로 만들어진다)
      //   - 고른 벽이 '없는 벽'이 돼 속성 패널과 화살표가 먹통이 된다.
      //     (여러 매를 고른 경우도 마찬가지다. 붙여넣은 벽이 다른 벽을
      //      가로지르면 바로 그 일이 났다.)
      const out = r.sketch;
      const want = keep ?? (selection?.kind === 'WALLS' ? selection.ids : selection?.kind === 'WALL' ? [selection.id] : null);
      if (want && (keep || r.split > 0)) {
        const ids = remapEdgeIds(next, out, want);
        if (ids.length === 0) select(null);
        else if (ids.length === 1) select({ kind: 'WALL', id: ids[0]! });
        else select({ kind: 'WALLS', ids });
      }
      if (live) setSketchLive(out);
      else {
        // 고정해 둔 벽이 이웃 때문에 따라 움직였으면 말없이 지나가지 않는다.
        // 막지는 않는다 — 막으면 외벽을 고정하는 순간 거기 닿은 칸막이를
        // 하나도 못 옮기게 되어 고정이 쓸 수 없는 기능이 된다 (레빗도 경고만).
        // 끌기는 뗄 때 따로 본다 (여기서는 이미 live 로 바뀌어 있어 못 잡는다).
        if (!dragRef.current) {
          const hurt = pinnedDisturbed(useApp.getState().settings.sketch, out);
          if (hurt.length > 0) notifyPinned(hurt);
        }
        setSketch(out, label);
      }
    },
    [flash, notifyPinned, setSketch, setSketchLive, selection, select],
  );
  /** 화살표 미세조정 묶음 — 이 동안은 되돌리기 칸을 더 쌓지 않는다 */
  const nudgeTimer = useRef<number | null>(null);
  /** 벽 도구에서 누른 지점 — 눌러끌기로도 벽을 그릴 수 있게 */
  const penDownRef = useRef<{ x: number; y: number } | null>(null);
  /** Shift 를 누른 채 빈 곳을 끌면 화면 이동 (가운데 버튼과 같다) */
  const spaceRef = useRef(false);
  /** 범위 선택 사각형 */
  const [band, setBand] = useState<{ a: Pt; b: Pt } | null>(null);
  /** 사각형 벽 미리보기 */
  const [rect, setRect] = useState<{ a: Pt; b: Pt } | null>(null);
  const [typed, setTyped] = useState('');
  /**
   * 방금 복사한 것 — 스케치업의 배열(3x)을 받을 창이 열려 있다.
   * ids 는 원본, dx·dy 는 복사본이 떨어진 거리다. 다른 짓을 하면 닫힌다.
   */
  const [arr, setArr] = useState<{ ids: string[]; dx: number; dy: number } | null>(null);
  /** 마지막 커서 자리 (평면 좌표) — Ctrl+V 가 여기에 붙인다 */
  const cursorRef = useRef<Pt | null>(null);
  /** 마지막으로 화면을 끈 시각 — 끌어서 옮긴 직후의 우클릭은 메뉴가 아니다 */
  const pannedRef = useRef(0);
  /** 우클릭 메뉴 — 화면 좌표와 그때의 평면 좌표 */
  const [menu, setMenu] = useState<{ x: number; y: number; at: Pt } | null>(null);
  /** 도면 위 치수 고치기 — 벽 길이 글자를 눌러 바로 숫자를 친다 */
  const [dimEdit, setDimEdit] = useState<{ id: string; draft: string } | null>(null);
  /** 줄자 — 두 점 사이 거리를 재기만 한다. 아무것도 바꾸지 않는다. */
  const [tape, setTape] = useState<{ a: Pt; b: Pt; done: boolean } | null>(null);
  const [view, setView] = useState<ViewBox | null>(null);
  /** 포인터 처리에서 쓰는 최신 viewBox */
  const vbRef = useRef<ViewBox>({ x: 0, y: 0, w: 12000, h: 9000 });

  // 도구를 바꾸면 그리던 것을 끊는다 (열려 있던 메뉴·줄자 미리보기도)
  useEffect(() => {
    setPen(null);
    setTyped('');
    setMenu(null);
    setDimEdit(null);
  }, [tool]);

  const ext = useMemo(() => exteriorEdgeIds(sketch), [sketch]);
  const issues = useMemo(() => validateSketch(sketch), [sketch]);
  const segs = useMemo(() => segments(sketch), [sketch]);
  const rooms = useMemo(() => detectRooms(sketch), [sketch]);

  const placing = tool === 'DOOR' || tool === 'WINDOW' || tool === 'CASED';
  // 문을 놓은 뒤 마우스로 개방방향을 정하는 단계
  // 개구부 때문에 더 줄일 수 없을 때, 걸린 벽
  const [blocked, setBlocked] = useState<string | null>(null);
  // 나누기 도구 — 커서가 가리키는 벽 위 자리
  const [splitAt, setSplitAt] = useState<{
    wallId: string; station: number; point: Pt; length: number;
  } | null>(null);
  const [splitErr, setSplitErr] = useState<string | null>(null);
  const [orient, setOrient] = useState<{
    wallId: string; id: string; c: Pt; u: Pt; n: Pt;
  } | null>(null);
  const newW = tool === 'DOOR' ? doorWidth : tool === 'CASED' ? casedWidth : windowWidth;

  // 평면·3D·스냅이 같은 값을 쓰도록 코어의 것을 그대로 쓴다
  const thicknessOf = useCallback(
    (edgeId: string): number => wallThicknessOf(sketch, edgeId),
    [sketch],
  );

  // ── 화면 ────────────────────────────────────────────────
  const fitView = useCallback((): ViewBox => {
    const rect = svgRef.current?.getBoundingClientRect();
    const aspect = rect && rect.height > 4 ? rect.width / rect.height : 1.4;
    const ns = sketch.nodes;
    let x0 = 0;
    let x1 = 12000;
    let y0 = 0;
    let y1 = 9000;
    if (ns.length > 0) {
      x0 = Math.min(...ns.map((n) => n.x));
      x1 = Math.max(...ns.map((n) => n.x));
      y0 = Math.min(...ns.map((n) => n.y));
      y1 = Math.max(...ns.map((n) => n.y));
    }
    const pad = Math.max(900, (x1 - x0 + y1 - y0) * 0.08);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    let w = x1 - x0 + 2 * pad;
    let h = y1 - y0 + 2 * pad;
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    return { x: cx - w / 2, y: -(cy + h / 2), w, h };
  }, [sketch]);

  useEffect(() => {
    if (view !== null) return;
    setView(fitView());
    const t = window.setTimeout(() => setView(fitView()), 0);
    return () => window.clearTimeout(t);
  }, [view, fitView]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let first = true;
    let prevW = el.getBoundingClientRect().width;
    setPxW(prevW);
    const ro = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      // 창 크기가 바뀌었다고 확대해 둔 것을 날리지 않는다.
      // 가로세로 비만 맞춰 지금 보던 중심을 유지한다.
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      const cur = vbRef.current;
      const aspect = r.width / r.height;
      const cx = cur.x + cur.w / 2;
      const cy = cur.y + cur.h / 2;
      let w = cur.w;
      let h = cur.h;
      if (w / h > aspect) h = w / aspect;
      else w = h * aspect;
      prevW = r.width;
      setPxW(r.width);
      setView({ x: cx - w / 2, y: cy - h / 2, w, h });
    });
    void prevW;
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView]);

  const vb = view ?? fitView();
  vbRef.current = vb;
  /**
   * 화면 1px 이 세계좌표로 몇 mm 인가.
   *
   * 전에는 요소 폭을 1000px 로 가정했다. 그래서 스냅 허용오차가
   * 줌에 따라 0.3px 이 되거나 90px 이 되었다 — 멀리 축소하면 아무것도
   * 안 붙고, 바짝 확대하면 커서가 끝점에 빨려 들어갔다.
   * 실제 요소 폭으로 재서 허용오차를 화면 기준으로 고정한다.
   */
  const k = vb.w / Math.max(200, pxW);
  const fs = (v: number): number => v * k;
  const fsRef = useRef(fs);
  fsRef.current = fs;
  /** 벽 끝을 기존 절점에 붙이는 허용오차 — 화면 기준이되 너무 작아지지 않게 */
  const joinTol = Math.max(fs(12), 20);

  /**
   * 화면 좌표 → 사용자 좌표.
   *
   * getScreenCTM() 은 내장 뷰어(iframe)처럼 바깥에서 변형이 걸린 자리에서
   * null 을 주거나 어긋난 값을 줄 수 있다. 그러면 모든 클릭이 원점으로 떨어져
   * "클릭이 안 먹는" 것처럼 보인다. 그래서 요소의 실제 사각형과 viewBox 로
   * 직접 계산한다 (preserveAspectRatio 기본값 xMidYMid meet 기준).
   */
  const toView = useCallback(
    (e: { clientX: number; clientY: number }): Pt => {
      const svg = svgRef.current;
      if (!svg) return { x: vbRef.current.x, y: vbRef.current.y };
      const r = svg.getBoundingClientRect();
      const box = vbRef.current;
      if (r.width < 1 || r.height < 1) return { x: box.x, y: box.y };
      const sc = Math.min(r.width / box.w, r.height / box.h);
      const ox = r.left + (r.width - box.w * sc) / 2;
      const oy = r.top + (r.height - box.h * sc) / 2;
      return { x: box.x + (e.clientX - ox) / sc, y: box.y + (e.clientY - oy) / sc };
    },
    [],
  );

  /** 안쪽 g 가 scale(1,-1) 이라 y 부호를 뒤집는다 */
  const toWorld = useCallback(
    (e: { clientX: number; clientY: number }): Pt => {
      const v = toView(e);
      return { x: v.x, y: -v.y };
    },
    [toView],
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const cur = view ?? fitView();
      const at = toView(e);
      const f = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      const w = Math.min(400000, Math.max(1200, cur.w * f));
      const h = (w / cur.w) * cur.h;
      setView({
        x: at.x - ((at.x - cur.x) * w) / cur.w,
        y: at.y - ((at.y - cur.y) * h) / cur.h,
        w,
        h,
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [view, fitView, toView]);

  const snapOpts = useMemo(
    () => ({
      grid: sketchGrid,
      from: pen,
      ortho: true,
      // 화면에서 본 거리로 고정한다. 줌이 바뀌어도 손끝 느낌이 같다.
      nodeTol: Math.max(fsRef.current(12), 15),
      edgeTol: Math.max(fsRef.current(9), 10),
      kinds: snapKinds,
    }),
    [sketchGrid, pen, pxW, vb.w, snapKinds],
  );

  /**
   * Alt 가 눌린 상태의 스냅 설정.
   *
   * 미리보기(pointermove)에만 Alt 를 걸어 두고 **확정하는 쪽**(pointerdown ·
   * pointerup · 줄자 클릭 · 사각형)은 그대로 `snapOpts` 를 썼더니, 값 칸에
   * 1743 을 보여 주고 모델에는 격자로 깎인 1700 이 들어갔다 — 눈에 보인 숫자와
   * 모델이 다른, 가장 나쁜 종류의 어긋남이다. 미리보기와 확정이 반드시 같은
   * 기준을 써야 한다.
   */
  const optsFor = useCallback(
    (alt: boolean): SnapOptions =>
      alt ? { ...snapOpts, grid: 0, nodeTol: 0, edgeTol: 0 } : snapOpts,
    [snapOpts],
  );

  /** 커서에서 가장 가까운 벽 위 자리를 찾는다 (문·창 배치용) */
  const findHost = useCallback(
    (raw: Pt, width: number): HostHit | null => {
      let best: HostHit | null = null;
      let bestD = fs(16);
      for (const seg of segs) {
        const pr = projectOnSegment(raw, seg.a, seg.b, 1);
        if (pr.distance > bestD) continue;
        const L = dist(seg.a, seg.b);
        const half = width / 2;
        // 골조가 요구하는 단부 여유와 같은 값을 쓴다 (전에는 120 으로 달랐다)
        const margin = OPENING_CLEAR;
        if (L < width + 2 * margin) continue;

        const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
        const n = { x: -u.y, y: u.x };

        // 문 중심은 격자에 맞춘다. 그래야 커서가 중심의 어느 쪽인지가 의미를 갖는다.
        const g = Math.max(50, sketchGrid);
        const snapped = Math.round(pr.t / g) * g;
        const station = Math.min(Math.max(snapped, half + margin), L - half - margin);

        // 커서가 중심보다 시작점 쪽이면 그쪽에 경첩
        const hinge: Hinge = pr.t <= station ? 'START' : 'END';
        // 커서가 벽의 어느 면에 있는지 → 그쪽으로 열린다
        const side = (raw.x - seg.a.x) * n.x + (raw.y - seg.a.y) * n.y;
        const swing: Swing = side >= 0 ? 'POS' : 'NEG';

        bestD = pr.distance;
        best = {
          wallId: seg.id,
          station,
          a: seg.a,
          b: seg.b,
          u,
          n,
          thickness: thicknessOf(seg.id),
          length: L,
          hinge,
          swing,
        };
      }
      return best;
    },
    [segs, thicknessOf, fs, sketchGrid],
  );

  const addOpening = (host: HostHit): void => {
    const edge = sketch.edges.find((e) => e.id === host.wallId);
    if (!edge) return;
    const isDoor = tool === 'DOOR';
    const isCased = tool === 'CASED';
    const width = isDoor ? doorWidth : isCased ? casedWidth : windowWidth;
    const offset = Math.round((host.station - width / 2) / 10) * 10;
    // 다른 개구부와 겹치면 놓지 않는다
    const clash = edge.openings.find(
      (o) => offset < o.offset + o.width + 100 && o.offset < offset + width + 100,
    );
    if (clash) {
      flash(
        `여기는 ${OPENING_LABEL[clash.kind]}(${Math.round(clash.offset)}~` +
          `${Math.round(clash.offset + clash.width)}mm)와 겹칩니다 — 100mm 넘게 띄워 주세요`,
      );
      return;
    }
    const id = openingId(edge.id);
    setSketch(
      updateEdge(sketch, edge.id, {
        openings: [
          ...edge.openings,
          {
            id,
            kind: isDoor ? 'DOOR' : isCased ? 'CASED' : 'WINDOW',
            offset,
            width,
            sillHeight: isDoor || isCased ? 0 : windowSill,
            height: isDoor ? doorHeight : isCased ? casedHeight : windowHeight,
            ...(isDoor ? { hinge: host.hinge, swing: host.swing } : {}),
          },
        ],
      }),
      `${isDoor ? '문' : isCased ? '문틀' : '창'} 놓기`,
    );
    select({ kind: 'OPENING', wallId: edge.id, id });
    if (isDoor) {
      // 이제 마우스를 움직이면 경첩·열림 방향이 따라오고, 다시 클릭하면 확정된다
      const c = {
        x: host.a.x + host.u.x * (offset + width / 2),
        y: host.a.y + host.u.y * (offset + width / 2),
      };
      setOrient({ wallId: edge.id, id, c, u: host.u, n: host.n });
      setHostHit(null);
    }
  };

  // ── 키보드 ───────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      // Ctrl+Shift+M (또는 Ctrl+Alt+M) — 속성 입히기 (오토캐드의 MATCHPROP).
      // 본보기는 '커서가 올라가 있는 벽' 이다. 예전에는 '처음 고른 벽' 이었는데,
      // 띠 선택·방 선택·연쇄 선택은 클릭 순서가 아니라 스케치 순서로 담기므로
      // 안내문과 실제 본보기가 어긋났다. 커서로 집는 쪽이 캐드와 같고, 오른쪽
      // 단추 메뉴의 '이 벽 속성을 …' 와도 같은 벽을 가리킨다.
      // Ctrl 이 붙은 키는 아래 가드에서 통째로 걸러지므로 그보다 앞에 둔다.
      if (isLetter(e, 'm') && (e.ctrlKey || e.metaKey) && (e.shiftKey || e.altKey)) {
        if (e.repeat) return;
        if (dragRef.current) return;
        e.preventDefault();
        const src = hoverIdRef.current;
        const tgt =
          selection?.kind === 'WALLS'
            ? selection.ids
            : selection?.kind === 'WALL'
              ? [selection.id]
              : [];
        if (!src) {
          flash('본보기로 쓸 벽 위에 커서를 두고 Ctrl+Shift+M 하세요');
          return;
        }
        if (tgt.filter((id) => id !== src).length === 0) {
          flash('입힐 벽을 먼저 고르세요 — Ctrl 클릭으로 여러 장을 더할 수 있습니다');
          return;
        }
        matchPropsSel(src, tgt);
        return;
      }
      // Tab / Shift+Tab — 커서 밑 후보를 차례로 (레빗·오토캐드 공통).
      // 브라우저의 칸 이동을 막아야 하므로 preventDefault 한다.
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (dragRef.current) return;
        if (tool !== 'SELECT' && tool !== 'MOVE') return;
        e.preventDefault();
        tabCycle(e.shiftKey);
        return;
      }
      // 떠내기·붙여넣기 — 층 복제에 쓴다.
      // Ctrl+V 는 커서 자리에, Ctrl+Shift+V 는 같은 자리에 붙인다 (레빗의
      // '같은 자리 붙여넣기'). 커서가 캔버스 밖이면 같은 자리로 본다.
      if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
        const ids =
          selection?.kind === 'WALLS'
            ? selection.ids
            : selection?.kind === 'WALL'
              ? [selection.id]
              : null;
        if (!ids) {
          flash('떠낼 벽을 먼저 고르세요');
          return;
        }
        e.preventDefault();
        const c = copyEdges(sketch, ids);
        if (c.edges.length === 0) {
          // 고른 것이 이미 없어진 벽일 수 있다 (지운 뒤 선택이 남은 경우)
          flash('고른 벽을 찾을 수 없어 떠내지 못했습니다');
          return;
        }
        setClip(c);
        flash(`${c.edges.length}매를 떠냈습니다 — Ctrl+V 로 커서 자리에, Ctrl+Shift+V 로 같은 자리에`);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
        if (!clip || clip.edges.length === 0) {
          flash('떠낸 벽이 없습니다 — Ctrl+C 로 먼저 떠내세요');
          return;
        }
        e.preventDefault();
        const g = sketchGrid;
        const at = e.shiftKey ? null : cursorRef.current;
        const dx = at ? (g > 0 ? Math.round((at.x - clip.base.x) / g) * g : at.x - clip.base.x) : 0;
        const dy = at ? (g > 0 ? Math.round((at.y - clip.base.y) / g) * g : at.y - clip.base.y) : 0;
        const r = pasteEdges(sketch, clip.edges, dx, dy);
        if (r.edgeIds.length === 0) return;
        // 붙인 벽이 다른 벽을 가로지르면 나뉘면서 id 가 바뀐다 — 나뉜 조각으로 고른다
        commitWalls(r.sketch, false, r.edgeIds, `벽 ${r.edgeIds.length}매 붙여넣기`);
        flash(
          at
            ? `${r.edgeIds.length}매를 붙였습니다 — 선택된 채이니 화살표나 M 으로 다듬으세요`
            : `${r.edgeIds.length}매를 같은 자리에 붙였습니다`,
        );
        return;
      }
      // Q — 90° 돌리기 (스케치업의 Q 와 같은 자리). Shift 로 반대 방향.
      // 직각만 다루므로 90° 단위면 충분하다.
      if (isLetter(e, 'q')) {
        // 두 글자 도구 별칭(WA·DE…)으로 이미 먹은 글자는 넘긴다
        if (e.defaultPrevented) return;
        if (e.ctrlKey || e.metaKey) return; // Ctrl+Q 는 건드리지 않는다
        // 누르고 있는 동안 자동반복으로 되돌리기 이력이 통째로 밀려 나가는 것을 막는다
        if (e.repeat) return;
        // 끌는 중에 먹으면 끌기 결과가 삼켜진다 — 화살표 미세조정과 같은 규칙
        if (dragRef.current) return;
        const ids =
          selection?.kind === 'WALLS'
            ? selection.ids
            : selection?.kind === 'WALL'
              ? [selection.id]
              : null;
        if (!ids) {
          flash('돌릴 벽을 먼저 고르세요');
          return;
        }
        e.preventDefault();
        rotateSel(ids, e.shiftKey ? -1 : 1);
        return;
      }
      // G — 거울. 제자리 뒤집기(G · Shift+G)와 대칭 복사(Ctrl 과 함께).
      // 모듈 유닛을 좌우 반전해 붙이는 일이 흔하다.
      if (isLetter(e, 'g')) {
        // 두 글자 도구 별칭(WA·DE…)으로 이미 먹은 글자는 넘긴다
        if (e.defaultPrevented) return;
        if (e.repeat) return;
        if (dragRef.current) return;
        const ids =
          selection?.kind === 'WALLS'
            ? selection.ids
            : selection?.kind === 'WALL'
              ? [selection.id]
              : null;
        if (!ids) {
          flash('뒤집을 벽을 먼저 고르세요');
          return;
        }
        e.preventDefault();
        mirrorSel(ids, e.shiftKey ? 'Y' : 'X', e.ctrlKey || e.metaKey);
        return;
      }
      // 그 밖에 Ctrl/Cmd 가 붙은 키는 브라우저·리본 몫이다.
      // (Ctrl+F 가 화면맞춤까지 하고, Cmd+← 가 뒤로가기와 함께 벽을 밀던 것)
      if ((e.ctrlKey || e.metaKey) && e.key !== 'Escape') return;

      if (e.key === 'Escape') {
        // 끌던 중이면 끌기를 통째로 취소한다. 시작 상태로 되돌린다.
        const d = dragRef.current;
        if (d) {
          // 취소는 끌기 시작 상태로 통째로 되돌린다.
          // info.base 는 복사 끌기에서 복사본이 들어간 뒤라 그것으로 되돌리면 안 된다.
          // **자기가 쌓은 칸만** 거둔다 (화면이동·범위선택·사각형은 쌓지 않는다).
          if (d.pushed) cancelSketchEdit();
          dragWin.current?.();
          dragRef.current = null;
          setDragKind(null);
          setBand(null);
          setRect(null);
          setSnapHits([]);
          setTyped('');
          setVcb(null);
          setBlocked(null);
          flash('끌기를 취소했습니다');
          return;
        }
        // 그리던 것이 있으면 그것만 끊는다. 없으면 리본이 선택 도구로 돌린다.
        const wasBusy = !!pen || !!orient || !!arr || !!menu || !!tape;
        setArr(null);
        setMenu(null);
        setTape(null);
        setOrient(null);
        setPen(null);
        if (!wasBusy) {
          setTyped('');
          select(null);
          return;
        }
        setTyped('');
        select(null);
        return;
      }
      // 끌던 중: 숫자를 쳐서 치수를 확정한다 (VCB)
      {
        const d = dragRef.current;
        // 절점 끌기는 '무슨 치수'인지 정할 수 없어 숫자를 받지 않는다
        // 숫자를 받아 쓸 수 있는 끌기에서만 값 입력 상자를 연다.
      // 받아 놓고 버리면 "입력했는데 아무 일도 없다"가 된다.
      const typable =
        d?.info.kind !== 'NODE' &&
        d?.info.kind !== 'PAN' &&
        d?.info.kind !== 'BAND' &&
        d?.info.kind !== 'RECT';
      if (d?.armed && typable) {
          if (/^[0-9]$/.test(e.key)) {
            setTyped((v) => (v + e.key).slice(0, 6));
            return;
          }
          if (e.key === 'Backspace') {
            setTyped((v) => v.slice(0, -1));
            return;
          }
          if (e.key === 'Enter') {
            if (typed) applyTyped(Number(typed));
            setTyped('');
            return;
          }
        }
      }

      // 복사 직후: 숫자 + x 로 배열, 숫자 + / 로 등분 (스케치업과 같다)
      if (arr && !dragRef.current) {
        if (/^[0-9]$/.test(e.key)) {
          setTyped((v) => (v + e.key).slice(0, 3));
          return;
        }
        if (e.key === 'Backspace') {
          setTyped((v) => v.slice(0, -1));
          return;
        }
        if ((e.key === 'x' || e.key === 'X' || e.key === '*') && typed) {
          applyArray(Number(typed), 'TIMES');
          return;
        }
        if (e.key === '/' && typed) {
          applyArray(Number(typed), 'DIV');
          return;
        }
        if (e.key === 'Enter' && typed) {
          applyArray(Number(typed), 'TIMES');
          return;
        }
      }

      // 나누기: 숫자를 쳐서 시작점에서의 거리를 지정한다
      if (tool === 'SPLIT' && splitAt) {
        if (/^[0-9]$/.test(e.key)) {
          setTyped((v) => (v + e.key).slice(0, 6));
          return;
        }
        if (e.key === 'Backspace') {
          setTyped((v) => v.slice(0, -1));
          return;
        }
        if (e.key === 'Enter' && typed) {
          if (pinStop([splitAt.wallId], '나눌')) return;
          const r = splitEdge(sketch, splitAt.wallId, Number(typed));
          if ('error' in r) setSplitErr(r.error);
          else {
            setSketch(r.sketch, '벽 나누기');
            select({ kind: 'WALL', id: r.edgeIds[0] });
            setSplitErr(null);
          }
          setTyped('');
          return;
        }
      }
      if (pen && /^[0-9]$/.test(e.key)) {
        setTyped((v) => (v + e.key).slice(0, 6));
        return;
      }
      if (pen && e.key === 'Backspace') {
        setTyped((v) => v.slice(0, -1));
        return;
      }
      if (pen && e.key === 'Enter') {
        if (typed && hover) {
          const L = Number(typed);
          const d = { x: hover.point.x - pen.x, y: hover.point.y - pen.y };
          const n = Math.hypot(d.x, d.y);
          if (L > 0 && n > 1) {
            const to = { x: pen.x + (d.x / n) * L, y: pen.y + (d.y / n) * L };
            commitWalls(addEdge(sketch, pen, to, joinTol), false, undefined, '벽 그리기');
            setPen(to);
            setTyped('');
            return;
          }
        }
        setPen(null);
        setTyped('');
        return;
      }
      // 화살표로 미세조정.
      // 키를 누르고 있으면 자동 반복이 초당 수십 번 들어온다. 그때마다 되돌리기 칸을
      // 쌓으면 80칸짜리 이력이 통째로 밀려 나간다. 그래서 **한 묶음에 한 칸**만 쌓고
      // 나머지는 live 로 고친다. 손을 떼고 잠시 지나면 묶음이 닫힌다.
      if (
        (selection?.kind === 'WALLS' || selection?.kind === 'WALL') &&
        e.key.startsWith('Arrow')
      ) {
        e.preventDefault();
        const step = sketchGrid * (e.shiftKey ? 5 : 1);
        const d = { x: 0, y: 0 };
        if (e.key === 'ArrowLeft') d.x = -step;
        if (e.key === 'ArrowRight') d.x = step;
        if (e.key === 'ArrowUp') d.y = step;
        if (e.key === 'ArrowDown') d.y = -step;
        if (d.x === 0 && d.y === 0) return;
        // 고정된 벽은 화살표로도 안 움직인다 (손으로 끌 때와 같은 규칙)
        const ids = selection.kind === 'WALLS' ? selection.ids : [selection.id];
        const stuck = pinnedBlock(sketch, ids);
        if (stuck) {
          flash(stuck);
          return;
        }

        let next: Sketch | null = null;
        if (selection.kind === 'WALLS') {
          next = translateEdges(sketch, selection.ids, d.x, d.y);
          if (next === sketch) {
            flash('이웃 벽이 더 줄어들 수 없습니다 — 여기까지입니다');
            return;
          }
        } else {
          const seg = segs.find((x) => x.id === selection.id);
          if (!seg) return;
          const L = dist(seg.a, seg.b) || 1;
          const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
          const nv = { x: -u.y, y: u.x };
          const t = d.x * nv.x + d.y * nv.y;
          if (Math.abs(t) < 1e-6) {
            // 벽과 나란한 방향이다 — 밀 수 없다. 가만히 있으면 고장난 줄 안다.
            flash('벽은 제 길이 방향으로는 밀리지 않습니다 — 벽과 직각인 화살표를 쓰세요');
            return;
          }
          next = pushWall(sketch, selection.id, t);
        }
        if (!next) return;
        // 개구부·최소길이 한계에 걸려 제자리면 되돌리기 칸을 쌓지 않는다
        // (헛칸이 쌓이면 Ctrl+Z 를 눌러도 화면이 그대로다)
        if (sameSketch(next, sketch)) {
          flash('여기까지입니다 — 더 밀리지 않습니다');
          return;
        }
        // 화살표는 live 로 고치므로 commitWalls 를 안 지난다 — 여기서 따로 본다
        const hurt = pinnedDisturbed(sketch, next);
        if (hurt.length > 0) notifyPinned(hurt);
        if (nudgeTimer.current === null) beginSketchEdit('화살표 미세조정');
        else window.clearTimeout(nudgeTimer.current);
        nudgeTimer.current = window.setTimeout(() => {
          nudgeTimer.current = null;
        }, 700);
        setSketchLive(next);
        return;
      }
      // A — 고른 벽들을 한 줄로 맞춘다 (레빗의 AL). Shift 로 반대쪽에 맞춘다.
      if (isLetter(e, 'a')) {
        // 두 글자 도구 별칭(WA·DE…)으로 이미 먹은 글자는 넘긴다
        if (e.defaultPrevented) return;
        if (e.ctrlKey || e.metaKey) return; // Ctrl+A 는 건드리지 않는다
        if (e.repeat) return;
        if (dragRef.current) return;
        if (selection?.kind !== 'WALLS' || selection.ids.length < 2) {
          flash('맞출 벽을 둘 이상 고르세요 (Ctrl 클릭으로 더하기)');
          return;
        }
        e.preventDefault();
        alignSel(selection.ids, e.shiftKey ? 'MAX' : 'MIN');
        return;
      }
      if (isLetter(e, 'f')) setView(fitView());
      // P — 고정 (레빗의 핀). 다 잡은 벽을 실수로 끌거나 지우는 것을 막는다.
      // 잠기는 것은 자리·길이뿐이고, 역할·단면·개구부는 그대로 고칠 수 있다.
      if (isLetter(e, 'p')) {
        // 두 글자 도구 별칭(WA·DE…)으로 이미 먹은 글자는 넘긴다
        if (e.defaultPrevented) return;
        if (e.ctrlKey || e.metaKey) return; // Ctrl+P 는 인쇄다
        if (e.repeat) return;
        if (dragRef.current) return;
        const ids =
          selection?.kind === 'WALLS'
            ? selection.ids
            : selection?.kind === 'WALL'
              ? [selection.id]
              : null;
        if (!ids) {
          flash('고정할 벽을 고르세요');
          return;
        }
        e.preventDefault();
        const r = useApp.getState().togglePin(ids);
        if (r) {
          flash(
            r.pinned
              ? `${r.n}매를 고정했습니다 — 자리·길이가 잠깁니다 (P 로 풀기)`
              : `${r.n}매의 고정을 풀었습니다`,
          );
        }
        return;
      }

      // J — 고른 두 벽을 교점까지 늘이거나 잘라 모서리로 잇는다 (캐드의 trim/extend)
      if (isLetter(e, 'j')) {
        // 두 글자 도구 별칭(WA·DE…)으로 이미 먹은 글자는 넘긴다
        if (e.defaultPrevented) return;
        if (e.repeat) return;
        if (dragRef.current) return;
        if (selection?.kind !== 'WALLS' || selection.ids.length !== 2) {
          flash('모서리로 이을 두 벽을 고르세요 (Ctrl 클릭으로 둘)');
          return;
        }
        joinCorner(selection.ids[0]!, selection.ids[1]!);
      }
    };
    const onSpaceDown = (e: KeyboardEvent): void => {
      if (e.key === 'Shift') spaceRef.current = true;
    };
    const onSpaceUp = (e: KeyboardEvent): void => {
      if (e.key === 'Shift') spaceRef.current = false;
    };
    // Shift 를 누른 채 창을 벗어나면 keyup 이 오지 않는다. 그대로 두면
    // 돌아왔을 때 좌드래그가 계속 화면이동이 돼 범위 선택이 먹지 않는다.
    const onBlur = (): void => {
      spaceRef.current = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onSpaceDown);
    window.addEventListener('keyup', onSpaceUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onSpaceDown);
      window.removeEventListener('keyup', onSpaceUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    sketch, pen, typed, hover, selection, segs, sketchGrid, tool, splitAt, arr,
    clip, setClip, commitWalls, menu, tape,
    setSketch, setSketchLive, beginSketchEdit, flash,
    select, undoSketch, cancelSketchEdit, redoSketch, snapOpts.nodeTol, fitView, setTool,
  ]);

  // ── 포인터 ───────────────────────────────────────────────
  /**
   * 끌기를 시작한다.
   *
   * pointer capture 에 기대지 않고 window 에 직접 귀를 단다.
   * 캡처를 쓰면 끌리는 도형이 다시 그려질 때 캡처가 풀려 pointermove 가
   * 끊긴다. window 라면 커서가 캔버스를 벗어나도 끌기가 이어지고
   * 버튼을 떼면 반드시 끝난다.
   */
  const dragWin = useRef<(() => void) | null>(null);
  const onMoveRef = useRef<(e: PointerLike) => void>(() => undefined);
  const onUpRef = useRef<(e: PointerLike) => void>(() => undefined);
  /**
   * 이 끌기가 건드리게 될 벽들 — 고정(P) 검사에 쓴다.
   *
   * 끌기는 전부 `beginDrag` 를 지나므로 여기 한 곳에서 막으면 빠지는 길이 없다.
   * 개구부를 벽 안에서 미끄러뜨리는 것은 벽 자리를 안 바꾸므로 뺀다 (레빗도 같다).
   */
  const dragTouches = (info: NonNullable<DragInfo>): string[] => {
    switch (info.kind) {
      case 'NODE':
        // 절점을 끌면 그 절점에 매달린 벽이 모두 따라 움직인다
        return sketch.edges.filter((x) => x.a === info.id || x.b === info.id).map((x) => x.id);
      case 'MULTI':
        // 끌면서 Ctrl 을 눌러 복사로 바꿀 수 있어, 시작 때는 옮기기로 본다.
        // 고정된 벽을 복사하려면 Ctrl+C · Ctrl+V 를 쓴다.
        return info.ids;
      case 'MOVE':
        // 누를 때 이미 Ctrl 이었으면 복사다 — 원본을 안 건드리므로 통과시킨다
        return info.mode === 'COPY' ? [] : [info.id];
      case 'END': {
        // 벽 끝을 끌면 그 절점을 공유한 이웃 벽도 따라 늘어난다
        const ids = sketch.edges
          .filter((x) => x.a === info.nodeId || x.b === info.nodeId)
          .map((x) => x.id);
        return ids;
      }
      default:
        return [];
    }
  };

  const beginDrag = (e: PointerLike, info: NonNullable<DragInfo>): void => {
    // 고정된 벽은 손으로 끌 수 없다 (레빗의 핀)
    const blocked = pinnedBlock(sketch, dragTouches(info));
    if (blocked) {
      flash(blocked);
      return;
    }
    dragWin.current?.();
    setArr(null);
    setTyped('');
    // 네이티브 끌기가 시작되면 브라우저가 pointercancel 을 쏘고 우리 끌기가
    // 한 번 만에 끝난다. 그래서 pointerdown 의 기본 동작을 막아 둔다.
    (e as unknown as { preventDefault?: () => void }).preventDefault?.();
    dragRef.current = { info, armed: false, downX: e.clientX, downY: e.clientY };
    // 끌기를 시작한 손가락·펜만 듣는다. 태블릿에서 두 번째 손가락이 닿으면
    // 그 좌표로 벽이 뛰었고, 그 손가락을 떼면 끌기가 거기서 끝났다.
    const id = e.pointerId;
    const mine = (ev: PointerEvent): boolean =>
      typeof id !== 'number' || typeof ev.pointerId !== 'number' || ev.pointerId === id;
    const mv = (ev: PointerEvent): void => {
      if (mine(ev)) onMoveRef.current(ev);
    };
    const up = (ev: PointerEvent): void => {
      if (mine(ev)) onUpRef.current(ev);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    dragWin.current = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      dragWin.current = null;
    };
    setDragKind(info.kind);
  };

  useEffect(() => {
    setOrient(null);
    setArr(null);
    setTape(null);
  }, [tool]);

  /**
   * 손이 무언가에 붙들려 있는지 스토어에 알린다.
   *
   * 리본도 window 에서 키를 받는다. 이 깃발이 없으면 둘이 같은 키에 함께 반응한다.
   *   - Esc 로 끌기를 취소하면 리본이 도구까지 선택으로 되돌려 버렸다.
   *   - 값 입력 중 Backspace 로 숫자를 지우면 리본이 고른 벽을 지워 버렸다.
   */
  const setBusy = useApp((st) => st.setBusy);
  const setHold = useApp((st) => st.setHold);
  useEffect(() => {
    setBusy(!!pen || !!orient || dragKind !== null || typed !== '');
    setHold(dragKind !== null || typed !== '');
  }, [pen, orient, dragKind, typed, setBusy, setHold]);

  /**
   * 값 입력 상자 — 끌던 중에 숫자를 치고 Enter 하면 그 값으로 확정한다.
   * 스케치업의 VCB, 캐드의 직접 거리 입력과 같은 자리다.
   * 확정한 뒤에는 마우스를 더 움직여도 값이 흔들리지 않는다.
   */
  /**
   * 배열 — 방금 만든 복사본의 간격으로 여러 벌을 늘어놓는다.
   *
   * 스케치업과 같다. 복사한 직후 "3x" 를 치면 그 간격으로 3벌,
   * "3/" 를 치면 그 거리를 3칸으로 나눠 채운다. 모듈러 반복 배치에서
   * 같은 끌기를 되풀이하지 않아도 된다.
   */
  const applyArray = (n: number, mode: 'TIMES' | 'DIV'): void => {
    if (!arr) return;
    setTyped('');
    if (!(n > 1) || n > 50) {
      flash('배열 수는 2~50 사이여야 합니다');
      return;
    }
    const sk = useApp.getState().settings.sketch;
    // 배열은 "원본 + 한 벌" 을 보고 그 간격을 되풀이한다. 그 사이에
    //   - 원본이 교차점에서 나뉘었거나 (id 가 바뀐다)
    //   - 복사본을 Ctrl+Z 로 물렸거나 Delete 로 지웠으면
    // 몰래 반쪽짜리 배열이 만들어졌다. 자리로 확인하고 아니면 창을 닫는다.
    const now = segments(sk);
    const broken = arr.ids.some((id) => {
      const seg = now.find((x) => x.id === id);
      if (!seg) return true;
      const m = {
        x: (seg.a.x + seg.b.x) / 2 + arr.dx,
        y: (seg.a.y + seg.b.y) / 2 + arr.dy,
      };
      return !now.some((x) => x.id !== id && projectOnSegment(m, x.a, x.b, 1).distance < 1);
    });
    if (broken) {
      flash('복사본이 그대로가 아니라 배열할 수 없습니다 — 다시 복사해 주세요');
      setArr(null);
      return;
    }
    let next = sk;
    const added: string[] = [];
    if (mode === 'TIMES') {
      for (let k = 2; k <= n; k++) {
        const r = duplicateEdges(next, arr.ids, arr.dx * k, arr.dy * k);
        added.push(...r.edgeIds);
        next = r.sketch;
      }
    } else {
      for (let k = 1; k < n; k++) {
        const r = duplicateEdges(next, arr.ids, (arr.dx * k) / n, (arr.dy * k) / n);
        added.push(...r.edgeIds);
        next = r.sketch;
      }
    }
    if (added.length === 0) {
      setArr(null);
      return;
    }
    commitWalls(next, false, added, `벽 ${added.length}매 배열`);
    flash(mode === 'TIMES' ? `${n}벌로 배열했습니다` : `${n}칸으로 나눠 배열했습니다`);
    setArr(null);
  };

  const applyTyped = (value: number): boolean => {
    const d = dragRef.current;
    if (!d || !d.armed || !(value > 0)) return false;
    const info = d.info;
    const sign = d.live?.sign ?? 1;

    if (info.kind === 'MULTI') {
      const dir = d.live?.dir ?? { x: 1, y: 0 };
      const ids = info.copyIds ?? info.ids;
      setSketchLive(translateEdges(info.base, ids, dir.x * value, dir.y * value));
      d.locked = true;
      return true;
    }

    if (info.kind === 'MOVE') {
      if (info.mode === 'PUSH') {
        setSketchLive(pushWall(info.base, info.id, sign * value, 0));
      } else {
        const dir = d.live?.dir ?? { x: 1, y: 0 };
        const dx = dir.x * value;
        const dy = dir.y * value;
        if (info.mode === 'COPY') {
          const r = info.copyId
            ? { sketch: info.base, edgeId: info.copyId }
            : duplicateEdge(info.base, info.id, 0, 0);
          info.copyId = r.edgeId;
          info.base = r.sketch;
          setSketchLive(translateEdge(r.sketch, r.edgeId, dx, dy));
          select({ kind: 'WALL', id: r.edgeId });
        } else {
          setSketchLive(translateEdge(detachEdge(info.base, info.id), info.id, dx, dy));
        }
      }
      d.locked = true;
      return true;
    }

    if (info.kind === 'END') {
      const edge = sketch.edges.find((x) => x.id === info.wallId);
      if (!edge) return false;
      const anchor = info.nodeId === edge.a ? 'END' : 'START';
      const r = setEdgeLength(sketch, edge.id, value, anchor);
      if ('error' in r) {
        setBlocked(edge.id);
        flash(r.error);
        return false;
      }
      setSketchLive(r.sketch);
      d.locked = true;
      return true;
    }

    if (info.kind === 'OPENING') {
      const edge = sketch.edges.find((x) => x.id === info.wallId);
      const o = edge?.openings.find((x) => x.id === info.id);
      const seg = segs.find((x) => x.id === info.wallId);
      if (!edge || !o || !seg) return false;
      // 끌 때와 같은 한계를 먹인다. 숫자로 넣으면 벽 밖으로 나가던 것을 막는다.
      const L = dist(seg.a, seg.b);
      const lo = OPENING_CLEAR;
      const hi = L - o.width - OPENING_CLEAR;
      if (hi < lo) {
        flash('이 벽에는 개구부를 옮길 자리가 없습니다');
        return false;
      }
      const offset = Math.min(Math.max(value, lo), hi);
      if (Math.abs(offset - value) > 0.5) {
        flash(`위치는 ${Math.round(lo)}~${Math.round(hi)}mm 사이여야 합니다`);
      }
      setSketchLive(
        updateEdge(sketch, edge.id, {
          openings: edge.openings.map((x) => (x.id === o.id ? { ...x, offset } : x)),
        }),
      );
      setVcb(Math.round(offset));
      d.locked = true;
      return true;
    }

    if (info.kind === 'OPENING_EDGE') {
      const edge = sketch.edges.find((x) => x.id === info.wallId);
      const o = edge?.openings.find((x) => x.id === info.id);
      const seg = segs.find((x) => x.id === info.wallId);
      if (!edge || !o || !seg) return false;
      // 잡지 않은 쪽 옆선을 그대로 두고 폭만 바꾼다
      const L = dist(seg.a, seg.b);
      const far = info.side === 'START' ? o.offset + o.width : o.offset;
      // 끌 때와 같은 한계 — 음수 offset 이나 벽 밖으로 삐져나오는 폭을 막는다
      const maxW =
        info.side === 'START' ? far - OPENING_CLEAR : L - OPENING_CLEAR - o.offset;
      const width = Math.min(Math.max(value, MIN_OPENING), Math.max(MIN_OPENING, maxW));
      if (Math.abs(width - value) > 0.5) {
        flash(`폭은 ${MIN_OPENING}~${Math.round(Math.max(MIN_OPENING, maxW))}mm 사이여야 합니다`);
      }
      const offset = info.side === 'START' ? far - width : far;
      setSketchLive(
        updateEdge(sketch, edge.id, {
          openings: edge.openings.map((x) =>
            x.id === o.id ? { ...x, offset, width } : x,
          ),
        }),
      );
      setVcb(Math.round(width));
      d.locked = true;
      return true;
    }
    return false;
  };

  /** 복사본을 뺀 스케치를 끌기 내내 다시 쓰려고 들고 있는다 */
  const trimmedRef = useRef<{ base: Sketch; key: string; out: Sketch } | null>(null);

  /**
   * 스냅 기준점 모음.
   *
   * 복사 중에는 "복사본을 뺀 판" 에서 기준점을 뽑는다. 원본의 꼭지점·중간점에
   * 복사본을 딱 붙이는 것이 모듈 작업의 핵심인데, 전에는 원본까지 빼 버려서
   * 바로 옆에 붙여 복사하는 것만 안 됐다.
   * 다만 출발 자리(복사본이 원본 위에 겹쳐 있는 동안)에서 끈적이지 않도록,
   * 스냅 거리의 두 배를 벗어난 뒤부터 원본을 기준점으로 삼는다.
   */
  const anchorsFor = (
    base: Sketch,
    copyIds: string[] | null,
    moveNodes: Set<string>,
    far: boolean,
  ): SnapPoint[] => {
    if (copyIds && copyIds.length > 0 && far) {
      // 복사본을 뺀 스케치도 끌기 내내 같다 — 한 번 만들어 두고 다시 쓴다.
      // 매번 새 객체를 만들면 기준점 기억(snapAnchorsCached)이 소용없어진다.
      const key = copyIds.join(',');
      const got = trimmedRef.current;
      let b: Sketch;
      if (got && got.base === base && got.key === key) b = got.out;
      else {
        b = base;
        for (const id of copyIds) b = removeEdge(b, id);
        trimmedRef.current = { base, key, out: b };
      }
      return snapAnchorsCached(b, EMPTY_SKIP, thicknessOf);
    }
    return snapAnchorsCached(base, moveNodes, thicknessOf);
  };

  /**
   * Tab 연쇄 선택 — 커서 밑에 겹쳐 있는 후보를 차례로 돌려 본다 (캐드 공통).
   *
   * 문이 얹힌 벽, 가로지르는 두 벽, 같은 줄에 맞붙은 벽은 클릭만으로는
   * 위에 있는 것만 집힌다. 레빗·오토캐드는 그때 Tab 으로 다음 후보를 보여 준다.
   * Shift+Tab 은 거꾸로.
   *
   * 후보 목록이 바뀌면(커서가 다른 자리로 갔으면) 처음부터 센다.
   */
  const tabRef = useRef<{ key: string; i: number }>({ key: '', i: 0 });
  const tabCycle = (back: boolean): void => {
    const raw = cursorRef.current;
    if (!raw) {
      flash('커서를 평면 위에 두고 Tab 을 누르세요');
      return;
    }
    type Cand = { sel: Selection; label: string; d: number; ord: number };
    const cands: Cand[] = [];
    const slack = Math.max(fsRef.current(10), 15);
    for (const sg of segs) {
      const pr = projectOnSegment(raw, sg.a, sg.b, 1);
      // 벽 몸 안쪽까지 후보로 본다 — 두꺼운 벽은 중심선이 멀어도 눌린 셈이다
      const reach = slack + thicknessOf(sg.id) / 2;
      if (pr.distance > reach) continue;
      const edge = sketch.edges.find((x) => x.id === sg.id);
      // 그 자리에 개구부가 있으면 개구부가 위에 있다 (클릭도 그렇게 집는다)
      for (const o of edge?.openings ?? []) {
        if (pr.t >= o.offset && pr.t <= o.offset + o.width) {
          cands.push({
            sel: { kind: 'OPENING', wallId: sg.id, id: o.id },
            label: `${OPENING_LABEL[o.kind]} ${o.id}`,
            d: pr.distance,
            ord: 0,
          });
        }
      }
      cands.push({ sel: { kind: 'WALL', id: sg.id }, label: `벽 ${sg.id}`, d: pr.distance, ord: 1 });
    }
    if (cands.length === 0) {
      flash('커서 밑에 고를 것이 없습니다');
      return;
    }
    cands.sort((a, b) => a.d - b.d || a.ord - b.ord || a.label.localeCompare(b.label));
    const idOf = (q: Selection): string =>
      q?.kind === 'OPENING' ? `o:${q.wallId}:${q.id}` : q?.kind === 'WALL' ? `w:${q.id}` : '';
    const key = cands.map((c) => idOf(c.sel)).join('|');
    const here = cands.findIndex((c) => idOf(c.sel) === idOf(selection));
    const step = back ? -1 : 1;
    const from = tabRef.current.key === key ? tabRef.current.i : here;
    const n = cands.length;
    const i = ((from + step) % n + n) % n;
    tabRef.current = { key, i };
    select(cands[i]!.sel);
    flash(`${cands[i]!.label} (${i + 1}/${n})`);
  };

  /**
   * 고정된 벽이 끼어 있으면 그 작업을 하지 않고 까닭을 알린다.
   *
   * 키와 우클릭 메뉴가 같은 함수를 지나므로, 함수 머리에서 한 번만 막으면
   * 두 길이 함께 막힌다 — 키마다 따로 적으면 반드시 하나가 빠진다.
   */
  const pinStop = (ids: string[], what = '움직일'): boolean => {
    const msg = pinnedBlock(useApp.getState().settings.sketch, ids, what);
    if (msg) flash(msg);
    return !!msg;
  };

  /** 두 벽을 모서리로 잇는다 (J · 우클릭 메뉴) */
  const joinCorner = (id1: string, id2: string): void => {
    if (pinStop([id1, id2], '이을')) return;
    const r = cornerEdges(useApp.getState().settings.sketch, id1, id2);
    if ('error' in r) {
      flash(r.error);
      return;
    }
    commitWalls(r.sketch, false, [id1, id2], '모서리로 잇기');
    const how = r.moved > 0 ? `모서리로 이었습니다 — 끝을 ${r.moved}mm 옮겼습니다` : '모서리로 이었습니다';
    // 자리를 잃은 개구부는 반드시 알린다 (말없이 사라지면 도면을 보고서야 안다)
    flash(r.dropped > 0 ? `${how} · 자리가 없어진 개구부 ${r.dropped}개를 지웠습니다` : how);
  };

  /** 고른 벽을 뒤집는다 (G · Shift+G · Ctrl+G) */
  const mirrorSel = (ids: string[], axis: 'X' | 'Y', copy: boolean): void => {
    // 대칭 복사(copy)는 원본을 안 건드리므로 통과시킨다
    if (!copy && pinStop(ids, '뒤집을')) return;
    const sk = useApp.getState().settings.sketch;
    const b = edgesBounds(sk, ids);
    if (!b) {
      flash('뒤집을 벽이 없습니다');
      return;
    }
    // 제자리 뒤집기는 경계상자 가운데를 축으로 삼는다.
    //
    // 대칭 복사는 경계선에서 **벽 두께만큼** 더 나간 선을 축으로 삼는다.
    // 중심선에 그대로 비추면 두 모듈의 경계벽이 같은 자리에서 겹쳐
    // ("몸이 겹친다") 공간도 하나로 붙어 버린다. 두께만큼 띄우면 두 벽이
    // 면끼리 맞닿은 — 모듈 두 채를 실제로 붙여 놓은 — 모습이 된다.
    //
    // 경계선에 **닿는** 고른 벽 가운데 가장 두꺼운 것의 반두께를 쓴다. 두 끝점이
    // 1mm 안에 딱 맞는 벽만 찾던 때에는, 벽이 2mm만 틀어져 있거나 ㄱ·ㄷ 자로 골라
    // 경계 좌표가 직각 벽의 끝점으로 정해지면 말없이 0 이 되어 복사본이 원본과
    // 같은 자리에 겹쳤다.
    const TOUCH = 20; // mm — 자유 작도로 조금 틀어진 벽도 경계 벽으로 본다
    const halfAtLine = (v: number): number | null => {
      let best: number | null = null;
      for (const e of sk.edges) {
        if (!ids.includes(e.id)) continue;
        const qa = nodePt(sk, e.a);
        const qb = nodePt(sk, e.b);
        if (!qa || !qb) continue;
        const c = axis === 'X' ? [qa.x, qb.x] : [qa.y, qb.y];
        if (Math.abs(c[0]! - v) > TOUCH && Math.abs(c[1]! - v) > TOUCH) continue;
        const h = thicknessOf(e.id) / 2;
        if (best === null || h > best) best = h;
      }
      return best;
    };
    const far = axis === 'X' ? b.maxX : b.maxY;
    const found = copy ? halfAtLine(far) : null;
    const half = found ?? 0;
    // 제자리 뒤집기는 경계상자 가운데가 축이므로, 경계상자가 그 방향으로 납작하면
    // (벽 한 매, 또는 같은 줄로 이어진 벽들) 반드시 항등변환이다. 가만히 있으면
    // 고장난 줄 알고 같은 키를 또 누른다 — 무엇을 해야 하는지 알려 준다.
    const span = axis === 'X' ? b.maxX - b.minX : b.maxY - b.minY;
    if (!copy && span < 1) {
      flash(
        axis === 'X'
          ? '세로로 놓인 벽은 좌우로 뒤집어도 제자리입니다 — Shift+G 로 상하로 뒤집거나, M 으로 옮기세요'
          : '가로로 놓인 벽은 상하로 뒤집어도 제자리입니다 — G 로 좌우로 뒤집거나, M 으로 옮기세요',
      );
      return;
    }
    const at = copy ? far + half : axis === 'X' ? (b.minX + b.maxX) / 2 : (b.minY + b.maxY) / 2;
    const r = mirrorEdges(sk, ids, axis, at, copy);
    if ('error' in r) {
      flash(r.error);
      return;
    }
    commitWalls(r.sketch, false, r.edgeIds, copy ? '대칭 복사' : '거울 뒤집기');
    const side = axis === 'X' ? '좌우' : '상하';
    flash(
      copy
        ? found === null
          ? `${r.edgeIds.length}매를 ${side}로 대칭 복사했습니다 — 경계 벽을 찾지 못해 원본에 겹쳐 놓았습니다. M 으로 밀어 주세요`
          : `${r.edgeIds.length}매를 ${side}로 대칭 복사했습니다 — 화살표나 M 으로 다듬으세요`
        : `${r.edgeIds.length}매를 ${side}로 뒤집었습니다`,
    );
  };

  /** 고른 벽을 90° 돌린다 (Q · Shift+Q) */
  const rotateSel = (ids: string[], turns: 1 | -1): void => {
    if (pinStop(ids, '돌릴')) return;
    const sk = useApp.getState().settings.sketch;
    const b = edgesBounds(sk, ids);
    if (!b) {
      flash('돌릴 벽이 없습니다');
      return;
    }
    // 중심을 격자에 맞춰 두면 격자에 맞던 평면이 돌린 뒤에도 맞는다
    const g = sketchGrid;
    const snapC = (v: number): number => (g > 0 ? Math.round(v / g) * g : v);
    const r = rotateEdges(
      sk,
      ids,
      turns,
      snapC((b.minX + b.maxX) / 2),
      snapC((b.minY + b.maxY) / 2),
    );
    if ('error' in r) {
      flash(r.error);
      return;
    }
    commitWalls(r.sketch, false, r.edgeIds, '90° 회전');
    flash(`${r.edgeIds.length}매를 ${turns > 0 ? '반시계' : '시계'} 방향으로 90° 돌렸습니다`);
  };

  /**
   * 고른 벽들이 모두 세로면 'X', 모두 가로면 'Y'.
   * 섞여 있거나 비스듬하면 null — 무엇을 맞출지 정할 수 없다.
   */
  const axisOfSel = (ids: string[]): 'X' | 'Y' | null => {
    let vert = 0;
    let horiz = 0;
    for (const id of ids) {
      const seg = segs.find((x) => x.id === id);
      if (!seg) continue;
      if (Math.abs(seg.a.x - seg.b.x) < 1) vert += 1;
      else if (Math.abs(seg.a.y - seg.b.y) < 1) horiz += 1;
      else return null;
    }
    if (vert > 0 && horiz > 0) return null;
    return vert > 0 ? 'X' : horiz > 0 ? 'Y' : null;
  };

  /** 고른 벽들을 한 줄로 맞춘다 (A · Shift+A · 우클릭 메뉴) */
  const alignSel = (ids: string[], mode: 'MIN' | 'MAX' | 'CENTER'): void => {
    if (pinStop(ids, '맞출')) return;
    const axis = axisOfSel(ids);
    if (!axis) {
      flash('가로끼리 또는 세로끼리 고르세요 — 섞여 있으면 어디에 맞출지 정할 수 없습니다');
      return;
    }
    const r = alignEdges(useApp.getState().settings.sketch, ids, axis, mode);
    if ('error' in r) {
      flash(r.error);
      return;
    }
    commitWalls(r.sketch, false, ids, '한 줄로 맞추기');
    // 조사까지 같이 적는다 (왼쪽'으로' · 가운데'로')
    const where =
      mode === 'CENTER'
        ? '가운데로'
        : axis === 'X'
          ? mode === 'MIN'
            ? '왼쪽으로'
            : '오른쪽으로'
          : mode === 'MIN'
            ? '아래로'
            : '위로';
    const tail = r.stuck.length > 0 ? ` · 개구부에 걸린 ${r.stuck.length}매는 그대로입니다` : '';
    flash(`${r.moved}매를 ${where} 맞췄습니다${tail}`);
  };

  /**
   * 본보기 벽의 속성을 고른 벽들에 입힌다 (오토캐드의 MATCHPROP).
   * 역할·스터드 단면만 간다 — 길이·개구부는 그 벽 자체이므로 손대지 않는다.
   */
  const matchPropsSel = (sourceId: string, ids: string[]): void => {
    const r = matchEdgeProps(useApp.getState().settings.sketch, sourceId, ids);
    if ('error' in r) {
      flash(r.error);
      return;
    }
    if (r.changed === 0) {
      flash('이미 본보기 벽과 같은 속성입니다');
      return;
    }
    // 속성만 바뀌므로 교차 정리가 필요 없다 — 되돌리기 한 칸으로 바로 반영한다
    setSketch(r.sketch, `속성 입히기 ${r.changed}매`);
    flash(
      `본보기 벽(${sourceId})의 역할·단면을 ${r.changed}매에 입혔습니다` +
        (r.auto ? ' — 본보기가 자동 설정이라 입힌 벽도 자동이 됩니다' : ''),
    );
  };

  /** 고른 벽들의 간격을 고르게 벌린다 (우클릭 메뉴) */
  const distributeSel = (ids: string[]): void => {
    if (pinStop(ids, '벌릴')) return;
    const axis = axisOfSel(ids);
    if (!axis) {
      flash('가로끼리 또는 세로끼리 고르세요 — 섞여 있으면 간격을 잴 수 없습니다');
      return;
    }
    const r = distributeEdges(useApp.getState().settings.sketch, ids, axis);
    if ('error' in r) {
      flash(r.error);
      return;
    }
    commitWalls(r.sketch, false, ids, '간격 고르게 벌리기');
    const tail = r.stuck.length > 0 ? ` · 개구부에 걸린 ${r.stuck.length}매는 그대로입니다` : '';
    flash(`${r.moved}매를 고른 간격으로 벌렸습니다${tail}`);
  };

  /** 도면 위에서 고친 치수를 먹인다 (시작점을 붙잡고 끝점을 옮긴다) */
  const applyDim = (): void => {
    const d = dimEdit;
    if (!d) return;
    const v = Number(d.draft);
    const sk = useApp.getState().settings.sketch;
    const now = sk.edges.find((x) => x.id === d.id);
    const seg0 = now ? segments(sk).find((x) => x.id === d.id) : null;
    if (!Number.isFinite(v) || v <= 0 || (seg0 && Math.abs(dist(seg0.a, seg0.b) - v) < 0.5)) {
      setDimEdit(null); // 빈칸이거나 바뀐 것이 없다 — 조용히 닫는다
      return;
    }
    if (pinStop([d.id], '길이를 바꿀')) {
      setDimEdit(null);
      return;
    }
    // 속성 패널의 '고정할 끝'과 같은 값을 쓴다 (설정이 한 군데만 듣는 일이 없도록)
    const r = setEdgeLength(sk, d.id, v, useApp.getState().lenAnchor);
    if ('error' in r) {
      // 치던 숫자를 버리지 않는다 — 칸을 열어 둔 채로 까닭만 알린다
      flash(r.error);
      return;
    }
    setDimEdit(null);
    commitWalls(r.sketch, false, [d.id], '벽 길이');
    flash(`길이를 ${Math.round(v)}mm 로 고쳤습니다`);
  };

  const onMove = (e: PointerLike): void => {
    const d = dragRef.current;
    // 숫자로 값을 확정했으면 손이 떨려도 그 값을 유지한다
    if (d?.locked) return;

    if (d && !d.armed) {
      const moved = Math.hypot(e.clientX - d.downX, e.clientY - d.downY);
      if (moved < DRAG_THRESHOLD) return;
      d.armed = true;
      // 끌기 시작 — 열려 있던 우클릭 메뉴는 닫는다. 리눅스·맥은 누르는
      // 순간 메뉴를 띄우므로, 그대로 끌면 메뉴가 화면에 남았다.
      setMenu(null);
      // 드래그 한 번 = 되돌리기 한 칸. 무엇을 끌었는지 이름을 붙여 둬야
      // Ctrl+Z 를 누르기 전에 무엇이 취소될지 보인다.
      if (d.info.kind !== 'PAN' && d.info.kind !== 'BAND' && d.info.kind !== 'RECT') {
        beginSketchEdit(DRAG_LABEL[d.info.kind]);
        d.pushed = true;
        d.pushedAt = useApp.getState().settings.sketch;
      }
    }

    if (d?.info.kind === 'PAN') {
      const v = toView(e);
      setView({
        x: d.info.vb.x - (v.x - d.info.sx),
        y: d.info.vb.y - (v.y - d.info.sy),
        w: d.info.vb.w,
        h: d.info.vb.h,
      });
      return;
    }

    const raw = toWorld(e);
    cursorRef.current = raw; // 붙여넣기 자리로 쓴다

    if (d?.info.kind === 'BAND') {
      setBand({ a: d.info.a, b: raw });
      return;
    }

    if (d?.info.kind === 'RECT') {
      const sr2 = snap(sketch, raw, { ...optsFor(e.altKey), from: null, ortho: false });
      setRect({ a: d.info.a, b: sr2.point });
      return;
    }

    if (orient && !d) {
      const du = (raw.x - orient.c.x) * orient.u.x + (raw.y - orient.c.y) * orient.u.y;
      const dn = (raw.x - orient.c.x) * orient.n.x + (raw.y - orient.c.y) * orient.n.y;
      const hinge: Hinge = du >= 0 ? 'END' : 'START';
      const swing: Swing = dn >= 0 ? 'POS' : 'NEG';
      const edge = sketch.edges.find((x) => x.id === orient.wallId);
      const op = edge?.openings.find((x) => x.id === orient.id);
      if (edge && op && (op.hinge !== hinge || op.swing !== swing)) {
        setSketchLive(
          updateEdge(sketch, edge.id, {
            openings: edge.openings.map((x) =>
              x.id === op.id ? { ...x, hinge, swing } : x,
            ),
          }),
        );
      }
      return;
    }

    if (tool === 'SPLIT' && !d) {
      let best: typeof splitAt = null;
      let bestD = fs(14);
      for (const seg of segs) {
        const pr = projectOnSegment(raw, seg.a, seg.b, 1);
        if (pr.distance > bestD || !pr.interior) continue;
        bestD = pr.distance;
        const L = dist(seg.a, seg.b);
        const g = sketchGrid > 0 ? sketchGrid : 10;
        const station = Math.min(Math.max(Math.round(pr.t / g) * g, 0), L);
        best = {
          wallId: seg.id,
          station,
          length: L,
          point: {
            x: seg.a.x + ((seg.b.x - seg.a.x) / L) * station,
            y: seg.a.y + ((seg.b.y - seg.a.y) / L) * station,
          },
        };
      }
      setSplitAt(best);
      if (best) {
        // 미리보기에서는 상태줄을 울리지 않는다 — 포인터가 움직일 때마다
        // 같은 말을 다시 띄우면 깜박거린다. 나누기 칸의 안내문으로만 보여 준다.
        const stuck = pinnedBlock(sketch, [best.wallId], '나눌');
        if (stuck) {
          setSplitErr(stuck);
          return;
        }
        const r = splitEdge(sketch, best.wallId, best.station);
        setSplitErr('error' in r ? r.error : null);
      } else setSplitErr(null);
      return;
    }

    if (placing && !d) {
      setHostHit(findHost(raw, newW));
      return;
    }

    // 줄자 둘째 점은 첫 점을 기준으로 추론한다 (직교·연장선).
    // 미리보기와 클릭이 같은 기준을 써야 눈에 보인 숫자가 그대로 얼어붙는다.
    // Alt 는 어디서나 "스냅·격자 무시" 로 같게 둔다 — 끌기 종류마다 다르면
    // 손이 기억할 수 없다. 격자·절점·변 스냅만 끄고 직교(Shift)는 그대로.
    const freeSnap = e.altKey;
    const liveOpts = optsFor(freeSnap);
    const sr = snap(
      sketch,
      raw,
      tool === 'TAPE' && tape && !tape.done ? { ...liveOpts, from: tape.a } : liveOpts,
    );
    setHover(sr);
    if (tool === 'TAPE' && tape && !tape.done) {
      setTape({ a: tape.a, b: sr.point, done: false });
      return;
    }

    if (!d) return;
    const info = d.info;

    if (info.kind === 'NODE') {
      let to = sr.point;
      const cur = nodePt(sketch, info.id);
      if (freeSnap) setSnapHits([]);
      else if (cur) {
        const anchors = snapAnchorsCached(sketch, skipSet(info.id), thicknessOf);
        const r = snapTranslation(
          [cur],
          anchors,
          { x: to.x - cur.x, y: to.y - cur.y },
          snapOpts.nodeTol,
          snapKinds,
        );
        to = { x: cur.x + r.delta.x, y: cur.y + r.delta.y };
        setSnapHits(r.hits);
      }
      const next = moveNode(sketch, info.id, to);
      // 끌고 있는 절점에 붙은 벽만 본다. 멀리 있는 짧은 벽 하나 때문에
      // 평면 전체가 안 움직이던 문제를 막는다.
      const bad = tooShortWalls(next).filter((x) => x.a === info.id || x.b === info.id);
      if (bad.length > 0) {
        setBlocked(bad[0]!.id);
        return;
      }
      setBlocked(null);
      setSketchLive(next);
      return;
    }

    if (info.kind === 'END') {
      // 벽 끝을 그 벽의 축 위에서만 움직인다 (직각 유지)
      const edge = sketch.edges.find((x) => x.id === info.wallId);
      const seg = segs.find((x) => x.id === info.wallId);
      if (!edge || !seg) return;
      const other = info.nodeId === edge.a ? seg.b : seg.a;
      const L = dist(seg.a, seg.b) || 1;
      const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
      const t = (raw.x - other.x) * u.x + (raw.y - other.y) * u.y;
      const gridNow = freeSnap ? 0 : sketchGrid;
      // 객체 스냅 — 벽 끝도 다른 벽의 기준점에 물려야 한다. 끝을 늘려 옆 벽
      // 면에 딱 맞추는 건 평면에서 가장 흔한 손짓인데, 예전에는 격자뿐이라
      // 격자에 안 맞는 자리(벽 두께 140 등)에는 눈대중으로 맞출 수밖에 없었다.
      // 축 하나 위를 가므로 M 끌기·3D 벽 밀기와 같은 규칙(snapAlongAxis)을 쓴다.
      //
      // 단, **아직 안 움직인** 상태에서는 물리면 안 된다. 끌기 시작 자리에는
      // 이웃 벽(끝점을 공유해 함께 늘어나는 벽)의 면 기준점이 반 두께 옆에
      // 그대로 남아 있어, 손을 조금 떼자마자 원래 길이로 되끌려 간다.
      // M 끌기 쪽에 이미 같은 문턱이 있다.
      if (d.t0 === undefined) {
        const node0 = info.nodeId === edge.a ? seg.a : seg.b;
        d.t0 = (node0.x - other.x) * u.x + (node0.y - other.y) * u.y;
      }
      const t0 = d.t0;
      const MIN_PUSH = Math.max(sketchGrid, 20);
      let g: number;
      let hit = false;
      if (!freeSnap && Math.abs(t - t0) > MIN_PUSH) {
        // 끌리는 벽 자신의 기준점은 길이가 바뀌는 동안 모두 헛값이라 뺀다
        const anchors = snapAnchorsCached(sketch, skipSet(edge.a, edge.b), thicknessOf);
        const r = snapAlongAxis([{ x: other.x, y: other.y }], anchors, u, t, joinTol, snapKinds);
        if (r.hits.length > 0) {
          g = r.t;
          hit = true;
          setSnapHits(r.hits);
        } else {
          g = t;
          setSnapHits([]);
        }
      } else {
        g = t;
        setSnapHits([]);
      }
      // 격자는 객체 스냅에 밀린다 (캐드 공통)
      if (!hit) g = gridNow > 0 ? Math.round(t / gridNow) * gridNow : t;
      const lmin = minWallLength(edge);
      const sgn = g < 0 ? -1 : 1;
      if (Math.abs(g) < lmin) {
        g = sgn * (gridNow > 0 ? Math.ceil(lmin / gridNow) * gridNow : lmin);
        setBlocked(edge.id);
      } else {
        setBlocked(null);
      }
      d.live = { label: '길이', value: Math.abs(g), sign: sgn };
      setVcb(Math.round(Math.abs(g)));
      setSketchLive(
        moveNode(sketch, info.nodeId, { x: other.x + u.x * g, y: other.y + u.y * g }),
      );
      return;
    }

    if (info.kind === 'OPENING_EDGE') {
      const edge = sketch.edges.find((x) => x.id === info.wallId);
      const seg = segs.find((x) => x.id === info.wallId);
      if (!edge || !seg) return;
      const o = edge.openings.find((x) => x.id === info.id);
      if (!o) return;
      const pr = projectOnSegment(raw, seg.a, seg.b, 1);
      const L = dist(seg.a, seg.b);
      const clear = OPENING_CLEAR;
      const g = freeSnap ? 1 : sketchGrid > 0 ? sketchGrid : 10;
      const at = Math.round(pr.t / g) * g;
      let offset = o.offset;
      let width = o.width;
      if (info.side === 'START') {
        const far = o.offset + o.width;
        const next = Math.min(Math.max(at, clear), far - MIN_OPENING);
        offset = next;
        width = far - next;
      } else {
        const next = Math.max(Math.min(at, L - clear), o.offset + MIN_OPENING);
        width = next - o.offset;
      }
      d.live = { label: '폭', value: width, sign: 1 };
      setVcb(Math.round(width));
      setSketchLive(
        updateEdge(sketch, edge.id, {
          openings: edge.openings.map((x) => (x.id === o.id ? { ...x, offset, width } : x)),
        }),
      );
      return;
    }

    if (info.kind === 'OPENING') {
      const edge = sketch.edges.find((x) => x.id === info.wallId);
      const seg = segs.find((x) => x.id === info.wallId);
      if (!edge || !seg) return;
      const pr = projectOnSegment(raw, seg.a, seg.b, 1);
      const o = edge.openings.find((x) => x.id === info.id);
      if (!o) return;
      const L = dist(seg.a, seg.b);
      const step = freeSnap ? 1 : 10;
      const next = Math.round((pr.t - info.grab) / step) * step;
      const offset = Math.min(Math.max(next, 100), L - o.width - 100);
      d.live = { label: '위치', value: offset, sign: 1 };
      setVcb(Math.round(offset));
      setSketchLive(
        updateEdge(sketch, edge.id, {
          openings: edge.openings.map((x) => (x.id === o.id ? { ...x, offset } : x)),
        }),
      );
      return;
    }

    if (info.kind === 'MULTI') {
      // 벽 하나를 옮길 때와 같이, 끌는 도중 Ctrl 로 복사로 바꿀 수 있다.
      // 모듈 네 벽을 골라 복사하면 복사본도 네 귀가 붙은 한 덩어리로 남는다.
      const wantCopy = e.ctrlKey || e.metaKey;
      if (wantCopy !== !!info.copyIds) {
        if (info.copyIds) {
          let back = info.base;
          for (const id of info.copyIds) back = removeEdge(back, id);
          info.base = back;
          delete info.copyIds;
          select({ kind: 'WALLS', ids: info.ids });
        } else {
          const r = duplicateEdges(info.base, info.ids, 0, 0);
          info.base = r.sketch;
          info.copyIds = r.edgeIds;
          if (r.edgeIds.length > 0) select({ kind: 'WALLS', ids: r.edgeIds });
        }
      }
      const moveIds = info.copyIds ?? info.ids;
      info.noSnap = e.altKey;
      const g = info.noSnap ? 0 : sketchGrid;
      let dx = raw.x - info.start.x;
      let dy = raw.y - info.start.y;
      // 직각을 지키려고 더 많이 움직인 축으로만 간다 (Shift 로 대각 허용)
      if (!e.shiftKey && Math.abs(dx) > Math.abs(dy)) dy = 0;
      else if (!e.shiftKey) dx = 0;
      const rawMag0 = Math.hypot(dx, dy);
      const rawDir0 = rawMag0 > 0 ? { x: dx / rawMag0, y: dy / rawMag0 } : null;
      if (g > 0) {
        dx = Math.round(dx / g) * g;
        dy = Math.round(dy / g) * g;
      }
      if (!info.noSnap) {
        // 원본과 복사본의 절점은 둘 다 스냅 대상에서 뺀다.
        // 복사본은 처음 원본 위에 겹쳐 있어, 빼지 않으면 거기 붙어 떨어지지 않는다.
        const skip = new Set<string>();
        for (const x of info.base.edges) {
          if (!info.ids.includes(x.id) && !moveIds.includes(x.id)) continue;
          skip.add(x.a);
          skip.add(x.b);
        }
        const mv = wallsSnapPoints(info.base, moveIds, thicknessOf);
        const anchors = anchorsFor(
          info.base,
          info.copyIds ?? null,
          skip,
          Math.hypot(dx, dy) > joinTol * 2,
        );
        const r = snapTranslation(mv, anchors, { x: dx, y: dy }, joinTol, snapKinds);
        dx = r.delta.x;
        dy = r.delta.y;
        setSnapHits(r.hits);
      } else setSnapHits([]);
      const mag = Math.hypot(dx, dy);
      d.live = {
        label: `${moveIds.length}매 ${info.copyIds ? '복사' : '이동'}`,
        value: mag,
        sign: dx + dy < 0 ? -1 : 1,
        dir: mag > 0 ? { x: dx / mag, y: dy / mag } : (rawDir0 ?? d.live?.dir ?? { x: 1, y: 0 }),
      };
      setVcb(Math.round(mag));
      const moved = translateEdges(info.base, moveIds, dx, dy);
      // 이웃 벽이 더 줄 수 없으면 translateEdges 가 거절한다 — 왜 멈췄는지 알린다
      setBlocked(moved === info.base && (dx !== 0 || dy !== 0) ? (moveIds[0] ?? null) : null);
      setSketchLive(moved);
      return;
    }

    if (info.kind === 'MOVE') {
      // 보조키는 끌고 있는 중에도 바꿀 수 있다. 스케치업에서 Ctrl 을
      // 도중에 눌러 복사로 바꾸는 손버릇을 그대로 쓸 수 있게.
      const wantMode: 'PUSH' | 'FREE' | 'COPY' =
        e.ctrlKey || e.metaKey ? 'COPY' : e.shiftKey ? 'FREE' : 'PUSH';
      if (wantMode !== info.mode) {
        if (info.mode === 'COPY' && info.copyId) {
          // 복사를 취소하면 만들어 둔 복사본을 지운다
          info.base = removeEdge(info.base, info.copyId);
          delete info.copyId;
          select({ kind: 'WALL', id: info.id });
        }
        info.mode = wantMode;
      }
      info.noSnap = e.altKey;
      const g = info.noSnap ? 0 : sketchGrid;
      const snapTo = (v: number): number => (g > 0 ? Math.round(v / g) * g : v);
      if (info.mode === 'PUSH') {
        const e0 = info.base.edges.find((x) => x.id === info.id);
        const a0 = e0 ? nodePt(info.base, e0.a) : null;
        const b0 = e0 ? nodePt(info.base, e0.b) : null;
        if (!e0 || !a0 || !b0) return;
        const L = dist(a0, b0) || 1;
        const u = { x: (b0.x - a0.x) / L, y: (b0.y - a0.y) / L };
        const nv = { x: -u.y, y: u.x };
        // 부호는 격자·스냅을 먹이기 **전**의 날 값으로 잡는다.
        // 격자에 맞춰 0 이 되면 "어느 쪽으로 끌었나"를 잃어, 숫자를 쳤을 때
        // 반대쪽으로 튀어 나갔다.
        const rawT = (raw.x - info.start.x) * nv.x + (raw.y - info.start.y) * nv.y;
        let t = rawT;
        if (g > 0) t = Math.round(t / g) * g;
        // 밀 때도 다른 벽의 기준점에 물린다 — 격자보다 객체 스냅이 우선이다.
        //
        // 다만 **밀기 시작도 안 한** 상태에서는 물리면 안 된다. 커서를 벽
        // 길이 방향으로만 움직이면 rawT 가 0 인데, 그때도 스냅을 돌리면
        // 허용오차(화면 기준이라 축소할수록 커진다) 안의 기준점으로 벽이
        // 수백 mm 튀어 나갔다. 3D 쪽에는 이미 같은 문턱이 있다.
        const MIN_PUSH = Math.max(sketchGrid, 20);
        if (!info.noSnap && Math.abs(rawT) > MIN_PUSH) {
          const mv = wallSnapPoints(info.base, info.id, thicknessOf(info.id));
          const anchors = snapAnchorsCached(info.base, skipSet(e0.a, e0.b), thicknessOf);
          const r = snapAlongAxis(mv, anchors, nv, t, joinTol, snapKinds);
          // 스냅이 끌던 방향을 뒤집어 버리면 쓰지 않는다 — 오른쪽으로 끄는데
          // 왼쪽 기준점에 붙으면 손과 화면이 어긋난다.
          if (r.t * rawT >= 0) {
            t = r.t;
            setSnapHits(r.hits);
          } else setSnapHits([]);
        } else setSnapHits([]);
        const next = pushWall(info.base, info.id, t, 0);
        setSketchLive(next);
        // 커서가 가자는 만큼 못 갔으면 개구부 한계에 걸린 것이다 — 왜 멈췄는지 알린다
        const q1 = nodePt(next, e0.a);
        const applied = q1 ? (q1.x - a0.x) * nv.x + (q1.y - a0.y) * nv.y : 0;
        setBlocked(Math.abs(t - applied) > 1 ? info.id : null);
        d.live = { label: '밀기', value: Math.abs(applied), sign: rawT < 0 ? -1 : 1 };
        setVcb(Math.round(Math.abs(applied)));
        return;
      }
      // 자유 이동 / 복사 — 직각을 지키려고 더 많이 움직인 축으로만 간다
      let dx = raw.x - info.start.x;
      let dy = raw.y - info.start.y;
      if (!e.shiftKey && Math.abs(dx) > Math.abs(dy)) dy = 0;
      else if (!e.shiftKey) dx = 0;
      // 방향은 격자에 맞추기 **전**의 날 값에서 뽑는다 (아래 dir)
      const rawMag = Math.hypot(dx, dy);
      const rawDir = rawMag > 0 ? { x: dx / rawMag, y: dy / rawMag } : null;
      dx = snapTo(dx);
      dy = snapTo(dy);
      // 다른 벽의 끝점·중점에 물린다. 격자보다 객체 스냅이 우선이다.
      if (!info.noSnap) {
        const e0 = info.base.edges.find((x) => x.id === info.id);
        const a0 = e0 ? nodePt(info.base, e0.a) : null;
        const b0 = e0 ? nodePt(info.base, e0.b) : null;
        if (e0 && a0 && b0) {
          // 끌고 있는 벽의 경계상자 기준점(꼭지점 4 · 중간점 4)이 함께 움직인다
          const mv = wallSnapPoints(info.base, info.id, thicknessOf(info.id));
          // 복사본 자신에게 물리지 않도록 그 절점도 뺀다
          const skip = new Set([e0.a, e0.b]);
          const cp = info.copyId ? info.base.edges.find((x) => x.id === info.copyId) : null;
          if (cp) {
            skip.add(cp.a);
            skip.add(cp.b);
          }
          const anchors = anchorsFor(
            info.base,
            info.copyId ? [info.copyId] : null,
            skip,
            Math.hypot(dx, dy) > joinTol * 2,
          );
          const r = snapTranslation(mv, anchors, { x: dx, y: dy }, joinTol, snapKinds);
          dx = r.delta.x;
          dy = r.delta.y;
          setSnapHits(r.hits);
        }
      } else setSnapHits([]);
      const mag = Math.hypot(dx, dy);
      d.live = {
        label: info.mode === 'COPY' ? '복사 거리' : '이동',
        value: mag,
        sign: dx + dy < 0 ? -1 : 1,
        dir: mag > 0 ? { x: dx / mag, y: dy / mag } : (rawDir ?? d.live?.dir ?? { x: 1, y: 0 }),
      };
      setVcb(Math.round(Math.hypot(dx, dy)));
      if (info.mode === 'COPY') {
        if (!info.copyId) {
          const r = duplicateEdge(info.base, info.id, 0, 0);
          info.copyId = r.edgeId;
          info.base = r.sketch;
          select({ kind: 'WALL', id: r.edgeId });
        }
        setSketchLive(translateEdge(info.base, info.copyId, dx, dy));
        return;
      }
      const detached = detachEdge(info.base, info.id);
      setSketchLive(translateEdge(detached, info.id, dx, dy));
      return;
    }

  };

  const onDown = (e: React.PointerEvent): void => {
    if (e.button === 1 || e.button === 2 || spaceRef.current) {
      const v = toView(e);
      capture(svgRef.current, e.pointerId);
      beginDrag(e, { kind: 'PAN', sx: v.x, sy: v.y, vb });
      return;
    }
    if (e.button !== 0) return;
    const raw = toWorld(e);

    if (tool === 'RECT') {
      capture(svgRef.current, e.pointerId);
      const sr = snap(sketch, raw, { ...optsFor(e.altKey), from: null, ortho: false });
      beginDrag(e, { kind: 'RECT', a: sr.point });
      return;
    }

    if (tool === 'WALL') {
      const sr = snap(sketch, raw, optsFor(e.altKey));
      penDownRef.current = { x: e.clientX, y: e.clientY };
      if (!pen) {
        setPen(sr.point);
      } else if (dist(pen, sr.point) > 1) {
        const before = sketch.edges.length;
        const next = addEdge(sketch, pen, sr.point, joinTol);
        if (next.edges.length === before) {
          // 두 가지 이유로 안 생긴다. 어느 쪽인지 가려서 알려야 쓸모가 있다.
          flash(
            dist(pen, sr.point) <= joinTol
              ? `끝점이 시작점에 붙어 벽이 생기지 않았습니다 — ` +
                `${Math.round(joinTol)}mm 보다 길게 찍거나 숫자를 입력하세요`
              : '이미 같은 자리에 벽이 있습니다',
          );
        } else {
          commitWalls(next, false, undefined, '벽 그리기');
          setPen(sr.kind === 'NODE' ? null : sr.point);
        }
      } else {
        flash('같은 자리를 두 번 찍었습니다');
      }
      setTyped('');
      capture(svgRef.current, e.pointerId);
      return;
    }

    if (tool === 'SPLIT') {
      if (!splitAt) return;
      if (pinStop([splitAt.wallId], '나눌')) return;
      const r = splitEdge(sketch, splitAt.wallId, splitAt.station);
      if ('error' in r) {
        setSplitErr(r.error);
        return;
      }
      setSketch(r.sketch, '벽 나누기');
      select({ kind: 'WALL', id: r.edgeIds[0] });
      setTyped('');
      return;
    }

    if (orient) {
      setOrient(null);
      return;
    }

    if (placing) {
      const host = findHost(raw, newW);
      if (host) addOpening(host);
      return;
    }

    if (tool === 'TAPE') {
      const sr = snap(sketch, raw, {
        ...optsFor(e.altKey),
        from: tape && !tape.done ? tape.a : null,
      });
      if (!tape || tape.done) setTape({ a: sr.point, b: sr.point, done: false });
      else setTape({ a: tape.a, b: sr.point, done: true });
      return;
    }

    const room = tool === 'SPACE' || tool === 'SELECT' ? roomAt(rooms, raw) : null;
    if (tool === 'SPACE' && room) {
      select({ kind: 'SPACE', id: room.id });
      return;
    }

    // 빈 곳: 스케치업처럼 좌드래그는 범위 선택, 화면 이동은 가운데 버튼이나 스페이스
    capture(svgRef.current, e.pointerId);
    if (spaceRef.current) {
      const v = toView(e);
      beginDrag(e, { kind: 'PAN', sx: v.x, sy: v.y, vb });
      return;
    }
    if (tool === 'SELECT') {
      // 방 안에서 눌러도 범위 선택이 시작돼야 한다. 끌지 않고 뗐을 때만 공간을 고른다.
      // (전에는 방 안을 누르는 순간 공간이 골라져 평면 안에서는 범위 선택이 아예 안 됐다.)
      beginDrag(e, room ? { kind: 'BAND', a: raw, roomId: room.id } : { kind: 'BAND', a: raw });
      if (!room) select(null);
    }
  };

  const edgeLen = (e: { a: string; b: string }): number => {
    const a = sketch.nodes.find((n) => n.id === e.a);
    const b = sketch.nodes.find((n) => n.id === e.b);
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
  };

  const onUp = (e: PointerLike): void => {
    // 오른쪽 버튼으로 화면을 끌었으면 뗄 때 메뉴를 띄우지 않는다
    if (dragRef.current?.info.kind === 'PAN' && dragRef.current.armed) {
      pannedRef.current = Date.now();
    }
    dragWin.current?.();
    setBlocked(null);
    setVcb(null);
    setTyped('');
    setSnapHits([]);
    // 벽 도구: 눌러끌기로도 한 구간이 그어진다
    if (tool === 'WALL' && pen && penDownRef.current) {
      const moved = Math.hypot(
        e.clientX - penDownRef.current.x,
        e.clientY - penDownRef.current.y,
      );
      if (moved >= DRAG_THRESHOLD) {
        const sr = snap(sketch, toWorld(e), optsFor(e.altKey));
        if (dist(pen, sr.point) > 1) {
          commitWalls(addEdge(sketch, pen, sr.point, joinTol), false, undefined, '벽 그리기');
          setPen(sr.kind === 'NODE' ? null : sr.point);
        }
      }
      penDownRef.current = null;
    }

    const d = dragRef.current;

    if (d?.info.kind === 'RECT') {
      if (d.armed && rect) {
        const x0 = Math.min(rect.a.x, rect.b.x);
        const x1 = Math.max(rect.a.x, rect.b.x);
        const y0 = Math.min(rect.a.y, rect.b.y);
        const y1 = Math.max(rect.a.y, rect.b.y);
        if (x1 - x0 >= 600 && y1 - y0 >= 600) {
          let next = sketch;
          const corners: Pt[] = [
            { x: x0, y: y0 },
            { x: x1, y: y0 },
            { x: x1, y: y1 },
            { x: x0, y: y1 },
          ];
          for (let i = 0; i < 4; i++) {
            next = addEdge(next, corners[i]!, corners[(i + 1) % 4]!, joinTol);
          }
          commitWalls(next, false, undefined, '사각형 그리기');
        }
      }
      setRect(null);
      dragRef.current = null;
      setDragKind(null);
      return;
    }

    if (d?.info.kind === 'BAND') {
      if (d.armed && band) {
        const x0 = Math.min(band.a.x, band.b.x);
        const x1 = Math.max(band.a.x, band.b.x);
        const y0 = Math.min(band.a.y, band.b.y);
        const y1 = Math.max(band.a.y, band.b.y);
        // 왼→오른쪽은 완전히 들어온 것만, 오른→왼쪽은 걸친 것까지 (스케치업과 같다)
        const windowMode = band.b.x >= band.a.x;
        const inside = (q: Pt): boolean => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
        const hit = segs.filter((sg) =>
          windowMode
            ? inside(sg.a) && inside(sg.b)
            : inside(sg.a) ||
              inside(sg.b) ||
              // 걸침: 사각형 변과 교차하는지 대충 본다
              (Math.min(sg.a.x, sg.b.x) <= x1 &&
                Math.max(sg.a.x, sg.b.x) >= x0 &&
                Math.min(sg.a.y, sg.b.y) <= y1 &&
                Math.max(sg.a.y, sg.b.y) >= y0),
        );
        if (hit.length === 1) select({ kind: 'WALL', id: hit[0]!.id });
        else if (hit.length > 1) select({ kind: 'WALLS', ids: hit.map((x) => x.id) });
        else select(null);
      } else if (d.info.roomId) {
        select({ kind: 'SPACE', id: d.info.roomId });
      } else {
        select(null);
      }
      setBand(null);
      dragRef.current = null;
      setDragKind(null);
      return;
    }

    if (d?.info.kind === 'NODE') {
      const id = d.info.id;
      const node = sketch.nodes.find((n) => n.id === id);
      if (d.armed) {
        // 다른 절점 위에 놓았으면 합친다.
        //
        // 이것도 꼭지점 스냅이다 — 끌면서는 스냅 설정과 Alt 를 지키면서 뗄 때만
        // 60mm 안을 말없이 합치면, "스냅 껐는데 절점이 먹혔다" 가 된다.
        // 꼭지점 스냅을 껐거나 Alt 를 누른 채 뗐으면 합치지 않는다.
        const mergeOk = useApp.getState().snapKinds.vertex && !e.altKey;
        if (node && mergeOk) {
          const other = sketch.nodes.find(
            (n) => n.id !== id && dist({ x: n.x, y: n.y }, { x: node.x, y: node.y }) <= 60,
          );
          // 끌기 한 번은 되돌리기 한 칸이다. 합치기로 칸을 더 쌓지 않는다.
          if (other) {
            const rep = { dropped: 0 };
            setSketchLive(mergeNodes(sketch, other.id, id, rep));
            // 말없이 사라지면 나중에 도면을 보고서야 안다
            if (rep.dropped > 0) {
              flash(`절점을 합치면서 자리가 없어진 개구부 ${rep.dropped}개를 지웠습니다`);
            }
          }
        }
      } else if (node) {
        // 끌지 않았으면 클릭으로 본다. 절점이 클릭을 삼키면 아무것도 안 골라져
        // 조작이 막힌 것처럼 느껴지므로, 그 자리의 벽을 대신 고른다.
        const here = sketch.edges.filter((x) => x.a === id || x.b === id);
        const onIt = segs.filter((sg) => {
          const pr = projectOnSegment({ x: node.x, y: node.y }, sg.a, sg.b, 1);
          return pr.distance <= 2;
        });
        const pick =
          here.sort((x, y) => edgeLen(y) - edgeLen(x))[0] ??
          sketch.edges.find((x) => x.id === onIt[0]?.id);
        if (pick) select({ kind: 'WALL', id: pick.id });
        else select(null);
      }
    }
    // 복사로 끝난 끌기면 배열 창을 연다 (스케치업: 복사 직후 3x)
    if (d?.armed && d.live) {
      const dx = (d.live.dir?.x ?? 0) * d.live.value;
      const dy = (d.live.dir?.y ?? 0) * d.live.value;
      const srcIds =
        d.info.kind === 'MULTI' && d.info.copyIds
          ? d.info.ids
          : d.info.kind === 'MOVE' && d.info.mode === 'COPY' && d.info.copyId
            ? [d.info.id]
            : null;
      if (srcIds && Math.hypot(dx, dy) > 1) setArr({ ids: srcIds, dx, dy });
    }

    // 끌어다 다른 벽을 가로지르게 만들었으면, 뗀 자리에서 교차점을 낸다.
    // 끌기 도중에 하면 변 id 가 바뀌어 끌던 대상이 손에서 사라진다.
    if (
      d?.armed &&
      (d.info.kind === 'MOVE' ||
        d.info.kind === 'MULTI' ||
        d.info.kind === 'NODE' ||
        d.info.kind === 'END')
    ) {
      commitWalls(useApp.getState().settings.sketch, true);
    }
    // 아무것도 안 바뀐 끌기는 되돌리기 칸을 차지하지 않는다.
    // (가로벽을 가로로 끌면 법선 성분이 0 이라 제자리다. 그래도 칸이 쌓여
    //  Ctrl+Z 를 눌러도 화면이 그대로인 '헛칸'이 생겼고, 80칸 제한에서
    //  정작 되돌려야 할 조작을 밀어냈다. 레빗·캐드의 되돌리기 목록에는
    //  결과 없는 조작이 올라오지 않는다.)
    if (d?.pushed && d.pushedAt) {
      const now = useApp.getState().settings.sketch;
      if (sameSketch(now, d.pushedAt)) cancelSketchEdit();
      else {
        const hurt = pinnedDisturbed(d.pushedAt, now);
        if (hurt.length > 0) notifyPinned(hurt);
      }
    }
    dragRef.current = null;
    setDragKind(null);
  };

  const startNodeDrag = (e: React.PointerEvent, id: string): void => {
    if (tool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    capture(svgRef.current, e.pointerId);
    beginDrag(e, { kind: 'NODE', id });
  };

  /**
   * 벽 더블클릭 — 같은 줄로 이어지는 토막을 한 번에 잡는다.
   * T 접합·교차점에서 나뉜 벽을 통째로 옮기거나 길이를 고칠 때 쓴다.
   */
  const onWallDouble = (e: React.MouseEvent, id: string): void => {
    if (tool !== 'SELECT' && tool !== 'MOVE') return;
    e.stopPropagation();
    const chain = collinearChain(sketch, id);
    if (chain.length > 1) {
      select({ kind: 'WALLS', ids: chain });
      flash(`같은 줄 ${chain.length}매를 골랐습니다`);
    } else select({ kind: 'WALL', id });
  };

  const onWallDown = (e: React.PointerEvent, id: string): void => {
    // 오른쪽·가운데 버튼은 화면이동이다. 무엇도 지우거나 옮기지 않는다.
    if (e.button !== 0) return;
    if (tool === 'ERASE') {
      e.stopPropagation();
      // 지워졌으면 deleteWalls 가 선택도 비운다. 고정에 막혔으면 그대로 둔다.
      const msg = useApp.getState().deleteWalls([id]);
      if (msg) flash(msg);
      return;
    }
    if (e.button !== 0) return;
    if (tool === 'MOVE') {
      e.stopPropagation();
      capture(svgRef.current, e.pointerId);
      // 여러 매를 골라 둔 상태에서 그 중 하나를 잡으면 묶음째 옮긴다
      if (selection?.kind === 'WALLS' && selection.ids.includes(id)) {
        beginDrag(e, {
          kind: 'MULTI',
          ids: [...selection.ids],
          start: toWorld(e),
          base: sketch,
          noSnap: e.altKey,
        });
        return;
      }
      select({ kind: 'WALL', id });
      const mode: 'PUSH' | 'FREE' | 'COPY' = e.ctrlKey || e.metaKey
        ? 'COPY'
        : e.shiftKey
          ? 'FREE'
          : 'PUSH';
      beginDrag(e, {
        kind: 'MOVE',
        id,
        start: toWorld(e),
        base: sketch,
        mode,
        noSnap: e.altKey,
      });
      return;
    }
    if (tool !== 'SELECT') return;
    // 선택 도구는 고르기만 한다. 끌어도 벽이 움직이지 않는다 (옮기려면 M).
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      // Ctrl/Shift 클릭 — 선택에 더하고 빼기
      const cur =
        selection?.kind === 'WALLS'
          ? selection.ids
          : selection?.kind === 'WALL'
            ? [selection.id]
            : [];
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (next.length === 0) select(null);
      else if (next.length === 1) select({ kind: 'WALL', id: next[0]! });
      else select({ kind: 'WALLS', ids: next });
      return;
    }
    select({ kind: 'WALL', id });
  };

  /** 개구부 옆선 그립 — 끌면 폭이 바뀐다 */
  const onOpeningEdgeDown = (
    e: React.PointerEvent,
    wallId: string,
    o: Opening,
    side: 'START' | 'END',
  ): void => {
    if (tool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    capture(svgRef.current, e.pointerId);
    select({ kind: 'OPENING', wallId, id: o.id });
    beginDrag(e, { kind: 'OPENING_EDGE', wallId, id: o.id, side });
  };

  const onOpeningDown = (e: React.PointerEvent, wallId: string, o: Opening): void => {
    if (e.button !== 0) return;
    if (tool === 'ERASE') {
      e.stopPropagation();
      const edge = sketch.edges.find((x) => x.id === wallId);
      if (edge) {
        setSketch(
          updateEdge(sketch, edge.id, {
            openings: edge.openings.filter((x) => x.id !== o.id),
          }),
          '개구부 삭제',
        );
      }
      select(null);
      return;
    }
    if (tool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    capture(svgRef.current, e.pointerId);
    select({ kind: 'OPENING', wallId, id: o.id });
    const seg = segs.find((x) => x.id === wallId);
    if (!seg) return;
    const pr = projectOnSegment(toWorld(e), seg.a, seg.b, 1);
    beginDrag(e, { kind: 'OPENING', wallId, id: o.id, grab: pr.t - o.offset });
  };

  // ── 격자 ─────────────────────────────────────────────────
  const gridStep = useMemo(() => {
    let g = sketchGrid;
    const pxPerMm = 900 / vb.w;
    while (g * pxPerMm < 6) g *= 5;
    return g;
  }, [sketchGrid, vb.w]);

  const gridLines: JSX.Element[] = [];
  {
    const x0 = Math.floor(vb.x / gridStep) * gridStep;
    const x1 = vb.x + vb.w;
    const yTop = -(vb.y + vb.h);
    const yBot = -vb.y;
    const gy0 = Math.floor(yTop / gridStep) * gridStep;
    const sw = vb.w / 900;
    for (let x = x0; x <= x1; x += gridStep) {
      const major = Math.abs(x % (gridStep * 5)) < 1;
      gridLines.push(
        <line key={`gx${x}`} x1={x} y1={gy0} x2={x} y2={yBot} stroke={p.border} strokeWidth={sw * (major ? 1.5 : 0.7)} />,
      );
    }
    for (let y = gy0; y <= yBot; y += gridStep) {
      const major = Math.abs(y % (gridStep * 5)) < 1;
      gridLines.push(
        <line key={`gy${y}`} x1={x0} y1={y} x2={x1} y2={y} stroke={p.border} strokeWidth={sw * (major ? 1.5 : 0.7)} />,
      );
    }
  }

  onMoveRef.current = onMove;
  onUpRef.current = onUp;

  const preview = pen && hover ? { a: pen, b: hover.point } : null;
  const errorEdges = new Set(issues.filter((i) => i.severity === 'error').flatMap((i) => i.edgeIds));
  const warnEdges = new Set(issues.filter((i) => i.severity === 'warning').flatMap((i) => i.edgeIds));

  const selWall = selection?.kind === 'WALL' ? selection.id : null;
  const selWalls = useMemo(
    () =>
      new Set(
        selection?.kind === 'WALLS' ? selection.ids : selWall ? [selWall] : [],
      ),
    [selection, selWall],
  );
  const selOpening = selection?.kind === 'OPENING' ? selection.id : null;
  const selSpace = selection?.kind === 'SPACE' ? selection.id : null;

  return (
    <div className="plan" data-numkeys="1">
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        className="plan-svg"
        style={{
          cursor:
            dragKind === 'PAN'
              ? 'grabbing'
              : tool === 'WALL' || tool === 'TAPE' || placing
                ? 'crosshair'
                : 'default',
          background: p.surface,
        }}
        onPointerMove={(e) => { if (!dragRef.current) onMove(e); }}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerLeave={() => {
          // 끌기 중이면 window 가 이어 받는다. 끌지 않을 때만 미리보기를 지운다.
          if (dragRef.current) return;
          setHover(null);
          setHostHit(null);
          setSnapHits([]);
          // 커서가 화면을 벗어났으면 "커서 자리" 도 없다. 남겨 두면
          // Ctrl+V 가 한참 전의 엉뚱한 자리에 붙인다 (그때는 제자리에 붙인다).
          cursorRef.current = null;
        }}
        onDoubleClick={(e) => {
          setPen(null);
          // 방 안을 더블클릭하면 그 방의 둘레 벽을 한 번에 잡는다
          if (tool !== 'SELECT' && tool !== 'MOVE') return;
          const q = toWorld(e);
          if (!q) return;
          const room = roomAt(rooms, q);
          if (!room || room.edgeIds.length === 0) return;
          select({ kind: 'WALLS', ids: room.edgeIds });
          flash(`${room.name || '이 공간'}의 둘레 ${room.edgeIds.length}매를 골랐습니다`);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (Date.now() - pannedRef.current < 250) return; // 화면을 끈 직후다
          if (pen || orient) return;
          // 리눅스·맥은 누르는 순간 contextmenu 를 쏘므로, 그때 이미 오른쪽
          // 버튼의 화면이동 끌기가 걸려 있다. 아직 끌지 않았으면 메뉴를 띄운다.
          const d = dragRef.current;
          if (d && !(d.info.kind === 'PAN' && !d.armed)) return;
          setMenu({ x: e.clientX, y: e.clientY, at: toWorld(e) });
        }}
        onDragStart={(e) => e.preventDefault()}
      >
        <g ref={gRef} transform="scale(1,-1)">
          <g opacity={0.6}>{gridLines}</g>

          {/* 공간 */}
          {rooms.map((r, i) => {
            const on = selSpace === r.id;
            return (
              <g key={r.id} style={{ pointerEvents: 'none' }}>
                <polygon
                  points={r.inner.map((q) => `${q.x},${q.y}`).join(' ')}
                  fill={on ? p.selection : p.series[2]}
                  fillOpacity={on ? 0.2 : 0.09}
                  stroke={on ? p.selection : 'none'}
                  strokeWidth={fs(2)}
                />
                <text
                  x={r.centroid.x}
                  y={r.centroid.y}
                  fontSize={fs(17)}
                  fontWeight={700}
                  fill={on ? p.selection : p.textPrimary}
                  textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-2 * r.centroid.y})`}
                >
                  {r.name || autoName(rooms, r.id)}
                </text>
                <text
                  x={r.centroid.x}
                  y={r.centroid.y - fs(20)}
                  fontSize={fs(13)}
                  fill={p.textSecondary}
                  textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-2 * (r.centroid.y - fs(20))})`}
                >
                  {r.area.toFixed(2)} m² · {(r.area / 3.3058).toFixed(1)}평
                </text>
                {i === 0 && null}
              </g>
            );
          })}

          {/* 벽 */}
          {segs.map((seg) => {
            const edge = sketch.edges.find((e) => e.id === seg.id)!;
            const role: WallRole = edge.role ?? (ext.has(seg.id) ? 'EXTERIOR_BEARING' : 'PARTITION');
            const th = thicknessOf(seg.id);
            const active = selWalls.has(seg.id);
            const hot = hoverId === seg.id;
            const color = blocked === seg.id
              ? p.status.warning
              : errorEdges.has(seg.id)
              ? p.status.critical
              : active
                ? p.selection
                : role === 'EXTERIOR_BEARING'
                  ? p.series[0]
                  : role === 'INTERIOR_BEARING'
                    ? p.series[1]
                    : p.neutral;
            const L = dist(seg.a, seg.b);
            const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
            const n = { x: -u.y, y: u.x };
            // 치수는 벽 한가운데 옆에 적는다. 다만 그 자리에 다른 벽이 붙어 있으면
            // 글자와 선이 겹쳐 읽히지 않으므로 벽을 따라 조금 비켜 적는다.
            const half = fs(26);
            const clash = sketch.nodes.some((q) => {
              if (dist(q, seg.a) < 1 || dist(q, seg.b) < 1) return false;
              const t = (q.x - seg.a.x) * u.x + (q.y - seg.a.y) * u.y;
              const off = Math.abs((q.x - seg.a.x) * n.x + (q.y - seg.a.y) * n.y);
              return off < half && Math.abs(t - L / 2) < half;
            });
            const slide = clash ? Math.min(L / 4, fs(70)) : 0;
            const lx = (seg.a.x + seg.b.x) / 2 + n.x * (th / 2 + fs(11)) + u.x * slide;
            const ly = (seg.a.y + seg.b.y) / 2 + n.y * (th / 2 + fs(11)) + u.y * slide;
            return (
              // 더블클릭은 <g> 에서 받는다. 히트라인에만 달면, 첫 클릭으로
              // 선택되는 순간 그 안의 자식 수가 바뀌어 리액트가 선을 다시 만들고,
              // 브라우저가 두 클릭의 대상이 다르다며 더블클릭을 안 쏜다.
              <g key={seg.id} onDoubleClick={(e) => onWallDouble(e, seg.id)}>
                {(active || hot) && (
                  <line
                    x1={seg.a.x} y1={seg.a.y} x2={seg.b.x} y2={seg.b.y}
                    stroke={active ? p.pick : p.textSecondary}
                    strokeWidth={th + fs(active ? 16 : 8)}
                    opacity={active ? 0.3 : 0.14}
                  />
                )}
                {active && (
                  <line
                    x1={seg.a.x} y1={seg.a.y} x2={seg.b.x} y2={seg.b.y}
                    stroke={p.pick}
                    strokeWidth={th + fs(4)}
                    strokeLinecap="butt"
                  />
                )}
                <line
                  x1={seg.a.x} y1={seg.a.y} x2={seg.b.x} y2={seg.b.y}
                  stroke={color} strokeWidth={th} strokeLinecap="butt"
                />
                {warnEdges.has(seg.id) && (
                  <line
                    x1={seg.a.x} y1={seg.a.y} x2={seg.b.x} y2={seg.b.y}
                    stroke={p.status.warning} strokeWidth={th * 0.28}
                    strokeDasharray={`${fs(12)} ${fs(8)}`}
                  />
                )}
                <line
                  x1={seg.a.x} y1={seg.a.y} x2={seg.b.x} y2={seg.b.y}
                  stroke="transparent" strokeWidth={Math.max(th, fs(14))}
                  style={{ cursor: tool === 'ERASE' ? 'not-allowed' : tool === 'SELECT' ? 'move' : 'crosshair' }}
                  onPointerDown={(e) => onWallDown(e, seg.id)}
                  onPointerEnter={() => hoverWall(seg.id)}
                  onPointerLeave={() => hoverWall(null)}
                />

                {/*
                  고정 표식 — 레빗의 핀처럼 그 벽 위에 작은 압정을 올린다.
                  표식이 없으면 왜 안 움직이는지 알 길이 없다.
                  글자(🔒)는 테마·폰트에 따라 들쭉날쭉하므로 도형으로 그린다.
                */}
                {edge.pinned && (
                  <g className="pin-mark" style={{ pointerEvents: 'none' }}>
                    <circle
                      cx={(seg.a.x + seg.b.x) / 2 + n.x * fs(11)}
                      cy={(seg.a.y + seg.b.y) / 2 + n.y * fs(11)}
                      r={fs(4.2)}
                      fill={p.status.warning}
                      stroke={p.surface}
                      strokeWidth={fs(1.2)}
                    />
                    <line
                      x1={(seg.a.x + seg.b.x) / 2 + n.x * fs(11)}
                      y1={(seg.a.y + seg.b.y) / 2 + n.y * fs(11)}
                      x2={(seg.a.x + seg.b.x) / 2}
                      y2={(seg.a.y + seg.b.y) / 2}
                      stroke={p.status.warning}
                      strokeWidth={fs(1.6)}
                    />
                  </g>
                )}

                {/* 개구부 — 캐드 기호 */}
                {edge.openings.map((o) => {
                  const oa = { x: seg.a.x + u.x * o.offset, y: seg.a.y + u.y * o.offset };
                  const ob = { x: seg.a.x + u.x * (o.offset + o.width), y: seg.a.y + u.y * (o.offset + o.width) };
                  const on = selOpening === o.id;
                  const oc = on ? p.selection : p.textPrimary;
                  const h = th / 2;
                  return (
                    <g key={o.id}>
                      {/* 벽을 끊는다 */}
                      <line x1={oa.x} y1={oa.y} x2={ob.x} y2={ob.y} stroke={p.surface} strokeWidth={th} />
                      {o.kind === 'CASED' ? null : o.kind === 'DOOR' ? (
                        (() => {
                          const sym = doorSymbol(
                            oa, ob, n, o.width,
                            o.hinge ?? 'START',
                            o.swing ?? 'POS',
                          );
                          return (
                            <>
                              {/* 열리는 쪽 — 옅은 부채꼴 */}
                              <path d={sym.sector} fill={oc} opacity={0.08} stroke="none" />
                              {/* 열림 궤적 */}
                              <path d={sym.arc} fill="none" stroke={oc} strokeWidth={fs(1.1)} />
                              {/* 문짝 */}
                              <line
                                x1={sym.hingePt.x} y1={sym.hingePt.y}
                                x2={sym.tip.x} y2={sym.tip.y}
                                stroke={oc} strokeWidth={fs(3.4)} strokeLinecap="butt"
                              />
                              {on && (
                                <circle cx={sym.hingePt.x} cy={sym.hingePt.y} r={fs(3)} fill={oc} />
                              )}
                            </>
                          );
                        })()
                      ) : (
                        <>
                          <line
                            x1={oa.x + n.x * h * 0.45} y1={oa.y + n.y * h * 0.45}
                            x2={ob.x + n.x * h * 0.45} y2={ob.y + n.y * h * 0.45}
                            stroke={oc} strokeWidth={fs(1.6)}
                          />
                          <line
                            x1={oa.x - n.x * h * 0.45} y1={oa.y - n.y * h * 0.45}
                            x2={ob.x - n.x * h * 0.45} y2={ob.y - n.y * h * 0.45}
                            stroke={oc} strokeWidth={fs(1.6)}
                          />
                        </>
                      )}
                      {/* 개구부 양 끝 벽선 */}
                      <line x1={oa.x + n.x * h} y1={oa.y + n.y * h} x2={oa.x - n.x * h} y2={oa.y - n.y * h} stroke={oc} strokeWidth={fs(1.6)} />
                      <line x1={ob.x + n.x * h} y1={ob.y + n.y * h} x2={ob.x - n.x * h} y2={ob.y - n.y * h} stroke={oc} strokeWidth={fs(1.6)} />
                      <line
                        x1={oa.x} y1={oa.y} x2={ob.x} y2={ob.y}
                        stroke="transparent" strokeWidth={Math.max(th, fs(12))}
                        style={{ cursor: tool === 'ERASE' ? 'not-allowed' : 'ew-resize' }}
                        onPointerDown={(e) => onOpeningDown(e, seg.id, o)}
                      />
                      {on && (
                        <>
                          {([
                            ['START', oa],
                            ['END', ob],
                          ] as const).map(([side, pt]) => (
                            <rect
                              key={side}
                              x={pt.x - fs(3)}
                              y={pt.y - fs(3)}
                              width={fs(6)}
                              height={fs(6)}
                              fill={p.surface}
                              stroke={p.pick}
                              strokeWidth={fs(1.6)}
                              style={{ cursor: 'ew-resize' }}
                              onPointerDown={(e) => onOpeningEdgeDown(e, seg.id, o, side)}
                            />
                          ))}
                        </>
                      )}
                      {on && (
                        <text
                          x={(oa.x + ob.x) / 2 - n.x * (th + fs(10))}
                          y={(oa.y + ob.y) / 2 - n.y * (th + fs(10))}
                          fontSize={fs(11)} fill={p.selection} fontWeight={700} textAnchor="middle"
                          transform={`scale(1,-1) translate(0,${-2 * ((oa.y + ob.y) / 2 - n.y * (th + fs(10)))})`}
                          style={{ pointerEvents: 'none' }}
                        >
                          {OPENING_LABEL[o.kind]} {o.width}
                        </text>
                      )}
                    </g>
                  );
                })}

                {dimEdit?.id === seg.id ? (
                  <foreignObject
                    x={lx - fs(50)}
                    y={ly - fs(13)}
                    width={fs(100)}
                    height={fs(26)}
                    transform={`scale(1,-1) translate(0,${-2 * ly})`}
                  >
                    <input
                      className="dim-input"
                      autoFocus
                      type="number"
                      value={dimEdit.draft}
                      style={{ fontSize: `${fs(14)}px`, height: `${fs(24)}px` }}
                      onChange={(ev) => setDimEdit({ id: seg.id, draft: ev.target.value })}
                      onPointerDown={(ev) => {
                        // 칸 안을 누르는 것은 캐럿을 놓는 평범한 동작이다 —
                        // 캔버스로 올라가면 선택이 풀리고 범위선택 끌기가 시작됐다.
                        ev.stopPropagation();
                      }}
                      onBlur={applyDim}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter') {
                          ev.preventDefault();
                          applyDim();
                        } else if (
                          ev.key === 'Escape' ||
                          ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z')
                        ) {
                          ev.preventDefault();
                          ev.stopPropagation();
                          setDimEdit(null);
                        }
                      }}
                    />
                  </foreignObject>
                ) : (
                  <>
                    {/* 글자를 누르면 그 자리에서 치수를 고친다 (레빗·캐드의 치수 편집).
                        **고른 벽에만** 둔다 — 글자 히트 영역이 벽 한가운데를 덮어서,
                        늘 깔아 두면 벽을 고르려고 한가운데를 누른 것이 입력칸으로
                        빨려 들어갔다. 레빗도 요소를 먼저 고르고 치수를 누른다. */}
                    {tool === 'SELECT' && active && (
                      <rect
                        x={lx - fs(26)}
                        y={ly - fs(10)}
                        width={fs(52)}
                        height={fs(20)}
                        fill="transparent"
                        transform={`scale(1,-1) translate(0,${-2 * ly})`}
                        style={{ cursor: 'text' }}
                        onPointerDown={(ev) => {
                          // 벽을 끌어 버리지 않도록 캔버스로는 넘기지 않는다.
                          // 입력칸은 클릭(뗀 뒤)에 연다 — 누를 때 열면 이어지는
                          // pointerup 이 포커스를 빼앗아 그 자리에서 닫혔다.
                          ev.stopPropagation();
                        }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          // 고르지도 않은 벽의 치수를 고치면 어느 끝이 움직이는지
                          // 알 수 없다. 먼저 골라 두면 하이라이트·그립과 함께
                          // 속성 패널의 '고정할 끝'이 떠서 보고 고칠 수 있다.
                          select({ kind: 'WALL', id: seg.id });
                          setDimEdit({ id: seg.id, draft: String(Math.round(L)) });
                        }}
                      />
                    )}
                    <text
                      x={lx} y={ly} fontSize={fs(13)}
                      fill={active ? p.selection : p.textPrimary}
                      fontWeight={active ? 700 : 400}
                      textAnchor="middle" dominantBaseline="middle"
                      transform={`scale(1,-1) translate(0,${-2 * ly})`}
                      stroke={p.surface}
                      strokeWidth={fs(4)}
                      strokeLinejoin="round"
                      style={{ pointerEvents: 'none', paintOrder: 'stroke' }}
                    >
                      {Math.round(L)}
                    </text>
                  </>
                )}
              </g>
            );
          })}

          {/* 절점 — 고르거나 가리킨 벽의 끝점에만 둔다. 그냥 모서리에는 아무 표시도 하지 않는다. */}
          {tool === 'SELECT' &&
            sketch.nodes
              .filter((n) =>
                sketch.edges.some(
                  (x) => (x.id === selWall || x.id === hoverId) && (x.a === n.id || x.b === n.id),
                ),
              )
              .map((n) => {
                const onSel =
                  !!selWall &&
                  sketch.edges.some((x) => x.id === selWall && (x.a === n.id || x.b === n.id));
                return (
                  <circle
                    key={n.id}
                    cx={n.x}
                    cy={n.y}
                    r={fs(onSel ? 6 : 4)}
                    fill={p.surface}
                    stroke={onSel ? p.selection : p.textSecondary}
                    strokeWidth={fs(onSel ? 1.8 : 1.2)}
                    style={{ cursor: 'grab' }}
                    onPointerDown={(e) => startNodeDrag(e, n.id)}
                  />
                );
              })}

          {/* 고른 벽의 경계상자와 스냅점 — 이동·편집의 기준이 된다 */}
          {selWall && (tool === 'SELECT' || tool === 'MOVE') && (() => {
            const seg = segs.find((x) => x.id === selWall);
            if (!seg) return null;
            const L = dist(seg.a, seg.b) || 1;
            const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
            const nv = { x: -u.y, y: u.x };
            const h = thicknessOf(selWall) / 2;
            const c = [
              { x: seg.a.x + nv.x * h, y: seg.a.y + nv.y * h },
              { x: seg.b.x + nv.x * h, y: seg.b.y + nv.y * h },
              { x: seg.b.x - nv.x * h, y: seg.b.y - nv.y * h },
              { x: seg.a.x - nv.x * h, y: seg.a.y - nv.y * h },
            ];
            const mids = [
              { x: (seg.a.x + seg.b.x) / 2 + nv.x * h, y: (seg.a.y + seg.b.y) / 2 + nv.y * h },
              { x: (seg.a.x + seg.b.x) / 2 - nv.x * h, y: (seg.a.y + seg.b.y) / 2 - nv.y * h },
            ];
            const r = fs(2.6);
            return (
              <g style={{ pointerEvents: 'none' }}>
                <polygon
                  points={c.map((q) => `${q.x},${q.y}`).join(' ')}
                  fill="none"
                  stroke={p.pick}
                  strokeWidth={fs(1)}
                  strokeDasharray={`${fs(7)} ${fs(4)}`}
                  opacity={0.9}
                />
                {[...c, ...mids].map((q, i) => (
                  <rect
                    key={i}
                    x={q.x - r}
                    y={q.y - r}
                    width={r * 2}
                    height={r * 2}
                    fill={p.pick}
                    stroke={p.surface}
                    strokeWidth={fs(0.8)}
                  />
                ))}
              </g>
            );
          })()}

          {/* 선택한 벽의 조작점 */}
          {(() => {
            if (tool !== 'SELECT' || !selWall) return null;
            const seg = segs.find((x) => x.id === selWall);
            const edge = sketch.edges.find((x) => x.id === selWall);
            if (!seg || !edge) return null;
            const L = dist(seg.a, seg.b) || 1;
            const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
            const mid = { x: (seg.a.x + seg.b.x) / 2, y: (seg.a.y + seg.b.y) / 2 };
            const r = fs(6);
            const ends: { p: Pt; nodeId: string }[] = [
              { p: seg.a, nodeId: edge.a },
              { p: seg.b, nodeId: edge.b },
            ];
            return (
              <g>
                {ends.map((en) => (
                  <rect
                    key={en.nodeId}
                    x={en.p.x - r}
                    y={en.p.y - r}
                    width={r * 2}
                    height={r * 2}
                    fill={p.surface}
                    stroke={p.selection}
                    strokeWidth={fs(1.8)}
                    style={{ cursor: Math.abs(u.x) > 0.5 ? 'ew-resize' : 'ns-resize' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      capture(svgRef.current, e.pointerId);
                      beginDrag(e, { kind: 'END', wallId: selWall, nodeId: en.nodeId });
                    }}
                  />
                ))}
                <circle
                  cx={mid.x}
                  cy={mid.y}
                  r={r * 1.1}
                  fill={p.selection}
                  stroke={p.surface}
                  strokeWidth={fs(1.6)}
                  style={{ cursor: 'pointer' }}
                  onPointerDown={(e) => onWallDown(e, selWall)}
                  onDoubleClick={(e) => onWallDouble(e, selWall)}
                />
              </g>
            );
          })()}

          {/* 문·창 배치 미리보기 */}
          {placing && hostHit && (
            <g style={{ pointerEvents: 'none' }}>
              {(() => {
                const h = hostHit;
                const a = { x: h.a.x + h.u.x * (h.station - newW / 2), y: h.a.y + h.u.y * (h.station - newW / 2) };
                const b = { x: h.a.x + h.u.x * (h.station + newW / 2), y: h.a.y + h.u.y * (h.station + newW / 2) };
                const sym =
                  tool === 'DOOR'
                    ? doorSymbol(a, b, h.n, newW, h.hinge, h.swing)
                    : null;
                const labelY = (a.y + b.y) / 2 - h.n.y * (h.thickness + fs(14));
                return (
                  <>
                    <line x1={h.a.x} y1={h.a.y} x2={h.b.x} y2={h.b.y} stroke={p.selection} strokeWidth={h.thickness + fs(6)} opacity={0.18} />
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={p.surface} strokeWidth={h.thickness} />
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={p.selection} strokeWidth={h.thickness} opacity={0.25} />
                    {sym && (
                      <>
                        <path d={sym.sector} fill={p.selection} opacity={0.12} stroke="none" />
                        <path d={sym.arc} fill="none" stroke={p.selection} strokeWidth={fs(1.3)} />
                        <line
                          x1={sym.hingePt.x} y1={sym.hingePt.y}
                          x2={sym.tip.x} y2={sym.tip.y}
                          stroke={p.selection} strokeWidth={fs(3.4)} strokeLinecap="butt"
                        />
                        <circle cx={sym.hingePt.x} cy={sym.hingePt.y} r={fs(3)} fill={p.selection} />
                      </>
                    )}
                    <text
                      x={(a.x + b.x) / 2 - h.n.x * (h.thickness + fs(14))}
                      y={labelY}
                      fontSize={fs(11)} fill={p.selection} fontWeight={700} textAnchor="middle"
                      transform={`scale(1,-1) translate(0,${-2 * labelY})`}
                    >
                      {tool === 'DOOR'
                        ? `문 ${newW} · ${h.hinge === 'START' ? '좌' : '우'}경첩`
                        : tool === 'CASED'
                          ? `개구부 ${newW}`
                          : `창 ${newW}`}
                    </text>
                  </>
                );
              })()}
            </g>
          )}

          {/* 벽 그리는 중 */}
          {tool === 'WALL' && preview && (() => {
            const dx = Math.abs(preview.b.x - preview.a.x);
            const dy = Math.abs(preview.b.y - preview.a.y);
            const skew = Math.min(dx, dy) > 1;
            return skew ? (
              <text
                x={(preview.a.x + preview.b.x) / 2}
                y={(preview.a.y + preview.b.y) / 2 - fs(26)}
                fontSize={fs(11)}
                fill={p.status.warning}
                fontWeight={700}
                textAnchor="middle"
                transform={`scale(1,-1) translate(0,${-((preview.a.y + preview.b.y) - fs(52))})`}
                style={{ pointerEvents: 'none' }}
              >
                직각이 아닙니다
              </text>
            ) : null;
          })()}

          {tool === 'WALL' && preview && (
            <>
              <line
                x1={preview.a.x} y1={preview.a.y} x2={preview.b.x} y2={preview.b.y}
                stroke={p.selection} strokeWidth={fs(3)} strokeDasharray={`${fs(14)} ${fs(8)}`}
              />
              <text
                x={(preview.a.x + preview.b.x) / 2}
                y={(preview.a.y + preview.b.y) / 2 + fs(14)}
                fontSize={fs(14)} fill={p.selection} fontWeight={700} textAnchor="middle"
                transform={`scale(1,-1) translate(0,${-(preview.a.y + preview.b.y + fs(28))})`}
                style={{ pointerEvents: 'none' }}
              >
                {typed ? `${typed} ⏎` : `${Math.round(dist(preview.a, preview.b))}`}
              </text>
            </>
          )}

          {/* 축 추론선 — 스케치업처럼 빨강이 X, 초록이 Y */}
          {tool === 'WALL' && preview && (() => {
            const dx = preview.b.x - preview.a.x;
            const dy = preview.b.y - preview.a.y;
            if (Math.hypot(dx, dy) < 1) return null;
            const alongX = Math.abs(dx) > Math.abs(dy);
            const far = vb.w;
            return (
              <line
                x1={preview.a.x - (alongX ? far : 0)}
                y1={preview.a.y - (alongX ? 0 : far)}
                x2={preview.a.x + (alongX ? far : 0)}
                y2={preview.a.y + (alongX ? 0 : far)}
                stroke={alongX ? SU.axisX : SU.axisY}
                strokeWidth={fs(0.9)}
                opacity={0.5}
                style={{ pointerEvents: 'none' }}
              />
            );
          })()}

          {tool === 'WALL' && pen && (
            <g style={{ pointerEvents: 'none' }}>
              <circle cx={pen.x} cy={pen.y} r={fs(6)} fill={p.selection} />
              <circle cx={pen.x} cy={pen.y} r={fs(11)} fill="none" stroke={p.selection} strokeWidth={fs(1.4)} opacity={0.5} />
              <text
                x={pen.x}
                y={pen.y - fs(18)}
                fontSize={fs(10)}
                fill={p.selection}
                fontWeight={700}
                textAnchor="middle"
                transform={`scale(1,-1) translate(0,${-2 * (pen.y - fs(18))})`}
              >
                시작
              </text>
            </g>
          )}

          {/* 줄자 — 재기만 한다. 끝점에 ○, 가운데에 거리, 비스듬하면 가로·세로도 */}
          {tape && (() => {
            const L = dist(tape.a, tape.b);
            const dx = Math.abs(tape.b.x - tape.a.x);
            const dy = Math.abs(tape.b.y - tape.a.y);
            const mx = (tape.a.x + tape.b.x) / 2;
            const my = (tape.a.y + tape.b.y) / 2;
            const diagonal = dx > 1 && dy > 1;
            return (
              <g style={{ pointerEvents: 'none' }}>
                {diagonal && (
                  <path
                    d={`M ${tape.a.x} ${tape.a.y} L ${tape.b.x} ${tape.a.y} L ${tape.b.x} ${tape.b.y}`}
                    fill="none"
                    stroke={SU.axisX}
                    strokeWidth={fs(1)}
                    strokeDasharray={`${fs(8)} ${fs(6)}`}
                    opacity={0.6}
                  />
                )}
                <line
                  x1={tape.a.x} y1={tape.a.y} x2={tape.b.x} y2={tape.b.y}
                  stroke={p.status.warning} strokeWidth={fs(2.4)}
                  strokeDasharray={tape.done ? undefined : `${fs(12)} ${fs(7)}`}
                />
                {[tape.a, tape.b].map((q, i) => (
                  <circle
                    key={i}
                    cx={q.x} cy={q.y} r={fs(5)}
                    fill="none" stroke={p.status.warning} strokeWidth={fs(1.6)}
                  />
                ))}
                <text
                  x={mx} y={my + fs(16)}
                  fontSize={fs(14)} fill={p.status.warning} fontWeight={700} textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-(2 * my + fs(32))})`}
                  stroke={p.surface} strokeWidth={fs(4)} strokeLinejoin="round"
                  style={{ paintOrder: 'stroke' }}
                >
                  {Math.round(L)}
                  {diagonal ? ` (${Math.round(dx)} × ${Math.round(dy)})` : ''}
                </text>
              </g>
            );
          })()}

          {tool === 'WALL' && hover && <Inference snap={hover} fs={fs} />}
          {tool === 'TAPE' && hover && <Inference snap={hover} fs={fs} />}

          {/* 사각형 벽 미리보기 */}
          {rect && (() => {
            const x0 = Math.min(rect.a.x, rect.b.x);
            const x1 = Math.max(rect.a.x, rect.b.x);
            const y0 = Math.min(rect.a.y, rect.b.y);
            const y1 = Math.max(rect.a.y, rect.b.y);
            return (
              <g style={{ pointerEvents: 'none' }}>
                <rect
                  x={x0} y={y0} width={x1 - x0} height={y1 - y0}
                  fill={p.selection} fillOpacity={0.08}
                  stroke={p.selection} strokeWidth={fs(2.5)}
                  strokeDasharray={`${fs(12)} ${fs(7)}`}
                />
                <text
                  x={(x0 + x1) / 2} y={y0 - fs(12)} fontSize={fs(13)} fontWeight={700}
                  fill={SU.axisX} textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-2 * (y0 - fs(12))})`}
                >
                  {Math.round(x1 - x0)}
                </text>
                <text
                  x={x0 - fs(12)} y={(y0 + y1) / 2} fontSize={fs(13)} fontWeight={700}
                  fill={SU.axisY} textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-2 * ((y0 + y1) / 2)}) rotate(-90 ${x0 - fs(12)} ${-((y0 + y1) / 2)})`}
                >
                  {Math.round(y1 - y0)}
                </text>
              </g>
            );
          })()}

          {/* 나누기 자리 */}
          {tool === 'SPLIT' && splitAt && (() => {
            const seg = segs.find((x) => x.id === splitAt.wallId);
            if (!seg) return null;
            const L = dist(seg.a, seg.b) || 1;
            const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
            const nv = { x: -u.y, y: u.x };
            const th = thicknessOf(splitAt.wallId);
            const bad = !!splitErr;
            const c = bad ? p.status.critical : p.pick;
            const r = th / 2 + fs(6);
            return (
              <g style={{ pointerEvents: 'none' }}>
                <line
                  x1={splitAt.point.x + nv.x * r} y1={splitAt.point.y + nv.y * r}
                  x2={splitAt.point.x - nv.x * r} y2={splitAt.point.y - nv.y * r}
                  stroke={c} strokeWidth={fs(2.4)}
                />
                <circle cx={splitAt.point.x} cy={splitAt.point.y} r={fs(4)} fill="none" stroke={c} strokeWidth={fs(1.6)} />
                {!bad && (
                  <>
                    <text
                      x={splitAt.point.x - u.x * (splitAt.station / 2) - nv.x * (th / 2 + fs(12))}
                      y={splitAt.point.y - u.y * (splitAt.station / 2) - nv.y * (th / 2 + fs(12))}
                      fontSize={fs(12)} fill={c} fontWeight={700} textAnchor="middle"
                      transform={`scale(1,-1) translate(0,${-2 * (splitAt.point.y - u.y * (splitAt.station / 2) - nv.y * (th / 2 + fs(12)))})`}
                    >
                      {typed ? `${typed} ⏎` : Math.round(splitAt.station)}
                    </text>
                    <text
                      x={splitAt.point.x + u.x * ((splitAt.length - splitAt.station) / 2) - nv.x * (th / 2 + fs(12))}
                      y={splitAt.point.y + u.y * ((splitAt.length - splitAt.station) / 2) - nv.y * (th / 2 + fs(12))}
                      fontSize={fs(12)} fill={p.textSecondary} textAnchor="middle"
                      transform={`scale(1,-1) translate(0,${-2 * (splitAt.point.y + u.y * ((splitAt.length - splitAt.station) / 2) - nv.y * (th / 2 + fs(12)))})`}
                    >
                      {Math.round(splitAt.length - splitAt.station)}
                    </text>
                  </>
                )}
              </g>
            );
          })()}

          {/* 객체 스냅 표식 — 붙은 점과 정렬선 */}
          {snapHits.length > 0 && (
            <g style={{ pointerEvents: 'none' }}>
              {snapHits.map((h, i) => {
                const far = Math.max(vb.w, vb.h);
                const c = p.status.good;
                if (h.kind === 'ALIGN_X' || h.kind === 'ALIGN_Y') {
                  const vertical = h.kind === 'ALIGN_X';
                  return (
                    <g key={i}>
                      <line
                        className="snap-mark snap-align"
                        x1={vertical ? h.to.x : h.to.x - far}
                        y1={vertical ? h.to.y - far : h.to.y}
                        x2={vertical ? h.to.x : h.to.x + far}
                        y2={vertical ? h.to.y + far : h.to.y}
                        stroke={c}
                        strokeWidth={fs(1)}
                        strokeDasharray={`${fs(10)} ${fs(6)}`}
                        opacity={0.8}
                      />
                      <SnapGlyph kind="ALIGN" x={h.at.x} y={h.at.y} fs={fs} color={c} />
                    </g>
                  );
                }
                return (
                  <SnapGlyph key={i} kind={h.kind} x={h.at.x} y={h.at.y} fs={fs} color={c} />
                );
              })}
            </g>
          )}

          {/* 범위 선택 */}
          {band && (
            <g style={{ pointerEvents: 'none' }}>
              <rect
                x={Math.min(band.a.x, band.b.x)}
                y={Math.min(band.a.y, band.b.y)}
                width={Math.abs(band.b.x - band.a.x)}
                height={Math.abs(band.b.y - band.a.y)}
                fill={band.b.x >= band.a.x ? p.series[0] : p.status.good}
                fillOpacity={0.08}
                stroke={band.b.x >= band.a.x ? p.series[0] : p.status.good}
                strokeWidth={fs(1.5)}
                strokeDasharray={band.b.x >= band.a.x ? undefined : `${fs(8)} ${fs(5)}`}
              />
            </g>
          )}
        </g>
      </svg>

      <div className="canvas-status">
        <span className="cs-tool">
          {tool === 'WALL'
            ? '벽'
            : tool === 'RECT'
              ? '사각형'
              : tool === 'MOVE'
              ? '이동'
              : tool === 'SPLIT'
              ? '나누기'
              : tool === 'CASED'
                ? '개구부'
                : tool === 'DOOR'
                ? '문'
                : tool === 'WINDOW'
                  ? '창'
                  : tool === 'SPACE'
                    ? '공간'
                    : tool === 'TAPE'
                      ? '줄자'
                      : tool === 'ERASE'
                        ? '지우기'
                        : '선택'}
        </span>
        <span className="cs-step">
          {tool === 'TAPE'
            ? tape && !tape.done
              ? '끝점을 클릭하면 거리가 멈춥니다 · Esc 로 지우기'
              : '잴 두 점을 차례로 클릭하세요 — 아무것도 바뀌지 않습니다'
            : tool === 'MOVE'
            ? selection?.kind === 'WALL' || dragKind === 'MOVE'
              ? '끌어서 옮깁니다 · Ctrl 복사 · Shift 떼어서 혼자 · Alt 격자 무시'
              : '옮길 벽을 끌어 보세요 · Ctrl 복사 · Shift 떼어서 혼자 · Alt 격자 무시'
            : tool === 'SPLIT'
            ? splitErr
              ? splitErr
              : splitAt
                ? '클릭하면 여기서 나뉩니다 · 숫자 입력 후 Enter 로 거리 지정'
                : '나눌 벽 위로 가져가세요'
            : blocked
            ? '개구부가 들어갈 자리가 없습니다 — 여기까지만 줄어듭니다'
            : orient
            ? '마우스를 움직여 경첩·열림 방향을 고르고 다시 클릭하세요'
            : tool === 'WALL'
            ? pen
              ? '끝점을 클릭하세요 · Esc 로 끊기'
              : '시작점을 클릭하세요'
            : tool === 'RECT'
              ? '끌어서 방을 만듭니다'
              : placing
                ? hostHit
                  ? tool === 'DOOR'
                    ? '커서 쪽에 경첩이 달리고 커서가 있는 면으로 열립니다'
                    : '클릭하면 여기에 달립니다'
                  : '벽 위로 가져가세요'
                : tool === 'ERASE'
                  ? '지울 것을 클릭하세요'
                  : selection
                    ? selection.kind === 'WALLS' && selection.ids.length === 2
                      ? '두 벽 선택 — J 로 모서리로 잇습니다 (늘이거나 잘라서)'
                      : // 선택 도구는 고르기만 한다 — 끌어도 벽이 움직이지 않으므로
                        // "끌어서 옮기거나" 라고 하면 안내가 거짓말이 된다
                        '선택됨 — M 으로 끌어 옮기기 · 화살표 미세조정 · 치수 숫자를 눌러 길이 고치기'
                    : '요소를 클릭하세요'}
        </span>
        {arr && (
          <span className="cs-array">
            {typed ? `${typed} → x 배열 · / 등분` : '복사했습니다 — 3x 로 3벌, 3/ 로 3등분'}
          </span>
        )}
        {hint && <span className="cs-flash">{hint}</span>}
        {undoLabel && (
          <span className="cs-undo" title="Ctrl+Z 로 되돌립니다 (Ctrl+Shift+Z 로 다시)">
            ↶ {undoLabel}
          </span>
        )}
        {snapHits.length > 0 ? (
          <span className="cs-snap">{SNAP_LABEL[snapHits[0]!.kind]}</span>
        ) : (
          hover &&
          (hover.kind === 'NODE' ||
            hover.kind === 'MID' ||
            hover.kind === 'CROSS' ||
            hover.kind === 'EDGE') && (
            <span className="cs-snap">{SNAP_LABEL[hover.kind]}</span>
          )
        )}
      </div>

      <div className={`vcb${typed ? ' typing' : ''}`}>
        <span className="vcb-label">
          {dragKind && vcb !== null
            ? (dragRef.current?.live?.label ?? '치수')
            : tool === 'SPLIT'
              ? '나누는 거리'
              : '길이'}
        </span>
        <span className="vcb-value">
          {typed
            ? `${typed}`
            : vcb !== null && dragKind
              ? `${vcb}`
              : preview
                ? `${Math.round(dist(preview.a, preview.b))}`
                : selWall
                  ? `${Math.round(dist(segs.find((x) => x.id === selWall)!.a, segs.find((x) => x.id === selWall)!.b))}`
                  : '—'}
        </span>
        <span className="vcb-unit">mm</span>
        {(dragKind || preview || (tool === 'SPLIT' && splitAt)) && (
          <span className="vcb-hint">{typed ? '⏎ 확정' : '숫자 입력'}</span>
        )}
      </div>

      {menu && (
        <>
          {/* 바깥을 누르면 닫힌다 */}
          <div className="menu-veil" onPointerDown={() => setMenu(null)} />
          <div
            className="ctx-menu"
            style={{ left: menu.x, top: menu.y }}
            ref={(el) => {
              // 화면 가장자리에서 누르면 메뉴가 잘려 나간다. 안으로 밀어 넣는다.
              if (!el) return;
              const r = el.getBoundingClientRect();
              const x = Math.max(8, Math.min(menu.x, window.innerWidth - r.width - 8));
              const y = Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8));
              el.style.left = `${x}px`;
              el.style.top = `${y}px`;
            }}
          >
            {(() => {
              const at = menu.at;
              const hitWall = segs.find((sg) => {
                const pr = projectOnSegment(at, sg.a, sg.b, 1);
                // 벽을 고를 때와 같은 자(화면 기준)로 잰다 — 확대해도 손끝 감각이 같다
                return pr.distance <= Math.max(thicknessOf(sg.id), fs(14)) / 2;
              });
              const room = roomAt(rooms, at);
              const selIds =
                selection?.kind === 'WALLS'
                  ? selection.ids
                  : selection?.kind === 'WALL'
                    ? [selection.id]
                    : [];
              const close = (fn: () => void) => () => {
                setMenu(null);
                fn();
              };
              const items: { label: string; hint?: string; run: () => void }[] = [];
              if (hitWall) {
                items.push({
                  label: '이 벽 고르기',
                  run: () => select({ kind: 'WALL', id: hitWall.id }),
                });
                items.push({
                  label: '같은 줄 모두 고르기',
                  hint: '더블클릭',
                  run: () => {
                    const chain = collinearChain(sketch, hitWall.id);
                    if (chain.length > 1) select({ kind: 'WALLS', ids: chain });
                    else select({ kind: 'WALL', id: hitWall.id });
                  },
                });
              }
              if (room) {
                items.push({
                  label: `${room.name || '이 공간'} 둘레 고르기`,
                  hint: '더블클릭',
                  run: () => select({ kind: 'WALLS', ids: room.edgeIds }),
                });
                items.push({
                  label: `${room.name || '이 공간'} 고르기`,
                  run: () => select({ kind: 'SPACE', id: room.id }),
                });
              }
              if (selIds.length === 2) {
                items.push({
                  label: '두 벽을 모서리로 잇기',
                  hint: 'J',
                  run: () => joinCorner(selIds[0]!, selIds[1]!),
                });
              }
              // 속성 입히기 — 누른 벽이 본보기, 고른 벽들이 받는 쪽.
              // 캐드의 MATCHPROP 과 같은 방향(본보기 → 대상)이다.
              if (hitWall && selIds.some((id) => id !== hitWall.id)) {
                const n = selIds.filter((id) => id !== hitWall.id).length;
                items.push({
                  label: `이 벽 속성을 고른 ${n}매에 입히기`,
                  hint: 'Ctrl+Shift+M',
                  run: () => matchPropsSel(hitWall.id, selIds),
                });
              }
              if (selIds.length > 0) {
                // 고정 — 맨 위 가까이에 둔다. 왜 안 움직이는지 찾을 때 제일 먼저 본다.
                const allPinned = selIds.every(
                  (id) => sketch.edges.find((x) => x.id === id)?.pinned,
                );
                items.push({
                  label: allPinned
                    ? `고정 풀기 (${selIds.length}매)`
                    : `고정 (${selIds.length}매)`,
                  hint: 'P',
                  run: () => {
                    const r = useApp.getState().togglePin(selIds);
                    if (r) {
                      flash(
                        r.pinned
                          ? `${r.n}매를 고정했습니다 — 자리·길이가 잠깁니다 (P 로 풀기)`
                          : `${r.n}매의 고정을 풀었습니다`,
                      );
                    }
                  },
                });
                items.push({
                  label: '좌우 뒤집기',
                  hint: 'G',
                  run: () => mirrorSel(selIds, 'X', false),
                });
                items.push({
                  label: '상하 뒤집기',
                  hint: 'Shift+G',
                  run: () => mirrorSel(selIds, 'Y', false),
                });
                items.push({
                  label: '좌우 대칭 복사',
                  hint: 'Ctrl+G',
                  run: () => mirrorSel(selIds, 'X', true),
                });
                items.push({
                  label: '90° 돌리기',
                  hint: 'Q · Shift+Q 반대',
                  run: () => rotateSel(selIds, 1),
                });
                if (selIds.length >= 2) {
                  items.push({
                    label: '한 줄로 맞추기',
                    hint: 'A · Shift+A 반대쪽',
                    run: () => alignSel(selIds, 'MIN'),
                  });
                  items.push({
                    label: '가운데로 맞추기',
                    run: () => alignSel(selIds, 'CENTER'),
                  });
                }
                if (selIds.length >= 3) {
                  items.push({
                    label: '간격 고르게 벌리기',
                    run: () => distributeSel(selIds),
                  });
                }
                items.push({
                  label: `${selIds.length}매 떠내기`,
                  hint: 'Ctrl+C',
                  run: () => {
                    const c = copyEdges(sketch, selIds);
                    if (c.edges.length === 0) return;
                    setClip(c);
                    flash(`${c.edges.length}매를 떠냈습니다`);
                  },
                });
                items.push({
                  label: `${selIds.length}매 지우기`,
                  hint: 'Delete',
                  run: () => {
                    const msg = useApp.getState().deleteWalls(selIds);
                    if (msg) flash(msg);
                  },
                });
              }
              if (clip && clip.edges.length > 0) {
                const paste = (here: boolean) => () => {
                  const g = sketchGrid;
                  const dx = here
                    ? g > 0
                      ? Math.round((at.x - clip.base.x) / g) * g
                      : at.x - clip.base.x
                    : 0;
                  const dy = here
                    ? g > 0
                      ? Math.round((at.y - clip.base.y) / g) * g
                      : at.y - clip.base.y
                    : 0;
                  const r = pasteEdges(sketch, clip.edges, dx, dy);
                  if (r.edgeIds.length === 0) return;
                  commitWalls(r.sketch, false, r.edgeIds, `벽 ${r.edgeIds.length}매 붙여넣기`);
                  flash(`${r.edgeIds.length}매를 붙였습니다`);
                };
                items.push({ label: '여기에 붙이기', hint: 'Ctrl+V', run: paste(true) });
                items.push({
                  label: '같은 자리에 붙이기',
                  hint: 'Ctrl+Shift+V',
                  run: paste(false),
                });
              }
              items.push({ label: '화면 맞춤', hint: 'F', run: () => setView(fitView()) });
              // 무엇을 되돌리는지 적어 둔다 — 레빗·오토캐드의 되돌리기 메뉴와 같다
              if (canUndo)
                items.push({
                  label: undoLabel ? `되돌리기: ${undoLabel}` : '되돌리기',
                  hint: 'Ctrl+Z',
                  run: undoSketch,
                });
              if (canRedo)
                items.push({
                  label: redoLabel ? `다시: ${redoLabel}` : '다시',
                  hint: 'Ctrl+Shift+Z',
                  run: redoSketch,
                });
              return items.map((it) => (
                <button key={it.label} type="button" onClick={close(it.run)}>
                  <span>{it.label}</span>
                  {it.hint ? <em>{it.hint}</em> : null}
                </button>
              ));
            })()}
          </div>
        </>
      )}

      <div className="legend">
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[0] }} /> 외벽
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[1] }} /> 내부 내력벽
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.neutral }} /> 칸막이
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[2], opacity: 0.4 }} /> 공간
        </span>
        <span className="legend-item muted">
          공간 {rooms.length}개 · {rooms.reduce((s, r) => s + r.area, 0).toFixed(1)} m² ·
          벽 {sketch.edges.length}개
        </span>
        {/* 무엇이 걸렸는지 말로 보여 준다. 예전에는 "확인 n건" 숫자만 띄워,
            겹친 벽·끊긴 외곽이 왜 걸렸는지 알 길이 없었다. */}
        {issues.length > 0 && (
          <span
            className={`legend-issue ${issues.some((i) => i.severity === 'error') ? 'bad' : 'warn'}`}
            title={issues.map((i) => i.message).join('\n')}
          >
            {issues[0]!.message}
            {issues.length > 1 ? ` (그리고 ${issues.length - 1}건 더)` : ''}
          </span>
        )}
        <button type="button" className="mini" onClick={() => setView(fitView())}>
          화면 맞춤 F
        </button>
        <button
          type="button"
          className="mini"
          onClick={undoSketch}
          disabled={!canUndo}
          title={undoLabel ? `되돌리기: ${undoLabel} (Ctrl+Z)` : '되돌리기 (Ctrl+Z)'}
        >
          되돌리기{undoLabel ? `: ${undoLabel}` : ''}
        </button>
        <button
          type="button"
          className="mini"
          title="벽을 모두 지우고 빈 평면에서 시작합니다"
          onClick={() => {
            if (sketch.edges.length === 0) return;
            setSketch(emptySketch(), '평면 비우기');
            select(null);
            setView(null); // 빈 평면의 기본 화면으로 되돌린다
          }}
          disabled={sketch.edges.length === 0}
        >
          비우기
        </button>
        <button type="button" className="mini" onClick={redoSketch} disabled={!canRedo}>
          다시
        </button>
      </div>
    </div>
  );
}

export type { Room };
