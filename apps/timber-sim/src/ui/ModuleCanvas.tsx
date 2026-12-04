import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AXIS_LABEL,
  footprint,
  makeModule,
  overlaps,
  presetOf,
  snapLength,
  widthPresets,
  type ModuleAxis,
  type ModuleBox,
  type ModuleFraming,
} from '../core/modular/module';
import type { RoofKind } from '../core/model/types';
import type { SectionId } from '../core/lumber';
import { MODULAR } from '../core/kds/code-data';
import { SECTIONS } from '../core/lumber';
import { Field, Num, Select } from './Controls';
import { useApp } from './store';
import { palette } from './theme';

const GRID = 100; // mm
const EDGE_SNAP = 450; // mm

type DragState =
  | { mode: 'MOVE'; id: string; dx: number; dy: number }
  | { mode: 'LENGTH'; id: string; startLength: number; startCoord: number }
  | null;

/**
 * 가장 가까운 정렬 후보로 스냅.
 *
 * `snap` 이 꺼지면 **가장자리 스냅까지** 꺼진다. 예전에는 격자만 꺼지고
 * 450mm 가장자리 스냅이 늘 켜져 있어서, 모듈 사이에 시공 여유(300mm 틈)를
 * 두려 해도 0 으로 되돌아갔다 — 모듈러에서 흔한 요구인데 길이 없었다.
 */
interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function snapCoord(
  raw: number,
  size: number,
  others: { lo: number; hi: number }[],
  useGrid: boolean,
): number {
  if (!useGrid) return Math.round(raw);
  let best = raw;
  let bestDelta = Infinity;
  const consider = (v: number): void => {
    const d = Math.abs(v - raw);
    if (d < bestDelta && d <= EDGE_SNAP) {
      bestDelta = d;
      best = v;
    }
  };
  for (const o of others) {
    consider(o.hi); // 내 시작을 상대 끝에 붙임
    consider(o.lo - size); // 내 끝을 상대 시작에 붙임
    consider(o.lo); // 시작 정렬
    consider(o.hi - size); // 끝 정렬
  }
  if (bestDelta === Infinity) return Math.round(raw / GRID) * GRID;
  return best;
}

export function ModuleCanvas(): JSX.Element {
  const {
    settings,
    setModules,
    setModulesLive,
    beginModuleEdit,
    undoModules,
    redoModules,
    canModUndo,
    canModRedo,
    modUndoLabel,
    modRedoLabel,
    selectedModuleId,
    selectModule,
    theme,
    snapToGrid,
    setSnapToGrid,
    design,
  } = useApp();
  const p = palette(theme);
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<DragState>(null);
  // 드래그 중에 viewBox 가 모듈 위치를 따라 변하면 화면 배율이 흔들려
  // 마우스 이동량과 실제 이동량이 어긋난다. 드래그 동안에는 고정한다.
  const [frozenVb, setFrozenVb] = useState<ViewBox | null>(null);

  const mods = settings.modules;

  const bounds = useMemo(() => {
    if (mods.length === 0) return { x0: 0, y0: 0, x1: 12000, y1: 12000 };
    const fs = mods.map(footprint);
    return {
      x0: Math.min(...fs.map((f) => f.x0)),
      y0: Math.min(...fs.map((f) => f.y0)),
      x1: Math.max(...fs.map((f) => f.x1)),
      y1: Math.max(...fs.map((f) => f.y1)),
    };
  }, [mods]);

  const pad = 2600;
  const vbW = Math.max(9000, bounds.x1 - bounds.x0 + 2 * pad);
  const vbH = Math.max(9000, bounds.y1 - bounds.y0 + 2 * pad);
  const autoVb: ViewBox = { x: bounds.x0 - pad, y: -(bounds.y1 + pad), w: vbW, h: vbH };
  const vb = frozenVb ?? autoVb;
  const vbStr = `${vb.x} ${vb.y} ${vb.w} ${vb.h}`;

  const transportViolation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const t of design.modular?.transport ?? []) {
      // 1층 유닛 id 는 `${모듈id}_1F`
      const base = t.unitId.replace(/_\d+F$/, '');
      if (t.violations.length > 0) map.set(base, t.violations);
    }
    return map;
  }, [design]);

  const overlapping = useMemo(() => {
    const bad = new Set<string>();
    for (let i = 0; i < mods.length; i++) {
      for (let k = i + 1; k < mods.length; k++) {
        if (overlaps(mods[i]!, mods[k]!)) {
          bad.add(mods[i]!.id);
          bad.add(mods[k]!.id);
        }
      }
    }
    return bad;
  }, [mods]);

  /**
   * 화면 좌표 → 모형 좌표.
   *
   * `getScreenCTM()` 은 쓰지 않는다. 브라우저·내장 뷰어에 따라 null 을 주거나
   * 바깥 transform 이 섞여 엉뚱한 값이 나오고, 그러면 모듈이 손끝에서
   * 떨어져 날아간다. 평면 캔버스가 이미 버린 길이라 같은 방식으로 직접 푼다.
   * (viewBox + preserveAspectRatio=meet → 가운데 맞춤 한 배율)
   */
  const toWorld = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: vb.x, y: -vb.y };
    const r = svg.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return { x: vb.x, y: -vb.y };
    const sc = Math.min(r.width / vb.w, r.height / vb.h);
    const ox = r.left + (r.width - vb.w * sc) / 2;
    const oy = r.top + (r.height - vb.h * sc) / 2;
    // 안쪽 g 가 scale(1,-1) 이라 y 부호를 뒤집는다
    return { x: vb.x + (e.clientX - ox) / sc, y: -(vb.y + (e.clientY - oy) / sc) };
  };

  /** 한 번의 조작 = 되돌리기 한 칸 (단추·패널에서 쓴다) */
  const update = (id: string, patch: Partial<ModuleBox>, label?: string): void => {
    setModules(mods.map((m) => (m.id === id ? { ...m, ...patch } : m)), label);
  };
  /** 끌는 중 — 칸은 끌기를 시작할 때 이미 쌓았다 */
  const updateLive = (id: string, patch: Partial<ModuleBox>): void => {
    setModulesLive(mods.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  };

  const onPointerDownMove = (e: React.PointerEvent, m: ModuleBox): void => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setFrozenVb(autoVb);
    const w = toWorld(e);
    selectModule(m.id);
    beginModuleEdit('모듈 이동');
    setDrag({ mode: 'MOVE', id: m.id, dx: w.x - m.x, dy: w.y - m.y });
  };

  const onPointerDownLength = (e: React.PointerEvent, m: ModuleBox): void => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setFrozenVb(autoVb);
    const w = toWorld(e);
    selectModule(m.id);
    beginModuleEdit('모듈 길이');
    setDrag({
      mode: 'LENGTH',
      id: m.id,
      startLength: m.length,
      startCoord: m.widthAxis === 'X' ? w.y : w.x,
    });
  };

  // 모듈 모드에는 리본이 뜨지 않아 Ctrl+Z 를 받는 곳이 아예 없었다.
  // 삭제·회전을 되돌릴 길이 없으면 모듈에 담긴 개구부·골조 설정이 통째로 날아간다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
      e.preventDefault();
      if (e.shiftKey) redoModules();
      else undoModules();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undoModules, redoModules]);

  const onPointerMove = (e: React.PointerEvent): void => {
    if (!drag) return;
    const m = mods.find((x) => x.id === drag.id);
    if (!m) return;
    const w = toWorld(e);
    // Alt = 스냅·격자 무시. 평면 캔버스와 같은 약속이어야 손이 헷갈리지 않는다.
    const useSnap = snapToGrid && !e.altKey;

    if (drag.mode === 'MOVE') {
      const f = footprint(m);
      const sizeX = f.x1 - f.x0;
      const sizeY = f.y1 - f.y0;
      const others = mods.filter((o) => o.id !== m.id).map(footprint);
      const nx = snapCoord(
        w.x - drag.dx,
        sizeX,
        others.map((o) => ({ lo: o.x0, hi: o.x1 })),
        useSnap,
      );
      const ny = snapCoord(
        w.y - drag.dy,
        sizeY,
        others.map((o) => ({ lo: o.y0, hi: o.y1 })),
        useSnap,
      );
      updateLive(m.id, { x: nx, y: ny });
      return;
    }

    const cur = m.widthAxis === 'X' ? w.y : w.x;
    const raw = drag.startLength + (cur - drag.startCoord);
    updateLive(m.id, {
      length: useSnap
        ? snapLength(raw, m.framing.studSpacing)
        : Math.max(MODULAR.minLength.value, Math.round(raw)),
    });
  };

  const endDrag = (): void => {
    setDrag(null);
    setFrozenVb(null);
  };

  const addModule = (): void => {
    const width = widthPresets()[2]?.value ?? 3000;
    const last = mods[mods.length - 1];
    const f = last ? footprint(last) : { x0: 0, y0: 0, x1: 0, y1: 0 };
    const m = makeModule({
      storey: 0,
      x: last ? f.x1 : 0,
      y: last ? f.y0 : 0,
      width,
      length: last?.length ?? 7200,
      widthAxis: last?.widthAxis ?? 'X',
    });
    setModules([...mods, m], '모듈 추가');
    selectModule(m.id);
  };

  const duplicate = (): void => {
    const m = mods.find((x) => x.id === selectedModuleId);
    if (!m) return;
    const f = footprint(m);
    const copy = makeModule({
      storey: 0,
      x: f.x1,
      y: f.y0,
      width: m.width,
      length: m.length,
      widthAxis: m.widthAxis,
      openings: m.openings.map((o) => ({ ...o })),
    });
    setModules([...mods, copy], '모듈 복사');
    selectModule(copy.id);
  };

  const rotate = (): void => {
    const m = mods.find((x) => x.id === selectedModuleId);
    if (!m) return;
    // 좌하단 모서리를 축으로 돌면 긴 쪽이 이웃 모듈을 관통한다.
    // 레빗·캐드의 회전처럼 **중심을 지킨다** (돈 뒤 가로·세로가 뒤바뀐다).
    const f = footprint(m);
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    const sizeX = f.x1 - f.x0;
    const sizeY = f.y1 - f.y0;
    update(
      m.id,
      {
        widthAxis: m.widthAxis === 'X' ? 'Y' : 'X',
        x: Math.round(cx - sizeY / 2),
        y: Math.round(cy - sizeX / 2),
      },
      '모듈 90° 회전',
    );
  };

  const remove = (): void => {
    if (!selectedModuleId) return;
    setModules(mods.filter((m) => m.id !== selectedModuleId), '모듈 삭제');
    selectModule(null);
  };

  return (
    <div className="plan">
      <div className="plan-head">
        <div className="canvas-tools">
          <strong>모듈 배치</strong>
          <button type="button" onClick={addModule}>
            + 모듈
          </button>
          <button type="button" onClick={duplicate} disabled={!selectedModuleId}>
            복제
          </button>
          <button type="button" onClick={rotate} disabled={!selectedModuleId}>
            90° 회전
          </button>
          <button type="button" onClick={remove} disabled={!selectedModuleId}>
            삭제
          </button>
          <button type="button" onClick={() => setFrozenVb(null)}>
            화면 맞춤
          </button>
          <button
            type="button"
            onClick={undoModules}
            disabled={!canModUndo}
            title={modUndoLabel ? `되돌리기: ${modUndoLabel} (Ctrl+Z)` : 'Ctrl+Z'}
          >
            되돌리기{modUndoLabel ? `: ${modUndoLabel}` : ''}
          </button>
          <button
            type="button"
            onClick={redoModules}
            disabled={!canModRedo}
            title={modRedoLabel ? `다시: ${modRedoLabel} (Ctrl+Shift+Z)` : 'Ctrl+Shift+Z'}
          >
            다시{modRedoLabel ? `: ${modRedoLabel}` : ''}
          </button>
          <label className="check">
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(e) => setSnapToGrid(e.target.checked)}
            />
            <span>
              스냅 (격자 {GRID}mm · 가장자리 {EDGE_SNAP}mm)
            </span>
          </label>
        </div>
        <span className="muted">
          모듈을 끌어 옮기고, 끝단 손잡이를 끌어 길이를 바꿉니다 · 폭은 오른쪽에서 프리셋 선택
        </span>
      </div>

      <svg
        ref={svgRef}
        viewBox={vbStr}
        className="plan-svg"
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        onPointerDown={() => selectModule(null)}
      >
        <g transform="scale(1,-1)">
          {mods.map((m) => {
            const f = footprint(m);
            const active = selectedModuleId === m.id;
            const bad = overlapping.has(m.id);
            const viol = transportViolation.get(m.id);
            const stroke = bad || viol ? p.status.critical : active ? p.selection : p.series[2];
            const cxm = (f.x0 + f.x1) / 2;
            const cym = (f.y0 + f.y1) / 2;

            // 길이 손잡이 — 길이 방향 끝단
            const hx = m.widthAxis === 'X' ? cxm : f.x1;
            const hy = m.widthAxis === 'X' ? f.y1 : cym;

            return (
              <g key={m.id}>
                <rect
                  x={f.x0}
                  y={f.y0}
                  width={f.x1 - f.x0}
                  height={f.y1 - f.y0}
                  rx={60}
                  fill={stroke}
                  fillOpacity={active ? 0.2 : 0.1}
                  stroke={stroke}
                  strokeWidth={active ? 70 : 45}
                  style={{ cursor: 'move' }}
                  onPointerDown={(e) => onPointerDownMove(e, m)}
                />
                {/* 폭 치수 */}
                <text
                  x={cxm}
                  y={cym + 520}
                  fontSize={300}
                  fill={p.textPrimary}
                  fontWeight={700}
                  textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-2 * (cym + 520)})`}
                  style={{ pointerEvents: 'none' }}
                >
                  {m.name}
                </text>
                <text
                  x={cxm}
                  y={cym + 120}
                  fontSize={260}
                  fill={p.textSecondary}
                  textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-2 * (cym + 120)})`}
                  style={{ pointerEvents: 'none' }}
                >
                  폭 {m.width} × 길이 {m.length}
                </text>
                {viol && (
                  <text
                    x={cxm}
                    y={cym - 300}
                    fontSize={240}
                    fill={p.status.critical}
                    textAnchor="middle"
                    transform={`scale(1,-1) translate(0,${-2 * (cym - 300)})`}
                    style={{ pointerEvents: 'none' }}
                  >
                    ✕ {viol.join(' · ')}
                  </text>
                )}
                {bad && (
                  <text
                    x={cxm}
                    y={cym - 700}
                    fontSize={240}
                    fill={p.status.critical}
                    textAnchor="middle"
                    transform={`scale(1,-1) translate(0,${-2 * (cym - 700)})`}
                    style={{ pointerEvents: 'none' }}
                  >
                    ✕ 다른 모듈과 겹침
                  </text>
                )}
                {/* 길이 조정 손잡이 */}
                <rect
                  x={hx - 420}
                  y={hy - 160}
                  width={840}
                  height={320}
                  rx={60}
                  fill={active ? p.selection : p.series[2]}
                  style={{ cursor: m.widthAxis === 'X' ? 'ns-resize' : 'ew-resize' }}
                  onPointerDown={(e) => onPointerDownLength(e, m)}
                />
                <text
                  x={hx}
                  y={hy - 90}
                  fontSize={220}
                  fill="#ffffff"
                  textAnchor="middle"
                  transform={`scale(1,-1) translate(0,${-2 * (hy - 90)})`}
                  style={{ pointerEvents: 'none' }}
                >
                  길이 ↕
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      <div className="legend">
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[2] }} /> 모듈
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.selection }} /> 선택됨
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.status.critical }} /> 겹침 · 운송한계 초과
        </span>
        <span className="legend-item muted">
          길이 스냅 = 그 모듈의 스터드 간격 배수 · 최소 {MODULAR.minLength.value}mm
        </span>
      </div>
    </div>
  );
}

/** 선택한 모듈의 속성 편집 */
export function ModuleInspector(): JSX.Element {
  const { settings, setModules, selectedModuleId, theme } = useApp();
  const p = palette(theme);
  const m = settings.modules.find((x) => x.id === selectedModuleId);

  if (!m) {
    return (
      <p className="note">
        캔버스에서 모듈을 클릭하면 폭·길이·개구부를 편집할 수 있습니다.
      </p>
    );
  }

  const update = (patch: Partial<ModuleBox>): void =>
    setModules(
      settings.modules.map((x) => (x.id === m.id ? { ...x, ...patch } : x)),
      '모듈 속성',
    );

  const preset = presetOf(m.width);

  return (
    <>
      <Field label="이름">
        <input type="text" value={m.name} onChange={(e) => update({ name: e.target.value })} />
      </Field>

      <Field label="폭 (고정 프리셋)" hint="운송 차폭이 결정한다">
        <Select
          value={m.width}
          options={widthPresets().map((w) => ({
            value: w.value,
            label: `${w.value} mm — ${w.transport}`,
          }))}
          onChange={(v) => update({ width: v })}
        />
      </Field>

      {preset?.permitRequired && (
        <p className="note" style={{ color: p.status.warning }}>
          ! 폭 {preset.value}mm 는 {preset.transport} 대상입니다. 노선별 제약을 도로관리청
          기준으로 확인해야 합니다.
        </p>
      )}

      {/* 실제로 골조를 짜는 값은 이 모듈의 framing.studSpacing 이다.
          전역 설정값으로 스냅하면 606 으로 바꿔 둔 모듈의 길이가
          스터드 간격 배수가 아니게 된다. */}
      <Field label="길이 (조정)" hint={`스터드 간격 ${m.framing.studSpacing}mm 배수로 스냅`}>
        <Num
          value={m.length}
          step={m.framing.studSpacing}
          onChange={(v) => update({ length: snapLength(v, m.framing.studSpacing) })}
          suffix="mm"
        />
      </Field>

      <Field label="폭 방향">
        <Select
          value={m.widthAxis}
          options={[
            { value: 'X' as const, label: 'X 방향 (동서)' },
            { value: 'Y' as const, label: 'Y 방향 (남북)' },
          ]}
          onChange={(v) => update({ widthAxis: v })}
        />
      </Field>

      <Field label="위치 X">
        <Num value={m.x} step={100} onChange={(v) => update({ x: v })} suffix="mm" />
      </Field>

      <Field label="위치 Y">
        <Num value={m.y} step={100} onChange={(v) => update({ y: v })} suffix="mm" />
      </Field>

      <ModuleFramingEditor module={m} />
    </>
  );
}

const STUD_SECTIONS: SectionId[] = ['2x4', '2x6', '2x8'];
const JOIST_SECTIONS: SectionId[] = ['2x6', '2x8', '2x10', '2x12'];
const RAFTER_SECTIONS: SectionId[] = ['2x4', '2x6', '2x8', '2x10', '2x12'];
const SPACINGS = [300, 400, 406, 450, 500, 600, 610];

const sectionOpts = (list: SectionId[]) =>
  list.map((id) => ({
    value: id,
    label: `${SECTIONS[id]!.nominal} (${SECTIONS[id]!.b}×${SECTIONS[id]!.d})`,
  }));

const spacingOpts = SPACINGS.map((v) => ({
  value: v,
  label: `${v} mm${v === 406 ? ' (16")' : v === 610 ? ' (24")' : ''}`,
}));

const axisOpts = (['LENGTH', 'WIDTH'] as ModuleAxis[]).map((a) => ({
  value: a,
  label: AXIS_LABEL[a],
}));

/**
 * 모듈 골조 규격 편집
 *
 * 바닥판 → 벽체 → 지붕판 세 층을 쌓아 올리는 구성이라, 층마다 규격재를 따로 고른다.
 */
function ModuleFramingEditor({ module: m }: { module: ModuleBox }): JSX.Element {
  const { settings, setModules } = useApp();

  const setFraming = (patch: Partial<ModuleFraming>): void =>
    setModules(
      settings.modules.map((x) =>
        x.id === m.id ? { ...x, framing: { ...x.framing, ...patch } } : x,
      ),
      '모듈 골조 규격',
    );

  const setRoof = (patch: Partial<ModuleFraming['roof']>): void =>
    setFraming({ roof: { ...m.framing.roof, ...patch } });

  const applyToAll = (): void =>
    setModules(
      settings.modules.map((x) => ({
        ...x,
        framing: { ...m.framing, roof: { ...m.framing.roof } },
      })),
      '골조 규격 모두에 적용',
    );

  const f = m.framing;

  return (
    <>
      <h4 className="sub">바닥판</h4>
      <Field label="장선 단면">
        <Select
          value={f.joistSection}
          options={sectionOpts(JOIST_SECTIONS)}
          onChange={(v) => setFraming({ joistSection: v })}
        />
      </Field>
      <Field label="장선 간격">
        <Select
          value={f.joistSpacing}
          options={spacingOpts}
          onChange={(v) => setFraming({ joistSpacing: v })}
        />
      </Field>
      <Field label="장선 방향" hint="모듈 기준 — 회전해도 유지">
        <Select
          value={f.joistAlong}
          options={axisOpts}
          onChange={(v) => setFraming({ joistAlong: v })}
        />
      </Field>

      <h4 className="sub">벽체</h4>
      <Field label="스터드 단면">
        <Select
          value={f.studSection}
          options={sectionOpts(STUD_SECTIONS)}
          onChange={(v) => setFraming({ studSection: v })}
        />
      </Field>
      <Field label="스터드 간격">
        <Select
          value={f.studSpacing}
          options={spacingOpts}
          onChange={(v) => setFraming({ studSpacing: v })}
        />
      </Field>

      <h4 className="sub">지붕판</h4>
      <Field label="지붕 형식">
        <Select
          value={f.roof.kind}
          options={[
            { value: 'GABLE' as RoofKind, label: '맞배지붕' },
            { value: 'SHED' as RoofKind, label: '외쪽지붕' },
            { value: 'FLAT' as RoofKind, label: '평지붕' },
            { value: 'NONE' as RoofKind, label: '없음 (상부 모듈이 올라감)' },
          ]}
          onChange={(v) => setRoof({ kind: v })}
        />
      </Field>
      {f.roof.kind !== 'NONE' && (
        <>
          <Field label="서까래 단면">
            <Select
              value={f.roof.rafterSection}
              options={sectionOpts(RAFTER_SECTIONS)}
              onChange={(v) => setRoof({ rafterSection: v })}
            />
          </Field>
          <Field label="서까래 간격">
            <Select
              value={f.roof.rafterSpacing}
              options={spacingOpts}
              onChange={(v) => setRoof({ rafterSpacing: v })}
            />
          </Field>
          {f.roof.kind !== 'FLAT' && (
            <>
              <Field label="물매">
                <Num
                  value={f.roof.pitch}
                  step={0.05}
                  min={0}
                  onChange={(v) => setRoof({ pitch: v })}
                />
              </Field>
              <Field label="용마루 방향" hint="모듈 기준">
                <Select
                  value={f.roof.ridgeAlong}
                  options={axisOpts}
                  onChange={(v) => setRoof({ ridgeAlong: v })}
                />
              </Field>
            </>
          )}
          <Field label="처마 내밀기">
            <Num
              value={f.roof.overhang}
              step={50}
              min={0}
              onChange={(v) => setRoof({ overhang: v })}
              suffix="mm"
            />
          </Field>
        </>
      )}

      <button type="button" onClick={applyToAll} style={{ marginTop: 4 }}>
        이 규격을 모든 모듈에 적용
      </button>
    </>
  );
}
