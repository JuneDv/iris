/**
 * 도면 출력 — 골조 시공도 수준
 *
 * 내보내는 도면
 *   1. 골조 평면도      층별 벽 배치 · 개구부 · 모듈 경계 · 전체 치수
 *   2. 벽체 전개도      벽마다 스터드 · 깔도리 · 헤더 · 크리플 위치와 간격 (공장 제작용)
 *   3. 바닥 골조도      모듈별 장선 배치
 *   4. 지붕 골조도      모듈별 서까래 배치
 *   5. 부재 리스트      절단 목록
 *
 * 용지는 A3 가로(420×297mm). 모델 치수(mm)를 축척으로 나눠 용지 좌표에 올린다.
 */

import { SECTIONS } from '../lumber';
import {
  MEMBER_LABEL,
  type Member,
  type MemberKind,
  type WallSpec,
} from '../model/types';
import { dot, perp, sub, wallDirection, wallLength, wallThickness } from '../model/geometry';
import { planBounds } from '../model/plan';
import type { DesignResult } from '../pipeline';
import { buildDetailSheets, detailCallouts, type DetailIndexEntry } from './details';
import { cutAngles, hasNotch } from '../framing/profile';

// ─────────────────────────────────────────────────────────────
// 용지
// ─────────────────────────────────────────────────────────────

export const SHEET_W = 420;
export const SHEET_H = 297;
const MARGIN = 10;
const TITLE_H = 34;
const TITLE_W = 190;

/** 그림이 들어갈 영역 (용지 mm) */
export const AREA = {
  x: MARGIN,
  y: MARGIN + 8,
  w: SHEET_W - 2 * MARGIN,
  h: SHEET_H - 2 * MARGIN - TITLE_H - 8,
};

/** 제도 관용 축척. 상세도는 1:1~1:10, 평면·전개도는 그보다 작게 쓴다. */
export const SCALES = [
  1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 500,
];

/** 내용이 영역에 들어가는 가장 큰 축척(= 가장 작은 분모)을 고른다 */
export function pickScale(wMm: number, hMm: number): number {
  for (const s of SCALES) {
    if (wMm / s <= AREA.w && hMm / s <= AREA.h) return s;
  }
  return SCALES[SCALES.length - 1]!;
}

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface Sheet {
  id: string;
  title: string;
  subtitle: string;
  /** 표제란에 찍힌 도면번호. 상세도는 A-D01 처럼 따로 간다. */
  sheetNo: string;
  scale: number;
  svg: string;
}

export interface FrameOpts {
  title: string;
  subtitle: string;
  projectName: string;
  scale: number;
  sheetNo: string;
}

export function frame(content: string, o: FrameOpts): string {
  const tx = SHEET_W - MARGIN - TITLE_W;
  const ty = SHEET_H - MARGIN - TITLE_H;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}mm" height="${SHEET_H}mm" viewBox="0 0 ${SHEET_W} ${SHEET_H}">
<style>
  .ln{stroke:#191919;fill:none}
  .thin{stroke-width:0.18}
  .med{stroke-width:0.35}
  .thick{stroke-width:0.6}
  .hid{stroke-dasharray:1.6 1.0}
  .ctr{stroke-dasharray:6 1.5 1 1.5;stroke-width:0.15;stroke:#666}
  text{font-family:'Noto Sans KR','Malgun Gothic',sans-serif;fill:#191919}
  .t2{font-size:2px}
  .t25{font-size:2.5px}
  .t3{font-size:3px}
  .t4{font-size:4px;font-weight:700}
  .t6{font-size:6px;font-weight:700}
  .mut{fill:#666}
  .warn{fill:#b03030}
</style>
<rect x="0" y="0" width="${SHEET_W}" height="${SHEET_H}" fill="#ffffff"/>
<rect x="${MARGIN}" y="${MARGIN}" width="${SHEET_W - 2 * MARGIN}" height="${
    SHEET_H - 2 * MARGIN
  }" class="ln thick"/>
${content}
<rect x="${tx}" y="${ty}" width="${TITLE_W}" height="${TITLE_H}" class="ln med"/>
<line x1="${tx}" y1="${ty + 11}" x2="${tx + TITLE_W}" y2="${ty + 11}" class="ln thin"/>
<line x1="${tx}" y1="${ty + 20}" x2="${tx + TITLE_W}" y2="${ty + 20}" class="ln thin"/>
<line x1="${tx + 130}" y1="${ty + 11}" x2="${tx + 130}" y2="${ty + TITLE_H}" class="ln thin"/>
<text x="${tx + 3}" y="${ty + 7.5}" class="t6">${esc(o.title)}</text>
<text x="${tx + 3}" y="${ty + 17}" class="t3">${esc(o.subtitle)}</text>
<text x="${tx + 3}" y="${ty + 25}" class="t25 mut">${esc(o.projectName)}</text>
<text x="${tx + 3}" y="${ty + 31}" class="t2 warn">기준 원문 미검증 · 구조기술사 검토 전 시공 불가</text>
<text x="${tx + 133}" y="${ty + 17}" class="t3">축척 1:${o.scale}</text>
<text x="${tx + 133}" y="${ty + 25}" class="t25 mut">도면번호 ${esc(o.sheetNo)}</text>
<text x="${tx + 133}" y="${ty + 31}" class="t2 mut">단위 mm</text>
</svg>`;
}

// ─────────────────────────────────────────────────────────────
// 작도 헬퍼 (모델 mm → 용지 mm)
// ─────────────────────────────────────────────────────────────

export interface Tx {
  /** 모델 x,y → 용지 x,y */
  p: (x: number, y: number) => [number, number];
  scale: number;
}

/** y축을 위로 뒤집어 용지 좌표계로 */
export function makeTx(
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
  scale: number,
): Tx {
  const wMm = (bx1 - bx0) / scale;
  const hMm = (by1 - by0) / scale;
  const ox = AREA.x + (AREA.w - wMm) / 2;
  const oy = AREA.y + (AREA.h - hMm) / 2;
  return {
    scale,
    p: (x, y) => [ox + (x - bx0) / scale, oy + hMm - (y - by0) / scale],
  };
}

function rectPath(tx: Tx, x0: number, y0: number, x1: number, y1: number): string {
  const [a, b] = tx.p(x0, y0);
  const [c, d] = tx.p(x1, y1);
  return `M ${a.toFixed(2)} ${b.toFixed(2)} L ${c.toFixed(2)} ${b.toFixed(2)} L ${c.toFixed(
    2,
  )} ${d.toFixed(2)} L ${a.toFixed(2)} ${d.toFixed(2)} Z`;
}

/** 가로 치수선 */
export function dimH(
  tx: Tx,
  x0: number,
  x1: number,
  yModel: number,
  offsetMm: number,
  label?: string,
): string {
  const [a, y] = tx.p(x0, yModel);
  const [c] = tx.p(x1, yModel);
  const yy = y + offsetMm;
  const text = label ?? `${Math.round(Math.abs(x1 - x0))}`;
  const mid = (a + c) / 2;
  return `<g>
<line x1="${a.toFixed(2)}" y1="${(y).toFixed(2)}" x2="${a.toFixed(2)}" y2="${(yy + 1.5).toFixed(
    2,
  )}" class="ln thin"/>
<line x1="${c.toFixed(2)}" y1="${(y).toFixed(2)}" x2="${c.toFixed(2)}" y2="${(yy + 1.5).toFixed(
    2,
  )}" class="ln thin"/>
<line x1="${a.toFixed(2)}" y1="${yy.toFixed(2)}" x2="${c.toFixed(2)}" y2="${yy.toFixed(
    2,
  )}" class="ln thin"/>
<path d="M ${a.toFixed(2)} ${yy.toFixed(2)} l 1.6 -0.7 l 0 1.4 Z" fill="#191919"/>
<path d="M ${c.toFixed(2)} ${yy.toFixed(2)} l -1.6 -0.7 l 0 1.4 Z" fill="#191919"/>
<text x="${mid.toFixed(2)}" y="${(yy - 1).toFixed(2)}" class="t25" text-anchor="middle">${esc(
    text,
  )}</text>
</g>`;
}

/** 세로 치수선 */
export function dimV(
  tx: Tx,
  y0: number,
  y1: number,
  xModel: number,
  offsetMm: number,
  label?: string,
): string {
  const [x, a] = tx.p(xModel, y0);
  const [, c] = tx.p(xModel, y1);
  const xx = x - offsetMm;
  const text = label ?? `${Math.round(Math.abs(y1 - y0))}`;
  const mid = (a + c) / 2;
  return `<g>
<line x1="${x.toFixed(2)}" y1="${a.toFixed(2)}" x2="${(xx - 1.5).toFixed(2)}" y2="${a.toFixed(
    2,
  )}" class="ln thin"/>
<line x1="${x.toFixed(2)}" y1="${c.toFixed(2)}" x2="${(xx - 1.5).toFixed(2)}" y2="${c.toFixed(
    2,
  )}" class="ln thin"/>
<line x1="${xx.toFixed(2)}" y1="${a.toFixed(2)}" x2="${xx.toFixed(2)}" y2="${c.toFixed(
    2,
  )}" class="ln thin"/>
<text x="${(xx - 1).toFixed(2)}" y="${mid.toFixed(2)}" class="t25" text-anchor="middle" transform="rotate(-90 ${(
    xx - 1
  ).toFixed(2)} ${mid.toFixed(2)})">${esc(text)}</text>
</g>`;
}

// ─────────────────────────────────────────────────────────────
// 1. 골조 평면도
// ─────────────────────────────────────────────────────────────

function planSheet(
  d: DesignResult,
  storeyIndex: number,
  sheetNo: string,
  details: DetailIndexEntry[] = [],
): Sheet | null {
  const st = d.spec.storeys.find((x) => x.index === storeyIndex);
  if (!st) return null;
  const b = planBounds(st.walls);
  const margin = 900;
  const bx0 = b.minX - margin;
  const by0 = b.minY - margin;
  const bx1 = b.maxX + margin;
  const by1 = b.maxY + margin;
  const scale = pickScale(bx1 - bx0, by1 - by0);
  const tx = makeTx(bx0, by0, bx1, by1, scale);

  const parts: string[] = [];
  const cen = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };

  // 모듈 경계
  for (const u of d.modular?.units.filter((x) => x.storey === storeyIndex) ?? []) {
    parts.push(
      `<path d="${rectPath(tx, u.minX, u.minY, u.maxX, u.maxY)}" class="ln thin hid" stroke="#666"/>`,
    );
    const [cx, cy] = tx.p((u.minX + u.maxX) / 2, (u.minY + u.maxY) / 2);
    parts.push(
      `<text x="${cx.toFixed(2)}" y="${cy.toFixed(2)}" class="t4 mut" text-anchor="middle">${esc(
        u.id,
      )}</text>`,
    );
  }

  // 벽체 — 양면선
  for (const w of st.walls) {
    const th = wallThickness(w);
    const dir = wallDirection(w);
    const n = perp(dir);
    const h = th / 2;
    const corners: [number, number][] = [
      [w.start.x + n.x * h, w.start.y + n.y * h],
      [w.end.x + n.x * h, w.end.y + n.y * h],
      [w.end.x - n.x * h, w.end.y - n.y * h],
      [w.start.x - n.x * h, w.start.y - n.y * h],
    ];
    const pts = corners.map(([x, y]) => tx.p(x, y).map((v) => v.toFixed(2)).join(','));
    parts.push(`<polygon points="${pts.join(' ')}" class="ln med" fill="#f0f0f0"/>`);

    // 중심선
    const [sx, sy] = tx.p(w.start.x, w.start.y);
    const [ex, ey] = tx.p(w.end.x, w.end.y);
    parts.push(
      `<line x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${ex.toFixed(2)}" y2="${ey.toFixed(
        2,
      )}" class="ctr"/>`,
    );

    // 개구부
    for (const o of w.openings) {
      const a = { x: w.start.x + dir.x * o.offset, y: w.start.y + dir.y * o.offset };
      const c = {
        x: w.start.x + dir.x * (o.offset + o.width),
        y: w.start.y + dir.y * (o.offset + o.width),
      };
      const q: [number, number][] = [
        [a.x + n.x * h, a.y + n.y * h],
        [c.x + n.x * h, c.y + n.y * h],
        [c.x - n.x * h, c.y - n.y * h],
        [a.x - n.x * h, a.y - n.y * h],
      ];
      const qp = q.map(([x, y]) => tx.p(x, y).map((v) => v.toFixed(2)).join(','));
      parts.push(
        `<polygon points="${qp.join(' ')}" fill="#ffffff" class="ln med"/>`,
      );
      const [mx, my] = tx.p((a.x + c.x) / 2, (a.y + c.y) / 2);
      parts.push(
        `<text x="${mx.toFixed(2)}" y="${(my + 1).toFixed(2)}" class="t2" text-anchor="middle">${
          o.kind === 'DOOR' ? 'D' : 'W'
        }</text>`,
      );
    }

    // 벽 기호 — 벽 바깥쪽에 원으로 표기한다 (겹침 방지)
    const mid = { x: (w.start.x + w.end.x) / 2, y: (w.start.y + w.end.y) / 2 };
    const away = { x: mid.x - cen.x, y: mid.y - cen.y };
    const sgn = Math.sign(away.x * n.x + away.y * n.y) || 1;
    const off = th / 2 + 2.6 * scale;
    const [lx, ly] = tx.p(mid.x + n.x * sgn * off, mid.y + n.y * sgn * off);
    // 층 꼬리표(_1F)는 평면이 층별로 나뉘므로 떼어 낸다.
    // 모듈 면 기호(S/E/N/W)는 원에 들어가지만, 스케치로 그린 벽 이름(w18)은
    // 원을 넘쳐 다른 글자와 겹쳤다. 두 글자가 넘으면 알약 모양으로 그린다.
    const tag = (w.id.split('-').pop() ?? w.id).replace(/_\d+F$/, '');
    if (tag.length <= 2) {
      parts.push(
        `<circle cx="${lx.toFixed(2)}" cy="${ly.toFixed(2)}" r="2.4" class="ln thin" fill="#fff"/>`,
      );
    } else {
      const tw = tag.length * 1.45 + 1.8;
      parts.push(
        `<rect x="${(lx - tw / 2).toFixed(2)}" y="${(ly - 1.9).toFixed(2)}" width="${tw.toFixed(
          2,
        )}" height="3.8" rx="1.9" class="ln thin" fill="#fff"/>`,
      );
    }
    parts.push(
      `<text x="${lx.toFixed(2)}" y="${(ly + 0.9).toFixed(2)}" class="t25" text-anchor="middle">${esc(
        tag,
      )}</text>`,
    );
  }

  // 전체 치수
  parts.push(dimH(tx, b.minX, b.maxX, b.minY, 9));
  parts.push(dimV(tx, b.minY, b.maxY, b.minX, 9));

  // 모듈 폭 치수
  const units = (d.modular?.units ?? []).filter((u) => u.storey === storeyIndex);
  const xs = [...new Set(units.flatMap((u) => [u.minX, u.maxX]))].sort((p, q) => p - q);
  if (xs.length > 2) {
    for (let i = 0; i < xs.length - 1; i++) {
      parts.push(dimH(tx, xs[i]!, xs[i + 1]!, b.maxY, -11));
    }
  }

  // 개구부 위치 치수 — 외벽에 달린 문·창을 그 벽 안에서의 거리 사슬로 적는다.
  // 현장에서 개구부를 어디에 뚫는지 이 숫자로 잡는다. 안쪽(건물 가운데 쪽)에
  // 적어 벽 기호·전체 치수·모듈 치수와 겹치지 않게 한다.
  const EDGE_EPS = 1;
  for (const w of st.walls) {
    if (w.openings.length === 0) continue;
    const horiz = Math.abs(w.end.y - w.start.y) < EDGE_EPS;
    const vert = Math.abs(w.end.x - w.start.x) < EDGE_EPS;
    if (horiz === vert) continue; // 비스듬한 벽은 전개도에서 잡는다
    // 외곽에 놓인 벽만 — 내벽까지 적으면 평면이 숫자로 덮인다
    const onEdge = horiz
      ? Math.abs(w.start.y - b.minY) < EDGE_EPS || Math.abs(w.start.y - b.maxY) < EDGE_EPS
      : Math.abs(w.start.x - b.minX) < EDGE_EPS || Math.abs(w.start.x - b.maxX) < EDGE_EPS;
    if (!onEdge) continue;
    const dir = wallDirection(w);
    const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
    const stations = [0];
    for (const o of [...w.openings].sort((x, y) => x.offset - y.offset)) {
      stations.push(o.offset, o.offset + o.width);
    }
    stations.push(L);
    // 건물 가운데 쪽으로 적는다 (도면 좌표는 y 가 아래로 커진다)
    // dimH 는 +offset 이 종이 아래쪽, dimV 는 +offset 이 종이 왼쪽이다.
    // 아래쪽(모델 y 작은) 벽은 위로, 왼쪽(모델 x 작은) 벽은 오른쪽으로 적는다.
    const inward = horiz ? (w.start.y < cen.y ? -1 : 1) : (w.start.x < cen.x ? -1 : 1);
    const OFF = 5;
    for (let i = 0; i < stations.length - 1; i++) {
      const s0 = stations[i]!;
      const s1 = stations[i + 1]!;
      if (s1 - s0 < 1) continue; // 끝에 딱 붙은 개구부
      const p0 = { x: w.start.x + dir.x * s0, y: w.start.y + dir.y * s0 };
      const p1 = { x: w.start.x + dir.x * s1, y: w.start.y + dir.y * s1 };
      parts.push(
        horiz
          ? dimH(tx, p0.x, p1.x, w.start.y, OFF * inward)
          : dimV(tx, p0.y, p1.y, w.start.x, OFF * inward),
      );
    }
  }

  parts.push(
    `<text x="${AREA.x + 2}" y="${(AREA.y + AREA.h - 1).toFixed(
      2,
    )}" class="t25 mut">벽 기호 ◯ = 모듈 면 (S/E/N/W) · D=문 W=창 · 점선 = 모듈 경계 · 안쪽 치수 = 개구부 위치</text>`,
  );

  // 방위
  const [nx, ny] = [AREA.x + AREA.w - 14, AREA.y + 14];
  parts.push(
    `<g><circle cx="${nx}" cy="${ny}" r="5" class="ln thin"/><path d="M ${nx} ${
      ny - 5
    } L ${nx - 2} ${ny + 2} L ${nx} ${ny + 0.5} L ${nx + 2} ${ny + 2} Z" fill="#191919"/><text x="${nx}" y="${
      ny + 8.5
    }" class="t25" text-anchor="middle">N</text></g>`,
  );

  // 상세 호출 기호 — 어느 자리에 어느 상세도가 붙는지 평면에 찍는다
  if (details.length > 0) {
    parts.push(detailCallouts(tx, details, storeyIndex));
    const used = details.filter((e) => e.at.some((a) => a.storey === storeyIndex));
    if (used.length > 0) {
      const lx = AREA.x + 2;
      const ly = AREA.y + 4;
      parts.push(
        `<g><text x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" class="t3">상세도 호출</text>` +
          used
            .map(
              (e, i) =>
                `<text x="${(lx + 2).toFixed(2)}" y="${(ly + 4 + i * 3.4).toFixed(
                  2,
                )}" class="t25">${esc(e.dtNo)} (${esc(e.sheetNo)}) ${esc(e.title)}</text>`,
            )
            .join('') +
          `</g>`,
      );
    }
  }

  return {
    id: `plan-${storeyIndex}`,
    title: '골조 평면도',
    subtitle: `${st.name} · 벽 ${st.walls.length}매`,
    sheetNo,
    scale,
    svg: frame(parts.join('\n'), {
      title: '골조 평면도',
      subtitle: `${st.name} · 벽 ${st.walls.length}매`,
      projectName: d.spec.name,
      scale,
      sheetNo,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// 2. 벽체 전개도
// ─────────────────────────────────────────────────────────────

export interface ElevRect {
  s0: number;
  s1: number;
  z0: number;
  z1: number;
  kind: MemberKind;
  section: string;
  /** 수직부재 중심 station (치수선용) */
  center?: number;
}

/** 벽에 속한 부재를 벽면에 투영한다 */
export function wallElevationRects(wall: WallSpec, members: Member[]): ElevRect[] {
  const dir = wallDirection(wall);
  const out: ElevRect[] = [];

  for (const m of members) {
    if (m.wallId !== wall.id) continue;
    const sec = SECTIONS[m.section];
    if (!sec) continue;
    const s0 = dot(sub({ x: m.origin.x, y: m.origin.y }, wall.start), dir);

    const vertical = Math.abs(m.axis.z) > 0.99;
    if (vertical) {
      out.push({
        s0: s0 - sec.b / 2,
        s1: s0 + sec.b / 2,
        z0: m.origin.z,
        z1: m.origin.z + m.length,
        kind: m.kind,
        section: sec.nominal,
        center: s0,
      });
      continue;
    }

    const along = dot({ x: m.axis.x, y: m.axis.y }, dir);
    if (Math.abs(along) < 0.99) continue; // 벽면과 나란하지 않은 부재는 생략

    const a = s0;
    const bEnd = s0 + m.length * Math.sign(along);
    // 두께 방향이 수직(깔도리)이면 b, 수평(헤더)이면 d 가 높이가 된다
    const vert = Math.abs(m.faceNormal.z) > 0.9 ? sec.b : sec.d;
    out.push({
      s0: Math.min(a, bEnd),
      s1: Math.max(a, bEnd),
      z0: m.origin.z - vert / 2,
      z1: m.origin.z + vert / 2,
      kind: m.kind,
      section: sec.nominal,
    });
  }
  return out;
}

const FILL: Partial<Record<MemberKind, string>> = {
  STUD: '#ffffff',
  END_STUD: '#e4e4e4',
  CORNER_POST: '#e4e4e4',
  KING_STUD: '#dcdcdc',
  TRIMMER: '#ededed',
  CRIPPLE_TOP: '#f6f6f6',
  CRIPPLE_BOTTOM: '#f6f6f6',
  HEADER: '#d0d0d0',
  TOP_PLATE: '#e8e8e8',
  BOTTOM_PLATE: '#e8e8e8',
  SILL: '#ededed',
  LADDER_BLOCK: '#f0f0f0',
};

function wallElevationSheet(
  d: DesignResult,
  wall: WallSpec,
  storeyName: string,
  zBase: number,
  wallHeight: number,
  sheetNo: string,
): Sheet {
  const rects = wallElevationRects(wall, d.framing.members);
  const L = wallLength(wall);
  const marginS = 300;
  const marginZ = 420;
  const bx0 = -marginS;
  const bx1 = L + marginS;
  const by0 = zBase - marginZ;
  const by1 = zBase + wallHeight + marginZ;
  const scale = pickScale(bx1 - bx0, by1 - by0);
  const tx = makeTx(bx0, by0, bx1, by1, scale);

  const parts: string[] = [];

  // 부재
  for (const r of rects) {
    parts.push(
      `<path d="${rectPath(tx, r.s0, r.z0, r.s1, r.z1)}" class="ln thin" fill="${
        FILL[r.kind] ?? '#ffffff'
      }"/>`,
    );
  }

  // 개구부 윤곽
  for (const o of wall.openings) {
    parts.push(
      `<path d="${rectPath(
        tx,
        o.offset,
        zBase + o.sillHeight,
        o.offset + o.width,
        zBase + o.sillHeight + o.height,
      )}" class="ln med hid" fill="none"/>`,
    );
    const [mx, my] = tx.p(o.offset + o.width / 2, zBase + o.sillHeight + o.height / 2);
    parts.push(
      `<text x="${mx.toFixed(2)}" y="${my.toFixed(2)}" class="t3" text-anchor="middle">${esc(
        o.id,
      )}</text>`,
      `<text x="${mx.toFixed(2)}" y="${(my + 4).toFixed(2)}" class="t25 mut" text-anchor="middle">${
        o.width
      }×${o.height} SH${o.sillHeight}</text>`,
    );
  }

  // 스터드 중심 간격 치수
  const centers = rects
    .filter((r) => r.center !== undefined)
    .map((r) => r.center!)
    .sort((a, b) => a - b);
  const uniq = centers.filter((v, i) => i === 0 || Math.abs(v - centers[i - 1]!) > 1);
  for (let i = 0; i < uniq.length - 1; i++) {
    // 짧은 구간은 글자가 겹치므로 한 칸씩 위아래로 엇갈려 쓴다
    const narrow = (uniq[i + 1]! - uniq[i]!) / scale < 7;
    parts.push(
      dimH(tx, uniq[i]!, uniq[i + 1]!, by0 + marginZ * 0.5, narrow && i % 2 === 1 ? 3.4 : 0),
    );
  }
  parts.push(dimH(tx, 0, L, by0 + marginZ * 0.1, 0, `전체 ${Math.round(L)}`));

  // 높이 치수
  parts.push(dimV(tx, zBase, zBase + wallHeight, 0, 7, `벽높이 ${wallHeight}`));

  // 범례
  const legend = [
    ['STUD', '스터드'],
    ['END_STUD', '단부 스터드'],
    ['KING_STUD', '킹스터드'],
    ['TRIMMER', '트리머'],
    ['HEADER', '헤더'],
    ['TOP_PLATE', '깔도리'],
  ] as const;
  legend.forEach(([k, label], i) => {
    const lx = AREA.x + 2;
    const ly = AREA.y + 4 + i * 5;
    parts.push(
      `<rect x="${lx}" y="${ly - 3}" width="4" height="4" class="ln thin" fill="${
        FILL[k as MemberKind] ?? '#fff'
      }"/><text x="${lx + 6}" y="${ly}" class="t25">${esc(label)}</text>`,
    );
  });

  // 부재 집계
  const counts = new Map<MemberKind, number>();
  for (const r of rects) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
  const summary = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${MEMBER_LABEL[k]} ${n}`)
    .join(' · ');
  parts.push(
    `<text x="${AREA.x + 2}" y="${AREA.y + AREA.h - 1}" class="t25 mut">${esc(summary)}</text>`,
  );

  const sub = `${storeyName} · 벽 ${wall.id}${wall.unitId ? ` · 모듈 ${wall.unitId}` : ''}`;
  return {
    id: `elev-${wall.id}`,
    title: '벽체 전개도',
    subtitle: sub,
    sheetNo,
    scale,
    svg: frame(parts.join('\n'), {
      title: '벽체 전개도',
      subtitle: sub,
      projectName: d.spec.name,
      scale,
      sheetNo,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// 3·4. 바닥 / 지붕 골조도
// ─────────────────────────────────────────────────────────────

function framingPlanSheet(
  d: DesignResult,
  storeyIndex: number,
  kinds: MemberKind[],
  title: string,
  sheetNo: string,
): Sheet | null {
  const st = d.spec.storeys.find((x) => x.index === storeyIndex);
  if (!st) return null;
  const members = d.framing.members.filter(
    (m) => m.storey === storeyIndex && kinds.includes(m.kind),
  );
  if (members.length === 0) return null;

  const b = planBounds(st.walls);
  const margin = 1100;
  const scale = pickScale(b.maxX - b.minX + 2 * margin, b.maxY - b.minY + 2 * margin);
  const tx = makeTx(b.minX - margin, b.minY - margin, b.maxX + margin, b.maxY + margin, scale);

  const parts: string[] = [];

  // 벽 윤곽 (배경)
  for (const w of st.walls) {
    const [sx, sy] = tx.p(w.start.x, w.start.y);
    const [ex, ey] = tx.p(w.end.x, w.end.y);
    parts.push(
      `<line x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${ex.toFixed(2)}" y2="${ey.toFixed(
        2,
      )}" class="ln thin" stroke="#aaa"/>`,
    );
  }

  // 부재 — 평면 투영
  for (const m of members) {
    const sec = SECTIONS[m.section];
    if (!sec) continue;
    const ax = { x: m.axis.x, y: m.axis.y };
    const len = Math.hypot(ax.x, ax.y);
    if (len < 1e-6) continue;
    const u = { x: ax.x / len, y: ax.y / len };
    const projLen = m.length * len;
    const n = perp(u);
    const halfW = sec.b / 2;
    const a = { x: m.origin.x, y: m.origin.y };
    const c = { x: a.x + u.x * projLen, y: a.y + u.y * projLen };
    const q: [number, number][] = [
      [a.x + n.x * halfW, a.y + n.y * halfW],
      [c.x + n.x * halfW, c.y + n.y * halfW],
      [c.x - n.x * halfW, c.y - n.y * halfW],
      [a.x - n.x * halfW, a.y - n.y * halfW],
    ];
    const pts = q.map(([x, y]) => tx.p(x, y).map((v) => v.toFixed(2)).join(','));
    parts.push(`<polygon points="${pts.join(' ')}" class="ln thin" fill="#eeeeee"/>`);
  }

  // 모듈 경계 + 사양 표기
  for (const u of d.modular?.units.filter((x) => x.storey === storeyIndex) ?? []) {
    parts.push(
      `<path d="${rectPath(tx, u.minX, u.minY, u.maxX, u.maxY)}" class="ln thin hid" stroke="#666"/>`,
    );
    const own = members.filter((m) => m.unitId === u.id);
    const sects = [...new Set(own.map((m) => SECTIONS[m.section]!.nominal))].join(', ');
    const [cx, cy] = tx.p((u.minX + u.maxX) / 2, (u.minY + u.maxY) / 2);
    parts.push(
      `<text x="${cx.toFixed(2)}" y="${cy.toFixed(2)}" class="t3" text-anchor="middle">${esc(
        u.id,
      )}</text>`,
      `<text x="${cx.toFixed(2)}" y="${(cy + 4).toFixed(2)}" class="t25 mut" text-anchor="middle">${esc(
        `${sects} · ${own.length}본`,
      )}</text>`,
    );
  }

  parts.push(dimH(tx, b.minX, b.maxX, b.minY, 9));
  parts.push(dimV(tx, b.minY, b.maxY, b.minX, 9));

  const sub = `${st.name} · ${members.length}본`;
  return {
    id: `${title}-${storeyIndex}`,
    title,
    subtitle: sub,
    sheetNo,
    scale,
    svg: frame(parts.join('\n'), {
      title,
      subtitle: sub,
      projectName: d.spec.name,
      scale,
      sheetNo,
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// 5. 부재 리스트
// ─────────────────────────────────────────────────────────────

export interface CutListRow {
  unitId: string;
  kind: string;
  section: string;
  /**
   * 정척에서 떼어낼 길이 — 재단 **전**, 가장 긴 점까지.
   * 비스듬히 자르면 양 끝의 길이가 다르므로 긴 쪽을 적는다.
   */
  length: number;
  /** 양 끝 재단 각도 (CNC·미터쏘 설정) — 직각이면 '직각' */
  cut: string;
  /** 따냄(버드마우스 등)이 있으면 그 이름, 없으면 빈 문자열 */
  notch: string;
  count: number;
}

/**
 * 끝 재단을 사람이 읽을 한 줄로.
 *
 * 각도는 **축 직각면에서 돌린 각**이다 — 톱을 그만큼 돌려 놓고 자르면 된다.
 * 연귀(넓은 면에서 돌림)와 경사(좁은 면에서 돌림)를 구분해 적는다.
 */
function cutText(m: Member): string {
  const cs = cutAngles(m);
  if (cs.length === 0) return '직각';
  const turn = cs[0]!.turn === 'MITER' ? '연귀' : '경사';
  const at = (k: 'START' | 'END'): string => {
    const c = cs.find((x) => x.at === k);
    return c ? `${c.deg}°` : '직각';
  };
  return `${turn} ${at('START')} / ${at('END')}`;
}

export function cutList(members: Member[]): CutListRow[] {
  const map = new Map<string, CutListRow>();
  for (const m of members) {
    const len = Math.round(m.length);
    const cut = cutText(m);
    const notch = hasNotch(m) ? '버드마우스' : '';
    // 재단이 다르면 다른 품목이다 — 길이가 같아도 합치면 안 된다
    const key = `${m.unitId ?? '-'}|${m.kind}|${m.section}|${len}|${cut}|${notch}`;
    const cur = map.get(key);
    if (cur) {
      cur.count += 1;
    } else {
      map.set(key, {
        unitId: m.unitId ?? '-',
        kind: MEMBER_LABEL[m.kind],
        section: SECTIONS[m.section]?.nominal ?? m.section,
        length: len,
        cut,
        notch,
        count: 1,
      });
    }
  }
  return [...map.values()].sort(
    (a, b) =>
      a.unitId.localeCompare(b.unitId) ||
      a.kind.localeCompare(b.kind) ||
      b.length - a.length ||
      a.cut.localeCompare(b.cut),
  );
}

// ─────────────────────────────────────────────────────────────
// 도면 세트
// ─────────────────────────────────────────────────────────────

export function buildDrawingSet(d: DesignResult): Sheet[] {
  const sheets: Sheet[] = [];
  let n = 0;
  const no = (): string => `A-${String(++n).padStart(3, '0')}`;

  // 상세도를 먼저 만들어 번호를 받아 둔다. 평면도가 그 번호를 호출한다.
  // 상세도 자체는 평면·전개도 뒤에 끼워 넣는다.
  let detailNo = 0;
  const detailSheetNo = (): string => `A-D${String(++detailNo).padStart(2, '0')}`;
  const details = buildDetailSheets(d, detailSheetNo);

  for (const st of [...d.spec.storeys].sort((a, b) => a.index - b.index)) {
    const p = planSheet(d, st.index, no(), details.index);
    if (p) sheets.push(p);

    const f = framingPlanSheet(
      d,
      st.index,
      ['JOIST', 'RIM_JOIST', 'FLOOR_BLOCKING'],
      '바닥 골조도',
      no(),
    );
    if (f) sheets.push(f);
  }

  const top = [...d.spec.storeys].sort((a, b) => a.index - b.index).pop();
  if (top) {
    const r = framingPlanSheet(
      d,
      top.index,
      ['RAFTER', 'RIDGE_BOARD', 'CEILING_JOIST', 'COLLAR_TIE'],
      '지붕 골조도',
      no(),
    );
    if (r) sheets.push(r);
  }

  // 접합부·개구부 상세 — 평면 다음, 전개도 앞
  sheets.push(...details.sheets);

  for (const st of [...d.spec.storeys].sort((a, b) => a.index - b.index)) {
    for (const w of st.walls) {
      sheets.push(wallElevationSheet(d, w, st.name, st.elevation, st.wallHeight, no()));
    }
  }

  return sheets;
}

/** 인쇄용 단일 HTML (A3 가로). 브라우저에서 PDF 로 저장한다. */
export function drawingsHtml(d: DesignResult, sheets: Sheet[]): string {
  const rows = cutList(d.framing.members);
  const body = sheets
    .map((s) => `<section class="sheet">${s.svg}</section>`)
    .join('\n');

  const cut = `<section class="sheet listsheet">
<h1>부재 리스트 (절단 목록)</h1>
<p class="warn">기준 원문 미검증 · 구조기술사 검토 전 시공 불가</p>
<table>
<thead><tr><th>모듈</th><th>부재</th><th>단면</th><th>길이(mm)</th><th>끝 재단</th><th>따냄</th><th>수량</th></tr></thead>
<tbody>
${rows
  .map(
    (r) =>
      `<tr><td>${esc(r.unitId)}</td><td>${esc(r.kind)}</td><td>${esc(
        r.section,
      )}</td><td class="n">${r.length}</td><td>${esc(r.cut)}</td><td>${esc(
        r.notch,
      )}</td><td class="n">${r.count}</td></tr>`,
  )
  .join('\n')}
</tbody>
</table>
<p class="tot">총 ${rows.reduce((s, r) => s + r.count, 0)}본 · ${rows.length}종</p>
<p class="note">길이는 재단 전 가장 긴 점까지다 — 정척 조합은 이 길이로 한다.
각도는 축 직각면에서 돌린 각이며, 연귀는 넓은 면에서·경사는 좁은 면에서 돌린 것이다.</p>
</section>`;

  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8">
<title>${esc(d.spec.name)} — 골조 시공도</title>
<style>
  @page { size: A3 landscape; margin: 0; }
  body { margin:0; background:#555; font-family:'Noto Sans KR','Malgun Gothic',sans-serif; }
  .sheet { width:420mm; height:297mm; background:#fff; margin:6mm auto; box-shadow:0 0 6px rgba(0,0,0,.4); overflow:hidden; page-break-after:always; }
  .sheet svg { display:block; }
  .listsheet { padding:14mm; box-sizing:border-box; }
  .listsheet h1 { font-size:6mm; margin:0 0 2mm; }
  .listsheet .warn { color:#b03030; font-size:2.6mm; margin:0 0 4mm; }
  .listsheet .note { font-size:2.6mm; color:#555; margin-top:2mm; }
  table { width:100%; border-collapse:collapse; font-size:2.8mm; }
  th,td { border:0.2mm solid #999; padding:0.8mm 1.5mm; text-align:left; }
  th { background:#eee; }
  td.n { text-align:right; }
  .tot { font-size:3mm; margin-top:3mm; }
  @media print { body { background:#fff; } .sheet { margin:0; box-shadow:none; } }
</style></head>
<body>
${body}
${cut}
</body></html>`;
}
