# Installing and updating

Moved from the README. The portable package is `skills/explore/`; an install copies only its package files (listed in `scripts/package-files.mjs`), and `node scripts/check.mjs` refuses any other file there. From this repository:

```sh
node skills/explore/scripts/install.mjs --host codex --project /path/to/project
node skills/explore/scripts/install.mjs --host claude --project /path/to/project
node skills/explore/scripts/install.mjs --host copilot --project /path/to/project
```

Choose the host you use. These copy to `.agents/skills`, `.claude/skills`, or `.github/skills` respectively and refuse to overwrite an existing installation. The author's earlier [Copilot Explore](https://github.com/AndrewGodlewsky/Copilot-Explore) plugin also ships a skill named `explore`. Installing both in Copilot would clash on that name; Claude Code alone is unaffected.

## Claude Code Stop hook

For Claude Code you can add `--stop-hook`. It adds a Stop hook to the project's `.claude/settings.json`, beside any hooks already there, so a Claude Code session keeps working while Explore has queued jobs instead of ending its turn with branches waiting. The hook blocks only when this workspace's server is running and has work the agent can claim on a map changed within your listening window, as a listening agent would still be waiting for it; work left queued longer than that no longer keeps sessions going.

It never blocks when the server is down, and `--update` keeps an installed hook pointing at the new copy. Without the flag, nothing in your settings changes. `.claude/settings.json` is usually committed, so teammates get the hook too; it stays silent for anyone without a running Explore server in their copy. To keep it to yourself, move the entry to `.claude/settings.local.json`.

## Other folders, status and uninstalling

For another host, or a user-level folder such as `~/.claude/skills` or `~/.agents/skills`, use `--target DIR` (the folder that will contain `explore/`) instead of `--host`: `node skills/explore/scripts/install.mjs --target ~/.claude/skills`. Without `--project`, staging and backups go in `DIR/../.explore-install/`, and no server lock is checked, so stop any server using that copy before `--update`. Add `--json` to print the result as JSON.

`--status` (with `--project`, `--host` and `--project`, or `--target`) reports, for each host, whether Explore is installed, its version, and whether it holds exactly this package. Add `--dry-run` to an install or `--update` command to see which files it would add, replace or remove; it makes the same checks and writes nothing. `--uninstall` (with `--host` and `--project`, or `--target`) refuses while that project's server runs, moves the installed copy to the backups below, and takes the Explore Stop hook out of `.claude/settings.json`.

## Updating

To update an installation, run the same command from a newer copy with `--update`. It does the following:
- **Checks before it starts.** It refuses while that project's Explore server is running, and refuses to install an older version unless you add `--allow-downgrade`. If the copy is already identical, it changes nothing.
- **Swaps safely.** It stages the new copy, moves the old one to `.explore/skill-backups/<host>-<version>-<time>/`, then moves the new one into place. If that last move fails, the old copy goes back. Nothing is ever placed inside a discovery folder, so your agent never sees two copies.
- **Reports what changed.** It prints both versions, the backup's location, and any files that only the old copy had. [CHANGELOG.md](../CHANGELOG.md) lists what is new between versions.
- **Leaves your maps alone.** It never touches `ideas/`.

To go back, stop the server and move the backup folder back to `explore/` in the discovery folder. The installed version is in `explore/version.json`. `doctor` and the app's sidebar show it, and `doctor` warns when the running server is from a different version. Quote paths containing spaces. Reload the host's skill discovery if necessary. The host must support local shell commands and a persistent server process; a cloud agent's localhost is not your workstation.

## The `.explore/` runtime folder

The local `.explore/` runtime directory contains only connection information (the agent's own token, which the server refuses for your actions such as answering, activating or accepting, and hashes of the browser tabs' tokens), the server lock, claim files, `queued.json` (the ledger of work queued in this copy), `drafts/`, where your agent writes result and action files before delivering them, and, only if you set one up, this machine's runner file and `runner.log`; keep it out of version control. Add `.explore/` to the target project's ignore file when installing.

Your agent is handed only work queued in this copy: work that arrives queued in a pulled or merged map shows as **Queued in another copy** and runs here only when you choose **Run here**. Workspaces used before the rename may still contain a `.grill-my-mind/` folder; it is no longer read, so stop any server started from it and delete the folder.

## Diagnosing

For first use or connection problems, run `node skills/explore/scripts/cli.mjs doctor --workspace <repo>`. It works without a running server and changes no files. To report a problem, `doctor --support` prints a short JSON report you can attach to an issue. It holds setup facts and counts only: no ideas, answers, titles, IDs, paths, names, tokens or process IDs. `--out FILE` writes it to a new file instead.
