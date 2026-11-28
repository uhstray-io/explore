import { adrSlug, adrFileText, adrToday, ADR_DRAFT } from './adr.js';
import { adrDialogHtml, adrPathNote } from './adr-view.js';
import { ADR_QUESTIONS, ADR_UPDATE, adrSettingsOf, adrRecordsOf } from './adr-process.js';
import { draftsOf } from './record-drafts.js';
import { recordDraftDialog } from './record-draft-dialog.js';
import { cssQuote as quote } from './dialog-focus.js';

// The decision record dialog (F5, F6), opened from Map tools, on the shared draft dialog (record-draft-dialog.js): choose
// answers and findings, preview what the agent reads, queue the draft, edit and accept it. Its own part: the title the
// user has in mind, readiness and gap questions before Save, Save file to the ADR folder after previewing the exact
// file, Copy; the recorded ADRs' status (previewed before and after), sources, successors and updates; and the folder
// and template. `act(nodeId, type, input, options)` is the app's action call (the ADR routes go through it), `api` its
// read, `select(nodeId)` shows an idea.
export function adrDialog({ map, act, api, esc, toast, live, listening, select = () => {} }) {
  const queued = (agent, words) => toast(listening() ? `Your agent will ${agent} next.` : `Queued. Connect your agent to ${words}.`);
  const entryOf = itemId => [...draftsOf(map(), ADR_DRAFT).items, ...draftsOf(map(), ADR_UPDATE).items].find(entry => entry.item.id === itemId);
  const statusRoute = (adrId, status) => `/maps/${map().id}/adr-status?adr=${encodeURIComponent(adrId)}&status=${encodeURIComponent(status)}`;
  // The path note and Save file follow the number and name as they are typed, without a redraw.
  const pathChanged = async ({ state, body }) => {
    const save = state.save, note = adrPathNote(save), noteBox = body.querySelector('#adr-path'), write = body.querySelector('[data-adr-write]');
    if (noteBox) noteBox.textContent = note.text; if (write) write.disabled = !note.valid || save.free === false;
    if (!note.valid) return;
    try { const answer = await api(`/maps/${map().id}/adr-file?proposal=${encodeURIComponent(save.proposalId)}&item=${encodeURIComponent(save.itemId)}&path=${encodeURIComponent(note.path)}`); if (state.save && adrPathNote(state.save).path === note.path) { state.save.free = answer.free; pathChanged({ state, body }); } } catch { /* Save file says why. */ }
  };
  return recordDraftDialog({ prefix: 'adr', type: ADR_DRAFT, map, act, api, esc, toast, live, listening, html: adrDialogHtml, extra: {
    initial: () => ({ hint: '', save: null, settings: null, statusPreview: null, gapAnswers: {}, acknowledged: [], supersedes: null }),
    sent: () => ({ hint: '', supersedes: null }), // An open Save preview stays open.
    request: state => ({ ...(state.hint.trim() ? { titleHint: state.hint.trim() } : {}), ...(state.supersedes ? { supersedes: state.supersedes } : {}) }),
    words: { queued: on => (on ? 'Your agent will draft the record next.' : 'Queued. Connect your agent to draft the record.'), get accepted() { return `Accepted. Save it to ${adrSettingsOf(map()).directory}/ when you are ready.`; } },
    acceptedFocus: itemId => `[data-adr-save="${quote(itemId)}"]`,
    // An advisory acknowledged before Save (F6).
    change: (event, ctx) => {
      const key = event.target.dataset?.adrAck; if (key === undefined) return false;
      ctx.state.acknowledged = ctx.state.acknowledged.filter(entry => entry !== key);
      if (event.target.checked) ctx.state.acknowledged.push(key);
      ctx.render(); return true;
    },
    input: (event, ctx) => {
      const { id, value } = event.target, dataset = event.target.dataset ?? {}, { state } = ctx;
      if (id === 'adr-title-hint') state.hint = value;
      if (dataset.adrGap) state.gapAnswers[dataset.adrGap] = value;
      if (state.settings && (id === 'adr-directory' || id === 'adr-template')) state.settings[id === 'adr-directory' ? 'directory' : 'templatePath'] = value;
      if (state.save && !state.save.inPlace && (id === 'adr-number' || id === 'adr-slug')) { state.save[id === 'adr-number' ? 'number' : 'slug'] = value.trim(); state.save.free = undefined; pathChanged(ctx); }
    },
    click: async (event, target, ctx) => {
      const data = target.dataset, { state } = ctx, shown = map();
      if (data.adrGoto) { document.querySelector('#adr-dialog')?.close(); select(data.adrGoto); return; }
      if (data.adrSave) { // A new file, or an update applied in place to a Proposed record: either way, previewed first.
        try {
          const file = await api(`/maps/${shown.id}/adr-file?proposal=${encodeURIComponent(data.proposal)}&item=${encodeURIComponent(data.adrSave)}`), { directory } = adrSettingsOf(shown);
          const [, number, slug] = file.path.startsWith(`${directory}/`) ? /^(\d{4})-(.+)\.md$/.exec(file.path.slice(directory.length + 1)) ?? [] : [];
          state.save = { itemId: data.adrSave, proposalId: data.proposal, directory, number: number ?? '0001', slug: slug ?? adrSlug(entryOf(data.adrSave)?.item.title), free: file.free, text: file.text, sha256: file.sha256,
            ...(file.inPlace ? { inPlace: true, path: file.path, before: file.before, edited: file.edited } : {}) };
        } catch (error) { toast(error.message); return; }
        ctx.render(); ctx.focus(...(state.save.inPlace ? ['[data-adr-apply]', '[data-adr-save-cancel]'] : ['#adr-number'])); return;
      }
      if (data.adrSaveCancel) { const itemId = state.save?.itemId; state.save = null; ctx.render(); ctx.focus(`[data-adr-save="${quote(itemId)}"]`); return; }
      if (data.adrWrite) {
        // Through the app's action pipeline on the ADR route: the same ordering, conflict handling and saved map.
        const note = adrPathNote(state.save); target.disabled = true; let refusal = '';
        const saved = await act(null, 'adr-save', { proposalId: state.save.proposalId, itemId: state.save.itemId, path: note.path, sha256: state.save.sha256 }, { route: 'adr-file', onError: message => { refusal = message; toast(message); } });
        if (saved) { toast(`Saved to ${note.path}.`); state.save = null; ctx.render(); ctx.focus(`#adr-item-${quote(data.adrWrite)} [data-adr-copy]`, '#adr-records-heading'); return; }
        target.disabled = false;
        if (/A file is already at/.test(refusal)) { state.save.free = false; pathChanged(ctx); } // Another tab or person took the number.
        return;
      }
      if (data.adrApply) {
        target.disabled = true;
        if (await act(null, 'adr-apply-update', { proposalId: state.save.proposalId, itemId: state.save.itemId, sha256: state.save.sha256 }, { route: 'adr-update' })) { toast(`Updated ${state.save.path}.`); state.save = null; ctx.render(); ctx.focus('#adr-records-heading'); return; }
        target.disabled = false; return;
      }
      if (data.adrCopy) { // A saved record copies as it was saved, dated that day.
        const copied = entryOf(data.adrCopy)?.item;
        try { await navigator.clipboard.writeText(adrFileText(copied?.text ?? '', adrToday(copied?.file ? new Date(copied.file.savedAt) : undefined))); toast('Copied.'); } catch { toast('Copying is not available here.'); }
        return;
      }
      // Accept or deprecate: the whole file before and after, then the guarded change. A file edited outside Explore is
      // shown both ways, with nothing to confirm.
      if (data.adrStatus) {
        try { state.statusPreview = { adrId: data.adrRecord, status: data.adrStatus, ...(await api(statusRoute(data.adrRecord, data.adrStatus))) }; } catch (error) { toast(error.message); return; }
        ctx.render(); ctx.focus('[data-adr-status-confirm]', '[data-adr-status-cancel]'); return;
      }
      if ('adrStatusCancel' in data) { const adrId = state.statusPreview?.adrId; state.statusPreview = null; ctx.render(); ctx.focus(`#adr-record-${quote(adrId)} [data-adr-status]`, '#adr-records-heading'); return; }
      if ('adrStatusConfirm' in data) {
        const { adrId, status, sha256 } = state.statusPreview; target.disabled = true; let refused = false;
        if (await act(null, 'adr-status', { adrId, status, sha256 }, { route: 'adr-status', onError: message => { refused = true; toast(message); } })) { toast(status === 'accepted' ? 'Accepted.' : 'Deprecated.'); state.statusPreview = null; ctx.render(); ctx.focus('#adr-records-heading'); return; }
        if (refused) { try { state.statusPreview = { adrId, status, ...(await api(statusRoute(adrId, status))) }; } catch { state.statusPreview = null; } } // The file as it is now.
        ctx.render(); ctx.focus('[data-adr-status-confirm]', '[data-adr-status-cancel]', '#adr-records-heading'); return;
      }
      if (data.adrPropose) { if (await act(null, 'request-map-job', { jobType: ADR_UPDATE, adrId: data.adrPropose })) queued('propose an update', 'propose an update'); ctx.render(); ctx.focus('#adr-status', '#adr-records-heading'); return; }
      if (data.adrSuccessor) { // A new draft from the same records, which will supersede this one.
        const record = adrRecordsOf(shown).find(entry => entry.id === data.adrSuccessor); if (!record) return;
        Object.assign(state, { supersedes: record.id, preview: null, chosen: (record.sources ?? []).filter(source => shown.nodes.some(node => node.id === source.nodeId)).map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) })) });
        ctx.render(); ctx.focus('[data-adr-preview]', '[data-adr-node]'); return;
      }
      if ('adrSuccessorCancel' in data) { state.supersedes = null; ctx.render(); ctx.focus('[data-adr-node]'); return; }
      // Gap questions: asked about an accepted draft, answered here, and drafted again with the answers.
      if ('adrGaps' in data) { if (await act(null, 'request-map-job', { jobType: ADR_QUESTIONS, proposalId: data.proposal, itemId: data.item })) queued('read the draft for gaps', 'ask about gaps'); ctx.render(); ctx.focus('#adr-status'); return; }
      if (data.adrGapSave) {
        const questionId = data.adrGapSave;
        if (await act(null, 'answer-adr-question', { proposalId: data.proposal, itemId: data.item, questionId, answer: state.gapAnswers[questionId] ?? body(ctx, questionId) })) { delete state.gapAnswers[questionId]; toast('Answer kept with the draft.'); }
        ctx.render(); ctx.focus(`#adr-gap-${quote(questionId)}`); return;
      }
      if ('adrRedraft' in data) {
        const entry = entryOf(data.item); if (!entry) return;
        const selection = (entry.proposal.included ?? []).filter(record => shown.nodes.some(node => node.id === record.nodeId)).map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) }));
        if (await act(null, 'request-map-job', { jobType: ADR_DRAFT, selection, titleHint: entry.item.title, fromItem: { proposalId: data.proposal, itemId: data.item }, ...(entry.item.supersedes ? { supersedes: entry.item.supersedes } : {}) })) queued('draft the record again', 'draft the record again');
        ctx.render(); ctx.focus('#adr-status'); return;
      }
      // The folder and template.
      if ('adrSettings' in data) { const { directory, template } = adrSettingsOf(shown); state.settings = { directory, templatePath: template?.path ?? '', error: '' }; ctx.render(); ctx.focus('#adr-directory'); return; }
      if ('adrSettingsCancel' in data) { state.settings = null; ctx.render(); ctx.focus('[data-adr-settings]'); return; }
      if ('adrSettingsSave' in data) {
        const { directory, templatePath } = state.settings; let refusal = '';
        if (await act(null, 'set-adr-settings', { directory: directory.trim(), ...(templatePath.trim() ? { templatePath: templatePath.trim() } : {}) }, { onError: message => { refusal = message; } })) { state.settings = null; toast('Saved. New drafts use this folder and template.'); ctx.render(); ctx.focus('[data-adr-settings]'); return; }
        state.settings.error = refusal; ctx.render(); ctx.focus('#adr-settings-error');
      }
    },
  } });
}
// An answer box's text when nothing was typed in it since the last redraw.
const body = (ctx, questionId) => ctx.body.querySelector(`#adr-gap-${quote(questionId)}`)?.value ?? '';
