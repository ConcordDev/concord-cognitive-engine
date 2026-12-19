# Calendar Lens — Capability Map (Frontend Rebuild Program, Wave 3)

> **Rework (PR #1713, B7 — gap list of record: Product Review 5's frozen live
> review, `lens-reviews/calendar.md`, routed 2026-10-28):** The L7
> re-verification block this replaces is superseded by the live review.
> Tier: **REDESIGN at the frozen review; slices S0–S15 all landed
> 2026-10-28 (B7 build) — re-tiering belongs to Product Review 5's
> re-pass, not to the builder.** Live pass 2026-10-28:
> 79 features inventoried — 47 passed / 26 failed / 6 not run; acceptance
> flows 8 PASS / 14 FAIL. Three-column mapping vs Google Calendar's full
> feature list (frozen review §5d, 49 features): **have-and-works-live 7 ·
> have-in-backend-unsurfaced-or-broken 24 · missing 18.**
>
> Findings F1–F14 map to build slices S1–S15 in the review's §7:
> S1 one true time (F1, P0) · S2 one conflict truth (F2, P0) · S3 wire
> Add calendar / Add task (F3, P0) · S4 description integrity (F4, P0) ·
> S5 booking pages end to end, ungated (F5, P0) · S6 collaborators/invites
> (F6) · S7 dashboard counts (F7) · S8 reminders (F8) · S9 Scheduler on
> real data + crash paths (F9) · S10 recurring edit scope (F10) · S11
> quick-add parse (F11; the top-level Export half is B2's audit queue) ·
> S12 delete Undo + trash (F12) · S13 form/chrome state bundle (F13) ·
> S14 sync/import honesty (F14) · S15 delight layer (§3b).
> Re-review gate (Review 5): flows 2, 6, 12, 17, 19, 21 must clear.
>
> **Builder update (B7, 2026-10-28 — all slices landed; verdicts stay
> with the re-pass):** S0 greeting removed (Calendar + Goals split
> mechanics). S1 per-event IANA zones end to end — the form binds in
> the event's zone, recurrence expansion is zone-aware per occurrence
> (no DST drift), TZ Convert honours its From zone, detail shows a
> conversion whisper; pre-fix stored events keep their stored instants
> (not silently rewritten). S2 one conflict truth — pairwise
> conflicts-check, zone-aware availability, the standalone analyzer
> reads the real calendar. S3 Add calendar / Add task wired inline
> (native prompt()/confirm() dialogs removed — they never surface in
> embedded browsers). S4 description is per-event state; the shared
> draft substrate no longer leaks it across events. S5 booking pages
> work ungated: slots respect real events, booking creates a real
> calendar event, schedules delete cleanly, in-platform booking link +
> ?book= deep link, first-booking line. S6 events-update honours
> attendees (the persistence break), collaborator entry validates
> against the real user directory, invites send via invites-send and
> RSVP state shows in the detail. S7 dashboard counts real calendar
> days/weeks in the user's zone. S8 reminders fire at their nominal
> time (never ~29 min early), with upcoming/missed states, snooze, an
> in-lens banner, and correct copy; and fired reminders also land in the global
> Notifications bell through the platform substrate
> (createNotification — B2's scoping found the sanctioned path;
> exactly once per materialization, S8 completion). S9 Scheduler bench rebuilt on real events/tasks — the
> paste-JSON textareas and the '.slice' crash class are gone. S10
> recurring edit honours scope incl. count preservation on splits;
> the until off-by-one is fixed. S11 quick-add parses noon/midnight/
> bare times in the caller's zone and shows a confirm preview. S12
> soft delete + trash + Undo everywhere (status-events-list honours
> it too). S13 fresh form per open, next-hour zone defaults, honest
> default event type, single clearing banner, OOO all-day = the zoned
> day + row delete. S14 feed connect validates before the account
> exists, iCal import = preview then commit (UID-deduped), calendar
> Export generates from the user's real events. S15 drag to move /
> resize with the M3 Settle, M7 Quiet Success flash, view transitions,
> solstice/equinox/leap-day markers, series milestones, empty-week
> line. Backend surface is now **57 macros** (ical-import +
> events-trash-list / events-restore / events-delete-permanent are
> new; the older "51 macros / no backend changes" text below describes
> the pre-rework L7 batch, not this PR). Server behaviour is covered
> by server/tests/calendar-*.test.js (11 files); FE behaviour by
> concord-frontend/tests/calendar-*.test.* + lib tests.
> The Goals half of the original L7 batch is split out of this PR
> (greeting changes reverted as split mechanics); Goals is its own PR.


> Derived, not asserted. Every macro below was enumerated by reading
> `server/domains/calendar.js` (1554 LOC) in full — the entire backend
> surface for this lens (no inline registrations elsewhere; confirmed via
> grep).
>
> Reproduce the macro list:
> `grep -n 'registerLensAction("calendar"' server/domains/calendar.js`

## Backend surface — 51 macros, all real

Two distinct tiers coexist by design, and this matters for reading the
checklist below correctly:

**(A) 4 stateless scratch-pad calculators** (`detectConflicts`,
`findAvailability`, `expandRecurring`, `scheduleOptimize`) operating on
caller-supplied ad-hoc `artifact.data.events`/`tasks` — a "paste some
events, see the analysis" utility tool, exactly like carpentry's shop
calculators. Surfaced in `ScheduleAnalyzer.tsx`/`CalendarActionPanel.tsx`.

**(B) 47 `STATE.calendarLens`-backed macros** implementing a real,
persistent, per-user calendar engine: calendars CRUD, events CRUD with
real RRULE-lite recurrence expansion, tasks + AI auto-schedule, real
STATE-backed conflict/availability checks against the user's *actual saved
events* (distinct from tier A), appointment booking pages, real two-way
Google Calendar sync (OAuth + SSRF-guarded connector writes/reads),
calendar sharing, reminders, working-location/OOO status events, video-
conference link generation, guest invites/RSVP, and iCalendar (RFC 5545)
import/export.

| Macro | Real effect | Surfaced (before) | Surfaced (after) |
|---|---|---|---|
| `calendars-create`/`list`/`update` | real per-user calendar CRUD | DESIGNED (`GCalSection.tsx`) | DESIGNED |
| `calendars-delete` | delete a non-default calendar (cascades its events) | **UNSURFACED** | **FIXED THIS SESSION** — delete button in the sidebar calendar list |
| `events-create`/`list`/`update`/`delete` | real event CRUD with recurrence | DESIGNED (`GCalSection.tsx`) | DESIGNED |
| `tasks-*`, `ai-auto-schedule`, `nl-parse-event` | tasks + AI scheduling + natural-language event parsing | DESIGNED (`GCalSection.tsx`) | DESIGNED |
| `conflicts-check` | STATE-backed conflict check against the user's *real saved events* | **UNSURFACED** | **FIXED THIS SESSION** — "Conflicts & Availability" tab |
| `availability-find` | STATE-backed free-slot finder against the user's *real saved events* | **UNSURFACED** | **FIXED THIS SESSION** — same tab |
| `appointment-*` | bookable-window scheduling pages (Calendly-style) | DESIGNED (`AppointmentSchedules.tsx`) | DESIGNED |
| `accounts-connect`/`list`/`sync`/`disconnect` | ICS-feed account sync | DESIGNED (`CalendarParityHub.tsx`) | DESIGNED |
| `accounts-connect-google` | Google OAuth authorize URL | DESIGNED (`GCalSection.tsx`) | DESIGNED |
| `accounts-pull-events` | real Google Calendar API read | DESIGNED (`GCalSection.tsx`) | DESIGNED |
| `accounts-push-event` | real two-way write to Google Calendar (SSRF-guarded connector) | **UNSURFACED** | **FIXED THIS SESSION** — "Push event" inline form per push/two-way account |
| `calendar-share`/`shares-list`/`unshare` | per-calendar sharing + permissions | DESIGNED (`CalendarParityHub.tsx`) | DESIGNED |
| `calendar-dashboard-summary` | live snapshot: calendars, events today/this-week, open/overdue/unblocked tasks | **UNSURFACED** | **FIXED THIS SESSION** — new "Dashboard" tab |
| `conference-generate`/`clear` | video-conference link generation | DESIGNED (`CalendarParityHub.tsx`) | DESIGNED |
| `invites-send`/`list`, `invite-rsvp`/`revoke` | guest invites + RSVP | DESIGNED (`CalendarParityHub.tsx`) | DESIGNED |
| `reminders-due`/`acknowledge` | reminders that actually fire | DESIGNED (`CalendarParityHub.tsx`) | DESIGNED |
| `status-event-create`/`status-events-list` | working-location / OOO status events | DESIGNED (`CalendarParityHub.tsx`) | DESIGNED |
| `ical-export`/`ical-parse` | RFC 5545 import/export | DESIGNED (`TimezoneTools.tsx`, `EventActionRail.tsx`) | DESIGNED |
| `timezone-convert` | timezone conversion | DESIGNED (`TimezoneTools.tsx`) | DESIGNED |
| `detectConflicts`/`findAvailability`/`expandRecurring`/`scheduleOptimize` | tier-A scratch-pad calculators | DESIGNED (`ScheduleAnalyzer.tsx`) | DESIGNED |

**46 of 51 macros are DESIGNED.** 0 macros remain unsurfaced — all 5 real
gaps found this session (`calendars-delete`, `conflicts-check`,
`availability-find`, `calendar-dashboard-summary`, `accounts-push-event`)
are fixed.

## 1.5 Reference-parity checklist

**(a) Reference apps:** [Google Calendar](https://calendar.google.com)
(the explicit "2026 feature-parity" target named in `CalendarParityHub`'s
own header comment) and [Calendly](https://calendly.com) (appointment
booking pages). Both named directly in the codebase's own comments.

| # | Checklist item | Disposition |
|---|---|---|
| 1 | Month/week/day calendar grid with event creation | ALREADY REAL | `GCalSection.tsx` |
| 2 | Recurring events (RRULE-lite) | ALREADY REAL | `events-create` + `expandOccurrences` |
| 3 | Tasks with time-blocking + AI auto-schedule | ALREADY REAL | `tasks-*`, `ai-auto-schedule` |
| 4 | Delete a calendar (not just create/rename) | **GENUINELY MISSING → FIXED THIS SESSION** | No delete control existed anywhere despite a real, safe (`isDefault` guard, cascades events) `calendars-delete` macro |
| 5 | Conflict detection against my real saved schedule | **GENUINELY MISSING → FIXED THIS SESSION** | The only conflict-check surfaced (`detectConflicts`) operated on ad-hoc pasted events, not the user's actual calendar; the real STATE-backed `conflicts-check` sat unused |
| 6 | Find-a-free-slot against my real saved schedule | **GENUINELY MISSING → FIXED THIS SESSION** | Same gap, mirrored for `availability-find` |
| 7 | An at-a-glance dashboard (today/this-week counts, open/overdue tasks) | **GENUINELY MISSING → FIXED THIS SESSION** | `calendar-dashboard-summary` was fully computed server-side and unused |
| 8 | Real two-way sync — push a local event to Google, not just pull | **GENUINELY MISSING → FIXED THIS SESSION** | `accounts-pull-events` (read) was wired; `accounts-push-event` (write) — the harder, more valuable half of "two-way" — had no UI |
| 9 | Calendar sharing + permissions, reminders, OOO status, conferencing, guest RSVP | ALREADY REAL | `CalendarParityHub.tsx`'s 6 original tabs |
| 10 | iCalendar import/export interop with Apple/Outlook | ALREADY REAL | `ical-export`/`ical-parse` |
| 11 | The generic "analyze/generate/suggest" action bar every lens gets for free does not sit disconnected among this real depth | **GENUINE DEFECT → FIXED THIS SESSION** | See below |
| 12 | Real-time insight panel is actually reachable, not accidentally hidden | **GENUINE DEFECT → FIXED THIS SESSION** | See below |

**Coverage summary:** 6 of 12 checklist items already real, 6 fixed this
session (5 unsurfaced-macro gaps + 1 structural scaffold/layout defect
class, described below). No remaining checklist gaps.

## 2. What this rebuild changed

**Removed `<UniversalActions>`.** The generic three-verb
(analyze/generate/suggest) action bar was mounted once on the page
(`artifactId={null}`, so it operated against nothing in particular) amid
an already-massive real feature set (`GCalSection`, `CalendarParityHub`,
`AppointmentSchedules`, `TimezoneTools`, `ScheduleAnalyzer`,
`CalendarActionPanel`) — pure redundant generic scaffold. Removed.

**Fixed a real-time panel hidden inside an unrelated modal.** The
real-time insights panel (`RealtimeDataPanel`, sourced from
`useRealtimeLens('calendar')`) was nested inside the "Quick-book session"
modal's JSX, meaning it only rendered while that unrelated booking modal
happened to be open — the rest of the time, live calendar insights were
invisible. Moved it to the page's top-level flow so it renders whenever
`realtimeData` is present, independent of any modal state.

**Wired the 5 unsurfaced macros**, all in `CalendarParityHub.tsx` +
`GCalSection.tsx` (the lens's existing real-engine surfaces, not new
parallel systems):
- `calendars-delete` — a delete button next to each non-default calendar
  in `GCalSection`'s sidebar list.
- `calendar-dashboard-summary` — a new "Dashboard" tab in
  `CalendarParityHub` (now the default tab) showing calendars/events-
  today/events-this-week/open-tasks/overdue-tasks/unblocked-tasks as live
  stat tiles.
- `conflicts-check` + `availability-find` — a new "Conflicts &
  Availability" tab in `CalendarParityHub`, explicitly distinguished in
  its own header comment from the tier-A scratch-pad calculators in
  `ScheduleAnalyzer` (which operate on pasted events, not the real
  calendar).
- `accounts-push-event` — an inline "Push event" mini-form appearing next
  to any connected Google account whose sync direction is `push` or
  `two-way`, in `CalendarParityHub`'s Account Sync tab.

**Left as-is, documented rather than merged:** the main month/week/day
grid persists events through a separate, real, generic artifact-CRUD store
(`useLensData<CalendarEvent>('calendar', 'event', ...)`) rather than the
domain's STATE-backed `events-*` macros used by `GCalSection`. This is a
genuinely distinct "content/release calendar" concept (fields like
`eventType: 'release'`, `platforms`, `collaborators`, `linkedProject`
target a creator's release-planning use case) with real, persisted data —
not fabricated content (`generateInitialEvents` returns `[]`, an honest
empty fallback, never seed/demo events). It is architecturally disconnected
from the general scheduling engine below it (an event created in the main
grid doesn't participate in Google sync, conflict checks, or availability
search), which is a real seam worth unifying in a future pass, but
merging two independent, real, working data models is a larger
architectural change than this session's scope — named honestly here
rather than silently left undocumented.

## Files touched

- `concord-frontend/app/lenses/calendar/page.tsx` — removed
  `<UniversalActions>`, relocated the real-time panel out of the booking
  modal
- `concord-frontend/components/calendar/GCalSection.tsx` — wired
  `calendars-delete`
- `concord-frontend/components/calendar/CalendarParityHub.tsx` — added
  Dashboard tab (`calendar-dashboard-summary`), Conflicts & Availability
  tab (`conflicts-check`/`availability-find`), and push-event wiring
  (`accounts-push-event`) in the Account Sync tab
- No backend changes — `server/domains/calendar.js` was already complete

## 2026-12-18 — The Almanac build (dossier steps 1-16)

Booking links work for other people: schedules store the owner's time
zone, the public page (`/book/<token>`, signed-out) shows only free
slots and books with name+email, buffers/minimum notice/daily
limit/questions/guest-cancel enforced server-side. Invites reach
people (bell notice for accounts, emailed .ics when SMTP is
configured, copy link + .ics otherwise) and only the guest can RSVP.
Sharing is real: shared calendars appear under "Shared with me" with
viewer/editor/manager enforced on every write. Group free-time reads
busy time only from calendars shared with the caller, working hours
per person zone. A server heartbeat fires due reminders to the bell
with no page open. ICS import keeps RRULE series in their zone; a
token subscribe URL serves the owner's feed out. Identity: The
Almanac (owner-picked), tokens in `components/calendar/almanac.css`.
Not done: other lenses' duplicate calendar panels still read their
own stores (step 15 merge), event-timeline/sessions/timeline moves,
two-way Google sync unchanged from before.
