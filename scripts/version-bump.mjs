// Fails when this branch changes skills/explore/ without raising the package version above <base> (#329). CI runs it on
// every pull request with the base commit: node scripts/version-bump.mjs <base commit or ref>. It needs the base in the
// local history (actions/checkout with fetch-depth: 0). check.mjs cannot run it: a single checkout has no base.
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { versionBumpProblems } from './version-check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = process.argv[2];
if (!base || base.startsWith('-')) {
  console.error('Usage: node scripts/version-bump.mjs <base commit or ref>');
  process.exit(2);
}
const git = (...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
};
const diff = git('diff', '--name-only', `${base}...HEAD`);
if (diff.status !== 0) {
  console.error(`Cannot compare with ${base}: ${diff.stderr.trim()}`);
  process.exit(2);
}
const baseFile = git('show', `${base}:skills/explore/version.json`);
let baseVersion = null;
try { baseVersion = baseFile.status === 0 ? JSON.parse(baseFile.stdout).version : null; } catch { /* An unreadable base file is no version. */ }
const headVersion = JSON.parse(await readFile(new URL('../skills/explore/version.json', import.meta.url), 'utf8')).version;
const problems = versionBumpProblems({ changedFiles: diff.stdout.split(/\r?\n/).filter(Boolean), baseVersion, headVersion });
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Package version ${headVersion} (base ${baseVersion ?? 'none'}): no skill change, or the version was raised.`);
