import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// scripts/test.mjs takes test names and passes `--` flags to `node --test` (#316).
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
// A nested `node --test` inside a test run would report to this run instead of printing, so drop its marker.
const { NODE_TEST_CONTEXT, ...env } = process.env;
const run = args => exec(process.execPath, [path.join(root, 'scripts/test.mjs'), ...args], { cwd: root, env }).then(result => ({ code: 0, ...result }), error => error);

test('a test name runs only that file, and --test-name-pattern narrows it to matching tests', async () => {
  const result = await run(['listen-window', '--test-reporter=tap', '--test-name-pattern=window is 2, 10']);
  assert.equal(result.code, 0);
  // Older Node counts skipped tests in the totals, so count the tests that actually ran.
  const ran = result.stdout.split('\n').filter(line => /^ok \d+ - /.test(line) && !line.includes('# SKIP'));
  assert.equal(ran.length, 1);
  assert.match(ran[0], /window is 2, 10, 30 or 60 minutes/);
});

test('an unknown name exits 2 and lists the available names', async () => {
  const result = await run(['no-such-file']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /No test file matches "no-such-file"/);
  assert.match(result.stderr, /\bserver\b.*\bstore\b/);
});
