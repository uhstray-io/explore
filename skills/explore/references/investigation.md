# Investigation packets and optional result fields

Read this when the packet's `instruction` and `resultFormat` leave a question open about an optional result field (options and a recommendation, claims, limitations, a hypothesis, assumptions) or about what a packet field (`goal`, `scenario`, `project`, `questionFeedback`, `selected.userNotes`, `context`) means. The core result format is in [the bridge reference](bridge.md).

## Comparing options and other optional fields

When the branch is really a choice, a result can also compare options and recommend one. All of these are optional and need each other:

```json
{
  "options": [
    {"id": "hands-on", "title": "Hands-on session", "description": "What it involves.", "fit": "When it is the better choice.", "pros": ["…"], "cons": ["…"], "suggestedAnswer": "A first-person draft the user may adopt."}
  ],
  "optionsLimit": "Only with exactly one option: why there is no real alternative.",
  "recommendation": {"optionId": "hands-on", "rationale": "Why.", "mainTradeoff": "What it costs.", "reconsiderIf": "What would change it."}
}
```

Give 1–4 options with unique `id`s (a letter, then letters, digits, `_` or `-`; at most 32) and titles that differ. Limits: title 150, description 600, fit 400, at most 4 pros and 4 cons of 240 each, suggested answer 1,000. With options, a recommendation is required: an existing `optionId` with `rationale` (800) and `mainTradeoff` (600), and optionally `reconsiderIf` (600); or `optionId: null` with `missing` (600), which is "No recommendation yet". A current result replaces the idea's options; a result without options clears them. The whole result must stay under 150,000 characters.

List the few statements that matter for the decision in optional `claims` (at most 12; an empty list means none): `{ "id": "offline", "text": "The statement", "support": [{ "source": "https://example.org/a", "passage": "A short quotation (about 25 words) or close paraphrase", "locator": "Section or page" }] }`. `id` follows the option-id rule; `text` at most 500 characters; `support` 0–3 entries, each citing a `url` from this result's `sources` (which must then be distinct), `passage` 400, `locator` 120. Empty `support` means support unknown. A result without sources is shown as reasoning, never as verified. A later result replaces an idea's claims; a revised premise clears them.

When the map has a mode, objective or success criteria, every packet carries `goal`: `{ mode, modeFocus, objective, successCriteria }` with only the parts that are set, each text shortened past 1,200 characters. It is never trimmed for the budget; see exploration.md for how to use it. Project context (the `project-brief` job) is the one kind of work without it. `read --map` and the brief return `goal` too, `null` when nothing is set.

Work on a what-if alternative, or anywhere below one, carries `scenario`: `{ role: "alternative", question, originalAnswer, alternativeAnswer, preferred }` (`preferred` is the id of the user's current direction in that group, or null). Explore as if the user had answered that way, without treating it as their current direction unless `preferred` names it. Work on an original, or below one (for the first idea, only its own work), whose group prefers an alternative carries `scenario` with `role: "unchosen"` and that alternative's answers: it rests on an answer the user has not chosen, so never present it as their current direction. The question is shortened to 300 characters and each answer to 600. A context idea in such a group carries `scenario`: `preferred`, `unchosen`, or `alternative` while none is chosen; the original with none chosen is the user's actual answer and carries nothing.

When the user has approved their project context, an investigation packet carries `project`: `{ facts, inferences, statements, changedFiles, omitted }`, within about 3,000 characters (the user's statements first, then facts, then inferences, with the rest counted in `omitted`). Facts are `{ id, section, text, file }` quoted from the user's files; `fileChanged: true` marks one whose file changed since the brief, which is then unverified. `statements` are the user's own words; `inferences` are an earlier reading, not facts. A question one of them prompted names it in `factIds`. A draft brief is never sent.

When sources disagree or evidence could not be found, record it in optional `limitations` (at most 8):

```json
{
  "limitations": [
    {"id": "price", "kind": "conflict", "summary": "The two price sources disagree, and the choice depends on it.", "nextStep": "Ask the vendor for a written quote.", "sources": ["https://example.org/a", "https://example.org/b"], "optionIds": ["buy"], "blocksRecommendation": true}
  ]
}
```

`kind` is `conflict` (sources disagree; cite at least two) or `missing-evidence` (looked for, not found; sources optional). `id` follows the option-id rule and is unique; `summary` at most 600 characters, `nextStep` 400. `sources` must be URLs from this result's `sources`. `optionIds` (0–4) names options in this result; empty means the whole branch. `blocksRecommendation: true` needs options and a recommendation with `optionId: null`. Any other value rejects the whole result. A later result replaces an idea's records and a revised premise clears them, so when a continuing branch's packet lists `selected.limitations` (and `selected.options`), resend in full the ones that still hold. The packet shortens them: read `--section limitations` (and `options`) for the full records first.

When the selected idea is a hypothesis (`selected.kind` is `hypothesis`; `selected.hypothesis` holds its `test`, recorded `outcome` and `proposed` outcome), you may return `hypothesis: { test, outcome, rationale }`: the smallest test that could refute the claim (at most 2,000 characters), and an outcome you propose, `supported`, `refuted`, `inconclusive` or `null` when the test needs something only the user can do, with a `rationale` (at most 1,500 characters, required with an outcome). On any other idea the field rejects the result. Your outcome is kept as a proposal, and a later result without `hypothesis` clears it, so resend it while it holds. The user's outcome is their answer to one question: until "What did the test show?" has been asked on this idea, end with exactly that question, with options `supported`, `refuted` and `inconclusive` whose `suggestedAnswer` starts with Supported, Refuted or Inconclusive, and a `recommendation` with `optionId: null` and `missing` naming the test, unless your evidence already settles it (a result that would finish the hypothesis without it is refused; one that asks other questions first draws a warning). Saving it for later keeps the hypothesis waiting until the user answers, once they have run the test: nothing else the user does on it queues work before then. `selected.hypothesis.outcome` is read from that answer, or from an outcome recorded on an older map.
Record the key interpretations the finding rests on without proof in optional `assumptions` (at most 8): `{ "statement": "Volunteers sync once a day.", "wouldChangeIf": "Field reports show weekly syncs." }`, each field required and at most 600 characters. They belong to the findings like `claims`: a new result replaces them, and a stale result keeps them only on its job. The packet carries them shortened as `selected.assumptions`; read `--section assumptions` and resend in full the ones that still hold. They appear in the user's assumptions register and the brief as unverified. Never list user preferences there.

Every investigation packet carries `questionFeedback`: up to 10 of the map's most recent questions the user rated, dismissed or replaced, with any reason (trimmed first when the packet is over budget), and `selected.dismissedQuestions`, which are never to be asked again.

## The user's notes

An idea can carry notes, the user's own words placed there from the inbox older maps had. A branch packet carries an idea's newest notes as `selected.userNotes` (within 1,500 characters, each at most 600 and marked when shortened, the rest counted in `omittedNotes`; `read --section notes` has them all): the user's context, not findings or answers.

## How context is chosen

In an investigation packet, `context` lists the root and each idea on the path down to the selected one first, in that order. When room is short they are shortened, then cut to the bare idea (title, state and reasons); only when even that does not fit are the path's ideas farthest from this one left out, never the root, with reason `path`. Then come other ideas ranked by relevance, each with `reasons`: explicit prerequisites (reached through `depends_on`, nearest first), other linked ideas (the reason says which link brought each in), ideas elsewhere whose latest answers share words with this branch, the original idea or the goal (those sharing the most words first), and any other idea with answers. Within each group, ideas whose answers are not yet Decided come first, then nearer ones in the tree. The user's question feedback gives way only to the path, prerequisites and linked ideas; answers from elsewhere take what room is left. An idea that does not fit is left out whole, so a smaller one after it can still fit, and is listed in `omitted` (`{ id, title, reason }`, where `reason` is `path`, `budget` or `limit`: the first 20 left out, path ideas first, as many as fit in the room left), with `omittedTotal` counting them all and `omittedContext` as before; a packet with nothing left out has neither. You did not read an omitted idea: use `read --node ID --section questions` when one matters. The matching is lexical, as `selectionPolicy` says: it misses synonyms and short words, and works poorly in languages written without spaces; it is a heuristic, never proof of relevance. Answers from elsewhere are the user's statements, context for this branch; an unsettled one is never a decision, and a new answer elsewhere does not make your result stale. Work packets target fewer than 16,000 characters and node section responses are bounded as [reading.md](reading.md) describes; these limits do not measure total host context or vendor token costs.
