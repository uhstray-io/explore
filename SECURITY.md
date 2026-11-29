# Security

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open this repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue, pull request or discussion for a vulnerability.

Include what you found, how to reproduce it, and which version you ran (`explore/version.json` in your installation, or `node <skill>/scripts/cli.mjs doctor`).

## Supported versions

Only the latest version on `main` is supported. Fixes are made there and are not backported.

## Security boundary

- **Loopback only.** The server listens on `127.0.0.1` and refuses any request whose `Host` header is not its own address.
- **A per-run agent token.** Each server start creates a new random token and writes it, with the address, to `.explore/connection.json`, where the agent bridge reads it. Every `/api/` call except the launch-code exchange must send a token as `Authorization: Bearer <token>`; tokens are compared in constant time.
- **The browser gets its own token through a one-time launch link.** The server prints a link, `http://127.0.0.1:PORT/#k=<code>`, whose code is 32 random bytes. The first page that opens it trades the code at `POST /api/session` for a browser token, and the code then stops working; an unused code expires after 10 minutes. The fragment is never sent in a request, and the page removes it from the address bar at once. The page keeps its token in the tab's `sessionStorage`, so a reload works and other tabs do not share it. No route hands a token out without the code. `cli.mjs status` gives a link on request: the current one while it is unused and unexpired, otherwise a new one. It gives none while a browser tab has used the server in the last 90 seconds (409 `browser-connected`), so no second link is handed out while a tab is in use; this limits how many links exist, not who can use the one that does. The server keeps only a SHA-256 hash of each browser token, in `.explore/browser-tokens.json`, so an open tab keeps working after the server restarts on the same workspace; a hash does not give the token to a program that reads it. Browser tokens do not expire: each stays valid until 20 newer links have been opened, or until that file is deleted. Keep `.explore/` out of version control.
- **What the launch link does not cover.** When an agent opens the link with a command, the full URL, code included, appears on the browser's command line, which other local users can see on some systems; one of them could trade the code first. The tab that loses that race says the link was already used, so the user would notice. A program that reads `.explore/` can read the agent token or, through the CLI, get a link while no tab is in use.
- **Cross-origin and cross-site requests are refused.** A request with an `Origin` other than the server's own address, or a `Sec-Fetch-Site` other than `same-origin` or `none`, is rejected. Pages are served only from a fixed list of the app's own files, with a Content Security Policy that allows scripts, connections and frames only from the app itself and lets no other page embed it.
- **The agent bridge is trusted local code.** `scripts/cli.mjs` reads the agent token from `.explore/connection.json`. That token is not the browser's, but it opens the same routes (except making launch links, which only it can do), so the agent can take actions meant for the user (accepting, answering, restoring and so on). It can also edit the files under `ideas/` directly. Which actions belong to the user and which to the agent is a product rule the agent is told to follow, not a security boundary.
- **Maps are untrusted data on import and merge.** An imported map must pass the map validator or nothing is written, it never overwrites an existing map, and its work does not run until you act. Resolving a Git conflict in a map is refused when the merged map would break a validation rule.

## Out of scope

- What a host's own tools send. Agents are told to keep names, private figures and personal details out of web searches, but Explore cannot see or enforce what a host's search tool sends.
- Any program running as you, or any user account that can read `.explore/`, which holds the agent token like the rest of your files hold your data. On macOS and Linux, other user accounts (except administrators) cannot open `.explore/`: the server sets it to `700` at each start and creates the token, lock and claim files `600`, `doctor` warns when the folder is open to others, and the CLI refuses a `connection.json` that another user owns or could change. On Windows, `.explore/` inherits the workspace folder's access list, which Explore neither checks nor changes, so other accounts may be able to read it; keep the workspace in a folder only you can open, such as under your own user folder. A process that can only reach the port, and cannot read `.explore/`, gets no token: the server no longer hands one out without the launch code.
- Content you choose to commit. Maps in `ideas/` are meant to be committed and may contain private ideas and answers; decide what the repository should share before pushing it.
