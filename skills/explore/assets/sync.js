// @ts-nocheck
import { pollDelay } from './alerts.js';
import { openMapChange, unreadableLabel, outsideChangeNote } from './map-changes.js';

// Keeping the page in step with the server (UICODE-9): the poll that reads the map list and the open map, and the
// queue every change goes through. `state` is the app's. `busy()` is true while the user drags on the canvas;
// `listening()` says whether an agent listens for the open map.
// `savedMap()` is the open map's saved copy, or null for the example. The rest are the page's: `render.rail()`,
// `render.map()`, `render.detail()`, `connection(offline)`, `home`, `sinceVisit`, `alerts`, `toast`, `showWelcome()`
// and `checkGitStatus()`. `document` tells whether the tab is hidden; `timers` lets tests run the poll by hand.
export function createSync({ api, state, busy, listening, savedMap, render, connection, home, sinceVisit, alerts, toast, showWelcome, checkGitStatus,
  document = globalThis.document, timers = { set: (run, ms) => setTimeout(run, ms), clear: id => clearTimeout(id) } }) {
  let pollTimer = null;
  // Changes run one at a time, in order; this is the end of that line. It belongs to the queue alone.
  let actionTail = Promise.resolve();

  // One refresh at a time: a caller waits for the one already running instead of skipping it, so a tab shown again
  // sees what that refresh brings.
  function refresh() {
    if (state.refreshing) return state.refreshing;
    if (state.mutating || busy()) return Promise.resolve();
    state.refreshing = refreshOnce().finally(() => { state.refreshing = null; });
    return state.refreshing;
  }
  // Checks again after 2.5 s, or 15 s while the tab is hidden; showing the tab reschedules at the visible rate.
  function schedulePoll() {
    timers.clear(pollTimer);
    pollTimer = timers.set(async () => { try { await refresh(); } finally { schedulePoll(); } }, pollDelay(document.hidden));
  }
  async function refreshOnce() {
    const version = state.openVersion;
    const previouslyListening = listening();
    try {
      const data = await api('/maps?archived=include'); state.maps = data.maps;
      if (!state.mapsLoaded) sinceVisit.prune(data.maps.map(map => map.id)); // Once a session: forget removed maps (#153).
      state.mapsLoaded = true; state.bridge = data.bridge; render.rail(); connection();
      if (!state.map && home.shown()) home.show(state.maps); // Loading ends, or the cards follow the list (UX-13, UX-14).
      // A list requested before another map opened says nothing about the map open now.
      const current = version === state.openVersion ? savedMap() : null;
      const listed = current && data.maps.find(m => m.id === current.id), change = openMapChange(listed, current);
      if (change === 'removed' || change === 'unreadable') {
        toast(change === 'removed' ? 'This map is no longer in the workspace, for example after a branch switch.' : `${unreadableLabel(listed.problem)}. It opens again once its file is fixed, or recover an earlier version from Maps.`);
        showWelcome();
      } else if (change === 'changed') {
        // A pull can bring an older revision, so only a save made meanwhile in this tab outranks the fetched map.
        const mapId = state.map.id, mutations = state.mutations, map = await api(`/maps/${mapId}`);
        if (version === state.openVersion && state.map?.id === mapId && !state.mutating && !busy() && mutations === state.mutations) {
          alerts.notice(state.map, map);
          state.map = map; render.map();
          const note = outsideChangeNote(map.outsideChange, state.outsideSeen[mapId]);
          state.outsideSeen[mapId] = map.outsideChange?.at; if (note) toast(note);
          checkGitStatus();
        }
      }
      if ((state.detailDeferred || previouslyListening !== listening()) && version === state.openVersion && state.map) render.detail();
    } catch (error) { connection(Boolean(error.offline)); } // Any other failure is not a stopped server.
  }

  // Sends one change to the open map, after any change already on its way. `onError(message)` reports a refusal instead
  // of the toast (a batch lists its own). Resolves to whether it was saved.
  function act(nodeId, type, extra = {}, { onError = toast } = {}) {
    if (!state.map || state.historyStep !== null) return Promise.resolve(false);
    const mapId = state.map.id;
    const execute = async () => {
      if (state.map?.id !== mapId || state.historyStep !== null) return false;
      state.mutating = true;
      try {
        const result = await api(`/maps/${mapId}/action`, { nodeId, type, expectedRevision: state.map.revision, expectedFingerprint: state.map.fingerprint ?? undefined, ...extra });
        state.mutations++;
        if (state.map?.id === mapId) { state.map = result; render.map(); checkGitStatus(); }
        return true;
      } catch (error) {
        onError(error.message, error);
        // Reload acknowledged coordinates after a conflict instead of displaying an unsaved move.
        try {
          const current = await api(`/maps/${mapId}`);
          // The refusal already explained any pull, so it is not announced again later.
          if (onError === toast) state.outsideSeen[mapId] = current.outsideChange?.at;
          if (state.map?.id === mapId) { state.map = current; render.map(); }
        } catch (failure) { connection(Boolean(failure.offline)); }
        return false;
      } finally { state.mutating = false; }
    };
    const result = actionTail.then(execute); actionTail = result.catch(() => {}); return result;
  }

  return { refresh, schedulePoll, act };
}
