# Changing the map

Read this only when you change the map yourself with `act` (suggest, fork-revision, cancel, cancel-job, position), or when the user asks you to do something on the map.

## Mutations

An action carries `expectedRevision` and `type`, plus `nodeId` unless the action covers the whole map. Use the current revision returned by `read`. An older one fails with code `revision-conflict`: re-read before deciding whether the action still applies; do not blindly overwrite. Map-level actions still need `expectedRevision` and run one at a time like every other action.

If someone pulled or switched branches since you last read the map, an action fails with code `changed-outside` and changes nothing. Read the map again, check the action still makes sense against the new content, then retry. A result normally goes into the map as it now is, as long as its job is still running there. If a pull lands at the very moment of delivery, `result` fails with `changed-outside`; the CLI keeps the claim, so run the same `result` command again. Maps listed with `unreadable: true` cannot be read or changed until the user fixes the file; `next` skips them. See [the map format](format.md) for how outside changes are adopted and kept.

`act` sends only the agent's actions:

- `suggest`: `title`, `body`, optional `kind` (`research`, the default, or `hypothesis`) and `test`. Adds an inactive direction.
- `fork-revision`: `body`, optional `title`. For a completed branch whose premise changed: adds an inactive child that records `revises`, keeps the original's premise, answers, findings and history, and flags the findings that relied on it for review. Never send `start` or `resolveReview`: the user starts the child. With `questionId` it is refused; a different answer is the user's. Older children may carry `revisesAnswer`, and their packets send it.
- `cancel`: stops a branch's queued or running investigation and refuses later results from its claim. Stop your own work on it too: this cannot kill host-owned subagents.
- `cancel-job`: `jobId`, no `nodeId`. Stops other queued or running work.
- `position`: `x`, `y`. Presentation only.

Every other action is the user's, in the browser. `act` refuses one with code `user-only-action` and sends nothing, and the server refuses it from the agent's token (403, `user-only-action`). When the user asks for one, tell them where to do it in Explore.

### Connections the user records

The user records links themselves in the browser (`link` and `unlink`); these edges carry `addedBy: "user"`. Both are the user's actions, which `act` refuses, so record your links in a result.
