import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { testDirectory } from './helpers/temp.mjs';

// An idle agent poll and the browser's map list read no map that has not changed (CORE-4, #195).
async function workspace(count) {
  const store = new Store(path.join(await testDirectory('idle-reads-'), 'ideas'));
  const maps = [];
  for (let i = 0; i < count; i++) maps.push(await store.create({ title: `Map ${i}`, idea: `Idea ${i}.` }));
  let reads = 0;
  const read = store.read.bind(store);
  store.read = async mapId => { reads++; return read(mapId); };
  return { store, maps, reads: () => { const seen = reads; reads = 0; return seen; } };
}

test('an idle claim and the map list read no unchanged map after the first time', async () => {
  const { store, maps, reads } = await workspace(3);
  for (const map of maps) await store.action(map.id, { type: 'cancel', nodeId: map.rootId, expectedRevision: map.revision }); // Nothing left queued.
  reads();
  assert.equal(await store.claim('agent'), null);
  assert.ok(reads() <= 3, 'the first poll reads each map at most once');
  assert.equal(await store.claim('agent'), null); assert.equal(await store.claim('agent', maps[1].id), null);
  assert.equal(reads(), 0, 'later idle polls read nothing');
  const listed = await store.list();
  assert.equal(listed.length, 3); assert.equal(reads(), 0, 'nor does the list');
  assert.ok(listed.every(item => item.pending === 0 && typeof item.fingerprint === 'string'));
});

test('a map replaced outside Explore is read again: its queued job is claimed and the change reported', async () => {
  const { store, maps, reads } = await workspace(3);
  assert.equal((await store.claim('agent', maps[2].id)).mapId, maps[2].id); // Map 2's queued job is taken.
  const first = await store.list();
  assert.equal(first.length, 3);
  const file = store.file(maps[0].id), saved = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...saved, title: 'Renamed in a pull, with a longer title' }, null, 2) + '\n');
  reads();
  const listed = await store.list(), renamed = listed.find(item => item.id === maps[0].id);
  assert.equal(renamed.title, 'Renamed in a pull, with a longer title');
  assert.notEqual(renamed.fingerprint, first.find(item => item.id === maps[0].id).fingerprint);
  assert.equal(reads(), 1, 'only the changed map is read');
  assert.ok(store.tracking(maps[0].id).outsideChange, 'the outside change is reported');
  const packet = await store.claim('agent');
  assert.ok([maps[0].id, maps[1].id].includes(packet.mapId), 'queued work is still found');
});

test('a save through the Store shows in the next list', async () => {
  const { store, maps } = await workspace(2);
  await store.list();
  const current = await store.get(maps[1].id);
  const saved = await store.action(maps[1].id, { type: 'suggest', nodeId: current.rootId, title: 'Sync later', body: 'Later.', expectedRevision: current.revision });
  const listed = (await store.list()).find(item => item.id === maps[1].id);
  assert.equal(listed.revision, saved.revision); assert.equal(listed.count, 2);
});
