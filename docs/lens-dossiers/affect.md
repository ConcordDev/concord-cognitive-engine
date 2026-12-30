# Lens dossier — Affect

Filed under CB-1467 by B11 (writer of record, office ruling 2026-11-29),
hand-walked live on concord-os.org 2026-11-29 in two passes (Tester member
session, build lineage 9ff75eadd2). The lens's last open CB-1451 ticket is
FIX-affect-007 (390px, office-owed mobile set); this dossier is held at the
writer's seat and ships with 007's closure, or is handed to 007's closer.

## 1. Purpose

The Affect lens is Concord's mood and affect-state surface: members log
mood check-ins and read their own trends and activity correlations, and the
lens also exposes the ATS (affect tracking system) session state — the
affect vector (valence, arousal, stability, coherence, agency, trust,
fatigue) that agent-runtime reads when it shapes chat, council and agent
policy for a session. Personal mood data and session affect state are two
different things in this lens, and the lens keeps them apart: check-ins are
per-member, ATS state is per-session.

## 2. Layout map

Frame: standard lens shell. A deprecation banner states the lens is
scheduled to merge into the Paper lens; it still works and everything made
here remains the member's.

- **View tabs** (tablist; arrow keys move focus and switch the view —
  automatic activation): Mood · Dimensions · (further views incl. Trends
  and Activities surfaces below).
- **Mood view** (subtitle: "Check-ins, streaks, activity correlation, scale
  — all from your own entries."):
  - **Check-in form** — mood buttons (emoji scale, e.g. 😖 Awful … 😄
    Great), an Activities textbox, a Note (optional) field, reflective
    journaling prompts, and **Log Check-in** (button). With no mood picked
    the button is disabled WITH the visible reason "Pick a mood to check
    in." There is no visibility/private toggle — check-ins have no shared
    destination (see §3).
  - **Recent Check-ins** — the member's own entries (mood, timestamp,
    note), each with a **Delete check-in** control (single click, NO
    confirmation — see §6).
  - Streak readout on submit ("Logged 😖 Awful — 1-day streak (longest
    3).") and a total check-ins count.
- **Trends view** ("Mood Trends", Weekly) — overall average, entry count,
  daily-average chart, weekly averages, day-of-week pattern, all computed
  from the member's own check-ins.
- **Activities view** ("Activity Correlations") — per-activity log counts
  and correlation deltas against the member's mood baseline, with an
  honesty note when rows rest on 1–2 logs.
- **ATS strip** (top of the lens):
  - **Affect session id** (textbox, placeholder "Session ID") — EMPTY
    means "the caller's own session"; typing a session name and committing
    switches the ATS views to that session (viewing is open; writing is
    not — see below).
  - **ATS Health** — "Operational — N active sessions", a Score, and the
    affect vector readouts: Valence · Arousal · Stability · Coherence ·
    Agency · Trust · Fatigue (percentages).
  - **Reset** (button) and **Cooldown** ("Council-mandated cooldown",
    button) — shown only when the viewed session is the caller's own (or
    the viewer is an operator); against another session both are replaced
    by the note "Reset and cooldown act on the session's owner — or an
    operator."
- **Dimensions view** — the affect vector in detail, a live stream
  (VALENCE/AROUSAL/FATIGUE ticks), an event timeline, and the **Emit
  Affect Event** panel (Event Type combobox, Intensity and Polarity
  sliders, **Emit Event** button) — again owner/operator only; against
  another session the form is replaced by the note "Emitting writes this
  session's state, so it is limited to the session's owner — or an
  operator. Your own mood check-ins live under the Mood tab and always
  write your own state."
- **Lens tools** — Quick Capture; "Ask about Affect" (opens Chat with the
  affect context); **Export** (dialog: "Export as JSON — Full DTU bundle"
  / CSV). An "Export affect data as .dtu" button also appears on the main
  view.

## 3. Data

- **Mood check-ins** ride the affect domain store, keyed per user:
  `affect.checkin` appends to the caller's own list (`moodList` by userId
  in `server/domains/affect.js`); `affect.checkinHistory`,
  `affect.trends` and `affect.activityCorrelation` read the same per-user
  list; `affect.deleteCheckin` removes from it. A check-in cannot be read
  from, or written to, another member's list or any shared bucket — the
  sweep fix 2569487cb1 removed the shared 'default' bucket as the lens's
  default session, and the CB-1451 hand-walk verified the separation live.
- **ATS session state** rides `/api/affect/*` (state · policy · health ·
  events · reset · emit), keyed by session id. The server refuses reset /
  cooldown / emit for anyone but the session's owner or an operator (sweep
  fix af0332d70b); the panels mirror that rule. `server/lib/agent-runtime.js`
  reads the session's ATS state and policy when shaping agent behaviour —
  which is why the write gating matters.
- **Export** carries both stores: `mood-checkin` records from the domain
  store and captures from the lens-data store. The CB-1451 seeded test
  verified both directions byte-level (records appear when present, and
  are gone from the next export after a UI delete + reload).

## 4. Core actions

1. **Log a mood check-in** — WORKING (walked 2026-11-29: confirmation,
   streak, total count 5 → 6, entry atop Recent Check-ins).
2. **Read your own trends and activity correlations** — WORKING (the new
   check-in moved Trends entries 5 → 6 and avg 3.4 → 3.0 immediately;
   correlation deltas moved with the new baseline).
3. **Work with ATS session state** — WORKING with the ownership rule
   verified both ways: on the caller's own session the Reset / Cooldown /
   Emit controls are present; on the shared 'default' session they are
   withheld behind the owner/operator notes while the session's state
   remains viewable.
4. **Export the lens's records** — WORKING (seeded test, byte-verified in
   both directions; see §3).
5. **Navigate the views by keyboard** — WORKING (tablist arrows move focus
   and switch views, automatic activation).

## 5. Check specs

`check-specs/` in the CB-1451 run record (docs/WALK_CHECKS.md format):
CS-affect-fix-affect-001 · CS-affect-fix-affect-002 ·
CS-affect-fix-affect-003 · CS-affect-fix-affect-005 ·
CS-affect-fix-affect-006 · CS-affect-fix-affect-007 (mobile leg, not run
at the writer's seat) · CS-affect-nt-affect-export_nothing-183.

## 6. Known gaps

- **FIX-affect-007 is still open** (390px: view strip clips, Check in FAB
  overlaps the bottom nav) — it rides the office-owed mobile set; this
  dossier ships with its closure.
- **"Delete check-in" asks for no confirmation** (single click deletes),
  while the capture delete in the same lens asks — an inconsistency the
  office carries with the unnamed-confirmation family.
- **The Dimensions view does not say it shows the engine's aggregate**
  (Review 3's S-AFF-1 labelling arm stands): a reader can mistake the
  session's affect vector for their own mood data.
- **The ATS readouts drift on their own** (platform-side background
  traffic moves Score/Coherence between reads), so the numbers are a
  living signal, not a stable report — a before/after comparison around a
  single action cannot attribute movement.
- The lens is deprecated by banner (merges into Paper eventually); no
  date is stated.

## 7. Redesign notes

(No visual decisions — those are maintainer.)

- The session-id field is the lens's most consequential control and its
  least explained: empty means "yours", and nothing on the surface says
  so until you visit someone else's session and meet the owner/operator
  note. The distinction between "my mood data" and "the session's affect
  state" is the lens's whole safety story, and it currently rests on one
  placeholder text.
- The Mood view's subtitle ("all from your own entries") does quiet,
  effective work — the same honesty labelling is missing on Dimensions
  (see §6, S-AFF-1).
- Two delete behaviours in one lens (check-ins unconfirmed, captures
  confirmed) teach the wrong habit in one of the two places.
- The ATS strip mixes a personal surface and an operator surface in one
  frame; the owner/operator notes are clear when they appear, but a
  first-time member has no way to know the controls they see are scoped
  to their own session only.

## 8. The Weather Inside (Mind Patterns room, 2026-12-24 local build)

Approved look: Weather Inside, maintainer 2026-12-22 12:22 ET
(`~/workspace/lens-redesign/affect/APPROVED-LOOK.md`,
`concept-weatherinside.webp`). A room inside Mind Patterns
(Overview · **Weather inside** · Mood log · Sleep · Your factors ·
Check-ups · Report), not a standalone lens; the standalone Affect
lens and its ATS session state above are untouched and remain a
different surface from personal mood data.

Rooms once inside Weather: Mood Map · Triggers · Coping · Share.
Stone grey `#1C1F1E`/`#252A28`, mist, sage, dawn apricot sole
action; Fraunces/Nunito Sans/Recursive (already listed in
`tests/setup.ts`). Plain-text Get help now in the Mind header on every place
(not duplicated inside the room); "Mind is not therapy"
footer.

- **Mood Map**: ridge-and-valley SVG landscape (no photo), isobar
  contours, two-axis field energy × pleasant with each axis labelled
  once, dotted trail of recorded markers, latest ringed apricot
  "now — recorded" (or "latest — recorded <date>"). Marker moves
  only on a recorded check-in: word (Heavy/Flat/Steady/Bright,
  nothing pre-selected) + energy 0–10 + optional factors/note/day
  recorded together into the one mood store, so marker, selection
  and button agree from one recorded state. Backfill for an earlier
  day is labelled with that day; future days refused. Entries
  without energy are counted as unplotted, never placed. Missed
  days are a labelled gap — "nothing broken", no streak/flame/
  counter/score anywhere, no alarm red, no diagnosis claim.
  Note text runs the existing risk check; a flag surfaces the
  crisis card, as in CheckIn.
- **Triggers**: factor aggregates from the person's check-ins with
  counts ("in 3 of 5 check-ins"), bar =
  share of check-ins carrying the factor (scale stated), wording
  "often before … association, never proof of cause"; under 3
  check-ins named too-few-to-read.
- **Coping**: own cards in own words; helped-count only from the
  person's "This helped today" tap, deduped per day. General ideas
  from `copingStrategies` labelled general self-help suggestions,
  not clinical advice; adding one to the list is the person's tap.
- **Share**: weekly-pattern and coping-list toggles off by default,
  persisted only on save; summary aggregate-only (counts, words,
  top factors, coping titles/helped counts), notes/feelings text
  never included; nothing is sent and nobody is searched/notified —
  copy or download only. Calendar check-in reminder via dispatch,
  confirmed + deduped, record-only named if absent. Journal is the
  Mind Journal place (link-only, not counted).
- Held/unbuilt: drafting/live presence (no such record), people
  search/sending, streaks/scores, diagnosis/treatment, manifest
  label for the Home pass, concept binary outside repo.
- **Product Standard: Not ready.** Local held build; ready requires
  maintainer push choice after Home/stack, merge/deploy by maintainer, and
  an independent live second walk desktop + fresh-load 390px.
  Local proof in `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md`
  and `~/workspace/affect-build/`.

Figma-refine 14/50 (2026-12-28): archive `b5ab543ced` applied
3-way onto Education stack; archetype NEW "Inner Weather &
Coping Record" (Private Page diary / Health streaks distort
affect care; no streak/score/diagnosis). Figma section 14 gated
Starter limit, script saved, no retry. Audit 11-14 pass2 (fail-before 5 new server pins; one legacy
reminder pin updated to the audit contract): weather energy is a
whole real number 0-10 (bool/hex/string/5.5 refused); bogus
today refused on board/share/check-in; coping-helped supplied
date must be civil and not future, so share helped-counts only
count valid taps; legacy mood-log/update/tagged and checkin-save
refuse bool/hex/fractional mood, object note/label, impossible
or future dates, bogus feelings; journal-save refuses object
body/title/prompt and bogus status; factor-create strict text;
reminder-set refuses bogus kind, 99:99, and string enabled (no
silent 20:00); therapist-report days/sections strict and its CSV
carries no coerced notes; weather-calendar time 99:99 refused,
valid time used.

Standing guards
(fail-before 3 server + 1 frontend): strict/atomic
word/note/factors/coping/share toggles, identical check-in +
coping dedupe, Calendar marker/eventId heal exactly-one
(unverifiable not confirmed), generic export provider
excludeStateLeg own check-ins/coping once, inlineError +
weatherWords. MindApp.tsx is the Mind room host (lens-own);
CrisisCard untouched.
