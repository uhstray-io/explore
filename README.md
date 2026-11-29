# Explore

Formerly **Grill My Mind**. Dated research reports, saved prototypes and the original planning tickets keep the old name.

A skill for exploring complex ideas through a persistent visual mind map, focused questions, and user-activated agent research.

Target environments: Codex, Claude Code, and GitHub Copilot, and other hosts that support skills, local shell commands and a persistent server process. What has actually been tried in each is in [Host support](#host-support).

## Host support

This is the one place that records what has been tested. A package copy test shows the files install where the host looks; it does not show that the host runs the skill. Evidence for a live run is a dated record in [the verification log](docs/history/verification.md).

| Host | Installs to | Package copy tested | Live run tested | Known limits |
| --- | --- | --- | --- | --- |
| Codex | `.agents/skills/explore` | Yes: `tests/cli.test.mjs` installs to all three discovery folders | Yes, 2026-09: the invoking Codex agent claimed jobs through the CLI and delivered results ("Browser and actual-agent trial" and "Live Constellation integration — 2026-09-23" in [the log](docs/history/verification.md)) | One agent and a few maps; no long session measured |
| Claude Code | `.claude/skills/explore` | Yes: same test | Partly, 2026-11-27: a Claude Code subagent followed `SKILL.md` through `doctor`, `next`, `result --check` and `result` on a real server ("Private details kept out of web searches — issue 15" in [the log](docs/history/verification.md)). No interactive user session has been tried. 2026-11-29: a background `next --until-work` woke the agent when work was queued ("A background `next --until-work` wakes Claude Code — issue 278") | One trial, one map; it checked what the agent sent to web searches, not skill discovery in a live session |
| GitHub Copilot | `.github/skills/explore` | Yes: same test | No | Not tried. Installing both this skill and the owner's Copilot Explore plugin clashes on the name `explore` |
| Other skill-capable hosts | The host's skill folder, copied by hand from `skills/explore/` | No | No | Needs local shell commands and a persistent server process; a cloud agent's localhost is not your workstation |

Browser-side behaviour is a separate question from the host: a UI click never wakes an agent that has finished its turn.

## Roadmap

Planned features are [GitHub issues](https://github.com/uhstray-io/explore/issues), tracked in [#70](https://github.com/uhstray-io/explore/issues/70). [The roadmap](docs/roadmap.md) records branch state, open decisions and known defects.

## Exploration workspace

Focused progress navigation, map and branch briefs, a read-only growth timeline, and startup/resumption guidance are on `main`. Run `npm start` to try an isolated illustrative map without modifying your saved ideas.

## Try the MVP

Requires Node.js 20 or later. No package installation or API key is needed for the local application.

The app runs in current Chrome, Edge, Firefox and Safari: at least Chrome and Edge 111, Firefox 121 and Safari 16.2 (the versions that added `color-mix()`, `:has()` and `Array.prototype.toSorted`, per MDN's compatibility data). In an older browser the page says it could not start instead of staying on "Checking connection".

To try the app from a clone of this repository, start an isolated demo. It works in a temporary folder under `.test-output/`, serves on a free port and leaves the maps in `ideas/` alone:

```sh
npm start
```

To run Explore on your own project, start the server on that project's workspace; it opens and rewrites the maps in that project's `ideas/`:

```sh
node skills/explore/scripts/server.mjs --workspace /path/to/your/project
```

In this repository, `npm run start:maps` does the same for the maps committed here.

Add `--detach` to run it in the background instead: the command returns once the server is ready, and `cli.mjs status` gives the launch link. `node skills/explore/scripts/cli.mjs stop --workspace <repo>` stops it cleanly.

Open the launch link printed by the server, such as `http://127.0.0.1:4317/#k=…`. It works once, within 10 minutes: the page trades it for its own access and removes it from the address bar, and reloading that tab keeps working. For a new link, run `node skills/explore/scripts/cli.mjs status --workspace <repo>`; it gives one only while no browser tab is connected. If the server stops, a banner says how to start it again, and an open tab reconnects by itself once it runs on the same port. Use **Maps** to create an exploration or open a saved session. Select a constellation node to read it; choose **Explore this branch** to queue research. Drag individual nodes to move them; drag the background, scroll or swipe with two fingers to pan; hold Ctrl or ⌘ while scrolling, or pinch, to zoom. Outside text fields, **+**, **−**, **0** and **F** zoom in, zoom out, fit the map and focus the selected idea. Positions save to the map and survive restarts; **Reset layout** (⟲) clears them for everyone after asking. Focus a node and use **Alt + arrow keys** for keyboard movement. **F2** or **Rename…** in its ⋯ menu renames a suggested idea; an explored one keeps its title. The **Dark mode** toggle switches between light and dark themes and remembers your preference.

Use [the Explore skill](skills/explore/SKILL.md) in your coding agent and ask it to continue this workspace. The app shows when the agent is listening. **The browser does not run an LLM by itself:** research requires an active agent using the command bridge, or the opt-in runner below. Without the runner, if the agent has finished its turn, ask it to resume; queued work stays saved.

**Runner (opt-in, per machine).** To have queued work start an agent when none is listening, write a runner file in the workspace's `.explore/` folder, for example `.explore/runner.json`:

```json
{ "command": ["<path to your agent's command-line program>", "<its headless-mode arguments>", "{prompt}"], "maxConcurrent": 1 }
```

then start the server with `--runner .explore/runner.json` (with or without `--detach`; a relative path is in the workspace). When work queued in this copy waits on a map and no other agent is listening for it, the server runs that command in the workspace, as an argument list with no shell, replacing `{prompt}` with a fixed task: "Use the Explore skill at <skill path> with --workspace <workspace> to work the queued jobs on map <id> with next (--map <id> --worker explore-runner) and result, then stop." At most `maxConcurrent` agents (1 to 8) run at once, one per map. The top bar shows **Runner working**, **Runner idle**, **Runner paused** or **Runner failed (exit N)**; the agent dialog it opens has **Stop runner**, which ends the started agents and pauses the runner until you next change a map. A run that fails, is stopped or finishes none of its queued jobs (for example, it claims a job and gives it back) is not started again for that map until the map changes. After 20 runs without a change of yours (a started agent may create maps, which queue more work), the runner also pauses until you change a map. Output goes to `.explore/runner.log`, with the server token replaced by `[token]`, and the agents end when the server stops.

The runner is off unless you pass `--runner`. Its command is read only from a file in `.explore/`, which Git ignores; the server refuses a runner file anywhere else or one that Git tracks, and never reads a command from `ideas/settings.json` or any committed file, so pulling a repository can never make your machine run a command. The started agent uses the agent's token like any other agent: actions only you may take, such as answering or accepting, stay refused. No host's headless command has been tried with the runner yet, so #358's "exact command the owner verified" for each host is still open; until one is recorded in [Host support](#host-support), check your host's documentation for its non-interactive mode and the permissions it needs to run the Explore CLI. On Windows, name the program's `.exe` (a `.cmd` or `.ps1` wrapper does not start without a shell).

Maps open around the starting idea. Automatic placement keeps connected branches close, with an irregular layout; saved manual positions take precedence. Clicking a node centers it and frames its parent and children. **Nearby ideas** also lets you step between parent and child branches. Dragging moves the node without recentering the camera.

For larger maps, use **Find an idea** to search titles and bring a node into focus. Press Enter to select the first result, or Arrow Down and Tab to navigate results. **Focus selected idea** returns to the current node; **Fit map** shows the entire constellation. Navigation does not queue research.

Maps live in `ideas/<map-id>/map.json`, with generated Markdown overviews and node documents alongside them. The JSON snapshot is authoritative. Reads are open; edits go through the app or its commands. A map survives browser/server restarts and does not depend on the originating chat. No Git operation that changes anything happens automatically. The heading of an open map says whether its `map.json` is committed, saved locally but not committed, ignored, in conflict, or outside a Git repository. It checks with read-only Git commands that never stage, commit, fetch or change the index (the same ones that read the versions of a map to resolve a Git conflict in it), and only when the map opens, after you save, after a pull, or when you click the label. Hovering it shows the branch and how it compares with its upstream; Explore never fetches, so the remote may be newer. Share a map with `git merge`. If Git stops on `map.json`, open the map and choose **Resolve the Git conflict**. The app writes only inside `ideas/` and `.explore/`; CLI commands write only files you name.

To see what changed, diff the map's Markdown views: `git diff <commit> -- ideas/<map-id>/README.md ideas/<map-id>/nodes`.

Use the progress filters to find questions awaiting your answer, queued investigations, unexplored directions, and findings that need review. **Map brief** and **Branch brief** extract a compact account of recorded knowledge, uncertainty, and next directions; copy or download it as Markdown. Omitted records are counted, and stable IDs let an agent retrieve the details. A brief does not run new research or turn a provisional conclusion into an accepted one.

**History** is one slider over the map's past, oldest first. Each saved version is a step that previews the map exactly as it was saved, read-only, with **Restore this version**, a name, and **Undo last change**; **Ctrl+Z** or **⌘Z** outside a text field, or the ↶ button beside the save status, opens that undo with **Undo** ready to press. For a map whose growth starts before its first saved version, or that has none, the earlier steps show when ideas and connections were added, labelled "Additions only": they use current findings, status, and positions and do not claim to reconstruct prior content. Older missing dates appear as unknown. **Return to live** (or Escape) goes back to edit. Browsing history never writes or starts research.

Explored branches stay complete. Use **Add a direction** to grow a new branch. **Explore a changed premise**, in the idea's ⋯ menu with **Start a discussion**, creates a new investigation beside the original, starts it, and flags affected findings for review while preserving the original content. **Try a different answer** explores another answer to a saved one as a new idea beside the original, started at once, and leaves the original as it is; making the new idea your current direction flags the findings that rested on the original answer. On a finished branch, **Change answer** offers **Try it beside the original**, or **Restart from this answer**: after a preview, it saves a named checkpoint version, deletes the ideas below the branch and explores it again from the new answer. Restoring the checkpoint brings everything back. Questions and retries still continue unfinished work.

Agents can retrieve individual sections or old answers with `read --node ID --section questions --query "constraint"` (also pass `--map ID` and `--workspace PATH`). Reads are paged instead of loading full node histories. `usage --map ID` reports recorded CLI output sizes, not total conversation context or model tokens, and `usage --features` lists which features the saved maps have used, as the app's Usage dialog does, without sending anything anywhere; see [the reading reference](skills/explore/references/reading.md).

For first use or connection problems, run `node skills/explore/scripts/cli.mjs doctor --workspace <repo>`. It works without a running server and changes no files. To report a problem, `doctor --support` prints a short JSON report you can attach to an issue. It holds setup facts and counts only: no ideas, answers, titles, IDs, paths, names, tokens or process IDs. `--out FILE` writes it to a new file instead. `maps --query TEXT` discovers saved explorations; `read --map ID --query TEXT` searches nodes beyond the first page. `brief --map ID --format markdown` provides the same extractive overview to another agent. All commands accept `--workspace`; list continuation uses the returned offset and revision.

## Saved design prototypes

**The map canvas (Constellation, version 1 of the prototypes) is now the live UI.** It renders real saved sessions and uses the existing agent bridge; there are no simulated research timers in the working app. Suggested ideas stay gray until you choose Explore this branch. The app's words are defined in [CONTEXT.md](CONTEXT.md). Queued, researching, unanswered, explored, accepted, and stale states remain distinct. Findings and available sources appear in the inspector.

[Two standalone HTML snapshots](prototypes/README.md) preserve the earlier Constellation study and original card map for comparison. Those files simulate research and reset on reload; `node scripts/verify-prototypes.mjs` checks that they are unchanged. Version 2 is no longer an active choice. Old `?variant=` links open the live workspace. [Issue 08](docs/history/planning/issues/08-live-constellation.md) records integration and verification.

## Install in another project

The portable package is `skills/explore/`; an install copies only its package files (listed in `scripts/package-files.mjs`), and `node scripts/check.mjs` refuses any other file there. From this repository:

```sh
node skills/explore/scripts/install.mjs --host codex --project /path/to/project
node skills/explore/scripts/install.mjs --host claude --project /path/to/project
node skills/explore/scripts/install.mjs --host copilot --project /path/to/project
```

The author's earlier [Copilot Explore](https://github.com/AndrewGodlewsky/Copilot-Explore) plugin also ships a skill named `explore`. Installing both in Copilot would clash on that name; Claude Code alone is unaffected.

Choose the host you use. These copy to `.agents/skills`, `.claude/skills`, or `.github/skills` respectively and refuse to overwrite an existing installation.

For Claude Code you can add `--stop-hook`. It adds a Stop hook to the project's `.claude/settings.json`, beside any hooks already there, so a Claude Code session keeps working while Explore has queued jobs instead of ending its turn with branches waiting. The hook blocks only when this workspace's server is running and has work the agent can claim on a map changed within your listening window, as a listening agent would still be waiting for it; work left queued longer than that no longer keeps sessions going. It never blocks when the server is down, and `--update` keeps an installed hook pointing at the new copy. Without the flag, nothing in your settings changes. `.claude/settings.json` is usually committed, so teammates get the hook too; it stays silent for anyone without a running Explore server in their copy. To keep it to yourself, move the entry to `.claude/settings.local.json`.

For another host, or a user-level folder such as `~/.claude/skills` or `~/.agents/skills`, use `--target DIR` (the folder that will contain `explore/`) instead of `--host`: `node skills/explore/scripts/install.mjs --target ~/.claude/skills`. Without `--project`, staging and backups go in `DIR/../.explore-install/`, and no server lock is checked, so stop any server using that copy before `--update`. Add `--json` to print the result as JSON.

`--status` (with `--project`, `--host` and `--project`, or `--target`) reports, for each host, whether Explore is installed, its version, and whether it holds exactly this package. Add `--dry-run` to an install or `--update` command to see which files it would add, replace or remove; it makes the same checks and writes nothing. `--uninstall` (with `--host` and `--project`, or `--target`) refuses while that project's server runs, moves the installed copy to the backups below, and takes the Explore Stop hook out of `.claude/settings.json`.

To update an installation, run the same command from a newer copy with `--update`. It does the following:
- **Checks before it starts.** It refuses while that project's Explore server is running, and refuses to install an older version unless you add `--allow-downgrade`. If the copy is already identical, it changes nothing.
- **Swaps safely.** It stages the new copy, moves the old one to `.explore/skill-backups/<host>-<version>-<time>/`, then moves the new one into place. If that last move fails, the old copy goes back. Nothing is ever placed inside a discovery folder, so your agent never sees two copies.
- **Reports what changed.** It prints both versions, the backup's location, and any files that only the old copy had. [CHANGELOG.md](CHANGELOG.md) lists what is new between versions.
- **Leaves your maps alone.** It never touches `ideas/`.

To go back, stop the server and move the backup folder back to `explore/` in the discovery folder. The installed version is in `explore/version.json`. `doctor` and the app's sidebar show it, and `doctor` warns when the running server is from a different version. Quote paths containing spaces. Reload the host's skill discovery if necessary. The host must support local shell commands and a persistent server process; a cloud agent's localhost is not your workstation.

Maps in `ideas/` are meant to be committed. Anyone who clones or pulls the repo can open a finished or half-finished map and continue it. Maps may contain private ideas and answers, so decide what the repo should share before pushing it. A project brief (G2) also quotes the files you chose for it in `map.json`, and lists its facts in the map's README, so a map with one shares those too. Agents are instructed to keep names, private figures and personal details out of web searches, but Explore cannot see or enforce what a host's search tool sends.

The local `.explore/` runtime directory contains only connection information (the agent's own token, which the server refuses for your actions such as answering, activating or accepting, and hashes of the browser tabs' tokens), the server lock, claim files, `queued.json` (the ledger of work queued in this copy), `drafts/`, where your agent writes result and action files before delivering them, and, only if you set one up, this machine's runner file and `runner.log`; keep it out of version control. Your agent is handed only work queued in this copy: work that arrives queued in a pulled or merged map shows as **Queued in another copy** and runs here only when you choose **Run here**. Add `.explore/` to the target project's ignore file when installing. Workspaces used before the rename may still contain a `.grill-my-mind/` folder; it is no longer read, so stop any server started from it and delete the folder.

## Validate maps

Check committed maps without starting the server, for example before merging a pull request that changed `ideas/`:

```sh
node .agents/skills/explore/scripts/validate.mjs --workspace .
```

It checks every `ideas/map-*/map.json`, or only the folders and files you name. It reports:
- Git conflict markers, broken JSON, missing or mistyped fields, duplicate IDs, links and jobs pointing at ideas that no longer exist, and parent loops. These are errors.
- Generated views that are out of date. These are warnings; `--strict` makes them fail too.

It uses the same rules the server uses to open a map, plus checks the server does not need. Each problem names a code and where it is, never a value from the map. `--json` prints one JSON document. It exits 0 when everything is valid, 1 when a map is invalid, and 2 for a usage mistake. It writes nothing. To run it on every pull request, copy [`docs/examples/validate-explore-maps.yml`](docs/examples/validate-explore-maps.yml) to `.github/workflows/`.

## Check the build

```sh
node scripts/check.mjs
node scripts/test.mjs
node scripts/verify-prototypes.mjs
```

The same three commands, plus `node skills/explore/scripts/validate.mjs --workspace . --strict` on the committed maps, run in the `Checks` workflow (`.github/workflows/checks.yml`) on every pull request and every push to `main`, on Linux and Windows with Node 20, 22, 24 and 26. `npm run verify` runs the three checks in order (`node scripts/verify.mjs`: check, verify-prototypes, test) and stops at the first failure. `node scripts/test.mjs merge store` runs only those test files, and any `--` flag, such as `--test-name-pattern=restart`, goes to `node --test`.

Tests cover queue authorization, concurrent results, stale premises, cancellation, resumption, bounded context, HTTP/CLI operation, constellation layout and status presentation, saved coordinates, and packaging for all three discovery paths. Packaging tests do not establish live runtime compatibility with those hosts.

An optional real-browser workflow check is available in `scripts/browser-smoke.mjs`. It uses an existing Playwright installation and your explicitly chosen browser executable, creates only disposable maps, and saves screenshots and a report. Run `node scripts/browser-smoke.mjs --playwright <absolute path to Playwright's index.mjs> --browser-executable <absolute path to a Chromium-based browser>`; it prints the workflows it passed. It is not a runtime dependency of the skill. Last run on 2026-11-28, headless Chrome 158.0.8127.88 with Playwright 1.57.0: the first 9 of its 13 workflows pass, and the 10th fails because the top bar overflows a 320 px wide screen ([#403](https://github.com/uhstray-io/explore/issues/403)). With only the overflow assertions switched off, all 13 pass with no console or page errors.

To compare a change to the skill's guidance before and after, use the [exploration benchmark](docs/exploration-benchmark.md): fixed synthetic cases, a scoring rubric, and `node scripts/benchmark.mjs prepare|collect|compare`. It never calls a model; you run each case by hand in your own agent session. It is not part of the installed skill.

## Design and research

- [Domain vocabulary](CONTEXT.md): shared terms.
- [Performance on large maps](docs/performance.md): measured timings and the limits they set.
- [Project history](docs/history/README.md): dated research, planning and verification records. They describe the project as it was on their date, not as it is.
