---
name: iris-setup
description: Set up or diagnose the iris adversarial review environment — API keys, reviewer models, the automatic Stop hook, and cost controls. Use when iris is not running, when a reviewer is being skipped, or when the user wants to change which models review their code.
allowed-tools: Bash, Read, Edit, Write
---

# Setting up iris

## 1. Diagnose first

```bash
iris doctor          # config sources, credentials, reviewer roster
iris doctor --ping   # also sends a tiny request to each configured model
```

`iris doctor` is the answer to almost every "why did nothing happen" question. Show its output to
the user rather than guessing.

## 2. Credentials

iris reads keys from the environment. It never writes them anywhere.

| Provider | Requirement |
| --- | --- |
| `gemini` | `IRIS_GEMINI_API_KEY`, `GEMINI_API_KEY`, or `GOOGLE_API_KEY` (free tier exists) |
| `anthropic` | `IRIS_ANTHROPIC_API_KEY`, `ANTHROPIC_API_KEY`, or `ANTHROPIC_AUTH_TOKEN` (metered API) |
| `claude-cli` | The `claude` CLI installed and logged in. Runs on the user's Claude subscription — no API key, no extra cost. Disable with `IRIS_CLAUDE_CLI=0`; point at a specific binary with `IRIS_CLAUDE_CLI_BIN`. |

**Subscriber on a budget?** The `max` profile is the zero-extra-cost setup: Gemini free tier
attacks, `claude-cli` cross-examines. Enable it per project with `{ "auto": { "profile": "max" } }`
in `iris.config.json`, or per run with `--profile max`. Note the `claude-cli` provider is slower
than the API and consumes subscription usage; its child sessions carry `IRIS_SUBREVIEW=1` so the
Stop hook never reviews a review.

Put them in the user's shell profile, or in a `.env` the shell sources — never in
`iris.config.json`, which is committed.

**Gotcha:** some environments already set `ANTHROPIC_BASE_URL` to a gateway that rejects raw API
keys. If the Anthropic reviewer fails with 401/403 while the key is valid, set
`IRIS_ANTHROPIC_BASE_URL=https://api.anthropic.com`, which overrides it for iris only.

**One provider is not adversarial.** If only one provider has credentials, iris still runs but
warns, because the challenger then shares the reviewer's blind spots. Say this plainly to the user
instead of letting the warning scroll past.

## 3. Choosing reviewers

`iris init` writes a starter `iris.config.json`. Each reviewer is one model with one lens; lenses
are `correctness`, `security`, `intent`, `tests`, `operations`, `performance`, or any free-form
string.

```json
{
  "reviewers": [
    { "id": "gemini-correctness", "provider": "gemini", "model": "gemini-2.5-pro", "lens": "correctness" },
    { "id": "gemini-security",    "provider": "gemini", "model": "gemini-2.5-pro", "lens": "security" },
    { "id": "claude-intent",      "provider": "anthropic", "model": "claude-opus-5", "lens": "intent" }
  ]
}
```

Model ids drift. Confirm them against the provider before editing the config:

```bash
iris models --provider gemini
iris models --provider anthropic
```

## 4. Automatic review

The plugin registers a `Stop` hook, so every turn that changes code is reviewed before Claude is
allowed to finish. Controls live under `auto` in the config:

| Key | Effect |
| --- | --- |
| `auto.enabled` | Turn automatic review off entirely (`IRIS_AUTO_REVIEW=0` does the same for one shell) |
| `auto.profile` | Which profile the hook uses. Defaults to `fast` — cheaper models, one challenger |
| `auto.minChangedLines` | Skip trivially small turns |
| `auto.maxBlocksPerPrompt` | How many times one user prompt may be blocked before iris yields (default 2) |
| `gate.blockOn` | Severities that block. Default `["critical","high"]`; `[]` makes every finding advisory |

Loop protection is on by default: a diff fingerprint is reviewed once per session, and a single
prompt is never blocked more than `maxBlocksPerPrompt` times.

## 5. Cost and privacy

- `iris review --dry-run` prints the exact payload that would leave the machine. Use it before the
  first real run in any repository with sensitive code.
- `context.exclude` keeps files out of the payload entirely; secret-shaped strings that slip
  through are redacted by pattern as a second line of defence.
- The `fast` profile costs roughly a third of `deep`. Token counts are printed after every run.
