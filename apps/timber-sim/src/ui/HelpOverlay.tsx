import { useEffect, useState } from 'react';

/**
 * 단축키 한 장 요약 — `?` 또는 F1 로 연다.
 *
 * 기능을 아무리 넣어도 찾지 못하면 없는 것과 같다. 캐드·레빗 쓰던 손이
 * 바로 확인할 수 있도록 한 화면에 모아 둔다 (docs/cheatsheet.md 와 같은 내용).
 */

interface Row {
  k: string;
  v: string;
}

const TOOLS: Row[] = [
  { k: 'Space', v: '선택 (MD)' },
  { k: 'M', v: '이동 (MV)' },
  { k: 'L', v: '벽 (WA)' },
  { k: 'R', v: '사각형 (RE)' },
  { k: 'D', v: '문 (DR)' },
  { k: 'W', v: '창 (WN)' },
  { k: 'O', v: '개구부 (OP)' },
  { k: 'K', v: '나누기 (SL)' },
  { k: 'S', v: '공간 (RM)' },
  { k: 'T', v: '줄자' },
  { k: 'E', v: '지우기 (DE)' },
];

const EDIT: Row[] = [
  { k: 'J', v: '두 벽을 모서리로 잇기 (늘이거나 잘라서)' },
  { k: 'G / Shift+G', v: '좌우 / 상하 뒤집기 (문 열림 방향도 함께)' },
  { k: 'Ctrl+G', v: '좌우 대칭 복사 (벽 두께만큼 띄워)' },
  { k: 'Q / Shift+Q', v: '90° 돌리기 (반시계 / 시계)' },
  { k: 'A / Shift+A', v: '한 줄로 맞추기 (왼쪽·아래 / 오른쪽·위)' },
  { k: '우클릭 ▸ 간격', v: '셋 이상이면 등간격으로 벌리기' },
  { k: 'P', v: '고정 — 고른 벽의 자리·길이를 잠근다 (레빗의 핀). 다시 P 로 풀기' },
  { k: 'Tab', v: '커서 밑에 겹친 후보를 차례로 (Shift+Tab 거꾸로) — 문 밑의 벽까지' },
  { k: 'Ctrl+Shift+M', v: '속성 입히기 — 커서 밑 벽의 역할·단면을 고른 벽들에 (캐드의 MATCHPROP)' },
  { k: 'Ctrl+C / Ctrl+V', v: '떠내기 / 커서 자리에 붙이기' },
  { k: 'Ctrl+Shift+V', v: '같은 자리에 붙이기 (층 복제)' },
  { k: '화살표', v: '격자 한 칸 밀기 (Shift 다섯 칸)' },
  { k: 'Delete', v: '지우기' },
  { k: 'Ctrl+Z / Ctrl+Shift+Z', v: '되돌리기 / 다시 — 무엇을 되돌릴지 상태줄에 ↶ 로 보인다' },
  { k: '우클릭', v: '그 자리에서 할 수 있는 것들' },
];

const DRAG: Row[] = [
  { k: 'Ctrl', v: '복사' },
  { k: 'Shift', v: '구속 바꾸기 (떼어내기 · 직교 해제)' },
  { k: 'Alt', v: '스냅·격자 무시 (모든 끌기 · 모듈 배치까지)' },
  { k: '숫자 + Enter', v: '그 치수로 확정' },
  { k: '복사 직후 3x / 3/', v: '3벌 배열 / 3등분' },
];

const PLAN: Row[] = [
  { k: '벽 더블클릭', v: '같은 줄로 이어지는 토막 모두' },
  { k: '방 안 더블클릭', v: '그 방의 둘레 벽 모두' },
  { k: '고른 벽의 치수 숫자', v: '눌러서 그 자리에서 길이 고치기' },
  { k: '끝점 그립 끌기', v: '길이 바꾸기 (이웃 벽이 따라온다)' },
  { k: '개구부 옆선 그립', v: '폭 바꾸기' },
];

const VIEW: Row[] = [
  { k: 'F', v: '화면 맞춤' },
  { k: '휠 / 가운데 끌기', v: '확대 / 화면 이동' },
  { k: '(3D) 1 2 3 4', v: '등각 · 평면 · 정면 · 측면' },
  { k: '(3D) 0', v: '화면 맞춤' },
];

const SNAP: Row[] = [
  { k: '리본 ▸ 스냅', v: '어떤 스냅을 쓸지 고르기 (캐드의 OSNAP) — Alt 는 한 번만 끄는 길' },
  { k: '○', v: '꼭지점 (끝점)' },
  { k: '△', v: '중간점' },
  { k: '×', v: '교차점 (늘려서 만나는 가상 모서리까지)' },
  { k: '◇', v: '변 위 (벽 선 위 아무 곳)' },
  { k: '□ + 점선', v: '축 정렬 (연장선 · 직교)' },
];

function Block({ title, rows, note }: { title: string; rows: Row[]; note?: string }): JSX.Element {
  return (
    <section className="help-block">
      <h4>{title}</h4>
      <dl>
        {rows.map((r) => (
          <div key={r.k}>
            <dt>{r.k}</dt>
            <dd>{r.v}</dd>
          </div>
        ))}
      </dl>
      {note ? <p className="help-note">{note}</p> : null}
    </section>
  );
}

export function HelpOverlay(): JSX.Element {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.key === '?' || e.key === 'F1') {
        e.preventDefault();
        setOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        className="help-btn"
        title="단축키 (? 또는 F1)"
        onClick={() => setOpen(true)}
      >
        ?
      </button>
      {open && (
        <div className="help-veil" onClick={() => setOpen(false)}>
          <div className="help-card" onClick={(e) => e.stopPropagation()}>
            <div className="help-head">
              <strong>손에 익은 대로 — 단축키 한 장</strong>
              <button type="button" onClick={() => setOpen(false)}>
                닫기 (Esc)
              </button>
            </div>
            <div className="help-cols">
              <Block
                title="도구"
                rows={TOOLS}
                note="한 글자는 즉시, 260ms 안에 한 글자를 더 치면 두 글자 별칭. 끌거나 숫자를 치는 중에는 도구 글자가 먹지 않는다 — Esc 로 먼저 끊는다."
              />
              <Block
                title="고른 뒤"
                rows={EDIT}
                note="뒤집기·돌리기는 고른 것만 옮긴다 — 고르지 않은 이웃 벽과 끝점을 함께 쓰면 거절한다. 방 둘레를 모두 고르거나 Shift 로 끌어 떼어내고 쓴다."
              />
              <Block title="끌면서" rows={DRAG} />
              <Block title="평면 위에서" rows={PLAN} />
              <Block title="화면" rows={VIEW} />
              <Block
                title="스냅 표식"
                rows={SNAP}
                note="M 으로 벽을 잡으면 중심선이 아니라 벽 경계상자의 기준점(꼭지점 4 · 중간점 4)에 물린다."
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
