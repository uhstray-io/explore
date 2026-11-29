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
const keys = new Set(['command', 'maxConcurrent']);

// Reads and checks the runner file. Throws an Error whose message says what to fix; nothing is started here.
export async function loadRunner(workspace, file) {
  const runtime = runtimePath(workspace), resolved = path.resolve(file);
  const real = await realpath(resolved).catch(error => { throw new Error(error.code === 'ENOENT' ? `The runner file ${resolved} does not exist.` : `The runner file could not be read: ${error.code ?? error.message}.`); });
  const inside = path.relative(await realpath(runtime), real);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`The runner file must be in this workspace's ${runtimeFolder}/ folder, which Git ignores, so a pulled repository can never choose a command for this machine.`);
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

// `pending()` lists the IDs of maps with work queued in this copy; `listening(mapId)` says whether another agent
// serves that map. A map is started at most once at a time, and at most `maxConcurrent` at once. A run that ends
// with an error, without saving anything or by Stop is not started again for its map until that map is saved again.
export function createRunner({ workspace, config, token, skillPath, pending, listening, tickMs = 15000, log: logPath = path.join(runtimePath(workspace), 'runner.log') }) {
  const running = new Map(), held = new Set();
  let failed = null, closed = false, checking = null, again = false;
  const log = createWriteStream(logPath, { flags: 'a', mode: privateFileMode });
  log.on('error', () => {}); // A log that cannot be written never stops the runner.
  const write = text => { if (!log.writableEnded) log.write(text); };
  const note = text => write(`[${new Date().toISOString()}] ${text.replaceAll(token, '[token]')}\n`);
  function start(mapId) {
    const prompt = runnerPrompt({ skillPath, workspace, mapId });
    const [program, ...args] = config.command.map(part => part.replaceAll('{prompt}', prompt));
    note(`Starting ${program} for map ${mapId}.`);
    const run = { mapId, saves: 0, stopped: false, child: null };
    running.set(mapId, run); failed = null;
    let ended = false;
    const end = (code, detail) => {
      if (ended) return; ended = true;
      running.delete(mapId);
      for (const stream of streams) stream.end();
      note(`Runner for map ${mapId} ${detail}.`);
      if (run.stopped || code !== 0 || !run.saves) held.add(mapId);
      if (!run.stopped && code !== 0) failed = { mapId, exitCode: Number.isInteger(code) ? code : null };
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
  function kill(run) {
    run.stopped = true;
    const { child } = run;
    if (!child?.pid || child.exitCode !== null) return;
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).once('error', () => child.kill());
      else process.kill(-child.pid, 'SIGTERM');
    } catch { child.kill(); }
  }
  // One check at a time; a check asked for meanwhile runs once the current one ends.
  function check() {
    if (closed) return Promise.resolve();
    if (checking) { again = true; return checking; }
    checking = (async () => {
      do {
        again = false;
        let ids = [];
        try { ids = await pending(); } catch { return; }
        for (const mapId of ids) {
          if (closed || running.size >= config.maxConcurrent) break;
          if (running.has(mapId) || held.has(mapId) || listening(mapId)) continue;
          start(mapId);
        }
      } while (again && !closed);
    })().finally(() => { checking = null; });
    return checking;
  }
  const timer = setInterval(check, tickMs); timer.unref?.();
  return {
    check,
    // A saved change: progress for a run on that map, or a new reason to start one.
    noteSaved(mapId) { const run = running.get(mapId); if (run) run.saves++; else { held.delete(mapId); check(); } },
    status: () => ({ enabled: true, working: [...running.keys()], ...(failed ? { failed: { ...failed } } : {}) }),
    // Stop (the user's control): ends every run now. Nothing starts again for those maps until they are saved again.
    stop() { const stopped = [...running.keys()]; for (const run of running.values()) kill(run); failed = null; if (stopped.length) note(`Stopped by the user: ${stopped.join(', ')}.`); return stopped; },
    close() { if (closed) return; for (const run of running.values()) kill(run); closed = true; clearInterval(timer); log.end(); },
  };
}
