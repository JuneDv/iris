// 표준상세 DWG 를 SVG 로 그린다. 쓰는 법은 docs/reading-dwg.md 참고.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';

const lib = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm/');

// ── B-스플라인 표본화 (de Boor) ─────────────────────────────
function deBoor(t, degree, knots, ctrl) {
  let k = degree;
  while (k < knots.length - degree - 1 && t >= knots[k + 1]) k++;
  const d = [];
  for (let j = 0; j <= degree; j++) {
    const i = j + k - degree;
    d[j] = { x: ctrl[i]?.x ?? 0, y: ctrl[i]?.y ?? 0 };
  }
  for (let r = 1; r <= degree; r++) {
    for (let j = degree; j >= r; j--) {
      const i = j + k - degree;
      const den = knots[i + degree - r + 1] - knots[i];
      const a = den === 0 ? 0 : (t - knots[i]) / den;
      d[j] = {
        x: (1 - a) * d[j - 1].x + a * d[j].x,
        y: (1 - a) * d[j - 1].y + a * d[j].y,
      };
    }
  }
  return d[degree];
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function renderOne(file) {
  const buf = readFileSync(file);
  const dwg = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), Dwg_File_Type.DWG);
  const db = lib.convert(dwg);
  const out = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const see = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  };

  for (const e of db.entities ?? []) {
    const lw = 'stroke-width="1.2"';
    switch (e.type) {
      case 'LINE': {
        const { startPoint: a, endPoint: b } = e;
        see(a.x, a.y); see(b.x, b.y);
        out.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" ${lw}/>`);
        break;
      }
      case 'CIRCLE': {
        see(e.center.x - e.radius, e.center.y - e.radius); see(e.center.x + e.radius, e.center.y + e.radius);
        out.push(`<circle cx="${e.center.x}" cy="${e.center.y}" r="${e.radius}" fill="none" ${lw}/>`);
        break;
      }
      case 'ARC': {
        const { center: c, radius: r } = e;
        const pts = [];
        let a0 = e.startAngle, a1 = e.endAngle;
        if (a1 < a0) a1 += Math.PI * 2;
        const n = Math.max(8, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 64));
        for (let i = 0; i <= n; i++) {
          const t = a0 + ((a1 - a0) * i) / n;
          const x = c.x + Math.cos(t) * r, y = c.y + Math.sin(t) * r;
          see(x, y); pts.push(`${x} ${y}`);
        }
        out.push(`<polyline points="${pts.join(' ')}" fill="none" ${lw}/>`);
        break;
      }
      case 'LWPOLYLINE':
      case 'POLYLINE': {
        const vs = e.vertices ?? [];
        if (vs.length < 2) break;
        const pts = vs.map((v) => { see(v.x, v.y); return `${v.x} ${v.y}`; });
        const closed = (e.flag & 1) === 1;
        out.push(`<poly${closed ? 'gon' : 'line'} points="${pts.join(' ')}" fill="none" ${lw}/>`);
        break;
      }
      case 'SPLINE': {
        const ctrl = e.controlPoints ?? [];
        const knots = e.knots ?? [];
        if (ctrl.length < 2) break;
        const deg = e.degree ?? 3;
        if (knots.length < ctrl.length + deg + 1) {
          const pts = ctrl.map((p) => { see(p.x, p.y); return `${p.x} ${p.y}`; });
          out.push(`<polyline points="${pts.join(' ')}" fill="none" ${lw}/>`);
          break;
        }
        const t0 = knots[deg], t1 = knots[ctrl.length];
        const pts = [];
        const n = 48;
        for (let i = 0; i <= n; i++) {
          const p = deBoor(t0 + ((t1 - t0) * i) / n * 0.999999, deg, knots, ctrl);
          see(p.x, p.y); pts.push(`${p.x} ${p.y}`);
        }
        out.push(`<polyline points="${pts.join(' ')}" fill="none" ${lw}/>`);
        break;
      }
      case 'SOLID': {
        const c = [e.corner1, e.corner2, e.corner4, e.corner3].filter(Boolean);
        const pts = c.map((p) => { see(p.x, p.y); return `${p.x} ${p.y}`; });
        out.push(`<polygon points="${pts.join(' ')}" fill="currentColor" stroke="none"/>`);
        break;
      }
      case 'HATCH': {
        for (const lp of e.boundaryPaths ?? []) {
          const vs = lp.vertices ?? lp.polylinePath?.vertices ?? [];
          if (vs.length < 3) continue;
          const pts = vs.map((v) => { see(v.x, v.y); return `${v.x} ${v.y}`; });
          out.push(`<polygon points="${pts.join(' ')}" fill="currentColor" fill-opacity="0.18" stroke="none"/>`);
        }
        break;
      }
      case 'TEXT':
      case 'MTEXT': {
        const p = e.startPoint ?? e.insertionPoint;
        if (!p) break;
        const raw = (e.text ?? '').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim();
        if (!raw) break;
        const h = e.textHeight ?? e.height ?? 20;
        see(p.x, p.y); see(p.x + raw.length * h * 0.6, p.y + h);
        const rot = -((e.rotation ?? 0) * 180) / Math.PI;
        out.push(
          `<text x="${p.x}" y="${p.y}" font-size="${h}" fill="currentColor" stroke="none"` +
          ` transform="scale(1,-1) translate(0,${-2 * p.y}) rotate(${rot} ${p.x} ${p.y})">${esc(raw)}</text>`,
        );
        break;
      }
      default:
        break;
    }
  }

  if (!Number.isFinite(minX)) return null;
  const pad = Math.max((maxX - minX), (maxY - minY)) * 0.03 + 10;
  const w = maxX - minX + pad * 2, h = maxY - minY + pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${-(maxY + pad)} ${w} ${h}" width="${Math.round(Math.min(1400, w))}" style="color:#191919;background:#fff">
<g transform="scale(1,-1)" stroke="currentColor" fill="none" stroke-linecap="round" vector-effect="non-scaling-stroke">
${out.join('\n')}
</g></svg>`;
}

const dir = process.argv[2] ?? '../cad';
const dest = process.argv[3] ?? '../svg';
mkdirSync(dest, { recursive: true });
let ok = 0, fail = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.dwg')).sort()) {
  try {
    const svg = renderOne(`${dir}/${f}`);
    if (!svg) { fail++; continue; }
    writeFileSync(`${dest}/${f.replace(/\.dwg$/, '.svg')}`, svg);
    ok++;
  } catch (err) { fail++; console.error(f, String(err).slice(0, 80)); }
}
console.log('rendered', ok, 'failed', fail);
