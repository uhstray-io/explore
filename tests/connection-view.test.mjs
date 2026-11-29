import test from 'node:test';
import assert from 'node:assert/strict';
import { createConnectionView, connectWhenReachable, launchFragment } from '../skills/explore/assets/connection-view.js';
import { launchCode, reconnectMessage } from '../skills/explore/assets/api.js';

// A minimal element: text, attributes, a class list and `hidden`.
function element() {
  const classes = new Set(), attributes = {};
  return { textContent: '', title: '', hidden: true, attributes, classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: name => classes.has(name) }, setAttribute: (name, value) => { attributes[name] = value; } };
}
function page({ stale = '', map = null } = {}) {
  const elements = { '#bridge-status': element(), '#bridge-status span': element(), '#queued-bar': element(), '#connection-banner': element(), '#running-work': element() };
  const client = { stale, session: { skillPath: '/s/explore/SKILL.md', workspacePath: '/w' } };
  const state = { map, bridge: { listening: false }, historyStep: null }, cuts = [];
  const show = createConnectionView({ $: selector => elements[selector], client, state, listening: () => false, onCut: cut => cuts.push(cut), port: () => '4317' });
  return { elements, client, state, show, cuts };
}
const queued = { jobs: [{ status: 'queued' }] };

test('any #k= fragment leaves the address bar; only a well-formed one gives a code (SEC-9)', () => {
  const code = 'a'.repeat(64);
  assert.deepEqual(launchFragment(`#k=${code}`, launchCode), { code, strip: true });
  assert.deepEqual(launchFragment('#k=abc', launchCode), { code: '', strip: true });
  assert.deepEqual(launchFragment('#map-1', launchCode), { code: '', strip: false });
});

test('a stopped server shows the restart banner once as an alert, hides the queued hint, and clears on reconnection (UX-7)', () => {
  const { elements, state, show, cuts } = page({ map: queued });
  show(false);
  assert.equal(elements['#queued-bar'].hidden, false, 'queued work shows its status line while connected');
  assert.equal(elements['#connection-banner'].hidden, true);
  show(true);
  const banner = elements['#connection-banner'];
  assert.equal(banner.hidden, false); assert.equal(banner.attributes.role, 'alert');
  assert.match(banner.textContent, /^Explore’s local server stopped\..*node "\/s\/explore\/scripts\/server\.mjs" --workspace "\/w" --port 4317/);
  assert.equal(elements['#queued-bar'].hidden, true, 'nothing claims work is queued');
  assert.equal(elements['#bridge-status span'].textContent, 'Server disconnected');
  assert.equal(state.offline, true); assert.equal(state.cut, true);
  show(false);
  assert.equal(banner.hidden, true); assert.equal(state.cut, false);
  show(true);
  assert.equal(banner.attributes.role, 'status', 'later episodes are polite');
  assert.deepEqual(cuts, [true, false, true], 'the saved label is redrawn only when the cut changes');
});

test('queued work shows a status line in the canvas toolbar only while no agent listens, live and connected (UX-24)', async () => {
  const listening = { value: false }, elements = { '#bridge-status': element(), '#bridge-status span': element(), '#queued-bar': element(), '#connection-banner': element(), '#running-work': element() };
  const state = { map: queued, bridge: { listening: false }, historyStep: null };
  const show = createConnectionView({ $: selector => elements[selector], client: { stale: '' }, state, listening: () => listening.value });
  show(); assert.equal(elements['#queued-bar'].hidden, false);
  listening.value = true; show(); assert.equal(elements['#queued-bar'].hidden, true, 'an agent listens');
  listening.value = false; state.historyStep = 2; show(); assert.equal(elements['#queued-bar'].hidden, true, 'in history');
  state.historyStep = null; state.map = { jobs: [{ status: 'running' }] }; show(); assert.equal(elements['#queued-bar'].hidden, true, 'nothing queued');
  const { readFile } = await import('node:fs/promises');
  const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  const canvas = page.slice(page.indexOf('<div id="canvas"'), page.indexOf('<div id="outline"'));
  assert.doesNotMatch(canvas, /queued|canvas-hint/, 'nothing about the queue overlays the canvas');
  assert.match(page, /<div id="queued-bar" class="queued-bar" role="status" hidden>.*<button type="button" id="queued-connect" class="secondary">Connect your agent<\/button><\/div>/);
  // #234: it sits in the canvas toolbar, after the legend, so it takes no height from the canvas.
  assert.match(page, /<div class="canvas-toolbar"><div class="canvas-key"><div class="legend">.*?<\/div><div id="canvas-instruction"[^>]*>[^<]*<\/div><\/div><div id="queued-bar"/); // In one bar with the keys (#156).
  const app = await readFile(new URL('../skills/explore/assets/app.js', import.meta.url), 'utf8');
  assert.match(app, /\$\('#queued-connect'\)\.addEventListener\('click', showAgent\)/, 'it opens the same dialog as the agent button');
});

test('a tab that cannot use the server shows why, whatever the network says', () => {
  const { elements, show } = page({ stale: reconnectMessage });
  show(false);
  assert.equal(elements['#connection-banner'].textContent, reconnectMessage);
  assert.equal(elements['#bridge-status span'].textContent, 'Not connected');
  assert.equal(elements['#bridge-status'].title, reconnectMessage);
});

test('connecting retries while the server cannot be reached, and reports other failures once', async () => {
  const shown = [], toasts = [], waits = [];
  let attempts = 0;
  const offline = Object.assign(new Error('offline'), { offline: true });
  const ready = [];
  await connectWhenReachable({ connect: async () => { attempts++; if (attempts < 3) throw offline; return { workspace: 'w' }; }, ready: async session => ready.push(session), show: value => shown.push(value), toast: message => toasts.push(message), client: { stale: '' }, delay: () => 2500, wait: (run, ms) => waits.push([run, ms]) });
  assert.deepEqual(shown, [true]); assert.equal(waits[0][1], 2500);
  await waits[0][0](); await waits[1][0]();
  assert.deepEqual(ready, [{ workspace: 'w' }]); assert.deepEqual(toasts, []);
  await connectWhenReachable({ connect: async () => { throw new Error('Bad reply'); }, ready: async () => {}, show: () => {}, toast: message => toasts.push(message), client: { stale: '' }, delay: () => 0, wait: () => assert.fail('no retry') });
  assert.deepEqual(toasts, ['Cannot connect to the workspace: Bad reply']);
  await connectWhenReachable({ connect: async () => { throw new Error(reconnectMessage); }, ready: async () => {}, show: () => {}, toast: message => toasts.push(message), client: { stale: reconnectMessage }, delay: () => 0, wait: () => assert.fail('no retry') });
  assert.equal(toasts.length, 1, 'the banner already says why');
});
