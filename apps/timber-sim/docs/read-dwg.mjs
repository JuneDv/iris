// 표준상세 DWG 에서 주석 텍스트를 뽑는다. 쓰는 법은 docs/reading-dwg.md 참고.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
const lib = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm/');
const dir = process.argv[2] ?? '../cad';
const out = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith('.dwg')).sort()) {
  const buf = readFileSync(`${dir}/${f}`);
  let rec = { file: f, texts: [], counts: {}, err: null };
  try {
    const dwg = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), Dwg_File_Type.DWG);
    const db = lib.convert(dwg);
    for (const e of db.entities ?? []) {
      rec.counts[e.type] = (rec.counts[e.type] || 0) + 1;
      if (/TEXT/.test(e.type)) {
        const t = (e.text ?? '').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim();
        if (t) rec.texts.push(t);
      }
    }
  } catch (err) { rec.err = String(err).slice(0, 120); }
  out.push(rec);
}
writeFileSync('details.json', JSON.stringify(out, null, 1));
console.log('files', out.length, 'errors', out.filter((r) => r.err).length,
  'empty', out.filter((r) => r.texts.length === 0).length);
