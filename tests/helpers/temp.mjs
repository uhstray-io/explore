import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Where tests make their scratch folders. scripts/test.mjs gives each run its own folder through EXPLORE_TEST_OUTPUT
// and deletes it when the run passes (a failing run keeps it, and prints its path). A single file run by hand falls
// back to .test-output/tests/adhoc. Resolved from this file, not the working directory.
export const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
export const testRoot = process.env.EXPLORE_TEST_OUTPUT ? path.resolve(process.env.EXPLORE_TEST_OUTPUT) : path.join(repoRoot, '.test-output', 'tests', 'adhoc');

export async function testDirectory(prefix) {
  await mkdir(testRoot, { recursive: true });
  return mkdtemp(path.join(testRoot, prefix));
}
