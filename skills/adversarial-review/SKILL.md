---
name: adversarial-review
description: Run an adversarial multi-model review of the current change. Independent models from other providers attack the diff, then cross-examine each other's findings. Use when the user asks for a review, a second opinion, another model's opinion, or before committing risky work.
argument-hint: "[--base <ref>] [--staged] [--profile deep] [what the change was supposed to do]"
allowed-tools: Bash, Read, Edit, Grep, Glob
---

# Adversarial review

`iris` sends the current diff to reviewers on **other** providers, each with a different lens
(correctness, security, intent, tests, operations). Every finding is then handed to a model from a
different family that is told to refute it. Only findings that survive are treated as actionable.

## Running it

Always pass `--task`. Without it the reviewers can check whether the code is internally consistent,
but not whether it does what was actually asked — which is where AI-written code fails most often.

```bash
iris review --task "<one paragraph: what the user asked for, and what you changed>"
```

Useful variants:

| Situation | Command |
| --- | --- |
| Review the whole branch, not just uncommitted work | `iris review --base main --task "…"` |
| Review only what is staged | `iris review --staged --task "…"` |
| Slower, five reviewers, two challengers per finding | `iris review --profile deep --task "…"` |
| See exactly what would be sent to third-party APIs first | `iris review --dry-run` |
| Machine-readable output | `iris review --format json` |

Exit code `1` means findings survived cross-examination and block; `0` means nothing blocking; `2`
is a tool error. Argument parsing note: put `--task` last if its text starts with `--`.

## What to do with the output

1. **Read every blocking finding before touching the code.** Each one names a file, a line, and a
   concrete failure scenario.
2. **For each finding, decide on the evidence, not on the tone.** These reviewers are instructed to
   be adversarial, so some findings will be wrong. Trace the path yourself.
3. **Fix what is real.** Prefer the smallest change that removes the failure scenario. If a test
   would have caught it, add the test too.
4. **Reject what is wrong — out loud.** Tell the user which findings you are not acting on and the
   specific reason each one does not apply (unreachable path, guarded upstream, wrong assumption
   about the framework). Never silently drop a finding.
5. **Re-run `iris review` after fixing.** The fix is itself AI-written code and gets the same
   treatment. Do this at most twice in a row; if findings persist after that, summarise the
   disagreement for the user instead of looping.

Report back in this shape:

```
Fixed: <finding> → <what changed>
Rejected: <finding> → <why it does not apply>
Still open: <finding> → <why, and what you recommend>
```

## When it will not run

If `iris review` reports that no reviewer is usable, credentials are missing. Run `iris doctor`,
show the user the output, and stop — do not substitute your own review and call it adversarial. A
review by the model that wrote the code is not what was asked for.

Advisory findings (medium and low) are not blocking. Mention them in one line each; act on them
only if the user asks or the fix is trivial and clearly safe.
