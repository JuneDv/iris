import { describe, it, expect } from 'vitest';
import { runDesign } from '../src/core/pipeline';
import { buildSpec, DEFAULT_SETTINGS } from '../src/data/settings';
import { exportIfc, ifcCutExtrusion, ifcGuid, ifcSummary } from '../src/core/export/ifc';
import { ccw, hasNotch, tidyPoly } from '../src/core/framing/profile';
import { SECTIONS } from '../src/core/lumber';
import { buildDrawingSet, cutList, drawingsHtml, SCALES } from '../src/core/export/drawings';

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
    const allowed = new Set(SCALES);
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

  it('벽 기호가 길면 원 대신 알약으로 그린다 (글자가 넘치지 않게)', () => {
    const plan = buildDrawingSet(planDesign());
    const sheet = plan.find((s) => s.title === '골조 평면도')!;
    // 스케치/평면 모드의 벽 이름(w14 같은)은 두 글자를 넘으므로 알약(rect rx)이다
    const tags = [...sheet.svg.matchAll(/class="t25" text-anchor="middle">([^<]+)</g)].map(
      (m) => m[1]!,
    );
    const long = tags.filter((t) => /^w\d+$/.test(t));
    expect(long.length).toBeGreaterThan(0);
    // 층 꼬리표(_1F)는 떼어 낸다
    expect(long.some((t) => t.includes('_'))).toBe(false);
    expect(sheet.svg).toContain('rx="1.9"');
  });

  it('외벽 개구부 위치가 평면에 치수 사슬로 들어간다', () => {
    const plan = buildDrawingSet(planDesign());
    const sheet = plan.find((s) => s.title === '골조 평면도')!;
    // 기본 평면의 남쪽 외벽: 문 900@900, 창 1800@5200 (벽 길이 8000)
    // → 사슬 900 · 900 · 3400 · 1800 · 1000
    const labels = [...sheet.svg.matchAll(/class="t25" text-anchor="middle"[^>]*>(\d+)</g)].map(
      (m) => Number(m[1]),
    );
    for (const want of [900, 3400, 1800, 1000]) {
      expect(labels).toContain(want);
    }
    // 내벽(x=4000 의 문 달린 벽)은 적지 않는다 — 평면이 숫자로 덮인다
    // 그 벽의 사슬에만 나올 값(2400)이 없어야 한다
    expect(labels).not.toContain(2400);
    expect(sheet.svg).toContain('안쪽 치수 = 개구부 위치');
  });

  it('XML 특수문자를 이스케이프한다', () => {
    const bad = moduleDesign();
    bad.spec.name = 'A & B <test>';
    const out = buildDrawingSet(bad);
    expect(out[0]!.svg).toContain('A &amp; B &lt;test&gt;');
  });
});

describe('접합부·개구부 상세도', () => {
  const d = runDesign(buildSpec(DEFAULT_SETTINGS));
  const sheets = buildDrawingSet(d);
  const details = sheets.filter((s) => s.id.startsWith('detail-'));

  it('쓰인 접합부 공법마다 상세도가 한 장씩 나온다', () => {
    const kinds = new Set(
      d.framing.junctions
        .filter((j) => j.kind === 'CORNER' || j.kind === 'TEE')
        .map((j) => `${j.kind}|${j.detail ?? '-'}`),
    );
    const junctionSheets = details.filter((s) => /^detail-J/.test(s.id));
    expect(junctionSheets.length).toBe(kinds.size);
  });

  it('문과 창 상세가 각각 나온다', () => {
    expect(details.some((s) => s.title.includes('문 개구부'))).toBe(true);
    expect(details.some((s) => s.title.includes('창 개구부'))).toBe(true);
  });

  it('전단벽·깔도리·벽체구성 상세가 들어간다', () => {
    expect(details.some((s) => s.title === '전단벽 상세')).toBe(true);
    expect(details.some((s) => s.title.includes('깔도리'))).toBe(true);
    expect(details.some((s) => s.title === '벽체 구성 상세')).toBe(true);
  });

  it('상세도에 표준상세 출처가 적힌다', () => {
    const corner = details.find((s) => s.title.includes('코너'))!;
    expect(corner.svg).toContain('D830.08');
    expect(corner.svg).toContain('2차출처');
  });

  it('상세도는 1:20 보다 크게 그린다', () => {
    for (const s of details.filter((x) => /^detail-(J|ws|topplate)/.test(x.id))) {
      expect(s.scale).toBeLessThanOrEqual(20);
    }
  });

  it('평면도가 상세도를 번호로 호출한다', () => {
    const plan = sheets.find((s) => s.id.startsWith('plan-'))!;
    expect(plan.svg).toContain('상세도 호출');
    expect(plan.svg).toMatch(/DT-\d/);
    expect(plan.svg).toMatch(/A-D\d\d/);
  });

  it('상세도의 치수는 실제 부재에서 나온다', () => {
    // 2×6 외벽이면 벽체 구성 상세의 총두께가 140 + 덮개 + 석고
    const ws = details.find((s) => s.id === 'detail-ws-w3_1F')!;
    expect(ws.subtitle).toContain('2×6');
    expect(ws.subtitle).toContain('164'); // 140 + 11 + 12.5 → 반올림
  });
});

describe('도면번호', () => {
  const d = runDesign(buildSpec(DEFAULT_SETTINGS));
  const sheets = buildDrawingSet(d);

  it('상세도는 A-D 계열, 나머지는 A- 계열로 따로 센다', () => {
    const details = sheets.filter((s) => s.id.startsWith('detail-'));
    const rest = sheets.filter((s) => !s.id.startsWith('detail-'));
    expect(details.every((s) => /^A-D\d\d$/.test(s.sheetNo))).toBe(true);
    expect(rest.every((s) => /^A-\d{3}$/.test(s.sheetNo))).toBe(true);
  });

  it('도면번호가 겹치지 않는다', () => {
    const nos = sheets.map((s) => s.sheetNo);
    expect(new Set(nos).size).toBe(nos.length);
  });

  it('표제란의 도면번호와 목록의 도면번호가 같다', () => {
    for (const s of sheets) expect(s.svg).toContain(`도면번호 ${s.sheetNo}`);
  });
});

describe('IFC — 비스듬히 자른 부재', () => {
  const d = runDesign(
    buildSpec({
      ...DEFAULT_SETTINGS,
      roofKind: 'GABLE',
      pitch: 0.5,
      rafterSection: '2x8',
    }),
  );
  const cut = d.framing.members.filter((m) => m.profile);

  it('맞배지붕이면 재단된 부재가 생긴다', () => {
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.some((m) => m.kind === 'RAFTER' && hasNotch(m))).toBe(true);
  });

  it('재단된 부재는 윤곽 압출로, 나머지는 직사각 단면으로 나간다', () => {
    const ifc = exportIfc(d.spec, d.framing);
    const arb = (ifc.match(/=IFCARBITRARYCLOSEDPROFILEDEF\(/g) ?? []).length;
    const rect = (ifc.match(/=IFCRECTANGLEPROFILEDEF\(/g) ?? []).length;
    expect(arb).toBe(cut.length);
    expect(rect).toBe(d.framing.members.length - cut.length);
    // 닫힌 윤곽이어야 한다 — IfcPolyline 의 첫 점과 끝 점이 같다
    expect(ifc).toContain('IFCPOLYLINE(');
  });

  /**
   * IFC 배치를 그대로 되짚어 부재 지역좌표를 복원한다.
   *
   * `IfcAxis2Placement3D(origin, Axis, RefDirection)` 에서 X' = RefDirection,
   * Z' = Axis, Y' = Z' × X' 이고, 윤곽 점 (x, y) 는
   * origin + x·X' + y·Y' 에 놓인다. 여기에 압출 방향으로 0 ~ depth 를 더한
   * 것이 부재 지역좌표다. 그것이 우리 윤곽과 같은 자리를 가리켜야 한다.
   */
  it('IFC 로 내보낸 윤곽이 부재 형상과 같은 자리를 가리킨다', () => {
    for (const m of cut.slice(0, 8)) {
      const ex = ifcCutExtrusion(m)!;
      const sec = SECTIONS[m.section]!;
      const cr = (a: number[], b: number[]): number[] => [
        a[1]! * b[2]! - a[2]! * b[1]!,
        a[2]! * b[0]! - a[0]! * b[2]!,
        a[0]! * b[1]! - a[1]! * b[0]!,
      ];
      const yAxis = cr(ex.axis, ex.ref);
      // 되짚은 지역좌표 (X = 두께 b, Y = 춤 d, Z = 축방향)
      const got = ex.pts.map((q) =>
        [0, 1, 2].map(
          (i) => ex.origin[i]! + q.x * ex.ref[i]! + q.y * yAxis[i]!,
        ),
      );
      // 우리 윤곽에서 기대하는 자리 — 압출 시작면(−두께/2)
      const alongB = m.profile!.extrude === 'B';
      const want = tidyPoly(ccw(m.profile!.outline)).map((q) =>
        alongB ? [-sec.b / 2, q.y, q.x] : [q.y, -sec.d / 2, q.x],
      );
      // 차례는 뒤집혔을 수 있으므로 점 집합으로 견준다
      const key = (p: number[]): string => p.map((v) => Math.round(v * 100)).join(',');
      expect(new Set(got.map(key))).toEqual(new Set(want.map(key)));
      // 압출 길이는 단면 한 변이다
      expect(ex.depth).toBeCloseTo(alongB ? sec.b : sec.d, 6);
    }
  });

  it('재단 목록에 각도와 따냄이 적힌다', () => {
    const rows = cutList(d.framing.members);
    const rafter = rows.find((r) => r.kind === '서까래');
    expect(rafter).toBeTruthy();
    // 물매 0.5 → 플럼컷은 축 직각면에서 atan(0.5) = 26.6°
    expect(rafter!.cut).toContain('26.6°');
    expect(rafter!.notch).toBe('버드마우스');
    const stud = rows.find((r) => r.kind === '스터드');
    expect(stud!.cut).toBe('직각');
  });
});
