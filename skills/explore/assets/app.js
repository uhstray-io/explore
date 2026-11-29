// @ts-nocheck
import { canvasLayout } from './graph.js';
import { cssQuote } from './dialog-focus.js';
import { canvasTabStop } from './canvas.js';
import { closeOnBackdrop, dismissibleTooltip } from './dismiss.js';
import { mapAtGrowthStep, readOnlyNote, growthTimeline } from './history.js';
import { exampleView, exampleBar } from './example-map.js';
import { historyPanel } from './history-panel.js';
import { railPanel, railDrawer } from './rail.js';
import { agentDialog } from './agent-dialog.js';
import { createConnectionView, connectWhenReachable, launchFragment } from './connection-view.js';
import { jotField } from './jot.js';
import { projectBriefDialog } from './project-brief-dialog.js';
import { alternativeClicks, compareAlternatives, compareHtml } from './alternatives.js';
import { briefDialog } from './brief-dialog.js';
import { importDialog } from './import-dialog.js';
import { pinClicks } from './pinned-answers.js';
import { doneWhenClicks, doneWhenKey } from './done-when.js';
import { renderElsewhereBar, runHereClicks } from './queued-elsewhere.js';
import { discussionClicks } from './discussions.js';
import { canRename, ideaEditorClicks } from './idea-editors.js';
import { canvasCommands } from './canvas-commands.js';
import { labelsControl, symbolsHtml } from './canvas-labels.js';
import { branchRestorePanel } from './branch-restore.js';
import { mapToolsLauncher } from './map-tools.js';
import { backToTools, dialogRegistry, onFirstUse } from './dialogs.js';
import { createClickRegistry } from './clicks.js';
import { createAlerts, pollDelay, liveRegion } from './alerts.js';
import { createApi, launchCode } from './api.js';
import { readPreference, writePreference, removePreference } from './preferences.js';
import { usageDialog } from './usage-dialog.js';
import { listensFor } from './listening.js';
import { plural } from './text.js';
import { themeControl } from './theme.js';
import { glyphs } from './glyphs.js';
import { skipLinks } from './skip-links.js';
import { homeView } from './home.js';
import { recoverDialog } from './recover-dialog.js';
import { questionClicks } from './question-clicks.js';
import { limitationClicks } from './limitations.js';
import { sinceVisitPanel } from './since-visit.js';
import { moreFiltersPanel } from './more-filters.js';
import { commandPalette } from './command-palette.js';
import { goalFieldsHtml, modeLabel } from './guidance.js';
import { minimapPanel } from './minimap.js';
import { outlinePanel } from './outline.js';
import { foldsPanel } from './folds.js';
import { nextQuestionPanel } from './next-question.js';
import { phoneInspector } from './phone-inspector.js';
import { mapOverview, visibleSelection, reviewQueue } from './workspace-view.js';
import { unreadableLabel } from './map-changes.js';
import { starterIdeas } from './starter-ideas.js';
import { nodeReference } from './addresses.js';
import { gitStatusPanel } from './git-status.js';
import { createToast } from './toast.js';
import { createSync } from './sync.js';
import { createRouting } from './routing.js';
import { selection } from './selection.js';
import { canvasCamera } from './canvas-camera.js';
import { canvasPointer } from './canvas-pointer.js';
import { canvasRenderer } from './canvas-view.js';
import { detailPanel, rememberFold } from './detail-panel.js';
import { overviewPanel } from './overview-panel.js';
import { nodeFinder } from './node-finder.js';
import { createMapDialog } from './create-map.js';
import { itemMenus } from './item-menus.js';
import { createState, resetMapView } from './app-state.js';
// The page's composition root (UICODE-9): it finds the page's parts, builds each feature's module and wires them
// together. What each feature does lives in its module; this file only connects them.
const $ = selector => document.querySelector(selector);
document.documentElement.dataset.started = 'true'; // The module loaded and runs; startup-check.js (#228) reads it.
const state = createState({ helpSeen: readSeenHelp() }); // Every field, its default and its owner: see app-state.js.
// Help from the agent opens the first time it appears; once seen, it opens collapsed. Remembered in this
// browser only, as a convenience.
function readSeenHelp() {
  try { return new Set(JSON.parse(readPreference('explore-help-seen', '[]'))); } catch { return new Set(); }
}
function rememberHelp(id) {
  if (state.helpSeen.has(id)) return;
  state.helpSeen.add(id);
  writePreference('explore-help-seen', JSON.stringify([...state.helpSeen].slice(-200)));
}
const home = homeView({ $ }); // Loading, Continue exploring or the hero (UX-13, UX-14).
const dialogs = dialogRegistry(); // The parts that follow the open map: Map tools and its dialogs (#223).
// A canvas node by idea ID. IDs come from map.json, which anyone sharing the repo can edit, so they are quoted.
const nodeCard = id => $(`[data-node="${cssQuote(id)}"]`);
// The open map as saved in the workspace, or null for none or the example, which lives in this tab only (#367). Every
// feature that reads or writes the server's copy (Git status, the address, History, Map brief, Map tools) asks this.
const savedMap = () => (state.example ? null : state.map);
const drawer = railDrawer({ $ }), navigation = open => drawer.set(open); // ☷ Maps; Escape keeps focus (UX-5).
document.addEventListener('keydown', event => {
  if (drawer.escape(event)) overview.close();
  if (event.key === '/' && state.map && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector('dialog[open]')
    && !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) {
    event.preventDefault();
    $('#find-node').focus();
  }
});
// Follows the operating system until the user presses Dark mode (UX-21); see theme.js.
themeControl({ button: $('#theme-toggle'), root: document.documentElement, query: new URL(location.href).searchParams.get('theme'), media: globalThis.matchMedia?.('(prefers-color-scheme: dark)') });
// Legacy prototype links now open the real workspace; theme is a preference, not a route.
// The launch link's one-time code (SEC-9) leaves the address bar here, before anything reads the fragment.
const launch = launchFragment(location.hash, launchCode);
const currentUrl = new URL(location.href);
currentUrl.searchParams.delete('variant');
currentUrl.searchParams.delete('theme');
if (launch.strip) currentUrl.hash = '';
history.replaceState(null, '', currentUrl);
const toaster = createToast({ element: $('#toast') }), toast = message => toaster.show(message);
// The token this tab was given, and how a restart or a stopped server is handled; see api.js.
let tabStorage = null; try { tabStorage = sessionStorage; } catch {}
const client = createApi({ storage: tabStorage, onStale() { connectionView(); } });
const api = client.request;
const agentListening = (mapId = state.map?.id) => listensFor(state.bridge, mapId);
// The top-bar label, the queued hint and the offline banner (UX-7); see connection-view.js.
function connectionView(offline = false) { showConnection(offline); }
const showConnection = createConnectionView({ $, client, state, listening: () => agentListening(), onCut: () => { if (state.map) git.show(); } });
function renderRail() { rail.render(); }
// The poll and the queue every change goes through; see sync.js.
const sync = createSync({ api, state, busy: () => pointer.busy(), listening: agentListening, savedMap, connection: connectionView, home, toast,
  render: { rail: renderRail, map: () => renderMap(), detail: () => detail.render() },
  sinceVisit: { prune: ids => sinceVisit.prune(ids) }, alerts: { notice: (before, after) => alerts.notice(before, after) },
  showWelcome: () => showWelcome(), checkGitStatus: () => git.check() });
const { refresh, schedulePoll, act } = sync;
const git = gitStatusPanel({ $, state, api, savedMap }); // Git status of the open map (H9).
function layout() {
  const source = state.historySource || state.map;
  const key = JSON.stringify([source.id, source.nodes.map(n => [n.id, n.parentId])]);
  if (state.graphKey !== key) {
    state.graphKey = key;
    // The live map's ideas stay where they were as ideas arrive (#216); History lays its past out afresh.
    state.baseGraph = canvasLayout(source, state.liveLayout, { history: !!state.historySource });
    if (!state.historySource) state.liveLayout = state.baseGraph;
  }
  state.positions = { ...state.baseGraph.positions };
  state.domains = state.baseGraph.domains;
  for (const node of source.nodes) {
    const saved = source.view?.positions?.[node.id];
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) state.positions[node.id] = { ...saved };
  }
}
// What the canvas draws: canvas-view.js's renderer draws it.
const canvasView = () => ({ map: state.visibleMap, rootId: state.map.rootId, shown: state.view.shown, hiddenBelow: state.view.hiddenBelow, positions: state.positions, domains: state.domains,
  selected: state.selected, tabStop: canvasTabStop(state.visibleMap, state.view.shown, state.selected) });
// The canvas keeps its ideas' buttons and connections between redraws (#219); while the outline shows, it waits.
const canvas = canvasRenderer({ nodes: $('#nodes'), edges: $('#edges') });
function renderEdges() { canvas.renderEdges(canvasView()); }
function renderCanvas() { if (!outline.active()) canvas.render(canvasView()); }
function renderMap(fit = false, preserveView = false) {
  if (!state.map || pointer.busy()) return;
  const historic = state.historyStep !== null;
  sinceVisit.render(state.map, { historic });
  state.visibleMap = historic ? mapAtGrowthStep(state.historySource, state.historyStep) : state.map;
  state.selected = visibleSelection(state.visibleMap, state.selected);
  dialogs.mapChanged(); // Map tools, its dialogs and History follow the map.
  jot.render();
  const topologyChanged = state.layoutMap !== state.map.id || state.layoutCount !== state.map.nodes.length;
  state.layoutMap = state.map.id;
  state.layoutCount = state.map.nodes.length;
  home.hide();
  $('#workspace').hidden = false;
  $('#map-title').textContent = state.map.title;
  $('#canvas-title').textContent = state.map.title;
  const overviewCounts = mapOverview(state.visibleMap);
  $('#canvas-subtitle').textContent = `${state.map.library?.archived ? 'Archived · ' : ''}${modeLabel(state.visibleMap) ? `${modeLabel(state.visibleMap)} · ` : ''}`
    + `${plural(overviewCounts.total, 'idea')} · ${overviewCounts.explored} explored · ${overviewCounts.accepted} accepted`
    + `${overviewCounts.running ? ` · ${overviewCounts.running} researching` : ''}${state.map.demo ? ' · Example map' : ''}`;
  git.show();
  $('#workspace').classList.toggle('history-mode', historic);
  // A named group (UX-32, #262); what to do is its description, the line under the canvas and the keys (#246).
  $('#canvas').setAttribute('aria-label', historic
    ? (state.example ? 'An example map, read-only' : state.versionPreview ? 'A saved version, read-only' : 'Map growth history, read-only')
    : 'Map canvas');
  $('#canvas-instruction').textContent = state.example ? 'Example · read-only · nothing here is saved'
    : historic ? (state.versionPreview ? 'Read-only · pan or zoom to inspect · choose an idea to see its findings as they were'
      : 'Read-only history · pan or zoom to inspect · choose an idea to see today’s findings')
      : 'Arrow keys move between ideas · Alt + arrows move one · drag to arrange · scroll pans, Ctrl + scroll zooms · / finds an idea';
  $('#canvas-instruction').title = $('#canvas-instruction').textContent; // Cut to one line on wide screens (#156).
  $('#focus-selected').disabled = !state.selected;
  $('#show-brief').disabled = $('#show-tools').disabled = !savedMap();
  $('#undo-last').disabled = historic || !savedMap();
  $('#reset-layout').disabled = historic || !savedMap() || !Object.keys(state.map.view?.positions ?? {}).length; // #164
  layout();
  state.view = folds.render(); // Which ideas are shown (Z6); a selection a fold hid moves to the folded idea.
  renderElsewhereBar($('#elsewhere-bar'), state.map, { live: !historic }); // SEC-5: work queued in another copy, with Run here.
  const focusedNode = document.activeElement?.dataset.node;
  renderCanvas();
  minimap.render();
  detail.render();
  overview.render();
  outline.render();
  if (focusedNode) nodeCard(focusedNode)?.focus({ preventScroll: true });
  finder.refresh();
  connectionView();
  if (!preserveView && !historic && (fit || (topologyChanged && state.overview))) {
    requestAnimationFrame(() => { if (fit === 'open') camera.openView(); else if (fit) camera.centerSelected(); else camera.fitMap(); });
  } else camera.transform();
  camera.placeCaptions();
}
const camera = canvasCamera({ $, state, busy: () => pointer.busy(), minimap: () => minimap });
const choose = selection({ $, state, reveal: id => folds.reveal(id), outline: () => outline, closeOverview: () => overview.close(), hideFinder: () => finder.hide(),
  centerSelected: camera.centerSelected, nodeCard, markCanvas: canvas.select, showAddress: () => routing.showAddress(), openEditor: name => detail.openEditor(name), toast,
  afterSelect: () => { detail.render(); outline.showSelection(); jot.render(); camera.placeCaptions(); } });
const { focusNode, exploreAsDirection } = choose, selectNode = choose.select;
// Pan, zoom, drag and Alt + arrows on the canvas; see canvas-pointer.js.
const pointer = canvasPointer({ $, state, camera, act, renderMap, renderEdges, selectNode, focusNode, revealInspector: () => phone.reveal(), nodeCard });
const routing = createRouting({ state, api, toast, savedMap, focusNode, historyView: { isOpen: () => historyView.isOpen(), close: options => historyView.close(options) },
  leaveMap: () => { leaveExample(); resetMapView(state); historyView.reset(); navigation(false); finder.clear(); },
  rememberMap: id => writePreference('explore-map', id), renderMap, renderRail, checkGitStatus: options => git.check(options),
  sinceVisit: { open: map => sinceVisit.open(map) }, labels: { load: () => labels.load() } });
const { openMap, openReference, followAddress } = routing;
const finder = nodeFinder({ $, state, focusSelected: () => focusNode(state.selected) }); // Find an idea.
// The overview's filters (D4); see overview-panel.js.
const overview = overviewPanel({ $, state, nextQuestion: () => nextQuestion, moreFilters: () => moreFilters, outline: () => outline, hideFinder: () => finder.hide() });
// Since you were last here (K2): a card above the overview when a map opens or the tab is shown again.
const nextQuestion = nextQuestionPanel({ focusNode, rerender: () => { overview.render(); $('#overview-list button')?.focus(); } });
const moreFilters = moreFiltersPanel({ openFilter: filter => overview.open(filter), focusList: () => $('#overview-list button')?.focus() });
const sinceVisit = sinceVisitPanel({ openFilter: filter => overview.open(filter), focusAfterDismiss: () => $('#overview-filters button')?.focus() });
// Shown again: refresh at once and render, so what arrived while hidden is summarised before anything else. The
// render runs even when nothing changed, only to finish that summary.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  await refresh(); if (state.map) renderMap(); schedulePoll();
  toaster.showHeld();
});

// History (#361): one panel over the saved versions, with the growth steps from before the first one; see history-panel.js.
const historyView = dialogs.register(historyPanel({ $, state, api, act, toast, redraw: () => renderMap(false, true), busy: () => Boolean(pointer.busy() || state.mutating), savedMap }));
// The canvas's keys, ↶ Undo and ⟲ Reset layout (#164); see canvas-commands.js. Undo and rename act on the live map only.
const editable = () => state.historyStep === null && !!savedMap(), when = (can, run) => () => { if (!can()) return false; run(); return true; };
const shortcuts = { 'zoom-in': when(() => true, () => camera.zoom(1.2)), 'zoom-out': when(() => true, () => camera.zoom(1 / 1.2)), 'fit-map': when(() => true, camera.fitMap), 'focus-selected': when(() => !!state.selected, () => focusNode(state.selected)),
  undo: when(editable, () => historyView.undoLast()), rename: when(() => editable() && canRename(state.map.nodes.find(node => node.id === state.selected)), () => detail.openEditor('rename')) };
canvasCommands({ live: () => !!state.map, run: name => shortcuts[name]?.() === true, button: $('#reset-layout'),
  // Only a reset that was saved lays the map out afresh; a refused one keeps every idea where it was.
  reset: async () => {
    const mapId = state.map?.id; if (!await act(null, 'reset-layout') || state.map?.id !== mapId) return;
    state.liveLayout = null; state.graphKey = null; renderMap(); camera.fitMap(); toast('Layout reset. Everyone who opens this map now gets the automatic layout.');
  } });
$('#undo-last').addEventListener('click', () => historyView.undoLast());
const labels = labelsControl({ button: $('#labels-toggle'), world: $('#world'), api, toast, changed: () => camera.placeCaptions() }); $('#symbols-list').innerHTML = symbolsHtml(); // #155
// Loads the restart preview, or its next page of ideas to delete. If the branch changed meanwhile, the
// preview starts again from the first page so it always matches what would be deleted.
async function loadRestartPreview({ nodeId, questionId }, offset = 0) {
  const mapId = state.map?.id; if (!mapId) return;
  const earlier = state.restartPreview?.nodeId === nodeId && state.restartPreview.questionId === questionId ? state.restartPreview : null;
  try {
    const route = start => `/maps/${mapId}/restart-preview?node=${encodeURIComponent(nodeId)}&question=${encodeURIComponent(questionId)}&offset=${start}`;
    let preview = await api(route(offset));
    if (offset && earlier && preview.hash === earlier.preview.hash) preview = { ...preview, deleted: [...earlier.preview.deleted, ...preview.deleted] };
    else if (offset) { preview = await api(route(0)); toast('This branch changed. The preview is updated.'); }
    if (state.map?.id !== mapId) return;
    state.restartPreview = { nodeId, questionId, preview, expanded: Boolean(offset) };
  } catch (error) { toast(error.message); state.restartPreview = null; }
  detail.render(true);
  document.querySelector('#detail .restart-preview')?.focus();
}
// After a flag is resolved, move to the next flagged finding, or finish when none are left.
function advanceReview(nodeId, position, message) {
  toast(message);
  if (!state.reviewing) return;
  const queue = reviewQueue(state.map).filter(id => id !== nodeId);
  if (!queue.length) { state.reviewing = null; detail.render(true); toast('All flagged findings are reviewed.'); return; }
  focusNode(queue[Math.min(Math.max(0, position), queue.length - 1)]); detail.render(true);
}
const menus = itemMenus({ menuClosed: () => { if (state.detailDeferred && state.visibleMap) detail.render(); } }), closeMenus = menus.close;
// The inspector (#detail); see detail-panel.js and detail-view.js.
const detail = detailPanel({ $, state, act, toast, listening: agentListening, rememberHelp, briefStatus: () => projectBrief.status(), branchRestoreHtml: id => branchRestore.html(id) });
const renderDetail = force => detail.render(force);
$('#detail').addEventListener('toggle', rememberFold, true); // Nearby ideas and Impact stay as the user left them (#237).
// Changing how sure an answer is saves at once; it never re-runs research.
$('#detail').addEventListener('change', event => {
  const select = event.target.closest('[data-certainty]');
  if (select) act(select.dataset.nodeId, 'set-answer-state', { questionId: select.dataset.certainty, answerState: select.value });
});

function download(text, type, name) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const create = createMapDialog({ $, state, api, refresh, openMap, toast }), showCreate = create.show; // A new map.
function showWelcome() {
  state.openVersion++; leaveExample(); state.map = null; state.visibleMap = null; state.selected = null; resetMapView(state); historyView.reset(); removePreference('explore-map'); navigation(false);
  home.show(state.mapsLoaded ? state.maps : null); $('#workspace').hidden = true; $('#map-title').textContent = 'A place to think'; renderRail(); tools.render(); historyView.render();
}
$('.brand').addEventListener('click', event => { event.preventDefault(); showWelcome(); location.hash = ''; });
$('#create-guidance-fields').innerHTML = goalFieldsHtml({ prefix: 'create' });
$('#new-map').addEventListener('click', showCreate); $('#start-exploration').addEventListener('click', showCreate); $('#home-new').addEventListener('click', showCreate);
for (const button of document.querySelectorAll('.close-dialog')) button.addEventListener('click', () => button.closest('dialog').close());
closeOnBackdrop(); dismissibleTooltip($('.saved-state-wrap')); // A backdrop click closes a dialog; Escape hides the Git detail (#158).
function showCompare(a, b) { $('#compare-body').innerHTML = compareHtml(compareAlternatives(state.visibleMap, a, b)); $('#compare-dialog').showModal(); $('#compare-title').focus(); } // E3: saved data only.
// Alerts when a result arrives (K12): a count in the tab title while hidden, and opt-in notifications.
const alerts = createAlerts({ open: ({ mapId, nodeId }) => openReference({ mapId, nodeId }), announce: liveRegion($('#announcer')) }); // Shown tab: announced (UX-8).
commandPalette({ $, $$: selector => [...document.querySelectorAll(selector)], state, focusNode, openEditor: name => detail.openEditor(name), toast, beforeOpen: () => tools.render() }); // Map tools' rows follow its rules (#241).
// The minimap (Z10): it moves the view as a pan does, so the map stays where the user left it.
const phone = phoneInspector({ $, narrow: () => matchMedia('(max-width: 700px)').matches, focusIdea: () => focusNode(state.selected) }); // UX-20 (#247)
const minimap = minimapPanel({ $, state, positions: camera.visiblePositions, viewport: camera.viewport, moveView: view => camera.setView(view) });
// Back on the map the canvas is shown again, so it measures now. Focus that was in the outline goes to the selected idea.
// Collapse and focus branches (Z6). The document's click handler routes the ⋯ menu items and the branch bar here.
const folds = foldsPanel({ $, state, act, toast, closeMenus, redraw: () => renderMap(false, true), fitMap: camera.fitMap, focusNode, showAddress: () => routing.showAddress() });
const outline = outlinePanel({ $, $$: selector => [...document.querySelectorAll(selector)], glyphs, state, select: selectNode,
  fold: (id, collapsed) => folds.foldRow(id, collapsed), showMap: ({ refocus }) => {
  if (!state.map) return;
  renderCanvas(); overview.render(); // Drawn now: the canvas waited while the outline showed.
  (state.selected ? camera.centerSelected : camera.fitMap)();
  camera.placeCaptions(); // The canvas was hidden, so captions placed meanwhile measured nothing (#233).
  if (refocus) nodeCard(state.selected)?.focus({ preventScroll: true });
} });
skipLinks({ $, focusSelected: () => { if (!state.map || !state.selected) return false; focusNode(state.selected); return true; } }); // UX-19
const jot = jotField({ $, act, toast, map: () => state.visibleMap, selected: () => state.selected, live: () => state.historyStep === null }); // Jot a direction (#371).
const tools = dialogs.register(mapToolsLauncher({ $, map: () => (savedMap() ? state.visibleMap : null) })); // Map tools (#351): grouped rows, each opening its own dialog; none, so none in the palette, for the example.
$('#show-tools').addEventListener('click', () => tools.show());
// Map tools' dialogs load on first use (#229): a module that fails to load leaves the map working and says so.
const live = () => state.historyStep === null;
for (const [opener, load] of [
  ['#glossary-open', () => import('./glossary-dialog.js').then(m => m.glossaryDialog({ act, map: () => state.map, toast }))], // K9
  ['#answer-file-open', () => import('./answers-dialog.js').then(m => m.answersDialog({ map: () => state.map, live, act, download }))], // Answer in a file (K11).
  ['#review-open', () => import('./review-dialog.js').then(m => m.reviewDialog({ map: () => state.visibleMap, act, api, toast, live, listening: agentListening, select: focusNode, exploreAsDirection }))], // #354
  ['#handoff-open', () => import('./handoff-dialog.js').then(m => m.handoffDialog({ map: () => state.visibleMap, act, api, toast, live, listening: agentListening, download }))], // F4
  ['#sources-open', () => import('./sources-dialog.js').then(m => m.sourcesDialog({ map: () => state.visibleMap, note: () => readOnlyNote(state), focusNode }))], // K10
  ['#assumptions-open', () => import('./assumptions-dialog.js').then(m => m.assumptionsDialog({ act, map: () => state.visibleMap, note: () => readOnlyNote(state), toast, focusNode }))], // K6
  // Exports use the live map; the page's layout is reused unless it shows a version or growth history.
  ['#export-open', () => import('./export-dialog.js').then(m => m.exportPanel({ api, map: () => state.map, selected: () => state.selected, positions: () => (state.historySource ? null : state.positions), download }))],
]) onFirstUse({ opener, load, register: dialogs.register, toast });
// Resolving a Git conflict in a map (H4), from Recover only.
const merge = onFirstUse({ load: () => import('./merge-dialog.js').then(m => m.mergeDialog({ api, toast, onMerged: map => { refresh(); openMap(map.id); } })), toast });
const projectBrief = dialogs.register(projectBriefDialog({ map: () => state.visibleMap, act, api, toast, live, listening: agentListening, onStatus: () => renderDetail() })); // Project brief (G2): the inspector shows its files' state.
const showBrief = briefDialog({ api, map: () => state.map, download }); $('#show-brief').addEventListener('click', () => showBrief());
importDialog({ api, toast, refresh, openMap });
// Restore one branch (E2) from a previewed version's inspector.
const branchRestore = branchRestorePanel({ api, act, mapId: () => state.map?.id, version: () => state.versionPreview?.version, returnLive: () => historyView.close({ focus: false }), reopen: id => historyView.reopen(id), toast, rerender: () => renderDetail(true) });
// The rail (I1): Pin and Archive act on any map through the action queue; the open map uses its own revision.
const resolveConflict = target => merge().then(dialog => dialog.open({ mapId: target.id, title: target.title }), error => toast(`This tool could not be loaded: ${error.message}`));
const rail = railPanel({ maps: () => state.maps, currentId: () => state.map?.id, unreadableLabel, api, openReference,
  recover: recoverDialog({ api, openMap: id => openMap(id), refresh: () => refresh(), resolveConflict }),
  // The open map goes through the action queue, except while growth history shows (act() refuses then);
  // either way the rail is refreshed at once, so its labels and order are never a poll behind.
  act: async (mapId, input) => {
    if (state.map?.id === mapId && state.historyStep === null) { if (!await act(null, input.type, input)) return false; }
    else {
      const listed = state.maps.find(map => map.id === mapId); if (!listed) return false;
      try { await api(`/maps/${mapId}/action`, { ...input, expectedRevision: listed.revision }); } catch (error) { toast(error.message); return false; }
    }
    await refresh(); return true;
  } });
const showAgent = agentDialog({ api, toast, alerts, session: () => client.session || {}, map: () => state.map, offline: () => Boolean(state.offline),
  runner: () => state.bridge.runner, onRunnerStopped: () => { refresh(); }, bridge: () => state.bridge });
$('#bridge-status').addEventListener('click', showAgent); $('#queued-connect').addEventListener('click', showAgent); // The queued line opens it too (UX-24).
$('#usage-open').addEventListener('click', usageDialog({ api }));
// The example map (PRODUCT-24): a fixture in this tab only, read-only like a saved version, with a banner and three
// pointers. Nothing is sent to the server or written under ideas/.
const example = exampleBar({ bar: $('#example-bar'), select: id => focusNode(id), startOwn: () => { showWelcome(); showCreate(); } });
function openExample() {
  state.openVersion++; resetMapView(state); historyView.reset(); navigation(false);
  const map = exampleView();
  Object.assign(state, { map, example: true, historySource: map, historyStep: growthTimeline(map).latestStep, selected: map.rootId });
  renderMap('open'); renderRail(); example.show();
}
function leaveExample() { if (!state.example) return; state.example = false; example.hide(); }
$('#open-example').addEventListener('click', openExample);
// The page's clicks (UICODE-22): each control's `data-` attribute is registered once, by the feature that owns it, and
// a click goes to the nearest registered control. See clicks.js.
const clicks = createClickRegistry();
// Review flagged findings, one at a time: Previous and Next move through the queue while reviewing.
const reviewStep = step => () => {
  if (!state.reviewing) return;
  const queue = reviewQueue(state.map); focusNode(queue[Math.max(0, Math.min(queue.length - 1, queue.indexOf(state.selected) + step))]); renderDetail(true);
};
// A button that runs one action on its idea, with its message.
const simpleAction = (key, action, message) => async (event, button) => { button.disabled = true; if (await act(button.dataset[key], action)) toast(message); button.disabled = false; };
clicks.register('app', {
  'data-back-to-tools': event => backToTools(event, () => tools.show()),
  'data-map': (event, element) => openMap(element.dataset.map),
  'data-focus-node': async (event, element) => { await focusNode(element.dataset.focusNode); return phone.reveal(); },
  'data-open-reference': (event, element) => { const [mapId, nodeId] = element.dataset.openReference.split('/'); finder.clear(); return openReference({ mapId, nodeId }); },
  'data-select': (event, element) => focusNode(element.dataset.select),
  'data-example': (event, element) => { const starter = starterIdeas[element.dataset.example]; if (starter) { $('#idea').value = starter.idea; $('#title').value = starter.title; $('#idea').focus(); } },
  'data-branch-brief': (event, element) => showBrief(element.dataset.branchBrief),
  'data-review-start': (event, element) => {
    const id = element.dataset.reviewStart || reviewQueue(state.map)[0]; if (!id) return;
    state.reviewing = {}; state.filter = null; overview.render(); focusNode(id); renderDetail(true);
  },
  'data-review-prev': reviewStep(-1),
  'data-review-next': reviewStep(1),
  'data-review-exit': () => { state.reviewing = null; renderDetail(true); },
  'data-resolve': async (event, element) => {
    const nodeId = element.dataset.nodeId, kind = element.dataset.resolve;
    if (kind === 'reexplore') { const box = document.querySelector(`[data-reexplore-for="${cssQuote(nodeId)}"]`); if (box) { box.hidden = false; box.querySelector('textarea').focus(); } return; }
    const position = reviewQueue(state.map).indexOf(nodeId);
    if (await act(nodeId, kind === 'reaffirm' ? 'reaffirm' : 'clear-finding')) advanceReview(nodeId, position, kind === 'reaffirm' ? 'Marked as still holding.' : 'Marked as no longer relevant.');
  },
  'data-reexplore-confirm': async (event, button) => {
    const nodeId = button.dataset.reexploreConfirm, node = state.map.nodes.find(item => item.id === nodeId);
    const premise = node.prompt || node.body, body = document.querySelector(`#${cssQuote(`reexplore-${nodeId}`)}`)?.value.trim() || premise;
    const position = reviewQueue(state.map).indexOf(nodeId);
    button.disabled = true;
    let done;
    if (node.completed) done = await act(nodeId, 'fork-revision', { body, resolveReview: true, start: true });
    else { done = body === premise ? true : await act(nodeId, 'revise', { body }); if (done) done = await act(nodeId, 'activate'); }
    button.disabled = false;
    if (done) advanceReview(nodeId, position, agentListening() ? 'Re-exploring. Your agent will pick it up next.' : 'Queued to re-explore. Connect your agent to run it.');
  },
  // The ⋯ menus.
  'data-copy-link': async (event, element) => {
    const node = state.map?.nodes.find(item => item.id === element.dataset.copyLink); if (!node) return;
    try { await navigator.clipboard.writeText(nodeReference(state.map.id, node)); state.linkFallbackFor = null; closeMenus(true); toast('Link copied. Paste it into an issue, a pull request or a chat, or into Find an idea.'); }
    catch { state.linkFallbackFor = node.id; renderDetail(true); $('#link-fallback')?.select(); }
  },
  'data-link-open': () => { closeMenus(); detail.openEditor('link'); },
  'data-unlink': async (event, element) => { if (await act(element.dataset.from, 'unlink', { to: element.dataset.to, relation: element.dataset.relation })) toast('Connection removed.'); },
  'data-menu': (event, toggle) => { const opening = toggle.getAttribute('aria-expanded') !== 'true'; closeMenus(); if (opening) menus.open(toggle); },
  'data-cancel': simpleAction('cancel', 'cancel', 'Cancelled. An active agent may finish its current step.'),
  'data-accept': simpleAction('accept', 'accept', 'Finding accepted.'),
  'data-node': (event, card) => focusNode(card.dataset.node), // A canvas idea.
});
const openEditor = name => detail.openEditor(name);
clicks.register('next question', nextQuestion.clicks);
clicks.register('example', example.clicks);
clicks.register('idea editors', ideaEditorClicks({ state, openEditor, renderDetail, closeMenus })); // Start a discussion, Revise (#352).
clicks.register('questions', questionClicks({ state, act, api, refresh, toast, renderDetail, closeMenus, agentListening, loadRestartPreview }));
clicks.register('limitations', limitationClicks({ state, act, toast }));
clicks.register('pinned answers', pinClicks({ act, focusNode, toast, closeMenus }));
clicks.register('folds', folds.clicks); // The idea's ⋯ menu and the branch bar.
clicks.register('done when', doneWhenClicks({ state, act, toast, renderDetail, closeMenus })); // Also Explore and Retry.
clicks.register('run here', runHereClicks({ act, toast, agentListening })); // SEC-5
clicks.register('discussions', discussionClicks({ act, toast, renderDetail, closeMenus })); // Resolve, Reopen (H6).
clicks.register('alternatives', alternativeClicks({ state, act, toast, renderDetail, compare: showCompare, closeMenus })); // What if (E3).
document.addEventListener('click', event => {
  if (pointer.consumeClick()) return; // The click that ends a drag is not a click.
  if (!event.target.closest('#node-finder')) finder.hide();
  if (!event.target.closest('.item-menu, [data-menu]')) closeMenus(); // A click outside a ⋯ menu closes it.
  return clicks.dispatch(event);
});
$('#detail').addEventListener('keydown', doneWhenKey);
$('#detail').addEventListener('input', event => { if (event.target.dataset.draft) state.drafts[event.target.dataset.draft] = event.target.value; });
$('#detail').addEventListener('submit', detail.submit);
$('#zoom-in').addEventListener('click', () => camera.zoom(1.2)); $('#zoom-out').addEventListener('click', () => camera.zoom(1 / 1.2)); $('#fit-map').addEventListener('click', camera.fitMap);
window.addEventListener('resize', () => { if (state.map && state.historyStep === null) { if (state.overview) camera.fitMap(); else camera.centerSelected(); } });
// Editing the address, Back and Forward all fire hashchange: every Explore entry has its own fragment.
window.addEventListener('hashchange', async () => { if (!(await followAddress()) && !location.hash.slice(1)) showWelcome(); });
connectWhenReachable({ connect: () => client.connect(launch.code), show: connectionView, toast, client, delay: () => pollDelay(document.hidden), async ready(session) {
  $('#workspace-name').textContent = session.version ? `${session.workspace} · Explore ${session.version}` : session.workspace;
  // Contributions are attributed by Git name; say plainly when there is none.
  api('/contributor').then(person => { state.contributor = person.name; $('#contributor').textContent = person.name ? `You: ${person.name} (from Git)` : 'Answers aren’t attributed: Git has no user name.'; }).catch(() => {});
  await refresh();
  const saved = readPreference('explore-map');
  if (!(await followAddress()) && saved && state.maps.some(m => m.id === saved)) await openMap(saved, { push: false });
  if (!state.map) home.show(state.mapsLoaded ? state.maps : null); // Still loading if the list failed; the next poll decides.
  schedulePoll();
  document.documentElement.dataset.ready = 'true'; // Started and showed a first view (startup-check.js, #228).
} });
