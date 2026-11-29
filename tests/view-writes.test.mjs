import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, stat, lstat, utimes, symlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { testRoot } from './helpers/temp.mjs';

// Node views carry no revision and are rewritten only when their text changes (CORE-2, #193), so a save touches
// map.json, README.md and the views whose content changed, and a Git merge conflicts only where content does.
// Fixtures live under .test-output, never ideas/.
const exec = promisify(execFile);
const git = (cwd, ...args) => exec('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd });
async function folder(prefix = 'views-') {
  const root = testRoot; await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, prefix));
}
// A map with six ideas: the first and five directions under it.
async function sixIdeas(store) {
  let map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  for (const title of ['Sync', 'Storage', 'Conflicts', 'Search', 'Export']) map = await store.action(map.id, { type: 'suggest', nodeId: map.rootId, title, body: `What ${title.toLowerCase()} needs.`, expectedRevision: map.revision });
  assert.equal(map.nodes.length, 6);
  return map;
}
const act = async (store, mapId, input) => store.action(mapId, { ...input, expectedRevision: (await store.get(mapId)).revision });
// Every file in a map folder, by its path in the folder, with its bytes and modification time. Each file's time is
// first set an hour back, so any write afterwards shows, however coarse the file system's clock.
async function files(dir, { age = false } = {}) {
  const found = new Map();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name), name = path.relative(dir, file).split(path.sep).join('/');
    if (age) { const past = new Date(Date.now() - 3600_000); await utimes(file, past, past); }
    found.set(name, { text: await readFile(file, 'utf8'), mtime: (await stat(file)).mtimeMs });
  }
  return found;
}
const changed = (before, after) => [...new Set([...before.keys(), ...after.keys()])].filter(name => before.get(name)?.text !== after.get(name)?.text || before.get(name)?.mtime !== after.get(name)?.mtime).sort();

test('moving an idea changes only map.json and README.md', async () => {
  const store = new Store(path.join(await folder(), 'ideas')), map = await sixIdeas(store), dir = path.dirname(store.file(map.id));
  const before = await files(dir, { age: true });
  await act(store, map.id, { type: 'position', nodeId: map.nodes[3].id, x: 40, y: 80 });
  assert.deepEqual(changed(before, await files(dir)), ['README.md', 'map.json']);
  // A fresh Store has no record of what it wrote, so it compares with the files, and still writes none of them.
  const fresh = new Store(store.directory), again = await files(dir, { age: true });
  await act(fresh, map.id, { type: 'position', nodeId: map.nodes[3].id, x: 50, y: 90 });
  assert.deepEqual(changed(again, await files(dir)), ['README.md', 'map.json']);
});

test('adding a direction writes only its view, its parent’s and README.md', async () => {
  const store = new Store(path.join(await folder(), 'ideas')), map = await sixIdeas(store), dir = path.dirname(store.file(map.id));
  const parent = map.nodes[2], before = await files(dir, { age: true });
  const saved = await act(store, map.id, { type: 'suggest', nodeId: parent.id, title: 'Quotas', body: 'How much fits on a phone.' });
  const child = saved.nodes.at(-1), markdown = changed(before, await files(dir)).filter(name => name.endsWith('.md'));
  assert.deepEqual(markdown, ['README.md', `nodes/${child.id}.md`, `nodes/${parent.id}.md`].sort());
  assert.match(await readFile(path.join(dir, 'nodes', `${parent.id}.md`), 'utf8'), new RegExp(`- ${parent.id} contains ${child.id}`));
});

test('a view an older Explore stamped with a revision is rewritten on the first save, and only that view', async () => {
  const store = new Store(path.join(await folder(), 'ideas')), map = await sixIdeas(store), dir = path.dirname(store.file(map.id));
  const view = path.join(dir, 'nodes', `${map.nodes[4].id}.md`), current = await readFile(view, 'utf8');
  await writeFile(view, current.replace('Generated from map.json. Edit through Explore.', `Generated from map revision ${map.revision}. Edit through Explore.`));
  const fresh = new Store(store.directory), before = await files(dir, { age: true });
  await act(fresh, map.id, { type: 'position', nodeId: map.rootId, x: 1, y: 2 });
  assert.deepEqual(changed(before, await files(dir)), ['README.md', 'map.json', `nodes/${map.nodes[4].id}.md`]);
  assert.equal(await readFile(view, 'utf8'), current);
});

// #152: a stale view of any Explore ID is removed, but only a file that carries the generated-view note.
test('a stale view is removed whatever its ID, and a file without the generated-view note never is', async t => {
  const store = new Store(path.join(await folder(), 'ideas')), map = await sixIdeas(store), dir = path.dirname(store.file(map.id));
  const nodes = path.join(dir, 'nodes'), current = await readFile(path.join(nodes, `${map.nodes[1].id}.md`), 'utf8');
  const generated = {
    'legacy-idea.md': current, // An imported map's ID, not node-…
    'node-0000dead.md': current.replace('Generated from map.json. Edit through Explore.', 'Generated from map revision 3. Edit through Explore.'),
    'node-0000beef.md': current.replace('Generated from map.json. Edit through Explore.', 'Generated from map revision 5. Edit through Grill My Mind.'),
  };
  const personal = {
    'notes.md': '# My notes\n\nWritten by hand.\n',
    'node-0000cafe.md': '# Kept\n\nNode: node-0000cafe\nI wrote this myself.\n',
    'quoted.md': `# Quoting\n\nSomeone pasted this:\n\n${current}`,
    'Upper.md': current, // Not an Explore ID: never a view.
  };
  for (const [name, text] of Object.entries({ ...generated, ...personal })) await writeFile(path.join(nodes, name), text);
  let linked = true;
  try { await symlink(path.join(nodes, `${map.nodes[1].id}.md`), path.join(nodes, 'node-0000link.md'), 'file'); } catch { linked = false; }
  await act(store, map.id, { type: 'position', nodeId: map.rootId, x: 5, y: 5 });
  const left = await readdir(nodes);
  for (const name of Object.keys(generated)) assert.ok(!left.includes(name), `${name} was kept`);
  for (const [name, text] of Object.entries(personal)) assert.equal(await readFile(path.join(nodes, name), 'utf8'), text, `${name} was changed`);
  if (linked) assert.ok(left.includes('node-0000link.md'), 'a link is never read, so never removed'); else t.diagnostic('file links cannot be made here');
  for (const node of map.nodes) assert.ok(left.includes(`${node.id}.md`));
});

test('after a change from outside Explore, the next save compares with the files again', async () => {
  const store = new Store(path.join(await folder(), 'ideas')), map = await sixIdeas(store), dir = path.dirname(store.file(map.id));
  const view = path.join(dir, 'nodes', `${map.nodes[1].id}.md`), text = await readFile(view, 'utf8');
  // A pull brings a new map.json, and a view this Store already wrote is gone.
  await act(new Store(store.directory), map.id, { type: 'position', nodeId: map.rootId, x: 7, y: 7 });
  await rm(view);
  await act(store, map.id, { type: 'position', nodeId: map.rootId, x: 8, y: 8 });
  assert.equal(await readFile(view, 'utf8'), text);
});

test('a failed write leaves no record behind, so the next save writes the view', async () => {
  const store = new Store(path.join(await folder(), 'ideas')), map = await sixIdeas(store), dir = path.dirname(store.file(map.id));
  const parent = map.nodes[5], view = path.join(dir, 'nodes', `${parent.id}.md`);
  await rm(view); await mkdir(view); // A folder where the view should go: writing it fails.
  // A direction under it changes its view, so the save writes it and fails.
  await assert.rejects(act(store, map.id, { type: 'suggest', nodeId: parent.id, title: 'Formats', body: 'Which formats.' }), error => error.code === 'saved');
  await rm(view, { recursive: true });
  // Moving an idea changes no view's text; with no record left, the missing file is what decides.
  const saved = await act(store, map.id, { type: 'position', nodeId: map.rootId, x: 2, y: 2 });
  assert.equal(await readFile(view, 'utf8'), store.renderViews(saved).nodes.get(parent.id));
});

test('a view that is a link is replaced even when the text it leads to matches, and is never read', { timeout: 30_000 }, async t => {
  const store = new Store(path.join(await folder(), 'ideas')), map = await sixIdeas(store), dir = path.dirname(store.file(map.id));
  const view = path.join(dir, 'nodes', `${map.nodes[2].id}.md`), target = path.join(dir, 'elsewhere.md'), text = await readFile(view, 'utf8');
  await writeFile(target, text); await rm(view);
  try { await symlink(target, view); } catch { t.skip('This system cannot create a file link.'); return; }
  const past = new Date(Date.now() - 3600_000); await utimes(target, past, past);
  const before = (await stat(target)).mtimeMs; // As the file system stores it, which may round the time given.
  // A fresh Store compares with the files: a matching text behind a link does not count as already written. The view
  // is replaced by a regular file, and the file it led to is left alone (SEC-2).
  await act(new Store(store.directory), map.id, { type: 'position', nodeId: map.rootId, x: 3, y: 3 });
  assert.equal((await lstat(view)).isFile(), true);
  assert.equal(await readFile(view, 'utf8'), text);
  assert.equal((await stat(target)).mtimeMs, before, 'the file behind the link was not written');
  // A clone can carry a view linked to an endless device; start-up must not read it, and replaces the link.
  if (process.platform !== 'win32') {
    const other = path.join(dir, 'nodes', `${map.nodes[3].id}.md`);
    await rm(other); await symlink('/dev/zero', other);
    await new Store(store.directory).recover();
    assert.equal((await lstat(other)).isFile(), true);
  }
});

test('merging two branches that each moved ideas conflicts only in map.json and README.md', async t => {
  const dir = await folder('views-git-');
  try { await git(dir, 'init', '-q'); } catch { t.skip('Git is not available.'); return; }
  const store = new Store(path.join(dir, 'ideas')), map = await sixIdeas(store);
  await git(dir, 'add', '-A'); await git(dir, 'commit', '-q', '-m', 'six ideas');
  await git(dir, 'checkout', '-q', '-b', 'other');
  await act(store, map.id, { type: 'position', nodeId: map.nodes[1].id, x: 10, y: 10 });
  await act(store, map.id, { type: 'position', nodeId: map.nodes[2].id, x: 20, y: 20 });
  await git(dir, 'add', '-A'); await git(dir, 'commit', '-q', '-m', 'two moves');
  await git(dir, 'checkout', '-q', 'main');
  await act(store, map.id, { type: 'position', nodeId: map.nodes[3].id, x: 30, y: 30 });
  await git(dir, 'add', '-A');
  const staged = (await git(dir, 'diff', '--cached', '--name-only')).stdout.trim().split('\n').sort();
  assert.deepEqual(staged, [`ideas/${map.id}/README.md`, `ideas/${map.id}/map.json`]);
  await git(dir, 'commit', '-q', '-m', 'one move');
  await assert.rejects(git(dir, 'merge', '-q', 'other'), 'both sides changed map.json');
  const unmerged = (await git(dir, 'diff', '--name-only', '--diff-filter=U')).stdout.trim().split('\n').sort();
  assert.deepEqual(unmerged, [`ideas/${map.id}/README.md`, `ideas/${map.id}/map.json`]);
});
