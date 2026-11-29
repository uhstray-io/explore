import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { runnerPrompt, createRunner, maxRunsWithoutUser } from '../skills/explore/scripts/runner.mjs';
import { browserToken } from './helpers/browser.mjs';
import { testDirectory } from './helpers/temp.mjs';

// The opt-in runner (#358). Scratch workspaces under .test-output, never ideas/; the agent it starts is
// tests/helpers/fake-agent.mjs, which uses the real CLI. No host's agent is started here.
const fakeAgent = path.resolve('tests/helpers/fake-agent.mjs');
const command = (mode, markers) => [process.execPath, fakeAgent, mode, markers, '{prompt}'];
async function workspaceWithRunner(prefix, mode, extra = {}) {
  const workspace = await testDirectory(prefix), markers = path.join(workspace, 'markers'), file = path.join(workspace, '.explore/runner.json');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ command: command(mode, markers), ...extra }));
  return { workspace, markers, file };
}
const starts = log => (log.match(/\] Starting /g) ?? []).length;
const started = markers =>readdir(markers).then(names => names.filter(name => name.endsWith('.started')).sort(), () => []);
async function until(condition, what, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) { const value = await condition(); if (value) return value; if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`); await new Promise(resolve => setTimeout(resolve, 100)); }
}
const bridge = async (app, token = app.token) => (await (await fetch(`${app.address}/api/maps`, { headers: { Authorization: `Bearer ${token}` } })).json()).bridge;

test('with the runner on, queued work is explored by the agent it starts, with no other agent connected, and runner.log never keeps the token', async () => {
  const { workspace, markers, file } = await workspaceWithRunner('runner-work-', 'work');
  const app = await startServer({ workspace, port: 0, runner: file });
  try {
    const map = await app.store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
    const root = await until(async () => { const saved = await app.store.get(map.id); return saved.nodes[0].summary === 'Explored by the runner.' && saved.nodes[0]; }, 'the runner to deliver');
    assert.equal(root.status, 'explored');
    const { cwd, prompt } = JSON.parse(await readFile(path.join(markers, `${map.id}.started`), 'utf8'));
    assert.equal(path.resolve(cwd), path.resolve(workspace), 'the agent runs in the workspace');
    assert.equal(prompt, runnerPrompt({ skillPath: path.resolve('skills/explore/SKILL.md'), workspace, mapId: map.id }));
    assert.match(prompt, /^Use the Explore skill at .+SKILL\.md with --workspace .+ to work the queued jobs on map map-[a-z0-9]+ with next \(--map map-[a-z0-9]+ --worker explore-runner\) and result, then stop\.$/);
    const status = await until(async () => { const runner = (await bridge(app)).runner; return !runner.working.length && runner; }, 'the run to end');
    assert.deepEqual(status, { enabled: true, working: [] });
    const log = await until(async () => { const text = await readFile(path.join(workspace, '.explore/runner.log'), 'utf8').catch(() => ''); return /exited with code 0/.test(text) && text; }, 'the log');
    assert.equal(log.includes(app.token), false, 'the token never reaches the log'); assert.match(log, /token \[token\] end/); assert.match(log, /stderr \[token\]/);
    assert.equal(log.includes(app.token.slice(0, 20)), false, 'not even split across two writes');
    assert.deepEqual(await started(markers), [`${map.id}.started`], 'one run for one map');
  } finally { await app.close(); }
});

test('the runner never starts while another agent listens for the map, and never more than maxConcurrent at once; Stop is the user\'s', async () => {
  const { workspace, markers, file } = await workspaceWithRunner('runner-limit-', 'sleep', { maxConcurrent: 2 });
  const app = await startServer({ workspace, port: 0, runner: file, runnerTickMs: 200 });
  try {
    // An agent listening on every map (it finds nothing yet) holds the runner back.
    assert.equal((await (await fetch(`${app.address}/api/next?wait=0&worker=host`, { headers: { Authorization: `Bearer ${app.token}` } })).json()).idle, true);
    const maps = [];
    for (const title of ['One', 'Two', 'Three']) maps.push(await app.store.create({ title, idea: `${title} idea.` }));
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.deepEqual(await started(markers), [], 'nothing started while an agent listens');
    assert.deepEqual((await bridge(app)).runner, { enabled: true, working: [] });
    await app.close();
  } catch (error) { await app.close(); throw error; }
  // A new server has no listener: the runner starts, at most two at once.
  const again = await startServer({ workspace, port: 0, runner: file, runnerTickMs: 200 });
  try {
    await until(async () => (await started(markers)).length === 2, 'two runs');
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal((await started(markers)).length, 2, 'never a third while two run');
    assert.equal((await bridge(again)).runner.working.length, 2);
    const refused = await fetch(`${again.address}/api/runner/stop`, { method: 'POST', headers: { Authorization: `Bearer ${again.token}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(refused.status, 403, 'the agent\'s token cannot stop the runner'); assert.equal((await refused.json()).code, 'user-only-action');
    const user = await browserToken(again);
    const stop = await (await fetch(`${again.address}/api/runner/stop`, { method: 'POST', headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(stop.stopped.length, 2);
    // Stop pauses the runner: the third map waits, though a slot is free, until the user changes something.
    await until(async () => !(await bridge(again, user)).runner.working.length, 'the stopped runs to end');
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.deepEqual((await bridge(again, user)).runner, { enabled: true, working: [], paused: 'stopped' });
    assert.equal(starts(await readFile(path.join(workspace, '.explore/runner.log'), 'utf8')), 2, 'nothing starts after Stop');
    // A save by the agent's token does not resume it; one by the user does. The stopped maps still wait for their own change.
    await fetch(`${again.address}/api/maps`, { method: 'POST', headers: { Authorization: `Bearer ${again.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Agent', idea: 'Made by an agent.' }) });
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal((await bridge(again, user)).runner.paused, 'stopped');
    await fetch(`${again.address}/api/maps`, { method: 'POST', headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Four', idea: 'Four idea.' }) });
    await until(async () => (await bridge(again, user)).runner.working.length === 2, 'two runs after the user\'s change');
    const working = (await bridge(again, user)).runner.working;
    assert.equal(working.some(id => stop.stopped.includes(id)), false, 'a stopped map is not started again by itself');
  } finally { await again.close(); }
  assert.match(await readFile(path.join(workspace, '.explore/runner.log'), 'utf8'), /Stopped by the user/);
});

test('a run that only claims and gives the job back is not progress: its map is started once, then held until it changes', async () => {
  const { workspace, file } = await workspaceWithRunner('runner-release-', 'release');
  const app = await startServer({ workspace, port: 0, runner: file, runnerTickMs: 200 });
  try {
    const map = await app.store.create({ title: 'Released', idea: 'An agent that cannot deliver.' });
    const logFile = path.join(workspace, '.explore/runner.log');
    await until(async () => /exited with code 0/.test(await readFile(logFile, 'utf8').catch(() => '')), 'the run to end');
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(starts(await readFile(logFile, 'utf8')), 1, 'no restart loop');
    assert.equal((await app.store.get(map.id)).jobs[0].status, 'queued', 'the job was given back');
    assert.deepEqual((await bridge(app)).runner, { enabled: true, working: [] });
  } finally { await app.close(); }
});

test('the runner pauses after its run limit without a change by the user, and keeps each map\'s failure until that map runs again', async () => {
  const workspace = await testDirectory('runner-limit-unit-');
  await mkdir(path.join(workspace, '.explore'), { recursive: true });
  // map-bad's agent exits 3. Every check also finds a new map, as if each run had made one, whose agent exits 0
  // having finished its job.
  const exit = 'process.exit(process.argv.at(-1).includes("map map-bad ") ? 3 : 0)';
  let made = 0;
  const runner = createRunner({ workspace, token: 'secret', skillPath: 'SKILL.md', config: { command: [process.execPath, '-e', exit, '{prompt}'], maxConcurrent: 1 },
    pending: async () => [{ id: 'map-bad', jobs: ['job-bad'] }, { id: `map-${++made}`, jobs: ['job'] }],
    jobStatus: async () => new Map([['job', 'completed'], ['job-bad', 'queued']]), listening: () => false, tickMs: 60000 });
  const logFile = path.join(workspace, '.explore/runner.log');
  try {
    runner.check();
    await until(async () => runner.status().paused === 'limit' && !runner.status().working.length, 'the run limit', 60000);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(starts(await readFile(logFile, 'utf8')), maxRunsWithoutUser, 'runs stop at the limit');
    assert.deepEqual(runner.status().failed, { mapId: 'map-bad', exitCode: 3 }, 'map-bad\'s failure stays while other maps run');
    runner.userSaved();
    assert.equal(runner.status().paused, undefined, 'the user\'s change resumes it');
    await until(async () => starts(await readFile(logFile, 'utf8')) > maxRunsWithoutUser, 'a run after the user\'s change');
  } finally { await runner.close(); }
});

test('a run that fails shows its exit code and is not started again until its map changes', async () => {
  const { workspace, markers, file } = await workspaceWithRunner('runner-fail-', 'fail');
  const app = await startServer({ workspace, port: 0, runner: file, runnerTickMs: 200 });
  try {
    const map = await app.store.create({ title: 'Fails', idea: 'An agent that exits 3.' });
    const runner = await until(async () => (await bridge(app)).runner.failed && (await bridge(app)).runner, 'the failure');
    assert.deepEqual(runner, { enabled: true, working: [], failed: { mapId: map.id, exitCode: 3 } });
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal((await started(markers)).length, 1, 'no retry loop');
  } finally { await app.close(); }
});

test('a runner command anywhere but this workspace\'s .explore/ is never used: not from ideas/settings.json, not from a committed file', async () => {
  const exec = promisify(execFile);
  const { workspace, markers } = await workspaceWithRunner('runner-ignored-', 'work');
  await mkdir(path.join(workspace, 'ideas'), { recursive: true });
  const settings = path.join(workspace, 'ideas/settings.json');
  await writeFile(settings, JSON.stringify({ runner: { command: command('work', markers) }, command: command('work', markers) }));
  const app = await startServer({ workspace, port: 0, runnerTickMs: 200 });
  try {
    const map = await app.store.create({ title: 'Pulled', idea: 'A collaborator committed a runner.' });
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.deepEqual(await started(markers), [], 'nothing started'); assert.equal((await bridge(app)).runner, undefined);
    assert.equal((await app.store.get(map.id)).jobs[0].status, 'queued');
  } finally { await app.close(); }
  await assert.rejects(startServer({ workspace, port: 0, runner: settings }), /must be in this workspace's \.explore\/ folder/);
  const local = path.join(workspace, '.explore/runner.json');
  await writeFile(local, JSON.stringify({ command: [] })); await assert.rejects(startServer({ workspace, port: 0, runner: local }), /list of 1 to 50 non-empty strings/);
  await writeFile(local, JSON.stringify({ command: ['x'], shell: true })); await assert.rejects(startServer({ workspace, port: 0, runner: local }), /fields Explore does not use: shell/);
  await writeFile(local, JSON.stringify({ command: ['x'], maxConcurrent: 0 })); await assert.rejects(startServer({ workspace, port: 0, runner: local }), /maxConcurrent/);
  // A relative path is in the workspace, wherever the server is started from.
  await writeFile(local, JSON.stringify({ command: [process.execPath, '-e', '0'] }));
  const relative = await startServer({ workspace, port: 0, runner: '.explore/runner.json' }); await relative.close();
  // Force-added to Git, the file would run on every machine that pulls it, so it is refused.
  await writeFile(local, JSON.stringify({ command: command('work', markers) }));
  const git = (...args) => exec('git', args, { cwd: workspace });
  await git('init', '-q'); await git('add', '-f', '.explore/runner.json');
  await assert.rejects(startServer({ workspace, port: 0, runner: local }), /Git tracks the runner file/);
  // Every refusal came before the lock: a server starts normally afterwards.
  const plain = await startServer({ workspace, port: 0 }); await plain.close();
});
