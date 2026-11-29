import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// node scripts/test.mjs                      every test file
// node scripts/test.mjs merge store          only tests/merge.test.mjs and tests/store.test.mjs
// node scripts/test.mjs --test-name-pattern=restart   any `--` flag goes to `node --test`
const root = fileURLToPath(new URL('../', import.meta.url));
const available = (await readdir(path.join(root, 'tests'))).filter(file => file.endsWith('.test.mjs')).sort();
const names = new Map(available.map(file => [file.slice(0, -'.test.mjs'.length), file]));
// --coverage reports only this repo's own code (not the installed copies under .test-output/ or the tests), so read
// the branch column first: the long lines make line coverage look better than it is.
const coverageFlags = ['--experimental-test-coverage', '--test-coverage-exclude=.test-output/**', '--test-coverage-exclude=tests/**', '--test-coverage-include=skills/**', '--test-coverage-include=scripts/**'];
const flags = process.argv.slice(2).filter(argument => argument.startsWith('--')).flatMap(argument => argument === '--coverage' ? coverageFlags : [argument]);
if (flags.includes('--experimental-test-coverage') && !process.allowedNodeEnvironmentFlags.has('--test-coverage-include')) {
  console.error(`--coverage needs a Node.js that has --test-coverage-include and --test-coverage-exclude; this is ${process.version}.`);
  process.exit(2);
}
const requested = process.argv.slice(2).filter(argument => !argument.startsWith('--'));
const chosen = [];
for (const request of requested) {
  const name = path.basename(request).replace(/\.test\.mjs$/, '').replace(/\.mjs$/, '');
  if (!names.has(name)) {
    console.error(`No test file matches "${request}". Available: ${[...names.keys()].join(', ')}`);
    process.exit(2);
  }
  if (!chosen.includes(names.get(name))) chosen.push(names.get(name));
}
// Explicit file paths: Node 20's `node --test` does not take glob arguments.
const tests = (chosen.length ? chosen : available).map(file => path.join(root, 'tests', file));
const result = spawnSync(process.execPath, ['--test', ...flags, ...tests], { cwd: root, stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
