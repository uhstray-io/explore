import test from 'node:test';
import assert from 'node:assert/strict';
import { sinceLastVisit, visitCursor, sinceVisitHtml, sinceVisitPanel } from '../skills/explore/assets/since-visit.js';

// Since you were last here (K2, #50). Illustrative maps only.
const at = minutes => new Date(Date.UTC(2026, 10, 27, 10, minutes)).toISOString();
const node = (id, extra = {}) => ({ id, title: `Idea ${id}`, summary: `About ${id}.`, status: 'explored', questions: [], createdAt: at(0), ...extra });
function fixture() {
  const map = { id: 'map-a', nodes: [node('root')], jobs: [], history: [{ at: at(1), type: 'created', nodeId: 'root' }] };
  const cursor = visitCursor(map, at(2));
  return { map, cursor };
}
// As the Store records them: an applied result is a "result" event; a stale one is "stale-result" and changes nothing.
const deliver = (map, nodeId, minutes, { stale = false, questions = [] } = {}) => {
  const jobId = `job-${nodeId}-${minutes}`;
  map.jobs.push({ id: jobId, nodeId, status: 'completed', stale });
  if (!stale) map.nodes.find(n => n.id === nodeId).questions.push(...questions.map((text, i) => ({ id: `q-${jobId}-${i}`, text, answer: null, jobId })));
  map.history.push({ at: at(minutes), type: stale ? 'stale-result' : 'result', nodeId, detail: jobId });
};

test('with no cursor nothing is shown, and nothing new shows nothing', () => {
  const { map, cursor } = fixture();
  assert.equal(sinceLastVisit(map, null), null);
  assert.equal(sinceLastVisit(map, cursor), null);
  assert.deepEqual(cursor, { at: at(2), events: 1, lastEventAt: at(1) });
});

test('a result delivered while away is a new finding, with its waiting questions', () => {
  const { map, cursor } = fixture();
  map.nodes.push(node('sync', { status: 'awaiting-answer' }));
  deliver(map, 'sync', 5, { questions: ['Who edits?', 'How often?'] });
  deliver(map, 'sync', 6, { stale: true });
  map.nodes[0].questions.push({ id: 'q-old', text: 'Older?', answer: null });
  const summary = sinceLastVisit(map, cursor);
  assert.deepEqual(summary.newFindings, { items: [{ id: 'sync', title: 'Idea sync', summary: 'About sync.' }], total: 1 }, 'listed once; the stale result is not a finding');
  assert.equal(summary.newQuestions, 2); assert.equal(summary.waitingNow, 3);
  assert.equal(summary.since, at(2));
});

test('newly flagged ideas are listed, older ones only counted; stopped work shows while it is still stopped', () => {
  const { map, cursor } = fixture();
  map.nodes.push(node('old', { stale: true, reviewCauses: [{ sourceId: 'root', kind: 'premise-revised', at: at(1) }] }));
  map.nodes.push(node('new', { stale: true, reviewCauses: [{ sourceId: 'root', kind: 'answer-changed', at: at(7) }] }));
  map.nodes.push(node('legacy', { stale: true }));
  map.nodes.push(node('halted', { status: 'interrupted' }), node('retried', { status: 'queued' }));
  map.history.push({ at: at(8), type: 'failed', nodeId: 'halted', detail: 'No sources.' }, { at: at(8), type: 'interrupted', nodeId: 'retried', detail: 'Server restarted.' });
  map.nodes.push(node('fresh', { status: 'suggested', createdAt: at(9) }), node('earlier', { status: 'suggested', createdAt: at(1) }));
  const summary = sinceLastVisit(map, cursor);
  assert.deepEqual(summary.flagged.items.map(n => n.id), ['new']); assert.equal(summary.staleNow, 3, 'legacy stale ideas count in the total');
  assert.deepEqual(summary.stopped.items.map(n => n.id), ['halted'], 'work retried since is not listed');
  assert.equal(summary.newDirections, 1);
});

test('a replaced map file falls back to times, and long lists are capped', () => {
  const { map, cursor } = fixture();
  map.history = [{ at: at(0), type: 'created', nodeId: 'root' }]; // A shorter log from Git.
  for (let i = 0; i < 10; i++) { map.nodes.push(node(`n${i}`)); deliver(map, `n${i}`, 10 + i); }
  const summary = sinceLastVisit(map, cursor);
  assert.equal(summary.newFindings.items.length, 8); assert.equal(summary.newFindings.total, 10);
  const shifted = { ...cursor, lastEventAt: 'something else' };
  assert.equal(sinceLastVisit(map, shifted).newFindings.total, 10);
  assert.match(sinceVisitHtml(sinceLastVisit(map, cursor), { when: 'x' }), /and 2 more/);
});

test('the card offers a button per idea and filter, and a way to dismiss it', () => {
  const { map, cursor } = fixture();
  map.nodes.push(node('sync', { status: 'awaiting-answer', title: 'Sync <fast>' }));
  deliver(map, 'sync', 5, { questions: ['Who?'] });
  map.nodes.push(node('flag', { stale: true, reviewCauses: [{ at: at(6) }] }));
  const html = sinceVisitHtml(sinceLastVisit(map, cursor), { when: '27 Nov, 10:02' });
  assert.match(html, /Since you were last here/); assert.match(html, /27 Nov, 10:02/);
  assert.match(html, /data-focus-node="sync">New finding: Sync &lt;fast&gt;/);
  assert.match(html, /data-since-filter="answer">Show questions/);
  assert.match(html, /data-since-filter="stale">Show flagged/);
  assert.match(html, /data-since-dismiss/);
});

test('flags and directions a collaborator made before this visit, pulled afterwards, still count as new', () => {
  const { map, cursor } = fixture();
  // Pulled later, but made earlier than this browser's visit (minute 2): flagged at 1.5, suggested at 1.5, result at 1.6.
  const earlier = new Date(Date.UTC(2026, 10, 27, 10, 1, 30)).toISOString();
  map.nodes.push(node('flag', { stale: true, reviewCauses: [{ at: earlier }] }), node('dir', { status: 'suggested', createdAt: earlier }));
  map.history.push({ at: new Date(Date.UTC(2026, 10, 27, 10, 1, 30, 1)).toISOString(), type: 'answer-changed', nodeId: 'root' });
  const summary = sinceLastVisit(map, cursor);
  assert.deepEqual(summary.flagged.items.map(n => n.id), ['flag']); assert.equal(summary.newDirections, 1);
});

test('a return to the tab counts only what happened before the return', () => {
  const { map, cursor } = fixture();
  map.nodes.push(node('sync'), node('mine', { status: 'suggested', createdAt: at(12) }));
  deliver(map, 'sync', 5);
  map.history.push({ at: at(12), type: 'suggested', nodeId: 'mine' }); // The user's own change after coming back at minute 10.
  const summary = sinceLastVisit(map, cursor, at(10));
  assert.deepEqual(summary.newFindings.items.map(n => n.id), ['sync']); assert.equal(summary.newDirections, 0);
});

test('an event without a readable time never breaks the summary', () => {
  for (const at of [undefined, 'unknown']) {
    const { map, cursor } = fixture();
    map.nodes.push(node('sync'));
    map.history.push({ type: 'result', nodeId: 'sync', detail: 'job-x', ...(at === undefined ? {} : { at }) });
    assert.doesNotThrow(() => sinceLastVisit(map, cursor));
    assert.deepEqual(sinceLastVisit(map, cursor).newFindings.items.map(n => n.id), ['sync']);
  }
});

// #153: a map removed from the workspace leaves no cursor behind in this browser; other preferences stay.
test('pruning forgets the cursors of maps no longer listed, and survives refused storage', () => {
  const saved = { localStorage: globalThis.localStorage, document: globalThis.document };
  const values = new Map([['explore-seen:map-a', '{}'], ['explore-seen:map-gone', '{}'], ['explore-theme', 'dark']]);
  globalThis.localStorage = { get length() { return values.size; }, key: index => [...values.keys()][index] ?? null, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  globalThis.document = { hidden: false, addEventListener() {}, querySelector: () => ({ addEventListener() {} }) };
  try {
    const panel = sinceVisitPanel({ openFilter() {}, focusAfterDismiss() {} });
    panel.prune(['map-a', 'map-b']);
    assert.deepEqual([...values.keys()], ['explore-seen:map-a', 'explore-theme']);
    globalThis.localStorage = { get length() { throw new Error('refused'); } };
    assert.doesNotThrow(() => panel.prune([]));
  } finally { Object.assign(globalThis, saved); }
});
