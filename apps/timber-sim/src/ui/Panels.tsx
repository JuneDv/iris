import { useMemo, useState } from 'react';
import { SECTIONS } from '../core/lumber';
import { MEMBER_LABEL, JUNCTION_LABEL } from '../core/model/types';
import type { CheckCategory, CheckResult } from '../core/kds/checks';
import { unverifiedValues } from '../core/kds/code-data';
import { JOIN_METHOD_LABEL } from '../core/modular/connection';
import type { ModuleJoinMethod } from '../core/model/types';
import { Check, Field, Num, RatioBar, Select } from './Controls';
import { ModuleInspector } from './ModuleCanvas';
import { footprint, presetOf } from '../core/modular/module';
import { useApp } from './store';
import {
  DETAIL_LABEL,
  JUNCTION_DETAIL_LABEL,
  detailGroupOf,
  palette,
  statusStyle,
} from './theme';

const CATEGORY_ORDER: CheckCategory[] = [
  '적용범위',
  '하중',
  '전단벽',
  '벽체',
  '접합부',
  '정착',
  '기준검증',
];

function StatusChip({ c }: { c: CheckResult }): JSX.Element {
  const { theme } = useApp();
  const p = palette(theme);
  const st = statusStyle(c.status, p);
  return (
    <span className="chip" style={{ borderColor: st.color, color: p.textPrimary }}>
      <span className="chip-icon" style={{ background: st.color }}>
        {st.icon}
      </span>
      {st.label}
    </span>
  );
}

export function ReviewPanel(): JSX.Element {
  const { design, theme } = useApp();
  const p = palette(theme);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const { checks, summary } = design.review;

  const shown = onlyIssues
    ? checks.filter((c) => c.status === 'NG' || c.status === 'WARN')
    : checks;

  const tiles = [
    { key: 'OK' as const, n: summary.ok },
    { key: 'NG' as const, n: summary.ng },
    { key: 'WARN' as const, n: summary.warn },
    { key: 'INFO' as const, n: summary.info },
  ];

  return (
    <div className="panel-body">
      <div className="tiles">
        {tiles.map((t) => {
          const st = statusStyle(t.key, p);
          return (
            <div className="tile" key={t.key}>
              <div className="tile-head">
                <span className="chip-icon" style={{ background: st.color }}>
                  {st.icon}
                </span>
                <span>{st.label}</span>
              </div>
              <strong>{t.n}</strong>
            </div>
          );
        })}
      </div>

      <Check checked={onlyIssues} onChange={setOnlyIssues} label="부적합·확인필요만 보기" />

      {CATEGORY_ORDER.map((cat) => {
        const list = shown.filter((c) => c.category === cat);
        if (list.length === 0) return null;
        return (
          <section key={cat}>
            <h3>{cat}</h3>
            {list.map((c) => (
              <div className="check-row" key={c.id}>
                <div className="check-head">
                  <StatusChip c={c} />
                  <strong>{c.title}</strong>
                </div>
                <p>{c.message}</p>
                {c.ratio !== undefined && c.demand !== undefined && c.capacity !== undefined && (
                  <RatioBar
                    ratio={c.ratio}
                    color={c.ratio <= 1 ? p.status.good : p.status.critical}
                    track={p.barTrack}
                    label={`소요 ${c.demand.toFixed(2)} / 허용 ${c.capacity.toFixed(
                      2,
                    )} ${c.unit ?? ''} = ${Number.isFinite(c.ratio) ? c.ratio.toFixed(2) : '∞'}`}
                  />
                )}
                {c.citations.length > 0 && (
                  <div className="cites">
                    {[...new Set(c.citations)].map((x) => (
                      <span className="cite" key={x}>
                        {x}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>
        );
      })}

      <section>
        <h3>원문 검증이 끝나지 않은 기준값</h3>
        <p className="note">
          아래 값들은 KDS 원문으로 대조하지 못했습니다. 설계근거로 쓰기 전에
          <code>src/core/kds/code-data.ts</code> 에서 교체하고 verification 을 갱신해야 합니다.
        </p>
        <table className="tbl">
          <thead>
            <tr>
              <th>항목</th>
              <th>기준</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            {unverifiedValues().map((e) => (
              <tr key={e.path}>
                <td>{e.path}</td>
                <td>
                  {e.code}
                  {e.clause ? ` ${e.clause}` : ''}
                </td>
                <td>{e.verification === 'secondary-source' ? '2차출처' : '실무관행값'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export function BomPanel(): JSX.Element {
  const { design, theme } = useApp();
  const p = palette(theme);
  const { bom } = design;
  const maxVol = Math.max(...bom.lumber.map((l) => l.volumeM3), 0.001);

  return (
    <div className="panel-body">
      <div className="tiles">
        <div
          className="tile"
          title="사 와야 할 체적 (재단 전 단면 × 길이). 괄호는 비스듬한 재단·따냄으로 떨어진 몫이다."
        >
          <div className="tile-head">총 체적</div>
          <strong>{bom.totalVolumeM3.toFixed(2)}</strong>
          <em>m³</em>
          {bom.totalVolumeM3 - bom.totalNetVolumeM3 > 0.0005 && (
            <span className="tile-sub">
              재단 손실{' '}
              {(
                ((bom.totalVolumeM3 - bom.totalNetVolumeM3) / bom.totalVolumeM3) *
                100
              ).toFixed(1)}
              %
            </span>
          )}
        </div>
        <div className="tile">
          <div className="tile-head">총 중량</div>
          <strong>{(bom.totalWeightKg / 1000).toFixed(2)}</strong>
          <em>ton</em>
        </div>
        <div className="tile">
          <div className="tile-head">정척 수량</div>
          <strong>{bom.totalStockPieces}</strong>
          <em>본</em>
        </div>
        <div className="tile">
          <div className="tile-head">부재 수</div>
          <strong>{design.framing.members.length}</strong>
          <em>개</em>
        </div>
      </div>

      <section>
        <h3>제재목 — 단면별 체적</h3>
        {bom.lumber.map((l) => (
          <div className="bar-row" key={l.section}>
            <span className="bar-label">{l.nominal}</span>
            <div className="bar-track" style={{ background: p.barTrack }}>
              <div
                className="bar-fill"
                style={{ width: `${(l.volumeM3 / maxVol) * 100}%`, background: p.bar }}
              />
            </div>
            <span className="bar-value">{l.volumeM3.toFixed(3)} m³</span>
          </div>
        ))}
      </section>

      <section>
        <h3>제재목 — 정척 조합</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th>단면</th>
              <th>부재</th>
              <th>총길이</th>
              <th>정척</th>
              <th>본수</th>
              <th>손실</th>
            </tr>
          </thead>
          <tbody>
            {bom.lumber.map((l) => (
              <tr key={l.section}>
                <td>{l.nominal}</td>
                <td>{l.memberCount}</td>
                <td>{(l.totalLengthMm / 1000).toFixed(1)} m</td>
                <td>{l.stockLength ? `${l.stockLength} mm` : '—'}</td>
                <td>{l.stockCount}</td>
                <td>
                  <RatioBar
                    ratio={l.wastePercent / 100}
                    color={p.bar}
                    track={p.barTrack}
                    label={`${l.wastePercent.toFixed(1)}%`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h3>구조용 목질판재</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th>부위</th>
              <th>면적</th>
              <th>두께</th>
              <th>장수 (1220×2440)</th>
            </tr>
          </thead>
          <tbody>
            {bom.sheathing.map((s) => (
              <tr key={s.target}>
                <td>{s.target}</td>
                <td>{s.areaM2.toFixed(1)} m²</td>
                <td>{s.thicknessMm} mm</td>
                <td>{s.panelCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h3>못 (개략 산정)</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th>접합 부위</th>
              <th>규격</th>
              <th>수량</th>
              <th>산정 근거</th>
            </tr>
          </thead>
          <tbody>
            {bom.nails.map((n) => (
              <tr key={n.joint}>
                <td>{n.joint}</td>
                <td>{n.nail}</td>
                <td>{n.count.toLocaleString('ko-KR')}</td>
                <td className="muted">{n.basis}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {bom.warnings.length > 0 && (
        <section>
          <h3>물량 산출 주의</h3>
          {bom.warnings.map((w, i) => (
            <p className="note" key={i}>
              {w}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}

export function ModularPanel(): JSX.Element {
  const { settings: s, patch, design, theme, selectedModuleId, selectModule } = useApp();
  const p = palette(theme);
  const mod = design.modular;
  const isModule = s.designMode === 'MODULE';

  const listToText = (v: number[]): string => v.join(', ');
  const textToList = (t: string): number[] =>
    t
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((x) => Number.isFinite(x) && x > 0);

  return (
    <div className="panel-body">
      {isModule ? (
        <>
          <section>
            <h3>선택한 모듈</h3>
            <ModuleInspector />
          </section>

          <section>
            <h3>모듈 목록 ({s.modules.length}개)</h3>
            <table className="tbl">
              <thead>
                <tr>
                  <th>이름</th>
                  <th>폭</th>
                  <th>길이</th>
                  <th>위치</th>
                  <th>운송</th>
                </tr>
              </thead>
              <tbody>
                {s.modules.map((m) => {
                  const f = footprint(m);
                  const pre = presetOf(m.width);
                  return (
                    <tr
                      key={m.id}
                      onClick={() => selectModule(m.id)}
                      style={{
                        cursor: 'pointer',
                        fontWeight: selectedModuleId === m.id ? 700 : 400,
                      }}
                    >
                      <td>{m.name}</td>
                      <td>{m.width}</td>
                      <td>{m.length}</td>
                      <td className="muted">
                        {Math.round(f.x0)}, {Math.round(f.y0)}
                      </td>
                      <td
                        className="muted"
                        style={pre?.permitRequired ? { color: p.status.warning } : undefined}
                      >
                        {pre ? pre.transport : '비표준 폭'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="note">
              폭은 운송 차폭이 결정하므로 프리셋 고정값에서만 고릅니다. 길이는 캔버스에서
              손잡이를 끌거나 숫자로 조정하며, 스터드 간격 배수로 스냅됩니다.
            </p>
          </section>
        </>
      ) : (
        <section>
          <h3>평면 분할 방식</h3>
          <Check
            checked={s.modularEnabled}
            onChange={(v) => patch({ modularEnabled: v })}
            label="모듈러 유닛 분할 사용"
          />
          <p className="note">
            분할선을 기준으로 기존 평면을 자릅니다. 모듈을 직접 끌어다 배치하려면 상단에서
            <strong> 모듈 조립 </strong> 모드로 바꾸세요.
          </p>
          <Field label="X 분할선 (mm, 콤마 구분)">
            <input
              type="text"
              defaultValue={listToText(s.splitX)}
              key={`x-${s.splitX.join()}`}
              onBlur={(e) => patch({ splitX: textToList(e.target.value) })}
            />
          </Field>
          <Field label="Y 분할선 (mm, 콤마 구분)">
            <input
              type="text"
              defaultValue={listToText(s.splitY)}
              key={`y-${s.splitY.join()}`}
              onBlur={(e) => patch({ splitY: textToList(e.target.value) })}
            />
          </Field>
          <Check
            checked={s.doubleWallAtBoundary}
            onChange={(v) => patch({ doubleWallAtBoundary: v })}
            label="유닛 경계에 독립 벽체(이중벽) 사용"
          />
        </section>
      )}

      <section>
        <h3>유닛 간 접합</h3>
        <Field label="접합 방식">
          <Select
            value={s.joinMethod}
            options={(Object.keys(JOIN_METHOD_LABEL) as ModuleJoinMethod[]).map((k) => ({
              value: k,
              label: JOIN_METHOD_LABEL[k],
            }))}
            onChange={(v) => patch({ joinMethod: v })}
          />
        </Field>
        <Field label="철물 간격">
          <Num value={s.joinSpacing} step={50} min={200} onChange={(v) => patch({ joinSpacing: v })} suffix="mm" />
        </Field>
      </section>

      {isModule && (
        <section>
          <h3>모듈 간 벽체</h3>
          <Check
            checked={s.shearOnSharedFaces}
            onChange={(v) => patch({ shearOnSharedFaces: v })}
            label="맞닿는 면도 전단벽으로 산정"
          />
          <p className="note">
            모듈이 맞닿는 면에는 각 모듈의 벽이 하나씩, 총 두 겹이 생깁니다. 공장에서 짠
            전단벽 패널이므로 기본적으로 전단벽으로 산정합니다.
          </p>
        </section>
      )}

      <section>
        <h3>운송 제약</h3>
        <Field label="최대 폭">
          <Num value={s.maxTransportWidth} step={100} onChange={(v) => patch({ maxTransportWidth: v })} suffix="mm" />
        </Field>
        <Field label="최대 길이">
          <Num value={s.maxTransportLength} step={100} onChange={(v) => patch({ maxTransportLength: v })} suffix="mm" />
        </Field>
        <Field label="최대 높이">
          <Num value={s.maxTransportHeight} step={100} onChange={(v) => patch({ maxTransportHeight: v })} suffix="mm" />
        </Field>
        <Field label="최대 중량">
          <Num value={s.maxTransportWeightKN} step={5} onChange={(v) => patch({ maxTransportWeightKN: v })} suffix="kN" />
        </Field>
      </section>

      {!mod && (
        <p className="note">
          모듈 조립 모드로 바꾸거나 평면 분할을 켜면 유닛·접합·운송 검토가 표시됩니다.
        </p>
      )}

      {mod && (
        <>
          <section>
            <h3>유닛 ({mod.units.length}개)</h3>
            <table className="tbl">
              <thead>
                <tr>
                  <th>유닛</th>
                  <th>폭×길이×높이</th>
                  <th>골조중량</th>
                  <th>운송</th>
                </tr>
              </thead>
              <tbody>
                {mod.transport.map((t) => (
                  <tr key={t.unitId}>
                    <td>{t.unitId}</td>
                    <td>
                      {Math.round(t.widthMm)}×{Math.round(t.lengthMm)}×{Math.round(t.heightMm)}
                    </td>
                    <td>{(t.weightN / 1000).toFixed(1)} kN</td>
                    <td style={{ color: t.violations.length ? p.status.critical : p.status.good }}>
                      {t.violations.length === 0 ? '✓ 적합' : `✕ ${t.violations.join(', ')}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <h3>유닛 경계 접합 ({mod.connections.length}개)</h3>
            {mod.connections.map((c) => (
              <div className="check-row" key={c.boundaryId}>
                <div className="check-head">
                  <strong>
                    {c.unitA} ↔ {c.unitB}
                  </strong>
                  <span className="muted">
                    {JOIN_METHOD_LABEL[c.method]} {c.count}개 @{c.spacing}mm
                  </span>
                </div>
                <RatioBar
                  ratio={c.ratio}
                  color={c.ratio <= 1 ? p.status.good : p.status.critical}
                  track={p.barTrack}
                  label={`소요 ${(c.demandN / 1000).toFixed(1)} / 설계강도 ${(
                    c.capacityN / 1000
                  ).toFixed(1)} kN`}
                />
              </div>
            ))}
            <p className="note">
              소요전단력은 경계 한쪽의 관성력 전부가 전달된다고 본 상한 개략값이고, 철물
              설계강도는 자리표시값입니다. 제조사 인증값으로 교체해야 합니다.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

export function MembersPanel(): JSX.Element {
  const { design, selection, select, theme } = useApp();
  const selectedMemberId = selection?.kind === 'MEMBER' ? selection.id : null;
  const selectedJunctionId = selection?.kind === 'JUNCTION' ? selection.id : null;
  const p = palette(theme);
  const selected = design.framing.members.find((m) => m.id === selectedMemberId) ?? null;
  const junction =
    design.framing.junctions.find((j) => j.id === selectedJunctionId) ?? null;

  const junctionMembers = useMemo(
    () =>
      junction
        ? design.framing.members.filter((m) => m.junctionId === junction.id)
        : [],
    [junction, design],
  );

  return (
    <div className="panel-body">
      {selected && (
        <section>
          <h3>선택한 부재</h3>
          <table className="tbl">
            <tbody>
              <tr>
                <th>종류</th>
                <td>{MEMBER_LABEL[selected.kind]}</td>
              </tr>
              <tr>
                <th>단면</th>
                <td>
                  {SECTIONS[selected.section]!.nominal} ({SECTIONS[selected.section]!.b}×
                  {SECTIONS[selected.section]!.d})
                </td>
              </tr>
              <tr>
                <th>길이</th>
                <td>{Math.round(selected.length)} mm</td>
              </tr>
              <tr>
                <th>소속</th>
                <td>
                  {selected.wallId ? `벽 ${selected.wallId}` : '—'}
                  {selected.unitId ? ` · 유닛 ${selected.unitId}` : ''}
                </td>
              </tr>
              {selected.note && (
                <tr>
                  <th>설계 의도</th>
                  <td>{selected.note}</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {junction && (
        <section>
          <h3>
            선택한 접합부 — {JUNCTION_LABEL[junction.kind]}
            {junction.detail
              ? ` · ${JUNCTION_DETAIL_LABEL[junction.detail] ?? junction.detail}`
              : ''}
          </h3>
          <p className="note">
            구성 벽: {junction.members.map((m) => m.wallId).join(', ')}
            {junction.angleDeg !== undefined ? ` · 내각 ${junction.angleDeg.toFixed(1)}°` : ''}
          </p>
          <table className="tbl">
            <thead>
              <tr>
                <th>부재</th>
                <th>단면</th>
                <th>길이</th>
                <th>설계 의도</th>
              </tr>
            </thead>
            <tbody>
              {junctionMembers.map((m) => (
                <tr
                  key={m.id}
                  onClick={() => select({ kind: 'MEMBER', id: m.id })}
                  style={{ cursor: 'pointer' }}
                >
                  <td>{MEMBER_LABEL[m.kind]}</td>
                  <td>{SECTIONS[m.section]!.nominal}</td>
                  <td>{Math.round(m.length)}</td>
                  <td className="muted">{m.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section>
        <h3>부재 집계</h3>
        <p className="note">
          3D 색상은 동시에 3색까지만 쓰므로, 부재 종류는 이 표와 선택 정보로 확인합니다.
        </p>
        <table className="tbl">
          <thead>
            <tr>
              <th>부재</th>
              <th>부재군</th>
              <th>수량</th>
              <th>총길이</th>
            </tr>
          </thead>
          <tbody>
            {design.bom.byKind.map((k) => (
              <tr key={k.kind}>
                <td>{k.label}</td>
                <td style={{ color: p.textSecondary }}>
                  {DETAIL_LABEL[detailGroupOf(k.kind)]}
                </td>
                <td>{k.count}</td>
                <td>{(k.totalLengthMm / 1000).toFixed(1)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h3>접합부 목록</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th>ID</th>
              <th>종류</th>
              <th>상세</th>
              <th>벽</th>
            </tr>
          </thead>
          <tbody>
            {design.framing.junctions.map((j) => (
              <tr key={j.id}>
                <td>{j.id}</td>
                <td>{JUNCTION_LABEL[j.kind]}</td>
                <td>{j.detail ? (JUNCTION_DETAIL_LABEL[j.detail] ?? j.detail) : '—'}</td>
                <td className="muted">
                  {[...new Set(j.members.map((m) => m.wallId))].join(', ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
