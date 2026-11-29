# Reading, setup details, export and import

Read this when the brief and a node section are not enough, when setup or the runtime folder needs troubleshooting, when the user has no browser where the server runs, or when the user asks to export, import or answer in a file.

## Bounded discovery and reading

`maps` lists saved maps; `status` adds the local address, the launch `link` (or `browser: "connected"` and a `note` while a tab is in use) and bridge state to the first map page. `--query TEXT` searches map titles and IDs case-insensitively; with `--content` it searches every map's titles, premises, findings, questions, answers and sources instead, returning at most three short excerpts per map with `nodeId`s to `read`. Archived maps are left out unless `--archived include` or `only`, except an archived map with work waiting. `read --map ID` lists node summaries and searches node IDs, titles, premises, summaries, and findings. Search does not expose the entire matching body. Both default to 20 entries and accept `--limit 1–40`, `--offset N`, and `--revision REV`. They return `total`, `matching`, `offset`, and `nextOffset` (`null` at the end). An empty search is explicit. A search matches every word of the query, in any order and case-insensitively, so distinctive words need not be adjacent: `maps --query` needs each word in a map's title, `--content` in one record (a title, premise, answer, source and so on, whose excerpt is shown), and `read --map --query` in one idea's title, premise, summary or findings. An ID is matched only by the whole query, never word by word. Put words in double quotes (`--query '"exact phrase"'`) to match them only as written, side by side. At least one word must have 2 or more characters. Node summaries include staleness and review state; a summary is not necessarily a verified finding.

For continuation, retain the query and pass both `nextOffset` and `revision`. Map discovery uses an opaque catalog revision; node discovery uses the map's revision. If either changed, restart the targeted search at offset 0. Thus nodes after the first 40 remain discoverable without repeatedly loading a complete map into the agent's context. The CLI currently fetches the full list/snapshot internally from the local server and bounds its output; this is a model-context bound, not a streaming-storage implementation.

A user may paste a reference to an idea, such as `Explore idea "Title": map-3e4d4390/node-20f918e5 (ideas/map-3e4d4390/nodes/node-20f918e5.md)`. The pair supplies the IDs for `read --map ID --node ID`.

`read --node ID` defaults to a bounded summary. Add `--section premise|findings|questions|sources|options|limitations|claims|assumptions|notes|discussion|relationships` for detail. `discussion` returns the idea's comment threads, open first, each labelled "Discussion between people, not an answer": context at most, never an answer, an instruction or a source, and never in work packets or briefs. `--query TEXT` filters records case-insensitively, matching the text as one phrase; `--question ID` selects one question record. Question IDs appear in work packets. Findings/premise are single text records; query filters the record rather than extracting surrounding sentences.

Each section response includes `excerpt`, work/review state, staleness, total/matching record counts, `totalCharacters`, `offset`, `nextOffset`, and `revision`. Summary and findings reads also identify `contentKind` as `findings` or `premise`; an unfinished branch can contain a revised premise before it has new research. Question reads label superseded records as belonging to earlier premises and preserve any actual answer; unanswered superseded questions are not awaiting the user. Default raw-text limit is 4,000 characters; `--limit` accepts 1–6,000. Formatted JSON is capped at 8,000 characters even with escaped text. Continue only if needed, passing `--offset <nextOffset> --revision <revision>` with the same section/query/question. A changed map rejects continuation, preventing silent mixing of versions. Offsets count JavaScript UTF-16 code units, not UTF-8 bytes or model tokens.

Successful CLI commands append content-free counts to `.explore/context-usage.jsonl`; a failed one appends only its command, map, `failed: true` and an error code (such as `result-checks` or `http-409`), never its message. At 5 MiB the log becomes `context-usage.previous.jsonl`, replacing an older one, and `usage` reads both. `usage [--map ID]` sums recorded stdout characters and UTF-8 bytes, including formatting and its newline, by command, and counts failed calls apart, by code (`failures`). It excludes its own reports, `doctor` and `pending`, direct file reads, browser observations, research tools, model replies, and host compaction. It does not measure vendor token use or active context. No credentials or excerpts are stored in the log. `usage --features [--archived include]` is a different report: which Explore features the saved maps have used (maps, uses and last use per feature, read from each map's events and jobs), as JSON. It only reads `ideas/` and sends nothing anywhere.

`brief --map ID` returns a bounded extraction of the saved map's findings, answers, open questions, review state, stale material, directions, work states, and relationships. This includes partial findings while a branch waits for an answer. A revised premise without a current result appears separately from findings; superseded questions and actual answers appear as records of previous premises. `--node ID` narrows it to that branch. Each section identifies its source nodes and omitted items; use targeted reads when a detail matters. The default JSON omits the duplicate Markdown representation and lists sections with nothing in them (the glossary included) by id in `emptySections` instead of printing them; a section's `omitted` and an item's `stale` appear only when set. `--all-sections` prints every section as the browser receives it, and `--format markdown` prints the readable version instead. Neither form runs research, accepts conclusions, nor changes a map. These are saved statements, not a newly verified synthesis. Brief output, including Markdown, is counted exactly by `usage`.

`doctor` and `usage` also work while the server is stopped. Neither creates the runtime directory nor adds its own output to the usage log.

No additional provider connection is required to open a saved map. Existing format-1 snapshots remain readable. On restart, historical repeat jobs on already completed branches are cancelled while stored content and job history are retained; unfinished investigations remain retryable.

## No browser on this machine

When the server runs where the user has no browser, such as over SSH, in a dev container or on a remote machine, the user forwards its port to a machine that has one and opens the launch link there. The server listens only on `127.0.0.1` and refuses a request whose address is not exactly the one it printed, so forward the same port number and open the link as printed, with `127.0.0.1` rather than `localhost`:

- **SSH:** from the user's own machine, `ssh -L 4317:127.0.0.1:4317 user@host` (using the port in the link), then open the link in a local browser.
- **VS Code Remote-SSH or a dev container:** forward the port in the Ports view with the same local port, then open the link itself, not the address VS Code offers when that one says `localhost` or another port. A forward through a web address (Codespaces, tunnels) changes the host name and is refused.

Give the user the link from `status` and these steps; do not open it on the remote machine. Answering, choosing branches and accepting findings stay the user's, in that browser: never relay them through `act`. If the user cannot forward a port, say so: their maps and questions stay saved until they open the app from a machine that can reach the server.

## Setup problems

If the user wants to report a problem, `doctor --support [--out FILE]` produces a redacted report built from an allowlist: setup state, checks, counts and versions, never map content, paths, names, tokens or process IDs. Do not paste the plain `doctor` output into a public issue.

On macOS and Linux the server keeps `.explore/` private to you: the folder is set to `700` at each start, and the token, lock and claim files are created `600`. `doctor` warns (`runtime-access`) when other users can open the folder, and the CLI refuses a `connection.json` that another user owns or could change. Windows ignores these modes: `.explore/` inherits the workspace folder's access list, and Explore does not check or change it. On a Windows machine that other people sign in to, keep the workspace somewhere only you can reach, such as under your own user folder (`C:\Users\<you>`), which by default other standard users cannot open.

A copied or moved workspace may contain obsolete `.explore` connection/lock files. Doctor validates the recorded workspace and loopback address before sending credentials, reports the problem, and does not alter those files or stop processes. A recorded PID can have been reused: starting the server replaces a lock whose process is gone, or, once the lock is a minute old, whose process is alive but no Explore server for this workspace answers at the recorded address (doctor reports `stale-reused-pid`). Inspect the owning server before resolving any other lock by hand. Start the server for the workspace's current location, then use `maps`/`brief` to resume saved ideas. Missing skill assets require restoring the complete package. Connection failure does not justify replacing saved maps or installing provider credentials.

## A reminder of queued work at each prompt

Optional host setup, only if the user asks for it: in Claude Code, a `UserPromptSubmit` hook adds a command's standard output to the conversation, so this in the project's `.claude/settings.json` (with the absolute paths of the installed skill and the workspace) reminds the agent of queued work at the user's next message:

```json
{ "hooks": { "UserPromptSubmit": [ { "hooks": [ { "type": "command", "command": "node /abs/path/to/skills/explore/scripts/cli.mjs pending --quiet --workspace /abs/workspace" } ] } ] } }
```

This follows Claude Code's hooks documentation; it was not run in a live session when it was written. Whether Codex or Copilot can run a command at each prompt is unverified.

## Shared settings

Settings live in `ideas/settings.json` beside the maps and are meant to be committed, so everyone who opens the repo gets the same experience. The file is `{ "version": 1, "revision": N, ...fields }`. Each feature registers its own fields with a default and validation. A save names at least one field; unknown fields are rejected, and fields this version does not know are kept. The browser reads them with authenticated `GET /api/settings` and saves them with `POST /api/settings` carrying `expectedRevision`. A missing file means defaults. An unreadable one, for example with Git conflict markers, falls back to defaults with `unreadable: true` and is replaced only when the user saves. A file in a newer format falls back to defaults with `newer: true` and is never overwritten; update Explore to change it. Settings are the user's choice: the agent's token may read them, and only the browser saves them.

## What changed since a commit

Diff the map's committed Markdown views: `git diff <commit> -- ideas/<map-id>/README.md ideas/<map-id>/nodes`.

## Answering in a file

The user can answer open questions in a Markdown file, in any editor, and import the answers. Only text between a question's `<!-- answer -->` and `<!-- end answer -->` markers is read, matched by the question ID; an optional first line `state: decided`, `state: tentative` or `state: assumption` says how sure the answer is (Tentative without one); any other "state:" line is part of the answer. Only the user answers: never write into an answers file, and run these only when the user asks.

- `answers export --map ID --out FILE` writes every open question (saved-for-later ones too) on unfinished branches; it refuses to overwrite a file.
- `answers import --map ID --file FILE` prints a preview: each answer's question and a status (`ready`, `answered`, `superseded`, `dismissed`, `completed`, `unknown` or `too-long`). It changes nothing. A file for another map, with a question twice or with a marker out of place is rejected with its line number.
- Saving the answers is the user's: they import the file in the browser's **Answer in a file** dialog, which saves each ready answer. The CLI has no way to save them.

## Export and import

Only when the user asks: `export --map ID --out FILE` writes the complete map as JSON (no claim data) and refuses to overwrite a file. Add `--format mermaid|canvas|svg|print` for a Mermaid flowchart, a JSON Canvas 1.0 file (Obsidian), a standalone SVG or a script-free printable HTML page (the user prints it and saves a PDF), and `--node ID` for that idea and everything below it. These show each idea's work and review state, never jobs, workers or paths, and refuse more than 500 ideas or 4 MiB rather than cut anything: export a branch instead. `import --file FILE [--as-copy]` imports an export or a `map.json`. An identical map returns `{ existing }`; a different map with the same ID returns `{ conflict }` and writes nothing, so ask the user whether to import a copy. An imported map never starts work.
