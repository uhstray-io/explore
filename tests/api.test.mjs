import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, launchCode, reconnectMessage, usedLinkMessage, otherVersion, offlineMessage, tokenKey } from '../skills/explore/assets/api.js';

// A fake server: one launch code, browser tokens it accepts, and a version it names in every answer.
// `restart` keeps the accepted tokens, as a server restarted on the same workspace does; `otherWorkspace`
// forgets them. It records every call as [url, token].
function fakeServer() {
  const server = { code: 'c'.repeat(64), tokens: new Set(), version: '1.0.0', calls: [], down: false, reply: null };
  const json = (status, data) => ({ ok: status < 400, status, headers: new Map([['X-Explore-Version', server.version]]), json: async () => data });
  server.otherWorkspace = () => server.tokens.clear();
  server.sent = url => server.calls.filter(([called]) => called === url).map(([, token]) => token);
  server.fetch = async (url, options = {}) => {
    if (server.down) throw new TypeError('Failed to fetch');
    const token = options.headers?.Authorization?.replace('Bearer ', '');
    server.calls.push([url, token]);
    if (server.reply) return server.reply;
    const info = { workspacePath: '/work/a', version: server.version };
    if (url === '/api/session') {
      if (JSON.parse(options.body).code !== server.code) return json(401, { error: 'This link was already used or has expired.', code: 'launch-code' });
      server.code = null; const granted = `t${server.tokens.size + 1}`; server.tokens.add(granted);
      return json(200, { token: granted, ...info });
    }
    if (!server.tokens.has(token)) return json(401, { error: 'Open the workspace again to reconnect.' });
    if (url === '/api/workspace') return json(200, info);
    return json(200, { route: url, body: options.body ? JSON.parse(options.body) : null });
  };
  return server;
}
function memory(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('the launch code is read only from a #k= fragment', () => {
  assert.equal(launchCode(`#k=${'a'.repeat(64)}`), 'a'.repeat(64));
  for (const hash of ['', '#map-1', `#k=${'a'.repeat(63)}`, `#k=${'A'.repeat(64)}`, `#map-1&k=${'a'.repeat(64)}`]) assert.equal(launchCode(hash), '');
});

test('the page trades the launch code for a token, keeps it for reloads, and sends it with every request', async () => {
  const server = fakeServer(), storage = memory();
  const client = createApi({ fetch: server.fetch, storage });
  assert.equal((await client.connect(server.code)).workspacePath, '/work/a');
  assert.equal(storage.values.get(tokenKey), 't1'); assert.equal(client.session.token, undefined, 'the token is not part of the session');
  assert.deepEqual(await client.request('/maps/m1/action', { type: 'explore' }), { route: '/api/maps/m1/action', body: { type: 'explore' } });
  assert.deepEqual(server.sent('/api/maps/m1/action'), ['t1']);
  // A reload: no code any more, so the kept token reconnects. A used code falls back to it too.
  for (const code of ['', 'c'.repeat(64)]) {
    const reloaded = createApi({ fetch: server.fetch, storage });
    assert.equal((await reloaded.connect(code)).version, '1.0.0');
    assert.equal((await reloaded.request('/maps')).route, '/api/maps');
  }
});

test('without a code or a kept token the page asks for a new link and sends nothing', async () => {
  const server = fakeServer(), stale = [];
  const client = createApi({ fetch: server.fetch, storage: memory(), onStale: message => stale.push(message) });
  await assert.rejects(client.connect(), { message: reconnectMessage, code: 'reconnect-required' });
  assert.equal(server.calls.length, 0); assert.deepEqual(stale, [reconnectMessage]);
  await assert.rejects(client.request('/maps'), { message: reconnectMessage });
  assert.equal(server.calls.length, 0);
  // A kept token the server no longer accepts ends the same way; a used code with nothing kept says the link was used.
  const refused = createApi({ fetch: server.fetch, storage: memory({ [tokenKey]: 'old' }) });
  await assert.rejects(refused.connect(), { message: reconnectMessage });
  const used = fakeServer(); used.code = null;
  await assert.rejects(createApi({ fetch: used.fetch, storage: memory() }).connect('c'.repeat(64)), { message: usedLinkMessage });
  // Storage the browser refuses is treated as empty.
  const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const fresh = fakeServer();
  assert.equal((await createApi({ fetch: fresh.fetch, storage: blocked }).connect(fresh.code)).workspacePath, '/work/a');
});

test('after a restart on the same workspace the tab carries on; another workspace or version is not adopted', async () => {
  const server = fakeServer(), stale = [];
  const client = createApi({ fetch: server.fetch, storage: memory(), onStale: message => stale.push(message) });
  await client.connect(server.code);
  server.down = true;
  await assert.rejects(client.request('/maps'), { message: offlineMessage, offline: true });
  server.down = false; // Restarted on the same workspace: the token is still accepted.
  assert.equal((await client.request('/maps')).route, '/api/maps');
  server.otherWorkspace();
  await assert.rejects(client.request('/maps/m1/action', { type: 'explore' }), { message: reconnectMessage, code: 'reconnect-required' });
  const before = server.calls.length;
  await assert.rejects(client.request('/maps'), { message: reconnectMessage });
  assert.equal(server.calls.length, before, 'nothing more is sent'); assert.deepEqual(stale, [reconnectMessage]);

  const updated = fakeServer(), other = createApi({ fetch: updated.fetch, storage: memory() });
  await other.connect(updated.code); updated.version = '2.0.0';
  await assert.rejects(other.request('/maps'), { message: otherVersion });
  assert.equal(other.stale, otherVersion);
});

test('a server that cannot be reached, or an answer that is not JSON, gives a plain message (UX-7)', async () => {
  const server = fakeServer(), client = createApi({ fetch: server.fetch, storage: memory() });
  await client.connect(server.code);
  server.down = true;
  const error = await client.request('/maps').catch(error => error);
  assert.equal(error.message, offlineMessage); assert.equal(error.offline, true); assert.ok(error.cause instanceof TypeError);
  assert.doesNotMatch(error.message, /Failed to fetch/);
  server.down = false;
  server.reply = { ok: false, status: 502, headers: new Map(), json: async () => { throw new SyntaxError('Unexpected token <'); } };
  await assert.rejects(client.request('/maps'), { message: 'The server sent an unexpected reply (HTTP 502).' });
  server.reply = { ok: false, status: 409, headers: new Map(), json: async () => ({ error: 'This map changed.', code: 'stale-revision', errors: [{ code: 'x' }] }) };
  await assert.rejects(client.request('/maps'), { message: 'This map changed.', code: 'stale-revision', errors: [{ code: 'x' }] });
  server.reply = null;
  await assert.rejects(createApi({ fetch: async () => { throw new TypeError('NetworkError when attempting to fetch resource.'); } }).connect('c'.repeat(64)), { message: offlineMessage });
});

test('a request before the first connection says the page is not connected yet', async () => {
  const server = fakeServer(), client = createApi({ fetch: server.fetch });
  await assert.rejects(client.request('/maps'), { message: 'Not connected to the workspace yet.' });
  assert.equal(server.calls.length, 0); assert.equal(client.session, null);
});
