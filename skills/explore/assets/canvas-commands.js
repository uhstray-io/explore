// @ts-check
// The canvas's keys and its Reset layout (#164). The keys work outside text fields and dialogs; each also has a control
// on the page (the zoom pill, the ↶ button, the idea's ⋯ menu), which the command palette lists with its key.

// The command a key press asks for, or null: + or = zoom in, - zoom out, 0 fits the map, f focuses the selected idea,
// F2 renames it, and Ctrl+Z or ⌘Z undoes your last change. Not while typing, in a dialog, or with other modifiers.
export function shortcutFor(event, { dialogOpen = false } = {}) {
  const target = event.target, typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) || target?.isContentEditable;
  if (typing || dialogOpen || event.altKey || event.defaultPrevented) return null;
  const command = event.ctrlKey || event.metaKey;
  if (command) return !event.shiftKey && event.key.toLowerCase() === 'z' ? 'undo' : null;
  return Object.hasOwn(keys, event.key) ? keys[event.key] : null;
}
const keys = { '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', 0: 'fit-map', f: 'focus-selected', F: 'focus-selected', F2: 'rename' };

// Wires the keys and Reset layout. `run(name)` performs a shortcut; `confirm(text)` asks before resetting; `reset()`
// saves it and lays the map out afresh.
export function canvasCommands({ document = globalThis.document, live, run, button, confirm = text => globalThis.confirm(text), reset }) {
  document.addEventListener('keydown', event => {
    if (!live()) return;
    const name = shortcutFor(event, { dialogOpen: !!document.querySelector('dialog[open]') });
    if (!name || !run(name)) return;
    event.preventDefault();
  });
  button.addEventListener('click', async () => {
    if (!live() || !confirm(resetQuestion)) return;
    button.disabled = true;
    try { await reset(); } finally { button.disabled = false; }
  });
}
// The confirmation says who it affects (owner decision, #164): the map's positions live in the repo.
export const resetQuestion = 'Reset the layout? Every idea goes back to its automatic place, for everyone who opens this map from the repository. Places you or others chose are removed. A restored version brings its own places back.';
