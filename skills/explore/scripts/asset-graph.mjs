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
  while (queue.length) for (const [, , name] of read(queue.shift()).matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\.\/([\w-]+\.js)\1/g)) add(name);
  return [...found].sort();
}
