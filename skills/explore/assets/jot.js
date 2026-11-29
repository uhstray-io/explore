// @ts-nocheck
import { escapeHtml as esc } from './html.js';
import { clip } from './text.js';
// Jot a direction (#371): a field in the canvas heading, also in the command palette, that adds an inactive direction
// at once, under the selected idea or else the starting idea. Change opens Find an idea, and choosing an idea there
// moves it. An old map's open thoughts, from the inbox it replaced (K8), are listed with Add as direction. Nothing
// needs an agent. Shared by the Store and the app.
export const titleMax = 100;

// An idea's notes, the user's own words placed from the old inbox; anything unreadable is skipped.
export const notesOf = node => (Array.isArray(node?.notes) ? node.notes.filter(note => typeof note?.text === 'string') : []);
// Whether a placed thought is still where it went: its direction, or its note on an idea. Restoring or restarting a
// branch can remove either, and the thought is then open again, never in neither place.
function stillPlaced(map, thought) {
  const target = (map.nodes ?? []).find(node => node.id === thought.placement?.nodeId);
  return thought.placement?.action === 'note' ? notesOf(target).some(note => note.fromThought === thought.id) : !!target;
}
// The open thoughts, oldest first; anything unreadable in a pulled map is skipped (the validator reports it).
export const openThoughts = map => (Array.isArray(map.inbox) ? map.inbox.filter(thought => thought && typeof thought.text === 'string'
  && (thought.state === 'open' || (thought.state === 'placed' && !stillPlaced(map, thought)))) : []);
// A thought's title as a direction: its first line with text, spaces collapsed, shortened to fit.
export function thoughtTitle(text) {
  const line = String(text).split('\n').map(part => part.replace(/\s+/g, ' ').trim()).find(Boolean) ?? 'An earlier thought';
  return clip(line, titleMax);
}
// Where a jotted direction goes: the selected idea, or else the starting idea.
export const jotParent = (map, selected) => map.nodes.find(node => node.id === selected) ?? map.nodes.find(node => node.id === map.rootId) ?? null;
// What a jotted direction sends to `suggest`: the words as its title and its body.
export function jotPayload(value) {
  const title = String(value ?? '').replace(/\s+/g, ' ').trim();
  return title ? { title, body: title } : null;
}

// The inspector: an idea's notes, the user's own words placed from the old inbox.
export function notesHtml(node) {
  const notes = notesOf(node);
  return notes.length ? `<h3 class="section-label">Your notes</h3><ul class="idea-notes">${notes.map(note => `<li>${esc(note.text)}</li>`).join('')}</ul>` : '';
}

// The line under the field, and an old map's open thoughts, each added under the same idea.
export function jotUnderHtml(parent) {
  return parent ? `Under: <strong>${esc(parent.title)}</strong> <button type="button" class="text-button" data-jot-change="">Change</button>` : '';
}
export function earlierThoughtsHtml(map, { live } = {}) {
  const thoughts = openThoughts(map); if (!thoughts.length) return '';
  const row = thought => `<li><p class="thought-text" id="thought-text-${esc(thought.id)}">${esc(thought.text)}</p>${live ? `<button type="button" class="text-button" data-add-thought="${esc(thought.id)}" aria-describedby="thought-text-${esc(thought.id)}">Add as direction</button>` : ''}</li>`;
  return `<details class="earlier-thoughts"><summary>Earlier thoughts (${thoughts.length})</summary><p class="form-note">Jotted in the inbox this map used to have. Each can be added once as a direction under the same idea.</p><ul>${thoughts.map(row).join('')}</ul></details>`;
}

// The field's behaviour. `act(nodeId, type, input)` is the app's action call; `map()` the map shown, `selected()` the
// chosen idea, `live()` false while history or a saved version is shown, which makes it read-only.
export function jotField({ $, act, toast, map, selected, live }) {
  const form = $('#jot-form'), text = $('#jot-text'), under = $('#jot-under'), earlier = $('#jot-thoughts');
  let open = false;
  const parent = () => { const shown = map(); return shown ? jotParent(shown, selected()) : null; };
  function render() {
    const shown = map(); if (!shown) return;
    for (const control of form.querySelectorAll('input, button[type="submit"]')) control.disabled = !live();
    under.innerHTML = jotUnderHtml(parent());
    open = earlier.querySelector('details')?.open ?? open;
    const html = earlierThoughtsHtml(shown, { live: live() });
    earlier.innerHTML = html; earlier.hidden = !html;
    const details = earlier.querySelector('details'); if (details) details.open = open;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const payload = jotPayload(text.value), target = parent();
    if (!payload || !target || !live()) return;
    if (await act(target.id, 'suggest', payload)) { text.value = ''; toast(`Added under “${target.title}”. It stays inactive until you choose to explore it.`); text.focus(); }
  });
  form.addEventListener('click', async event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.jotChange !== undefined) { $('#find-node').focus(); return; }
    const target = parent();
    if (button.dataset.addThought && target && await act(target.id, 'add-thought', { thoughtId: button.dataset.addThought })) { toast(`Added under “${target.title}”.`); text.focus(); }
  });
  return { render };
}
