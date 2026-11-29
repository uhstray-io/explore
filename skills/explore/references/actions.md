# Changing the map

Read this only when you change the map yourself with `act` (suggest, fork-revision, cancel, cancel-job, position), or when the user asks you to do something on the map.

## Mutations

An action carries `expectedRevision` and `type`, plus `nodeId` unless the action covers the whole map. Use the current revision returned by `read`. An older one fails with code `revision-conflict`: re-read before deciding whether the action still applies; do not blindly overwrite. Map-level actions still need `expectedRevision` and run one at a time like every other action.

If someone pulled or switched branches since you last read the map, an action fails with code `changed-outside` and changes nothing. Read the map again, check the action still makes sense against the new content, then retry. A result normally goes into the map as it now is, as long as its job is still running there. If a pull lands at the very moment of delivery, `result` fails with `changed-outside`; the CLI keeps the claim, so run the same `result` command again. Maps listed with `unreadable: true` cannot be read or changed until the user fixes the file; `next` skips them. See [the map format](format.md) for how outside changes are adopted and kept.

**User-only** actions record the user's own choices, so the user takes them in the browser. Every action not marked `agent` below is user-only: `act` refuses one with code `user-only-action` and sends nothing, and the server refuses it from the agent's token (403, `user-only-action`). When the user asks for one, tell them where to do it in Explore.

| action | fields | who | effect |
| --- | --- | --- | --- |
| `suggest` | `title`, `body`, optional `kind` (`research`, the default, or `hypothesis`) and `test` | agent | Adds an inactive direction. |
| `fork-revision` | `body`, optional `title` | agent | For a completed branch whose premise changed: adds an inactive child that records `revises`, keeps the original's premise, answers, findings and history, and flags the findings that relied on it for review. Never send `start` or `resolveReview`: the user starts the child. With `questionId` it is refused; a different answer is the user's. Older children may carry `revisesAnswer`, and their packets send it. |
| `cancel` | `nodeId` | agent | Stops a branch's queued or running investigation and refuses later results from its claim. Stop your own work on it too: this cannot kill host-owned subagents. |
| `cancel-job` | `jobId`, no `nodeId` | agent | Stops other queued or running work. |
| `position` | `x`, `y` | agent | Presentation only. |
| `link`, `unlink` | | user-only | The user's own connections; these edges carry `addedBy: "user"`. Record your links in a result. |
| `request-research` | `questionId` | user-only | Queues Help me answer for one question. |
| `request-map-job` | `jobType`, `selection` or `options` | user-only | Queues a map job: Review my answers, an implementation handoff or Project context. |
| `review-proposal` | `decision`, edited `text` | user-only | Keeps, dismisses or accepts an agent's proposal, such as a handoff document. |
| `update-project-brief`, `approve-project-brief`, `cancel-project-brief`, `clear-project-brief` | | user-only | Edits, approves or clears Project context; only approved project context reaches investigations. |
| every other action | | user-only | Answering, activating, accepting, restoring, commenting and the rest. |
