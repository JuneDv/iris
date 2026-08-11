import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { collectContext, repoRoot } from './context.mjs';
import { DEFAULT_CONFIG, loadConfig } from './config.mjs';
import { buildReviewSystemPrompt, buildReviewUserPrompt } from './prompts.mjs';
import { PROVIDERS, getProvider, partitionReviewers } from './providers/index.mjs';
import { renderMarkdown } from './render.mjs';
import { runReview } from './review.mjs';
import { writeLastReport } from './state.mjs';
import { runStopHook } from './hook.mjs';

const USAGE = `iris — adversarial multi-model review for AI-written code

Usage:
  iris review [options]        Review the current change with every configured reviewer
  iris hook stop               Stop-hook entry point; reads the hook payload on stdin
  iris doctor [--ping]         Check configuration, credentials and reachability
  iris models --provider <p>   List models the provider will accept
  iris init                    Write a starter iris.config.json into this repo

Review options:
  --task <text>       What the coding agent was asked to do. Strongly recommended:
                      without it, reviewers cannot judge whether the change is complete.
  --base <ref>        Review <ref>...HEAD instead of the working tree (branch or PR review)
  --staged            Review the index only
  --profile <name>    Apply a profile from config (built in: fast, deep)
  --format <fmt>      markdown (default) | json
  --out <file>        Also write the rendered output to a file
  --no-cross-examine  Skip the refutation stage (faster, more false positives)
  --dry-run           Print the exact payload that would be sent, and stop
  --exit-zero         Always exit 0, even when findings block
  --quiet             Suppress progress output on stderr

Exit codes: 0 clean · 1 blocking findings · 2 error`;

export async function main(argv, { env = process.env, cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr, stdin = process.stdin } = {}) {
  const [command, ...rest] = argv;
  const flags = parseFlags(rest);

  try {
    switch (command) {
      case 'review':
        return await commandReview(flags, { env, cwd, stdout, stderr });
      case 'hook':
        if (flags._[0] !== 'stop') throw new Error('Only `iris hook stop` is supported');
        return await runStopHook({ env, cwd, stdout, stderr, stdin });
      case 'doctor':
        return await commandDoctor(flags, { env, cwd, stdout });
      case 'models':
        return await commandModels(flags, { env, stdout });
      case 'init':
        return commandInit(flags, { cwd, stdout });
      case 'help':
      case '--help':
      case '-h':
      case undefined:
        stdout.write(`${USAGE}\n`);
        return 0;
      default:
        stderr.write(`Unknown command "${command}".\n\n${USAGE}\n`);
        return 2;
    }
  } catch (error) {
    stderr.write(`iris: ${error.message}\n`);
    return 2;
  }
}

async function commandReview(flags, { env, cwd, stdout, stderr }) {
  const overrides = {};
  if (flags['no-cross-examine']) overrides.crossExamine = { enabled: false };
  const { config, sources } = loadConfig({ cwd, env, profile: flags.profile ?? null, overrides });

  const mode = flags.staged ? 'staged' : flags.base ? 'range' : 'worktree';
  const context = collectContext(config, { cwd, mode, base: flags.base ?? null });

  if (context.stats.files === 0) {
    stdout.write('iris: nothing to review — no changes in scope.\n');
    return 0;
  }

  if (flags['dry-run']) {
    const { usable, unusable } = partitionReviewers(config.reviewers, env);
    stdout.write(
      [
        `# iris dry run`,
        ``,
        `Config sources: ${sources.join(' → ')}`,
        `Reviewers that would run: ${usable.map((reviewer) => `${reviewer.id} (${reviewer.provider}/${reviewer.model})`).join(', ') || '(none)'}`,
        unusable.length ? `Skipped: ${unusable.map(({ reviewer, reason }) => `${reviewer.id} — ${reason}`).join('; ')}` : '',
        `Files: ${context.files.map((file) => file.path).join(', ')}`,
        `Excluded: ${context.excludedFiles.join(', ') || '(none)'}`,
        `Secrets redacted: ${Object.entries(context.redactions).map(([rule, count]) => `${rule}×${count}`).join(', ') || 'none matched'}`,
        ``,
        `--- exact payload sent to each reviewer (system prompt varies by lens) ---`,
        ``,
        buildReviewSystemPrompt(usable[0]?.lens ?? 'correctness'),
        ``,
        buildReviewUserPrompt(context, { task: flags.task ?? '' }),
      ].join('\n'),
    );
    return 0;
  }

  const onEvent = flags.quiet ? () => {} : (event) => stderr.write(`${formatEvent(event)}\n`);
  const report = await runReview({ config, context, task: flags.task ?? '', env, onEvent });

  const output = flags.format === 'json' ? JSON.stringify(report, null, 2) : renderMarkdown(report);
  stdout.write(`${output}\n`);
  if (flags.out) writeFileSync(resolve(cwd, flags.out), `${output}\n`);
  writeLastReport(context.root, report);

  if (flags['exit-zero']) return 0;
  return report.gate.shouldBlock ? 1 : 0;
}

async function commandDoctor(flags, { env, cwd, stdout }) {
  const { config, sources } = loadConfig({ cwd, env, profile: flags.profile ?? null });
  const root = repoRoot(cwd);
  const lines = ['# iris doctor', '', `Config sources: ${sources.join(' → ')}`, `Git repository: ${root ?? 'NOT A GIT REPO — iris needs one'}`, ''];

  lines.push('## Providers', '');
  for (const [name, provider] of Object.entries(PROVIDERS)) {
    const configured = provider.isConfigured(env);
    const how = provider.hint || `set one of ${provider.envKeys.join(', ')}`;
    lines.push(`- ${name}: ${configured ? 'available' : `NOT available — ${how}`}`);
  }

  const { usable, unusable } = partitionReviewers(config.reviewers, env);
  lines.push('', '## Reviewers', '');
  for (const reviewer of usable) lines.push(`- ✅ ${reviewer.id} — ${reviewer.provider}/${reviewer.model} (lens: ${reviewer.lens})`);
  for (const { reviewer, reason } of unusable) lines.push(`- ❌ ${reviewer.id} — ${reason}`);

  const providersInUse = new Set(usable.map((reviewer) => reviewer.provider));
  lines.push('');
  if (usable.length === 0) lines.push('❌ No reviewer can run. iris will fail until at least one provider has credentials.');
  else if (providersInUse.size < 2) lines.push('⚠️  Only one provider is usable. Cross-examination will not be independent — add a second provider.');
  else lines.push(`✅ ${usable.length} reviewers across ${providersInUse.size} providers. Cross-examination will be independent.`);

  if (flags.ping) {
    lines.push('', '## Reachability', '');
    for (const provider of providersInUse) {
      const models = usable.filter((reviewer) => reviewer.provider === provider).map((reviewer) => reviewer.model);
      for (const model of new Set(models)) {
        try {
          const started = Date.now();
          await getProvider(provider).complete({
            model,
            system: 'Reply with the JSON {"ok": true}.',
            user: 'ping',
            schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
            maxTokens: 64,
            timeoutMs: 30000,
            retries: 0,
            env,
          });
          lines.push(`- ✅ ${provider}/${model} responded in ${Date.now() - started}ms`);
        } catch (error) {
          lines.push(`- ❌ ${provider}/${model}: ${error.message}`);
        }
      }
    }
  } else {
    lines.push('', 'Run `iris doctor --ping` to send a one-token request to each configured model.');
  }

  stdout.write(`${lines.join('\n')}\n`);
  return usable.length === 0 ? 1 : 0;
}

async function commandModels(flags, { env, stdout }) {
  const name = flags.provider;
  if (!name) throw new Error('Specify a provider: iris models --provider gemini');
  const models = await getProvider(name).listModels(env);
  stdout.write(`${models.map((model) => `${model.id}${model.description ? `  — ${model.description}` : ''}`).join('\n')}\n`);
  return 0;
}

function commandInit(flags, { cwd, stdout }) {
  const path = resolve(cwd, 'iris.config.json');
  if (existsSync(path) && !flags.force) {
    stdout.write(`iris.config.json already exists. Pass --force to overwrite.\n`);
    return 1;
  }
  const starter = {
    $schema: './schema/iris.config.schema.json',
    reviewers: DEFAULT_CONFIG.reviewers,
    crossExamine: DEFAULT_CONFIG.crossExamine,
    gate: DEFAULT_CONFIG.gate,
    auto: DEFAULT_CONFIG.auto,
  };
  writeFileSync(path, `${JSON.stringify(starter, null, 2)}\n`);
  stdout.write(`Wrote ${path}\n\nNext: export GEMINI_API_KEY and ANTHROPIC_API_KEY, then run \`iris doctor\`.\n`);
  return 0;
}

function formatEvent(event) {
  switch (event.type) {
    case 'review:start':
      return `iris: running ${event.reviewers.length} reviewers (${event.reviewers.join(', ')})…`;
    case 'review:reviewer-done':
      return `iris:   ${event.reviewer} → ${event.findings} finding(s)`;
    case 'review:reviewer-failed':
      return `iris:   ${event.reviewer} FAILED — ${event.error}`;
    case 'review:clustered':
      return `iris: ${event.raw} raw finding(s) merged into ${event.clustered}`;
    case 'review:cross-examine-start':
      return `iris: cross-examining with ${event.challenges} challenge(s)…`;
    case 'review:challenge-failed':
      return `iris:   challenge by ${event.challenger} failed — ${event.error}`;
    default:
      return `iris: ${event.type}`;
  }
}

/** Minimal flag parser: `--key value`, `--key=value`, `--flag`, `--no-flag`. */
export function parseFlags(argv) {
  const flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      flags._.push(token);
      continue;
    }
    const [rawKey, inlineValue] = token.slice(2).split(/=(.*)/s);
    const next = argv[i + 1];
    if (inlineValue !== undefined) flags[rawKey] = inlineValue;
    else if (next !== undefined && !next.startsWith('--')) {
      flags[rawKey] = next;
      i++;
    } else if (rawKey.startsWith('no-')) {
      flags[rawKey] = true;
    } else {
      flags[rawKey] = true;
    }
  }
  return flags;
}
