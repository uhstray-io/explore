// The decision record dialog's markup (F5, F6): what the agent is doing, the draft or update under review, accepted
// drafts with their readiness, gap questions and Save, the recorded ADRs with their status, sources and updates, the
// folder and template, and a new draft's choices. In history, read-only.
import { draftsOf, draftStatusHtml, draftReviewHtml, draftAskHtml, readsWords } from './record-drafts.js';
import { escapeHtml } from './workspace-view.js';
import { ADR_DRAFT, maxAdrRecords, adrTitleMax, adrName, adrPath } from './adr.js';
import { ADR_QUESTIONS, ADR_UPDATE, adrSettingsOf, adrRecordsOf, adrReadiness, savedRecord, draftSections, readinessSettings, updateUsed, updateRetired, pendingSuccessor } from './adr-process.js';

// A record's number and status come from map.json, which anyone sharing the repo can edit: both are escaped here.
const four = value => escapeHtml(String(value).padStart(4, '0'));
const statusWord = status => escapeHtml(status[0].toUpperCase() + status.slice(1));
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
// idea they are about. `ready` says whether Save may be pressed. The Store refuses a save while a blocker stands, too.
export function readinessHtml(map, entry, { esc, live, acknowledged = [], verb = 'save' }) {
  const { blockers, advisories } = adrReadiness(map, entry, { settings: readinessSettings(map, entry.proposal, entry.item), outdated: entry.proposal.changed ?? [] });
  const ack = advisory => acknowledged.includes(advisoryKey(entry.item.id, advisory));
  const blocked = blockers.length ? `<div class="state-note warning"><p>Before you can ${verb}:</p><ul class="adr-checks">${blockers.map(item => `<li>${esc(item.text)}${showIdea(map, esc, item.nodeId)}</li>`).join('')}</ul></div>` : '';
  const advised = advisories.length ? `<div class="state-note"><p>Check these before you ${verb}:</p><ul class="adr-checks">${advisories.map(item => `<li><label class="tools-choice"><input type="checkbox" data-adr-ack="${esc(advisoryKey(entry.item.id, item))}"${ack(item) ? ' checked' : ''}${live ? '' : ' disabled'}> ${esc(item.text)}</label>${showIdea(map, esc, item.nodeId)}</li>`).join('')}</ul></div>` : '';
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

// The open Save preview of a new file: number and name, the exact bytes, and Save file (disabled until `ready`).
function saveHtml(save, esc, ready = true) {
  const note = adrPathNote(save);
  return `<div class="adr-save" id="adr-save"><div class="adr-path"><label for="adr-number">Number</label><input id="adr-number" inputmode="numeric" maxlength="4" value="${esc(four(save.number))}">`
    + `<label for="adr-slug">Name</label><input id="adr-slug" maxlength="60" value="${esc(save.slug)}"></div><p class="form-note" id="adr-path" aria-live="polite">${esc(note.text)}</p>`
    + `<p class="form-note">The exact file, as Save file writes it:</p><pre class="adr-file" tabindex="0" aria-label="The exact file">${esc(save.text)}</pre>`
    + `<div class="brief-actions"><button type="button" class="primary" data-adr-write="${esc(save.itemId)}" data-proposal="${esc(save.proposalId)}"${note.valid && save.free !== false && ready ? '' : ' disabled'}>Save file</button><button type="button" class="text-button" data-adr-save-cancel="${esc(save.itemId)}">Cancel</button></div></div>`;
}
// A rewrite of saved files, previewed (a status change, or an update applied in place): each file now and after. When
// one was edited outside Explore, both versions show and only Close: nothing can be written.
function rewriteHtml(rewrite, { esc, verb, note }) {
  const files = rewrite.files.map(file => `<p class="form-note"><code>${esc(file.path)}</code> now:</p><pre class="adr-file" tabindex="0" aria-label="${esc(file.path)} now">${esc(file.before)}</pre>`
    + `<p class="form-note">After:</p><pre class="adr-file" tabindex="0" aria-label="${esc(file.path)} after">${esc(file.after)}</pre>`).join('');
  const edited = rewrite.files.filter(file => file.edited).map(file => esc(file.path));
  if (edited.length) return `<div class="adr-save" id="adr-rewrite"><p class="state-note warning" role="alert">${edited.join(' and ')} ${edited.length === 1 ? 'was' : 'were'} edited outside Explore, so Explore will not change ${edited.length === 1 ? 'it' : 'them'}. Both versions are shown: decide what to keep there yourself.</p>${files}<div class="brief-actions"><button type="button" class="text-button" data-adr-rewrite-cancel>Close</button></div></div>`;
  return `<div class="adr-save" id="adr-rewrite"><p class="form-note">${note}</p>${files}<div class="brief-actions"><button type="button" class="primary" data-adr-rewrite-confirm>${verb}</button><button type="button" class="text-button" data-adr-rewrite-cancel>Cancel</button></div></div>`;
}

// Every saved ADR: its number, title, status and file; "Sources changed" (worked out by the server, `map.adrChanges`);
// its sources, each showing its idea; Accept, Deprecate, Draft a successor and Propose an update.
function recordsHtml(map, { esc, live, rewrite, updating, waiting }) {
  const records = adrRecordsOf(map), changes = map.adrChanges ?? {};
  if (!records.length) return '';
  const byId = new Map(records.map(record => [record.id, record]));
  const one = record => {
    const changed = changes[record.id] ?? [], open = live && rewrite?.kind === 'status' && rewrite.adrId === record.id, id = esc(record.id), successor = pendingSuccessor(map, record);
    const relation = [record.supersedes && byId.has(record.supersedes) ? `supersedes ${four(byId.get(record.supersedes).number)}` : '', record.supersededBy && byId.has(record.supersededBy) ? `superseded by ${four(byId.get(record.supersededBy).number)}` : ''].filter(Boolean).join(', ');
    const sources = (record.sources ?? []).map(source => `<li>${esc(sourceLabel(map, source))}${changed.some(other => sameSource(other, source)) ? ' <span class="warning">(changed)</span>' : ''}${showIdea(map, esc, source.nodeId, 'Show')}</li>`).join('');
    const canChange = live && !open && (record.status === 'proposed' || record.status === 'accepted');
    const buttons = !canChange ? '' : `<div class="brief-actions">${record.status === 'proposed' ? `<button type="button" class="secondary" data-adr-status="accepted" data-adr-record="${id}">Accept</button>` : successor ? '' : `<button type="button" class="secondary" data-adr-successor="${id}">Draft a successor</button>`}`
      + `<button type="button" class="text-button" data-adr-status="deprecated" data-adr-record="${id}">Deprecate</button>${changed.length && !updating && !waiting.has(record.id) && !successor ? `<button type="button" class="secondary" data-adr-propose="${id}">Propose an update</button>` : ''}</div>`;
    const preview = open ? rewriteHtml(rewrite, { esc, verb: rewrite.status === 'accepted' ? 'Accept' : 'Deprecate', note: `Only the Status line and the status history change${rewrite.files.length > 1 ? `, here and in ${esc(rewrite.files.slice(1).map(file => file.path).join(', '))}, which it supersedes` : ''}.` }) : '';
    return `<li class="adr-record" id="adr-record-${id}"><p class="adr-title"><strong>${four(record.number)} ${esc(record.title)}</strong> · <span class="adr-status">${statusWord(record.status)}</span>${relation ? ` · ${relation}` : ''}</p><p class="form-note"><code>${esc(record.path)}</code></p>`
      + (changed.length ? `<p class="state-note warning">Sources changed: ${changed.length === 1 ? 'a record this rests on has' : `${changed.length} records this rests on have`} changed since it was saved.${successor ? ` Its successor ${four(successor.number)} is still Proposed: propose updates to that one.` : record.status === 'proposed' || record.status === 'accepted' ? ' Nothing is asked of your agent until you propose an update.' : ''}</p>` : '')
      + (sources ? `<details class="adr-sources"><summary>Sources (${record.sources.length})</summary><ul>${sources}</ul></details>` : '') + buttons + preview + '</li>';
  };
  return `<h3 class="section-label" id="adr-records-heading" tabindex="-1">Decision records</h3><ul class="adr-items">${records.map(one).join('')}</ul>`;
}

// The folder and template (F6): shown with the sections a draft is written in, and in the live map changed in place.
function settingsHtml(map, { esc, live, settings }) {
  const current = adrSettingsOf(map), { directory, template } = current;
  const shown = `<p class="form-note">Records are saved to <code>${esc(directory)}/</code>, ${template ? `in the sections of <code>${esc(template.path)}</code>: ${draftSections(current).map(entry => esc(entry.heading)).join(', ')}` : 'in Explore\'s own sections'}.</p>`;
  const heading = '<h3 class="section-label" id="adr-settings-heading" tabindex="-1">Folder and template</h3>';
  if (!live) return heading + shown;
  if (!settings) return `${heading}${shown}<button type="button" class="text-button" data-adr-settings>Change the folder or template</button>`;
  return `${heading}<div class="adr-settings"><label for="adr-directory">Folder in this workspace</label><input id="adr-directory" maxlength="120" value="${esc(settings.directory)}">`
    + `<label for="adr-template">Your ADR template, if you have one</label><input id="adr-template" maxlength="300" placeholder="docs/templates/adr.md" value="${esc(settings.templatePath)}">`
    + `<p class="form-note">Explore keeps the template's title and ## headings, never its example text. Leave it empty for Explore's own sections.</p>${settings.error ? `<p class="state-note warning" role="alert" id="adr-settings-error" tabindex="-1">${esc(settings.error)}</p>` : ''}`
    + '<div class="brief-actions"><button type="button" class="primary" data-adr-settings-save>Save</button><button type="button" class="text-button" data-adr-settings-cancel>Cancel</button></div></div>';
}

// The dialog. `chosen` the records ticked; `preview` F1's job preview of them; `edits` unsaved edits to a draft, by item;
// `hint` the title typed for a new draft; `save` the open Save preview of a new file; `rewrite` a previewed rewrite of
// saved files { kind: 'status' with adrId and status, or 'update' with itemId and proposalId; files; sha256 };
// `settings` the folder and template being changed { directory, templatePath, error }; `gapAnswers` answers being typed,
// by question; `acknowledged` advisory keys; `supersedes` the ADR a new draft will supersede; `live` false (history)
// shows everything read-only.
export function adrDialogHtml({ map, esc, listening, live = true, chosen = [], preview = null, edits = {}, hint = '', save = null, rewrite = null, settings = null, gapAnswers = {}, acknowledged = [], supersedes = null }) {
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
  // An accepted draft or update ready to save as a new file: its readiness, then Save (or where it was saved) and Copy.
  const saveable = (entry, words) => {
    const { proposal, item } = entry, saved = savedRecord(map, proposal, item), readiness = saved ? { html: '', ready: true } : readinessHtml(map, entry, { esc, live, acknowledged });
    const done = saved ? `<p class="state-note">Saved to <code>${esc(saved.path)}</code>.</p>` : live ? `<button type="button" class="secondary" data-adr-save="${esc(item.id)}" data-proposal="${esc(proposal.id)}"${readiness.ready ? '' : ' disabled'}>${words}</button>` : '';
    return { saved, readiness, body: live && save?.itemId === item.id ? saveHtml(save, esc, readiness.ready) : `<div class="brief-actions">${done}<button type="button" class="text-button" data-adr-copy="${esc(item.id)}">Copy</button></div>` };
  };
  const accepted = drafts.items.filter(entry => entry.item.review === 'accepted').map(entry => {
    const { item } = entry, earlier = item.supersedes ? records.find(record => record.id === item.supersedes) : null, { saved, readiness, body } = saveable(entry, `Save to ${esc(directory)}/`);
    const rival = !saved && earlier ? pendingSuccessor(map, earlier) : null, closed = !saved && earlier && earlier.status !== 'accepted';
    const end = rival ? `<p class="form-note">${four(rival.number)} already supersedes ${four(earlier.number)} and is still Proposed, so this draft is not saved as its successor.</p>`
      : closed ? `<p class="form-note">${four(earlier.number)} is ${escapeHtml(earlier.status)} now, so this draft is not saved as its successor.</p>` : body;
    return `<li class="adr-item" id="adr-item-${esc(item.id)}"><p class="adr-title"><strong>${esc(item.title)}</strong>${earlier ? ` · supersedes ${four(earlier.number)}` : ''}</p>${readiness.html}${saved ? '' : gapsHtml(entry, { esc, live, gapAnswers, asking: !!gaps.pending })}${end}</li>`;
  }).join('');
  // Accepted updates not yet used: in place for a Proposed record (after a preview), or saved as its successor. One older
  // than a used update to the same record is retired, and gone.
  const settled = entry => updateUsed(map, entry) || updateRetired(map, entry);
  const blocked = entry => adrReadiness(map, entry, { settings: readinessSettings(map, entry.proposal, entry.item), outdated: entry.proposal.changed ?? [] }).blockers.length > 0;
  // An update already proposed waits for the user while it can still be used; a stale one leaves Propose an update offered.
  const waiting = new Set(updates.items.filter(entry => entry.item.review === 'unreviewed' || (entry.item.review === 'accepted' && !settled(entry) && !blocked(entry))).map(entry => entry.item.adrId));
  const pendingUpdates = updates.items.filter(entry => entry.item.review === 'accepted' && !settled(entry)).map(entry => {
    const { proposal, item } = entry, record = records.find(other => other.id === item.adrId), open = live && rewrite?.kind === 'update' && rewrite.itemId === item.id;
    let body = '';
    const successor = pendingSuccessor(map, record);
    if (record?.status === 'accepted' && successor) body = `<p class="form-note">${four(successor.number)} already supersedes it and is still Proposed, so this update is not saved.</p>`;
    else if (record?.status === 'accepted') { const { readiness, body: saving } = saveable(entry, 'Save as a successor'); body = readiness.html + saving; }
    else if (record?.status === 'proposed') {
      const readiness = readinessHtml(map, entry, { esc, live, acknowledged, verb: 'apply it' });
      body = readiness.html + (open ? rewriteHtml(rewrite, { esc, verb: 'Apply update', note: `The update replaces <code>${esc(record.path)}</code>, a Proposed record.` }) : live ? `<div class="brief-actions"><button type="button" class="secondary" data-adr-save="${esc(item.id)}" data-proposal="${esc(proposal.id)}"${readiness.ready ? '' : ' disabled'}>Preview the update</button></div>` : '');
    }
    else if (record) body = `<p class="form-note">The record is ${escapeHtml(record.status)} now, so this update is not applied.</p>`;
    return `<li class="adr-item" id="adr-item-${esc(item.id)}"><p class="adr-title"><strong>Update to ${record ? `${four(record.number)} ` : ''}${esc(item.title)}</strong></p>${body}</li>`;
  }).join('');
  const successor = supersedes ? records.find(record => record.id === supersedes) : null;
  const ask = !live || busy || draft || update ? '' : draftAskHtml({ map, esc, prefix: 'adr', chosen, preview, heading: successor ? `Draft a successor to ${four(successor.number)}` : 'Draft a new record', intro: `Choose up to ${maxAdrRecords} answers or findings the decision rests on.`,
    before: successor ? `<p class="state-note">This draft will supersede ${four(successor.number)} ${esc(successor.title)} once you accept it as a record. <button type="button" class="text-button" data-adr-successor-cancel>Draft an unrelated record instead</button></p>` : '',
    after: `<label for="adr-title-hint">Title, if you have one in mind</label><input id="adr-title-hint" maxlength="${adrTitleMax}" value="${esc(hint)}">`,
    reads: picked => `<p class="form-note" id="adr-preview">Your agent will read ${readsWords(picked)}, and draft from those alone. Nothing is written to your project until you save the accepted record.</p>`,
    empty: 'Answer some questions or explore an idea first: a record is drafted from saved answers and findings.' });
  return status + review + (accepted ? `<h3 class="section-label">Accepted drafts</h3><ul class="adr-items">${accepted}</ul>` : '') + (pendingUpdates ? `<h3 class="section-label">Accepted updates</h3><ul class="adr-items">${pendingUpdates}</ul>` : '')
    + recordsHtml(map, { esc, live, rewrite, updating: busy, waiting }) + ask + settingsHtml(map, { esc, live, settings });
}
