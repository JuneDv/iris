import { createHash } from 'node:crypto';

/** Stable short hash, used for diff fingerprints and finding ids. */
export function sha1(input) {
  return createHash('sha1').update(input).digest('hex');
}

export function shortHash(input, len = 12) {
  return sha1(input).slice(0, len);
}

/** Deep merge of plain objects. Arrays are replaced, not concatenated. */
export function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override === undefined ? base : override;
  }
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
}

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Run tasks with a bounded number of in-flight promises, preserving input order. */
export async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const size = Math.max(1, Math.min(limit || 1, items.length || 1));
  const runners = Array.from({ length: size }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

export class HttpError extends Error {
  constructor(status, body, url) {
    super(`HTTP ${status} from ${url}: ${String(body).slice(0, 400)}`);
    this.name = 'HttpError';
    this.status = status;
    this.body = body;
  }

  /** 408/409/429 and 5xx are worth another attempt; 4xx generally is not. */
  get retryable() {
    return this.status === 408 || this.status === 409 || this.status === 429 || this.status >= 500;
  }
}

/**
 * POST JSON with timeout, bounded retries and exponential backoff with jitter.
 * Retries only on transport errors, timeouts and retryable HTTP statuses.
 */
export async function postJson(url, { headers = {}, body, timeoutMs = 120000, retries = 2, signal } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) throw signal.reason ?? new Error('aborted');
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) throw new HttpError(response.status, text, url);
      return text ? JSON.parse(text) : {};
    } catch (error) {
      lastError = error;
      const retryable = error instanceof HttpError ? error.retryable : !signal?.aborted;
      if (!retryable || attempt === retries) break;
      await sleep(backoffMs(attempt));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw lastError;
}

export async function getJson(url, { headers = {}, timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) throw new HttpError(response.status, text, url);
    return text ? JSON.parse(text) : {};
  } finally {
    clearTimeout(timer);
  }
}

export function backoffMs(attempt, baseMs = 500, capMs = 8000) {
  const exponential = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.round(exponential / 2 + Math.random() * (exponential / 2));
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Extract the first JSON object or array from a model response that may be
 * wrapped in prose or a ```json fence. Returns null when nothing parses.
 */
export function extractJson(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const candidates = [];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1]);
  candidates.push(trimmed);
  const firstBrace = trimmed.search(/[[{]/);
  if (firstBrace > 0) candidates.push(trimmed.slice(firstBrace));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate.trim());
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/** Jaccard similarity over lowercased word tokens, used to cluster findings. */
export function tokenSimilarity(a, b) {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared++;
  return shared / (left.size + right.size - shared);
}

const STOP_WORDS = new Set(['the', 'a', 'an', 'is', 'to', 'of', 'in', 'on', 'and', 'or', 'for', 'with', 'when', 'that', 'this', 'it', 'be', 'can', 'not']);

function tokenSet(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((token) => token.length > 2 && !STOP_WORDS.has(token)),
  );
}

/** Truncate text to a byte budget, marking where content was dropped. */
export function truncateBytes(text, maxBytes, label = 'content') {
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.byteLength <= maxBytes) return { text, truncated: false, originalBytes: buffer.byteLength };
  const kept = buffer.subarray(0, maxBytes).toString('utf8');
  const dropped = buffer.byteLength - maxBytes;
  return {
    text: `${kept}\n\n[... iris truncated ${dropped} bytes of ${label}; review is incomplete for the dropped region ...]`,
    truncated: true,
    originalBytes: buffer.byteLength,
  };
}
