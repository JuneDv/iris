import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {hint ? <em className="field-hint">{hint}</em> : null}
      </span>
      {children}
    </label>
  );
}

export function Select<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}): JSX.Element {
  return (
    <select
      value={String(value)}
      onChange={(e) => {
        const raw = e.target.value;
        const hit = options.find((o) => String(o.value) === raw);
        if (hit) onChange(hit.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Num({
  value,
  onChange,
  step = 1,
  min,
  max,
  suffix,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
}): JSX.Element {
  /**
   * 치는 동안은 글자를 그대로 들고 있다가, Enter 나 포커스를 뗄 때 넘긴다.
   *
   * 글자마다 넘기면 받는 쪽이 한계값으로 깎아 되돌려 보낸다. "1500" 을 치려고
   * 1 을 누르는 순간 300 으로 깎여, 다음 글자가 300 안에 끼어 3005 가 됐다.
   * 되돌리기 칸도 글자 수만큼 쌓였다. 캐드·레빗의 수치 입력과 같게 고친다.
   */
  const [draft, setDraft] = useState<string | null>(null);
  // 치는 중인 글자를 렌더와 무관하게 들고 있는다. Enter 로 넘긴 직후 칸을 떼면
  // blur 가 같은 값을 한 번 더 넘겨, 되돌리기 칸이 둘 쌓였다.
  const live = useRef<string | null>(null);
  const edit = (raw: string): void => {
    live.current = raw;
    setDraft(raw);
  };
  const drop = (): void => {
    live.current = null;
    setDraft(null);
  };
  const commit = (raw: string): void => {
    if (live.current === null) return; // 넘길 것이 없다
    drop();
    const v = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(v) && v !== value) onChange(v);
  };
  // 칸이 사라질 때는 blur 가 오지 않는다 (선택이 바뀌어 패널이 닫히는 경우).
  // 치던 값을 말없이 버리지 않도록 마지막으로 한 번 넘긴다.
  const flush = useRef<() => void>(() => {});
  flush.current = (): void => {
    if (live.current !== null) commit(live.current);
  };
  useEffect(() => () => flush.current(), []);
  return (
    <span className="num">
      <input
        type="number"
        value={draft ?? value}
        step={step}
        {...(min !== undefined ? { min } : {})}
        {...(max !== undefined ? { max } : {})}
        onChange={(e) => edit(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit((e.target as HTMLInputElement).value);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            drop();
            (e.target as HTMLInputElement).blur();
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && draft !== null) {
            // 치던 글자부터 되돌린다. 넘긴 뒤의 Ctrl+Z 는 리본이 받아 모델을 되돌린다.
            e.preventDefault();
            drop();
          }
        }}
      />
      {suffix ? <em>{suffix}</em> : null}
    </span>
  );
}

/**
 * 글자 입력 — 치는 동안은 들고 있다가 Enter·포커스 뗄 때 넘긴다.
 * 글자마다 넘기면 "거실" 두 글자에 되돌리기 칸이 둘 쌓인다.
 */
export function Text({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef<string | null>(null);
  const edit = (raw: string): void => {
    live.current = raw;
    setDraft(raw);
  };
  const drop = (): void => {
    live.current = null;
    setDraft(null);
  };
  const commit = (raw: string): void => {
    if (live.current === null) return;
    drop();
    if (raw !== value) onChange(raw);
  };
  // 칸이 사라질 때는 blur 가 오지 않는다 (선택이 바뀌어 패널이 닫히는 경우).
  // 치던 값을 말없이 버리지 않도록 마지막으로 한 번 넘긴다.
  const flush = useRef<() => void>(() => {});
  flush.current = (): void => {
    if (live.current !== null) commit(live.current);
  };
  useEffect(() => () => flush.current(), []);
  return (
    <input
      type="text"
      value={draft ?? value}
      {...(placeholder !== undefined ? { placeholder } : {})}
      onChange={(e) => edit(e.target.value)}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit((e.target as HTMLInputElement).value);
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          drop();
          (e.target as HTMLInputElement).blur();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && draft !== null) {
          e.preventDefault();
          drop();
        }
      }}
    />
  );
}

export function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}): JSX.Element {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/** 단일 계열 비율 막대 — 데이터 끝단만 둥글게, 트랙 위에 */
export function RatioBar({
  ratio,
  color,
  track,
  label,
}: {
  ratio: number;
  color: string;
  track: string;
  label: string;
}): JSX.Element {
  const pct = Number.isFinite(ratio) ? Math.min(100, Math.max(0, ratio * 100)) : 100;
  return (
    <div className="ratio">
      <div className="ratio-track" style={{ background: track }}>
        <div className="ratio-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="ratio-label">{label}</span>
    </div>
  );
}
