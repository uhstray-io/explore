import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Store } from '../skills/explore/scripts/store.mjs';
import { searchMaps } from '../skills/explore/scripts/search.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { railHtml, railPanel, railDrawer } from '../skills/explore/assets/rail.js';
import { homeCards, homeHtml, homeView, homeLimit } from '../skills/explore/assets/home.js';
import { testRoot } from './helpers/temp.mjs';

// Pin, archive and search all maps (I1, #39). Illustrative fixtures under .test-output, never ideas/.
async function workspace() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'library-'));
  const store = new Store(path.join(dir, 'ideas'));
  const settled = async (title, idea, result) => {
    const map = await store.create({ title, idea });
    const job = await store.claim('setup', map.id);
    return store.complete(map.id, job.jobId, job.claimKey, result ?? { summary: `${title} explored.`, body: 'Findings.' });
  };
  const act = async (map, input) => store.action(map.id, { expectedRevision: (await store.get(map.id)).revision, ...input });
  return { dir, store, settled, act };
}

test('pinning puts a map first and survives a restart, without a version', async () => {
  const { store, settled, act } = await workspace();
  const old = await settled('Garden plan', 'A shared allotment.');
  await settled('Field notebook', 'Notes that work offline.');
  const versions = (await store.versions.list(old.id)).versions.length;
  await act(old, { type: 'pin', pinned: true });
  assert.equal((await store.list())[0].id, old.id); assert.equal((await store.list())[0].pinned, true);
  assert.equal((await new Store(store.directory).list())[0].id, old.id, 'after a restart');
  assert.equal((await store.versions.list(old.id)).versions.length, versions, 'no version is recorded');
  assert.deepEqual(JSON.parse(await readFile(store.file(old.id), 'utf8')).library, { pinned: true, archived: false });
});

test('archiving hides a map from the default list unless it has work waiting; unarchiving brings it back', async () => {
  const { dir, store, settled, act } = await workspace();
  const old = await settled('Garden plan', 'A shared allotment.'), busy = await settled('Field notebook', 'Notes.');
  const before = JSON.parse(await readFile(store.file(old.id), 'utf8'));
  await act(old, { type: 'archive', archived: true });
  await act(busy, { type: 'suggest', nodeId: busy.rootId, title: 'Sync', body: 'x' });
  const child = (await store.get(busy.id)).nodes[1];
  await act(busy, { type: 'activate', nodeId: child.id }); await act(busy, { type: 'archive', archived: true });
  const after = JSON.parse(await readFile(store.file(old.id), 'utf8'));
  const { library, revision, updatedAt, ...rest } = after, { library: _, revision: r, updatedAt: u, ...was } = before;
  assert.deepEqual(rest, was, 'only the library state changed'); assert.equal(library.archived, true); assert.match(library.archivedAt, /^\d{4}-/);
  const app = await startServer({ workspace: dir, port: 0 });
  try {
    const { token } = app;
    const maps = async query => (await (await fetch(`${app.address}/api/maps${query}`, { headers: { Authorization: `Bearer ${token}` } })).json()).maps.map(m => m.id);
    assert.deepEqual(await maps(''), [busy.id], 'an archived map with work waiting still shows');
    assert.deepEqual((await maps('?archived=include')).sort(), [old.id, busy.id].sort());
    assert.deepEqual((await maps('?archived=only')).sort(), [old.id, busy.id].sort());
    await act(old, { type: 'archive', archived: false });
    assert.ok((await maps('')).includes(old.id));
  } finally { await app.close(); }
});

test('search finds text only in an answer or a source note, with short excerpts and pages', async () => {
  const { store, settled, act } = await workspace();
  const map = await settled('Field notebook', 'Notes that work offline.', { summary: 'Sync matters.', body: 'Findings.', questions: ['Who edits?'],
    sources: [{ title: 'Field study', url: 'https://example.org/study', note: 'Teams used solar chargers in the valley for a month.' }] });
  await act(map, { type: 'answer', nodeId: map.rootId, questionId: map.nodes[0].questions[0].id, answer: 'Only the ranger with a satellite phone edits.' });
  for (let i = 0; i < 4; i++) await settled(`Other ${i}`, 'Nothing relevant.');
  let result = await searchMaps(store, { query: 'satellite phone' });
  assert.deepEqual(result.hits.map(h => h.mapId), [map.id]);
  assert.deepEqual(result.hits[0].matches[0], { nodeId: map.rootId, field: 'answer', excerpt: 'Only the ranger with a satellite phone edits.' });
  result = await searchMaps(store, { query: 'SOLAR' });
  assert.equal(result.hits[0].matches[0].field, 'source');
  const long = await settled('Long map', 'x'.repeat(50) + ' needle ' + 'y'.repeat(400));
  for (let i = 0; i < 5; i++) await act(long, { type: 'suggest', nodeId: long.rootId, title: `needle ${i}`, body: `needle in branch ${i}` });
  const found = (await searchMaps(store, { query: 'needle' })).hits.find(h => h.mapId === long.id);
  assert.equal(found.matches.length, 3); assert.ok(found.more > 0); assert.ok(found.matches.every(m => m.excerpt.length <= 160));
  const paged = await searchMaps(store, { query: 'Nothing relevant', limit: 2 });
  assert.equal(paged.hits.length, 2); assert.equal(paged.nextOffset, 2);
  await assert.rejects(searchMaps(store, { query: 'Nothing relevant', offset: 2, limit: 2 }), error => error.status === 409, 'continuing needs the revision');
  await act(map, { type: 'pin', pinned: true });
  await assert.rejects(searchMaps(store, { query: 'Nothing relevant', offset: 2, limit: 2, revision: paged.revision }), error => error.status === 409, 'a change restarts the search');
  await assert.rejects(searchMaps(store, { query: 'x' }), error => error.status === 400);
});

test('content search matches a record holding every word, in any order; a quoted phrase must be adjacent', async () => {
  const { store, settled, act } = await workspace();
  const map = await settled('Field notebook sync', 'Notes that work offline.', { summary: 'Sync explored.', body: 'Findings.', questions: ['Who edits?'] });
  await act(map, { type: 'answer', nodeId: map.rootId, questionId: map.nodes[0].questions[0].id, answer: 'Rarely; usually one volunteer per record.' });
  let result = await searchMaps(store, { query: 'record volunteer' });
  assert.deepEqual(result.hits.map(h => h.mapId), [map.id]);
  assert.deepEqual(result.hits[0].matches, [{ nodeId: map.rootId, field: 'answer', excerpt: 'Rarely; usually one volunteer per record.' }]);
  assert.equal((await searchMaps(store, { query: '"volunteer record"' })).total, 0, 'a quoted phrase still needs adjacency');
  assert.equal((await searchMaps(store, { query: '"one volunteer" record' })).total, 1);
  assert.equal((await searchMaps(store, { query: 'volunteer offline' })).total, 0, 'every word must be in the same record');
  await assert.rejects(searchMaps(store, { query: '""' }), error => error.status === 400, 'a query with no words is refused');
  for (const query of ['"x"', 'a b']) await assert.rejects(searchMaps(store, { query }), error => error.status === 400, `${query} has no word of 2 characters`);
  assert.equal((await searchMaps(store, { query: 'a volunteer' })).total, 1, 'a short word beside a longer one is kept');
});

// CORE-11 (#202): `next` without --map serves the oldest queued work, not the library's pinned-then-recent order.
const tick = () => new Promise(resolve => setTimeout(resolve, 5)); // Distinct createdAt stamps, so the order is not a tie.
test('claiming takes the oldest queued work across maps, even when a newer map is pinned or edited', async () => {
  for (const change of ['pin', 'edit']) {
    const { store, act } = await workspace();
    const older = await store.create({ title: 'Garden plan', idea: 'A shared allotment.' }); await tick();
    const newer = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' }); await tick();
    if (change === 'pin') await act(older, { type: 'pin', pinned: true });
    else await act(older, { type: 'suggest', nodeId: older.rootId, title: 'Water rota', body: 'Who waters when.' });
    assert.equal((await store.list())[0].id, older.id, `${change}: the library lists the older map first`);
    assert.equal((await store.claim('qa')).mapId, older.id, `${change}: its earlier job is claimed first`);
    assert.equal((await store.claim('qa')).mapId, newer.id, `${change}: then the newer map's`);
    assert.equal(await store.claim('qa'), null);
  }
});

test('--map serves only the named map', async () => {
  const { store } = await workspace();
  const older = await store.create({ title: 'Garden plan', idea: 'A shared allotment.' }); await tick();
  const newer = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  assert.equal((await store.claim('qa', newer.id)).mapId, newer.id, 'the named map, though the other job is older');
  assert.equal(await store.claim('qa', newer.id), null, 'nothing from another map');
  assert.equal((await store.claim('qa')).mapId, older.id);
});

test('a queued job saved without createdAt counts as oldest', async () => {
  const { store } = await workspace();
  const dated = await store.create({ title: 'Garden plan', idea: 'A shared allotment.' }); await tick();
  const undated = await store.create({ title: 'Kitchen rota', idea: 'Who cooks when.' });
  const file = store.file(undated.id), saved = JSON.parse(await readFile(file, 'utf8'));
  for (const job of saved.jobs) delete job.createdAt; // Saved by an older version.
  await writeFile(file, JSON.stringify(saved, null, 2) + '\n');
  assert.equal((await store.claim('qa')).mapId, undated.id);
  assert.equal((await store.claim('qa')).mapId, dated.id);
});

test('a pull that only changes pin or archive state is not an outside change', async () => {
  const { store, settled } = await workspace();
  const map = await settled('Field notebook', 'Notes.');
  await store.get(map.id);
  const file = store.file(map.id), saved = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...saved, library: { pinned: true, archived: false } }, null, 2) + '\n');
  await store.get(map.id);
  assert.equal(store.tracking(map.id).outsideChange, null);
});

test('the CLI keeps title search, adds content search and shows archived maps on request', async () => {
  const { dir, store, settled, act } = await workspace();
  const map = await settled('Field notebook', 'Notes that work offline in the valley.');
  const archived = await settled('Garden plan', 'A shared allotment.');
  await act(archived, { type: 'archive', archived: true });
  const app = await startServer({ workspace: dir, port: 0 });
  const cli = async args => JSON.parse((await promisify(execFile)(process.execPath, [path.resolve('skills/explore/scripts/cli.mjs'), ...args, '--workspace', dir])).stdout);
  try {
    assert.deepEqual((await cli(['maps', '--query', 'field'])).maps.map(m => m.id), [map.id]);
    assert.deepEqual((await cli(['maps', '--query', 'valley'])).maps, [], 'titles and IDs only, as before');
    assert.deepEqual((await cli(['maps', '--query', 'valley', '--content'])).hits.map(h => h.mapId), [map.id]);
    assert.ok((await cli(['maps', '--archived', 'include'])).maps.some(m => m.id === archived.id));
    assert.ok(!(await cli(['maps'])).maps.some(m => m.id === archived.id));
  } finally { await app.close(); }
});

test('the rail lists pinned maps first, offers Pin and Archive in each map\'s ⋯ menu, and hides archived ones', () => {
  const maps = [{ id: 'map-a', title: 'Pinned', count: 2, pinned: true }, { id: 'map-b', title: 'Plain', count: 1 }, { id: 'map-c', title: 'Old', count: 3, archived: true }];
  const html = railHtml(maps, { esc: String, currentId: 'map-b', showArchived: false });
  assert.ok(html.indexOf('Pinned') < html.indexOf('Plain')); assert.doesNotMatch(html, /Old/);
  assert.match(html, /data-map-pin="map-a"[^>]*>Unpin</); assert.match(html, /data-map-pin="map-b"[^>]*>Pin</);
  assert.match(html, /data-map-archive="map-b"[^>]*>Archive</);
  const archivedView = railHtml(maps, { esc: String, currentId: null, showArchived: true });
  assert.match(archivedView, /Old/); assert.match(archivedView, /data-map-archive="map-c"[^>]*>Unarchive</);
});

test('one idea\'s repeated sentence is one match, so a real match elsewhere is not hidden', async () => {
  const { store, settled, act } = await workspace();
  const map = await settled('Field notebook', 'Whether mesh radio works.');
  await act(map, { type: 'suggest', nodeId: map.rootId, title: 'Antenna', body: 'A taller mesh radio antenna.' });
  const hit = (await searchMaps(store, { query: 'mesh radio' })).hits[0];
  assert.ok(hit.matches.some(match => match.nodeId !== map.rootId), 'the Antenna idea is among the matches');
});

test('unpinning or archiving never moves a map up, and a change that changes nothing is refused', async () => {
  const { store, settled, act } = await workspace();
  const older = await settled('Garden plan', 'A shared allotment.');
  const newer = await settled('Field notebook', 'Notes.');
  await act(older, { type: 'pin', pinned: true });
  await act(older, { type: 'pin', pinned: false });
  assert.deepEqual((await store.list()).map(m => m.id), [newer.id, older.id]);
  await assert.rejects(act(older, { type: 'pin', pinned: false }), error => error.status === 409);
});

test('a long idea whose summary is cut short still counts its sentence once', async () => {
  const { store, act } = await workspace();
  const map = await store.create({ title: 'Field notebook', idea: `Whether mesh radio works in the valley. ${'Detail about the terrain. '.repeat(27)}` });
  await act(map, { type: 'suggest', nodeId: map.rootId, title: 'Power', body: 'A mesh radio needs batteries.' });
  const hit = (await searchMaps(store, { query: 'mesh radio' })).hits[0];
  assert.deepEqual(hit.matches.map(match => match.nodeId), [map.rootId, hit.matches[1].nodeId], 'the root once, then the Power idea');
  assert.notEqual(hit.matches[1].nodeId, map.rootId);
});

test('a search page holds 20 maps unless a limit is given, from the server and the CLI', async () => {
  const { dir, store } = await workspace();
  for (let i = 0; i < 21; i++) await store.create({ title: `Map ${i}`, idea: 'Shared allotment notes.' });
  const app = await startServer({ workspace: dir, port: 0 });
  try {
    const { token } = app;
    const page = await (await fetch(`${app.address}/api/search?query=allotment`, { headers: { Authorization: `Bearer ${token}` } })).json();
    assert.equal(page.hits.length, 20); assert.equal(page.nextOffset, 20);
    // The browser's Search all maps box calls this route: its words need not be adjacent either.
    const words = await (await fetch(`${app.address}/api/search?query=${encodeURIComponent('notes allotment')}`, { headers: { Authorization: `Bearer ${token}` } })).json();
    assert.equal(words.total, 21);
    const phrase = await (await fetch(`${app.address}/api/search?query=${encodeURIComponent('"notes allotment"')}`, { headers: { Authorization: `Bearer ${token}` } })).json();
    assert.equal(phrase.total, 0);
    const cli = JSON.parse((await promisify(execFile)(process.execPath, [path.resolve('skills/explore/scripts/cli.mjs'), 'maps', '--query', 'allotment', '--content', '--workspace', dir])).stdout);
    assert.equal(cli.hits.length, 20);
  } finally { await app.close(); }
});

test('a poll that changes nothing leaves the rail alone, so keyboard focus and menus survive', t => {
  t.after(() => { delete globalThis.document; });
  // Like a browser, reading innerHTML back gives the serialised form: a bare hidden attribute becomes hidden="".
  let stored = '', writes = 0;
  const element = () => ({ addEventListener() {}, querySelector: () => null, hidden: true });
  const list = { ...element(), get innerHTML() { return stored.replaceAll(' hidden>', ' hidden="">'); }, set innerHTML(value) { stored = value; writes++; } };
  const elements = { '#map-list': list, '#map-search-results': element(), '#map-search': element(), '#archived-toggle': element() };
  globalThis.document = { querySelector: selector => elements[selector] };
  const maps = [{ id: 'map-a', title: 'Garden plan', count: 2 }];
  const rail = railPanel({ esc: String, maps: () => maps, currentId: () => 'map-a', unreadableLabel: String, act: async () => true, api: async () => ({}), openReference() {} });
  rail.render(); rail.render(); rail.render();
  assert.equal(writes, 1);
  maps[0].count = 3; rail.render();
  assert.equal(writes, 2, 'a real change still redraws');
});

test('Escape closes the rail and returns focus to ☷ Maps; Escape in a rail ⋯ menu leaves the rail open (UX-5)', () => {
  const classes = new Set(), listeners = {};
  const doc = { activeElement: null, body: { classList: { contains: name => classes.has(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } } };
  const inside = { closest: () => null }, inMenu = { closest: selector => (selector.includes('.item-menu') ? {} : null) }, inDialog = { closest: selector => (selector.includes('dialog') ? {} : null) };
  const rail = { inert: true, contains: element => element === inside || element === inMenu };
  const toggle = { attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, addEventListener: (type, callback) => { listeners[type] = callback; },
    focus() { this.focusedWhileRailInert = rail.inert; doc.activeElement = this; } };
  const drawer = railDrawer({ $: selector => ({ '#map-navigation': rail, '#maps-toggle': toggle }[selector]), doc });
  const escape = (target, extra = {}) => drawer.escape({ key: 'Escape', target, defaultPrevented: false, ...extra });
  listeners.click();
  assert.equal(drawer.isOpen(), true); assert.equal(rail.inert, false); assert.equal(toggle.attributes['aria-expanded'], 'true');
  doc.activeElement = inMenu;
  assert.equal(escape(inMenu), false, 'the menu handles its own Escape and returns focus to its ⋯ button');
  assert.equal(drawer.isOpen(), true, 'the rail stays open behind a closing menu');
  assert.equal(escape(inDialog), false); assert.equal(escape(inside, { defaultPrevented: true }), false);
  doc.activeElement = inside;
  assert.equal(escape(inside), true);
  assert.equal(drawer.isOpen(), false); assert.equal(rail.inert, true); assert.equal(doc.activeElement, toggle);
  assert.equal(toggle.focusedWhileRailInert, false, 'focus moves before the rail becomes inert');
  toggle.focusedWhileRailInert = undefined; doc.activeElement = null;
  assert.equal(escape(inside), true, 'Escape elsewhere still reaches the page, which closes the overview');
  assert.equal(toggle.focusedWhileRailInert, undefined, 'focus outside the rail is not moved');
  listeners.click(); drawer.set(false);
  assert.equal(toggle.focusedWhileRailInert, undefined, 'opening a map closes the rail without moving focus');
});

test('the home screen lists up to six maps, pinned first, with their ideas, waiting answers and last change (UX-13)', async () => {
  const { store, settled, act } = await workspace();
  const asked = await settled('Field notebook', 'Notes that work offline.', { summary: 'Explored.', body: 'Findings.', questions: [{ text: 'Which phones?' }] });
  const pinned = await settled('Garden plan', 'A shared allotment.');
  await act(pinned, { type: 'pin', pinned: true });
  const archived = await settled('Old idea', 'Shelved.');
  await act(archived, { type: 'archive', archived: true });
  const listed = await store.list();
  assert.equal(listed.find(map => map.id === asked.id).needsAnswer, 1, 'the list counts ideas that need an answer');
  const cards = homeCards(listed);
  assert.deepEqual(cards.map(card => card.title), ['Garden plan', 'Field notebook'], 'pinned first, archived left out');
  assert.deepEqual({ ...cards[1], changedAt: typeof cards[1].changedAt }, { id: asked.id, title: 'Field notebook', ideas: 1, needAnswer: 1, changedAt: 'string', pinned: false, demo: false });
  const html = homeHtml(cards, { esc: String });
  assert.match(html, new RegExp(`<li><button type="button" class="home-card" data-map="${asked.id}"><strong>Field notebook</strong><small>1 idea · 1 needs your answer · Updated `));
  assert.match(html, /★ <\/span>Garden plan<\/strong>.*, pinned<\/span>/);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: `map-${i}`, title: `Map ${i}`, count: 2 }));
  assert.equal(homeCards([...many, { id: 'map-x', unreadable: true }]).length, homeLimit);
  assert.deepEqual(homeCards([{ id: 'map-a', title: 'Shelved', archived: true }]), [], 'an archived-only workspace shows the hero');
});

test('home shows a busy placeholder until the list is known, then the cards or, with no maps, the hero (UX-14)', () => {
  const element = () => { const classes = new Set(); return { innerHTML: '', attributes: {}, writes: 0, classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), add: name => classes.add(name), contains: name => classes.has(name) }, setAttribute(name, value) { this.attributes[name] = value; } }; };
  const elements = { '#loading': element(), '#welcome': element(), '#home': element(), '#home-maps': element() };
  let writes = 0; const list = elements['#home-maps'];
  Object.defineProperty(list, 'innerHTML', { set(value) { writes++; this.html = value; }, get() { return this.html; } });
  const home = homeView({ $: selector => elements[selector], esc: String });
  const hidden = id => elements[id].classList.contains('hidden');
  home.show(null);
  assert.deepEqual([hidden('#loading'), hidden('#welcome'), hidden('#home')], [false, true, true], 'loading: no hero yet');
  assert.equal(elements['#loading'].attributes['aria-busy'], 'true');
  const maps = [{ id: 'map-a', title: 'Garden plan', count: 2 }];
  home.show(maps);
  assert.deepEqual([hidden('#loading'), hidden('#welcome'), hidden('#home')], [true, true, false]);
  assert.equal(elements['#loading'].attributes['aria-busy'], 'false'); assert.match(list.html, /data-map="map-a"/);
  home.show(maps); assert.equal(writes, 1, 'an unchanged list is not rewritten');
  home.show([]);
  assert.deepEqual([hidden('#loading'), hidden('#welcome'), hidden('#home')], [true, false, true], 'no maps: the hero');
  home.hide(); assert.equal(home.shown(), false);
  assert.deepEqual([hidden('#loading'), hidden('#welcome'), hidden('#home')], [true, true, true]);
});

test('the page starts busy, with neither the hero nor a map showing', async () => {
  const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.match(page, /<section id="loading" class="home-loading" aria-busy="true">/);
  assert.match(page, /<section id="welcome" class="welcome hidden">/); assert.match(page, /<section id="home" class="home hidden"/);
  assert.match(page, /<section id="workspace" class="workspace hidden"/);
});
