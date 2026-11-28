import { adrSlug, adrToday, ADR_DRAFT } from './adr.js';
import { adrDialogHtml, adrPathNote } from './adr-view.js';
import { ADR_QUESTIONS, ADR_UPDATE, adrSettingsOf, adrRecordsOf, recordBytes } from './adr-process.js';
import { draftsOf } from './record-drafts.js';
import { recordDraftDialog } from './record-draft-dialog.js';
import { cssQuote as quote } from './dialog-focus.js';

// The decision record dialog (F5, F6), opened from Map tools, on the shared draft dialog (record-draft-dialog.js): choose
// answers and findings, preview what the agent reads, queue the draft, edit and accept it. Its own part: the title the
// user has in mind, readiness and gap questions before Save, Save file to the ADR folder after previewing the exact
// file, Copy; the recorded ADRs' status and updates applied in place (each previewed as the files before and after),
// sources, successors and update proposals; and the folder and template. `act(nodeId, type, input, options)` is the
// app's action call (the ADR routes go through it), `api` its read, `select(nodeId)` shows an idea.
export function adrDialog({ map, act, api, esc, toast, live, listening, select = () => {} }) {
  const queued = (agent, words) => toast(listening() ? `Your agent will ${agent} next.` : `Queued. Connect your agent to ${words}.`);
  const entryOf = itemId => [...draftsOf(map(), ADR_DRAFT).items, ...draftsOf(map(), ADR_UPDATE).items].find(entry => entry.item.id === itemId);
  const statusRoute = (adrId, status) => `/maps/${map().id}/adr-status?adr=${encodeURIComponent(adrId)}&status=${encodeURIComponent(status)}`;
  const fileRoute = (proposalId, itemId) => `/maps/${map().id}/adr-file?proposal=${encodeURIComponent(proposalId)}&item=${encodeURIComponent(itemId)}`;
  // The path note and Save file follow the number and name as they are typed, without a redraw.
  const pathChanged = async ({ state, body }) => {
    const save = state.save, note = adrPathNote(save), noteBox = body.querySelector('#adr-path'), write = body.querySelector('[data-adr-write]');
    if (noteBox) noteBox.textContent = note.text; if (write) write.disabled = !note.valid || save.free === false;
    if (!note.valid) return;
    try { const answer = await api(`${fileRoute(save.proposalId, save.itemId)}&path=${encodeURIComponent(note.path)}`); if (state.save && adrPathNote(state.save).path === note.path) { state.save.free = answer.free; pathChanged({ state, body }); } } catch { /* Save file says why. */ }
  };
  // The previewed rewrite again, from the files as they are now: after a refusal, it shows what is there.
  const previewAgain = async state => { const { kind, adrId, status, proposalId, itemId } = state.rewrite; try { state.rewrite = { ...state.rewrite, ...(await api(kind === 'status' ? statusRoute(adrId, status) : fileRoute(proposalId, itemId))) }; } catch { state.rewrite = null; } };
  // One handler per control, by the data attribute it carries.
  const handlers = {
    adrGoto: ({ data }) => { document.querySelector('#adr-dialog')?.close(); select(data.adrGoto); },
    // A new file, or an update applied in place to a Proposed record: either way, previewed first.
    adrSave: async ({ data, state, ctx }) => {
      let file;
      try { file = await api(fileRoute(data.proposal, data.adrSave)); } catch (error) { toast(error.message); return; }
      if (file.rewrite) { state.rewrite = { kind: 'update', itemId: data.adrSave, proposalId: data.proposal, files: file.files, sha256: file.sha256 }; ctx.render(); ctx.focus('[data-adr-rewrite-confirm]', '[data-adr-rewrite-cancel]'); return; }
      const { directory } = adrSettingsOf(map()), [, number, slug] = file.path.startsWith(`${directory}/`) ? /^(\d{4})-(.+)\.md$/.exec(file.path.slice(directory.length + 1)) ?? [] : [];
      state.save = { itemId: data.adrSave, proposalId: data.proposal, directory, number: number ?? '0001', slug: slug ?? adrSlug(entryOf(data.adrSave)?.item.title), free: file.free, text: file.text, sha256: file.sha256 };
      ctx.render(); ctx.focus('#adr-number');
    },
    adrSaveCancel: ({ state, ctx }) => { const itemId = state.save?.itemId; state.save = null; ctx.render(); ctx.focus(`[data-adr-save="${quote(itemId)}"]`); },
    adrWrite: async ({ data, target, state, ctx }) => {
      // Through the app's action pipeline on the ADR route: the same ordering, conflict handling and saved map.
      const note = adrPathNote(state.save); target.disabled = true; let refusal = '';
      if (await act(null, 'adr-save', { proposalId: state.save.proposalId, itemId: state.save.itemId, path: note.path, sha256: state.save.sha256 }, { route: 'adr-file', onError: message => { refusal = message; toast(message); } })) { toast(`Saved to ${note.path}.`); state.save = null; ctx.render(); ctx.focus(`#adr-item-${quote(data.adrWrite)} [data-adr-copy]`, '#adr-records-heading'); return; }
      target.disabled = false; ctx.render(); ctx.focus('[data-adr-write]', '#adr-number'); // Focus stays where it was, not on the page.
      if (/A file is already at/.test(refusal)) { state.save.free = false; pathChanged(ctx); } // Another tab or person took the number.
    },
    adrCopy: async ({ data }) => { // A saved record copies as it was saved, dated that day.
      const entry = entryOf(data.adrCopy), saved = entry?.item.file;
      try { await navigator.clipboard.writeText(entry ? recordBytes(entry, adrToday(saved ? new Date(saved.savedAt) : undefined)) : ''); toast('Copied.'); } catch { toast('Copying is not available here.'); }
    },
    // Accept or deprecate: every file it changes, before and after, then the guarded change.
    adrStatus: async ({ data, state, ctx }) => {
      try { state.rewrite = { kind: 'status', adrId: data.adrRecord, status: data.adrStatus, ...(await api(statusRoute(data.adrRecord, data.adrStatus))) }; } catch (error) { toast(error.message); return; }
      ctx.render(); ctx.focus('[data-adr-rewrite-confirm]', '[data-adr-rewrite-cancel]');
    },
    adrRewriteCancel: ({ state, ctx }) => {
      const { kind, adrId, itemId } = state.rewrite ?? {}; state.rewrite = null; ctx.render();
      ctx.focus(kind === 'status' ? `#adr-record-${quote(adrId)} [data-adr-status]` : `[data-adr-save="${quote(itemId)}"]`, '#adr-records-heading');
    },
    adrRewriteConfirm: async ({ target, state, ctx }) => {
      const { kind, adrId, status, itemId, proposalId, sha256 } = state.rewrite; target.disabled = true; let refused = false;
      const onError = message => { refused = true; toast(message); };
      const done = kind === 'status' ? await act(null, 'adr-status', { adrId, status, sha256 }, { route: 'adr-status', onError }) : await act(null, 'adr-apply-update', { proposalId, itemId, sha256 }, { route: 'adr-update', onError });
      if (done) { toast(kind === 'status' ? (status === 'accepted' ? 'Accepted.' : 'Deprecated.') : `Updated ${state.rewrite.files[0].path}.`); state.rewrite = null; ctx.render(); ctx.focus('#adr-records-heading'); return; }
      if (refused) await previewAgain(state); // The files as they are now.
      ctx.render(); ctx.focus('[data-adr-rewrite-confirm]', '[data-adr-rewrite-cancel]', '#adr-records-heading');
    },
    adrPropose: async ({ data, ctx }) => { if (await act(null, 'request-map-job', { jobType: ADR_UPDATE, adrId: data.adrPropose })) queued('propose an update', 'propose an update'); ctx.render(); ctx.focus('#adr-status', '#adr-records-heading'); },
    adrSuccessor: ({ data, state, ctx }) => { // A new draft from the same records, which will supersede this one.
      const shown = map(), record = adrRecordsOf(shown).find(entry => entry.id === data.adrSuccessor); if (!record) return;
      Object.assign(state, { supersedes: record.id, preview: null, chosen: (record.sources ?? []).filter(source => shown.nodes.some(node => node.id === source.nodeId)).map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) })) });
      ctx.render(); ctx.focus('[data-adr-preview]', '[data-adr-node]');
    },
    adrSuccessorCancel: ({ state, ctx }) => { state.supersedes = null; ctx.render(); ctx.focus('[data-adr-node]'); },
    // Gap questions: asked about an accepted draft, answered here, and drafted again with the answers.
    adrGaps: async ({ data, ctx }) => { if (await act(null, 'request-map-job', { jobType: ADR_QUESTIONS, proposalId: data.proposal, itemId: data.item })) queued('read the draft for gaps', 'ask about gaps'); ctx.render(); ctx.focus('#adr-status'); },
    adrGapSave: async ({ data, state, ctx }) => {
      const questionId = data.adrGapSave, answer = state.gapAnswers[questionId] ?? ctx.body.querySelector(`#adr-gap-${quote(questionId)}`)?.value ?? '';
      if (await act(null, 'answer-adr-question', { proposalId: data.proposal, itemId: data.item, questionId, answer })) { delete state.gapAnswers[questionId]; toast('Answer kept with the draft.'); }
      ctx.render(); ctx.focus(`#adr-gap-${quote(questionId)}`);
    },
    adrRedraft: async ({ data, ctx }) => {
      const entry = entryOf(data.item); if (!entry) return;
      const selection = (entry.proposal.included ?? []).filter(record => map().nodes.some(node => node.id === record.nodeId)).map(({ nodeId, questionId }) => ({ nodeId, ...(questionId ? { questionId } : {}) }));
      if (await act(null, 'request-map-job', { jobType: ADR_DRAFT, selection, titleHint: entry.item.title, fromItem: { proposalId: data.proposal, itemId: data.item }, ...(entry.item.supersedes ? { supersedes: entry.item.supersedes } : {}) })) queued('draft the record again', 'draft the record again');
      ctx.render(); ctx.focus('#adr-status');
    },
    // The folder and template.
    adrSettings: ({ state, ctx }) => { const { directory, template } = adrSettingsOf(map()); state.settings = { directory, templatePath: template?.path ?? '', error: '' }; ctx.render(); ctx.focus('#adr-directory'); },
    adrSettingsCancel: ({ state, ctx }) => { state.settings = null; ctx.render(); ctx.focus('[data-adr-settings]'); },
    adrSettingsSave: async ({ state, ctx }) => {
      const { directory, templatePath } = state.settings; let refusal = '';
      if (await act(null, 'set-adr-settings', { directory: directory.trim(), ...(templatePath.trim() ? { templatePath: templatePath.trim() } : {}) }, { onError: message => { refusal = message; } })) { state.settings = null; toast('Saved. New drafts use this folder and template.'); ctx.render(); ctx.focus('[data-adr-settings]'); return; }
      state.settings.error = refusal; ctx.render(); ctx.focus('#adr-settings-error');
    },
  };
  return recordDraftDialog({ prefix: 'adr', type: ADR_DRAFT, map, act, api, esc, toast, live, listening, html: adrDialogHtml, extra: {
    initial: () => ({ hint: '', save: null, rewrite: null, settings: null, gapAnswers: {}, acknowledged: [], supersedes: null }),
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
      if (state.save && (id === 'adr-number' || id === 'adr-slug')) { state.save[id === 'adr-number' ? 'number' : 'slug'] = value.trim(); state.save.free = undefined; pathChanged(ctx); }
    },
    click: async (event, target, ctx) => {
      const name = Object.keys(handlers).find(key => key in target.dataset);
      if (name) await handlers[name]({ data: target.dataset, target, state: ctx.state, ctx });
    },
  } });
}
