# Explore

This repository contains a portable agent skill plus its dependency-free local web application. The canonical skill package is `skills/explore/`. Keep improvements usable when that folder is copied into another repository.

## Product invariants

- Suggestions stay inactive until the user chooses a branch. Creating an exploration authorizes its initial investigation.
- Questions use actual user answers. An agent completing research does not accept its own conclusion.
- Completed branches stay complete, except when the user explicitly restores an earlier version (of the whole map or of one branch) or restarts a branch. Each restore preview lists every branch it reopens; a restart is previewed and saves a named checkpoint before deleting anything. A changed premise or answer on a finished branch creates a new investigation that starts when the user chooses to explore it, and earlier findings are retained.
- The localhost UI stores and queues work. It does not run or wake an LLM, except through the opt-in runner: a machine whose server is started with `--runner FILE` (a file in that workspace's `.explore/`, never `ideas/` or anything committed) starts that command for work queued in this copy when no agent is listening for its map. The started agent uses the agent's token, so user-only actions stay refused, and the user can stop it. Without the runner, do not promise background research unless the actual host integration supports it.
- JSON snapshots are authoritative; Markdown is generated. Use the app/CLI/Store for mutations. Preserve old format-1 maps.
- History is one panel over the map's saved versions, kept in the repo for preview and explicit restore; restoring creates a new revision, never rewrites earlier versions and never starts research. Before the first saved version (or on a map that has none), its steps are growth steps, which show additions only, with current content and positions. Undated older data must stay explicitly unknown.
- Briefs are bounded extracts. Keep accepted, provisional, stale, unanswered, and unexplored material distinct; expose omissions and retrieval paths.
- Everything about an exploration lives in the repo: maps, version history, positions, settings, and pin and archive state. Anyone who clones or pulls must get the same experience and be able to continue any map. Only the connection with the agent's own token (which the server refuses for the user's actions), hashes of the browser tokens, the lock, live claim keys, the ledger of work queued in this copy, the agent's drafts (`.explore/drafts/`) and this machine's runner file and its log (`runner.log`) stay in `.explore/`.
- Keep the experience simple and frictionless: no approval steps, sensible defaults, and one ⋯ menu per item for secondary actions. Advanced options must not crowd the main path.

## Where controls go

- The workspace tools row (Find an idea, Map brief, History, Map tools) does not grow.
- A map-wide review, write-up or sharing tool is a row in a Map tools group and opens its own dialog.
- An action on one idea, question or finding goes in that item's ⋯ menu.
- A view switch sits in the canvas heading beside the saved state; an app-wide command in the top bar; a filter with the progress filters.
- Feature logic lives in its own module (`assets/<feature>.js`, `scripts/<feature>.mjs`); `assets/workspace-view.js` keeps shared view code, so move feature renderers out when touching them.

## Layout and checks

- `scripts/store.mjs` inside the skill serializes map mutations and generates readable views.
- `scripts/server.mjs` exposes loopback HTTP and serves only the browser files the page loads, found by `scripts/asset-graph.mjs`; `scripts/cli.mjs` is the agent bridge.
- `assets/` contains the live Constellation UI and shared pure graph/history helpers.
- `references/` holds conditional agent guidance; keep `SKILL.md` concise.
- A feature is `scripts/<feature>.mjs`, `assets/<feature>.js`, `assets/<feature>-dialog.js` and `tests/<feature>.test.mjs`. `docs/features.md` maps each feature to its files and to the planning ID older comments use; update its row when you add or move a feature module (`tests/feature-index.test.mjs` fails when it drifts).
- `tests/` uses Node's built-in test runner. Run `node scripts/test.mjs`, `node scripts/check.mjs`, and `node scripts/verify-prototypes.mjs` from the repository root. `node scripts/verify.mjs` (`npm run verify`) runs all three in order and stops at the first failure. `node scripts/test.mjs merge store` runs only those test files, and any `--` flag (for example `--test-name-pattern=restart`) is passed to `node --test`. `node scripts/test.mjs --coverage` prints coverage for the repo's own code only (no `.test-output/` copies, no tests); read the branch column first, because very long lines make line coverage look better than it is. Tests make scratch folders with `tests/helpers/temp.mjs` (`testRoot`, `testDirectory(prefix)`), never `path.resolve('.test-output')`: `scripts/test.mjs` gives each run its own folder under `.test-output/tests/`, deletes it when the run passes, and keeps it (printing its path) when the run fails or `KEEP_TEST_OUTPUT=1` is set. A single file run by hand uses `.test-output/tests/adhoc`. HTTP tests need local loopback connections.
- `.github/workflows/checks.yml` (the `Checks` workflow) runs those three and `validate.mjs --strict` on the committed maps, on Linux and Windows with Node 22, 24 and 26, for every pull request and every push to `main`. It reads `ideas/` and fails if anything changed there. A separate `browser` job runs `scripts/browser-smoke.mjs` on pull requests only, on Ubuntu with Node 24, with Playwright and Chromium pinned to exact versions and installed into a throwaway folder outside the repository (owner decision, #310); they are never in `package.json` or the skill. A `types` job runs TypeScript (exact version, installed outside the repository) with `jsconfig.json`, which checks every file under `skills/explore/`; the config holds the exact local command (owner decision, #320). A file that does not pass yet starts with `// @ts-nocheck` (#475 lists them); a new file must pass without it.
- Tests share `tests/helpers/` (scratch folders, stores and maps, the API client, the fake dialog DOM). Assert a message's exact wording once, in the test file of the module that produces it. Other tests assert `error.status`, a `code`, a `data-*` attribute or a role, plus at most a short distinctive fragment. Wording that is the contract (privacy text, invariant notices, packet instructions) stays asserted verbatim, with a comment saying why.
- `node scripts/review-demo.mjs --serve` creates an isolated illustrative map under `.test-output/` and serves it on a free port. To check UI in a browser, open it over `http://127.0.0.1` (this or the app server): the Playwright MCP plugin blocks `file://` pages, and the owner chose to keep that block.
- `node scripts/benchmark.mjs` prepares, collects and compares guidance benchmark runs in isolated workspaces under `.test-output/`. It is optional: run it before and after a change to `SKILL.md` or `references/` that alters agent behaviour (see `docs/exploration-benchmark.md`). For any other guidance change, record in the pull request which job you ran live and its result.

Do not use the owner's `ideas/` for tests. `.explore/` contains runtime credentials and claims: never commit it or print its token fields. Standalone `prototypes/` snapshots are preserved comparisons, not the live app.

## Planned work

Work comes from open GitHub issues on `uhstray-io/explore`; an issue's own text is the spec. When an issue's text and an owner decision disagree, the decision in `docs/roadmap.md` (§ Decisions) wins. An owner decision goes in that table; an implementation choice goes in the pull request body (with reasons and verification, not hidden reasoning) and, where it binds future work, in the code comment or reference file it governs. [`CONTEXT.md`](CONTEXT.md) defines the words the UI and docs use, and what each is called in the code and `map.json`. `docs/history/` holds dated records that are not current guidance. A copied skill package or simulated worker test does not prove live host compatibility; the README's "Host support" table records what has been tested, so update it instead of restating the claim.

Commit owner map edits under `ideas/` separately from implementation work.

Finish each issue all the way into `main`; you don't need to ask first:
1. Work on a feature branch from the latest `main`. If the issue depends on one still in review, branch from that branch instead, write `Stacked on #N` in the PR body, review only your own diff (`git diff <base-branch>...HEAD`), and merge `main` into your branch after #N lands, before merging yours.
2. Add one line to `CHANGELOG.md` describing what a user sees. If the change touches `skills/explore/`, bump `version` in both `package.json` and `skills/explore/version.json` above `main`'s: patch for fixes, minor for a feature or a change to the agent protocol, major for a map format change (the `Version bump` CI job fails otherwise, #329; `node scripts/version-bump.mjs origin/main` runs it locally). When the issue's checks pass, commit, push the branch and open a pull request against `main` with `Closes #N`.
3. Have a separate agent review the pull request with the [thermo-nuclear code quality review](https://github.com/cursor/plugins/blob/6e3d2ea56d7d446b955eaae6ac4c8eef8bf504cf/cursor-team-kit/skills/thermo-nuclear-code-quality-review/SKILL.md) skill. The skill is not installed here and has model invocation disabled, so fetch its text from `https://raw.githubusercontent.com/cursor/plugins/6e3d2ea56d7d446b955eaae6ac4c8eef8bf504cf/cursor-team-kit/skills/thermo-nuclear-code-quality-review/SKILL.md` (keep the pinned commit). Start a fresh subagent (or a separate session) with that text, `gh pr diff N` (for a stacked PR, `git diff <base-branch>...HEAD` instead) and the issue body, and ask it to review against the skill. It must not see your own reasoning about the change.
   Post the reviewer's report as a PR comment (`gh pr comment N --body-file report.md`).
4. Fix what it finds, re-run the checks and push. Post the re-review's verdict as a PR comment the same way.
5. Merge the pull request into `main` with a merge commit, only after a comment that says the review, or the re-review after fixes, is clear.

No Copilot review is needed. Never force-push a branch someone else may have pulled.
