// @ts-nocheck
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { git } from './git.mjs';
import { runtimePath, runtimeFolder, privateFileMode } from './server-lock.mjs';

// The opt-in runner (#358): `server.mjs --runner FILE` starts an agent for work queued in this copy when no agent is
// listening for its map. The command comes only from a file in this workspace's `.explore/`, which Git ignores, and
// never from `ideas/` or anything committed: a pulled repository must never make a machine run a command. The started
// agent uses the CLI with the agent's token like any other agent, so it can do only what an agent may do; the
// server still refuses it every user-only action (#145). It is the only module besides git.mjs, and server.mjs's
// --detach, that starts a process, and only server.mjs imports it.

export const runnerWorker = 'explore-runner'; // The worker name the prompt asks for, so its own polls never hold it back.
const maxParts = 50, maxPart = 4000, maxConcurrentLimit = 8;
// Runs started since the user last saved a map. A runner agent may create maps, and each queues work that can start
// another run; past this many the runner pauses until the user changes something.
export const maxRunsWithoutUser = 20;
const keys = new Set(['command', 'maxConcurrent']);

// Reads and checks the runner file; a relative path is in the workspace. Throws an Error whose message says what to
// fix; nothing is started here.
export async function loadRunner(workspace, file) {
  const runtime = runtimePath(workspace), resolved = path.resolve(workspace, file);
  const real = await realpath(resolved).catch(error => { throw new Error(error.code === 'ENOENT' ? `The runner file ${resolved} does not exist.` : `The runner file could not be read: ${error.code ?? error.message}.`); });
  const inside = path.relative(await realpath(runtime), real);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`The runner file ${resolved} must be in this workspace's ${runtimeFolder}/ folder (${runtime}), which Git ignores, so a pulled repository can never choose a command for this machine.`);
  const tracked = await git(['ls-files', '--error-unmatch', '--', path.basename(real)], { cwd: path.dirname(real) });
  if (tracked.outcome === 'ok') throw new Error(`Git tracks the runner file ${resolved}. A committed command could run on every machine that pulls it: remove it from Git (git rm --cached) and keep it on this machine only.`);
  let config;
  try { config = JSON.parse(await readFile(real, 'utf8')); } catch { throw new Error(`The runner file ${resolved} is not valid JSON.`); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('The runner file must hold a JSON object such as { "command": ["<agent>", "{prompt}"], "maxConcurrent": 1 }.');
  const unknown = Object.keys(config).filter(key => !keys.has(key));
  if (unknown.length) throw new Error(`The runner file has fields Explore does not use: ${unknown.join(', ')}. Use only command and maxConcurrent.`);
  const { command, maxConcurrent = 1 } = config;
  if (!Array.isArray(command) || !command.length || command.length > maxParts || command.some(part => typeof part !== 'string' || !part || part.length > maxPart))
    throw new Error(`The runner's command must be a list of 1 to ${maxParts} non-empty strings: the program, then each argument. {prompt} in an argument is replaced with the task.`);
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > maxConcurrentLimit) throw new Error(`The runner's maxConcurrent must be a whole number from 1 to ${maxConcurrentLimit}.`);
  return { command: [...command], maxConcurrent };
}

// The fixed task the started agent gets: the only thing in it that comes from the map is its ID.
export function runnerPrompt({ skillPath, workspace, mapId }) {
  return `Use the Explore skill at ${skillPath} with --workspace ${workspace} to work the queued jobs on map ${mapId} with next (--map ${mapId} --worker ${runnerWorker}) and result, then stop.`;
}

// Copies a child's output to the log with every occurrence of `secret` replaced. A secret can arrive split across
// chunks, so the last (length - 1) characters wait for the next chunk: they cannot hold a whole secret.
function redactingWriter(write, secret) {
  let rest = '';
  const keep = Math.max(0, secret.length - 1), clean = text => text.replaceAll(secret, '[token]');
  return {
    data(chunk) { rest = clean(rest + chunk); if (rest.length > keep) { write(rest.slice(0, rest.length - keep)); rest = rest.slice(rest.length - keep); } },
    end() { if (rest) write(clean(rest)); rest = ''; },
  };
}

// `pending()` lists the maps with work queued in this copy, as [{ id, jobs }] with the IDs of their runnable queued
// jobs; `jobStatus(mapId)` gives a map's jobs as a Map of ID to status; `listening(mapId)` says whether another agent
// serves that map. A map is started at most once at a time, and at most `maxConcurrent` at once. A run that ends with
// an error, by Stop, or without finishing any job it was started for (a claim given back, a position saved) is not
// started again for its map until that map is saved again. Stop, and `maxRunsWithoutUser` runs, pause the runner
// until the user saves a map (`userSaved`).
export function createRunner({ workspace, config, token, skillPath, pending, jobStatus, listening, tickMs = 15000, killGraceMs = 3000, log: logPath = path.join(runtimePath(workspace), 'runner.log') }) {
  const running = new Map(), held = new Set(), failures = new Map();
  let closed = false, checking = null, again = false, paused = null, runs = 0;
  const log = createWriteStream(logPath, { flags: 'a', mode: privateFileMode });
  log.on('error', () => {}); // A log that cannot be written never stops the runner.
  const write = text => { if (!log.writableEnded) log.write(text); };
  const note = text => write(`[${new Date().toISOString()}] ${text.replaceAll(token, '[token]')}\n`);
  // Progress is a job the run was started for that is now neither queued nor claimed: delivered, failed or gone.
  async function finished(run) {
    try { const now = await jobStatus(run.mapId); return run.jobs.some(id => !['queued', 'running'].includes(now.get(id))); } catch { return false; }
  }
  function start(mapId, jobs) {
    const prompt = runnerPrompt({ skillPath, workspace, mapId });
    const [program, ...args] = config.command.map(part => part.replaceAll('{prompt}', prompt));
    note(`Starting ${program} for map ${mapId}.`);
    const run = { mapId, jobs, stopped: false, child: null };
    run.done = new Promise(resolve => { run.ended = resolve; });
    running.set(mapId, run); failures.delete(mapId);
    if (++runs >= maxRunsWithoutUser && !paused) { paused = 'limit'; note(`Paused after ${runs} runs without a change by the user.`); }
    let ended = false;
    const end = async (code, detail) => {
      if (ended) return; ended = true;
      for (const stream of streams) stream.end();
      note(`Runner for map ${mapId} ${detail}.`);
      if (run.stopped || code !== 0 || !await finished(run)) held.add(mapId);
      if (!run.stopped && code !== 0) failures.set(mapId, { mapId, exitCode: Number.isInteger(code) ? code : null });
      running.delete(mapId);
      run.ended();
      check();
    };
    const streams = [];
    try {
      // An argument list and no shell, so nothing in the prompt is ever read as a command. On POSIX the agent leads its
      // own process group, so Stop ends whatever it started too.
      run.child = spawn(program, args, { cwd: workspace, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) { end(null, `could not start: ${error.code ?? error.message}`); return; }
    for (const stream of [run.child.stdout, run.child.stderr]) { const writer = redactingWriter(write, token); streams.push(writer); stream.setEncoding('utf8'); stream.on('data', chunk => writer.data(chunk)); }
    run.child.once('error', error => end(null, `could not start: ${error.code ?? error.message}`));
    run.child.once('close', (code, signal) => end(code, run.stopped ? 'was stopped' : signal ? `ended by ${signal}` : `exited with code ${code}`));
  }
  // Ends a run and everything it started; resolves once it has ended, or soon after a final SIGKILL. On POSIX an agent
  // that ignores SIGTERM is killed after `killGraceMs`, so it never outlives Stop or the server with the agent's token.
  function kill(run) {
    run.stopped = true;
    const { child } = run;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return run.done;
    let force;
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).once('error', () => child.kill());
      else {
        process.kill(-child.pid, 'SIGTERM');
        force = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, killGraceMs); force.unref?.();
      }
    } catch { child.kill(); }
    const limit = new Promise(resolve => setTimeout(resolve, killGraceMs + 2000).unref?.());
    return Promise.race([run.done, limit]).finally(() => clearTimeout(force));
  }
  // One check at a time; a check asked for meanwhile runs once the current one ends.
  function check() {
    if (closed || paused) return Promise.resolve();
    if (checking) { again = true; return checking; }
    checking = (async () => {
      do {
        again = false;
        let maps = [];
        try { maps = await pending(); } catch { return; }
        for (const { id, jobs } of maps) {
          if (closed || paused || running.size >= config.maxConcurrent) break;
          if (running.has(id) || held.has(id) || listening(id)) continue;
          start(id, jobs);
        }
      } while (again && !closed && !paused);
    })().finally(() => { checking = null; });
    return checking;
  }
  const timer = setInterval(check, tickMs); timer.unref?.();
  const latestFailure = () => [...failures.values()].at(-1);
  return {
    check,
    // A saved change to a map no run is working on: a new reason to start one, and its last failure is out of date.
    // Saves during a run are not progress; only its jobs are (see `finished`).
    noteSaved(mapId) { if (running.has(mapId)) return; held.delete(mapId); failures.delete(mapId); check(); },
    // A change the user saved: the runner resumes after Stop or its run limit.
    userSaved() { runs = 0; if (paused) { paused = null; note('Resumed after a change by the user.'); } check(); },
    status: () => ({ enabled: true, working: [...running.keys()], ...(paused ? { paused } : {}), ...(latestFailure() ? { failed: { ...latestFailure() } } : {}) }),
    // Stop (the user's control): ends every run now and pauses the runner until the user saves a map; the stopped maps
    // wait for their own next change.
    stop() { const stopped = [...running.keys()]; for (const run of running.values()) kill(run); paused = 'stopped'; note(`Stopped by the user${stopped.length ? `: ${stopped.join(', ')}` : ''}.`); return stopped; },
    async close() { if (closed) return; closed = true; clearInterval(timer); await Promise.all([...running.values()].map(kill)); log.end(); },
  };
}
