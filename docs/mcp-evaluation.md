# An MCP front end for the bridge: evaluation

Design note for [#285](https://github.com/uhstray-io/explore/issues/285) (AGENT-17), written 2026-11-29. The owner decided on 2026-11-28 that this issue is an evaluation only: compare a dependency-free MCP server with staying CLI-only, leave the official SDK out, and write no server code. Nothing here was run in a live host session.

## The options

**(a) A dependency-free stdio MCP server, `scripts/mcp.mjs`.** It would speak JSON-RPC 2.0 over stdin and stdout (the MCP stdio transport: newline-delimited JSON messages, `initialize`, `tools/list`, `tools/call`), written with Node's built-ins like the rest of the skill. It would expose `next`, `result`, `fail`, `read`, `brief`, `maps` and `act` as tools, each with a JSON Schema input, and call the same HTTP API the CLI calls, or the direct mode `cli.mjs` now has when no server runs (#279). The protocol surface a host needs is small, but it is a second front end to keep in step with the CLI: every option, error code and limit would live in two places unless both are generated from one table.

**(c) Stay CLI-only**, with what has landed since this issue was filed: every packet carries a `resultFormat` built from the validator's limits (#275), `result --check` lists every structural problem at once, `help COMMAND` prints one command's options, output and error codes (#299), errors are one JSON object with a code and a next step (#270), and `next --until-work` waits silently for hosts that wake on a finished background command (#278).

The official SDK, option (b) in the issue, is out of scope: it would be the project's first dependency.

## Which hosts load an MCP server from the repository

Checked against each host's documentation on 2026-11-29, not in a live session:

| Host | Project file | Condition |
| --- | --- | --- |
| Claude Code | `.mcp.json` at the project root | Asks for approval in interactive sessions before using a project server; `claude -p`, Agent SDK and cloud sessions load it without asking. Stdio servers are configured with `command` and `args`. |
| Codex | `.codex/config.toml` in the repository | Trusted projects only; otherwise `~/.codex/config.toml`. Stdio servers are supported (`command`, `args`, `env`, `cwd`). |
| VS Code (GitHub Copilot) | A workspace `mcp.json` | The documentation page read describes a shareable workspace configuration and server trust prompts, but did not confirm the exact path or whether it loads automatically: unverified. |

So no single file serves every host, and each needs its own registration, with a trust prompt on most. The CLI needs none: a shell tool and Node 20 are enough, which is also what direct mode relies on for hosts that cannot keep a process running.

## Keeping the claim key out of model context

The CLI already does this: `next` writes the claim key to `.explore/claims/<job>.json` and removes it from what it prints, and `result` and `fail` read it from there (#298 deletes the file once delivered). An MCP server would do the same in its own process: keep the claim keys it received in memory or in the same claim files, return packets without `claimKey`, and accept only `jobId` in `result` and `fail`. Neither option needs the model to see a key; (a) would only move where the lookup happens.

## Guidance bytes

Measured on this branch:

- The command block in `references/bridge.md` is 1,823 bytes; the CLI's intro, output and error paragraphs around it bring the section to 4,478 bytes. An MCP server's tool descriptions would replace most of that, so at most about 4.5 KB of `bridge.md` (now 20,118 bytes) would go.
- `SKILL.md` (8,239 bytes) would keep its rules and lose only the start and listening commands, a few hundred bytes.
- Against that, a host loads every MCP tool's name, description and input schema into each session that has the server enabled, whether or not Explore is used. The investigation result schema alone is about 1,100 characters as `resultFormat` (`JSON.stringify(investigationResultFormat)`); as a JSON Schema with types and limits it would be several times larger, plus six more tools.

The saving in guidance is therefore small, and part of it comes back as tool schemas every session pays for.

## What (a) could add that (c) cannot

Schema validation before sending: a host that validates tool input would refuse a malformed result before it reaches Explore. Explore already refuses it after, with every problem listed and the claim kept, so the gain is one round trip per malformed result, and only on hosts that validate (whether each does is unverified). It does not wake an idle agent: whether any host starts a turn on an MCP notification is unverified, and `next --until-work` already covers Claude Code.

## Recommendation

Stay CLI-only, option (c), now. Revisit (a) only if a host test shows schema validation reduces failed deliveries. The test a later issue could run:

1. Run the development cases of `docs/exploration-benchmark.md` twice on the same host and guidance, once through the CLI and once through a prototype `scripts/mcp.mjs` registered for that host.
2. Count failed deliveries per case: `usage` already counts failed commands by code (`invalid-result`, `result-checks`, `invalid-json`), and the MCP run would log the same codes.
3. Adopt (a) only if failed deliveries fall by at least half across the cases, with no scored gate worse and no more guidance bytes loaded per session (counting the tool schemas).
