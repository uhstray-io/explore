import test from 'node:test';
import assert from 'node:assert/strict';
import { coreKeys, blockKeys, mapBlocks, restorableFields, wholeFields, collections } from '../skills/explore/scripts/map-blocks.mjs';
import { validatedMapFields } from '../skills/explore/scripts/map-validation.mjs';
import { compareVersion } from '../skills/explore/scripts/versions.mjs';
import { restoreSummary } from '../skills/explore/assets/workspace-view.js';
import { newMap } from './helpers/maps.mjs';

// CORE-5 (#196): one table classifies every top-level field, and restore, its preview, the merge and removing ideas
// read it. A new block that is not classified fails here before it can reach one of them and miss another.
const classified = key => coreKeys.has(key) || blockKeys.has(key);

test('every top-level key of a map that uses every feature is a core key or has a block entry', async () => {
  const { store, map, act } = await newMap('map-blocks-', { mode: 'decide', objective: 'Pick a sync model.' });
  await act({ type: 'glossary-add', term: 'Sync', definition: 'Copying changes between devices.' });
  await act({ type: 'comment', nodeId: map.rootId, text: 'Worth a look.' });
  await act({ type: 'pin', pinned: true });  const worked = await store.get(map.id), demo = await store.demo();
  // Blocks only older maps or other features write, set by hand so the fixture holds every one at once.
  assert.ok(worked.glossary.length && worked.discussions.threads.length && worked.library.pinned && worked.objective, 'the features were used');
  const maximal = { ...worked, ...demo, minReader: 1, importedFrom: 'x', recoveredFrom: 'x', inbox: [], proposals: [], assignments: { version: 1, items: [] },
    discussions: worked.discussions, adr: {}, adrs: [], merged: [], library: { pinned: true }, projectBrief: { version: 1, draft: null, approved: null } };
  const unclassified = [...new Set([...Object.keys(maximal), ...validatedMapFields])].filter(key => !classified(key));
  assert.deepEqual(unclassified, [], 'add each to map-blocks.mjs (or coreKeys)');
  assert.equal(mapBlocks.length, blockKeys.size, 'one entry per key');
  for (const key of blockKeys) assert.ok(!coreKeys.has(key), `${key} is both core and a block`);
});

test('the restore, merge and preview lists come from the table, and the deliberate exclusions stay out of restore', () => {
  assert.deepEqual(restorableFields, ['title', 'originalIdea', 'mode', 'objective', 'successCriteria', 'rootId', 'nodes', 'edges', 'jobs', 'glossary', 'inbox', 'proposals', 'assignments', 'discussions', 'projectBrief']);
  for (const key of ['adr', 'adrs', 'library', 'view', 'history', 'growth', 'merged']) assert.ok(!restorableFields.includes(key), key);
  assert.deepEqual(wholeFields, ['title', 'originalIdea', 'mode', 'objective', 'successCriteria', 'guidanceUpdatedAt', 'projectBrief', 'library', 'adr']);
  assert.deepEqual(collections.map(({ name }) => name), ['nodes', 'edges', 'jobs', 'glossary', 'inbox', 'proposals', 'assignments', 'discussions', 'adrs']);
  for (const block of mapBlocks.filter(block => block.restore && !['rootId', 'nodes', 'edges', 'jobs'].includes(block.key)))
    assert.ok(block.preview, `${block.key} is restored, so its preview says when it changes`);
});

test('a version that differs only in the title or the original idea is previewed as a change, in words', async () => {
  const { store, map } = await newMap('map-blocks-');
  const saved = await store.get(map.id), current = { ...structuredClone(saved), title: 'Renamed', originalIdea: 'Another idea.' };
  const { counts } = compareVersion(current, saved, () => false);
  assert.deepEqual(Object.entries(counts).filter(([, value]) => value).map(([key]) => key), ['titleChanged', 'originalIdeaChanged']);
  assert.equal(counts.titleChanged, true);
  assert.equal(counts.originalIdeaChanged, true);
  assert.equal(counts.titleChanged, true);
  const words = restoreSummary({ counts, reopened: [] });
  assert.match(words, /renames the map/);
  assert.match(words, /changes the original idea/);
});
