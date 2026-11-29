import path from 'node:path';
import { mapFolderPattern, readMapFile, maxMapBytes } from './map-validation.mjs';
import { packageVersion } from './package-version.mjs';
import { runtimePath, runtimeFolder, legacyRuntimeFolder, inspectLock, lockIsFree, sameWorkspace, posix, openToOthers, writableByOthers } from './server-lock.mjs';
import { git } from './git.mjs';
import { toSupportReport, countUnreadableMaps, unreadableMaps, writeSupportReport, leftOut, maxReportBytes } from './support-report.mjs';
import { fileURLToPath } from 'node:url';
import { servedAssets } from './asset-graph.mjs';
import { open, readdir, readFile, stat, access } from 'node:fs/promises';

const skillDirectory = fileURLToPath(new URL('../', import.meta.url));

// Never send the local bearer token to an address supplied by an unchecked file. On POSIX that includes a file
// another user owns or could have rewritten (SEC-10): it could point the CLI at their own loopback server.
// `uid` is the account that must own the file; tests pass another one to stand in for a different user.
export async function readConnection(workspace, { uid = posix ? process.getuid() : undefined } = {}) {
  let value, info;
  try {
    const handle = await open(path.join(runtimePath(workspace), 'connection.json'), 'r');
    try { info = await handle.stat(); value = JSON.parse(await handle.readFile('utf8')); }
    finally { await handle.close(); }
  } catch (error) {
    const problem = new Error(error.code === 'ENOENT' ? 'No connection for this workspace. Run doctor, then start server.mjs with this --workspace.' : 'Cannot read this workspace connection file. Run doctor for recovery guidance.');
    problem.code = error.code === 'ENOENT' ? 'missing' : 'invalid';
    throw problem;
  }
  if (posix && (info.uid !== uid || info.mode & writableByOthers)) {
    throw Object.assign(new Error('Another user owns or can change this workspace connection file, so it cannot be trusted. Restart the workspace server to recreate it; connection credentials were not sent.'), { code: 'invalid' });
  }
  let address;
  try { address = new URL(value.address); } catch { /* The safe validation error below replaces raw input. */ }
  if (!address || address.protocol !== 'http:' || address.hostname !== '127.0.0.1' || !address.port || address.username || address.password || address.search || address.hash || address.pathname !== '/' || typeof value.token !== 'string' || !/^[a-f0-9]{64}$/.test(value.token) || typeof value.workspace !== 'string' || !path.isAbsolute(value.workspace)) {
    throw Object.assign(new Error('Invalid local connection settings. Run doctor; connection credentials were not sent.'), { code: 'invalid' });
  }
  if (!sameWorkspace(value.workspace, workspace)) throw Object.assign(new Error('This connection belongs to another workspace location. Start the server from the current workspace; copied runtime files cannot reconnect it.'), { code: 'workspace-mismatch' });
  return { ...value, address: address.origin };
}

// The package files every installed copy needs; the support report lists missing ones by these names only. The browser
// files are the ones this copy's page loads (#224), so a damaged copy is checked against what it would serve.
export const packageFiles = [
  'SKILL.md', 'package.json', 'scripts/server.mjs', 'scripts/asset-graph.mjs', 'scripts/store.mjs', 'scripts/views.mjs', 'scripts/job-types.mjs', 'scripts/contributor.mjs', 'scripts/files.mjs', 'scripts/versions.mjs', 'scripts/options.mjs', 'scripts/map-jobs.mjs', 'scripts/question-actions.mjs', 'scripts/restart.mjs', 'scripts/map-validation.mjs', 'scripts/validate.mjs', 'scripts/package-version.mjs', 'scripts/install.mjs', 'scripts/server-lock.mjs', 'scripts/support-report.mjs', 'scripts/git.mjs', 'scripts/library.mjs', 'scripts/search.mjs', 'scripts/links.mjs', 'scripts/reuse.mjs', 'scripts/listeners.mjs', 'scripts/neighbourhood.mjs', 'scripts/fields.mjs', 'scripts/result-checks.mjs', 'scripts/job-claims.mjs', 'scripts/runner.mjs', 'scripts/transfer.mjs', 'version.json', 'scripts/context.mjs', 'scripts/brief.mjs', 'scripts/cli.mjs', 'scripts/doctor.mjs', 'references/bridge.md', 'references/exploration.md', 'references/format.md', 'references/topics/general.md', 'references/topics/software-versions.md', 'references/topics/products-services.md', 'references/topics/concepts-tradeoffs.md', 'scripts/branch-restore.mjs', 'scripts/viewer.mjs', 'scripts/stats.mjs', 'scripts/done-when.mjs', 'scripts/glossary.mjs', 'scripts/folds.mjs', 'scripts/workspace-files.mjs', 'scripts/directions.mjs', 'scripts/relevance.mjs', 'scripts/completion.mjs', 'scripts/reconsider.mjs', 'scripts/hypotheses.mjs', 'scripts/assumptions.mjs', 'scripts/limitations.mjs', 'scripts/claims.mjs', 'scripts/pinned-answers.mjs', 'scripts/guidance.mjs', 'scripts/challenge.mjs', 'scripts/record-drafts.mjs', 'scripts/handoff.mjs', 'scripts/discussions.mjs', 'scripts/people.mjs', 'scripts/project-brief.mjs', 'scripts/alternatives.mjs', 'scripts/merge.mjs', 'scripts/merge-sources.mjs', 'scripts/merge-flow.mjs', 'scripts/packet-trust.mjs', 'scripts/queued-ledger.mjs', 'scripts/browser-access.mjs', 'scripts/retired-work.mjs', 'scripts/thoughts.mjs', 'scripts/stop-hook.mjs', 'scripts/problem.mjs', 'scripts/map-blocks.mjs',
  'scripts/result-format.mjs', 'scripts/cli-help.mjs', 'references/job-types.md', 'references/investigation.md', 'references/actions.md', 'references/reading.md',
  'scripts/map-rules.mjs', 'scripts/investigation.mjs', 'scripts/core-actions.mjs', 'scripts/view-files.mjs', 'scripts/startup.mjs', 'scripts/settings.mjs',
  ...servedAssets(path.join(skillDirectory, 'assets')).map(file => `assets/${file}`),
  // Read or imported only by scripts: the exported viewer's template and styles, and the runtime folder names.
  'assets/viewer-page.js', 'assets/viewer.css', 'assets/runtime-folders.js',
];
async function missingPackageFiles() {
  const missing = [];
  for (const file of packageFiles) try { await access(path.join(skillDirectory, file)); } catch { missing.push(file); }
  return missing;
}

// How to start the server (AGENT-18): --detach returns once it is ready and leaves it running, so every host starts it
// the same way. `args` are for process tools that take an argument array; `command` is the same line quoted for a
// POSIX shell (Git Bash included) and for PowerShell.
const quotePosix = value => `'${value.replaceAll("'", `'\\''`)}'`;
const quotePowerShell = value => `'${value.replaceAll("'", "''")}'`;
export function startCommand(workspace) {
  const executable = process.execPath, args = [path.join(skillDirectory, 'scripts/server.mjs'), '--workspace', workspace, '--port', '0', '--detach'];
  return { executable, args, command: { posix: [executable, ...args].map(quotePosix).join(' '), powershell: `& ${[executable, ...args].map(quotePowerShell).join(' ')}` } };
}

// Work an agent claimed and has not finished (#167): by which worker, and for how many minutes, so a job whose agent
// went silent is visible. Read from the saved maps and never changed: Stop and Retry stay the user's, in the browser.
async function claimedJobs(workspace, at = Date.now()) {
  const entries = await readdir(path.join(workspace, 'ideas'), { withFileTypes: true }).catch(() => []), out = [];
  for (const entry of entries.filter(item => item.isDirectory() && mapFolderPattern.test(item.name))) {
    const bytes = await readFile(path.join(workspace, 'ideas', entry.name, 'map.json')).catch(() => null);
    const map = bytes && bytes.length <= maxMapBytes ? readMapFile(bytes, entry.name).map : null;
    for (const job of map?.jobs ?? []) if (job.status === 'running') {
      const since = Date.parse(job.startedAt);
      out.push({ mapId: map.id, jobId: job.id, worker: typeof job.worker === 'string' ? job.worker : null, claimedMinutes: Number.isFinite(since) ? Math.max(0, Math.floor((at - since) / 60000)) : null });
    }
  }
  return out;
}

async function inspect({ workspace = process.cwd(), timeout = 2500 } = {}) {
  workspace = path.resolve(workspace);
  const checks = [];
  const add = (name, status, message) => checks.push({ name, status, message });
  const nodeSupported = Number(process.versions.node.split('.')[0]) >= 20;
  add('node', nodeSupported ? 'ok' : 'error', `Node ${process.versions.node}; Node 20+ is required.`);
  let workspaceExists = false;
  try { workspaceExists = (await stat(workspace)).isDirectory(); } catch { /* Report missing/inaccessible without raw errors. */ }
  add('workspace', workspaceExists ? 'ok' : 'error', workspaceExists ? 'Workspace directory is accessible.' : 'Use an existing, accessible workspace directory.');
  const missing = await missingPackageFiles();
  add('package', missing.length ? 'error' : 'ok', missing.length ? `Restore the complete skill package; missing: ${missing.join(', ')}.` : 'Skill scripts, references, and browser assets are accessible.');
  let savedMaps = 0;
  try { savedMaps = (await readdir(path.join(workspace, 'ideas'), { withFileTypes: true })).filter(entry => entry.isDirectory() && mapFolderPattern.test(entry.name)).length; }
  catch (error) { if (error.code !== 'ENOENT') add('maps', 'warning', 'Saved-map directory could not be inspected.'); }
  // Maps that cannot be opened, by ID (J2): each can still be recovered from its saved versions in the app.
  const found = await unreadableMaps(workspace), damagedMaps = Array.isArray(found) && found.length ? found : null;
  if (damagedMaps) add('damaged-maps', 'warning', `These maps cannot be opened: ${damagedMaps.map(map => `${map.id} (${map.problem})`).join(', ')}. In Explore, choose one under Maps to copy an earlier version out as a new map.`);
  const claimed = await claimedJobs(workspace);
  if (claimed.length) add('claimed-jobs', 'info', `Claimed and not finished: ${claimed.map(job => `${job.jobId} on ${job.mapId}, by ${job.worker ?? 'an unnamed worker'}${job.claimedMinutes === null ? '' : ` for ${job.claimedMinutes} minutes`}`).join('; ')}. If its agent has stopped, Stop or Retry it in Explore in the browser; an agent that must stop runs release.`);
  const lock = await inspectLock(workspace);
  const version = await packageVersion();
  const result = { ready: false, state: 'not-started', version: version ?? 'unversioned', workspace, skillDirectory, savedMaps, ...(damagedMaps ? { damagedMaps } : {}), ...(claimed.length ? { claimedJobs: claimed } : {}), lock, checks,
    note: 'Read-only diagnostics. No server was started, files changed, or model/provider connection tested.' };
  let connection;
  try { connection = await readConnection(workspace); }
  catch (error) {
    result.state = error.code === 'missing' ? 'not-started' : error.code;
    // The CLI's own message points to doctor; doctor itself says what it found.
    add('connection', error.code === 'missing' ? 'info' : 'error', error.code === 'missing' ? 'No server is running for this workspace.' : error.message);
    result.nextStep = error.code === 'missing' ? 'Run the start command; it returns once the server is ready and leaves it running.' : 'Use the current workspace path. If its runtime files were copied or became invalid, stop the owning workspace server and resolve those local runtime files before restarting; saved ideas do not need replacement.';
  }
  if (connection) {
    result.address = connection.address; result.serverVersion = connection.version ?? 'unversioned';
    if (result.serverVersion !== result.version) add('version', 'warning', 'The running server is from a different Explore version. Restart it to use the installed one.');
    try {
      const response = await fetch(`${connection.address}/api/maps?archived=include`, { headers: { Authorization: `Bearer ${connection.token}` }, redirect: 'error', signal: AbortSignal.timeout(timeout) });
      if (response.status === 401 || response.status === 403) {
        result.state = 'unauthorized';
        add('connection', 'error', 'The running server rejected the saved connection. Credentials were not printed.');
        result.nextStep = 'Restart the workspace server through its owning session, then rerun doctor.';
      } else if (!response.ok) {
        result.state = 'server-error';
        add('connection', 'error', `The local server returned HTTP ${response.status}.`);
        result.nextStep = 'Inspect the owning server terminal, resolve the reported failure, and rerun doctor.';
      } else {
        const value = await response.json();
        if (!Array.isArray(value.maps) || !value.bridge || typeof value.bridge.listening !== 'boolean') throw new Error('Unexpected server response.');
        result.state = 'ready';
        result.ready = nodeSupported && workspaceExists && !missing.length;
        result.savedMaps = value.maps.length; // Archived maps included, as in the folder count above.
        result.bridge = { listening: value.bridge.listening, ...(Array.isArray(value.bridge.scopes) ? { scopes: value.bridge.scopes } : {}) };
        add('connection', 'ok', 'The authenticated local bridge responds.');
        // Maps whose views the running server could not write, or that it could not check at start-up (SEC-12):
        // only it knows, so only a running server is asked.
        const failed = value.maps.filter(map => map?.viewsFailed === true && typeof map.id === 'string' && mapFolderPattern.test(map.id))
          .map(map => ({ id: map.id, problem: typeof map.viewProblem === 'string' ? map.viewProblem : 'unknown' }));
        if (failed.length) {
          result.viewsFailed = failed;
          add('views-failed', 'warning', `These maps had a problem with their readable views: ${failed.map(map => `${map.id}: ${map.problem}`).join('; ')}. Their views are written again at their next change or server restart.`);
        }
        result.nextStep = value.bridge.listening ? 'Open the address or select a saved map with the maps command.' : 'Open the address, select a saved map if needed, and use next to listen for activated work.';
      }
    } catch {
      result.state = 'unreachable';
      add('connection', 'error', 'The saved local server did not return a valid bridge response.');
      result.nextStep = lockIsFree(lock)
        ? 'The server for this workspace has stopped. Start it with the start command; saved maps are safe.'
        : 'Check the owning server process. If it has stopped, start it with the start command and rerun doctor; do not kill an unrelated process based only on a reused PID.';
    }
  }
  // The start command only when starting is the next step (AGENT-30): never beside a ready server, nor while a process
  // that may be that server still holds the lock.
  if (result.state === 'not-started' || (result.state === 'unreachable' && lockIsFree(lock))) result.start = startCommand(workspace);
  if (lock.state === 'invalid' || (!result.ready && ['process-present', 'unknown'].includes(lock.state))) {
    add('lock', 'warning', 'A local lock needs inspection before another server starts. Doctor does not remove locks or stop processes.');
  }
  if (lock.state === 'stale-reused-pid') {
    add('lock', 'info', 'No Explore server answers for this workspace at the recorded address, so the lock is stale. Starting the server replaces it; doctor does not remove locks or stop processes.');
  }
  // .explore/ holds the bearer token, so warn when Git would not ignore it: `git add -A` would commit it. Only
  // a repository that answers "not ignored" warns (check-ignore exits 1; outside a repository it exits 128).
  if (workspaceExists && await access(runtimePath(workspace)).then(() => true, () => false)) {
    const ignored = await git(['check-ignore', '-q', '--', `${runtimeFolder}/connection.json`], { cwd: workspace });
    if (ignored.outcome === 'exit' && ignored.code === 1) add('git-ignore', 'warning', `Git does not ignore ${runtimeFolder}/connection.json, which holds the local server token, so committing everything would include it. Restarting the server restores ${runtimeFolder}/.gitignore; if Git already tracks files in ${runtimeFolder}/, remove them from the index with git rm -r --cached ${runtimeFolder}.`);
  }
  // The runtime folder holds the token and claim keys, so on POSIX only its owner should reach it. The server
  // tightens it when it starts; Windows ignores these modes (see references/reading.md).
  if (posix) {
    const runtime = await stat(runtimePath(workspace)).catch(() => null);
    if (runtime?.isDirectory() && runtime.mode & openToOthers) add('runtime-access', 'warning', `Other users on this machine can open ${runtimeFolder}/, which holds the local server token. Restarting the server makes it private to you, or run chmod 700 ${runtimeFolder}.`);
  }
  if (!nodeSupported || !workspaceExists || missing.length) result.nextStep = 'Resolve the node, workspace, or package errors above before starting or resuming.';
  return { diagnosis: result, missing, version };
}
export async function diagnose(options) { return (await inspect(options)).diagnosis; }

// Both doctor entry points run through here: the diagnosis, or the support report printed or written to a
// new file. Returns what to print on stdout and stderr.
export async function runDoctor({ workspace = process.cwd(), support = false, out } = {}) {
  workspace = path.resolve(workspace);
  const { diagnosis, missing, version } = await inspect({ workspace });
  if (!support) return { stdout: JSON.stringify(diagnosis, null, 2) };
  const legacy = await access(path.join(workspace, legacyRuntimeFolder)).then(() => true, () => false);
  const text = JSON.stringify(toSupportReport(diagnosis, { version, missing, unreadable: await countUnreadableMaps(workspace), legacy }), null, 2);
  if (Buffer.byteLength(text) > maxReportBytes) throw new Error('The support report grew past 4 KiB.');
  if (!out) return { stdout: text };
  await writeSupportReport(text + '\n', path.resolve(out));
  return { stdout: '', stderr: leftOut };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = name => { const i = args.indexOf(name); if (i < 0) return undefined; if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`${name} requires a value.`); return args[i + 1]; };
  if (args.includes('--help') || args.includes('-h')) console.log('node doctor.mjs [--workspace PATH] [--support [--out FILE]]\nRead-only setup and reconnection diagnostics; needs no server. --support prints a redacted report for a bug report; --out writes it to a new file.');
  else try {
    const { stdout, stderr } = await runDoctor({ workspace: value('--workspace') ?? process.cwd(), support: args.includes('--support'), out: value('--out') });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
