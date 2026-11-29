import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { skillDirectory } from './helpers/paths.mjs';

// CORE-7 (#198): the Store sits on top of the import graph. Feature modules use the map rules, investigation and
// shared helpers directly, so loading any of them never loads the Store.
const scripts = path.join(skillDirectory, 'scripts');
const staticImports = source => [...source.matchAll(/(?:\bfrom\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)].map(match => match[1]);
const dynamicImports = source => [...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
const names = (await readdir(scripts)).filter(name => name.endsWith('.mjs'));
const sources = Object.fromEntries(await Promise.all(names.map(async name => [name, await readFile(path.join(scripts, name), 'utf8')])));
// Every module `name` reaches through static imports, inside scripts/ only (assets are browser modules).
const reach = name => {
  const seen = new Set();
  const walk = file => {
    for (const specifier of staticImports(sources[file] ?? '')) {
      if (!specifier.startsWith('./')) continue;
      const next = specifier.slice(2);
      if (!seen.has(next)) { seen.add(next); walk(next); }
    }
  };
  walk(name);
  return seen;
};

test('only server.mjs imports the Store; the CLI loads it lazily, only for its offline commands', () => {
  const importers = names.filter(name => staticImports(sources[name]).includes('./store.mjs'));
  assert.deepEqual(importers, ['server.mjs']);
  assert.ok(dynamicImports(sources['cli.mjs']).includes('./store.mjs'), 'pending and stats read the saved maps without a server');
  assert.equal(reach('cli.mjs').has('store.mjs'), false, 'starting the CLI never loads the Store');
});

test('the map rules import no Store, registry or feature module, and investigation no Store', () => {
  for (const name of ['map-rules.mjs', 'files.mjs', 'problem.mjs', 'fields.mjs', 'completion.mjs', 'map-validation.mjs'])
    for (const reached of reach(name)) assert.ok(['fields.mjs', 'problem.mjs', 'completion.mjs', 'map-validation.mjs'].includes(reached), `${name} reaches ${reached}`);
  for (const name of ['investigation.mjs', 'transfer.mjs', 'versions.mjs']) assert.equal(reach(name).has('store.mjs'), false, `${name} reaches the Store`);
});
