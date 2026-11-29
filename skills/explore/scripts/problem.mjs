// @ts-check
// The one error class every module throws for a refusal the user or agent can act on (CORE-8). The server sends
// `message`, `status`, and `code` and `errors` when present; any other error is an internal fault and its text stays
// in the server log. `code` is a short machine-readable name, `errors` lists each failed check (K3, G2).
export class Problem extends Error {
  constructor(message, status = 400, code, errors) { super(message); this.status = status; if (code) this.code = code; if (errors) this.errors = errors; }
}
export function need(condition, message, status = 400, code) { if (!condition) throw new Problem(message, status, code); }
