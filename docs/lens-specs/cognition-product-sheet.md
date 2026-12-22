# Mind of Concord — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** open up Concord's own mind for the people who use it: why it gave this answer, what it drew on, what it has learned and from whom, how to correct it, and an honest card that says what it is and what it is not.

## 0. Intake

Lenses merged in: `cognition` (home), `metacognition`, `metalearning`, `understanding`. Pieces sent here by other sheets: organ's self-model panel, the system affect engine, and Concord's own AI council.

**Main finding: two kinds of "mind" are mixed together.** Most of what these four lenses ship is a tool for a **person's own** thinking and studying (a question log, a decision journal, flashcards, study plans, linked notes). Only a smaller part shows **Concord's own** mind, and much of that part is unmounted, pooled across users, or made of fixed numbers. This app is the second kind. The person tools move to the apps that already do that job.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| cognition | 11 in `domains/cognition.js` plus 2 in `server.js` (`understand`, `live_understanding`). Old console components also call `hlr` (5), `hlm` (9), `breakthrough` (7), `forgetting` (7) | **Keep** `driftAlerts`, the trace store (`exportTrace`, `listExports`, `getExport`, `updateExport`, `deleteExport`) as "saved explanations", `entityStoreSummary`, `hlm`, `breakthrough`, `forgetting`. **Move** today's page, a personal question log, to Research as an open-questions list. **Demote** HLR's seven modes and `compareModes` / `recommendMode` to an operator view labelled "rule templates" (see Fix before ship), or drop them |
| metacognition | 17 in the domain plus 16 in `server.js` | **Move** the person's decision journal, calibration report, reflection prompts, bias checklist, strategy library, accuracy and streak, and the arXiv feed to Research as a Thinking room (`lens-status.ts:255` already sends metacognition there; the owner may prefer Mind). **Drop** the pooled predictions store (`predict`, `predictions_list`, `blind_spots`, `introspect`, `adapt_strategy`, `adjust_confidence`) until a system path records Concord's own predictions; then rebuild it here as "Concord's calibration" |
| metalearning | 29 in the domain plus 13 in `server.js` | **Move** flashcards (`srs*`) onto the `srs` app's engine and plans, goals, strategy experiments and the study journal to Education's carrel. **Move** `strategySelection`, `transferAnalysis`, `performanceProfile` (machine-learning algorithm pickers) to Analytics, which takes `ml`. **Drop** the `server.js` strategy registry: nothing in Concord reads it outside its own macros |
| understanding | 33 in the domain (19 notes actions, 14 engine wrappers) plus 17 in `server.js` | **Keep** the understanding engine (`compose`, `engine_list`, `get`, `record_evidence`, `evaluate_promotion`, `lineage`, `consolidation_candidates`, `evolution_stats`): it is Concord's real compounding knowledge, ticked by the heartbeat (`server.js:22877`). **Merge** the notes workbench (Notes, Outline, Review, Graph) into Research's linked notes, which already does the Obsidian job |
| organ (part) | `SelfModelPanel.tsx`, `/api/growth/organs`, `/api/growth/status` | **Keep** the organ registry (name, purpose, what it depends on). Show no maturity or wear number until it measures something (see Fix before ship) |
| affect (part) | ATS: `/api/affect/state`, `event`, `policy`, `reset`, `events`, `health`, `/api/affect/system` | **Keep** the policy view: how Concord's style, caution and depth are set right now and the rule that set them (`POLICY_DERIVATIONS`). The person's mood check-ins go to Mind |
| council (part) | `BrainCouncil`, `CouncilVoices`, `CouncilTheaterPanel`, `GovernanceVotingPanel`, `/api/council/deliberate`, `/sessions`, `/voices`, `council.vote`, `tally`, `reviewGlobal` | **Keep** as the Council room: each brain's own words on a question or a DTU promotion, and the promotion ballot |

**Count change: none.** metacognition, metalearning and understanding were already off the shelf in the merge map, so sending their person tools to Research, Education, `srs` and Analytics moves parts of lenses, not lenses. The map stays at 164. Two nearby pieces should come here too, also without a count change: attention's Emergent desk mounts a second forgetting panel (`components/attention/EmergentDeskPanel.tsx:87`), and the reflection and cognitive-replay lenses should be checked for the same split.

**Fix before ship:**
- **The home page is not this app, and its doc says otherwise.** `app/lenses/cognition/page.tsx` is a personal question log. The capability map's "five tabs" console (`ReasoningPanel`, `TopologyPanel`, `BreakthroughPanel`, `ForgettingPanel`, `DriftPanel`) is not imported anywhere. Its "~95% parity" line must go.
- **HLR is not how Concord answers.** `emergent/hlr-engine.js` says "All reasoning is simulated deterministically (no LLM calls)". Its steps are templates with set confidences: "Assume X is a well-defined subject" at 0.3, times 0.9 per step, fixed 0.6, 0.5, 0.45 elsewhere. `compareModes` crowns a "higherConfidence" mode by comparing those constants. Never show it as Concord's reasoning.
- **`recommendMode` "confidence" is keyword hits divided by 4** (the word "like" anywhere votes analogical). Call it a keyword match or drop it.
- **User id from the request.** `hlr.run` passes the request body straight to `runHLR` (`server.js:22601`), which stamps `input.userId` as the owner. `understanding.promoted_by_composer` (`server.js:22798`) also reads `userId` from input.
- **One member can read another's data:**
  - `hlr.trace` and `hlr.list_traces` through lens run have no owner filter, so every user's questions are listed. The REST routes filter with `projectReasoningTraces`; the macros do not.
  - metacognition predictions carry no user id. `predictions_list` is `public: true` (`server.js:19081`) and returns everyone's; `resolve_prediction` and `prediction_delete` have no owner check.
  - metalearning `list_strategies` (`server.js:19211`) returns every member's strategies with owner ids; `record_outcome` and `adapt` change anyone's.
  - The understanding engine has no owner column: `engine_list`, `get` and `lineage` return every row, and `compose` with a `subjectId` reads any DTU from `STATE.dtus` whatever its owner.
  - `/api/affect/state`, `/policy` and `/events` read any `?sessionId=` (`server.js:71637`). Writes are guarded by `atsWriteSession`; reads are not, and `user_<id>` ids are guessable.
  - `/api/council/sessions` and `/sessions/:id` (`server.js:76811`) have no sign-in check and return every member's question with each brain's answer.
  - `chat.feedback` (`server.js:33756`) takes `sessionId` from input with no access check and copies 200 characters of that session's prompt into the shared experience log.
  - Inference: `fetchPublicDTUs` in `lib/inference/context-assembler.js` reads any DTU by id with no visibility filter despite its name. If `dtuRefs` can come from the caller, a private DTU reaches the model's context.
- **Pooled numbers shown as personal.** Blind spots say "Your record in X is 3/5" but come from every member's predictions pooled. The tab is called "Self-Awareness". No code records Concord's own predictions, so "Concord's calibration" does not exist yet.
- **Understanding "confidence" is a source mix, not evidence:** the average of fixed per-source values (machine 0.9, core 0.8, tags 0.7, human 0.5) minus penalties (`lib/understanding-engine.js:91–109`).
- **Organ numbers measure nothing per organ.** `kernelTick` (`server.js:89309`) moves every organ by the same fixed steps on every event (damage +0.01 per error, maturity ±0.002). `bioAge`, `telomere`, `epigeneticClock` and `proteomeShift` are metaphors that start at constants. `/api/growth/organs` has no sign-in check and returns each organ's last 20 events with their `meta` (inference: meta can carry user ids).
- **Affect labels overclaim.** `/api/affect/system` reports `avgFrustration` and `avgCuriosity`, which are negative valence and arousal renamed. ATS "trust", "fatigue" and "agency" are moved by API response codes; say so.
- **Council numbers.** An offline brain shows "using heuristic" but none runs; it enters the tally as abstain at a made-up 0.3 (failures 0.2 and 0.1). The session "confidence" is the absolute weighted score. `council.vote` takes the voter from the request's `persona` (`server.js:48079`). Council voices never read the proposal's words: each starts at 0.5 and moves by caller-sent score fields and fixed per-voice multipliers.
- **System switches open to any member.** `forgetting.run`, `threshold` (`server.js:23379`), `protect`, `unprotect`, `hlm.run` and `breakthrough.research` / `add_seed` have no role check in the handler, and I found no admin gate on these domains. Forgetting candidates list summaries of any DTU.
- **Shared chrome.** metacognition mounts `RealtimeDataPanel`.

Duplicates: three trace stores (HLR's in-memory map, `cognition_traces`, the inference span ring); two prediction stores (the person's journal, the pooled store); five spaced-repetition engines (metalearning, understanding's review queue, education, `srs`, linguistics); two notes systems (understanding, Research); `understanding.list` and `get` registered twice with different meanings; two forgetting panels; two `BrainPoolStatus` components (cognition, expert-mode); two strategy libraries; two journals; two arXiv feeds.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Member who chats | Perplexity sources, Facebook "Why am I seeing this?" | See why Concord gave this answer | An answer in Chat that looks off | Decides whether to rely on it, and cites the real sources | The panel's brain, model, sources and tools match that turn's message meta and spans; no one else's private DTU appears |
| Member who chats | ChatGPT thumbs and "what was wrong" | Correct a wrong answer | A wrong date in an answer | The correction is on record under their name | Correction stored with their user id; shows in "What you taught Concord" with its date |
| Member who publishes DTUs | Google My Activity, Spotify "your data" | See what Concord learned from me | Twenty published DTUs | Knows which were used in answers and promoted | Per-DTU use and promotion counts that match the learning logs; can contest a promotion |
| Member who disagrees | Wikipedia talk page, Community Notes | Contradict something Concord understands | An understanding they know is wrong | The understanding shows the contradiction and its status | `record_evidence` stored with their id; consistency and promotion state update from the server |
| Operator (owner, admin) | LangSmith, Weights & Biases traces | Find why an answer failed | A member's report with a time | The cause named and a fix filed | Trace by inference id: brain, model, fallbacks, tools, tokens, latency, failure span |
| Operator | Grafana alerts, a release checklist | Keep the mind healthy | A normal morning | Drift handled, nothing forgotten by mistake | Drift alerts reviewed; forgetting candidates protected or released; council sessions read |
| Evaluator (investor, journalist, researcher) | Anthropic model cards and system cards | Understand what Concord is | A link | A shareable card they can quote | Signed-out card; every figure has its source and date; limits listed |

Real devices and outside services: a phone at 390 px from inside Chat; the operator on a laptop. The models that answer (hosted or self-hosted) are named from the span's `modelUsed`, never typed by hand. The owner decides whether members see model names (`authenticatedBrainStatus` hides them from members today).

Won't do: show "consciousness", "feelings" or "self-awareness" scores (the app says "Concord does not measure feelings; these are settings computed from events"); claim a correction retrains the model ("Your correction is recorded and used in Concord's learning logs; it does not change the model's weights"); show any user's private data to another; payments wait (money work is off).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Why · open | "Why this answer" from any chat turn | Must | brain, model, mode, sources with links, tools, tokens, latency, fallbacks, time | none | **new** `mind.whyThisAnswer` over message meta (`relevant`, `llmUsed`, `mode`) and `/api/inference/traces/:id` | values equal the turn's stored meta and spans |
| Why · sources | Sources that respect visibility | Must | open, private ("a private source of yours"), deleted since | none | **fix** `fetchPublicDTUs`, **new** DTU ids on the finish span | another account's private DTU never named or fetched |
| Why · save | Save and share an explanation | Expected | title, note, Markdown and JSON out | none | `exportTrace`, `getExport` | saved explanation reopens identical after restart |
| Correct · flag | Correct an answer | Must | up, down, what was wrong, the right answer | none | **fix** `chat.feedback` (own sessions only, actor from the session) | another member's session refused; correction shows under the caller |
| Correct · contest | Contradict an understanding | Must | confirm or contradict, evidence text or DTU | none | `record_evidence` stamped with the actor | contradiction moves consistency to "inconsistent" on the server |
| Learned · overview | What Concord learned | Must | retrieval hit rate, DTU use, novelty, promotions, by week | none | `/api/learning/dashboard`, `retrieval`, `utilization`, `novelty`, `evolution_stats` | each tile names its source and window |
| Learned · from whom | My contribution | Must | my DTUs used, cited, promoted, contested | none | **new** owner filter on utilization and `promoted_by_composer` from the actor | counts match the logs for that account only |
| Understands · browse | What Concord understands | Must | subject, consistency, evidence for and against, lineage | none | `engine_list`, `get`, `lineage` with **new** owner and visibility | a member sees public and their own rows only |
| Council · read | Council room | Must | each brain's own text, vote, stated confidence, offline shown as offline | none | `/api/council/deliberate`, `/sessions` scoped | offline brain excluded from the tally and named |
| Council · promote | DTU promotion ballot | Expected | for, against, reason, one vote per account | none | `council.vote` with actor id only | a `persona` field is ignored |
| Trust · card | Model card | Must | models in use, what is on and off, limits, data use, drift, last updated | Concord's own words, reviewed by the owner | `/api/brain/status`, `driftAlerts`, `forgetting.status` | signed-out link opens; every figure sourced |
| Trust · settings | How Concord is set now | Expected | style, caution, depth, the rule behind each | derivation text | `/api/affect/policy` (system session), `POLICY_DERIVATIONS` | values equal the policy endpoint |
| Operate · trace | Trace search | Must | inference id, time, brain, failed only, slow only | none | `/api/inference/traces` via `gateLogRead` | member sees own traces only |
| Operate · drift | Drift alerts | Must | severity, type, since, acknowledge | type explainers | `cognition.driftAlerts` | counts per severity match the feed |
| Operate · forget | Forgetting review | Must | candidates, protect, release, threshold, history | none | `forgetting.*` **admin-gated** | a member's threshold change is refused |
| Self · organs | Organ registry | Later | organ, purpose, depends on; numbers only once measured | none | `/api/growth/organs` signed in, meta stripped | no maturity number shown |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's A pitches: not The Cairn's stones, The Star Chart's night sky, The Margin's ink notes, The Notebook's ruled margin, Proof's ledger seal, or The Meeting Hall.

**A. The Open Caseback (recommended).** A fine mechanical watch turned over on a watchmaker's bench, its glass back showing the movement at work. Each answer is one beat you can stop and study under the loupe; the regulator arm is how you correct it; the service record is what it learned; the chronometer certificate is the model card.
- **Signature: the beat and the regulator.** When the server records an answer's finish span, the balance wheel ticks once and that turn's card gets its jewel. When the server stores a correction, the regulator arm moves one notch and a line is written into the service record. A failure span stops the wheel and marks that card "stopped". Nothing ticks or moves without the server's word.
- **Palette family:** rhodium silver plates with Geneva stripes, pale nickel, loupe-lens grey, deep charcoal bench mat; **salmon** (the muted pink-orange of a vintage salmon dial) as the only action colour, with charcoal text on it.
- **Type:** Marcellus for titles (engraved Roman capitals, like the writing on a caseback), Urbanist for controls, Sono for spans, timings and ids.
- **Check at pitch:** nearest colour neighbours are The Situation Room's coral (used only for live) and Chambers' brief-ribbon pink. Keep salmon muted and dusty, never hot pink or bright coral, and never use it for live states. Blued steel was ruled out because Agents pitches cobalt. Nearest concept neighbour is Agents' Loom, another piece of fine machinery; the Caseback is a single watch on a bench, silver not oak, and it beats rather than weaves. No gold, so it stays clear of the Auction House's brass and the Binder's gold.

**B. The Flight Recorder.** The orange black box and the investigator's bench: every answer has a recording you can play back after the fact. Signature: a recording seals when the finish span lands. Very apt for "why did it answer". Risk: its orange crowds Lab's flame orange, Podcast's signal orange and the Atelier's cadmium.

**C. The Seismograph Station.** A drum recorder tracing drift, affect settings and learning as ink lines. Signature: the pen marks only when the server logs an event. Good for operators; thin for a member asking about one answer. Risk: reads as an operations room, near The Situation Room and The Departure Board, and its paper strip sits near Analytics' Green-Bar.

## 4. First ten minutes and defaults

First open for a member who has chatted: "Your last answer, <time>": the brain and model, how many sources, the tools used, and **Why this answer** open below it, with **Correct this** beside it. A member who has never chatted sees: "Ask Concord something in Chat, then come back to see why it answered the way it did", a **Go to Chat** button, and the model card. First open for an operator adds the Bench: drift alerts, forgetting candidates and the last council sessions.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Correct this | "Correction to <answer start>" | down vote with text | What you taught Concord | the saved correction |
| Contradict | "Contradicts <subject>" | evidence, contradict | the understanding | its evidence list |
| Save explanation | the question's first 60 characters | saved explanation | Saved | the saved item |
| Ask the council (operator) | the question | deliberation | Council room | that session |
| Protect from forgetting (operator, or owner of the DTU) | the DTU's title | protection | Forgetting | the DTU's row |

Stock content: the model card's own text (what Concord is, which brains exist, what each does, what is not measured), a glossary of span fields, and drift type explainers. Empty states: Learned with no data says "Concord has not logged any learning events yet. They appear after answers are rated or DTUs are used." Council with no sessions says "No council sessions yet." Every number shows its source and time window; anything with no real source is not shown.

Selection rules: opening Why from Chat lands on that exact turn; the turn stays selected across rooms. Site music, banners and toasts stay quiet here.

## 5. Data, in and out, edges

Save: corrections and evidence are kept for the life of the account and deleted with it. Spans live in a 50,000-entry memory ring and are lost on restart, so Why falls back to the message's stored meta and says which parts are missing. Council sessions are capped at 50 in memory today; keep them in a table. A heavy chat day is about 200 turns; Why reads one turn at a time.

| In / out path | Round-trip test |
|---|---|
| Explanation out as Markdown and JSON | JSON back through `getExport` equals the stored trace |
| Model card as a signed-out link and PDF | figures match the live endpoints on the date printed |
| Corrections out as CSV | every row carries the member's id and date |
| Operator traces out as OTEL JSON (`otel-exporter.js`) | opens in a standard trace viewer with the same span count |
| Council session out as Markdown | each brain's text verbatim |

| Job | Edge case | Test or reason |
|---|---|---|
| Why | span ring cleared by a restart | shows stored meta, names what is gone |
| Why | the answering brain fell back to another | both named, fallback count shown |
| Why | a source DTU deleted or made private since | "removed since" or "now private", no content |
| Why | an anonymous chat session | only that cookie session's turns |
| Correct | rating another member's session | refused in words |
| Correct | the same answer corrected twice | second replaces the first |
| Learned | a member with no DTUs | "You have not published DTUs yet" |
| Council | a brain times out | named as offline, not counted |
| Forget | a protected DTU is a saved explanation's source | stays; the link holds |
| Card | no drift scan has run | says "no scan yet", no zero |

## Build plan

1. Owner picks the identity, approves the moves (question log and decision journal to Research, study tools to Education and `srs`, algorithm pickers to Analytics, notes into Research), and decides whether members see model names.
2. Privacy fixes first: owner filters on `hlr.*` macros, pooled metacognition and metalearning stores, the understanding engine, ATS reads, council sessions, `chat.feedback`, `fetchPublicDTUs`; actor ids from the session only; admin gates on forgetting, `hlm.run` and breakthrough writes.
3. Honesty fixes: retire or relabel HLR, `recommendMode` and understanding "confidence"; remove organ numbers and the frustration and curiosity labels; exclude offline brains from council tallies.
4. Build `mind.whyThisAnswer` from message meta and spans, add DTU ids to the finish span, and the "my contribution" filters.
5. Rooms: Why (the turn), Learned, Understands, Council, Card, and the operator's Bench. Thin page mount, one token file, no shared chrome.
6. Redirects: `/lenses/metacognition`, `/lenses/metalearning` and `/lenses/understanding` to their new homes or to the matching room here; no domain deleted.
7. Builder walk on a phone from Chat and on a laptop as operator, then a role walk with two accounts: a member checks and corrects an answer, the second account confirms it sees none of the first's data.

Reuse: inference spans and `gateLogRead`; message meta; `cognition_traces` for saved explanations; the understanding engine and its heartbeat; `/api/learning/*`; `driftAlerts`; the forgetting engine; `BrainCouncil` and `/api/council/deliberate`; ATS policy derivations; the organ registry list; the lens kit's sourced numbers and honest states.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
