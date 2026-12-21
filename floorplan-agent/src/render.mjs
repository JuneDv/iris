// 평면을 SVG 도면으로 그린다. 층마다 대지 위에 놓인 모습을 나란히 보여 준다.
import { m2 } from './geometry.mjs';
import { analyzePlan, buildableRects, siteRect } from './model.mjs';

const SCALE = 0.04; // px per mm
const MARGIN = 56;
const COLORS = {
  거실: '#fde9b8', 주방: '#fbd5a5', 식당: '#fbd5a5', 침실: '#cfe3f7', 서재: '#d9d2f0', 가족실: '#d9efcf',
  욕실: '#bfe6e6', 현관: '#e3e3e3', 복도: '#f1f1f1', 계단: '#d6d6d6', 다용도실: '#e6dccb', 드레스룸: '#eadcf0',
  창고: '#e6dccb', 보일러실: '#e6dccb',
};
const SIDE_NAME = { N: '북', E: '동', S: '남', W: '서' };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderSvg(plan, brief, { review } = {}) {
  const model = analyzePlan(plan);
  const site = siteRect(brief);
  const sideRoad = ['E', 'W'].some((side) => brief.site.edges?.[side]?.kind === 'road');
  const panelW = site.w * SCALE + MARGIN * 2 + (sideRoad ? 20 : 0);
  const panelH = site.h * SCALE + MARGIN * 2;
  const notes = review?.issues?.length ? review.issues.length * 16 + 30 : 0;
  const width = panelW * model.levels.length;
  const height = panelH + 30 + notes;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="'Noto Sans KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif" font-size="11">`);
  out.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);

  model.levels.forEach((level, k) => {
    const ox = panelW * k + MARGIN + (brief.site.edges?.W?.kind === 'road' ? 20 : 0);
    const oy = MARGIN + 24;
    const X = (x) => ox + x * SCALE;
    const Y = (y) => oy + (site.h - y) * SCALE;
    const rect = (r, attrs) => `<rect x="${X(r.x)}" y="${Y(r.y + r.h)}" width="${r.w * SCALE}" height="${r.h * SCALE}" ${attrs}/>`;
    const line = (x1, y1, x2, y2, attrs) => `<line x1="${X(x1)}" y1="${Y(y1)}" x2="${X(x2)}" y2="${Y(y2)}" ${attrs}/>`;

    out.push(`<text x="${ox}" y="${oy - 30}" font-size="15" font-weight="700">${esc(level.id)} · ${m2(level.area)}㎡</text>`);

    // 도로
    for (const [side, edge] of Object.entries(brief.site.edges || {})) {
      if (edge.kind !== 'road') continue;
      const band = 16 / SCALE;
      const r = side === 'S' ? { x: 0, y: -band, w: site.w, h: band } : side === 'N' ? { x: 0, y: site.h, w: site.w, h: band }
        : side === 'W' ? { x: -band, y: 0, w: band, h: site.h } : { x: site.w, y: 0, w: band, h: site.h };
      out.push(rect(r, 'fill="#d0d0d0"'));
      const label = `도로${edge.road_width_mm ? ` ${edge.road_width_mm / 1000}m` : ''}`;
      const tx = X(r.x + r.w / 2);
      const ty = Y(r.y + r.h / 2);
      const turn = side === 'E' || side === 'W' ? ` transform="rotate(-90 ${tx} ${ty})"` : '';
      out.push(`<text x="${tx}" y="${ty + 4}" text-anchor="middle" fill="#555"${turn}>${label}</text>`);
    }

    out.push(rect(site, 'fill="#f7faf4" stroke="#333" stroke-width="1.5"'));
    for (const b of buildableRects(brief)) out.push(rect(b, 'fill="none" stroke="#c0392b" stroke-width="1" stroke-dasharray="6 4"'));

    if (k === 0) {
      for (const stall of plan.parking || []) {
        out.push(rect(stall, 'fill="#eeeeee" stroke="#777" stroke-dasharray="4 3"'));
        out.push(`<text x="${X(stall.x + stall.w / 2)}" y="${Y(stall.y + stall.h / 2) + 4}" text-anchor="middle" fill="#555">주차</text>`);
      }
    } else {
      for (const r of model.levels[k - 1].rects) out.push(rect(r, 'fill="#eeeeee" stroke="none"'));
    }

    for (const s of level.rects) out.push(rect(s, `fill="${COLORS[s.use] || '#ffffff'}" stroke="#555" stroke-width="1"`));

    for (const seg of level.exterior) {
      const horizontal = seg.side === 'N' || seg.side === 'S';
      out.push(horizontal ? line(seg.from, seg.at, seg.to, seg.at, 'stroke="#111" stroke-width="4" stroke-linecap="square"')
        : line(seg.at, seg.from, seg.at, seg.to, 'stroke="#111" stroke-width="4" stroke-linecap="square"'));
    }
    for (const w of level.source.bearing_walls || []) out.push(line(w.x1, w.y1, w.x2, w.y2, 'stroke="#111" stroke-width="3" stroke-dasharray="10 3"'));

    // 실 사이 연결: 문은 벽을 끊고, 개방 연결은 벽을 지운다.
    for (const c of level.source.connections || []) {
      const edge = level.shared.filter((e) => (e.a === c.a && e.b === c.b) || (e.a === c.b && e.b === c.a)).sort((p, q) => q.length - p.length)[0];
      if (!edge) continue;
      const half = c.kind === 'open' ? Math.max(edge.length / 2 - 200, 300) : 400;
      const mid = (edge.from + edge.to) / 2;
      const attrs = c.kind === 'open' ? 'stroke="#ffffff" stroke-width="3"' : 'stroke="#8a5a2b" stroke-width="3"';
      out.push(edge.orient === 'H' ? line(mid - half, edge.at, mid + half, edge.at, attrs) : line(edge.at, mid - half, edge.at, mid + half, attrs));
    }

    // 외벽 개구부: 같은 실, 같은 면의 개구부를 그 면의 가장 긴 외벽 구간에 고르게 나눠 그린다.
    const bySpaceSide = new Map();
    for (const o of level.source.openings || []) {
      const key = `${o.space}|${o.side}`;
      if (!bySpaceSide.has(key)) bySpaceSide.set(key, []);
      bySpaceSide.get(key).push(o);
    }
    for (const [key, openings] of bySpaceSide) {
      const [spaceId, side] = key.split('|');
      const index = level.rects.findIndex((s) => s.id === spaceId);
      const seg = level.exteriorByOwner.filter((e) => e.owner === index && e.side === side).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0];
      if (!seg) continue;
      const total = openings.reduce((sum, o) => sum + o.width_mm, 0);
      const gap = Math.max((seg.to - seg.from - total) / (openings.length + 1), 0);
      let cursor = seg.from + gap;
      for (const o of openings) {
        const attrs = o.kind === 'door' ? 'stroke="#8a5a2b" stroke-width="6"' : 'stroke="#3b8fd6" stroke-width="6"';
        const a = cursor;
        const b = cursor + o.width_mm;
        out.push(side === 'N' || side === 'S' ? line(a, seg.at, b, seg.at, attrs) : line(seg.at, a, seg.at, b, attrs));
        cursor = b + gap;
      }
    }

    for (const s of level.rects) {
      const cx = X(s.x + s.w / 2);
      const cy = Y(s.y + s.h / 2);
      const small = Math.min(s.w, s.h) * SCALE < 60;
      out.push(`<text x="${cx}" y="${cy - (small ? 1 : 3)}" text-anchor="middle" font-size="${small ? 9 : 11}" font-weight="600">${esc(s.name || s.use)}</text>`);
      out.push(`<text x="${cx}" y="${cy + (small ? 9 : 11)}" text-anchor="middle" font-size="${small ? 8 : 10}" fill="#444">${m2(s.w * s.h)}㎡</text>`);
    }

    const dir = level.source.span_dir === 'y' ? '↕' : '↔';
    out.push(`<text x="${ox}" y="${oy + site.h * SCALE + 34}" fill="#444">장선·트러스 방향 ${dir} · 굵은 점선은 내부 내력벽 · 붉은 점선은 건축 가능 영역</text>`);
    out.push(`<text x="${ox + site.w * SCALE - 4}" y="${oy - 30}" text-anchor="end" font-size="13">↑ 북</text>`);
  });

  if (review?.issues?.length) {
    let y = panelH + 34;
    out.push(`<text x="${MARGIN}" y="${y}" font-weight="700">검토 결과</text>`);
    for (const issue of review.issues) {
      y += 16;
      const color = issue.level === 'must' ? '#c0392b' : '#8a6d00';
      out.push(`<text x="${MARGIN}" y="${y}" fill="${color}">${issue.level === 'must' ? '[필수]' : '[권고]'} ${esc(issue.message)}</text>`);
    }
  }
  out.push('</svg>');
  return out.join('\n');
}

export const sideName = (side) => SIDE_NAME[side] || side;
