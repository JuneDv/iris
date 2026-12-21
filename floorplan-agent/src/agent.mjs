// 설계 에이전트 루프. 모델이 평면을 제출하면 코드가 검토해 돌려주고, 모델이 finish를 부를 때까지 반복한다.
import { loadStandards } from './model.mjs';
import { loadCatalog } from './options.mjs';
import { TOOLS, buildSystemPrompt } from './prompt.mjs';
import { reviewPlan } from './review.mjs';

export const DEFAULT_MODEL = 'claude-opus-5-5';

/** 제출된 평면과 검토 결과를 모아 두는 저장소. */
export function createStore(brief, standards = loadStandards(), catalog = loadCatalog()) {
  const plans = new Map();
  return {
    plans,
    submit(plan) {
      const review = reviewPlan(plan, brief, standards, catalog);
      if (!review.valid) return { ok: false, errors: review.errors };
      const id = `P${plans.size + 1}`;
      plans.set(id, { id, plan, review });
      return { ok: true, plan_id: id, pass: review.pass, issues: review.issues, metrics: review.metrics, options: review.options };
    },
    finish(planId) {
      const entry = plans.get(planId);
      if (!entry) return { ok: false, error: `plan_id "${planId}"가 없다. 제출된 안: ${[...plans.keys()].join(', ') || '없음'}` };
      if (!entry.review.pass) {
        return { ok: false, error: '필수 항목이 남아 있어 확정할 수 없다.', issues: entry.review.issues.filter((i) => i.level === 'must') };
      }
      return { ok: true, plan_id: planId };
    },
  };
}

function runTool(store, call) {
  const input = call.input && typeof call.input === 'object' ? call.input : {};
  if (call.name === 'submit_plan') return store.submit(input.plan);
  if (call.name === 'finish') return store.finish(String(input.plan_id ?? ''));
  return { ok: false, error: `알 수 없는 도구: ${call.name}` };
}

export async function runDesignAgent({
  client,
  brief,
  standards = loadStandards(),
  catalog = loadCatalog(),
  model = DEFAULT_MODEL,
  effort = 'high',
  maxTurns = 24,
  onEvent = () => {},
}) {
  const store = createStore(brief, standards, catalog);
  const system = buildSystemPrompt(standards, catalog);
  const messages = [
    { role: 'user', content: `다음 대지와 요구사항으로 평면을 설계해 주세요.\n\n${JSON.stringify(brief, null, 2)}` },
  ];
  const done = (status, extra = {}) => ({ status, store, messages, ...extra });

  for (let turn = 1; turn <= maxTurns; turn++) {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort },
      cache_control: { type: 'ephemeral' },
      system,
      tools: TOOLS,
      messages,
    });
    onEvent({ type: 'turn', turn, stop_reason: response.stop_reason, usage: response.usage, model: response.model });

    if (response.stop_reason === 'refusal') return done('refusal', { detail: response.stop_details ?? null });
    if (response.stop_reason === 'max_tokens') return done('max_tokens');

    // 사고 블록을 포함해 응답 전체를 그대로 이어 붙인다.
    messages.push({ role: 'assistant', content: response.content });
    for (const block of response.content) if (block.type === 'text' && block.text.trim()) onEvent({ type: 'text', turn, text: block.text });

    if (response.stop_reason === 'pause_turn') continue;
    const calls = response.content.filter((block) => block.type === 'tool_use');
    if (calls.length === 0) return done('ended_without_finish');

    const results = [];
    let finished = null;
    for (const call of calls) {
      const result = runTool(store, call);
      onEvent({ type: 'tool', turn, name: call.name, input: call.input, result });
      if (call.name === 'finish' && result.ok) finished = { plan_id: result.plan_id, summary: String(call.input.summary ?? '') };
      results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(result), is_error: result.ok === false });
    }
    if (finished) return done('finished', finished);
    messages.push({ role: 'user', content: results });
  }
  return done('max_turns');
}
