import { describe, it, expect } from 'vitest';
import { runDesign } from '../src/core/pipeline';
import { buildSpec, DEFAULT_SETTINGS } from '../src/data/settings';
import { exportIfc, ifcGuid, ifcSummary } from '../src/core/export/ifc';
import { buildDrawingSet, cutList, drawingsHtml } from '../src/core/export/drawings';

const moduleDesign = () =>
  runDesign(buildSpec({ ...DEFAULT_SETTINGS, designMode: 'MODULE' }));
const planDesign = () => runDesign(buildSpec(DEFAULT_SETTINGS));

describe('IFC 내보내기', () => {
  const d = moduleDesign();
  const ifc = exportIfc(d.spec, d.framing);

  it('STEP 파일 형식을 갖춘다', () => {
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifc.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'));");
    expect(ifc).toContain('DATA;');
    expect(ifc).toContain('ENDSEC;');
  });

  it('공간 구조가 모두 들어간다', () => {
    for (const t of ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY']) {
      expect(ifc).toContain(t);
    }
    expect(ifc).toContain('IFCUNITASSIGNMENT');
    expect(ifc).toContain('.METRE.');
  });

  it('부재 수만큼 제품이 생긴다', () => {
    const products = (ifc.match(/=IFC(MEMBER|BEAM|COLUMN)\(/g) ?? []).length;
    expect(products).toBe(d.framing.members.length);
  });

  it('모듈이 IfcElementAssembly 로 묶인다', () => {
    const asm = (ifc.match(/=IFCELEMENTASSEMBLY\(/g) ?? []).length;
    expect(asm).toBe(d.modular!.units.length);
  });

  it('부재마다 형상이 붙는다', () => {
    const solids = (ifc.match(/=IFCEXTRUDEDAREASOLID\(/g) ?? []).length;
    expect(solids).toBe(d.framing.members.length);
  });

  it('GUID 는 22자이고 서로 다르다', () => {
    const guids = [...ifc.matchAll(/'([0-9A-Za-z_$]{22})'/g)].map((m) => m[1]!);
    expect(guids.length).toBeGreaterThan(10);
    expect(guids.every((g) => g.length === 22)).toBe(true);
    expect(new Set(guids).size).toBe(guids.length);
  });

  it('GUID 생성은 결정적이다', () => {
    expect(ifcGuid(7)).toBe(ifcGuid(7));
    expect(ifcGuid(7)).not.toBe(ifcGuid(8));
  });

  it('한글은 IFC 확장표기로 인코딩한다', () => {
    expect(ifc).toContain('\\X2\\');
    expect(ifc).toContain('\\X0\\');
    // 원시 한글이 STEP 본문에 그대로 남지 않는다
    const data = ifc.slice(ifc.indexOf('DATA;'));
    expect(/[가-힣]/.test(data)).toBe(false);
  });

  it('기준 검증 상태를 모델에 남긴다', () => {
    expect(ifc).toContain('Pset_KDS');
  });

  it('평면 모드도 내보낼 수 있다', () => {
    const pd = planDesign();
    const out = exportIfc(pd.spec, pd.framing);
    expect(out).toContain('IFCPROJECT');
    expect((out.match(/=IFCEXTRUDEDAREASOLID\(/g) ?? []).length).toBe(
      pd.framing.members.length,
    );
  });

  it('엔티티 집계가 부재 수와 맞는다', () => {
    const sum = ifcSummary(d.framing.members);
    expect(sum.reduce((s, r) => s + r.count, 0)).toBe(d.framing.members.length);
  });
});

describe('도면 출력', () => {
  const d = moduleDesign();
  const sheets = buildDrawingSet(d);

  it('평면·바닥·지붕·벽체 전개도가 나온다', () => {
    const titles = new Set(sheets.map((s) => s.title));
    expect(titles.has('골조 평면도')).toBe(true);
    expect(titles.has('바닥 골조도')).toBe(true);
    expect(titles.has('지붕 골조도')).toBe(true);
    expect(titles.has('벽체 전개도')).toBe(true);
  });

  it('벽마다 전개도가 한 장씩 나온다', () => {
    const wallCount = d.spec.storeys.reduce((n, st) => n + st.walls.length, 0);
    expect(sheets.filter((s) => s.title === '벽체 전개도')).toHaveLength(wallCount);
  });

  it('도면은 A3 가로 SVG 다', () => {
    for (const s of sheets) {
      expect(s.svg.startsWith('<svg')).toBe(true);
      expect(s.svg).toContain('width="420mm"');
      expect(s.svg).toContain('height="297mm"');
      expect(s.svg.trimEnd().endsWith('</svg>')).toBe(true);
    }
  });

  it('모든 도면에 미검증 경고가 들어간다', () => {
    for (const s of sheets) expect(s.svg).toContain('기준 원문 미검증');
  });

  it('축척이 기준 축척 목록에서 선택된다', () => {
    const allowed = new Set([10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 500]);
    for (const s of sheets) expect(allowed.has(s.scale)).toBe(true);
  });

  it('부재 리스트 수량 합이 전체 부재 수와 같다', () => {
    const rows = cutList(d.framing.members);
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe(d.framing.members.length);
  });

  it('인쇄용 HTML 에 모든 도면과 부재 리스트가 들어간다', () => {
    const html = drawingsHtml(d, sheets);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('size: A3 landscape');
    expect((html.match(/class="sheet"/g) ?? []).length).toBe(sheets.length);
    expect(html).toContain('부재 리스트');
  });

  it('XML 특수문자를 이스케이프한다', () => {
    const bad = moduleDesign();
    bad.spec.name = 'A & B <test>';
    const out = buildDrawingSet(bad);
    expect(out[0]!.svg).toContain('A &amp; B &lt;test&gt;');
  });
});
