# Using the app

What the browser app does, moved from the README. The app's own labels explain most controls; this page collects the behaviour they do not show. The app's words are defined in [CONTEXT.md](../CONTEXT.md).

## Starting and connecting

Add `--detach` to the server command to run it in the background instead: the command returns once the server is ready, and `cli.mjs status` gives the launch link. `node skills/explore/scripts/cli.mjs stop --workspace <repo>` stops it cleanly.

Open the launch link printed by the server, such as `http://127.0.0.1:4317/#k=…`. It works once, within 10 minutes: the page trades it for its own access and removes it from the address bar, and reloading that tab keeps working. For a new link, run `node skills/explore/scripts/cli.mjs status --workspace <repo>`; it gives one only while no browser tab is connected. If the server stops, a banner says how to start it again, and an open tab reconnects by itself once it runs on the same port. When the server runs where you have no browser (over SSH or in a dev container), forward its port to your own machine as [the reading reference](../skills/explore/references/reading.md) describes under "No browser on this machine".

Use [the Explore skill](../skills/explore/SKILL.md) in your coding agent and ask it to continue this workspace. The app shows when the agent is listening. **The browser does not run an LLM by itself:** research requires an active agent using the command bridge, or the opt-in [runner](runner.md). Without the runner, if the agent has finished its turn, ask it to resume; queued work stays saved.

## Moving around the map

Use **Maps** to create an exploration or open a saved session. Select a constellation node to read it; choose **Explore this branch** to queue research. Suggested ideas stay gray until you choose that; queued, researching, unanswered, explored, accepted and stale states remain distinct, and findings and available sources appear in the inspector.

Drag individual nodes to move them; drag the background, scroll or swipe with two fingers to pan; hold Ctrl or ⌘ while scrolling, or pinch, to zoom. Outside text fields, **+**, **−**, **0** and **F** zoom in, zoom out, fit the map and focus the selected idea. Positions save to the map and survive restarts; **Reset layout** (⟲) clears them for everyone after asking. Focus a node and use **Alt + arrow keys** for keyboard movement. **F2** or **Rename…** in its ⋯ menu renames a suggested idea; an explored one keeps its title. The **Dark mode** toggle switches between light and dark themes and remembers your preference.

Maps open around the starting idea. Automatic placement keeps connected branches close, with an irregular layout; saved manual positions take precedence. Clicking a node centers it and frames its parent and children. **Nearby ideas** also lets you step between parent and child branches. Dragging moves the node without recentering the camera.

For larger maps, use **Find an idea** to search titles and bring a node into focus. Press Enter to select the first result, or Arrow Down and Tab to navigate results. **Focus selected idea** returns to the current node; **Fit map** shows the entire constellation. Navigation does not queue research.

## Progress, briefs and history

Use the progress filters to find questions awaiting your answer, queued investigations, unexplored directions, and findings that need review. **Map brief** and **Branch brief** extract a compact account of recorded knowledge, uncertainty, and next directions; copy or download it as Markdown. Omitted records are counted, and stable IDs let an agent retrieve the details. A brief does not run new research or turn a provisional conclusion into an accepted one.

**History** is one slider over the map's past, oldest first. Each saved version is a step that previews the map exactly as it was saved, read-only, with **Restore this version**, a name, and **Undo last change**; **Ctrl+Z** or **⌘Z** outside a text field, or the ↶ button beside the save status, opens that undo with **Undo** ready to press. For a map whose growth starts before its first saved version, or that has none, the earlier steps show when ideas and connections were added, labelled "Additions only": they use current findings, status, and positions and do not claim to reconstruct prior content. Older missing dates appear as unknown. **Return to live** (or Escape) goes back to edit. Browsing history never writes or starts research.

## Changing finished work

Explored branches stay complete. Use **Add a direction** to grow a new branch. **Explore a changed premise**, in the idea's ⋯ menu with **Start a discussion**, creates a new investigation beside the original, starts it, and flags affected findings for review while preserving the original content.

**Try a different answer** explores another answer to a saved one as a new idea beside the original, started at once, and leaves the original as it is; making the new idea your current direction flags the findings that rested on the original answer.

On a finished branch, **Change answer** offers **Try it beside the original**, or **Restart from this answer**: after a preview, it saves a named checkpoint version, deletes the ideas below the branch and explores it again from the new answer. Restoring the checkpoint brings everything back. Questions and retries still continue unfinished work.

## Maps on disk and in Git

Maps live in `ideas/<map-id>/map.json`, with generated Markdown overviews and node documents alongside them. The JSON snapshot is authoritative. Reads are open; edits go through the app or its commands. A map survives browser/server restarts and does not depend on the originating chat. No Git operation that changes anything happens automatically.

The heading of an open map says whether its `map.json` is committed, saved locally but not committed, ignored, in conflict, or outside a Git repository. It checks with read-only Git commands that never stage, commit, fetch or change the index (the same ones that read the versions of a map to resolve a Git conflict in it), and only when the map opens, after you save, after a pull, or when you click the label. Hovering it shows the branch and how it compares with its upstream; Explore never fetches, so the remote may be newer.

`validate.mjs` (in the README's "Validate maps") checks every `ideas/map-*/map.json`, or only the folders and files you name. It reports:
- Git conflict markers, broken JSON, missing or mistyped fields, duplicate IDs, links and jobs pointing at ideas that no longer exist, and parent loops. These are errors.
- Generated views that are out of date. These are warnings; `--strict` makes them fail too.

It uses the same rules the server uses to open a map, plus checks the server does not need. Each problem names a code and where it is, never a value from the map. `--json` prints one JSON document. It exits 0 when everything is valid, 1 when a map is invalid, and 2 for a usage mistake. In an installed copy it is `.agents/skills/explore/scripts/validate.mjs` (or the host's own skill folder).

## Earlier designs

[Two standalone HTML snapshots](../prototypes/README.md) preserve the earlier Constellation study and original card map for comparison. Those files simulate research and reset on reload; `node scripts/verify-prototypes.mjs` checks them. Old `?variant=` links open the live workspace.
