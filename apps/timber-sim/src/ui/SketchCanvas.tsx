import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addEdge,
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
import { autoName, detectRooms, roomAt, type Room } from '../core/sketch/rooms';
import { SECTIONS } from '../core/lumber';
import type { Opening, Pt, WallRole } from '../core/model/types';
import { dist, projectOnSegment } from '../core/model/geometry';
import { useApp } from './store';
import { palette } from './theme';

/** 화면 영역 — 세계좌표 mm, y 는 화면 아래가 + (안쪽 g 가 뒤집음) */
interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Drag =
  | { kind: 'NODE'; id: string }
  | {
      kind: 'WALL';
      id: string;
      start: Pt;
      a0: Pt;
      b0: Pt;
      n: Pt;
      riders: { id: string; p0: Pt }[];
    }
  /** 개구부를 벽 위에서 미끄러뜨린다 */
  | { kind: 'OPENING'; wallId: string; id: string; grab: number }
  | { kind: 'PAN'; sx: number; sy: number; vb: ViewBox }
  | null;

/** 벽 위 개구부 자리 */
interface HostHit {
  wallId: string;
  /** 벽 시작점에서의 거리 */
  station: number;
  a: Pt;
  b: Pt;
  u: Pt;
  n: Pt;
  thickness: number;
  length: number;
}

export function SketchCanvas(): JSX.Element {
  const {
    settings,
    setSketch,
    undoSketch,
    redoSketch,
    canUndo,
    canRedo,
    selection,
    select,
    theme,
    tool,
    sketchGrid,
    doorWidth,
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
  const [drag, setDrag] = useState<Drag>(null);
  const [typed, setTyped] = useState('');
  const [view, setView] = useState<ViewBox | null>(null);

  const ext = useMemo(() => exteriorEdgeIds(sketch), [sketch]);
  const issues = useMemo(() => validateSketch(sketch), [sketch]);
  const segs = useMemo(() => segments(sketch), [sketch]);
  const rooms = useMemo(() => detectRooms(sketch), [sketch]);

  const placing = tool === 'DOOR' || tool === 'WINDOW';
  const newW = tool === 'DOOR' ? doorWidth : windowWidth;

  const thicknessOf = useCallback(
    (edgeId: string): number => {
      const e = sketch.edges.find((x) => x.id === edgeId);
      if (!e) return 140;
      const role: WallRole = e.role ?? (ext.has(edgeId) ? 'EXTERIOR_BEARING' : 'PARTITION');
      return SECTIONS[e.studSection ?? (role === 'EXTERIOR_BEARING' ? '2x6' : '2x4')]!.d;
    },
    [sketch, ext],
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
  const k = vb.w / 1000;
  const fs = (v: number): number => v * k;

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
      nodeTol: Math.max(120, sketchGrid * 0.6),
      edgeTol: Math.max(80, sketchGrid * 0.4),
    }),
    [sketchGrid, pen],
  );

  /** 커서에서 가장 가까운 벽 위 자리를 찾는다 (문·창 배치용) */
  const findHost = useCallback(
    (raw: Pt, width: number): HostHit | null => {
      let best: HostHit | null = null;
      let bestD = Math.max(500, fs(30));
      for (const seg of segs) {
        const pr = projectOnSegment(raw, seg.a, seg.b, 1);
        if (pr.distance > bestD) continue;
        const L = dist(seg.a, seg.b);
        const half = width / 2;
        const margin = 120;
        if (L < width + 2 * margin) continue;
        const station = Math.min(Math.max(pr.t, half + margin), L - half - margin);
        const u = { x: (seg.b.x - seg.a.x) / L, y: (seg.b.y - seg.a.y) / L };
        bestD = pr.distance;
        best = {
          wallId: seg.id,
          station,
          a: seg.a,
          b: seg.b,
          u,
          n: { x: -u.y, y: u.x },
          thickness: thicknessOf(seg.id),
          length: L,
        };
      }
      return best;
    },
    [segs, thicknessOf, fs],
  );

  const addOpening = (host: HostHit): void => {
    const edge = sketch.edges.find((e) => e.id === host.wallId);
    if (!edge) return;
    const isDoor = tool === 'DOOR';
    const width = isDoor ? doorWidth : windowWidth;
    const offset = Math.round((host.station - width / 2) / 10) * 10;
    // 다른 개구부와 겹치면 놓지 않는다
    const clash = edge.openings.some(
      (o) => offset < o.offset + o.width + 100 && o.offset < offset + width + 100,
    );
    if (clash) return;
    const id = `${edge.id}-o${Date.now().toString(36).slice(-4)}`;
    setSketch(
      updateEdge(sketch, edge.id, {
        openings: [
          ...edge.openings,
          {
            id,
            kind: isDoor ? 'DOOR' : 'WINDOW',
            offset,
            width,
            sillHeight: isDoor ? 0 : windowSill,
            height: isDoor ? doorHeight : windowHeight,
          },
        ],
      }),
    );
    select({ kind: 'OPENING', wallId: edge.id, id });
  };

  // ── 키보드 ───────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;

      if (e.key === 'Escape') {
        setPen(null);
        setTyped('');
        select(null);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selection && !pen) {
        e.preventDefault();
        if (selection.kind === 'WALL') setSketch(removeEdge(sketch, selection.id));
        if (selection.kind === 'OPENING') {
          const edge = sketch.edges.find((x) => x.id === selection.wallId);
          if (edge) {
            setSketch(
              updateEdge(sketch, edge.id, {
                openings: edge.openings.filter((o) => o.id !== selection.id),
              }),
            );
          }
        }
        select(null);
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
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    sketch, pen, typed, hover, selection,
    setSketch, select, undoSketch, redoSketch, snapOpts.nodeTol, fitView,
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

    if (placing && !drag) {
      setHostHit(findHost(raw, newW));
      return;
    }

    const sr = snap(sketch, raw, snapOpts);
    setHover(sr);

    if (!drag) return;
    if (drag.kind === 'NODE') {
      setSketch(moveNode(sketch, drag.id, sr.point));
      return;
    }
    if (drag.kind === 'OPENING') {
      const edge = sketch.edges.find((x) => x.id === drag.wallId);
      const seg = segs.find((x) => x.id === drag.wallId);
      if (!edge || !seg) return;
      const pr = projectOnSegment(raw, seg.a, seg.b, 1);
      const o = edge.openings.find((x) => x.id === drag.id);
      if (!o) return;
      const L = dist(seg.a, seg.b);
      const next = Math.round((pr.t - drag.grab) / 10) * 10;
      const offset = Math.min(Math.max(next, 100), L - o.width - 100);
      setSketch(
        updateEdge(sketch, edge.id, {
          openings: edge.openings.map((x) => (x.id === o.id ? { ...x, offset } : x)),
        }),
      );
      return;
    }
    if (drag.kind === 'WALL') {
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
    if (e.button === 1) {
      const v = toView(e);
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      setDrag({ kind: 'PAN', sx: v.x, sy: v.y, vb });
      return;
    }
    if (e.button !== 0) return;
    const raw = toWorld(e);

    if (tool === 'WALL') {
      const sr = snap(sketch, raw, snapOpts);
      if (!pen) setPen(sr.point);
      else if (dist(pen, sr.point) > 1) {
        setSketch(addEdge(sketch, pen, sr.point, snapOpts.nodeTol));
        setPen(sr.kind === 'NODE' ? null : sr.point);
      }
      setTyped('');
      return;
    }

    if (placing) {
      const host = findHost(raw, newW);
      if (host) addOpening(host);
      return;
    }

    if (tool === 'SPACE' || tool === 'SELECT') {
      const r = roomAt(rooms, raw);
      if (r) {
        select({ kind: 'SPACE', id: r.id });
        return;
      }
    }

    // 빈 곳 → 화면 이동
    const v = toView(e);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDrag({ kind: 'PAN', sx: v.x, sy: v.y, vb });
    if (tool === 'SELECT') select(null);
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
    if (tool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setDrag({ kind: 'NODE', id });
  };

  const onWallDown = (e: React.PointerEvent, id: string): void => {
    if (tool === 'ERASE') {
      e.stopPropagation();
      setSketch(removeEdge(sketch, id));
      select(null);
      return;
    }
    if (tool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    select({ kind: 'WALL', id });
    const edge = sketch.edges.find((x) => x.id === id);
    const a = edge ? nodePt(sketch, edge.a) : null;
    const b = edge ? nodePt(sketch, edge.b) : null;
    if (!a || !b || !edge) return;
    const L = dist(a, b);
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const own = new Set([edge.a, edge.b]);
    const riders = sketch.nodes
      .filter((n) => {
        if (own.has(n.id)) return false;
        const pr = projectOnSegment({ x: n.x, y: n.y }, a, b, 1);
        return pr.distance <= 2 && pr.interior;
      })
      .map((n) => ({ id: n.id, p0: { x: n.x, y: n.y } }));
    setDrag({ kind: 'WALL', id, start: toWorld(e), a0: a, b0: b, n: { x: -u.y, y: u.x }, riders });
  };

  const onOpeningDown = (e: React.PointerEvent, wallId: string, o: Opening): void => {
    if (tool === 'ERASE') {
      e.stopPropagation();
      const edge = sketch.edges.find((x) => x.id === wallId);
      if (edge) {
        setSketch(
          updateEdge(sketch, edge.id, {
            openings: edge.openings.filter((x) => x.id !== o.id),
          }),
        );
      }
      select(null);
      return;
    }
    if (tool !== 'SELECT' || e.button !== 0) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    select({ kind: 'OPENING', wallId, id: o.id });
    const seg = segs.find((x) => x.id === wallId);
    if (!seg) return;
    const pr = projectOnSegment(toWorld(e), seg.a, seg.b, 1);
    setDrag({ kind: 'OPENING', wallId, id: o.id, grab: pr.t - o.offset });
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

  const preview = pen && hover ? { a: pen, b: hover.point } : null;
  const errorEdges = new Set(issues.filter((i) => i.severity === 'error').flatMap((i) => i.edgeIds));
  const warnEdges = new Set(issues.filter((i) => i.severity === 'warning').flatMap((i) => i.edgeIds));

  const selWall = selection?.kind === 'WALL' ? selection.id : null;
  const selOpening = selection?.kind === 'OPENING' ? selection.id : null;
  const selSpace = selection?.kind === 'SPACE' ? selection.id : null;

  return (
    <div className="plan">
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        className="plan-svg"
        style={{
          cursor:
            drag?.kind === 'PAN'
              ? 'grabbing'
              : tool === 'WALL' || placing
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
            const active = selWall === seg.id;
            const hot = hoverId === seg.id;
            const color = errorEdges.has(seg.id)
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
            const lx = (seg.a.x + seg.b.x) / 2 + n.x * (th / 2 + fs(11));
            const ly = (seg.a.y + seg.b.y) / 2 + n.y * (th / 2 + fs(11));
            return (
              <g key={seg.id}>
                {(active || hot) && (
                  <line
                    x1={seg.a.x} y1={seg.a.y} x2={seg.b.x} y2={seg.b.y}
                    stroke={active ? p.selection : p.textSecondary}
                    strokeWidth={th + fs(8)}
                    opacity={active ? 0.32 : 0.16}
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
                  onPointerEnter={() => setHoverId(seg.id)}
                  onPointerLeave={() => setHoverId(null)}
                />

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
                      {o.kind === 'DOOR' ? (
                        <>
                          {/* 문짝 + 열림 궤적 */}
                          <line
                            x1={oa.x} y1={oa.y}
                            x2={oa.x + n.x * o.width} y2={oa.y + n.y * o.width}
                            stroke={oc} strokeWidth={fs(2.2)}
                          />
                          <path
                            d={`M ${oa.x + n.x * o.width} ${oa.y + n.y * o.width} A ${o.width} ${o.width} 0 0 ${
                              n.x * u.y - n.y * u.x > 0 ? 1 : 0
                            } ${ob.x} ${ob.y}`}
                            fill="none" stroke={oc} strokeWidth={fs(1.2)} strokeDasharray={`${fs(5)} ${fs(4)}`}
                          />
                        </>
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
                        <text
                          x={(oa.x + ob.x) / 2 - n.x * (th + fs(10))}
                          y={(oa.y + ob.y) / 2 - n.y * (th + fs(10))}
                          fontSize={fs(11)} fill={p.selection} fontWeight={700} textAnchor="middle"
                          transform={`scale(1,-1) translate(0,${-2 * ((oa.y + ob.y) / 2 - n.y * (th + fs(10)))})`}
                          style={{ pointerEvents: 'none' }}
                        >
                          {o.kind === 'DOOR' ? '문' : '창'} {o.width}
                        </text>
                      )}
                    </g>
                  );
                })}

                <text
                  x={lx} y={ly} fontSize={fs(13)}
                  fill={active ? p.selection : p.textPrimary}
                  fontWeight={active ? 700 : 400}
                  textAnchor="middle" dominantBaseline="middle"
                  transform={`scale(1,-1) translate(0,${-2 * ly})`}
                  style={{ pointerEvents: 'none' }}
                >
                  {Math.round(L)}
                </text>
              </g>
            );
          })}

          {/* 절점 */}
          {tool === 'SELECT' &&
            sketch.nodes.map((n) => (
              <circle
                key={n.id} cx={n.x} cy={n.y} r={fs(5)}
                fill={p.surface} stroke={p.textSecondary} strokeWidth={fs(1.3)}
                style={{ cursor: 'grab' }}
                onPointerDown={(e) => startNodeDrag(e, n.id)}
              />
            ))}

          {/* 문·창 배치 미리보기 */}
          {placing && hostHit && (
            <g style={{ pointerEvents: 'none' }}>
              {(() => {
                const h = hostHit;
                const a = { x: h.a.x + h.u.x * (h.station - newW / 2), y: h.a.y + h.u.y * (h.station - newW / 2) };
                const b = { x: h.a.x + h.u.x * (h.station + newW / 2), y: h.a.y + h.u.y * (h.station + newW / 2) };
                return (
                  <>
                    <line x1={h.a.x} y1={h.a.y} x2={h.b.x} y2={h.b.y} stroke={p.selection} strokeWidth={h.thickness + fs(6)} opacity={0.18} />
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={p.selection} strokeWidth={h.thickness} opacity={0.55} />
                    <text
                      x={(a.x + b.x) / 2 + h.n.x * (h.thickness + fs(12))}
                      y={(a.y + b.y) / 2 + h.n.y * (h.thickness + fs(12))}
                      fontSize={fs(12)} fill={p.selection} fontWeight={700} textAnchor="middle"
                      transform={`scale(1,-1) translate(0,${-2 * ((a.y + b.y) / 2 + h.n.y * (h.thickness + fs(12)))})`}
                    >
                      {tool === 'DOOR' ? '문' : '창'} {newW}
                    </text>
                  </>
                );
              })()}
            </g>
          )}

          {/* 벽 그리는 중 */}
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

          {tool === 'WALL' && hover && (
            <g style={{ pointerEvents: 'none' }}>
              <circle
                cx={hover.point.x} cy={hover.point.y} r={fs(7)} fill="none"
                stroke={hover.kind === 'NODE' ? p.status.good : p.selection} strokeWidth={fs(1.8)}
              />
            </g>
          )}
        </g>
      </svg>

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
          벽 {sketch.edges.length}개{issues.length > 0 ? ` · 확인 ${issues.length}건` : ''}
        </span>
        <button type="button" className="mini" onClick={() => setView(fitView())}>
          화면 맞춤 F
        </button>
        <button type="button" className="mini" onClick={undoSketch} disabled={!canUndo}>
          되돌리기
        </button>
        <button type="button" className="mini" onClick={redoSketch} disabled={!canRedo}>
          다시
        </button>
      </div>
    </div>
  );
}

export type { Room };
