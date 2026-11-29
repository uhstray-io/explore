import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The three local checks in order, stopping at the first failure: node scripts/verify.mjs
const root = fileURLToPath(new URL('../', import.meta.url));
for (const script of ['check.mjs', 'verify-prototypes.mjs', 'test.mjs']) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', script)], { cwd: root, stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) {
    console.error(`verify: scripts/${script} failed.`);
    process.exit(result.status || 1);
  }
}
console.log('verify: check, verify-prototypes and test all passed.');
