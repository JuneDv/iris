import { useState } from 'react';
import { Viewer3D } from './ui/Viewer3D';
import { PlanView } from './ui/PlanView';
import { SettingsPanel } from './ui/SettingsPanel';
import { BomPanel, MembersPanel, ModularPanel, ReviewPanel } from './ui/Panels';
import { useApp } from './ui/store';
import { palette, statusStyle } from './ui/theme';
import { audit } from './core/kds/code-data';

type View = '3D' | 'PLAN' | 'SPLIT';

const TABS: { key: ReturnType<typeof useApp.getState>['tab']; label: string }[] = [
  { key: 'settings', label: '설정' },
  { key: 'review', label: 'KDS 검토' },
  { key: 'bom', label: '물량' },
  { key: 'modular', label: '모듈러' },
  { key: 'members', label: '부재·접합부' },
];

export default function App(): JSX.Element {
  const { theme, setTheme, tab, setTab, design } = useApp();
  const p = palette(theme);
  const [view, setView] = useState<View>('SPLIT');
  const a = audit();
  const ng = design.review.summary.ng;
  const warnStyle = statusStyle('WARN', p);
  const ngStyle = statusStyle('NG', p);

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
            {(['3D', 'PLAN', 'SPLIT'] as View[]).map((v) => (
              <button
                key={v}
                className={view === v ? 'on' : ''}
                onClick={() => setView(v)}
                type="button"
              >
                {v === '3D' ? '3D' : v === 'PLAN' ? '평면' : '분할'}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
            {theme === 'light' ? '어두운 테마' : '밝은 테마'}
          </button>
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

      <main className={`layout layout-${view.toLowerCase()}`}>
        {view !== 'PLAN' && (
          <div className="pane">
            <Viewer3D />
          </div>
        )}
        {view !== '3D' && (
          <div className="pane">
            <PlanView />
          </div>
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
          {tab === 'modular' && <ModularPanel />}
          {tab === 'members' && <MembersPanel />}
        </aside>
      </main>
    </div>
  );
}
