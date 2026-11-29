// @ts-check
import { listenChoices } from './listening.js';
import { plural } from './text.js';

// The command that starts this workspace's server again on the port this tab uses, so the tab reconnects by
// itself (UX-7, #236). Paths come from the session; before one is known, they are placeholders.
export function restartCommand(session, port) {
  const skill = session?.skillPath ? session.skillPath.replace(/[\\/]SKILL\.md$/, '') : '<skill folder>';
  const sep = skill.includes('\\') ? '\\' : '/';
  return `node "${skill}${sep}scripts${sep}server.mjs" --workspace "${session?.workspacePath || '<your project>'}"${port ? ` --port ${port}` : ''} --detach`;
}
// What the page says while its server cannot be reached. It asks for a restart and never promises one: the
// browser cannot start the server.
export function offlineNotice(session, port) {
  return `Explore’s local server stopped. Your saved work is safe. Ask your agent to restart Explore, or run ${restartCommand(session, port)}, then this page reconnects.`;
}
// The prompt to paste into a coding agent: continue this workspace, and this map when one is open. While the
// server is down, the prompt asks the agent to start it again instead.
export function agentPrompt(session, map, { offline = false, port = '' } = {}) {
  if (offline) return `Explore’s local server for the workspace ${session?.workspacePath || session?.workspace || ''} stopped. Start it again on the same port, so the open page reconnects: ${restartCommand(session, port)}. Then use the Explore skill to keep listening for work.`;
  // In the words the page uses (UX-29): the user chooses branches to explore; the agent works through the Explore CLI.
  const target = map ? `Continue only map ${map.id} (${map.title}). Pick up the branches I chose to explore in this map only.` : 'Ask me which saved map to continue, then pick up the branches I chose to explore in it.';
  return `Use the Explore skill at ${session.skillPath || 'skills/explore/SKILL.md'} to continue the workspace ${session.workspacePath || session.workspace || ''}. The local app is running. ${target} Use the Explore CLI (scripts/cli.mjs) as the skill describes, keep context focused, and send findings and questions back to the map.`;
}

// The agent dialog, opened from the bridge status: the prompt first, then, folded under Agent settings (UX-29), how
// long that agent keeps listening for work (K1), a setting shared by everyone who opens the repo, and notifications. Nothing here runs or wakes an agent; the window only
// applies while the agent's session stays open. With this machine's runner on (#358, `runner()` is the server's
// runner status), the dialog says so, and Stop ends the agents it started.
// Agent settings' status line (#165): which agents listen for this map, how much of each one's listening window is
// left, and this server's address and Explore version. It says how long an agent keeps asking for work, never that
// work will run.
export function agentStatusText({ bridge, mapId = null, address, version = '' }) {
  const scopes = (bridge?.scopes || []).filter(scope => scope.listening && (scope.mapId === null || !mapId || scope.mapId === mapId));
  const left = minutes => (Number.isFinite(minutes) ? `, about ${plural(minutes, 'minute')} left in its listening window` : '');
  const who = scopes.length ? scopes.map(scope => `${scope.worker || 'An agent'} is listening${scope.mapId === null ? ' for every map' : ''}${left(scope.minutesLeft)}.`).join(' ')
    : `No agent is listening for ${mapId ? 'this map' : 'work'} now.`;
  return `${who} Server: ${address}${version ? ` · Explore ${version}` : ''}.`;
}

export function agentDialog({ api, toast, alerts, session, map, offline = () => false, runner = () => null, onRunnerStopped = () => {}, bridge = () => ({}) }) {
  const $ = selector => document.querySelector(selector), select = $('#listen-minutes'), status = $('#agent-copy-status');
  const runnerRow = $('#runner-row'), runnerStop = $('#runner-stop');
  const showRunner = () => {
    const current = offline() ? null : runner();
    runnerRow.hidden = !current?.enabled;
    if (!current?.enabled) return;
    const working = current.working?.length > 0;
    $('#runner-state').textContent = working ? 'The runner on this machine is working on queued work.'
      : current.paused ? 'The runner on this machine is paused. It starts agents again after you next change a map.'
      : 'The runner on this machine starts an agent when work is queued here and no agent is listening.';
    runnerStop.hidden = !working;
  };
  runnerStop.addEventListener('click', async () => {
    try { await api('/runner/stop', {}); status.textContent = 'Runner stopped. It starts again after you next change a map, and a stopped map only once it changes.'; runnerStop.hidden = true; onRunnerStopped(); }
    catch (error) { toast(error.message); }
  });
  let revision = null;
  select.innerHTML = listenChoices.map(minutes => `<option value="${minutes}">${minutes} minutes</option>`).join('');
  async function loadSetting() {
    select.disabled = true; // Until the current value is known, so a change never carries a stale revision.
    const settings = await api('/settings').catch(() => null);
    if (!settings) { status.textContent = 'These settings could not be loaded. Close and reopen this dialog to try again.'; return; }
    select.value = String(settings.listenMinutes); revision = settings.revision;
    select.disabled = !!settings.newer; // A newer Explore's settings are left alone.
    if (settings.newer) status.textContent = 'These settings were saved by a newer version of Explore. Update Explore to change them.';
  }
  select.addEventListener('change', async () => {
    try {
      const saved = await api('/settings', { listenMinutes: Number(select.value), expectedRevision: revision });
      revision = saved.revision;
      status.textContent = `Your agent keeps listening for ${saved.listenMinutes} minutes without work, while its session stays open.`;
    } catch (error) { toast(error.message); loadSetting(); }
  });
  $('#copy-prompt').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#agent-prompt').value); status.textContent = 'Prompt copied. Paste it into your coding agent.'; }
    catch { $('#agent-prompt').focus(); $('#agent-prompt').select(); status.textContent = 'Copy the selected prompt above.'; }
  });
  // Notify me in the background (K12). Turning it on is the only thing that asks the browser; never on load.
  const notify = $('#notify-toggle'), notifyNote = $('#notify-note');
  const describeNotify = () => {
    notify.disabled = !alerts.available(); notify.checked = alerts.enabled();
    notifyNote.textContent = alerts.available() ? 'Alerts arrive only while this tab is open and an agent is listening. They name the map and the idea, never findings or answers.'
      : 'This browser will not show notifications here. The count in the tab title still works.';
  };
  notify.addEventListener('change', async () => { await alerts.setEnabled(notify.checked); describeNotify(); });
  return function show() {
    describeNotify(); showRunner();
    const down = offline();
    $('#agent-status').textContent = down ? '' : agentStatusText({ bridge: bridge(), mapId: map()?.id, address: location.origin, version: session().version });
    $('#help-title').textContent = down ? 'Restart Explore.' : 'Think with your agent.';
    $('#agent-prompt').value = agentPrompt(session(), map(), { offline: down, port: location.port });
    status.textContent = '';
    // While the server is down its settings cannot be read, so the dialog says why instead of failing to load them.
    if (down) { select.disabled = true; status.textContent = 'Explore’s local server is not running. Paste this into your agent, or run the command in it yourself; this page reconnects once it runs.'; }
    else loadSetting();
    $('#help-dialog').showModal();
  };
}
