import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, open, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { Store, Problem, atomicJson, publicMap } from './store.mjs';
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
import { ensureRuntime, inspectLock, lockIsFree, privateFileMode } from './server-lock.mjs';
import { briefWithStatus } from './project-brief.mjs';
import { createBrowserAccess, sameSecret, launchCodeMinutes, connectedSeconds } from './browser-access.mjs';
import { previewMerge, applyMerge } from './merge-flow.mjs';
import { isAgentAction, userOnlyMessage } from './job-types.mjs';

const assets = fileURLToPath(new URL('../assets/', import.meta.url));
export const internalMessage = 'Something went wrong in Explore. See the server log.';
// The writes the agent bridge makes with its token (#145): create and import a map, a launch link, stop, deliver or fail
// claimed work, and an action, which must then be one of the agent's own (isAgentAction).
const agentWrites = /^\/api\/(?:maps|import|launch|shutdown|maps\/[a-z0-9-]+\/(?:action|result|fail))$/;
// `onStopped` runs once a shutdown request has closed the server, with the error if closing failed.
export async function startServer({ workspace = process.cwd(), port = 4317, dataDirectory, registry, onStopped = () => {} } = {}) {
  workspace = path.resolve(workspace);
  const runtime = await ensureRuntime(workspace);
  const lockPath = path.join(runtime, 'server.lock');
  let lock;
  try { lock = await open(lockPath, 'wx', privateFileMode); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = await inspectLock(workspace);
    if (existing.state === 'invalid') throw new Error('Invalid server lock. Inspect .explore/server.lock before starting another server.');
    if (!lockIsFree(existing)) throw new Error('A server already owns this workspace. Use the existing URL shown by the CLI status command.');
    await unlink(lockPath).catch(() => {}); // The recorded process is gone, or its PID now belongs to another program.
    lock = await open(lockPath, 'wx', privateFileMode);
  }
  await lock.writeFile(JSON.stringify({ pid: process.pid })); await lock.close();
  const connectionPath = path.join(runtime, 'connection.json');
  const token = randomBytes(32).toString('hex');
  const listeners = createListeners();
  const access = await createBrowserAccess(runtime);
  const store = new Store(dataDirectory || path.join(workspace, 'ideas'), { workspace, ...(registry ? { registry } : {}), onSaved: map => listeners.noteActivity(map.id) });
  const contributor = gitContributor(workspace), version = await packageVersion();
  let address, worker = '', closing = false;
  const bridgeStatus = () => ({ ...listeners.status(), worker });
  try { await store.recover(); } catch (error) { await unlink(lockPath); throw error; }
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
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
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
        if (req.method === 'GET' && url.pathname === '/api/workspace') return send(res, 200, workspaceInfo());
        // A fresh launch link for the agent to give the user (`cli.mjs status`), only while no browser is connected.
        if (req.method === 'POST' && url.pathname === '/api/launch') {
          if (!agent) throw new Problem('Only the agent bridge asks for a launch link.', 403);
          if (access.connected()) throw new Problem(`A browser tab is already using this workspace. Ask the user to use that tab; a new link is available ${connectedSeconds} seconds after it closes.`, 409, 'browser-connected');
          return send(res, 200, { link: launchLink() });
        }
        // `cli.mjs stop` (AGENT-19): a clean shutdown that removes connection.json and the lock, which killing the
        // process skips on Windows. The reply goes out first.
        if (req.method === 'POST' && url.pathname === '/api/shutdown') {
          if (!agent) throw new Problem('Only the agent bridge stops the server.', 403);
          res.once('finish', () => { close().then(onStopped, error => onStopped(error)); });
          return send(res, 200, { stopping: true });
        }
        if (req.method === 'GET' && url.pathname === '/api/maps') {
          // Archived maps leave the default list, except one with work waiting, which is never hidden (I1).
          const archived = url.searchParams.get('archived') || 'exclude';
          if (!['exclude', 'include', 'only'].includes(archived)) throw new Problem('Use archived=exclude, include or only.');
          const maps = listedMaps(await store.list(), archived);
          return send(res, 200, { maps, bridge: bridgeStatus() });
        }
        if (req.method === 'GET' && url.pathname === '/api/search') { const q = url.searchParams; return send(res, 200, await searchMaps(store, { query: q.get('query'), offset: q.get('offset') ?? 0, limit: q.get('limit') ?? undefined, revision: q.get('revision') ?? undefined })); }
        if (req.method === 'GET' && url.pathname === '/api/settings') return send(res, 200, await store.getSettings());
        if (req.method === 'GET' && url.pathname === '/api/contributor') { const actor = await contributor(); return send(res, 200, actor ? { name: actor.name, source: 'git' } : { name: null }); }
        const briefRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/brief$/);
        if (req.method === 'GET' && briefRoute) return send(res, 200, mapBrief(await store.get(briefRoute[1]), url.searchParams.get('node')));
        const previewRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/job-preview$/);
        if (req.method === 'GET' && previewRoute) {
          let selection, options; // options: a type's own choices, such as a handoff's format (F4).
          try { selection = url.searchParams.get('selection') ? JSON.parse(url.searchParams.get('selection')) : undefined; options = url.searchParams.get('options') ? JSON.parse(url.searchParams.get('options')) : undefined; } catch { throw new Problem('The selection or options are not valid JSON.'); }
          return send(res, 200, await store.previewMapJob(previewRoute[1], url.searchParams.get('type'), selection, options));
        }
        const projectBriefRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/project-brief$/); // G2: the brief and how its files stand now; reads only.
        if (req.method === 'GET' && projectBriefRoute) return send(res, 200, await briefWithStatus(store, await store.get(projectBriefRoute[1])));
        // Asking again for help nothing has changed since (Z4): read only, checked when the user asks.
        const reusableRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/reusable$/);
        if (req.method === 'GET' && reusableRoute) { const q = url.searchParams; return send(res, 200, await reusableResult(store, reusableRoute[1], { type: q.get('type'), nodeId: q.get('node'), questionId: q.get('question') })); }
        // Usage across saved maps (J1): read only; a map that cannot be read is listed, not counted.
        if (req.method === 'GET' && url.pathname === '/api/stats') return send(res, 200, featureUse(await store.eachMap({ adopt: false }), { archived: url.searchParams.get('archived') === 'include' ? 'include' : 'exclude' }));
        // Version history: listing and previewing never write anything. A branch preview (E2) shows what
        // restoring one idea and everything below it from that version would change.
        const branchRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/versions\/([A-Za-z0-9-]+)\/branch$/);
        if (req.method === 'GET' && branchRoute) {
          const q = url.searchParams;
          return send(res, 200, await previewBranchRestore(store, branchRoute[1], branchRoute[2], { nodeId: q.get('node'), offset: q.get('offset'), limit: q.get('limit') }));
        }
        const versionsRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/versions(?:\/([A-Za-z0-9-]+))?$/);
        // A map that cannot be opened still lists its versions (J2), so one of them can be copied out.
        if (req.method === 'GET' && versionsRoute && !versionsRoute[2]) { if (!await store.taken(versionsRoute[1])) throw new Problem('Map not found.', 404); return send(res, 200, await store.versions.list(versionsRoute[1])); }
        if (req.method === 'GET' && versionsRoute) {
          const preview = await store.versions.preview(versionsRoute[1], versionsRoute[2]);
          return send(res, 200, { ...preview, map: publicMap(preview.map) });
        }
        // Restart preview (Z2): what restarting a finished branch would delete and flag. It writes nothing.
        const restartRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/restart-preview$/);
        if (req.method === 'GET' && restartRoute) {
          const q = url.searchParams;
          return send(res, 200, await previewRestart(store, restartRoute[1], { nodeId: q.get('node'), questionId: q.get('question'), offset: q.get('offset'), limit: q.get('limit') }));
        }
        // Git status of a map's file (H9): read-only, and available even for a map that cannot be opened.
        const gitRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/git-status$/);
        if (req.method === 'GET' && gitRoute) return send(res, 200, await store.gitStatus(gitRoute[1]));
        const exportRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/export$/);
        if (req.method === 'GET' && exportRoute) return send(res, 200, await exportMap(store, exportRoute[1]));
        const contextRoute = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)\/context$/);
        if (req.method === 'GET' && contextRoute) return send(res, 200, contextExcerpt(await store.get(contextRoute[1]), url.searchParams.get('node'), Object.fromEntries(url.searchParams)));
        const match = url.pathname.match(/^\/api\/maps\/([a-z0-9-]+)(?:\/(action|result|fail|viewer))?$/);
        if (req.method === 'GET' && match && !match[2]) return send(res, 200, store.view(await store.get(match[1])));
        if (req.method === 'GET' && url.pathname === '/api/next') {
          const workerName = (url.searchParams.get('worker') || 'agent').slice(0, 100);
          const mapId = url.searchParams.get('map') || null;
          // Up to five minutes (AGENT-12), so a host whose shell allows long commands spends fewer turns polling.
          const requested = Math.max(0, Number(url.searchParams.get('wait')) || 0), wait = Math.min(maxWaitSeconds, requested);
          const started = Date.now(), deadline = started + wait * 1000;
          // Claiming a job saves the map, which restarts this listener's window like any other saved change.
          // Read on every poll, so a change in the browser applies at the next one. An unreadable settings file
          // falls back to the default rather than failing the poll.
          const windowMinutes = await store.getSettings().then(settings => settings.listenMinutes, () => defaultListenMinutes);
          const listener = listeners.seen(mapId, workerName, windowMinutes);
          do {
            if (res.destroyed || closing) return;
            const packet = await store.claim(workerName, mapId || undefined);
            worker = workerName; listeners.waiting(listener);
            if (packet) return send(res, 200, packet);
            if (Date.now() >= deadline) break;
            await new Promise(resolve => setTimeout(resolve, 500));
          } while (!closing);
          return send(res, 200, { idle: true, message: 'No work is waiting. Poll again without re-reading the map.', listen: listeners.listen(listener, windowMinutes),
            waitedSeconds: Math.round((Date.now() - started) / 1000), ...(requested > wait ? { clamped: true, wait } : {}) });
        }
        if (req.method !== 'POST') throw new Problem('Route not found.', 404);
        // A whole map may be imported; every other request stays small.
        const body = await readJson(req, url.pathname === '/api/import' ? 8 * 1024 * 1024 : 180000);
        if (url.pathname === '/api/maps') return send(res, 201, store.view(await store.create(body)));
        if (url.pathname === '/api/demo') return send(res, 201, store.view(await store.demo()));
        if (url.pathname === '/api/settings') return send(res, 200, await store.updateSettings(body));
        if (url.pathname === '/api/recover-copy') return send(res, 200, await store.recoverCopy(body.mapId, body.version));
        // Merge a map across two Git branches (H4): read-only Git to preview, then one save through the Store.
        const mergeRoute = url.pathname.match(/^\/api\/maps\/(map-[a-z0-9-]+)\/merge\/(preview|apply)$/);
        if (mergeRoute?.[2] === 'preview') return send(res, 200, await previewMerge(store, mergeRoute[1], body));
        if (mergeRoute?.[2] === 'apply') return send(res, 200, await applyMerge(store, mergeRoute[1], body, { actor: await contributor() }));
        if (url.pathname === '/api/import') return send(res, 200, await store.importMap(body.data, { asCopy: body.asCopy === true }));
        if (match?.[2] === 'action') {
          if (agent && !isAgentAction(body)) throw new Problem(userOnlyMessage, 403, 'user-only-action'); // Only the agent's own actions (#357).
          const { map, created } = await store.actionWithCreated(match[1], body, { actor: await contributor() }); return send(res, 200, { ...store.view(map), created }); }
        if (match?.[2] === 'result') {
          if (body.check === true) return send(res, 200, await store.checkResult(match[1], body.jobId, body.claimKey, body.result));
          const { map, warnings, repeat, created } = await store.deliver(match[1], body.jobId, body.claimKey, body.result);
          return send(res, 200, { ...store.view(map), warnings, repeat, created });
        }
        // A read-only viewer file of chosen ideas (I4), built from the saved map.
        if (match?.[2] === 'viewer') return send(res, 200, viewerFile(await store.get(match[1]), body));
        if (match?.[2] === 'fail') return send(res, 200, store.view(await store.fail(match[1], body.jobId, body.claimKey, body.reason)));
        throw new Problem('Route not found.', 404);
      }
      const names = {'/': 'index.html', '/app.js': 'app.js', '/graph.js': 'graph.js', '/history.js': 'history.js', '/workspace-view.js': 'workspace-view.js', '/questions.js': 'questions.js', '/glossary-dialog.js': 'glossary-dialog.js', '/glossary.js': 'glossary.js', '/challenge.js': 'challenge.js', '/review-dialog.js': 'review-dialog.js', '/answer-review.js': 'answer-review.js', '/handoff.js': 'handoff.js', '/handoff-dialog.js': 'handoff-dialog.js', '/record-drafts.js': 'record-drafts.js', '/record-draft-dialog.js': 'record-draft-dialog.js', '/former-requests.js': 'former-requests.js', '/discussions.js': 'discussions.js', '/idea-editors.js': 'idea-editors.js','/project-brief.js': 'project-brief.js', '/project-brief-dialog.js': 'project-brief-dialog.js', '/alternatives.js': 'alternatives.js', '/change-answer.js': 'change-answer.js', '/merge-dialog.js': 'merge-dialog.js', '/runtime-folders.js': 'runtime-folders.js','/dialog-focus.js': 'dialog-focus.js', '/criteria.js': 'criteria.js', '/hypothesis.js': 'hypothesis.js', '/answer-file.js': 'answer-file.js', '/answers-dialog.js': 'answers-dialog.js', '/assumptions.js': 'assumptions.js', '/assumptions-dialog.js': 'assumptions-dialog.js', '/sources.js': 'sources.js', '/stance.js': 'stance.js', '/sources-dialog.js': 'sources-dialog.js', '/brief-dialog.js': 'brief-dialog.js', '/import-dialog.js': 'import-dialog.js', '/done-when.js': 'done-when.js', '/limitations.js': 'limitations.js', '/claims.js': 'claims.js', '/pinned-answers.js': 'pinned-answers.js', '/branch-restore.js': 'branch-restore.js', '/export-formats.js': 'export-formats.js', '/export-dialog.js': 'export-dialog.js', '/viewer-picker.js': 'viewer-picker.js', '/rail.js': 'rail.js', '/recover-dialog.js': 'recover-dialog.js', '/usage-dialog.js': 'usage-dialog.js', '/alerts.js': 'alerts.js', '/api.js': 'api.js', '/preferences.js': 'preferences.js', '/since-visit.js': 'since-visit.js', '/more-filters.js': 'more-filters.js', '/next-question.js': 'next-question.js', '/question-clicks.js': 'question-clicks.js', '/listening.js': 'listening.js', '/queued-elsewhere.js': 'queued-elsewhere.js', '/agent-dialog.js': 'agent-dialog.js', '/style.css': 'style.css', '/constellation.css': 'constellation.css', '/favicon.svg': 'favicon.svg', '/command-palette.js': 'command-palette.js', '/impact.js': 'impact.js', '/minimap.js': 'minimap.js', '/outline.js': 'outline.js', '/folds.js': 'folds.js', '/guidance.js': 'guidance.js', '/connection-view.js': 'connection-view.js', '/jot.js': 'jot.js', '/map-tools.js': 'map-tools.js', '/dialogs.js': 'dialogs.js', '/history-panel.js': 'history-panel.js', '/theme.js': 'theme.js', '/glyphs.js': 'glyphs.js', '/skip-links.js': 'skip-links.js', '/home.js': 'home.js'};
      if (req.method !== 'GET' || !names[url.pathname]) throw new Problem('Page not found.', 404);
      const file = names[url.pathname];
      const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
      res.writeHead(200, { 'Content-Type': `${types[file.split('.').pop()]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      res.end(await readFile(path.join(assets, file)));
    } catch (error) { sendError(res, error); }
  });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    address = `http://127.0.0.1:${server.address().port}`;
    await atomicJson(connectionPath, { address, token, pid: process.pid, workspace, dataDirectory: store.directory, version }, { mode: privateFileMode });
  } catch (error) { server.close(); await unlink(lockPath); throw error; }
  // Every caller (a signal, a shutdown request, a test) waits for the same close.
  let closed;
  function close() {
    return closed ??= (async () => {
      closing = true;
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await store.tail;
      await unlink(connectionPath); await unlink(lockPath);
    })();
  }
  // `link` is the first launch link, printed at start; `launch()` makes a new one. `token` is the agent
  // bridge's, the one in connection.json.
  return { address, token, link: launchLink(), launch: launchLink, store, close };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
  if (args.includes('--help')) {
    console.log('node server.mjs [--workspace PATH] [--port 4317] [--detach]\nStarts a local workspace. Keep this process running, or add --detach to start it in the background:\nit prints {"started": true, "address", "pid"} once the server is ready and returns.');
  } else if (args.includes('--detach')) {
    // The background server runs in the workspace, so it holds no handle on the caller's folder; the workspace is
    // passed as an absolute path so it means the same there.
    const workspace = path.resolve(option('--workspace', process.cwd()));
    process.exitCode = await detach(['--workspace', workspace, '--port', option('--port', '4317')], workspace);
  } else {
    // A detached start (--detach) is told over IPC whether this server started; nothing else uses the channel.
    const report = message => { if (process.connected) process.send(message, () => process.disconnect()); };
    try {
      const app = await startServer({ workspace: option('--workspace', process.cwd()), port: Number(option('--port', 4317)),
        onStopped: error => { if (error) console.error(error.message); process.exit(error ? 1 : 0); } });
      console.log(`Explore is ready at ${app.address}\nOpen ${app.link}\nThe link works once, within ${launchCodeMinutes} minutes; cli.mjs status gives a new one.\nSaved maps: ${app.store.directory}\nAgent bridge: waiting for the invoking agent. No model runs automatically.`);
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
