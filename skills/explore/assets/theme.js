// @ts-check
import { preferences } from './preferences.js';

// Light or dark (UX-21, UX-22). The page follows the operating system until the user presses Dark mode; only that
// press is remembered, in this browser. A `?theme=` link sets the theme for that page load and remembers nothing.
const key = 'explore-theme-choice';
// Before UX-21 the page wrote the theme on every load, under this key, so "light" there was usually the old default
// rather than a choice. A stored "dark" was a choice (or a dark link) and is kept once; anything else is dropped.
const legacyKey = 'explore-theme';

export function storedTheme(storage = preferences) {
  let choice = storage.getItem(key);
  const legacy = storage.getItem(legacyKey);
  if (legacy !== null) {
    storage.removeItem(legacyKey);
    if (choice === null && legacy === 'dark') { choice = 'dark'; storage.setItem(key, choice); }
  }
  return choice === 'dark' || choice === 'light' ? choice : null;
}
// A link's theme wins, then the user's choice, then the operating system.
export function themeChoice({ query = null, stored = null, systemDark = false }) {
  if (query === 'dark' || query === 'light') return query;
  return stored ?? (systemDark ? 'dark' : 'light');
}
// The button is a toggle named Dark mode, pressed while dark; the command palette uses the same name with its state.
export const themeCommandLabel = dark => `Dark mode: ${dark ? 'on' : 'off'}`;

// Wires the Dark mode button. `media` is matchMedia('(prefers-color-scheme: dark)'), when the browser has it.
export function themeControl({ button, root, query = null, media = null, storage = preferences }) {
  let stored = storedTheme(storage);
  const show = () => {
    const dark = themeChoice({ query, stored, systemDark: Boolean(media?.matches) }) === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    button.setAttribute('aria-pressed', String(dark)); button.dataset.commandLabel = themeCommandLabel(dark);
    return dark;
  };
  button.addEventListener('click', () => {
    const dark = root.dataset.theme !== 'dark';
    stored = dark ? 'dark' : 'light'; query = null; storage.setItem(key, stored); show();
  });
  media?.addEventListener?.('change', show); // Followed only while nothing is chosen; show() checks that.
  show();
  return { show };
}
