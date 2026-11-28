import test from 'node:test';
import assert from 'node:assert/strict';
import { adrDialogHtml, advisoryKey, adrPathNote } from '../skills/explore/assets/adr-view.js';
import { adrDialog } from '../skills/explore/assets/adr-dialog.js';
import { renderAdr, ADR_DRAFT } from '../skills/explore/assets/adr.js';
import { ADR_QUESTIONS, ADR_UPDATE } from '../skills/explore/assets/adr-process.js';

// The decision record dialog's F6 parts: its markup, and its wiring in a small fake page. Every map is a fixture.
const esc = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
const record = (extra = {}) => ({ id: 'adr-1', number: 1, title: 'Sync <daily>', path: 'docs/adr/0001-sync-daily.md', sha256: 'h', status: 'proposed', statusHistory: [{ status: 'proposed', at: '2026-11-01T10:00:00Z' }],
  sources: [{ nodeId: 'root', questionId: 'q-1', contentRevision: 1, fingerprint: 'f' }, { nodeId: 'root', contentRevision: 1 }], proposalId: 'proposal-0', ...extra });
const baseMap = () => ({ id: 'map-1', revision: 3, rootId: 'root', nodes: [{ id: 'root', parentId: null, title: 'Root', status: 'explored', reviewState: 'accepted', summary: 'S', questions: [{ id: 'q-1', text: 'How often?', answer: 'Daily.', answerState: 'decided' }] }], jobs: [], proposals: [], adrs: [record()] });
// An accepted draft, unsaved, drafted from the root's answer and its findings.
function withDraft(map, { decision = 'Sync each evening.', refs = [{ nodeId: 'root', questionId: 'q-1' }], ...item } = {}) {
  const text = renderAdr(map, { title: 'Sync <nightly>', context: 'Teams work offline.', decision, consequences: 'Conflicts.', refs });
  map.proposals.push({ id: 'proposal-1', type: ADR_DRAFT, included: [{ nodeId: 'root', questionId: 'q-1', contentRevision: 1, answer: 'f' }, { nodeId: 'root', contentRevision: 1 }], items: [{ id: 'item-1', title: 'Sync <nightly>', refs, text, review: 'accepted', ...item }] });
  return map;
}

test('each recorded ADR shows its status, file and sources; Sources changed offers an update only when nothing is under way', () => {
  let map = baseMap(), html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /<strong>0001 Sync &lt;daily&gt;<\/strong> · <span class="adr-status">Proposed<\/span><\/p><p class="form-note"><code>docs\/adr\/0001-sync-daily\.md<\/code>/);
  assert.match(html, /data-adr-status="accepted" data-adr-record="adr-1">Accept<\/button><button type="button" class="text-button" data-adr-status="deprecated" data-adr-record="adr-1">Deprecate/);
  assert.match(html, /<summary>Sources \(2\)<\/summary><ul><li>How often\? <button type="button" class="text-button" data-adr-goto="root">Show<\/button><\/li><li>Root \(findings\)/);
  assert.doesNotMatch(html, /Sources changed|data-adr-propose/, 'nothing changed');
  map.adrChanges = { 'adr-1': [{ nodeId: 'root', questionId: 'q-1' }] };
  html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Sources changed: a record this rests on has changed since it was saved\. Nothing is asked of your agent until you propose an update\./);
  assert.match(html, /How often\? <span class="warning">\(changed\)<\/span>/); assert.match(html, /data-adr-propose="adr-1">Propose an update/);
  map.jobs.push({ id: 'job-9', type: ADR_UPDATE, status: 'queued' });
  assert.doesNotMatch(adrDialogHtml({ map, esc, listening: false }), /data-adr-propose/, 'one update at a time');
  map = baseMap(); map.adrs = [record({ status: 'superseded', supersededBy: 'adr-2' }), record({ id: 'adr-2', number: 2, path: 'docs/adr/0002-sync.md', status: 'accepted', supersedes: 'adr-1' }), record({ id: 'adr-3', number: 3, path: 'docs/adr/0003-x.md', status: 'deprecated' })];
  html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Superseded<\/span> · superseded by 0002/); assert.match(html, /Accepted<\/span> · supersedes 0001/);
  assert.match(html, /data-adr-successor="adr-2">Draft a successor/); assert.doesNotMatch(html, /data-adr-record="adr-(1|3)"|data-adr-successor="adr-(1|3)"/, 'a superseded or deprecated record stays as it is');
  const history = adrDialogHtml({ map: { ...baseMap(), adrChanges: { 'adr-1': [{ nodeId: 'root' }] } }, esc, listening: false, live: false });
  assert.match(history, /0001 Sync/); assert.doesNotMatch(history, /data-adr-(status|propose|successor|settings)/, 'history is read-only');
});

test('a status change shows every file it changes before and after; an edited file shows both with nothing to confirm', () => {
  const map = baseMap(), one = (path, before, after, edited = false) => ({ path, before, after, edited });
  let html = adrDialogHtml({ map, esc, listening: false, rewrite: { kind: 'status', adrId: 'adr-1', status: 'accepted', files: [one('docs/adr/0001-sync-daily.md', 'Status: Proposed <x>', 'Status: Accepted <x>')], sha256: 's' } });
  assert.match(html, /aria-label="docs\/adr\/0001-sync-daily\.md now">Status: Proposed &lt;x&gt;<\/pre>[\s\S]*aria-label="docs\/adr\/0001-sync-daily\.md after">Status: Accepted &lt;x&gt;<\/pre>/);
  assert.match(html, /Only the Status line and the status history change\.[\s\S]*data-adr-rewrite-confirm>Accept<\/button>/); assert.doesNotMatch(html, /data-adr-record="adr-1">Accept/, 'the record\'s own buttons wait');
  map.adrs.push(record({ id: 'adr-2', number: 2, path: 'docs/adr/0002-sync.md', supersedes: 'adr-1' }));
  html = adrDialogHtml({ map, esc, listening: false, rewrite: { kind: 'status', adrId: 'adr-2', status: 'accepted', files: [one('docs/adr/0002-sync.md', 'b', 'a'), one('docs/adr/0001-sync-daily.md', 'b1', 'a1')], sha256: 's' } });
  assert.match(html, /aria-label="docs\/adr\/0001-sync-daily\.md now">b1<\/pre>[\s\S]*>a1<\/pre>/, 'the predecessor\'s file too, before and after');
  assert.match(html, /Only the Status line and the status history change, here and in docs\/adr\/0001-sync-daily\.md, which it supersedes\./);
  html = adrDialogHtml({ map, esc, listening: false, rewrite: { kind: 'status', adrId: 'adr-1', status: 'deprecated', files: [one('docs/adr/0001-sync-daily.md', 'theirs', 'ours', true)], sha256: 's' } });
  assert.match(html, /role="alert">docs\/adr\/0001-sync-daily\.md was edited outside Explore, so Explore will not change it\. Both versions are shown/);
  assert.match(html, />theirs<\/pre>[\s\S]*>ours<\/pre>/); assert.doesNotMatch(html, /data-adr-rewrite-confirm/); assert.match(html, /data-adr-rewrite-cancel>Close/);
});

test('Save stays disabled while a blocker stands or an advisory is unacknowledged, and each links to its idea', () => {
  let map = withDraft(baseMap(), { decision: '' });
  let html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Before you can save:<\/p><ul class="adr-checks"><li>The Decision section is empty\.<\/li>/); assert.match(html, /data-adr-save="item-1" data-proposal="proposal-1" disabled>Save to docs\/adr\//);
  map = withDraft(baseMap()); map.proposals[0].changed = [{ nodeId: 'root', questionId: 'q-1' }];
  html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Your answer to “How often\?” changed since this draft was written\. <button type="button" class="text-button" data-adr-goto="root">Show the idea<\/button>/);
  assert.match(html, /data-adr-save="item-1"[^>]* disabled>/);
  map = withDraft(baseMap(), { refs: [{ nodeId: 'root' }] }); // Only findings: advised, not blocked.
  html = adrDialogHtml({ map, esc, listening: false });
  const key = advisoryKey('item-1', { kind: 'no-answer' });
  assert.match(html, new RegExp(`<input type="checkbox" data-adr-ack="${key.replace(/\|/g, '\\|')}"> The decision cites none of your answers, only findings\\.`));
  assert.match(html, /data-adr-save="item-1"[^>]* disabled>/, 'until it is acknowledged');
  html = adrDialogHtml({ map, esc, listening: false, acknowledged: [key] });
  assert.match(html, /data-adr-ack="[^"]*" checked>/); assert.match(html, /data-adr-save="item-1" data-proposal="proposal-1">Save to docs\/adr\//);
  html = adrDialogHtml({ map, esc, listening: false, acknowledged: [key], save: { itemId: 'item-1', proposalId: 'proposal-1', directory: 'docs/adr', number: '0002', slug: 'sync', free: true, text: 'x', sha256: 'h' } });
  assert.match(html, /data-adr-write="item-1" data-proposal="proposal-1">Save file/);
  html = adrDialogHtml({ map, esc, listening: false, save: { itemId: 'item-1', proposalId: 'proposal-1', directory: 'docs/adr', number: '0002', slug: 'sync', free: true, text: 'x', sha256: 'h' } });
  assert.match(html, /data-adr-write="item-1" data-proposal="proposal-1" disabled>Save file/, 'Save file too');
  assert.equal(adrPathNote({ number: '2', slug: 'sync', directory: 'docs/decisions' }).text, 'Path: docs/decisions/0002-sync.md', 'in the folder the settings name');
});

test('gap questions are asked about an accepted draft, answered on it, and drafted again with the answers', () => {
  let map = withDraft(baseMap());
  assert.match(adrDialogHtml({ map, esc, listening: false }), /data-adr-gaps data-item="item-1" data-proposal="proposal-1">Ask about gaps in the reasoning/);
  map.jobs.push({ id: 'job-g', type: ADR_QUESTIONS, status: 'running' });
  let html = adrDialogHtml({ map, esc, listening: true });
  assert.doesNotMatch(html, /data-adr-gaps/); assert.match(html, /reading the draft for gaps/);
  map = withDraft(baseMap(), { gapQuestions: [{ id: 'gap-1', text: 'Why not <hourly>?' }, { id: 'gap-2', text: 'When to revisit?', answer: 'Next year.' }] });
  html = adrDialogHtml({ map, esc, listening: false, gapAnswers: { 'gap-1': 'Too <costly>.' } });
  assert.match(html, /<p>Why not &lt;hourly&gt;\?<\/p><label for="adr-gap-gap-1" class="visually-hidden">Your answer<\/label><textarea id="adr-gap-gap-1"[^>]*data-adr-gap="gap-1">Too &lt;costly&gt;\.<\/textarea>/, 'what is typed survives a redraw');
  assert.match(html, /data-adr-gap="gap-2">Next year\.<\/textarea>/); assert.match(html, /Your answers stay with this draft and change no idea\./);
  assert.match(html, /data-adr-redraft data-item="item-1" data-proposal="proposal-1">Draft again with your answers/);
  assert.match(adrDialogHtml({ map, esc, listening: false, live: false }), /<p>Why not &lt;hourly&gt;\?<\/p><p>Not answered\.<\/p>[\s\S]*<p>Next year\.<\/p>/);
});

test('an update is reviewed, then applied in place to a Proposed record or saved as a successor to an Accepted one', () => {
  const map = baseMap();
  map.proposals.push({ id: 'proposal-u', type: ADR_UPDATE, items: [{ id: 'item-u', title: 'Sync <daily>', adrId: 'adr-1', refs: [{ nodeId: 'root', questionId: 'q-1' }], text: '# Sync hourly\n\n## Context\n\nC\n\n## Decision\n\nD\n\n## Consequences\n\nE\n', review: 'unreviewed' }] });
  let html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Proposed update to 0001 Sync &lt;daily&gt;/); assert.match(html, /data-adr-accept="item-u" data-proposal="proposal-u">Accept/);
  assert.doesNotMatch(html, /Draft a new record/, 'one review at a time');
  map.adrs[0].status = 'accepted';
  assert.match(adrDialogHtml({ map, esc, listening: false }), /This record is Accepted, so its reasoning is never rewritten: an accepted update is saved as a new record that supersedes it\./);
  map.proposals[0].items[0].review = 'accepted';
  assert.match(adrDialogHtml({ map, esc, listening: false }), /Update to 0001 Sync &lt;daily&gt;[\s\S]*data-adr-save="item-u" data-proposal="proposal-u">Save as a successor/);
  map.adrs[0].status = 'proposed';
  map.adr = { version: 1, directory: 'docs/adr', template: { path: 'docs/templates/adr.md', sha256: 'a'.repeat(64), headings: [{ heading: 'Context and Problem Statement', field: 'context' }, { heading: 'Decision Outcome', field: 'decision' }] } };
  assert.match(adrDialogHtml({ map, esc, listening: false }), /data-adr-save="item-u" data-proposal="proposal-u">Preview the update/, 'ready by its own headings');
  delete map.adr;
  map.proposals[0].changed = [{ nodeId: 'root', questionId: 'q-1' }];
  assert.match(adrDialogHtml({ map, esc, listening: false }), /Before you can apply it:[\s\S]*data-adr-save="item-u" data-proposal="proposal-u" disabled>Preview the update/, 'blocked in place too');
  delete map.proposals[0].changed;
  map.adrs[0].updates = ['item-u'];
  assert.doesNotMatch(adrDialogHtml({ map, esc, listening: false }), /data-adr-save="item-u"/, 'applied: no longer pending');
  map.proposals[0].createdAt = '2026-11-02T00:00:00.000Z';
  map.proposals.push({ id: 'proposal-v', type: ADR_UPDATE, createdAt: '2026-11-03T00:00:00.000Z', items: [{ id: 'item-v', title: 'Sync <later>', adrId: 'adr-1', refs: [], text: '# Later', review: 'accepted' }] });
  map.adrs[0].updates = ['item-v'];
  assert.doesNotMatch(adrDialogHtml({ map, esc, listening: false }), /data-adr-save="item-u"/, 'older than an update used since: retired');
  map.proposals.at(-1).items[0].adrId = 'adr-2'; delete map.adrs[0].updates;
  map.adrs.push(record({ id: 'adr-2', number: 2, path: 'docs/adr/0002-other.md', proposalId: 'proposal-x', updates: ['item-v'] }));
  assert.match(adrDialogHtml({ map, esc, listening: false }), /data-adr-save="item-u"/, 'a newer update to another record leaves it');
  map.adrs.pop(); map.proposals.pop(); delete map.proposals[0].createdAt; delete map.adrs[0].updates;
  map.adrs[0].status = 'deprecated';
  assert.match(adrDialogHtml({ map, esc, listening: false }), /The record is deprecated now, so this update is not applied\./);
  map.adrs[0].status = 'proposed';
  const rewrite = { kind: 'update', itemId: 'item-u', proposalId: 'proposal-u', files: [{ path: 'docs/adr/0001-sync-daily.md', before: '# Sync <daily>', after: '# Sync hourly', edited: false }], sha256: 'h' };
  html = adrDialogHtml({ map, esc, listening: false, rewrite });
  assert.match(html, /The update replaces <code>docs\/adr\/0001-sync-daily\.md<\/code>[\s\S]*now"># Sync &lt;daily&gt;<\/pre>[\s\S]*after"># Sync hourly<\/pre>[\s\S]*data-adr-rewrite-confirm>Apply update/);
  html = adrDialogHtml({ map, esc, listening: false, rewrite: { ...rewrite, files: [{ ...rewrite.files[0], edited: true }] } });
  assert.match(html, /role="alert">docs\/adr\/0001-sync-daily\.md was edited outside Explore/); assert.doesNotMatch(html, /data-adr-rewrite-confirm/);
});

test('a successor is drafted from the same records, and the folder and template show and change in place', () => {
  const map = baseMap(); map.adrs[0].status = 'accepted';
  let html = adrDialogHtml({ map, esc, listening: false, supersedes: 'adr-1', chosen: [{ nodeId: 'root', questionId: 'q-1' }] });
  assert.match(html, /Draft a successor to 0001<\/h3>/); assert.match(html, /This draft will supersede 0001 Sync &lt;daily&gt; once you accept it as a record\. <button type="button" class="text-button" data-adr-successor-cancel>/);
  assert.match(html, /data-adr-node="root" data-adr-question="q-1" checked>/, 'its records are chosen already');
  assert.match(html, /Records are saved to <code>docs\/adr\/<\/code>, in Explore's own sections\.<\/p><button type="button" class="text-button" data-adr-settings>/);
  map.adr = { version: 1, directory: 'docs/decisions', template: { path: 'docs/templates/adr.md', sha256: 't', headings: [{ heading: 'Context <and> problem', field: 'context' }, { heading: 'Decision', field: 'decision' }] } };
  assert.match(adrDialogHtml({ map, esc, listening: false }), /Records are saved to <code>docs\/decisions\/<\/code>, in the sections of <code>docs\/templates\/adr\.md<\/code>: Context &lt;and&gt; problem, Decision\./);
  html = adrDialogHtml({ map, esc, listening: false, settings: { directory: 'docs/x', templatePath: '', error: 'Name a <folder>.' } });
  assert.match(html, /<input id="adr-directory" maxlength="120" value="docs\/x">[\s\S]*<input id="adr-template"[^>]*value="">[\s\S]*role="alert" id="adr-settings-error" tabindex="-1">Name a &lt;folder&gt;\./);
  assert.doesNotMatch(adrDialogHtml({ map, esc, listening: false, live: false }), /data-adr-settings/);
});

// A dialog in a fake page: elements by id, a body whose controls are found by selector, and events fired by hand.
function fakeDialog({ map, act, api }) {
  const elements = new Map(), focused = [], toasts = [], selected = [];
  const element = id => {
    if (!elements.has(id)) {
      const handlers = {}, found = new Map();
      elements.set(id, { id, innerHTML: '', open: false, addEventListener(type, fn) { (handlers[type] ??= []).push(fn); }, fire(type, event = {}) { return Promise.all((handlers[type] || []).map(fn => fn(event))); },
        showModal() { this.open = true; }, close() { this.open = false; }, focus() { focused.push(`#${id}`); }, contains: () => false,
        querySelector(selector) {
          const has = (tag, part) => (part.includes('=') ? tag.includes(part) : new RegExp(`\\s${part}[\\s=>]`).test(tag));
          const present = selector.startsWith('#') ? this.innerHTML.includes(`id="${selector.slice(1).split(' ')[0]}"`)
            : (this.innerHTML.match(/<[^>]+>/g) ?? []).some(tag => selector.match(/\[[^\]]+\]/g).every(part => has(tag, part.slice(1, -1))));
          if (!present) return null;
          if (!found.has(selector)) found.set(selector, { disabled: false, value: '', textContent: '', focus() { focused.push(selector); } });
          return found.get(selector);
        } });
    }
    return elements.get(id);
  };
  globalThis.document = { querySelector: selector => element(selector.replace(/^#/, '')), activeElement: null };
  const dialog = adrDialog({ map, act, api, esc, toast: message => toasts.push(message), live: () => true, listening: () => false, select: nodeId => selected.push(nodeId) });
  const body = element('adr-body');
  const click = dataset => body.fire('click', { target: { closest: () => ({ dataset, disabled: false }) } });
  return { element, body, dialog, click, focused, toasts, selected };
}

test('the dialog previews a status change, confirms it on the ADR route, and shows the file again when it is refused', async () => {
  const map = baseMap(), calls = [], routes = [];
  let refuse = false, edited = false;
  const act = async (nodeId, type, input, options = {}) => { calls.push([type, input, options.route ?? 'action']); if (refuse) { options.onError?.('docs/adr/0001-sync-daily.md was edited outside Explore; nothing was written.'); return false; } return true; };
  const api = async route => { routes.push(route); return { rewrite: true, files: [{ path: 'docs/adr/0001-sync-daily.md', before: 'Status: Proposed', after: 'Status: Accepted', edited }], sha256: 'after' }; };
  const io = fakeDialog({ map: () => map, act, api });
  try {
    await io.element('adr-open').fire('click');
    await io.click({ adrStatus: 'accepted', adrRecord: 'adr-1' });
    assert.equal(routes.at(-1), '/maps/map-1/adr-status?adr=adr-1&status=accepted');
    assert.match(io.body.innerHTML, /after">Status: Accepted<\/pre>/); assert.equal(io.focused.at(-1), '[data-adr-rewrite-confirm]');
    await io.click({ adrRewriteConfirm: '' });
    assert.deepEqual(calls.at(-1), ['adr-status', { adrId: 'adr-1', status: 'accepted', sha256: 'after' }, 'adr-status']); assert.equal(io.toasts.at(-1), 'Accepted.');
    assert.doesNotMatch(io.body.innerHTML, /adr-rewrite/);
    await io.click({ adrStatus: 'deprecated', adrRecord: 'adr-1' });
    refuse = true; edited = true;
    await io.click({ adrRewriteConfirm: '' });
    assert.match(io.toasts.at(-1), /edited outside Explore/); assert.equal(routes.length, 3, 'the file is read again');
    assert.match(io.body.innerHTML, /role="alert">docs\/adr\/0001-sync-daily\.md was edited outside Explore/); assert.doesNotMatch(io.body.innerHTML, /data-adr-rewrite-confirm/);
    await io.click({ adrRewriteCancel: '' });
    assert.doesNotMatch(io.body.innerHTML, /adr-rewrite/);
  } finally { delete globalThis.document; }
});

test('the dialog proposes an update, drafts a successor from the same records, and shows an idea', async () => {
  const map = baseMap(); map.adrs[0].status = 'accepted'; map.adrChanges = { 'adr-1': [{ nodeId: 'root' }] };
  const calls = [], routes = [];
  const act = async (nodeId, type, input) => { calls.push([type, input]); return true; };
  const api = async route => { routes.push(route); return { records: [{ questionId: 'q-1' }, {}], mapRevision: map.revision }; };
  const io = fakeDialog({ map: () => map, act, api });
  try {
    await io.element('adr-open').fire('click');
    await io.click({ adrPropose: 'adr-1' });
    assert.deepEqual(calls.at(-1), ['request-map-job', { jobType: ADR_UPDATE, adrId: 'adr-1' }]); assert.match(io.toasts.at(-1), /Connect your agent to propose an update/);
    await io.click({ adrSuccessor: 'adr-1' });
    assert.match(io.body.innerHTML, /Draft a successor to 0001/); assert.match(io.body.innerHTML, /data-adr-question="q-1" checked>/);
    await io.click({ adrPreview: '' });
    assert.equal(routes.at(-1), `/maps/map-1/job-preview?type=adr-draft&selection=${encodeURIComponent(JSON.stringify([{ nodeId: 'root', questionId: 'q-1' }, { nodeId: 'root' }]))}`);
    await io.click({ adrSend: '' });
    assert.deepEqual(calls.at(-1), ['request-map-job', { jobType: ADR_DRAFT, selection: [{ nodeId: 'root', questionId: 'q-1' }, { nodeId: 'root' }], supersedes: 'adr-1' }]);
    assert.doesNotMatch(io.body.innerHTML, /Draft a successor to/, 'the next draft is unrelated again');
    await io.click({ adrSuccessor: 'adr-1' }); await io.click({ adrSuccessorCancel: '' });
    assert.match(io.body.innerHTML, /Draft a new record/);
    io.element('adr-dialog').open = true;
    await io.click({ adrGoto: 'root' });
    assert.deepEqual(io.selected, ['root']); assert.equal(io.element('adr-dialog').open, false, 'the dialog closes onto the idea');
  } finally { delete globalThis.document; }
});

test('the dialog asks about gaps, keeps an answer on the draft, drafts again with it, and needs advisories acknowledged', async () => {
  const map = withDraft(baseMap(), { refs: [{ nodeId: 'root' }], gapQuestions: [{ id: 'gap-1', text: 'Why not hourly?' }] }), calls = [];
  const act = async (nodeId, type, input) => { calls.push([type, input]); return true; };
  const io = fakeDialog({ map: () => map, act, api: async () => ({}) });
  try {
    await io.element('adr-open').fire('click');
    assert.match(io.body.innerHTML, /data-adr-save="item-1"[^>]* disabled>/);
    const key = advisoryKey('item-1', { kind: 'no-answer' }), gaps = advisoryKey('item-1', { kind: 'gap-questions' });
    await io.body.fire('change', { target: { dataset: { adrAck: key }, checked: true, closest: () => null } });
    assert.match(io.body.innerHTML, /data-adr-save="item-1"[^>]* disabled>/, 'one of two');
    await io.body.fire('change', { target: { dataset: { adrAck: gaps }, checked: true, closest: () => null } });
    assert.match(io.body.innerHTML, /data-adr-save="item-1" data-proposal="proposal-1">Save to/, 'both acknowledged');
    await io.body.fire('change', { target: { dataset: { adrAck: key }, checked: false, closest: () => null } });
    assert.match(io.body.innerHTML, /data-adr-save="item-1"[^>]* disabled>/, 'and taken back');
    await io.body.fire('input', { target: { id: 'adr-gap-gap-1', dataset: { adrGap: 'gap-1' }, value: 'Too costly.' } });
    await io.click({ adrGapSave: 'gap-1', item: 'item-1', proposal: 'proposal-1' });
    assert.deepEqual(calls.at(-1), ['answer-adr-question', { proposalId: 'proposal-1', itemId: 'item-1', questionId: 'gap-1', answer: 'Too costly.' }]);
    map.proposals[0].items[0].gapQuestions[0].answer = 'Too costly.';
    await io.click({ adrRedraft: '', item: 'item-1', proposal: 'proposal-1' });
    assert.deepEqual(calls.at(-1), ['request-map-job', { jobType: ADR_DRAFT, selection: [{ nodeId: 'root', questionId: 'q-1' }, { nodeId: 'root' }], titleHint: 'Sync <nightly>', fromItem: { proposalId: 'proposal-1', itemId: 'item-1' } }]);
    delete map.proposals[0].items[0].gapQuestions;
    await io.click({ adrGaps: '', item: 'item-1', proposal: 'proposal-1' });
    assert.deepEqual(calls.at(-1), ['request-map-job', { jobType: ADR_QUESTIONS, proposalId: 'proposal-1', itemId: 'item-1' }]);
  } finally { delete globalThis.document; }
});

test('the dialog changes the folder and template, shows a refusal where it was typed, and applies an update in place', async () => {
  const map = baseMap(), calls = [];
  map.proposals.push({ id: 'proposal-u', type: ADR_UPDATE, items: [{ id: 'item-u', title: 'Sync <daily>', adrId: 'adr-1', text: '# Sync hourly', review: 'accepted' }] });
  let refusal = 'Decision records live outside Explore\'s own folders and Git\'s.';
  const act = async (nodeId, type, input, options = {}) => { calls.push([type, input, options.route ?? 'action']); if (type === 'set-adr-settings' && refusal) { options.onError(refusal); return false; } return true; };
  const api = async () => ({ rewrite: true, files: [{ path: 'docs/adr/0001-sync-daily.md', before: '# Sync daily', after: '# Sync hourly', edited: false }], sha256: 'u' });
  const io = fakeDialog({ map: () => map, act, api });
  try {
    await io.element('adr-open').fire('click');
    await io.click({ adrSettings: '' });
    assert.match(io.body.innerHTML, /<input id="adr-directory" maxlength="120" value="docs\/adr">/); assert.equal(io.focused.at(-1), '#adr-directory');
    await io.body.fire('input', { target: { id: 'adr-directory', dataset: {}, value: ' .explore/adr ' } });
    await io.click({ adrSettingsSave: '' });
    assert.deepEqual(calls.at(-1), ['set-adr-settings', { directory: '.explore/adr' }, 'action']);
    assert.match(io.body.innerHTML, /role="alert" id="adr-settings-error" tabindex="-1">Decision records live outside/); assert.equal(io.focused.at(-1), '#adr-settings-error');
    refusal = '';
    await io.body.fire('input', { target: { id: 'adr-directory', dataset: {}, value: 'docs/decisions' } });
    await io.body.fire('input', { target: { id: 'adr-template', dataset: {}, value: 'docs/templates/adr.md' } });
    await io.click({ adrSettingsSave: '' });
    assert.deepEqual(calls.at(-1), ['set-adr-settings', { directory: 'docs/decisions', templatePath: 'docs/templates/adr.md' }, 'action']);
    assert.doesNotMatch(io.body.innerHTML, /id="adr-directory"/); assert.match(io.toasts.at(-1), /New drafts use this folder and template/);
    await io.click({ adrSave: 'item-u', proposal: 'proposal-u' });
    assert.match(io.body.innerHTML, /data-adr-rewrite-confirm>Apply update/); assert.equal(io.focused.at(-1), '[data-adr-rewrite-confirm]');
    await io.click({ adrRewriteConfirm: '' });
    assert.deepEqual(calls.at(-1), ['adr-apply-update', { proposalId: 'proposal-u', itemId: 'item-u', sha256: 'u' }, 'adr-update']); assert.equal(io.toasts.at(-1), 'Updated docs/adr/0001-sync-daily.md.');
  } finally { delete globalThis.document; }
});

test('Copy of an update gives the file as it would be saved, without any status history it carried', async () => {
  const map = baseMap();
  map.adrs[0].status = 'accepted';
  map.proposals.push({ id: 'proposal-u', type: ADR_UPDATE, items: [{ id: 'item-u', title: 'Sync hourly', adrId: 'adr-1', refs: [{ nodeId: 'root', questionId: 'q-1' }], text: '# Sync hourly\n\nStatus: Proposed\n\n## Context\n\nC\n\n## Decision\n\nD\n\n## Consequences\n\nE\n\n## Status history\n\n- 2026-11-01: Proposed\n- 2026-11-02: Accepted\n', review: 'accepted' }] });
  const copied = [], io = fakeDialog({ map: () => map, act: async () => true, api: async () => ({}) });
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async text => copied.push(text) } }, configurable: true });
  try {
    await io.element('adr-open').fire('click');
    await io.click({ adrCopy: 'item-u' });
    assert.match(copied[0], /## Consequences\n\nE\n$/); assert.equal(io.toasts.at(-1), 'Copied.');
  } finally { delete globalThis.document; delete globalThis.navigator; }
});

test('a refused Save keeps focus on Save, never on the page', async () => {
  const map = withDraft(baseMap()), toasts = [];
  const act = async (nodeId, type, input, options = {}) => { options.onError?.('The disk is full.'); return false; };
  const io = fakeDialog({ map: () => map, act, api: async () => ({ path: 'docs/adr/0002-sync-nightly.md', free: true, text: '# Sync', sha256: 'abc' }) });
  try {
    await io.element('adr-open').fire('click');
    await io.click({ adrSave: 'item-1', proposal: 'proposal-1' });
    assert.equal(io.focused.at(-1), '#adr-number');
    await io.click({ adrWrite: 'item-1', proposal: 'proposal-1' });
    assert.equal(io.toasts.at(-1), 'The disk is full.'); assert.equal(io.focused.at(-1), '[data-adr-write]');
  } finally { delete globalThis.document; }
});

test('Sources changed on a record no longer revised says nothing about proposing an update', () => {
  const map = baseMap(); map.adrs[0].status = 'deprecated'; map.adrChanges = { 'adr-1': [{ nodeId: 'root', questionId: 'q-1' }] };
  const html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Sources changed: a record this rests on has changed since it was saved\.<\/p>/); assert.doesNotMatch(html, /propose an update/);
  map.adrs[0].status = 'accepted';
  assert.match(adrDialogHtml({ map, esc, listening: false }), /changed since it was saved\. Nothing is asked of your agent until you propose an update\.<\/p>/);
});

test('Draft again waits for an answer to a gap question', () => {
  const map = withDraft(baseMap(), { gapQuestions: [{ id: 'gap-1', text: 'Why?' }] });
  assert.doesNotMatch(adrDialogHtml({ map, esc, listening: false }), /data-adr-redraft/, 'nothing answered yet');
  map.proposals[0].items[0].gapQuestions[0].answer = 'Because.';
  assert.match(adrDialogHtml({ map, esc, listening: false }), /data-adr-redraft/);
});

test('a saved update is no longer pending, history shows checkboxes disabled, and every source label is escaped', () => {
  const map = baseMap();
  map.nodes[0].questions[0].text = 'How <often>?';
  map.proposals.push({ id: 'proposal-u', type: ADR_UPDATE, items: [{ id: 'item-u', title: 'Sync <daily>', adrId: 'adr-1', text: '# T', review: 'accepted' }] });
  map.adrs[0].status = 'accepted'; map.adrChanges = { 'adr-1': [{ nodeId: 'root', questionId: 'q-1' }] };
  let html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Update to 0001[\s\S]*Check these before you save:[\s\S]*data-proposal="proposal-u" disabled>Save as a successor/, 'saved as a successor only once ready');
  assert.doesNotMatch(html, /Before you can save:/, 'an update with no ## headings requires no section');
  assert.doesNotMatch(html, /data-adr-propose/, 'an update already waiting');
  map.proposals[0].changed = [{ nodeId: 'root', questionId: 'q-1' }];
  html = adrDialogHtml({ map, esc, listening: false });
  assert.match(html, /Before you can save:<\/p><ul class="adr-checks"><li>Your answer to “How &lt;often&gt;\?” changed since this draft was written\./);
  assert.match(html, /data-adr-propose="adr-1"/, 'an accepted update gone stale no longer holds the record');
  delete map.proposals[0].changed;
  assert.match(adrDialogHtml({ map: { ...map, proposals: [] }, esc, listening: false }), /data-adr-propose="adr-1"/, 'none waiting: offered');
  map.adrs.push(record({ id: 'adr-2', number: 2, path: 'docs/adr/0002-sync.md', proposalId: 'proposal-u', itemId: 'item-u', supersedes: 'adr-1' }));
  html = adrDialogHtml({ map, esc, listening: false });
  assert.doesNotMatch(html, /Update to 0001/, 'saved as a successor: no longer pending');
  assert.match(html, /<li>How &lt;often&gt;\? <button/, 'escaped');
  // 0002 supersedes 0001 and is still Proposed: no update to 0001 is proposed or saved meanwhile.
  assert.match(html, /Its successor 0002 is still Proposed: propose updates to that one\./); assert.doesNotMatch(html, /data-adr-propose="adr-1"/);
  assert.doesNotMatch(html, /data-adr-successor="adr-1"/, 'nor a second successor drafted');
  assert.match(adrDialogHtml({ map: withDraft(structuredClone(map), { supersedes: 'adr-1' }), esc, listening: false }), /0002 already supersedes 0001 and is still Proposed, so this draft is not saved as its successor\./);
  const deprecated = withDraft(baseMap(), { supersedes: 'adr-1' }); deprecated.adrs[0].status = 'deprecated';
  assert.match(adrDialogHtml({ map: deprecated, esc, listening: false }), /0001 is deprecated now, so this draft is not saved as its successor\./);
  const open = withDraft(baseMap(), { supersedes: 'adr-1' }); open.adrs[0].status = 'accepted';
  assert.match(adrDialogHtml({ map: open, esc, listening: false }), /data-adr-save="item-1" data-proposal="proposal-1">Save to docs\/adr\//, 'an Accepted record with no successor yet: saved');
  map.proposals[0].createdAt = '2026-11-02T00:00:00.000Z';
  map.proposals.push({ id: 'proposal-w', type: ADR_UPDATE, createdAt: '2026-11-03T00:00:00.000Z', items: [{ id: 'item-w', title: 'Sync <again>', adrId: 'adr-1', refs: [{ nodeId: 'root', questionId: 'q-1' }], text: '# Again', review: 'accepted' }] });
  assert.match(adrDialogHtml({ map, esc, listening: false }), /Update to 0001 Sync &lt;again&gt;<\/strong><\/p><p class="form-note">0002 already supersedes it and is still Proposed, so this update is not saved\.<\/p>/);
  map.proposals.pop();
  const drafted = withDraft(baseMap(), { refs: [{ nodeId: 'root' }] });
  assert.match(adrDialogHtml({ map: drafted, esc, listening: false, live: false }), /<input type="checkbox" data-adr-ack="[^"]*" disabled>/);
});
