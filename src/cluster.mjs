import { shortHash, tokenSimilarity } from './util.mjs';
import { SEVERITIES } from './schema.mjs';

const SEVERITY_RANK = Object.fromEntries(SEVERITIES.map((level, index) => [level, SEVERITIES.length - index]));

export function severityRank(severity) {
  return SEVERITY_RANK[severity] ?? 0;
}

export function maxSeverity(a, b) {
  return severityRank(a) >= severityRank(b) ? a : b;
}

/**
 * Group findings that describe the same defect so that two models agreeing is
 * recorded as corroboration rather than as two separate problems.
 *
 * Two findings merge when they are in the same file, close enough in the file to
 * be the same code, and their wording overlaps above the threshold.
 */
export function clusterFindings(findings, { similarityThreshold = 0.45, lineWindow = 15 } = {}) {
  const clusters = [];
  for (const finding of findings) {
    const match = clusters.find((cluster) => cluster.members.some((member) => isSameDefect(member, finding, { similarityThreshold, lineWindow })));
    if (match) match.members.push(finding);
    else clusters.push({ members: [finding] });
  }
  return clusters.map((cluster) => mergeCluster(cluster.members));
}

function isSameDefect(a, b, { similarityThreshold, lineWindow }) {
  if (a.file !== b.file) return false;
  const nearby = a.line === 0 || b.line === 0 || Math.abs(a.line - b.line) <= lineWindow;
  if (!nearby) return false;
  return tokenSimilarity(`${a.title} ${a.claim}`, `${b.title} ${b.claim}`) >= similarityThreshold;
}

function mergeCluster(members) {
  const sorted = [...members].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.confidence - a.confidence);
  const primary = sorted[0];
  const reviewers = [...new Set(members.map((member) => member.reviewer))];
  return {
    ...primary,
    id: shortHash(`${primary.file}:${primary.line}:${primary.title}`, 8),
    severity: members.reduce((acc, member) => maxSeverity(acc, member.severity), 'low'),
    confidence: Math.max(...members.map((member) => member.confidence)),
    reviewers,
    corroborated: reviewers.length > 1,
    duplicates: sorted.slice(1).map((member) => ({ reviewer: member.reviewer, title: member.title, severity: member.severity })),
  };
}
