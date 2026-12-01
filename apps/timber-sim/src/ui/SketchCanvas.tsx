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
import { dist, projectOnSegment } from '../core/model/geometry';
import { Field, Num, Select } from './Controls';
import { useApp } from './store';
import { palette } from './theme';

type Tool = 'DRAW' | 'SELECT' | 'ERASE';

const TOOL_LABEL: Record<Tool, string> = {
  DRAW: '선 그리기',
  SELECT: '선택·이동',
  ERASE: '지우기',
};

const GRIDS = [50, 100, 200, 300, 406, 500, 610];

/** 화면 영역 — 세계좌표 mm, y 는 화면 아래쪽이 +(내부 g 가 뒤집음) */
interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Drag =
  | { kind: 'NODE'; id: string }
  /** 벽을 수직방향으로만 밀어 직각을 유지한다 */
  | {
      kind: 'WALL';
      id: string;
      start: Pt;
      a0: Pt;
      b0: Pt;
      n: Pt;
      /** 이 벽 위에 끝점을 얹고 있던 다른 벽의 절점 (T 교차) — 같이 끌고 간다 */
      riders: { id: string; p0: Pt }[];
    }
  | { kind: 'PAN'; sx: number; sy: number; vb: ViewBox }
  | null;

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
  } = useApp();
  const p = palette(theme);
  const gRef = useRef<SVGGElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const sketch = settings.sketch;

  const [pen, setPen] = useState<Pt | null>(null);
  const [hover, setHover] = useState<SnapResult | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const [typed, setTyped] = useState('');
  const [view, setView] = useState<ViewBox | null>(null);

  const ext = useMemo(() => exteriorEdgeIds(sketch), [sketch]);
  const issues = useMemo(() => validateSketch(sketch), [sketch]);
  const segs = useMemo(() => segments(sketch), [sketch]);

  // ── 화면 맞춤 ────────────────────────────────────────────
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

    // 내용이 다 들어오면서 화면 비율과 같은 상자를 만든다 (여백 최소화)
    let w = x1 - x0 + 2 * pad;
    let h = y1 - y0 + 2 * pad;
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;

    return { x: cx - w / 2, y: -(cy + h / 2), w, h };
  }, [sketch]);

  useEffect(() => {
    if (view !== null) return;
    // 첫 렌더에서는 svg 크기를 아직 모르므로 레이아웃 후 한 번 더 맞춘다
    setView(fitView());
    const t = window.setTimeout(() => setView(fitView()), 0);
    return () => window.clearTimeout(t);
  }, [view, fitView]);

  // 창 크기가 바뀌면 비율이 어긋나므로 다시 맞춘다
  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      setView(fitView());
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView]);

  const vb = view ?? fitView();
  const vbStr = `${vb.x} ${vb.y} ${vb.w} ${vb.h}`;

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

  /** 화면 좌표(뒤집기 전) */
  const toView = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = svg.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const q = pt.matrixTransform(m.inverse());
    return { x: q.x, y: q.y };
  }, []);

  // ── 휠 줌 ────────────────────────────────────────────────
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const cur = view ?? fitView();
      const at = toView(e);
      const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      const w = Math.min(400000, Math.max(1200, cur.w * k));
      const h = (w / cur.w) * cur.h;
      // 커서 아래 점이 제자리에 남도록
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
      // 벽 각도는 직각으로 고정한다
      ortho: true,
      nodeTol: Math.max(120, sketchGrid * 0.6),
      edgeTol: Math.max(80, sketchGrid * 0.4),
    }),
    [sketchGrid, pen],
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
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEdgeId && !pen) {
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
      if (pen && e.key === 'Enter') {
        if (typed && hover) {
          const L = Number(typed);
          const d = { x: hover.point.x - pen.x, y: hover.point.y - pen.y };
          const n = Math.hypot(d.x, d.y);
          if (L > 0 && n > 1) {
            const to = { x: pen.x + (d.x / n) * L, y: pen.y + (d.y / n) * L };
            setSketch(addEdge(sketch, pen, to, snapOpts.nodeTol));
            setPen(to);
            setTyped('');
            return;
          }
        }
        setPen(null);
        setTyped('');
        return;
      }
      if (e.key === 'f' || e.key === 'F') setView(fitView());
      if (e.key === '1') setSketchTool('DRAW');
      if (e.key === '2') setSketchTool('SELECT');
      if (e.key === '3') setSketchTool('ERASE');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    sketch, pen, typed, hover, selectedEdgeId,
    setSketch, selectEdge, undoSketch, redoSketch, setSketchTool, snapOpts.nodeTol, fitView,
  ]);

  // ── 포인터 ───────────────────────────────────────────────
  const onMove = (e: React.PointerEvent): void => {
    if (drag?.kind === 'PAN') {
      const v = toView(e);
      setView({
        x: drag.vb.x - (v.x - drag.sx),
        y: drag.vb.y - (v.y - drag.sy),
        w: drag.vb.w,
        h: drag.vb.h,
      });
      return;
    }

    const raw = toWorld(e);
    const sr = snap(sketch, raw, snapOpts);
    setHover(sr);

    if (!drag) return;
    if (drag.kind === 'NODE') {
      setSketch(moveNode(sketch, drag.id, sr.point));
      return;
    }
    if (drag.kind === 'WALL') {
      // 법선 성분만 반영해 벽이 늘 축에 나란하도록 유지한다
      const dx = raw.x - drag.start.x;
      const dy = raw.y - drag.start.y;
      const t = dx * drag.n.x + dy * drag.n.y;
      const g = sketchGrid > 0 ? Math.round(t / sketchGrid) * sketchGrid : t;
      const e2 = sketch.edges.find((x) => x.id === drag.id);
      if (!e2) return;
      let next = moveNode(sketch, e2.a, {
        x: drag.a0.x + drag.n.x * g,
        y: drag.a0.y + drag.n.y * g,
      });
      next = moveNode(next, e2.b, {
        x: drag.b0.x + drag.n.x * g,
        y: drag.b0.y + drag.n.y * g,
      });
      // 이 벽에 닿아 있던 벽들이 떨어지지 않도록 끝점을 같이 민다
      for (const r of drag.riders) {
        next = moveNode(next, r.id, {
          x: r.p0.x + drag.n.x * g,
          y: r.p0.y + drag.n.y * g,
        });
      }
      setSketch(next);
    }
  };

  const onDown = (e: React.PointerEvent): void => {
    // 가운데 버튼, 또는 선택 도구로 빈 곳을 끌면 화면 이동
    if (e.button === 1 || (sketchTool !== 'DRAW' && e.button === 0)) {
      const v = toView(e);
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      setDrag({ kind: 'PAN', sx: v.x, sy: v.y, vb: vb });
      if (sketchTool === 'SELECT') selectEdge(null);
      return;
    }
    if (sketchTool !== 'DRAW' || e.button !== 0) return;

    const sr = snap(sketch, toWorld(e), snapOpts);
    if (!pen) {
      setPen(sr.point);
    } else if (dist(pen, sr.point) > 1) {
      setSketch(addEdge(sketch, pen, sr.point, snapOpts.nodeTol));
      setPen(sr.kind === 'NODE' ? null : sr.point);
    }
    setTyped('');
  };

  const onUp = (): void => {
    if (drag?.kind === 'NODE') {
      const moved = sketch.nodes.find((n) => n.id === drag.id);
      if (moved) {
        const other = sketch.nodes.find(
          (n) => n.id !== moved.id && dist({ x: n.x, y: n.y }, { x: moved.x, y: moved.y }) <= 60,
        );
        if (other) setSketch(mergeNodes(sketch, other.id, moved.id));
      }
    }
    setDrag(null);
  };

  const startNodeDrag = (e: React.PointerEvent, id: string): void => {
    if (sketchTool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setDrag({ kind: 'NODE', id });
  };

  const onEdgeDown = (e: React.PointerEvent, id: string): void => {
    if (sketchTool === 'ERASE') {
      e.stopPropagation();
      setSketch(removeEdge(sketch, id));
      selectEdge(null);
      return;
    }
    if (sketchTool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    selectEdge(id);
    const edge = sketch.edges.find((x) => x.id === id);
    const a = edge ? nodePt(sketch, edge.a) : null;
    const b = edge ? nodePt(sketch, edge.b) : null;
    if (!a || !b) return;
    const L = dist(a, b);
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const own = new Set([edge!.a, edge!.b]);
    const riders = sketch.nodes
      .filter((n) => {
        if (own.has(n.id)) return false;
        const pr = projectOnSegment({ x: n.x, y: n.y }, a, b, 1);
        return pr.distance <= 2 && pr.interior;
      })
      .map((n) => ({ id: n.id, p0: { x: n.x, y: n.y } }));
    setDrag({
      kind: 'WALL',
      id,
      start: toWorld(e),
      a0: a,
      b0: b,
      n: { x: -u.y, y: u.x },
      riders,
    });
  };

  // ── 격자 ─────────────────────────────────────────────────
  const gridStep = useMemo(() => {
    // 화면에서 8px 보다 촘촘해지지 않게 단계를 올린다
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
        <line
          key={`gx${x}`}
          x1={x}
          y1={gy0}
          x2={x}
          y2={yBot}
          stroke={p.border}
          strokeWidth={sw * (major ? 1.6 : 0.8)}
        />,
      );
    }
    for (let y = gy0; y <= yBot; y += gridStep) {
      const major = Math.abs(y % (gridStep * 5)) < 1;
      gridLines.push(
        <line
          key={`gy${y}`}
          x1={x0}
          y1={y}
          x2={x1}
          y2={y}
          stroke={p.border}
          strokeWidth={sw * (major ? 1.6 : 0.8)}
        />,
      );
    }
  }

  const preview = pen && hover ? { a: pen, b: hover.point } : null;
  const previewLen = preview ? dist(preview.a, preview.b) : 0;

  const errorEdges = new Set(
    issues.filter((i) => i.severity === 'error').flatMap((i) => i.edgeIds),
  );
  const warnEdges = new Set(
    issues.filter((i) => i.severity === 'warning').flatMap((i) => i.edgeIds),
  );

  /** 화면 배율에 맞춘 글자·선 크기 */
  const k = vb.w / 1000;
  const fs = (v: number): number => v * k;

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
          <button type="button" onClick={() => setView(fitView())}>
            화면 맞춤 <em className="kbd">F</em>
          </button>
          <label className="check">
            <span>격자</span>
            <select
              value={sketchGrid}
              onChange={(ev) => setSketchGrid(Number(ev.target.value))}
              style={{ maxWidth: 90 }}
            >
              {GRIDS.map((g) => (
                <option key={g} value={g}>
                  {g} mm
                </option>
              ))}
            </select>
          </label>
          <span className="muted">벽 각도는 직각 고정</span>
        </div>
        <span className="muted">
          {sketchTool === 'DRAW'
            ? '클릭으로 점을 찍어 잇습니다 · 숫자 입력 후 Enter 로 길이 지정 · Esc 로 끊기 · 휠 확대, 가운데 버튼 드래그로 이동'
            : sketchTool === 'SELECT'
              ? '벽을 끌면 직각을 유지한 채 수직으로 밀립니다 · 점을 끌면 붙은 벽이 따라옵니다 · 빈 곳을 끌면 화면 이동 · Delete 로 삭제'
              : '벽을 클릭하면 지워집니다'}
        </span>
      </div>

      <svg
        ref={svgRef}
        viewBox={vbStr}
        className="plan-svg"
        style={{
          cursor:
            drag?.kind === 'PAN'
              ? 'grabbing'
              : sketchTool === 'DRAW'
                ? 'crosshair'
                : 'default',
          background: p.surface,
        }}
        onPointerMove={onMove}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerLeave={() => setDrag(null)}
        onDoubleClick={() => setPen(null)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <g ref={gRef} transform="scale(1,-1)">
          <g opacity={0.65}>{gridLines}</g>

          {/* 벽 */}
          {segs.map((seg) => {
            const edge = sketch.edges.find((e) => e.id === seg.id)!;
            const role: WallRole = edge.role ?? (ext.has(seg.id) ? 'EXTERIOR_BEARING' : 'PARTITION');
            const sect = edge.studSection ?? (role === 'EXTERIOR_BEARING' ? '2x6' : '2x4');
            const th = SECTIONS[sect]!.d;
            const active = selectedEdgeId === seg.id;
            const hot = hoverEdge === seg.id;
            const color = errorEdges.has(seg.id)
              ? p.status.critical
              : active
                ? p.selection
                : role === 'EXTERIOR_BEARING'
                  ? p.series[0]
                  : role === 'INTERIOR_BEARING'
                    ? p.series[1]
                    : p.neutral;
            const u = {
              x: (seg.b.x - seg.a.x) / dist(seg.a, seg.b),
              y: (seg.b.y - seg.a.y) / dist(seg.a, seg.b),
            };
            const n = { x: -u.y, y: u.x };
            const lx = (seg.a.x + seg.b.x) / 2 + n.x * (th / 2 + fs(9));
            const ly = (seg.a.y + seg.b.y) / 2 + n.y * (th / 2 + fs(9));
            return (
              <g key={seg.id}>
                {(active || hot) && (
                  <line
                    x1={seg.a.x}
                    y1={seg.a.y}
                    x2={seg.b.x}
                    y2={seg.b.y}
                    stroke={active ? p.selection : p.textSecondary}
                    strokeWidth={th + fs(7)}
                    opacity={active ? 0.3 : 0.18}
                  />
                )}
                <line
                  x1={seg.a.x}
                  y1={seg.a.y}
                  x2={seg.b.x}
                  y2={seg.b.y}
                  stroke={color}
                  strokeWidth={th}
                  strokeLinecap="butt"
                />
                {warnEdges.has(seg.id) && (
                  <line
                    x1={seg.a.x}
                    y1={seg.a.y}
                    x2={seg.b.x}
                    y2={seg.b.y}
                    stroke={p.status.warning}
                    strokeWidth={th * 0.28}
                    strokeDasharray={`${fs(12)} ${fs(8)}`}
                  />
                )}
                {/* 개구부 */}
                {edge.openings.map((o) => {
                  const oa = { x: seg.a.x + u.x * o.offset, y: seg.a.y + u.y * o.offset };
                  const ob = {
                    x: seg.a.x + u.x * (o.offset + o.width),
                    y: seg.a.y + u.y * (o.offset + o.width),
                  };
                  return (
                    <line
                      key={o.id}
                      x1={oa.x}
                      y1={oa.y}
                      x2={ob.x}
                      y2={ob.y}
                      stroke={p.surface}
                      strokeWidth={th * 0.62}
                    />
                  );
                })}
                <line
                  x1={seg.a.x}
                  y1={seg.a.y}
                  x2={seg.b.x}
                  y2={seg.b.y}
                  stroke="transparent"
                  strokeWidth={Math.max(th, fs(14))}
                  style={{ cursor: sketchTool === 'ERASE' ? 'not-allowed' : 'move' }}
                  onPointerDown={(e) => onEdgeDown(e, seg.id)}
                  onPointerEnter={() => setHoverEdge(seg.id)}
                  onPointerLeave={() => setHoverEdge(null)}
                />
                <text
                  x={lx}
                  y={ly}
                  fontSize={fs(14)}
                  fill={active ? p.selection : p.textPrimary}
                  fontWeight={active ? 700 : 400}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  transform={`scale(1,-1) translate(0,${-2 * ly})`}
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
              r={fs(sketchTool === 'SELECT' ? 6 : 4)}
              fill={p.surface}
              stroke={p.textSecondary}
              strokeWidth={fs(1.4)}
              style={{ cursor: sketchTool === 'SELECT' ? 'grab' : 'default' }}
              onPointerDown={(e) => startNodeDrag(e, n.id)}
            />
          ))}

          {/* 미리보기 */}
          {preview && (
            <>
              <line
                x1={preview.a.x}
                y1={preview.a.y}
                x2={preview.b.x}
                y2={preview.b.y}
                stroke={p.selection}
                strokeWidth={fs(3)}
                strokeDasharray={`${fs(14)} ${fs(8)}`}
              />
              <text
                x={(preview.a.x + preview.b.x) / 2}
                y={(preview.a.y + preview.b.y) / 2 + fs(14)}
                fontSize={fs(13)}
                fill={p.selection}
                fontWeight={700}
                textAnchor="middle"
                transform={`scale(1,-1) translate(0,${-(preview.a.y + preview.b.y + fs(28))})`}
                style={{ pointerEvents: 'none' }}
              >
                {typed ? `${typed} ⏎` : `${Math.round(previewLen)}`}
              </text>
            </>
          )}

          {/* 스냅 표시 */}
          {hover && sketchTool === 'DRAW' && (
            <g style={{ pointerEvents: 'none' }}>
              <circle
                cx={hover.point.x}
                cy={hover.point.y}
                r={fs(7)}
                fill="none"
                stroke={hover.kind === 'NODE' ? p.status.good : p.selection}
                strokeWidth={fs(1.8)}
              />
              {(hover.kind === 'NODE' || hover.kind === 'EDGE') && (
                <text
                  x={hover.point.x + fs(11)}
                  y={hover.point.y}
                  fontSize={fs(9)}
                  fill={p.textSecondary}
                  dominantBaseline="middle"
                  transform={`scale(1,-1) translate(0,${-2 * hover.point.y})`}
                >
                  {hover.kind === 'NODE' ? '점' : '선 위'}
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

  const patch = (q: Partial<typeof edge>): void => setSketch(updateEdge(sketch, edge.id, q));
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
            <Num value={o.sillHeight} step={50} onChange={(v) => setOpening(o.id, { sillHeight: v })} suffix="창대" />
          )}
          <button
            type="button"
            onClick={() => patch({ openings: edge.openings.filter((x) => x.id !== o.id) })}
          >
            삭제
          </button>
        </div>
      ))}

      <button type="button" style={{ marginTop: 6 }} onClick={() => setSketch(removeEdge(sketch, edge.id))}>
        이 벽 삭제
      </button>
    </>
  );
}
