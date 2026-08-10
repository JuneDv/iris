const SEVERITY_BADGE = { critical: '🟥 CRITICAL', high: '🟧 HIGH', medium: '🟨 MEDIUM', low: '⬜ LOW' };
const VERDICT_BADGE = { confirmed: 'confirmed by cross-examination', refuted: 'refuted', uncertain: 'unresolved', unchallenged: 'not cross-examined' };

export function renderMarkdown(report, { maxAdvisory = 10 } = {}) {
  const lines = [];
  const { gate, context } = report;

  lines.push(`# iris adversarial review — ${gate.shouldBlock ? 'FIX FIRST' : 'no blocking findings'}`);
  lines.push('');
  lines.push(
    `\`${context.branch}@${context.head}\` · ${context.stats.files} files (+${context.stats.added}/-${context.stats.removed}) · ` +
      `${report.reviewers.filter((reviewer) => reviewer.ok).length}/${report.reviewers.length} reviewers · ${(report.durationMs / 1000).toFixed(1)}s · ` +
      `${report.usage.inputTokens}→${report.usage.outputTokens} tokens`,
  );

  if (report.warnings.length > 0) {
    lines.push('', ...report.warnings.map((warning) => `> ⚠️ ${warning}`));
  }

  if (gate.blocking.length > 0) {
    lines.push('', `## Blocking (${gate.blocking.length})`, '');
    for (const finding of gate.blocking.slice(0, report.gateLimit ?? 20)) lines.push(...renderFinding(finding), '');
  }

  if (gate.advisory.length > 0) {
    lines.push('', `## Advisory (${gate.advisory.length})`, '');
    for (const finding of gate.advisory.slice(0, maxAdvisory)) lines.push(...renderFinding(finding, { compact: true }));
    if (gate.advisory.length > maxAdvisory) lines.push('', `_…and ${gate.advisory.length - maxAdvisory} more. Use \`--format json\` for the full list._`);
  }

  if (report.findings.length === 0) {
    lines.push('', 'No reviewer found a defect it could tie to a concrete failure scenario.');
  }

  lines.push('', '## Reviewers', '');
  for (const reviewer of report.reviewers) {
    const status = reviewer.ok ? `${reviewer.findingCount} finding(s)` : `FAILED — ${reviewer.error}`;
    lines.push(`- **${reviewer.id}** (${reviewer.provider}/${reviewer.model}, lens: ${reviewer.lens}) — ${status}`);
    if (reviewer.ok && reviewer.summary) lines.push(`  > ${reviewer.summary}`);
  }

  const refuted = report.findings.filter((finding) => finding.verdict === 'refuted');
  if (refuted.length > 0) {
    lines.push('', `_${refuted.length} finding(s) were raised and then refuted during cross-examination; they are not shown above as actionable._`);
  }

  return lines.join('\n');
}

function renderFinding(finding, { compact = false } = {}) {
  const header = `### ${SEVERITY_BADGE[finding.severity] ?? finding.severity} · ${finding.title}`;
  const location = `\`${finding.file}${finding.line ? `:${finding.line}` : ''}\``;
  const corroboration = finding.corroborated ? ` · corroborated by ${finding.reviewers.length} reviewers` : '';
  const independence = finding.verdict === 'confirmed' && !finding.independentlyChallenged ? ' (same-provider challenge only)' : '';
  const meta = `${location} · ${finding.category} · ${VERDICT_BADGE[finding.verdict] ?? finding.verdict}${independence}${corroboration} · raised by ${finding.reviewers.join(', ')}`;

  if (compact) return [`- ${SEVERITY_BADGE[finding.severity]} ${finding.title} — ${location} (${VERDICT_BADGE[finding.verdict] ?? finding.verdict})`];

  const lines = [header, meta, '', `**Failure:** ${finding.failure_scenario}`];
  if (finding.evidence) lines.push('', `**Evidence:** ${finding.evidence}`);
  if (finding.suggested_fix) lines.push('', `**Suggested fix:** ${finding.suggested_fix}`);
  const challenge = finding.challenges?.find((entry) => entry.ok && entry.reasoning);
  if (challenge) lines.push('', `**Cross-examination (${challenge.challenger}):** ${challenge.reasoning}`);
  return lines;
}

/**
 * The text handed back to Claude when the Stop hook blocks. It has to be short,
 * unambiguous about what to do next, and free of anything that reads as optional.
 */
export function renderHookReason(report, { maxFindings = 6 } = {}) {
  const blocking = report.gate.blocking.slice(0, maxFindings);
  const lines = [
    `iris adversarial review blocked this turn: ${report.gate.blocking.length} finding(s) survived cross-examination by an independent model.`,
    '',
    'Fix these before you finish, or explain to the user why each one is wrong:',
    '',
  ];

  blocking.forEach((finding, index) => {
    lines.push(
      `${index + 1}. [${finding.severity.toUpperCase()}] ${finding.title}`,
      `   where: ${finding.file}${finding.line ? `:${finding.line}` : ''}`,
      `   failure: ${finding.failure_scenario}`,
      `   fix: ${finding.suggested_fix || '(no suggestion given)'}`,
      `   raised by ${finding.reviewers.join(', ')}${finding.independentlyChallenged ? ', confirmed by an independent model' : ''}`,
      '',
    );
  });

  if (report.gate.blocking.length > maxFindings) {
    lines.push(`…and ${report.gate.blocking.length - maxFindings} more. Run \`iris review\` to see all of them.`, '');
  }

  if (report.gate.advisory.length > 0) {
    lines.push(`${report.gate.advisory.length} lower-severity finding(s) were also raised. Run \`iris review\` if you want them.`, '');
  }

  lines.push('Do not simply re-assert that the code is correct: change the code, or state the specific reason the finding does not apply.');
  return lines.join('\n');
}

/** One line for a non-blocking run, injected as context rather than as a block. */
export function renderHookContext(report) {
  if (report.findings.length === 0) {
    return `iris: ${report.reviewers.filter((reviewer) => reviewer.ok).length} independent reviewers found no blocking defect in this change (${report.context.stats.files} files).`;
  }
  const advisory = report.gate.advisory
    .slice(0, 5)
    .map((finding) => `- [${finding.severity}] ${finding.title} (${finding.file}${finding.line ? `:${finding.line}` : ''})`)
    .join('\n');
  return `iris: no blocking defects. ${report.gate.advisory.length} advisory finding(s) from independent reviewers:\n${advisory}`;
}
