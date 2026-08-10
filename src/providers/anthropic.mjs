import { extractJson, getJson, postJson } from '../util.mjs';

const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const API_VERSION = '2023-06-01';
const TOOL_NAME = 'submit_structured_report';

function credentials(env) {
  const apiKey = env.IRIS_ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY || null;
  const authToken = env.IRIS_ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_AUTH_TOKEN || null;
  return { apiKey, authToken };
}

/**
 * `ANTHROPIC_BASE_URL` is often already pointed at a gateway by the surrounding
 * tooling, and that gateway may not accept a raw API key. `IRIS_ANTHROPIC_BASE_URL`
 * always wins so a review can be aimed at the real API regardless.
 */
function baseUrl(env) {
  return (env.IRIS_ANTHROPIC_BASE_URL || env.ANTHROPIC_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
}

function authHeaders(env) {
  const { apiKey, authToken } = credentials(env);
  if (apiKey) return { 'x-api-key': apiKey, 'anthropic-version': API_VERSION };
  if (authToken) return { authorization: `Bearer ${authToken}`, 'anthropic-version': API_VERSION };
  throw new Error('ANTHROPIC_API_KEY is not set. Run `iris doctor` for setup instructions.');
}

export const anthropic = {
  name: 'anthropic',
  envKeys: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'IRIS_ANTHROPIC_API_KEY'],

  isConfigured(env = process.env) {
    const { apiKey, authToken } = credentials(env);
    return Boolean(apiKey || authToken);
  },

  async complete({ model, system, user, schema, temperature = 0.2, maxTokens = 8192, timeoutMs, retries, env = process.env, signal }) {
    const response = await postJson(`${baseUrl(env)}/v1/messages`, {
      headers: authHeaders(env),
      timeoutMs,
      retries,
      signal,
      body: {
        model,
        max_tokens: maxTokens,
        temperature,
        system,
        messages: [{ role: 'user', content: user }],
        ...(schema
          ? {
              tools: [{ name: TOOL_NAME, description: 'Submit the review result in the required structure.', input_schema: schema }],
              tool_choice: { type: 'tool', name: TOOL_NAME },
            }
          : {}),
      },
    });

    const blocks = response.content || [];
    const toolUse = blocks.find((block) => block.type === 'tool_use');
    const data = toolUse ? toolUse.input : extractJson(blocks.filter((block) => block.type === 'text').map((block) => block.text).join(''));
    if (!data) {
      throw new Error(`Anthropic returned no structured output (stop_reason: ${response.stop_reason ?? 'unknown'})`);
    }

    return {
      data,
      usage: { inputTokens: response.usage?.input_tokens ?? null, outputTokens: response.usage?.output_tokens ?? null },
    };
  },

  async listModels(env = process.env) {
    const response = await getJson(`${baseUrl(env)}/v1/models?limit=100`, { headers: authHeaders(env) });
    return (response.data || []).map((model) => ({ id: model.id, description: model.display_name || '' }));
  },
};
