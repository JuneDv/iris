#!/usr/bin/env node
// Stand-in for the `claude` CLI in tests. Reads the prompt from stdin and
// answers in the `--output-format json` wrapper shape. Behaviour switches on
// FAKE_CLAUDE_MODE: ok | fenced | error-flag | garbage | slow | crash.
let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (prompt += chunk));
process.stdin.on('end', async () => {
  const mode = process.env.FAKE_CLAUDE_MODE || 'ok';
  if (mode === 'crash') {
    process.stderr.write('fake claude crashed');
    process.exit(3);
  }
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 5000));
  if (mode === 'garbage') {
    process.stdout.write('I refuse to answer in JSON.');
    process.exit(0);
  }

  const payload = prompt.includes('cross-examining')
    ? { verdict: 'confirmed', reasoning: 'cli traced it', severity: 'high', refutation: '' }
    : {
        summary: 'cli summary',
        findings: [
          {
            title: 'CLI finding',
            file: 'src/a.ts',
            line: 3,
            severity: 'high',
            category: 'intent',
            claim: 'the change does not do what was asked',
            failure_scenario: 'run it and the feature is missing',
            evidence: 'diff',
            suggested_fix: 'implement it',
            confidence: 0.8,
          },
        ],
      };
  const result = mode === 'fenced' ? '```json\n' + JSON.stringify(payload) + '\n```' : JSON.stringify(payload);
  process.stdout.write(
    JSON.stringify({
      type: 'result',
      subtype: mode === 'error-flag' ? 'error_during_execution' : 'success',
      is_error: mode === 'error-flag',
      result: mode === 'error-flag' ? 'execution failed inside the CLI' : result,
      usage: { input_tokens: 321, output_tokens: 54 },
      // Echo the guard so tests can assert the child was marked as a subreview.
      subreview_env: process.env.IRIS_SUBREVIEW ?? null,
    }),
  );
  process.exit(0);
});
