// @ts-nocheck
import { offlineNotice } from './agent-dialog.js';
import { isQueuedElsewhere } from './queued-elsewhere.js';

// How the page shows its link to the local server (UX-7, #236; SEC-9, #186). While the server cannot be reached,
// or this tab can no longer use it, nothing on the page claims that work is queued or saved, and a banner says
// what to do. The banner asks for a restart and never promises one: the browser cannot start the server.

// The connection label in the top bar. A tab that can no longer use the server says so first (the banner says
// why), then a server that cannot be reached, then whether an agent serves this map. With this machine's runner
// on (#358, `runner` from the server), a running one comes first, then a listening agent, then a pause (Stop, or
// its run limit), then how its last run ended.
export function bridgeLabel({ stale = '', offline = false, connected = false, listening = false, runner = null } = {}) {
  if (stale) return 'Not connected';
  if (offline) return 'Server disconnected';
  if (runner?.working?.length) return 'Runner working';
  if (connected) return 'Agent is listening';
  if (runner?.paused) return 'Runner paused';
  if (runner?.failed) return `Runner failed (${Number.isInteger(runner.failed.exitCode) ? `exit ${runner.failed.exitCode}` : 'could not start'})`;
  if (runner?.enabled) return 'Runner idle';
  return listening ? 'Agent on another map' : 'Connect your agent';
}

// What an agent is working on in the open map (#165): the idea of its running job, and how many more jobs wait
// queued here, or null when nothing runs. The top bar shows it, and choosing it shows that idea.
export function runningWork(map) {
  const job = map?.jobs?.find(item => item.status === 'running' && item.nodeId), node = job && map.nodes.find(item => item.id === job.nodeId);
  if (!node) return null;
  return { nodeId: node.id, title: node.title, queued: map.jobs.filter(item => item.status === 'queued' && !item.unsupported && !isQueuedElsewhere(item)).length };
}
export const runningWorkLabel = ({ title, queued }) => `Researching: ${title}${queued ? ` · ${queued} queued` : ''}`;

// The launch link's fragment: its code when well formed, and whether the fragment must leave the address bar.
// Any `#k=` fragment leaves it, even a damaged one, so no part of a code stays in the history.
export function launchFragment(hash, launchCode) {
  return { code: launchCode(hash), strip: /^#k=/.test(hash) };
}

// `$` finds an element; `client` is the API client (its `stale` and `session`); `state` holds the page's map,
// bridge and history step and receives `offline` and `cut`; `listening()` says whether an agent serves the
// open map; `onCut()` runs when the page becomes cut off or reconnects.
export function createConnectionView({ $, client, state, listening, onCut = () => {}, port = () => globalThis.location?.port || '' }) {
  return function show(offline = false) {
    const cut = offline || !!client.stale, connected = listening() && !cut, changed = Boolean(state.cut) !== cut;
    state.offline = offline; state.cut = cut;
    $('#bridge-status').classList.toggle('connected', connected);
    $('#bridge-status span').textContent = bridgeLabel({ stale: client.stale, offline, connected, listening: state.bridge.listening, runner: state.bridge.runner });
    $('#bridge-status').title = client.stale;
    // Work queued here with no agent to take it: a status line in the canvas toolbar, never over the canvas (UX-24, #234).
    $('#queued-bar').hidden = cut || !state.map || state.historyStep !== null || connected || !state.map.jobs.some(j => j.status === 'queued' && !j.unsupported && !isQueuedElsewhere(j));
    // What the agent is researching now, beside the connection label; data-focus-node makes a click show that idea.
    const work = cut || state.historyStep !== null ? null : runningWork(state.map), pill = $('#running-work');
    pill.hidden = !work;
    if (work) { const label = runningWorkLabel(work); if (pill.textContent !== label) pill.textContent = label; pill.dataset.focusNode = work.nodeId; pill.title = `${label}. Show this idea.`; }
    const banner = $('#connection-banner'), notice = client.stale || (offline ? offlineNotice(client.session, port()) : '');
    // An alert the first time, so a screen reader announces it once; after that a polite status.
    if (notice && banner.hidden) { banner.setAttribute('role', state.bannerShown ? 'status' : 'alert'); state.bannerShown = true; }
    banner.hidden = !notice; if (banner.textContent !== notice) banner.textContent = notice;
    if (changed) onCut(cut);
  };
}

// Connects when the page loads. A server that cannot be reached is tried again after `delay()`; without a link
// or a kept token the banner asks for one and nothing is sent. Any other failure is reported once.
export function connectWhenReachable({ connect, ready, show, toast, client, delay, wait = setTimeout }) {
  const attempt = async () => {
    try { await ready(await connect()); }
    catch (error) {
      show(Boolean(error.offline));
      if (error.offline) wait(attempt, delay());
      else if (!client.stale) toast(`Cannot connect to the workspace: ${error.message}`);
    }
  };
  return attempt();
}
