// @ts-check
// This browser's preferences: the theme, the last map, the canvas view, help already seen and the like. They are
// conveniences only; everything about an exploration lives in the repo. Every access to `localStorage` goes through
// here, because a browser that refuses site storage throws on any touch of it, even reading the property, and an
// unguarded read while the app loads would stop it from starting. Losing a preference is harmless.
export function readPreference(key, fallback = null) {
  try { return globalThis.localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
export function writePreference(key, value) {
  try { globalThis.localStorage.setItem(key, value); } catch {}
}
export function removePreference(key) {
  try { globalThis.localStorage.removeItem(key); } catch {}
}
// The stored keys that start with `prefix`.
export function preferenceKeys(prefix) {
  try { const store = globalThis.localStorage; return Array.from({ length: store.length }, (_, index) => store.key(index)).filter(key => key?.startsWith(prefix)); } catch { return []; }
}
// The same three as a Storage-shaped object, for code that takes its storage as a parameter.
export const preferences = { getItem: key => readPreference(key), setItem: writePreference, removeItem: removePreference };
