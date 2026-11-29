import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile, cp, rm, rename, symlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareVersions } from '../skills/explore/scripts/package-version.mjs';
import { versionProblems, versionBumpProblems, changedFiles } from '../scripts/version-check.mjs';
import { testDirectory } from './helpers/temp.mjs';

// Versions and safe updates (J4, #46). Every fixture lives under .test-output.
const exec = promisify(execFile);
const skill = path.resolve('skills/explore');
async function sandbox() {
  const dir = await testDirectory('install-');
  const project = path.join(dir, 'project'); await mkdir(project);
  return { dir, project };
}
// A copy of the package with its own version, to install from.
async function packageAt(dir, version) {
  const source = path.join(dir, `source-${version ?? 'unversioned'}`, 'explore');
  await cp(skill, source, { recursive: true });
  if (version) await writeFile(path.join(source, 'version.json'), JSON.stringify({ name: 'explore', version }) + '\n');
  else await rm(path.join(source, 'version.json'));
  return source;
}
const install = async (source, project, ...flags) => {
  try { const { stdout, stderr } = await exec(process.execPath, [path.join(source, 'scripts/install.mjs'), '--host', 'codex', '--project', project, ...flags]); return { code: 0, stdout, stderr }; }
  catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
};
async function tree(dir) {
  const files = {};
  const walk = async folder => { for (const entry of await readdir(folder, { withFileTypes: true })) { const full = path.join(folder, entry.name); if (entry.isDirectory()) await walk(full); else files[path.relative(dir, full)] = createHash('sha256').update(await readFile(full)).digest('hex'); } };
  await walk(dir); return files;
}
const installed = project => path.join(project, '.agents/skills/explore');
const installedVersion = async project => JSON.parse(await readFile(path.join(installed(project), 'version.json'), 'utf8')).version;

test('the package version matches the repository and is checked for consistency', async () => {
  const pkg = JSON.parse(await readFile('package.json', 'utf8')), version = JSON.parse(await readFile(path.join(skill, 'version.json'), 'utf8'));
  assert.deepEqual(version, { name: 'explore', version: pkg.version });
  assert.deepEqual(versionProblems({ packageJson: pkg, versionJson: version }), []);
  assert.match(versionProblems({ packageJson: pkg, versionJson: { name: 'explore', version: '9.9.9' } }).join(), /version\.json version 9\.9\.9 differs from package\.json version/);
  assert.match(versionProblems({ packageJson: pkg, versionJson: null }).join(), /version\.json is missing or not valid JSON/);
  assert.match(versionProblems({ packageJson: pkg, versionJson: { name: 'other', version: 'x' } }).join(), /version\.json name must be "explore".*version\.json version must look like 1\.2\.3/s);
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1); assert.equal(compareVersions(null, '0.1.0'), -1); assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
});

test('a change to the skill package must raise the version; a change outside it need not (#329)', () => {
  const skillChange = ['README.md', 'skills/explore/scripts/store.mjs'];
  assert.deepEqual(versionBumpProblems({ changedFiles: ['README.md', 'tests/store.test.mjs'], baseVersion: '0.3.0', headVersion: '0.3.0' }), [], 'nothing in skills/explore/');
  assert.match(versionBumpProblems({ changedFiles: skillChange, baseVersion: '0.3.0', headVersion: '0.3.0' }).join(), /touches the skill package \(skills\/explore\/scripts\/store\.mjs\) but keeps version 0\.3\.0/);
  assert.equal(versionBumpProblems({ changedFiles: skillChange, baseVersion: '0.3.0', headVersion: '0.2.9' }).length, 1, 'a lower version is no bump');
  assert.deepEqual(versionBumpProblems({ changedFiles: skillChange, baseVersion: '0.3.0', headVersion: '0.3.1' }), []);
  assert.deepEqual(versionBumpProblems({ changedFiles: skillChange, baseVersion: '0.9.0', headVersion: '0.10.0' }), [], 'compared as numbers');
  assert.deepEqual(versionBumpProblems({ changedFiles: skillChange, baseVersion: null, headVersion: '0.1.0' }), [], 'a base without a version');
  assert.match(versionBumpProblems({ changedFiles: skillChange, baseVersion: '0.3.0', headVersion: 'next' }).join(), /must look like 1\.2\.3/);
  const many = Array.from({ length: 7 }, (_, i) => `skills/explore/assets/file-${i}.js`);
  assert.match(versionBumpProblems({ changedFiles: many, baseVersion: '0.3.0', headVersion: '0.3.0' }).join(), /file-4\.js and 2 more\)/);
});

test('a file moved out of the skill package counts as a change to it (#329)', async () => {
  const dir = await testDirectory('version-bump-');
  const git = (...args) => exec('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd: dir });
  await git('init', '-q');
  await mkdir(path.join(dir, 'skills/explore/scripts'), { recursive: true }); await mkdir(path.join(dir, 'scripts'));
  const body = Array.from({ length: 20 }, (_, i) => `export const line${i} = ${i};`).join('\n');
  await writeFile(path.join(dir, 'skills/explore/scripts/helper.mjs'), body);
  await git('add', '.'); await git('commit', '-q', '-m', 'base');
  await git('mv', 'skills/explore/scripts/helper.mjs', 'scripts/helper.mjs'); await git('commit', '-q', '-m', 'move');
  const { files } = changedFiles('HEAD~1', dir);
  assert.deepEqual(files.sort(), ['scripts/helper.mjs', 'skills/explore/scripts/helper.mjs'], 'both sides of the rename');
  assert.equal(versionBumpProblems({ changedFiles: files, baseVersion: '0.3.0', headVersion: '0.3.0' }).length, 1);
  assert.match(changedFiles('no-such-ref', dir).error, /no-such-ref/);
});

test('installing over a copy still refuses without --update, names both versions and changes nothing', async () => {
  const { dir, project } = await sandbox();
  const old = await packageAt(dir, '0.1.0'), next = await packageAt(dir, '0.2.0');
  assert.equal((await install(old, project)).code, 0);
  const before = await tree(project);
  const refused = await install(next, project);
  assert.equal(refused.code, 1); assert.match(refused.stderr, /0\.1\.0.*0\.2\.0.*--update/s);
  assert.deepEqual(await tree(project), before);
});

test('--update replaces an older or unversioned copy, keeps a complete backup outside discovery, and the result passes doctor', async () => {
  for (const oldVersion of ['0.1.0', null]) {
    const { dir, project } = await sandbox();
    const old = await packageAt(dir, oldVersion), next = await packageAt(dir, '0.2.0');
    await install(old, project);
    await writeFile(path.join(installed(project), 'scripts', 'retired.mjs'), '// only in the old copy\n');
    const oldTree = await tree(installed(project));
    const result = await install(next, project, '--update');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`${oldVersion ?? 'unversioned'} to 0\\.2\\.0`)); assert.match(result.stdout, /retired\.mjs/); assert.match(result.stdout, /Restart the server/);
    assert.equal(await installedVersion(project), '0.2.0');
    const [backup] = await readdir(path.join(project, '.explore', 'skill-backups'));
    assert.match(backup, new RegExp(`^codex-${oldVersion ?? 'unversioned'}-`));
    assert.deepEqual(await tree(path.join(project, '.explore', 'skill-backups', backup)), oldTree, 'the backup is the whole old copy');
    assert.deepEqual(await readdir(path.join(project, '.agents', 'skills')), ['explore'], 'nothing else in the discovery folder');
    const diagnosis = JSON.parse((await exec(process.execPath, [path.join(installed(project), 'scripts/cli.mjs'), 'doctor', '--workspace', project])).stdout);
    assert.ok(diagnosis.checks.every(check => check.status !== 'error')); assert.equal(diagnosis.version, '0.2.0');
  }
});

test('--update refuses while the server runs, refuses a downgrade unless allowed, and leaves an identical copy alone', async () => {
  const { dir, project } = await sandbox();
  const newer = await packageAt(dir, '0.3.0'), older = await packageAt(dir, '0.2.0');
  await install(newer, project);
  await mkdir(path.join(project, '.explore'), { recursive: true });
  await writeFile(path.join(project, '.explore', 'server.lock'), JSON.stringify({ pid: process.pid }));
  let result = await install(older, project, '--update', '--allow-downgrade');
  assert.equal(result.code, 1); assert.match(result.stderr, /Stop the Explore server/);
  await rm(path.join(project, '.explore', 'server.lock'));
  result = await install(older, project, '--update');
  assert.equal(result.code, 1); assert.match(result.stderr, /0\.3\.0.*newer.*--allow-downgrade/s);
  assert.equal(await installedVersion(project), '0.3.0');
  result = await install(newer, project, '--update');
  assert.equal(result.code, 0); assert.match(result.stdout, /Already up to date/);
  await assert.rejects(readdir(path.join(project, '.explore', 'skill-backups')), 'no backup for an unchanged copy');
  result = await install(older, project, '--update', '--allow-downgrade');
  assert.equal(result.code, 0); assert.equal(await installedVersion(project), '0.2.0');
});

// Runs the new package's install() with moves that fail on the given calls.
async function failingUpdate(failOn) {
  const { dir, project } = await sandbox();
  const old = await packageAt(dir, '0.1.0'), next = await packageAt(dir, '0.2.0');
  await install(old, project);
  const before = await tree(installed(project));
  const { install: run } = await import(pathToFileURL(path.join(next, 'scripts/install.mjs')).href);
  let moves = 0;
  const failing = async (from, to) => { if (failOn.includes(++moves)) throw new Error('disk unplugged'); return rename(from, to); };
  const error = await run({ source: next, project, host: 'codex', update: true, rename: failing }).then(() => null, caught => caught);
  const runtime = await readdir(path.join(project, '.explore'));
  return { project, before, error, runtime };
}

test('if the installed copy cannot be moved aside, nothing changes and nothing is left behind', async () => {
  const { project, before, error, runtime } = await failingUpdate([1]);
  assert.match(error.message, /could not be moved aside, so it was not changed: disk unplugged/);
  assert.deepEqual(await tree(installed(project)), before);
  assert.deepEqual(runtime, ['.gitignore'], 'no staging folder and no empty backup folder');
});

test('a failure during the final move puts the original installation back and cleans up', async () => {
  const { project, before, error, runtime } = await failingUpdate([2]);
  assert.match(error.message, /could not be moved into place, so the previous copy was put back/);
  assert.equal(error.cause.message, 'disk unplugged');
  assert.deepEqual(await tree(installed(project)), before);
  assert.deepEqual(await readdir(path.join(project, '.agents', 'skills')), ['explore']);
  assert.ok(!runtime.some(name => name.startsWith('install-staging-')));
});

test('if putting the original back fails too, the message says where it is safe', async () => {
  const { project, before, error } = await failingUpdate([2, 3]);
  const backup = error.message.match(/It is safe at (.+?); the new copy/)?.[1];
  assert.ok(backup, error.message); assert.equal(error.cause.message, 'disk unplugged');
  assert.deepEqual(await tree(backup), before, 'the backup is the complete previous copy');
});

test('a fresh install is staged too, and the runtime folder ignores itself in Git', async () => {
  const { dir, project } = await sandbox();
  assert.equal((await install(await packageAt(dir, '0.2.0'), project)).code, 0);
  assert.deepEqual(await readdir(path.join(project, '.explore')), ['.gitignore']);
  assert.equal(await readFile(path.join(project, '.explore', '.gitignore'), 'utf8'), '*\n');
});

test('--target installs into any skills folder and --update backs it up beside it; --host and --target together are refused (AGENT-32)', async () => {
  const { dir } = await sandbox();
  const old = await packageAt(dir, '0.1.0'), next = await packageAt(dir, '0.2.0');
  const skills = path.join(dir, 'home', 'skills');
  const run = async (source, ...flags) => {
    try { const { stdout } = await exec(process.execPath, [path.join(source, 'scripts/install.mjs'), ...flags]); return { code: 0, stdout }; }
    catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
  };
  const first = await run(old, '--target', skills, '--json');
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout), { action: 'installed', target: path.join(skills, 'explore'), version: '0.1.0', lockChecked: false });
  assert.equal(JSON.parse(await readFile(path.join(skills, 'explore', 'version.json'), 'utf8')).version, '0.1.0');
  const updated = await run(next, '--target', skills, '--update');
  assert.equal(updated.code, 0, updated.stderr); assert.match(updated.stdout, /0\.1\.0 to 0\.2\.0/); assert.match(updated.stdout, /was not checked/);
  assert.deepEqual(await readdir(skills), ['explore'], 'nothing else in the skills folder');
  const [backup] = await readdir(path.join(dir, 'home', '.explore-install', 'skill-backups'));
  assert.match(backup, /^target-0\.1\.0-/);
  assert.equal(JSON.parse(await readFile(path.join(skills, 'explore', 'version.json'), 'utf8')).version, '0.2.0');
  const both = await run(next, '--host', 'codex', '--target', skills, '--project', dir);
  assert.equal(both.code, 1); assert.match(both.stderr, /--host or --target, not both/);
  const unknown = await run(next, '--host', 'cursor', '--project', dir);
  assert.equal(unknown.code, 1); assert.match(unknown.stderr, /--target DIR/);
});

test('an installed copy carries the LICENSE and none of the prototype study files', async () => {
  const { dir, project } = await sandbox();
  assert.equal((await install(await packageAt(dir, '0.2.0'), project)).code, 0);
  assert.equal(await readFile(path.join(installed(project), 'LICENSE'), 'utf8'), await readFile('LICENSE', 'utf8'));
  const names = await readdir(installed(project), { recursive: true });
  assert.deepEqual(names.filter(name => path.basename(name).startsWith('prototype')), []);
});

// #174: only package files are copied; --dry-run, --status and --uninstall.
test('an install copies only package files, and a stray file in the source stays behind', async () => {
  const { dir, project } = await sandbox();
  const source = await packageAt(dir, '0.2.0');
  await writeFile(path.join(source, 'assets', 'scratch.js'), '// left by an editor\n');
  await writeFile(path.join(source, 'notes.txt'), 'not part of the skill\n');
  assert.equal((await install(source, project)).code, 0);
  const names = (await readdir(installed(project), { recursive: true })).map(name => name.split(path.sep).join('/'));
  assert.ok(!names.includes('assets/scratch.js') && !names.includes('notes.txt'));
  const { packageFiles, strayFiles } = await import(pathToFileURL(path.join(source, 'scripts/package-files.mjs')).href);
  for (const file of packageFiles(source)) assert.ok(names.includes(file), file);
  assert.deepEqual(await strayFiles(source), ['assets/scratch.js', 'notes.txt'], 'the repository check names them');
  assert.deepEqual(await strayFiles(skill), [], 'the repository has none');
});

test('--dry-run lists what an install or update would add, replace and remove, and writes nothing', async () => {
  const { dir, project } = await sandbox();
  const old = await packageAt(dir, '0.1.0'), next = await packageAt(dir, '0.2.0');
  const fresh = await install(old, project, '--dry-run', '--json');
  assert.equal(fresh.code, 0, fresh.stderr);
  const planned = JSON.parse(fresh.stdout);
  assert.equal(planned.action, 'would-install'); assert.ok(planned.add.includes('SKILL.md') && planned.add.includes('scripts/install.mjs'));
  await assert.rejects(readdir(path.join(project, '.agents')), 'nothing was installed');
  await assert.rejects(readdir(path.join(project, '.explore')), 'no runtime folder either');
  await install(old, project);
  await writeFile(path.join(installed(project), 'scripts', 'retired.mjs'), '// only in the old copy\n');
  const before = await tree(project);
  const refused = await install(next, project, '--dry-run');
  assert.equal(refused.code, 1, 'an update still needs --update'); assert.match(refused.stderr, /--update/);
  const update = await install(next, project, '--update', '--dry-run');
  assert.equal(update.code, 0, update.stderr);
  assert.match(update.stdout, /Would update Explore for codex from 0\.1\.0 to 0\.2\.0/); assert.match(update.stdout, /Replace \(1\): version\.json/);
  assert.match(update.stdout, /Remove \(kept in the backup\) \(1\): scripts\/retired\.mjs/); assert.match(update.stdout, /Nothing was changed/);
  assert.deepEqual(await tree(project), before);
  assert.equal((await install(old, project, '--status', '--dry-run')).code, 1, 'one mode at a time');
});

test('--status reports each host against this package, and --uninstall backs the copy up and removes the Stop hook', async () => {
  const { dir, project } = await sandbox();
  const old = await packageAt(dir, '0.1.0'), next = await packageAt(dir, '0.2.0');
  const run = async (source, ...flags) => {
    try { const { stdout } = await exec(process.execPath, [path.join(source, 'scripts/install.mjs'), ...flags]); return { code: 0, stdout }; }
    catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
  };
  await install(old, project);
  await mkdir(path.join(project, '.claude'));
  await writeFile(path.join(project, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  assert.equal((await run(next, '--host', 'claude', '--project', project, '--stop-hook')).code, 0);
  const status = JSON.parse((await run(next, '--status', '--project', project, '--json')).stdout);
  assert.equal(status.version, '0.2.0');
  assert.deepEqual(status.installs.map(({ host, installed: here, version, upToDate }) => ({ host, here, version, upToDate })), [
    { host: 'codex', here: true, version: '0.1.0', upToDate: false },
    { host: 'claude', here: true, version: '0.2.0', upToDate: true },
    { host: 'copilot', here: false, version: undefined, upToDate: undefined },
  ]);
  assert.match((await run(next, '--status', '--project', project)).stdout, /codex: Explore 0\.1\.0 at .*not the same as this package/);

  await mkdir(path.join(project, '.explore'), { recursive: true });
  await writeFile(path.join(project, '.explore', 'server.lock'), JSON.stringify({ pid: process.pid }));
  const busy = await run(next, '--uninstall', '--host', 'claude', '--project', project);
  assert.equal(busy.code, 1); assert.match(busy.stderr, /Stop the Explore server/);
  await rm(path.join(project, '.explore', 'server.lock'));
  const kept = await tree(path.join(project, '.claude', 'skills', 'explore'));
  // A hook that runs another copy (a user-level one that stays installed) is not this uninstall's to remove.
  const settingsFile = path.join(project, '.claude', 'settings.json'), settings = JSON.parse(await readFile(settingsFile, 'utf8'));
  const elsewhere = { hooks: [{ type: 'command', command: 'node "/home/me/.claude/skills/explore/scripts/stop-hook.mjs"' }] };
  settings.hooks.Stop.push(elsewhere); await writeFile(settingsFile, JSON.stringify(settings));
  const removed = await run(next, '--uninstall', '--host', 'claude', '--project', project);
  assert.equal(removed.code, 0, removed.stderr); assert.match(removed.stdout, /Removed Explore 0\.2\.0 .*kept at/); assert.match(removed.stdout, /Removed the Explore Stop hook/);
  assert.deepEqual(await readdir(path.join(project, '.claude', 'skills')), []);
  const [backup] = await readdir(path.join(project, '.explore', 'skill-backups'));
  assert.deepEqual(await tree(path.join(project, '.explore', 'skill-backups', backup)), kept, 'the backup is the whole copy');
  assert.deepEqual(JSON.parse(await readFile(settingsFile, 'utf8')), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }, elsewhere] } }, 'other hooks are kept');
  const again = await run(next, '--uninstall', '--host', 'claude', '--project', project);
  assert.equal(again.code, 1); assert.match(again.stderr, /not installed/);
  // Settings it cannot read are reported in words that fit a removal.
  await writeFile(settingsFile, '{ "hooks": ');
  const { planStopHook } = await import(pathToFileURL(path.join(next, 'scripts/install.mjs')).href);
  await assert.rejects(planStopHook(project, { remove: true }), /could not be read as JSON, so the Stop hook was not changed/);
});

test('--uninstall --target leaves a different skill called explore where it is', async () => {
  const { dir } = await sandbox();
  const skills = path.join(dir, 'home', 'skills'), other = path.join(skills, 'explore');
  await mkdir(other, { recursive: true });
  await writeFile(path.join(other, 'SKILL.md'), '---\nname: explore-the-web\ndescription: Someone else\'s skill.\n---\n');
  const { uninstall } = await import(pathToFileURL(path.join(skill, 'scripts/install.mjs')).href);
  await assert.rejects(uninstall({ target: skills }), /is not an Explore skill/);
  assert.deepEqual(await readdir(other), ['SKILL.md'], 'nothing was moved');
  await assert.rejects(readdir(path.join(dir, 'home', '.explore-install')), 'no backup folder either');
});

// A listed file in the source that is a link, or sits in a linked folder, is refused rather than read through.
test('an install refuses a package file that is a link and copies nothing', async t => {
  const { dir, project } = await sandbox();
  const source = await packageAt(dir, '0.2.0');
  const outside = path.join(dir, 'outside'); await mkdir(outside); await writeFile(path.join(outside, 'LICENSE'), 'not ours\n');
  await rm(path.join(source, 'LICENSE'));
  try { await symlink(path.join(outside, 'LICENSE'), path.join(source, 'LICENSE'), 'file'); } catch (error) { t.skip(`file links cannot be made here (${error.code})`); return; }
  const result = await install(source, project);
  assert.equal(result.code, 1); assert.match(result.stderr, /LICENSE is a link or not a plain file, so nothing was changed/);
  await assert.rejects(readdir(path.join(project, '.agents')), 'nothing was installed');
});

test('an install refuses package files in a linked folder', async t => {
  const { dir, project } = await sandbox();
  const source = await packageAt(dir, '0.2.0'), moved = path.join(dir, 'moved-assets');
  await rename(path.join(source, 'assets'), moved);
  try { await symlink(moved, path.join(source, 'assets'), 'junction'); } catch (error) { t.skip(`links cannot be made here (${error.code})`); return; }
  const result = await install(source, project);
  assert.equal(result.code, 1); assert.match(result.stderr, /assets\/.* is a link or not a plain file/);
  await assert.rejects(readdir(path.join(project, '.agents')), 'nothing was installed');
});

// #147: the destination is compared with the source as the file system names them, and an installed copy's links
// are never followed when deciding whether it is up to date.
test('a destination inside the source through a link or other letter case is refused; a link in an installed copy is not followed', async t => {
  const { dir, project } = await sandbox();
  const source = await packageAt(dir, '0.2.0');
  const { install: run } = await import(pathToFileURL(path.join(source, 'scripts/install.mjs')).href);
  const linked = path.join(dir, 'linked-source');
  let links = true;
  try { await symlink(source, linked, 'junction'); } catch { links = false; }
  if (links) await assert.rejects(run({ source, target: linked }), /cannot be inside the source/, 'a link to the source');
  if (process.platform === 'win32') await assert.rejects(run({ source, target: source.toUpperCase() }), /cannot be inside the source/, 'the source in other letter case');
  await assert.rejects(readdir(path.join(source, 'explore')), 'nothing was copied into the source');
  if (!links) { t.skip('links cannot be made here'); return; }
  // An installed copy holding a link to a folder elsewhere: never read through, so the copy is not up to date and is replaced.
  assert.equal((await install(source, project)).code, 0);
  const outside = path.join(dir, 'outside'); await mkdir(outside); await writeFile(path.join(outside, 'secret.txt'), 'kept');
  await symlink(outside, path.join(installed(project), 'linked'), 'junction');
  const result = await install(source, project, '--update');
  assert.equal(result.code, 0, result.stderr); assert.match(result.stdout, /Updated Explore/);
  assert.deepEqual(await readdir(installed(project)).then(names => names.includes('linked')), false);
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'kept');
});

test('a briefly refused rename is retried; a real error is not', async () => {
  const { renameWithRetry } = await import('../skills/explore/scripts/files.mjs');
  const code = process.platform === 'win32' ? 'EPERM' : 'EBUSY';
  let calls = 0;
  await renameWithRetry('a', 'b', { move: async () => { if (++calls < 3) throw Object.assign(new Error('busy'), { code }); } });
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(renameWithRetry('a', 'b', { move: async () => { calls++; throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } }), /gone/);
  assert.equal(calls, 1);
});
