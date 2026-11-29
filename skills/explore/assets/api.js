// The page's requests to its own server (UX-6, #235).
//
// It relies on two server rules (the restart test in tests/server.test.mjs exercises both): `GET /api/session` stays readable
// without a token, guarded only by the Host, Origin and Sec-Fetch-Site checks, and a 401 from any other
// route means only that the token is wrong, checked before the route does anything.
//
// The server makes a new token every time it starts, so a refusal with 401 means it restarted under an
// open tab. The client then reads `/api/session` again (one read, shared by every request refused
// meanwhile) and, when it is the same workspace and the same Explore version, keeps the new token and
// sends the refused request once more. A request is sent at most twice, so a mutation is never retried
// more than once; the server checks the token before it reads the body, so a refused request changed
// nothing. A session for another workspace or another version is never adopted: from then on every
// request fails with a message asking for a reload, which keeps unsaved text in the page instead of
// reloading it away. The token lives only in memory, as before.
export const otherWorkspace = 'This tab now points at a different workspace. Reload to continue.';
export const otherVersion = 'Explore was restarted with a different version. Reload this page to continue.';

async function readSession(fetch) {
  const response = await fetch('/api/session');
  if (!response.ok) throw new Error('The workspace session is unavailable.');
  return response.json();
}

// onReconnecting(true|false) brackets a session read after a refusal (`reconnecting` says which); onReconnected(session) follows a
// new token being kept; onStale(message) reports, once, a session that cannot be adopted.
export function createApi({ fetch = globalThis.fetch.bind(globalThis), onReconnecting = () => {}, onReconnected = () => {}, onStale = () => {} } = {}) {
  let session = null, renewal = null, stale = '', reconnecting = false;
  const send = (route, body, token) => fetch(`/api${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const refusal = message => Object.assign(new Error(message), { code: 'reload-required' });
  const renew = () => {
    renewal ||= (async () => {
      reconnecting = true; onReconnecting(true);
      try {
        const next = await readSession(fetch);
        if (next.workspacePath !== session.workspacePath) stale = otherWorkspace;
        else if (next.version !== session.version) stale = otherVersion;
        if (stale) { onStale(stale); return false; }
        session = next; onReconnected(next); return true;
      } catch { return false; } finally { renewal = null; reconnecting = false; onReconnecting(false); }
    })();
    return renewal;
  };
  async function request(route, body) {
    if (stale) throw refusal(stale);
    if (!session) throw new Error('Not connected to the workspace yet.');
    const token = session.token;
    let response = await send(route, body, token);
    if (response.status === 401) {
      // A request refused before another one renewed the token is sent again with that token, without a
      // second read of the session.
      const renewed = session.token !== token || await renew();
      if (stale) throw refusal(stale);
      if (renewed) response = await send(route, body, session.token);
    }
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || 'The request could not be saved.'), { errors: data.errors, code: data.code });
    return data;
  }
  return {
    request,
    // The first read of the session, when the page loads.
    async connect() { session = await readSession(fetch); return session; },
    get session() { return session; },
    get stale() { return stale; },
    get reconnecting() { return reconnecting; },
  };
}
