import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addEdge,
  autoRole,
  edgeLength,
  exteriorEdgeIds,
  mergeNodes,
  moveNode,
  nodePt,
  removeEdge,
  segments,
  snap,
  updateEdge,
  validateSketch,
  type SnapResult,
} from '../core/sketch/sketch';
import { SECTIONS, type SectionId } from '../core/lumber';
import type { Opening, Pt, WallRole } from '../core/model/types';
import { dist } from '../core/model/geometry';
import { Check, Field, Num, Select } from './Controls';
import { useApp } from './store';
import { palette } from './theme';

type Tool = 'DRAW' | 'SELECT' | 'ERASE';

const TOOL_LABEL: Record<Tool, string> = {
  DRAW: '선 그리기',
  SELECT: '선택·이동',
  ERASE: '지우기',
};

const GRIDS = [50, 100, 200, 300, 406, 500, 610];

interface DragState {
  kind: 'NODE' | 'EDGE';
  id: string;
  /** EDGE 이동용 시작 좌표 */
  start?: Pt;
  origin?: { a: Pt; b: Pt };
}

export function SketchCanvas(): JSX.Element {
  const {
    settings,
    setSketch,
    undoSketch,
    redoSketch,
    canUndo,
    canRedo,
    selectedEdgeId,
    selectEdge,
    theme,
    sketchTool,
    setSketchTool,
    sketchGrid,
    setSketchGrid,
    sketchOrtho,
    setSketchOrtho,
  } = useApp();
  const p = palette(theme);
  const gRef = useRef<SVGGElement>(null);
  const sketch = settings.sketch;

  /** 그리는 중인 폴리라인의 마지막 점 */
  const [pen, setPen] = useState<Pt | null>(null);
  const [hover, setHover] = useState<SnapResult | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [frozenVb, setFrozenVb] = useState<string | null>(null);
  const [typed, setTyped] = useState('');

  const ext = useMemo(() => exteriorEdgeIds(sketch), [sketch]);
  const issues = useMemo(() => validateSketch(sketch), [sketch]);

  // ── 화면 범위 ────────────────────────────────────────────
  const bounds = useMemo(() => {
    const ns = sketch.nodes;
    if (ns.length === 0) return { x0: -2000, y0: -2000, x1: 12000, y1: 10000 };
    return {
      x0: Math.min(...ns.map((n) => n.x)),
      y0: Math.min(...ns.map((n) => n.y)),
      x1: Math.max(...ns.map((n) => n.x)),
      y1: Math.max(...ns.map((n) => n.y)),
    };
  }, [sketch]);

  const pad = 2500;
  const vbW = Math.max(12000, bounds.x1 - bounds.x0 + 2 * pad);
  const vbH = Math.max(10000, bounds.y1 - bounds.y0 + 2 * pad);
  const autoVb = `${bounds.x0 - pad} ${-(bounds.y1 + pad)} ${vbW} ${vbH}`;
  const vb = frozenVb ?? autoVb;

  const toWorld = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const g = gRef.current;
    const svg = g?.ownerSVGElement;
    if (!g || !svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = g.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const q = pt.matrixTransform(m.inverse());
    return { x: q.x, y: q.y };
  }, []);

  const snapOpts = useMemo(
    () => ({
      grid: sketchGrid,
      from: pen,
      ortho: sketchOrtho,
      nodeTol: Math.max(120, sketchGrid * 0.6),
      edgeTol: Math.max(80, sketchGrid * 0.4),
    }),
    [sketchGrid, pen, sketchOrtho],
  );

  // ── 키보드 ───────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;

      if (e.key === 'Escape') {
        setPen(null);
        setTyped('');
        selectEdge(null);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEdgeId) {
        e.preventDefault();
        setSketch(removeEdge(sketch, selectedEdgeId));
        selectEdge(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redoSketch();
        else undoSketch();
        return;
      }
      if (pen && /^[0-9]$/.test(e.key)) {
        setTyped((v) => (v + e.key).slice(0, 6));
        return;
      }
      if (pen && e.key === 'Backspace') {
        setTyped((v) => v.slice(0, -1));
        return;
      }
      if (pen && e.key === 'Enter' && typed && hover) {
        // 입력한 길이만큼 현재 방향으로 선을 놓는다
        const L = Number(typed);
        const d = { x: hover.point.x - pen.x, y: hover.point.y - pen.y };
        const n = Math.hypot(d.x, d.y);
        if (L > 0 && n > 1) {
          const to = { x: pen.x + (d.x / n) * L, y: pen.y + (d.y / n) * L };
          setSketch(addEdge(sketch, pen, to, snapOpts.nodeTol));
          setPen(to);
        }
        setTyped('');
        return;
      }
      if (e.key === 'Enter' && pen) {
        setPen(null);
        setTyped('');
      }
      if (e.key.toLowerCase() === 'o') setSketchOrtho(!sketchOrtho);
      if (e.key === '1') setSketchTool('DRAW');
      if (e.key === '2') setSketchTool('SELECT');
      if (e.key === '3') setSketchTool('ERASE');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    sketch, pen, typed, hover, selectedEdgeId, sketchOrtho,
    setSketch, selectEdge, undoSketch, redoSketch, setSketchOrtho, setSketchTool, snapOpts.nodeTol,
  ]);

  // ── 포인터 ───────────────────────────────────────────────
  const onMove = (e: React.PointerEvent): void => {
    const raw = toWorld(e);
    const sr = snap(sketch, raw, snapOpts);
    setHover(sr);

    if (!drag) return;
    if (drag.kind === 'NODE') {
      setSketch(moveNode(sketch, drag.id, sr.point));
      return;
    }
    if (drag.kind === 'EDGE' && drag.start && drag.origin) {
      const dx = sr.point.x - drag.start.x;
      const dy = sr.point.y - drag.start.y;
      const e2 = sketch.edges.find((x) => x.id === drag.id);
      if (!e2) return;
      let next = moveNode(sketch, e2.a, {
        x: drag.origin.a.x + dx,
        y: drag.origin.a.y + dy,
      });
      next = moveNode(next, e2.b, {
        x: drag.origin.b.x + dx,
        y: drag.origin.b.y + dy,
      });
      setSketch(next);
    }
  };

  const onDown = (e: React.PointerEvent): void => {
    const raw = toWorld(e);
    const sr = snap(sketch, raw, snapOpts);

    if (sketchTool === 'DRAW') {
      setFrozenVb(autoVb);
      if (!pen) {
        setPen(sr.point);
      } else {
        if (dist(pen, sr.point) > 1) {
          setSketch(addEdge(sketch, pen, sr.point, snapOpts.nodeTol));
          // 기존 절점에 닿으면 고리가 닫힌 것으로 보고 펜을 든다
          if (sr.kind === 'NODE') setPen(null);
          else setPen(sr.point);
        }
      }
      setTyped('');
    }
  };

  const onUp = (): void => {
    if (drag?.kind === 'NODE') {
      // 다른 절점 위에 놓았으면 합친다
      const moved = sketch.nodes.find((n) => n.id === drag.id);
      if (moved) {
        const other = sketch.nodes.find(
          (n) => n.id !== moved.id && dist({ x: n.x, y: n.y }, { x: moved.x, y: moved.y }) <= 60,
        );
        if (other) setSketch(mergeNodes(sketch, other.id, moved.id));
      }
    }
    setDrag(null);
    setFrozenVb(null);
  };

  const startNodeDrag = (e: React.PointerEvent, id: string): void => {
    if (sketchTool !== 'SELECT') return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setFrozenVb(autoVb);
    setDrag({ kind: 'NODE', id });
  };

  const onEdgeDown = (e: React.PointerEvent, id: string): void => {
    if (sketchTool === 'ERASE') {
      e.stopPropagation();
      setSketch(removeEdge(sketch, id));
      selectEdge(null);
      return;
    }
    if (sketchTool !== 'SELECT') return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    selectEdge(id);
    const edge = sketch.edges.find((x) => x.id === id);
    const a = edge ? nodePt(sketch, edge.a) : null;
    const b = edge ? nodePt(sketch, edge.b) : null;
    if (!a || !b) return;
    setFrozenVb(autoVb);
    setDrag({ kind: 'EDGE', id, start: toWorld(e), origin: { a, b } });
  };

  // ── 그리기 ───────────────────────────────────────────────
  const segs = segments(sketch);
  const gridStep = sketchGrid >= 300 ? sketchGrid : sketchGrid * 4;
  const gridLines: JSX.Element[] = [];
  {
    const gx0 = Math.floor((bounds.x0 - pad) / gridStep) * gridStep;
    const gx1 = bounds.x1 + pad;
    const gy0 = Math.floor((bounds.y0 - pad) / gridStep) * gridStep;
    const gy1 = bounds.y1 + pad;
    for (let x = gx0; x <= gx1; x += gridStep) {
      gridLines.push(
        <line key={`gx${x}`} x1={x} y1={gy0} x2={x} y2={gy1} stroke={p.border} strokeWidth={8} />,
      );
    }
    for (let y = gy0; y <= gy1; y += gridStep) {
      gridLines.push(
        <line key={`gy${y}`} x1={gx0} y1={y} x2={gx1} y2={y} stroke={p.border} strokeWidth={8} />,
      );
    }
  }

  const preview = pen && hover ? { a: pen, b: hover.point } : null;
  const previewLen = preview ? dist(preview.a, preview.b) : 0;
  const previewAng = preview
    ? ((Math.atan2(preview.b.y - preview.a.y, preview.b.x - preview.a.x) * 180) / Math.PI + 360) % 360
    : 0;

  const errorEdges = new Set(
    issues.filter((i) => i.severity === 'error').flatMap((i) => i.edgeIds),
  );
  const warnEdges = new Set(
    issues.filter((i) => i.severity === 'warning').flatMap((i) => i.edgeIds),
  );

  return (
    <div className="plan">
      <div className="plan-head">
        <div className="canvas-tools">
          <strong>평면 스케치</strong>
          <div className="seg">
            {(['DRAW', 'SELECT', 'ERASE'] as Tool[]).map((t, i) => (
              <button
                key={t}
                type="button"
                className={sketchTool === t ? 'on' : ''}
                onClick={() => {
                  setSketchTool(t);
                  setPen(null);
                }}
              >
                {TOOL_LABEL[t]} <em className="kbd">{i + 1}</em>
              </button>
            ))}
          </div>
          <button type="button" onClick={undoSketch} disabled={!canUndo}>
            되돌리기
          </button>
          <button type="button" onClick={redoSketch} disabled={!canRedo}>
            다시
          </button>
          <Check checked={sketchOrtho} onChange={setSketchOrtho} label="직각 고정 (O)" />
          <label className="check">
            <span>격자</span>
            <select
              value={sketchGrid}
              onChange={(e) => setSketchGrid(Number(e.target.value))}
              style={{ maxWidth: 90 }}
            >
              {GRIDS.map((g) => (
                <option key={g} value={g}>
                  {g} mm
                </option>
              ))}
            </select>
          </label>
        </div>
        <span className="muted">
          {sketchTool === 'DRAW'
            ? '클릭으로 점을 찍어 선을 잇습니다 · 숫자를 입력하고 Enter 로 길이 지정 · Esc 로 끊기 · 기존 점에 닿으면 자동으로 닫힘'
            : sketchTool === 'SELECT'
              ? '벽을 클릭해 고르고 끌어 옮깁니다 · 점을 끌면 붙은 벽이 따라옵니다 · Delete 로 삭제'
              : '벽을 클릭하면 지워집니다'}
        </span>
      </div>

      <svg
        viewBox={vb}
        className="plan-svg"
        style={{ cursor: sketchTool === 'DRAW' ? 'crosshair' : 'default' }}
        onPointerMove={onMove}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerLeave={() => {
          setDrag(null);
          setFrozenVb(null);
        }}
        onDoubleClick={() => setPen(null)}
      >
        <g ref={gRef} transform="scale(1,-1)">
          <g opacity={0.5}>{gridLines}</g>

          {/* 벽 */}
          {segs.map((seg) => {
            const edge = sketch.edges.find((e) => e.id === seg.id)!;
            const role: WallRole = edge.role ?? (ext.has(seg.id) ? 'EXTERIOR_BEARING' : 'PARTITION');
            const th = SECTIONS[edge.studSection ?? (role === 'EXTERIOR_BEARING' ? '2x6' : '2x4')]!.d;
            const active = selectedEdgeId === seg.id;
            const color = errorEdges.has(seg.id)
              ? p.status.critical
              : active
                ? p.selection
                : role === 'EXTERIOR_BEARING'
                  ? p.series[0]
                  : role === 'INTERIOR_BEARING'
                    ? p.series[1]
                    : p.neutral;
            return (
              <g key={seg.id}>
                <line
                  x1={seg.a.x}
                  y1={seg.a.y}
                  x2={seg.b.x}
                  y2={seg.b.y}
                  stroke={color}
                  strokeWidth={th}
                  strokeLinecap="butt"
                  opacity={active ? 0.95 : 0.75}
                />
                {warnEdges.has(seg.id) && (
                  <line
                    x1={seg.a.x}
                    y1={seg.a.y}
                    x2={seg.b.x}
                    y2={seg.b.y}
                    stroke={p.status.warning}
                    strokeWidth={th * 0.3}
                    strokeDasharray="300 200"
                  />
                )}
                {/* 클릭 판정용 굵은 투명선 */}
                <line
                  x1={seg.a.x}
                  y1={seg.a.y}
                  x2={seg.b.x}
                  y2={seg.b.y}
                  stroke="transparent"
                  strokeWidth={Math.max(th, 260)}
                  style={{ cursor: sketchTool === 'ERASE' ? 'not-allowed' : 'move' }}
                  onPointerDown={(e) => onEdgeDown(e, seg.id)}
                />
                {/* 길이 */}
                <text
                  x={(seg.a.x + seg.b.x) / 2}
                  y={(seg.a.y + seg.b.y) / 2}
                  fontSize={230}
                  fill={p.textPrimary}
                  textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-(seg.a.y + seg.b.y)})`}
                  style={{ pointerEvents: 'none' }}
                >
                  {Math.round(dist(seg.a, seg.b))}
                </text>
              </g>
            );
          })}

          {/* 절점 */}
          {sketch.nodes.map((n) => (
            <circle
              key={n.id}
              cx={n.x}
              cy={n.y}
              r={sketchTool === 'SELECT' ? 130 : 90}
              fill={p.surface}
              stroke={p.textSecondary}
              strokeWidth={30}
              style={{ cursor: sketchTool === 'SELECT' ? 'grab' : 'default' }}
              onPointerDown={(e) => startNodeDrag(e, n.id)}
            />
          ))}

          {/* 그리는 중 미리보기 */}
          {preview && (
            <>
              <line
                x1={preview.a.x}
                y1={preview.a.y}
                x2={preview.b.x}
                y2={preview.b.y}
                stroke={p.selection}
                strokeWidth={60}
                strokeDasharray="300 180"
              />
              <text
                x={(preview.a.x + preview.b.x) / 2}
                y={(preview.a.y + preview.b.y) / 2 + 300}
                fontSize={280}
                fill={p.selection}
                fontWeight={700}
                textAnchor="middle"
                transform={`scale(1,-1) translate(0,${-(preview.a.y + preview.b.y + 600)})`}
                style={{ pointerEvents: 'none' }}
              >
                {typed ? `${typed} ⏎` : `${Math.round(previewLen)} · ${previewAng.toFixed(0)}°`}
              </text>
            </>
          )}

          {/* 스냅 표시 */}
          {hover && (
            <g style={{ pointerEvents: 'none' }}>
              <circle
                cx={hover.point.x}
                cy={hover.point.y}
                r={160}
                fill="none"
                stroke={hover.kind === 'NODE' ? p.status.good : p.selection}
                strokeWidth={40}
              />
              {hover.kind !== 'GRID' && hover.kind !== 'FREE' && (
                <text
                  x={hover.point.x + 260}
                  y={hover.point.y}
                  fontSize={200}
                  fill={p.textSecondary}
                  transform={`scale(1,-1) translate(0,${-2 * hover.point.y})`}
                >
                  {hover.kind === 'NODE' ? '점' : hover.kind === 'EDGE' ? '선 위' : '직각'}
                </text>
              )}
            </g>
          )}
        </g>
      </svg>

      <div className="legend">
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[0] }} /> 외벽 (자동)
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[1] }} /> 내부 내력벽
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.neutral }} /> 칸막이
        </span>
        <span className="legend-item muted">
          벽 {sketch.edges.length}개 · 점 {sketch.nodes.length}개
          {issues.length > 0 ? ` · 확인 ${issues.length}건` : ''}
        </span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// 선택한 벽 편집
// ─────────────────────────────────────────────────────────────

const WALL_SECTIONS: SectionId[] = ['2x4', '2x6', '2x8'];

export function SketchInspector(): JSX.Element {
  const { settings, setSketch, selectedEdgeId, theme } = useApp();
  const p = palette(theme);
  const sketch = settings.sketch;
  const edge = sketch.edges.find((e) => e.id === selectedEdgeId);

  const issues = useMemo(() => validateSketch(sketch), [sketch]);

  if (!edge) {
    return (
      <>
        <p className="note">
          캔버스에서 <strong>선택·이동</strong> 도구로 벽을 클릭하면 역할·단면·개구부를
          편집할 수 있습니다.
        </p>
        {issues.map((i, k) => (
          <p
            key={k}
            className="note"
            style={{ color: i.severity === 'error' ? p.status.critical : p.status.warning }}
          >
            {i.severity === 'error' ? '✕' : '!'} {i.message}
          </p>
        ))}
      </>
    );
  }

  const L = edgeLength(sketch, edge);
  const auto = autoRole(sketch, edge);
  const role = edge.role ?? auto;

  const patch = (q: Partial<typeof edge>): void =>
    setSketch(updateEdge(sketch, edge.id, q));

  const setOpening = (id: string, q: Partial<Opening>): void =>
    patch({ openings: edge.openings.map((o) => (o.id === id ? { ...o, ...q } : o)) });

  const addOpening = (kind: 'DOOR' | 'WINDOW'): void => {
    const width = kind === 'DOOR' ? 900 : 1500;
    const used = edge.openings.reduce((m, o) => Math.max(m, o.offset + o.width), 0);
    const offset = Math.max(300, Math.min(used + 300, L - width - 300));
    if (offset + width > L - 100) return;
    patch({
      openings: [
        ...edge.openings,
        {
          id: `${edge.id}-o${edge.openings.length + 1}`,
          kind,
          offset,
          width,
          sillHeight: kind === 'DOOR' ? 0 : 900,
          height: kind === 'DOOR' ? 2100 : 1200,
        },
      ],
    });
  };

  return (
    <>
      <Field label="벽" hint={`길이 ${Math.round(L)}mm`}>
        <span className="num">
          <em>{edge.id}</em>
        </span>
      </Field>

      <Field label="역할" hint={`자동 판정: ${auto === 'EXTERIOR_BEARING' ? '외벽' : '내부'}`}>
        <Select
          value={role}
          options={[
            { value: 'EXTERIOR_BEARING' as WallRole, label: '외벽 내력벽 (전단벽)' },
            { value: 'INTERIOR_BEARING' as WallRole, label: '내부 내력벽' },
            { value: 'PARTITION' as WallRole, label: '칸막이벽 (비내력)' },
          ]}
          onChange={(v) => patch({ role: v })}
        />
      </Field>

      <Field label="스터드 단면">
        <Select
          value={edge.studSection ?? (role === 'EXTERIOR_BEARING' ? '2x6' : '2x4')}
          options={WALL_SECTIONS.map((id) => ({
            value: id,
            label: `${SECTIONS[id]!.nominal} (${SECTIONS[id]!.b}×${SECTIONS[id]!.d})`,
          }))}
          onChange={(v) => patch({ studSection: v })}
        />
      </Field>

      <h4 className="sub">개구부 ({edge.openings.length})</h4>
      <div className="canvas-tools">
        <button type="button" onClick={() => addOpening('DOOR')}>
          + 문
        </button>
        <button type="button" onClick={() => addOpening('WINDOW')}>
          + 창
        </button>
      </div>
      {edge.openings.map((o) => (
        <div key={o.id} className="opening-row">
          <strong>{o.kind === 'DOOR' ? '문' : '창'}</strong>
          <Num value={o.offset} step={100} onChange={(v) => setOpening(o.id, { offset: v })} suffix="위치" />
          <Num value={o.width} step={100} onChange={(v) => setOpening(o.id, { width: v })} suffix="폭" />
          <Num value={o.height} step={100} onChange={(v) => setOpening(o.id, { height: v })} suffix="높이" />
          {o.kind === 'WINDOW' && (
            <Num
              value={o.sillHeight}
              step={50}
              onChange={(v) => setOpening(o.id, { sillHeight: v })}
              suffix="창대"
            />
          )}
          <button
            type="button"
            onClick={() => patch({ openings: edge.openings.filter((x) => x.id !== o.id) })}
          >
            삭제
          </button>
        </div>
      ))}

      <button
        type="button"
        style={{ marginTop: 6 }}
        onClick={() => setSketch(removeEdge(sketch, edge.id))}
      >
        이 벽 삭제
      </button>
    </>
  );
}
