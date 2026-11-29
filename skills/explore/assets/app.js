import { canvasLayout, connectionPath, presentation, kindOf, workStateOf, overviewView, focusedView, openingView, detailLevel, branchComplete, captionText } from './graph.js';
import { cssQuote } from './dialog-focus.js';
import { connectionsOf, redrawConnections, hideClashingCaptions, captionPasses, canvasKeyTarget, canvasTabStop, accentClass, placeCards } from './canvas.js';
import { wheelGesture, pinchTracker } from './canvas-gestures.js';
import { closeOnBackdrop, dismissibleTooltip } from './dismiss.js';
import { mapAtGrowthStep, readOnlyNote, growthTimeline } from './history.js';
import { exampleView, exampleBar } from './example-map.js';
import { historyPanel } from './history-panel.js';
import { railPanel, railDrawer } from './rail.js';
import { agentDialog } from './agent-dialog.js';
import { createConnectionView, connectWhenReachable, launchFragment } from './connection-view.js';
import { jotField, notesHtml } from './jot.js';
import { projectBriefDialog } from './project-brief-dialog.js';
import { promptedByHtml } from './project-brief.js';
import { changeEditorHtml } from './change-answer.js';
import { whatIfItem, whatIfEditorHtml, whatIfRequest, scenarioHtml, alternativeClicks, compareAlternatives, compareHtml } from './alternatives.js';
import { reconsideredHtml } from './criteria.js';
import { briefDialog } from './brief-dialog.js';
import { importDialog } from './import-dialog.js';
import { pinsOf, pinnedAnswersHtml, pinMenuItem, pinnedLabel, pinClicks } from './pinned-answers.js';
import { doneWhenSection, doneWhenClicks, doneWhenKey, doneWhenMenuItem, canExplore } from './done-when.js';
import { renderElsewhereBar, inspectorElsewhere, runHereClicks } from './queued-elsewhere.js';
import { discussionHtml, discussionRequest, discussionClicks, discussionFocus, openDiscussionsFilter } from './discussions.js';
import { ideaEditorItems, editorShown, reviseEditorHtml, renameEditorHtml, canRename, closeSavedEditor, ideaEditorClicks } from './idea-editors.js';
import { canvasCommands } from './canvas-commands.js';
import { labelsControl, symbolsHtml } from './canvas-labels.js';
import { branchRestorePanel } from './branch-restore.js';
import { mapToolsLauncher } from './map-tools.js';
import { backToTools, dialogRegistry, onFirstUse, writeHtml } from './dialogs.js';
import { createClickRegistry } from './clicks.js';
import { createAlerts, pollDelay, liveRegion } from './alerts.js';
import { createApi, launchCode } from './api.js';
import { readPreference, writePreference, removePreference } from './preferences.js';
import { usageDialog } from './usage-dialog.js';
import { answerSavedText, continueText } from './listening.js';
import { themeControl } from './theme.js';
import { glyphs } from './glyphs.js';
import { skipLinks } from './skip-links.js';
import { homeView } from './home.js';
import { recoverDialog } from './recover-dialog.js';
import { questionClicks } from './question-clicks.js';
import { limitationsHtml, optionLimitationNotes, limitationClicks } from './limitations.js';
import { claimsHtml, basisHtml } from './claims.js';
import { sinceVisitPanel } from './since-visit.js';
import { moreFiltersPanel } from './more-filters.js';
import { commandPalette } from './command-palette.js';
import { hypothesisHtml, directionKindHtml, outcomeMarkHtml, outcomeLabel, suggestPayload } from './hypothesis.js';
import { impactHtml, impactFilter } from './impact.js';
import { goalInput, goalFieldsHtml, goalSectionHtml, goalEditorHtml, goalEdits, modeLabel } from './guidance.js';
import { minimapPanel } from './minimap.js';
import { outlinePanel } from './outline.js';
import { foldsPanel, foldMenuItems, hiddenLabel } from './folds.js';
import { nextQuestionPanel } from './next-question.js';
import { phoneInspector } from './phone-inspector.js';
import { answerStates, answerStateLabels, isBlocking, canContinue, isSavedForLater, effectiveAnswerState, certaintyText, answeredSince, importanceLabel } from './questions.js';
import { claimedWords, mapOverview, progressChips, visibleSelection, optionsHtml, questionMenuHtml, menuFocusIndex, questionSequence, reviewQueue, reviewStepHtml, importanceHtml, nodeMenuHtml, earlierExplanationHtml, questionResearchHtml, connectionsHtml, linkEditorHtml, runNoteHtml } from './workspace-view.js';
import { openMapChange, unreadableLabel, outsideChangeNote } from './map-changes.js';
import { ideaSearch } from './idea-search.js';
import { starterIdeas } from './starter-ideas.js';
import { nodeReference, parseNodeReference, nodeAddress, parseAddress, missingMapMessage, missingIdeaMessage } from './addresses.js';
import { gitStatusLabel, gitStatusDetail, gitCheckDelay } from './git-status.js';
import { isInvestigationJob } from './jobs.js';
import { escapeHtml as esc, sourceLinkHtml } from './html.js';
const $ = selector => document.querySelector(selector);
document.documentElement.dataset.started = 'true'; // The module loaded and runs; startup-check.js (#228) reads it.
const state = { map: null, visibleMap: null, maps: [], selected: null, bridge: {}, scale: 1, x: 0, y: 0, positions: {}, drafts: {}, prefilled: {}, editors: {}, refreshing: null, heldToasts: null, filter: null, historyStep: null, historySource: null, doneWhenEditing: null, whatIf: null, mutations: 0, outsideSeen: {}, helpSeen: readSeenHelp() };
// Help from the agent opens the first time it appears; once seen, it opens collapsed. Remembered in this
// browser only, as a convenience.
function readSeenHelp() { try { return new Set(JSON.parse(readPreference('explore-help-seen', '[]'))); } catch { return new Set(); } }
function rememberHelp(id) { if (state.helpSeen.has(id)) return; state.helpSeen.add(id); writePreference('explore-help-seen', JSON.stringify([...state.helpSeen].slice(-200))); }
const home = homeView({ $ }); // Loading, Continue exploring or the hero (UX-13, UX-14).
const dialogs = dialogRegistry(); // The parts that follow the open map: Map tools and its dialogs (#223).
// A canvas node by idea ID. IDs come from map.json, which anyone sharing the repo can edit, so they are quoted.
const nodeCard = id => $(`[data-node="${cssQuote(id)}"]`);
// The open map as saved in the workspace, or null for none or the example, which lives in this tab only (#367). Every
// feature that reads or writes the server's copy (Git status, the address, History, Map brief, Map tools) asks this.
const savedMap = () => (state.example ? null : state.map);
let toastTimer, gesture, suppressClick = false, openVersion = 0, actionTail = Promise.resolve();
const drawer = railDrawer({ $ }), navigation = open => drawer.set(open); // ☷ Maps; Escape keeps focus (UX-5).
document.addEventListener('keydown', event => {
  if (drawer.escape(event)) closeOverview();
  if (event.key === '/' && state.map && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector('dialog[open]') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) { event.preventDefault(); $('#find-node').focus(); }
});
// Follows the operating system until the user presses Dark mode (UX-21); see theme.js.
themeControl({ button: $('#theme-toggle'), root: document.documentElement, query: new URL(location.href).searchParams.get('theme'), media: globalThis.matchMedia?.('(prefers-color-scheme: dark)') });
// Legacy prototype links now open the real workspace; theme is a preference, not a route.
// The launch link's one-time code (SEC-9) leaves the address bar here, before anything reads the fragment.
const launch = launchFragment(location.hash, launchCode);
const currentUrl = new URL(location.href); currentUrl.searchParams.delete('variant'); currentUrl.searchParams.delete('theme'); if (launch.strip) currentUrl.hash = ''; history.replaceState(null, '', currentUrl);
function toast(message) {
  // While the tab is hidden, a message waits to be shown when the user comes back.
  if (document.hidden) { state.heldToasts = [...(state.heldToasts || []), message]; return; }
  $('#toast').textContent = message; $('#toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 6500); }
// The token this tab was given, and how a restart or a stopped server is handled; see api.js.
let tabStorage = null; try { tabStorage = sessionStorage; } catch {}
const client = createApi({ storage: tabStorage, onStale() { connectionView(); } });
const api = client.request;
function prose(value) {
  return String(value || '').split(/\n\s*\n/).map(block => {
    if (/^#{1,4} /.test(block)) return `<h3>${esc(block.replace(/^#{1,4} /, ''))}</h3>`;
    if (/^[-*] /.test(block)) return `<ul>${block.split('\n').map(line => `<li>${esc(line.replace(/^[-*] /, ''))}</li>`).join('')}</ul>`;
    return `<p>${esc(block)}</p>`;
  }).join('');
}
function agentListening(mapId = state.map?.id) {
  return Boolean(state.bridge.listening && (!mapId || !Array.isArray(state.bridge.scopes) || state.bridge.scopes.some(scope => scope.listening && (scope.mapId === null || scope.mapId === mapId))));
}
// The top-bar label, the queued hint and the offline banner (UX-7); see connection-view.js.
function connectionView(offline = false) { showConnection(offline); }
const showConnection = createConnectionView({ $, client, state, listening: () => agentListening(), onCut: () => { if (state.map) showGitStatus(); } });
function renderRail() { rail.render(); }
// One refresh at a time: a caller waits for the one already running instead of skipping it, so a tab shown again
// sees what that refresh brings.
function refresh() {
  if (state.refreshing) return state.refreshing;
  if (state.mutating || gesture) return Promise.resolve();
  state.refreshing = refreshOnce().finally(() => { state.refreshing = null; });
  return state.refreshing;
}
// Checks again after 2.5 s, or 15 s while the tab is hidden; showing the tab reschedules at the visible rate.
let pollTimer = null;
function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => { try { await refresh(); } finally { schedulePoll(); } }, pollDelay(document.hidden));
}
async function refreshOnce() {
  const version = openVersion;
  const previouslyListening = agentListening();
  try {
    const data = await api('/maps?archived=include'); state.maps = data.maps;
    if (!state.mapsLoaded) sinceVisit.prune(data.maps.map(map => map.id)); // Once a session: forget removed maps (#153).
    state.mapsLoaded = true; state.bridge = data.bridge; renderRail(); connectionView();
    if (!state.map && home.shown()) home.show(state.maps); // Loading ends, or the cards follow the list (UX-13, UX-14).
    // A list requested before another map opened says nothing about the map open now.
    const current = version === openVersion ? savedMap() : null;
    const listed = current && data.maps.find(m => m.id === current.id), change = openMapChange(listed, current);
    if (change === 'removed' || change === 'unreadable') {
      toast(change === 'removed' ? 'This map is no longer in the workspace, for example after a branch switch.' : `${unreadableLabel(listed.problem)}. It opens again once its file is fixed, or recover an earlier version from Maps.`);
      showWelcome();
    } else if (change === 'changed') {
      // A pull can bring an older revision, so only a save made meanwhile in this tab outranks the fetched map.
      const mapId = state.map.id, mutations = state.mutations, map = await api(`/maps/${mapId}`);
      if (version === openVersion && state.map?.id === mapId && !state.mutating && !gesture && mutations === state.mutations) {
        alerts.notice(state.map, map);
        state.map = map; renderMap();
        const note = outsideChangeNote(map.outsideChange, state.outsideSeen[mapId]);
        state.outsideSeen[mapId] = map.outsideChange?.at; if (note) toast(note);
        checkGitStatus();
      }
    }
    if ((state.detailDeferred || previouslyListening !== agentListening()) && version === openVersion && state.map) renderDetail();
  } catch (error) { connectionView(Boolean(error.offline)); } // Any other failure is not a stopped server.
}
function layout() {
  const source = state.historySource || state.map;
  const key = JSON.stringify([source.id, source.nodes.map(n => [n.id, n.parentId])]);
  if (state.graphKey !== key) {
    state.graphKey = key;
    // The live map's ideas stay where they were as ideas arrive (#216); History lays its past out afresh.
    state.baseGraph = canvasLayout(source, state.liveLayout, { history: !!state.historySource });
    if (!state.historySource) state.liveLayout = state.baseGraph;
  }
  state.positions = { ...state.baseGraph.positions }; state.domains = state.baseGraph.domains;
  for (const node of source.nodes) {
    const saved = source.view?.positions?.[node.id];
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) state.positions[node.id] = { ...saved };
  }
}
function renderEdges() {
  const nodes = new Map(state.visibleMap.nodes.map(node => [node.id, node]));
  $('#edges').innerHTML = state.visibleMap.edges.filter(e => state.view.shown.has(e.from) && state.view.shown.has(e.to)).map(e => {
    const a = state.positions[e.from], b = state.positions[e.to]; if (!a || !b) return '';
    const target = nodes.get(e.to);
    return `<path class="edge ${accentClass(state.domains, e.to)} ${e.type === 'contains' ? '' : 'semantic'} ${presentation(target).lit ? 'lit' : ''}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${connectionPath(a, b)}"><title>${esc(e.type.replaceAll('_', ' '))}</title></path>`;
  }).join('');
}
function renderMap(fit = false, preserveView = false) {
  if (!state.map || gesture) return;
  const historic = state.historyStep !== null;
  sinceVisit.render(state.map, { historic });
  state.visibleMap = historic ? mapAtGrowthStep(state.historySource, state.historyStep) : state.map;
  state.selected = visibleSelection(state.visibleMap, state.selected); dialogs.mapChanged(); jot.render(); // Map tools, its dialogs and History follow the map.
  const topologyChanged = state.layoutMap !== state.map.id || state.layoutCount !== state.map.nodes.length;
  state.layoutMap = state.map.id; state.layoutCount = state.map.nodes.length;
  home.hide(); $('#workspace').hidden = false;
  $('#map-title').textContent = state.map.title; $('#canvas-title').textContent = state.map.title;
  const overview = mapOverview(state.visibleMap);
  $('#canvas-subtitle').textContent = `${state.map.library?.archived ? 'Archived · ' : ''}${modeLabel(state.visibleMap) ? `${modeLabel(state.visibleMap)} · ` : ''}${overview.total} ${overview.total === 1 ? 'idea' : 'ideas'} · ${overview.explored} explored · ${overview.accepted} accepted${overview.running ? ` · ${overview.running} researching` : ''}${state.map.demo ? ' · Example map' : ''}`;
  showGitStatus();
  $('#workspace').classList.toggle('history-mode', historic);
  // A named group (UX-32, #262); what to do is its description, the line under the canvas and the keys (#246).
  $('#canvas').setAttribute('aria-label', historic ? (state.example ? 'An example map, read-only' : state.versionPreview ? 'A saved version, read-only' : 'Map growth history, read-only') : 'Map canvas');
  $('#canvas-instruction').textContent = state.example ? 'Example · read-only · nothing here is saved' : historic ? (state.versionPreview ? 'Read-only · pan or zoom to inspect · choose an idea to see its findings as they were' : 'Read-only history · pan or zoom to inspect · choose an idea to see today’s findings') : 'Arrow keys move between ideas · Alt + arrows move one · drag to arrange · scroll pans, Ctrl + scroll zooms · / finds an idea';
  $('#canvas-instruction').title = $('#canvas-instruction').textContent; // Cut to one line on wide screens (#156).
  $('#focus-selected').disabled = !state.selected; $('#show-brief').disabled = $('#show-tools').disabled = !savedMap();
  $('#undo-last').disabled = historic || !savedMap(); $('#reset-layout').disabled = historic || !savedMap() || !Object.keys(state.map.view?.positions ?? {}).length; // #164
  layout();
  state.view = folds.render(); // Which ideas are shown (Z6); a selection a fold hid moves to the folded idea.
  renderElsewhereBar($('#elsewhere-bar'), state.map, { live: !historic }); // SEC-5: work queued in another copy, with Run here.
  const focusedNode = document.activeElement?.dataset.node, tabStop = canvasTabStop(state.visibleMap, state.view.shown, state.selected);
  $('#nodes').innerHTML = state.visibleMap.nodes.filter(n => state.view.shown.has(n.id)).map(n => {
    const hidden = state.view.hiddenBelow.get(n.id);
    const root = n.id === state.map.rootId, status = presentation(n), major = root || n.parentId === state.map.rootId, caption = captionText(n.title);
    return `<button class="node ${accentClass(state.domains, n.id)} ${kindOf(n)} ${workStateOf(n)} ${root ? 'root' : ''} ${major ? 'major' : ''} ${status.lit ? 'lit' : ''} ${n.stale ? 'stale' : ''} ${n.reviewState === 'accepted' ? 'accepted' : ''} ${n.id === state.selected ? 'selected' : ''} ${caption === n.title ? '' : 'caption-cut'}" data-node="${esc(n.id)}" tabindex="${n.id === tabStop ? 0 : -1}" aria-label="${esc(n.title)}, ${esc(status.label)}${outcomeLabel(n)}${hidden ? `, ${hiddenLabel(hidden)}` : ''}"${n.id === state.selected ? ' aria-current="true"' : ''}><span class="node-symbol" aria-hidden="true">${glyphs[kindOf(n)]}</span>${outcomeMarkHtml(n)}<span class="node-badge" aria-hidden="true">${n.stale ? '!' : n.status === 'awaiting-answer' ? '?' : n.reviewState === 'accepted' ? '✓' : ''}</span>${hidden ? `<span class="node-hidden" aria-hidden="true">+${hidden.total}</span>` : ''}<span class="node-tooltip">${esc(n.title)} · ${esc(status.label)}</span><span class="node-caption"><span class="caption-title">${esc(caption)}</span><span class="caption-state">${esc(status.label)}</span></span></button>`;
  }).join('');
  placeCards($('#nodes').children, state.positions); renderEdges(); minimap.render();
  renderDetail(); renderOverview(); outline.render();
  if (focusedNode) nodeCard(focusedNode)?.focus({ preventScroll: true });
  if (!$('#node-results').hidden) searchNodes();
  connectionView();
  if (!preserveView && !historic && (fit || (topologyChanged && state.overview))) requestAnimationFrame(() => { if (fit === 'open') openView(); else if (fit) centerSelected(); else fitMap(); });
  else transform();
  placeCaptions();
}
function transform() { $('#world').style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`; $('#world').style.setProperty('--graph-scale', state.scale); const detail = detailLevel(state.scale, state.detail); if (detail !== state.detail) $('#world').dataset.detail = state.detail = detail; minimap.view(); $('#zoom-value').textContent = `${state.scale < .1 ? (state.scale * 100).toFixed(1) : Math.round(state.scale * 100)}%`; scheduleCaptions(); }
// Captions that would overlap another caption or idea are hidden (#233): at once after a render or a new selection,
// and at most once a frame while zooming. Panning moves captions and ideas together, so it changes nothing.
let captionFrame = 0;
const captions = captionPasses(() => hideClashingCaptions($('#nodes').children, { selected: state.selected, positions: state.positions, far: state.detail === 'far' }));
const captionKey = () => `${state.scale}|${state.selected}|${state.detail}|${$('#world').dataset.labels}`;
function placeCaptions() {
  if (gesture || !state.map) return;
  captions.run(captionKey(), $('#canvas').clientWidth > 0);
}
function scheduleCaptions() {
  if (!captionFrame) captionFrame = requestAnimationFrame(() => { captionFrame = 0; if (captions.due(captionKey())) placeCaptions(); });
}
function viewport() { return { width: $('#canvas').clientWidth, height: $('#canvas').clientHeight }; }
// Sets the canvas view. `overview` says it shows the whole map, so a resize fits it again rather than centring.
function setView(view, { overview = false } = {}) { state.overview = overview; Object.assign(state, view); transform(); }
function fitMap() {
  if (!state.map || !$('#canvas').clientWidth) return; // Hidden behind the outline: the return to the map fits it.
  setView(overviewView(visiblePositions(), viewport()), { overview: true });
}
// How far out the wheel may zoom: the whole map's overview, at most 5%. Working out the overview walks every visible
// idea, so it is kept until the ideas shown, their positions or the canvas size change, not redone on each wheel tick
// (#154). A drag moves an idea in place, so it clears this itself.
let zoomFloor = null;
function minimumZoom() {
  const { width, height } = viewport(), key = [state.visibleMap, state.view, state.positions, width, height];
  if (!zoomFloor || zoomFloor.key.some((value, i) => value !== key[i])) zoomFloor = { key, scale: Math.min(.05, overviewView(visiblePositions(), { width, height }).scale) };
  return zoomFloor.scale;
}
function zoom(factor, cx = $('#canvas').clientWidth / 2, cy = $('#canvas').clientHeight / 2) {
  state.overview = false;
  const minimum = minimumZoom();
  const next = Math.max(minimum, Math.min(3, state.scale * factor)); const ratio = next / state.scale;
  state.x = cx - (cx - state.x) * ratio; state.y = cy - (cy - state.y) * ratio; state.scale = next; transform();
}
function selectNode(nodeId) {
  state.selected = visibleSelection(state.visibleMap, nodeId);
  showAddress();
  const tabStop = state.view && canvasTabStop(state.visibleMap, state.view.shown, state.selected);
  for (const card of document.querySelectorAll('.node')) { const chosen = card.dataset.node === state.selected; card.classList.toggle('selected', chosen); if (chosen) card.setAttribute('aria-current', 'true'); else card.removeAttribute('aria-current'); card.tabIndex = card.dataset.node === tabStop ? 0 : -1; }
  $('#focus-selected').disabled = !state.selected; renderDetail(); outline.showSelection(); jot.render(); placeCaptions();
}
// Git status of the open map (H9). Checked when a map opens, when the user asks, and at most every 10 seconds
// after this browser saves or a fetch brings a changed map (a pull or an agent's result); never on every poll.
function showGitStatus() {
  const historic = state.historyStep !== null, label = $('#saved-state');
  const status = state.gitStatus?.mapId === state.map?.id ? state.gitStatus.value : null;
  label.textContent = historic ? (state.example ? 'Example, not saved' : state.versionPreview ? 'Saved version, read-only' : 'Read-only history') : state.cut ? 'Not connected' : gitStatusLabel(status);
  label.disabled = historic; $('#saved-state-detail').textContent = historic ? '' : gitStatusDetail(status);
  label.classList.toggle('git-conflict', !historic && status?.state === 'conflict');
}
async function checkGitStatus({ force = false } = {}) {
  const mapId = savedMap()?.id; if (!mapId) return;
  clearTimeout(state.gitTimer);
  const wait = gitCheckDelay({ last: state.gitStatus, mapId, now: Date.now(), force });
  if (wait) { state.gitTimer = setTimeout(() => { if (state.map?.id === mapId) checkGitStatus({ force: true }); }, wait); return; }
  // `at` is when this check started; only the latest check's reply is shown.
  const request = state.gitRequest = (state.gitRequest ?? 0) + 1;
  state.gitStatus = { mapId, at: Date.now(), value: state.gitStatus?.mapId === mapId ? state.gitStatus.value : null };
  const value = await api(`/maps/${mapId}/git-status`).catch(() => null);
  if (request !== state.gitRequest || state.map?.id !== mapId) return;
  state.gitStatus.value = value ?? { state: 'unknown' }; // A failed check says so rather than showing an older result.
  showGitStatus();
}
$('#saved-state').addEventListener('click', () => { $('#saved-state').textContent = 'Checking Git…'; checkGitStatus({ force: true }); });
// Opens a map at `nodeId` when it has that idea, otherwise at its root. `push` adds a history entry; opening
// what the address already names (startup, Back and Forward) replaces it instead.
async function openMap(id, { nodeId = null, push = true } = {}) {
  const version = ++openVersion;
  try {
    const map = await api(`/maps/${id}`); if (version !== openVersion) return;
    state.outsideSeen[id] = map.outsideChange?.at; // Only changes that arrive while the map is open are announced.
    leaveExample(); state.map = map; state.selected = map.nodes.some(node => node.id === nodeId) ? nodeId : map.rootId; state.branchFocus = null; historyView.reset(); state.filter = null; state.reviewing = null; state.restartPreview = null; navigation(false);
    $('#find-node').value = ''; $('#node-results').hidden = true;
    writePreference('explore-map', id); showAddress({ push });
    // A link to an idea centres on it.
    sinceVisit.open(map); renderMap(nodeId && nodeId !== map.rootId ? true : 'open'); renderRail(); checkGitStatus({ force: true }); labels.load(); // A pull may have changed the shared label setting (#155).
  } catch (error) { toast(error.message); }
}
// Address routing (H2). The address bar always names the open map and the selected idea, so it can be copied as
// a link. This is its only writer: a new map pushes a history entry, a new selection replaces it.
function showAddress({ push = false } = {}) {
  if (!savedMap()) return;
  const address = `#${nodeAddress(state.map.id, state.selected)}`;
  if (location.hash !== address) history[push ? 'pushState' : 'replaceState'](null, '', address);
}
// Opens a referenced map and idea. A missing map keeps the current one; a missing idea shows the map's root.
async function openReference({ mapId, nodeId }, { push = true } = {}) {
  if (!state.maps.some(item => item.id === mapId)) { toast(missingMapMessage); showAddress(); return; }
  if (state.map?.id !== mapId) { await openMap(mapId, { nodeId, push }); if (state.map?.id !== mapId) return; }
  if (state.historyStep !== null || historyView.isOpen()) historyView.close({ focus: false });
  const found = !nodeId || state.map.nodes.some(node => node.id === nodeId);
  if (!found) toast(missingIdeaMessage);
  focusNode(found ? nodeId ?? state.selected : state.map.rootId);
}
// Loading, editing, Back and Forward: follow whatever the address names, unless that is already shown.
// Returns whether the address named a map; anything else in it is not a reference.
async function followAddress() {
  const target = parseAddress(location.hash.slice(1));
  if (!target) return false;
  if (target.mapId !== state.map?.id || (target.nodeId ?? state.selected) !== state.selected || state.historyStep !== null) await openReference(target, { push: false });
  return true;
}
function focusNode(nodeId) {
  if (!state.positions[nodeId] || !state.visibleMap.nodes.some(node => node.id === nodeId)) return;
  if (!state.view.shown.has(nodeId)) return folds.reveal(nodeId); // It chooses the idea once shown.
  selectNode(nodeId);
  $('#node-results').hidden = true;
  closeOverview();
  if (outline.active()) { outline.focusRow(nodeId); return; }
  centerSelected();
  nodeCard(nodeId)?.focus({ preventScroll: true });
}
// Explore this as a direction (F2): Add a direction on that idea, opened once it is shown and chosen. It is prefilled
// unless the user has a draft of their own there; an earlier hypothesis's prefill they left as it was is replaced.
async function exploreAsDirection({ nodeId, title, body }) {
  const [titleKey, bodyKey] = [`${nodeId}-title`, `${nodeId}-branch`], last = state.prefilled[nodeId];
  if ((!state.drafts[titleKey] && !state.drafts[bodyKey]) || (state.drafts[titleKey] === last?.title && state.drafts[bodyKey] === last?.body)) {
    Object.assign(state.drafts, { [titleKey]: title, [bodyKey]: body }); state.prefilled[nodeId] = { title, body };
  } else toast('Your own draft there is kept. Clear it to use this hypothesis instead.');
  await focusNode(nodeId); if (state.selected === nodeId) openEditor('suggest');
}
// A map opens showing all of it when that stays legible, otherwise centred on the selected idea (UX-34).
function openView() {
  if (!state.map || !$('#canvas').clientWidth) return;
  const { view, overview } = openingView(overviewView(visiblePositions(), viewport()), () => centeredView());
  if (view) setView(view, { overview });
}
function centerSelected() { const view = centeredView(); if (view) setView(view); }
function centeredView() {
  const node = state.visibleMap?.nodes.find(n => n.id === state.selected);
  if (!node || !$('#canvas').clientWidth) return null;
  const neighbors = state.visibleMap.nodes.filter(n => (n.parentId === node.id || n.id === node.parentId) && state.view.shown.has(n.id)).map(n => state.positions[n.id]);
  return focusedView(state.positions[node.id], viewport(), 1, neighbors);
}
function searchNodes() {
  if (!state.map) return;
  const focusedIdea = $('#node-results').contains(document.activeElement) ? document.activeElement.dataset.focusNode : null;
  const reference = parseNodeReference($('#find-node').value);
  if (reference) {
    $('#node-results').innerHTML = `<p>A link to an idea</p><button type="button" data-open-reference="${esc(`${reference.mapId}/${reference.nodeId}`)}"><strong>Open referenced idea</strong></button>`;
    $('#find-status').textContent = 'A link to an idea'; $('#node-results').hidden = false; return;
  }
  const matches = ideaSearch(state.visibleMap.nodes, $('#find-node').value); // Title first; other fields say which matched (UX-12).
  // Announced by #find-status, a live region that stays on the page; a new role=status node may go unread (#158).
  const count = matches.length ? `${matches.length} ${matches.length === 1 ? 'idea' : 'ideas'}${matches.length > 12 ? ' · showing 12, type more to narrow' : ''}` : 'No matching ideas';
  $('#find-status').textContent = count;
  $('#node-results').innerHTML = `<p>${count}</p>` + matches.slice(0, 12).map(({ node, field }) => `<button type="button" data-focus-node="${esc(node.id)}"><strong>${esc(node.title)}</strong><small>${esc(presentation(node).label)}${field === 'title' ? '' : ` · ${esc(field)}`}${state.view.shown.has(node.id) ? '' : ' · In a hidden branch'}</small></button>`).join('');
  $('#node-results').hidden = false;
  if (focusedIdea) ([...$('#node-results').querySelectorAll('[data-focus-node]')].find(button => button.dataset.focusNode === focusedIdea) || $('#find-node')).focus({ preventScroll: true });
}
$('#find-node').addEventListener('input', searchNodes);
$('#find-node').addEventListener('focus', searchNodes);
$('#find-node').addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); $('#node-results').hidden = true; }
  if (event.key === 'ArrowDown') { event.preventDefault(); $('#node-results button')?.focus(); }
  if (event.key === 'Enter') { event.preventDefault(); const first = $('#node-results button'); if (first && !$('#node-results').hidden) first.click(); }
});
$('#node-finder').addEventListener('focusout', event => { if (!event.currentTarget.contains(event.relatedTarget)) $('#node-results').hidden = true; });
$('#node-finder').addEventListener('keydown', event => { if (event.key === 'Escape') { $('#find-node').focus(); $('#node-results').hidden = true; } });
$('#focus-selected').addEventListener('click', () => focusNode(state.selected));

function visiblePositions() {
  return Object.fromEntries((state.visibleMap?.nodes || []).filter(node => state.positions[node.id] && (!state.view || state.view.shown.has(node.id))).map(node => [node.id, state.positions[node.id]]));
}
function closeOverview() {
  if (!state.filter) return;
  state.filter = null; renderOverview();
}
function renderOverview() {
  if (!state.visibleMap) return;
  const overview = mapOverview(state.visibleMap, { filters: [...(state.historyStep === null ? [impactFilter(state.visibleMap)] : []), openDiscussionsFilter(state.visibleMap, { me: state.contributor })] }), focusedFilter = document.activeElement?.dataset.filter;
  const focusedIdea = $('#overview-list').contains(document.activeElement) ? document.activeElement.dataset.focusNode : null;
  const html = progressChips(overview.groups, state.filter).map(group => `<button type="button" data-filter="${group.id}" data-command="filter" data-command-label="Show: ${group.label}" aria-expanded="${state.filter === group.id}" aria-controls="overview-panel"><span>${group.label}</span><strong>${group.nodes.length}</strong></button>`).join('');
  writeHtml($('#overview-filters'), html); // Compared with what was written, not innerHTML read back (#153).
  if (focusedFilter) $(`[data-filter="${cssQuote(focusedFilter)}"]`)?.focus({ preventScroll: true });
  moreFilters.render(overview.groups.filter(group => group.kind !== 'progress'), state.filter);
  const group = overview.groups.find(item => item.id === state.filter);
  $('#overview-panel').hidden = !group;
  const shown = group ? new Set(group.nodes.map(node => node.id)) : null, context = new Set(group?.context); // Kept visible, quieter (D4).
  for (const card of document.querySelectorAll('.node')) { card.classList.toggle('filter-muted', !!shown && !shown.has(card.dataset.node) && !context.has(card.dataset.node)); card.classList.toggle('filter-context', context.has(card.dataset.node)); }
  outline.dim(shown, context);
  if (!group) return;
  $('#overview-title').textContent = `${group.label} (${group.nodes.length})`;
  $('#overview-explanation').textContent = state.historyStep === null ? 'Choose an idea to inspect it. Opening this list never starts work.' : 'Today’s state of ideas visible at this growth step.';
  const list = group.nodes.length ? group.nodes.map(node => `<button type="button" class="overview-idea" data-focus-node="${esc(node.id)}"><strong>${esc(node.title)}</strong><small>${esc(presentation(node).label)}${group.note?.(node) ?? ''}</small>${group.lines(node).map(line => `<span>${esc(line.text)}</span>${line.detail ? `<span class="overview-detail">${esc(line.detail)}</span>` : ''}`).join('')}</button>`).join('') : `<p class="overview-empty">${esc(group.empty)}</p>`;
  // Live only: the suggested next question leads "Needs your answer", and flagged findings can be reviewed one at a time.
  const lead = state.historyStep !== null ? '' : group.id === 'answer' ? nextQuestion.html(state.map) : group.id === 'stale' && group.nodes.length ? `<button type="button" class="secondary review-all" data-review-start="">Review flagged (${group.nodes.length})</button>` : '';
  const quieter = context.size ? `<p class="form-note">Also shown, more faintly: ${context.size === 1 ? '1 idea' : `${context.size} ideas`} on dependency chains between these.</p>` : '';
  if (state.overviewList !== lead + list + quieter) $('#overview-list').innerHTML = state.overviewList = lead + list + quieter; // Never compare with innerHTML read back.
  if (focusedIdea) ([...$('#overview-list').querySelectorAll('[data-focus-node]')].find(button => button.dataset.focusNode === focusedIdea) || filterControl(state.filter))?.focus({ preventScroll: true });
}
// The control that opened a filter: its progress button, or More filters.
const filterControl = filter => $(`#overview-filters [data-filter="${cssQuote(filter ?? '')}"]`) ?? $('#more-filters'); // A progress button, or More filters.
function openFilter(filter) { state.filter = filter; $('#node-results').hidden = true; renderOverview(); }
// Since you were last here (K2): a card above the overview when a map opens or the tab is shown again.
const nextQuestion = nextQuestionPanel({ focusNode, rerender: () => { renderOverview(); $('#overview-list button')?.focus(); } });
const moreFilters = moreFiltersPanel({ openFilter, focusList: () => $('#overview-list button')?.focus() });
const sinceVisit = sinceVisitPanel({ openFilter, focusAfterDismiss: () => $('#overview-filters button')?.focus() });
// Shown again: refresh at once and render, so what arrived while hidden is summarised before anything else. The
// render runs even when nothing changed, only to finish that summary.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  await refresh(); if (state.map) renderMap(); schedulePoll();
  const held = state.heldToasts; state.heldToasts = null; if (held?.length) toast([...new Set(held)].join(' '));
});
$('#overview-filters').addEventListener('click', event => {
  const button = event.target.closest('[data-filter]'); if (!button) return;
  openFilter(state.filter === button.dataset.filter ? null : button.dataset.filter);
});
$('#overview-filters').addEventListener('keydown', event => {
  if (event.key === 'ArrowDown' && state.filter) { event.preventDefault(); $('#overview-list button')?.focus(); }
});
$('#close-overview').addEventListener('click', () => { const filter = state.filter; closeOverview(); filterControl(filter)?.focus(); });
$('#overview-panel').addEventListener('keydown', event => {
  if (event.key === 'Escape') { const filter = state.filter; closeOverview(); filterControl(filter)?.focus(); }
});

// History (#361): one panel over the saved versions, with the growth steps from before the first one; see history-panel.js.
const historyView = dialogs.register(historyPanel({ $, state, api, act, toast, redraw: () => renderMap(false, true), busy: () => Boolean(gesture || state.mutating), savedMap }));
// The canvas's keys, ↶ Undo and ⟲ Reset layout (#164); see canvas-commands.js. Undo and rename act on the live map only.
const editable = () => state.historyStep === null && !!savedMap(), when = (can, run) => () => { if (!can()) return false; run(); return true; };
const shortcuts = { 'zoom-in': when(() => true, () => zoom(1.2)), 'zoom-out': when(() => true, () => zoom(1 / 1.2)), 'fit-map': when(() => true, fitMap), 'focus-selected': when(() => !!state.selected, () => focusNode(state.selected)),
  undo: when(editable, () => historyView.undoLast()), rename: when(() => editable() && canRename(state.map.nodes.find(node => node.id === state.selected)), () => openEditor('rename')) };
canvasCommands({ live: () => !!state.map, run: name => shortcuts[name]?.() === true, button: $('#reset-layout'),
  // Only a reset that was saved lays the map out afresh; a refused one keeps every idea where it was.
  reset: async () => {
    const mapId = state.map?.id; if (!await act(null, 'reset-layout') || state.map?.id !== mapId) return;
    state.liveLayout = null; state.graphKey = null; renderMap(); fitMap(); toast('Layout reset. Everyone who opens this map now gets the automatic layout.');
  } });
$('#undo-last').addEventListener('click', () => historyView.undoLast());
const labels = labelsControl({ button: $('#labels-toggle'), world: $('#world'), api, toast, changed: () => placeCaptions() }); $('#symbols-list').innerHTML = symbolsHtml(); // #155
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
  renderDetail(true);
  document.querySelector('#detail .restart-preview')?.focus();
}
// After a flag is resolved, move to the next flagged finding, or finish when none are left.
function advanceReview(nodeId, position, message) {
  toast(message);
  if (!state.reviewing) return;
  const queue = reviewQueue(state.map).filter(id => id !== nodeId);
  if (!queue.length) { state.reviewing = null; renderDetail(true); toast('All flagged findings are reviewed.'); return; }
  focusNode(queue[Math.min(Math.max(0, position), queue.length - 1)]); renderDetail(true);
}
// A ⋯ menu opens on its button, moves with the arrow keys, and closes with Escape back to its button.
function openMenu(toggle) {
  const menu = document.getElementById(toggle.getAttribute('aria-controls')); if (!menu) return;
  menu.hidden = false; toggle.setAttribute('aria-expanded', 'true');
  menu.querySelector('[role="menuitem"]:not([hidden])')?.focus();
}
function closeMenus(returnFocus = false) {
  let inInspector = false;
  for (const menu of document.querySelectorAll('.item-menu:not([hidden])')) {
    menu.hidden = true; inInspector ||= !!menu.closest('#detail');
    const toggle = document.querySelector(`[aria-controls="${cssQuote(menu.id)}"]`);
    toggle?.setAttribute('aria-expanded', 'false');
    if (returnFocus) toggle?.focus();
  }
  // What arrived while an inspector menu was open shows now, once this click or key has been handled: a redraw
  // during it would detach the control it is acting on (#153).
  if (inInspector) setTimeout(() => { if (state.detailDeferred && state.visibleMap) renderDetail(); });
}
document.addEventListener('keydown', event => {
  const menu = event.target.closest?.('.item-menu');
  if (menu) {
    const items = [...menu.querySelectorAll('[role="menuitem"]:not([hidden])')], index = items.indexOf(event.target);
    if (event.key === 'Escape') { event.preventDefault(); closeMenus(true); }
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); items[menuFocusIndex(Math.max(0, index), event.key, items.length)]?.focus(); }
    else if (event.key === 'Tab') closeMenus();
    return;
  }
  const row = event.target.closest?.('[data-reason-for]');
  if (row && event.key === 'Escape') { row.hidden = true; document.querySelector(`[data-menu="${cssQuote(row.dataset.reasonFor)}"]`)?.focus(); }
  if (row && event.key === 'Enter') { event.preventDefault(); row.querySelector('[data-send-reason]')?.click(); }
});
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

// Opens one of the idea's editors, such as Add a connection, and focuses its first field. The editor is opened on the
// page first, because a re-render copies each editor's open state from the page.
function openEditor(name) {
  const editor = $('#detail').querySelector?.(`details[data-editor="${name}"]`); if (editor) editor.open = true;
  state.editors[`${state.selected}:${name}`] = true; renderDetail(true);
  $('#detail').querySelector?.(`details[data-editor="${name}"] :is(input, select, textarea)`)?.focus();
}
function detailFocusKey(element) {
  const form = element.closest('form'), editor = element.closest('details[data-editor]');
  return JSON.stringify([element.tagName, element.getAttribute('href'),
    ...['explore', 'cancel', 'accept', 'branchBrief', 'select', 'copyLink', 'menu', 'pinGo', 'pinUnpin', 'fold', 'unfold', 'branchFocus', 'questionId', 'origin', 'compare', 'with'].map(key => element.dataset[key] ?? null),
    form?.dataset.question || form?.id || null, editor?.dataset.editor || null]);
}
function renderDetail(force = false) {
  const detail = $('#detail'), previousNode = detail.dataset.nodeId;
  const historic = state.historyStep !== null;
  const active = detail.contains(document.activeElement) ? document.activeElement : null;
  // Keep the DOM control itself: copying its value/caret loses native undo and IME composition.
  // A poll waits while the user types in a draft or has a ⋯ menu open (#153), as the rail does.
  if (!force && previousNode === state.selected && detail.dataset.history === String(historic) && (active?.dataset.draft || detail.querySelector?.('.item-menu:not([hidden])'))) {
    state.detailDeferred = true;
    return;
  }
  state.detailDeferred = false;
  detail.dataset.history = String(historic);
  for (const editor of detail.querySelectorAll('details[data-editor]')) state.editors[`${previousNode}:${editor.dataset.editor}`] = editor.open;
  const focus = active ? active.dataset.draft ? { key: active.dataset.draft, start: active.selectionStart, end: active.selectionEnd } : { control: detailFocusKey(active) } : null;
  const scroll = previousNode === state.selected ? detail.scrollTop : 0;
  if (previousNode !== state.selected) { state.doneWhenEditing = null; state.whatIf = null; } // Editing ends when another idea is shown.
  detail.dataset.nodeId = state.selected || '';
  const n = state.visibleMap.nodes.find(n => n.id === state.selected);
  if (!n) { detail.innerHTML = `<div class="detail-empty"><span>◇</span>${historic ? 'Select an idea visible at this growth step to read today’s findings.' : 'Select an idea to look closer.'}</div>`; return; }
  const completed = branchComplete(n), kind = kindOf(n);
  const pending = ['suggested', 'queued', 'running', 'awaiting-answer', 'interrupted'].includes(n.status);
  const job = state.visibleMap.jobs.filter(j => j.nodeId === n.id && isInvestigationJob(j)).at(-1), elsewhere = inspectorElsewhere(job); // SEC-5
  const nearby = state.visibleMap.nodes.filter(node => node.id === n.parentId || node.parentId === n.id);
  // Answered questions show how sure the answer is; open ones can wait; waiting ones collapse together.
  const answeredBy = q => q.answeredBy?.name ? `<small class="answered-by">Answered by ${esc(q.answeredBy.name)}${answeredSince(q) ? ` · ${esc(new Date(answeredSince(q)).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))}` : ''}</small>` : '';
  const certainty = q => {
    if (!q.answer) return '';
    if (q.supersededAt || historic) return `<small class="certainty-label">${esc(certaintyText(q))}</small>`;
    const current = effectiveAnswerState(q);
    return `<label class="certainty"><span class="visually-hidden">How sure is this answer?</span><select data-certainty="${esc(q.id)}" data-node-id="${esc(n.id)}"${current.recorded ? '' : ' title="Certainty not recorded"'}>${answerStates.map(value => `<option value="${value}"${value === current.state ? ' selected' : ''}>${answerStateLabels[value]}</option>`).join('')}</select></label>`;
  };
  // What the agent did or is doing about one question: explanations and research, never an answer.
  const agentWork = q => ({ question: q, jobs: state.visibleMap?.jobs || [], listening: agentListening(), seen: state.helpSeen });
  // Options with a suggested answer can start the user's draft; nothing is saved until they press Save.
  const suggestions = q => { const drafts = (n.options || []).filter(option => option.suggestedAnswer); return drafts.length ? `<div class="suggested-answers"><span>Start from a suggested answer:</span>${drafts.map(option => `<button type="button" class="text-button" data-suggest-answer="${esc(option.id)}" data-question-id="${esc(q.id)}">${esc(option.title)}</button>`).join('')}</div>` : ''; };
  const questionForm = (q, waiting) => `<form class="question-box" data-question="${esc(q.id)}" data-node-id="${esc(n.id)}"><div class="question-label">${waiting ? 'Saved for later' : 'A question for you'}</div><p id="question-label-${esc(q.id)}">${esc(q.text)}</p>${importanceHtml(q)}${promptedByHtml(q, { status: projectBrief.status() })}${questionMenuHtml(q, { nodeId: n.id, kind: waiting ? 'waiting' : 'open', lastBlocking: !waiting && blockingCount === 1 })}${earlierExplanationHtml(agentWork(q))}${questionResearchHtml(agentWork(q))}<textarea name="answer" aria-labelledby="question-label-${esc(q.id)}" placeholder="What do you think?" maxlength="12000" data-command="answer" data-command-label="Answer" data-node-id="${esc(n.id)}" data-question-id="${esc(q.id)}" data-draft="${esc(q.id)}" required>${esc(state.drafts[q.id] ?? '')}</textarea>${suggestions(q)}<div class="question-actions"><button type="submit" class="primary">Save</button></div></form>`;
  // An answer being saved already counts as answered here, so the next question shows at once.
  const questions = state.pendingAnswers ? n.questions.map(q => !q.answer && state.pendingAnswers[q.id] !== undefined ? { ...q, answer: state.pendingAnswers[q.id], answerState: 'tentative' } : q) : n.questions;
  const live = !completed && !historic, blockingCount = questions.filter(isBlocking).length, pins = pinsOf(state.map);
  const pinItems = q => [pinMenuItem({ nodeId: n.id, questionId: q.id, pins })];
  const changeEditor = q => changeEditorHtml(n, q, { completed, draft: state.drafts[`change-${q.id}`], restartPreview: state.restartPreview });
  // A question being regenerated shows where its replacement will appear; it never promises background work.
  const pendingBox = q => `<div class="question-box pending-question"><div class="question-label">Getting a new question…</div><p>${esc(q.text)}</p><p class="form-note">${agentListening() ? 'Your agent is writing a better question.' : 'Queued for your agent.'}</p></div>`;
  const dismissed = questions.filter(q => q.dismissedAt && q.replacedBy !== 'pending');
  const canRestore = q => live && n.status === 'awaiting-answer' && !q.replacedBy;
  const importance = q => importanceLabel(q.importance) ? `<small class="certainty-label">${importanceLabel(q.importance)}</small>` : '';
  const record = q => `<div class="answer"${q.answer ? ` data-answer-for="${esc(q.id)}" tabindex="-1"` : ''}><strong>${esc(q.text)}</strong>${importance(q)}${promptedByHtml(q, { status: projectBrief.status() })}${q.answer ? `${q.supersededAt ? '<em>Answer from an earlier premise.</em><br>' : ''}${esc(q.answer)}${certainty(q)}${answeredBy(q)}${pinnedLabel(pins, { nodeId: n.id, questionId: q.id })}${(q.previousAnswers || []).map(p => `<small class="certainty-label">Earlier answer: ${esc(p.answer)}</small>`).join('')}${historic ? '' : q.supersededAt ? questionMenuHtml(q, { nodeId: n.id, kind: 'superseded', items: pinItems(q) }) : questionMenuHtml(q, { nodeId: n.id, kind: 'answered', completed, items: [...pinItems(q), ...whatIfItem(n, q, { completed })] }) + (completed ? '' : questionResearchHtml(agentWork(q))) + changeEditor(q) + whatIfEditorHtml(n, q, { drafts: state.drafts, open: state.whatIf === q.id })}` : q.supersededAt ? 'Superseded by a changed premise; no answer is needed.' : state.example ? 'Waiting for your answer. In your own map, you answer it here.' : historic ? 'Unanswered. Return to live to continue this question.' : q.deferredAt ? 'Saved for later. Add a new direction to explore it.' : 'Unanswered historical question. Add a new direction to investigate it.'}</div>`;
  const waiting = live ? questions.filter(isSavedForLater) : [];
  const listHtml = questions.filter(q => !waiting.includes(q) && !dismissed.includes(q)).map(q => live && q.replacedBy === 'pending' && !q.supersededAt ? pendingBox(q) : live && isBlocking(q) ? questionForm(q, false) : record(q)).join('');
  // One question at a time: a counter, the current question, earlier answers collapsed, and Show all.
  const sequence = live ? questionSequence({ questions }) : null;
  const oneAtATime = sequence?.current && sequence.total > 1 && !state.showAllQuestions;
  const yours = questions.filter(q => q.answer && !q.supersededAt);
  const questionHtml = (oneAtATime
    ? questions.filter(q => q.supersededAt).map(record).join('')
      + (yours.length ? `<details class="saved-for-later your-answers" data-editor="your-answers"><summary>Your answers (${yours.length})</summary>${yours.map(record).join('')}</details>` : '')
      + `<p class="question-counter" aria-live="polite">Question ${sequence.index} of ${sequence.total}</p>${questionForm(sequence.current, false)}`
      + questions.filter(q => q.replacedBy === 'pending' && !q.supersededAt).map(pendingBox).join('')
      + '<button type="button" class="text-button show-questions" data-show-all-questions>Show all</button>'
    : listHtml
      + (sequence?.current && sequence.total > 1 ? '<button type="button" class="text-button show-questions" data-show-one-question>Show one at a time</button>' : '')
      + (sequence && !sequence.current && sequence.total > 1 && ['queued', 'running'].includes(n.status) ? `<p class="state-note">That’s all for now. ${continueText(n.status === 'running' || agentListening())}</p>` : ''))
    + (waiting.length ? `<details class="saved-for-later" data-editor="saved-for-later"><summary>Saved for later (${waiting.length})</summary>${waiting.map(q => questionForm(q, true)).join('')}</details>` : '')
    + (dismissed.length ? `<details class="saved-for-later dismissed-questions" data-editor="dismissed-questions"><summary>Dismissed (${dismissed.length})</summary>${dismissed.map(q => `<div class="answer"><strong>${esc(q.text)}</strong>${q.ratingReason ? `<small class="certainty-label">${esc(q.ratingReason)}</small>` : ''}${q.replacedBy ? '<small class="certainty-label">Replaced by a new question.</small>' : ''}${canRestore(q) ? `<button type="button" class="text-button" data-q-restore data-question-id="${esc(q.id)}" data-node-id="${esc(n.id)}">Bring back</button>` : ''}</div>`).join('')}</details>` : '');
  // Reviewing flagged findings: one step at a time, at the top of the inspector.
  let reviewHtml = '';
  if (state.reviewing && !historic) {
    const queue = reviewQueue(state.map), index = queue.indexOf(n.id);
    // A resolved finding re-renders before the walk-through moves on; leaving is up to Done or an empty queue.
    if (index >= 0) reviewHtml = reviewStepHtml({ map: state.map, nodeId: n.id, index, total: queue.length });
  }
  // Three bands (UX-9): Read (what the agent found), Act (what the user can do now) and Context (where the idea sits).
  // Sections with nothing to say are left out, so the findings come first.
  const read = `<p class="detail-summary">${esc(n.summary)}</p>${scenarioHtml(state.visibleMap, n, { live: !historic })}${basisHtml(n)}${n.acceptedBy?.name ? `<p class="accepted-by">Accepted by ${esc(n.acceptedBy.name)}</p>` : ''}
    ${n.body && n.body !== n.summary ? `<h3 class="section-label">${n.status === 'suggested' ? 'What to explore' : 'Notes & findings'}</h3><div class="prose">${prose(n.body)}</div>` : ''}
    ${job?.stale && job.result ? `<h3 class="section-label">Result from the earlier premise</h3><div class="prose">${prose(job.result.body)}</div>` : ''}
    ${claimsHtml(n)}${n.sources.length ? `<h3 class="section-label">Sources & evidence</h3>${n.sources.map(s => sourceLinkHtml(s.url, `${esc(s.title)} <span aria-hidden="true">↗</span><small>${esc(s.note)}</small>`, { className: 'evidence-link' })).join('')}` : ''}
    ${optionsHtml(n, option => optionLimitationNotes(n, option), reconsideredHtml(state.visibleMap, n))}${limitationsHtml(n, { live: !historic, map: state.visibleMap })}
    ${hypothesisHtml(n)}${notesHtml(n)}${n.id === state.map?.rootId ? goalSectionHtml(state.visibleMap) : ''}`;
  const actions = `${historic ? `<p class="state-note history-detail-note">${esc(readOnlyNote(state))}</p>` : ''}
    ${state.versionPreview && n.id !== state.versionPreview.map.rootId ? branchRestore.html(n.id) : ''}
    ${n.stale ? `<p class="state-note warning">An earlier premise changed. These findings need another look before you rely on them.${!historic && !reviewHtml ? ` <button type="button" class="text-button" data-review-start="${esc(n.id)}">Review this</button>` : ''}</p>` : ''}
    ${completed && !historic ? '<p class="state-note">This branch is complete. Add a new direction to keep exploring; these findings stay here.</p>' : ''}
    ${n.status === 'suggested' && !historic ? '<p class="state-note">A suggested idea. Nothing runs until you choose to explore it.</p>' : ''}
    ${n.status === 'queued' && !historic ? `<p class="state-note">${elsewhere.note ?? (agentListening() ? 'Your agent will pick up this branch next.' : 'Saved in the queue. Connect your agent to start exploring it.')}</p>` : ''}
    ${n.status === 'running' && !historic ? `<p class="state-note">Your agent is exploring this direction. New questions and findings will appear here. ${claimedWords(job)}</p>` : ''}
    ${job?.error ? `<p class="state-note warning">${esc(job.error)}</p>` : ''}
    ${!historic ? `<div class="detail-actions">${elsewhere.action}${canExplore(n, completed) ? `<button class="primary" data-explore="${esc(n.id)}" data-command="explore" data-node-id="${esc(n.id)}">${n.status === 'suggested' ? 'Explore this branch' : 'Retry exploration'}</button>` : ''}${!completed && ['queued', 'running'].includes(n.status) ? `<button class="secondary" data-cancel="${esc(n.id)}" data-command="cancel" data-node-id="${esc(n.id)}">Stop exploration</button>` : ''}${n.status === 'explored' && n.reviewState !== 'accepted' && !n.stale ? `<button class="secondary" data-accept="${esc(n.id)}" data-command="accept" data-node-id="${esc(n.id)}">Accept finding</button>` : ''}<button class="secondary" data-branch-brief="${esc(n.id)}" data-command="branch-brief" data-node-id="${esc(n.id)}">Branch brief</button></div>` : ''}
    ${doneWhenSection(n, { completed, live: !historic, editing: state.doneWhenEditing === n.id, drafts: state.drafts })}
    ${pinnedAnswersHtml(state.visibleMap, pins, { selectedId: n.id, open: questions.some(isBlocking), live: !historic })}
    ${questionHtml}
    ${!historic ? `<details data-editor="suggest"><summary data-command="add-direction" data-command-editor="suggest" data-node-id="${esc(n.id)}">Add a direction</summary><form id="suggest-form" data-node-id="${esc(n.id)}"><label for="branch-title">What's worth exploring?</label><input id="branch-title" name="title" maxlength="100" data-draft="${esc(n.id)}-title" value="${esc(state.drafts[`${n.id}-title`] ?? '')}" required><label for="branch-body">A little context</label><textarea id="branch-body" name="body" rows="3" maxlength="4000" data-draft="${esc(n.id)}-branch">${esc(state.drafts[`${n.id}-branch`] ?? '')}</textarea>${directionKindHtml(n.id, { drafts: state.drafts })}<button type="submit" class="secondary">Add suggested idea</button></form></details>
    ${reviseEditorHtml(n, { completed, drafts: state.drafts, shown: editorShown(state.editors, n.id, 'revise') })}` : ''}
    ${!historic && n.id === state.map?.rootId ? goalEditorHtml(state.map, { drafts: state.drafts }) : ''}`;
  const context = `${nearby.length ? `<h3 class="section-label">Nearby ideas</h3>${nearby.slice(0, 12).map(node => `<button class="relationship" data-select="${esc(node.id)}">${node.id === n.parentId ? 'Back to parent' : esc(presentation(node).label)}<strong>${esc(node.title)}</strong></button>`).join('')}${nearby.length > 12 ? '<p class="form-note">More directions are available through Find an idea.</p>' : ''}` : ''}
    ${connectionsHtml(n, state.visibleMap, { live: !historic })}${!historic ? linkEditorHtml(n, state.visibleMap, { drafts: state.drafts, shown: state.editors[`${n.id}:link`] === true }) : ''}
    ${!historic ? impactHtml(state.visibleMap, n) : ''}
    ${discussionHtml(state.visibleMap, n, { live: !historic, drafts: state.drafts, starting: editorShown(state.editors, n.id, 'discussion'), me: state.contributor })}`;
  $('#detail').innerHTML = `${reviewHtml}<div class="detail-kind"><span class="kind-tag"><b aria-hidden="true">${glyphs[kind]}</b>${kind.charAt(0).toUpperCase() + kind.slice(1)}</span><span class="status-label ${pending ? 'pending' : ''}">${esc(presentation(n).label)}</span>${nodeMenuHtml(n, { live: !historic, items: [doneWhenMenuItem(n, { completed, live: !historic }), ...ideaEditorItems(n, { live: !historic, completed }), foldMenuItems(n, { map: state.visibleMap, view: state.view, live: !historic })] })}</div>${state.linkFallbackFor === n.id && state.map ? `<div class="copy-fallback"><label for="link-fallback">Copy this link</label><input id="link-fallback" readonly value="${esc(nodeReference(state.map.id, n))}"></div>` : ''}<h2>${esc(n.title)}</h2>${renameEditorHtml(n, { drafts: state.drafts, shown: !historic && editorShown(state.editors, n.id, 'rename') })}${read}
    ${actions}
    ${context}
    ${runNoteHtml(job, state.visibleMap)}`;
  // The user's open or closed choice wins; otherwise a disclosure stays as rendered (closed, or new help open).
  for (const editor of detail.querySelectorAll('details[data-editor]')) editor.open = state.editors[`${n.id}:${editor.dataset.editor}`] ?? editor.open;
  // Only help the user can actually see counts as seen, not help inside a collapsed section.
  for (const help of detail.querySelectorAll('details.question-help[open]')) if (!help.parentElement?.closest('details:not([open])')) rememberHelp(help.dataset.help);
  if (focus && previousNode === n.id) {
    const control = focus.key ? [...detail.querySelectorAll('[data-draft]')].find(item => item.dataset.draft === focus.key && (item.type !== 'radio' || item.checked))
      : [...detail.querySelectorAll('button, a[href], summary')].find(item => !item.disabled && detailFocusKey(item) === focus.control);
    if (control) { control.focus({ preventScroll: true }); if (typeof focus.start === 'number' && typeof control.setSelectionRange === 'function') control.setSelectionRange(focus.start, focus.end); } // A select has no caret (#153).
    else { detail.tabIndex = -1; detail.focus({ preventScroll: true }); }
  }
  detail.scrollTop = scroll;
}
// `onError(message)` reports a refusal instead of the toast (a batch lists its own).
function act(nodeId, type, extra = {}, { onError = toast } = {}) {
  if (!state.map || state.historyStep !== null) return Promise.resolve(false);
  const mapId = state.map.id;
  const execute = async () => {
    if (state.map?.id !== mapId || state.historyStep !== null) return false;
    state.mutating = true;
    try {
      const result = await api(`/maps/${mapId}/action`, { nodeId, type, expectedRevision: state.map.revision, expectedFingerprint: state.map.fingerprint ?? undefined, ...extra });
      state.mutations++;
      if (state.map?.id === mapId) { state.map = result; renderMap(); checkGitStatus(); }
      return true;
    } catch (error) {
      onError(error.message, error);
      // Reload acknowledged coordinates after a conflict instead of displaying an unsaved move.
      try {
        const current = await api(`/maps/${mapId}`);
        // The refusal already explained any pull, so it is not announced again later.
        if (onError === toast) state.outsideSeen[mapId] = current.outsideChange?.at;
        if (state.map?.id === mapId) { state.map = current; renderMap(); }
      } catch (failure) { connectionView(Boolean(failure.offline)); }
      return false;
    } finally { state.mutating = false; }
  };
  const result = actionTail.then(execute); actionTail = result.catch(() => {}); return result;
}
let createVersion = 0;
function showCreate() {
  createVersion++;
  $('#create-error').textContent = '';
  $('#create-form').querySelector('button[type="submit"]').disabled = false;
  $('#create-dialog').showModal(); $('#idea').focus();
}
function showWelcome() {
  openVersion++; leaveExample(); state.map = null; state.visibleMap = null; state.selected = null; historyView.reset(); state.filter = null; state.reviewing = null; state.restartPreview = null; removePreference('explore-map'); navigation(false);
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
commandPalette({ $, $$: selector => [...document.querySelectorAll(selector)], state, focusNode, openEditor, toast, beforeOpen: () => tools.render() }); // Map tools' rows follow its rules (#241).
// The minimap (Z10): it moves the view as a pan does, so the map stays where the user left it.
const phone = phoneInspector({ $, narrow: () => matchMedia('(max-width: 700px)').matches, focusIdea: () => focusNode(state.selected) }); // UX-20 (#247)
const minimap = minimapPanel({ $, state, positions: visiblePositions, viewport, moveView: view => setView(view) });
// Back on the map the canvas is shown again, so it measures now. Focus that was in the outline goes to the selected idea.
// Collapse and focus branches (Z6). The document's click handler routes the ⋯ menu items and the branch bar here.
const folds = foldsPanel({ $, state, act, toast, closeMenus, redraw: () => renderMap(false, true), fitMap, focusNode, showAddress: () => showAddress() });
const outline = outlinePanel({ $, $$: selector => [...document.querySelectorAll(selector)], glyphs, state, select: selectNode,
  fold: (id, collapsed) => folds.foldRow(id, collapsed), showMap: ({ refocus }) => {
  if (!state.map) return;
  (state.selected ? centerSelected : fitMap)();
  placeCaptions(); // The canvas was hidden, so captions placed meanwhile measured nothing (#233).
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
const rail = railPanel({ maps: () => state.maps, currentId: () => state.map?.id, unreadableLabel, api, openReference, recover: recoverDialog({ api, openMap: id => openMap(id), refresh: () => refresh(), resolveConflict: target => merge().then(dialog => dialog.open({ mapId: target.id, title: target.title }), error => toast(`This tool could not be loaded: ${error.message}`)) }),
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
$('#create-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target, button = event.submitter || form.querySelector('button[type="submit"]');
  button.disabled = true; $('#create-error').textContent = '';
  const version = createVersion, navigationVersion = openVersion, dialog = $('#create-dialog');
  const data = new FormData(form), submittedIdea = data.get('idea'), submittedTitle = data.get('title');
  const idea = submittedIdea.trim(), title = submittedTitle.trim() || idea.split(/\s+/).slice(0, 7).join(' ').slice(0, 100);
  const currentDraft = () => version === createVersion && navigationVersion === openVersion && dialog.open && $('#idea').value === submittedIdea && $('#title').value === submittedTitle;
  try {
    const map = await api('/maps', { title, idea, ...goalInput(data) });
    await refresh();
    const follow = currentDraft();
    if (follow) { dialog.close(); form.reset(); await openMap(map.id); }
    toast(follow ? 'Your idea is saved. Its first exploration is queued.' : `“${map.title}” is saved in Maps. Its first exploration is queued.`);
  } catch (error) {
    if (currentDraft()) $('#create-error').textContent = error.message;
    else toast(`Could not save “${title}”: ${error.message}`);
  } finally {
    if (version === createVersion) button.disabled = false;
  }
});
// The example map (PRODUCT-24): a fixture in this tab only, read-only like a saved version, with a banner and three
// pointers. Nothing is sent to the server or written under ideas/.
const example = exampleBar({ bar: $('#example-bar'), select: id => focusNode(id), startOwn: () => { showWelcome(); showCreate(); } });
function openExample() {
  openVersion++; historyView.reset(); navigation(false);
  const map = exampleView();
  Object.assign(state, { map, example: true, historySource: map, historyStep: growthTimeline(map).latestStep, selected: map.rootId, branchFocus: null, filter: null, reviewing: null, restartPreview: null });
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
  'data-open-reference': (event, element) => { const [mapId, nodeId] = element.dataset.openReference.split('/'); $('#find-node').value = ''; $('#node-results').hidden = true; return openReference({ mapId, nodeId }); },
  'data-select': (event, element) => focusNode(element.dataset.select),
  'data-example': (event, element) => { const starter = starterIdeas[element.dataset.example]; if (starter) { $('#idea').value = starter.idea; $('#title').value = starter.title; $('#idea').focus(); } },
  'data-branch-brief': (event, element) => showBrief(element.dataset.branchBrief),
  'data-review-start': (event, element) => {
    const id = element.dataset.reviewStart || reviewQueue(state.map)[0]; if (!id) return;
    state.reviewing = {}; state.filter = null; renderOverview(); focusNode(id); renderDetail(true);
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
  'data-link-open': () => { closeMenus(); openEditor('link'); },
  'data-unlink': async (event, element) => { if (await act(element.dataset.from, 'unlink', { to: element.dataset.to, relation: element.dataset.relation })) toast('Connection removed.'); },
  'data-menu': (event, toggle) => { const opening = toggle.getAttribute('aria-expanded') !== 'true'; closeMenus(); if (opening) openMenu(toggle); },
  'data-cancel': simpleAction('cancel', 'cancel', 'Cancelled. An active agent may finish its current step.'),
  'data-accept': simpleAction('accept', 'accept', 'Finding accepted.'),
  'data-node': (event, card) => focusNode(card.dataset.node), // A canvas idea.
});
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
  if (suppressClick) { suppressClick = false; return; } // The click that ends a drag is not a click.
  if (!event.target.closest('#node-finder')) $('#node-results').hidden = true;
  if (!event.target.closest('.item-menu, [data-menu]')) closeMenus(); // A click outside a ⋯ menu closes it.
  return clicks.dispatch(event);
});
$('#detail').addEventListener('keydown', doneWhenKey);
$('#detail').addEventListener('input', event => { if (event.target.dataset.draft) state.drafts[event.target.dataset.draft] = event.target.value; });
$('#detail').addEventListener('submit', async event => {
  event.preventDefault(); if (state.historyStep !== null) return;
  const submittedMapId = state.map?.id;
  const form = event.target, button = event.submitter || form.querySelector('button[type="submit"]'); // requestSubmit() has none (#153).
  if (button) button.disabled = true;
  const data = Object.fromEntries(new FormData(form)); const node = form.dataset.nodeId;
  const fields = [...form.querySelectorAll('[data-draft]')].filter(field => field.type !== 'radio' || field.checked);
  const submittedDrafts = new Map(fields.map(field => [field.dataset.draft, field.value]));
  // An answer is final once saved; do not allow a second, unsavable answer during the request.
  const answerFields = form.dataset.question ? fields.map(field => [field, field.readOnly]) : [];
  for (const [field] of answerFields) field.readOnly = true;
  try {
    let success = false;
    if (form.dataset.question) {
      // Show the next question at once; the answer stays local until the server confirms it, and a failure brings the question back.
      const questionId = form.dataset.question;
      state.pendingAnswers = { ...(state.pendingAnswers || {}), [questionId]: data.answer };
      if (!state.showAllQuestions) { renderDetail(true); focusAfterAnswer(questionId); }
      try { success = await act(node, 'answer', { questionId, answer: data.answer }); }
      finally { delete state.pendingAnswers[questionId]; }
      if (!success) renderDetail(true);
    }
    if (form.id === 'suggest-form') success = await act(node, 'suggest', suggestPayload(data));
    const asked = discussionRequest(form, data) ?? whatIfRequest(form, data); if (asked) success = await act(node, asked.type, asked.input); // Comment or pass on (H6, #365), or what if (E3).
    if (success && asked?.closes) { state[asked.closes] = null; if (asked.focus) { renderDetail(true); [...$('#detail').querySelectorAll(asked.focus)].at(-1)?.focus(); } } // Its inline editor closes; focus goes where it says.
    if (form.id === 'guidance-form') {
      const edits = goalEdits(state.map, data);
      // Nothing changed: the editor closes and its drafts go, so a later change by someone else shows as it is.
      if (!Object.keys(edits).length) { for (const key of submittedDrafts.keys()) delete state.drafts[key]; form.closest('details').open = false; return; }
      success = await act(node, 'set-guidance', edits);
    }
    if (form.id === 'link-form') success = await act(node, 'link', { to: data.to, relation: data.relation, ...(data.note.trim() ? { note: data.note.trim() } : {}) });
    if (form.id === 'rename-form') success = await act(node, 'rename', { title: data.title }); // #164
    if (form.id === 'revise-form') success = await act(node, form.dataset.completed === 'true' ? 'fork-revision' : 'revise', form.dataset.completed === 'true' ? { ...data, start: true } : data);
    if (success) {
      let newerDrafts = false; closeSavedEditor(form, state); // A form opened from the idea's ⋯ menu closes (#352).
      for (const [key, value] of submittedDrafts) {
        if (state.drafts[key] === value) delete state.drafts[key];
        else if (state.drafts[key] !== undefined) newerDrafts = true;
      }
      const active = $('#detail').contains(document.activeElement) ? document.activeElement : null;
      const preserveActiveDraft = active?.dataset.draft && (!submittedDrafts.has(active.dataset.draft) || active.value !== submittedDrafts.get(active.dataset.draft));
      if (state.visibleMap) renderDetail(state.map?.id === submittedMapId && state.selected === node && !preserveActiveDraft);
      if (form.dataset.question && !preserveActiveDraft && [undefined, null, document.body, $('#detail')].includes(document.activeElement)) focusAfterAnswer(form.dataset.question);
      if (['comment', 'pass-discussion'].includes(asked?.type) && !preserveActiveDraft) $(`#detail ${discussionFocus(asked.input, node)}`)?.focus(); // H6: back to the thread.
      toast(form.dataset.question ? answerSavedText({ continues: canContinue(state.map?.nodes.find(item => item.id === node) ?? { questions: [] }), listening: agentListening(submittedMapId) }) : newerDrafts ? 'Saved the submitted version. Your newer edits are kept as a draft.' : 'Saved to your map.');
    }
  } finally {
    for (const [field, readOnly] of answerFields) field.readOnly = readOnly;
    if (button) button.disabled = false;
  }
});
// After Save, focus goes to the next open question or, when none is left, to the saved answer, so what is read next is
// the outcome rather than the whole inspector (UX-30).
function focusAfterAnswer(questionId) {
  const next = document.querySelector?.('#detail form.question-box textarea');
  if (next) next.focus(); else [...$('#detail').querySelectorAll('[data-answer-for]')].find(item => item.dataset.answerFor === questionId)?.focus();
}
$('#zoom-in').addEventListener('click', () => zoom(1.2)); $('#zoom-out').addEventListener('click', () => zoom(1 / 1.2)); $('#fit-map').addEventListener('click', fitMap);
// Scroll pans; Ctrl or ⌘ with the wheel, a trackpad pinch and two fingers zoom at the pointer (#158).
const panBy = (dx, dy) => { state.overview = false; state.x += dx; state.y += dy; transform(); };
const atCanvas = (x, y) => { const rect = $('#canvas').getBoundingClientRect(); return [x - rect.left, y - rect.top]; };
$('#canvas').addEventListener('wheel', event => {
  event.preventDefault(); if (gesture || !state.map) return;
  const step = wheelGesture(event); if (step.zoom) zoom(step.zoom, ...atCanvas(event.clientX, event.clientY)); else panBy(step.pan.dx, step.pan.dy);
}, { passive: false });
const pinch = pinchTracker();
$('#canvas').addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch') {
    pinch.down(event);
    // A second finger turns a drag into a pinch: an idea being moved goes back, and nothing is saved.
    if (pinch.pinching() && gesture) { const ended = gesture; gesture = null; $('#canvas').classList.remove('dragging'); suppressClick = true; setTimeout(() => { suppressClick = false; }, 100); if ($('#canvas').hasPointerCapture(ended.pointer)) $('#canvas').releasePointerCapture(ended.pointer); if (ended.nodeId) renderMap(false, true); }
  }
  if (event.button !== 0 || !event.isPrimary || gesture || pinch.pinching() || state.mutating || !state.map) return;
  const node = event.target.closest('.node');
  if (node && state.historyStep !== null) return;
  gesture = { pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: state.x, y: state.y, scale: state.scale, nodeId: node?.dataset.node, position: node ? { ...state.positions[node.dataset.node] } : null, paths: node ? connectionsOf($('#edges').children, node.dataset.node) : [], moved: false };
  $('#canvas').setPointerCapture(event.pointerId);
});
$('#canvas').addEventListener('pointermove', event => {
  const step = event.pointerType === 'touch' ? pinch.move(event) : null;
  if (step) { zoom(step.factor, ...atCanvas(step.x, step.y)); panBy(step.dx, step.dy); return; }
  if (!gesture || event.pointerId !== gesture.pointer) return;
  const dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY;
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
  gesture.moved = true; $('#canvas').classList.add('dragging');
  if (gesture.nodeId) {
    const pos = { x: gesture.position.x + dx / gesture.scale, y: gesture.position.y + dy / gesture.scale }; state.positions[gesture.nodeId] = pos; zoomFloor = null;
    const el = nodeCard(gesture.nodeId); el.style.left = `${pos.x}px`; el.style.top = `${pos.y}px`; redrawConnections(gesture.paths, state.positions);
  } else { state.overview = false; state.x = gesture.x + dx; state.y = gesture.y + dy; transform(); }
});
async function finishGesture(event) {
  if (!gesture || event.pointerId !== gesture.pointer) return;
  const finished = gesture; gesture = null; $('#canvas').classList.remove('dragging');
  if ($('#canvas').hasPointerCapture(event.pointerId)) $('#canvas').releasePointerCapture(event.pointerId);
  if (finished.moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 100); }
  if (event.type !== 'pointerup') { renderMap(); return; }
  if (finished.moved && finished.nodeId) renderEdges(); // Only the dragged idea's connections followed it (#231).
  if (finished.nodeId) {
    if (finished.moved) {
      selectNode(finished.nodeId);
      $('#saved-state').textContent = 'Saving position…';
      await act(finished.nodeId, 'position', { ...state.positions[finished.nodeId] });
    } else {
      suppressClick = true; setTimeout(() => { suppressClick = false; }, 100);
      focusNode(finished.nodeId); phone.reveal();
    }
  }
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) $('#canvas').addEventListener(type, finishGesture);
for (const type of ['pointerup', 'pointercancel']) $('#canvas').addEventListener(type, event => { if (event.pointerType === 'touch') pinch.up(event); });
$('#nodes').addEventListener('keydown', async event => {
  const target = canvasKeyTarget(event, state.visibleMap, state.view.shown); // Arrows, Home, Enter and Space (#246).
  if (target !== undefined) { event.preventDefault(); if (target && !gesture) focusNode(target); return; }
  const node = event.target.closest('.node');
  if (!node || !event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault(); if (state.mutating || gesture || state.historyStep !== null) return;
  const id = node.dataset.node, pos = state.positions[id];
  const x = pos.x + (event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0);
  const y = pos.y + (event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0);
  selectNode(id); await act(id, 'position', { x, y }); nodeCard(id)?.focus();
});
window.addEventListener('resize', () => { if (state.map && state.historyStep === null) { if (state.overview) fitMap(); else centerSelected(); } });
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
