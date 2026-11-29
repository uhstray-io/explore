import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, resetMapView } from '../skills/explore/assets/app-state.js';

// UICODE-10 (#218): the page's state declares every field once, and leaving a map clears one list of them.
test('the state is sealed: a misspelt field throws instead of quietly becoming a new one', () => {
  const state = createState();
  assert.ok(Object.isSealed(state));
  assert.throws(() => { state.typo = 1; }, TypeError);
  assert.throws(() => { delete state.map; }, TypeError);
  state.selected = 'node-a'; assert.equal(state.selected, 'node-a', 'declared fields still change');
  state.drafts.anything = 'text'; state.positions.a = { x: 1, y: 2 }; assert.equal(state.drafts.anything, 'text', 'nested maps stay open');
  assert.ok(createState().helpSeen instanceof Set);
  const seen = new Set(['help-1']); assert.equal(createState({ helpSeen: seen }).helpSeen, seen);
});

test('two states share nothing', () => {
  const a = createState(), b = createState();
  a.drafts.x = 'mine'; a.maps.push({ id: 'map-a' });
  assert.deepEqual(b.drafts, {}); assert.deepEqual(b.maps, []);
});

test('leaving a map restores every per-map field to its default and leaves the rest alone', () => {
  const perMap = ['branchFocus', 'filter', 'reviewing', 'restartPreview', 'historySource', 'historyStep', 'versionPreview', 'versionChoice'];
  const defaults = createState(), state = createState();
  for (const field of perMap) state[field] = { set: field };
  state.selected = 'node-a'; state.drafts.kept = 'typed'; state.map = { id: 'map-a' };
  resetMapView(state);
  for (const field of perMap) assert.deepEqual(state[field], defaults[field], field);
  assert.equal(state.selected, 'node-a'); assert.equal(state.drafts.kept, 'typed', 'drafts outlive a map change'); assert.deepEqual(state.map, { id: 'map-a' });
});
