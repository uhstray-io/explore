import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { listenStatus, listenChoices } from '../skills/explore/assets/listening.js';
import { createListeners } from '../skills/explore/scripts/listeners.mjs';
import { createRegistry } from '../skills/explore/scripts/job-types.mjs';
import { agentPrompt, restartCommand, offlineNotice } from '../skills/explore/assets/agent-dialog.js';
import { testDirectory } from './helpers/temp.mjs';
import { browserToken } from './helpers/browser.mjs';

// How long the agent keeps listening (K1, #49). Illustrative fixtures under .test-output, never ideas/.
const exec = promisify(execFile);
async function fixture(options = {}) {
  const workspace = await testDirectory('listen-');
  const app = await startServer({ workspace, port: 0, ...options });
  const token = await browserToken(app); // It saves settings, which only the browser's token may (#145).
  const call = async (route, body) => {
    const response = await fetch(`${app.address}/api${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  // A map whose first exploration is already done, so a listener on it stays idle.
  const quietMap = async title => {
    const map = await app.store.create({ title, idea: `${title} idea.` });
    const job = await app.store.claim('setup', map.id);
    return app.store.complete(map.id, job.jobId, job.claimKey, { summary: 'Done.', body: 'Explored.' });
  };
  return { app, workspace, call, quietMap };
}

test('the window is 2, 10, 30 or 60 minutes, and keeps listening until a full window passes idle', () => {
  assert.deepEqual(listenChoices, [2, 10, 30, 60]);
  assert.deepEqual(listenStatus({ windowMinutes: 2, lastActivity: 0, now: 119_900 }), { windowMinutes: 2, idleSeconds: 119, keepListening: true });
  assert.deepEqual(listenStatus({ windowMinutes: 2, lastActivity: 0, now: 120_000 }), { windowMinutes: 2, idleSeconds: 120, keepListening: false });
});

test('idle responses report the shared window, and a change in the browser applies at the next poll', async () => {
  const { app, workspace, call, quietMap } = await fixture();
  try {
    const map = await quietMap('Field notebook');
    let idle = (await call(`/next?map=${map.id}&worker=agent`)).body;
    assert.equal(idle.idle, true); assert.deepEqual(idle.listen, { windowMinutes: 2, idleSeconds: 0, keepListening: true });
    assert.equal((await call('/settings')).body.listenMinutes, 2);
    assert.equal((await call('/settings', { expectedRevision: 0, listenMinutes: 7 })).status, 400);
    const saved = await call('/settings', { expectedRevision: 0, listenMinutes: 10 });
    assert.equal(saved.status, 200); assert.equal(saved.body.listenMinutes, 10);
    assert.equal((await call('/settings', { expectedRevision: 0, listenMinutes: 30 })).status, 409, 'a stale revision is refused');
    idle = (await call(`/next?map=${map.id}&worker=agent`)).body;
    assert.equal(idle.listen.windowMinutes, 10);
    // Shared in the repo, never in a map file or the runtime folder.
    assert.equal(JSON.parse(await readFile(path.join(workspace, 'ideas', 'settings.json'), 'utf8')).listenMinutes, 10);
    assert.doesNotMatch(await readFile(app.store.file(map.id), 'utf8'), /listenMinutes/);
    assert.ok(!(await readdir(path.join(workspace, '.explore'))).includes('settings.json'));
  } finally { await app.close(); }
  const restarted = await startServer({ workspace, port: 0 });
  try { assert.equal((await restarted.store.getSettings()).listenMinutes, 10, 'it survives a restart'); }
  finally { await restarted.close(); }
});

test('a saved change on a map resets the idle time of listeners covering it, and only theirs', async t => {
  const { app, call, quietMap } = await fixture();
  try {
    const a = await quietMap('Map A'), b = await quietMap('Map B');
    await call(`/next?map=${a.id}&worker=one`); await call(`/next?map=${b.id}&worker=two`); await call('/next?worker=all');
    const later = Date.now() + 1100; t.mock.method(Date, 'now', () => later);
    const saved = await call(`/maps/${a.id}/action`, { expectedRevision: a.revision, nodeId: a.rootId, type: 'suggest', title: 'Offline maps', body: 'A direction.' });
    assert.equal(saved.status, 200);
    const idle = async query => (await call(`/next?${query}`)).body.listen.idleSeconds;
    assert.equal(await idle(`map=${a.id}&worker=one`), 0, 'the listener on the changed map');
    assert.equal(await idle('worker=all'), 0, 'a listener on every map');
    assert.ok(await idle(`map=${b.id}&worker=two`) >= 1, 'a listener on another map keeps counting');
  } finally { await app.close(); }
});

test('handing out a job resets the listener, packets carry no listening window, and idle output stays compact', async t => {
  const { app, workspace, call } = await fixture();
  try {
    const map = await app.store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
    const packet = (await call(`/next?map=${map.id}&worker=agent`)).body;
    assert.equal(packet.jobType, 'investigate'); assert.equal(packet.listen, undefined);
    const later = Date.now() + 1100; t.mock.method(Date, 'now', () => later);
    const idle = (await call(`/next?map=${map.id}&worker=agent`)).body;
    assert.ok(idle.listen.idleSeconds >= 1, 'counting from when the job was handed out');
    t.mock.restoreAll(); // The CLI runs in another process, so its wait never sees the mock.
    const cli = JSON.parse((await exec(process.execPath, [path.resolve('skills/explore/scripts/cli.mjs'), 'next', '--wait', '0', '--map', map.id, '--worker', 'agent', '--workspace', workspace])).stdout);
    assert.equal(cli.listen.windowMinutes, 2); assert.ok(JSON.stringify(cli).length < 200);
  } finally { await app.close(); }
});

test('a slow poll never restarts the window, and it closes after a full window without activity', () => {
  const listeners = createListeners();
  const a = listeners.seen('map-a', 'one', 2, 0);
  listeners.seen('map-a', 'one', 2, 39_000); listeners.seen('map-a', 'one', 2, 80_000); // A 41-second gap between polls.
  assert.equal(listeners.status(80_000).listening, true);
  assert.equal(listeners.listen(a, 2, 80_000).idleSeconds, 80, 'counted from the start, not from the late poll');
  assert.equal(listeners.listen(listeners.seen('map-a', 'one', 2, 110_000), 2, 120_000).keepListening, false, 'a poll within presence keeps counting until the window closes');
  assert.equal(listeners.status(200_000).listening, false, 'presence ends 40 seconds after the last poll');
  listeners.noteActivity('map-b', 200_000);
  assert.equal(listeners.listen(a, 2, 200_000).idleSeconds, 200, 'activity on another map does not count');
  listeners.noteActivity('map-a', 200_000);
  assert.equal(listeners.listen(listeners.seen('map-a', 'one', 2, 201_000), 2, 201_000).idleSeconds, 1);
});

test('a server with its own registry still reports the window, and importing a map counts as activity', async t => {
  const { app, call, quietMap } = await fixture({ registry: createRegistry({}) });
  try {
    const map = await quietMap('Field notebook');
    assert.deepEqual((await call('/next?worker=all')).body.listen, { windowMinutes: 2, idleSeconds: 0, keepListening: true });
    const later = Date.now() + 1100; t.mock.method(Date, 'now', () => later);
    const exported = (await call(`/maps/${map.id}/export`)).body;
    assert.equal((await call('/import', { data: exported, asCopy: true })).status, 200);
    assert.equal((await call('/next?worker=all')).body.listen.idleSeconds, 0);
  } finally { await app.close(); }
});

test('the agent prompt names the open map, or asks which one', () => {
  const session = { skillPath: 'skills/explore/SKILL.md', workspacePath: '/work' };
  assert.match(agentPrompt(session, { id: 'map-1', title: 'Field notebook' }), /Continue only map map-1 \(Field notebook\)/);
  assert.match(agentPrompt(session, null), /Ask me which saved map to continue/);
  for (const prompt of [agentPrompt(session, { id: 'map-1', title: 'Field notebook' }), agentPrompt(session, null)]) {
    assert.doesNotMatch(prompt, /activated|command bridge/, 'only words the page uses (UX-29)');
    assert.match(prompt, /the branches I chose to explore/); assert.match(prompt, /Explore CLI \(scripts\/cli\.mjs\)/);
  }
});

test('Connect your agent leads with the prompt; its settings stay folded under Agent settings (UX-29)', async () => {
  const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  const dialog = page.slice(page.indexOf('<dialog id="help-dialog"'), page.indexOf('</dialog>', page.indexOf('<dialog id="help-dialog"')));
  const [main, folded] = dialog.split('<details id="agent-settings" class="agent-settings"><summary>Agent settings</summary>');
  assert.ok(folded, 'the settings sit in a closed Agent settings section');
  assert.doesNotMatch(dialog, /<details[^>]* open/);
  for (const id of ['listen-minutes', 'notify-toggle', 'notify-note']) { assert.match(folded, new RegExp(`id="${id}"`)); assert.doesNotMatch(main, new RegExp(`id="${id}"`)); }
  assert.match(main, /id="agent-prompt"[\s\S]*id="copy-prompt"/);
  assert.equal((main.match(/class="form-note"/g) || []).length, 1, 'one note in the main path');
});

// UX-7 (#236): while the server is down nothing claims it runs; the page asks for a restart on its own port.
test('while the server is down, the prompt and the banner ask for a restart on the same port', () => {
  const session = { skillPath: 'C:\\tools\\explore\\SKILL.md', workspacePath: 'C:\\work' };
  assert.equal(restartCommand(session, '4317'), 'node "C:\\tools\\explore\\scripts\\server.mjs" --workspace "C:\\work" --port 4317 --detach');
  assert.equal(restartCommand({ skillPath: '/s/explore/SKILL.md', workspacePath: '/w' }, ''), 'node "/s/explore/scripts/server.mjs" --workspace "/w" --detach');
  assert.match(restartCommand(null, '4317'), /<skill folder>.*<your project>/);
  const prompt = agentPrompt(session, { id: 'map-1', title: 'Field notebook' }, { offline: true, port: '4317' });
  assert.doesNotMatch(prompt, /The local app is running/); assert.match(prompt, /stopped.*--port 4317/);
  assert.match(agentPrompt(session, null), /The local app is running/);
  const notice = offlineNotice(session, '4317');
  assert.match(notice, /^Explore’s local server stopped\. Your saved work is safe\. Ask your agent to restart Explore, or run node .*--port 4317 --detach, then this page reconnects\.$/);
});

test('a new agent session after a closed window starts a fresh window, even under the same worker name', () => {
  const listeners = createListeners();
  const first = listeners.seen(null, 'codex', 2, 0);
  assert.equal(listeners.listen(first, 2, 125_000).keepListening, false, 'the first session is told to finish');
  const next = listeners.seen(null, 'codex', 2, 725_000); // Ten minutes later, nothing saved in between.
  assert.deepEqual(listeners.listen(next, 2, 725_000), { windowMinutes: 2, idleSeconds: 0, keepListening: true });
});

test('listeners silent for hours are forgotten at the next poll, without a status read, unless still polling (#151)', () => {
  const listeners = createListeners(), hours = 3 * 60 * 60 * 1000;
  const old = listeners.seen(null, 'gone', 2, 0);
  const held = listeners.seen(null, 'held', 2, 0); listeners.polling(held);
  listeners.seen(null, 'new', 2, hours); // Only a poll, no status().
  const fresh = listeners.seen(null, 'gone', 2, hours);
  assert.notEqual(fresh, old, 'the old record was dropped, so the same name starts a new one');
  assert.deepEqual(listeners.status(hours).scopes.map(scope => scope.worker).sort(), ['gone', 'held', 'new']);
});

test('a registry cannot replace the built-in listening setting', () => {
  assert.throws(() => createRegistry({ settings: { listenMinutes: { default: 5, validate: value => value } } }), /built in/);
});

test('an agent polling for 25 seconds with 16-second turns is told to finish after one window, and stays listening between polls', () => {
  const listeners = createListeners();
  let start = 0, keepListening = true, replies = 0;
  while (keepListening && replies < 20) {
    const record = listeners.seen(null, 'codex', 2, start);
    const reply = start + 25_000;
    listeners.polling(record)(reply); // The 25-second wait.
    ({ keepListening } = listeners.listen(record, 2, reply));
    replies++;
    assert.equal(listeners.status(reply + 16_000).listening, true, 'the browser still sees the agent between polls');
    start = reply + 16_000; // The agent's turn before it polls again.
  }
  assert.equal(keepListening, false); assert.ok(start - 16_000 >= 120_000 && start - 16_000 <= 120_000 + 25_000 + 16_000, 'told at the first reply after the window closes, at most one poll and one turn late');
});
