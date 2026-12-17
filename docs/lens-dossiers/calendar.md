# Calendar dossier

**Readiness tier: Not ready.** The three things that make a calendar more than a private diary don't work: a booking link can't be used by anyone but the owner, "Send invites" and "Share" only save a record on the owner's side (no one is told and no one else sees anything), and the header says the data is "Live. Real, polled live from an external source" when it is the user's own calendar.
**To reach Developing:** a public booking page a signed-out guest can book from, in the owner's time zone; invites and shares that reach the other person (a Concord notice or an emailed .ics) with the RSVP made by the guest; honest wording for the data badge, the tab bar and the event actions. Then a second walk.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Browser time zone was UTC, which made time-zone mistakes easy to see. Plan tested against: `docs/lens-specs/calendar-product-sheet.md` on PR 3288. The site chrome that covers buttons (footer, install banner, music bar) is fixed in unmerged PR 3286; it shows in this walk but isn't counted below.

People walked:
1. **Dana, a busy parent juggling family events**: make a Family calendar, add the kids' weekly soccer practice in New York time with a reminder, share the calendar with a partner.
2. **Sam, a freelance coach sharing a booking link with clients**: make a 30-minute booking page for weekdays 9 to 5 and send the link to a client.
3. **Priya, a team lead scheduling a meeting across time zones**: find a free hour for five people in two zones and invite them.

All test entries are made up and labelled TEST (list in section 9). No invites were sent and nothing was shared with a real person.

## 1. Identity

Calendar is where your time lives: your own events, your family's and your team's, kept in your time zone, with reminders that reach you, invites that reach other people, and a booking page clients can use without an account.

Recommended identity (from the plan, pitch A, "The Almanac"): almanac buff paper, iron-gall brown ink and one sky-blue action colour. Signature moment, the "inked day": a new event shows pencilled (dashed, grey) until the server confirms the save, then inks in; a guest's RSVP fills their dot. Owner still picks between A Almanac, B Wall Planner, C Station Clock (plan build step 1).

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **First run:** this week, plus three offers: Connect Google Calendar, Subscribe to another calendar, Make a booking page. One empty personal calendar.
2. **Your own time:** day, week, month and agenda views with drag to move and resize; events in any time zone shown in yours; recurrence with this / following / all edits; several reminders with snooze that reach you even when Calendar isn't open.
3. **Other people:** invites that arrive (a Concord notice for account holders, an emailed .ics for others) and RSVPs made by the guest; shared calendars the other person actually sees, with view / edit / manage enforced.
4. **Finding time:** a free-time finder across the invitees' free/busy, in each person's zone, that hands the chosen slot straight to a new event.
5. **Booking pages:** a public page per schedule with hours in the owner's zone, length, buffers, minimum notice, daily limit and questions; a signed-out guest books, the owner gets a notice, both get the event.
6. **In and out:** two-way Google sync, ICS subscribe in (keeping repeat rules) and a public subscribe URL out, .ics per event.
7. **Quick add** (Expected): "Lunch with Sam Friday 1pm" shows a preview before saving.
8. **Won't do (said in the app):** text-message reminders; payments for bookings (money is off).

## 3. Walk findings

### Top 3 blockers

1. **Booking links don't work for anyone but the owner.** Booking pages shows a "Copy link" (`/lenses/calendar?book=appt_…`), but that link only opens the owner's own Booking pages view. `appointment-slots` and `appointment-book` look the schedule up in the caller's own list (`server/domains/calendar.js:1461-1500`, `listCal(s.appointmentSchedules, aidCal(ctx))`), so a client with an account gets "schedule not found", and a signed-out client can't write at all (`guardAnonWrites`, line 17). Sam's whole job fails at the last step.
2. **Invites and sharing never reach the other person.** "Send invites" on Guest RSVP stores invite rows with a token and "pending" and tells no one (`invites-send`, line 2105); the RSVP action reads the owner's own invite list (`invite-rsvp`, line 2150), so only the owner can answer for the guest. "Share" records `{sharedWith, role}` in the owner's list (`calendar-share`, line 1835) while `events-list` reads only the caller's own events (line 699), so the partner sees nothing. The Share form also accepted a made-up address with no check that the person exists and no word on what happens next. Dana's and Priya's jobs fail.
3. **Time is quietly wrong for bookings and team planning.** Booking hours (9:00 to 17:00) are computed in the server's clock (`new Date(\`${dateStr}T00:00:00\`)`, line 1467), which is UTC, and slots show "09:00" with no zone; for a New York coach, 9:00 UTC is 4 AM. The free-time finder ("Find free slots on my real calendar", fixed 9am to 6pm window) only looks at your own calendar, in UTC, with no invitees or second zone. Priya can't find a time for five people and Sam's clients would be offered 4 AM.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | More > Booking pages | Copy link opens the owner's own view; guest lookup is scoped to the guest (`calendar.js:1464,1500`); anon writes blocked. | A signed-out browser opens the booking link, sees only free slots, books with name and email; the owner's calendar gets the event; another owner's schedule id is refused. |
| 2 | Booking pages | Hours computed in server time (line 1467); slots show "09:00" with no zone; no owner time zone on the schedule. | Schedule stores the owner's zone; slots render in the guest's zone with the zone named; test: NY owner 9-17 shows 9:00 AM EST for a NY guest and 14:00 GMT for a London guest. |
| 3 | Booking pages | Form has only title, slot length and hours; no buffers, minimum notice, daily limit, questions or guest email (booking stores `bookerName` only). | Each setting exists and is enforced server side, with a test per setting. |
| 4 | Sync & share > Guest RSVP | "Send invites" stores rows only; no notice or email; button label promises a send. | Invitees with a Concord account get a notice; others get an emailed .ics, or the button says "Add guests (they aren't told yet)" until email exists. |
| 5 | Guest RSVP / invite-rsvp | Only the owner can set a guest's RSVP. | The guest answers from their notice or a token page; the owner's view shows the answer read-only with time. |
| 6 | Sync & share > Sharing | Share saves a record; sharee sees nothing; any text accepted as a person. | Sharee's calendar shows the shared calendar under "Shared with me" with the role enforced; unknown person shows "No Concord account with that name". |
| 7 | Calendars panel | No share control on a calendar row; sharing lives three clicks away under "Sync & share". | Each calendar row has Share, opening the same form. |
| 8 | Conflicts & Availability | Free-slot finder only reads my calendar, fixed 9am-6pm in UTC, one day. | Pick invitees and a date range; results respect each person's busy time and working hours in their zone; "Use this time" opens New event with guests filled in. |
| 9 | Event dialog > Collaborators | Guests are "@username" only; no email guests; the detail rail says "Send invites — Add collaborators first". | Guests field takes usernames or emails; Send invites enabled once a guest is added. |
| 10 | Header badge | "Data tier: Live. Real, polled live from an external source." on the user's own calendar (`manifest.ts` calendar `dataTier: 'REAL_LIVE'`). | Badge reads Workspace, like Consulting; snapshot test. |
| 11 | Header nav | "Board workspace navigation" with Board, Goals, Timeline, Study, Whiteboard, Next Bets shows on Calendar. | Calendar shows its own rooms or no host tabs. |
| 12 | Sync & share | Tab bar labelled "Calendar parity" (an internal word). | Label removed or "Calendar settings". |
| 13 | Event detail rail | "Save this event as DTU", "Publish publicly — Make the DTU visible to federation peers", "on the heartbeat tick", "Agent surfaces relevant DTUs". | Plain words ("Save to your library", "Remind me 1 hour before"); Publish removed from personal events. |
| 14 | Save toast and detail | Toast "Event saved. evt_mxrl1t5u_6l3osk. Google Calendar was not used."; detail "On your calendar. evt_…". | Toast "Saved to TEST Family"; no internal ids on screen. |
| 15 | Event dialog | Colour defaults to Cyan, not the chosen calendar's colour (TEST Family is green; chips show cyan). | New event takes its calendar's colour unless changed. |
| 16 | Event dialog / detail | Event type defaults to "Work Sessions"; types are creator categories (Launches, Deadlines, Marketing). | No type by default; categories are the user's own, starting with Personal, Work, Family. |
| 17 | Detail and agenda | Neither shows which calendar the event is on. | Detail and agenda rows show the calendar name and colour. |
| 18 | Calendars > Add calendar | Enter in the name field does nothing; only the button creates. | Enter creates. |
| 19 | Calendars panel | Opens with a blank ~300 px column during its animation; sidebar uses bright cyan mini-calendar and blue/red checkboxes unlike the serif grid and teal button. | Panel content visible within 150 ms; one accent colour. |
| 20 | Whole lens | Creating a calendar or saving an event reloads the whole calendar as a skeleton. | Save updates in place (pencilled until confirmed); no skeleton after the first load. |
| 21 | Month view, 1440 and 500 px | Grid box shows only 5 of 6 week rows (Jan 3-9 hidden, with the Jan 5 event) unless you scroll inside the grid. | All 6 rows visible at 1440 x 900; at phone width the month fits or the page scrolls, not the grid. |
| 22 | Month view | Event chip truncates the title at 1440 ("TEST Kids soccer practi…"); at 500 px it shows "T…" and "1…". | Title wraps to two lines on desktop; phone shows dots per day and the day's list below. |
| 23 | Week view | Opens scrolled to 12 AM; the "12 AM" label hides under the All day row; header says "December 2026" not the week. | Opens at 8 AM or now; labels all visible; header "Dec 20 – 26, 2026". |
| 24 | Event detail | Opens about 1 s after the click and closes about 2 s after Close; Escape didn't close it within 1.5 s (FIX-calendar-007 still open). | Opens and closes within 150 ms; Escape closes; focus returns to the chip. |
| 25 | Month view | Event chip is a button inside the day-cell button; clicking the cell where a chip sits opens the event. | Day cell and chip are separate controls; axe has no nested-interactive error. |
| 26 | Search at 500 px | Results dropdown runs off the left edge ("T Kids soccer practice"). | Dropdown stays inside the screen at 390 px. |
| 27 | First run | No offers to connect Google, subscribe or make a booking page; empty state says "Double-click a day, or press N." | First run shows the plan's three offers above this week. |
| 28 | Reminders | Due reminders are fetched by the page every 60 s (`CalendarGridWorkbench.tsx:456-462`); found no server timer, so a reminder likely fires only while Calendar (or the Productivity panel) is open. (Inferred from code.) | A server job fires due reminders to the bell with the app closed; test with a reminder due in 1 minute and no page open. |
| 29 | Manifest | Leftover actions `schedule`, `remind`, `plan_day`, `plan_week`, `resolve_conflicts` (plan says remove or repoint). | Removed or mapped to real calendar actions; test that every manifest action resolves. |
| 30 | Several screens | Three action colours: teal "+ Event", cyan sidebar "Schedule Event", blue Share / New / Send invites. | One action colour across Calendar. |
| 31 | ICS import (plan, not re-tested) | Plan says import drops repeat rules. | Importing an .ics with RRULE keeps the series; round-trip test. |

Passes worth keeping: events keep their own time zone and the detail shows both ("5:00 PM EST in New York · 10:00 PM your time"); the weekly series moves correctly across the March DST change (9:00 PM UTC from Mar 16); the repeat editor gives a plain summary ("Weekly on Tuesday"); reminder chips are quick; search finds events (closes FIX-calendar-009); week view follows the selected date (FIX-calendar-002) and agenda shows titles (FIX-calendar-004); the free-slot finder respects existing events; .ics download is offered per event; the event survived reloads; + Event is reachable at 500 px after scrolling (FIX-calendar-010).

## 4. Visual direction

**One line:** a printed almanac you can write in: buff paper, iron-gall brown ink, one sky-blue action, serif dates, and events that pencil in then ink when saved.

- **Layout.** Top bar: date title in Literata, prev / today / next, view switch (Day, Week, Month, Agenda) and one sky-blue "New". Left rail (collapsible, 260 px): mini month, My calendars with colour dot, show/hide and Share on each row, Shared with me, Booking pages. Main grid fills the rest; event detail opens as a 420 px side panel on desktop, a full-screen sheet on phone. Max content width 1440 px; week view opens at 8 AM with a red "now" line.
- **Type.** Titles and dates Literata 600 (page title 32/38, day numbers 20/24); controls and body Manrope 15/22 (phone 16/24); times in Red Hat Mono 13 with tabular figures. Event chips: title Manrope 600 13/16, two lines max.
- **Colour.** Light: paper `#F4EBD9`, surface `#FBF6EC`, ink `#3B2A1E`, secondary ink `#7A6652`, ruled lines `#D9CBB2`, sky blue `#3E7CB1` for the one primary action and focus. Dark: paper `#17130F`, surface `#211B15`, raised `#2B231B`, ink `#EFE6D4`, secondary `#B5A58E`, lines `#3D3328`, sky blue `#6AA6D8`. Calendar colours are muted inks (moss `#5E7F4A`, brick `#A4493A`, ochre `#B98A2E`, slate `#4E6175`, plum `#7A4E6B`); an event takes its calendar's colour. Pencilled (unsaved) events: dashed 1 px `#9C8C76`, text at 60%. AA contrast minimum.
- **Motion.** Ink-in after the server confirms: 200 ms fade from pencil to ink; RSVP dot fills in 150 ms. Panels open in 150 ms. Reduced motion: state change only. No skeleton reload after a save.
- **Phone width (390 px).** Month shows dots per day with the chosen day's list underneath; week becomes a 3-day swipe; Agenda is the default view on phone. "New" is a 56 px round button 16 px above the bottom bar, never under it. Detail and dialogs are full-screen sheets with Save at the top right.
- **Data viz.** Free-time finder as rows per person across the day: busy blocks in ink, free in paper, shared free hours highlighted sky blue, each row labelled with the person's local time.
- **Visual-help repos.** I didn't open them for this pass; going by what each is for: MengTo/Skills and struqapp/struq-design fit Calendar (type scale, spacing, side panels, empty states, dense grids). sickn33/agentic-awesome-skills may help with the build workflow. The 3D repos (Moh4696/open-3d-skills, cloudai-x/threejs-skills) aren't needed; the ink-in is plain CSS.

## 5. Code map

Front end (`concord-frontend/`):
- `app/lenses/calendar/page.tsx` (129 lines): `CalendarGridWorkbench` is the page; the "More" menu opens `google` (GCalSection), `book` (AppointmentSchedules), `sync` (CalendarParityHub), `analyze` (ScheduleAnalyzer), `tools` (TimezoneTools), `bench` (CalendarActionPanel); keys g, o, b, s, c.
- `components/calendar/`: `CalendarGridWorkbench.tsx` (2793: grid, views, dialogs, toast, reminder poll at 456-462), `CalendarParityHub.tsx` (1072: Dashboard, Account Sync, Sharing, Reminders, Working/OOO, Video Links, Guest RSVP, Conflicts & Availability, Trash), `AppointmentSchedules.tsx` (294: booking pages, `?book=` handling at 59-95), `EventActionRail.tsx` (417: DTU / federation / heartbeat wording), `GCalSection.tsx` (661), `CalendarView.tsx` (434), `CalendarActionPanel.tsx` (338, includes Quick add via `nl-parse-event`), `TimezoneTools.tsx` (309), `ScheduleAnalyzer.tsx` (214), `RecurrenceEditor.tsx` (177), `CalendarKeepMenu.tsx` (152), `CalendarEventSearch.tsx` (92), `calendarKeep.ts`; `lib/calendar-date.ts`.
- Badge and leftovers: `lib/lenses/manifest.ts` around line 700 (`dataTier: 'REAL_LIVE'`, leftover actions). Host tabs: `components/common/HostLensNav.tsx` / `DestinationNav.tsx` (source of "Board workspace navigation").
- Duplicated calendar panels in other lenses (merge candidates): productivity `ProductivityCalendarPanel`, household `FamilyCalendar`, parenting `PgFamilyCalendarPanel`, mental-health `MhCalendarPanel`, trades `SchedulingCalendarPanel`, realestate `OpenHouseCalendar`, finance `BillsCalendar`, legal `CalendarPanel`, creator `CrtCalendarPanel`, plus fashion and marketing.
- No public route exists for booking or invites; copy the token-route shape of `app/share/chat/[token]` for `app/book/[token]` and `app/invite/[token]`.

Server (`server/domains/calendar.js`, 2258 lines, 58 actions):
- Events: `events-list` 699 (owner only), `events-search` 723, `events-create` 757, `events-update` 803, `events-delete` 915, trash 947-965, recurrence via `expandOccurrences`.
- Calendars 433-472; ICS `ical-export` 102, `ical-parse` 193, `ical-import` 253; `timezone-convert` 326.
- Conflicts and free time: `conflicts-check` 977, `availability-find` 1020; legacy `detectConflicts` 18, `findAvailability` 35.
- Quick add `nl-parse-event` 1157 (regex), `ai-auto-schedule` 1258.
- Booking: `appointment-schedule-create` 1395, `-list` 1422, `-delete` 1431, `appointment-slots` 1461 (server-time day at 1467), `appointment-book` 1496, `appointment-bookings` 1553, `appointment-cancel-booking` 1561.
- Accounts and Google: 1597-1738. Sharing: `calendar-share` 1835, `calendar-shares-list` 1864, `calendar-unshare` 1872.
- Reminders: `reminders-due` 1914 (fires on poll, to the bell), `reminders-acknowledge` 1982 (snooze).
- Invites: `invites-send` 2105, `invites-list` 2140, `invite-rsvp` 2150 (owner list), `invite-revoke` 2166. Holidays `feed` 2178 (public DTUs).
- Auth: `guardAnonWrites` wraps every action (line 17); `aidCal` at 383.
- Tests: about 20 server files (`server/tests/calendar-*.test.js`, including booking, recurrence-scopes, time-zones, ics-ssrf, collaborators, reminders) and `server/tests/depth/calendar-behavior.test.js`; front end `concord-frontend/tests/calendar-*` (about 11 files); `tests/calendar-create-modal-focus-trap.test.mjs`; specs `specs/calendar/CS-calendar-event-search.json`, `CS-calendar-loads-clean.json`, `CS-calendar-fits-390.json`.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

Open:
- FIX-calendar-003 (week all-day row misaligned): partly seen (the "12 AM" label hides under All day); closed by step 4.
- FIX-calendar-009 (no calendar search): **looks fixed in this walk** (search box finds events); verify and close.
- FIX-calendar-016 (phone status toast pushes the switcher): not seen at 500 px; re-check at 390 px in step 4.

Fixed, pending verify, as seen in this walk:
- FIX-calendar-002 (week ignores selected date): **verified** (week opened on Dec 20-26 after picking Dec 22).
- FIX-calendar-004 (agenda hides title): **verified**.
- FIX-calendar-007 (Escape doesn't close the detail): **not fixed in this walk**; closed by step 5.
- FIX-calendar-010 (phone + Event hidden behind the bottom bar): reachable after scrolling at 500 px; re-check at 390 px.
- FIX-002, FIX-015, FIX-calendar-001, -005, -006, -008, -011, -012, -013, -014, -015: not re-tested.

New from this walk: issues 1-31 above. Suggested ticket ids FIX-calendar-101 to FIX-calendar-131, in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Honest words.** Calendar badge to REAL_WORKSPACE; remove the Board host tabs from Calendar; drop "Calendar parity"; plain words in `EventActionRail.tsx` (no DTU, federation or heartbeat; hide Publish on personal events); toast "Saved to <calendar>" with no ids or Google line. Tests: badge snapshot; rail labels; toast text has no `evt_`.
2. **Honest sends until they're real.** "Send invites" becomes "Add guests" with the line "Guests aren't told yet"; Share shows "<person> doesn't have a Concord account" for unknown names and "They can't see it yet" until step 11. Tests: label text; unknown person refused.
3. **Event defaults.** New event takes its calendar's colour; no default type; categories start as Personal, Work, Family; detail and agenda show the calendar; Enter creates a calendar. Tests: colour equals calendar colour; detail lists calendar name; Enter submits.
4. **Grid layout.** Month shows 6 rows at 1440 x 900; chips wrap two lines; phone month shows dots and a day list; week opens at 8 AM or now with a now-line and a week-range header; search dropdown stays on screen at 390 px. Tests: layout checks at 390, 1280, 1440, 1920 px; header text.
5. **Detail panel speed and keys.** Detail opens and closes within 150 ms; Escape closes and returns focus; split the nested day-cell and chip buttons. Tests: Escape test; axe has no nested-interactive error.
6. **Save in place.** No skeleton reload after create or save; event shows pencilled until the server confirms. Tests: no loading state after save; failure turns the event back to pencil with a message.
7. **Booking in the owner's zone.** Schedule stores the owner's time zone; slots computed in it and shown with the zone. Tests: NY owner 9-17 gives 14:00-22:00 UTC slots; London guest sees 14:00 GMT.
8. **Public booking page.** `app/book/[token]` with a random token (`crypto.randomBytes`); public actions for slots and booking that take the token, ask name and email, refuse taken slots, rate-limit, and notify the owner through the bell; the guest sees only free slots. Tests: signed-out booking works; double booking refused; another schedule's token refused; guest can't read the owner's events.
9. **Booking depth.** Buffers, minimum notice, daily limit, questions, a guest cancel link. Tests: one per setting.
10. **Real invites.** Invitees with a Concord account get a notice and answer it; others get an emailed .ics if email is available, otherwise "Copy invite" with the .ics; RSVP only by the guest (token or account). Tests: guest RSVP updates the owner's view; owner can't answer for a guest.
11. **Real sharing.** `events-list` includes calendars shared with the caller, with view / edit / manage enforced on every write; sharee gets a notice; Share on each calendar row. Tests: sharee sees events; viewer can't edit; unshare removes access.
12. **Free-time finder for groups.** Pick invitees and a range; read their free/busy (shared or opted in) and working hours in their zones; "Use this time" opens New event with guests. Tests: two-zone case (NY and London) finds the overlap; busy blocks respected.
13. **Server-side reminders.** A server job fires due reminders to the bell with no page open; snooze kept. Tests: reminder due in 1 minute fires with no client polling.
14. **First run and in/out.** First run shows Connect Google, Subscribe, Make a booking page; ICS subscribe in keeps RRULE; a public subscribe URL out. Tests: RRULE round-trip; subscribe URL returns valid ICS without sign-in and only for that token.
15. **Clean leftovers and merges.** Remove or repoint `schedule`, `remind`, `plan_day`, `plan_week`, `resolve_conflicts`; move event-timeline and sessions as the plan says; point other lenses' calendar panels at the Calendar API. Tests: every manifest action resolves; other lenses' panels read the same events.
16. **Identity pass.** Apply the chosen identity (Almanac by default): colours, fonts, ink-in, one action colour. Tests: visual snapshots at 390 and 1440 px, light and dark.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2-4 roles, each with 3-6 jobs that end outside the app, approved by the owner (plan has them; owner approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (booking by a client, invites, sharing and group free time can't be done)
- [ ] Real-device checks done by the owner, or named and scheduled (phone at 390 px for agenda and reminders)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (public booking page, real invites, shared calendars, free-time finder, server reminders missing)
- [ ] No feature graded only as "exists" (Share, Send invites and booking link exist but do nothing for the other person)
- [ ] What the app won't do is said in the app, with the reason (no text reminders or booking payments said)

**First run**
- [ ] A new account opens on a starter or a guided empty state (empty state is a hint line; no three offers)
- [ ] Stock content ships for every shelf a new user can open (holiday markers show; categories are creator-only)
- [ ] Every "new" action has a sensible name, type and place (event type defaults to Work Sessions; colour ignores calendar)
- [ ] Every empty state says why it's empty and what to do next (Booking pages and Sharing do)

**In and out**
- [ ] Every import the jobs need works (ICS import drops repeat rules per the plan)
- [ ] Every way out round-trips (.ics per event offered; subscribe URL missing; not tested end to end)
- [ ] Saved work from the old version still loads

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (saves worked; each save reloads the grid)
- [ ] Edge list per job has tests (DST passes; double-click same slot, guest without account, travelling zones still to test)
- [ ] Two accounts can't see or change each other's work (true today only because nothing crosses accounts)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (month cuts the 6th row; phone chips unreadable)
- [ ] Shortcuts work whatever has focus (N, B, S work; Escape on the detail doesn't)
- [ ] What the user just made stays on screen after create (yes, after a full reload flash)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (honesty fails: badge, Send invites, Share, jargon)

## 9. Test data left in the Conclaude account

All private, labelled TEST, nothing sent:
- Calendar **TEST Family** (green).
- Event **TEST Kids soccer practice**, weekly on Tuesday from 2026-12-22, 5:00 to 6:30 PM America/New York, never ends, 1-hour reminder, location "TEST Riverside Park field 2", on TEST Family.
- Booking page **TEST Coaching call**, 30 min, Monday to Friday 9:00 to 17:00, 0 bookings. Its link was not copied or given to anyone.
- A share of TEST Family with the made-up address test-partner@example.invalid was created to see what Share does and removed straight away; Sharing shows "No shares yet."
- Not created: no invites, no bookings, no Google connection, no subscriptions.
