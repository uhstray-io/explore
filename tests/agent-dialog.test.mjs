import test from 'node:test';
import assert from 'node:assert/strict';
import { agentDialog, restartCommand, offlineNotice, agentPrompt } from '../skills/explore/assets/agent-dialog.js';
import { listenChoices } from '../skills/explore/assets/listening.js';
import { fakeDom } from './helpers/fake-dom.mjs';

// The agent dialog controller: the listening window is saved with the revision it was read at, and a refused save
// shows the value the server holds. Illustrative session only.
const session = { skillPath: '/skill/SKILL.md', workspacePath: '/work' };
function setup({ settings = { listenMinutes: 10, revision: 4 }, api, offline = false, alerts, runner = null } = {}) {
  const dom = fakeDom(), calls = [], toasts = [], state = { settings, offline, runner, stopped: 0 };
  globalThis.location = { port: '4177' };
  const show = agentDialog({
    api: api ?? (async (route, body) => {
      calls.push([route, body]);
      if (!body) { if (!state.settings) throw new Error('down'); return state.settings; }
      if (body.expectedRevision !== state.settings.revision) throw Object.assign(new Error('The setting changed elsewhere.'), { status: 409 });
      state.settings = { ...state.settings, listenMinutes: body.listenMinutes, revision: state.settings.revision + 1 };
      return state.settings;
    }),
    toast: message => toasts.push(message), alerts: alerts ?? { available: () => true, enabled: () => false, setEnabled: async () => {} },
    session: () => session, map: () => ({ id: 'map-1', title: 'Notes' }), offline: () => state.offline,
    runner: () => state.runner, onRunnerStopped: () => { state.stopped++; },
  });
  const select = dom.element('listen-minutes'), status = dom.element('agent-copy-status');
  const pick = async minutes => { select.value = String(minutes); await select.fire('change'); };
  return { dom, calls, toasts, state, show, select, status, pick };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

test('opening reads the setting, offers every window, and saving sends the revision it read and the next save the new one', async () => {
  const io = setup();
  try {
    io.show(); await settled();
    assert.equal(io.dom.element('help-dialog').open, true);
    assert.ok(listenChoices.every(minutes => io.select.innerHTML.includes(`value="${minutes}"`)), 'every window is offered');
    assert.equal(io.select.value, '10'); assert.equal(io.select.disabled, false);
    await io.pick(30);
    assert.deepEqual(io.calls.at(-1), ['/settings', { listenMinutes: 30, expectedRevision: 4 }]);
    assert.match(io.status.textContent, /30 minutes/);
    await io.pick(60);
    assert.deepEqual(io.calls.at(-1), ['/settings', { listenMinutes: 60, expectedRevision: 5 }], 'the revision from the last save');
    assert.deepEqual(io.toasts, []);
  } finally { io.dom.remove(); delete globalThis.location; }
});

test('a refused save (409) says why and shows the value the server now holds', async () => {
  const io = setup();
  try {
    io.show(); await settled();
    io.state.settings = { listenMinutes: 2, revision: 9 }; // Someone else changed it.
    await io.pick(30); await settled();
    assert.deepEqual(io.toasts, ['The setting changed elsewhere.']);
    assert.equal(io.select.value, '2', 'the refreshed value'); assert.equal(io.select.disabled, false);
    await io.pick(60);
    assert.deepEqual(io.calls.at(-1), ['/settings', { listenMinutes: 60, expectedRevision: 9 }], 'the next save carries the refreshed revision');
  } finally { io.dom.remove(); delete globalThis.location; }
});

test('a setting that cannot be read, or that a newer Explore saved, is never changed', async () => {
  const unreadable = setup({ api: async () => { throw new Error('down'); } });
  try {
    unreadable.show(); await settled();
    assert.equal(unreadable.select.disabled, true); assert.notEqual(unreadable.status.textContent, '');
  } finally { unreadable.dom.remove(); }
  const newer = setup({ settings: { listenMinutes: 10, revision: 4, newer: true } });
  try {
    newer.show(); await settled();
    assert.equal(newer.select.disabled, true); assert.notEqual(newer.status.textContent, '');
    assert.deepEqual(newer.calls.filter(call => call[1]), [], 'nothing was saved');
  } finally { newer.dom.remove(); delete globalThis.location; }
});

test('while the server is down the dialog reads no setting and offers the restart prompt instead', async () => {
  const io = setup({ offline: true });
  try {
    io.show(); await settled();
    assert.deepEqual(io.calls, [], 'no request to a server that is down'); assert.equal(io.select.disabled, true);
    assert.match(io.dom.element('agent-prompt').value, /server\.mjs" --workspace "\/work" --port 4177 --detach/);
    assert.notEqual(io.dom.element('help-title').textContent, ''); assert.notEqual(io.status.textContent, '');
    io.state.offline = false; io.show(); await settled();
    assert.match(io.dom.element('agent-prompt').value, /Continue only map map-1/, 'online, the prompt continues the open map');
    assert.equal(io.select.disabled, false);
  } finally { io.dom.remove(); delete globalThis.location; }
});

test('Copy puts the prompt on the clipboard, or selects it when the browser refuses; the alert toggle follows the browser', async () => {
  const written = [], enabled = [];
  const alerts = { available: () => true, enabled: () => enabled.at(-1) ?? false, setEnabled: async value => { enabled.push(value); } };
  const io = setup({ alerts });
  try {
    io.show(); await settled();
    io.dom.element('agent-prompt').value = 'the prompt';
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async text => { written.push(text); } } }, configurable: true });
    await io.dom.element('copy-prompt').fire('click');
    assert.deepEqual(written, ['the prompt']);
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => { throw new Error('denied'); } } }, configurable: true });
    io.dom.element('agent-prompt').select = () => { io.dom.element('agent-prompt').selected = true; };
    await io.dom.element('copy-prompt').fire('click');
    assert.equal(io.dom.element('agent-prompt').selected, true); assert.ok(io.dom.focused.includes('#agent-prompt'));
    const toggle = io.dom.element('notify-toggle'); toggle.checked = true;
    await toggle.fire('change');
    assert.deepEqual(enabled, [true]); assert.equal(toggle.checked, true, 'the toggle shows what the browser allowed');
  } finally { delete globalThis.navigator; io.dom.remove(); delete globalThis.location; }
});

test('the runner row shows only with this machine\'s runner on, and Stop appears while it works and asks the server', async () => {
  const none = setup();
  try { none.show(); await settled(); assert.equal(none.dom.element('runner-row').hidden, true, 'no runner: nothing about one'); }
  finally { none.dom.remove(); delete globalThis.location; }
  const io = setup({ runner: { enabled: true, working: ['map-1'] }, api: async (route, body) => { io.calls.push([route, body]); return route === '/settings' ? { listenMinutes: 10, revision: 4 } : { stopped: ['map-1'] }; } });
  try {
    io.show(); await settled();
    assert.equal(io.dom.element('runner-row').hidden, false); assert.equal(io.dom.element('runner-stop').hidden, false);
    assert.match(io.dom.element('runner-state').textContent, /working/);
    await io.dom.element('runner-stop').fire('click');
    assert.deepEqual(io.calls.at(-1), ['/runner/stop', {}]); assert.equal(io.state.stopped, 1);
    assert.match(io.status.textContent, /Runner stopped/); assert.equal(io.dom.element('runner-stop').hidden, true);
    io.state.runner = { enabled: true, working: [] }; io.show(); await settled();
    assert.equal(io.dom.element('runner-stop').hidden, true, 'idle: nothing to stop'); assert.match(io.dom.element('runner-state').textContent, /no agent is listening/);
    io.state.runner = { enabled: true, working: [], paused: 'stopped' }; io.show(); await settled();
    assert.match(io.dom.element('runner-state').textContent, /paused.+after you next change a map/);
  } finally { io.dom.remove(); delete globalThis.location; }
});

test('the restart command and the prompt use the session\'s paths in its own style, and say what is missing when no session is known', async () => {
  const windows = { skillPath: 'C:\\skills\\explore\\SKILL.md', workspacePath: 'C:\\work' };
  assert.equal(restartCommand(windows, '4177'), 'node "C:\\skills\\explore\\scripts\\server.mjs" --workspace "C:\\work" --port 4177 --detach');
  assert.match(restartCommand(null, ''), /^node "<skill folder>\/scripts\/server\.mjs" --workspace "<your project>" --detach$/, 'placeholders before a session is known');
  assert.match(offlineNotice(session, ''), /stopped\. Your saved work is safe\./);
  assert.match(agentPrompt(session, null), /^Use the Explore skill at \/skill\/SKILL\.md to continue the workspace \/work\./); assert.match(agentPrompt(session, null), /Ask me which saved map to continue/);
  const unavailable = setup({ alerts: { available: () => false, enabled: () => false, setEnabled: async () => {} } });
  try {
    unavailable.show(); await settled();
    assert.equal(unavailable.dom.element('notify-toggle').disabled, true, 'a browser that cannot notify gets a disabled toggle');
  } finally { unavailable.dom.remove(); delete globalThis.location; }
});
