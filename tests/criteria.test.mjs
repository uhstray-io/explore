import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../skills/explore/scripts/store.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';
import { contextExcerpt } from '../skills/explore/scripts/context.mjs';
import { optionsHtml } from '../skills/explore/assets/workspace-view.js';
import { reconsideredHtml, adoptedReconsideration, ideaFingerprint } from '../skills/explore/assets/criteria.js';
import { testRoot } from './helpers/temp.mjs';

// Compare with my criteria (C9) was removed by #370. An old map that carries criteria, an adopted reconsideration and
// a queued one still opens: the adopted one is shown read-only, and the queued one is cancelled when the server starts.
// Illustrative fixtures only, never ideas/.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
const options = [{ id: 'crdt', title: 'Merge edits automatically', description: 'Each device merges changes.', fit: 'Several people edit offline.' }, { id: 'lock', title: 'One editor at a time', description: 'A note is locked while edited.', fit: 'One person edits each note.' }];
const comparison = { options, recommendation: { optionId: 'crdt', rationale: 'Field teams edit together.', mainTradeoff: 'More engineering.' } };
const criteria = [{ id: 'crit-1a2b3c4d', label: 'Works with no signal', priority: 'high' }, { id: 'crit-5e6f7a8b', label: 'Cheap to run', priority: 'low' }];
const adoptedId = 'job-0000a001', waitingId = 'job-0000a002';
const result = { assessments: [], recommendation: { optionId: 'lock', rationale: 'Offline matters most to you.', mainTradeoff: 'Less concurrent editing.' }, changed: 'Your high priority on working with no signal favours locking.' };

// An old map: a comparison, criteria, one adopted reconsideration and one still queued.
async function oldMap() {
  const root = testRoot; await mkdir(root, { recursive: true });
  const directory = path.join(await mkdtemp(path.join(root, 'criteria-')), 'ideas');
  const store = new Store(directory);
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const job = await store.claim('agent', map.id);
  await store.complete(map.id, job.jobId, job.claimKey, { summary: 'Two ways to sync.', body: 'Details.', ...comparison });
  const raw = await store.get(map.id), node = raw.nodes[0];
  node.criteria = criteria;
  const input = { criteria, fingerprint: ideaFingerprint(node), options: options.map(({ id, title }) => ({ id, title })), blocked: false };
  const at = new Date().toISOString();
  raw.jobs.push({ id: adoptedId, type: 'reconsider', nodeId: node.id, status: 'completed', createdAt: at, finishedAt: at, input, result, outcome: 'adopted' },
    { id: waitingId, type: 'reconsider', nodeId: node.id, status: 'queued', createdAt: at, input });
  await writeFile(store.file(map.id), JSON.stringify(raw));
  return { directory, map };
}

test('an old map with an adopted reconsideration opens and shows it read-only; a queued one is cancelled on start', async () => {
  const { directory, map } = await oldMap();
  const store = new Store(directory); await store.recover();
  const saved = await store.get(map.id), node = saved.nodes[0];
  const waiting = saved.jobs.find(job => job.id === waitingId);
  assert.equal(waiting.status, 'cancelled'); assert.match(waiting.error, /no longer offers/);
  assert.equal(saved.jobs.find(job => job.id === adoptedId).outcome, 'adopted', 'finished history stays');
  assert.deepEqual(node.criteria, criteria, 'the criteria are kept');
  assert.equal(await store.claim('agent', map.id), null, 'nothing is handed to an agent');

  // The inspector: the adopted one first, read-only, with the original below it.
  const lead = reconsideredHtml(saved, node, { esc });
  assert.match(lead, /Reconsidered with your criteria[\s\S]*Why One editor at a time[\s\S]*Read-only/);
  assert.doesNotMatch(lead, /<button/, 'nothing to press');
  assert.match(optionsHtml(node, esc, () => '', lead), /Originally recommended/);
  // Markdown, read and the brief agree.
  const markdown = await readFile(path.join(path.dirname(store.file(map.id)), 'nodes', `${node.id}.md`), 'utf8');
  assert.match(markdown, /### Your criteria\n\n- High: Works with no signal\n- Low: Cheap to run[\s\S]*### Reconsidered with your criteria/);
  assert.match(JSON.stringify(contextExcerpt(saved, node.id, { section: 'options' })), /Reconsidered with your criteria/);
  assert.match(JSON.stringify(mapBrief(saved)), /Reconsidered with your criteria: One editor at a time\. Original: Merge edits automatically/);

  // The actions are gone.
  for (const type of ['set-criteria', 'reconsider', 'adopt-reconsideration', 'dismiss-reconsideration'])
    await assert.rejects(store.action(map.id, { expectedRevision: saved.revision, nodeId: node.id, type, jobId: adoptedId, criteria: [] }), undefined, type);
});

test('an adopted reconsideration stops leading once the idea changes', async () => {
  const { directory, map } = await oldMap();
  const store = new Store(directory), saved = await store.get(map.id), node = saved.nodes[0];
  assert.ok(adoptedReconsideration(saved, node));
  assert.equal(adoptedReconsideration(saved, { ...node, summary: 'Changed since.' }), null);
  assert.equal(adoptedReconsideration(saved, { ...node, criteria: criteria.slice(1) }), null);
  assert.equal(reconsideredHtml(saved, { ...node, stale: true }, { esc }), '');
});
