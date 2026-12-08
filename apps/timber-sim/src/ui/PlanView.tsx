import { useMemo } from 'react';

import { wallThickness, wallDirection, perp } from '../core/model/geometry';
import { planBounds } from '../core/model/plan';
import { useApp } from './store';
import { JUNCTION_DETAIL_LABEL, JUNCTION_SHORT, palette } from './theme';

export function PlanView(): JSX.Element {
  const { design, theme, visibleStoreys, selection, select } = useApp();
  const selectedJunctionId = selection?.kind === 'JUNCTION' ? selection.id : null;
  const p = palette(theme);

  const storey =
    design.spec.storeys.find((s) => visibleStoreys.includes(s.index)) ??
    design.spec.storeys[0];

  const { vb, walls, junctions, units, cy } = useMemo(() => {
    if (!storey) {
      return { vb: '0 0 100 100', walls: [], junctions: [], units: [], cx: 0, cy: 0 };
    }
    const b = planBounds(storey.walls);
    const pad = 1800;
    return {
      vb: `${b.minX - pad} ${b.minY - pad} ${b.maxX - b.minX + 2 * pad} ${
        b.maxY - b.minY + 2 * pad
      }`,
      walls: storey.walls,
      junctions: design.framing.junctions.filter((j) => j.storey === storey.index),
      units: design.modular?.units.filter((u) => u.storey === storey.index) ?? [],
      cx: (b.minX + b.maxX) / 2,
      cy: (b.minY + b.maxY) / 2,
    };
  }, [storey, design]);

  if (!storey) return <div className="plan-empty">평면 없음</div>;

  return (
    <div className="plan">
      <div className="plan-head">
        <strong>{storey.name} 평면</strong>
        <span className="muted">
          클릭하면 접합부 상세를 확인할 수 있습니다 · y축은 위쪽이 북
        </span>
      </div>
      <svg viewBox={vb} className="plan-svg" style={{ transform: 'scaleY(-1)' }}>
        {/* 모듈러 유닛 */}
        {units.map((u) => (
          <g key={u.id}>
            <rect
              x={u.minX}
              y={u.minY}
              width={u.maxX - u.minX}
              height={u.maxY - u.minY}
              fill={p.series[2]}
              fillOpacity={0.07}
              stroke={p.series[2]}
              strokeWidth={30}
              strokeDasharray="160 100"
            />
            <text
              x={(u.minX + u.maxX) / 2}
              y={u.minY + 400}
              fontSize={280}
              fill={p.textSecondary}
              textAnchor="middle"
              transform={`scale(1,-1) translate(0,${-2 * (u.minY + 400)})`}
            >
              {u.id}
            </text>
          </g>
        ))}

        {/* 벽체 */}
        {walls.map((w) => {
          const th = wallThickness(w);
          const d = wallDirection(w);
          const n = perp(d);
          const h = th / 2;
          const pts = [
            [w.start.x + n.x * h, w.start.y + n.y * h],
            [w.end.x + n.x * h, w.end.y + n.y * h],
            [w.end.x - n.x * h, w.end.y - n.y * h],
            [w.start.x - n.x * h, w.start.y - n.y * h],
          ];
          const isExt = w.role === 'EXTERIOR_BEARING';
          const isBearing = w.role !== 'PARTITION';
          return (
            <g key={w.id}>
              <polygon
                points={pts.map((q) => q.join(',')).join(' ')}
                fill={isExt ? p.series[0] : isBearing ? p.series[1] : p.neutral}
                fillOpacity={isBearing ? 0.55 : 0.35}
                stroke={p.textPrimary}
                strokeWidth={14}
              />
              {/* 개구부 */}
              {w.openings.map((o) => {
                const a = {
                  x: w.start.x + d.x * o.offset,
                  y: w.start.y + d.y * o.offset,
                };
                const bb = {
                  x: w.start.x + d.x * (o.offset + o.width),
                  y: w.start.y + d.y * (o.offset + o.width),
                };
                const q = [
                  [a.x + n.x * h, a.y + n.y * h],
                  [bb.x + n.x * h, bb.y + n.y * h],
                  [bb.x - n.x * h, bb.y - n.y * h],
                  [a.x - n.x * h, a.y - n.y * h],
                ];
                return (
                  <polygon
                    key={o.id}
                    points={q.map((v) => v.join(',')).join(' ')}
                    fill={p.surface}
                    stroke={o.kind === 'DOOR' ? p.status.critical : p.textSecondary}
                    strokeWidth={22}
                  />
                );
              })}
            </g>
          );
        })}

        {/* 접합부 */}
        {junctions.map((j) => {
          const active = selectedJunctionId === j.id;
          return (
            <g
              key={j.id}
              onClick={() => select(active ? null : { kind: 'JUNCTION', id: j.id })}
              style={{ cursor: 'pointer' }}
            >
              <circle
                cx={j.position.x}
                cy={j.position.y}
                r={active ? 220 : 150}
                fill={active ? p.selection : p.status.warning}
                stroke={p.surface}
                strokeWidth={40}
              />
              {(() => {
                const ty = j.position.y + (j.position.y > cy ? 460 : -330);
                const text = active
                  ? `${JUNCTION_SHORT[j.kind] ?? j.kind}${
                      j.detail ? ` · ${JUNCTION_DETAIL_LABEL[j.detail] ?? j.detail}` : ''
                    }`
                  : (JUNCTION_SHORT[j.kind] ?? j.kind);
                return (
                  <text
                    x={j.position.x}
                    y={ty}
                    fontSize={active ? 280 : 230}
                    fontWeight={active ? 700 : 400}
                    fill={active ? p.selection : p.textSecondary}
                    textAnchor="middle"
                    transform={`scale(1,-1) translate(0,${-2 * ty})`}
                  >
                    {text}
                  </text>
                );
              })()}
            </g>
          );
        })}
      </svg>
      <div className="legend">
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[0] }} /> 외벽 내력벽
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.series[1] }} /> 내부 내력벽
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: p.neutral }} /> 칸막이벽
        </span>
        <span className="legend-item">
          <span className="swatch swatch-dot" style={{ background: p.status.warning }} /> 접합부
        </span>
      </div>
    </div>
  );
}
