import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Store } from '../skills/explore/scripts/store.mjs';
import { mergeMaps } from '../skills/explore/scripts/merge.mjs';
import { validateMap } from '../skills/explore/scripts/map-validation.mjs';
import { testDirectory } from './helpers/temp.mjs';

// One forward-compatibility rule (CORE-10, #201): `minReader`, and unknown fields in a Git merge.
const exec = promisify(execFile);
const codes = result => result.errors.map(error => `${error.code} ${error.at}`);

test('a map whose minReader is above this Explore is unreadable, never rewritten, and validate reports it', async () => {
  const workspace = await testDirectory('forward-minreader-'), store = new Store(path.join(workspace, 'ideas'));
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const file = store.file(map.id), saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.minReader, undefined, 'maps written today have none');
  assert.deepEqual(validateMap({ ...saved, minReader: 1 }, { folderId: map.id }).errors, []);
  assert.deepEqual(codes(validateMap({ ...saved, minReader: 'two' }, { folderId: map.id })), ['invalid-field minReader']);
  const newer = JSON.stringify({ ...saved, minReader: 2 }, null, 2) + '\n';
  await writeFile(file, newer);
  const fresh = new Store(path.join(workspace, 'ideas'));
  await fresh.recover();
  assert.deepEqual((await fresh.list()).find(item => item.id === map.id), { id: map.id, unreadable: true, problem: 'unsupported-version' });
  assert.equal(await readFile(file, 'utf8'), newer, 'recovery left the file as it was');
  const run = await exec(process.execPath, [path.resolve('skills/explore/scripts/validate.mjs'), '--workspace', workspace]).then(() => null, error => error);
  assert.ok(run, 'validate exits non-zero'); assert.match(run.stdout + run.stderr, /unsupported-version/); assert.match(run.stdout + run.stderr, /minReader/);
});

test('a top-level field this Explore does not know is a merge conflict when the sides differ, never dropped', async () => {
  const workspace = await testDirectory('forward-merge-'), store = new Store(path.join(workspace, 'ideas'));
  const base = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const local = structuredClone(base), incoming = { ...structuredClone(base), futureBlock: { version: 1, items: ['from a newer Explore'] } };
  let result = mergeMaps(base, local, incoming);
  const conflict = result.conflicts.find(item => item.key === 'field:futureBlock');
  assert.ok(conflict, 'listed as a conflict');
  assert.equal(conflict.kind, 'field'); assert.equal(conflict.local, null); assert.deepEqual(conflict.incoming, incoming.futureBlock);
  assert.equal(result.map.futureBlock, undefined, 'unsettled, this side is kept');
  result = mergeMaps(base, local, incoming, { choices: { 'field:futureBlock': 'incoming' } });
  assert.deepEqual(result.map.futureBlock, incoming.futureBlock);
  assert.equal(result.conflicts.find(item => item.key === 'field:futureBlock').choice, 'incoming');
  // The same value on both sides, or a field Explore knows, is no conflict.
  assert.equal(mergeMaps(base, { ...local, futureBlock: 1 }, { ...incoming, futureBlock: 1 }).conflicts.length, 0);
  assert.equal(mergeMaps(base, local, { ...local, importedFrom: { mapId: 'map-00000001' } }).conflicts.length, 0);
});
