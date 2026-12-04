import { useEffect, useState } from 'react';
import { Viewer3D } from './ui/Viewer3D';
import { PlanView } from './ui/PlanView';
import { ModuleCanvas } from './ui/ModuleCanvas';
import { SketchCanvas } from './ui/SketchCanvas';
import { HelpOverlay } from './ui/HelpOverlay';
import { HierarchyTree, Ribbon, PropertiesPanel } from './ui/Ribbon';
import { SettingsPanel } from './ui/SettingsPanel';
import { BomPanel, MembersPanel, ModularPanel, ReviewPanel } from './ui/Panels';
import { ExportPanel } from './ui/ExportPanel';
import { useApp } from './ui/store';
import { palette, statusStyle } from './ui/theme';
import { audit } from './core/kds/code-data';

type View = '3D' | 'LAYOUT' | 'PLAN' | 'SPLIT';

const MODE_LABEL = { SKETCH: '선 그리기', MODULE: '모듈 조립', PLAN: '예제 평면' } as const;

type TabKey = ReturnType<typeof useApp.getState>['tab'];

export default function App(): JSX.Element {
  const { theme, setTheme, tab, setTab, design, settings, patch } = useApp();
  const p = palette(theme);
  const [view, setView] = useState<View>('SPLIT');
  const a = audit();
  const ng = design.review.summary.ng;
  const warnStyle = statusStyle('WARN', p);
  const ngStyle = statusStyle('NG', p);

  const mode = settings.designMode;
  const isModule = mode === 'MODULE';
  const isSketch = mode === 'SKETCH';
  const hasCanvas = isModule || isSketch;

  const views: { key: View; label: string }[] = hasCanvas
    ? [
        { key: '3D', label: '3D' },
        { key: 'LAYOUT', label: isSketch ? '스케치' : '배치' },
        { key: 'PLAN', label: '평면' },
        { key: 'SPLIT', label: '분할' },
      ]
    : [
        { key: '3D', label: '3D' },
        { key: 'PLAN', label: '평면' },
        { key: 'SPLIT', label: '분할' },
      ];

  const effectiveView: View = !hasCanvas && view === 'LAYOUT' ? 'SPLIT' : view;
  // 분할의 둘째 칸은 사람이 고른다. 예전에는 '스케치가 있으면 무조건 스케치' 라서
  // 3D 와 골조평면을 나란히 볼 길이 아예 없었다 — 도면을 확인하며 3D 를 돌리는 게
  // 실무에서 가장 흔한 조합인데도.
  const [splitPane, setSplitPane] = useState<'LAYOUT' | 'PLAN'>('LAYOUT');
  const secondPane: 'LAYOUT' | 'PLAN' = hasCanvas ? splitPane : 'PLAN';

  const TABS: { key: TabKey; label: string }[] = [
    { key: 'settings', label: '설정' },
    { key: 'review', label: 'KDS 검토' },
    { key: 'bom', label: '물량' },
    { key: 'modular', label: isSketch ? '속성' : '모듈' },
    ...(isSketch ? [{ key: 'tree' as TabKey, label: '구성' }] : []),
    { key: 'members', label: '부재' },
    { key: 'export', label: '도면·BIM' },
  ];

  const canvas = isSketch ? <SketchCanvas /> : <ModuleCanvas />;

  // 모듈 되돌리기는 예전에 모듈 캔버스 안에만 있었다. 분할의 둘째 칸을 골조평면으로
  // 돌리면 캔버스가 사라지면서 Ctrl+Z 도 단추도 함께 사라져, 삭제·회전을 되돌릴
  // 길이 없었다. 캔버스가 아니라 창 전체가 받는 게 맞다 (캐드 공통).
  const undoModules = useApp((st) => st.undoModules);
  const redoModules = useApp((st) => st.redoModules);
  const canModUndo = useApp((st) => st.canModUndo);
  const canModRedo = useApp((st) => st.canModRedo);
  const modUndoLabel = useApp((st) => st.modUndoLabel);
  const modRedoLabel = useApp((st) => st.modRedoLabel);
  useEffect(() => {
    if (!isModule) return;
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
  }, [isModule, undoModules, redoModules]);

  // 화면 구성은 사용자가 고른 대로 둔다. 도구를 바꿨다고 자동으로 바꾸지 않는다.
  // 3D 만 보는 중에 그리기 도구를 고르면 3D 안에 안내와 '평면 열기' 단추를 띄운다.
  const activeTool = useApp((st) => st.tool);
  // 3D 에서 할 수 있는 일은 고르기(SELECT)와 벽 밀기(MOVE) 둘이다.
  // 그 둘일 때까지 "평면으로 가라"고 띄우면 벽을 밀고 있는 동안 거짓말이 된다.
  const sketchVisible =
    effectiveView === 'LAYOUT' || (effectiveView === 'SPLIT' && secondPane === 'LAYOUT');
  const viewerVisible = effectiveView !== 'PLAN' && effectiveView !== 'LAYOUT';
  // 3D 가 보이면 고르기·벽 밀기는 3D 에서 되므로 그때만 안내를 뺀다.
  // 골조평면만 띄워 둔 경우에는 어떤 도구도 받을 창이 없으니 늘 안내한다.
  const needsPlan =
    isSketch &&
    !sketchVisible &&
    (viewerVisible ? activeTool !== 'SELECT' && activeTool !== 'MOVE' : true);
  const cta = needsPlan && (
    <div className="pane-cta">
      <span>
        {viewerVisible ? (
          <>
            3D 에서는 벽을 <strong>밀 수만</strong> 있습니다. 벽·문·창을 그리려면 평면이
            필요합니다.
          </>
        ) : (
          <>
            골조평면은 <strong>결과를 보는</strong> 창입니다. 벽·문·창을 그리려면 평면이
            필요합니다.
          </>
        )}
      </span>
      <button
        type="button"
        onClick={() => {
          setSplitPane('LAYOUT');
          setView('SPLIT');
        }}
      >
        평면 열기
      </button>
    </div>
  );


  return (
    <div className="app" data-theme={theme}>
      <header>
        <div className="brand">
          <strong>경량목구조 3D 설계 시뮬레이터</strong>
          <span className="muted">
            {design.spec.name} · 부재 {design.framing.members.length}개 · 접합부{' '}
            {design.framing.junctions.length}곳
          </span>
        </div>
        <div className="header-actions">
          <div className="seg">
            {(['SKETCH', 'MODULE', 'PLAN'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={mode === m ? 'on' : ''}
                onClick={() => patch({ designMode: m })}
              >
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <div className="seg">
            {views.map((v) => (
              <button
                key={v.key}
                className={effectiveView === v.key ? 'on' : ''}
                onClick={() => setView(v.key)}
                type="button"
              >
                {v.label}
              </button>
            ))}
          </div>
          {effectiveView === 'SPLIT' && hasCanvas && (
            <div className="split-pick">
              <span className="muted">둘째 칸</span>
              <div className="seg">
                <button
                  type="button"
                  className={splitPane === 'LAYOUT' ? 'on' : ''}
                  onClick={() => setSplitPane('LAYOUT')}
                >
                  {isSketch ? '스케치' : '배치'}
                </button>
                <button
                  type="button"
                  className={splitPane === 'PLAN' ? 'on' : ''}
                  onClick={() => setSplitPane('PLAN')}
                  title="3D 와 골조평면을 나란히 본다"
                >
                  골조평면
                </button>
              </div>
            </div>
          )}
          {isModule && (
            <div className="quick-undo">
              <button
                type="button"
                onClick={undoModules}
                disabled={!canModUndo}
                title={modUndoLabel ? `되돌리기: ${modUndoLabel} (Ctrl+Z)` : 'Ctrl+Z'}
              >
                ↶ {modUndoLabel || '되돌리기'}
              </button>
              <button
                type="button"
                onClick={redoModules}
                disabled={!canModRedo}
                title={modRedoLabel ? `다시: ${modRedoLabel} (Ctrl+Shift+Z)` : 'Ctrl+Shift+Z'}
              >
                ↷ {modRedoLabel || '다시'}
              </button>
            </div>
          )}
          <button type="button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
            {theme === 'light' ? '어두운 테마' : '밝은 테마'}
          </button>
          <HelpOverlay />
        </div>
      </header>

      <div className="banner" style={{ borderColor: warnStyle.color }}>
        <span className="chip-icon" style={{ background: warnStyle.color }}>
          {warnStyle.icon}
        </span>
        <span>
          <strong>기준 원문 검증 미완료</strong> — 기준 유래 상수 {a.entries.length}건 중
          원문검증 {a.counts['code-verified'] ?? 0}건, 2차출처{' '}
          {a.counts['secondary-source'] ?? 0}건, 실무관행값 {a.counts['practice-default'] ?? 0}건.
          이 결과는 설계 스터디용이며 구조기술사 검토 없이 실무 설계근거로 쓸 수 없습니다.
        </span>
        {ng > 0 && (
          <span className="banner-ng" style={{ color: ngStyle.color }}>
            {ngStyle.icon} 부적합 {ng}건
          </span>
        )}
      </div>

      {isSketch && <Ribbon />}

      <main className={`layout layout-${effectiveView.toLowerCase()}`}>
        {effectiveView !== 'PLAN' && effectiveView !== 'LAYOUT' && (
          <div className="pane">
            <Viewer3D />
            {cta}
          </div>
        )}
        {effectiveView === 'LAYOUT' && <div className="pane">{canvas}</div>}
        {effectiveView === 'PLAN' && (
          <div className="pane">
            <PlanView />
            {cta}
          </div>
        )}
        {effectiveView === 'SPLIT' && (
          <div className="pane">{secondPane === 'LAYOUT' ? canvas : <PlanView />}</div>
        )}
        <aside className="panel">
          <nav className="tabs">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                className={tab === t.key ? 'on' : ''}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </nav>
          {tab === 'settings' && <SettingsPanel />}
          {tab === 'review' && <ReviewPanel />}
          {tab === 'bom' && <BomPanel />}
          {tab === 'modular' && (isSketch ? <PropertiesPanel /> : <ModularPanel />)}
          {tab === 'tree' && (
            <div className="panel-body">
              <section>
                <h3>객체 계층</h3>
                <p className="note">
                  건물 → 층 → 공간 · 벽 → 개구부. 클릭하면 선택됩니다. 스터드 같은 하위
                  부재는 리본의 <strong>부재 단위 선택</strong>을 켜야 집힙니다.
                </p>
                <HierarchyTree />
              </section>
            </div>
          )}
          {tab === 'members' && <MembersPanel />}
          {tab === 'export' && <ExportPanel />}
        </aside>
      </main>
    </div>
  );
}
