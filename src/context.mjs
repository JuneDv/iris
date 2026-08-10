import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { matchesAny } from './glob.mjs';
import { redact } from './redact.mjs';
import { shortHash, truncateBytes } from './util.mjs';

export function git(args, { cwd = process.cwd(), maxBuffer = 64 * 1024 * 1024 } = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer, stdio: ['ignore', 'pipe', 'pipe'] });
}

export function repoRoot(cwd = process.cwd()) {
  try {
    return git(['rev-parse', '--show-toplevel'], { cwd }).trim();
  } catch {
    return null;
  }
}

/**
 * Collect the change under review.
 *
 * mode:
 *   'worktree' - everything not yet committed, including untracked files (default)
 *   'staged'   - the index only
 *   'range'    - `<base>...HEAD`, for reviewing a branch or a PR
 */
export function collectContext(config, { cwd = process.cwd(), mode = 'worktree', base = null } = {}) {
  const root = repoRoot(cwd);
  if (!root) throw new Error(`Not a git repository: ${cwd}. iris reviews git diffs.`);

  const excludes = config.context?.exclude || [];
  const entries = listChangedFiles({ root, mode, base });
  const included = [];
  const excluded = [];
  for (const entry of entries) {
    (matchesAny(entry.path, excludes) ? excluded : included).push(entry);
  }

  const capped = included.slice(0, config.context?.maxFiles ?? 60);
  const overflow = included.length - capped.length;

  const diffParts = [];
  for (const entry of capped) {
    const patch = entry.untracked ? syntheticPatch(root, entry) : trackedPatch(root, entry, { mode, base });
    if (patch) diffParts.push(patch);
  }

  const rawDiff = diffParts.join('\n');
  const shouldRedact = config.context?.redactSecrets !== false;
  const redactedDiff = redact(rawDiff, { enabled: shouldRedact });
  const diff = truncateBytes(redactedDiff.text, config.context?.maxDiffBytes ?? 200000, 'diff');

  const files = config.context?.includeFullFiles ? readFullFiles(root, capped, config, shouldRedact) : [];

  const totals = capped.reduce(
    (acc, entry) => ({ added: acc.added + entry.added, removed: acc.removed + entry.removed }),
    { added: 0, removed: 0 },
  );

  return {
    root,
    mode,
    base,
    head: safeGit(['rev-parse', '--short', 'HEAD'], root)?.trim() || '(no commits)',
    branch: safeGit(['rev-parse', '--abbrev-ref', 'HEAD'], root)?.trim() || '(detached)',
    files: capped,
    excludedFiles: excluded.map((entry) => entry.path),
    overflowFiles: overflow > 0 ? overflow : 0,
    diff: diff.text,
    diffTruncated: diff.truncated,
    fileContents: files,
    redactions: mergeCounts(redactedDiff.redactions, ...files.map((file) => file.redactions)),
    stats: { files: capped.length, added: totals.added, removed: totals.removed, changedLines: totals.added + totals.removed },
    fingerprint: shortHash(`${mode}:${base ?? ''}:${rawDiff}`),
  };
}

function listChangedFiles({ root, mode, base }) {
  const entries = new Map();
  const numstatArgs =
    mode === 'staged'
      ? ['diff', '--cached', '--numstat', '--no-color']
      : mode === 'range'
        ? ['diff', '--numstat', '--no-color', `${requireBase(base)}...HEAD`]
        : ['diff', 'HEAD', '--numstat', '--no-color'];

  for (const line of safeGit(numstatArgs, root)?.split('\n') ?? []) {
    if (!line.trim()) continue;
    const [added, removed, ...rest] = line.split('\t');
    const path = renamedPath(rest.join('\t'));
    entries.set(path, {
      path,
      added: added === '-' ? 0 : Number(added),
      removed: removed === '-' ? 0 : Number(removed),
      binary: added === '-' && removed === '-',
      untracked: false,
    });
  }

  if (mode === 'worktree') {
    const untracked = safeGit(['ls-files', '--others', '--exclude-standard'], root)?.split('\n') ?? [];
    for (const path of untracked) {
      if (!path.trim() || entries.has(path)) continue;
      const absolute = join(root, path);
      const size = existsSync(absolute) ? statSync(absolute).size : 0;
      entries.set(path, { path, added: countLines(absolute), removed: 0, binary: isProbablyBinary(absolute, size), untracked: true });
    }
  }

  return [...entries.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function trackedPatch(root, entry, { mode, base }) {
  if (entry.binary) return `diff --git a/${entry.path} b/${entry.path}\n[binary file changed; contents omitted]`;
  const args =
    mode === 'staged'
      ? ['diff', '--cached', '--no-color', '-U8', '--', entry.path]
      : mode === 'range'
        ? ['diff', '--no-color', '-U8', `${requireBase(base)}...HEAD`, '--', entry.path]
        : ['diff', 'HEAD', '--no-color', '-U8', '--', entry.path];
  return safeGit(args, root) || '';
}

/** Untracked files have no git patch, so render them as a whole-file addition. */
function syntheticPatch(root, entry) {
  if (entry.binary) return `diff --git a/${entry.path} b/${entry.path}\n[new binary file; contents omitted]`;
  const absolute = join(root, entry.path);
  if (!existsSync(absolute)) return '';
  const body = readFileSync(absolute, 'utf8')
    .split('\n')
    .map((line) => `+${line}`)
    .join('\n');
  return `diff --git a/${entry.path} b/${entry.path}\nnew file (untracked)\n--- /dev/null\n+++ b/${entry.path}\n${body}`;
}

function readFullFiles(root, entries, config, shouldRedact) {
  const maxFileBytes = config.context?.maxFileBytes ?? 40000;
  const out = [];
  for (const entry of entries) {
    if (entry.binary) continue;
    const absolute = join(root, entry.path);
    if (!existsSync(absolute)) continue; // deleted in this change
    const raw = readFileSync(absolute, 'utf8');
    const cleaned = redact(raw, { enabled: shouldRedact });
    const capped = truncateBytes(cleaned.text, maxFileBytes, `${entry.path} contents`);
    out.push({ path: entry.path, text: capped.text, truncated: capped.truncated, redactions: cleaned.redactions });
  }
  return out;
}

function requireBase(base) {
  if (!base) throw new Error('range mode requires a base ref (--base <ref>)');
  return base;
}

/** `git diff --numstat` renders renames as `old => new` or `dir/{a => b}/file`. */
function renamedPath(raw) {
  const path = raw.trim();
  const braced = path.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (braced) return `${braced[1]}${braced[3]}${braced[4]}`.replace(/\/\//g, '/');
  const arrow = path.split(' => ');
  return arrow.length === 2 ? arrow[1] : path;
}

function countLines(absolute) {
  try {
    return readFileSync(absolute, 'utf8').split('\n').length;
  } catch {
    return 0;
  }
}

function isProbablyBinary(absolute, size) {
  if (size > 2 * 1024 * 1024) return true;
  try {
    const sample = readFileSync(absolute).subarray(0, 4096);
    return sample.includes(0);
  } catch {
    return true;
  }
}

function safeGit(args, cwd) {
  try {
    return git(args, { cwd });
  } catch {
    return null;
  }
}

function mergeCounts(...counts) {
  const merged = {};
  for (const entry of counts) {
    for (const [key, value] of Object.entries(entry || {})) merged[key] = (merged[key] || 0) + value;
  }
  return merged;
}
