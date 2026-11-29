# Explore

Explore is an agent skill and a local web app for thinking an idea through on a persistent mind map. Your coding agent researches only the branches you choose and asks focused questions; you answer, choose and review in the browser. Maps are files in your repository, so they outlast the chat and can be shared through Git. (Formerly **Grill My Mind**; dated records keep the old name.)

## Requirements

Node.js 22 or later; no package installation or API key. A current browser: Chrome and Edge 111, Firefox 121 or Safari 16.2 and later (in an older one the page says it could not start). For research, an agent host that supports skills, local shell commands and a persistent server process.

## Try it

From a clone of this repository:

```sh
npm start
```

This serves an isolated demo map from a temporary folder under `.test-output/` and prints a one-time link; the maps in `ideas/` are left alone. `npm run start:maps` serves the maps committed here instead and regenerates their views. [Using the app](docs/using-the-app.md) covers the canvas, briefs, history and changing finished work.

## Install in another project

```sh
node skills/explore/scripts/install.mjs --host claude --project /path/to/project
node skills/explore/scripts/server.mjs --workspace /path/to/project
```

Use `--host codex`, `claude` or `copilot`. Open the link the server prints and ask your agent to use the Explore skill. **The browser does not run an LLM by itself:** research needs an agent listening through the command bridge, or the opt-in [runner](docs/runner.md); if your agent has finished its turn, ask it to resume, and queued work stays saved. `cli.mjs doctor --workspace <project>` diagnoses setup without a server. [Installing and updating](docs/install.md) covers `--update`, the Claude Code Stop hook, other folders and the `.explore/` runtime folder.

## Host support

This is the one place that records what has been tested. A package copy test shows the files install where the host looks; it does not show that the host runs the skill. Evidence for a live run is a dated record in [the verification log](docs/history/verification.md).

| Host | Installs to | Package copy tested | Live run tested | Known limits |
| --- | --- | --- | --- | --- |
| Codex | `.agents/skills/explore` | Yes: `tests/cli.test.mjs` installs to all three discovery folders | Yes, 2026-09: the invoking Codex agent claimed jobs through the CLI and delivered results ("Browser and actual-agent trial" and "Live Constellation integration — 2026-09-23" in [the log](docs/history/verification.md)) | One agent and a few maps; no long session measured |
| Claude Code | `.claude/skills/explore` | Yes: same test | Partly, 2026-11-27: a Claude Code subagent followed `SKILL.md` through `doctor`, `next`, `result --check` and `result` on a real server ("Private details kept out of web searches — issue 15" in [the log](docs/history/verification.md)). No interactive user session has been tried. 2026-11-29: a background `next --until-work` woke the agent when work was queued ("A background `next --until-work` wakes Claude Code — issue 278") | One trial, one map; it checked what the agent sent to web searches, not skill discovery in a live session |
| GitHub Copilot | `.github/skills/explore` | Yes: same test | No | Not tried. Installing both this skill and the owner's Copilot Explore plugin clashes on the name `explore` |
| Other skill-capable hosts | The host's skill folder, copied by hand from `skills/explore/` | No | No | Needs local shell commands and a persistent server process; a cloud agent's localhost is not your workstation |

Browser-side behaviour is a separate question from the host: a UI click never wakes an agent that has finished its turn.

## Sharing maps through Git

Maps in `ideas/` are meant to be committed, and anyone who clones or pulls can continue one. Share a map with `git merge`; if Git stops on `map.json`, open the map and choose **Resolve the Git conflict**. The app writes only inside `ideas/` and `.explore/` (keep `.explore/` out of Git); [the format reference](skills/explore/references/format.md) has the rest. To see what changed: `git diff <commit> -- ideas/<map-id>/README.md ideas/<map-id>/nodes`.

Maps may contain private ideas and answers, so decide what the repo should share before pushing it. A project brief also quotes the files you chose for it in `map.json` and its README. Agents are told to keep names, private figures and personal details out of web searches, but Explore cannot see or enforce what a host's search tool sends.

## Validate maps

```sh
node skills/explore/scripts/validate.mjs --workspace . --strict
```

It checks every `ideas/map-*/map.json` without starting the server and writes nothing; `--help` lists its options and exit codes. To run it on pull requests, copy [`docs/examples/validate-explore-maps.yml`](docs/examples/validate-explore-maps.yml) to `.github/workflows/`.

## For contributors

Read [AGENTS.md](AGENTS.md): it lists the checks (`npm run verify`) and how work is planned. [The feature index](docs/features.md) maps features to files, and [CONTEXT.md](CONTEXT.md) defines the app's words.

## History

[Project history](docs/history/README.md) holds dated research, planning and verification records; they describe the project as it was on their date.
