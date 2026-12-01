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

(No visual decisions — those are Ramaj's.)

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
