import { clusterFindings, maxSeverity } from './cluster.mjs';
import { applyGate } from './gate.mjs';
import { PROVIDERS, partitionReviewers } from './providers/index.mjs';
import { buildChallengeSystemPrompt, buildChallengeUserPrompt, buildReviewSystemPrompt, buildReviewUserPrompt } from './prompts.mjs';
import { CHALLENGE_SCHEMA, FINDINGS_SCHEMA, normalizeChallengePayload, normalizeFindingsPayload } from './schema.mjs';
import { mapWithConcurrency } from './util.mjs';

/**
 * Two-stage adversarial review.
 *
 * Stage 1: every reviewer attacks the change through its own lens, in parallel.
 * Stage 2: every surviving finding is handed to a model from a different family
 *          which is told to refute it. What cannot be refuted is what we report.
 */
export async function runReview({ config, context, task = '', env = process.env, providers = PROVIDERS, onEvent = () => {}, signal } = {}) {
  const startedAt = Date.now();
  const { usable, unusable } = partitionReviewers(config.reviewers, env, providers);
  if (usable.length === 0) {
    const reasons = unusable.map(({ reviewer, reason }) => `  - ${reviewer.id}: ${reason}`).join('\n');
    throw new Error(`No reviewer is usable, so there is nothing adversarial about this review.\n${reasons}\n\nRun \`iris doctor\` for setup instructions.`);
  }

  const runtime = config.runtime ?? {};
  const warnings = unusable.map(({ reviewer, reason }) => `reviewer "${reviewer.id}" skipped: ${reason}`);
  if (new Set(usable.map((reviewer) => reviewer.provider)).size < 2) {
    warnings.push(
      `all usable reviewers are on provider "${usable[0].provider}"; cross-examination cannot be independent. Configure a second provider for a real adversarial review.`,
    );
  }

  onEvent({ type: 'review:start', reviewers: usable.map((reviewer) => reviewer.id) });

  const reviewRuns = await mapWithConcurrency(usable, runtime.concurrency ?? 4, async (reviewer) => {
    const startedReviewer = Date.now();
    try {
      const provider = resolveProvider(providers, reviewer.provider);
      const { data, usage } = await provider.complete({
        model: reviewer.model,
        system: buildReviewSystemPrompt(reviewer.lens),
        user: buildReviewUserPrompt(context, { task }),
        schema: FINDINGS_SCHEMA,
        temperature: reviewer.temperature ?? 0.2,
        maxTokens: reviewer.maxTokens ?? 8192,
        timeoutMs: runtime.timeoutMs ?? 120000,
        retries: runtime.retries ?? 2,
        env,
        signal,
      });
      const payload = normalizeFindingsPayload(data, { reviewerId: reviewer.id });
      onEvent({ type: 'review:reviewer-done', reviewer: reviewer.id, findings: payload.findings.length });
      return { reviewer, ok: true, ...payload, usage, durationMs: Date.now() - startedReviewer };
    } catch (error) {
      onEvent({ type: 'review:reviewer-failed', reviewer: reviewer.id, error: error.message });
      return { reviewer, ok: false, error: error.message, summary: '', findings: [], usage: null, durationMs: Date.now() - startedReviewer };
    }
  });

  const succeeded = reviewRuns.filter((run) => run.ok);
  if (succeeded.length === 0) {
    const detail = reviewRuns.map((run) => `  - ${run.reviewer.id}: ${run.error}`).join('\n');
    throw new Error(`Every reviewer failed:\n${detail}`);
  }

  const clustered = clusterFindings(succeeded.flatMap((run) => run.findings));
  onEvent({ type: 'review:clustered', raw: succeeded.reduce((sum, run) => sum + run.findings.length, 0), clustered: clustered.length });

  const crossExamine = config.crossExamine ?? {};
  const challengeRuns = crossExamine.enabled === false ? [] : await runCrossExamination({ findings: clustered, reviewers: usable, config, context, task, env, providers, onEvent, signal });

  const adjudicated = clustered.map((finding, index) => adjudicate(finding, challengeRuns.filter((run) => run.findingIndex === index)));
  const gate = applyGate(adjudicated, config.gate);

  return {
    startedAt,
    finishedAt: Date.now(),
    durationMs: Date.now() - startedAt,
    task,
    context: {
      mode: context.mode,
      base: context.base,
      branch: context.branch,
      head: context.head,
      stats: context.stats,
      fingerprint: context.fingerprint,
      files: context.files.map((file) => file.path),
      excludedFiles: context.excludedFiles,
      diffTruncated: context.diffTruncated,
      redactions: context.redactions,
    },
    reviewers: reviewRuns.map((run) => ({
      id: run.reviewer.id,
      provider: run.reviewer.provider,
      model: run.reviewer.model,
      lens: run.reviewer.lens,
      ok: run.ok,
      error: run.error ?? null,
      summary: run.summary,
      findingCount: run.findings.length,
      durationMs: run.durationMs,
      usage: run.usage ?? null,
    })),
    findings: adjudicated,
    gate,
    warnings,
    usage: totalUsage([...reviewRuns, ...challengeRuns]),
  };
}

async function runCrossExamination({ findings, reviewers, config, context, task, env, providers, onEvent, signal }) {
  const crossExamine = config.crossExamine ?? {};
  const runtime = config.runtime ?? {};
  const jobs = [];

  findings.forEach((finding, findingIndex) => {
    const challengers = pickChallengers(finding, reviewers, crossExamine, findingIndex);
    for (const challenger of challengers) jobs.push({ finding, findingIndex, challenger });
  });

  if (jobs.length === 0) return [];
  onEvent({ type: 'review:cross-examine-start', challenges: jobs.length });

  return mapWithConcurrency(jobs, runtime.concurrency ?? 4, async ({ finding, findingIndex, challenger }) => {
    try {
      const provider = resolveProvider(providers, challenger.provider);
      const { data, usage } = await provider.complete({
        model: challenger.model,
        system: buildChallengeSystemPrompt(),
        user: buildChallengeUserPrompt(context, finding, { task }),
        schema: CHALLENGE_SCHEMA,
        temperature: crossExamine.temperature ?? 0,
        maxTokens: 4096,
        timeoutMs: runtime.timeoutMs ?? 120000,
        retries: runtime.retries ?? 2,
        env,
        signal,
      });
      const challenge = normalizeChallengePayload(data);
      return {
        findingIndex,
        challenger: challenger.id,
        sameProvider: challenger.sameProvider === true,
        ok: true,
        usage,
        reviewer: { id: challenger.id },
        ...challenge,
      };
    } catch (error) {
      onEvent({ type: 'review:challenge-failed', finding: finding.id, challenger: challenger.id, error: error.message });
      return { findingIndex, challenger: challenger.id, ok: false, error: error.message, usage: null, reviewer: { id: challenger.id } };
    }
  });
}

/**
 * Prefer a challenger from a provider that did not raise the finding. When only
 * one provider is configured, fall back to it but mark the challenge as
 * non-independent so the report can say so.
 */
export function pickChallengers(finding, reviewers, crossExamine = {}, rotation = 0) {
  const count = Math.max(1, crossExamine.challengersPerFinding ?? 1);
  const explicit = parseModelRef(crossExamine.model);
  if (explicit) return [{ id: `${explicit.provider}:${explicit.model}`, ...explicit }].slice(0, count);

  const pool = dedupeByModel(reviewers);
  const raisingProviders = new Set(
    finding.reviewers.map((id) => reviewers.find((reviewer) => reviewer.id === id)?.provider).filter(Boolean),
  );

  const marked = pool.map((entry) => ({ ...entry, sameProvider: raisingProviders.has(entry.provider) }));
  const independent = marked.filter((entry) => !entry.sameProvider);
  // Never let a reviewer cross-examine its own finding; a different reviewer on
  // the same provider is a weak challenger but better than none.
  const sameProvider = marked.filter((entry) => entry.sameProvider && !finding.reviewers.includes(entry.id));
  const ordered =
    crossExamine.preferDifferentProvider === false
      ? rotate([...independent, ...sameProvider], rotation)
      : [...rotate(independent, rotation), ...rotate(sameProvider, rotation)];

  const picked = [];
  const seen = new Set();
  for (const entry of ordered) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    picked.push(entry);
    if (picked.length === count) break;
  }
  return picked;
}

function adjudicate(finding, challenges) {
  const answered = challenges.filter((challenge) => challenge.ok);
  if (answered.length === 0) {
    return {
      ...finding,
      verdict: challenges.length > 0 ? 'uncertain' : 'unchallenged',
      challenges: challenges.map(toChallengeRecord),
      independentlyChallenged: false,
    };
  }

  const confirmed = answered.filter((challenge) => challenge.verdict === 'confirmed').length;
  const refuted = answered.filter((challenge) => challenge.verdict === 'refuted').length;
  const verdict = confirmed > refuted ? 'confirmed' : refuted > confirmed ? 'refuted' : 'uncertain';

  // A confirmed defect takes the harsher of the two severity judgements: the
  // challenger traced the path, but the reviewer saw the lens-specific impact.
  const severity =
    verdict === 'confirmed'
      ? answered.reduce((acc, challenge) => (challenge.severity ? maxSeverity(acc, challenge.severity) : acc), finding.severity)
      : finding.severity;

  return {
    ...finding,
    severity,
    verdict,
    challenges: answered.map(toChallengeRecord),
    independentlyChallenged: answered.some((challenge) => !challenge.sameProvider),
  };
}

function toChallengeRecord(challenge) {
  return {
    challenger: challenge.challenger,
    ok: challenge.ok,
    verdict: challenge.verdict ?? null,
    severity: challenge.severity ?? null,
    reasoning: challenge.reasoning ?? '',
    refutation: challenge.refutation ?? '',
    sameProvider: challenge.sameProvider === true,
    error: challenge.error ?? null,
  };
}

function parseModelRef(ref) {
  if (!ref || typeof ref !== 'string') return null;
  const [provider, ...rest] = ref.split(':');
  if (!provider || rest.length === 0) return null;
  return { provider, model: rest.join(':') };
}

function dedupeByModel(reviewers) {
  const seen = new Set();
  const out = [];
  for (const reviewer of reviewers) {
    const key = `${reviewer.provider}:${reviewer.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(reviewer);
  }
  return out;
}

function rotate(items, offset) {
  if (items.length === 0) return items;
  const shift = ((offset % items.length) + items.length) % items.length;
  return [...items.slice(shift), ...items.slice(0, shift)];
}

function resolveProvider(providers, name) {
  const provider = providers[name];
  if (!provider) throw new Error(`Unknown provider "${name}"`);
  return provider;
}

function totalUsage(runs) {
  return runs.reduce(
    (acc, run) => ({
      inputTokens: acc.inputTokens + (run.usage?.inputTokens ?? 0),
      outputTokens: acc.outputTokens + (run.usage?.outputTokens ?? 0),
    }),
    { inputTokens: 0, outputTokens: 0 },
  );
}
