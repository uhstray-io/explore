// @ts-check
import { nodeAddress, parseAddress, missingMapMessage, missingIdeaMessage } from './addresses.js';

// Address routing (H2, UICODE-9). The address bar always names the open map and the selected idea, so it can be copied
// as a link. `showAddress` is its only writer: a new map pushes a history entry, a new selection replaces it.
// `state` is the app's; `state.openVersion` counts map openings, so a reply for a map the user has since left is
// dropped. `leaveMap()` forgets the open map's view (example, History, filters); `rememberMap(id)` keeps the map to
// reopen next time. `renderMap(fit)`, `renderRail()`, `checkGitStatus()`, `sinceVisit`, `labels`, `focusNode(id)` and
// `historyView` (the History panel) are the page's; `location` and `browserHistory` are the browser's, replaceable in tests.
export function createRouting({ state, api, toast, savedMap, leaveMap, rememberMap, renderMap, renderRail, checkGitStatus, sinceVisit, labels, focusNode, historyView,
  location = globalThis.location, browserHistory = globalThis.history }) {
  // Opens a map at `nodeId` when it has that idea, otherwise at its root. `push` adds a history entry; opening
  // what the address already names (startup, Back and Forward) replaces it instead.
  async function openMap(id, { nodeId = null, push = true } = {}) {
    const version = ++state.openVersion;
    try {
      const map = await api(`/maps/${id}`); if (version !== state.openVersion) return;
      state.outsideSeen[id] = map.outsideChange?.at; // Only changes that arrive while the map is open are announced.
      leaveMap(); state.map = map; state.selected = map.nodes.some(node => node.id === nodeId) ? nodeId : map.rootId;
      rememberMap(id); showAddress({ push });
      // A link to an idea centres on it.
      sinceVisit.open(map); renderMap(nodeId && nodeId !== map.rootId ? true : 'open'); renderRail(); checkGitStatus({ force: true });
      labels.load(); // A pull may have changed the shared label setting (#155).
    } catch (error) { toast(error.message); }
  }
  function showAddress({ push = false } = {}) {
    if (!savedMap()) return;
    const address = `#${nodeAddress(state.map.id, state.selected)}`;
    if (location.hash !== address) browserHistory[push ? 'pushState' : 'replaceState'](null, '', address);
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
  return { openMap, showAddress, openReference, followAddress };
}
