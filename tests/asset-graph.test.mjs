import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { servedAssets } from '../skills/explore/scripts/asset-graph.mjs';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { packageFiles } from '../skills/explore/scripts/doctor.mjs';
import { testRoot } from './helpers/temp.mjs';

test('the served assets are the page, what it links and every module it imports (#224)', () => {
  const served = servedAssets();
  for (const file of ['index.html', 'app.js', 'graph.js', 'question-clicks.js', 'export-dialog.js', 'viewer-picker.js', 'favicon.svg', 'app.css']) assert.ok(served.includes(file), file);
  // The exported viewer's template and styles, and a module only scripts import, are not the app's.
  for (const file of ['viewer-page.js', 'viewer.css', 'runtime-folders.js', 'prototype.js']) assert.ok(!served.includes(file), file);
});

test('every import specifier in a served module is one the graph follows (#224)', async () => {
  const served = new Set(servedAssets());
  for (const file of served.size ? [...served].filter(name => name.endsWith('.js')) : []) {
    const text = await readFile(path.resolve('skills/explore/assets', file), 'utf8');
    for (const [, specifier] of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"][^'"]+['"])/g)) {
      const match = /^(['"])\.\/([\w-]+\.js)\1$/.exec(specifier);
      assert.ok(match, `${file}: ${specifier} is not a ./name.js specifier`);
      assert.ok(served.has(match[2]), `${file}: ${specifier} is not served`);
    }
  }
});

test('servedAssets follows static and on-first-use imports, and lists a missing file without its imports', async () => {
  await mkdir(testRoot, { recursive: true });
  const folder = await mkdtemp(path.join(testRoot, 'asset-graph-'));
  const files = {
    'index.html': '<link rel="icon" href="/icon.svg"><link rel="stylesheet" href="/look.css"><script type="module" src="/main.js"></script><a href="https://example.com/x.js">x</a>',
    'main.js': "import { a } from './a.js';\nconst later = () => import('./later.js');",
    'a.js': "export { b } from './b.js';", 'b.js': '', 'later.js': "import './gone.js'; import { c } from './c.js';", 'c.js': '',
    'unused.js': "import { d } from './d.js';", 'd.js': '',
  };
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(folder, name), text);
  // gone.js is imported but missing: listed, so the doctor reports it.
  assert.deepEqual(servedAssets(folder), ['a.js', 'b.js', 'c.js', 'gone.js', 'icon.svg', 'index.html', 'later.js', 'look.css', 'main.js']);
  await unlink(path.join(folder, 'a.js'));
  assert.ok(servedAssets(folder).includes('a.js') && !servedAssets(folder).includes('b.js'), 'a missing module is listed; its imports are unknown');
});

test('the server serves exactly the served assets and answers 404 for any other file in assets', async () => {
  await mkdir(testRoot, { recursive: true });
  const app = await startServer({ workspace: await mkdtemp(path.join(testRoot, 'assets-')), port: 0 });
  try {
    for (const file of servedAssets()) assert.equal((await fetch(`${app.address}/${file}`)).status, 200, `${file} is served`);
    const others = (await readdir(path.resolve('skills/explore/assets'))).filter(file => !servedAssets().includes(file));
    assert.ok(others.includes('viewer-page.js'));
    for (const file of [...others, 'prototype.js', '..%2Fscripts%2Fserver.mjs', 'scripts/server.mjs']) assert.equal((await fetch(`${app.address}/${file}`)).status, 404, `${file} is not served`);
  } finally { await app.close(); }
});

test('the doctor checks every served asset and every asset a script imports', async () => {
  for (const file of servedAssets()) assert.ok(packageFiles.includes(`assets/${file}`), file);
  const scripts = path.resolve('skills/explore/scripts');
  for (const name of (await readdir(scripts)).filter(file => file.endsWith('.mjs'))) {
    for (const [, file] of (await readFile(path.join(scripts, name), 'utf8')).matchAll(/'\.\.\/assets\/([\w-]+\.js)'/g)) assert.ok(packageFiles.includes(`assets/${file}`), `${name} imports ${file}`);
  }
  for (const file of ['assets/viewer-page.js', 'assets/viewer.css']) assert.ok(packageFiles.includes(file));
});
