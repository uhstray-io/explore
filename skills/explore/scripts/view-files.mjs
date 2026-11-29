// @ts-check
// Writing a map's generated views (views.mjs renders them) into its folder: README.md and one file per idea in nodes/
// (CORE-7, #198). The Store decides when; this decides how, and why a write failed.
import { mkdir, readFile, readdir, rm, lstat } from 'node:fs/promises';
import path from 'node:path';
import { replaceFile, folderRefusal, readPlainFile, refusalText } from './files.mjs';
import { isGeneratedNodeView } from './views.mjs';
import { validId as isExploreId } from './map-validation.mjs';

// The generated view of one idea in a map's nodes/ folder, or null when its ID is not an Explore ID. A pulled
// map.json may carry any string as an ID, and the file must never land outside that folder (SEC-1).
function viewFile(folder, nodeId) {
  const file = path.join(folder, `${nodeId}.md`);
  return isExploreId(nodeId) && path.dirname(file) === folder ? file : null;
}
// The name of a generated idea view in nodes/: what startup sweeps temporary files for.
export const viewName = /^node-[a-z0-9-]+\.md$/;
// A name any idea's view may have (an Explore ID and .md): only such a file, carrying the generated-view note, is removed
// as stale.
const isViewName = name => name.endsWith('.md') && isExploreId(name.slice(0, -3));
// Whether a view file already holds exactly this text. Only a plain file of the right size is read: a cloned view that
// is a link, a FIFO or a device (one linked to /dev/zero would never finish) counts as changed, so it is written.
async function viewOnDisk(file, text) {
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile() || info.size !== Buffer.byteLength(text)) return false;
  return readFile(file, 'utf8').then(onDisk => onDisk === text, () => false);
}
// ` (ENOSPC)` for an error with a system code, or ''.
export const systemCode = error => (typeof error?.code === 'string' && /^E[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : '');
// Why a map's views could not be written, safe to show anyone: the view that failed, named by its idea, and the
// error's code. Never the error's message, which for a file can hold its absolute path (SEC-12).
export function viewFailure(error) {
  if (error?.refused) return `${error.view} is ${refusalText(error.refused)}, so Explore wrote no views into it; replace it with a real folder`;
  const code = systemCode(error);
  if (error?.view) return `${error.view} could not be written${code}`;
  return code ? `a view could not be written${code}` : 'part of this map cannot be shown in its views';
}
// Writes `views` into the map folder `dir` and resolves each node view's text as written, by idea ID.
// An idea whose ID is not an Explore ID gets no view (validate reports it as invalid-id); the others still do.
// A write that fails says which view it was (`view`), for viewFailure.
// A node view is written only when its text changed (CORE-2), so moving one idea changes map.json and README.md
// alone, and a Git merge conflicts only where content does. `known` is the text last written, by idea ID;
// without it, as on the first write since start, the file on disk is compared instead, which also replaces views
// an older Explore stamped with a revision. README.md names the revision and is written last, every time.
// A map folder or nodes/ that is a link, which a collaborator can commit, is never written through: no view is
// written and the map is listed with the reason (SEC-2). Each view replaces its file by a rename, so a view
// file that is a link is replaced, not followed.
export async function writeViewFiles(dir, map, views, known) {
  const nodes = path.join(dir, 'nodes');
  const naming = view => error => { throw Object.assign(error, { view }); };
  const written = new Map();
  for (const [folder, view] of [[dir, 'the map folder'], [nodes, 'the nodes folder']]) {
    const refused = await folderRefusal(folder).catch(naming(view));
    if (refused) throw Object.assign(new Error(`${view} is ${refused}`), { view, refused });
  }
  await mkdir(nodes, { recursive: true }).catch(naming('the nodes folder'));
  for (const [id, text] of views.nodes) {
    const file = viewFile(nodes, id);
    if (!file) continue;
    const same = known ? known.get(id) === text : await viewOnDisk(file, text);
    if (!same) await replaceFile(file, text).catch(naming(`the view of ${id}`));
    written.set(id, text);
  }
  // Views of ideas that no longer exist, after a restart or restore, are removed; map.json is the source. Any Explore
  // ID may name one, not only node-…, but only a file that carries the generated-view note is removed (#152).
  const current = new Set(map.nodes.map(n => `${n.id}.md`));
  for (const name of await readdir(nodes)) {
    if (!isViewName(name) || current.has(name)) continue;
    const head = await readPlainFile(path.join(nodes, name), { head: 8192 });
    if (head && isGeneratedNodeView(head.toString('utf8'))) await rm(path.join(nodes, name), { force: true });
  }
  await replaceFile(path.join(dir, 'README.md'), views.readme).catch(naming('the map’s README'));
  return written;
}
