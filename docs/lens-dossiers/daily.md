# Daily — lens dossier

## 1. What it is
A private line-a-day diary: one date page with five ruled year slots, so
writing today means reading the same date in earlier years. Rooms:
Today · Browse · Year · Settings.

## 2. Identity
The Five-Year Diary (approved 2026-12-22): cornflower cloth cover,
cream deckle-edged page, sepia ink, brass-toned details, moss green as
the sole action colour (Save entry). No streak, no score, no quote wall.

## 3. Data and provenance
Entries are the caller's own records from both legacy stores (Studio
`dailyLens.entries` + Today-panel lens artifacts), read as one union and
labelled by source. Photos/voice upload real bytes via
`/api/artifact/upload` and are referenced as `/api/artifact/<id>/stream`
(source: uploaded); a pasted https URL is a recorded link, contents
unverified. Place is typed by the writer (opt-in, never tracked).
Weather is the writer's own words, or a named external source with the
time it was read — unsourced external weather is refused server-side.
Future and impossible dates are refused; Feb 29 pages read Feb 28 in
non-leap years, labelled.

## 4. Privacy, plainly
Private to the account; other accounts cannot read, search or export
entries (pinned). Stored on Concord's server, **not encrypted**. The
passcode hides the diary on this device only and is never called
encryption. Exports carry a diary-text warning and provenance. Prompts
are fixed words; entry text is not sent to a model in this lens.
Deleting an entry really deletes it.

## 5. Connections
Mind journal, Calendar, Darkroom photos and Files are link-only from
this surface and labelled as such; nothing is shared automatically.
Export JSON/Markdown downloads the writer's own entries; import accepts
a Concord diary export (or entries array), dedupes exact
date+title+body, and reports rejected rows with reasons.

## 6. Unsurfaced, named
Habits, focus sessions and reminders (Productivity's; saved records
still export via Settings → Export everything), quotes/ZenQuotes feed,
AI reflection/summaries, mood trend chart (recorded moods still show on
entries), journal rename/delete, delete-everything, Day One zip import
(JSON entries import works; photos inside a zip do not), printed books.

## 7. Held for PR/Home pass
Manifest/shared files untouched in this local build per Claude scope:
manifest label/tier and depth-badge caption still describe the older
Today/Studio/Inspiration surface and are owed in the Home/PR pass.
Concept picture to include in the PR when it opens (snapshot transport
is text-only; reference the approved-looks package / Mac zip).

## 8. Redesign record
Five-Year Diary built local-only 2026-12-23 (Tier 1 #1, PR held until
Home merges and the open stack thins to 3–4). Server diary layer:
`diary-page` (five slots, days-written dots reconciling, no streak),
`diary-import` (dedupe + rejected reasons), `diary-export` (JSON/
Markdown with provenance + warning), media URL validation with
uploaded/recorded-link provenance, place/weather provenance, future/
impossible-date refusal, heatmap anchored on the client's today,
lock-status honesty note. Proof on the exact final local code
(2026-12-23): server Daily suites 60/60 (10 new honesty pins), frontend
Daily suites 25/25, ESLint 0 errors on touched files, live dev-server
walk 23/23 with labelled TEST data (import/dedupe/rejects, draft
restore, photo+audio upload, save/edit/search/year, export download
content-verified, lock hide/unlock, journal create, delete, fresh-load
390px every room overflow 0, zero page errors). Full-repo `tsc` OOMed
at a 3 GB heap cap and is not claimed. Readiness stays Not ready until
push (after stack clears), merge/deploy and an independent live second
walk.

## 9. Figma refine record (lens 2/50, 2026-12-26)
Archetype: NEW "Private Page & Return" (reflective timeline) — Health/
records-timeline implies clinical metrics/streaks, Records & Readiness
implies custody stages/people, Creative implies production/publishing;
each alone distorts a diary whose purpose is write today, meet the same
date in earlier years, blank years fine, nothing shared. Added to the
Figma foundations archetype map; Daily section (desktop 1440 + 390 +
states) in "Concord Lens Archive Refinement"
(https://www.figma.com/design/XxzP5rS2X3ZCbgavqSBj1K), illustrative data
labelled. Five-Year Diary identity unchanged, not an Inheritance template.
Standing checks applied: no sharing/consent surface exists (lock
change/remove require the current passcode, pinned); generic shell
Export registers a provider (own Studio entries/journals/habits/
habit check-ins + diary-text warning) with excludeStateLeg so the raw
dailyLens leg — duplicates and the passcode lock record (hash/hint) —
never rides the same download, while older Today entries/sessions/
reminders ride the collector's owner-scoped artifact leg; entry-update
is now validate-then-mutate (a refused date/weather changes nothing,
fail-before pin); every Five-Year Diary call (import included,
AUDIT-1 P2-2) is inlineError via diaryRun with humanised refusals
(no raw error-code shell toast on this surface); days-written
dots/caption, browse and year counts reconcile from saved entries only. Main since the archive
base preserved: riskCheck riskFlag on entry create/update and
mood-null-clears. Record only; manifest/Home label still held (§7).
Readiness stays Not ready until split PR in cadence, merge, deploy and
an independent live second walk (desktop + fresh 390).
