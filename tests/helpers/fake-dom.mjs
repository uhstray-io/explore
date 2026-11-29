// One small fake DOM for driving the browser dialog controllers (skills/explore/assets/*-dialog.js) in tests.
// It is not a browser: elements are made on first use by ID, keep the fields a controller reads or writes, record
// listeners, modal state, focus and clicks, and answer querySelector from the HTML the controller wrote.
//
//   const dom = fakeDom();           // installs globalThis.document
//   try { ...; await dom.element('x-open').fire('click'); } finally { dom.remove(); }
//
// Every element has: id, innerHTML (counts writes in `writes`), textContent, value, checked, hidden, disabled, open,
// files, dataset, focusCount, clicked (count of click() calls, undefined before the first), addEventListener,
// fire(type, event) (runs every listener, resolves when all settle), showModal, close, click, focus, contains,
// querySelector. `dom.focused` logs focus in order: '#id' for element.focus(), the selector for a found child.

export function fakeDom() {
  const elements = new Map(), focused = [];
  const element = id => {
    if (!elements.has(id)) {
      const handlers = {}, found = new Map();
      let html = '';
      const self = {
        id, textContent: '', value: '', checked: false, hidden: false, disabled: false, open: false, files: [], dataset: {}, writes: 0, focusCount: 0,
        get innerHTML() { return html; }, set innerHTML(value) { html = value; this.writes++; },
        addEventListener(type, fn) { (handlers[type] ??= []).push(fn); },
        fire(type, event = {}) { return Promise.all((handlers[type] || []).map(fn => fn(event))); },
        showModal() { this.open = true; }, close() { this.open = false; },
        click() { this.clicked = (this.clicked ?? 0) + 1; },
        focus() { this.focusCount++; focused.push(`#${id}`); },
        contains: () => false,
        // A child exists when the HTML written to this element has a tag carrying every attribute the selector names,
        // as `[a="x"][b="y"]` does, or the ID the selector names. The same child object comes back each time.
        querySelector(selector) {
          const has = (tag, part) => (part.includes('=') ? tag.includes(part) : new RegExp(`\\s${part}[\\s=>]`).test(tag));
          const parts = selector.match(/\[[^\]]+\]/g);
          const present = selector.startsWith('#') ? html.includes(`id="${selector.slice(1).split(' ')[0]}"`)
            : parts ? (html.match(/<[^>]+>/g) ?? []).some(tag => parts.every(part => has(tag, part.slice(1, -1)))) : html !== '';
          if (!present) return null;
          if (!found.has(selector)) found.set(selector, { disabled: false, focus() { focused.push(selector); } });
          return found.get(selector);
        }
      };
      elements.set(id, self);
    }
    return elements.get(id);
  };
  const document = { querySelector: selector => element(selector.replace(/^#/, '')), activeElement: null };
  globalThis.document = document;
  return { element, focused, document, remove() { delete globalThis.document; } };
}

// A delegated click: the listener on `container` sees an event whose target resolves to an element with this dataset.
export const clickOn = (container, dataset, extra = {}) => container.fire('click', { target: { closest: () => ({ dataset, disabled: false, ...extra }) } });
