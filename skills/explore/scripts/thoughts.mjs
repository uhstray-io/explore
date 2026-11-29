// What is left of the thought inbox (K8), which #371 replaced with Jot a direction. An old map can still carry open
// thoughts, each of which the user can add as an inactive direction once, and ideas' notes placed from the inbox,
// which stay the user's own context in packets and views.
import { addDirection } from './directions.mjs';
import { markdownText } from '../assets/workspace-view.js';
import { notesOf, openThoughts, thoughtTitle } from '../assets/jot.js';

class ThoughtProblem extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (condition, message, status) => { if (!condition) throw new ThoughtProblem(message, status); };

export const thoughtActions = {
  // An old open thought becomes an inactive direction under the idea given, as Add a direction makes one: its first
  // line is the title and the whole thought the body; a title the idea already has a direction for is refused. The
  // thought is then placed, so it is added only once. User-only.
  'add-thought': { target: 'node', apply: ({ map, node, input, store }) => {
    const thought = (Array.isArray(map.inbox) ? map.inbox : []).find(item => item?.id === input.thoughtId);
    need(thought, 'Thought not found.', 404);
    need(openThoughts(map).includes(thought), 'This thought was already added or set aside.', 409);
    const child = addDirection(store, map, node, { title: thoughtTitle(thought.text), body: thought.text }, { detail: 'An earlier thought became a direction; not yet activated.', unique: true });
    Object.assign(thought, { state: 'placed', placedAt: new Date().toISOString(), placement: { action: 'new-branch', nodeId: child.id } });
  } },
};

// Branch packets carry an idea's newest notes within 1,500 characters, each at most 600 and marked when shortened,
// labelled as the user's own; the rest are counted. Node Markdown lists them all.
export function notesForPacket(node) {
  const notes = notesOf(node), kept = [];
  let used = 0;
  for (const note of [...notes].reverse()) {
    const text = note.text.length > 600 ? `${note.text.slice(0, 600)}\n[Shortened; read --section notes for the full text.]` : note.text;
    if (kept.length && used + text.length > 1500) break;
    kept.unshift({ text }); used += text.length;
  }
  return kept.length ? { userNotes: kept, ...(kept.length < notes.length ? { omittedNotes: notes.length - kept.length } : {}) } : {};
}
export const notesInstruction = 'selected.userNotes are the user\'s own notes on this idea: context they want considered, not findings or answers.';
export function noteLines(node) {
  const notes = notesOf(node);
  return notes.length ? ['', '## Your notes', '', '_The user\'s own notes, not findings._', '', ...notes.map(note => `- ${markdownText(note.text)}`)] : [];
}
