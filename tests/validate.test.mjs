import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, stat, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { validateMap, checkMapFile } from '../skills/explore/scripts/map-validation.mjs';
import { testRoot } from './helpers/temp.mjs';

// Map validation (H1, #30). Fixtures live under .test-output, never ideas/.
const exec = promisify(execFile);
const validator = path.resolve('skills/explore/scripts/validate.mjs');
async function workspace() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'validate-'));
  return { dir, store: new Store(path.join(dir, 'ideas')) };
}
// A map after a full claim, question, answer, result and accept loop.
async function fullMap(store) {
  let map = await store.create({ title: 'Field notebook', idea: 'Shared notes must work offline.' });
  let job = await store.claim('agent', map.id);
  map = await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Depends.', body: 'Fixture.', questions: ['Offline for days?'], suggestions: [{ title: 'Sync', body: 'Later.' }] });
  map = await store.action(map.id, { type: 'answer', nodeId: map.rootId, questionId: map.nodes[0].questions[0].id, answer: 'Yes.', expectedRevision: map.revision });
  job = await store.claim('agent', map.id);
  map = await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Queue every change.', body: 'Fixture.', sources: [{ title: 'Notes', url: 'https://example.org/notes', note: 'Fixture.' }] });
  map = await store.action(map.id, { type: 'accept', nodeId: map.rootId, expectedRevision: map.revision });
  return map;
}
const run = async (args, cwd) => {
  try { const { stdout, stderr } = await exec(process.execPath, [validator, ...args], { cwd }); return { code: 0, stdout, stderr }; }
  catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
};
const codes = result => result.errors.map(e => `${e.code} ${e.at}`);

test('a new map, a fully worked map and a legacy-shaped map are valid', async () => {
  const { store } = await workspace();
  const created = await store.create({ title: 'New', idea: 'Just started.' });
  const worked = await fullMap(store);
  const legacy = structuredClone(worked); delete legacy.growth;
  for (const node of legacy.nodes) delete node.createdAt;
  for (const edge of legacy.edges) delete edge.createdAt;
  for (const map of [created, worked, legacy]) assert.deepEqual(validateMap(map, { folderId: map.id }), { errors: [], warnings: [] });
});

test('each structural problem is reported with a code and where it is', async () => {
  const { store } = await workspace();
  const good = await fullMap(store);
  const [root, child] = good.nodes;
  const broken = (change) => { const map = structuredClone(good); change(map); return codes(validateMap(map, { folderId: good.id })); };
  const cases = [
    [map => { map.schemaVersion = 2; }, 'unsupported-version schemaVersion'],
    [map => { map.id = 'map-00000000'; }, 'id-mismatch id'],
    [map => { delete map.title; }, 'invalid-field title'],
    [map => { map.nodes[1].questions = 'none'; }, 'invalid-field nodes[1].questions'],
    [map => { map.nodes[1].id = root.id; }, 'duplicate-id nodes[1].id'],
    [map => { map.nodes[1].questions = [{ ...map.nodes[0].questions[0] }]; }, 'duplicate-id nodes[1].questions[0].id'],
    [map => { map.jobs[1].id = map.jobs[0].id; }, 'duplicate-id jobs[1].id'],
    [map => { map.rootId = 'node-missing1'; }, 'missing-node rootId'],
    [map => { map.nodes[1].parentId = 'node-missing1'; }, 'missing-node nodes[1].parentId'],
    [map => { map.nodes[0].parentId = child.id; }, 'parent-cycle nodes[0].parentId'],
    [map => { map.nodes[1].kind = 'wish'; }, 'unknown-value nodes[1].kind'],
    [map => { map.nodes[1].status = 'pondering'; }, 'unknown-value nodes[1].status'],
    [map => { map.nodes[1].reviewState = 'liked'; }, 'unknown-value nodes[1].reviewState'],
    [map => { map.edges[0].type = 'loves'; }, 'unknown-value edges[0].type'],
    [map => { map.jobs[0].status = 'paused'; }, 'unknown-value jobs[0].status'],
    [map => { map.edges[0].to = 'node-missing1'; }, 'missing-node edges[0].to'],
    [map => { map.jobs[0].nodeId = 'node-missing1'; }, 'missing-node jobs[0].nodeId'],
    [map => { map.jobs.push({ id: 'job-extra001', nodeId: child.id, status: 'queued' }, { id: 'job-extra002', nodeId: child.id, status: 'running' }); }, 'duplicate-open-job jobs[3]'],
    [map => { map.nodes[0].sources[0].url = 'javascript:alert(1)'; }, 'source-url nodes[0].sources[0].url'],
    [map => { map.growth.version = 9; }, 'invalid-growth growth'],
    [map => { map.growth.batches[0].nodeIds = 'all'; }, 'invalid-growth growth.batches[0].nodeIds'],
    [map => { map.view.positions[root.id] = { x: 'left', y: 3 }; }, `invalid-position view.positions.${root.id}`],
  ];
  for (const [change, expected] of cases) assert.ok(broken(change).includes(expected), `${expected}: got ${broken(change).join('; ')}`);
});

// A map whose ideas below the root have the given parents (index into the list, or 'root'); ideas carry no questions.
function withParents(good, parents) {
  const map = structuredClone(good), template = { ...map.nodes[1], questions: [] };
  const idOf = i => `node-c${String(i).padStart(7, '0')}`;
  map.nodes = [map.nodes[0], ...parents.map((parent, i) => ({ ...template, id: idOf(i), parentId: parent === 'root' ? map.rootId : idOf(parent) }))];
  map.edges = []; map.jobs = []; map.view = {}; delete map.growth;
  return map;
}

test('every idea on a parent loop, or led into one, is reported once, and the walk stays linear (#206)', async () => {
  const { store } = await workspace();
  const good = await fullMap(store);
  // 0 → 1 → 2 → 0 is a loop; 3 leads into it; 4 hangs off the root; 5 is a loop with itself.
  const looped = withParents(good, [2, 0, 1, 1, 'root', 5]);
  assert.deepEqual(codes(validateMap(looped, { folderId: good.id })).filter(code => code.startsWith('parent-cycle')),
    [1, 2, 3, 4, 6].map(i => `parent-cycle nodes[${i}].parentId`));
  // A 5,000-idea chain (the import limit) used to take about 335 ms and now about 16; the generous bound keeps CI steady.
  const chain = withParents(good, Array.from({ length: 5000 }, (_, i) => i ? i - 1 : 'root'));
  const started = performance.now();
  const result = validateMap(chain, { folderId: good.id });
  const took = performance.now() - started;
  assert.deepEqual(result.errors, []);
  assert.ok(took < 200,`validateMap took ${took.toFixed(1)} ms`);
});

test('unknown additive fields and unknown job types are accepted', async () => {
  const { store } = await workspace();
  const map = await fullMap(store);
  map.somethingNew = { from: 'a newer Explore' }; map.nodes[0].extra = true;
  map.jobs.push({ id: 'job-0000a0b1', type: 'future-kind', nodeId: null, status: 'completed' });
  assert.deepEqual(validateMap(map, { folderId: map.id }).errors, []);
});

test('a containment link that disagrees with the parent is a warning', async () => {
  const { store } = await workspace();
  const map = await fullMap(store);
  map.nodes[1].parentId = null;
  const result = validateMap(map, { folderId: map.id });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings.map(w => `${w.code} ${w.at}`), ['contains-parent edges[0]']);
});

test('file problems are reported before parsing, without quoting the file', () => {
  const marked = Buffer.from('{\n<<<<<<< HEAD\n  "title": "Private plan"\n=======\n  "title": "Other plan"\n>>>>>>> branch\n}\n');
  const conflict = checkMapFile(marked, { folderId: 'map-12345678' });
  assert.deepEqual(conflict.errors.map(e => e.code), ['conflict-markers']);
  assert.doesNotMatch(JSON.stringify(conflict), /Private plan/);
  assert.deepEqual(checkMapFile(Buffer.from('{ not json'), {}).errors.map(e => e.code), ['invalid-json']);
  assert.deepEqual(checkMapFile(Buffer.from([0x7b, 0xff, 0x7d]), {}).errors.map(e => e.code), ['invalid-utf8']);
  assert.deepEqual(checkMapFile(Buffer.from('{}'.padEnd(64)), { maxBytes: 10 }).errors.map(e => e.code), ['too-large']);
});

async function snapshot(dir) {
  const files = {};
  const walk = async folder => { for (const entry of await readdir(folder, { withFileTypes: true })) { const full = path.join(folder, entry.name); if (entry.isDirectory()) await walk(full); else files[path.relative(dir, full)] = createHash('sha256').update(await readFile(full)).digest('hex'); } };
  await walk(dir); return files;
}

test('the command checks every map, reports problems without content, and changes nothing', async () => {
  const { dir, store } = await workspace();
  const good = await fullMap(store);
  const bad = await store.create({ title: 'Secret strategy', idea: 'Private details here.' });
  const file = store.file(bad.id), raw = await readFile(file, 'utf8');
  await writeFile(file, raw.replace('"title": "Secret strategy"', '<<<<<<< HEAD\n"title": "Secret strategy"\n=======\n"title": "Other"\n>>>>>>> theirs'));
  await rm(path.join(dir, '.explore'), { recursive: true, force: true }); // The Store's ledger of queued work (SEC-5); validate must not recreate it.
  const before = await snapshot(dir);
  const result = await run(['--workspace', dir], dir);
  assert.equal(result.code, 1);
  assert.match(result.stdout, new RegExp(`ideas[\\\\/]${good.id}[\\\\/]map\\.json: valid`));
  assert.match(result.stdout, /conflict-markers/); assert.match(result.stdout, /Git conflict markers/);
  assert.doesNotMatch(result.stdout + result.stderr, /Secret strategy|Private details/);
  assert.match(result.stdout, /2 maps checked/);
  assert.deepEqual(await snapshot(dir), before, 'the workspace is byte-for-byte unchanged');
  await assert.rejects(stat(path.join(dir, '.explore')), 'no runtime folder is created');
  const json = JSON.parse((await run(['--workspace', dir, '--json', path.join('ideas', bad.id)], dir)).stdout);
  assert.equal(json.ok, false); assert.equal(json.maps.length, 1); assert.equal(json.maps[0].errors[0].code, 'conflict-markers');
});

test('stale or missing generated views are warnings, and --strict makes them fail', async () => {
  const { dir, store } = await workspace();
  const map = await fullMap(store);
  const readme = path.join(store.directory, map.id, 'README.md');
  await writeFile(readme, (await readFile(readme, 'utf8')).replace(`map revision ${map.revision}.`, `map revision ${map.revision - 1}.`));
  let result = await run(['--workspace', dir], dir);
  assert.equal(result.code, 0); assert.match(result.stdout, /warning stale-view/);
  result = await run(['--workspace', dir, '--strict'], dir);
  assert.equal(result.code, 1);
});

test('no maps is fine, and unknown options are usage errors', async () => {
  const { dir } = await workspace();
  const empty = await run(['--workspace', dir], dir);
  assert.equal(empty.code, 0); assert.match(empty.stdout, /0 maps checked/);
  const usage = await run(['--workspace', dir, '--fix'], dir);
  assert.equal(usage.code, 2); assert.match(usage.stderr, /Usage/);
});

test('the server opens exactly what the validator marks readable, including a byte-order mark', async () => {
  const { store } = await workspace();
  const good = await fullMap(store), file = store.file(good.id), raw = await readFile(file, 'utf8');
  const { readProblem } = await import('../skills/explore/scripts/map-validation.mjs');
  // A UTF-8 byte-order mark, as Windows PowerShell writes, is ignored by both.
  await writeFile(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(raw)]));
  assert.deepEqual(checkMapFile(await readFile(file), { folderId: good.id }).errors, []);
  assert.equal((await new Store(store.directory).get(good.id)).id, good.id);
  // Missing structure stops both; an unknown kind is reported but the map still opens.
  for (const [change, unreadable] of [[map => { delete map.history; }, true], [map => { map.nodes[1].kind = 'wish'; }, false]]) {
    const map = JSON.parse(raw); change(map);
    await writeFile(file, JSON.stringify(map, null, 2));
    const result = checkMapFile(await readFile(file), { folderId: good.id });
    assert.equal(result.errors.some(error => error.unreadable), unreadable);
    assert.equal(readProblem(map, good.id), unreadable ? 'invalid-map' : null);
    const opened = new Store(store.directory).get(good.id);
    if (unreadable) await assert.rejects(opened, error => error.code === 'invalid-map'); else assert.equal((await opened).id, good.id);
  }
});

// SEC-4: record IDs become file names, HTML attributes, CSS selectors and URL paths, so a map with one Explore
// would never write is refused where it is read and goes to Recover; an unknown enum value still opens.
const foreignIds = [
  ['a node ID', map => { map.nodes[1].id = '../x'; }],
  ['a parent ID', map => { map.nodes[1].parentId = '../x'; }],
  ['the root ID', map => { map.rootId = 'Root'; }],
  ['a question ID', map => { map.nodes[0].questions[0].id = 'a"b'; }],
  ['an edge end', map => { map.edges[0].to = '<b>'; }],
  ['a job ID', map => { map.jobs[0].id = 'job-zz'; }],
  ['a job idea', map => { map.jobs[0].nodeId = 'node x'; }],
  ['a glossary term ID', map => { map.glossary = [{ id: 'term x', term: 'Sync', definition: 'Copying changes.', status: 'agreed' }]; }],
  ['a thread and message ID', map => { map.discussions = { version: 1, threads: [{ id: 'thread-1', nodeId: map.rootId, createdAt: 'now', status: 'open', messages: [{ id: 'msg"1', at: 'now', text: 'Hi' }] }] }; }],
  ['an assignment ID', map => { map.assignments = { version: 1, items: [{ id: 'Ask/1', nodeId: map.rootId, requestedFor: 'Ana', status: 'requested', events: [] }] }; }],
  ['a saved position key', map => { map.view.positions['../x'] = { x: 1, y: 2 }; }],
];
test('a map whose record IDs are not Explore IDs is unreadable, but an unknown kind still opens', async () => {
  const { store } = await workspace();
  const good = await fullMap(store);
  const { readProblem } = await import('../skills/explore/scripts/map-validation.mjs');
  for (const [name, change] of foreignIds) {
    const map = structuredClone(good); change(map);
    assert.equal(readProblem(map, good.id), 'invalid-map', name);
    assert.ok(validateMap(map, { folderId: good.id }).errors.some(error => /^invalid(-job)?-id$/.test(error.code) && error.unreadable), name);
  }
  // A job ID is held to the form Explore writes, and says so rather than describing other IDs.
  const job = structuredClone(good); job.jobs[0].id = 'job-zz';
  assert.deepEqual(validateMap(job, { folderId: good.id }).errors.map(({ code, at, message }) => ({ code, at, message })),
    [{ code: 'invalid-job-id', at: 'jobs[0].id', message: 'This is not a valid job ID (job- followed by eight hexadecimal digits).' }]);
  const wish = structuredClone(good); wish.nodes[1].kind = 'wish';
  assert.equal(readProblem(wish, good.id), null);
  // The inbox is read leniently: a thought with a foreign ID is reported, but the map still opens.
  const inbox = structuredClone(good); inbox.inbox = [{ id: 'Thought "1"', text: 'Later.', state: 'open' }];
  assert.ok(validateMap(inbox, { folderId: good.id }).errors.some(error => error.code === 'invalid-id' && error.at === 'inbox[0].id' && !error.unreadable));
  assert.equal(readProblem(inbox, good.id), null);
});

test('recovery leaves a map with a foreign ID untouched, and its queued work is never claimed', async () => {
  const { store } = await workspace();
  const good = await fullMap(store), folder = path.join(store.directory, good.id);
  const snapshot = async () => {
    const files = {};
    for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
      const file = path.join(entry.parentPath ?? entry.path, entry.name);
      if (entry.isFile()) files[path.relative(folder, file)] = createHash('sha256').update(await readFile(file)).digest('hex');
    }
    return files;
  };
  for (const [name, change] of foreignIds) {
    const map = structuredClone(good); change(map);
    map.jobs.push({ id: 'job-0000beef', nodeId: map.nodes[1].id, status: 'queued', reason: 'Probe.', createdAt: map.updatedAt });
    map.nodes[1].status = 'queued';
    await writeFile(store.file(good.id), JSON.stringify(map, null, 2));
    // With the generated views gone, any view written or version recorded shows up as a new file.
    await rm(path.join(folder, 'nodes'), { recursive: true, force: true }); await rm(path.join(folder, 'README.md'), { force: true });
    const before = await snapshot();
    const fresh = new Store(store.directory);
    await fresh.recover();
    assert.deepEqual(await snapshot(), before, name);
    assert.equal(await fresh.claim('agent'), null, name);
    assert.equal(await fresh.claim('agent', good.id), null, name);
    assert.deepEqual(await snapshot(), before, name);
  }
});

test('a crafted ID never reaches the output', async () => {
  const { dir, store } = await workspace();
  const map = await fullMap(store), file = store.file(map.id), saved = JSON.parse(await readFile(file, 'utf8'));
  saved.rootId = 'x\n::error title=Spoofed::My private plan';
  saved.view.positions['bad\n::stop-commands::x'] = { x: 1, y: 2 };
  await writeFile(file, JSON.stringify(saved, null, 2));
  const result = await run(['--workspace', dir], dir);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /invalid-id at rootId/); assert.match(result.stdout, /invalid-id at view\.positions:/);
  assert.doesNotMatch(result.stdout + result.stderr, /::error|::stop-commands|private plan/);
});

// Node views carry no revision (CORE-2): the README's revision stands for the set, and a node view only has to exist.
test('a missing node view is a warning; a node view from an older Explore with another revision is not', async () => {
  const { dir, store } = await workspace();
  const map = await fullMap(store), view = path.join(store.directory, map.id, 'nodes', `${map.rootId}.md`);
  const text = await readFile(view, 'utf8');
  assert.doesNotMatch(text, /map revision/); assert.match(text, /Generated from map\.json\. Edit through Explore\./);
  await writeFile(view, text.replace('Generated from map.json.', 'Generated from map revision 1.'));
  assert.equal((await run(['--workspace', dir, '--strict'], dir)).code, 0);
  await rm(view);
  const result = await run(['--workspace', dir, '--strict'], dir);
  assert.equal(result.code, 1); assert.match(result.stdout, /warning missing-view at nodes[\/]node-[a-f0-9]{8}\.md: 1 generated view is missing/);
  assert.doesNotMatch(result.stdout, /stale-view/);
});

test('a missing workspace or option value is a usage error; -h shows help; ideas/ means every map', async () => {
  const { dir, store } = await workspace();
  await fullMap(store);
  assert.equal((await run(['--workspace', path.join(dir, 'typo')], dir)).code, 2);
  assert.equal((await run(['--workspace'], dir)).code, 2);
  const help = await run(['-h'], dir); assert.equal(help.code, 0); assert.match(help.stdout, /Usage/);
  const all = await run(['--workspace', dir, 'ideas'], dir); assert.equal(all.code, 0); assert.match(all.stdout, /1 map checked/);
});

test('a map whose views could not be generated is unreadable, so it never stops the server from starting', async () => {
  const { store } = await workspace();
  const good = await fullMap(store);
  const { readProblem } = await import('../skills/explore/scripts/map-validation.mjs');
  for (const change of [map => { map.nodes[0].title = 3; }, map => { delete map.nodes[0].summary; }, map => { map.nodes[0].sources[0].title = null; }]) {
    const map = structuredClone(good); change(map);
    assert.equal(readProblem(map, good.id), 'invalid-map');
    await writeFile(store.file(good.id), JSON.stringify(map, null, 2));
    await new Store(store.directory).recover(); // Listed as unreadable and left alone, never a crash.
  }
});

test('a named path with no maps in it is a usage error', async () => {
  const { dir } = await workspace();
  await mkdir(path.join(dir, 'docs'), { recursive: true });
  assert.equal((await run(['--workspace', dir, 'docs'], dir)).code, 2);
});

// CORE-3 (#194): every list the views, the app's map, section reads and the brief go through is checked, so a map
// whose views or app view would throw is unreadable rather than listed as readable.
const unshowable = [
  ['proposals that are not a list', map => { map.proposals = {}; }],
  ['a proposal whose records read are not a list', map => { map.proposals = [{ id: 'proposal-1', type: 'check-answers', items: [], included: 'x' }]; }],
  ['a proposal that is not a record', map => { map.proposals = [null]; }],
  ['options that are text', map => { map.nodes[0].options = 'x'; }],
  ['review causes that are text', map => { Object.assign(map.nodes[0], { stale: true, reviewCauses: 'x' }); }],
  ['earlier answers that are text', map => { map.nodes[0].questions[0].previousAnswers = 'x'; }],
  ['an option without pros', map => { map.nodes[0].options = [{ id: 'a', title: 'A', description: 'D.', fit: 'F.', cons: [] }]; }],
  ['limitations that are a record', map => { map.nodes[0].limitations = {}; }],
  ['a claim whose support is text', map => { map.nodes[0].claims = [{ id: 'c', text: 'T.', support: 'x' }]; }],
  ['an answer review item without the answers it cites', map => { map.proposals = [{ id: 'proposal-1', items: [{ id: 'item-1', review: 'unreviewed' }] }]; }],
  ['a question that is not a record', map => { map.nodes[0].questions.push(null); }],
  ['an earlier result whose sources are text', map => { map.jobs[0].result.sources = 'x'; }],
  ['research without its sources', map => { research(map, { sources: undefined }); }],
  ['research whose options are text', map => { research(map, { options: 'x' }); }],
  ['research with an option without pros', map => { research(map, { options: [{ id: 'a', title: 'A', description: 'D.', fit: 'F.', cons: [] }] }); }],
];
// Help me answer (B9) research on the root's first question, as the Store saves it, with `change` applied.
function research(map, change) {
  const option = { id: 'a', title: 'A', description: 'D.', fit: 'F.', pros: [], cons: [] };
  const result = { options: [option], recommendation: { optionId: null, missing: 'M.' }, sources: [], ...change };
  for (const key of Object.keys(result)) if (result[key] === undefined) delete result[key];
  map.jobs.push({ id: 'job-0000abcd', type: 'question-research', nodeId: map.rootId, subjectId: map.nodes[0].questions[0].id, status: 'completed', reason: 'Help me answer.', createdAt: map.updatedAt, result });
}
test('a map with a list its views or app view cannot go through is unreadable, and start-up and validate say so', async () => {
  const { dir, store } = await workspace();
  const good = await fullMap(store);
  const { readProblem } = await import('../skills/explore/scripts/map-validation.mjs');
  for (const [name, change] of unshowable) {
    const map = structuredClone(good); change(map);
    assert.equal(readProblem(map, good.id), 'invalid-map', name);
    await writeFile(store.file(good.id), JSON.stringify(map, null, 2));
    const fresh = new Store(store.directory);
    await fresh.recover();
    assert.deepEqual((await fresh.list()).filter(item => item.id === good.id).map(({ unreadable, problem }) => ({ unreadable, problem })), [{ unreadable: true, problem: 'invalid-map' }], name);
    assert.equal((await run(['--workspace', dir], dir)).code, 1, name);
  }
});

test('lists the views read as none may be absent or null, and other reviews need not cite answers', async () => {
  const { store } = await workspace();
  const good = await fullMap(store);
  const map = structuredClone(good);
  Object.assign(map.nodes[0], { options: null, limitations: null, claims: null, reviewCauses: null });
  map.nodes[0].questions[0].previousAnswers = [{ answer: 'Earlier.' }];
  map.proposals = [{ id: 'proposal-1', type: 'sort-thoughts', items: [{ id: 'item-1', thoughtId: 'thought-1', review: 'unreviewed' }] },
    { id: 'proposal-2', type: 'check-answers', included: null, items: [{ id: 'item-2', review: 'unreviewed', refs: [{ nodeId: map.rootId, questionId: map.nodes[0].questions[0].id }] }] }];
  map.nodes[0].claims = [{ id: 'c', text: 'T.', support: null }];
  research(map, {});
  assert.deepEqual(validateMap(map, { folderId: map.id }).errors, []);
  assert.match(store.renderViews(map).nodes.get(map.rootId), /agent research[\s\S]*No recommendation yet/,'research as saved is shown');
  // Text the views escape is reported, but the map still opens.
  map.nodes[0].options = [{ id: 'a', title: 3, description: 'D.', fit: 'F.', pros: [], cons: [] }];
  const { readProblem } = await import('../skills/explore/scripts/map-validation.mjs');
  assert.deepEqual(codes(validateMap(map, { folderId: map.id })), ['invalid-field nodes[0].options[0].title']);
  assert.equal(readProblem(map, map.id), null);
});
