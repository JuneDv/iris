const PLACEHOLDER = '«redacted-by-iris»';

/**
 * Patterns for material that must never leave the machine in a review payload.
 * Redaction is a safety net, not a substitute for excluding secret files: the
 * `context.exclude` list is the primary control.
 */
const RULES = [
  { name: 'private-key-block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { name: 'openai-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'google-key', pattern: /\bAIza[0-9A-Za-z_-]{35}/g },
  { name: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { name: 'slack-token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { name: 'bearer-header', pattern: /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi },
  { name: 'connection-string', pattern: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+):([^\s@/]{4,})@/gi, replace: (_m, prefix) => `${prefix}:${PLACEHOLDER}@` },
  {
    name: 'assigned-secret',
    pattern: /((?:api[_-]?key|secret|token|password|passwd|credential)[a-z0-9_-]*\s*[:=]\s*)(['"`])([^'"`\n]{8,})\2/gi,
    replace: (_m, assignment, quote) => `${assignment}${quote}${PLACEHOLDER}${quote}`,
  },
];

/**
 * Replace credential-shaped substrings. Returns the cleaned text plus a count
 * per rule so callers can report what was scrubbed.
 */
export function redact(text, { enabled = true } = {}) {
  if (!enabled || typeof text !== 'string' || text.length === 0) {
    return { text: text ?? '', redactions: {}, count: 0 };
  }
  let output = text;
  const redactions = {};
  for (const rule of RULES) {
    let hits = 0;
    output = output.replace(rule.pattern, (...args) => {
      hits++;
      return rule.replace ? rule.replace(...args) : PLACEHOLDER;
    });
    if (hits > 0) redactions[rule.name] = hits;
  }
  return { text: output, redactions, count: Object.values(redactions).reduce((sum, n) => sum + n, 0) };
}

export { PLACEHOLDER };
