import path from 'node:path';
import { Store } from '../../skills/explore/scripts/store.mjs';
import { exampleMap } from '../../skills/explore/assets/example-map.js';
import { testDirectory } from './temp.mjs';

// The app's example map (PRODUCT-24), saved in a scratch Store as an import would save it: five ideas, one in each
// state the example teaches. The app itself never saves it.
export const savedExample = async store => store.get((await store.importMap(exampleMap())).imported);

// A scratch folder with a Store over its ideas/ folder: { dir, ideas, store }.
export async function newStore(prefix) {
  const dir = await testDirectory(prefix), ideas = path.join(dir, 'ideas');
  return { dir, ideas, store: new Store(ideas) };
}

// A scratch Store with one map; `input` overrides the default title and idea. Also returns `act`, see actor().
export async function newMap(prefix, input = {}) {
  const { dir, ideas, store } = await newStore(prefix);
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.', ...input });
  return { dir, ideas, store, map, act: actor(store, map.id) };
}

// Runs a map action against the map's current revision: act({ type: 'suggest', nodeId, ... }).
export const actor = (store, mapId, defaults = {}) => async fields => store.action(mapId, { expectedRevision: (await store.get(mapId)).revision, ...defaults, ...fields });

// Claims the next job and completes it with `result`, as an agent would. Returns the saved map.
export async function explore(store, mapId, result = { summary: 'Offline first.', body: 'Findings.' }, agent = 'test') {
  const job = await store.claim(agent, mapId);
  await store.complete(mapId, job.jobId, job.claimKey, result);
  return store.get(mapId);
}
