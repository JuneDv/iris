import { anthropic } from './anthropic.mjs';
import { gemini } from './gemini.mjs';

export const PROVIDERS = { gemini, anthropic };

export function getProvider(name) {
  const provider = PROVIDERS[name];
  if (!provider) {
    throw new Error(`Unknown provider "${name}". Available: ${Object.keys(PROVIDERS).join(', ')}`);
  }
  return provider;
}

/** Reviewers whose provider has credentials, plus why the others were dropped. */
export function partitionReviewers(reviewers, env = process.env, registry = PROVIDERS) {
  const usable = [];
  const unusable = [];
  for (const reviewer of reviewers) {
    const provider = registry[reviewer.provider];
    if (!provider) {
      unusable.push({ reviewer, reason: `unknown provider "${reviewer.provider}"` });
    } else if (!provider.isConfigured(env)) {
      unusable.push({ reviewer, reason: `no credentials (set one of: ${provider.envKeys.join(', ')})` });
    } else {
      usable.push(reviewer);
    }
  }
  return { usable, unusable };
}
