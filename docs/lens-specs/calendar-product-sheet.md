# Calendar — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** one calendar for your life and work: events that really invite people, booking links that really let them book, and sync with the calendars you already use.

## 0. Intake

The merge map put `event-timeline`, `sessions` and `timeline` in Calendar. Intake shows **none of the three is a calendar**:

| Lens | What it really is | Where it goes |
|---|---|---|
| `event-timeline` (12 actions, domain `event_timeline`) | A viewer for the platform's broadcast events (an event log) | A platform page under admin/observability. Leaves the shelf |
| `sessions` (14 actions) | The "resume where you left off" service behind `useLensSession`, used by about 20 lenses | A platform service (a Resume drawer in the hub). Leaves the shelf |
| `timeline` (~30 actions) | A Facebook-style profile feed, plus a roadmap tab | The feed goes to Social; the roadmap goes to Projects |

So Calendar is `calendar` (58 actions) alone, plus the leftover calendar bits in `productivity` (calendar view, reminders, ICS export). The app count in `docs/SUPER_APPS_MERGE_MAP.md` doesn't change.

Keep: recurring events with occurrence expansion, conflicts and free time, reminders that really fire (with snooze), ICS import (dedupe by UID) and export, SSRF-guarded ICS subscriptions, real Google Calendar push and pull, Jitsi links, focus time and out-of-office, holiday feed.

**What's fake today (fix before ship):**
- **Invites are fake "sent".** No email or notification goes out, yet the screen says "Invites sent… RSVPs will show here", and the owner clicks RSVP for the guest.
- **Sharing a calendar saves a record only.** The other person never sees it.
- **Booking links fail for guests** ("schedule not found"), so the Cal.com job doesn't work at all.
- ICS import drops recurrence rules (it does report how many).
- "AI" scheduling is regex and greedy rules: call it "Quick add".
- Five leftover calendar actions in `server.js` (schedule, remind, plan_day, plan_week, resolve_conflicts) should be removed or pointed at the domain.

Duplicates: appointments also live in pets, parenting, healthcare and veterinary; tasks overlap Board and Projects. Calendar becomes the one place events live; the others write events into it.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Busy person | Google Calendar, Fantastical | See and plan the week | Scattered plans | Turns up to everything | Week view with work and personal calendars; reminders fire on the phone |
| Organizer | Google Calendar | Invite people to a meeting | A time agreed | Guests accept in their own calendar | Guests get an email or Concord notice with an .ics; their RSVP comes back by itself |
| Freelancer or coach | Cal.com, Calendly | Let clients book a slot | Open hours | Client books without back-and-forth | A logged-out guest books from the link; both get the event |
| Team lead | Google Calendar | Find a time for five people | Different schedules | Meeting everyone can make | Free-time finder across shared calendars |
| Family organizer | Cozi | Share the family calendar | Kids' events everywhere | Everyone sees the same plan | Shared calendar visible to each member |
| Person using another calendar | Google, Outlook, Apple | Keep one picture | Events in Google | Concord and Google agree | Two-way Google sync; Outlook and Apple by subscribe link |

Real devices: phone at 390 px for today and reminders; laptop for the week.

Won't do yet: two-way sync with Outlook or Apple (ICS subscribe only, and the screen says so); take payment for bookings (money work).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Plan · view | Day, week, month, agenda | Must | drag to move, resize, multiple calendars, colours | holidays | `events-*`, `calendars-*` | drag keeps after reload |
| Plan · repeat | Recurring events | Must | RRULE, this/following/all edits | none | occurrence expansion | "this and following" splits the series |
| Plan · remind | Reminders | Must | several per event, snooze, push | none | reminders, `lib/push.js` | fires on a locked phone |
| Invite · send | Real invites | Must | email with .ics, or Concord notice for members | none | **new delivery** behind `invite-*` | guest receives it in Gmail |
| Invite · reply | Real RSVPs | Must | guest answers from their own side | none | **fix** `invite-rsvp` | guest's yes shows on the owner's event |
| Share · calendar | Shared calendars | Must | view or edit per person | none | **fix** `calendar-share` + `events-list` | shared member sees the events |
| Book · link | Public booking page | Must | hours, length, buffers, questions, limits | none | **fix** `appointment-slots`, `appointment-book` | logged-out guest books |
| Find · time | Free-time finder | Must | people, length, working hours | none | conflicts, availability | finds a slot all five can make |
| Sync · Google | Two-way Google Calendar | Must | pick calendars | none | `accounts-push-event`, `accounts-pull-events` | edit in Google shows here |
| Sync · others | ICS subscribe in and out | Must | feed URL, refresh | none | ICS import/export, **new** public subscribe URL | Apple Calendar subscribes to the Concord feed |
| Quick add | "Lunch with Sam Friday 1pm" | Expected | preview before saving | none | `nl-parse-event` | preview shows what it understood |

## 3. Identity (pitch: three directions, owner picks)

**A. The Almanac (recommended).** An old almanac: moon phases, sunrise and sunset in the margins, buff paper, brown ink, one clear sky blue.
- **Signature: the inked day.** An event is pencilled until the server confirms it, then inked. A guest's real RSVP adds a small filled dot beside the event; an unanswered invite is an empty dot. Nothing fills in until the reply arrives.
- **Palette family:** almanac buff, iron-gall brown ink, one sky blue for actions.
- **Type:** Literata for dates and titles, Manrope for controls, Red Hat Mono for times.
- **Check at pitch:** buff paper sits nearer the paper-based identities (Chambers, The Margin); the brown ink and sky blue are what set it apart.

**B. The Wall Planner.** A big year planner on an office wall with coloured stickers. Signature: a sticker presses on when the server confirms a booking. Risk: stickers mean many colours, against the one-action-colour rule.

**C. The Station Clock.** A railway clock and timetable. Signature: the minute hand ticks to the next event when the previous one ends. Close to Operations' departure board.

## 4. First ten minutes and defaults

First open: this week, with today highlighted, and three offers: **Connect Google Calendar**, **Subscribe to another calendar**, **Make a booking page**. One empty personal calendar exists; nothing fake is shown.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New event | title typed | 30 min at the clicked time | the grid | the event, guests field |
| New calendar | name typed | personal | sidebar | the calendar |
| New booking page | "<name>'s bookings" | 30 min, weekdays 9–5 | Booking pages | the page, with its link |

Empty states: Booking pages empty says "Make a link people can use to book time with you." Invites section says plainly whether guests get email or a Concord notice.

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| ICS file in (with recurrence) | weekly series imports as a series |
| ICS feed out (public subscribe URL) | Apple and Outlook subscribe |
| Google two-way | edit on either side shows on the other |

| Job | Edge case | Test or reason |
|---|---|---|
| Recurring | daylight saving change | 9 am stays 9 am |
| Booking | two guests click the same slot | second sees it taken |
| Invite | guest has no Concord account | email with .ics |
| Time zone | user travels | events keep their own time zone |

## Build plan

1. Fix the three fake features (invites, sharing, booking links) first.
2. Move event-timeline and sessions to platform pages; send timeline's feed to Social and its roadmap to Projects.
3. Owner picks the identity; build the views.
4. Public subscribe URL; keep recurrence on ICS import.
5. Builder walk, then a role walk as a coach taking bookings from a logged-out guest.

Reuse: `CalendarGridWorkbench`, recurrence expansion, reminders, ICS fetch, Google sync.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
