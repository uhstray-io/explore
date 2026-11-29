// @ts-check
import { plural } from './text.js';

// How saved versions are named, what an undo would undo, and what a restore would change (E1, E2).
// Version history in plain words. The first label of a change describes it best.
const versionWords = {
  activated: 'Chose to explore', renamed: 'Idea renamed', answered: 'Answer saved', result: 'Agent result', suggested: 'Direction added',
  accepted: 'Finding accepted', revised: 'Premise revised', 'revision-suggested': 'Changed premise added', cancelled: 'Exploration stopped',
  failed: 'Exploration could not finish', 'stale-result': 'Result kept for review', 'job-queued': 'Help requested', 'job-result': 'Help received', released: 'Work returned to the queue',
  'job-cancelled': 'Help stopped', 'version-restored': 'Restored an earlier version', 'branch-restored': 'Restored one branch', 'map-merged': 'Merged from Git',
  'change-undone': 'Undid a change', linked: 'Connection added', unlinked: 'Connection removed', 'answer-state-set': 'Certainty changed',
  'answer-deferred': 'Question saved for later', 'before-outside-change': 'Before a pull or branch switch',
  preserved: 'Kept before a pull', 'repeat-stopped': 'Repeat stopped', 'example-created': 'Example created',
  'answer-changed': 'Answer changed', 'outcome-recorded': 'Outcome recorded', 'disprove-if-set': 'Assumption note changed', 'thought-added': 'Thought added to the inbox',
  'thought-edited': 'Thought edited', 'thought-discarded': 'Thought discarded', 'thought-placed': 'Thought placed', 'answer-reworded': 'Answer reworded',
  reaffirmed: 'Finding still holds', cleared: 'Finding no longer relevant',
  'branch-restarted': 'Branch restarted', 'before-restart': 'Before a restart', 'map-imported': 'Map imported', 'glossary-added': 'Glossary term added',
  'guidance-changed': 'Goal and mode changed', 'glossary-edited': 'Glossary term edited', 'glossary-removed': 'Glossary term removed', 'glossary-accepted': 'Glossary term accepted',
  'glossary-dismissed': 'Proposed term dismissed', 'done-when-set': 'Stopping point set', 'map-recovered': 'Recovered from a version',
  // Requests to look at a branch, from before #365 folded them into discussions: older versions still name them.
  'assignment-requested': 'Someone asked to look at a branch', 'assignment-taken': 'Request taken', 'assignment-passed': 'Request passed on', 'assignment-done': 'Request marked done',
  'proposal-reviewed': 'Agent work reviewed', 'adr-saved': 'Decision record saved', 'alternative-suggested': 'What-if alternative added',
  'alternative-preferred': 'Current direction chosen', commented: 'Comment added', 'project-brief-edited': 'Project context edited',
  'project-brief-approved': 'Project context approved', 'project-brief-discarded': 'Project context draft discarded', 'project-brief-cleared': 'Project context cleared',
  'discussion-resolved': 'Discussion resolved', 'discussion-reopened': 'Discussion reopened', 'discussion-passed': 'Discussion passed on',
};
export function versionLabel(version) {
  if (version.name) return version.name;
  const label = (version.labels || []).find(item => Object.hasOwn(versionWords, item));
  // The idea it changed, from the version's own snapshot (#256); older versions name none, as before.
  const idea = version.ideaTitle ? ` · ${version.ideaTitle}` : version.ideaCount > 1 ? ` · ${version.ideaCount} ideas` : '';
  return `${label ? versionWords[label] : 'Saved change'}${idea}`;
}

// Undo goes back to the version before my latest change. Anything saved after it, such as work
// merged from someone else, is undone too, so it is named for the user to confirm. Pressing Undo
// again steps further back: each earlier undo cancels the change it undid. Copies kept around a
// pull are bookkeeping, never a change to undo. Without any change of mine, the latest change counts.
const keptCopies = new Set(['before-outside-change', 'preserved']);
const passed = labels => labels.some(label => keptCopies.has(label));
function findUndo(versions, me) {
  const cancelled = new Set();
  let pending = 0;
  for (let index = 0; index < versions.length; index++) {
    const version = versions[index], labels = version.labels || [];
    if (passed(labels) || (me && version.author !== me)) continue;
    if (labels.includes('change-undone')) { pending += 1; continue; }
    if (pending) { pending -= 1; cancelled.add(version.id); continue; }
    const target = versions[index + 1];
    // An older Explore saved decision records into the project (`adr-saved`, removed by #360). Undoing past one would
    // drop the draft's record of its file while the file stays, so Undo stops there, as it did then.
    if (!target || versions.slice(0, index + 1).some(other => (other.labels || []).includes('adr-saved'))) return null;
    const alsoUndone = versions.slice(0, index).filter(other => !cancelled.has(other.id) && other.author !== me
      && !passed(other.labels || []) && !(other.labels || []).includes('change-undone'));
    return { target, undoing: version, alsoUndone };
  }
  return undefined;
}
// The versions Undo depends on for `me`: those findUndo walks (my own, down to the change it undoes) and its target.
// Removing any other version cannot change what my Undo does. With no `me`, everything down to the target.
export function undoDependencies(versions, me) {
  const undo = findUndo(versions, me);
  // No target: the walk still looked at every version it could use, so all of those stay.
  if (!undo) return me ? versions.filter(version => version.author === me) : versions;
  const end = versions.indexOf(undo.target);
  return versions.slice(0, end + 1).filter(version => !me || version.author === me || version === undo.target);
}
export function undoTarget(versions, me) {
  const mine = me ? findUndo(versions, me) : undefined;
  if (mine !== undefined) return mine;
  return findUndo(versions, null) ?? null;
}

// Words in a list: "a", "a and b", "a, b and c"; `withAlso` leads with ", with" when there are any.
const listWords = parts => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '');
export const withAlso = parts => { const shown = parts.filter(Boolean); return shown.length ? `, with ${listWords(shown)}` : ''; };
// What a restart or a branch restore removes beside the ideas themselves: every discussion on them (a request saved
// before #365 counts as one), saying how many are still open. Both previews use these words.
export const peopleRemovedWords = removed => [
  removed?.discussions && `${plural(removed.discussions, 'discussion')}${removed.openDiscussions && removed.openDiscussions < removed.discussions ? ` (${removed.openDiscussions} still open)` : ''}`];
export function restoreSummary({ counts, reopened, queuedCancelled = 0 }, { undo = false } = {}) {
  const verb = undo ? 'Undoing' : 'Restoring';
  const parts = [
    counts.titleChanged && 'renames the map',
    counts.originalIdeaChanged && 'changes the original idea',
    counts.nodesRemoved && `removes ${plural(counts.nodesRemoved, 'idea')}`,
    counts.nodesAdded && `brings back ${plural(counts.nodesAdded, 'idea')}`,
    counts.nodesChanged && `changes ${plural(counts.nodesChanged, 'idea')}`,
    counts.linksRemoved && `removes ${plural(counts.linksRemoved, 'connection')}`,
    counts.linksAdded && `brings back ${plural(counts.linksAdded, 'connection')}`,
    counts.termsChanged && `changes the glossary`,
    counts.thoughtsChanged && 'changes the earlier thoughts',
    (counts.discussionsChanged || counts.assignmentsChanged) && 'changes discussions', // Including requests saved before #365.
    counts.briefChanged && 'changes the project context',
    counts.reviewsChanged && 'changes agents\' suggestions or your reviews of them',
    counts.guidanceChanged && 'changes the goal and mode',
  ].filter(Boolean);
  const changes = parts.length ? `${verb} ${listWords(parts)}.` : `${verb} changes no ideas or connections.`;
  const reopens = reopened.length ? ` It reopens ${plural(reopened.length, 'finished branch', 'finished branches')}.` : '';
  const cancels = queuedCancelled ? ` It cancels ${plural(queuedCancelled, 'queued exploration')}.` : '';
  return `${changes}${reopens}${cancels} Nothing is explored until you choose Retry, and you can undo ${undo ? 'this too' : 'the restore'}.`;
}
