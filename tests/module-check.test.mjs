import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testDirectory } from './helpers/temp.mjs';
import { unusedImports } from '../scripts/unused-imports.mjs';

// scripts/module-check.mjs parses and links every module without running it (#303).
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const checker = path.join(root, 'scripts', 'module-check.mjs');
const run = folder => exec(process.execPath, ['--experimental-vm-modules', '--no-warnings', checker, folder], { cwd: root }).then(result => ({ code: 0, ...result }), error => error);
async function scratch(files) {
  const folder = await testDirectory('module-check-');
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

test('an imported name the module never uses is reported; a use in code, a spread or an export counts, a comment does not (#208)', async () => {
  const folder = await scratch({
    'lib.mjs': 'export const a = 1, b = [2], c = 3, d = 4, e = 5;\nexport default 6;\n',
    'unused.mjs': "import six, { a, b as list, c, d } from './lib.mjs';\nimport * as all from './lib.mjs';\n// c is only named in a comment.\n/* so is d */\nexport const sum = a + [...list].length + all.e + six.valueOf() + d.toString().length * 0 + obj().d;\nconst obj = () => ({ d: 1 });\n",
    'clean.mjs': "import { e } from './lib.mjs';\nexport { e };\n",
  });
  const result = await run(folder);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /unused\.mjs: imports c but never uses it/);
  assert.doesNotMatch(result.stderr, /clean\.mjs/);
});

test('a /* inside a string does not start a comment, and an import line inside a template is not an import (#451 review)', () => {
  assert.deepEqual(unusedImports("import { x } from './a.mjs';\nconst glob = 'src/*.md';\nexport const y = x(glob);\n/* note */\n"), []);
  assert.deepEqual(unusedImports("import { x } from './a.mjs';\nexport const source = `\nimport { x } from './a.mjs';\n`;\n"), ['x']);
  assert.deepEqual(unusedImports("import { x, z } from './a.mjs';\nexport const s = `${x}`, re = /'z/;\n"), ['z']);
  assert.deepEqual(unusedImports("import { x } from './a.mjs';\nexport const s = \"x\"; // x\n"), ['x']);
});

test('the repository itself links cleanly', async () => {
  const result = await exec(process.execPath, ['--experimental-vm-modules', '--no-warnings', checker, 'scripts', 'tests', 'skills/explore'], { cwd: root }).then(output => ({ code: 0, ...output }), error => error);
  assert.equal(result.code, 0, result.stderr);
});
