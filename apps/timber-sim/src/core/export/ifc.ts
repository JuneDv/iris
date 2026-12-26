/**
 * IFC4 내보내기 (STEP Physical File)
 *
 * 생성한 골조를 BIM 모델로 내보낸다. Revit · ArchiCAD · BIMvision · usBIM 등에서 열 수 있다.
 *
 * 구조
 *   IfcProject → IfcSite → IfcBuilding → IfcBuildingStorey
 *   모듈러면 층마다 IfcElementAssembly(모듈)를 두고 부재를 그 안에 넣는다.
 *   부재는 IfcMember / IfcBeam / IfcColumn 으로 구분해 내보낸다.
 *
 * 형상
 *   재단 없는 부재는 IfcRectangleProfileDef 를 축방향으로 밀어낸 IfcExtrudedAreaSolid.
 *   비스듬히 자르거나 따낸 부재는 IfcArbitraryClosedProfileDef(윤곽)를 단면의 한
 *   방향으로 밀어낸다 — 버드마우스 같은 오목 형상까지 그대로 들어간다.
 *   부재 로컬좌표계는 Z = 부재 축, X = 두께(b) 방향으로 잡는다.
 *   따라서 프로파일 XDim = b, YDim = d 이고 밀어낸 깊이 = 부재 길이다.
 *
 * 단위는 m 로 변환한다 (내부 모델은 mm).
 */

import { SECTIONS } from '../lumber';
import { SPECIES_DESIGN_VALUES } from '../lumber';
import type { BuildingSpec, Member, MemberKind } from '../model/types';
import { MEMBER_LABEL } from '../model/types';
import type { BuildingFraming } from '../framing/generate';
import { audit } from '../kds/code-data';
import { ccw, tidyPoly } from '../framing/profile';

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** IFC 압축 GUID (22자). 같은 입력이면 같은 값이 나오도록 결정적으로 만든다. */
export function ifcGuid(seed: number): string {
  let v =
    (BigInt(seed + 1) * 0x9e3779b97f4a7c15n) ^ 0x0123456789abcdeffedcba9876543210n;
  v = (v * 0xbf58476d1ce4e5b9n) & ((1n << 128n) - 1n);
  const out: string[] = [B64[Number(v >> 126n) & 3]!];
  const rest = v & ((1n << 126n) - 1n);
  for (let i = 20; i >= 0; i--) {
    out.push(B64[Number((rest >> BigInt(i * 6)) & 63n)]!);
  }
  return out.join('');
}

/** mm → m, STEP 표기 */
const m3 = (v: number): string => (v / 1000).toFixed(6);
const num = (v: number): string => (Number.isInteger(v) ? `${v}.` : v.toFixed(6));

/** STEP 문자열 이스케이프. 비ASCII는 IFC 확장표기로 바꾼다. */
function str(sRaw: string): string {
  const s = sRaw.replace(/\\/g, '\\\\').replace(/'/g, "''");
  let out = '';
  let buf: string[] = [];
  const flush = (): void => {
    if (buf.length > 0) {
      out += `\\X2\\${buf.join('')}\\X0\\`;
      buf = [];
    }
  };
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 128) {
      flush();
      out += ch;
    } else if (c <= 0xffff) {
      buf.push(c.toString(16).toUpperCase().padStart(4, '0'));
    } else {
      // surrogate pair
      const h = Math.floor((c - 0x10000) / 0x400) + 0xd800;
      const l = ((c - 0x10000) % 0x400) + 0xdc00;
      buf.push(h.toString(16).toUpperCase().padStart(4, '0'));
      buf.push(l.toString(16).toUpperCase().padStart(4, '0'));
    }
  }
  flush();
  return `'${out}'`;
}

/** 부재 종류 → IFC 엔티티 */
function entityOf(kind: MemberKind, axisZ: number): string {
  const vertical = Math.abs(axisZ) > 0.99;
  switch (kind) {
    case 'CORNER_POST':
    case 'END_STUD':
    case 'KING_STUD':
      return 'IFCCOLUMN';
    case 'HEADER':
    case 'JOIST':
    case 'RIM_JOIST':
    case 'RAFTER':
    case 'RIDGE_BOARD':
    case 'CEILING_JOIST':
      return 'IFCBEAM';
    default:
      return vertical ? 'IFCMEMBER' : 'IFCBEAM';
  }
}

/**
 * 재단 윤곽을 IFC 압출면 배치로 옮긴다.
 *
 * 부재 지역좌표는 X = 두께(b), Y = 춤(d), Z = 축방향이다. 우리 윤곽은
 * **단면의 한 축 방향으로** 곧게 관통하므로, 압출축(배치의 Z')을 그 축에
 * 두고 기준축(X')을 부재 축에 두면 그대로 들어간다.
 *
 * IFC 의 `IfcAxis2Placement3D(origin, Axis, RefDirection)` 에서
 * X' = RefDirection, Z' = Axis, Y' = Z' × X' 다. 그래서
 *
 *   extrude 'B' → Z' = (1,0,0), X' = (0,0,1) ⇒ Y' = (0,−1,0)
 *                 Y' 이 춤의 **반대**라 윤곽의 y 를 뒤집는다. 뒤집으면 감김이
 *                 시계방향이 되므로 점 차례도 되돌려 반시계로 맞춘다
 *                 (IFC 는 바깥 윤곽이 반시계여야 한다).
 *   extrude 'D' → Z' = (0,1,0), X' = (0,0,1) ⇒ Y' = (1,0,0) = 두께 방향 그대로
 *
 * 압출은 배치 원점에서 +Z' 로 두께만큼 가므로, 원점을 −두께/2 에 둬 단면
 * 가운데를 맞춘다.
 */
export function ifcCutExtrusion(m: Member): {
  /** 압출면(2D) 윤곽 — 반시계, 닫는 점은 뺀 상태 */
  pts: { x: number; y: number }[];
  /** 배치 원점 (부재 지역좌표) */
  origin: [number, number, number];
  /** 배치 Axis = 압출축 */
  axis: [number, number, number];
  /** 배치 RefDirection */
  ref: [number, number, number];
  /** 압출 길이 */
  depth: number;
} | null {
  if (!m.profile) return null;
  const sec = SECTIONS[m.section];
  if (!sec) return null;
  const alongB = m.profile.extrude === 'B';
  const depth = alongB ? sec.b : sec.d;
  const poly = tidyPoly(ccw(m.profile.outline));
  const pts = alongB ? [...poly].reverse().map((q) => ({ x: q.x, y: -q.y })) : poly;
  return {
    pts,
    origin: alongB ? [-depth / 2, 0, 0] : [0, -depth / 2, 0],
    axis: alongB ? [1, 0, 0] : [0, 1, 0],
    ref: [0, 0, 1],
    depth,
  };
}

/** IFC PredefinedType */
function predefOf(kind: MemberKind, entity: string): string {
  if (entity === 'IFCCOLUMN') return '.COLUMN.';
  if (entity === 'IFCBEAM') return '.BEAM.';
  switch (kind) {
    case 'STUD':
    case 'CRIPPLE_TOP':
    case 'CRIPPLE_BOTTOM':
    case 'TRIMMER':
      return '.STUD.';
    case 'TOP_PLATE':
    case 'BOTTOM_PLATE':
    case 'SILL':
      return '.PLATE.';
    default:
      return '.MEMBER.';
  }
}

class Step {
  private lines: string[] = [];
  private id = 0;

  add(body: string): number {
    this.id += 1;
    this.lines.push(`#${this.id}=${body};`);
    return this.id;
  }

  get text(): string {
    return this.lines.join('\n');
  }

  get count(): number {
    return this.id;
  }
}

export interface IfcOptions {
  projectName?: string;
  author?: string;
  organization?: string;
}

export function exportIfc(
  spec: BuildingSpec,
  framing: BuildingFraming,
  opts: IfcOptions = {},
): string {
  const s = new Step();
  let guidSeed = 0;
  const gid = (): string => ifcGuid(guidSeed++);

  // ── 기본 자원 ────────────────────────────────────────────
  const person = s.add(`IFCPERSON($,${str(opts.author ?? 'designer')},$,$,$,$,$,$)`);
  const org = s.add(`IFCORGANIZATION($,${str(opts.organization ?? 'timber-sim')},$,$,$)`);
  const pando = s.add(`IFCPERSONANDORGANIZATION(#${person},#${org},$)`);
  const app = s.add(
    `IFCAPPLICATION(#${org},${str('0.1.0')},${str('timber-sim')},${str('timber-sim')})`,
  );
  const stamp = Math.floor(Date.now() / 1000);
  const owner = s.add(
    `IFCOWNERHISTORY(#${pando},#${app},$,.ADDED.,$,#${pando},#${app},${stamp})`,
  );

  const origin = s.add('IFCCARTESIANPOINT((0.,0.,0.))');
  const dirZ = s.add('IFCDIRECTION((0.,0.,1.))');
  const dirX = s.add('IFCDIRECTION((1.,0.,0.))');
  const axisWCS = s.add(`IFCAXIS2PLACEMENT3D(#${origin},#${dirZ},#${dirX})`);

  const ctx = s.add(
    `IFCGEOMETRICREPRESENTATIONCONTEXT($,${str('Model')},3,1.E-05,#${axisWCS},$)`,
  );
  const bodyCtx = s.add(
    `IFCGEOMETRICREPRESENTATIONSUBCONTEXT(${str('Body')},${str('Model')},*,*,*,*,#${ctx},$,.MODEL_VIEW.,$)`,
  );

  const uLen = s.add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)');
  const uArea = s.add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)');
  const uVol = s.add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)');
  const uAng = s.add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)');
  const units = s.add(`IFCUNITASSIGNMENT((#${uLen},#${uArea},#${uVol},#${uAng}))`);

  const project = s.add(
    `IFCPROJECT(${str(gid())},#${owner},${str(opts.projectName ?? spec.name)},$,$,$,$,(#${ctx}),#${units})`,
  );

  // ── 재료 ─────────────────────────────────────────────────
  const speciesName = SPECIES_DESIGN_VALUES[spec.material.species].nameKo;
  const material = s.add(
    `IFCMATERIAL(${str(`${speciesName} ${spec.material.grade}`)},${str('구조용 제재목')},${str('Wood')})`,
  );

  // ── 공간 구조 ────────────────────────────────────────────
  const sitePl = s.add(`IFCLOCALPLACEMENT($,#${axisWCS})`);
  const site = s.add(
    `IFCSITE(${str(gid())},#${owner},${str('대지')},$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`,
  );
  const bldgPl = s.add(`IFCLOCALPLACEMENT(#${sitePl},#${axisWCS})`);
  const building = s.add(
    `IFCBUILDING(${str(gid())},#${owner},${str(spec.name)},$,$,#${bldgPl},$,$,.ELEMENT.,$,$,$)`,
  );

  const ordered = [...spec.storeys].sort((a, b) => a.index - b.index);
  const storeyIds: number[] = [];
  const storeyPl: number[] = [];

  for (const st of ordered) {
    const p = s.add(`IFCCARTESIANPOINT((0.,0.,${m3(st.elevation)}))`);
    const ax = s.add(`IFCAXIS2PLACEMENT3D(#${p},#${dirZ},#${dirX})`);
    const pl = s.add(`IFCLOCALPLACEMENT(#${bldgPl},#${ax})`);
    const id = s.add(
      `IFCBUILDINGSTOREY(${str(gid())},#${owner},${str(st.name)},$,$,#${pl},$,$,.ELEMENT.,${num(
        st.elevation / 1000,
      )})`,
    );
    storeyIds.push(id);
    storeyPl.push(pl);
  }

  s.add(`IFCRELAGGREGATES(${str(gid())},#${owner},$,$,#${project},(#${site}))`);
  s.add(`IFCRELAGGREGATES(${str(gid())},#${owner},$,$,#${site},(#${building}))`);
  s.add(
    `IFCRELAGGREGATES(${str(gid())},#${owner},$,$,#${building},(${storeyIds
      .map((i) => `#${i}`)
      .join(',')}))`,
  );

  // ── 부재 ─────────────────────────────────────────────────
  const storeyIndexOf = new Map(ordered.map((st, i) => [st.index, i]));
  /** 층 → 유닛 → 부재 ifc id */
  const perStoreyLoose = new Map<number, number[]>();
  const perAssembly = new Map<string, { storey: number; ids: number[] }>();
  const allProductIds: number[] = [];

  for (const mem of framing.members) {
    const si = storeyIndexOf.get(mem.storey) ?? 0;
    const st = ordered[si];
    const parentPl = storeyPl[si] ?? bldgPl;
    const zBase = st ? st.elevation : 0;
    const sec = SECTIONS[mem.section];
    if (!sec) continue;

    // 로컬좌표계: Z = 부재 축, X = 두께(b) 방향
    const loc = s.add(
      `IFCCARTESIANPOINT((${m3(mem.origin.x)},${m3(mem.origin.y)},${m3(
        mem.origin.z - zBase,
      )}))`,
    );
    const az = s.add(
      `IFCDIRECTION((${num(mem.axis.x)},${num(mem.axis.y)},${num(mem.axis.z)}))`,
    );
    const ax = s.add(
      `IFCDIRECTION((${num(mem.faceNormal.x)},${num(mem.faceNormal.y)},${num(
        mem.faceNormal.z,
      )}))`,
    );
    const place3d = s.add(`IFCAXIS2PLACEMENT3D(#${loc},#${az},#${ax})`);
    const objPl = s.add(`IFCLOCALPLACEMENT(#${parentPl},#${place3d})`);

    /**
     * 재단이 없으면 단면 직사각형을 축방향으로 밀어낸다 (IFC 에서 가장 가벼운
     * 표현이고, 받는 쪽이 단면 치수를 그대로 읽는다).
     *
     * 비스듬히 자르거나 따낸 부재는 윤곽을 **단면의 한 방향으로** 밀어낸다.
     * 축방향 압출로는 버드마우스 같은 오목 형상을 담을 수 없는데, 우리 윤곽은
     * 이미 그 방향으로 곧게 관통하므로 압출축만 바꾸면 그대로 들어간다.
     */
    let solid: number;
    if (!mem.profile) {
      const p2 = s.add('IFCCARTESIANPOINT((0.,0.))');
      const d2 = s.add('IFCDIRECTION((1.,0.))');
      const place2d = s.add(`IFCAXIS2PLACEMENT2D(#${p2},#${d2})`);
      const profile = s.add(
        `IFCRECTANGLEPROFILEDEF(.AREA.,${str(sec.nominal)},#${place2d},${m3(sec.b)},${m3(
          sec.d,
        )})`,
      );
      const extrudeOrigin = s.add('IFCCARTESIANPOINT((0.,0.,0.))');
      const extrudeAxis = s.add(`IFCAXIS2PLACEMENT3D(#${extrudeOrigin},$,$)`);
      const extrudeDir = s.add('IFCDIRECTION((0.,0.,1.))');
      solid = s.add(
        `IFCEXTRUDEDAREASOLID(#${profile},#${extrudeAxis},#${extrudeDir},${m3(mem.length)})`,
      );
    } else {
      const ex = ifcCutExtrusion(mem)!;
      const ids = [...ex.pts, ex.pts[0]!].map((q) =>
        s.add(`IFCCARTESIANPOINT((${m3(q.x)},${m3(q.y)}))`),
      );
      const line = s.add(`IFCPOLYLINE((${ids.map((i) => `#${i}`).join(',')}))`);
      const profile = s.add(
        `IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,${str(`${sec.nominal} 재단`)},#${line})`,
      );
      const extrudeOrigin = s.add(
        `IFCCARTESIANPOINT((${ex.origin.map((v) => m3(v)).join(',')}))`,
      );
      const axisDir = s.add(`IFCDIRECTION((${ex.axis.map((v) => num(v)).join(',')}))`);
      const refDir = s.add(`IFCDIRECTION((${ex.ref.map((v) => num(v)).join(',')}))`);
      const extrudeAxis = s.add(
        `IFCAXIS2PLACEMENT3D(#${extrudeOrigin},#${axisDir},#${refDir})`,
      );
      const extrudeDir = s.add('IFCDIRECTION((0.,0.,1.))');
      solid = s.add(
        `IFCEXTRUDEDAREASOLID(#${profile},#${extrudeAxis},#${extrudeDir},${m3(ex.depth)})`,
      );
    }
    const shapeRep = s.add(
      `IFCSHAPEREPRESENTATION(#${bodyCtx},${str('Body')},${str('SweptSolid')},(#${solid}))`,
    );
    const prodShape = s.add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRep}))`);

    const entity = entityOf(mem.kind, mem.axis.z);
    const label = MEMBER_LABEL[mem.kind];
    const product = s.add(
      `${entity}(${str(gid())},#${owner},${str(`${label} ${sec.nominal}`)},${str(
        mem.note ?? '',
      )},${str(mem.kind)},#${objPl},#${prodShape},${str(mem.id)},${predefOf(
        mem.kind,
        entity,
      )})`,
    );
    allProductIds.push(product);

    // 속성집합
    const pv: number[] = [];
    pv.push(
      s.add(
        `IFCPROPERTYSINGLEVALUE(${str('부재종류')},$,IFCLABEL(${str(label)}),$)`,
      ),
    );
    pv.push(
      s.add(`IFCPROPERTYSINGLEVALUE(${str('단면')},$,IFCLABEL(${str(sec.nominal)}),$)`),
    );
    pv.push(
      s.add(
        `IFCPROPERTYSINGLEVALUE(${str('실치수')},$,IFCLABEL(${str(
          `${sec.b}×${sec.d}`,
        )}),$)`,
      ),
    );
    pv.push(
      s.add(
        `IFCPROPERTYSINGLEVALUE(${str('길이')},$,IFCLENGTHMEASURE(${m3(mem.length)}),$)`,
      ),
    );
    if (mem.wallId) {
      pv.push(
        s.add(`IFCPROPERTYSINGLEVALUE(${str('소속벽')},$,IFCLABEL(${str(mem.wallId)}),$)`),
      );
    }
    if (mem.unitId) {
      pv.push(
        s.add(`IFCPROPERTYSINGLEVALUE(${str('모듈')},$,IFCLABEL(${str(mem.unitId)}),$)`),
      );
    }
    if (mem.note) {
      pv.push(
        s.add(`IFCPROPERTYSINGLEVALUE(${str('설계의도')},$,IFCTEXT(${str(mem.note)}),$)`),
      );
    }
    const pset = s.add(
      `IFCPROPERTYSET(${str(gid())},#${owner},${str('Pset_경량목구조_부재')},$,(${pv
        .map((i) => `#${i}`)
        .join(',')}))`,
    );
    s.add(
      `IFCRELDEFINESBYPROPERTIES(${str(gid())},#${owner},$,$,(#${product}),#${pset})`,
    );

    if (mem.unitId) {
      const key = mem.unitId;
      const slot = perAssembly.get(key) ?? { storey: si, ids: [] };
      slot.ids.push(product);
      perAssembly.set(key, slot);
    } else {
      const list = perStoreyLoose.get(si) ?? [];
      list.push(product);
      perStoreyLoose.set(si, list);
    }
  }

  // 재료 연결
  if (allProductIds.length > 0) {
    // 한 줄이 너무 길어지지 않게 나눈다
    for (let i = 0; i < allProductIds.length; i += 200) {
      const chunk = allProductIds.slice(i, i + 200);
      s.add(
        `IFCRELASSOCIATESMATERIAL(${str(gid())},#${owner},$,$,(${chunk
          .map((x) => `#${x}`)
          .join(',')}),#${material})`,
      );
    }
  }

  // ── 모듈 = IfcElementAssembly ────────────────────────────
  const assemblyIdsByStorey = new Map<number, number[]>();
  for (const [unitId, slot] of perAssembly) {
    const parentPl = storeyPl[slot.storey] ?? bldgPl;
    const pl = s.add(`IFCLOCALPLACEMENT(#${parentPl},#${axisWCS})`);
    const asm = s.add(
      `IFCELEMENTASSEMBLY(${str(gid())},#${owner},${str(`모듈 ${unitId}`)},$,${str(
        'MODULE',
      )},#${pl},$,${str(unitId)},.FACTORY.,.NOTDEFINED.)`,
    );
    s.add(
      `IFCRELAGGREGATES(${str(gid())},#${owner},$,$,#${asm},(${slot.ids
        .map((i) => `#${i}`)
        .join(',')}))`,
    );
    const list = assemblyIdsByStorey.get(slot.storey) ?? [];
    list.push(asm);
    assemblyIdsByStorey.set(slot.storey, list);
  }

  // ── 공간 포함 관계 ───────────────────────────────────────
  for (let i = 0; i < storeyIds.length; i++) {
    const contained = [
      ...(assemblyIdsByStorey.get(i) ?? []),
      ...(perStoreyLoose.get(i) ?? []),
    ];
    if (contained.length === 0) continue;
    for (let k = 0; k < contained.length; k += 400) {
      const chunk = contained.slice(k, k + 400);
      s.add(
        `IFCRELCONTAINEDINSPATIALSTRUCTURE(${str(gid())},#${owner},$,$,(${chunk
          .map((x) => `#${x}`)
          .join(',')}),#${storeyIds[i]})`,
      );
    }
  }

  // ── 건물 속성: 기준 검증 상태 경고 ───────────────────────
  {
    const a = audit();
    const props = [
      s.add(
        `IFCPROPERTYSINGLEVALUE(${str('KDS_원문검증')},$,IFCINTEGER(${
          a.counts['code-verified'] ?? 0
        }),$)`,
      ),
      s.add(
        `IFCPROPERTYSINGLEVALUE(${str('KDS_2차출처')},$,IFCINTEGER(${
          a.counts['secondary-source'] ?? 0
        }),$)`,
      ),
      s.add(
        `IFCPROPERTYSINGLEVALUE(${str('KDS_실무관행값')},$,IFCINTEGER(${
          a.counts['practice-default'] ?? 0
        }),$)`,
      ),
      s.add(
        `IFCPROPERTYSINGLEVALUE(${str('경고')},$,IFCTEXT(${str(
          '기준 원문 대조가 끝나지 않은 값에 의존한 모델이다. ' +
            '구조기술사 검토 없이 실무 설계근거로 쓸 수 없다.',
        )}),$)`,
      ),
    ];
    const pset = s.add(
      `IFCPROPERTYSET(${str(gid())},#${owner},${str('Pset_KDS_검증상태')},$,(${props
        .map((i) => `#${i}`)
        .join(',')}))`,
    );
    s.add(
      `IFCRELDEFINESBYPROPERTIES(${str(gid())},#${owner},$,$,(#${building}),#${pset})`,
    );
  }

  const now = new Date().toISOString().replace(/\.\d+Z$/, '');
  const header = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');`,
    `FILE_NAME(${str(`${spec.name}.ifc`)},'${now}',(${str(
      opts.author ?? 'designer',
    )}),(${str(opts.organization ?? 'timber-sim')}),'timber-sim','timber-sim','');`,
    `FILE_SCHEMA(('IFC4'));`,
    'ENDSEC;',
    'DATA;',
  ].join('\n');

  return `${header}\n${s.text}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/** 부재 종류별 IFC 엔티티 집계 — 내보내기 요약용 */
export function ifcSummary(members: Member[]): { entity: string; count: number }[] {
  const map = new Map<string, number>();
  for (const m of members) {
    const e = entityOf(m.kind, m.axis.z);
    map.set(e, (map.get(e) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([entity, count]) => ({ entity, count }))
    .sort((a, b) => b.count - a.count);
}
