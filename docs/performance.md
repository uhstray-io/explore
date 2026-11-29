# Performance on large maps

Measured timings and the limits they set. These are single local timings, recorded rather than asserted. The earlier larger-map trial is in [the history folder](history/large-map-baseline.md).

## Impact on large maps

Measured 2026-11-28 with Node v24.22.1 on synthetic maps built in memory. Each map is a four-child tree plus `depends_on` links between pseudo-random pairs, using a fixed seed so every run sees the same map. Two shapes were measured:
- **acyclic:** a later idea depends on an earlier one, as the Store's loop check allows;
- **any direction:** links in either direction, which a Git merge could leave behind.

Nothing was read from or written to `ideas/`.

| Ideas / dependency links | `impactIndex`, 5 runs (acyclic) | `impactIndex`, 5 runs (any direction) | One idea in full (`impactOf`) | High band (any direction) |
| --- | --- | --- | --- | --- |
| 500 / 500 | 1.0–2.4 ms | 0.9–2.6 ms | about 2 ms | 303 |
| 1,000 / 1,000 | 1.3–2.3 ms | 1.6–2.6 ms | about 2 ms | 581 |
| 2,000 / 2,000 | 2.7–4.4 ms | 3.0–4.8 ms | about 3 ms | 1,137 |
| 4,000 / 4,000 | 5.3–7.8 ms | 6.4–9.4 ms | 6–7 ms | 2,331 |
| 8,000 / 800 | 6.4–9.2 ms | 6.8–9.7 ms | about 11 ms | 878 |

- **Per map revision:** the index is computed once and cached per map object. Each idea's walk stops once its band is certain to be high, so the dense maps cost about what the sparse one does.
- **The one slow shape:** untouched suggestions never count toward the band, so a walk through them never stops early. With every idea an untouched suggestion and one link per idea, the review measured 30 ms at 500 ideas, 481 ms at 2,000 and 2.2 s at 4,000. With 3% of ideas explored, 4,000 ideas took 80 ms.
- **Memory:** the index added under 1 MB of heap. The first version kept every idea's full list; it took 2.8 s and 203 MB at 4,000 ideas (measured in review).
- **The overview:** with the High impact, still open filter and its context, it took 1–3 ms on every map above. Its rows come from the index.
- **Why the rows don't show the full sentence:** the full sentence for every listed idea took 7 s at 2,000 ideas and 50 s at 4,000 (any direction). So the rows give the reason, and the sentence stays in the inspector.

These are single local timings, recorded rather than asserted, as the issue asks.

## Writing the views (CORE-2, #193)

Node views no longer carry the map revision, and a save writes a node view only when its text changed. `README.md` names the revision and is written last, every time. Measured 2026-11-28 with Node v24.22.1 on Windows, in a scratch folder under `.test-output/` inside a OneDrive-synced checkout, so absolute times are noisy. The fixture is a four-child tree whose ideas each hold a premise of about 4.75 KB. Each figure is the median of seven runs: rendering every view (`renderViews`), writing them (`project()`, rendering included) when the views are already on disk, and a whole `position` action (read, save and views). "Before" is `main` at `e200fef`.

| Ideas | `renderViews` before / after | `project()` before / after | `position` action before / after | Node files written by a `position` save, before / after |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 0.8 / 0.7 ms | 34.0 / 2.5 ms | 48.5 / 16.4 ms | 100 / 0 |
| 500 | 5.8 / 4.0 ms | 176.7 / 11.5 ms | 222.3 / 93.1 ms | 500 / 0 |
| 2,000 | 76.5 / 13.4 ms | 1,083.6 / 27.8 ms | 1,377.0 / 183.6 ms | 2,000 / 0 |

- **What `project()` keeps:** the text it last wrote for each view of each map, so a save compares strings rather than reading files. Without that record (the first write after the server starts, after a change from outside Explore, or after a failed write) it compares with the files on disk, which also replaces views an older Explore stamped with a revision.
- **Rendering:** each idea's links were found by scanning every link in the map, so rendering grew with ideas times links. They are now gathered once, which is the `renderViews` change above.
- **What is left of a `position` save** at 2,000 ideas is reading, checking, hashing and writing `map.json`, outside this issue.

These are local timings, recorded rather than asserted, as the issue asks.

## Checking for parent loops (CORE-16, #206)

`validateMap` runs on every map read. Its parent-loop check walked every idea's ancestors to the top, so a deep map cost ideas × depth. It now remembers, for each idea, whether walking up ends at the top, so every idea is visited once. Measured 2026-11-29 with Node v24.22.1 on Windows: the median of seven `validateMap` calls on a straight chain of ideas, "before" being `main` at `2a68fe5`.

| Ideas in one chain | Before | After |
| ---: | ---: | ---: |
| 1,000 | 12.5 ms | 2.8 ms |
| 5,000 (the import limit) | 335.0 ms | 15.8 ms |

The 5,000-idea figure after the change is the whole validation, not only the loop check. `tests/validate.test.mjs` asserts a generous 200 ms so a slow CI runner does not fail it.

## Idle agent polls and the map list (CORE-4, #195)

While an agent listens, `next --wait` asked the Store for work every 500 ms (since #151 it asks again only after a saved change, or every 5 seconds as a backstop), and every open tab lists the maps every 2.5 seconds. Each did a full read of every map: decode, validate and hash. The Store now keeps what the list and the search for queued work need from each map, keyed by its `map.json`'s size, modification time in nanoseconds and inode, and reads a map again only when one of them changed (or after it saved the map itself). The search for queued work also runs outside the queue every change waits in, so a listening agent no longer holds up the user's actions. Measured 2026-11-29 with Node v24.22.1 on Windows: the median of five calls after the first, with no work queued, on maps whose ideas each hold a premise of about 1.9 KB. "Before" is `main` at `2a68fe5`.

| Workspace | `list()` before / after | idle `claim()` before / after |
| --- | ---: | ---: |
| 10 maps × 500 ideas | 67.9 / 2.9 ms | 66.5 / 2.4 ms |
| 20 maps × 250 ideas | 66.4 / 2.7 ms | 68.5 / 2.2 ms |

What is left is listing the folder and one `stat` per map. A map changed on disk (a pull, a branch switch) is read and adopted on the next poll, as before.

## How much Undo depth large maps keep (CORE-9, #200)

Version files are now compact JSON; `map.json` stays pretty-printed for readable diffs. Unnamed versions are capped at 50 and 16 MiB per map (`versionLimits`), and on large maps the byte cap decides. Measured 2026-11-29 with Node v24.22.1: a four-child tree whose ideas each hold a premise of about 1.9 KB, saved once and then given 12 `suggest` actions. "Before" is `main` at `2a68fe5`.

| Ideas | Versions kept, before / after | Newest version file, before / after |
| ---: | ---: | ---: |
| 500 | 6 / 7 | 2,480,615 / 2,376,018 bytes |
| 2,000 | 2 / 2 | 9,893,117 / 9,491,520 bytes |

This text-heavy fixture shrinks by about 4%, so a 2,000-idea map still keeps only two unnamed versions: Undo reaches one change back. A structure-heavy map shrinks more: the review measured 29% on the `review-demo.mjs` map. Named versions are kept whatever their size. Leaving `history` out of versions would save more, and is the owner's decision.

## Constellation layout time (UICODE-2, #215)

`constellationLayout` relaxed the map by comparing every pair of ideas in each of its 155 passes, so its cost grew with the square of the map's size. The passes now find close pairs through a grid of 72-pixel cells rebuilt each pass, and the placement search starts a sibling one ring inside the ring its previous sibling landed on, since the rings inside that are already full. Measured 2026-11-29 with Node v24.22.1 on Windows, on four-child trees with `view: null`, three runs each in one process. "Before" is `main` at `5be6b3a`.

| Ideas | Before | After |
| ---: | ---: | ---: |
| 500 | 143–167 ms | 24–29 ms |
| 1,000 | 586–632 ms | 69–76 ms |
| 2,000 | 2,297–2,375 ms | 178–187 ms |
| 4,000 | 8,859–9,210 ms | 544–560 ms |

The layout is not identical to the one before: placement and the order of the separation pass changed, so ideas sit a little differently. `tests/graph.test.mjs` checks that a 2,000-idea tree lays out the same way twice and that no two ideas other than the root end closer than 57 pixels.

These are local timings, recorded rather than asserted.
