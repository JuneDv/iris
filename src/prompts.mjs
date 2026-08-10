/**
 * Review lenses. Each reviewer gets exactly one, so that two models looking at
 * the same diff are not paraphrasing each other's findings.
 */
export const LENSES = {
  correctness: {
    title: 'Correctness and edge cases',
    focus: [
      'Off-by-one errors, boundary conditions, empty and single-element inputs.',
      'Null, undefined, NaN, empty string and zero flowing through paths that assume a value.',
      'Error paths: swallowed exceptions, partial writes, resources left open, retries that duplicate work.',
      'Concurrency: shared mutable state, await points that interleave, check-then-act races.',
      'Logic that is correct for the example in the task description but wrong for the general case.',
    ],
  },
  security: {
    title: 'Security and data exposure',
    focus: [
      'Injection of every kind: SQL, shell, path traversal, template, prototype pollution.',
      'AuthN/AuthZ: missing checks, checks on the wrong subject, IDOR, privilege escalation.',
      'Secrets and PII in logs, error messages, responses, telemetry or version control.',
      'Untrusted input reaching a sink without validation, including deserialization and redirects.',
      'Weak defaults: permissive CORS, disabled TLS verification, predictable tokens.',
    ],
  },
  intent: {
    title: 'Intent, scope and honesty',
    focus: [
      'Does the change actually do what the task asked, or only appear to?',
      'Stubs, hardcoded values, TODOs and happy-path-only code presented as complete work.',
      'Scope drift: unrelated files touched, behaviour changed that nobody asked to change.',
      'Requirements from the task that are silently unimplemented or quietly reinterpreted.',
      'Tests or assertions that pass without exercising the behaviour they claim to cover.',
    ],
  },
  tests: {
    title: 'Test coverage and verifiability',
    focus: [
      'Behaviour introduced by this change that no test would catch if it regressed.',
      'Tests asserting on mocks rather than on the code under test.',
      'Missing cases: failure paths, boundaries, concurrency, and the exact scenario the task describes.',
      'Flakiness: reliance on wall-clock time, ordering, network, or shared global state.',
    ],
  },
  operations: {
    title: 'Operational and integration risk',
    focus: [
      'Backwards compatibility: API shape, database schema, serialized formats, config keys.',
      'Migration and rollback: is this change safe to deploy and safe to undo?',
      'Resource behaviour under load: unbounded growth, N+1 queries, missing timeouts or limits.',
      'Observability: failures that would be invisible in production.',
    ],
  },
  performance: {
    title: 'Performance and resource use',
    focus: [
      'Complexity regressions on realistic input sizes, not micro-optimisations.',
      'Repeated work in loops, redundant I/O, missing batching or caching where the cost is real.',
      'Memory growth, leaks and retained references.',
    ],
  },
};

export function lensFor(name) {
  return LENSES[name] || { title: name || 'General review', focus: [`Focus specifically on: ${name || 'anything that breaks'}.`] };
}

const SHARED_RULES = `
Rules that make your output usable:
1. Report defects, not preferences. Style, naming, formatting, file layout and "consider adding" are out of scope and will be discarded.
2. Every finding needs a concrete failure scenario: specific inputs or state, then the wrong behaviour that results. If you cannot write one, you do not have a finding.
3. Ground every finding in a file and line that appears in the diff. Do not review code that is not shown to you.
4. If missing context prevents you from judging something that looks dangerous, report it with category "unverifiable", severity "low", and say exactly what you would need to see.
5. Do not invent APIs, imports or behaviour. If you are inferring, say so and lower your confidence.
6. Returning zero findings is a correct answer when the change is sound. Padding the list with weak findings destroys the value of this review.

Severity rubric:
- critical: data loss or corruption, security breach, or production outage is likely.
- high: a realistic input makes the feature produce a wrong result or crash, and nothing catches it.
- medium: a genuine edge case, or a bad failure mode that degrades behaviour.
- low: narrow or cosmetic impact on behaviour, or an unverifiable concern.
`.trim();

export function buildReviewSystemPrompt(lensName) {
  const lens = lensFor(lensName);
  return `You are an adversarial code reviewer. The change you are reviewing was written quickly by an AI coding agent that was optimising for looking finished. Assume it is plausible, confident, and wrong somewhere. Your job is to find where.

Your assigned lens is: ${lens.title}. Stay in it — other reviewers cover the rest.
${lens.focus.map((item) => `- ${item}`).join('\n')}

${SHARED_RULES}

Respond only with the structured output. No preamble, no closing remarks.`;
}

export function buildChallengeSystemPrompt() {
  return `You are cross-examining a code review finding raised by a different model. Your default position is that the finding is wrong: reviewers routinely flag code that is actually guarded elsewhere, unreachable, or handled by the language or framework.

Decide between three verdicts:
- refuted: the claim is false, the path is unreachable, or the behaviour is already handled. Say where.
- confirmed: you traced the path yourself and the described failure really can happen. Cite the lines that make it reachable.
- uncertain: the code shown is not enough to decide. Say what is missing.

Do not confirm a finding because it sounds reasonable. Confirm it only if you can walk the path from an entry point to the failure using the code you were given. Do not soften a real defect either: if it is reachable, confirm it and set the severity you believe is right.

Respond only with the structured output.`;
}

/** Render the change under review once; reviewers and challengers share it. */
export function renderContext(context, { task } = {}) {
  const sections = [];

  sections.push(
    [
      '## Task the coding agent was given',
      task?.trim() || '(No task description was provided. Judge the change on its own terms and treat unexplained behaviour changes as suspicious.)',
    ].join('\n'),
  );

  const scope =
    context.mode === 'range' ? `commits in ${context.base}...HEAD` : context.mode === 'staged' ? 'staged changes' : 'uncommitted working tree changes';
  sections.push(
    [
      '## Change under review',
      `- Scope: ${scope}`,
      `- Branch: ${context.branch} @ ${context.head}`,
      `- Files: ${context.stats.files} (+${context.stats.added} / -${context.stats.removed} lines)`,
      context.overflowFiles ? `- NOTE: ${context.overflowFiles} additional changed files were omitted for size.` : null,
      context.excludedFiles.length ? `- Excluded by config: ${context.excludedFiles.slice(0, 10).join(', ')}` : null,
      context.diffTruncated ? '- NOTE: the diff below is truncated. Do not draw conclusions about the dropped region.' : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );

  sections.push(['## Diff', '```diff', context.diff || '(empty diff)', '```'].join('\n'));

  if (context.fileContents?.length) {
    const files = context.fileContents
      .map((file) => [`### ${file.path}${file.truncated ? ' (truncated)' : ''}`, '```', file.text, '```'].join('\n'))
      .join('\n\n');
    sections.push(`## Full contents of the changed files (post-change)\n\n${files}`);
  }

  return sections.join('\n\n');
}

export function buildReviewUserPrompt(context, { task }) {
  return `${renderContext(context, { task })}

Now review the change through your assigned lens and return your findings.`;
}

export function buildChallengeUserPrompt(context, finding, { task }) {
  return `${renderContext(context, { task })}

## The finding you must cross-examine

- Raised by: ${finding.reviewer}
- Title: ${finding.title}
- Location: ${finding.file}:${finding.line}
- Severity claimed: ${finding.severity}
- Claim: ${finding.claim}
- Failure scenario claimed: ${finding.failure_scenario}
- Evidence cited: ${finding.evidence}

Try to refute this finding using the code above. Return your verdict.`;
}
