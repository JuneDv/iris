import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const STATE_VERSION = 1;
const MAX_SESSIONS = 20;
const MAX_FINGERPRINTS = 30;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function statePath(root) {
  return join(root, '.iris', 'state.json');
}

export function readState(root) {
  const path = statePath(root);
  if (!existsSync(path)) return { version: STATE_VERSION, sessions: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    if (parsed?.version !== STATE_VERSION) return { version: STATE_VERSION, sessions: {} };
    return { version: STATE_VERSION, sessions: parsed.sessions ?? {} };
  } catch {
    return { version: STATE_VERSION, sessions: {} };
  }
}

export function writeState(root, state, { now = Date.now() } = {}) {
  const path = statePath(root);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(prune(state, now), null, 2)}\n`);
}

function prune(state, now) {
  const entries = Object.entries(state.sessions ?? {})
    .filter(([, session]) => now - (session.updatedAt ?? 0) < SESSION_TTL_MS)
    .sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
    .slice(0, MAX_SESSIONS);
  return { version: STATE_VERSION, sessions: Object.fromEntries(entries) };
}

export function getSession(state, sessionId) {
  return state.sessions?.[sessionId] ?? { reviewed: [], blocksByPrompt: {}, updatedAt: 0 };
}

/**
 * Loop protection for the Stop hook.
 *
 * Blocking a Stop puts Claude back to work, which produces another Stop. Two
 * rules keep that from becoming an endless argument: never review a diff whose
 * fingerprint we have already reviewed, and never block the same user prompt
 * more than `maxBlocksPerPrompt` times.
 */
export function shouldSkipReview({ state, sessionId, promptId, fingerprint, maxBlocksPerPrompt = 2, skipUnchangedDiff = true }) {
  const session = getSession(state, sessionId);
  if (skipUnchangedDiff && fingerprint && session.reviewed?.includes(fingerprint)) {
    return { skip: true, reason: 'this exact diff was already reviewed in this session' };
  }
  const blocks = session.blocksByPrompt?.[promptId ?? 'unknown'] ?? 0;
  if (blocks >= maxBlocksPerPrompt) {
    return { skip: true, reason: `already blocked this prompt ${blocks} time(s); handing control back to the user` };
  }
  return { skip: false, blocksSoFar: blocks };
}

export function recordReview(state, { sessionId, promptId, fingerprint, blocked, now = Date.now() }) {
  const session = getSession(state, sessionId);
  const reviewed = [...new Set([...(session.reviewed ?? []), fingerprint].filter(Boolean))].slice(-MAX_FINGERPRINTS);
  const key = promptId ?? 'unknown';
  const blocksByPrompt = { ...(session.blocksByPrompt ?? {}) };
  if (blocked) blocksByPrompt[key] = (blocksByPrompt[key] ?? 0) + 1;
  return {
    ...state,
    sessions: { ...(state.sessions ?? {}), [sessionId]: { reviewed, blocksByPrompt, updatedAt: now } },
  };
}

/** Latest full report, so the slash command can show details without re-running. */
export function writeLastReport(root, report) {
  const path = join(root, '.iris', 'last-review.json');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
}
