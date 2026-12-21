// 설계 실행 폴더(제출안 P1.json, P2.json ...)를 한 화면에서 넘겨 보는 HTML 뷰어를 만든다.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { m2 } from './geometry.mjs';
import { loadStandards } from './model.mjs';
import { renderSvg } from './render.mjs';
import { reviewPlan } from './review.mjs';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** 요구 실 항목마다 필요한 개수와 평면에 있는 개수. */
function programStatus(brief, plan) {
  const spaces = plan.levels.flatMap((level, index) => (level.spaces || []).map((s) => ({ ...s, level: index + 1 })));
  return (brief.program?.rooms || []).map((req) => {
    const minArea = req.min_area_m2 ?? 0;
    const have = spaces.filter((s) => s.use === req.use && (req.on_level === undefined || s.level === req.on_level) && m2(s.w * s.h) >= minArea).length;
    return { use: req.use, need: req.count, have, min_area_m2: minArea, on_level: req.on_level ?? null };
  });
}

export function loadRun(dir, standards = loadStandards()) {
  const root = resolve(dir);
  const brief = readJson(join(root, 'brief.json'));
  const finalText = existsSync(join(root, 'final.json')) ? JSON.stringify(readJson(join(root, 'final.json'))) : null;
  const files = readdirSync(root).filter((f) => /^P\d+\.json$/.test(f)).sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));

  const attempts = files.map((file) => {
    const plan = readJson(join(root, file));
    const review = reviewPlan(plan, brief, standards);
    const attempt = {
      id: file.slice(0, -5),
      name: plan?.name ?? '',
      concept: plan?.concept ?? '',
      valid: review.valid,
      pass: review.pass,
      errors: review.errors ?? [],
      issues: review.issues ?? [],
      metrics: review.metrics ?? null,
      final: finalText !== null && JSON.stringify(plan) === finalText,
      svg: null,
      program: [],
    };
    if (review.valid) {
      const names = new Map(plan.levels.flatMap((l) => l.spaces.map((s) => [s.id, s.name || s.use])));
      attempt.metrics.rooms = attempt.metrics.rooms.map((r) => ({ ...r, name: names.get(r.id) }));
      attempt.svg = renderSvg(plan, brief);
      attempt.program = programStatus(brief, plan);
    }
    return attempt;
  });

  const summaryFile = join(root, 'summary.md');
  return { title: brief.project || dir, brief, attempts, summary: existsSync(summaryFile) ? readFileSync(summaryFile, 'utf8') : '' };
}

export function buildViewer(dirs, standards = loadStandards()) {
  const data = { standards, runs: dirs.map((dir) => loadRun(dir, standards)) };
  const template = readFileSync(fileURLToPath(new URL('./viewer.html', import.meta.url)), 'utf8');
  // JSON을 스크립트 태그 안에 넣으므로 태그를 닫는 문자를 이스케이프한다.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return template.replace('__DATA__', () => json);
}
