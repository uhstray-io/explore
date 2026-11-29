import { cp, access, mkdir, readdir, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { packageVersion, compareVersions } from './package-version.mjs';
import { ensureRuntime, inspectLock, lockIsFree } from './server-lock.mjs';
import { renameWithRetry } from './files.mjs';

const hosts = { codex: '.agents/skills', claude: '.claude/skills', copilot: '.github/skills' };
const thisPackage = fileURLToPath(new URL('../', import.meta.url));
const usage = 'node install.mjs --host codex|claude|copilot --project PATH [--update] [--allow-downgrade] [--stop-hook] [--json]\n'
  + 'node install.mjs --target DIR [--project PATH] [--update] [--allow-downgrade] [--json]\n'
  + 'Copies this complete skill to a project discovery folder. An existing installation is replaced only with\n'
  + '--update, which first keeps the old copy in .explore/skill-backups/. --target names any skills folder (the\n'
  + 'folder that will contain explore/), such as a user-level one; without --project, staging and backups go in\n'
  + 'DIR/../.explore-install/ and no server lock is checked. --json prints the result as JSON.\n'
  + '--stop-hook (Claude Code only, with --host claude) also adds a Stop hook to .claude/settings.json that keeps the\n'
  + 'agent working while Explore has queued jobs. Other hooks are kept.';
// The Stop hook entry (#366). The installed copy's path, from the project Claude Code started in.
const stopHookScript = '.claude/skills/explore/scripts/stop-hook.mjs';
export const stopHookCommand = `node "\${CLAUDE_PROJECT_DIR}/${stopHookScript}"`;
const isStopHook = handler => typeof handler?.command === 'string' && handler.command.includes('skills/explore/scripts/stop-hook.mjs');

// Adds the Stop hook to the project's .claude/settings.json, keeping everything else there, or points an existing one
// at the installed copy; `add` false only updates one already there. `result` is 'added', 'updated', 'unchanged' or
// 'none'. It reads and checks the settings first, so an install can refuse before it copies anything. Returns { result, write },
// where `write` (absent when nothing changes) saves the new settings through a temporary file moved into place, so an
// interrupted write never leaves the user's settings half written.
export async function planStopHook(project, { add = true, rename = renameWithRetry } = {}) {
  const file = path.resolve(project, '.claude', 'settings.json');
  let settings = {};
  try { settings = JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') fail(`${file} could not be read as JSON, so the Stop hook was not added: ${error.message}`, error); }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) fail(`${file} is not a settings object, so the Stop hook was not added.`);
  const hooks = settings.hooks ?? {};
  if (typeof hooks !== 'object' || Array.isArray(hooks) || (hooks.Stop !== undefined && !Array.isArray(hooks.Stop))) fail(`The hooks in ${file} are not in the expected shape, so the Stop hook was not added.`);
  const groups = hooks.Stop ?? [], ours = groups.flatMap(group => (Array.isArray(group?.hooks) ? group.hooks.filter(isStopHook) : []));
  let result;
  if (ours.length) {
    if (ours.every(handler => handler.command === stopHookCommand && handler.type === 'command')) return { result: 'unchanged' };
    for (const handler of ours) Object.assign(handler, { type: 'command', command: stopHookCommand });
    result = 'updated';
  } else {
    if (!add) return { result: 'none' };
    groups.push({ hooks: [{ type: 'command', command: stopHookCommand }] });
    result = 'added';
  }
  settings.hooks = { ...hooks, Stop: groups };
  return { result, write: async () => {
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try { await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n', { flag: 'wx' }); await rename(temporary, file); }
    catch (error) { await rm(temporary, { force: true }).catch(() => {}); throw error; }
  } };
}
const shown = version => version ?? 'unversioned';
const exists = async target => { try { await access(target); return true; } catch { return false; } };
const fail = (message, cause) => { throw new Error(message, cause ? { cause } : undefined); };

// Every file in a folder, by relative path. A link, or anything else that is not a plain file or folder, is never
// followed or read (#147): it is listed with no bytes, so a copy holding one is never up to date.
async function files(dir, prefix = '') {
  const found = new Map();
  for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) for (const [key, bytes] of await files(dir, relative)) found.set(key, bytes);
    else found.set(relative, entry.isFile() ? await readFile(path.join(dir, relative)) : null);
  }
  return found;
}
const sameFiles = (a, b) => a.size === b.size && [...a].every(([file, bytes]) => bytes && b.get(file)?.equals(bytes));
// A path as the file system names it: links and short names resolved for the part that exists, the rest appended.
async function onDisk(target) {
  const missing = [];
  for (let at = target; ; at = path.dirname(at)) {
    try { return path.join(await realpath(at), ...missing); }
    catch (error) { if (error.code !== 'ENOENT' || path.dirname(at) === at) throw error; missing.unshift(path.basename(at)); }
  }
}
// Whether `target` is `from` or inside it. Windows compares without case, as its file system does.
export function isInside(from, target) {
  const fold = value => (process.platform === 'win32' ? value.toLowerCase() : value);
  const relative = path.relative(fold(from), fold(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Returns { action: 'installed' | 'up-to-date' | 'updated', … }, and for Claude Code `stopHook`: what happened to
// the Stop hook. `stopHook` adds it; without it, an update only keeps one already there current.
export async function install({ stopHook = false, ...options }) {
  if (stopHook && options.host !== 'claude') fail('--stop-hook is for Claude Code only (--host claude).');
  // The settings are checked before anything is copied: asked for, a problem there stops the install; not asked for,
  // an unreadable settings file is left alone.
  let plan = null;
  if (options.host === 'claude' && options.project && (stopHook || options.update)) {
    try { plan = await planStopHook(options.project, { add: stopHook }); }
    catch (error) { if (stopHook) fail(`${error.message} Nothing was installed.`, error); }
  }
  const result = await installCopy(options);
  if (plan) {
    try { await plan.write?.(); result.stopHook = plan.result; }
    catch (error) { if (stopHook) fail(`The skill was ${result.action === 'up-to-date' ? 'already up to date' : result.action}, but the Stop hook could not be saved: ${error.message} Run again with --update --stop-hook to add it.`, error); }
  }
  return result;
}
// Installs or updates the package in a skills folder: a host's discovery folder in `project`, or any `target`
// folder (AGENT-32), such as a user-level one. The new copy is always staged first and then moved into place, so a
// host never sees a half-copied skill; an existing copy is moved to skill-backups/ and put back if the final move
// fails. Staging and backups go in the project's .explore/, or beside the target in .explore-install/ when no project
// is given; then no server lock can be checked, and `lockChecked` is false. `rename` is replaceable for tests.
// Returns { action: 'installed' | 'up-to-date' | 'updated', … }.
async function installCopy({ source = thisPackage, project, host, target: folder, update = false, allowDowngrade = false, rename = renameWithRetry }) {
  if (host && folder) fail('Use --host or --target, not both: --host is a shortcut for a project\'s discovery folder.');
  if (folder === undefined ? !hosts[host] || !project : !folder) fail('Provide --host codex|claude|copilot and --project PATH, or --target DIR.');
  const target = folder === undefined ? path.resolve(project, hosts[host], 'explore') : path.resolve(folder, 'explore'), from = path.resolve(source);
  // Compared as the file system names them, so a link, a short name or other letter case cannot hide the source (#147).
  if (isInside(from, target) || isInside(await onDisk(from), await onDisk(target))) fail('The installation destination cannot be inside the source skill.');
  const installed = await exists(target), newVersion = await packageVersion(source), oldVersion = installed ? await packageVersion(target) : null;
  if (installed) {
    if (!update) fail(`An installation already exists at ${target} (version ${shown(oldVersion)}; this package is ${shown(newVersion)}). Run again with --update to replace it; the current copy is backed up first.`);
    if (project && !lockIsFree(await inspectLock(project))) fail('Stop the Explore server for this project first; it may be using the installed copy.');
    if (compareVersions(oldVersion, newVersion) > 0 && !allowDowngrade) fail(`The installed copy (${shown(oldVersion)}) is newer than this package (${shown(newVersion)}). Add --allow-downgrade to replace it anyway.`);
  }
  const lockChecked = !!project;
  const before = installed ? await files(target) : null, after = installed ? await files(source) : null;
  if (installed && sameFiles(before, after)) return { action: 'up-to-date', target, version: newVersion, lockChecked };

  const runtime = project ? await ensureRuntime(project) : path.join(path.dirname(path.dirname(target)), '.explore-install');
  await mkdir(runtime, { recursive: true });
  const staging = path.join(runtime, `install-staging-${randomBytes(4).toString('hex')}`);
  const discard = () => rm(staging, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  // A discovery folder linked to another drive cannot be renamed into; copy there instead.
  const place = async (from, to) => {
    try { await rename(from, to); }
    catch (error) { if (error.code !== 'EXDEV') throw error; await cp(from, to, { recursive: true, errorOnExist: true, force: false }); await rm(from, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
  };
  try { await cp(source, staging, { recursive: true, errorOnExist: true, force: false }); }
  catch (error) { await discard(); fail(`The new copy could not be prepared, so nothing was changed: ${error.message}`, error); }
  if (!installed) {
    try { await mkdir(path.dirname(target), { recursive: true }); await place(staging, target); }
    catch (error) { await discard(); fail(`The new copy could not be moved into place, so nothing was installed: ${error.message}`, error); }
    return { action: 'installed', target, version: newVersion, lockChecked };
  }
  const backups = path.join(runtime, 'skill-backups'), backup = path.join(backups, `${host ?? 'target'}-${shown(oldVersion)}-${new Date().toISOString().replace(/[-:.]/g, '')}`);
  await mkdir(backups, { recursive: true });
  try { await place(target, backup); }
  catch (error) { await discard(); await rmdir(backups).catch(() => {}); fail(`The installed copy could not be moved aside, so it was not changed: ${error.message}`, error); }
  try { await place(staging, target); }
  catch (error) {
    try { await place(backup, target); }
    catch { fail(`The update failed and the previous copy could not be put back. It is safe at ${backup}; the new copy is at ${staging}. Move the backup to ${target} to restore it.`, error); }
    await discard();
    fail(`The new copy could not be moved into place, so the previous copy was put back: ${error.message}`, error);
  }
  return { action: 'updated', target, oldVersion, newVersion, backup, onlyInOld: [...before.keys()].filter(file => !after.has(file)).sort(), lockChecked };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = name => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };
  try {
    if (args.includes('--help')) console.log(usage);
    else {
      const host = option('host'), result = await install({ project: option('project'), host, target: option('target'), update: args.includes('--update'), allowDowngrade: args.includes('--allow-downgrade'), stopHook: args.includes('--stop-hook') });
      const unchecked = result.action === 'updated' && !result.lockChecked ? ['No --project was given, so whether an Explore server uses this copy was not checked.'] : [];
      const hookLine = { added: 'Added the Explore Stop hook to .claude/settings.json: Claude Code keeps working while Explore has queued jobs.', updated: 'The Explore Stop hook in .claude/settings.json now points at this copy.', unchanged: 'The Explore Stop hook in .claude/settings.json is already set.' }[result.stopHook];
      if (args.includes('--json')) console.log(JSON.stringify(result, null, 2));
      else {
        if (hookLine) console.log(hookLine);
        console.log({
        installed: () => `Installed Explore ${shown(result.version)}${host ? ` for ${host}` : ''}: ${result.target}\nReload your agent's skill discovery if necessary. Requires Node.js 20+.`,
        'up-to-date': () => `Already up to date: Explore ${shown(result.version)} at ${result.target}.`,
        updated: () => [`Updated Explore${host ? ` for ${host}` : ''} from ${shown(result.oldVersion)} to ${shown(result.newVersion)}: ${result.target}`,
          `The previous copy is kept at ${result.backup}.`,
          ...(result.onlyInOld.length ? [`Only in the previous copy (kept in the backup): ${result.onlyInOld.join(', ')}`] : []),
          ...unchecked,
          "Restart the server and reload your agent's skill discovery."].join('\n'),
        }[result.action]());
      }
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
