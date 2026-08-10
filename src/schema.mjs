export const SEVERITIES = ['critical', 'high', 'medium', 'low'];
export const VERDICTS = ['confirmed', 'refuted', 'uncertain'];

/** Structured output contract every reviewer must satisfy. */
export const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'One or two sentences on what the change does and whether it holds up. Not a list of the findings.',
    },
    findings: {
      type: 'array',
      description: 'Defects in the change under review. An empty array is a valid and expected answer.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'One line naming the defect, no more than 100 characters.' },
          file: { type: 'string', description: 'Repository-relative path from the diff.' },
          line: { type: 'integer', description: 'Line number in the post-change file. Use 0 when it applies to the whole file.' },
          severity: { type: 'string', enum: SEVERITIES },
          category: {
            type: 'string',
            description: 'Short kebab-case slug, e.g. correctness, security, data-loss, race-condition, missing-validation, scope-drift, unverifiable.',
          },
          claim: { type: 'string', description: 'One sentence stating the defect as a falsifiable claim about the code.' },
          failure_scenario: {
            type: 'string',
            description: 'Concrete inputs or state, then the wrong behaviour that results. Must be specific enough to turn into a test.',
          },
          evidence: { type: 'string', description: 'The exact lines or symbols from the diff that support the claim.' },
          suggested_fix: { type: 'string', description: 'The smallest change that removes the defect.' },
          confidence: { type: 'number', description: 'Between 0 and 1. Below 0.5 means you are guessing.' },
        },
        required: ['title', 'file', 'line', 'severity', 'category', 'claim', 'failure_scenario', 'evidence', 'suggested_fix', 'confidence'],
      },
    },
  },
  required: ['summary', 'findings'],
};

/** Structured output contract for the cross-examination stage. */
export const CHALLENGE_SCHEMA = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      enum: VERDICTS,
      description: 'confirmed: the defect is real and reachable. refuted: the claim is wrong or unreachable. uncertain: cannot tell from the context given.',
    },
    reasoning: { type: 'string', description: 'The specific code path that decides it. Cite lines.' },
    severity: { type: 'string', enum: SEVERITIES, description: 'Your own severity, which may differ from the reviewer’s.' },
    refutation: { type: 'string', description: 'If refuted or uncertain, the strongest argument against the claim. Otherwise an empty string.' },
  },
  required: ['verdict', 'reasoning', 'severity', 'refutation'],
};

/**
 * Gemini's responseSchema accepts an OpenAPI subset: uppercase type names and a
 * restricted key set. Anything else makes the request fail with 400.
 */
export function toGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (typeof schema !== 'object' || schema === null) return schema;
  const allowed = new Set(['type', 'description', 'enum', 'items', 'properties', 'required', 'nullable', 'format', 'minItems', 'maxItems', 'propertyOrdering']);
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!allowed.has(key)) continue;
    if (key === 'type') out.type = String(value).toUpperCase();
    else if (key === 'properties') {
      out.properties = Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, toGeminiSchema(sub)]));
      out.propertyOrdering = Object.keys(value);
    } else if (key === 'items') out.items = toGeminiSchema(value);
    else out[key] = value;
  }
  return out;
}

/**
 * Coerce a model's structured output into the shape the rest of the pipeline
 * relies on. Models occasionally return a bare array, a string severity outside
 * the enum, or a confidence as a string; none of that should crash a review.
 */
export function normalizeFindingsPayload(payload, { reviewerId }) {
  const source = Array.isArray(payload) ? { findings: payload } : payload || {};
  const findings = Array.isArray(source.findings) ? source.findings : [];
  return {
    summary: typeof source.summary === 'string' ? source.summary : '',
    findings: findings.filter(Boolean).map((finding) => normalizeFinding(finding, reviewerId)),
  };
}

function normalizeFinding(finding, reviewerId) {
  const severity = SEVERITIES.includes(String(finding.severity).toLowerCase()) ? String(finding.severity).toLowerCase() : 'medium';
  const confidence = Number(finding.confidence);
  return {
    title: String(finding.title || finding.claim || 'Untitled finding').slice(0, 200),
    file: String(finding.file || '').replace(/^\.\//, ''),
    line: Number.isFinite(Number(finding.line)) ? Math.max(0, Math.trunc(Number(finding.line))) : 0,
    severity,
    category: String(finding.category || 'correctness').toLowerCase().replace(/\s+/g, '-'),
    claim: String(finding.claim || finding.title || ''),
    failure_scenario: String(finding.failure_scenario || ''),
    evidence: String(finding.evidence || ''),
    suggested_fix: String(finding.suggested_fix || ''),
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.5,
    reviewer: reviewerId,
  };
}

export function normalizeChallengePayload(payload) {
  const source = payload || {};
  const verdict = VERDICTS.includes(String(source.verdict).toLowerCase()) ? String(source.verdict).toLowerCase() : 'uncertain';
  return {
    verdict,
    reasoning: String(source.reasoning || ''),
    severity: SEVERITIES.includes(String(source.severity).toLowerCase()) ? String(source.severity).toLowerCase() : null,
    refutation: String(source.refutation || ''),
  };
}
