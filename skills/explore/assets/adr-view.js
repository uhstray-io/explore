// The decision record dialog's markup (F5, F6): what the agent is doing, the draft or update under review, accepted
// drafts with their readiness, gap questions and Save, the recorded ADRs with their status, sources and updates, the
// folder and template, and a new draft's choices. In history, read-only.
import { draftsOf, draftStatusHtml, draftReviewHtml, draftAskHtml, readsWords } from './record-drafts.js';
import { ADR_DRAFT, maxAdrRecords, adrTitleMax, adrName, adrPath } from './adr.js';
import { ADR_QUESTIONS, ADR_UPDATE, adrSettingsOf, adrRecordsOf, adrReadiness } from './adr-process.js';

const four = value => String(value).padStart(4, '0');
const statusWord = status => status[0].toUpperCase() + status.slice(1);
const sameSource = (a, b) => a.nodeId === b.nodeId && (a.questionId ?? null) === (b.questionId ?? null);
// What a source is, in the user's words: the question it answered, or the idea whose findings it is.
function sourceLabel(map, source) {
  const node = map.nodes.find(item => item.id === source.nodeId);
  if (source.questionId) return node?.questions.find(item => item.id === source.questionId)?.text ?? 'A removed question';
  return `${node?.title ?? 'A removed idea'} (findings)`;
}
// A button that shows the idea a source or an advisory is about, while it is still on the map.
const showIdea = (map, esc, nodeId, words = 'Show the idea') => (nodeId && map.nodes.some(node => node.id === nodeId) ? ` <button type="button" class="text-button" data-adr-goto="${esc(nodeId)}">${words}</button>` : '');
// An advisory's key within its draft, so an acknowledgement follows the advisory, not its place in the list.
export const advisoryKey = (itemId, advisory) => `${itemId}|${advisory.kind}|${advisory.nodeId ?? ''}|${advisory.questionId ?? ''}`;

// The path note under Save file: the path, and why it cannot be used yet. Updated in place as the user types.
export function adrPathNote({ number, slug, free, directory = 'docs/adr' }) {
  const path = adrPath(number, slug, directory), valid = !!adrName(path, directory);
  return { path, valid, text: `Path: ${path}${!valid ? ' — use four digits, then lowercase letters, digits and hyphens (at most 60).' : free === false ? ' — a file is already there; choose another number.' : ''}` };
}

// Readiness before Save (F6): blockers keep Save disabled; each advisory is acknowledged before Save. Both link to the
// idea they are about. `ready` says whether Save may be pressed.
export function readinessHtml(map, entry, { esc, live, acknowledged = [] }) {
  const { blockers, advisories } = adrReadiness(map, entry, { outdated: entry.proposal.changed ?? [] });
  const ack = advisory => acknowledged.includes(advisoryKey(entry.item.id, advisory));
  const blocked = blockers.length ? `<div class="state-note warning"><p>Before you can save:</p><ul class="adr-checks">${blockers.map(item => `<li>${esc(item.text)}${showIdea(map, esc, item.nodeId)}</li>`).join('')}</ul></div>` : '';
  const advised = advisories.length ? `<div class="state-note"><p>Check these before you save:</p><ul class="adr-checks">${advisories.map(item => `<li><label class="tools-choice"><input type="checkbox" data-adr-ack="${esc(advisoryKey(entry.item.id, item))}"${ack(item) ? ' checked' : ''}${live ? '' : ' disabled'}> ${esc(item.text)}</label>${showIdea(map, esc, item.nodeId)}</li>`).join('')}</ul></div>` : '';
  return { html: blocked + advised, ready: !blockers.length && advisories.every(ack) };
}

// Gap questions on an accepted draft (F6): ask for them, answer them (kept on the draft, never on an idea), and draft again with the answers.
function gapsHtml(entry, { esc, live, gapAnswers, asking }) {
  const questions = entry.item.gapQuestions ?? [], ids = `data-item="${esc(entry.item.id)}" data-proposal="${esc(entry.proposal.id)}"`;
  if (!questions.length) return live && !asking ? `<button type="button" class="text-button" data-adr-gaps ${ids}>Ask about gaps in the reasoning</button>` : '';
  const one = question => `<li class="adr-gap"><p>${esc(question.text)}</p>${live ? `<label for="adr-gap-${esc(question.id)}" class="visually-hidden">Your answer</label><textarea id="adr-gap-${esc(question.id)}" rows="2" maxlength="4000" data-adr-gap="${esc(question.id)}">${esc(gapAnswers[question.id] ?? question.answer ?? '')}</textarea><button type="button" class="secondary" data-adr-gap-save="${esc(question.id)}" ${ids}>Save answer</button>` : `<p>${question.answer ? esc(question.answer) : 'Not answered.'}</p>`}</li>`;
  return `<p class="form-note">Questions about gaps in the reasoning. Your answers stay with this draft and change no idea.</p><ul class="adr-gaps">${questions.map(one).join('')}</ul>`
    + (live && questions.some(question => question.answer) ? `<button type="button" class="secondary" data-adr-redraft ${ids}>Draft again with your answers</button>` : '');
}

// The open Save preview: a new file (number and name, the exact bytes, Save file), or an update applied in place to a
// Proposed ADR (the file before and after, Apply update). `ready` false keeps Save disabled.
function saveHtml(save, esc, ready = true) {
  if (save.inPlace) {
    const both = `<p class="form-note">Now:</p><pre class="adr-file" tabindex="0" aria-label="The file now">${esc(save.before)}</pre><p class="form-note">After the update:</p><pre class="adr-file" tabindex="0" aria-label="The file after the update">${esc(save.text)}</pre>`;
    if (save.edited) return `<div class="adr-save" id="adr-save"><p class="state-note warning" role="alert">${esc(save.path)} was edited outside Explore, so Explore will not change it. Both versions are shown: decide what to keep there yourself.</p>${both}<div class="brief-actions"><button type="button" class="text-button" data-adr-save-cancel="${esc(save.itemId)}">Close</button></div></div>`;
    return `<div class="adr-save" id="adr-save"><p class="form-note">The update replaces <code>${esc(save.path)}</code>, a Proposed record.</p>${both}<div class="brief-actions"><button type="button" class="primary" data-adr-apply="${esc(save.itemId)}" data-proposal="${esc(save.proposalId)}">Apply update</button><button type="button" class="text-button" data-adr-save-cancel="${esc(save.itemId)}">Cancel</button></div></div>`;
  }
  const note = adrPathNote(save);
  return `<div class="adr-save" id="adr-save"><div class="adr-path"><label for="adr-number">Number</label><input id="adr-number" inputmode="numeric" maxlength="4" value="${esc(four(save.number))}">`
    + `<label for="adr-slug">Name</label><input id="adr-slug" maxlength="60" value="${esc(save.slug)}"></div><p class="form-note" id="adr-path" aria-live="polite">${esc(note.text)}</p>`
    + `<p class="form-note">The exact file, as Save file writes it:</p><pre class="adr-file" tabindex="0" aria-label="The exact file">${esc(save.text)}</pre>`
    + `<div class="brief-actions"><button type="button" class="primary" data-adr-write="${esc(save.itemId)}" data-proposal="${esc(save.proposalId)}"${note.valid && save.free !== false && ready ? '' : ' disabled'}>Save file</button><button type="button" class="text-button" data-adr-save-cancel="${esc(save.itemId)}">Cancel</button></div></div>`;
}

// A status change's preview: the whole file before and after. A file edited outside Explore shows both, and only Close.
function statusPreviewHtml(preview, { esc, record, records }) {
  const both = `<p class="form-note">Now:</p><pre class="adr-file" tabindex="0" aria-label="The file now">${esc(preview.before)}</pre><p class="form-note">After:</p><pre class="adr-file" tabindex="0" aria-label="The file after">${esc(preview.after)}</pre>`;
  if (preview.edited) return `<div class="adr-save" id="adr-status-preview"><p class="state-note warning" role="alert">${esc(preview.path)} was edited outside Explore, so Explore will not change it. Both versions are shown: decide what to keep there yourself.</p>${both}<div class="brief-actions"><button type="button" class="text-button" data-adr-status-cancel>Close</button></div></div>`;
  const earlier = preview.status === 'accepted' && record.supersedes ? records.find(entry => entry.id === record.supersedes) : null;
  return `<div class="adr-save" id="adr-status-preview"><p class="form-note">Only the Status line and the status history change${earlier ? `, and ${four(earlier.number)} ${esc(earlier.title)} becomes Superseded by ${four(record.number)} the same way` : ''}.</p>${both}`
    + `<div class="brief-actions"><button type="button" class="primary" data-adr-status-confirm>${preview.status === 'accepted' ? 'Accept' : 'Deprecate'}</button><button type="button" class="text-button" data-adr-status-cancel>Cancel</button></div></div>`;
}

// Every saved ADR: its number, title, status and file; "Sources changed" (worked out by the server, `map.adrChanges`);
// its sources, each showing its idea; Accept, Deprecate, Draft a successor and Propose an update.
function recordsHtml(map, { esc, live, statusPreview, updating }) {
  const records = adrRecordsOf(map), changes = map.adrChanges ?? {};
  if (!records.length) return '';
  const byId = new Map(records.map(record => [record.id, record]));
  const one = record => {
    const changed = changes[record.id] ?? [], open = live && statusPreview?.adrId === record.id, id = esc(record.id);
    const relation = [record.supersedes && byId.has(record.supersedes) ? `supersedes ${four(byId.get(record.supersedes).number)}` : '', record.supersededBy && byId.has(record.supersededBy) ? `superseded by ${four(byId.get(record.supersededBy).number)}` : ''].filter(Boolean).join(', ');
    const sources = (record.sources ?? []).map(source => `<li>${esc(sourceLabel(map, source))}${changed.some(other => sameSource(other, source)) ? ' <span class="warning">(changed)</span>' : ''}${showIdea(map, esc, source.nodeId, 'Show')}</li>`).join('');
    const canChange = live && !open && (record.status === 'proposed' || record.status === 'accepted');
    const buttons = !canChange ? '' : `<div class="brief-actions">${record.status === 'proposed' ? `<button type="button" class="secondary" data-adr-status="accepted" data-adr-record="${id}">Accept</button>` : `<button type="button" class="secondary" data-adr-successor="${id}">Draft a successor</button>`}`
      + `<button type="button" class="text-button" data-adr-status="deprecated" data-adr-record="${id}">Deprecate</button>${changed.length && !updating ? `<button type="button" class="secondary" data-adr-propose="${id}">Propose an update</button>` : ''}</div>`;
    return `<li class="adr-record" id="adr-record-${id}"><p class="adr-title"><strong>${four(record.number)} ${esc(record.title)}</strong> · <span class="adr-status">${statusWord(record.status)}</span>${relation ? ` · ${relation}` : ''}</p><p class="form-note"><code>${esc(record.path)}</code></p>`
      + (changed.length ? `<p class="state-note warning">Sources changed: ${changed.length === 1 ? 'a record this rests on has' : `${changed.length} records this rests on have`} changed since it was saved. Nothing is asked of your agent until you propose an update.</p>` : '')
      + (sources ? `<details class="adr-sources"><summary>Sources (${record.sources.length})</summary><ul>${sources}</ul></details>` : '') + buttons + (open ? statusPreviewHtml(statusPreview, { esc, record, records }) : '') + '</li>';
  };
  return `<h3 class="section-label" id="adr-records-heading" tabindex="-1">Decision records</h3><ul class="adr-items">${records.map(one).join('')}</ul>`;
}

// The folder and template (F6): shown, and in the live map changed through a small form.
function settingsHtml(map, { esc, live, settings }) {
  const { directory, template } = adrSettingsOf(map);
  const shown = `<p class="form-note">Records are saved to <code>${esc(directory)}/</code>, ${template ? `in the sections of <code>${esc(template.path)}</code>: ${template.headings.map(entry => esc(entry.heading)).join(', ')}` : 'in Explore\'s own sections'}.</p>`;
  const heading = '<h3 class="section-label" id="adr-settings-heading" tabindex="-1">Folder and template</h3>';
  if (!live) return heading + shown;
  if (!settings) return `${heading}${shown}<button type="button" class="text-button" data-adr-settings>Change the folder or template</button>`;
  return `${heading}<div class="adr-settings"><label for="adr-directory">Folder in this workspace</label><input id="adr-directory" maxlength="120" value="${esc(settings.directory)}">`
    + `<label for="adr-template">Your ADR template, if you have one</label><input id="adr-template" maxlength="300" placeholder="docs/templates/adr.md" value="${esc(settings.templatePath)}">`
    + `<p class="form-note">Explore keeps the template's title and ## headings, never its example text. Leave it empty for Explore's own sections.</p>${settings.error ? `<p class="state-note warning" role="alert" id="adr-settings-error" tabindex="-1">${esc(settings.error)}</p>` : ''}`
    + '<div class="brief-actions"><button type="button" class="primary" data-adr-settings-save>Save</button><button type="button" class="text-button" data-adr-settings-cancel>Cancel</button></div></div>';
}

// The dialog. `chosen` the records ticked; `preview` F1's job preview of them; `edits` unsaved edits to a draft, by item;
// `hint` the title typed for a new draft; `save` the open Save preview; `settings` the folder and template being changed
// { directory, templatePath, error }; `statusPreview` a status change being previewed { adrId, status, path, before,
// after, sha256, edited }; `gapAnswers` answers being typed, by question; `acknowledged` advisory keys; `supersedes` the
// ADR a new draft will supersede; `live` false (history) shows everything read-only.
export function adrDialogHtml({ map, esc, listening, live = true, chosen = [], preview = null, edits = {}, hint = '', save = null, settings = null, statusPreview = null, gapAnswers = {}, acknowledged = [], supersedes = null }) {
  const drafts = draftsOf(map, ADR_DRAFT), updates = draftsOf(map, ADR_UPDATE), gaps = draftsOf(map, ADR_QUESTIONS), { directory } = adrSettingsOf(map), records = adrRecordsOf(map);
  const work = [[drafts, 'drafting the record', 'Your agent could not draft this record.'], [updates, 'proposing an update', 'Your agent could not propose an update.'], [gaps, 'reading the draft for gaps', 'Your agent could not read the draft for gaps.']];
  const [shown, doing, failure] = work.find(([entry]) => entry.pending) ?? work.find(([entry]) => entry.failed) ?? work[0];
  const status = draftStatusHtml(shown, { esc, listening, live, prefix: 'adr', doing, failure, earlier: 'An earlier view of the map: return to the live map to draft, accept or save records.' });
  const busy = !!(drafts.pending || updates.pending || gaps.pending);
  const draft = live ? drafts.items.find(entry => entry.item.review === 'unreviewed') : null, update = live && !draft ? updates.items.find(entry => entry.item.review === 'unreviewed') : null;
  const target = update && records.find(record => record.id === update.item.adrId);
  const review = draft ? draftReviewHtml({ esc, prefix: 'adr', draft, edits, heading: `Draft for review: ${esc(draft.item.title)}`, label: 'The draft, as Markdown',
    warning: draft.proposal.stale ? '<p class="state-note warning">Some of what it was drafted from changed since. Check it before you accept it.</p>' : '',
    note: 'Edit it as you like. Accepting keeps it here; nothing is written to your project until you save it.' })
    : update ? draftReviewHtml({ esc, prefix: 'adr', draft: update, edits, heading: `Proposed update to ${target ? `${four(target.number)} ` : ''}${esc(update.item.title)}`, label: 'The revised record, as Markdown',
      warning: target?.status === 'accepted' ? '<p class="state-note">This record is Accepted, so its reasoning is never rewritten: an accepted update is saved as a new record that supersedes it.</p>' : '',
      note: 'Your agent revised it from the records that changed. Edit it as you like; accepting writes nothing yet.' }) : '';
  const accepted = drafts.items.filter(entry => entry.item.review === 'accepted').map(entry => {
    const { proposal, item } = entry, readiness = item.file ? { html: '', ready: true } : readinessHtml(map, entry, { esc, live, acknowledged });
    const earlier = item.supersedes ? records.find(record => record.id === item.supersedes) : null;
    const done = item.file ? `<p class="state-note">Saved to <code>${esc(item.file.path)}</code>.</p>` : live ? `<button type="button" class="secondary" data-adr-save="${esc(item.id)}" data-proposal="${esc(proposal.id)}"${readiness.ready ? '' : ' disabled'}>Save to ${esc(directory)}/</button>` : '';
    const body = live && save?.itemId === item.id ? saveHtml(save, esc, readiness.ready) : `<div class="brief-actions">${done}<button type="button" class="text-button" data-adr-copy="${esc(item.id)}">Copy</button></div>`;
    return `<li class="adr-item" id="adr-item-${esc(item.id)}"><p class="adr-title"><strong>${esc(item.title)}</strong>${earlier ? ` · supersedes ${four(earlier.number)}` : ''}</p>${readiness.html}${item.file ? '' : gapsHtml(entry, { esc, live, gapAnswers, asking: !!gaps.pending })}${body}</li>`;
  }).join('');
  // Accepted updates not yet applied: in place for a Proposed record (after a preview), or saved as its successor.
  const pendingUpdates = updates.items.filter(entry => entry.item.review === 'accepted' && !entry.item.file).map(({ proposal, item }) => {
    const record = records.find(entry => entry.id === item.adrId);
    const action = !live || !record ? '' : record.status === 'proposed' ? `<button type="button" class="secondary" data-adr-save="${esc(item.id)}" data-proposal="${esc(proposal.id)}">Preview the update</button>`
      : record.status === 'accepted' ? `<button type="button" class="secondary" data-adr-save="${esc(item.id)}" data-proposal="${esc(proposal.id)}">Save as a successor</button>` : `<p class="form-note">The record is ${record.status} now, so this update is not applied.</p>`;
    return `<li class="adr-item" id="adr-item-${esc(item.id)}"><p class="adr-title"><strong>Update to ${record ? `${four(record.number)} ` : ''}${esc(item.title)}</strong></p>${live && save?.itemId === item.id ? saveHtml(save, esc) : `<div class="brief-actions">${action}</div>`}</li>`;
  }).join('');
  const successor = supersedes ? records.find(record => record.id === supersedes) : null;
  const ask = !live || busy || draft || update ? '' : draftAskHtml({ map, esc, prefix: 'adr', chosen, preview, heading: successor ? `Draft a successor to ${four(successor.number)}` : 'Draft a new record', intro: `Choose up to ${maxAdrRecords} answers or findings the decision rests on.`,
    before: successor ? `<p class="state-note">This draft will supersede ${four(successor.number)} ${esc(successor.title)} once you accept it as a record. <button type="button" class="text-button" data-adr-successor-cancel>Draft an unrelated record instead</button></p>` : '',
    after: `<label for="adr-title-hint">Title, if you have one in mind</label><input id="adr-title-hint" maxlength="${adrTitleMax}" value="${esc(hint)}">`,
    reads: picked => `<p class="form-note" id="adr-preview">Your agent will read ${readsWords(picked)}, and draft from those alone. Nothing is written to your project until you save the accepted record.</p>`,
    empty: 'Answer some questions or explore an idea first: a record is drafted from saved answers and findings.' });
  return status + review + (accepted ? `<h3 class="section-label">Accepted drafts</h3><ul class="adr-items">${accepted}</ul>` : '') + (pendingUpdates ? `<h3 class="section-label">Accepted updates</h3><ul class="adr-items">${pendingUpdates}</ul>` : '')
    + recordsHtml(map, { esc, live, statusPreview, updating: busy }) + ask + settingsHtml(map, { esc, live, settings });
}
