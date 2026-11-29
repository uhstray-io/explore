import { startServer } from '../../skills/explore/scripts/server.mjs';
import { testDirectory } from './temp.mjs';

// Authenticated API calls to a running server: call('/maps') reads, call('/maps', body) posts JSON.
// Resolves to { status, body }.
// The agent's token by default; pass a browser token to act as the user (#145).
export function apiClient(app, token = app.token) {
  const call = async (route, body) => {
    const response = await fetch(`${app.address}/api${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  return { token, call };
}

// A scratch workspace with a running server on a free port: { app, workspace, token, call, close }.
// `options` go to startServer (workspace and port are set here).
export async function serverFixture(options = {}, prefix = 'server-') {
  const workspace = await testDirectory(prefix);
  const app = await startServer({ ...options, workspace, port: 0 });
  return { app, workspace, ...apiClient(app), close: () => app.close() };
}
