// @ts-check
// Map tools (#351): a launcher of one-line rows in three groups (Review, Write up, Share), each row opening its own
// dialog. A tool that cannot apply to the map is hidden, with a one-line note in its place: the answer reviews and the
// handoff until an answer is saved, Sources until an idea cites one, and Assumptions while the register is empty.
// Glossary, Project brief, Export and Answer in a file always show. The command palette offers the rows that show.
import { agreedTerms, proposedTerms } from './glossary.js';
import { assumptionRegister } from './assumptions.js';
import { sourceLibrary } from './sources.js';
import { offeredAnswers } from './challenge.js';
import { openQuestionsForFile } from './answer-file.js';
import { projectBriefOf } from './project-brief.js';
import { handoffsOf } from './handoff.js';
import { plural } from './text.js';

// Each row's button ID and the notes that stand in for hidden rows, in the order the dialog lists them.
export const toolGroups = [
  { label: 'Review', rows: ['review-open', 'assumptions-open', 'sources-open', 'glossary-open'] },
  { label: 'Write up', rows: ['handoff-open', 'project-brief-open'] },
  { label: 'Share', rows: ['export-open', 'answer-file-open'] },
];

// What Map tools shows for `map`: { rows: { [buttonId]: { shown, count } }, notes: { [noteId]: shown } }. Counts are
// short words for the row ('' for none). Pure; null (no map open) hides everything.
export function mapToolsState(map) {
  if (!map) return null;
  const answers = offeredAnswers(map).length, assumptions = assumptionRegister(map).length, sources = sourceLibrary(map).length;
  const agreed = agreedTerms(map).length, proposed = proposedTerms(map).length, open = openQuestionsForFile(map).reduce((sum, group) => sum + group.questions.length, 0);
  const brief = projectBriefOf(map), accepted = handoffsOf(map).items.filter(entry => entry.item.review === 'accepted').length;
  const row = (shown, count = '') => ({ shown, count });
  return {
    rows: {
      'review-open': row(answers > 0, plural(answers, 'saved answer')),
      'assumptions-open': row(assumptions > 0, plural(assumptions, 'entry', 'entries')),
      'sources-open': row(sources > 0, plural(sources, 'source')),
      'glossary-open': row(true, [agreed ? plural(agreed, 'agreed term') : 'No terms yet', proposed ? `${proposed} proposed` : ''].filter(Boolean).join(' · ')),
      'handoff-open': row(answers > 0, accepted ? `${accepted} accepted` : ''),
      'project-brief-open': row(true, brief.draft ? 'Draft to review' : brief.approved ? 'Approved' : ''),
      'export-open': row(true),
      'answer-file-open': row(true, open ? plural(open, 'open question') : 'No open questions'),
    },
    notes: { 'tools-note-answers': answers === 0, 'tools-note-handoff': answers === 0, 'tools-note-assumptions': assumptions === 0, 'tools-note-sources': sources === 0 },
  };
}

// Shows `mapToolsState(map())` in the dialog: rows and notes hidden or shown, and each row's count. `render()` runs when
// the map changes while it is open and before the command palette lists what it offers; `show()` is the one way Map
// tools opens (its button, and "← Map tools" in a dialog it opened), drawing it first so it never shows stale rows.
export function mapToolsLauncher({ $, map }) {
  const render = () => {
    const shown = mapToolsState(map());
    $('#tools-list').hidden = !shown; if (!shown) return;
    for (const [id, { shown: visible, count }] of Object.entries(shown.rows)) {
      const row = $(`#${id}`); row.hidden = !visible;
      const words = row.querySelector('.tool-count'); if (words && words.textContent !== count) words.textContent = count;
    }
    for (const [id, visible] of Object.entries(shown.notes)) $(`#${id}`).hidden = !visible;
  };
  const show = () => {
    if (!map()) return false;
    render(); const dialog = $('#tools-dialog'); if (!dialog.open) dialog.showModal();
    return true;
  };
  return { render, show, mapChanged() { if ($('#tools-dialog').open) render(); } };
}
