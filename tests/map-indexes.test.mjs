import test from 'node:test';
import assert from 'node:assert/strict';
import { signature, nearbyIdeas } from '../skills/explore/scripts/neighbourhood.mjs';
import { isCompleted, hasFindings, isCompletedIn, hasFindingsIn, jobsByNode } from '../skills/explore/scripts/completion.mjs';
import { mapBrief } from '../skills/explore/scripts/brief.mjs';

// Lookups built once per call instead of scans inside loops (#154). Each must give exactly what the scan gave.
const node = (id, parentId, extra = {}) => ({ id, parentId, title: id, kind: 'research', status: 'suggested', reviewState: 'unreviewed', prompt: `About ${id}.`,
  summary: `About ${id}.`, body: `About ${id}.`, questions: [], sources: [], contentRevision: 1, ...extra });
function fixture() {
  const nodes = [node('root', null)];
  for (let i = 1; i < 40; i++) nodes.push(node(`n${i}`, i < 4 ? 'root' : `n${Math.floor(i / 4)}`));
  const edges = nodes.slice(1).map(n => ({ from: n.parentId, to: n.id, type: 'contains' }));
  edges.push({ from: 'n12', to: 'n30', type: 'depends_on' }, { from: 'n30', to: 'n5', type: 'depends_on' }, { from: 'n7', to: 'n12', type: 'related_to' }, { from: 'n33', to: 'n33', type: 'related_to' });
  const jobs = [];
  nodes.forEach((n, i) => {
    if (i % 3 === 0) jobs.push({ id: `job-${String(i).padStart(8, '0')}`, nodeId: n.id, status: 'completed', result: { summary: n.summary, body: n.body, questions: i % 2 ? ['More?'] : [] } });
    if (i % 5 === 0) jobs.push({ id: `job-${String(i + 100).padStart(8, '0')}`, nodeId: n.id, status: 'completed', stale: true, result: { summary: 'Old.', body: 'Old.' } });
  });
  return { id: 'map-00000001', rootId: 'root', nodes, edges, jobs };
}

test('one pass over the jobs answers completion and findings exactly as scanning every job per idea did', () => {
  const map = fixture(), ownJobs = jobsByNode(map);
  for (const n of map.nodes) {
    assert.equal(isCompletedIn(ownJobs(n), n), isCompleted(map, n), n.id);
    assert.equal(hasFindingsIn(ownJobs(n), n), hasFindings(map, n), n.id);
  }
});

// The ordering as it was worked out before #154, by scanning the map for every idea reached.
function scannedOrder(map, start) {
  const ids = new Set([start.id, map.rootId]);
  let parent = start.parentId;
  while (parent && !ids.has(parent)) { ids.add(parent); parent = map.nodes.find(n => n.id === parent)?.parentId; }
  for (const e of map.edges.filter(e => e.type !== 'contains')) if (ids.has(e.from) || ids.has(e.to)) for (const end of [e.from, e.to]) ids.add(end);
  for (let changed = true; changed;) { changed = false; for (const e of map.edges.filter(e => e.type === 'depends_on')) if (ids.has(e.from) && !ids.has(e.to)) { ids.add(e.to); changed = true; } }
  const distance = new Map([[start.id, 0]]), queue = [start.id];
  const linked = id => [map.nodes.find(n => n.id === id)?.parentId, ...map.nodes.filter(n => n.parentId === id).map(n => n.id),
    ...map.edges.filter(e => e.type !== 'contains' && (e.from === id || e.to === id)).map(e => e.from === id ? e.to : e.from)];
  while (queue.length) { const id = queue.shift(); for (const next of linked(id)) if (next && ids.has(next) && !distance.has(next)) { distance.set(next, distance.get(id) + 1); queue.push(next); } }
  const order = n => n.id === map.rootId ? -1 : distance.get(n.id) ?? Infinity;
  return map.nodes.filter(n => ids.has(n.id) && n.id !== start.id).sort((a, b) => order(a) - order(b)).map(n => n.id);
}

test('nearby ideas come in the order the scan gave, for every idea, with a self-link and a prerequisite chain', () => {
  const map = fixture();
  for (const n of map.nodes) assert.deepEqual(nearbyIdeas(map, n).map(other => other.id), scannedOrder(map, n), n.id);
  assert.ok(nearbyIdeas(map, map.nodes.find(n => n.id === 'n12')).some(n => n.id === 'n5'), 'a prerequisite of a prerequisite is read');
});

test('with a memo each idea is walked once; without one, or with a new one, a change is seen at once', () => {
  const map = fixture(), n12 = map.nodes.find(n => n.id === 'n12'), before = signature(map, n12), memo = new Map();
  assert.equal(signature(map, n12, memo), before);
  map.nodes.find(n => n.id === 'n30').contentRevision++;
  assert.equal(signature(map, n12, memo), before, 'remembered for the rest of the read');
  assert.notEqual(signature(map, n12), before, 'a read without the memo works it out again');
  assert.notEqual(signature(map, n12, new Map()), before, 'so does the next read');
});

test('a brief over its length drops records largest list first and keeps every one that fits', () => {
  const map = fixture();
  for (const n of map.nodes) Object.assign(n, { status: 'explored', reviewState: 'accepted', summary: 'Long finding. '.repeat(200), body: 'Long finding. '.repeat(200),
    questions: [{ id: `q-${n.id}`, text: 'Which one? '.repeat(40), answer: 'This one. '.repeat(80), answeredAt: '2026-11-29T00:00:00Z' }] });
  map.jobs = [];
  map.title = 'Indexes'; map.revision = 1; map.originalIdea = 'An idea.';
  const brief = mapBrief(map);
  const length = JSON.stringify(brief, null, 2).length;
  assert.ok(length <= 24000, `the brief is ${length} characters`);
  const lists = [...brief.sections, brief.glossary.agreed, brief.glossary.proposed];
  assert.ok(lists.some(list => list.omitted), 'something was dropped');
  for (const list of lists) assert.equal(list.items.length + list.omitted, list.total, 'every record is shown or counted as omitted');
  assert.ok(lists.some(list => list.items.length), 'records that fit are kept');
  assert.match(brief.markdown, /more records omitted/);
});
