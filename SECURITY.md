# Security

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open this repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue, pull request or discussion for a vulnerability.

Include what you found, how to reproduce it, and which version you ran (`explore/version.json` in your installation, or `node <skill>/scripts/cli.mjs doctor`).

## Supported versions

Only the latest version on `main` is supported. Fixes are made there and are not backported.

## Security boundary

- **Loopback only.** The server listens on `127.0.0.1` and refuses any request whose `Host` header is not its own address.
- **A per-run token.** Each server start creates a new random token and writes it, with the address, to `.explore/connection.json`. Every `/api/` call except `/api/session` must send it as `Authorization: Bearer <token>`. `/api/session` hands the token to the app's own page, behind the host and origin checks. Keep `.explore/` out of version control.
- **Cross-origin and cross-site requests are refused.** A request with an `Origin` other than the server's own address, or a `Sec-Fetch-Site` other than `same-origin` or `none`, is rejected. Pages are served only from a fixed list of the app's own files, with a strict Content Security Policy.
- **The agent bridge is trusted local code.** `scripts/cli.mjs` reads the token from `.explore/connection.json` and has the same access to the API as the browser. Anything that can read that file, or run code as your user, can do what the app can do.
- **Maps are untrusted data on import and merge.** An imported map must pass the map validator or nothing is written, it never overwrites an existing map, and its work does not run until you act. A merge from a branch is refused when the merged map would break a validation rule.

## Out of scope

- What a host's own tools send. Agents are told to keep names, private figures and personal details out of web searches, but Explore cannot see or enforce what a host's search tool sends.
- Anything already able to run code as your user or read your project's files, including `.explore/`.
- Content you choose to commit. Maps in `ideas/` are meant to be committed and may contain private ideas and answers; decide what the repository should share before pushing it.
