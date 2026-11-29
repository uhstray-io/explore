import { constellationLayout, connectionPath, presentation, kindOf, workStateOf, overviewView, focusedView, detailLevel, branchComplete } from './graph.js';
import { cssQuote } from './dialog-focus.js';
import { growthTimeline, mapAtGrowthStep, readOnlyNote } from './history.js';
import { railPanel } from './rail.js';
import { agentDialog, offlineNotice } from './agent-dialog.js';
import { changesDialog } from './changes-dialog.js';
import { glossaryDialog } from './glossary-dialog.js';
import { sourcesDialog } from './sources-dialog.js';
import { assumptionsDialog } from './assumptions-dialog.js';
import { answersDialog } from './answers-dialog.js';
import { inboxDialog } from './inbox-dialog.js';
import { notesHtml } from './inbox.js';
import { criteriaDialog } from './criteria-dialog.js';
import { challengeDialog } from './challenge-dialog.js';
import { toolsDialog } from './tools-dialog.js';
import { adrDialog } from './adr-dialog.js';
import { handoffDialog } from './handoff-dialog.js';
import { projectBriefDialog } from './project-brief-dialog.js';
import { promptedByHtml } from './project-brief.js';
import { whatIfItem, whatIfEditorHtml, whatIfRequest, scenarioHtml, alternativeClick, compareAlternatives, compareHtml } from './alternatives.js';
import { criteriaEntryHtml, reconsideredHtml } from './criteria.js';
import { briefDialog } from './brief-dialog.js';
import { importDialog } from './import-dialog.js';
import { pinsOf, pinnedAnswersHtml, pinMenuItem, pinnedLabel, pinClick } from './pinned-answers.js';
import { doneWhenSection, doneWhenClick, doneWhenKey, doneWhenMenuItem, canExplore } from './done-when.js';
import { assignmentCardHtml, assignFormHtml, assignmentRequest, assignmentClick, assignedFilter } from './assignments.js';
import { discussionHtml, discussionRequest, discussionClick, discussionFocus, openDiscussionsFilter } from './discussions.js';
import { branchRestorePanel } from './branch-restore.js';
import { exportPanel } from './export-dialog.js';
import { createAlerts, pollDelay } from './alerts.js';
import { createApi, launchCode } from './api.js';
import { readPreference, writePreference, removePreference } from './preferences.js';
import { usageDialog } from './usage-dialog.js';
import { recoverDialog } from './recover-dialog.js';
import { mergeDialog } from './merge-dialog.js';
import { questionClick } from './question-clicks.js';
import { limitationsHtml, optionLimitationNotes, limitationClick } from './limitations.js';
import { claimsHtml, basisHtml } from './claims.js';
import { sinceVisitPanel } from './since-visit.js';
import { moreFiltersPanel } from './more-filters.js';
import { commandPalette, draftNeeded } from './command-palette.js';
import { hypothesisHtml, directionKindHtml, outcomeMarkHtml, outcomeLabel, suggestPayload, outcomePayload } from './hypothesis.js';
import { impactHtml, impactFilter } from './impact.js';
import { goalInput, goalFieldsHtml, goalSectionHtml, goalEditorHtml, goalEdits, modeLabel } from './guidance.js';
import { minimapPanel } from './minimap.js';
import { outlinePanel } from './outline.js';
import { foldsPanel, foldMenuItems, hiddenLabel } from './folds.js';
import { nextQuestionPanel } from './next-question.js';
import { answerStates, answerStateLabels, isOpen, isBlocking, isSavedForLater, effectiveAnswerState, certaintyText, answeredSince, importanceLabel } from './questions.js';
import { mapOverview, ideaMatches, visibleSelection, historyStepLabel, starterIdeas, openMapChange, unreadableLabel, outsideChangeNote, versionLabel, undoTarget, restoreSummary, optionsHtml, questionMenuHtml, menuFocusIndex, questionSequence, reviewQueue, reviewStepHtml, restartPreviewHtml, importanceHtml, nodeMenuHtml, nodeReference, parseNodeReference, nodeAddress, parseAddress, missingMapMessage, missingIdeaMessage, questionHelpHtml, gitStatusLabel, bridgeLabel, gitStatusDetail, gitCheckDelay, questionResearchHtml, questionTidyHtml, tidyArrived, connectionsHtml, linkEditorHtml, runNoteHtml, isInvestigationJob } from './workspace-view.js';
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = { map: null, visibleMap: null, maps: [], selected: null, bridge: {}, scale: 1, x: 0, y: 0, positions: {}, drafts: {}, prefilled: {}, editors: {}, refreshing: null, heldToasts: null, filter: null, historyStep: null, historySource: null, doneWhenEditing: null, assignmentPassing: null, whatIf: null, mutations: 0, outsideSeen: {}, tidyRestore: {}, helpSeen: readSeenHelp() };
// Help from the agent opens the first time it appears; once seen, it opens collapsed. Remembered in this
// browser only, as a convenience.
function readSeenHelp() { try { return new Set(JSON.parse(readPreference('explore-help-seen', '[]'))); } catch { return new Set(); } }
function rememberHelp(id) { if (state.helpSeen.has(id)) return; state.helpSeen.add(id); writePreference('explore-help-seen', JSON.stringify([...state.helpSeen].slice(-200))); }
const glyphs = { idea: '✳', research: '◇', question: '?', decision: '✓', risk: '△', hypothesis: '◐', unknown: '✳' };
// A canvas node by idea ID. IDs come from map.json, which anyone sharing the repo can edit, so they are quoted.
const nodeCard = id => $(`[data-node="${cssQuote(id)}"]`);
let toastTimer, gesture, suppressClick = false, openVersion = 0, actionTail = Promise.resolve();
const accents = ['var(--teal)', 'var(--blue)', 'var(--orange)'];
function navigation(open) { document.body.classList.toggle('rail-open', open); $('#map-navigation').inert = !open; $('#maps-toggle').setAttribute('aria-expanded', String(open)); }
$('#maps-toggle').onclick = () => navigation(!document.body.classList.contains('rail-open'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.target.closest?.('dialog')) { navigation(false); closeOverview(); }
  if (event.key === '/' && state.map && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector('dialog[open]') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) { event.preventDefault(); $('#find-node').focus(); }
});
const themeQuery = new URL(location.href).searchParams.get('theme');
let dark = (themeQuery || readPreference('explore-theme', 'light')) === 'dark';
function theme() { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; $('#theme-toggle').setAttribute('aria-pressed', String(dark)); $('#theme-toggle').dataset.commandLabel = dark ? 'Light mode' : 'Dark mode'; writePreference('explore-theme', dark ? 'dark' : 'light'); }
$('#theme-toggle').onclick = () => { dark = !dark; theme(); }; theme();
// Legacy prototype links now open the real workspace; theme is a preference, not a route.
// The launch link's one-time code (SEC-9) leaves the address bar here, before anything reads the fragment.
const startCode = launchCode(location.hash);
const currentUrl = new URL(location.href); currentUrl.searchParams.delete('variant'); currentUrl.searchParams.delete('theme'); if (startCode) currentUrl.hash = ''; history.replaceState(null, '', currentUrl);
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
// While the server cannot be reached, or this tab can no longer use it, nothing on the page claims that work is
// queued or saved, and a banner says what to do (UX-7).
function connectionView(offline = false) {
  const cut = offline || !!client.stale, connected = agentListening() && !cut, changed = Boolean(state.cut) !== cut;
  state.offline = offline; state.cut = cut;
  $('#bridge-status').classList.toggle('connected', connected);
  $('#bridge-status span').textContent = bridgeLabel({ stale: client.stale, offline, connected, listening: state.bridge.listening });
  $('#bridge-status').title = client.stale;
  const hint = $('#empty-hint');
  hint.classList.toggle('hidden', cut || !state.map || state.historyStep !== null || connected || !state.map.jobs.some(j => j.status === 'queued' && !j.unsupported));
  hint.textContent = 'Queued safely. Use the agent button above to continue.';
  const banner = $('#connection-banner'), notice = client.stale || (offline ? offlineNotice(client.session, location.port) : '');
  // An alert the first time, so a screen reader announces it once; after that a polite status.
  if (notice && banner.hidden) { banner.setAttribute('role', state.bannerShown ? 'status' : 'alert'); state.bannerShown = true; }
  banner.hidden = !notice; if (banner.textContent !== notice) banner.textContent = notice;
  if (changed && state.map) showGitStatus();
}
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
    const data = await api('/maps?archived=include'); state.maps = data.maps; state.bridge = data.bridge; renderRail(); connectionView();
    // A list requested before another map opened says nothing about the map open now.
    const current = version === openVersion ? state.map : null;
    const listed = current && data.maps.find(m => m.id === current.id), change = openMapChange(listed, current);
    if (change === 'removed' || change === 'unreadable') {
      toast(change === 'removed' ? 'This map is no longer in the workspace, for example after a branch switch.' : `${unreadableLabel(listed.problem)}. It opens again once its file is fixed, or recover an earlier version from Maps.`);
      showWelcome();
    } else if (change === 'changed') {
      // A pull can bring an older revision, so only a save made meanwhile in this tab outranks the fetched map.
      const mapId = state.map.id, mutations = state.mutations, map = await api(`/maps/${mapId}`);
      if (version === openVersion && state.map?.id === mapId && !state.mutating && !gesture && mutations === state.mutations) {
        if (tidyArrived(state.map.jobs, map.jobs, state.selected)) toast('Your tidied wording is ready under your answer.');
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
    state.baseGraph = constellationLayout({ ...source, view: null });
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
    return `<path class="edge ${e.type === 'contains' ? '' : 'semantic'} ${presentation(target).lit ? 'lit' : ''}" style="--accent:${accents[state.domains[e.to] % accents.length]}" d="${connectionPath(a, b)}"><title>${esc(e.type.replaceAll('_', ' '))}</title></path>`;
  }).join('');
}
function renderMap(fit = false, preserveView = false) {
  if (!state.map || gesture) return;
  changes.mapChanged(state.map.id, state.map.revision); exporter.mapChanged(); glossary.mapChanged();
  const historic = state.historyStep !== null;
  sinceVisit.render(state.map, { historic });
  state.timeline = growthTimeline(state.historySource || state.map);
  state.visibleMap = historic ? mapAtGrowthStep(state.historySource, state.historyStep) : state.map;
  state.selected = visibleSelection(state.visibleMap, state.selected); sources.mapChanged(); assumptions.mapChanged(); criteria.mapChanged(); inbox.mapChanged(); adr.mapChanged(); challenge.mapChanged(); handoff.mapChanged(); projectBrief.mapChanged();
  const topologyChanged = state.layoutMap !== state.map.id || state.layoutCount !== state.map.nodes.length;
  state.layoutMap = state.map.id; state.layoutCount = state.map.nodes.length;
  $('#welcome').classList.add('hidden'); $('#workspace').classList.remove('hidden');
  $('#map-title').textContent = state.map.title; $('#canvas-title').textContent = state.map.title;
  const overview = mapOverview(state.visibleMap);
  $('#canvas-subtitle').textContent = `${state.map.library?.archived ? 'Archived · ' : ''}${modeLabel(state.visibleMap) ? `${modeLabel(state.visibleMap)} · ` : ''}${overview.total} ${overview.total === 1 ? 'idea' : 'ideas'} · ${overview.explored} explored · ${overview.accepted} accepted${overview.running ? ` · ${overview.running} researching` : ''}${state.map.demo ? ' · Example map' : ''}`;
  showGitStatus();
  $('#workspace').classList.toggle('history-mode', historic);
  $('#canvas').setAttribute('aria-label', historic ? 'Map growth history. Read-only. Drag the background to pan; select an idea to view today’s findings.' : 'Constellation. Drag a node to move it or the background to pan. Focus a node and use Alt plus arrow keys to move it.');
  $('#canvas-instruction').textContent = historic ? 'Read-only history · pan or zoom to inspect · return to live to arrange ideas' : 'Drag nodes to arrange · Alt + arrow keys moves a focused node · / finds an idea';
  $('#focus-selected').disabled = !state.selected;
  layout();
  state.view = folds.render(); // Which ideas are shown (Z6); a selection a fold hid moves to the folded idea.
  const focusedNode = document.activeElement?.dataset.node;
  $('#nodes').innerHTML = state.visibleMap.nodes.filter(n => state.view.shown.has(n.id)).map(n => {
    const pos = state.positions[n.id], hidden = state.view.hiddenBelow.get(n.id);
    const root = n.id === state.map.rootId, status = presentation(n), major = root || n.parentId === state.map.rootId;
    return `<button class="node ${kindOf(n)} ${workStateOf(n)} ${root ? 'root' : ''} ${major ? 'major' : ''} ${status.lit ? 'lit' : ''} ${n.stale ? 'stale' : ''} ${n.reviewState === 'accepted' ? 'accepted' : ''} ${n.id === state.selected ? 'selected' : ''}" data-node="${esc(n.id)}" style="left:${pos.x}px;top:${pos.y}px;--accent:${accents[state.domains[n.id] % accents.length]}" aria-label="${esc(n.title)}, ${esc(status.label)}${outcomeLabel(n)}${hidden ? `, ${hiddenLabel(hidden)}` : ''}" aria-pressed="${n.id === state.selected}"><span class="node-symbol" aria-hidden="true">${glyphs[kindOf(n)]}</span>${outcomeMarkHtml(n)}<span class="node-badge" aria-hidden="true">${n.stale ? '!' : n.status === 'awaiting-answer' ? '?' : n.reviewState === 'accepted' ? '✓' : ''}</span>${hidden ? `<span class="node-hidden" aria-hidden="true">+${hidden.total}</span>` : ''}<span class="node-tooltip">${esc(n.title)} · ${esc(status.label)}</span><span class="node-caption"><span class="caption-title">${esc(n.title)}</span><span class="caption-state">${esc(status.label)}</span></span></button>`;
  }).join('');
  renderEdges(); minimap.render();
  renderDetail(); renderOverview(); outline.render(); renderHistory(); renderVersionsPanel(); tools.mapChanged();
  if (state.versionsOpen && !state.versionChoice && state.versions?.revision !== state.map.revision) loadVersions();
  if (focusedNode) nodeCard(focusedNode)?.focus({ preventScroll: true });
  if (!$('#node-results').hidden) searchNodes();
  connectionView();
  if (!preserveView && !historic && (fit || (topologyChanged && state.overview))) requestAnimationFrame(() => { if (fit) centerSelected(); else fitMap(); });
  else transform();
}
function transform() { $('#world').style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`; $('#world').style.setProperty('--graph-scale', state.scale); const detail = detailLevel(state.scale, state.detail); if (detail !== state.detail) $('#world').dataset.detail = state.detail = detail; minimap.view(); $('#zoom-value').textContent = `${state.scale < .1 ? (state.scale * 100).toFixed(1) : Math.round(state.scale * 100)}%`; }
function viewport() { return { width: $('#canvas').clientWidth, height: $('#canvas').clientHeight }; }
// Sets the canvas view. `overview` says it shows the whole map, so a resize fits it again rather than centring.
function setView(view, { overview = false } = {}) { state.overview = overview; Object.assign(state, view); transform(); }
function fitMap() {
  if (!state.map || !$('#canvas').clientWidth) return; // Hidden behind the outline: the return to the map fits it.
  setView(overviewView(visiblePositions(), viewport()), { overview: true });
}
function zoom(factor, cx = $('#canvas').clientWidth / 2, cy = $('#canvas').clientHeight / 2) {
  state.overview = false;
  const minimum = Math.min(.05, overviewView(visiblePositions(), viewport()).scale);
  const next = Math.max(minimum, Math.min(3, state.scale * factor)); const ratio = next / state.scale;
  state.x = cx - (cx - state.x) * ratio; state.y = cy - (cy - state.y) * ratio; state.scale = next; transform();
}
function selectNode(nodeId) {
  state.selected = visibleSelection(state.visibleMap, nodeId);
  showAddress();
  for (const card of document.querySelectorAll('.node')) { card.classList.toggle('selected', card.dataset.node === nodeId); card.setAttribute('aria-pressed', String(card.dataset.node === nodeId)); }
  $('#focus-selected').disabled = !state.selected; renderDetail(); outline.showSelection();
}
// Git status of the open map (H9). Checked when a map opens, when the user asks, and at most every 10 seconds
// after this browser saves or a fetch brings a changed map (a pull or an agent's result); never on every poll.
function showGitStatus() {
  const historic = state.historyStep !== null, label = $('#saved-state');
  const status = state.gitStatus?.mapId === state.map?.id ? state.gitStatus.value : null;
  label.textContent = historic ? (state.versionPreview ? 'Saved version, read-only' : 'Read-only history') : state.cut ? 'Not connected' : gitStatusLabel(status);
  label.disabled = historic; $('#saved-state-detail').textContent = historic ? '' : gitStatusDetail(status);
  label.classList.toggle('git-conflict', !historic && status?.state === 'conflict');
}
async function checkGitStatus({ force = false } = {}) {
  const mapId = state.map?.id; if (!mapId) return;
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
    state.map = map; state.selected = map.nodes.some(node => node.id === nodeId) ? nodeId : map.rootId; state.branchFocus = null; state.historyStep = null; state.historySource = null; state.filter = null; state.versionPreview = null; state.versionChoice = null; state.versions = null; state.reviewing = null; state.restartPreview = null; navigation(false);
    $('#find-node').value = ''; $('#node-results').hidden = true;
    writePreference('explore-map', id); showAddress({ push });
    sinceVisit.open(map); renderMap(true); renderRail(); checkGitStatus({ force: true });
  } catch (error) { toast(error.message); }
}
// Address routing (H2). The address bar always names the open map and the selected idea, so it can be copied as
// a link. This is its only writer: a new map pushes a history entry, a new selection replaces it.
function showAddress({ push = false } = {}) {
  if (!state.map) return;
  const address = `#${nodeAddress(state.map.id, state.selected)}`;
  if (location.hash !== address) history[push ? 'pushState' : 'replaceState'](null, '', address);
}
// Opens a referenced map and idea. A missing map keeps the current one; a missing idea shows the map's root.
async function openReference({ mapId, nodeId }, { push = true } = {}) {
  if (!state.maps.some(item => item.id === mapId)) { toast(missingMapMessage); showAddress(); return; }
  if (state.map?.id !== mapId) { await openMap(mapId, { nodeId, push }); if (state.map?.id !== mapId) return; }
  if (state.historyStep !== null) returnLive();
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
function centerSelected() {
  const node = state.visibleMap?.nodes.find(n => n.id === state.selected);
  if (!node || !$('#canvas').clientWidth) return;
  const neighbors = state.visibleMap.nodes.filter(n => (n.parentId === node.id || n.id === node.parentId) && state.view.shown.has(n.id)).map(n => state.positions[n.id]);
  setView(focusedView(state.positions[node.id], viewport(), 1, neighbors));
}
function searchNodes() {
  if (!state.map) return;
  const focusedIdea = $('#node-results').contains(document.activeElement) ? document.activeElement.dataset.focusNode : null;
  const reference = parseNodeReference($('#find-node').value);
  if (reference) {
    $('#node-results').innerHTML = `<p role="status">A link to an idea</p><button type="button" data-open-reference="${esc(`${reference.mapId}/${reference.nodeId}`)}"><strong>Open referenced idea</strong></button>`;
    $('#node-results').hidden = false; return;
  }
  const matches = ideaMatches(state.visibleMap.nodes, $('#find-node').value);
  $('#node-results').innerHTML = `<p role="status">${matches.length ? `${matches.length} ${matches.length === 1 ? 'idea' : 'ideas'}${matches.length > 12 ? ' · showing 12, type more to narrow' : ''}` : 'No matching ideas'}</p>` + matches.slice(0, 12).map(node => `<button type="button" data-focus-node="${esc(node.id)}"><strong>${esc(node.title)}</strong><small>${esc(presentation(node).label)}${state.view.shown.has(node.id) ? '' : ' · In a hidden branch'}</small></button>`).join('');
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
  const overview = mapOverview(state.visibleMap, { filters: [...(state.historyStep === null ? [impactFilter(state.visibleMap)] : []), assignedFilter(state.visibleMap), openDiscussionsFilter(state.visibleMap)] }), focusedFilter = document.activeElement?.dataset.filter;
  const focusedIdea = $('#overview-list').contains(document.activeElement) ? document.activeElement.dataset.focusNode : null;
  const html = overview.groups.filter(group => group.kind === 'progress').map(group => `<button type="button" data-filter="${group.id}" data-command="filter" data-command-label="Show: ${group.label}" aria-expanded="${state.filter === group.id}" aria-controls="overview-panel"><span>${group.label}</span><strong>${group.nodes.length}</strong></button>`).join('');
  if ($('#overview-filters').innerHTML !== html) $('#overview-filters').innerHTML = html;
  if (focusedFilter) $(`[data-filter="${focusedFilter}"]`)?.focus({ preventScroll: true });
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
const filterControl = filter => $(`#overview-filters [data-filter="${filter}"]`) ?? $('#more-filters'); // A progress button, or More filters.
function openFilter(filter) { state.filter = filter; $('#node-results').hidden = true; renderOverview(); }
// Since you were last here (K2): a card above the overview when a map opens or the tab is shown again.
const nextQuestion = nextQuestionPanel({ esc, focusNode, rerender: () => { renderOverview(); $('#overview-list button')?.focus(); } });
const moreFilters = moreFiltersPanel({ esc, openFilter, focusList: () => $('#overview-list button')?.focus() });
const sinceVisit = sinceVisitPanel({ esc, openFilter, focusAfterDismiss: () => $('#overview-filters button')?.focus() });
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

function renderHistory() {
  // A version preview reuses the read-only canvas but has its own panel.
  const historic = state.historyStep !== null && !state.versionPreview;
  $('#history-panel').hidden = !historic;
  $('#show-history').dataset.commandLabel = state.historyStep !== null ? 'Return to live' : 'Growth history';
  $('#show-history').setAttribute('aria-expanded', String(historic));
  $('#show-history').disabled = !state.timeline.steps.length;
  $('#show-brief').textContent = historic ? 'Today’s brief' : 'Map brief';
  if (!historic) return;
  const step = state.timeline.steps[state.historyStep], total = state.timeline.steps.length;
  const label = historyStepLabel(step, total);
  $('#history-slider').max = String(Math.max(0, total - 1)); $('#history-slider').value = String(state.historyStep);
  $('#history-slider').disabled = total < 2;
  $('#history-slider').setAttribute('aria-valuetext', label);
  $('#history-description').textContent = label;
  $('#history-previous').disabled = state.historyStep <= 0;
  $('#history-next').disabled = state.historyStep >= total - 1;
  $('#history-date').textContent = step?.at ? new Date(step.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'The date of these additions was not recorded.';
  $('#history-note').textContent = `Shows when ideas and connections were added. Findings, status and layout are from today. Read-only.${state.timeline.incomplete ? ' Earlier maps may have incomplete dates; undated additions appear in their own step.' : ''}`;
  $('#history-updates').hidden = state.map.revision === state.historySource.revision;
}
function setGrowthStep(index) {
  if (!state.map || gesture || state.mutating) return;
  if (!state.historySource) state.historySource = structuredClone(state.map);
  const timeline = growthTimeline(state.historySource);
  if (!timeline.steps.length) { state.historySource = null; return; }
  state.historyStep = Math.min(timeline.latestStep, Math.max(0, Number(index)));
  renderMap(false, true);
}
function returnLive() {
  const fromVersion = !!state.versionPreview;
  state.historySource = null; state.historyStep = null; state.versionPreview = null; state.versionChoice = null;
  renderMap(false, true);
  $(fromVersion ? '#show-versions' : '#show-history').focus({ preventScroll: true });
}
$('#show-history').addEventListener('click', () => { if (state.historyStep !== null) returnLive(); else setGrowthStep(state.timeline.latestStep); });
$('#return-live').addEventListener('click', returnLive);
$('#history-slider').addEventListener('input', event => setGrowthStep(event.target.value));
$('#history-previous').addEventListener('click', () => setGrowthStep(state.historyStep - 1));
$('#history-next').addEventListener('click', () => setGrowthStep(state.historyStep + 1));

// Version history: one panel to undo, preview and restore. A preview shows the saved version on the
// read-only canvas; nothing changes until the user restores.
function renderVersionsPanel() {
  const panel = $('#versions-panel'), open = !!state.versionsOpen && !!state.map;
  panel.hidden = !open; $('#show-versions').setAttribute('aria-expanded', String(open));
  if (!open) return;
  const data = state.versions, choice = state.versionChoice;
  const when = at => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const heading = `<div class="history-heading"><strong>Versions</strong><button class="secondary" data-version-close>${state.versionPreview ? 'Return to live' : 'Close'}</button></div>`;
  if (choice) {
    const undoing = choice.undo, also = undoing?.alsoUndone.length || 0;
    const shown = undoing ? undoing.undoing : choice.version; // An undo names the change it undoes.
    panel.innerHTML = `${heading}<p class="history-description" role="status">${esc(undoing ? `Undo “${versionLabel(shown)}”` : versionLabel(shown))} · ${esc(when(shown.at))}${shown.author ? ` · ${esc(shown.author)}` : ''}</p>
      <p class="version-summary">${esc(restoreSummary(choice, { undo: !!undoing }))}${also ? ` This also undoes ${also === 1 ? 'a newer change' : `${also} newer changes`} saved after yours.` : ''}</p>
      <div class="version-actions"><button class="primary" data-version-restore>${undoing ? 'Undo' : 'Restore this version'}</button><button class="secondary" data-version-back>Back to the list</button></div>
      ${undoing ? '' : `<details class="version-name"><summary>${choice.version.name ? 'Rename this version' : 'Name this version'}</summary><form data-version-name><label class="visually-hidden" for="version-name">Version name</label><input id="version-name" name="name" maxlength="120" required value="${esc(choice.version.name || '')}" placeholder="For example: Before the workshop"><button class="secondary">Save name</button>${choice.version.name ? '<button type="button" class="text-button" data-version-unname>Remove name</button>' : ''}</form></details>`}`;
    return;
  }
  if (!data) { panel.innerHTML = `${heading}<p class="history-description">Loading versions…</p>`; return; }
  const undo = undoTarget(data.versions, state.contributor);
  panel.innerHTML = `${heading}${undo ? `<button class="secondary version-undo" data-version-undo>Undo last change: ${esc(versionLabel(undo.undoing))}</button>` : ''}
    ${data.versions.length ? `<ul class="version-list">${data.versions.map(version => `<li><button data-version="${esc(version.id)}"><strong>${esc(versionLabel(version))}</strong><small>${esc([version.author, when(version.at)].filter(Boolean).join(' · '))}${version.name ? ' · named' : ''}</small></button></li>`).join('')}</ul>` : '<p class="history-description">No versions yet. Each change you save is kept here.</p>'}
    ${data.failed ? '<p class="version-note">Versions could not be loaded. Close and open the panel to try again.</p>' : ''}${data.earlierMissing ? '<p class="version-note">Earlier versions were not recorded or were tidied away. Committed ones remain in Git history.</p>' : ''}`;
}
async function loadVersions() {
  if (!state.map || state.versionsLoading) return;
  const mapId = state.map.id, revision = state.map.revision;
  state.versionsLoading = true;
  try { const data = await api(`/maps/${mapId}/versions`); if (state.map?.id === mapId) { state.versions = { ...data, revision }; renderVersionsPanel(); } }
  catch (error) { toast(error.message); if (state.map?.id === mapId) { state.versions = { versions: [], earlierMissing: false, revision, failed: true }; renderVersionsPanel(); } }
  finally { state.versionsLoading = false; }
}
async function previewVersion(id, undo = null) {
  const mapId = state.map?.id; if (!mapId || gesture || state.mutating) return;
  try {
    const preview = await api(`/maps/${mapId}/versions/${encodeURIComponent(id)}`);
    if (state.map?.id !== mapId) return;
    if (preview.damaged) throw new Error('This map can no longer be opened. Recover a version from Maps instead.');
    state.versionChoice = { ...preview, undo }; state.versionPreview = preview;
    state.historySource = preview.map; state.historyStep = Math.max(0, growthTimeline(preview.map).latestStep);
    renderMap(false, true);
  } catch (error) { toast(error.message); }
}
async function restoreChosen() {
  const choice = state.versionChoice; if (!choice) return;
  returnLive();
  if (await act(null, 'restore-version', { version: choice.version.id, expectedRevision: choice.revision, ...(choice.undo ? { undo: true } : {}) })) toast(choice.undo ? 'Undone. Versions keeps the change you undid.' : 'Restored. You can undo this from Versions.');
  state.versions = null; loadVersions();
}
$('#show-versions').addEventListener('click', () => {
  state.versionsOpen = !state.versionsOpen;
  if (!state.versionsOpen && state.versionPreview) returnLive();
  state.versionChoice = null; renderVersionsPanel();
  if (state.versionsOpen) loadVersions();
});
$('#versions-panel').addEventListener('click', event => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.version) previewVersion(button.dataset.version);
  else if ('versionUndo' in button.dataset) { const undo = undoTarget(state.versions?.versions || [], state.contributor); if (undo) previewVersion(undo.target.id, undo); }
  else if ('versionRestore' in button.dataset) restoreChosen();
  else if ('versionBack' in button.dataset) { returnLive(); renderVersionsPanel(); }
  else if ('versionClose' in button.dataset) { state.versionsOpen = false; returnLive(); }
  else if ('versionUnname' in button.dataset) nameChosen(null);
});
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
  // Items that need a draft (Tidy my wording) show only while the answer box has text.
  for (const item of menu.querySelectorAll('[data-needs-draft]')) item.hidden = draftNeeded(item);
  menu.hidden = false; toggle.setAttribute('aria-expanded', 'true');
  menu.querySelector('[role="menuitem"]:not([hidden])')?.focus();
}
function closeMenus(returnFocus = false) {
  for (const menu of document.querySelectorAll('.item-menu:not([hidden])')) {
    menu.hidden = true;
    const toggle = document.querySelector(`[aria-controls="${cssQuote(menu.id)}"]`);
    toggle?.setAttribute('aria-expanded', 'false');
    if (returnFocus) toggle?.focus();
  }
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
$('#versions-panel').addEventListener('submit', event => { event.preventDefault(); nameChosen(new FormData(event.target).get('name')); });
async function nameChosen(name) {
  const choice = state.versionChoice; if (!choice) return;
  const mapId = state.map.id;
  try {
    await api(`/maps/${mapId}/action`, { type: name === null ? 'unname-version' : 'name-version', version: choice.version.id, ...(name === null ? {} : { name }), expectedRevision: state.map.revision, expectedFingerprint: state.map.fingerprint ?? undefined });
    toast(name === null ? 'Name removed.' : 'Version named. Named versions are always kept.');
    choice.version = { ...choice.version, name: name === null ? undefined : String(name).trim() };
    state.versions = null; renderVersionsPanel(); loadVersions();
  } catch (error) { toast(error.message); }
}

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
  if (!force && previousNode === state.selected && detail.dataset.history === String(historic) && active?.dataset.draft) {
    state.detailDeferred = true;
    return;
  }
  state.detailDeferred = false;
  detail.dataset.history = String(historic);
  for (const editor of detail.querySelectorAll('details[data-editor]')) state.editors[`${previousNode}:${editor.dataset.editor}`] = editor.open;
  const focus = active ? active.dataset.draft ? { key: active.dataset.draft, start: active.selectionStart, end: active.selectionEnd } : { control: detailFocusKey(active) } : null;
  const scroll = previousNode === state.selected ? detail.scrollTop : 0;
  if (previousNode !== state.selected) { state.doneWhenEditing = null; state.assignmentPassing = null; state.whatIf = null; } // Editing ends when another idea is shown.
  detail.dataset.nodeId = state.selected || '';
  const n = state.visibleMap.nodes.find(n => n.id === state.selected);
  if (!n) { detail.innerHTML = `<div class="detail-empty"><span>◇</span>${historic ? 'Select an idea visible at this growth step to read today’s findings.' : 'Select an idea to look closer.'}</div>`; return; }
  const completed = branchComplete(n), kind = kindOf(n);
  const pending = ['suggested', 'queued', 'running', 'awaiting-answer', 'interrupted'].includes(n.status);
  const job = state.visibleMap.jobs.filter(j => j.nodeId === n.id && isInvestigationJob(j)).at(-1);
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
  const agentWork = q => ({ question: q, jobs: state.visibleMap?.jobs || [], listening: agentListening(), seen: state.helpSeen, esc });
  // Options with a suggested answer can start the user's draft; nothing is saved until they press Save.
  const suggestions = q => { const drafts = (n.options || []).filter(option => option.suggestedAnswer); return drafts.length ? `<div class="suggested-answers"><span>Start from a suggested answer:</span>${drafts.map(option => `<button type="button" class="text-button" data-suggest-answer="${esc(option.id)}" data-question-id="${esc(q.id)}">${esc(option.title)}</button>`).join('')}</div>` : ''; };
  const questionForm = (q, waiting) => `<form class="question-box" data-question="${esc(q.id)}" data-node-id="${esc(n.id)}"><div class="question-label">${waiting ? 'Saved for later' : 'A question for you'}</div><p id="question-label-${esc(q.id)}">${esc(q.text)}</p>${importanceHtml(q, { esc })}${promptedByHtml(q, { esc, status: projectBrief.status() })}${questionMenuHtml(q, { nodeId: n.id, kind: waiting ? 'waiting' : 'open', lastBlocking: !waiting && blockingCount === 1, esc })}${questionHelpHtml(agentWork(q))}${questionResearchHtml(agentWork(q))}<textarea name="answer" aria-labelledby="question-label-${esc(q.id)}" placeholder="What do you think?" maxlength="12000" data-command="answer" data-command-label="Answer" data-node-id="${esc(n.id)}" data-question-id="${esc(q.id)}" data-draft="${esc(q.id)}" required>${esc(state.drafts[q.id] ?? '')}</textarea>${questionTidyHtml({ ...agentWork(q), draft: state.drafts[q.id], restorable: state.tidyRestore?.[q.id] !== undefined })}${suggestions(q)}<div class="question-actions"><button type="submit" class="primary">Save</button></div></form>`;
  // An answer being saved already counts as answered here, so the next question shows at once.
  const questions = state.pendingAnswers ? n.questions.map(q => !q.answer && state.pendingAnswers[q.id] !== undefined ? { ...q, answer: state.pendingAnswers[q.id], answerState: 'tentative' } : q) : n.questions;
  const live = !completed && !historic, blockingCount = questions.filter(isBlocking).length, pins = pinsOf(state.map);
  const pinItems = q => [pinMenuItem({ nodeId: n.id, questionId: q.id, pins, esc })];
  // Change answer: on an unfinished branch the branch continues from the new answer; on a finished one it
  // becomes a new branch beside the original, started straight away. Nothing is promised in the background.
  const restarting = q => completed && state.restartPreview?.nodeId === n.id && state.restartPreview.questionId === q.id;
  const changeEditor = q => `<div class="change-answer" data-change-for="${esc(q.id)}"${restarting(q) ? '' : ' hidden'}><label class="visually-hidden" for="change-${esc(q.id)}">Your changed answer</label><textarea id="change-${esc(q.id)}" rows="3" maxlength="12000" data-draft="change-${esc(q.id)}">${esc(state.drafts[`change-${q.id}`] ?? q.answer)}</textarea>${completed
    ? `<p class="form-note">This branch is finished. Exploring beside the original keeps its findings and starts a new branch from your answer. Restarting deletes the ideas below it, after saving a checkpoint.</p><div class="question-actions"><button type="button" class="primary" data-save-change="fork" data-question-id="${esc(q.id)}" data-node-id="${esc(n.id)}">Explore beside the original</button><button type="button" class="text-button" data-restart-preview data-question-id="${esc(q.id)}" data-node-id="${esc(n.id)}">Restart from this answer</button></div>${restarting(q) ? restartPreviewHtml(state.restartPreview.preview, { esc, expanded: state.restartPreview.expanded }) : ''}`
    : `<p class="form-note">Findings that relied on this answer will be flagged for review, and your agent will continue from the new answer.</p><div class="question-actions"><button type="button" class="primary" data-save-change="change" data-question-id="${esc(q.id)}" data-node-id="${esc(n.id)}">Save</button><button type="button" class="text-button" data-save-wording data-question-id="${esc(q.id)}" data-node-id="${esc(n.id)}">Save without re-running</button></div>`}</div>`;
  // A question being regenerated shows where its replacement will appear; it never promises background work.
  const pendingBox = q => `<div class="question-box pending-question"><div class="question-label">Getting a new question…</div><p>${esc(q.text)}</p><p class="form-note">${agentListening() ? 'Your agent is writing a better question.' : 'Queued for your agent.'}</p></div>`;
  const dismissed = questions.filter(q => q.dismissedAt && q.replacedBy !== 'pending');
  const canRestore = q => live && n.status === 'awaiting-answer' && !q.replacedBy;
  const importance = q => importanceLabel(q.importance) ? `<small class="certainty-label">${importanceLabel(q.importance)}</small>` : '';
  const record = q => `<div class="answer"><strong>${esc(q.text)}</strong>${importance(q)}${promptedByHtml(q, { esc, status: projectBrief.status() })}${q.answer ? `${q.supersededAt ? '<em>Answer from an earlier premise.</em><br>' : ''}${esc(q.answer)}${certainty(q)}${answeredBy(q)}${pinnedLabel(pins, { nodeId: n.id, questionId: q.id })}${(q.previousAnswers || []).map(p => `<small class="certainty-label">Earlier answer: ${esc(p.answer)}</small>`).join('')}${historic ? '' : q.supersededAt ? questionMenuHtml(q, { nodeId: n.id, kind: 'superseded', esc, items: pinItems(q) }) : questionMenuHtml(q, { nodeId: n.id, kind: 'answered', completed, esc, items: [...pinItems(q), ...whatIfItem(n, q, { esc })] }) + (completed ? '' : questionResearchHtml(agentWork(q))) + changeEditor(q) + whatIfEditorHtml(n, q, { esc, drafts: state.drafts, open: state.whatIf === q.id })}` : q.supersededAt ? 'Superseded by a changed premise; no answer is needed.' : historic ? 'Unanswered. Return to live to continue this question.' : q.deferredAt ? 'Saved for later. Add a new direction to explore it.' : 'Unanswered historical question. Add a new direction to investigate it.'}</div>`;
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
      + (sequence && !sequence.current && sequence.total > 1 && ['queued', 'running'].includes(n.status) ? '<p class="state-note">That’s all for now. Your agent will continue this branch.</p>' : ''))
    + (waiting.length ? `<details class="saved-for-later"><summary>Saved for later (${waiting.length})</summary>${waiting.map(q => questionForm(q, true)).join('')}</details>` : '')
    + (dismissed.length ? `<details class="saved-for-later dismissed-questions"><summary>Dismissed (${dismissed.length})</summary>${dismissed.map(q => `<div class="answer"><strong>${esc(q.text)}</strong>${q.ratingReason ? `<small class="certainty-label">${esc(q.ratingReason)}</small>` : ''}${q.replacedBy ? '<small class="certainty-label">Replaced by a new question.</small>' : ''}${canRestore(q) ? `<button type="button" class="text-button" data-q-restore data-question-id="${esc(q.id)}" data-node-id="${esc(n.id)}">Restore</button>` : ''}</div>`).join('')}</details>` : '');
  // Reviewing flagged findings: one step at a time, at the top of the inspector.
  let reviewHtml = '';
  if (state.reviewing && !historic) {
    const queue = reviewQueue(state.map), index = queue.indexOf(n.id);
    // A resolved finding re-renders before the walk-through moves on; leaving is up to Done or an empty queue.
    if (index >= 0) reviewHtml = reviewStepHtml({ map: state.map, nodeId: n.id, index, total: queue.length, esc });
  }
  $('#detail').innerHTML = `${reviewHtml}<div class="detail-kind"><span class="kind-tag"><b aria-hidden="true">${glyphs[kind]}</b>${kind.charAt(0).toUpperCase() + kind.slice(1)}</span><span class="status-label ${pending ? 'pending' : ''}">${esc(presentation(n).label)}</span>${nodeMenuHtml(n, { esc, live: !historic, items: [doneWhenMenuItem(n, { esc, completed, live: !historic }), foldMenuItems(n, { esc, map: state.visibleMap, view: state.view, live: !historic })] })}</div>${state.linkFallbackFor === n.id && state.map ? `<div class="copy-fallback"><label for="link-fallback">Copy this link</label><input id="link-fallback" readonly value="${esc(nodeReference(state.map.id, n))}"></div>` : ''}<h2>${esc(n.title)}</h2><p class="detail-summary">${esc(n.summary)}</p>${scenarioHtml(state.visibleMap, n, { esc, live: !historic })}${basisHtml(n)}${n.id === state.map?.rootId ? goalSectionHtml(state.visibleMap, { esc }) : ''}${n.acceptedBy?.name ? `<p class="accepted-by">Accepted by ${esc(n.acceptedBy.name)}</p>` : ''}${optionsHtml(n, esc, option => optionLimitationNotes(n, option, esc), reconsideredHtml(state.visibleMap, n, { esc }))}${criteriaEntryHtml(n, { esc, live: !historic })}${limitationsHtml(n, { esc, live: !historic, map: state.visibleMap })}
    ${historic ? `<p class="state-note history-detail-note">${esc(readOnlyNote(state))}</p>` : ''}
    ${state.versionPreview && n.id !== state.versionPreview.map.rootId ? branchRestore.html(n.id) : ''}
    ${n.stale ? `<p class="state-note warning">An earlier premise changed. These findings need another look before you rely on them.${!historic && !reviewHtml ? ` <button type="button" class="text-button" data-review-start="${esc(n.id)}">Review this</button>` : ''}</p>` : ''}
    ${completed && !historic ? '<p class="state-note">This branch is complete. Add a new direction to keep exploring; these findings stay here.</p>' : ''}
    ${n.status === 'suggested' && !historic ? '<p class="state-note">A possible direction. Nothing runs until you choose to explore it.</p>' : ''}
    ${n.status === 'queued' && !historic ? `<p class="state-note">${agentListening() ? 'Your agent will pick up this branch next.' : 'Saved in the queue. Connect your agent to start this investigation.'}</p>` : ''}
    ${n.status === 'running' && !historic ? '<p class="state-note">Your agent is exploring this direction. New questions and findings will appear here.</p>' : ''}
    ${job?.error ? `<p class="state-note warning">${esc(job.error)}</p>` : ''}
    ${!historic ? `<div class="detail-actions">${canExplore(n, completed) ? `<button class="primary" data-explore="${esc(n.id)}" data-command="explore" data-node-id="${esc(n.id)}">${n.status === 'suggested' ? 'Explore this branch' : 'Retry exploration'}</button>` : ''}${!completed && ['queued', 'running'].includes(n.status) ? `<button class="secondary" data-cancel="${esc(n.id)}" data-command="cancel" data-node-id="${esc(n.id)}">Stop exploration</button>` : ''}${n.status === 'explored' && n.reviewState !== 'accepted' && !n.stale ? `<button class="secondary" data-accept="${esc(n.id)}" data-command="accept" data-node-id="${esc(n.id)}">Accept finding</button>` : ''}<button class="secondary" data-branch-brief="${esc(n.id)}" data-command="branch-brief" data-node-id="${esc(n.id)}">Branch brief</button></div>` : ''}
    ${doneWhenSection(n, { esc, completed, live: !historic, editing: state.doneWhenEditing === n.id, drafts: state.drafts })}
    ${assignmentCardHtml(state.visibleMap, n, { esc, live: !historic, drafts: state.drafts, passing: state.assignmentPassing })}${pinnedAnswersHtml(state.visibleMap, pins, { esc, selectedId: n.id, open: questions.some(isBlocking), live: !historic })}
    ${questionHtml}${discussionHtml(state.visibleMap, n, { esc, live: !historic, drafts: state.drafts })}
    ${nearby.length ? `<h3 class="section-label">Nearby ideas</h3>${nearby.slice(0, 12).map(node => `<button class="relationship" data-select="${esc(node.id)}">${node.id === n.parentId ? 'Back to parent' : esc(presentation(node).label)}<strong>${esc(node.title)}</strong></button>`).join('')}${nearby.length > 12 ? '<p class="form-note">More directions are available through Find an idea.</p>' : ''}` : ''}
    ${hypothesisHtml(n, { esc, live: !historic, drafts: state.drafts })}
    ${!historic ? impactHtml(state.visibleMap, n, { esc }) : ''}
    ${notesHtml(n, { esc })}
    ${n.body && n.body !== n.summary ? `<h3 class="section-label">${n.status === 'suggested' ? 'What to explore' : 'Notes & findings'}</h3><div class="prose">${prose(n.body)}</div>` : ''}
    ${job?.stale && job.result ? `<h3 class="section-label">Result from the earlier premise</h3><div class="prose">${prose(job.result.body)}</div>` : ''}
    ${claimsHtml(n, { esc })}${n.sources.length ? `<h3 class="section-label">Sources & evidence</h3>${n.sources.map(s => `<a class="evidence-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)} <span aria-hidden="true">↗</span><small>${esc(s.note)}</small></a>`).join('')}` : ''}
    ${connectionsHtml(n, state.visibleMap, { esc, live: !historic })}
    ${!historic ? `<details data-editor="suggest"><summary data-command="add-direction" data-command-editor="suggest" data-node-id="${esc(n.id)}">Add a direction</summary><form id="suggest-form" data-node-id="${esc(n.id)}"><label for="branch-title">What's worth exploring?</label><input id="branch-title" name="title" maxlength="100" data-draft="${esc(n.id)}-title" value="${esc(state.drafts[`${n.id}-title`] ?? '')}" required><label for="branch-body">A little context</label><textarea id="branch-body" name="body" rows="3" maxlength="4000" data-draft="${esc(n.id)}-branch">${esc(state.drafts[`${n.id}-branch`] ?? '')}</textarea>${directionKindHtml(n.id, { esc, drafts: state.drafts })}<button type="submit" class="secondary">Add suggested branch</button></form></details>
    ${!historic ? linkEditorHtml(n, state.visibleMap, { esc, drafts: state.drafts, shown: state.editors[`${n.id}:link`] === true }) : ''}${assignFormHtml(state.visibleMap, n, { esc, live: !historic, drafts: state.drafts })}
    <details data-editor="revise"><summary data-command="revise" data-command-editor="revise" data-node-id="${esc(n.id)}">${completed ? 'Explore a changed premise' : 'Revise this premise'}</summary><form id="revise-form" data-completed="${completed}" data-node-id="${esc(n.id)}"><label for="revised-body">What changed?</label><textarea id="revised-body" name="body" rows="5" maxlength="16000" required data-draft="${esc(n.id)}-revision">${esc(state.drafts[`${n.id}-revision`] ?? n.prompt ?? n.body)}</textarea><p class="form-note">${completed ? 'Creates a new branch and starts exploring it. Affected findings are flagged for review; the original is preserved.' : "Dependent findings will be marked for review. Research won't restart automatically."}</p><button type="submit" class="secondary">${completed ? 'Add changed-premise branch' : 'Save revised premise'}</button></form></details>` : ''}
    ${!historic && n.id === state.map?.rootId ? goalEditorHtml(state.map, { esc, drafts: state.drafts }) : ''}
    ${runNoteHtml(job, state.visibleMap)}`;
  // The user's open or closed choice wins; otherwise a disclosure stays as rendered (closed, or new help open).
  for (const editor of detail.querySelectorAll('details[data-editor]')) editor.open = state.editors[`${n.id}:${editor.dataset.editor}`] ?? editor.open;
  // Only help the user can actually see counts as seen, not help inside a collapsed section.
  for (const help of detail.querySelectorAll('details.question-help[open]')) if (!help.parentElement?.closest('details:not([open])')) rememberHelp(help.dataset.help);
  if (focus && previousNode === n.id) {
    const control = focus.key ? [...detail.querySelectorAll('[data-draft]')].find(item => item.dataset.draft === focus.key && (item.type !== 'radio' || item.checked))
      : [...detail.querySelectorAll('button, a[href], summary')].find(item => !item.disabled && detailFocusKey(item) === focus.control);
    if (control) { control.focus({ preventScroll: true }); if (focus.key && focus.start !== null) control.setSelectionRange(focus.start, focus.end); }
    else { detail.tabIndex = -1; detail.focus({ preventScroll: true }); }
  }
  detail.scrollTop = scroll;
}
// `onError(message)` reports a refusal instead of the toast (a batch lists its own).
function act(nodeId, type, extra = {}, { onError = toast, route = 'action' } = {}) {
  if (!state.map || state.historyStep !== null) return Promise.resolve(false);
  const mapId = state.map.id;
  const execute = async () => {
    if (state.map?.id !== mapId || state.historyStep !== null) return false;
    state.mutating = true;
    try {
      const result = await api(`/maps/${mapId}/${route}`, { nodeId, type, expectedRevision: state.map.revision, expectedFingerprint: state.map.fingerprint ?? undefined, ...extra });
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
  openVersion++; state.map = null; state.visibleMap = null; state.selected = null; state.historyStep = null; state.historySource = null; state.filter = null; state.versionPreview = null; state.versionChoice = null; state.versions = null; state.versionsOpen = false; state.reviewing = null; state.restartPreview = null; removePreference('explore-map'); navigation(false);
  $('#welcome').classList.remove('hidden'); $('#workspace').classList.add('hidden'); $('#map-title').textContent = 'A place to think'; renderRail();
}
$('.brand').addEventListener('click', event => { event.preventDefault(); showWelcome(); location.hash = ''; });
$('#create-guidance-fields').innerHTML = goalFieldsHtml({ esc, prefix: 'create' });
$('#new-map').addEventListener('click', showCreate); $('#start-exploration').addEventListener('click', showCreate);
for (const button of document.querySelectorAll('.close-dialog')) button.addEventListener('click', () => button.closest('dialog').close());
function showCompare(a, b) { $('#compare-body').innerHTML = compareHtml(compareAlternatives(state.visibleMap, a, b), { esc }); $('#compare-dialog').showModal(); $('#compare-title').focus(); } // E3: saved data only.
// Alerts when a result arrives (K12): a count in the tab title while hidden, and opt-in notifications.
const alerts = createAlerts({ open: ({ mapId, nodeId }) => openReference({ mapId, nodeId }) });
// Changes since a commit (E4): opened from Map tools; it is told when the map moves on.
const changes = changesDialog({ api, map: () => state.map, download });
commandPalette({ $, $$: selector => [...document.querySelectorAll(selector)], esc, state, focusNode, openEditor, toast });
// The minimap (Z10): it moves the view as a pan does, so the map stays where the user left it.
const minimap = minimapPanel({ $, esc, state, positions: visiblePositions, viewport, moveView: view => setView(view) });
// Back on the map the canvas is shown again, so it measures now. Focus that was in the outline goes to the selected idea.
// Collapse and focus branches (Z6). The document's click handler routes the ⋯ menu items and the branch bar here.
const folds = foldsPanel({ $, esc, state, act, toast, closeMenus, redraw: () => renderMap(false, true), fitMap, focusNode, showAddress: () => showAddress() });
const outline = outlinePanel({ $, $$: selector => [...document.querySelectorAll(selector)], esc, glyphs, state, select: selectNode,
  fold: (id, collapsed) => folds.foldRow(id, collapsed), showMap: ({ refocus }) => {
  if (!state.map) return;
  (state.selected ? centerSelected : fitMap)();
  if (refocus) nodeCard(state.selected)?.focus({ preventScroll: true });
} });
const glossary = glossaryDialog({ act, map: () => state.map, esc, toast });
const inbox = inboxDialog({ map: () => state.visibleMap, act, api, esc, toast, live: () => state.historyStep === null, readOnly: () => readOnlyNote(state), listening: agentListening, focusNode }); // The inbox (K8).
const criteria = criteriaDialog({ map: () => state.visibleMap, act, esc, toast, listening: agentListening }); // Criteria (C9), opened only on the live map.
answersDialog({ map: () => state.map, live: () => state.historyStep === null, act, esc, download }); // Answer in a file (K11).
const challenge = challengeDialog({ map: () => state.visibleMap, act, api, esc, toast, live: () => state.historyStep === null, listening: agentListening, select: focusNode, // Challenge decisions (F2).
  exploreAsDirection });
const tools = toolsDialog({ map: () => state.map, act, api, esc, toast, listening: agentListening, onOpen: () => exporter.render() }); // Map tools: Check answers (F1).
const adr = adrDialog({ map: () => state.visibleMap, act, api, esc, toast, live: () => state.historyStep === null, listening: agentListening, select: selectNode }); // Decision records (F5).
const merge = mergeDialog({ api, esc, toast, currentMap: () => (state.historyStep === null ? state.map : null), onMerged: map => { refresh(); openMap(map.id); } }); // Merging across Git branches (H4).
const projectBrief = projectBriefDialog({ map: () => state.visibleMap, act, api, esc, toast, live: () => state.historyStep === null, listening: agentListening, onStatus: () => renderDetail() }); // Project brief (G2).
const handoff = handoffDialog({ map: () => state.visibleMap, act, api, esc, toast, live: () => state.historyStep === null, listening: agentListening, download }); // Implementation handoff (F4).
const sources = sourcesDialog({ esc, map: () => state.visibleMap, note: () => readOnlyNote(state), focusNode }); // The source library (K10).
const assumptions = assumptionsDialog({ act, map: () => state.visibleMap, note: () => readOnlyNote(state), esc, toast, focusNode }); // The register (K6).
const showBrief = briefDialog({ api, map: () => state.map, download });
$('#show-brief').addEventListener('click', () => showBrief());
importDialog({ api, esc, toast, refresh, openMap });
// Restore one branch (E2) from a previewed version's inspector.
const branchRestore = branchRestorePanel({ api, act, esc, mapId: () => state.map?.id, version: () => state.versionPreview?.version, returnLive, reopen: id => previewVersion(id), toast, rerender: () => renderDetail(true),
  afterRestore: () => { state.versions = null; loadVersions(); } });
// Exports use the live map; the page's layout is reused unless it shows a version or growth history.
const exporter = exportPanel({ api, map: () => state.map, selected: () => state.selected, positions: () => (state.historySource ? null : state.positions), download });
$('#changes-open').addEventListener('click', () => { $('#tools-dialog').close(); changes.show(); });
// The rail (I1): Pin and Archive act on any map through the action queue; the open map uses its own revision.
const rail = railPanel({ esc, maps: () => state.maps, currentId: () => state.map?.id, unreadableLabel, api, openReference, recover: recoverDialog({ api, esc, openMap: id => openMap(id), refresh: () => refresh(), resolveConflict: target => merge.open({ mode: 'conflict', mapId: target.id, title: target.title }) }),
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
const showHelp = agentDialog({ api, toast, alerts, session: () => client.session || {}, map: () => state.map, offline: () => Boolean(state.offline) });
$('#bridge-status').addEventListener('click', showHelp);
$('#usage-open').addEventListener('click', usageDialog({ api, esc, openMap: id => openMap(id) }));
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
$('#open-example').addEventListener('click', async event => {
  event.target.disabled = true;
  try { const existing = state.maps.find(m => m.demo); const map = existing || await api('/demo', {}); await refresh(); await openMap(map.id); }
  catch (error) { toast(error.message); } finally { event.target.disabled = false; }
});
document.addEventListener('click', async event => {
  if (suppressClick) { suppressClick = false; return; }
  const map = event.target.closest('[data-map]'); if (map) return openMap(map.dataset.map);
  if (!event.target.closest('#node-finder')) $('#node-results').hidden = true;
  if (nextQuestion.click(event)) return;
  const focus = event.target.closest('[data-focus-node]'); if (focus) return focusNode(focus.dataset.focusNode);
  const reference = event.target.closest('[data-open-reference]');
  if (reference) { const [mapId, nodeId] = reference.dataset.openReference.split('/'); $('#find-node').value = ''; $('#node-results').hidden = true; return openReference({ mapId, nodeId }); }
  const select = event.target.closest('[data-select]'); if (select) return focusNode(select.dataset.select);
  const example = event.target.closest('[data-example]');
  if (example) { const starter = starterIdeas[example.dataset.example]; if (starter) { $('#idea').value = starter.idea; $('#title').value = starter.title; $('#idea').focus(); } return; }
  const brief = event.target.closest('[data-branch-brief]'); if (brief) return showBrief(brief.dataset.branchBrief);
  // Review flagged findings.
  const reviewStart = event.target.closest('[data-review-start]');
  if (reviewStart) {
    const queue = reviewQueue(state.map), id = reviewStart.dataset.reviewStart || queue[0]; if (!id) return;
    state.reviewing = {}; state.filter = null; renderOverview(); focusNode(id); renderDetail(true); return;
  }
  const reviewMove = event.target.closest('[data-review-prev], [data-review-next]');
  if (reviewMove && state.reviewing) {
    const queue = reviewQueue(state.map), index = Math.max(0, Math.min(queue.length - 1, queue.indexOf(state.selected) + ('reviewNext' in reviewMove.dataset ? 1 : -1)));
    focusNode(queue[index]); renderDetail(true); return;
  }
  if (event.target.closest('[data-review-exit]')) { state.reviewing = null; renderDetail(true); return; }
  const resolve = event.target.closest('[data-resolve]');
  if (resolve) {
    const nodeId = resolve.dataset.nodeId, kind = resolve.dataset.resolve;
    if (kind === 'reexplore') { const box = document.querySelector(`[data-reexplore-for="${cssQuote(nodeId)}"]`); if (box) { box.hidden = false; box.querySelector('textarea').focus(); } return; }
    const position = reviewQueue(state.map).indexOf(nodeId);
    if (await act(nodeId, kind === 'reaffirm' ? 'reaffirm' : 'clear-finding')) advanceReview(nodeId, position, kind === 'reaffirm' ? 'Marked as still holding.' : 'Marked as no longer relevant.');
    return;
  }
  const confirmReexplore = event.target.closest('[data-reexplore-confirm]');
  if (confirmReexplore) {
    const nodeId = confirmReexplore.dataset.reexploreConfirm, node = state.map.nodes.find(item => item.id === nodeId);
    const premise = node.prompt || node.body, body = document.querySelector(`#${cssQuote(`reexplore-${nodeId}`)}`)?.value.trim() || premise;
    const position = reviewQueue(state.map).indexOf(nodeId);
    confirmReexplore.disabled = true;
    let done;
    if (node.completed) done = await act(nodeId, 'fork-revision', { body, resolveReview: true, start: true });
    else { done = body === premise ? true : await act(nodeId, 'revise', { body }); if (done) done = await act(nodeId, 'activate'); }
    confirmReexplore.disabled = false;
    if (done) advanceReview(nodeId, position, agentListening() ? 'Re-exploring. Your agent will pick it up next.' : 'Queued to re-explore. Connect your agent to run it.');
    return;
  }
  // The ⋯ menus.
  const copyLink = event.target.closest('[data-copy-link]');
  if (copyLink) {
    const node = state.map?.nodes.find(item => item.id === copyLink.dataset.copyLink); if (!node) return;
    const text = nodeReference(state.map.id, node);
    try { await navigator.clipboard.writeText(text); state.linkFallbackFor = null; closeMenus(true); toast('Link copied. Paste it into an issue, a pull request or a chat, or into Find an idea.'); }
    catch { state.linkFallbackFor = node.id; renderDetail(true); $('#link-fallback')?.select(); }
    return;
  }
  const linkOpen = event.target.closest('[data-link-open]');
  if (linkOpen) { closeMenus(); openEditor('link'); return; }
  const unlink = event.target.closest('[data-unlink]');
  if (unlink) { if (await act(unlink.dataset.from, 'unlink', { to: unlink.dataset.to, relation: unlink.dataset.relation })) toast('Connection removed.'); return; }
  const menuToggle = event.target.closest('[data-menu]');
  if (menuToggle) { const opening = menuToggle.getAttribute('aria-expanded') !== 'true'; closeMenus(); if (opening) openMenu(menuToggle); return; }
  if (!event.target.closest('.item-menu')) closeMenus();
  if (await questionClick(event, { state, act, api, refresh, toast, renderDetail, closeMenus, agentListening, loadRestartPreview })) return;
  if (await limitationClick(event, { state, act, toast })) return;
  if (await pinClick(event, { act, focusNode, toast, closeMenus })) return;
  if (await folds.click(event)) return; // The idea's ⋯ menu and the branch bar.
  if (await doneWhenClick(event, { state, act, toast, renderDetail })) { closeMenus(); return; } // Also Explore and Retry.
  if (await assignmentClick(event, { state, act, toast, renderDetail }) || await discussionClick(event, { act, toast, renderDetail }) || await alternativeClick(event, { state, act, toast, renderDetail, compare: showCompare })) { closeMenus(); return; } // Take it, Pass on, Mark done (H7); Resolve, Reopen (H6); What if (E3).
  for (const [attribute, action, message] of [['cancel', 'cancel', 'Cancelled. An active agent may finish its current step.'], ['accept', 'accept', 'Finding accepted.']]) {
    const button = event.target.closest(`[data-${attribute}]`);
    if (button) { button.disabled = true; if (await act(button.dataset[attribute], action)) toast(message); button.disabled = false; return; }
  }
  const card = event.target.closest('.node'); if (card) focusNode(card.dataset.node);
});
$('#detail').addEventListener('keydown', doneWhenKey);
$('#detail').addEventListener('input', event => { if (event.target.dataset.draft) state.drafts[event.target.dataset.draft] = event.target.value; });
$('#detail').addEventListener('submit', async event => {
  event.preventDefault(); if (state.historyStep !== null) return;
  const submittedMapId = state.map?.id;
  const form = event.target; const button = event.submitter; button.disabled = true;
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
      if (!state.showAllQuestions) { renderDetail(true); document.querySelector?.('#detail form.question-box textarea')?.focus(); }
      try { success = await act(node, 'answer', { questionId, answer: data.answer }); }
      finally { delete state.pendingAnswers[questionId]; }
      if (success) delete state.tidyRestore?.[questionId]; // Saved: nothing left to restore.
      if (!success) renderDetail(true);
    }
    if (form.id === 'suggest-form') success = await act(node, 'suggest', suggestPayload(data));
    const asked = assignmentRequest(form, data) ?? discussionRequest(form, data) ?? whatIfRequest(form, data); if (asked) success = await act(node, asked.type, asked.input); // Ask someone or pass it on (H7), comment (H6), or what if (E3).
    if (success && asked?.closes) { state[asked.closes] = null; if (asked.focus) { renderDetail(true); [...$('#detail').querySelectorAll(asked.focus)].at(-1)?.focus(); } } // Its inline editor closes; focus goes where it says.
    if ('outcomeForm' in form.dataset) success = await act(node, 'record-outcome', outcomePayload(data));
    if (form.id === 'guidance-form') {
      const edits = goalEdits(state.map, data);
      // Nothing changed: the editor closes and its drafts go, so a later change by someone else shows as it is.
      if (!Object.keys(edits).length) { for (const key of submittedDrafts.keys()) delete state.drafts[key]; form.closest('details').open = false; return; }
      success = await act(node, 'set-guidance', edits);
    }
    if (form.id === 'link-form') success = await act(node, 'link', { to: data.to, relation: data.relation, ...(data.note.trim() ? { note: data.note.trim() } : {}) });
    if (form.id === 'revise-form') success = await act(node, form.dataset.completed === 'true' ? 'fork-revision' : 'revise', form.dataset.completed === 'true' ? { ...data, start: true } : data);
    if (success) {
      let newerDrafts = false;
      for (const [key, value] of submittedDrafts) {
        if (state.drafts[key] === value) delete state.drafts[key];
        else if (state.drafts[key] !== undefined) newerDrafts = true;
      }
      const active = $('#detail').contains(document.activeElement) ? document.activeElement : null;
      const preserveActiveDraft = active?.dataset.draft && (!submittedDrafts.has(active.dataset.draft) || active.value !== submittedDrafts.get(active.dataset.draft));
      if (state.visibleMap) renderDetail(state.map?.id === submittedMapId && state.selected === node && !preserveActiveDraft);
      if (asked?.type === 'comment' && !preserveActiveDraft) $(`#detail ${discussionFocus(asked.input, node)}`)?.focus(); // H6: back to the thread.
      toast(form.dataset.question ? (state.map?.nodes.find(item => item.id === node)?.questions.some(isBlocking) ? 'Answer saved.' : 'Answer saved. Your branch will continue.') : newerDrafts ? 'Saved the submitted version. Your newer edits are kept as a draft.' : 'Saved to your map.');
    }
  } finally {
    for (const [field, readOnly] of answerFields) field.readOnly = readOnly;
    button.disabled = false;
  }
});
$('#zoom-in').addEventListener('click', () => zoom(1.2)); $('#zoom-out').addEventListener('click', () => zoom(1 / 1.2)); $('#fit-map').addEventListener('click', fitMap);
$('#canvas').addEventListener('wheel', event => { event.preventDefault(); if (gesture) return; const rect = $('#canvas').getBoundingClientRect(); zoom(event.deltaY < 0 ? 1.08 : 1 / 1.08, event.clientX - rect.left, event.clientY - rect.top); }, { passive: false });
$('#canvas').addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || gesture || state.mutating || !state.map) return;
  const node = event.target.closest('.node');
  if (node && state.historyStep !== null) return;
  gesture = { pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: state.x, y: state.y, scale: state.scale, nodeId: node?.dataset.node, position: node ? { ...state.positions[node.dataset.node] } : null, moved: false };
  $('#canvas').setPointerCapture(event.pointerId);
});
$('#canvas').addEventListener('pointermove', event => {
  if (!gesture || event.pointerId !== gesture.pointer) return;
  const dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY;
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
  gesture.moved = true; $('#canvas').classList.add('dragging');
  if (gesture.nodeId) {
    const pos = { x: gesture.position.x + dx / gesture.scale, y: gesture.position.y + dy / gesture.scale }; state.positions[gesture.nodeId] = pos;
    const el = nodeCard(gesture.nodeId); el.style.left = `${pos.x}px`; el.style.top = `${pos.y}px`; renderEdges();
  } else { state.overview = false; state.x = gesture.x + dx; state.y = gesture.y + dy; transform(); }
});
async function finishGesture(event) {
  if (!gesture || event.pointerId !== gesture.pointer) return;
  const finished = gesture; gesture = null; $('#canvas').classList.remove('dragging');
  if ($('#canvas').hasPointerCapture(event.pointerId)) $('#canvas').releasePointerCapture(event.pointerId);
  if (finished.moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 100); }
  if (event.type !== 'pointerup') { renderMap(); return; }
  if (finished.nodeId) {
    if (finished.moved) {
      selectNode(finished.nodeId);
      $('#saved-state').textContent = 'Saving position…';
      await act(finished.nodeId, 'position', { ...state.positions[finished.nodeId] });
    } else {
      suppressClick = true; setTimeout(() => { suppressClick = false; }, 100);
      focusNode(finished.nodeId);
    }
  }
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) $('#canvas').addEventListener(type, finishGesture);
$('#nodes').addEventListener('keydown', async event => {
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
// A server that cannot be reached at load is tried again at the poll's pace; without a link or a kept token
// the banner asks for one and nothing is sent (SEC-9).
async function start() {
  try {
    const session = await client.connect(startCode);
    $('#workspace-name').textContent = session.version ? `${session.workspace} · Explore ${session.version}` : session.workspace;
    // Contributions are attributed by Git name; say plainly when there is none.
    api('/contributor').then(person => { state.contributor = person.name; $('#contributor').textContent = person.name ? `You: ${person.name} (from Git)` : 'Answers aren’t attributed: Git has no user name.'; }).catch(() => {});
    await refresh();
    const saved = readPreference('explore-map');
    if (!(await followAddress()) && saved && state.maps.some(m => m.id === saved)) await openMap(saved, { push: false });
    schedulePoll();
  } catch (error) {
    connectionView(Boolean(error.offline));
    if (error.offline) setTimeout(start, pollDelay(document.hidden));
    else if (!client.stale) toast(`Cannot connect to the workspace: ${error.message}`);
  }
}
start();
