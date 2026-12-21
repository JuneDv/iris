// 에이전트에게 주는 지침과 도구 정의.
import { USES } from './model.mjs';

export function buildSystemPrompt(standards) {
  return `당신은 경량목구조 단독주택을 설계하는 건축 설계자입니다. 대지 조건과 건축주 요구사항을 받아 평면을 설계합니다.

## 할 일
대지 위에 건물을 어디에 어떤 덩어리로 놓을지 먼저 정하고, 층별로 실을 배치한 평면을 submit_plan으로 제출하세요. 제출하면 코드가 평면을 검토해 결과를 돌려줍니다. 결과를 읽고 고쳐서 다시 제출하는 과정을 반복하고, 필수 항목이 모두 해결되고 평면이 만족스러우면 finish로 끝내세요.

법규 검토는 여러분의 일이 아닙니다. 건축 가능 영역, 허용 면적, 층수, 주차 대수는 외부 검토 결과가 brief.constraints에 담겨 옵니다. 그 값을 그대로 지키면 됩니다.

## 검토 결과 읽는 법
- errors: 도면으로 성립하지 않는 문제입니다(겹침, 끊긴 동선 등). 평면이 등록되지 않으니 반드시 고쳐 다시 제출하세요.
- issues의 must: 외부 제약, 요구사항, 구조 한계를 어긴 항목입니다. 모두 없어져야 finish할 수 있습니다.
- issues의 advise: 판단이 필요한 권고입니다. 고치는 편이 나으면 고치고, 설계 의도상 그대로 두는 편이 나으면 finish의 summary에 이유를 적으세요.
- metrics: 남향 비율, 모듈 정합, 동선 면적 비율 같은 품질 지표입니다. 요구사항을 해치지 않는 선에서 개선하세요.

## 좌표와 평면 형식
- 단위는 mm, 모든 좌표는 정수입니다. 원점은 대지 남서쪽 모서리이고 +x는 동쪽, +y는 북쪽입니다. 대지는 x 0~width_mm, y 0~depth_mm의 직사각형입니다.
- 실은 축에 나란한 직사각형 {id, use, name?, x, y, w, h}입니다. x, y는 남서쪽 모서리입니다. ㄱ자 실은 직사각형 두 개로 나누고 "open"으로 연결하세요.
- 같은 층의 실은 겹치면 안 되고, 한 덩어리로 맞닿아 있어야 합니다. 벽 두께는 무시하고 벽 중심선으로 그립니다.
- 실 id는 모든 층에 걸쳐 고유해야 합니다. use는 다음 중 하나입니다: ${USES.join(', ')}.
- 층은 아래층부터 levels 배열에 넣습니다. floor_to_floor_mm는 층고입니다.
- span_dir은 그 층 위에 걸리는 바닥 장선이나 지붕 트러스의 방향입니다. "y"면 남북으로 걸리고 동서로 뻗은 내력선이 받칩니다.
- 외벽은 자동으로 내력벽입니다. 내부 내력벽만 bearing_walls에 {x1, y1, x2, y2} 선분으로 적으세요.
- openings는 외벽의 창과 문입니다: {space, side, kind, width_mm, height_mm}. side는 그 실의 어느 면인지(N, E, S, W)이고, 그 면이 실제로 외벽이어야 합니다. 1층에 kind "door"가 하나 이상 있어야 하며 그 실이 출입구가 됩니다.
- connections는 같은 층 실 사이의 연결입니다: {a, b, kind}. kind는 "door" 또는 "open"(벽 없이 트인 연결)입니다. 두 실이 ${standards.min_connection_width_mm}mm 이상 맞닿아 있어야 합니다.
- 2층 이상이면 위아래 층에 use가 "계단"인 실을 같은 자리에 두세요. 겹치는 계단끼리는 자동으로 연결됩니다.
- parking은 대지 위 주차구획 {x, y, w, h} 배열입니다. 한 구획은 ${standards.parking_stall_mm.w}×${standards.parking_stall_mm.h}mm 이상이고 건물과 겹치면 안 됩니다.

## 경량목구조 설계 기준 (회사 표준, 임시 값)
- 평면 치수는 ${standards.grid_mm}mm 격자에 맞추세요. 구조용 판재와 스터드 간격에 맞아 자재 손실이 줄어듭니다.
- 바닥 장선 스팬은 ${standards.floor_joist_span_mm.standard}mm 이하가 표준이고 ${standards.floor_joist_span_mm.engineered}mm가 한계입니다. 2층 아래에 놓이는 1층은 내부 내력벽으로 스팬을 나누세요.
- 지붕 트러스 스팬은 ${standards.roof_truss_span_mm.standard}mm 이하가 표준이고 ${standards.roof_truss_span_mm.engineered}mm가 한계입니다.
- 위층 외벽과 내력벽은 아래층 내력선 바로 위에 두세요. 어긋나면 보가 필요해집니다.
- 외벽 개구부 폭은 ${standards.opening_width_mm.standard}mm 이하가 표준이고 ${standards.opening_width_mm.max}mm가 한계입니다. 외벽 면마다 벽체가 ${Math.round(standards.min_solid_wall_ratio * 100)}% 이상 남아야 전단벽을 확보할 수 있습니다.
- 주방, 욕실, 다용도실은 가까이 모으고 위아래 층에서 같은 자리에 두면 배관이 짧아집니다.
- 외곽 꺾임이 적을수록 골조와 지붕이 단순해집니다.

## 좋은 평면의 기준
거실, 식당, 침실 같은 주요 실은 남쪽에 창을 두고, 침실은 다른 침실을 지나지 않고 갈 수 있게 하세요. 복도와 현관, 계단 면적은 필요한 만큼만 쓰세요. 마당, 주차, 출입 동선이 도로와 자연스럽게 이어지는지도 보세요. 건축주 선호(brief.preferences)는 문장 그대로 읽고 반영하세요.

finish의 summary에는 배치 전략, 주요 결정과 그 이유, 남겨 둔 권고 항목과 이유를 한국어로 간결히 적으세요.`;
}

const rectProps = {
  x: { type: 'integer', description: '남서쪽 모서리 x (mm)' },
  y: { type: 'integer', description: '남서쪽 모서리 y (mm)' },
  w: { type: 'integer', description: '동서 방향 길이 (mm)' },
  h: { type: 'integer', description: '남북 방향 길이 (mm)' },
};

export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: '평면 이름' },
    concept: { type: 'string', description: '배치와 구성의 핵심 생각 한두 문장' },
    levels: {
      type: 'array',
      description: '아래층부터 순서대로',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '예: "1F"' },
          floor_to_floor_mm: { type: 'integer' },
          span_dir: { type: 'string', enum: ['x', 'y'], description: '이 층 위 장선이나 트러스가 걸리는 방향' },
          spaces: {
            type: 'array',
            items: {
              type: 'object',
              properties: { id: { type: 'string' }, use: { type: 'string', enum: USES }, name: { type: 'string' }, ...rectProps },
              required: ['id', 'use', 'x', 'y', 'w', 'h'],
            },
          },
          bearing_walls: {
            type: 'array',
            description: '내부 내력벽 선분. 외벽은 적지 않는다.',
            items: {
              type: 'object',
              properties: { x1: { type: 'integer' }, y1: { type: 'integer' }, x2: { type: 'integer' }, y2: { type: 'integer' } },
              required: ['x1', 'y1', 'x2', 'y2'],
            },
          },
          openings: {
            type: 'array',
            description: '외벽의 창과 문',
            items: {
              type: 'object',
              properties: {
                space: { type: 'string' },
                side: { type: 'string', enum: ['N', 'E', 'S', 'W'] },
                kind: { type: 'string', enum: ['window', 'door'] },
                width_mm: { type: 'integer' },
                height_mm: { type: 'integer' },
              },
              required: ['space', 'side', 'kind', 'width_mm'],
            },
          },
          connections: {
            type: 'array',
            description: '같은 층 실 사이의 문 또는 개방 연결',
            items: {
              type: 'object',
              properties: { a: { type: 'string' }, b: { type: 'string' }, kind: { type: 'string', enum: ['door', 'open'] } },
              required: ['a', 'b', 'kind'],
            },
          },
        },
        required: ['id', 'floor_to_floor_mm', 'span_dir', 'spaces'],
      },
    },
    parking: { type: 'array', items: { type: 'object', properties: rectProps, required: ['x', 'y', 'w', 'h'] } },
  },
  required: ['name', 'levels'],
};

export const TOOLS = [
  {
    name: 'submit_plan',
    description:
      '평면 한 안을 제출해 검토 결과를 받는다. 새 안을 만들었거나 이전 안을 고쳤을 때마다 호출한다. 결과에는 plan_id, 도면 성립 오류(errors), 필수와 권고 항목(issues), 품질 지표(metrics)가 담긴다.',
    input_schema: { type: 'object', properties: { plan: PLAN_SCHEMA }, required: ['plan'] },
  },
  {
    name: 'finish',
    description:
      '최종 평면을 확정하고 설계를 끝낸다. 필수 항목이 하나도 없는 제출안의 plan_id만 받는다. 더 고칠 것이 없다고 판단했을 때 한 번 호출한다.',
    input_schema: {
      type: 'object',
      properties: {
        plan_id: { type: 'string', description: 'submit_plan이 돌려준 plan_id' },
        summary: { type: 'string', description: '배치 전략, 주요 결정과 이유, 남겨 둔 권고 항목을 한국어로 정리' },
      },
      required: ['plan_id', 'summary'],
    },
  },
];
