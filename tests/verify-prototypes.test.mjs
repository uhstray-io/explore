import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve('.');
const files = ['01-constellation.html', '02-original-map.html'];
const original = Object.fromEntries(await Promise.all(files.map(async file => [file, (await readFile(path.join(root, 'prototypes', file), 'utf8')).replace(/\r\n/g, '\n')])));
const verify = directory => spawnSync(process.execPath, [path.join(root, 'scripts/verify-prototypes.mjs'), ...(directory ? [directory] : [])], { cwd: root, encoding: 'utf8' });

// A scratch copy of both snapshots, with `edit` applied to the LF text of file `only`, or of both files when `only` is omitted.
async function copy(edit = text => text, only) {
  await mkdir(path.join(root, '.test-output'), { recursive: true });
  const directory = await mkdtemp(path.join(root, '.test-output', 'verify-prototypes-'));
  for (const file of files) await writeFile(path.join(directory, file), !only || file === only ? edit(original[file]) : original[file]);
  return directory;
}

test('the snapshots pass whether checked out with LF or CRLF line endings', async () => {
  for (const edit of [text => text, text => text.replace(/\n/g, '\r\n')]) {
    const result = verify(await copy(edit));
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).results.map(entry => entry.result), ['PASS', 'PASS']);
  }
});

test('a one-byte change to either snapshot fails, naming the file and both hashes', async () => {
  for (const file of files) {
    for (const edit of [text => text.replace('lang="en"', 'lang="em"'), text => `${text} `]) {
      const edited = edit(original[file]);
      assert.notEqual(edited, original[file]);
      const result = verify(await copy(edit, file));
      assert.notEqual(result.status, 0, `${file} passed after a one-byte change`);
      assert(result.stderr.includes(`${file}: snapshot changed:`), result.stderr);
      assert.match(result.stderr, /snapshot changed: expected \d+ bytes, SHA-256 [0-9a-f]{64}; found \d+ bytes, SHA-256 [0-9a-f]{64}/);
    }
  }
});

test('the committed snapshots match the hashes recorded in prototypes/README.md', async () => {
  const result = verify();
  assert.equal(result.status, 0, result.stderr);
  const readme = (await readFile(path.join(root, 'prototypes/README.md'), 'utf8')).replace(/\r\n/g, '\n');
  const recorded = [...readme.matchAll(/^\| (\S+\.html) \| ([\d,]+) \| `([0-9a-f]{64})` \|$/gm)].map(([, file, bytes, sha256]) => ({ file, bytes: Number(bytes.replace(/,/g, '')), sha256 }));
  assert.deepEqual(recorded, JSON.parse(result.stdout).results.map(({ file, bytes, sha256 }) => ({ file, bytes, sha256 })));
});
