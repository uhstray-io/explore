import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from '../skills/explore/scripts/server.mjs';
import { validateWorkspace } from '../skills/explore/scripts/validate.mjs';
import { validateMap } from '../skills/explore/scripts/map-validation.mjs';
import { handoffDialogHtml } from '../skills/explore/assets/handoff.js';

// Maps saved while the full ADR process (F6, removed by #355) existed: they still open and validate, Explore never
// rewrites their `adr` and `adrs`, never touches the files those name, and leaves their queued ADR work alone.
// Illustrative fixtures only, never ideas/.
const record = { id: 'adr-0000abcd', number: 1, title: 'Store notes on the device', path: 'docs/adr/0001-store-notes.md', sha256: 'a'.repeat(64), status: 'accepted',
  statusHistory: [{ status: 'proposed', at: '2026-11-01T00:00:00.000Z' }, { status: 'accepted', at: '2026-11-02T00:00:00.000Z' }], sources: [], proposalId: 'proposal-old00001', itemId: 'item-old00001' };
const settings = { version: 1, directory: 'docs/adr', template: { path: 'docs/templates/adr.md', sha256: 'b'.repeat(64), headings: [{ heading: 'Context', field: 'context' }] } };
const fileText = '# Store notes on the device\n\nStatus: Accepted\nDate: 2026-11-02\n\n## Context\n\nOffline.\r\n';

async function legacyWorkspace() {
  const root = path.resolve('.test-output'); await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, 'adr-legacy-'));
  const app = await startServer({ workspace, port: 0 }), { store } = app;
  const map = await store.create({ title: 'Field notebook', idea: 'Notes that work offline.' });
  const first = await store.claim('agent', map.id);
  await store.complete(map.id, first.jobId, first.claimKey, { summary: 'Store on the device.', body: 'Phones keep notes locally.' });
  const saved = await store.get(map.id);
  saved.adr = settings; saved.adrs = [record];
  saved.proposals = [{ id: 'proposal-old00002', jobId: 'job-old00002', type: 'adr-update', createdAt: '2026-11-03T00:00:00.000Z', included: [], items: [{ id: 'item-old00002', title: record.title, adrId: record.id, refs: [], text: '# Revised\n', review: 'unreviewed' }] }];
  saved.jobs.push({ id: 'job-0000a0a0', type: 'adr-update', nodeId: null, status: 'queued', reason: 'Old ADR work.', createdAt: new Date().toISOString(), input: { adrId: record.id, text: fileText, selection: [] } });
  await writeFile(store.file(map.id), JSON.stringify(saved, null, 2));
  await mkdir(path.join(workspace, 'docs', 'adr'), { recursive: true });
  await writeFile(path.join(workspace, record.path), fileText);
  return { app, store, workspace, map };
}

test('a map with the full ADR process\'s settings, records, proposals and queued work opens, validates and is saved without touching them', async () => {
  const { app, store, workspace, map } = await legacyWorkspace();
  try {
    const { token } = await (await fetch(`${app.address}/api/session`)).json();
    const opened = await fetch(`${app.address}/api/maps/${map.id}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(opened.status, 200, 'the server opens it');
    assert.deepEqual((await opened.json()).adrs, [record]);
    assert.deepEqual(validateMap(await store.get(map.id)).errors, []);
    assert.equal(await store.claim('agent', map.id), null, 'a removed job type is never handed out');
    const current = await store.get(map.id);
    await store.action(map.id, { type: 'suggest', nodeId: map.rootId, title: 'Storage', body: 'Limits.', expectedRevision: current.revision });
    const after = JSON.parse(await readFile(store.file(map.id), 'utf8'));
    assert.deepEqual([after.adr, after.adrs], [settings, [record]], 'saving keeps them exactly');
    assert.equal(after.proposals[0].type, 'adr-update'); assert.equal(after.jobs.find(job => job.id === 'job-0000a0a0').status, 'queued', 'it stays queued, as any type this version does not know');
    assert.equal(await readFile(path.join(workspace, record.path), 'utf8'), fileText, 'the file is byte-identical');
    assert.equal((await validateWorkspace({ workspace })).ok, true, 'scripts/validate.mjs passes');
    const route = await fetch(`${app.address}/api/maps/${map.id}/adr-file`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(route.status, 404, 'no route writes into the project any more (#360)');
    await assert.rejects(store.action(map.id, { type: 'adr-save', proposalId: 'proposal-old00002', itemId: 'item-old00002', path: 'docs/adr/0002-x.md', sha256: 'x', expectedRevision: after.revision }));
    assert.deepEqual((await readdir(path.join(workspace, 'docs', 'adr'))), ['0001-store-notes.md']);
  } finally { await app.close(); }
});

test('the handoff dialog offers the decision record as a format and lists earlier ones read-only, escaped', () => {
  const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const map = { id: 'map-1', revision: 3, rootId: 'root', nodes: [{ id: 'root', parentId: null, title: 'Root', status: 'explored', summary: 'S', questions: [{ id: 'q-1', text: 'Who?', answer: 'Us.' }] }], jobs: [],
    proposals: [{ id: 'proposal-1', type: 'adr-draft', included: [], items: [{ id: 'item-1', title: 'Sync <daily>', refs: [], text: '# Sync <daily>\n', review: 'accepted', file: { path: 'docs/adr/0002-sync.md', sha256: 'c'.repeat(64), savedAt: '2026-11-02T00:00:00.000Z' } },
      { id: 'item-2', title: 'Unreviewed', refs: [], text: 'Draft.', review: 'unreviewed' }] }], adrs: [{ ...record, title: 'Store <notes>' }] };
  const html = handoffDialogHtml({ map, esc, listening: false, live: true });
  assert.match(html, /<option value="adr">Architecture decision record<\/option>/);
  assert.match(html, /<h3 class="section-label">Earlier decision records<\/h3>/);
  assert.match(html, /<strong>Sync &lt;daily&gt;<\/strong> <span class="form-note">saved to docs\/adr\/0002-sync\.md<\/span>/); assert.match(html, /<pre class="adr-file" tabindex="0"># Sync &lt;daily&gt;\n<\/pre>/);
  assert.match(html, /<strong>Unreviewed<\/strong> <span class="form-note">not reviewed<\/span>/); assert.match(html, /<strong>0001 Store &lt;notes&gt;<\/strong> <span class="form-note">accepted, docs\/adr\/0001-store-notes\.md<\/span>/);
  assert.doesNotMatch(html, /data-handoff-(accept|copy|download)="item-[12]"/, 'nothing to accept, copy or save');
  assert.doesNotMatch(handoffDialogHtml({ map: { ...map, proposals: [], adrs: undefined }, esc, listening: false, live: true }), /Earlier decision records/);
});

test('malformed settings or records from the removed process are reported, but the map still opens', () => {
  const base = { schemaVersion: 1, id: 'map-1', title: 'T', revision: 1, updatedAt: 'x', rootId: 'node-root0000', nodes: [{ id: 'node-root0000', title: 'T', kind: 'idea', status: 'explored', reviewState: 'unreviewed', summary: 's', questions: [], sources: [] }], edges: [], jobs: [], history: [] };
  const { errors } = validateMap({ ...base, adr: 'docs/adr', adrs: [{ ...record, status: 'retired' }] });
  assert.deepEqual(errors.map(error => [error.code, error.at, !!error.unreadable]), [['invalid-adr', 'adr', false], ['invalid-adr', 'adrs', false]]);
});
