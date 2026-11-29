# Security

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open this repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue, pull request or discussion for a vulnerability.

Include what you found, how to reproduce it, and which version you ran (`explore/version.json` in your installation, or `node <skill>/scripts/cli.mjs doctor`).

## Supported versions

Only the latest version on `main` is supported. Fixes are made there and are not backported.

## Security boundary

- **Loopback only.** The server listens on `127.0.0.1` and refuses any request whose `Host` header is not its own address.
- **A per-run token.** Each server start creates a new random token and writes it, with the address, to `.explore/connection.json`. Every `/api/` call except `/api/session` must send it as `Authorization: Bearer <token>`. `/api/session` returns the token, without asking for it, to any client on this machine that sends the server's own `Host` and no foreign `Origin` or `Sec-Fetch-Site`; the browser page gets it this way. The token and these checks keep web pages out. They do not keep out other programs or other user accounts on this machine. Keep `.explore/` out of version control.
- **Cross-origin and cross-site requests are refused.** A request with an `Origin` other than the server's own address, or a `Sec-Fetch-Site` other than `same-origin` or `none`, is rejected. Pages are served only from a fixed list of the app's own files, with a Content Security Policy that allows scripts, connections and frames only from the app itself and lets no other page embed it.
- **The agent bridge is trusted local code.** `scripts/cli.mjs` reads the token from `.explore/connection.json` and has the same access to the API as the browser, so the agent can take actions meant for the user (accepting, answering, restoring and so on). It can also edit the files under `ideas/` directly. Which actions belong to the user and which to the agent is a product rule the agent is told to follow, not a security boundary.
- **Maps are untrusted data on import and merge.** An imported map must pass the map validator or nothing is written, it never overwrites an existing map, and its work does not run until you act. Resolving a Git conflict in a map is refused when the merged map would break a validation rule.

## Out of scope

- What a host's own tools send. Agents are told to keep names, private figures and personal details out of web searches, but Explore cannot see or enforce what a host's search tool sends.
- Any process or user account on this machine that can reach the loopback port, and any program running as you, which can read `.explore/` like the rest of your files. On macOS and Linux, other user accounts (except administrators) cannot open `.explore/`: the server sets it to `700` at each start and creates the token, lock and claim files `600`, `doctor` warns when the folder is open to others, and the CLI refuses a `connection.json` that another user owns or could change. On Windows, `.explore/` inherits the workspace folder's access list, which Explore neither checks nor changes, so other accounts may be able to read it; keep the workspace in a folder only you can open, such as under your own user folder. This narrows further when #186 (stop handing the token to any local process) lands.
- Content you choose to commit. Maps in `ideas/` are meant to be committed and may contain private ideas and answers; decide what the repository should share before pushing it.
