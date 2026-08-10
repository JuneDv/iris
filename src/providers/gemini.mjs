import { toGeminiSchema } from '../schema.mjs';
import { extractJson, getJson, postJson } from '../util.mjs';

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';

function apiKey(env) {
  return env.IRIS_GEMINI_API_KEY || env.GEMINI_API_KEY || env.GOOGLE_API_KEY || null;
}

function baseUrl(env) {
  return (env.IRIS_GEMINI_BASE_URL || env.GEMINI_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
}

export const gemini = {
  name: 'gemini',
  envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'IRIS_GEMINI_API_KEY'],

  isConfigured(env = process.env) {
    return Boolean(apiKey(env));
  },

  async complete({ model, system, user, schema, temperature = 0.2, maxTokens = 8192, timeoutMs, retries, env = process.env, signal }) {
    const key = apiKey(env);
    if (!key) throw new Error('GEMINI_API_KEY is not set. Run `iris doctor` for setup instructions.');

    const response = await postJson(`${baseUrl(env)}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      headers: { 'x-goog-api-key': key },
      timeoutMs,
      retries,
      signal,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          responseMimeType: 'application/json',
          ...(schema ? { responseSchema: toGeminiSchema(schema) } : {}),
        },
      },
    });

    if (response.promptFeedback?.blockReason) {
      throw new Error(`Gemini refused the request: ${response.promptFeedback.blockReason}`);
    }
    const candidate = response.candidates?.[0];
    if (!candidate) throw new Error('Gemini returned no candidates');
    if (candidate.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
      throw new Error(`Gemini stopped early: ${candidate.finishReason}`);
    }

    const text = (candidate.content?.parts || [])
      .map((part) => part.text || '')
      .join('')
      .trim();
    const data = extractJson(text);
    if (!data) {
      const hint = candidate.finishReason === 'MAX_TOKENS' ? ' (hit maxOutputTokens; the JSON was cut off)' : '';
      throw new Error(`Gemini did not return parseable JSON${hint}: ${text.slice(0, 300)}`);
    }

    return {
      data,
      usage: {
        inputTokens: response.usageMetadata?.promptTokenCount ?? null,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
      },
    };
  },

  async listModels(env = process.env) {
    const key = apiKey(env);
    if (!key) throw new Error('GEMINI_API_KEY is not set');
    const response = await getJson(`${baseUrl(env)}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
    return (response.models || [])
      .filter((model) => (model.supportedGenerationMethods || []).includes('generateContent'))
      .map((model) => ({ id: model.name.replace(/^models\//, ''), description: model.displayName || '' }));
  },
};
