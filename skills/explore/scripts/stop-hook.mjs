// @ts-check
// An opt-in Claude Code Stop hook (#366): while Explore has queued work, it keeps the agent's turn going, so branches
// the user chose run without them coming back to the chat. `install.mjs --host claude --stop-hook` registers it.
//
// It reads the hook input on stdin and asks this workspace's server what is queued, as `cli.mjs status` does. It prints
// {"decision":"block","reason":…} only when the server is reachable and a readable map has queued work the agent can
// claim that is new: the map changed within the user's listening window (K1), as an agent listening with `next` would
// still be waiting for it. Work left queued longer than that no longer holds sessions open, so a hook that already
// continued the turn (`stop_hook_active`) cannot keep blocking on work nobody picks up; Claude Code also caps
// consecutive continuations. Otherwise it prints nothing and exits 0. It never blocks on its own failure, and it never
// prints the token.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConnection } from './doctor.mjs';
import { defaultListenMinutes } from '../assets/listening.js';

// The decision for `maps` (from GET /api/maps): null to let the agent stop.
export function stopDecision({ maps, windowMinutes = defaultListenMinutes, now = Date.now() }) {
  const recent = map => now - Date.parse(map.changedAt ?? map.updatedAt) < windowMinutes * 60000;
  const waiting = (Array.isArray(maps) ? maps : []).filter(map => map && !map.unreadable && Number.isSafeInteger(map.pending) && map.pending > 0 && typeof map.id === 'string' && /^[a-z0-9-]+$/.test(map.id) && recent(map));
  if (!waiting.length) return null;
  const [first] = waiting, jobs = waiting.reduce((sum, map) => sum + map.pending, 0);
  const where = waiting.length === 1 ? `on map ${first.id}` : `on ${waiting.length} maps, starting with ${first.id}`;
  return { decision: 'block', reason: `Explore has ${jobs} queued job${jobs === 1 ? '' : 's'} ${where}. Run cli.mjs next --wait 25 --map ${first.id} and work them before stopping.` };
}

// The workspace: --workspace, else the project Claude Code started in, else the hook's working directory.
export function hookWorkspace(args, input, env = process.env) {
  const i = args.indexOf('--workspace');
  return path.resolve(i >= 0 && args[i + 1] ? args[i + 1] : env.CLAUDE_PROJECT_DIR || (typeof input?.cwd === 'string' ? input.cwd : process.cwd()));
}

// Runs the hook. Returns the text to print ('' for nothing). Every failure lets the agent stop.
export async function runStopHook({ args = [], stdin = '', env = process.env, now = Date.now() } = {}) {
  try {
    let input = {}; try { input = JSON.parse(stdin || '{}') ?? {}; } catch {}
    const connection = await readConnection(hookWorkspace(args, input, env)); // Checked as doctor.mjs does: only a local server.
    const get = async route => {
      const response = await fetch(connection.address + route, { headers: { Authorization: `Bearer ${connection.token}` }, redirect: 'error', signal: AbortSignal.timeout(3000) });
      if (!response.ok) throw new Error('unavailable');
      return response.json();
    };
    const { maps } = await get('/api/maps?archived=include');
    const windowMinutes = await get('/api/settings').then(settings => settings.listenMinutes, () => defaultListenMinutes);
    const decision = stopDecision({ maps, windowMinutes: Number.isFinite(windowMinutes) ? windowMinutes : defaultListenMinutes, now });
    return decision ? JSON.stringify(decision) : '';
  } catch { return ''; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let stdin = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) stdin += chunk;
  const output = await runStopHook({ args: process.argv.slice(2), stdin });
  if (output) process.stdout.write(output + '\n');
}
