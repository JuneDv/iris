/**
 * 접합부·개구부 상세도
 *
 * 평면만 그려서는 현장에서 못 짓는다. 코너에 스터드를 몇 본 어떻게 세우는지,
 * 개구부 위에 헤더를 몇 겹 올리고 트리머를 몇 본 받치는지, 전단벽 판재를
 * 어디에 못질하는지가 상세도에 나와야 한다.
 *
 * 여기서 그리는 상세는 전부 **실제 생성된 골조 부재에서 뽑아낸 것**이다.
 * 표준상세집 도면을 베껴 그리는 게 아니라, 이 모델이 실제로 만들어 낸
 * 부재의 좌표와 단면을 1:5 로 옮긴다. 그래서 설정을 바꾸면 상세도도 바뀐다.
 *
 * 각 상세에는 캐나다우드 표준상세의 도면번호를 적어 둔다. 그 도면에서 읽은
 * 수치(못 규격·간격 등)를 쓰고 있다는 뜻이고, 기준 원문이 아니므로
 * 출처 등급은 2차출처다.
 *
 *   DT-1  코너 상세 (평면)       — 쓰이는 코너 공법마다 한 장
 *   DT-2  T 교차 상세 (평면)
 *   DT-3  개구부 상세 (입면)     — 문 / 창
 *   DT-4  전단벽 상세 (입면)     — 판재 배치 · 못박기 · 홀드다운 · 앵커볼트
 *   DT-5  깔도리 이음 상세 (평면)
 *   DT-6  벽체 구성 상세 (단면)
 */

import { SECTIONS } from '../lumber';
import { ANCHORAGE, DETAIL, JUNCTION, NAILING_SCHEDULE, SHEAR_WALL, WALL } from '../kds/code-data';
import { MEMBER_LABEL, type Junction, type Member, type WallSpec } from '../model/types';

/** 접합부 공법 이름 — 도면에 적는 한글 표기 */
const DETAIL_LABEL: Record<string, string> = {
  THREE_STUD: '3-스터드 코너',
  CALIFORNIA: '캘리포니아 코너',
  TWO_STUD_CLIP: '2-스터드 + 석고보드 클립',
  TWO_STUD_BLOCKING: '2-스터드 + 블록킹 (D830.08 ③)',
  NAILER: '백커 / 네일러 (D712 · D731)',
  BUILT_UP_POST: '3겹 조립 기둥 (사내 모듈러 표준)',
  DOUBLE_STUD: '이중 스터드',
  LADDER_BLOCKING: '래더 블로킹',
};
import { wallDirection, wallLength, wallThickness } from '../model/geometry';
import type { DesignResult } from '../pipeline';
import {
  AREA,
  esc,
  frame,
  pickScale,
  type Sheet,
  type Tx,
} from './drawings';
import { wallElevationRects } from './drawings';

// ─────────────────────────────────────────────────────────────
// 작도 조각
// ─────────────────────────────────────────────────────────────

const f2 = (v: number): string => v.toFixed(2);

/** 목재 단면 — 테두리 + 대각선 두 줄 (제재목 단면 관용 표기) */
function lumberSection(
  tx: Tx,
  corners: { x: number; y: number }[],
  opts: { emphasis?: boolean } = {},
): string {
  const pts = corners.map((c) => tx.p(c.x, c.y));
  const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${f2(x)} ${f2(y)}`).join(' ') + ' Z';
  const [a, b, c2] = pts;
  const cross =
    a && b && c2 && pts[3]
      ? `<line x1="${f2(a[0])}" y1="${f2(a[1])}" x2="${f2(c2[0])}" y2="${f2(c2[1])}" class="ln thin"/>` +
        `<line x1="${f2(b[0])}" y1="${f2(b[1])}" x2="${f2(pts[3]![0])}" y2="${f2(
          pts[3]![1],
        )}" class="ln thin"/>`
      : '';
  return `<path d="${d}" class="ln ${opts.emphasis ? 'thick' : 'med'}"/>${cross}`;
}

/** 수직부재(스터드·포스트)의 평면 단면 네 귀퉁이 */
function studCorners(m: Member): { x: number; y: number }[] {
  const sec = SECTIONS[m.section];
  if (!sec) return [];
  // faceNormal = 두께(b) 방향, 그에 직교하는 평면 방향 = 춤(d) 방향
  const nx = m.faceNormal.x;
  const ny = m.faceNormal.y;
  const px = -ny;
  const py = nx;
  const hb = sec.b / 2;
  const hd = sec.d / 2;
  const cx = m.origin.x;
  const cy = m.origin.y;
  return [
    { x: cx + nx * hb + px * hd, y: cy + ny * hb + py * hd },
    { x: cx + nx * hb - px * hd, y: cy + ny * hb - py * hd },
    { x: cx - nx * hb - px * hd, y: cy - ny * hb - py * hd },
    { x: cx - nx * hb + px * hd, y: cy - ny * hb + py * hd },
  ];
}

/** 지시선 — 모델 좌표의 한 점에서 용지 좌표로 꺾어 나가 글자를 단다 */
function leader(
  tx: Tx,
  at: { x: number; y: number },
  dx: number,
  dy: number,
  text: string,
  anchor: 'start' | 'end' = 'start',
): string {
  const [x, y] = tx.p(at.x, at.y);
  const ex = x + dx;
  const ey = y + dy;
  const tail = anchor === 'start' ? 5 : -5;
  return `<g>
<circle cx="${f2(x)}" cy="${f2(y)}" r="0.5" fill="#191919"/>
<polyline points="${f2(x)},${f2(y)} ${f2(ex)},${f2(ey)} ${f2(ex + tail)},${f2(ey)}" class="ln thin"/>
<text x="${f2(ex + tail + (anchor === 'start' ? 1 : -1))}" y="${f2(ey - 0.8)}" class="t25" text-anchor="${anchor}">${esc(
    text,
  )}</text>
</g>`;
}

/** 오른쪽에 가지런히 세우는 지시선 기둥. 서로 겹치지 않게 아래로 민다. */
function labelColumn(
  rows: { px: number; py: number; head: string; sub: string }[],
): string {
  const colX = AREA.x + AREA.w * DRAW_W + 20;
  const lo = AREA.y + 12;
  const hi = AREA.y + AREA.h - 30;
  const sorted = [...rows].sort((a, b) => a.py - b.py);
  let prev = -Infinity;
  return sorted
    .map((r) => {
      const ty = Math.min(hi, Math.max(lo, Math.max(r.py, prev + 9)));
      prev = ty;
      return `<g>
<circle cx="${f2(r.px)}" cy="${f2(r.py)}" r="0.6" fill="#191919"/>
<polyline points="${f2(r.px)},${f2(r.py)} ${f2(colX - 10)},${f2(ty)} ${f2(colX)},${f2(
        ty,
      )}" class="ln thin"/>
<text x="${f2(colX + 1.5)}" y="${f2(ty - 0.8)}" class="t3">${esc(r.head)}</text>
<text x="${f2(colX + 1.5)}" y="${f2(ty + 3)}" class="t25 mut">${esc(r.sub)}</text>
</g>`;
    })
    .join('\n');
}

/** 그림이 용지 밖으로 넘치지 않게 자른다 */
function clipped(id: string, inner: string): string {
  const w = AREA.w * DRAW_W + 12;
  return `<clipPath id="${id}"><rect x="${f2(AREA.x + 1)}" y="${f2(AREA.y + 1)}" width="${f2(
    w,
  )}" height="${f2(AREA.h - 14)}"/></clipPath>
<g clip-path="url(#${id})">${inner}</g>`;
}

/** 상세 번호 풍선 */
function bubble(x: number, y: number, no: string, caption: string): string {
  return `<g>
<circle cx="${f2(x)}" cy="${f2(y)}" r="4" class="ln med" fill="#fff"/>
<text x="${f2(x)}" y="${f2(y + 1.4)}" class="t4" text-anchor="middle">${esc(no)}</text>
<line x1="${f2(x + 4)}" y1="${f2(y)}" x2="${f2(x + 52)}" y2="${f2(y)}" class="ln thin"/>
<text x="${f2(x + 6)}" y="${f2(y - 1.2)}" class="t3">${esc(caption)}</text>
</g>`;
}

/** 오른쪽 아래 주기 블록 */
function notes(lines: string[], source: string): string {
  const x = AREA.x + 2;
  const y0 = AREA.y + AREA.h - lines.length * 3.6 - 6;
  const body = lines
    .map((t, i) => `<text x="${f2(x + 2)}" y="${f2(y0 + 5 + i * 3.6)}" class="t25">· ${esc(t)}</text>`)
    .join('\n');
  return `<g>
<text x="${f2(x)}" y="${f2(y0)}" class="t3">주기</text>
${body}
<text x="${f2(x)}" y="${f2(y0 + 5 + lines.length * 3.6 + 1)}" class="t2 mut">출처 ${esc(
    source,
  )} · 2차출처 (기준 원문 미검증)</text>
</g>`;
}

/** 모델 좌표 범위를 상세 영역에 맞춰 축척을 고르고 변환기를 만든다 */
function fitTx(
  box: { x0: number; y0: number; x1: number; y1: number },
  prefer: number[] = [2, 5, 10, 20],
): Tx {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  for (const s of prefer) {
    if (w / s <= AREA.w * DRAW_W && h / s <= AREA.h - 18) {
      return makeTxLeft(box, s);
    }
  }
  return makeTxLeft(box, pickScale(w, h));
}

/** 그림을 왼쪽에 붙여 오른쪽에 지시선·주기 자리를 비운다 */
const DRAW_W = 0.58; // 그림이 쓰는 가로 비율. 나머지는 지시선·주기 자리.

function makeTxLeft(
  box: { x0: number; y0: number; x1: number; y1: number },
  scale: number,
): Tx {
  const wMm = (box.x1 - box.x0) / scale;
  const hMm = (box.y1 - box.y0) / scale;
  const ox = AREA.x + 10 + Math.max(0, (AREA.w * DRAW_W - wMm) / 2);
  const oy = AREA.y + 6 + Math.max(0, (AREA.h - 18 - hMm) / 2);
  return {
    scale,
    p: (x, y) => [ox + (x - box.x0) / scale, oy + hMm - (y - box.y0) / scale],
  };
}

function boxOf(pts: { x: number; y: number }[], pad: number): {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
} {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return {
    x0: Math.min(...xs) - pad,
    y0: Math.min(...ys) - pad,
    x1: Math.max(...xs) + pad,
    y1: Math.max(...ys) + pad,
  };
}

// ─────────────────────────────────────────────────────────────
// DT-1 / DT-2  접합부 상세 (평면)
// ─────────────────────────────────────────────────────────────

/** 접합부 둘레의 수직부재를 모은다 */
function junctionStuds(j: Junction, members: Member[], reach: number): Member[] {
  return members.filter((m) => {
    if (Math.abs(m.axis.z) < 0.9) return false; // 수직재만
    if (m.storey !== j.storey) return false;
    const dx = m.origin.x - j.position.x;
    const dy = m.origin.y - j.position.y;
    return Math.hypot(dx, dy) <= reach;
  });
}

function junctionDetailSheet(
  d: DesignResult,
  j: Junction,
  walls: WallSpec[],
  no: string,
  dtNo: string,
): Sheet | null {
  const reach = 420;
  const studs = junctionStuds(j, d.framing.members, reach);
  if (studs.length === 0) return null;

  const pts = studs.flatMap((m) => studCorners(m));
  if (pts.length === 0) return null;
  const tx = fitTx(boxOf(pts, 70), [1, 2, 3, 5, 10]);

  const isCorner = j.kind === 'CORNER';
  const detailLabel = j.detail ? (DETAIL_LABEL[j.detail] ?? j.detail) : '미지정';

  // 벽 중심선 — 접합부에서 뻗어나가는 방향으로
  const centerLines = j.members
    .map((jm) => {
      const far = {
        x: j.position.x + jm.outward.x * reach,
        y: j.position.y + jm.outward.y * reach,
      };
      const [ax, ay] = tx.p(j.position.x, j.position.y);
      const [bx, by] = tx.p(far.x, far.y);
      return `<line x1="${f2(ax)}" y1="${f2(ay)}" x2="${f2(bx)}" y2="${f2(by)}" class="ln ctr"/>`;
    })
    .join('\n');

  // 벽 마감선 (덮개 / 석고보드)
  const skins = j.members
    .map((jm) => {
      const w = walls.find((x) => x.id === jm.wallId);
      if (!w) return '';
      const th = wallThickness(w);
      const u = jm.outward;
      const n = { x: -u.y, y: u.x };
      const out: string[] = [];
      for (const side of [1, -1]) {
        const o = th / 2 + 6; // 덮개·석고 두께만큼 바깥
        const a = {
          x: j.position.x + n.x * side * o,
          y: j.position.y + n.y * side * o,
        };
        const b = { x: a.x + u.x * reach, y: a.y + u.y * reach };
        const [ax, ay] = tx.p(a.x, a.y);
        const [bx, by] = tx.p(b.x, b.y);
        out.push(
          `<line x1="${f2(ax)}" y1="${f2(ay)}" x2="${f2(bx)}" y2="${f2(by)}" class="ln thin hid"/>`,
        );
      }
      return out.join('\n');
    })
    .join('\n');

  const body = studs.map((m) => lumberSection(tx, studCorners(m), { emphasis: !!m.junctionId })).join('\n');

  // 지시선 — 종류마다 접합부에 가장 가까운 한 본에만, 오른쪽에 가지런히
  const byKind = new Map<string, Member>();
  for (const m of studs) {
    const prev = byKind.get(m.kind);
    const dOf = (q: Member): number =>
      Math.hypot(q.origin.x - j.position.x, q.origin.y - j.position.y);
    if (!prev || dOf(m) < dOf(prev)) byKind.set(m.kind, m);
  }
  const labels = labelColumn(
    [...byKind.entries()].map(([kind, m]) => {
      const sec = SECTIONS[m.section];
      const [px, py] = tx.p(m.origin.x, m.origin.y);
      return {
        px,
        py,
        head: MEMBER_LABEL[m.kind] ?? m.kind,
        sub: `${sec?.nominal ?? m.section} · ${studs.filter((q) => q.kind === kind).length}본`,
      };
    }),
  );

  // 벽 두께 치수 — 접합부에 모인 벽마다 한 번씩
  const thickDims = j.members
    .map((jm, i) => {
      const w = walls.find((x) => x.id === jm.wallId);
      if (!w) return '';
      const th = wallThickness(w);
      const u = jm.outward;
      const nv = { x: -u.y, y: u.x };
      const at = { x: j.position.x + u.x * 330, y: j.position.y + u.y * 330 };
      const a = { x: at.x + nv.x * (th / 2), y: at.y + nv.y * (th / 2) };
      const b = { x: at.x - nv.x * (th / 2), y: at.y - nv.y * (th / 2) };
      const [ax, ay] = tx.p(a.x, a.y);
      const [bx, by] = tx.p(b.x, b.y);
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      return `<g>
<line x1="${f2(ax)}" y1="${f2(ay)}" x2="${f2(bx)}" y2="${f2(by)}" class="ln thin"/>
<circle cx="${f2(ax)}" cy="${f2(ay)}" r="0.5" fill="#191919"/>
<circle cx="${f2(bx)}" cy="${f2(by)}" r="0.5" fill="#191919"/>
<text x="${f2(mx)}" y="${f2(my - 1.4 - (i % 2) * 4)}" class="t25" text-anchor="middle">벽두께 ${Math.round(
        th,
      )}</text>
</g>`;
    })
    .join('\n');

  const stitch = NAILING_SCHEDULE.value.find((r) => r.joint === 'CORNER_STUD_STITCH');
  const noteLines = isCorner
    ? [
        `${detailLabel}`,
        `코너 스터드 상호 결합 ${stitch?.nail ?? '16d'} 못 @${stitch?.spacing ?? 300}mm`,
        `안 모서리에는 석고보드 고정용 블록킹을 둔다`,
        `외벽덮개는 모서리를 돌아 연속으로 붙인다`,
        `부재 ${studs.length}본 · 접합부 전용재 ${studs.filter((m) => m.junctionId).length}본`,
      ]
    : [
        `${detailLabel}`,
        `래더 블록 간격 ${JUNCTION.ladderBlockingSpacing.value}mm 이하`,
        `교차벽 덮개 모서리는 반드시 골조에 고정`,
        `부재 ${studs.length}본 · 접합부 전용재 ${studs.filter((m) => m.junctionId).length}본`,
      ];

  const title = isCorner ? '코너 접합부 상세' : 'T 교차 접합부 상세';
  const src = isCorner ? 'D830.08 전체 전단벽 상세 - 모서리벽' : 'D830.08 / KDS 41 50 70';

  const content = `
${clipped(`clip-${j.id}`, `${centerLines}\n${skins}\n${body}\n${thickDims}`)}
${labels}
${bubble(AREA.x + 6, AREA.y + 6, dtNo, `${title} — ${detailLabel}`)}
${notes(noteLines, src)}
<text x="${f2(AREA.x + AREA.w - 2)}" y="${f2(AREA.y + 4)}" class="t25 mut" text-anchor="end">접합부 ${esc(
    j.id,
  )} · 평면 단면 (벽 높이 중간에서 자름)</text>`;

  return {
    id: `detail-${j.id}`,
    title,
    subtitle: `${detailLabel} · ${j.members.length}개 벽 교차`,
    sheetNo: no,
    scale: tx.scale,
    svg: frame(content, {
      title,
      subtitle: `${dtNo} · ${detailLabel}`,
      projectName: d.spec.name,
      scale: tx.scale,
      sheetNo: no,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// DT-3  개구부 상세 (입면)
// ─────────────────────────────────────────────────────────────

function openingDetailSheet(
  d: DesignResult,
  wall: WallSpec,
  openingId: string,
  wallHeight: number,
  no: string,
  dtNo: string,
): Sheet | null {
  const o = wall.openings.find((x) => x.id === openingId);
  if (!o) return null;
  const members = d.framing.members.filter((m) => m.wallId === wall.id);
  const rects = wallElevationRects(wall, members);
  if (rects.length === 0) return null;

  // 개구부 주변만 잘라 본다
  const pad = 420;
  const x0 = o.offset - pad;
  const x1 = o.offset + o.width + pad;
  const near = rects.filter((r) => r.s1 > x0 && r.s0 < x1);
  if (near.length === 0) return null;

  // 실제 골조에서 R.O. 를 읽어 낸다. 설계값이 아니라 지어지는 치수다.
  const inRange = (r: (typeof near)[number]): boolean =>
    r.s0 >= o.offset - 300 && r.s1 <= o.offset + o.width + 300;
  const headers = near.filter((r) => r.kind === 'HEADER');
  const trimmers = near.filter((r) => r.kind === 'TRIMMER' && inRange(r));
  const sills = near.filter((r) => r.kind === 'SILL' && inRange(r));
  const soles = near.filter((r) => r.kind === 'BOTTOM_PLATE');

  const roTop = headers.length ? Math.min(...headers.map((r) => r.z0)) : 0;
  const roBottom = sills.length
    ? Math.max(...sills.map((r) => r.z1))
    : soles.length
      ? Math.max(...soles.map((r) => r.z1))
      : 0;
  const left = trimmers.filter((r) => r.s1 <= o.offset + o.width / 2);
  const right = trimmers.filter((r) => r.s0 >= o.offset + o.width / 2);
  const roL = left.length ? Math.max(...left.map((r) => r.s1)) : o.offset;
  const roR = right.length ? Math.min(...right.map((r) => r.s0)) : o.offset + o.width;

  const zLo = Math.min(...near.map((r) => r.z0));
  const zHi = Math.max(...near.map((r) => r.z1));
  const tx = fitTx({ x0, y0: zLo - 200, x1, y1: zHi + 200 }, [5, 10, 15, 20, 25]);

  const body = near
    .map((r) =>
      lumberSection(
        tx,
        [
          { x: r.s0, y: r.z0 },
          { x: r.s1, y: r.z0 },
          { x: r.s1, y: r.z1 },
          { x: r.s0, y: r.z1 },
        ],
        { emphasis: r.kind === 'HEADER' },
      ),
    )
    .join('\n');

  // R.O. — 골조가 실제로 비워 둔 구멍
  const [rx0, ry1] = tx.p(roL, roBottom);
  const [rx1, ry0] = tx.p(roR, roTop);
  const roW = Math.round(roR - roL);
  const roH = Math.round(roTop - roBottom);
  const ro = `<g>
<rect x="${f2(rx0)}" y="${f2(ry0)}" width="${f2(rx1 - rx0)}" height="${f2(
    ry1 - ry0,
  )}" class="ln med hid" fill="none"/>
<text x="${f2((rx0 + rx1) / 2)}" y="${f2((ry0 + ry1) / 2)}" class="t3" text-anchor="middle">R.O. ${roW} × ${roH}</text>
<line x1="${f2(rx0)}" y1="${f2(ry1 + 5)}" x2="${f2(rx1)}" y2="${f2(ry1 + 5)}" class="ln thin"/>
<text x="${f2((rx0 + rx1) / 2)}" y="${f2(ry1 + 4)}" class="t25" text-anchor="middle">${roW}</text>
<line x1="${f2(rx1 + 5)}" y1="${f2(ry0)}" x2="${f2(rx1 + 5)}" y2="${f2(ry1)}" class="ln thin"/>
<text x="${f2(rx1 + 4)}" y="${f2((ry0 + ry1) / 2)}" class="t25" text-anchor="middle" transform="rotate(-90 ${f2(
    rx1 + 4,
  )} ${f2((ry0 + ry1) / 2)})">${roH}</text>
</g>`;

  // 종류마다 한 본씩 — 개구부에 가장 가까운 것
  const byKind = new Map<string, (typeof near)[number]>();
  for (const r of near) {
    const prev = byKind.get(r.kind);
    const dOf = (q: (typeof near)[number]): number =>
      Math.abs((q.s0 + q.s1) / 2 - (o.offset + o.width / 2));
    if (!prev || dOf(r) < dOf(prev)) byKind.set(r.kind, r);
  }
  const labels = labelColumn(
    [...byKind.entries()].map(([kind, r]) => {
      const [px, py] = tx.p((r.s0 + r.s1) / 2, (r.z0 + r.z1) / 2);
      return {
        px,
        py,
        head: MEMBER_LABEL[r.kind] ?? r.kind,
        sub: `${r.section} · ${near.filter((q) => q.kind === kind).length}본`,
      };
    }),
  );

  const endNail = NAILING_SCHEDULE.value.find((r) => r.joint === 'STUD_TO_PLATE_END');
  const plyNail = NAILING_SCHEDULE.value.find((r) => r.joint === 'HEADER_PLY');
  const isDoor = o.kind === 'DOOR';
  const isCased = o.kind === 'CASED';
  const jamb = DETAIL.doorOpening.jambThickness.value;
  const shim = DETAIL.doorOpening.shimGap.value;
  const kings = near.filter((r) => r.kind === 'KING_STUD');

  const noteLines = [
    `헤더 ${headers[0]?.section ?? '-'} ${headers.length}겹 · 겹 결합 ${
      plyNail?.nail ?? '16d'
    } 못 @${plyNail?.spacing ?? 400}mm 지그재그`,
    `트리머 ${trimmers.length}본 · 킹스터드 ${kings.length}본 (양측 합계)`,
    `스터드 → 깔도리 ${endNail?.nail ?? '16d'} 못 ${endNail?.count ?? 2}본 마구리 못박기`,
    `설계 개구부 ${o.width} × ${o.height} → 골조가 비운 R.O. ${roW} × ${roH}`,
    isDoor
      ? `문짝 = R.O. − (사이드 잼 ${jamb} + 쐐기 ${shim}) × 2 = ${roW - 2 * (jamb + shim)} × ${
          roH - (jamb + shim)
        } (D640.01)`
      : isCased
        ? `문짝 없이 트는 자리 — 창대도 하부 크리플도 없다. 마감은 케이싱만 두른다`
        : `창대 깔도리 ${sills.length}겹 · 하부 크리플은 본 스터드 간격과 같게`,
  ];

  const title = isDoor
    ? '문 개구부 골조 상세'
    : isCased
      ? '개구부(문짝 없음) 골조 상세'
      : '창 개구부 골조 상세';
  const content = `
${clipped(`clip-${o.id}`, `${body}\n${ro}`)}
${labels}
${bubble(AREA.x + 6, AREA.y + 6, dtNo, `${title} — ${wall.id} / ${o.id}`)}
${notes(noteLines, isDoor ? 'D640.01 여닫이문 상세 · KDS 41 50 70' : 'KDS 41 50 70 개구부')}
<text x="${f2(AREA.x + AREA.w - 2)}" y="${f2(AREA.y + 4)}" class="t25 mut" text-anchor="end">${esc(
    wall.id,
  )} 입면 · 벽 안쪽에서 본 모습</text>`;

  return {
    id: `detail-op-${o.id}`,
    title,
    subtitle: `${wall.id} · R.O. ${roW}×${roH}`,
    sheetNo: no,
    scale: tx.scale,
    svg: frame(content, {
      title,
      subtitle: `${dtNo} · ${wall.id} ${o.id}`,
      projectName: d.spec.name,
      scale: tx.scale,
      sheetNo: no,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// DT-4  전단벽 상세 (입면)
// ─────────────────────────────────────────────────────────────

function shearWallDetailSheet(
  d: DesignResult,
  wall: WallSpec,
  wallHeight: number,
  no: string,
  dtNo: string,
): Sheet | null {
  if (!wall.isShearWall || !wall.sheathing) return null;
  const L = wallLength(wall);
  const members = d.framing.members.filter((m) => m.wallId === wall.id);
  const rects = wallElevationRects(wall, members);
  const tx = fitTx({ x0: -300, y0: -700, x1: L + 1600, y1: wallHeight + 400 }, [10, 15, 20, 25, 30, 40]);

  const frameBody = rects
    .map((r) =>
      lumberSection(tx, [
        { x: r.s0, y: r.z0 },
        { x: r.s1, y: r.z0 },
        { x: r.s1, y: r.z1 },
        { x: r.s0, y: r.z1 },
      ]),
    )
    .join('\n');

  // 판재 배치 — 1220 폭 세로 붙임
  const PANEL_W = 1220;
  const panels: string[] = [];
  for (let x = 0; x < L - 1; x += PANEL_W) {
    const w = Math.min(PANEL_W, L - x);
    const [ax, ay] = tx.p(x, wallHeight);
    const [bx, by] = tx.p(x + w, 0);
    panels.push(
      `<rect x="${f2(ax)}" y="${f2(ay)}" width="${f2(bx - ax)}" height="${f2(
        by - ay,
      )}" class="ln med" fill="none"/>`,
    );
  }

  // 가장자리 못 — 판재 둘레를 따라 점으로
  const edgeSp = wall.sheathing.edgeNailSpacing;
  const dots: string[] = [];
  for (let x = 0; x <= L; x += PANEL_W) {
    const xx = Math.min(x, L);
    for (let z = 0; z <= wallHeight; z += edgeSp) {
      const [px, py] = tx.p(xx, Math.min(z, wallHeight));
      dots.push(`<circle cx="${f2(px)}" cy="${f2(py)}" r="0.35" fill="#191919"/>`);
    }
  }
  for (const z of [0, wallHeight]) {
    for (let x = 0; x <= L; x += edgeSp) {
      const [px, py] = tx.p(Math.min(x, L), z);
      dots.push(`<circle cx="${f2(px)}" cy="${f2(py)}" r="0.35" fill="#191919"/>`);
    }
  }

  // 홀드다운 · 앵커볼트
  const hdFrom = DETAIL.abwDetail.anchorFromEndMin.value;
  const anchors: string[] = [];
  for (const x of [hdFrom, L - hdFrom]) {
    const [px, py] = tx.p(x, 0);
    anchors.push(
      `<g><line x1="${f2(px)}" y1="${f2(py)}" x2="${f2(px)}" y2="${f2(
        py + 6,
      )}" class="ln thick"/><circle cx="${f2(px)}" cy="${f2(py + 6)}" r="1.1" class="ln med" fill="#fff"/></g>`,
    );
  }
  const holdDowns: string[] = [];
  for (const x of [60, L - 60]) {
    const [px, py] = tx.p(x, 0);
    holdDowns.push(
      `<rect x="${f2(px - 1.6)}" y="${f2(py - 9)}" width="3.2" height="9" class="ln thick" fill="none"/>`,
    );
  }

  const cap = SHEAR_WALL.baseShearStrength.value;
  const noteLines = [
    `구조용목질판재 ${wall.sheathing.thickness}mm (최소 ${DETAIL.shearPanel.minThickness.value}mm) · ${
      wall.sheathing.sides === 'BOTH' ? '양면' : '한쪽면'
    }`,
    `판재 모서리 못 ${wall.sheathing.nail} @${edgeSp}mm · 내부 못 @${
      DETAIL.shearPanel.fieldNail.value.spacing
    }mm`,
    `판재 ${PANEL_W}mm 폭 세로 붙임 · ${wall.sheathing.blocked ? '가장자리 중깃 보강' : '중깃 보강 없음'}`,
    `홀드다운을 전단벽 끝면·덮개 모서리와 일직선으로 맞춘다 (위아래 층 같은 기둥에)`,
    `앵커볼트 ⌀${ANCHORAGE.minAnchorDiameter.value}mm · 벽 끝에서 ${hdFrom}~${
      DETAIL.abwDetail.anchorFromEndMax.value
    }mm · 최대 간격 ${ANCHORAGE.maxAnchorSpacing.value}mm`,
    `기본전단강도 ${cap} N/mm 기준 — 실제 성능은 KDS 검토 탭 참조`,
  ];

  const content = `
${panels.join('\n')}
${frameBody}
${dots.join('')}
${anchors.join('\n')}
${holdDowns.join('\n')}
${leader(tx, { x: Math.min(600, L / 2), y: wallHeight / 2 }, 70, -30, `구조용목질판재 ${wall.sheathing.thickness}mm`)}
${leader(tx, { x: 60, y: 0 }, 70, 10, '홀드다운 (전단벽 단부)')}
${leader(tx, { x: hdFrom, y: 0 }, 70, 20, `앵커볼트 ⌀${ANCHORAGE.minAnchorDiameter.value}`)}
${bubble(AREA.x + 6, AREA.y + 6, dtNo, `전단벽 상세 — ${wall.id}`)}
${notes(noteLines, 'D830.01 / D830.02 / D830.12')}
<text x="${f2(AREA.x + AREA.w - 2)}" y="${f2(AREA.y + 4)}" class="t25 mut" text-anchor="end">${esc(
    wall.id,
  )} 입면 · 길이 ${Math.round(L)} × 높이 ${wallHeight}</text>`;

  return {
    id: `detail-sw-${wall.id}`,
    title: '전단벽 상세',
    subtitle: `${wall.id} · 판재 ${wall.sheathing.thickness}mm @${edgeSp}`,
    sheetNo: no,
    scale: tx.scale,
    svg: frame(content, {
      title: '전단벽 상세',
      subtitle: `${dtNo} · ${wall.id}`,
      projectName: d.spec.name,
      scale: tx.scale,
      sheetNo: no,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// DT-5  깔도리 이음 상세 (평면)
// ─────────────────────────────────────────────────────────────

function topPlateDetailSheet(d: DesignResult, no: string, dtNo: string): Sheet | null {
  const plates = d.framing.members.filter((m) => m.kind === 'TOP_PLATE');
  if (plates.length < 2) return null;
  const lap = WALL.topPlateSpliceOffset.value;
  const sec = SECTIONS[plates[0]!.section];
  if (!sec) return null;

  // 모식도 — 실제 좌표가 아니라 겹침 길이를 보여주는 그림
  const b = sec.d; // 평면에서의 폭 = 벽두께
  const box = { x0: -200, y0: -400, x1: 2 * lap + 400, y1: 2 * b + 400 };
  const tx = fitTx(box, [2, 3, 5, 10]);

  const lower = lumberSection(tx, [
    { x: 0, y: 0 },
    { x: lap + 600, y: 0 },
    { x: lap + 600, y: b },
    { x: 0, y: b },
  ]);
  const upper = lumberSection(
    tx,
    [
      { x: lap, y: b + 30 },
      { x: 2 * lap + 600, y: b + 30 },
      { x: 2 * lap + 600, y: 2 * b + 30 },
      { x: lap, y: 2 * b + 30 },
    ],
    { emphasis: true },
  );

  const dblNail = NAILING_SCHEDULE.value.find((r) => r.joint === 'DOUBLE_TOP_PLATE');
  const [lx0, ly] = tx.p(lap, -120);
  const [lx1] = tx.p(lap + 600, -120);
  const dim = `<g>
<line x1="${f2(lx0)}" y1="${f2(ly)}" x2="${f2(lx1)}" y2="${f2(ly)}" class="ln thin"/>
<text x="${f2((lx0 + lx1) / 2)}" y="${f2(ly - 1.2)}" class="t25" text-anchor="middle">겹침 ${lap} 이상</text>
</g>`;

  const noteLines = [
    `상부 깔도리는 2겹. 아래·위 겹의 이음을 ${lap}mm 이상 엇갈려 둔다`,
    `겹 상호 결합 ${dblNail?.nail ?? '16d'} 못 @${dblNail?.spacing ?? 600}mm`,
    `전단벽에서는 반드시 2겹으로 한다 (D830.11)`,
    `헤더가 벽 맨 위를 차지하면 그 구간만 단일 깔도리가 된다 — 이 모델은 아직 2겹으로만 짠다`,
    `모서리에서는 두 벽의 깔도리가 서로 겹쳐 물린다`,
  ];

  const content = `
${lower}
${upper}
${dim}
${leader(tx, { x: 300, y: b / 2 }, -22, 26, '아래 겹 깔도리', 'end')}
${leader(tx, { x: 2 * lap + 200, y: 1.5 * b + 30 }, 60, -8, '위 겹 깔도리 (이음 엇갈림)')}
${bubble(AREA.x + 6, AREA.y + 6, dtNo, '이중 상부 깔도리 이음 상세')}
${notes(noteLines, 'D830.11 전단벽 윗깔도리 · KDS 41 50 70')}`;

  return {
    id: 'detail-topplate',
    title: '이중 상부 깔도리 이음 상세',
    subtitle: `겹침 ${lap}mm 이상`,
    sheetNo: no,
    scale: tx.scale,
    svg: frame(content, {
      title: '이중 상부 깔도리 이음 상세',
      subtitle: `${dtNo} · 겹침 ${lap}mm 이상`,
      projectName: d.spec.name,
      scale: tx.scale,
      sheetNo: no,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// DT-6  벽체 구성 상세 (단면)
// ─────────────────────────────────────────────────────────────

function wallSectionDetailSheet(
  d: DesignResult,
  wall: WallSpec,
  no: string,
  dtNo: string,
): Sheet | null {
  const sec = SECTIONS[wall.studSection];
  if (!sec) return null;
  const th = sec.d;
  const sheath = wall.sheathing?.thickness ?? 0;
  const GYP = 12.5;

  const box = { x0: -260, y0: -260, x1: th + sheath + GYP + 1500, y1: 700 };
  const tx = fitTx(box, [1, 2, 3, 5]);

  // 바깥 → 안쪽 순서로 층을 쌓는다
  let x = 0;
  const layers: { x0: number; x1: number; label: string }[] = [];
  if (sheath > 0) {
    layers.push({ x0: x, x1: x + sheath, label: `구조용목질판재 ${sheath}mm` });
    x += sheath;
  }
  layers.push({
    x0: x,
    x1: x + th,
    label: `스터드 ${sec.nominal} @${wall.studSpacing}mm (사이 단열재)`,
  });
  x += th;
  layers.push({ x0: x, x1: x + GYP, label: `석고보드 ${GYP}mm` });

  const H = 500;
  const body = layers
    .map((l, i) =>
      lumberSection(
        tx,
        [
          { x: l.x0, y: 0 },
          { x: l.x1, y: 0 },
          { x: l.x1, y: H },
          { x: l.x0, y: H },
        ],
        { emphasis: i === 1 },
      ),
    )
    .join('\n');

  const labels = layers
    .map((l, i) => leader(tx, { x: (l.x0 + l.x1) / 2, y: H * 0.7 }, 90, -26 + i * 12, l.label))
    .join('\n');

  const total = layers[layers.length - 1]!.x1;
  const [dx0, dy] = tx.p(0, -120);
  const [dx1] = tx.p(total, -120);
  const dim = `<g>
<line x1="${f2(dx0)}" y1="${f2(dy)}" x2="${f2(dx1)}" y2="${f2(dy)}" class="ln thin"/>
<text x="${f2((dx0 + dx1) / 2)}" y="${f2(dy - 1.2)}" class="t25" text-anchor="middle">벽 총두께 ${Math.round(
    total,
  )}</text>
</g>`;

  const rated = DETAIL.ratedWalls.value[0]!;
  const noteLines = [
    `스터드 ${sec.nominal} @${wall.studSpacing}mm · 역할 ${wall.role}`,
    sheath > 0
      ? `구조용목질판재 ${sheath}mm · 모서리 못 ${wall.sheathing?.nail} @${wall.sheathing?.edgeNailSpacing}mm`
      : `구조용 덮개 없음 — 전단벽으로 셀 수 없다`,
    `내화 1시간·차음 ${rated.soundGrade}급이 필요하면 ${rated.detail}: 방화석고 ${rated.boardThickness}mm ` +
      `${rated.boardLayersPerSide}겹씩 양면, 단열 ${rated.insulationThickness}mm, 스터드 @${rated.maxStudSpacing}mm 이하`,
    `인정번호 ${rated.fireCert} / ${rated.soundCert} — 도면 작성 시점 기준. 현행 인정 여부 확인 필요`,
    `단열·방습·기밀층은 이 모델이 아직 생성하지 않는다 (골조만)`,
  ];

  const content = `
${body}
${dim}
${labels}
${bubble(AREA.x + 6, AREA.y + 6, dtNo, `벽체 구성 상세 — ${wall.role}`)}
${notes(noteLines, 'D710.01 내화·차음 인정 일반벽체 · D820 고단열 벽체')}
<text x="${f2(AREA.x + AREA.w - 2)}" y="${f2(AREA.y + 4)}" class="t25 mut" text-anchor="end">왼쪽이 바깥</text>`;

  return {
    id: `detail-ws-${wall.id}`,
    title: '벽체 구성 상세',
    subtitle: `${sec.nominal} @${wall.studSpacing} · 총두께 ${Math.round(total)}mm`,
    sheetNo: no,
    scale: tx.scale,
    svg: frame(content, {
      title: '벽체 구성 상세',
      subtitle: `${dtNo} · ${wall.role}`,
      projectName: d.spec.name,
      scale: tx.scale,
      sheetNo: no,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// 모음
// ─────────────────────────────────────────────────────────────

export interface DetailIndexEntry {
  dtNo: string;
  sheetNo: string;
  title: string;
  /** 이 상세가 적용되는 자리 (평면도의 상세 호출 기호와 맞춘다) */
  at: { x: number; y: number; storey: number }[];
  source: string;
}

export interface DetailSet {
  sheets: Sheet[];
  index: DetailIndexEntry[];
}

/**
 * 모델에 실제로 쓰인 상세만 뽑아 도면으로 만든다.
 * 같은 공법은 한 장만 그리고, 평면도에는 그 번호를 호출 기호로 찍는다.
 */
export function buildDetailSheets(d: DesignResult, no: () => string): DetailSet {
  const sheets: Sheet[] = [];
  const index: DetailIndexEntry[] = [];
  let dt = 0;
  const nextDt = (): string => `DT-${++dt}`;

  const walls = d.spec.storeys.flatMap((st) => st.walls);
  const junctions = d.framing.junctions;

  // 1) 접합부 — 종류 + 공법 조합마다 한 장
  const byKind = new Map<string, Junction[]>();
  for (const j of junctions) {
    const key = `${j.kind}|${j.detail ?? '-'}`;
    const list = byKind.get(key) ?? [];
    list.push(j);
    byKind.set(key, list);
  }
  for (const [key, list] of byKind) {
    const rep = list[0]!;
    if (rep.kind !== 'CORNER' && rep.kind !== 'TEE') continue;
    const dtNo = nextDt();
    const sheetNo = no();
    const sh = junctionDetailSheet(d, rep, walls, sheetNo, dtNo);
    if (!sh) {
      dt--;
      continue;
    }
    sheets.push(sh);
    index.push({
      dtNo,
      sheetNo,
      title: sh.title,
      at: list.map((j) => ({ x: j.position.x, y: j.position.y, storey: j.storey })),
      source: key.startsWith('CORNER') ? 'D830.08' : 'D830.08',
    });
  }

  // 2) 개구부 — 문 하나, 창 하나
  for (const kind of ['DOOR', 'WINDOW', 'CASED'] as const) {
    const hit = d.spec.storeys
      .flatMap((st) => st.walls.map((w) => ({ st, w })))
      .flatMap(({ st, w }) => w.openings.filter((o) => o.kind === kind).map((o) => ({ st, w, o })))
      .shift();
    if (!hit) continue;
    const dtNo = nextDt();
    const sheetNo = no();
    const sh = openingDetailSheet(d, hit.w, hit.o.id, hit.st.wallHeight, sheetNo, dtNo);
    if (!sh) {
      dt--;
      continue;
    }
    sheets.push(sh);
    const dir = wallDirection(hit.w);
    index.push({
      dtNo,
      sheetNo,
      title: sh.title,
      at: [
        {
          x: hit.w.start.x + dir.x * (hit.o.offset + hit.o.width / 2),
          y: hit.w.start.y + dir.y * (hit.o.offset + hit.o.width / 2),
          storey: hit.st.index,
        },
      ],
      source: kind === 'DOOR' ? 'D640.01' : 'KDS 41 50 70',
    });
  }

  // 3) 전단벽 — 가장 긴 것 한 장
  {
    const cand = d.spec.storeys
      .flatMap((st) => st.walls.map((w) => ({ st, w })))
      .filter(({ w }) => w.isShearWall && w.sheathing)
      .sort((a, b) => wallLength(b.w) - wallLength(a.w))[0];
    if (cand) {
      const dtNo = nextDt();
      const sheetNo = no();
      const sh = shearWallDetailSheet(d, cand.w, cand.st.wallHeight, sheetNo, dtNo);
      if (sh) {
        sheets.push(sh);
        index.push({
          dtNo,
          sheetNo,
          title: sh.title,
          at: [
            // 가운데는 T 교차 호출과 겹치기 쉬우므로 1/4 지점에 찍는다
            {
              x: cand.w.start.x + (cand.w.end.x - cand.w.start.x) * 0.25,
              y: cand.w.start.y + (cand.w.end.y - cand.w.start.y) * 0.25,
              storey: cand.st.index,
            },
          ],
          source: 'D830.01 / D830.12',
        });
      } else dt--;
    }
  }

  // 4) 깔도리 이음
  {
    const dtNo = nextDt();
    const sheetNo = no();
    const sh = topPlateDetailSheet(d, sheetNo, dtNo);
    if (sh) {
      sheets.push(sh);
      index.push({ dtNo, sheetNo, title: sh.title, at: [], source: 'D830.11' });
    } else dt--;
  }

  // 5) 벽체 구성 — 역할마다 한 장
  const seenRole = new Set<string>();
  for (const st of d.spec.storeys) {
    for (const w of st.walls) {
      if (seenRole.has(w.role)) continue;
      seenRole.add(w.role);
      const dtNo = nextDt();
      const sheetNo = no();
      const sh = wallSectionDetailSheet(d, w, sheetNo, dtNo);
      if (!sh) {
        dt--;
        continue;
      }
      sheets.push(sh);
      index.push({ dtNo, sheetNo, title: `${sh.title} (${w.role})`, at: [], source: 'D710.01' });
    }
  }

  return { sheets, index };
}

/** 평면도에 찍을 상세 호출 기호 — 모델 좌표를 받아 SVG 를 돌려준다 */
export function detailCallouts(
  tx: Tx,
  index: DetailIndexEntry[],
  storey: number,
): string {
  const out: string[] = [];
  // 모듈을 맞붙이면 같은 자리에 같은 상세 호출이 둘씩 찍혀 기호가 겹쳤다.
  // 도면에서 같은 자리의 같은 호출은 하나면 된다.
  const placed: { x: number; y: number; dt: string }[] = [];
  for (const e of index) {
    for (const at of e.at) {
      if (at.storey !== storey) continue;
      const [x, y] = tx.p(at.x, at.y);
      if (placed.some((q) => q.dt === e.dtNo && Math.hypot(q.x - x, q.y - y) < 6)) continue;
      placed.push({ x, y, dt: e.dtNo });
      out.push(`<g>
<circle cx="${f2(x)}" cy="${f2(y)}" r="3.4" class="ln med" fill="#fff"/>
<line x1="${f2(x - 3.4)}" y1="${f2(y)}" x2="${f2(x + 3.4)}" y2="${f2(y)}" class="ln thin"/>
<text x="${f2(x)}" y="${f2(y - 0.6)}" class="t2" text-anchor="middle">${esc(e.dtNo)}</text>
<text x="${f2(x)}" y="${f2(y + 2.6)}" class="t2" text-anchor="middle">${esc(e.sheetNo)}</text>
</g>`);
    }
  }
  return out.join('\n');
}
