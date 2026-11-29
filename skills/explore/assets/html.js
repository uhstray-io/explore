// The one HTML escape (UICODE-18). Every module that builds HTML imports it and escapes its own fields, so a caller
// cannot pass a weaker escape and no helper relies on its caller to have escaped something.
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

// A folded section of the inspector's Context band (#237), such as Nearby ideas or Impact: closed unless this browser
// remembers it open (detail-panel.js keeps that per fold name, for every idea). `heading`, `after` (shown beside the
// heading while folded) and `body` are HTML the caller escaped.
export function contextFoldHtml(name, heading, body, { open = false, after = '' } = {}) {
  return `<details class="context-fold" data-context-fold="${escapeHtml(name)}"${open ? ' open' : ''}>`
    + `<summary><h3 class="section-label">${heading}</h3>${after}</summary>${body}</details>`;
}

// A source's address, unchanged, when the browser reads it as a web address (http or https); otherwise null. A map
// pulled from Git is not checked on the way in, so a javascript:, data:, file: or custom-protocol link is never made
// clickable (#146).
export function safeHttpUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return null;
  try { return ['http:', 'https:'].includes(new URL(value).protocol) ? value : null; } catch { return null; }
}
// A link that opens a source in a new tab without giving it this page (noopener noreferrer), or, for an address that
// is not a web address, the same `inner` HTML as plain text. `inner` is HTML the caller has escaped.
export function sourceLinkHtml(url, inner, { className = '' } = {}) {
  const href = safeHttpUrl(url), cls = className ? ` class="${escapeHtml(className)}"` : '';
  return href ? `<a${cls} href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : `<span${cls}>${inner}</span>`;
}
