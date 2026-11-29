// @ts-nocheck
// The page's requests to its own server.
//
// Connecting (SEC-9, #186): the launch link carries a one-time code in its fragment (`#k=…`), which the
// fragment keeps out of every request and the page removes from the address bar at once. The page trades it
// for a browser token at `POST /api/session` and keeps that token in sessionStorage, so a reload of the tab
// carries on without the code. With neither a code nor a kept token, the page makes no request and asks for a
// new link. Nothing on the machine can ask the server for a token without the code.
//
// Restarts (UX-6, #235): the server keeps a hash of each browser token and accepts it again after a restart on
// the same workspace, so an open tab simply carries on once the server answers. A server for another workspace
// refuses the token (401); every answer names its Explore version, and a different version asks for a reload.
// Either way the page stops sending requests, which keeps unsaved text in the page instead of reloading it away.
//
// Failures (UX-7, #236): a server that cannot be reached, or an answer that is not Explore's JSON, becomes a
// plain message here, so every caller can show `error.message` as it is.
export const reconnectMessage = 'This tab is not connected to Explore. Open the link Explore printed, or ask your agent to run status for a new one.';
export const usedLinkMessage = 'This link was already used or has expired. Ask your agent to run status for a new one.';
export const otherVersion = 'Explore was restarted with a different version. Reload this page to continue.';
export const offlineMessage = 'Could not reach Explore’s local server, so nothing was saved. Ask your agent to restart Explore, then try again.';
export const tokenKey = 'explore-browser-token';

// Takes the launch code out of a fragment: `#k=<code>` gives the code; any other fragment gives none.
export function launchCode(hash) {
  return /^#k=[0-9a-f]{64}$/.test(hash) ? hash.slice(3) : '';
}

// onStale(message) reports, once, that this tab can no longer use the server.
export function createApi({ fetch = globalThis.fetch.bind(globalThis), storage = null, onStale = () => {} } = {}) {
  let session = null, token = '', stale = '';
  const kept = { read() { try { return storage?.getItem(tokenKey) || ''; } catch { return ''; } }, write(value) { try { storage?.setItem(tokenKey, value); } catch {} } };
  async function call(route, body, bearer) {
    let response;
    try {
      response = await fetch(`/api${route}`, { method: body ? 'POST' : 'GET', headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch (cause) { throw Object.assign(new Error(offlineMessage, { cause }), { offline: true }); }
    let data;
    try { data = await response.json(); } catch { throw new Error(`The server sent an unexpected reply (HTTP ${response.status}).`); }
    return { response, data };
  }
  const failure = data => Object.assign(new Error(data?.error || 'The request could not be saved.'), { errors: data?.errors, code: data?.code });
  const refusal = message => Object.assign(new Error(message), { code: 'reconnect-required' });
  const refuse = message => { if (!stale) { stale = message; onStale(message); } return refusal(stale); };
  async function request(route, body) {
    if (stale) throw refusal(stale);
    if (!session) throw new Error('Not connected to the workspace yet.');
    const { response, data } = await call(route, body, token);
    if (response.status === 401) throw refuse(reconnectMessage);
    const version = response.headers?.get?.('X-Explore-Version');
    if (version && version !== session.version) throw refuse(otherVersion);
    if (!response.ok) throw failure(data);
    return data;
  }
  return {
    request,
    // The first connection, when the page loads: the launch code if the address had one, else the kept token.
    async connect(code = '') {
      if (code) {
        const { response, data } = await call('/session', { code });
        if (response.ok) { const { token: granted, ...info } = data; token = granted; kept.write(granted); session = info; return session; }
        if (response.status !== 401) throw failure(data);
      }
      const saved = kept.read();
      if (!saved) throw refuse(code ? usedLinkMessage : reconnectMessage);
      const { response, data } = await call('/workspace', null, saved);
      if (response.status === 401) throw refuse(reconnectMessage);
      if (!response.ok) throw failure(data);
      token = saved; session = data; return session;
    },
    get session() { return session; },
    get stale() { return stale; },
  };
}
