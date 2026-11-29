# Runner (opt-in, per machine)

Moved from the README. To have queued work start an agent when none is listening, write a runner file in the workspace's `.explore/` folder, for example `.explore/runner.json`:

```json
{ "command": ["<path to your agent's command-line program>", "<its headless-mode arguments>", "{prompt}"], "maxConcurrent": 1 }
```

then start the server with `--runner .explore/runner.json` (with or without `--detach`; a relative path is in the workspace). When work queued in this copy waits on a map and no other agent is listening for it, the server runs that command in the workspace, as an argument list with no shell, replacing `{prompt}` with a fixed task: "Use the Explore skill at <skill path> with --workspace <workspace> to work the queued jobs on map <id> with next (--map <id> --worker explore-runner) and result, then stop." At most `maxConcurrent` agents (1 to 8) run at once, one per map.

The top bar shows **Runner working**, **Runner idle**, **Runner paused** or **Runner failed (exit N)**; the agent dialog it opens has **Stop runner**, which ends the started agents and pauses the runner until you next change a map. A run that fails, is stopped or finishes none of its queued jobs (for example, it claims a job and gives it back) is not started again for that map until the map changes. After 20 runs without a change of yours (a started agent may create maps, which queue more work), the runner also pauses until you change a map. Output goes to `.explore/runner.log`, with the server token replaced by `[token]`, and the agents end when the server stops.

## Safety

The runner is off unless you pass `--runner`. Its command is read only from a file in `.explore/`, which Git ignores; the server refuses a runner file anywhere else or one that Git tracks, and never reads a command from `ideas/settings.json` or any committed file, so pulling a repository can never make your machine run a command. The started agent uses the agent's token like any other agent: actions only you may take, such as answering or accepting, stay refused.

No host's headless command has been tried with the runner yet, so #358's "exact command the owner verified" for each host is still open; until one is recorded in [Host support](../README.md#host-support), check your host's documentation for its non-interactive mode and the permissions it needs to run the Explore CLI. On Windows, name the program's `.exe` (a `.cmd` or `.ps1` wrapper does not start without a shell).
