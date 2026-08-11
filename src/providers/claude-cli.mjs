import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { extractJson, sleep, backoffMs } from '../util.mjs';

/**
 * Reviewer backed by the local `claude` CLI in headless print mode.
 *
 * This runs on the user's Claude subscription (Pro/Max) instead of a metered
 * API key, so a Max subscriber gets the Anthropic side of the adversarial
 * review at no extra cost.
 *
 * Two constraints shape the implementation:
 * - The prompt (system + diff) can be hundreds of KB. Windows caps a process
 *   argument list at ~32KB, so everything goes through stdin, never argv.
 * - iris itself runs as a Stop hook inside a Claude Code session. The child
 *   `claude` process would fire that same hook and recurse forever, so every
 *   child is marked with IRIS_SUBREVIEW=1 and the hook exits on sight of it.
 */

const WIN = process.platform === 'win32';
let availabilityCache = null;

export function cliBinary(env = process.env) {
  return env.IRIS_CLAUDE_CLI_BIN || 'claude';
}

function cliAvailable(env = process.env) {
  if (env.IRIS_CLAUDE_CLI === '0') return false;
  if (env.IRIS_CLAUDE_CLI_BIN) return true; // explicit path: trust it, fail loudly at run time
  if (availabilityCache === null) {
    const probe = spawnSync(WIN ? 'where' : 'which', [cliBinary(env)], { stdio: 'ignore' });
    availabilityCache = probe.status === 0;
  }
  return availabilityCache;
}

/** Test seam: reset the cached PATH probe. */
export function resetCliAvailabilityCache() {
  availabilityCache = null;
}

export function buildCliPrompt({ system, user, schema }) {
  const parts = [system];
  if (schema) {
    parts.push(
      `Your entire reply must be a single JSON value matching this JSON Schema. No prose before or after it, no markdown fence:\n${JSON.stringify(schema)}`,
    );
  }
  parts.push(user);
  return parts.join('\n\n---\n\n');
}

/** Parse `claude -p --output-format json` wrapper output into {data, usage}. */
export function parseCliResult(stdout) {
  const wrapper = extractJson(stdout);
  if (!wrapper || typeof wrapper !== 'object') {
    throw new Error(`claude CLI did not return JSON: ${String(stdout).slice(0, 300)}`);
  }
  if (wrapper.is_error) {
    throw new Error(`claude CLI reported an error: ${String(wrapper.result ?? wrapper.subtype ?? 'unknown').slice(0, 300)}`);
  }
  const text = typeof wrapper.result === 'string' ? wrapper.result : JSON.stringify(wrapper.result ?? '');
  const data = extractJson(text);
  if (!data) {
    throw new Error(`claude CLI returned no parseable JSON payload: ${text.slice(0, 300)}`);
  }
  return {
    data,
    usage: {
      inputTokens: wrapper.usage?.input_tokens ?? null,
      outputTokens: wrapper.usage?.output_tokens ?? null,
    },
  };
}

function runOnce({ bin, model, prompt, timeoutMs, env, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-p', '--model', model, '--output-format', 'json'], {
      cwd: tmpdir(), // neutral directory: do not load the project's own hooks/plugins into the child
      env: { ...env, IRIS_SUBREVIEW: '1' },
      shell: WIN, // `claude` is a .cmd shim on Windows; args above are fixed tokens, so shell quoting is safe
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(reject, new Error(`claude CLI timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const onAbort = () => {
      child.kill('SIGKILL');
      finish(reject, signal?.reason ?? new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => finish(reject, new Error(`failed to start claude CLI (${bin}): ${error.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        return finish(reject, new Error(`claude CLI exited with code ${code}: ${(stderr || stdout).slice(0, 400)}`));
      }
      try {
        finish(resolve, parseCliResult(stdout));
      } catch (error) {
        finish(reject, error);
      }
    });

    child.stdin.on('error', () => {}); // child may exit before the prompt is fully written
    child.stdin.end(prompt);
  });
}

export const claudeCli = {
  name: 'claude-cli',
  envKeys: [],
  hint: 'install the claude CLI and log in (`npm install -g @anthropic-ai/claude-code`); it runs on your Claude subscription',

  isConfigured(env = process.env) {
    return cliAvailable(env);
  },

  async complete({ model, system, user, schema, timeoutMs = 240000, retries = 1, env = process.env, signal }) {
    const prompt = buildCliPrompt({ system, user, schema });
    const bin = cliBinary(env);
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await runOnce({ bin, model, prompt, timeoutMs, env, signal });
      } catch (error) {
        lastError = error;
        if (signal?.aborted || attempt === retries) break;
        await sleep(backoffMs(attempt));
      }
    }
    throw lastError;
  },

  async listModels() {
    return [
      { id: 'opus', description: 'alias for the latest Opus available to your subscription' },
      { id: 'sonnet', description: 'alias for the latest Sonnet (recommended for reviews)' },
      { id: 'haiku', description: 'alias for the latest Haiku (fastest, weakest)' },
    ];
  },
};
