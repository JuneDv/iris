import { severityRank } from './cluster.mjs';

/**
 * Decide which findings are worth stopping the agent for.
 *
 * Verdict semantics (fail-closed where verification was impossible):
 * - 'refuted'      never blocks.
 * - 'confirmed'    blocks when the severity is in `blockOn`.
 * - 'unchallenged' no challenge was even attempted (stage disabled, or no
 *                  eligible challenger existed). Verification was impossible,
 *                  so severity alone gates — otherwise a single-provider setup
 *                  would silently wave through critical findings.
 * - 'uncertain'    challenges ran but errored or could not decide. Blocks only
 *                  under the 'not-refuted' policy.
 */
export function applyGate(findings, gateConfig = {}) {
  const blockOn = gateConfig.blockOn ?? ['critical', 'high'];
  const policy = gateConfig.requireVerdict ?? 'confirmed';

  const blocking = [];
  const advisory = [];
  for (const finding of findings) {
    const severityBlocks = blockOn.includes(finding.severity);
    if (severityBlocks && verdictPasses(finding.verdict, policy)) blocking.push(finding);
    else advisory.push(finding);
  }

  const bySeverity = (a, b) => severityRank(b.severity) - severityRank(a.severity) || b.confidence - a.confidence;
  blocking.sort(bySeverity);
  advisory.sort(bySeverity);

  return {
    shouldBlock: blocking.length > 0,
    blocking,
    advisory,
    policy: { blockOn, requireVerdict: policy },
  };
}

export function verdictPasses(verdict, policy) {
  if (verdict === 'refuted') return false;
  if (verdict === 'confirmed' || verdict === 'unchallenged') return true;
  return policy === 'not-refuted';
}
