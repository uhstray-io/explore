// The one HTML escape (UICODE-18). Every module that builds HTML imports it and escapes its own fields, so a caller
// cannot pass a weaker escape and no helper relies on its caller to have escaped something.
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
