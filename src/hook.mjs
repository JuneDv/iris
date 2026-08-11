import { collectContext, repoRoot } from './context.mjs';
import { loadConfig } from './config.mjs';
import { renderHookContext, renderHookReason } from './render.mjs';
import { runReview } from './review.mjs';
import { readState, recordReview, shouldSkipReview, writeLastReport, writeState } from './state.mjs';

/**
 * Stop-hook entry point.
 *
 * Contract with Claude Code: always exit 0 and emit JSON on stdout. A review
 * that cannot run must never break the session, so every failure path degrades
 * to "say nothing" or "warn the user", never to a non-zero exit.
 */
export async function runStopHook({ env = process.env, cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr, stdin = process.stdin } = {}) {
  const debug = env.IRIS_DEBUG ? (message) => stderr.write(`iris[hook]: ${message}\n`) : () => {};

  // Recursion guard: the claude-cli provider spawns a child `claude` process,
  // and that child fires this same Stop hook. Reviewing the review would loop.
  if (env.IRIS_SUBREVIEW) return emit(stdout, {}, debug, 'nested iris review; skipping');

  const payload = await readHookPayload(stdin);
  const workdir = payload.cwd || cwd;

  try {
    const base = loadConfig({ cwd: workdir, env });
    const auto = base.config.auto ?? {};
    if (auto.enabled === false) return emit(stdout, {}, debug, 'auto review disabled by config');
    if (payload.permission_mode === 'plan') return emit(stdout, {}, debug, 'plan mode: nothing was written');

    const { config } = loadConfig({ cwd: workdir, env, profile: env.IRIS_PROFILE || auto.profile || null });
    const root = repoRoot(workdir);
    if (!root) return emit(stdout, {}, debug, 'not a git repository');

    const context = collectContext(config, { cwd: workdir, mode: 'worktree' });
    if (context.stats.changedLines < (auto.minChangedLines ?? 3)) {
      return emit(stdout, {}, debug, `only ${context.stats.changedLines} changed lines`);
    }

    const state = readState(root);
    const sessionId = payload.session_id ?? 'unknown-session';
    const promptId = payload.prompt_id ?? 'unknown-prompt';
    const skip = shouldSkipReview({
      state,
      sessionId,
      promptId,
      fingerprint: context.fingerprint,
      maxBlocksPerPrompt: auto.maxBlocksPerPrompt ?? 2,
      skipUnchangedDiff: auto.skipUnchangedDiff !== false,
    });
    if (skip.skip) return emit(stdout, {}, debug, `skipped: ${skip.reason}`);

    const report = await runReview({ config, context, task: taskFromPayload(payload), env, onEvent: (event) => debug(JSON.stringify(event)) });
    writeLastReport(root, report);
    writeState(root, recordReview(state, { sessionId, promptId, fingerprint: context.fingerprint, blocked: report.gate.shouldBlock }));

    if (report.gate.shouldBlock) {
      return emit(
        stdout,
        {
          decision: 'block',
          reason: renderHookReason(report, { maxFindings: config.gate?.maxFindingsInBlock ?? 6 }),
          systemMessage: `iris: ${report.gate.blocking.length} blocking finding(s) from independent reviewers — sent back to Claude.`,
        },
        debug,
        'blocked',
      );
    }

    return emit(
      stdout,
      {
        suppressOutput: true,
        hookSpecificOutput: { hookEventName: 'Stop', additionalContext: renderHookContext(report) },
      },
      debug,
      'clean',
    );
  } catch (error) {
    // A broken review is a broken review, not a broken session.
    debug(`error: ${error.stack ?? error.message}`);
    return emit(stdout, { systemMessage: `iris: adversarial review did not run (${error.message})` }, debug, 'error');
  }
}

function emit(stdout, output, debug, note) {
  debug(note);
  if (Object.keys(output).length > 0) stdout.write(`${JSON.stringify(output)}\n`);
  return 0;
}

/**
 * The Stop payload carries the assistant's last message but not the user's
 * request, so the best available statement of intent is that final message.
 * Reviewers are told to treat it as a claim to verify, not as ground truth.
 */
function taskFromPayload(payload) {
  const claim = String(payload.last_assistant_message ?? '').trim();
  if (!claim) return '';
  return `The coding agent ended its turn claiming the following. Treat this as a claim to verify against the diff, not as a description of what the code actually does:\n\n${claim.slice(0, 4000)}`;
}

export function readHookPayload(stdin) {
  return new Promise((resolve) => {
    if (!stdin || stdin.isTTY) return resolve({});
    let raw = '';
    const done = (value) => resolve(value);
    stdin.setEncoding('utf8');
    stdin.on('data', (chunk) => {
      raw += chunk;
    });
    stdin.on('end', () => {
      try {
        done(raw.trim() ? JSON.parse(raw) : {});
      } catch {
        done({});
      }
    });
    stdin.on('error', () => done({}));
  });
}
