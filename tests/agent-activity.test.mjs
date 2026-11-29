import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createConnectionView, runningWork, runningWorkLabel } from '../skills/explore/assets/connection-view.js';
import { agentStatusText } from '../skills/explore/assets/agent-dialog.js';
import { createListeners } from '../skills/explore/scripts/listeners.mjs';

// #165: the top bar says what the agent is researching and shows that idea when chosen; Agent settings says who is
// listening, how much of the listening window is left, and the server's address and version. Illustrative maps only.
const map = (jobs, nodes = [{ id: 'node-a', title: 'Offline sync' }, { id: 'node-b', title: 'Photos' }]) => ({ id: 'map-1', nodes, jobs });

test('the running work is the running job\'s idea, with how many more wait queued here', () => {
  assert.equal(runningWork(map([{ status: 'queued', nodeId: 'node-a' }])), null);
  assert.equal(runningWork(null), null);
  assert.equal(runningWork(map([{ status: 'running', nodeId: null }])), null, 'a map-level job names no idea');
  const work = runningWork(map([{ status: 'running', nodeId: 'node-b' }, { status: 'queued', nodeId: 'node-a' }, { status: 'queued', nodeId: 'node-a', unsupported: true }]));
  assert.deepEqual(work, { nodeId: 'node-b', title: 'Photos', queued: 1 });
  assert.equal(runningWorkLabel(work), 'Researching: Photos · 1 queued');
  assert.equal(runningWorkLabel({ ...work, queued: 0 }), 'Researching: Photos');
});

test('the top bar shows the running work as a control that shows its idea, and hides it offline or in history', () => {
  const element = () => ({ textContent: '', title: '', hidden: true, dataset: {}, classList: { toggle() {} }, setAttribute() {} });
  const elements = { '#bridge-status': element(), '#bridge-status span': element(), '#queued-bar': element(), '#connection-banner': element(), '#running-work': element() };
  const state = { map: map([{ status: 'running', nodeId: 'node-a' }]), bridge: {}, historyStep: null };
  const show = createConnectionView({ $: selector => elements[selector], client: { stale: '', session: {} }, state, listening: () => true });
  const pill = elements['#running-work'];
  show(); assert.equal(pill.hidden, false); assert.equal(pill.textContent, 'Researching: Offline sync'); assert.equal(pill.dataset.focusNode, 'node-a');
  show(true); assert.equal(pill.hidden, true, 'nothing claims work runs while the server is unreachable');
  state.historyStep = 0; show(); assert.equal(pill.hidden, true);
});

test('Agent settings names each listener for this map and its minutes left, and the server', () => {
  const bridge = { scopes: [{ mapId: 'map-1', worker: 'claude', listening: true, minutesLeft: 8 }, { mapId: null, worker: 'codex', listening: true, minutesLeft: 1 }, { mapId: 'map-2', worker: 'other', listening: true, minutesLeft: 30 }] };
  assert.equal(agentStatusText({ bridge, mapId: 'map-1', address: 'http://127.0.0.1:4317', version: '0.3.0' }),
    'claude is listening, about 8 minutes left in its listening window. codex is listening for every map, about 1 minute left in its listening window. Server: http://127.0.0.1:4317 · Explore 0.3.0.');
  assert.equal(agentStatusText({ bridge: {}, mapId: 'map-1', address: 'http://127.0.0.1:4317' }), 'No agent is listening for this map now. Server: http://127.0.0.1:4317.');
});

test('the server counts each listener\'s minutes left from its last activity', () => {
  const listeners = createListeners(), start = Date.parse('2026-11-29T10:00:00Z');
  listeners.seen('map-1', 'claude', 10, start);
  assert.deepEqual(listeners.status(start + 30000).scopes, [{ mapId: 'map-1', worker: 'claude', listening: true }], 'without the window, none is given');
  assert.equal(listeners.status(start + 30000, 10).scopes[0].minutesLeft, 10);
  listeners.seen('map-1', 'claude', 10, start + 4.5 * 60000);
  assert.equal(listeners.status(start + 4.5 * 60000, 10).scopes[0].minutesLeft, 6, 'a poll is not activity');
  listeners.noteActivity('map-1', start + 4.5 * 60000);
  assert.equal(listeners.status(start + 4.5 * 60000, 10).scopes[0].minutesLeft, 10, 'a saved change restarts it');
});

test('the page has the running-work control and the status line in Agent settings', async () => {
  const html = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" id="running-work" class="secondary running-work" hidden><\/button><button id="bridge-status"/);
  assert.match(html, /<summary>Agent settings<\/summary><p id="agent-status" class="form-note"><\/p>/);
});
