import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { Problem } from '../skills/explore/scripts/problem.mjs';
import { createRegistry } from '../skills/explore/scripts/job-types.mjs';
import { testRoot, testDirectory } from './helpers/temp.mjs';
import { browserToken } from './helpers/browser.mjs';

test('HTTP workspace runs the complete queue/question/result/restart loop', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'http-'));
  let app = await startServer({ workspace, port: 0 });
  try {
    const html = await (await fetch(app.address)).text(); assert.match(html, /app\.css/);
    assert.match(await (await fetch(app.address + '/graph.js')).text(), /export function constellationLayout/);
    assert.equal(await (await fetch(app.address + '/?variant=paths')).text(), html);
    assert.equal((await fetch(app.address + '/prototype.js')).status, 404);
    // The agent's token does the agent's part; the user answers with the browser's (#145).
    const { token } = app, browser = await browserToken(app);
    const request = async (route, body, as = token) => {
      const res = await fetch(app.address + '/api' + route, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${as}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      assert.ok(res.ok, await res.clone().text()); return res.json();
    };
    let map = await request('/maps', { title: 'User-created idea', idea: 'A library of shared recipes.' });
    const first = await request('/next?worker=integration');
    assert.equal(first.selected.id, map.rootId); assert.equal(first.jobType, 'investigate');
    map = await request(`/maps/${map.id}`);
    map = await request(`/maps/${map.id}/action`, { expectedRevision: map.revision, nodeId: map.rootId, type: 'position', x: -48.5, y: 212 });
    const publicState = await request(`/maps/${map.id}`); assert.equal(publicState.jobs[0].claimKey, undefined); assert.equal(publicState.jobs[0].claimHash, undefined);
    map = await request(`/maps/${map.id}/result`, { jobId: first.jobId, claimKey: first.claimKey, result: { summary: 'We need to understand the audience.', body: 'The target users shape recipe organization.', questions: ['Who is this for?'], suggestions: [{ title: 'Import recipes', body: 'Explore where existing recipes live.' }] } });
    assert.equal(map.nodes[1].status, 'suggested'); assert.equal(map.jobs[0].resultSha256, undefined);
    assert.equal((await request(`/maps/${map.id}`)).jobs[0].resultSha256, undefined);
    assert.equal(map.jobs[0].stale, false, 'moving a node must not invalidate the running investigation');
    map = await request(`/maps/${map.id}/action`, { expectedRevision: map.revision, nodeId: map.rootId, type: 'answer', questionId: map.nodes[0].questions[0].id, answer: 'My family.' }, browser);
    const next = await request('/next?worker=integration'); assert.equal(next.selected.questions[0].answer, 'My family.');
    map = await request(`/maps/${map.id}/result`, { jobId: next.jobId, claimKey: next.claimKey, result: { summary: 'A family recipe library.', body: 'Prioritize easy sharing and inherited recipes.' } });
    await app.close(); app = await startServer({ workspace, port: 0 });
    const saved = await app.store.get(map.id); assert.equal(saved.nodes[0].questions[0].answer, 'My family.');
    assert.deepEqual(saved.view.positions[map.rootId], { x: -48.5, y: 212 });
    assert.equal(saved.nodes[1].status, 'suggested');
    assert.match(await readFile(path.join(workspace, 'ideas', map.id, 'nodes', `${map.rootId}.md`), 'utf8'), /My family/);
  } finally { await app.close(); }
});

test('one server owns a workspace at a time', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'ownership-')); const app = await startServer({ workspace, port: 0 });
  try { await assert.rejects(startServer({ workspace, port: 0 }), /already owns/); }
  finally { await app.close(); }
});

// SEC-9 (#186): nothing hands a token out unasked. The browser trades the launch link's one-time code for its
// own token, and only the agent bridge asks for a new link, while no browser is connected.
const exchange = (app, code) => fetch(app.address + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(code === undefined ? {} : { code }) });
const codeOf = link => new URL(link).hash.slice(3);
test('the browser gets its token only by trading the launch code, once', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'launch-code-'));
  const app = await startServer({ workspace, port: 0 });
  try {
    const as = token => ({ headers: { Authorization: `Bearer ${token}` } });
    const unasked = await fetch(app.address + '/api/session');
    assert.equal(unasked.status, 405); assert.doesNotMatch(await unasked.text(), new RegExp(app.token));
    assert.match(app.link, /^http:\/\/127\.0\.0\.1:\d+\/#k=[0-9a-f]{64}$/);
    const code = codeOf(app.link);
    for (const wrong of ['f'.repeat(64), 1, undefined]) assert.equal((await exchange(app, wrong)).status, 401);
    const granted = await exchange(app, code);
    assert.equal(granted.status, 200);
    const { token, ...info } = await granted.json();
    assert.match(token, /^[0-9a-f]{64}$/); assert.notEqual(token, app.token);
    assert.deepEqual(Object.keys(info).sort(), ['dataDirectory', 'skillPath', 'version', 'workspace', 'workspacePath']);
    assert.equal((await exchange(app, code)).status, 401, 'the code works once');
    assert.equal((await fetch(app.address + '/api/maps', as(token))).status, 200);
    assert.equal((await fetch(app.address + '/api/maps', as(token.slice(0, -1) + (token.endsWith('0') ? '1' : '0')))).status, 401);
    const shown = await fetch(app.address + '/api/workspace', as(token));
    assert.equal(shown.headers.get('x-explore-version'), info.version); assert.deepEqual(await shown.json(), info);
    // Neither the connection file nor the kept hashes give the browser's token to a program that reads .explore/.
    for (const file of await readdir(path.join(workspace, '.explore'))) {
      if (file.endsWith('.json')) assert.doesNotMatch(await readFile(path.join(workspace, '.explore', file), 'utf8'), new RegExp(token), file);
    }
    const launch = token => fetch(app.address + '/api/launch', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal((await launch(token)).status, 403, 'a browser does not mint links');
    const busy = await launch(app.token);
    assert.equal(busy.status, 409); assert.equal((await busy.json()).code, 'browser-connected');
  } finally { await app.close(); }
});

test('the agent bridge gets the unused launch link again while no browser is connected', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'launch-link-'));
  const app = await startServer({ workspace, port: 0 });
  try {
    const launch = () => fetch(app.address + '/api/launch', { method: 'POST', headers: { Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json' }, body: '{}' });
    const response = await launch();
    assert.equal(response.status, 200); assert.equal((await response.json()).link, app.link, 'asking again keeps the printed link working');
    const refused = await exchange(app, 'f'.repeat(64));
    assert.equal(refused.status, 401); assert.equal((await refused.json()).code, 'launch-code');
    assert.equal((await exchange(app, codeOf(app.link))).status, 200);
  } finally { await app.close(); }
});

// UX-6 (#235): the contract an open tab relies on to reconnect. A server restarted on the same port makes a
// new agent token but accepts the browser's token, whose hash it keeps in .explore/; a server for another
// workspace on that port refuses it.
test('a server restarted on the same port accepts the browser token, and one for another workspace does not', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'restart-session-')), other = await mkdtemp(path.join(root, 'restart-other-'));
  let app = await startServer({ workspace, port: 0 });
  try {
    const { token } = await (await exchange(app, codeOf(app.link))).json();
    const before = app.token, port = Number(new URL(app.address).port), maps = token => fetch(app.address + '/api/maps', { headers: { Authorization: `Bearer ${token}` } });
    await app.close(); app = await startServer({ workspace, port });
    assert.equal(new URL(app.address).port, String(port));
    const refused = await maps(before);
    assert.equal(refused.status, 401, 'the agent token is new at each start'); assert.equal((await refused.json()).error, 'Open the workspace again to reconnect.');
    assert.equal((await maps(token)).status, 200, 'the open tab carries on');
    await app.close(); app = await startServer({ workspace: other, port });
    assert.equal((await maps(token)).status, 401, 'another workspace is not adopted');
  } finally { await app.close(); }
});

// TEST-12 (#176): the HTTP boundary that keeps other web pages and programs out. fetch cannot set Host, so these use http.request.
const rawRequest = (app, { path: route = '/', method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const { port } = new URL(app.address);
  const request = http.request({ host: '127.0.0.1', port, path: route, method, headers: { Host: new URL(app.address).host, ...headers } }, response => {
    const chunks = []; response.on('data', chunk => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString('utf8') }));
  });
  request.on('error', reject); request.end(body);
});
test('the server refuses a foreign Host and cross-site requests, and sends its security headers', async () => {
  const workspace = await testDirectory('boundary-');
  const app = await startServer({ workspace, port: 0 });
  try {
    const ok = await rawRequest(app);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers['x-content-type-options'], 'nosniff'); assert.equal(ok.headers['referrer-policy'], 'no-referrer');
    const policy = ok.headers['content-security-policy'];
    assert.match(policy, /default-src 'self'/); assert.match(policy, /script-src 'self'/); assert.match(policy, /frame-ancestors 'none'/);
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
    const rebound = await rawRequest(app, { headers: { Host: 'rebinding.example:80' } });
    assert.equal(rebound.status, 403); assert.match(rebound.text, /Unexpected host/);
    assert.equal(rebound.headers['x-content-type-options'], 'nosniff', 'a refusal carries the headers too');
    // references/reading.md ("No browser on this machine") tells a forwarded user to keep the port and open 127.0.0.1.
    const { port } = new URL(app.address);
    for (const host of [`localhost:${port}`, `127.0.0.1:${Number(port) + 1}`]) assert.equal((await rawRequest(app, { headers: { Host: host } })).status, 403, host);
    for (const site of ['cross-site', 'same-site']) {
      const refused = await rawRequest(app, { headers: { 'Sec-Fetch-Site': site } });
      assert.equal(refused.status, 403, site); assert.match(refused.text, /Cross-site/);
    }
    for (const site of ['same-origin', 'none']) assert.equal((await rawRequest(app, { headers: { 'Sec-Fetch-Site': site } })).status, 200, site);
  } finally { await app.close(); }
});

test('a POST needs a JSON content type (415) and stays inside its size limit (413), 8 MiB only for an import', async () => {
  const workspace = await testDirectory('limits-');
  const app = await startServer({ workspace, port: 0 });
  try {
    const post = (route, body, type = 'application/json') => rawRequest(app, { path: route, method: 'POST', body,
      headers: { Authorization: `Bearer ${app.token}`, ...(type ? { 'Content-Type': type } : {}), 'Content-Length': Buffer.byteLength(body) } });
    for (const type of ['text/plain', null]) { const refused = await post('/api/maps', '{}', type); assert.equal(refused.status, 415, `${type}: ${refused.text}`); }
    const small = JSON.stringify({ padding: 'x'.repeat(180001) });
    assert.equal((await post('/api/maps', small)).status, 413);
    const refused = await post('/api/import', JSON.stringify({ padding: 'x'.repeat(8 * 1024 * 1024) }));
    assert.equal(refused.status, 413, 'the import limit is 8 MiB');
    assert.notEqual((await post('/api/import', JSON.stringify({ padding: 'x'.repeat(300000) }))).status, 413, 'an import may exceed the ordinary 180 KB');
  } finally { await app.close(); }
});

test('brief is authenticated, read-only, scoped, and does not expose worker claims', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'brief-http-'));
  const app = await startServer({ workspace, port: 0 });
  try {
    const map = await app.store.create({ title: 'Plan a community workshop', idea: 'Compare a hands-on workshop with a discussion group.' });
    const packet = await app.store.claim('test', map.id);
    await app.store.complete(map.id, packet.jobId, packet.claimKey, { summary: 'Choose the audience before the format.', body: 'The desired outcome shapes the format.',
      questions: ['Who should be able to participate?'], suggestions: [{ title: 'Accessible venue', body: 'Check transport and access requirements.', kind: 'risk' }] });
    const before = await app.store.get(map.id);
    const route = `${app.address}/api/maps/${map.id}/brief`;
    assert.equal((await fetch(route)).status, 401);
    const { token } = app;
    const headers = { Authorization: `Bearer ${token}` };
    const brief = await (await fetch(route, { headers })).json();
    assert.equal(brief.counts.awaitingAnswer, 1);
    assert.equal(brief.sections.find(s => s.id === 'directions').total, 1);
    assert.doesNotMatch(JSON.stringify(brief), new RegExp(packet.claimKey));
    assert.equal((await fetch(route, { headers: { ...headers, Origin: 'https://external.invalid' } })).status, 403);
    const child = before.nodes[1];
    const scoped = await (await fetch(route + `?node=${child.id}`, { headers })).json();
    assert.equal(scoped.counts.nodes, 1);
    assert.equal((await fetch(route + '?node=missing', { headers })).status, 404);
    assert.deepEqual(await app.store.get(map.id), before);
  } finally { await app.close(); }
});

test('shared settings are authenticated, validated, revision-checked and saved beside the maps', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'settings-http-'));
  const registry = createRegistry({ settings: { 'test-minutes': { default: 2, validate: value => { if (![2, 10].includes(value)) throw new Problem('Choose 2 or 10 minutes.'); return value; } } } });
  const app = await startServer({ workspace, port: 0, registry });
  try {
    const token = await browserToken(app); // Settings are the user's: the agent's token may read them, not save them (#145).
    const call = (body, authorized = true, as = token) => fetch(app.address + '/api/settings', { method: body ? 'POST' : 'GET',
      headers: { ...(authorized ? { Authorization: `Bearer ${as}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal((await call(undefined, false)).status, 401);
    assert.equal((await call({ expectedRevision: 0, 'test-minutes': 10 }, false)).status, 401);
    assert.equal((await call(undefined, true, app.token)).status, 200);
    const refused = await call({ expectedRevision: 0, 'test-minutes': 10 }, true, app.token);
    assert.equal(refused.status, 403); assert.equal((await refused.json()).code, 'user-only-action');
    assert.deepEqual(await (await call()).json(), { version: 1, revision: 0, listenMinutes: 2, labelDensity: 'all', 'test-minutes': 2 });
    assert.equal((await call({ expectedRevision: 0, 'test-minutes': 7 })).status, 400);
    assert.equal((await call({ expectedRevision: 0, colour: 'blue' })).status, 400);
    const saved = await (await call({ expectedRevision: 0, 'test-minutes': 10 })).json();
    assert.deepEqual(saved, { version: 1, revision: 1, listenMinutes: 2, labelDensity: 'all', 'test-minutes': 10 });
    assert.equal((await call({ expectedRevision: 0, 'test-minutes': 2 })).status, 409);
    assert.equal(JSON.parse(await readFile(path.join(workspace, 'ideas', 'settings.json'), 'utf8'))['test-minutes'], 10);
    assert.deepEqual((await readdir(path.join(workspace, '.explore'))).filter(name => /settings|preferences/.test(name)), []);
  } finally { await app.close(); }
});

// #172: one route table, every map route with the same ID part, and an unknown route or method is a 404.
test('the API is one route table: each map route names its map the same way, and anything else is Route not found', async () => {
  const source = await readFile(path.resolve('skills/explore/scripts/server.mjs'), 'utf8');
  assert.doesNotMatch(source, /url\.pathname\.match\(/, 'no route is matched outside the table');
  const paths = [...source.matchAll(/\['(?:GET|POST)', '([^']+)'/g)].map(match => match[1]);
  assert.ok(paths.length > 30, 'the table lists the routes');
  for (const route of paths.filter(route => route.startsWith('/api/maps/'))) assert.match(route, /^\/api\/maps\/:map(\/|$)/, route);
  const root = testRoot; await mkdir(root, { recursive: true });
  const app = await startServer({ workspace: await mkdtemp(path.join(root, 'routes-')), port: 0 });
  try {
    const token = await browserToken(app), map = await app.store.create({ title: 'Routes', idea: 'One table.' });
    const call = (method, route, body) => fetch(app.address + '/api' + route, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal((await call('GET', `/maps/${map.id}`)).status, 200);
    for (const [method, route] of [['GET', `/maps/${map.id}/action`], ['POST', `/maps/${map.id}/brief`], ['GET', '/nothing'], ['DELETE', `/maps/${map.id}`]]) {
      const response = await call(method, route, method === 'POST' ? {} : undefined);
      assert.equal(response.status, 404, `${method} ${route}`); assert.equal((await response.json()).error, 'Route not found.');
    }
    assert.equal((await call('POST', '/nothing', null).then(response => response.status)), 400, 'a POST to no route is refused for its missing body first');
  } finally { await app.close(); }
});

test('an internal fault is answered 500 with code internal and no JS message; its stack goes to the server log (CORE-8)', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'internal-http-'));
  const registry = createRegistry({ settings: { broken: { default: 1, validate: value => value.missing.field } } });
  const app = await startServer({ workspace, port: 0, registry });
  const logged = [], original = console.error;
  console.error = message => logged.push(String(message));
  try {
    const token = await browserToken(app);
    const response = await fetch(app.address + '/api/settings', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: 0, broken: 2 }) });
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.equal(body.code, 'internal');
    assert.doesNotMatch(body.error, /missing|undefined|TypeError/);
    assert.ok(logged.some(line => line.includes('TypeError')));
  } finally { console.error = original; await app.close(); }
});

test('the agent\'s token takes only the agent\'s actions and writes; everything else is refused with 403 user-only-action and changes nothing (#145)', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const app = await startServer({ workspace: await mkdtemp(path.join(root, 'agent-scope-')), port: 0 });
  try {
    const send = (as, route, body, raw = JSON.stringify(body)) => fetch(app.address + '/api' + route, { method: 'POST', headers: { Authorization: `Bearer ${as}`, 'Content-Type': 'application/json' }, body: raw });
    const map = await app.store.create({ title: 'Scopes', idea: 'Who may do what.' });
    const job = await app.store.claim('fixture');
    await app.store.complete(map.id, job.jobId, job.claimKey, { summary: 'Done.', body: 'Finished.', suggestions: [{ title: 'Later', body: 'Another day.' }] });
    const before = await app.store.get(map.id), files = await readdir(path.join(app.store.directory, map.id), { recursive: true });
    const refused = async (route, body, raw) => {
      const response = await send(app.token, route, body, raw);
      assert.equal(response.status, 403, `${route} ${body?.type ?? ''}`);
      assert.deepEqual(await response.json(), { error: "This action is the user's; ask them to do it in Explore in the browser.", code: 'user-only-action' });
    };
    const { defaultRegistry, agentActions } = await import('../skills/explore/scripts/job-types.mjs');
    const userActions = ['activate', 'answer', 'accept', 'revise', 'restore-version', 'name-version', 'unname-version', 'change-answer', 'reaffirm', 'clear-finding',
      'set-answer-state', 'answer-later', 'run-here', 'no-such-action', ...Object.keys(defaultRegistry.actions).filter(type => !agentActions.has(type))];
    for (const type of ['link', 'unlink', 'restart-branch', 'pass-discussion', 'comment', 'request-map-job', 'approve-project-brief']) assert.ok(userActions.includes(type), type);
    for (const type of userActions) await refused(`/maps/${map.id}/action`, { type, nodeId: map.rootId, expectedRevision: before.revision });
    for (const extra of [{ start: true }, { resolveReview: true }, { start: true, resolveReview: true }])
      await refused(`/maps/${map.id}/action`, { type: 'fork-revision', nodeId: map.rootId, body: 'Changed.', expectedRevision: before.revision, ...extra });
    for (const route of ['/settings', '/recover-copy', `/maps/${map.id}/merge/preview`, `/maps/${map.id}/merge/apply`, `/maps/${map.id}/viewer`, `/maps/${map.id}/adr-file`, '/storage/clean', '/session/extra'])
      await refused(route, { expectedRevision: before.revision });
    await refused('/settings', undefined, '{ not json'); // Refused before the body is read.
    assert.deepEqual(await app.store.get(map.id), before, 'nothing changed');
    assert.deepEqual(await readdir(path.join(app.store.directory, map.id), { recursive: true }), files);
    assert.deepEqual((await app.store.list()).map(m => m.id), [map.id], 'no demo or copy was made');
    // The browser's token takes the user's actions...
    const ok = async (as, route, body) => { const response = await send(as, route, body); assert.equal(response.status < 300, true, `${route} ${body.type ?? ''}: ${await response.clone().text()}`); return response.json(); };
    const browser = await browserToken(app);
    let current = await ok(browser, `/maps/${map.id}/action`, { type: 'accept', nodeId: map.rootId, expectedRevision: before.revision });
    assert.equal(current.nodes[0].reviewState, 'accepted');
    await ok(browser, '/settings', { expectedRevision: 0, listenMinutes: 10 });
    // ...and the agent's token still takes the agent's own actions and writes.
    current = await ok(app.token, `/maps/${map.id}/action`, { type: 'suggest', nodeId: map.rootId, title: 'Agent idea', body: 'Inactive.', expectedRevision: current.revision });
    current = await ok(app.token, `/maps/${map.id}/action`, { type: 'position', nodeId: map.rootId, x: 1, y: 2, expectedRevision: current.revision });
    current = await ok(app.token, `/maps/${map.id}/action`, { type: 'fork-revision', nodeId: map.rootId, body: 'A changed premise.', start: false, expectedRevision: current.revision });
    assert.equal(current.nodes.find(n => n.revises === map.rootId).status, 'suggested', 'never started by the agent');
    // The user starts work; the agent may stop it, a branch with cancel and map-level work with cancel-job.
    const idea = current.nodes.find(n => n.title === 'Agent idea').id;
    current = await ok(browser, `/maps/${map.id}/action`, { type: 'activate', nodeId: idea, expectedRevision: current.revision });
    current = await ok(app.token, `/maps/${map.id}/action`, { type: 'cancel', nodeId: idea, expectedRevision: current.revision });
    assert.equal(current.nodes.find(n => n.id === idea).status, 'interrupted');
    current = await ok(browser, `/maps/${map.id}/action`, { type: 'request-map-job', jobType: 'check-answers', expectedRevision: current.revision });
    const mapJob = current.jobs.at(-1);
    current = await ok(app.token, `/maps/${map.id}/action`, { type: 'cancel-job', jobId: mapJob.id, expectedRevision: current.revision });
    assert.equal(current.jobs.find(j => j.id === mapJob.id).status, 'cancelled');
    await ok(app.token, '/maps',{ title: 'Another', idea: 'Created by the agent for the user.' });
  } finally { await app.close(); }
});

test('a conflicted map no longer stops the server; it is listed as unreadable and the rest open', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'conflict-http-'));
  let app = await startServer({ workspace, port: 0 });
  const good = await app.store.create({ title: 'Still fine', idea: 'Opens normally.' });
  const bad = await app.store.create({ title: 'Private idea title', idea: 'Secret details.' });
  await app.close();
  const file = path.join(workspace, 'ideas', bad.id, 'map.json');
  const raw = await readFile(file, 'utf8');
  await writeFile(file, `<<<<<<< HEAD\n${raw}=======\n${raw}>>>>>>> teammate\n`);
  app = await startServer({ workspace, port: 0 });
  try {
    const { token } = app;
    const get = route => fetch(app.address + '/api' + route, { headers: { Authorization: `Bearer ${token}` } });
    const { maps } = await (await get('/maps')).json();
    assert.deepEqual(maps.find(m => m.id === bad.id), { id: bad.id, unreadable: true, problem: 'conflict-markers' });
    assert.equal(maps.find(m => m.id === good.id).title, 'Still fine');
    const response = await get(`/maps/${bad.id}`);
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.code, 'conflict-markers'); assert.doesNotMatch(JSON.stringify(body), /Private idea|Secret/);
    assert.equal((await get(`/maps/${good.id}`)).status, 200);
  } finally { await app.close(); }
});

test('map responses name their version and report a pull; edits from the old view are refused', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'outside-http-'));
  const app = await startServer({ workspace, port: 0 });
  try {
    const { token } = app;
    const call = (route, body) => fetch(app.address + '/api' + route, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const created = await (await call('/maps', { title: 'Shared notes', idea: 'Works offline.' })).json();
    assert.match(created.fingerprint, /^[a-f0-9]{64}$/); assert.equal(created.outsideChange, null);
    const listed = (await (await call('/maps')).json()).maps.find(m => m.id === created.id);
    assert.equal(listed.fingerprint, created.fingerprint);
    const file = path.join(workspace, 'ideas', created.id, 'map.json');
    const pulled = JSON.parse(await readFile(file, 'utf8')); pulled.title = 'Renamed by a teammate';
    await writeFile(file, JSON.stringify(pulled, null, 2) + '\n');
    const refused = await call(`/maps/${created.id}/action`, { expectedRevision: created.revision, expectedFingerprint: created.fingerprint, nodeId: created.rootId, type: 'suggest', title: 'Mine', body: 'From the old view.' });
    assert.equal(refused.status, 409); assert.equal((await refused.json()).code, 'changed-outside');
    const adopted = await (await call(`/maps/${created.id}`)).json();
    assert.equal(adopted.title, 'Renamed by a teammate'); assert.ok(adopted.outsideChange.at);
    assert.notEqual(adopted.fingerprint, created.fingerprint);
    const saved = await call(`/maps/${created.id}/action`, { expectedRevision: adopted.revision, expectedFingerprint: adopted.fingerprint, nodeId: created.rootId, type: 'suggest', title: 'Mine', body: 'From the new view.' });
    assert.equal(saved.status, 200);
  } finally { await app.close(); }
});

test('HTTP saves preserve UTF-8 characters split across request chunks', async () => {
  const root = testRoot; await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'unicode-http-'));
  const app = await startServer({ workspace, port: 0 });
  try {
    const { token } = app;
    const idea = 'Keep the café notes 🧠 intact.';
    const bytes = Buffer.from(JSON.stringify({ title: 'Unicode notes', idea }));
    const boundaries = [0, bytes.indexOf(Buffer.from('é')) + 1, bytes.indexOf(Buffer.from('🧠')) + 2, bytes.length];
    const response = await new Promise((resolve, reject) => {
      const request = http.request(app.address + '/api/maps', { method: 'POST', headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': bytes.length,
      } }, response => {
        response.setEncoding('utf8'); let raw = '';
        response.on('data', chunk => { raw += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(raw) }));
        response.on('error', reject);
      });
      request.on('error', reject);
      (async () => {
        for (let index = 0; index < boundaries.length - 1; index++) {
          request.write(bytes.subarray(boundaries[index], boundaries[index + 1]));
          await delay(25);
        }
        request.end();
      })().catch(reject);
    });
    assert.equal(response.status, 201);
    assert.equal(response.body.originalIdea, idea);
    assert.equal((await app.store.get(response.body.id)).nodes[0].prompt, idea);
  } finally { await app.close(); }
});

