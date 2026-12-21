// 명령줄 도구: 평면 검토, 도면 출력, 에이전트 설계 실행.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_MODEL, runDesignAgent } from './agent.mjs';
import { loadStandards } from './model.mjs';
import { loadCatalog, resolveAlternatives } from './options.mjs';
import { buildSystemPrompt } from './prompt.mjs';
import { renderSvg } from './render.mjs';
import { reviewPlan } from './review.mjs';
import { buildViewer } from './viz.mjs';

const HELP = `사용법
  plan check  <plan.json> --brief <brief.json> [--json]      평면을 검토한다
  plan render <plan.json> --brief <brief.json> [-o out.svg]  평면을 SVG 도면으로 그린다
  plan design --brief <brief.json> [--out <dir>]             에이전트가 평면을 설계한다. 대안이 지정돼 있으면 대안마다 한 안씩 설계한다
              [--alt <대안 id>] [--model <id>] [--effort low|medium|high|xhigh|max] [--max-turns <n>]
  plan alts   <brief.json> [--out <dir>]                     대안마다 에이전트가 받을 요구사항을 보여 주거나 폴더로 나눠 쓴다
  plan viz    <실행 폴더> [<실행 폴더> ...] -o viewer.html      제출안과 대안을 넘겨 보는 HTML 뷰어를 만든다
  plan guide                                                 에이전트에게 주는 설계 지침을 출력한다

공통 옵션
  --standards <file>   경량목구조 설계 표준 파일 (기본: standards/light-wood-frame.json)
  --options <file>     선택사항 목록 파일 (기본: standards/design-options.json)`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') args.json = true;
    else if (arg === '-o') args.o = argv[++i];
    else if (arg.startsWith('--')) args[arg.slice(2)] = argv[++i];
    else args._.push(arg);
  }
  return args;
}

const readJson = (path) => JSON.parse(readFileSync(resolve(path), 'utf8'));

export function formatReview(review) {
  const lines = [];
  if (!review.valid) {
    lines.push('도면으로 성립하지 않습니다.');
    for (const e of review.errors) lines.push(`  [오류] ${e.path ? `${e.path}: ` : ''}${e.message}`);
    return lines.join('\n');
  }
  const must = review.issues.filter((i) => i.level === 'must');
  const advise = review.issues.filter((i) => i.level === 'advise');
  lines.push(review.pass ? `통과: 필수 항목 없음, 권고 ${advise.length}건` : `미통과: 필수 ${must.length}건, 권고 ${advise.length}건`);
  for (const i of must) lines.push(`  [필수] ${i.code} ${i.message}`);
  for (const i of advise) lines.push(`  [권고] ${i.code} ${i.message}`);
  const m = review.metrics;
  lines.push('');
  lines.push(`연면적 ${m.gfa_m2}㎡ · 건축면적 ${m.footprint_m2}㎡ · ${m.storeys}층 · 처마 높이 ${m.eave_height_mm}mm`);
  lines.push(`남향 비율 ${m.south_exposure_pct}% · 격자 정합 ${m.grid_fit_pct}% · 외곽 꼭짓점 ${m.exterior_corners}개 · 동선 면적 ${m.circulation_pct}%`);
  lines.push(`물 쓰는 공간 집중 ${m.wet_cluster_pct ?? '-'}% · 상하 정렬 ${m.wet_stack_pct ?? '-'}% · 내력선 상하 정렬 ${m.stacked_bearing_pct ?? '-'}%`);
  lines.push(`최대 바닥 장선 스팬 ${m.max_floor_span_mm ?? '-'}mm · 최대 지붕 트러스 스팬 ${m.max_roof_span_mm ?? '-'}mm`);
  lines.push(`대지 여유 북 ${m.yard_mm.N} · 동 ${m.yard_mm.E} · 남 ${m.yard_mm.S} · 서 ${m.yard_mm.W}mm · 남쪽 마당 평균 ${m.south_yard_mm ?? '-'}mm · 출입문에서 도로 ${m.entry_to_road_mm ?? '-'}mm · 주차에서 도로 ${m.parking_to_road_mm ?? '-'}mm`);
  const o = review.options;
  if (o) {
    const who = (by) => (by === 'brief' ? '정해짐' : by === 'agent' ? '에이전트' : '보고 없음');
    lines.push('');
    if (o.alternative) lines.push(`대안: ${o.alternative.id} ${o.alternative.name}`);
    lines.push(`우선순위: ${o.priorities.length ? o.priorities.map((x, i) => `${i + 1} ${o.criteria.find((c) => c.key === x.key).label}(${who(x.by)})`).join(' · ') : '정해지지 않음'}`);
    lines.push(`판단: ${o.decisions.map((d) => `${d.label} ${d.value_label}(${who(d.by)})`).join(' · ')}`);
  }
  lines.push('');
  for (const r of m.rooms) lines.push(`  ${r.level} ${r.id} (${r.use}) ${r.area_m2}㎡ ${r.w}×${r.h}`);
  return lines.join('\n');
}

/** 요구사항 하나로 설계를 돌리고 결과 폴더를 채운다. */
async function designOne({ client, Anthropic, brief, outDir, args, standards, catalog, label }) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'brief.json'), `${JSON.stringify(brief, null, 2)}\n`);
  const eventsFile = join(outDir, 'events.jsonl');
  const tag = label ? `[${label}] ` : '';
  const onEvent = (event) => {
    appendFileSync(eventsFile, `${JSON.stringify(event)}\n`);
    if (event.type === 'text') console.log(`\n${tag}${event.text}`);
    if (event.type === 'tool' && event.name === 'submit_plan') {
      const r = event.result;
      if (!r.ok) console.log(`${tag}[제출] 도면 오류 ${r.errors.length}건`);
      else console.log(`${tag}[제출] ${r.plan_id}: 필수 ${r.issues.filter((i) => i.level === 'must').length}건, 권고 ${r.issues.filter((i) => i.level === 'advise').length}건`);
    }
    if (event.type === 'tool' && event.name === 'finish') console.log(event.result.ok ? `${tag}[확정] ${event.result.plan_id}` : `${tag}[확정 거부] ${event.result.error}`);
  };

  let result;
  try {
    result = await runDesignAgent({
      client, brief, standards, catalog,
      model: args.model || DEFAULT_MODEL,
      effort: args.effort || 'high',
      maxTurns: args['max-turns'] ? Number(args['max-turns']) : 24,
      onEvent,
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) console.error('인증에 실패했습니다. `ant auth login`을 실행하거나 ANTHROPIC_API_KEY를 설정하세요.');
    else if (error instanceof Anthropic.RateLimitError) console.error('요청 한도에 걸렸습니다. 잠시 뒤 다시 실행하세요.');
    else if (error instanceof Anthropic.APIConnectionError) console.error(`API에 연결하지 못했습니다: ${error.message}`);
    else if (error instanceof Anthropic.APIError) console.error(`API 오류 ${error.status}: ${error.message}`);
    else throw error;
    return 'error';
  }

  for (const { id, plan, review } of result.store.plans.values()) {
    writeFileSync(join(outDir, `${id}.json`), `${JSON.stringify(plan, null, 2)}\n`);
    writeFileSync(join(outDir, `${id}.review.json`), `${JSON.stringify(review, null, 2)}\n`);
    writeFileSync(join(outDir, `${id}.svg`), renderSvg(plan, brief, { review }));
  }
  const summary = [`# 설계 실행 결과`, '', `- 상태: ${result.status}`, `- 제출한 안: ${result.store.plans.size}개`];
  if (result.status === 'finished') {
    const final = result.store.plans.get(result.plan_id);
    writeFileSync(join(outDir, 'final.json'), `${JSON.stringify(final.plan, null, 2)}\n`);
    writeFileSync(join(outDir, 'final.svg'), renderSvg(final.plan, brief, { review: final.review }));
    summary.push(`- 최종안: ${result.plan_id}`, '', '## 설계 설명', '', result.summary, '', '## 검토 결과', '', '```', formatReview(final.review), '```');
  }
  writeFileSync(join(outDir, 'summary.md'), `${summary.join('\n')}\n`);
  console.log(`\n${tag}상태: ${result.status}. 결과 폴더: ${outDir}`);
  return result.status;
}

/** 대안별 요구사항을 폴더로 나눠 쓴다. 대안이 없으면 폴더 하나에 그대로 쓴다. */
function writeAlternatives(alternatives, brief, outDir) {
  mkdirSync(outDir, { recursive: true });
  if (alternatives.length === 1 && alternatives[0].id === null) return [{ ...alternatives[0], dir: outDir }];
  writeFileSync(join(outDir, 'brief.json'), `${JSON.stringify(brief, null, 2)}\n`);
  const placed = alternatives.map((alt) => ({ ...alt, dir: join(outDir, alt.id) }));
  writeFileSync(join(outDir, 'alternatives.json'), `${JSON.stringify(placed.map(({ id, name }) => ({ id, name, dir: id })), null, 2)}\n`);
  for (const alt of placed) {
    mkdirSync(alt.dir, { recursive: true });
    writeFileSync(join(alt.dir, 'brief.json'), `${JSON.stringify(alt.brief, null, 2)}\n`);
  }
  return placed;
}

async function design(args, standards, catalog) {
  if (!args.brief) throw new Error('--brief <brief.json>이 필요합니다.');
  const brief = readJson(args.brief);
  const alternatives = resolveAlternatives(brief, catalog);
  const outDir = resolve(args.out || join('runs', new Date().toISOString().replace(/[:.]/g, '-')));
  const placed = writeAlternatives(alternatives, brief, outDir);
  const selected = args.alt ? placed.filter((alt) => alt.id === args.alt) : placed;
  if (selected.length === 0) throw new Error(`대안 "${args.alt}"가 없습니다. 있는 대안: ${placed.map((alt) => alt.id).join(', ')}`);

  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  let failed = false;
  for (const alt of selected) {
    if (alt.id) console.log(`\n=== 대안 ${alt.id}: ${alt.name} ===`);
    const status = await designOne({ client, Anthropic, brief: alt.brief, outDir: alt.dir, args, standards, catalog, label: alt.id });
    if (status === 'error') return 1;
    if (status !== 'finished') failed = true;
  }
  return failed ? 2 : 0;
}

export async function main(argv) {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  if (!command || command === 'help' || command === '--help') { console.log(HELP); return 0; }
  const standards = loadStandards(args.standards);
  const catalog = loadCatalog(args.options);

  if (command === 'guide') { console.log(buildSystemPrompt(standards, catalog)); return 0; }
  if (command === 'design') return design(args, standards, catalog);
  if (command === 'alts') {
    if (!args._[0]) throw new Error('plan alts <brief.json> [--out <dir>] 형식으로 실행하세요.');
    const brief = readJson(args._[0]);
    const alternatives = resolveAlternatives(brief, catalog);
    if (args.out) {
      for (const alt of writeAlternatives(alternatives, brief, resolve(args.out))) console.log(`${alt.id ?? '단일 안'}: ${join(alt.dir, 'brief.json')}`);
    } else console.log(JSON.stringify(alternatives.map((alt) => ({ id: alt.id, name: alt.name, options: alt.brief.options ?? null })), null, 2));
    return 0;
  }
  if (command === 'viz') {
    if (!args._.length || !args.o) throw new Error('plan viz <실행 폴더> [...] -o <viewer.html> 형식으로 실행하세요.');
    writeFileSync(resolve(args.o), buildViewer(args._, standards, catalog));
    console.log(`저장: ${resolve(args.o)}`);
    return 0;
  }

  if (command === 'check' || command === 'render') {
    if (!args._[0] || !args.brief) throw new Error(`plan ${command} <plan.json> --brief <brief.json> 형식으로 실행하세요.`);
    const plan = readJson(args._[0]);
    const brief = readJson(args.brief);
    const review = reviewPlan(plan, brief, standards, catalog);
    if (command === 'check') {
      console.log(args.json ? JSON.stringify(review, null, 2) : formatReview(review));
      return review.pass ? 0 : 2;
    }
    if (!review.valid) { console.error(formatReview(review)); return 2; }
    const svg = renderSvg(plan, brief, { review });
    if (args.o) { writeFileSync(resolve(args.o), svg); console.log(`저장: ${resolve(args.o)}`); } else console.log(svg);
    return 0;
  }
  console.error(`알 수 없는 명령: ${command}\n\n${HELP}`);
  return 1;
}
