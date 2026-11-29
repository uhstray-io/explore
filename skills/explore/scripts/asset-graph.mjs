// @ts-check
// The browser files the app loads, found by following the page and its imports (#224). The server serves only these,
// and the doctor checks them, so a new module needs no list kept by hand, and a file the app never loads (a prototype,
// the viewer's template) is not served.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const assetsDirectory = fileURLToPath(new URL('../assets/', import.meta.url));

// index.html, each same-origin file it names in a src or href ("/name"), and every module those import, statically
// (`from './x.js'`, `import './x.js'`) or on first use (`import('./x.js')`), transitively. Names are flat: assets has no folders. A named
// file that is missing is still listed, so the doctor reports it, and only its own imports go unfollowed.
export function servedAssets(directory = assetsDirectory) {
  const read = name => { try { return readFileSync(path.join(directory, name), 'utf8'); } catch { return ''; } };
  const found = new Set(['index.html']), queue = [];
  const add = name => { if (!found.has(name)) { found.add(name); if (name.endsWith('.js')) queue.push(name); } };
  for (const [, name] of read('index.html').matchAll(/\b(?:src|href)="\/([\w-]+\.(?:js|css|svg))"/g)) add(name);
  while (queue.length) for (const { name } of moduleImports(read(queue.shift()))) add(name);
  return [...found].sort();
}

// The modules one module's source imports: `lazy` for those it imports on first use (`import('./x.js')`).
export function moduleImports(source) {
  return [...source.matchAll(/(?:\bfrom\s*|\b(import)\s*\(\s*|\bimport\s+)(['"])\.\/([\w-]+\.js)\2/g)].map(([, lazy, , name]) => ({ name, lazy: Boolean(lazy) }));
}

// What loading `entry` loads at once: it and every module it imports statically, transitively; first-use imports are
// left out, and listed separately with the module that loads each.
export function startupModules(entry, directory = assetsDirectory) {
  const loaded = new Set([entry]), queue = [entry], lazy = [];
  while (queue.length) {
    const from = queue.shift();
    let source = ''; try { source = readFileSync(path.join(directory, from), 'utf8'); } catch {}
    for (const { name, lazy: later } of moduleImports(source)) {
      if (later) lazy.push({ from, name });
      else if (!loaded.has(name)) { loaded.add(name); queue.push(name); }
    }
  }
  return { loaded: [...loaded].sort(), lazy };
}
