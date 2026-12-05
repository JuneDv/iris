import { useMemo, useState } from 'react';
import { exportIfc, ifcSummary } from '../core/export/ifc';
import {
  buildDrawingSet,
  cutList,
  drawingsHtml,
  type Sheet,
} from '../core/export/drawings';
import { useApp } from './store';
import { palette } from './theme';

function download(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const safeName = (s: string): string => s.replace(/[\\/:*?"<>|\s]+/g, '_');

/**
 * 아티팩트 같은 샌드박스 프레임 안에서는 브라우저가 페이지가 시작한 다운로드와
 * window.open 을 막는다. 버튼이 조용히 실패하지 않도록 미리 알린다.
 */
function isEmbedded(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function ExportPanel(): JSX.Element {
  const { design, theme } = useApp();
  const p = palette(theme);
  const [current, setCurrent] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  const sheets: Sheet[] = useMemo(() => buildDrawingSet(design), [design]);
  const rows = useMemo(() => cutList(design.framing.members), [design]);
  const ifcSum = useMemo(() => ifcSummary(design.framing.members), [design]);

  const sheet = sheets[Math.min(current, sheets.length - 1)];
  const embedded = useMemo(() => isEmbedded(), []);
  const base = safeName(design.spec.name);

  const doIfc = (): void => {
    setBusy('ifc');
    try {
      const text = exportIfc(design.spec, design.framing, {
        projectName: design.spec.name,
      });
      download(`${base}.ifc`, text, 'application/x-step');
    } finally {
      setBusy(null);
    }
  };

  const doDrawings = (): void => {
    setBusy('dwg');
    try {
      download(`${base}_골조시공도.html`, drawingsHtml(design, sheets), 'text/html');
    } finally {
      setBusy(null);
    }
  };

  const doCsv = (): void => {
    const head = '모듈,부재,단면,길이(mm),끝 재단,따냄,수량';
    const body = rows
      .map((r) =>
        [r.unitId, r.kind, r.section, r.length, r.cut, r.notch, r.count].join(','),
      )
      .join('\n');
    download(`${base}_부재리스트.csv`, `﻿${head}\n${body}\n`, 'text/csv');
  };

  const openPrint = (): void => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(drawingsHtml(design, sheets));
    w.document.close();
  };

  return (
    <div className="panel-body">
      <section>
        <h3>내보내기</h3>
        {embedded && (
          <p className="note" style={{ color: p.status.warning }}>
            ! 지금은 내장 뷰어 안에서 보고 있습니다. 브라우저가 페이지에서 시작한 파일
            저장을 막기 때문에 아래 버튼이 동작하지 않을 수 있습니다. 파일이 필요하면
            저장소를 받아 <code>npm run dev</code> 로 실행하거나, 이 페이지를 새 탭에서
            열어 주세요.
          </p>
        )}
        <div className="canvas-tools">
          <button type="button" onClick={doIfc} disabled={busy !== null}>
            BIM 모델 (.ifc)
          </button>
          <button type="button" onClick={doDrawings} disabled={busy !== null}>
            도면 세트 (.html)
          </button>
          <button type="button" onClick={openPrint}>
            도면 인쇄 / PDF
          </button>
          <button type="button" onClick={doCsv}>
            부재 리스트 (.csv)
          </button>
        </div>
        <p className="note">
          IFC4 파일은 Revit · ArchiCAD · BIMvision 등에서 열립니다. 모듈은 IfcElementAssembly
          로 묶이고, 부재마다 단면·길이·소속벽·설계의도가 속성으로 붙습니다. 도면은 A3
          가로이며 브라우저 인쇄로 PDF 저장할 수 있습니다.
        </p>
      </section>

      <section>
        <h3>도면 ({sheets.length}장)</h3>
        <div className="field">
          <span className="field-label">도면 선택</span>
          <select
            value={current}
            onChange={(e) => setCurrent(Number(e.target.value))}
            style={{ maxWidth: 230 }}
          >
            {sheets.map((s, i) => (
              <option key={s.id} value={i}>
                {`${s.sheetNo} ${s.title} · ${s.subtitle}`}
              </option>
            ))}
          </select>
        </div>
        {sheet && (
          <>
            <div
              className="sheet-preview"
              style={{ borderColor: p.border }}
              dangerouslySetInnerHTML={{ __html: sheet.svg }}
            />
            <p className="note">
              {sheet.title} · {sheet.subtitle} · 축척 1:{sheet.scale}
            </p>
          </>
        )}
      </section>

      <section>
        <h3>IFC 구성</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th>IFC 엔티티</th>
              <th>개수</th>
            </tr>
          </thead>
          <tbody>
            {ifcSum.map((r) => (
              <tr key={r.entity}>
                <td>{r.entity}</td>
                <td>{r.count}</td>
              </tr>
            ))}
            <tr>
              <td>IfcElementAssembly (모듈)</td>
              <td>{design.modular?.units.length ?? 0}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h3>부재 리스트 ({rows.length}종)</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th>모듈</th>
              <th>부재</th>
              <th>단면</th>
              <th>길이</th>
              <th title="축 직각면에서 돌린 각 — 톱을 이만큼 돌려 자른다">끝 재단</th>
              <th>따냄</th>
              <th>수량</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 80).map((r, i) => (
              <tr key={`${r.unitId}-${r.kind}-${r.section}-${r.length}-${i}`}>
                <td>{r.unitId}</td>
                <td>{r.kind}</td>
                <td>{r.section}</td>
                <td>{r.length}</td>
                <td>{r.cut}</td>
                <td>{r.notch}</td>
                <td>{r.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 80 && (
          <p className="note">앞 80종만 표시했습니다. 전체는 CSV 로 받으세요.</p>
        )}
      </section>

      <section>
        <h3>실시설계로 쓰기 전에</h3>
        <p className="note">
          이 도면은 <strong>골조 시공도</strong> 수준입니다. 실시설계 도면으로 쓰려면 아래가
          더 필요합니다.
        </p>
        <ul className="note" style={{ paddingLeft: 16, margin: 0 }}>
          <li>KDS 원문 대조를 마친 구조계산서와 구조기술사 날인</li>
          <li>기초·앵커 상세, 방수·단열·기밀층 상세, 마감 일람표</li>
          <li>전기·설비 관통부와 간섭 검토</li>
          <li>방화·피난·에너지 관련 법규 검토 도서</li>
          <li>모듈 양중·운송 계획도, 현장 접합 상세</li>
        </ul>
      </section>
    </div>
  );
}
