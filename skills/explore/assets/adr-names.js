// Decision record names and places (F5, F6), pure, so map validation, the file rules and the app share them. A record's
// file is four digits, then lowercase words joined by hyphens (at most 60), .md, directly in its folder.
import { runtimeFolders } from './runtime-folders.js';

export function adrName(relative, directory = 'docs/adr') {
  if (typeof relative !== 'string' || !relative.startsWith(`${directory}/`)) return null;
  const name = /^(\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md)$/.exec(relative.slice(directory.length + 1))?.[1];
  return name && name.length <= 4 + 1 + 60 + 3 ? name : null;
}
export const adrFileMax = 64 * 1024; // A record's file, at most.
export const adrPath = (number, slug, directory = 'docs/adr') => `${directory}/${String(number).padStart(4, '0')}-${slug}.md`;

// Why a folder cannot hold decision records, or null: plain names relative to the workspace, never Explore's runtime
// (under either name), Git's folder or ideas/, however their names are cased or end.
const neverHere = new Set([...runtimeFolders, '.git']);
export function adrFolderProblem(directory) {
  if (typeof directory !== 'string' || directory.length > 120 || !/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(directory) || directory.split('/').some(part => part === '.' || part === '..')) return 'Name a folder inside the workspace, such as docs/adr.';
  const own = directory.split('/').some((part, i) => { const name = part.toLowerCase().replace(/[. ]+$/, ''); return neverHere.has(name) || (i === 0 && name === 'ideas'); });
  return own ? 'Decision records live outside Explore\'s own folders and Git\'s.' : null;
}
// A recorded ADR's path as its folder and file name, or null when it is not NNNN-name.md directly in a folder an ADR may live in.
export function recordPathParts(relative) {
  if (typeof relative !== 'string') return null;
  const directory = relative.split('/').slice(0, -1).join('/'), name = adrName(relative, directory);
  return name && !adrFolderProblem(directory) ? { directory, name } : null;
}
