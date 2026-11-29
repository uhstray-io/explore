// @ts-check
// The example map (PRODUCT-24): illustrative content the app shows read-only in browser memory. It is never sent to
// the server or written under ideas/, so looking around leaves nothing in the repository. It shows each moment of the
// core loop once: a question waiting for an answer, a suggested idea, a finding waiting to be accepted with its
// source, and a finding flagged for another look.
import { readPreference, writePreference } from './preferences.js';
import { escapeHtml as esc } from './html.js';

const at = '2026-01-05T09:00:00.000Z';
const ids = { root: 'node-e0000001', question: 'node-e0000002', suggested: 'node-e0000003', finding: 'node-e0000004', flagged: 'node-e0000005' };
export const exampleIds = ids;
const idea = (id, kind, parentId, title, summary, body, extra = {}) => ({ id, title, prompt: body, body, summary, kind, parentId, status: 'explored',
  reviewState: 'unreviewed', contentRevision: 1, questions: [], sources: [], stale: false, createdAt: at, ...extra });

export function exampleMap() {
  const nodes = [
    idea(ids.root, 'idea', null, 'An app that works offline', 'A shared field notebook, wherever the work takes you.',
      'Explore a shared field notebook that works without a connection, then synchronizes when the team is back online.', { reviewState: 'accepted' }),
    idea(ids.question, 'question', ids.root, 'When edits disagree', 'Two teammates may change the same note offline.',
      'What should happen when two teammates change the same note offline?', { status: 'awaiting-answer',
        questions: [{ id: 'q-e0000001', text: 'Should conflicting edits be merged automatically, or should a person choose which version to keep?', answer: null }] }),
    { ...idea(ids.suggested, 'research', ids.root, 'What lives on the device?', 'Storage, attachments, and a device that runs out of space.',
      'Explore storage, attachments, and what happens when a device runs out of space.'), status: 'suggested' },
    idea(ids.finding, 'decision', ids.root, 'The first useful version', 'Start with text capture that syncs later.',
      'Illustrative finding: a notebook that lets one person capture text offline and sync it later is the smallest version worth testing. Photos and shared editing can wait.',
      { sources: [{ title: 'Offline first (illustrative source)', url: 'https://example.com/offline-first', note: 'Why capture comes before sync' }] }),
    idea(ids.flagged, 'risk', ids.root, 'A lost device', 'What a lost device exposes, and whether access can be revoked.',
      'Illustrative finding: notes stay on the device until they sync, so a lost device exposes them. An earlier premise changed, so this needs another look.',
      { stale: true, reviewCauses: [{ at, kind: 'revised', sourceId: ids.root }] }),
  ];
  const edges = nodes.slice(1).map(node => ({ from: node.parentId, to: node.id, type: 'contains', createdAt: at }));
  return { schemaVersion: 1, id: 'map-e0000001', title: 'An app that works offline', rootId: ids.root, revision: 1, demo: true,
    createdAt: at, updatedAt: at, nodes, edges, jobs: [], history: [], view: { positions: {} },
    growth: { version: 1, batches: [{ sequence: 1, at, nodeIds: nodes.map(node => node.id), edges: edges.map(({ from, to, type }) => ({ from, to, type })) }] } };
}

// The map as the browser shows a saved one (the Store's view adds whether each idea is complete and has findings).
export const exampleView = () => { const map = exampleMap(); for (const node of map.nodes) Object.assign(node, { completed: false, hasFindings: node.status === 'explored' }); return map; };

// Three pointers through the core loop, in order, each on the idea it describes. How many have been dismissed is
// remembered in this browser only (per-browser view state), so they show on the first look only.
export const examplePointers = [
  { nodeId: ids.question, text: 'Your agent asked this. Answering it continues the branch.' },
  { nodeId: ids.suggested, text: 'Gray ideas are suggestions; nothing runs until you choose Explore this branch.' },
  { nodeId: ids.finding, text: 'Findings stay provisional until you accept them.' },
];
const seenKey = 'explore-example-pointers';
export function pointersSeen() {
  const seen = Number(readPreference(seenKey, '0'));
  return Number.isInteger(seen) ? Math.max(0, Math.min(seen, examplePointers.length)) : 0;
}
// The banner above the canvas: it says nothing is saved, offers Start your own, and shows the next pointer.
export function exampleBarHtml(seen) {
  const pointer = examplePointers[seen];
  return `<p><strong>Example — nothing here is saved.</strong>${pointer ? ` <span class="example-pointer">${esc(pointer.text)}</span>` : ''}</p>`
    + `${pointer ? '<button type="button" class="secondary" data-example-pointer>Got it</button>' : ''}<button type="button" class="primary" data-example-start>Start your own</button>`;
}
// The banner's controller. `select(id)` chooses an idea; `startOwn()` leaves the example for New map.
export function exampleBar({ bar, select, startOwn }) {
  const show = () => {
    const seen = pointersSeen(); bar.innerHTML = exampleBarHtml(seen); bar.hidden = false;
    if (examplePointers[seen]) select(examplePointers[seen].nodeId);
  };
  return {
    show, hide() { bar.hidden = true; bar.innerHTML = ''; },
    clicks: {
      'data-example-pointer': () => { writePreference(seenKey, String(pointersSeen() + 1)); show(); bar.querySelector('button')?.focus(); },
      'data-example-start': () => startOwn(),
    },
  };
}
