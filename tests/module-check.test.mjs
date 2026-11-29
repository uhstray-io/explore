import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// scripts/module-check.mjs parses and links every module without running it (#303).
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const checker = path.join(root, 'scripts', 'module-check.mjs');
const run = folder => exec(process.execPath, ['--experimental-vm-modules', '--no-warnings', checker, folder], { cwd: root }).then(result => ({ code: 0, ...result }), error => error);
async function scratch(files) {
  await mkdir(path.join(root, '.test-output'), { recursive: true });
  const folder = await mkdtemp(path.join(root, '.test-output', 'module-check-'));
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(folder, name), text);
  return folder;
}

test('modules that parse and link pass, including one that touches the DOM at load without being run', async () => {
  const folder = await scratch({
    'dom.js': "export const button = document.querySelector('button'); throw new Error('top-level code must not run');\n",
    'uses.mjs': "import { button } from './dom.js';\nimport { readFile } from 'node:fs/promises';\nimport path from 'node:path';\nexport { button, readFile, path };\n",
  });
  const result = await run(folder);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
});

test('a syntax error is reported with the file, in Node\'s own words', async () => {
  const folder = await scratch({ 'fine.mjs': 'export const a = 1;\n', 'broken.mjs': 'export const = ;\n' });
  const result = await run(folder);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /broken\.mjs/);
  assert.match(result.stderr, /SyntaxError/);
  assert.doesNotMatch(result.stderr, /fine\.mjs/);
});

test('an import of a name that the module does not export is reported, naming the importer', async () => {
  const folder = await scratch({ 'lib.js': 'export const real = 1;\n', 'user.js': "import { notARealExport } from './lib.js';\nexport { notARealExport };\n" });
  const result = await run(folder);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /user\.js/);
  assert.match(result.stderr, /notARealExport/);
});

test('a missing named export of a node: builtin is reported too', async () => {
  const folder = await scratch({ 'builtin.mjs': "import { notAFunction } from 'node:fs';\nexport { notAFunction };\n" });
  const result = await run(folder);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /builtin\.mjs/);
  assert.match(result.stderr, /notAFunction/);
});

test('an import of a missing file is reported, naming the importer', async () => {
  const folder = await scratch({ 'importer.mjs': "import './gone.mjs';\n" });
  const result = await run(folder);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /importer\.mjs/);
  assert.match(result.stderr, /gone\.mjs/);
});

test('the repository itself links cleanly', async () => {
  const result = await exec(process.execPath, ['--experimental-vm-modules', '--no-warnings', checker, 'scripts', 'tests', 'skills/explore'], { cwd: root }).then(output => ({ code: 0, ...output }), error => error);
  assert.equal(result.code, 0, result.stderr);
});
