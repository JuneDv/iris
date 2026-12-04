import { useEffect, useMemo, useRef, useState } from 'react';
import { detectRooms, autoName } from '../core/sketch/rooms';
import {
  exteriorEdgeIds,
  setEdgeLength,
  splitEdge,
  updateEdge,
  type SnapKinds,
} from '../core/sketch/sketch';
import { SECTIONS, type SectionId } from '../core/lumber';
import {
  MEMBER_LABEL,
  type Hinge,
  type Opening,
  type Swing,
  type WallRole,
  OPENING_LABEL,
} from '../core/model/types';
import { FIXTURE_LABEL } from '../core/framing/fixtures';
import { Check, Field, Num, Select, Text } from './Controls';
import { useApp, TOOL_LABEL, type BimTool } from './store';
import { palette } from './theme';
import { OPENING } from '../core/kds/code-data';

/**
 * 역할·단면을 비워 두면(undefined) 자동판정이다 — 캐드의 ByLayer 와 같은 자리.
 * `<select>` 는 undefined 를 담을 수 없으니 이 자리표를 쓴다.
 */
const AUTO = '__AUTO__';

const ROLE_LABEL: Record<WallRole, string> = {
  EXTERIOR_BEARING: '외벽 내력벽',
  INTERIOR_BEARING: '내부 내력벽',
  PARTITION: '칸막이벽',
};

const TOOL_ICON: Record<BimTool, string> = {
  SELECT: '↖',
  MOVE: '✥',
  WALL: '╱',
  RECT: '▭',
  DOOR: '◧',
  WINDOW: '▤',
  CASED: '⊓',
  SPLIT: '⊥',
  SPACE: '⬚',
  TAPE: '⟷',
  ERASE: '⌫',
};

const TOOL_HINT: Record<BimTool, string> = {
  SELECT: '고르기만 합니다 — 끌어도 움직이지 않습니다. 옮기려면 M(이동). 빈 곳을 끌면 범위 선택: 왼→오른쪽은 완전히 들어온 것만, 오른→왼쪽은 걸친 것까지.',
  MOVE: '끌어서 옮깁니다. Ctrl 복사 · Shift 이웃에서 떼어 혼자 이동 · Alt 격자 무시.',
  WALL: '클릭해서 벽을 잇습니다. 숫자 입력 후 Enter 로 길이 지정, Esc 로 끊기.',
  RECT: '끌어서 사각형 방을 한 번에 만듭니다.',
  DOOR: '벽 위를 지나가면 자리가 잡힙니다. 클릭하면 문이 달리고 3D 에 개구부와 문짝이 생깁니다.',
  WINDOW: '벽 위를 지나가면 자리가 잡힙니다. 클릭하면 창이 달립니다.',
  SPLIT: '벽을 클릭한 자리에서 둘로 나눕니다. 숫자를 치고 Enter 로 시작점에서의 거리를 정할 수 있습니다.',
  CASED: '문짝 없이 뚫어 두는 자리입니다. 거실과 식당 사이처럼 공간을 트되 벽은 남길 때 씁니다. 골조는 문과 같고 문짝만 없습니다.',
  SPACE: '벽으로 둘러싸인 곳을 클릭하면 공간이 잡힙니다. 이름을 붙일 수 있습니다.',
  TAPE: '두 점을 찍어 거리를 잽니다. 아무것도 바꾸지 않습니다. 끝점·중간점·교차점에 물립니다. Esc 로 지웁니다.',
  ERASE: '벽이나 개구부를 클릭하면 지워집니다.',
};

const GRIDS = [50, 100, 200, 300, 406, 500, 610];
const TOOLS: BimTool[] = ['SELECT', 'MOVE', 'WALL', 'RECT', 'DOOR', 'WINDOW', 'CASED', 'SPLIT', 'SPACE', 'TAPE', 'ERASE'];
const TOOL_KEY: Record<BimTool, string> = {
  SELECT: 'Space',
  MOVE: 'M',
  WALL: 'L',
  RECT: 'R',
  DOOR: 'D',
  WINDOW: 'W',
  CASED: 'O',
  SPLIT: 'K',
  SPACE: 'S',
  TAPE: 'T',
  ERASE: 'E',
};

export function Ribbon(): JSX.Element {
  const notice = useApp((st) => st.notice);
  const notify = useApp((st) => st.notify);
  // 알림은 잠깐만 띄운다 — 지나간 말이 화면에 붙어 있으면 지금 상태로 읽힌다
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => notify(null), 3200);
    return () => window.clearTimeout(t);
  }, [notice, notify]);
  const {
    tool,
    setTool,
    sketchGrid,
    setSketchGrid,
    drillToMember,
    setDrill,
    doorWidth,
    doorHeight,
    windowWidth,
    windowHeight,
    windowSill,
    casedWidth,
    casedHeight,
    setOpeningDefaults,
    settings,
    patch,
    theme,
  } = useApp();
  const p = palette(theme);

  /**
   * 도구 단축키는 리본에 둔다. 캔버스에 두면 3D 만 보는 중에는 캔버스가
   * 그려져 있지 않아 단축키가 먹지 않는다.
   */
  useEffect(() => {
    const keyToTool: Record<string, BimTool> = {
      m: 'MOVE',
      l: 'WALL',
      r: 'RECT',
      d: 'DOOR',
      w: 'WINDOW',
      o: 'CASED',
      k: 'SPLIT',
      t: 'TAPE',
      s: 'SPACE',
      e: 'ERASE',
    };
    /**
     * 레빗식 두 글자 별칭. 한 글자는 즉시 먹고, 아주 짧은 시간 안에
     * 한 글자를 더 치면 두 글자 쪽으로 넘어간다.
     *
     * 창(260ms)이 좁은 이유: 한 글자 단축키와 섞여 있어서 넓게 잡으면
     * 도구를 연달아 바꿀 때 엉뚱한 별칭이 걸린다. 이를테면 M 누르고
     * 잠시 뒤 D 를 누르면 "MD"(선택)가 되어 버린다. 별칭은 한 번에
     * 다다닥 치는 손버릇이므로 260ms 면 충분하고, 도구를 갈아타는
     * 보통 속도와는 겹치지 않는다.
     */
    const ALIAS_MS = 260;
    const alias: Record<string, BimTool> = {
      wa: 'WALL',
      dr: 'DOOR',
      wn: 'WINDOW',
      op: 'CASED',
      mv: 'MOVE',
      sl: 'SPLIT',
      rm: 'SPACE',
      de: 'ERASE',
      md: 'SELECT',
      re: 'RECT',
    };
    let buf = '';
    let bufAt = 0;

    const onKey = (ev: KeyboardEvent): void => {
      const t = ev.target as HTMLElement | null;
      const inField = !!t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      // 되돌리기도 3D 에서 먹어야 한다 (리본은 항상 떠 있다).
      // 값 칸에 커서가 있어도 먹어야 한다. 그냥 두면 브라우저의 글자 되돌리기가
      // 끼어들어, 1200 을 확정한 칸에 반쯤 친 "1" 이 되살아나고 칸을 뗄 때
      // 그 1 이 모델로 들어갔다. 캐드·레빗처럼 모델을 되돌린다.
      // 치던 중이라 칸이 스스로 처리한 경우는 defaultPrevented 로 알려 온다.
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !ev.defaultPrevented) {
        ev.preventDefault();
        // 끌고 있는 중에는 되돌리지 않는다.
        //
        // 예전에는 끌는 도중 Ctrl+Z 가 `beginSketchEdit` 이 쌓아 둔 칸을 먹었다.
        // 손은 아직 끌고 있으니 끌기는 그대로 끝나는데(뗄 때는 live 라 새 칸을
        // 쌓지 않는다) 그 칸이 없어, **그 끌기를 영원히 되돌릴 수 없고** 다음
        // Ctrl+Z 는 그 앞의 조작(예: 벽 그리기)을 취소해 벽이 사라졌다.
        // 먼저 Esc 로 끌기를 끊어야 한다.
        if (useApp.getState().hold) return;
        if (ev.shiftKey) useApp.getState().redoSketch();
        else useApp.getState().undoSketch();
        return;
      }
      if (inField) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      // 3D 에서도 지워지도록 리본에서 받는다.
      // 다만 캔버스가 손을 붙들고 있으면(그리는 중·끌는 중·숫자 입력 중) 건드리지 않는다.
      // 값 입력 중의 Backspace 는 숫자 지우기이지 벽 지우기가 아니다.
      if (
        !useApp.getState().busy &&
        (ev.key === 'Delete' || (ev.key === 'Backspace' && useApp.getState().tool !== 'WALL'))
      ) {
        const sel = useApp.getState().selection;
        const sk = useApp.getState().settings.sketch;
        if (!sel) return;
        ev.preventDefault();
        if (sel.kind === 'WALL' || sel.kind === 'WALLS') {
          // 고정된 벽은 지워지지 않는다. 막혔으면 선택도 그대로 둔다.
          const msg = useApp.getState().deleteWalls(sel.kind === 'WALL' ? [sel.id] : sel.ids);
          if (msg) useApp.getState().notify(msg);
          return;
        } else if (sel.kind === 'OPENING') {
          const edge = sk.edges.find((x) => x.id === sel.wallId);
          if (edge) {
            useApp.getState().setSketch(
              updateEdge(sk, edge.id, {
                openings: edge.openings.filter((o) => o.id !== sel.id),
              }),
              '개구부 삭제',
            );
          }
        } else return;
        useApp.getState().select(null);
        return;
      }
      // 끌고 있거나 값을 치는 중이면 도구를 바꾸지 않는다.
      // 치던 숫자가 말없이 버려지는 것이 가장 나쁘다 (Esc 로 먼저 끊는다).
      if (useApp.getState().hold) return;
      if (ev.code === 'Space') {
        ev.preventDefault();
        setTool('SELECT');
        return;
      }
      // Esc — 그리는 중이면 캔버스가 받고, 아니면 선택 도구로 돌아온다
      if (ev.key === 'Escape') {
        if (!useApp.getState().busy) setTool('SELECT');
        buf = '';
        return;
      }

      // 한글 입력기가 켜져 있으면 ev.key 로 자모(ㅁ·ㄹ)가 들어와 도구 글자가
      // 하나도 안 먹을 수 있다. 영문이면 ev.key 를 그대로 쓰고(드보락 등 다른
      // 배열도 인쇄된 글자대로 먹는다), 아니면 물리 키 자리로 받는다.
      const typedKey = ev.key.toLowerCase();
      const byCode = /^Key([A-Z])$/.exec(ev.code);
      const k = /^[a-z]$/.test(typedKey) ? typedKey : (byCode?.[1] ?? '').toLowerCase();
      if (!/^[a-z]$/.test(k)) return;
      const now = Date.now();
      buf = now - bufAt < ALIAS_MS ? (buf + k).slice(-2) : k;
      bufAt = now;
      const two = buf.length === 2 ? alias[buf] : undefined;
      if (two) {
        setTool(two);
        buf = '';
        // 두 글자 별칭으로 먹은 글자다 — 캔버스의 한 글자 명령(A·G·Q·J)이
        // 같은 글자를 또 받아 "WA" 가 벽 도구 + 맞추기로 겹치지 않게 표시해 둔다
        ev.preventDefault();
        return;
      }
      const next = keyToTool[k];
      if (next) setTool(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setTool]);

  return (
    <div className="ribbon">
      <div className="ribbon-tools">
        {TOOLS.map((t) => (
          <button
            key={t}
            type="button"
            className={`tool ${tool === t ? 'on' : ''}`}
            onClick={() => setTool(t)}
            title={TOOL_HINT[t]}
          >
            <span className="tool-icon">{TOOL_ICON[t]}</span>
            <span className="tool-name">{TOOL_LABEL[t]}</span>
            <em className="kbd">{TOOL_KEY[t]}</em>
          </button>
        ))}
      </div>

      <div className="ribbon-options">
        {(tool === 'WALL' || tool === 'RECT') && (
          <>
            <label className="opt">
              <span>외벽 단면</span>
              <select
                value={settings.studSection}
                onChange={(e) => patch({ studSection: e.target.value as SectionId })}
              >
                {(['2x4', '2x6', '2x8'] as SectionId[]).map((id) => (
                  <option key={id} value={id}>
                    {SECTIONS[id]!.nominal} ({SECTIONS[id]!.d}mm)
                  </option>
                ))}
              </select>
            </label>
            <label className="opt">
              <span>내벽 단면</span>
              <select
                value={settings.interiorStudSection}
                onChange={(e) => patch({ interiorStudSection: e.target.value as SectionId })}
              >
                {(['2x4', '2x6'] as SectionId[]).map((id) => (
                  <option key={id} value={id}>
                    {SECTIONS[id]!.nominal} ({SECTIONS[id]!.d}mm)
                  </option>
                ))}
              </select>
            </label>
            <label className="opt">
              <span>벽 높이</span>
              <input
                type="number"
                step={10}
                value={settings.wallHeight}
                onChange={(e) => patch({ wallHeight: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
          </>
        )}

        {tool === 'DOOR' && (
          <>
            <label className="opt">
              <span>폭</span>
              <input
                type="number"
                step={50}
                value={doorWidth}
                onChange={(e) => setOpeningDefaults({ doorWidth: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
            <label className="opt">
              <span>높이</span>
              <input
                type="number"
                step={50}
                value={doorHeight}
                onChange={(e) => setOpeningDefaults({ doorHeight: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
            <span className="opt-presets">
              {[800, 900, 1000, 1200].map((w) => (
                <button
                  key={w}
                  type="button"
                  className={doorWidth === w ? 'on' : ''}
                  onClick={() => setOpeningDefaults({ doorWidth: w })}
                >
                  {w}
                </button>
              ))}
            </span>
          </>
        )}

        {tool === 'CASED' && (
          <>
            <label className="opt">
              <span>폭</span>
              <input
                type="number"
                step={100}
                value={casedWidth}
                onChange={(e) => setOpeningDefaults({ casedWidth: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
            <label className="opt">
              <span>높이</span>
              <input
                type="number"
                step={50}
                value={casedHeight}
                onChange={(e) => setOpeningDefaults({ casedHeight: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
            <span className="opt-presets">
              {[1200, 1800, 2400, 3000].map((w) => (
                <button
                  key={w}
                  type="button"
                  className={casedWidth === w ? 'on' : ''}
                  onClick={() => setOpeningDefaults({ casedWidth: w })}
                >
                  {w}
                </button>
              ))}
            </span>
          </>
        )}

        {tool === 'WINDOW' && (
          <>
            <label className="opt">
              <span>폭</span>
              <input
                type="number"
                step={100}
                value={windowWidth}
                onChange={(e) => setOpeningDefaults({ windowWidth: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
            <label className="opt">
              <span>높이</span>
              <input
                type="number"
                step={100}
                value={windowHeight}
                onChange={(e) => setOpeningDefaults({ windowHeight: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
            <label className="opt">
              <span>창대</span>
              <input
                type="number"
                step={50}
                value={windowSill}
                onChange={(e) => setOpeningDefaults({ windowSill: Number(e.target.value) })}
              />
              <em>mm</em>
            </label>
          </>
        )}

        {notice && (
          <span className="rib-notice" title="알림">
            {notice}
          </span>
        )}

        {(tool === 'SELECT' || tool === 'SPACE' || tool === 'ERASE') && (
          <span className="opt-hint" style={{ color: p.textSecondary }}>
            {TOOL_HINT[tool]}
          </span>
        )}

        <span className="opt-hint" style={{ color: p.textSecondary }}>
          휠 확대 · 가운데 버튼(또는 Shift+끌기) 화면 이동 · F 화면 맞춤
        </span>

        <span className="ribbon-spacer" />

        <label className="opt">
          <span>격자</span>
          <select value={sketchGrid} onChange={(e) => setSketchGrid(Number(e.target.value))}>
            {GRIDS.map((g) => (
              <option key={g} value={g}>
                {g} mm
              </option>
            ))}
          </select>
        </label>
        <SnapSettings />
        <Check checked={drillToMember} onChange={setDrill} label="부재 단위 선택" />
      </div>
    </div>
  );
}


/**
 * 객체 스냅 설정 — 오토캐드의 OSNAP 대화상자에 해당한다.
 *
 * 늘 모두 켜 두면 잡히지 말아야 할 점이 먼저 잡혀 손이 싸운다. Alt 는 한 번만
 * 끄는 길이고, 이건 계속 끄는 길이다. 꺼 둔 개수를 단추에 적어, 왜 안 물리는지
 * 모르는 채로 헤매지 않게 한다.
 */
const SNAP_ROWS: { key: keyof SnapKinds; glyph: string; label: string }[] = [
  { key: 'vertex', glyph: '○', label: '꼭지점 (끝점)' },
  { key: 'mid', glyph: '△', label: '중간점' },
  { key: 'cross', glyph: '×', label: '교차점 (가상 모서리까지)' },
  { key: 'edge', glyph: '◇', label: '변 위' },
  { key: 'align', glyph: '□', label: '축 정렬 (연장선 · 직교)' },
];

function SnapSettings(): JSX.Element {
  const snapKinds = useApp((s) => s.snapKinds);
  const setSnapKind = useApp((s) => s.setSnapKind);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const off = SNAP_ROWS.filter((r) => !snapKinds[r.key]).length;
  // 바깥을 누르면 닫는다. 그냥 두면 리본을 덮은 채로 남아 도구 단추를 가린다.
  useEffect(() => {
    if (!open) return;
    const onDown = (ev: PointerEvent): void => {
      const t = ev.target as Node | null;
      if (t && box.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return (
    <span className="snap-set" ref={box}>
      <button
        type="button"
        className={off > 0 ? 'opt-btn on' : 'opt-btn'}
        onClick={() => setOpen((v) => !v)}
        title="어떤 객체 스냅을 쓸지 고릅니다 (캐드의 OSNAP). Alt 는 한 번만 끄는 길입니다."
      >
        스냅{off > 0 ? ` (${off}개 끔)` : ''}
      </button>
      {open && (
        <div className="snap-pop">
          {SNAP_ROWS.map((r) => (
            <Check
              key={r.key}
              checked={snapKinds[r.key]}
              onChange={(v) => setSnapKind(r.key, v)}
              label={`${r.glyph} ${r.label}`}
            />
          ))}
          <p className="note">
            격자는 왼쪽에서 따로 고릅니다. <strong>Alt</strong> 를 누르고 끌면 이 설정과
            격자를 한 번만 무시합니다.
          </p>
        </div>
      )}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────
// 객체 계층
// ─────────────────────────────────────────────────────────────

/**
 * 건물 → 층 → 공간 / 벽 → 개구부.
 * 스터드 같은 하위 부재는 기본으로 접혀 있고, 벽을 펼쳐야 보인다.
 */
export function HierarchyTree(): JSX.Element {
  const { settings, design, selection, select, theme, drillToMember } = useApp();
  const p = palette(theme);
  const sketch = settings.sketch;
  const rooms = useMemo(() => detectRooms(sketch), [sketch]);
  const [open, setOpen] = useState<Record<string, boolean>>({ spaces: true, walls: true });

  const toggle = (k: string): void => setOpen((o) => ({ ...o, [k]: !o[k] }));

  const ext = useMemo(() => exteriorEdgeIds(sketch), [sketch]);
  const roleOf = (id: string): WallRole => {
    const e = sketch.edges.find((x) => x.id === id);
    return e?.role ?? (ext.has(id) ? 'EXTERIOR_BEARING' : 'PARTITION');
  };
  const roleTag: Record<WallRole, string> = {
    EXTERIOR_BEARING: '외벽',
    INTERIOR_BEARING: '내력',
    PARTITION: '칸막이',
  };

  const memberCount = (wallId: string): number =>
    design.framing.members.filter(
      (m) => m.wallId && m.wallId.replace(/_\d+F$/, '') === wallId,
    ).length;

  const row = (
    key: string,
    depth: number,
    label: string,
    tag: string,
    on: boolean,
    onClick: () => void,
    expand?: { k: string; n: number },
  ): JSX.Element => (
    <div
      key={key}
      className={`tree-row ${on ? 'on' : ''}`}
      style={{ paddingLeft: 6 + depth * 13 }}
      onClick={onClick}
    >
      {expand ? (
        <button
          type="button"
          className="tree-toggle"
          onClick={(e) => {
            e.stopPropagation();
            toggle(expand.k);
          }}
        >
          {open[expand.k] ? '▾' : '▸'}
        </button>
      ) : (
        <span className="tree-toggle" />
      )}
      <span className="tree-label">{label}</span>
      <span className="tree-tag">{tag}</span>
    </div>
  );

  return (
    <div className="tree">
      {row('b', 0, '건물', `${design.spec.storeys.length}개 층`, false, () => select(null))}
      {design.spec.storeys.map((st) => (
        <div key={st.index}>
          {row(`s${st.index}`, 1, st.name, `${st.walls.length}매`, false, () => select(null))}

          {row(
            'spaces',
            2,
            '공간',
            `${rooms.length}개 · ${rooms.reduce((a, r) => a + r.area, 0).toFixed(1)}m²`,
            false,
            () => toggle('spaces'),
            { k: 'spaces', n: rooms.length },
          )}
          {open.spaces &&
            rooms.map((r) =>
              row(
                r.id,
                3,
                r.name || autoName(rooms, r.id),
                `${r.area.toFixed(1)} m²`,
                selection?.kind === 'SPACE' && selection.id === r.id,
                () => select({ kind: 'SPACE', id: r.id }),
              ),
            )}

          {row('walls', 2, '벽', `${sketch.edges.length}매`, false, () => toggle('walls'), {
            k: 'walls',
            n: sketch.edges.length,
          })}
          {open.walls &&
            sketch.edges.map((e) => {
              const wallOn = selection?.kind === 'WALL' && selection.id === e.id;
              return (
                <div key={e.id}>
                  {row(
                    e.id,
                    3,
                    e.id,
                    roleTag[roleOf(e.id)],
                    wallOn,
                    () => select({ kind: 'WALL', id: e.id }),
                    e.openings.length > 0 || drillToMember
                      ? { k: `w-${e.id}`, n: e.openings.length }
                      : undefined,
                  )}
                  {open[`w-${e.id}`] &&
                    e.openings.map((o) =>
                      row(
                        o.id,
                        4,
                        OPENING_LABEL[o.kind],
                        `${o.width}×${o.height}`,
                        selection?.kind === 'OPENING' && selection.id === o.id,
                        () => select({ kind: 'OPENING', wallId: e.id, id: o.id }),
                      ),
                    )}
                  {open[`w-${e.id}`] && drillToMember && (
                    <div className="tree-row" style={{ paddingLeft: 6 + 4 * 13, opacity: 0.7 }}>
                      <span className="tree-toggle" />
                      <span className="tree-label" style={{ color: p.textSecondary }}>
                        골조 부재
                      </span>
                      <span className="tree-tag">{memberCount(e.id)}본</span>
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// 속성 패널 — 선택한 것에 따라 내용이 바뀐다
// ─────────────────────────────────────────────────────────────

const WALL_SECTIONS: SectionId[] = ['2x4', '2x6', '2x8'];

export function PropertiesPanel(): JSX.Element {
  const { settings, setSketch, selection, select, design, theme } = useApp();
  const p = palette(theme);
  const sketch = settings.sketch;
  const rooms = useMemo(() => detectRooms(sketch), [sketch]);
  // 길이·나누기 입력 상태 — 거절 사유를 그 자리에 보여 준다
  const anchor = useApp((s) => s.lenAnchor);
  const setAnchor = useApp((s) => s.setLenAnchor);
  const [lenErr, setLenErr] = useState<string | null>(null);
  const [splitStation, setSplitStation] = useState(1000);
  const [openingNote, setOpeningNote] = useState<string | null>(null);

  if (!selection) {
    return (
      <div className="panel-body">
        <section>
          <h3>선택 없음</h3>
          <p className="note">
            평면에서 벽·문·창·공간을 클릭하면 여기에 속성이 나옵니다.
          </p>
        </section>
        <section>
          <h3>공간 ({rooms.length})</h3>
          {rooms.length === 0 && (
            <p className="note">벽을 닫힌 고리로 그리면 공간이 잡힙니다.</p>
          )}
          <table className="tbl">
            <tbody>
              {rooms.map((r) => (
                <tr
                  key={r.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => select({ kind: 'SPACE', id: r.id })}
                >
                  <td>{r.name || autoName(rooms, r.id)}</td>
                  <td style={{ textAlign: 'right' }}>{r.area.toFixed(2)} m²</td>
                  <td style={{ textAlign: 'right' }} className="muted">
                    {(r.area / 3.3058).toFixed(1)}평
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rooms.length > 0 && (
            <p className="note">
              합계 {rooms.reduce((s, r) => s + r.area, 0).toFixed(2)} m² ·{' '}
              {(rooms.reduce((s, r) => s + r.area, 0) / 3.3058).toFixed(1)}평
            </p>
          )}
        </section>
      </div>
    );
  }

  if (selection.kind === 'SPACE') {
    const room = rooms.find((r) => r.id === selection.id);
    if (!room) {
      return (
        <div className="panel-body">
          <p className="note">이 공간이 더 이상 없습니다. 벽이 바뀐 것 같습니다.</p>
        </div>
      );
    }
    const setName = (name: string): void =>
      setSketch(
        { ...sketch, roomNames: { ...(sketch.roomNames ?? {}), [room.id]: name } },
        '공간 이름',
      );

    return (
      <div className="panel-body">
        <section>
          <h3>공간</h3>
          <Field label="이름">
            <Text
              value={room.name}
              placeholder={autoName(rooms, room.id)}
              onChange={setName}
            />
          </Field>
          <div className="tiles">
            <div className="tile">
              <div className="tile-head">안목 면적</div>
              <strong>{room.area.toFixed(2)}</strong>
              <em>m²</em>
            </div>
            <div className="tile">
              <div className="tile-head">평</div>
              <strong>{(room.area / 3.3058).toFixed(1)}</strong>
              <em>평</em>
            </div>
            <div className="tile">
              <div className="tile-head">둘레</div>
              <strong>{room.perimeter.toFixed(2)}</strong>
              <em>m</em>
            </div>
            <div className="tile">
              <div className="tile-head">경계 벽</div>
              <strong>{room.edgeIds.length}</strong>
              <em>매</em>
            </div>
          </div>
          <p className="note">
            면적은 벽 중심선이 아니라 벽 안쪽면까지 들여낸 값입니다.
          </p>
        </section>
        <section>
          <h3>이름 빠르게</h3>
          <div className="canvas-tools">
            {['거실', '주방', '침실', '욕실', '현관', '복도', '다용도실'].map((n) => (
              <button key={n} type="button" onClick={() => setName(n)}>
                {n}
              </button>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (selection.kind === 'WALLS') {
    const ids = selection.ids;
    const bulk = (q: {
      role?: WallRole | undefined;
      studSection?: SectionId | undefined;
    }): void => {
      let next = sketch;
      for (const id of ids) next = updateEdge(next, id, q);
      setSketch(next, `벽 ${ids.length}매 속성`);
    };
    return (
      <div className="panel-body">
        <section>
          <h3>벽 {ids.length}매 선택</h3>
          <p className="note">{ids.join(', ')}</p>
          <Field label="역할 일괄 변경">
            <Select
              value={''}
              options={[
                { value: '', label: '선택…' },
                { value: AUTO, label: '자동 (바깥쪽이면 외벽)' },
                { value: 'EXTERIOR_BEARING', label: '외벽 내력벽' },
                { value: 'INTERIOR_BEARING', label: '내부 내력벽' },
                { value: 'PARTITION', label: '칸막이벽' },
              ]}
              onChange={(v) => v && bulk({ role: v === AUTO ? undefined : (v as WallRole) })}
            />
          </Field>
          <Field label="단면 일괄 변경">
            <Select
              value={''}
              options={[
                { value: '', label: '선택…' },
                { value: AUTO, label: '자동 (외벽 2×6 · 그 외 2×4)' },
                ...WALL_SECTIONS.map((id) => ({
                  value: id as string,
                  label: `${SECTIONS[id]!.nominal} (${SECTIONS[id]!.b}×${SECTIONS[id]!.d})`,
                })),
              ]}
              onChange={(v) =>
                v && bulk({ studSection: v === AUTO ? undefined : (v as SectionId) })
              }
            />
          </Field>
          <button
            type="button"
            onClick={() => {
              const r = useApp.getState().togglePin(ids);
              if (r) {
                useApp
                  .getState()
                  .notify(r.pinned ? `${r.n}매를 고정했습니다` : `${r.n}매의 고정을 풀었습니다`);
              }
            }}
          >
            {ids.every((id) => sketch.edges.find((e) => e.id === id)?.pinned)
              ? `고정 풀기 (${ids.length}매)`
              : `고정 (${ids.length}매)`}
          </button>
          <button
            type="button"
            onClick={() => {
              const msg = useApp.getState().deleteWalls(ids);
              if (msg) useApp.getState().notify(msg);
            }}
          >
            {ids.length}매 모두 삭제
          </button>
        </section>
      </div>
    );
  }

  if (selection.kind === 'WALL') {
    const edge = sketch.edges.find((e) => e.id === selection.id);
    if (!edge) {
      return (
        <div className="panel-body">
          <p className="note">이 벽이 더 이상 없습니다.</p>
        </div>
      );
    }
    const a = sketch.nodes.find((n) => n.id === edge.a);
    const b = sketch.nodes.find((n) => n.id === edge.b);
    const L = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    const members = design.framing.members.filter((m) => m.wallId?.replace(/_\d+F$/, '') === edge.id);
    const patchEdge = (q: Partial<typeof edge>): void =>
      setSketch(updateEdge(sketch, edge.id, q), '벽 속성');
    // 평면·3D·물량은 외벽 자동판정을 쓴다. 패널도 같은 기준으로 보여야
    // "패널은 2×6 외벽인데 도면은 2×4 칸막이" 같은 어긋남이 안 생긴다.
    const role: WallRole =
      edge.role ?? (exteriorEdgeIds(sketch).has(edge.id) ? 'EXTERIOR_BEARING' : 'PARTITION');
    const autoSection: SectionId = role === 'EXTERIOR_BEARING' ? '2x6' : '2x4';

    const byKind = new Map<string, number>();
    for (const m of members) {
      byKind.set(MEMBER_LABEL[m.kind], (byKind.get(MEMBER_LABEL[m.kind]) ?? 0) + 1);
    }

    return (
      <div className="panel-body">
        <section>
          <h3>벽 · {edge.id}</h3>
          <Field label="길이" hint={lenErr ?? '고정할 끝을 고르고 숫자를 넣으면 반대쪽이 움직입니다'}>
            <Num
              value={Math.round(L)}
              step={100}
              min={300}
              suffix="mm"
              onChange={(v) => {
                const r = setEdgeLength(sketch, edge.id, v, anchor);
                if ('error' in r) setLenErr(r.error);
                else {
                  setLenErr(null);
                  setSketch(r.sketch, '벽 길이');
                }
              }}
            />
          </Field>
          <Field label="고정할 끝">
            <Select
              value={anchor}
              options={[
                { value: 'START' as const, label: '시작점 고정 (끝점이 움직임)' },
                { value: 'END' as const, label: '끝점 고정 (시작점이 움직임)' },
              ]}
              onChange={(v) => setAnchor(v)}
            />
          </Field>
          <Field label="나누기" hint={`${Math.round(L)}mm 중 시작점에서의 거리`}>
            <span className="row-inline">
              <Num value={splitStation} step={100} min={0} suffix="mm" onChange={setSplitStation} />
              <button
                type="button"
                onClick={() => {
                  if (edge.pinned) {
                    setLenErr('고정된 벽입니다 — 나눌 수 없습니다 (P 로 고정 풀기)');
                    return;
                  }
                  const r = splitEdge(sketch, edge.id, splitStation);
                  if ('error' in r) setLenErr(r.error);
                  else {
                    setLenErr(null);
                    setSketch(r.sketch, '벽 나누기');
                    select({ kind: 'WALL', id: r.edgeIds[0] });
                  }
                }}
              >
                여기서 나누기
              </button>
            </span>
          </Field>
          <Check
            checked={edge.pinned === true}
            onChange={() => {
              const r = useApp.getState().togglePin([edge.id]);
              if (r) useApp.getState().notify(r.pinned ? '고정했습니다 (P)' : '고정을 풀었습니다 (P)');
            }}
            label="고정 — 자리·길이를 잠근다 (P · 레빗의 핀)"
          />
          {/*
            역할·단면은 비워 두면 자동판정이다 (바깥 테두리면 외벽, 외벽이면 2×6).
            예전에는 자동 상태에서도 판정 결과가 그냥 골라진 것처럼 보여서,
            '자동' 으로 되돌릴 길도 없고 지금이 자동인지도 알 수 없었다.
            캐드의 ByLayer 와 같은 첫 칸을 둔다.
          */}
          <Field label="역할" hint={edge.role === undefined ? '자동판정 중' : '직접 지정'}>
            <Select
              value={edge.role ?? AUTO}
              options={[
                { value: AUTO, label: `자동 — 지금은 ${ROLE_LABEL[role]}` },
                { value: 'EXTERIOR_BEARING', label: '외벽 내력벽 (전단벽)' },
                { value: 'INTERIOR_BEARING', label: '내부 내력벽' },
                { value: 'PARTITION', label: '칸막이벽' },
              ]}
              onChange={(v) => patchEdge({ role: v === AUTO ? undefined : (v as WallRole) })}
            />
          </Field>
          <Field
            label="스터드 단면"
            hint={edge.studSection === undefined ? '자동판정 중' : '직접 지정'}
          >
            <Select
              value={edge.studSection ?? AUTO}
              options={[
                { value: AUTO, label: `자동 — 지금은 ${SECTIONS[autoSection]!.nominal}` },
                ...WALL_SECTIONS.map((id) => ({
                  value: id as string,
                  label: `${SECTIONS[id]!.nominal} (${SECTIONS[id]!.b}×${SECTIONS[id]!.d})`,
                })),
              ]}
              onChange={(v) =>
                patchEdge({ studSection: v === AUTO ? undefined : (v as SectionId) })
              }
            />
          </Field>
          <button
            type="button"
            onClick={() => {
              const msg = useApp.getState().deleteWalls([edge.id]);
              if (msg) useApp.getState().notify(msg);
            }}
          >
            이 벽 삭제
          </button>
        </section>

        <section>
          <h3>개구부 ({edge.openings.length})</h3>
          {edge.openings.length === 0 && (
            <p className="note">리본에서 문·창 도구를 골라 벽 위를 클릭하세요.</p>
          )}
          <table className="tbl">
            <tbody>
              {edge.openings.map((o) => (
                <tr
                  key={o.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => select({ kind: 'OPENING', wallId: edge.id, id: o.id })}
                >
                  <td>{OPENING_LABEL[o.kind]}</td>
                  <td className="muted">{o.width}×{o.height}</td>
                  <td className="muted">위치 {o.offset}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h3>이 벽의 골조 ({members.length}본)</h3>
          <table className="tbl">
            <tbody>
              {[...byKind.entries()].sort((x, y) => y[1] - x[1]).map(([label, n]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td style={{ textAlign: 'right' }}>{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            스터드 하나하나를 집으려면 리본 오른쪽의 <strong>부재 단위 선택</strong>을 켜세요.
          </p>
        </section>
      </div>
    );
  }

  if (selection.kind === 'OPENING') {
    const edge = sketch.edges.find((e) => e.id === selection.wallId);
    const o = edge?.openings.find((x) => x.id === selection.id);
    if (!edge || !o) {
      return (
        <div className="panel-body">
          <p className="note">이 개구부가 더 이상 없습니다.</p>
        </div>
      );
    }
    const a = sketch.nodes.find((n) => n.id === edge.a);
    const b = sketch.nodes.find((n) => n.id === edge.b);
    const L = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    /**
     * 개구부 값 고치기. 벽 밖으로 나가거나 단부 여유를 깨는 값은
     * 조용히 무시하지 않고 가능한 범위로 자른 뒤 왜 잘렸는지 말한다.
     */
    const setO = (q: Partial<Opening>): void => {
      const clear = OPENING.endClearance.value;
      const next = { ...o, ...q };
      const maxW = Math.max(300, L - 2 * clear);
      let msg: string | null = null;
      if (next.width > maxW) {
        msg = `벽 길이 ${Math.round(L)}mm 에서 단부 여유 ${clear}mm 를 빼면 폭은 최대 ${Math.round(maxW)}mm 입니다`;
        next.width = maxW;
      }
      if (next.width < 300) {
        msg = '개구부 폭은 300mm 보다 작게 할 수 없습니다';
        next.width = 300;
      }
      const maxOff = Math.max(clear, L - next.width - clear);
      if (next.offset < clear) {
        msg = `벽 시작점에서 ${clear}mm 안쪽에는 놓을 수 없습니다`;
        next.offset = clear;
      } else if (next.offset > maxOff) {
        msg = `이 폭이면 위치는 최대 ${Math.round(maxOff)}mm 입니다`;
        next.offset = maxOff;
      }
      setOpeningNote(msg);
      setSketch(
        updateEdge(sketch, edge.id, {
          openings: edge.openings.map((x) => (x.id === o.id ? next : x)),
        }),
        '개구부 속성',
      );
    };
    const fixtures = design.framing.fixtures.filter((f) => f.openingId.startsWith(o.id));

    return (
      <div className="panel-body">
        <section>
          <h3>{OPENING_LABEL[o.kind]} · {o.id}</h3>
          {openingNote && <p className="note warn-note">{openingNote}</p>}
          <Field label="종류">
            <Select
              value={o.kind}
              options={[
                { value: 'DOOR' as const, label: '문' },
                { value: 'WINDOW' as const, label: '창' },
                { value: 'CASED' as const, label: '개구부 (문짝 없음)' },
              ]}
              onChange={(v) =>
                setO(
                  v === 'DOOR'
                    ? { kind: v, sillHeight: 0, height: 2100 }
                    : { kind: v, sillHeight: 900, height: 1200 },
                )
              }
            />
          </Field>
          <Field label="폭">
            <Num value={o.width} step={50} onChange={(v) => setO({ width: v })} suffix="mm" />
          </Field>
          <Field label="높이">
            <Num value={o.height} step={50} onChange={(v) => setO({ height: v })} suffix="mm" />
          </Field>
          {o.kind === 'WINDOW' && (
            <Field label="창대 높이">
              <Num value={o.sillHeight} step={50} onChange={(v) => setO({ sillHeight: v })} suffix="mm" />
            </Field>
          )}
          {o.kind === 'DOOR' && (
            <>
              <Field label="경첩" hint="놓을 때 커서 쪽으로 정해집니다">
                <Select
                  value={o.hinge ?? 'START'}
                  options={[
                    { value: 'START' as Hinge, label: '시작점 쪽' },
                    { value: 'END' as Hinge, label: '끝점 쪽' },
                  ]}
                  onChange={(v) => setO({ hinge: v })}
                />
              </Field>
              <Field label="열리는 쪽">
                <Select
                  value={o.swing ?? 'POS'}
                  options={[
                    { value: 'POS' as Swing, label: '한쪽 (법선 +)' },
                    { value: 'NEG' as Swing, label: '반대쪽 (법선 −)' },
                  ]}
                  onChange={(v) => setO({ swing: v })}
                />
              </Field>
              <div className="canvas-tools">
                <button
                  type="button"
                  onClick={() => setO({ hinge: (o.hinge ?? 'START') === 'START' ? 'END' : 'START' })}
                >
                  경첩 뒤집기
                </button>
                <button
                  type="button"
                  onClick={() => setO({ swing: (o.swing ?? 'POS') === 'POS' ? 'NEG' : 'POS' })}
                >
                  열림 뒤집기
                </button>
              </div>
            </>
          )}
          <Field label="벽 시작점에서" hint={`벽 길이 ${Math.round(L)}mm`}>
            <Num
              value={o.offset}
              step={50}
              onChange={(v) => setO({ offset: Math.min(Math.max(0, v), Math.max(0, L - o.width)) })}
              suffix="mm"
            />
          </Field>
          <button
            type="button"
            onClick={() => {
              setSketch(
                updateEdge(sketch, edge.id, {
                  openings: edge.openings.filter((x) => x.id !== o.id),
                }),
                '개구부 삭제',
              );
              select(null);
            }}
          >
            이 개구부 삭제
          </button>
        </section>

        <section>
          <h3>달리는 것 ({fixtures.length})</h3>
          <table className="tbl">
            <tbody>
              {[...new Set(fixtures.map((f) => f.kind))].map((kind) => (
                <tr key={kind}>
                  <td>{FIXTURE_LABEL[kind]}</td>
                  <td style={{ textAlign: 'right' }}>
                    {fixtures.filter((f) => f.kind === kind).length}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            개구부를 놓으면 골조에 헤더·킹스터드·트리머·크리플이 자동으로 들어가고,
            3D 에 문틀과 문짝이 생깁니다.
          </p>
        </section>
      </div>
    );
  }

  if (selection.kind === 'MEMBER') {
    const m = design.framing.members.find((x) => x.id === selection.id);
    if (!m) return <div className="panel-body"><p className="note">부재를 찾을 수 없습니다.</p></div>;
    const sec = SECTIONS[m.section]!;
    return (
      <div className="panel-body">
        <section>
          <h3>부재 · {MEMBER_LABEL[m.kind]}</h3>
          <table className="tbl">
            <tbody>
              <tr><th>단면</th><td>{sec.nominal} ({sec.b}×{sec.d})</td></tr>
              <tr><th>길이</th><td>{Math.round(m.length)} mm</td></tr>
              <tr><th>소속 벽</th><td>{m.wallId ?? '—'}</td></tr>
              {m.note && <tr><th>설계 의도</th><td>{m.note}</td></tr>}
            </tbody>
          </table>
          {m.wallId && (
            <button
              type="button"
              onClick={() => select({ kind: 'WALL', id: m.wallId!.replace(/_\d+F$/, '') })}
            >
              이 부재가 속한 벽 선택
            </button>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="panel-body">
      <p className="note" style={{ color: p.textSecondary }}>
        접합부 {selection.kind === 'JUNCTION' ? selection.id : ''}
      </p>
    </div>
  );
}
