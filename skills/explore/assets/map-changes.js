// @ts-check
// What the app says when the open map changes underneath it: removed, unreadable, or changed by a pull (H9, I1).
// How the open map differs from the copy the browser shows. Content counts, not the revision
// number alone: a pull can bring the same revision with different content, or an older one.
export function openMapChange(listed, shown) {
  if (!shown) return null;
  if (!listed) return 'removed';
  if (listed.unreadable) return 'unreadable';
  return listed.fingerprint !== shown.fingerprint || listed.revision !== shown.revision ? 'changed' : null;
}

// Plain words for a map Explore cannot open. They never quote the file.
const unreadableReasons = {
  'invalid-utf8': 'the file is damaged', 'conflict-markers': 'unresolved Git conflict', 'invalid-json': 'the file is damaged',
  'unsupported-version': 'saved by a newer Explore', 'invalid-map': 'the file is incomplete', 'too-large': 'the file is too large',
  'invalid-version': 'the file is not a saved version', unreadable: 'the file cannot be read',
};
export const unreadableReason = problem => (Object.hasOwn(unreadableReasons, problem) ? unreadableReasons[problem] : 'it cannot be read');
export function unreadableLabel(problem) { return Object.hasOwn(unreadableReasons, problem) ? `Can't open: ${unreadableReasons[problem]}` : "Can't open this map"; }

// A quiet, one-time note after a pull or branch switch replaced the open map.
export function outsideChangeNote(change, seenAt) {
  if (!change || change.at === seenAt) return null;
  return `Updated from a change outside Explore, for example a pull.${change.preserved ? ' The earlier version was kept.' : ''}`;
}
