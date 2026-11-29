import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, otherWorkspace, otherVersion } from '../skills/explore/assets/api.js';

// UX-6 (#235): a fake server whose token changes when it "restarts", so the client's reconnect can be
// driven without HTTP. It records every call as [url, token]; `held` delays a route's answer, which is
// decided when the request arrives, as a real server's would be.
function fakeServer() {
  const server = { token: 't1', workspacePath: '/work/a', version: '1.0.0', calls: [], sessionReads: 0, held: {}, sessionGate: null, sessionFails: false, down: false };
  const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
  server.restart = (changes = {}) => { server.token = `t${Number(server.token.slice(1)) + 1}`; Object.assign(server, changes); };
  server.sent = url => server.calls.filter(([called]) => called === url).map(([, token]) => token);
  server.fetch = async (url, options = {}) => {
    if (server.down) throw new TypeError('Failed to fetch');
    const token = options.headers?.Authorization?.replace('Bearer ', '');
    server.calls.push([url, token]);
    if (url === '/api/session') {
      server.sessionReads++;
      await server.sessionGate;
      return server.sessionFails ? json(500, { error: 'Unavailable' }) : json(200, { token: server.token, workspacePath: server.workspacePath, version: server.version });
    }
    const response = token === server.token ? json(200, { route: url, body: options.body ? JSON.parse(options.body) : null }) : json(401, { error: 'Open the workspace again to reconnect.' });
    await server.held[url];
    return response;
  };
  return server;
}
const connected = async (server, hooks = {}) => { const client = createApi({ fetch: server.fetch, ...hooks }); await client.connect(); return client; };
const gate = () => { let open; const promise = new Promise(resolve => { open = resolve; }); return { promise, open }; };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('a request refused after a restart reads the session again and is sent once more with the new token', async () => {
  const server = fakeServer(), events = [];
  const client = await connected(server, { onReconnecting: active => events.push(`${active ? 'reconnecting' : 'settled'} ${client.reconnecting}`), onReconnected: session => events.push(`kept ${session.token}`) });
  assert.equal(client.reconnecting, false);
  assert.equal((await client.request('/maps')).route, '/api/maps');
  server.restart();
  assert.deepEqual(await client.request('/maps/m1/action', { type: 'explore' }), { route: '/api/maps/m1/action', body: { type: 'explore' } });
  assert.equal(client.session.token, 't2');
  assert.deepEqual(events, ['reconnecting true', 'kept t2', 'settled false']);
  assert.deepEqual(server.sent('/api/maps/m1/action'), ['t1', 't2'], 'the mutation is sent once more, after one refusal');
  assert.equal(server.sessionReads, 2);
});

test('requests refused together share one read of the session', async () => {
  const server = fakeServer(); const client = await connected(server);
  server.restart();
  const reading = gate(); server.sessionGate = reading.promise;
  const pending = [client.request('/maps'), client.request('/contributor'), client.request('/maps/m1/action', { type: 'position' })];
  await settle(); reading.open();
  assert.deepEqual((await Promise.all(pending)).map(result => result.route), ['/api/maps', '/api/contributor', '/api/maps/m1/action']);
  assert.equal(server.sessionReads, 2, 'one read at load and one for the three refusals');
});

test('a refusal that arrives after the token was renewed is sent again without another read', async () => {
  const server = fakeServer(); const client = await connected(server);
  server.restart();
  const slow = gate(); server.held['/api/maps/m1'] = slow.promise;
  const late = client.request('/maps/m1'); // sent with t1, answered only later
  assert.equal((await client.request('/maps')).route, '/api/maps'); // renews to t2
  slow.open();
  assert.equal((await late).route, '/api/maps/m1');
  assert.deepEqual(server.sent('/api/maps/m1'), ['t1', 't2']);
  assert.equal(server.sessionReads, 2);
});

test('a session for another workspace is not adopted, and nothing is sent again', async () => {
  const server = fakeServer(), stale = [];
  const client = await connected(server, { onStale: message => stale.push(message) });
  server.restart({ workspacePath: '/work/b' });
  await assert.rejects(client.request('/maps/m1/action', { type: 'explore' }), { message: otherWorkspace, code: 'reload-required' });
  assert.deepEqual(server.sent('/api/maps/m1/action'), ['t1'], 'the refused mutation is not retried');
  assert.equal(client.stale, otherWorkspace); assert.equal(client.session.token, 't1', 'the other workspace’s token is not kept');
  // Every later request says to reload, without reaching the server.
  const before = server.calls.length;
  await assert.rejects(client.request('/maps'), { message: otherWorkspace });
  assert.equal(server.calls.length, before); assert.deepEqual(stale, [otherWorkspace]);
});

test('a session from another Explore version is not adopted either', async () => {
  const server = fakeServer(); const client = await connected(server);
  server.restart({ version: '2.0.0' });
  await assert.rejects(client.request('/maps'), { message: otherVersion, code: 'reload-required' });
  assert.deepEqual(server.sent('/api/maps'), ['t1']);
});

test('when the session cannot be read, the refusal is reported as before and a later request reconnects', async () => {
  const server = fakeServer(), events = [];
  const client = await connected(server, { onReconnecting: active => events.push(active) });
  server.restart(); server.sessionFails = true;
  await assert.rejects(client.request('/maps'), { message: 'Open the workspace again to reconnect.' });
  assert.deepEqual(server.sent('/api/maps'), ['t1']); assert.deepEqual(events, [true, false]); assert.equal(client.stale, '');
  server.sessionFails = false;
  assert.equal((await client.request('/maps')).route, '/api/maps');
  await assert.rejects(createApi({ fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }) }).connect(), /session is unavailable/);
});

test('a server that is down is reported as a network error, without reading the session', async () => {
  const server = fakeServer(); const client = await connected(server);
  server.down = true;
  await assert.rejects(client.request('/maps'), TypeError);
  assert.equal(server.sessionReads, 1);
});

test('a request is sent at most twice, even when its retry is refused again', async () => {
  const server = fakeServer();
  const read = server.fetch;
  // The server restarts again right after each session read, so every retry carries an outdated token.
  const restartsAfterRead = async (url, options) => { const response = await read(url, options); if (url === '/api/session') server.restart(); return response; };
  const unlucky = createApi({ fetch: restartsAfterRead }); await unlucky.connect();
  await assert.rejects(unlucky.request('/maps/m1/action', { type: 'explore' }), { message: 'Open the workspace again to reconnect.' });
  assert.equal(server.sent('/api/maps/m1/action').length, 2);
});

test('a request before the first session read says the page is not connected yet', async () => {
  const server = fakeServer(), client = createApi({ fetch: server.fetch });
  await assert.rejects(client.request('/maps'), { message: 'Not connected to the workspace yet.' });
  assert.equal(server.calls.length, 0); assert.equal(client.session, null);
});
