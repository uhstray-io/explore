// @ts-nocheck
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Store, publicMap } from './store.mjs';
import { Problem } from './problem.mjs';
import { atomicJson } from './files.mjs';
import { contextExcerpt } from './context.mjs';
import { gitContributor } from './contributor.mjs';
import { mapBrief } from './brief.mjs';
import { exportMap } from './transfer.mjs';
import { reusableResult } from './reuse.mjs';
import { createListeners } from './listeners.mjs';
import { defaultListenMinutes, maxWaitSeconds } from '../assets/listening.js';
import { previewRestart } from './restart.mjs';
import { featureUse } from './stats.mjs';
import { viewerFile } from './viewer.mjs';
import { previewBranchRestore } from './branch-restore.mjs';
import { searchMaps } from './search.mjs';
import { listedMaps } from '../assets/rail.js';
import { packageVersion } from './package-version.mjs';
import { ensureRuntime, acquireLock, releaseLock, privateFileMode } from './server-lock.mjs';
import { briefWithStatus } from './project-brief.mjs';
import { createBrowserAccess, sameSecret, launchCodeMinutes, connectedSeconds } from './browser-access.mjs';
import { previewMerge, applyMerge } from './merge-flow.mjs';
import { servedAssets } from './asset-graph.mjs';
import { isAgentAction, userOnlyMessage } from './job-types.mjs';
import { loadRunner, createRunner, runnerWorker } from './runner.mjs';

const assets = fileURLToPath(new URL('../assets/', import.meta.url));
// Only the files the app loads are served, found once at start from the page and its imports (#224).
const served = new Set(servedAssets(assets));
export const internalMessage = 'Something went wrong in Explore. See the server log.';
// How often a waiting `next` checks again with no save to wake it (#151): a backstop, not the signal.
const fallbackPollMs = 5000;
// The writes the agent bridge makes with its token (#145): create and import a map, a launch link, stop, deliver, fail
// or release claimed work (#167), and an action, which must then be one of the agent's own (isAgentAction).
const agentWrites = /^\/api\/(?:maps|import|launch|shutdown|maps\/[a-z0-9-]+\/(?:action|result|fail|release))$/;
// What each named part of a route path matches: one ID pattern for every map route.
const routeParts = { map: '[a-z0-9-]+', version: '[A-Za-z0-9-]+' };
// [method, path, handle, { status, body }] entries as routes with a pattern that names its parts.
function compileRoutes(entries) {
  return entries.map(([method, template, handle, options = {}]) => {
    const names = [];
    const source = template.split('/').map(part => (part.startsWith(':') ? (names.push(part.slice(1)), `(${routeParts[part.slice(1)]})`) : part)).join('/');
    return { method, pattern: new RegExp(`^${source}$`), names, handle, ...options };
  });
}
// What a handler returns when it sent no reply on purpose (the client went away), so nothing is sent.
const handled = Symbol('handled');
// The route for a request and the parts its path named, or null.
function routeFor(routes, method, pathname) {
  for (const route of routes) {
    const match = route.method === method && pathname.match(route.pattern);
    if (match) return { route, params: Object.fromEntries(route.names.map((name, i) => [name, match[i + 1]])) };
  }
  return null;
}
// `onStopped` runs once a shutdown request has closed the server, with the error if closing failed.
// `direct` (AGENT-14): a short-lived server for one CLI command when none is running. It skips recovery, so it never
// interrupts a job another command or an earlier server claimed: that claim can still deliver.
// `runner` (#358): the path of this machine's runner file in `.explore/`; without it no agent is ever started. A direct
// server never runs one.
export async function startServer({ workspace = process.cwd(), port = 4317, dataDirectory, registry, direct = false, runner: runnerFile, runnerTickMs, onStopped = () => {} } = {}) {
  workspace = path.resolve(workspace);
  const runtime = await ensureRuntime(workspace);
  const runnerConfig = runnerFile && !direct ? await loadRunner(workspace, runnerFile) : null; // Checked before the lock, so a bad file leaves none.
  let runner = null;
  const userRequest = new AsyncLocalStorage();
  // The lock is removed only while it is still this server's (#152): a later server may have replaced it.
  const lockNonce = await acquireLock(workspace), releaseOwnLock = () => releaseLock(workspace, lockNonce);
  const connectionPath = path.join(runtime, 'connection.json');
  const token = randomBytes(32).toString('hex');
  const listeners = createListeners();
  const access = await createBrowserAccess(runtime);
  let address, worker = '', closing = false;
  // `next` waits for a saved change rather than re-checking on a timer (#151). Work is claimable only once it is
  // queued in this copy (#181), which saves through this Store, so a save is the signal. `saves` counts them, so a
  // waiter that checked before a save never sleeps past it. Shutdown wakes every waiter too.
  let saves = 0; const wakers = new Set();
  const wake = () => { saves++; for (const done of [...wakers]) done(); };
  // Resolves at the first save after `seen`, shutdown, the client leaving, or `ms`, and leaves no timer or handler behind.
  const changeAfter = (seen, ms, res) => saves !== seen || closing || res.destroyed ? Promise.resolve() : new Promise(resolve => {
    const done = () => { clearTimeout(timer); wakers.delete(done); res.off('close', done); resolve(); };
    const timer = setTimeout(done, ms); wakers.add(done); res.once('close', done);
  });
  const store = new Store(dataDirectory || path.join(workspace, 'ideas'), { workspace, ...(registry ? { registry } : {}), onSaved: map => {
    listeners.noteActivity(map.id); runner?.noteSaved(map.id); wake();
    if (userRequest.getStore()) runner?.userSaved(); // Only the user's own change resumes a paused runner (#358).
  } });
  const contributor = gitContributor(workspace), version = await packageVersion();
  const listenWindow = () => store.getSettings().then(settings => settings.listenMinutes, () => defaultListenMinutes);
  // Each listener's minutes left (#165). The settings file is read only while an agent is listening, not on every poll.
  const bridgeStatus = async () => {
    const windowMinutes = listeners.status().listening ? await listenWindow() : null;
    return { ...listeners.status(Date.now(), windowMinutes), worker, ...(runner ? { runner: runner.status() } : {}) };
  };
  if (!direct) try { await store.recover(); } catch (error) { await releaseOwnLock(); throw error; }
  // Every answer names the Explore version, so a tab left open across an update knows to reload (UX-6).
  const send = (res, status, data) => {
    if (!res.writableEnded) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Explore-Version': version }); res.end(JSON.stringify(data)); }
  };
  // A refusal (any error with a numeric status, normally a Problem) is sent as it is, with its code and errors. Anything
  // else is a fault in Explore: its stack goes to the server log and the client gets a fixed message, never JS text (CORE-8).
  const sendError = (res, error) => {
    if (Number.isInteger(error?.status)) return send(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}), ...(error.errors ? { errors: error.errors } : {}) });
    console.error(error?.stack ?? error);
    send(res, 500, { error: internalMessage, code: 'internal' });
  };
  const readJson = async (req, limit) => {
    if (!req.headers['content-type']?.startsWith('application/json')) throw new Problem('Use application/json.', 415);
    const chunks = []; let bytes = 0;
    for await (const chunk of req) { bytes += chunk.length; if (bytes > limit) throw new Problem('Request is too large.', 413); chunks.push(chunk); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Problem('Invalid JSON.'); }
    // Every route reads fields from the body, so null, a list or a bare value is refused here, not as a 500 (#149).
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Problem('Request body must be a JSON object.');
    return body;
  };
  // What the page shows about its workspace. Never a token.
  const workspaceInfo = () => ({ version, workspace: path.basename(workspace), workspacePath: workspace, skillPath: fileURLToPath(new URL('../SKILL.md', import.meta.url)), dataDirectory: store.directory });
  const launchLink = () => `${address}/#k=${access.mint()}`;
  // Every API route after the session exchange and the token checks (#172). `:map` is a map ID and `:version` a
  // version ID; each handler resolves what is sent, with `status` or 200, or `handled` when nothing is to be sent.
  const routes = compileRoutes([
    ['GET', '/api/workspace', () => workspaceInfo()],
    // A fresh launch link for the agent to give the user (`cli.mjs status`), only while no browser is connected.
    ['POST', '/api/launch', ({ agent }) => {
      if (!agent) throw new Problem('Only the agent bridge asks for a launch link.', 403);
      if (access.connected()) throw new Problem(`A browser tab is already using this workspace. Ask the user to use that tab; a new link is available ${connectedSeconds} seconds after it closes.`, 409, 'browser-connected');
      return { link: launchLink() };
    }, { body: false }],
    // `cli.mjs stop` (AGENT-19): a clean shutdown that removes connection.json and the lock, which killing the
    // process skips on Windows. The reply goes out first.
    ['POST', '/api/shutdown', ({ agent, res }) => {
      if (!agent) throw new Problem('Only the agent bridge stops the server.', 403);
      res.once('finish', () => { close().then(onStopped, error => onStopped(error)); });
      return { stopping: true };
    }, { body: false }],
    ['GET', '/api/maps', async ({ query }) => {
      // Archived maps leave the default list, except one with work waiting, which is never hidden (I1).
      const archived = query.get('archived') || 'exclude';
      if (!['exclude', 'include', 'only'].includes(archived)) throw new Problem('Use archived=exclude, include or only.');
      return { maps: listedMaps(await store.list(), archived), bridge: await bridgeStatus() };
    }],
    ['GET', '/api/search', ({ query: q }) => searchMaps(store, { query: q.get('query'), offset: q.get('offset') ?? 0, limit: q.get('limit') ?? undefined, revision: q.get('revision') ?? undefined })],
    ['GET', '/api/settings', () => store.getSettings()],
    ['GET', '/api/contributor', async () => { const actor = await contributor(); return actor ? { name: actor.name, source: 'git' } : { name: null }; }],
    ['GET', '/api/maps/:map/brief', async ({ params, query }) => mapBrief(await store.get(params.map), query.get('node'))],
    ['GET', '/api/maps/:map/job-preview', ({ params, query }) => {
      let selection, options; // options: a type's own choices, such as a handoff's format (F4).
      try { selection = query.get('selection') ? JSON.parse(query.get('selection')) : undefined; options = query.get('options') ? JSON.parse(query.get('options')) : undefined; } catch { throw new Problem('The selection or options are not valid JSON.'); }
      return store.previewMapJob(params.map, query.get('type'), selection, options);
    }],
    // G2: the brief and how its files stand now; reads only.
    ['GET', '/api/maps/:map/project-brief', async ({ params }) => briefWithStatus(store, await store.get(params.map))],
    // Asking again for help nothing has changed since (Z4): read only, checked when the user asks.
    ['GET', '/api/maps/:map/reusable', ({ params, query: q }) => reusableResult(store, params.map, { type: q.get('type'), nodeId: q.get('node'), questionId: q.get('question') })],
    // Usage across saved maps (J1): read only; a map that cannot be read is listed, not counted.
    ['GET', '/api/stats', async ({ query }) => featureUse(await store.eachMap({ adopt: false }), { archived: query.get('archived') === 'include' ? 'include' : 'exclude' })],
    // Version history: listing and previewing never write anything. A branch preview (E2) shows what
    // restoring one idea and everything below it from that version would change.
    ['GET', '/api/maps/:map/versions/:version/branch', ({ params, query: q }) => previewBranchRestore(store, params.map, params.version, { nodeId: q.get('node'), offset: q.get('offset'), limit: q.get('limit') })],
    // A map that cannot be opened still lists its versions (J2), so one of them can be copied out.
    ['GET', '/api/maps/:map/versions', async ({ params }) => { if (!await store.taken(params.map)) throw new Problem('Map not found.', 404); return store.versions.list(params.map); }],
    ['GET', '/api/maps/:map/versions/:version', async ({ params }) => { const preview = await store.versions.preview(params.map, params.version); return { ...preview, map: publicMap(preview.map) }; }],
    // Restart preview (Z2): what restarting a finished branch would delete and flag. It writes nothing.
    ['GET', '/api/maps/:map/restart-preview', ({ params, query: q }) => previewRestart(store, params.map, { nodeId: q.get('node'), questionId: q.get('question'), offset: q.get('offset'), limit: q.get('limit') })],
    // Git status of a map's file (H9): read-only, and available even for a map that cannot be opened.
    ['GET', '/api/maps/:map/git-status', ({ params }) => store.gitStatus(params.map)],
    ['GET', '/api/maps/:map/export', ({ params }) => exportMap(store, params.map)],
    ['GET', '/api/maps/:map/context', async ({ params, query }) => contextExcerpt(await store.get(params.map), query.get('node'), Object.fromEntries(query))],
    ['GET', '/api/maps/:map', async ({ params }) => store.view(await store.get(params.map))],
    ['GET', '/api/next', async ({ query, res }) => {
      const workerName = (query.get('worker') || 'agent').slice(0, 100);
      const mapId = query.get('map') || null;
      // Up to five minutes (AGENT-12), so a host whose shell allows long commands spends fewer turns polling.
      const requested = Math.max(0, Number(query.get('wait')) || 0), wait = Math.min(maxWaitSeconds, requested);
      const started = Date.now(), deadline = started + wait * 1000;
      // Claiming a job saves the map, which restarts this listener's window like any other saved change.
      // Read on every poll, so a change in the browser applies at the next one. An unreadable settings file
      // falls back to the default rather than failing the poll.
      const windowMinutes = await listenWindow();
      const listener = listeners.seen(mapId, workerName, windowMinutes);
      const endPoll = listeners.polling(listener);
      try {
        do {
          if (res.destroyed || closing) return handled;
          const seen = saves;
          const packet = await store.claim(workerName, mapId || undefined);
          worker = workerName;
          if (packet) return packet;
          const left = deadline - Date.now();
          if (left <= 0) break;
          // A slow re-check as well, for anything that changes the maps without a save here.
          await changeAfter(seen, Math.min(left, fallbackPollMs), res);
        } while (!closing);
      } finally { endPoll(); }
      return { idle: true, message: 'No work is waiting. Poll again without re-reading the map.', listen: listeners.listen(listener, windowMinutes),
        waitedSeconds: Math.round((Date.now() - started) / 1000), ...(requested > wait ? { clamped: true, wait } : {}) };
    }],
    ['POST', '/api/maps', async ({ body }) => store.view(await store.create(body)), { status: 201 }],
    ['POST', '/api/settings', ({ body }) => store.updateSettings(body)],
    // Stop the runner (#358): the user's control, so the agent's token is refused above like any user-only write.
    ['POST', '/api/runner/stop', () => { if (!runner) throw new Problem('No runner is set up on this machine.', 404); return { stopped: runner.stop() }; }],
    ['POST', '/api/recover-copy', ({ body }) => store.recoverCopy(body.mapId, body.version)],
    // Resolve a Git conflict on a map (H4): read-only Git to preview, then one save through the Store.
    ['POST', '/api/maps/:map/merge/preview', ({ params, body }) => previewMerge(store, params.map, body)],
    ['POST', '/api/maps/:map/merge/apply', async ({ params, body }) => applyMerge(store, params.map, body, { actor: await contributor() })],
    ['POST', '/api/import', ({ body }) => store.importMap(body.data, { asCopy: body.asCopy === true })],
    ['POST', '/api/maps/:map/action', async ({ params, body, agent }) => {
      if (agent && !isAgentAction(body)) throw new Problem(userOnlyMessage, 403, 'user-only-action'); // Only the agent's own actions (#357).
      const { map, created } = await store.actionWithCreated(params.map, body, { actor: await contributor() });
      return { ...store.view(map), created };
    }],
    ['POST', '/api/maps/:map/result', async ({ params, body }) => {
      if (body.check === true) return store.checkResult(params.map, body.jobId, body.claimKey, body.result);
      const { map, warnings, repeat, created } = await store.deliver(params.map, body.jobId, body.claimKey, body.result);
      return { ...store.view(map), warnings, repeat, created };
    }],
    // A read-only viewer file of chosen ideas (I4), built from the saved map.
    ['POST', '/api/maps/:map/viewer', async ({ params, body }) => viewerFile(await store.get(params.map), body)],
    ['POST', '/api/maps/:map/fail', async ({ params, body }) => store.view(await store.fail(params.map, body.jobId, body.claimKey, body.reason))],
    ['POST', '/api/maps/:map/release', async ({ params, body }) => store.view(await store.release(params.map, body.jobId, body.claimKey))],
  ]);
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // No inline style (SEC-15, #192): markup a map value slipped into the page could not draw over it. The app sets
    // positions and sizes through each element's style after insertion, which the policy allows.
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if (req.headers.host !== new URL(address).host) throw new Problem('Unexpected host.', 403);
      if (req.headers.origin && req.headers.origin !== address) throw new Problem('Cross-origin requests are not allowed.', 403);
      if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) throw new Problem('Cross-site requests are not allowed.', 403);
      const url = new URL(req.url, address);
      // SEC-9 (#186): the browser trades the launch link's code for its token; nothing hands a token out unasked.
      if (url.pathname === '/api/session') {
        if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); throw new Problem('Open the link Explore printed, or run status for a new one.', 405); }
        const browserToken = await access.exchange((await readJson(req, 4096))?.code);
        if (!browserToken) throw new Problem('This link was already used or has expired. Run status for a new one.', 401, 'launch-code');
        return send(res, 200, { token: browserToken, ...workspaceInfo() });
      }
      if (url.pathname.startsWith('/api/')) {
        const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
        const agent = sameSecret(bearer, token);
        if (!agent && !access.accepts(bearer)) throw new Problem('Open the workspace again to reconnect.', 401);
        // #145: the agent's token changes only what the agent bridge changes. Every other write is the user's, in the browser.
        if (agent && req.method === 'POST' && !agentWrites.test(url.pathname)) throw new Problem(userOnlyMessage, 403, 'user-only-action');
        // A whole map may be imported; every other request stays small. A POST body is read before its route runs, and
        // one to no route is still read, so a malformed request is refused for its body first, as it always was.
        const readBody = () => readJson(req, url.pathname === '/api/import' ? 8 * 1024 * 1024 : 180000);
        const found = routeFor(routes, req.method, url.pathname);
        if (!found) { if (req.method === 'POST') await readBody(); throw new Problem('Route not found.', 404); }
        const { route, params } = found;
        const body = route.method === 'POST' && route.body !== false ? await readBody() : undefined;
        // A write with the browser's token is the user's: saves it makes are marked so (see onSaved above).
        const reply = await userRequest.run(!agent && req.method === 'POST',() => route.handle({ params, query: url.searchParams, body, agent, res }));
        if (reply !== handled) send(res, route.status ?? 200, reply);
        return;
      }
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (req.method !== 'GET' || !served.has(file)) throw new Problem('Page not found.', 404);
      const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
      res.writeHead(200, { 'Content-Type': `${types[file.split('.').pop()]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      res.end(await readFile(path.join(assets, file)));
    } catch (error) { sendError(res, error); }
  });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    address = `http://127.0.0.1:${server.address().port}`;
    // `direct` tells another CLI command not to borrow this server: it closes when its own command ends (#457).
    await atomicJson(connectionPath, { address, token, pid: process.pid, workspace, dataDirectory: store.directory, version, ...(direct ? { direct: true } : {}) }, { mode: privateFileMode });
  } catch (error) { server.close(); await releaseOwnLock(); throw error; }
  if (runnerConfig) {
    // Another agent listening for a map serves it; the runner's own agent, by its worker name, does not count.
    const listening = mapId => listeners.status().scopes.some(scope => scope.worker !== runnerWorker && (scope.mapId === null || scope.mapId === mapId));
    const pending = async () => {
      const maps = [];
      for (const map of await store.list()) if (map.pending > 0) maps.push({ id: map.id, jobs: store.runnableQueued(await store.get(map.id)).map(job => job.id) });
      return maps;
    };
    const jobStatus = async mapId => new Map((await store.get(mapId)).jobs.map(job => [job.id, job.status]));
    runner = createRunner({ workspace, config: runnerConfig, token, skillPath: workspaceInfo().skillPath, pending, jobStatus, listening, ...(runnerTickMs ? { tickMs: runnerTickMs } : {}) });
    runner.check();
  }
  // Every caller (a signal, a shutdown request, a test) waits for the same close.
  let closed;
  function close() {
    return closed ??= (async () => {
      closing = true; wake();
      await runner?.close(); // The started agents end with the server.
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await store.tail;
      // Each file goes on its own: connection.json already gone still releases the lock.
      await unlink(connectionPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
      await releaseOwnLock();
    })();
  }
  // `link` is the first launch link, printed at start; `launch()` makes a new one. `token` is the agent
  // bridge's, the one in connection.json. `waiting()` counts polls asleep in `changeAfter`, each holding one timer and
  // one close handler, so tests can check that none is left behind.
  return { address, token, link: launchLink(), launch: launchLink, store, close, waiting: () => wakers.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
  if (args.includes('--help')) {
    console.log(
      'node server.mjs [--workspace PATH] [--port 4317] [--runner FILE] [--detach]\n' +
      'Starts a local workspace. Keep this process running, or add --detach to start it in the background:\n' +
      'it prints {"started": true, "address", "pid"} once the server is ready and returns.\n' +
      '--runner FILE (opt-in, this machine only): a JSON file in the workspace\'s .explore/ folder (a relative path is in the workspace),\n' +
      '{ "command": ["<agent program>", "<argument>", "{prompt}"], "maxConcurrent": 1 }. When work is queued here\n' +
      'and no agent is listening for its map, the server starts that command to work it. See README "Runner".'
    );
  } else if (args.includes('--detach')) {
    // The background server runs in the workspace, so it holds no handle on the caller's folder; the workspace and
    // the runner file are passed as absolute paths so they mean the same there.
    const workspace = path.resolve(option('--workspace', process.cwd())), runnerFile = option('--runner');
    process.exitCode = await detach(['--workspace', workspace, '--port', option('--port', '4317'), ...(runnerFile ? ['--runner', path.resolve(workspace, runnerFile)] : [])], workspace);
  } else {
    // A detached start (--detach) is told over IPC whether this server started; nothing else uses the channel.
    const report = message => { if (process.connected) process.send(message, () => process.disconnect()); };
    try {
      const runnerFile = option('--runner');
      const app = await startServer({ workspace: option('--workspace', process.cwd()), port: Number(option('--port', 4317)), ...(runnerFile ? { runner: runnerFile } : {}),
        onStopped: error => { if (error) console.error(error.message); process.exit(error ? 1 : 0); } });
      const bridge = runnerFile ? `Runner: on for this machine; it starts an agent for work queued here when none is listening (log: .explore/runner.log).` : 'Agent bridge: waiting for the invoking agent. No model runs automatically.';
      console.log(`Explore is ready at ${app.address}\nOpen ${app.link}\nThe link works once, within ${launchCodeMinutes} minutes; cli.mjs status gives a new one.\nSaved maps: ${app.store.directory}\n${bridge}`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1); }));
      report({ started: true, address: app.address, pid: process.pid });
    } catch (error) { console.error(error.message); report({ error: error.message }); process.exitCode = 1; }
  }
}

// AGENT-18: one portable start. Runs this script again as a detached process with no window and no inherited output,
// waits until it reports that it is ready (at most 10 seconds), prints one JSON line and returns the exit code.
async function detach(serverArgs, workspace) {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...serverArgs], { cwd: workspace, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  const outcome = await new Promise(resolve => {
    const timer = setTimeout(() => resolve({ error: 'The server did not report that it was ready within 10 seconds. Run doctor to see whether it started.' }), 10000);
    child.once('message', message => { clearTimeout(timer); resolve(message); });
    child.once('exit', code => { clearTimeout(timer); resolve({ error: `The server stopped before it was ready (exit code ${code}). Run server.mjs without --detach to see why.` }); });
    child.once('error', error => { clearTimeout(timer); resolve({ error: error.message }); });
  });
  if (child.connected) child.disconnect();
  child.unref();
  if (!outcome?.started) { console.error(outcome?.error ?? 'The server did not start.'); return 1; }
  console.log(JSON.stringify({ started: true, address: outcome.address, pid: outcome.pid }));
  return 0;
}
