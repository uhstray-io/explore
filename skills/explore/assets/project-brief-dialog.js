// The Project brief dialog (G2), opened from Map tools: choose files, ask the agent, review the draft
// (remove, rewrite a fact as your own statement, add one), approve it, and see when its files change. It also keeps
// the files' last known state for the questions a fact prompted.
import { briefFiles, projectBriefHtml, projectBriefOf, PROJECT_BRIEF } from './project-brief.js';
import { controlKey, cssQuote } from './dialog-focus.js';
import { mapToolDialog, writeHtml, forgetHtml } from './dialogs.js';

// `onStatus()` runs when the files' state changes, so the questions they prompted can say so.
export function projectBriefDialog({ map, act, api, toast, live, listening, onStatus = () => {} }) {
  const $ = selector => document.querySelector(selector), body = $('#project-brief-body');
  // What is typed is kept here, so a redraw (a result arriving, Check files) never wipes it.
  const state = { editing: null, editText: null, adding: null, errors: [], paths: null, status: null, checked: null };
  const render = () => {
    const shown = map(); if (!shown) return false;
    const active = document.activeElement, kept = active && body.contains?.(active) ? controlKey(active) : null;
    if (writeHtml(body, projectBriefHtml({ map: shown, listening: listening(), live: live(), status: state.status, editing: state.editing, editText: state.editText, adding: state.adding, errors: state.errors, paths: state.paths })) && kept) body.querySelector(kept)?.focus();
    return true;
  };
  const focus = (...selectors) => (selectors.map(selector => body.querySelector(selector)).find(Boolean) ?? $('#project-brief-title'))?.focus();
  // How the files stand that the brief and its questions rest on: asked when the map opens, when the dialog opens,
  // after each new revision, and on Check files. An answer for an earlier revision is dropped.
  const check = async ({ force = false } = {}) => {
    const shown = map();
    if (!shown || !briefFiles(shown).length) { if (state.status) { state.status = null; onStatus(); } state.checked = null; return; }
    const key = `${shown.id}@${shown.revision}`;
    if (!force && state.checked === key) return;
    state.checked = key;
    try { const answer = await api(`/maps/${shown.id}/project-brief`); if (state.checked === key) { const changed = JSON.stringify(answer.status) !== JSON.stringify(state.status); state.status = answer.status; render(); if (changed) onStatus(); } }
    catch { if (state.checked === key) state.checked = null; }
  };
  const brief = () => projectBriefOf(map());
  // Saves the draft with these items kept and these statements: the one action every edit goes through.
  const update = (change, done) => {
    const { draft, approved } = brief(), base = draft ?? approved;
    const keep = { facts: base.facts.map(fact => fact.id), inferences: base.inferences.map(item => item.id), unknowns: base.unknowns.map((item, i) => i), ...change.keep };
    return act(null, 'update-project-brief', { keep, statements: change.statements ?? base.statements.map(({ id, text }) => ({ id, text })) }).then(ok => { if (ok) done?.(); render(); return ok; });
  };
  const statementsOf = () => brief().draft.statements.map(({ id, text }) => ({ id, text }));
  // A poll never redraws away a statement or paths being typed.
  const tool = mapToolDialog({ id: 'project-brief-dialog', opener: '#project-brief-open', render, busy: () => body.contains?.(document.activeElement?.closest?.('textarea') ?? null),
    onOpen: () => { Object.assign(state, { editing: null, editText: null, adding: null, errors: [], paths: null }); forgetHtml(body); },
    onShown: () => { focus('#project-brief-draft', '#project-brief-approved', '#project-brief-paths'); check({ force: true }); } });
  body.addEventListener('input', event => {
    const { id, value } = event.target;
    if (id === 'project-brief-paths') state.paths = value; else if (id === 'brief-statement') state.adding = value; else if (String(id).startsWith('brief-edit-')) state.editText = value;
  });
  body.addEventListener('click', async event => {
    const target = event.target.closest('button'); if (!target || !live()) return;
    const data = target.dataset;
    if ('briefCheck' in data) { await check({ force: true }); focus('#project-brief-files', '[data-brief-check]'); return; }
    if ('briefAsk' in data || 'briefRefresh' in data) {
      const files = 'briefRefresh' in data ? (brief().approved?.files ?? []).map(file => file.path) : String(state.paths ?? body.querySelector('#project-brief-paths')?.value ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      target.disabled = true; state.errors = [];
      const ok = await act(null, 'request-map-job', { jobType: PROJECT_BRIEF, options: { files } }, { onError: (message, error) => { state.errors = error?.errors ?? [{ path: 'Files', message }]; } });
      target.disabled = false;
      if (ok) { state.paths = null; toast(listening() ? 'Your agent will write the project context next.' : 'Queued. Connect your agent to write the project context.'); }
      render(); focus(ok ? '#project-brief-status' : '#project-brief-paths'); return; // The refusals are announced; the paths stay to fix.
    }
    if (data.projectBriefStop) { if (await act(null, 'cancel-job', { jobId: data.projectBriefStop })) toast('Stopped.'); render(); focus('#project-brief-paths'); return; }
    if (data.briefRemove) {
      const [kind, id] = data.briefRemove.split(':'), base = brief().draft;
      if (kind === 'statements') { await update({ statements: statementsOf().filter(item => item.id !== id) }); focus('#project-brief-draft'); return; }
      const list = kind === 'unknowns' ? base.unknowns.map((item, i) => i).filter(i => String(i) !== id) : base[kind].map(item => item.id).filter(entry => entry !== id);
      await update({ keep: { [kind]: list } }); focus('#project-brief-draft'); return;
    }
    if (data.briefEdit) { Object.assign(state, { editing: data.briefEdit, editText: null }); render(); focus('[data-brief-text]'); return; }
    if ('briefCancel' in data) { const id = state.editing; Object.assign(state, { editing: null, editText: null }); render(); focus(`[data-brief-edit="${cssQuote(id)}"]`, '#project-brief-draft'); return; }
    if (data.briefSave) {
      const id = data.briefSave, text = state.editText ?? body.querySelector('[data-brief-text]')?.value ?? '', statements = statementsOf(), isStatement = statements.some(item => item.id === id);
      // A rewritten fact becomes the user's statement, with no file; the fact itself goes.
      await update(isStatement
        ? { statements: statements.map(item => (item.id === id ? { id, text } : item)) }
        : { keep: { facts: brief().draft.facts.map(fact => fact.id).filter(fact => fact !== id) }, statements: [...statements, { text }] },
      () => Object.assign(state, { editing: null, editText: null }));
      focus('#project-brief-draft'); return;
    }
    if ('briefAdd' in data) {
      const text = state.adding ?? body.querySelector('#brief-statement')?.value ?? '';
      await update({ statements: [...statementsOf(), { text }] }, () => { state.adding = null; }); focus('#brief-statement'); return;
    }
    if ('briefStartEdit' in data) { if (await update({})) toast('The approved project context is copied into a draft. It stays in use until you approve the draft.'); focus('#project-brief-draft'); return; }
    if ('briefApprove' in data) { if (await act(null, 'approve-project-brief', {})) toast('Approved. Your agent\'s research receives this from now on.'); render(); focus('#project-brief-approved'); return; }
    if ('briefDiscard' in data) { if (await act(null, 'cancel-project-brief', {})) toast('Draft discarded.'); render(); focus('#project-brief-approved', '#project-brief-paths'); return; }
    if ('briefClear' in data) { if (await act(null, 'clear-project-brief', {})) toast('Project context cleared.'); render(); check({ force: true }); focus('#project-brief-paths'); }
  });
  return {
    open: tool.open,
    mapChanged() { check(); tool.mapChanged(); },
    status: () => state.status,
  };
}
