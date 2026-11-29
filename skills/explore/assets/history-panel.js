// @ts-nocheck
import { growthTimeline, historySteps } from './history.js';
import { versionLabel, undoTarget, restoreSummary } from './versions-view.js';
import { writeHtml } from './dialogs.js';
import { escapeHtml as esc } from './html.js';
import { plural as count } from './text.js';

// The History panel (#361): one slider over the map's past, oldest first. Its steps are the saved versions, each
// previewed read-only exactly as it was saved, and before them, for a map whose growth starts before its first version
// (or that has none), the growth steps, which show only when ideas and connections were added, with today's findings
// and layout. A version step offers Restore and a name; Undo and branch restore work as before. Browsing never writes
// and never queues work: only Restore, Undo and naming a version change anything.
export const additionsOnly = 'Additions only — findings and layout are from today';

// What one step is called on the slider: a growth step says it shows additions only; a version names its change.
export function historyStepWords(step) {
  if (step.kind === 'growth') return `${additionsOnly} · ${count(step.step.nodeCount, 'idea')} · ${count(step.step.edgeCount, 'connection')}${step.step.kind === 'unknown' ? ' · dates unknown' : ''}`;
  return [versionLabel(step.version), step.version.author].filter(Boolean).join(' · ');
}

// `state` is the app's: the panel reads the map and sets the preview fields the canvas and inspector read
// (historySource, historyStep, versionPreview, versionChoice). Whether it is open, the slider's step and the server's
// list of versions are its own; `reset()` forgets them when another map opens, while the preview fields are cleared with
// the rest of the map's view by resetMapView (app-state.js). `redraw()` renders the map without
// moving the view, and calls `render()` back; `busy()` is true while a drag or a save is in flight. `timers` lets tests
// run the slider's debounce at once. `savedMap()` is the open map's saved copy, or null when it has none (the example).
export function historyPanel({ $, state, api, act, toast, redraw, busy, savedMap = () => state.map, delay = 200, timers = { set: (run, ms) => setTimeout(run, ms), clear: id => clearTimeout(id) } }) {
  const panel = $('#history-panel'), button = $('#show-history'), slider = $('#history-slider');
  const when = at => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  let timer = null, request = 0, loading = null;
  let isOpen = false, stepAt = null, versions = null; // versions: the server's list, with the revision it was read at.
  const steps = () => (state.map && versions ? historySteps(state.map, versions.versions) : []);
  const clearPreview = () => Object.assign(state, { historySource: null, historyStep: null, versionPreview: null, versionChoice: null });

  function render() {
    const open = isOpen && !!state.map;
    panel.hidden = !open; button.setAttribute('aria-expanded', String(open)); button.disabled = !savedMap();
    button.dataset.commandLabel = open ? 'Return to live' : 'History';
    $('#show-brief').textContent = state.historyStep !== null && !state.versionPreview ? 'Map brief for today' : 'Map brief';
    if (!open) return;
    const list = steps(), at = Math.max(0, Math.min(stepAt ?? list.length - 1, list.length - 1)), step = list[at];
    const label = step ? `Step ${at + 1} of ${list.length} · ${historyStepWords(step)}` : versions ? 'Nothing saved yet. Each change you save is kept here.' : 'Loading history…';
    slider.max = String(Math.max(0, list.length - 1)); slider.value = String(at); slider.disabled = list.length < 2; slider.setAttribute('aria-valuetext', label);
    $('#history-previous').disabled = at <= 0; $('#history-next').disabled = at >= list.length - 1;
    $('#history-description').textContent = label;
    $('#history-date').textContent = !step ? '' : step.at ? when(step.at) : 'The date of these additions was not recorded.';
    $('#history-note').textContent = !step ? '' : step.kind === 'growth'
      ? `Shows when ideas and connections were added. Findings, status and layout are from today. Read-only.${growthTimeline(state.map).incomplete ? ' Earlier maps may have incomplete dates; undated additions appear in their own step.' : ''}`
      : 'A saved version: findings and status as they were then. Read-only.';
    $('#history-updates').hidden = !(step?.kind === 'growth' && state.historySource && state.map.revision !== state.historySource.revision);
    const undo = versions ? undoTarget(versions.versions, state.contributor) : null;
    writeHtml($('#history-undo'), undo && !state.versionChoice?.undo ? `<button class="secondary version-undo" data-version-undo>Undo last change: ${esc(versionLabel(undo.undoing))}</button>` : '');
    writeHtml($('#history-version'), choiceHtml() + (versions?.failed ? '<p class="version-note">History could not be loaded. Close and open it to try again.</p>' : '')
      + (versions?.earlierMissing && at === 0 && step?.kind === 'version' ? '<p class="version-note">Earlier versions were not recorded or were tidied away. Committed ones remain in Git history.</p>' : ''));
  }
  // The previewed version: what restoring it (or the undo) would change, Restore or Undo, and its name.
  function choiceHtml() {
    const choice = state.versionChoice; if (!choice) return '';
    const undoing = choice.undo, also = undoing?.alsoUndone.length || 0, shown = undoing ? undoing.undoing : choice.version;
    return `${undoing ? `<p class="history-description">${esc(`Undo “${versionLabel(shown)}”`)} · ${esc(when(shown.at))}${shown.author ? ` · ${esc(shown.author)}` : ''}</p>` : ''}`
      + `<p class="version-summary">${esc(restoreSummary(choice, { undo: !!undoing }))}${also ? ` This also undoes ${also === 1 ? 'a newer change' : `${also} newer changes`} saved after yours.` : ''}</p>`
      + `<div class="version-actions"><button class="primary" data-version-restore>${undoing ? 'Undo' : 'Restore this version'}</button></div>`
      + (undoing ? '' : `<details class="version-name"><summary>${choice.version.name ? 'Rename this version' : 'Name this version'}</summary>`
        + `<form data-version-name><label class="visually-hidden" for="version-name">Version name</label>`
        + `<input id="version-name" name="name" maxlength="120" required value="${esc(choice.version.name || '')}" placeholder="For example: Before the workshop">`
        + `<button class="secondary">Save name</button>`
        + `${choice.version.name ? '<button type="button" class="text-button" data-version-unname>Remove name</button>' : ''}</form></details>`);
  }

  // Lists the versions. A call while a load runs gets that load's promise, so every caller waits for the same list;
  // `again` waits for it and then lists them afresh (after a change that load may not include).
  function load({ again = false } = {}) {
    if (!state.map) return Promise.resolve();
    const mapId = state.map.id, revision = state.map.revision;
    if (loading) return again ? loading.then(() => load()) : loading;
    const pending = api(`/maps/${mapId}/versions`)
      .then(data => { if (state.map?.id === mapId && loading === pending) versions = { ...data, revision }; },
        error => { toast(error.message); if (state.map?.id === mapId && loading === pending) versions = { versions: [], earlierMissing: false, revision, failed: true }; })
      .finally(() => { if (loading === pending) loading = null; });
    return (loading = pending);
  }
  // Shows one saved version, read-only; `undo` is the undo it would perform, if any.
  async function preview(id, undo = null) {
    const mapId = state.map?.id; if (!mapId || busy()) return;
    const mine = ++request;
    try {
      const shown = await api(`/maps/${mapId}/versions/${encodeURIComponent(id)}`);
      if (mine !== request || state.map?.id !== mapId || !isOpen) return; // A later step or Close wins.
      if (shown.damaged) throw new Error('This map can no longer be opened. Recover a version from Maps instead.');
      state.versionChoice = { ...shown, undo }; state.versionPreview = shown;
      state.historySource = shown.map; state.historyStep = Math.max(0, growthTimeline(shown.map).latestStep);
      redraw();
    } catch (error) { toast(error.message); }
  }
  // Moves the slider to step `at`. A growth step shows at once; a version is fetched once the slider rests.
  function show(at) {
    const list = steps(); if (!list.length || !state.map || busy()) return;
    stepAt = Math.max(0, Math.min(list.length - 1, Number(at)));
    const step = list[stepAt];
    timers.clear(timer); request++;
    if (step.kind === 'growth') {
      if (!state.historySource || state.versionPreview) state.historySource = structuredClone(state.map);
      state.versionPreview = null; state.versionChoice = null; state.historyStep = step.index;
      redraw(); return;
    }
    render();
    timer = timers.set(() => preview(step.version.id), delay);
  }
  async function open({ at = null, then = null } = {}) {
    if (!state.map) return;
    isOpen = true; stepAt = null; versions = null; render();
    await load(); if (!isOpen) return;
    const list = steps();
    if (then) { then(list); return; }
    if (list.length) show(at ?? list.length - 1); else render();
  }
  // Back to the live map. Focus goes to the History button unless the caller moves it.
  function close({ focus = true } = {}) {
    timers.clear(timer); request++;
    isOpen = false; stepAt = null; clearPreview();
    redraw();
    if (focus) button.focus({ preventScroll: true });
  }
  // Another map opened, or none: forget this one's history without drawing. The caller draws the page.
  function reset() {
    timers.clear(timer); request++; loading = null;
    isOpen = false; stepAt = null; versions = null;
  }
  async function restore() {
    const choice = state.versionChoice; if (!choice) return;
    close({ focus: false });
    if (await act(null, 'restore-version', { version: choice.version.id, expectedRevision: choice.revision, ...(choice.undo ? { undo: true } : {}) })) toast(choice.undo ? 'Undone. History keeps the change you undid.' : 'Restored. You can undo this from History.');
    button.focus({ preventScroll: true }); // Opening History again lists the versions afresh.
  }
  async function name(value) {
    const choice = state.versionChoice; if (!choice) return;
    try {
      await api(`/maps/${state.map.id}/action`, { type: value === null ? 'unname-version' : 'name-version', version: choice.version.id, ...(value === null ? {} : { name: value }), expectedRevision: state.map.revision, expectedFingerprint: state.map.fingerprint ?? undefined });
      toast(value === null ? 'Name removed.' : 'Version named. Named versions are always kept.');
      choice.version = { ...choice.version, name: value === null ? undefined : String(value).trim() };
      await load({ again: true }); render();
    } catch (error) { toast(error.message); }
  }
  // Ctrl+Z or ⌘Z and the ↶ button (#164): History opens on the preview of undoing your last change, with Undo focused,
  // so one more key confirms. The preview says what the undo changes and which finished branches it reopens, as every
  // restore's does; nothing is undone without it.
  async function undoLast() {
    if (!state.map || busy() || !savedMap()) return;
    if (isOpen) await load({ again: true }); else await open({ then: () => {} });
    if (!isOpen) return;
    const undo = undoTarget(versions?.versions || [], state.contributor);
    if (!undo) { render(); toast('Nothing of yours to undo on this map.'); return; }
    const at = steps().findIndex(step => step.version?.id === undo.target.id); if (at >= 0) stepAt = at;
    timers.clear(timer); await preview(undo.target.id, undo);
    panel.querySelector('[data-version-restore]')?.focus();
  }
  // Previews a version from outside the panel (a branch restore that was refused), opening History on it.
  const reopen = id => open({ then: list => { const at = list.findIndex(step => step.version?.id === id); stepAt = at < 0 ? null : at; preview(id); } });

  button.addEventListener('click', () => { if (isOpen) close(); else open(); });
  slider.addEventListener('input', event => show(event.target.value));
  $('#history-previous').addEventListener('click', () => show((stepAt ?? 0) - 1));
  $('#history-next').addEventListener('click', () => show((stepAt ?? 0) + 1));
  $('#return-live').addEventListener('click', () => close());
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); close(); } });
  panel.addEventListener('submit', event => { event.preventDefault(); name(new FormData(event.target).get('name')); });
  panel.addEventListener('click', event => {
    const target = event.target.closest('button'); if (!target) return;
    if ('versionUndo' in target.dataset) {
      const undo = undoTarget(versions?.versions || [], state.contributor); if (!undo) return;
      const at = steps().findIndex(step => step.version?.id === undo.target.id); if (at >= 0) stepAt = at;
      timers.clear(timer); preview(undo.target.id, undo);
    } else if ('versionRestore' in target.dataset) restore();
    else if ('versionUnname' in target.dataset) name(null);
  });
  return {
    render, close, reopen, reset, undoLast,
    isOpen: () => isOpen,
    // The map changed: redraw, and list the versions again when a save added one while no version is previewed.
    mapChanged() { render(); if (isOpen && versions && !state.versionChoice && versions.revision !== state.map?.revision) load().then(render); },
  };
}
