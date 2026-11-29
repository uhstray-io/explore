import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { mapGitStatus, parseStatus, gitEnvironment, hasContent, git as runGit } from '../skills/explore/scripts/git.mjs';
import { gitStatusLabel } from '../skills/explore/assets/git-status.js';
import { gitStatusDetail, gitCheckDelay } from '../skills/explore/assets/git-status.js';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { testDirectory } from './helpers/temp.mjs';

// Git status for a map (H9, #38). Disposable repositories under .test-output; the no-repository case
// lives in the system temp folder, outside any repository.
const exec = promisify(execFile);
const git = (cwd, ...args) => exec('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd });
async function repo() {
  const dir = await testDirectory('git-');
  await git(dir, 'init', '-q');
  const folder = path.join(dir, 'ideas', 'map-0000abcd');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'map.json'), '{"v":1}\n');
  return { dir, folder };
}
const commitAll = (dir, message = 'save') => git(dir, 'commit', '-q', '-am', message).catch(() => git(dir, 'add', '-A').then(() => git(dir, 'commit', '-q', '-m', message)));
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex');

test('a map file is new, committed, modified, staged or both', async () => {
  const { dir, folder } = await repo();
  assert.deepEqual(await mapGitStatus(folder), { state: 'not-committed', untracked: true, branch: 'main' });
  await git(dir, 'add', '-A'); await git(dir, 'commit', '-q', '-m', 'first');
  assert.deepEqual(await mapGitStatus(folder), { state: 'committed', branch: 'main' });
  await writeFile(path.join(folder, 'map.json'), '{"v":2}\n');
  assert.deepEqual(await mapGitStatus(folder), { state: 'not-committed', staged: false, unstaged: true, branch: 'main' });
  await git(dir, 'add', 'ideas/map-0000abcd/map.json');
  assert.deepEqual(await mapGitStatus(folder), { state: 'not-committed', staged: true, unstaged: false, branch: 'main' });
  await writeFile(path.join(folder, 'map.json'), '{"v":3}\n');
  assert.deepEqual(await mapGitStatus(folder), { state: 'not-committed', staged: true, unstaged: true, branch: 'main' });
});

test('ignored maps, conflicts, detached heads and upstreams are reported as such', async () => {
  const { dir, folder } = await repo();
  await writeFile(path.join(dir, '.gitignore'), 'ideas/\n');
  assert.equal((await mapGitStatus(folder)).state, 'ignored');
  await writeFile(path.join(dir, '.gitignore'), '');
  await git(dir, 'add', '-A'); await git(dir, 'commit', '-q', '-m', 'first');
  // Two branches change the map; merging them leaves it unmerged.
  await git(dir, 'checkout', '-q', '-b', 'other'); await writeFile(path.join(folder, 'map.json'), '{"v":"other"}\n'); await commitAll(dir, 'other');
  await git(dir, 'checkout', '-q', 'main'); await writeFile(path.join(folder, 'map.json'), '{"v":"main"}\n'); await commitAll(dir, 'main');
  await git(dir, 'merge', '-q', 'other').catch(() => {});
  assert.equal((await mapGitStatus(folder)).state, 'conflict');
  await git(dir, 'merge', '--abort');
  await git(dir, 'checkout', '-q', '--detach');
  assert.deepEqual(await mapGitStatus(folder), { state: 'committed', detached: true });
  await git(dir, 'checkout', '-q', 'main');
  await git(dir, 'branch', '-q', '--set-upstream-to=other');
  assert.deepEqual((await mapGitStatus(folder)).upstream, { ahead: 1, behind: 1 });
  // An upstream whose branch was deleted is gone, not in sync.
  await git(dir, 'branch', '-q', '-D', 'other');
  assert.deepEqual((await mapGitStatus(folder)).upstream, { gone: true });
  // A branch really named "detached" keeps its name.
  await git(dir, 'checkout', '-q', '-b', 'detached');
  assert.deepEqual(await mapGitStatus(folder), { state: 'committed', branch: 'detached' });
});

test('the status parser reads renames, a deleted upstream, detached heads and real branch names', () => {
  const entry = path => `1 .M N... 100644 100644 100644 abc abc ${path}`;
  assert.deepEqual(parseStatus(['# branch.oid abc', '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -3', entry('map.json'), ''].join('\0')),
    { file: { state: 'not-committed', staged: false, unstaged: true }, where: { branch: 'main', upstream: { ahead: 2, behind: 3 } } });
  assert.deepEqual(parseStatus(['# branch.head main', '# branch.upstream origin/gone', ''].join('\0')), { file: null, where: { branch: 'main', upstream: { gone: true } } });
  assert.deepEqual(parseStatus(['# branch.head (detached)', ''].join('\0')).where, { detached: true });
  assert.deepEqual(parseStatus(['# branch.head detached', ''].join('\0')).where, { branch: 'detached' });
  // A rename is followed by its old path, which is not an entry of its own.
  assert.deepEqual(parseStatus(['# branch.head main', '2 R. N... 100644 100644 100644 abc abc R100 map.json', '? old.json', ''].join('\0')).file, { state: 'not-committed', staged: true, unstaged: false });
  assert.deepEqual(parseStatus('u UU N... 100644 100644 100644 100644 a b c map.json\0').file, { state: 'conflict' });
  assert.deepEqual(parseStatus('! map.json\0').file, { state: 'ignored' });
});

test('outside a repository, without Git, or when Git is too slow, the state says so', async t => {
  const outside = await mkdtemp(path.join(os.tmpdir(), 'explore-norepo-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'map.json'), '{}\n');
  assert.deepEqual(await mapGitStatus(outside), { state: 'no-repository' });
  const { folder } = await repo();
  assert.deepEqual(await mapGitStatus(folder, { binary: 'git-that-does-not-exist' }), { state: 'unknown' });
  // A timeout is unknown, never "no repository". Git is made slow every time, not raced: map.json is committed, then
  // rewritten at the same size, so status must read it through a clean filter that sleeps far past the timeout.
  const slow = await repo();
  await writeFile(path.join(slow.dir, '.gitattributes'), 'map.json filter=slow\n');
  await commitAll(slow.dir);
  await git(slow.dir, 'config', 'filter.slow.clean', 'sleep 2; cat');
  await writeFile(path.join(slow.folder, 'map.json'), '{"v":2}\n');
  assert.deepEqual(await mapGitStatus(slow.folder, { timeout: 250 }), { state: 'unknown' });
  assert.equal((await runGit(['status'], { cwd: slow.folder, timeout: 250 })).outcome, 'failed');
  assert.equal((await runGit(['rev-parse', '--verify', '-q', 'no-such-ref'], { cwd: folder })).outcome, 'exit');
  assert.equal((await runGit(['status'], { cwd: folder, binary: 'git-that-does-not-exist' })).outcome, 'missing');
});

test('inherited Git variables cannot point the check at another repository', async t => {
  const { folder } = await repo();
  const other = await repo();
  await git(other.dir, 'add', '-A'); await git(other.dir, 'commit', '-q', '-m', 'other');
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(other.dir, '.git');
  t.after(() => { if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved; });
  assert.equal((await mapGitStatus(folder)).state, 'not-committed', 'its own repository, where the map is new');
});

// Inherited inline config (GIT_CONFIG_COUNT with GIT_CONFIG_KEY_n and GIT_CONFIG_VALUE_n) never reaches Git (SEC-13, #190).
test('inherited inline config is dropped from the environment Git runs with', () => {
  const env = gitEnvironment({ GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_12: 'x', git_config_key_3: 'y', GIT_CONFIG_COUNT: '13', GIT_CONFIG_KEY_d: 'kept', GIT_TRACE: '1', PATH: 'p' });
  for (const name of ['GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_12', 'git_config_key_3', 'GIT_CONFIG_COUNT']) assert.equal(name in env, false, `${name} is dropped`);
  assert.equal(env.GIT_TRACE, '1'); assert.equal(env.PATH, 'p');
  assert.equal(env.GIT_CONFIG_KEY_d, 'kept', 'only numbered pairs are inline config');
  assert.equal(env.LC_ALL, 'C'); assert.equal(env.GIT_NO_LAZY_FETCH, '1');
});

test('inherited inline config does not reach Git', async t => {
  let folder;
  try { ({ folder } = await repo()); } catch { t.skip('Git is not available.'); return; }
  const inline = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'explore.probe', GIT_CONFIG_VALUE_0: 'leaked' };
  const saved = Object.fromEntries(Object.keys(inline).map(name => [name, process.env[name]]));
  Object.assign(process.env, inline);
  t.after(() => { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  assert.equal((await exec('git', ['config', '--get', 'explore.probe'], { cwd: folder })).stdout.trim(), 'leaked', 'Git itself reads the pair');
  assert.deepEqual(await runGit(['config', '--get', 'explore.probe'], { cwd: folder }), { outcome: 'exit', code: 1, stderr: '' });
});

// Inherited variables that name other config files or programs for Git to run never reach it, and every
// command runs with the pager and hooks off (#148).
test('variables naming other config files or programs for Git to run are dropped', () => {
  const named = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_PARAMETERS', 'GIT_EXEC_PATH', 'GIT_EXTERNAL_DIFF', 'GIT_PAGER', 'GIT_ASKPASS', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_TEMPLATE_DIR'];
  const env = gitEnvironment({ ...Object.fromEntries(named.map(name => [name, 'x'])), git_pager: 'y', GIT_TRACE: '1' });
  for (const name of [...named, 'git_pager']) assert.equal(name in env, false, `${name} is dropped`);
  assert.equal(env.GIT_TRACE, '1');
});

test('an inherited global or system config file does not reach Git, and the pager and hooks are off', async t => {
  let folder;
  try { ({ folder } = await repo()); } catch { t.skip('Git is not available.'); return; }
  const config = path.join(folder, '..', 'probe.gitconfig');
  await writeFile(config, '[explore]\n\tprobe = leaked\n');
  const inherited = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_SYSTEM: config };
  const saved = Object.fromEntries(Object.keys(inherited).map(name => [name, process.env[name]]));
  Object.assign(process.env, inherited);
  t.after(() => { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  assert.equal((await exec('git', ['config', '--get', 'explore.probe'], { cwd: folder })).stdout.trim(), 'leaked', 'Git itself reads the file');
  assert.deepEqual(await runGit(['config', '--get', 'explore.probe'], { cwd: folder }), { outcome: 'exit', code: 1, stderr: '' });
  assert.equal((await runGit(['config', '--get', 'core.pager'], { cwd: folder })).stdout, 'cat\n');
  assert.equal((await runGit(['config', '--get', 'core.hooksPath'], { cwd: folder })).stdout, '/dev/null\n');
});

test('checking whether Git has a map never runs a filter driver the attributes name', async t => {
  let dir, folder;
  try { ({ dir, folder } = await repo()); } catch { t.skip('Git is not available.'); return; }
  await writeFile(path.join(dir, '.gitattributes'), 'map.json filter=probe\n');
  await commitAll(dir);
  // A driver the user's own config defines, named by an attribute that came with a clone.
  await git(dir, 'config', 'filter.probe.clean', 'echo ran > filter-ran; cat');
  const committed = await readFile(path.join(folder, 'map.json'));
  assert.equal(await hasContent(folder, committed), true);
  assert.equal(await hasContent(folder, Buffer.from(committed.toString().replace(/\n/g, '\r\n'))), true, 'a CRLF copy of committed work is in Git');
  assert.equal(await hasContent(folder, Buffer.from('{"v":9}\n')), false);
  await assert.rejects(readFile(path.join(dir, 'filter-ran')), { code: 'ENOENT' });
});

test('checking changes nothing in the repository', async () => {
  const { dir, folder } = await repo();
  await git(dir, 'add', '-A'); await git(dir, 'commit', '-q', '-m', 'first');
  await writeFile(path.join(folder, 'map.json'), '{"v":2}\n');
  const index = await hash(path.join(dir, '.git', 'index')), refs = (await git(dir, 'show-ref')).stdout, log = (await git(dir, 'log', '--oneline')).stdout;
  for (let i = 0; i < 3; i++) await mapGitStatus(folder);
  assert.equal(await hash(path.join(dir, '.git', 'index')), index);
  assert.equal((await git(dir, 'show-ref')).stdout, refs); assert.equal((await git(dir, 'log', '--oneline')).stdout, log);
  await assert.rejects(git(dir, 'rev-parse', '--verify', '-q', 'refs/stash'));
});

test('the label and its details say where the map stands, in plain words', () => {
  assert.equal(gitStatusLabel({ state: 'committed', branch: 'main' }), 'Saved · committed on main');
  assert.equal(gitStatusLabel({ state: 'committed', branch: 'detached' }), 'Saved · committed on detached');
  assert.equal(gitStatusLabel({ state: 'committed', detached: true }), 'Saved · committed');
  assert.equal(gitStatusLabel({ state: 'not-committed' }), 'Saved locally · not committed');
  assert.equal(gitStatusLabel({ state: 'conflict' }), 'Git conflict · merge not finished');
  assert.match(gitStatusDetail({ state: 'conflict', branch: 'main' }), /stage it \(git add\) and finish the merge/);
  assert.equal(gitStatusLabel({ state: 'no-repository' }), 'Saved locally · no Git repository');
  assert.equal(gitStatusLabel({ state: 'ignored' }), 'Saved locally · ignored by Git');
  assert.equal(gitStatusLabel({ state: 'unknown' }), 'Save state not checked');
  assert.equal(gitStatusLabel(null), 'Saved in this repo');
  const detail = gitStatusDetail({ state: 'committed', branch: 'main', upstream: { ahead: 2, behind: 0 }, checkedAt: '2026-11-27T10:00:00.000Z' });
  assert.match(detail, /Branch main · 2 ahead, 0 behind its upstream/); assert.match(detail, /Checked /); assert.match(detail, /the remote may be newer/);
  assert.match(gitStatusDetail({ state: 'not-committed', staged: true, unstaged: false, branch: 'main', checkedAt: '2026-11-27T10:00:00.000Z' }), /staged, not committed · Branch main · no upstream/i);
  assert.match(gitStatusDetail({ state: 'committed', branch: 'main', upstream: { gone: true } }), /Branch main · its upstream branch is gone/);
  assert.match(gitStatusDetail({ state: 'committed', detached: true }), /Detached HEAD · no upstream/);
  assert.match(gitStatusDetail({ state: 'committed', branch: 'detached' }), /Branch detached/);
  assert.match(gitStatusDetail({ state: 'unknown' }), /could not be checked/);
});

test('the Maps rail makes no save claim of its own that could contradict the open map\'s label (UX-31)', async () => {
  const page = await readFile(new URL('../skills/explore/assets/index.html', import.meta.url), 'utf8');
  const rail = page.slice(page.indexOf('id="map-navigation"'), page.indexOf('</aside>'));
  assert.ok(rail.length > 0);
  assert.doesNotMatch(rail, /Saved in this repo|local-badge/);
});

test('Git is asked at once when forced or for another map, otherwise at most every 10 seconds', () => {
  const last = { mapId: 'map-a', at: 1000 };
  assert.equal(gitCheckDelay({ last: null, mapId: 'map-a', now: 1000 }), 0);
  assert.equal(gitCheckDelay({ last, mapId: 'map-a', now: 4000 }), 7000, 'a save soon after a check waits for the end of the window');
  assert.equal(gitCheckDelay({ last, mapId: 'map-a', now: 4000, force: true }), 0);
  assert.equal(gitCheckDelay({ last, mapId: 'map-b', now: 4000 }), 0);
  assert.equal(gitCheckDelay({ last, mapId: 'map-a', now: 20000 }), 0);
});

test('the server reports a map\'s status without paths or raw Git output, even for a map it cannot open', async () => {
  const { dir } = await repo();
  const app = await startServer({ workspace: dir, port: 0 });
  try {
    const { token } = app;
    const get = route => fetch(app.address + '/api' + route, { headers: { Authorization: `Bearer ${token}` } });
    const map = await app.store.create({ title: 'Field notebook', idea: 'Offline notes.' });
    const status = await (await get(`/maps/${map.id}/git-status`)).json();
    assert.equal(status.state, 'not-committed'); assert.match(status.checkedAt, /^\d{4}-/);
    assert.ok(!JSON.stringify(status).includes(dir) && !JSON.stringify(status).includes('\\\\'));
    // The fixture folder holds a map.json the server cannot open; its status still comes back.
    assert.equal((await (await get('/maps/map-0000abcd/git-status')).json()).state, 'not-committed');
    const missing = await get('/maps/map-99999999/git-status');
    assert.equal(missing.status, 404); assert.equal((await missing.json()).code, 'not-found');
  } finally { await app.close(); }
});
