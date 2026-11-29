import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { install } from '../skills/explore/scripts/install.mjs';
import { packageFiles } from '../skills/explore/scripts/doctor.mjs';

// TEST-1 (#300): the skill's scripts import the browser modules in assets/*.js. Node decides whether a .js
// file is an ES module from the nearest package.json, so without one of its own the installed skill took the
// host repository's: a "commonjs" host crashed with a SyntaxError and a typeless one printed a warning on
// every command. These projects live in the system temporary folder, outside this repository, because this
// repository's own package.json says "type": "module" and would hide the problem.
const hosts = ['claude', 'codex', 'copilot'];
const hostPackages = { commonjs: { name: 'host', type: 'commonjs' }, typeless: { name: 'host' }, empty: {}, none: null };

async function hostProject(t, packageJson) {
  const project = await mkdtemp(path.join(os.tmpdir(), 'explore-host-'));
  t.after(() => rm(project, { recursive: true, force: true, maxRetries: 5 }));
  if (packageJson) await writeFile(path.join(project, 'package.json'), JSON.stringify(packageJson) + '\n');
  return project;
}
const node = (project, script, ...args) => spawnSync(process.execPath, [script, ...args], { cwd: project, encoding: 'utf8', timeout: 30000 });
function assertClean(result, label) {
  assert.equal(result.status, 0, `${label} exits 0; stderr: ${result.stderr}`);
  assert.doesNotMatch(result.stderr, /SyntaxError|MODULE_TYPELESS_PACKAGE_JSON/, label);
  assert.equal(result.stderr, '', `${label} writes nothing to stderr`);
}

test('the skill package declares its own module type, and the doctor checks for it', async () => {
  assert.equal(JSON.parse(await readFile(path.resolve('skills/explore/package.json'), 'utf8')).type, 'module');
  assert.ok(packageFiles.includes('package.json'));
});

const described = { commonjs: 'a CommonJS', typeless: 'a typeless', empty: 'an empty', none: 'no' };
for (const [kind, packageJson] of Object.entries(hostPackages)) {
  test(`an installed copy runs cleanly in a host project with ${described[kind]} package.json`, async t => {
    const project = await hostProject(t, packageJson);
    for (const host of hosts) {
      const { target: installed } = await install({ project, host }), label = `${kind} host, ${host}:`;
      const doctor = node(project, path.join(installed, 'scripts/cli.mjs'), 'doctor', '--workspace', project);
      assertClean(doctor, `${label} doctor`);
      const diagnosis = JSON.parse(doctor.stdout);
      assert.equal(diagnosis.checks.find(check => check.name === 'package').status, 'ok', `${label} the package is complete`);
      assertClean(node(project, path.join(installed, 'scripts/validate.mjs'), '--workspace', project), `${label} validate`);
      assertClean(node(project, path.join(installed, 'scripts/cli.mjs'), '--help'), `${label} cli --help`);
      assertClean(node(project, path.join(installed, 'scripts/server.mjs'), '--help'), `${label} server --help`);
    }
  });
}

test('a server started from a copy in a CommonJS host serves the app but not the package file', async t => {
  const project = await hostProject(t, hostPackages.commonjs);
  const { target: installed } = await install({ project, host: 'claude' });
  const child = spawn(process.execPath, [path.join(installed, 'scripts/server.mjs'), '--workspace', project, '--port', '0'], { cwd: project });
  const exited = once(child, 'exit');
  try {
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr += chunk; });
    // A server that never says it is ready fails the test quickly instead of hanging it.
    const address = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`The server did not start within 15 seconds: ${stdout}${stderr}`)), 15000);
      child.stdout.on('data', chunk => { stdout += chunk; const found = stdout.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/); if (found) { clearTimeout(timer); resolve(found[1]); } });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`The server exited with ${code}: ${stderr}`)); });
    });
    assert.equal((await fetch(`${address}/`)).status, 200);
    assert.equal((await fetch(`${address}/package.json`)).status, 404);
    assert.equal(stderr, '');
  } finally {
    // Stop the server before the temporary project is removed; Windows will not delete a folder in use.
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await exited; }
  }
});
