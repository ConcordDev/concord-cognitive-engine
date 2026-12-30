# Language — The Phrasebook dossier

## 1. Identity and approved look

Language is **The Phrasebook**: a pocket phrasebook/dictionary on onionskin
pages, typewriter black, graphite pencil, and berry as the sole primary
action colour. Identity A was picked by maintainer on 2026-12-22 and the concept
(`concept-phrasebook.webp`) was **approved on 2026-12-22 09:00 ET**.
The concept is a layout target only — its invented avatar, version wordmark,
ghost fragments, garbled IPA, character count and progress numbers are not
data and are not reproduced.

Signature moment: **pencil to ink**. Machine output, imports, dictionary
suggestions and unconfirmed operator entries stay pencil grey and labelled
“suggested — not confirmed yet”. A phrase inks only when the user confirms it
and the server stores that confirmation; a card shows mastered only at
Leitner level 5 from graded reviews. Machine output never inks itself.

Rooms, once each: **Learn · Cards · Translate · Lexicon · Progress**.

No new font was added. The approved look names Gentium/Noto faces; this build
uses existing system serif, sans and mono stacks rather than claiming fonts
that are not loaded. Adding the named faces, if wanted, belongs with the
frontend font list in a later pass.

## 2. Product job and standalone use

A learner who has never heard of Concord can choose their language and the
language they are learning, keep aligned phrase pairs on a two-page spread,
confirm the wording they trust, review inked phrases and lexicon words as
cards, translate or hand-write a segment in pencil before confirming it,
keep decks and saved words, and see weekly progress derived from graded
reviews.

The route remains `/lenses/linguistics` because that is the existing app
route and domain. The manifest label/tier/icon and any Language-vs-Linguistics
renaming are held for the Home pass; no shared menu, top bar, Home, manifest
or shared hooks were touched.

## 3. Data model, provenance, and legacy preservation

The redesign adds `phrase-*` macros in `server/domains/linguistics.js` on the
existing linguistics state. Per user, a phrasebook record holds settings
(my/target language names and optional codes, weekly review goal), phrases,
pencil segments, a graded-review log and Calendar receipts. Existing legacy
vocabulary and decks in `STATE.linguisticsLens` read through Lexicon and
Cards; grading a legacy word updates that same record.

Phrase fields carry source/target text and languages, optional IPA, example
and note, pencil/ink state, source kind (`operator`, `machine`,
`machine-confirmed`, `import`), confirmation time, Leitner level/due and
review counts. Blank IPA/example/note remain null. Phrase audio is null;
device voice is labelled as device voice, never as a native recording.
Legacy stored audio is not presented as verified pronunciation in this
surface.

Counts reconcile on a stated basis: phrases count phrasebook entries split
by pencil/ink state; vocab and decks are older lexicon records counted
separately; due/mastered count review cards (inked phrases plus vocab with a
recorded meaning) by Leitner level, with mastered at level 5 only.
Vocab without a meaning is held from cards, counted separately, and
never counts as mastered in the lexicon or its deck. Weekly progress counts graded
review events in the last seven days including today; accuracy is
Good/Easy over graded reviews and is absent until reviews exist.

Old linguistics notebook, analysis, lookup, learning and workbench panels
remain in `components/linguistics/` unmounted for this redesign. Their
records are preserved where a surface is unsurfaced below; the route shell
names them do-not-rewire so wrong-analysis and gamification surfaces do not
return by accident.

## 4. Honesty, privacy, and safety boundaries

- Settings require two different operator-chosen languages. Language codes
  are optional and validated; nothing is assumed from locale. The weekly
  goal is an operator-chosen review count, not a proficiency claim.
- Adding or editing a phrase returns it to pencil. Duplicate source phrases
  are refused so one source does not silently carry two competing confirmed
  translations. Cross-user phrase access is refused by per-user records.
- Machine translation is attempted only through the existing
  `translation.translate` dispatch. If it is absent, fails or returns empty,
  the result is explicitly unavailable and nothing is fabricated. Successful
  machine output is stored as a pencil segment with model/source kind and
  the real source character count; it becomes a phrase only after user
  confirmation, recorded as `machine-confirmed`.
- A manual segment may be saved with a blank target as a draft, but a blank
  target cannot ink. Discarding a segment inks nothing.
- Cards are built only from inked phrases and lexicon words with a
  recorded meaning. Pencil phrases and meaning-held words are refused as
  cards, and the server refuses grading a held word or a card that is not
  due yet (Again stays due) — in the Phrasebook and in legacy
  `vocab-review` alike, so progress cannot be inflated by repeat grading.
  Again returns to level 0, Good advances one level, Easy two, capped at
  level 5; due dates use the existing review intervals. Editing a
  phrase's wording, or a word's meaning, resets its level, due date and
  review counts: mastered is earned on the current wording, while past
  graded events remain in the weekly log as history. A held word gains a
  meaning (or is deleted) inline in Lexicon and then joins the due queue.
  Progress shows recorded reviews only — no streak punishment, points,
  badges or invented fluency score.
- Manual lexicon entry does not auto-fetch or invent a definition. The
  external dictionary lookup is labelled an external source suggestion in
  pencil; copying it into the form does not save it until the user reviews
  and saves. Lookup failure is stated plainly.
- IPA is operator/source-entered or absent. It is never generated here.
  Examples are operator/source text or absent.
- Export carries provenance and keeps pencil entries labelled suggested.
  Import lands phrases in pencil, dedupes by source phrase and names
  rejected rows; counts reconcile to the rows sent, including rows past
  the 500-row cap and non-string fields, which are rejected by row rather
  than coerced or silently dropped. A segment over 500 characters refuses
  to ink rather than truncating silently; it stays in pencil. No payment,
  identity or secret fields are part of the phrasebook record or export.

## 5. Ecosystem connections

Counted connection: **Calendar**. “Add review to Calendar” calls the existing
`calendar.events-create` dispatch with a dated review block carrying a
stable description marker, stores the returned event id and marker, and
dedupes by date plus title on repeat send. Heal verification searches by
title and by marker (legacy links by their description line): absence is
proof of deletion only when every search is conclusive (`total` reported
and within the returned page), so a renamed event or a truncated search
page keeps the confirmed link instead of duplicating it; a truly deleted
event heals to exactly one. Absent or failed dispatch is explicitly
record-only. No push reminder is claimed.

Link-only, labelled and not counted: Messages partner practice (nobody is
contacted from Language) and Reading Room. Local word lists are the Lexicon
decks plus the provenance export; no sync or saved-on-device claim is made.

Translation remains its own app. Language does not copy its store; machine
output crosses only through the existing dispatch into a pencil segment, and
the user’s confirmation is the transfer into the phrasebook.

## 6. Unsurfaced and unbuilt, named

Unsurfaced with records preserved where they exist: text sentiment,
morphology, frequency/readability analysis panels; generated quiz; points,
badges and streak gamification; Datamuse/pronunciation/etymology/context
panels beyond the labelled dictionary lookup; notebook analyses, grammars,
corpora and translation artifacts from the old linguistics shell.

Unbuilt, named in the UI footer: generated word lists or IPA, native-speaker
audio recordings, partner matching or messaging sends, signed-out phrasebook
sharing, document/subtitle translation, glossary/translation-memory sync,
deck sharing to another account, and Anki/CSV deck round-trip beyond the
phrase JSON/CSV import and JSON export provided here.

Held shared items: manifest label/tier/icon and Language naming for the Home
pass; concept picture binary for a later PR (`concept-phrasebook.webp` in the
approved-looks package); named Gentium/Noto font loading if maintainer wants it,
with the frontend test font list updated in that same pass.

## 7. Verification

Figma refine (lens 4/50, 2026-12-26): archetype **Learning Path &
Assessment** (already in Figma foundations Layer 2; fit earned — choose a
pair, collect, confirm pencil-to-ink before drilling, spaced review graded
again/good/easy, progress from graded events; Task Workspace date-filing,
Records custody, Private Page reflection and Creative production each
distort it). Section "04 Language — Phrasebook" in "Concord Lens Archive
Refinement" (desktop 1440, 390, states; illustrative labelled). Standing
checks fixed with fail-before pins: civil-valid dates (2026-02-30 refused,
board today falls back), import null/non-object rows rejected by name with
no partial crash, phrase-confirm idempotent, legacy vocab-add ghost deck
refused before save, deck-import non-string words skipped, vocab without a
meaning held from cards and counted (`cardsHeldNoMeaning`), generic shell
export provider now carries own settings/phrases/segments/words/decks/
review-log/calendar-links/progress exactly once with `excludeStateLeg`
(other user absent; no sharing surfaced, so no other-person ids to mask),
Calendar link verifies the event still lives via events-search and
recreates exactly one if deleted, every frontend call is an inlineError
spec with humanised refusals.

AUDIT-1 pass 2 (SEND BACK P2x5 P3x2, fixed with fail-before pins):
held/not-due grading refused in `phrase-grade` and legacy `vocab-review`
(progress unchanged, Again stays due); edited mastered wording resets
level/due/review counts (weekly log retained as history); import
truncation past 500 and non-string fields rejected by row with counts
reconciling to the total sent; Calendar heal exactly-one under rename,
truncated search (`total` honoured) and true deletion via a stable
description marker; Lexicon inline edit-meaning/delete so a held word
joins the due queue, with deck/lexicon mastered aligned to the
recorded-meaning basis; segment confirm refuses over-500-char source
instead of truncating; §3 basis wording corrected.

Pins-first server honesty suite:
`server/tests/linguistics-phrasebook-honesty.test.js` — 19 tests covering
settings/isolation, pencil-to-ink and edit-returns-to-pencil, duplicate and
blank-IPA honesty, machine segment/unavailable/confirm, manual blank-target
refusal, Again/Good/Easy Leitner/mastered/progress reconciliation, legacy
vocab/deck read-through, and Calendar dedupe/absent honesty plus
export/import.

Frontend suites: `linguistics-phrasebook.test.tsx` (spread pencil/ink, rooms
once, cards source/mastered, translate segment provenance, lexicon/progress
counts), `linguistics-lens-states.test.tsx` rewritten to the Phrasebook
four-state contract, and the existing linguistics a11y/open-text/notebook/
remainder suites updated only where the old page contract changed.

Live proof is recorded in `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md`
with exact walk/test counts, screenshot paths, base/head and held items.
Readiness remains **Not ready** until a later push choice after Home/stack
clears, maintainer merges/deploys, and an independent live second walk passes on
desktop and fresh-load 390px.

## 8. Product Standard classification

Classification: **standalone language-learning phrasebook, record only**. One
identity, rooms once, sole berry action colour, honest empty and pencil
states, server-confirmed ink/mastery signatures, traceable counts,
provenance on export/import, named unsurfaced substrate, and no invented
translations, IPA, audio, definitions or fluency claims. It is not a
certified translator, native-speaker course, messaging/partner service or
linguistic analysis authority, and must not be described as one. Final
classification for release remains **Not ready** pending merge, deploy and
independent live proof as stated above.
