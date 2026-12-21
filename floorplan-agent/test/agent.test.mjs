import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore, runDesignAgent } from '../src/agent.mjs';
import { renderSvg } from '../src/render.mjs';
import { loadBrief, loadPlan } from './helpers.mjs';

/** 정해진 응답을 차례로 돌려주는 가짜 클라이언트. */
function scriptedClient(responses) {
  const requests = [];
  return {
    requests,
    beta: {
      messages: {
        create: async (params) => {
          requests.push(structuredClone(params));
          const next = responses.shift();
          if (!next) throw new Error('응답이 더 없다');
          return { model: params.model, usage: {}, stop_details: null, ...next };
        },
      },
    },
  };
}

const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });

test('제출, 수정, 확정으로 이어지는 루프', async () => {
  const broken = loadPlan();
  broken.levels[0].bearing_walls = [];
  const client = scriptedClient([
    { stop_reason: 'tool_use', content: [{ type: 'text', text: '첫 안을 제출합니다.' }, toolUse('t1', 'submit_plan', { plan: broken })] },
    { stop_reason: 'tool_use', content: [toolUse('t2', 'finish', { plan_id: 'P1', summary: '끝' })] },
    { stop_reason: 'tool_use', content: [toolUse('t3', 'submit_plan', { plan: loadPlan() })] },
    { stop_reason: 'tool_use', content: [toolUse('t4', 'finish', { plan_id: 'P2', summary: '남향 2열 구성' })] },
  ]);
  const events = [];
  const result = await runDesignAgent({ client, brief: loadBrief(), onEvent: (e) => events.push(e) });

  assert.equal(result.status, 'finished');
  assert.equal(result.plan_id, 'P2');
  assert.equal(result.summary, '남향 2열 구성');
  assert.equal(result.store.plans.size, 2);
  assert.equal(client.requests.length, 4);

  const first = client.requests[0];
  assert.equal(first.model, 'claude-opus-5-5');
  assert.equal(first.fallbacks, 'default');
  assert.deepEqual(first.betas, ['server-side-fallback-2026-07-01']);
  assert.deepEqual(first.tools.map((t) => t.name), ['submit_plan', 'finish']);

  // 필수 항목이 남은 안은 확정이 거부되고, 그 결과가 오류로 모델에 돌아간다.
  const rejected = client.requests[2].messages.at(-1);
  assert.equal(rejected.role, 'user');
  assert.equal(rejected.content[0].tool_use_id, 't2');
  assert.equal(rejected.content[0].is_error, true);
  assert.match(rejected.content[0].content, /W-SPAN/);

  // 대화 기록은 덧붙이기만 한다.
  const last = client.requests[3].messages;
  assert.deepEqual(last.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user']);
  assert.ok(events.some((e) => e.type === 'text'));
});

test('도면 오류가 있는 제출은 등록되지 않는다', () => {
  const store = createStore(loadBrief());
  const bad = loadPlan();
  bad.levels[0].spaces[1].x -= 610;
  const result = store.submit(bad);
  assert.equal(result.ok, false);
  assert.equal(store.plans.size, 0);
  assert.equal(store.submit(undefined).ok, false);
  assert.equal(store.finish('P9').ok, false);
});

test('거절, 도구 없는 종료, 턴 한도를 구분한다', async () => {
  const brief = loadBrief();
  const refusal = await runDesignAgent({ client: scriptedClient([{ stop_reason: 'refusal', content: [] }]), brief });
  assert.equal(refusal.status, 'refusal');
  const ended = await runDesignAgent({ client: scriptedClient([{ stop_reason: 'end_turn', content: [{ type: 'text', text: '끝' }] }]), brief });
  assert.equal(ended.status, 'ended_without_finish');
  const loop = Array.from({ length: 2 }, (_, i) => ({ stop_reason: 'tool_use', content: [toolUse(`t${i}`, 'submit_plan', { plan: loadPlan() })] }));
  const capped = await runDesignAgent({ client: scriptedClient(loop), brief, maxTurns: 2 });
  assert.equal(capped.status, 'max_turns');
  assert.equal(capped.store.plans.size, 2);
});

test('도면에는 모든 실과 검토 결과가 들어간다', () => {
  const plan = loadPlan();
  plan.levels[0].openings[0].width_mm = 3660;
  const store = createStore(loadBrief());
  store.submit(plan);
  const svg = renderSvg(plan, loadBrief(), { review: store.plans.get('P1').review });
  assert.ok(svg.startsWith('<svg'));
  for (const label of ['거실', '드레스룸', '주차', '도로 6m', '[권고]']) assert.ok(svg.includes(label), label);
});
