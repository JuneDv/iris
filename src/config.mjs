import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { deepMerge, isPlainObject } from './util.mjs';

export const DEFAULT_CONFIG = {
  // Who reviews the change. Each entry is an independent adversary; diversity of
  // provider and lens matters more than the number of reviewers.
  reviewers: [
    { id: 'gemini-correctness', provider: 'gemini', model: 'gemini-2.5-pro', lens: 'correctness', temperature: 0.2 },
    { id: 'gemini-security', provider: 'gemini', model: 'gemini-2.5-pro', lens: 'security', temperature: 0.2 },
    { id: 'claude-intent', provider: 'anthropic', model: 'claude-opus-5', lens: 'intent', temperature: 0.3 },
  ],
  // Second stage: every surviving finding is handed to a different model that is
  // told to refute it. Findings nobody can refute are the ones worth acting on.
  crossExamine: {
    enabled: true,
    challengersPerFinding: 1,
    // Prefer a challenger from another provider. With only one provider
    // configured the challenge still runs, but is marked non-independent.
    preferDifferentProvider: true,
    model: null, // null -> pick from the reviewer pool
    temperature: 0.0,
  },
  // What counts as "stop and fix this" versus "worth knowing".
  gate: {
    blockOn: ['critical', 'high'],
    requireVerdict: 'confirmed', // 'confirmed' | 'not-refuted'
    maxFindingsInBlock: 6,
  },
  context: {
    maxDiffBytes: 200000,
    includeFullFiles: true,
    maxFileBytes: 40000,
    maxFiles: 60,
    exclude: [
      '**/.iris/**',
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/.next/**',
      '**/vendor/**',
      '**/*.min.js',
      '**/*.map',
      '**/*.lock',
      '**/package-lock.json',
      '**/pnpm-lock.yaml',
      '**/yarn.lock',
      '**/*.snap',
      '**/.env',
      '**/.env.*',
      '**/*.pem',
      '**/*.key',
      '**/*.p12',
      '**/id_rsa*',
    ],
    redactSecrets: true,
  },
  // Automatic review driven by the Stop hook.
  auto: {
    enabled: true,
    minChangedLines: 3,
    maxBlocksPerPrompt: 2,
    skipUnchangedDiff: true,
    profile: 'fast',
  },
  runtime: {
    concurrency: 4,
    timeoutMs: 120000,
    retries: 2,
  },
  // Named presets applied on top of the config via `--profile`.
  profiles: {
    fast: {
      reviewers: [
        { id: 'gemini-correctness', provider: 'gemini', model: 'gemini-2.5-flash', lens: 'correctness', temperature: 0.2 },
        { id: 'claude-intent', provider: 'anthropic', model: 'claude-sonnet-5', lens: 'intent', temperature: 0.3 },
      ],
      crossExamine: { enabled: true, challengersPerFinding: 1 },
      context: { maxDiffBytes: 80000, maxFileBytes: 20000 },
    },
    // Zero-extra-cost setup for Claude Pro/Max subscribers: Gemini free tier
    // attacks, the local `claude` CLI (billed to the subscription, not an API
    // key) provides the independent cross-examination.
    max: {
      reviewers: [
        { id: 'gemini-correctness', provider: 'gemini', model: 'gemini-2.5-flash', lens: 'correctness', temperature: 0.2 },
        { id: 'gemini-security', provider: 'gemini', model: 'gemini-2.5-flash', lens: 'security', temperature: 0.2 },
        { id: 'claude-intent', provider: 'claude-cli', model: 'sonnet', lens: 'intent' },
      ],
      crossExamine: { enabled: true, challengersPerFinding: 1 },
      runtime: { timeoutMs: 240000 },
    },
    deep: {
      reviewers: [
        { id: 'gemini-correctness', provider: 'gemini', model: 'gemini-2.5-pro', lens: 'correctness', temperature: 0.2 },
        { id: 'gemini-security', provider: 'gemini', model: 'gemini-2.5-pro', lens: 'security', temperature: 0.2 },
        { id: 'gemini-tests', provider: 'gemini', model: 'gemini-2.5-pro', lens: 'tests', temperature: 0.3 },
        { id: 'claude-intent', provider: 'anthropic', model: 'claude-opus-5', lens: 'intent', temperature: 0.3 },
        { id: 'claude-operations', provider: 'anthropic', model: 'claude-opus-5', lens: 'operations', temperature: 0.3 },
      ],
      crossExamine: { enabled: true, challengersPerFinding: 2 },
    },
  },
};

export const CONFIG_FILENAMES = ['iris.config.json', 'iris.config.local.json', '.iris/config.json'];

/**
 * Resolve configuration from defaults, user file, project files, environment and
 * explicit overrides. Later sources win. Returns the config plus the list of
 * sources that contributed, so `iris doctor` can explain where a value came from.
 */
export function loadConfig({ cwd = process.cwd(), env = process.env, profile = null, overrides = {} } = {}) {
  const sources = ['defaults'];
  let config = structuredClone(DEFAULT_CONFIG);

  const userConfigPath = join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'iris', 'config.json');
  for (const path of [userConfigPath, ...CONFIG_FILENAMES.map((name) => resolve(cwd, name))]) {
    const fileConfig = readJsonIfExists(path);
    if (fileConfig) {
      config = deepMerge(config, stripComments(fileConfig));
      sources.push(path);
    }
  }

  const selectedProfile = profile || env.IRIS_PROFILE || null;
  if (selectedProfile) {
    const preset = config.profiles?.[selectedProfile];
    if (!preset) {
      throw new Error(`Unknown profile "${selectedProfile}". Available: ${Object.keys(config.profiles || {}).join(', ') || 'none'}`);
    }
    config = deepMerge(config, preset);
    sources.push(`profile:${selectedProfile}`);
  }

  const envOverrides = configFromEnv(env);
  if (Object.keys(envOverrides).length > 0) {
    config = deepMerge(config, envOverrides);
    sources.push('env');
  }

  if (Object.keys(overrides).length > 0) {
    config = deepMerge(config, overrides);
    sources.push('cli');
  }

  config.reviewers = (config.reviewers || []).filter((reviewer) => reviewer && reviewer.provider);
  validateConfig(config);
  return { config, sources, profile: selectedProfile };
}

function configFromEnv(env) {
  const overrides = {};
  if (env.IRIS_AUTO_REVIEW !== undefined) {
    overrides.auto = { enabled: parseBoolean(env.IRIS_AUTO_REVIEW) };
  }
  if (env.IRIS_TIMEOUT_MS) {
    overrides.runtime = { ...(overrides.runtime || {}), timeoutMs: Number(env.IRIS_TIMEOUT_MS) };
  }
  if (env.IRIS_CONCURRENCY) {
    overrides.runtime = { ...(overrides.runtime || {}), concurrency: Number(env.IRIS_CONCURRENCY) };
  }
  if (env.IRIS_BLOCK_ON) {
    overrides.gate = { blockOn: env.IRIS_BLOCK_ON.split(',').map((level) => level.trim()).filter(Boolean) };
  }
  if (env.IRIS_CROSS_EXAMINE !== undefined) {
    overrides.crossExamine = { enabled: parseBoolean(env.IRIS_CROSS_EXAMINE) };
  }
  return overrides;
}

export function parseBoolean(value) {
  return !['0', 'false', 'no', 'off', ''].includes(String(value).toLowerCase());
}

const SEVERITIES = ['critical', 'high', 'medium', 'low'];

function validateConfig(config) {
  const problems = [];
  if (!Array.isArray(config.reviewers) || config.reviewers.length === 0) {
    problems.push('reviewers must be a non-empty array');
  }
  const seen = new Set();
  for (const reviewer of config.reviewers || []) {
    if (!reviewer.model) problems.push(`reviewer ${reviewer.id || reviewer.provider} is missing "model"`);
    const id = reviewer.id || `${reviewer.provider}:${reviewer.model}`;
    if (seen.has(id)) problems.push(`duplicate reviewer id "${id}"`);
    seen.add(id);
    reviewer.id = id;
  }
  for (const level of config.gate?.blockOn || []) {
    if (!SEVERITIES.includes(level)) problems.push(`gate.blockOn contains unknown severity "${level}"`);
  }
  if (problems.length > 0) {
    throw new Error(`Invalid iris config:\n  - ${problems.join('\n  - ')}`);
  }
}

function readJsonIfExists(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Failed to parse config at ${path}: ${error.message}`);
  }
}

/** Drop `$schema` and `//`-prefixed keys so example configs can carry notes. */
function stripComments(value) {
  if (Array.isArray(value)) return value.map(stripComments);
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === '$schema' || key.startsWith('//')) continue;
    out[key] = stripComments(entry);
  }
  return out;
}
