import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../skills/explore/scripts/store.mjs';
import { testRoot } from './helpers/temp.mjs';

// A save stopped between writing its temporary file and renaming it (CORE-12) leaves `<file>.<uuid>.tmp`.
async function workspace() {
  const root = testRoot; await mkdir(root, { recursive: true });
  return path.join(await mkdtemp(path.join(root, 'interrupted-')), 'ideas');
}
const leftover = name => `${name}.${randomUUID()}.tmp`;

test('restarting removes the temporary files interrupted saves left and keeps the saved map', async () => {
  const store = new Store(await workspace());
  const map = await store.create({ title: 'Interrupted', idea: 'A save stopped halfway.' });
  const folder = path.join(store.directory, map.id), versions = path.join(folder, 'versions');
  const [version] = (await store.versions.list(map.id)).versions;
  const before = await readFile(store.file(map.id));
  const stale = [path.join(folder, leftover('map.json')), path.join(versions, leftover(`${version.id}.json`)),
    path.join(versions, leftover('20261128T101010123Z-abcdef.json')), path.join(store.directory, leftover('settings.json'))];
  for (const file of stale) await writeFile(file, '{"half":');
  await new Store(store.directory).recover();
  assert.deepEqual(await readFile(store.file(map.id)), before);
  for (const file of stale) assert.ok(!(await readdir(path.dirname(file))).includes(path.basename(file)), `${path.basename(file)} was not removed`);
  assert.ok((await store.versions.list(map.id)).versions.some(item => item.id === version.id));
});

test('only temporary files of Explore saves are removed', async () => {
  const store = new Store(await workspace());
  const map = await store.create({ title: 'Kept files', idea: 'Nothing a person wrote is removed.' });
  const folder = path.join(store.directory, map.id), versions = path.join(folder, 'versions');
  const kept = [path.join(folder, 'notes.tmp'), path.join(folder, 'map.json.notes.tmp'), path.join(folder, leftover('notes.json')),
    path.join(folder, `map.json.${randomUUID().toUpperCase()}.tmp`), path.join(versions, leftover('notes.json')),
    path.join(store.directory, 'notes.tmp'), path.join(store.directory, leftover('map.json'))];
  for (const file of kept) await writeFile(file, 'mine');
  // A folder named like a temporary file is not a file, and nothing below a map folder's own level is swept.
  await mkdir(path.join(folder, leftover('map.json')));
  await mkdir(path.join(folder, 'nodes'), { recursive: true });
  const nested = path.join(folder, 'nodes', leftover('map.json')); await writeFile(nested, 'mine');
  await new Store(store.directory).recover();
  for (const file of [...kept, nested]) assert.equal(await readFile(file, 'utf8'), 'mine', `${file} was removed`);
  assert.equal((await readdir(folder)).filter(name => name.startsWith('map.json.') && name.endsWith('.tmp')).length, 3);
});

test('a map that cannot be opened still loses its temporary files and keeps its map.json', async () => {
  const directory = await workspace(), folder = path.join(directory, 'map-0badf00d');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'map.json'), '{ not a map');
  const stale = path.join(folder, leftover('map.json')); await writeFile(stale, '{');
  await new Store(directory).recover();
  assert.equal(await readFile(path.join(folder, 'map.json'), 'utf8'), '{ not a map');
  assert.deepEqual(await readdir(folder), ['map.json']);
});

test('a new workspace ignores temporary files in Git, and an existing ignore file is never changed', async () => {
  const fresh = await workspace();
  await new Store(fresh).recover();
  assert.equal(await readFile(path.join(fresh, '.gitignore'), 'utf8'), '*.tmp\n');
  const store = new Store(fresh); await store.create({ title: 'Listed', idea: 'The ignore file is not a map.' });
  assert.equal((await store.list()).length, 1);

  const existing = await workspace(); await mkdir(existing, { recursive: true });
  await writeFile(path.join(existing, '.gitignore'), '# mine\nscratch/\n');
  await new Store(existing).recover();
  assert.equal(await readFile(path.join(existing, '.gitignore'), 'utf8'), '# mine\nscratch/\n');

  // An ignore file that cannot be written (here a folder in its place) never stops startup or the sweep.
  const blocked = await workspace(), folder = path.join(blocked, 'map-0badf00d');
  await mkdir(path.join(blocked, '.gitignore'), { recursive: true }); await mkdir(folder);
  const stale = path.join(folder, leftover('map.json')); await writeFile(stale, '{');
  await new Store(blocked).recover();
  assert.deepEqual(await readdir(folder), []);
});

// Views are replaced the same way (SEC-2), so an interrupted view write leaves `README.md.<uuid>.tmp` or
// `nodes/node-….md.<uuid>.tmp`.
test('restarting removes the temporary files interrupted view writes left, and nothing else in nodes/', async () => {
  const store = new Store(await workspace());
  const map = await store.create({ title: 'Views', idea: 'A view write stopped halfway.' });
  const folder = path.join(store.directory, map.id), nodes = path.join(folder, 'nodes');
  const stale = [path.join(folder, leftover('README.md')), path.join(nodes, leftover(`${map.rootId}.md`)), path.join(nodes, leftover('node-0000dead.md'))];
  const kept = [path.join(nodes, leftover('notes.md')), path.join(nodes, `${map.rootId}.md.notes.tmp`), path.join(folder, leftover('notes.md')), path.join(nodes, leftover('README.md'))];
  for (const file of [...stale, ...kept]) await writeFile(file, 'half');
  await new Store(store.directory).recover();
  for (const file of stale) assert.ok(!(await readdir(path.dirname(file))).includes(path.basename(file)), `${path.basename(file)} was not removed`);
  for (const file of kept) assert.equal(await readFile(file, 'utf8'), 'half', `${path.basename(file)} was removed`);
  assert.match(await readFile(path.join(folder, 'README.md'), 'utf8'), /Views/);
});

test('a nodes folder that is a link is never swept', async t => {
  const store = new Store(await workspace());
  const map = await store.create({ title: 'Linked views', idea: 'Nothing behind a link is removed.' });
  const nodes = path.join(store.directory, map.id, 'nodes'), outside = path.join(path.dirname(store.directory), 'outside');
  await mkdir(outside); const behind = path.join(outside, leftover(`${map.rootId}.md`)); await writeFile(behind, 'mine');
  await rm(nodes, { recursive: true });
  try { await symlink(outside, nodes, 'junction'); } catch (error) { t.skip(`links cannot be made here (${error.code})`); return; }
  await new Store(store.directory).recover();
  assert.equal(await readFile(behind, 'utf8'), 'mine');
});
