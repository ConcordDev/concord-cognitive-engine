# Productivity — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** get things out of your head and done on the right day: type a task the way you'd say it, see today by your own clock, get reminded when it matters even with the app closed, and plan, focus and keep habits without the app nagging you.

## 0. Intake

Lenses merged in: `productivity` (home), `goals`, `attention` (per `docs/STANDALONE_APPS_SORT.md`). Nothing in `docs/SUPER_APPS_MERGE_MAP.md` sends pieces here. Two sheets written alongside this one do: the Daily sheet moves its habits and focus log here, and the Calendar sheet takes "the leftover calendar bits in productivity", which this sheet agrees with in part (see the Calendar links below).

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| productivity | 50 (`server/domains/productivity.js`) | **Keep as the core:** tasks, subtasks, projects, labels, natural-language quick add, recurrence, Today and Upcoming, saved filters, reminders, habits, karma, sharing, comments. One store per user on `STATE.productivityLens` |
| productivity legacy | 4 of the 50 (`taskCreate`, `projectFilter`, `focusBlock`, `dailySummary`) | **Drop from the app.** They read an old artifact shape; nothing on screen calls them. Stay registered (no domain is deleted) |
| productivity calendar tab | `calendar-view`, `calendar-import-ics` | **Move to Calendar.** A month grid of events and ICS import of events are Calendar's job. `calendar-export-ics` stays here as a feed of dated tasks |
| productivity Captures tab | generic lens records, type `capture` | **Merge** into the Inbox: a capture becomes a task in one tap |
| attention Focus desk | 25 (`server/domains/attention.js`) | **Merge:** `pomodoro*` (5) as the one focus timer, `planner*` (4) as the day planner, `distraction*` (4), `energyTag`, `peakHours`, `focusAnalytics`, `focusScore`, `focusMode*` (2). **Drop** `priorityMatrix` (second Eisenhower; productivity's reads real tasks). `attentionBudget` is Later and must be labelled an estimate |
| attention focus blocks | `calendarReserve`, `calendarBlocks`, `calendarRelease`, `calendarUpdate` | **Move to Calendar** as its "focus time" events. Today they live in attention's own store and never reach any calendar |
| attention Threads and Cognition tabs | 6 in `server.js` (`status`, `create_thread`, `complete_thread`, `list_threads`, `queue`, `add_background`) plus the emergent panels | **Move to Mind of Concord.** These schedule Concord's own reasoning threads, not a person's attention. The Mind of Concord sheet already claims the forgetting panel; it should list these too |
| goals personal | generic lens records `goal` and `challenge`, plus lens actions `list`, `list_mine` | **Merge:** personal goals stay as a room. Challenges are self-declared streak trackers, the same job as habits, so they fold into habits |
| goals OKR tools | 10 in `server/domains/goals.js` | **Keep** `checkin`, `progressChart`, `progressForecast`, `goalDecomposition`, `templates`, `dependencies` for personal goals. `reminder` folds into the one reminder engine. `okrScoring`, `alignmentTree`, `teamGoal` are team OKR tools (Weekdone, Perdoo): off the first screen, and the owner picks whether Projects takes them |
| goals agent autonomy | 13 in `server.js` (`propose`, `evaluate`, `approve`, `activate`, `progress`, `complete`, `abandon`, `delete`, `list`, `get`, `auto_propose`, `config`, `status`) | **Move to Agents.** This is Concord's own goal governance, not the user's goals. The Agents sheet does not list it yet |
| daily (incoming, per the Daily sheet) | `habit-*` (5), `HabitBuilder`, the focus and pomodoro parts of `DailyTodayPanel` | **Merge** into the one habit store and the one focus timer. Daily's `productivityScore` is not carried over |
| goals Reddit feed, productivity GitHub repos | 0 actions | **Drop.** A subreddit feed and an open-source tool search are not the user's job here |

**Count change: none.** goals and attention were already counted as merges in the sort; the pieces that leave (to Calendar, Mind of Concord and Agents) are parts of lenses.

**Fix before ship:**
- **Reminders fire at the wrong hour.** The form sends a `datetime-local` value (the user's wall clock, no zone) and the sweep compares it with the server's UTC clock (`computeDueReminders`). A 9:00 reminder in New York fires at 4:00 in the morning in winter. Store an instant with the user's zone.
- **A reminder that comes due while no tab is open is lost.** The sweep marks it fired whether or not anyone was connected, and "Check what's due now" only returns reminders not yet fired. The panel's own comment says the manual check catches these; it can't. The code also says Concord has no push pipeline, but `server/lib/push.js` (Web Push and Expo) is fed from `createNotification`, which goals reminders already use. Route task reminders through it, keep unseen ones in the bell, and add snooze.
- **"Today" is the server's UTC day almost everywhere.** `today-view` and `upcoming-view` take the browser's date; quick-add parsing ("today", "tomorrow", "friday"), `dueState`, habit check-ins, both streaks, `focus-stats`, karma, `eisenhower-matrix` and attention's `fDateKey` do not. From 7 pm in New York, "tomorrow" lands two days out and a habit ticked at 9 pm counts for the next day.
- **Location reminders are offered and never fire.** The sweep only fires `kind: "time"` and nothing reads a location. Remove the option until there is real geofencing.
- **Sharing does nothing for the other person.** `project-share` and `task-assign` save a record; `task-list` only reads the owner's own tasks, so a partner never sees the shared project or an assigned task. Make it real or hide it.
- **Focus mode says it mutes notifications; nothing reads it.** No code outside `attention.js` checks `focusMode`. Either mute Concord toasts and the bell while it is on, or call it a label.
- **Misleading labels.** The calendar panel says "two-way ICS sync" (it imports events as tasks and exports a file). Attention's "Calendar integration" never touches Calendar.
- **Recurrence bugs.** Monthly on the 31st overflows (`setUTCMonth`: Jan 31 becomes Mar 3). Complete, reopen and complete again spawns a second next copy. Habits ignore cadence: the create form never sends one and the streak walks day by day, so a weekly habit can never pass 1.
- **Goal reminders only fire when someone opens the reminder list** (`fireDueReminders` runs on reads; there is no heartbeat), and "monthly" means 30 days.
- **Check:** `listGoalsFromLensStore` lists goals with no owner or owner `anon` to every signed-in user. Confirm signed-out creation can't make one, or stop listing them.
- **Pressure.** Four streak counters (header "N-day streak" on every tab, habit flames, goals' "On a Roll" badge, Challenges) plus karma levels from Beginner to Grandmaster and goal XP. One missed day resets a streak to 0, with no rest days. See the defaults in section 4.

Duplicates: three focus timers (productivity `focus-log`, attention `pomodoro*`, daily `focusTimer`); habit trackers in productivity, daily, wellness (Mind keeps it in its sheet), game and reflection `habitTracking`, plus goals Challenges; two Eisenhower matrices; a day planner whose items are free-text names, not tasks; reminders in productivity, goals and calendar; captures kept apart from tasks; personal goals in generic records while OKRs sit in domain state; `goals.list` exists both as a `server.js` macro (agent goals) and a lens action (personal goals).

**Habits, one owner.** Five lenses keep habits. This app owns the one habit store (TickTick's model, and the sort gives habits here); the Daily sheet agrees and sends its habits here. The Mind sheet still keeps wellness habits: proposal is that Mind shows today's habits from this store, and the owner settles it.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Busy person | Todoist | Get a task out of my head in five seconds | "Pay rent Friday 9am, every month" in their head | Rent paid on the 1st every month, no late fee | Quick add parses date, time, repeat, project; the next month's copy lands on the right day |
| Busy person | Todoist, TickTick | Be reminded when it matters | A dentist call to make at 10 tomorrow | They call at 10 | Reminder shows on a locked phone at 10:00 local, or waits in the bell if push isn't set up |
| Busy person | Things | Decide what today is | 40 open tasks, Monday morning | The four things that mattered got done | Today by their own date; overdue shown apart, not hidden; drag to reorder |
| Planner | Sunsama | Timebox the day around meetings | Today's tasks and three meetings | They stop work at 6 with the important work done | Drag tasks onto hours; Calendar events show as busy; "overbooked by 40 min" said plainly |
| Focused worker | TickTick focus, Forest | Work on one hard thing without drifting | A report due Friday | Two hours of real work on the report | Timer survives reload; sessions logged against the task; distractions noted |
| Self-improver | TickTick habits, Streaks | Build a habit without guilt | Wants to read most days | Reading five days a week by spring | Check-in by local date; "5 of the last 7 days"; skip and rest days; weekly habits counted by week |
| Self-improver | Things areas, Sunsama weekly objectives | Tie tasks to a goal | "Run a 10K in March" | Race run in March | Goal shows linked tasks done, check-ins and a forecast drawn from the user's own numbers |
| Household | Todoist shared projects | Share the chores and groceries list with a partner | Two phones, one list | Nothing bought twice | Partner sees the project and ticks items; each sees the other's ticks |

Real devices: a phone for capture and reminders (lock screen, app closed, which needs VAPID keys and the service worker); a laptop for planning the day; a second time zone (a trip, or a phone set to another zone) for the reminder and "today" tests.

Won't do: auto-schedule the whole day with AI (Motion); team project management (that is Board and Projects); location reminders until real geofencing exists; paid plans or anything with money (payments wait); medical or therapy goals (Mind and Healthcare).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Capture · type | Natural-language quick add | Must | date words (today, tomorrow, weekdays, "next week", "Dec 20", "12/20", ISO), time, `p1`–`p4`, `#project`, `@label`, repeat; live preview chips; parsed in the user's zone | none | `task-parse`, `task-quick-add` + client sends local date and zone | "pay rent friday 9am every month #home p1" typed at 11 pm ET Thursday lands Fri 09:00, monthly, Home, p1 |
| Capture · inbox | Inbox with captures | Must | ⌘N capture from any lens, convert to task, delete | none | lens records type `capture` + **new** convert | a capture from Chat becomes a task with its text |
| Organize · structure | Projects, labels, priorities, subtasks | Must | colour, rename, archive; subtask due and priority; move between projects | none | `project-*`, `label-*`, `task-update`, `subtask-*` | deleting a project asks what happens to its tasks |
| Repeat · rules | Recurring tasks | Must | daily, weekdays, every N days or weeks, "every Monday and Thursday", monthly by date with end-of-month clamp, yearly; from due date or from completion; edit in words in the detail view | none | `normRecurring`, `advanceDate`, `task-complete` | Jan 31 monthly → Feb 28 → Mar 31; complete, reopen, complete leaves one next copy |
| Remind · fire | Reminders that really fire | Must | at a time in the user's zone, several per task, snooze 10 min / 1 h / tomorrow, default reminder at due time, missed ones kept in the bell | none | `reminder-*`, `productivity-reminder-sweep`, `createNotification`, `server/lib/push.js` | 9:00 ET reminder arrives at 9:00 ET on a phone with the app closed |
| Plan · today | Today and Upcoming | Must | local date, overdue group, reorder, "move overdue to today" | none | `today-view`, `upcoming-view` | at 11:30 pm local, Today still shows today's tasks |
| Plan · find | Saved filters | Expected | project, label, priority, due bucket, text, assignee; counts | none | `filter-*` | saved "p1 this week" count matches the list |
| Plan · timebox | Day planner with real tasks | Must | drag a task onto an hour, resize, done; calendar events shown as busy; capacity and "overbooked" | none | `planner*` pointing at task ids; Calendar events read | a 10:00 meeting blocks 10:00; moving a task keeps its id |
| Focus · timer | One focus timer | Must | 25/5 or custom, start, pause, stop, interrupt, attach to a task; survives reload | none | `pomodoroStart`, `pomodoroStatus`, `pomodoroComplete`, `pomodoroInterrupt`, `pomodoroStats` (`focus-log` folds in) | reload mid-session, same remaining time; one session logged once |
| Focus · review | Focus analytics | Expected | minutes per day and week, by task and project, distractions, peak hours from energy tags | none | `focusAnalytics`, `peakHours`, `energyTag`, `distraction*` | a logged 25-minute session shows in today's total |
| Habits · keep | Habits | Must | daily, weekly (N times), chosen weekdays; skip and rest days; check-in by local date; consistency over 7/30 days; streaks off by default | none | `habit-*` (one store), Challenges folded in | weekly habit done Mon and Thu counts the week done |
| Goals · track | Personal goals | Expected | target date, linked tasks or projects, check-ins with confidence, chart, forecast with its data points shown, templates | 6 honest templates | goals `checkin`, `progressChart`, `progressForecast`, `templates`, `goalDecomposition`, `dependencies`, one goal store | forecast refuses with under 2 check-ins |
| Share · list | Shared project | Expected | invite by username, editor or viewer, assign, comments; partner sees it in their own list | none | `project-share`, `task-assign`, `task-comment-*` + **new** shared reads | partner's Today shows an assigned task due today |
| Out · leave | Export | Expected | CSV and JSON of everything; ICS feed of dated tasks | none | `calendar-export-ics` + **new** CSV/JSON | export, wipe, import: same tasks, repeats and labels |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not Board's Cork Wall (cards on a wall), HR's Punch Clock (manila cards in a rack, carbon-copy blue), Food's Recipe Tin (index cards in a tin), Calendar's Almanac (dates on buff paper), Daily's Five-Year Diary (a dated memory book, moss green) or Chat's Notebook (a ruled page).

**A. The Tickler File (recommended).** The paper tool people used for dated tasks before apps: a drawer with 31 numbered day folders and 12 month folders, each slip filed under the day it needs doing, and each morning you pull today's folder to the front. Red-rope pressboard folders, buff tab stock, pencil notes, a date stamp on the desk.
- **Signature: the refile.** When the server confirms a recurring task is done and returns its next copy, the slip slides out of today's folder and into the tab for its next date, and that tab shows the date the server computed. A wrong recurrence is visible at a glance. One-off tasks drop into the "done" pocket at the back, which empties at the user's midnight and never counts at them. A reminder the server fires pulls its slip forward with a stamped time.
- **Palette family:** red-rope brick-brown pressboard, buff tab stock, graphite, with date-stamp ultramarine as the only action colour (quick add, Start focus, the refile's stamp).
- **Type:** League Gothic for tab numbers, dates and room titles; Familjen Grotesk for controls; Intel One Mono for times, durations and counts.
- **Rooms as drawers:** Today (the pulled folder), Upcoming (the day tabs), Projects, Focus, Habits, Goals.
- **Check at pitch:** ultramarine against HR's carbon-copy blue, Agents' cobalt and Calendar's sky blue; keep it warmer and more violet than all three and test swatches side by side. The Atelier uses ultramarine too, but only for outside reference images, never as an action. Red-rope brick against Food's paprika and the Auction House's oxblood; keep it browner and use it for surfaces only.

**B. The Kitchen Timer.** A wind-up timer on the counter and the day as its dial; focus leads and tasks sit around the dial as wedges. Signature: the dial winds back to zero only when the server logs the session. Risk: it puts focus first when most people come for the task list, and the classic tomato timer sits close to the Fridge Door's tomato red.

**C. The Sorting Frame.** A post office sorting case: a wall of wooden pigeonholes, one per project or day, with slips pushed into them. Signature: a slip drops into its hole only when the server confirms the task saved there. Risk: post and slips sit close to Messages' Pneumatic Tube, and a grid of holes reads as storage more than a plan for today.

## 4. First ten minutes and defaults

First open: Today, with the quick-add box focused and the line "Type it the way you'd say it, like: call the dentist tomorrow 10am." The user's time zone is detected and shown ("Times in New York. Change"). Three buttons: **Add a task**, **Plan today**, **Start a focus timer**. No sample tasks are saved, no streak badge, no karma.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a task | the parsed text | Inbox unless `#project` | Today if dated today, else Inbox or Upcoming, with a toast saying where | the task, so its chips can be fixed |
| New project | name typed | list, no due date | Projects | the empty project, quick add inside it |
| New habit | name typed | daily, any time, streak hidden | Habits | its weekday picker |
| New goal | name typed | personal, no target date yet | Goals | target date field, then "link tasks" |
| Start focus | the selected task, or "Focus" | 25 min work, 5 min break | Focus | the running timer |

Empty states: Today empty says "Nothing due today. Add one, or pull something from Upcoming." Upcoming empty says "Tasks with dates land on their day here." Habits empty says "Pick one small thing you'd like to do most days." Goals empty says "A goal is something you'd like to be true by a date; tasks move it."

**Defaults against pressure:** streaks, karma and goal XP are off by default and live in Settings. When on, a habit shows consistency first ("5 of the last 7 days"), a missed day never shows a broken-streak message, rest days don't count against it, and there are no levels like Grandmaster. Overdue is a calm group, not red alarms.

Selection rules: the open task stays open across rooms; a running focus timer stays in the top bar in every room and never stops when the tab sleeps; Today never scrolls on its own when a reminder arrives.

What else makes noise: the site music bar, install banner and toasts. With focus mode on, Concord's own toasts and bell hold until the session ends, and the screen says which are held.

## 5. Data, in and out, edges

Save: a heavy user has 3,000 tasks, 50 projects, 20 habits with years of check-ins and a few thousand focus sessions, all in per-user maps on `STATE.productivityLens` and attention's focus state, written through `saveProdState`. Data saved by the old version must still load: tasks with naive `remindAt` strings are read as the user's zone at first open after the fix, once. The one store per thing (habits, timer, reminders, planner items as task ids) gets a migration from each old store, reported in counts.

**Calendar links** (Calendar has its own sheet): Calendar shows dated tasks with a time, read-only, and opening one comes here; the day planner shows Calendar events as busy blocks; focus blocks become Calendar's focus-time events; ICS import of events goes to Calendar; this app keeps an ICS feed of its dated tasks. Task reminders stay here, sharing Calendar's delivery path (`createNotification` and `lib/push.js`); this differs from the Calendar sheet's line that takes "reminders" from productivity, and the owner picks.

| In / out path | Round-trip test |
|---|---|
| Todoist CSV in | 500 tasks with projects, labels, priorities and repeats intact |
| TickTick CSV in (Later) | habits and tasks land in the right stores |
| CSV and JSON out | export, wipe, import: same tasks, repeats and reminders |
| ICS feed of dated tasks out | Apple Calendar subscribes and shows them at the right local time |

| Job | Edge case | Test or reason |
|---|---|---|
| Remind | clocks change for daylight saving | a 9:00 reminder the day after still fires at 9:00 local |
| Remind | user flies to London | reminders follow the zone they were set in, with a one-line note on change |
| Remind | task deleted with reminders on it | its reminders go too |
| Repeat | yearly on Feb 29 | lands Feb 28 in other years |
| Today | 11:59 pm and 12:01 am local | the task moves to "overdue" only after local midnight |
| Habits | check-in after midnight for yesterday | "log for yesterday" works and the week stays right |
| Focus | timer running in two tabs | one session, both tabs show it |
| Capture | quick add offline | queued, then saved once, with a note |
| Share | partner removed | loses the project at once; assigned tasks return to the owner |

## Build plan

1. Owner picks the identity, settles who owns habits (here or Mind), and whether team OKRs stay or go to Projects.
2. Time fixes first: store reminder instants with a zone, send the user's date and zone on every call, and replace every server-UTC "today".
3. Reminders through `createNotification` and `lib/push.js`, missed ones kept in the bell, snooze; goals reminders and the heartbeat folded into the same sweep.
4. One store each: focus timer (attention's), habits (with cadence, skips and Challenges folded in), planner items as task ids, captures into the Inbox, personal goals off generic records into the goals domain.
5. Honesty fixes: remove location reminders, make sharing real or hide it, make focus mode mute or rename it, fix the calendar labels, the month-end and reopen bugs, and the goals visibility check.
6. Moves: calendar view and event import to Calendar, focus blocks to Calendar's focus time, Threads and Cognition to Mind of Concord, agent autonomy to Agents; drop the Reddit feed and repos section. Redirect `/lenses/goals` and `/lenses/attention` to rooms here; no domain deleted.
7. Pressure defaults: streaks, karma and XP off by default; consistency over streaks.
8. Builder walk on a phone with the app closed at reminder time and in a second zone, then a role walk as a busy person who plans a week, keeps one habit and shares a grocery list.

Reuse: productivity's 46 task actions and `ProductivityQuickAddPanel`, `ProductivityTodayPanel`, `ProductivityTaskDetail`; attention's `FocusToolkit` timer and planner; goals' `checkin`, `progressChart` and `progressForecast` with their one progress rule; `createNotification` and `server/lib/push.js`; the SSRF-guarded `fetchPublicUrl`; goals' `localDayKey` for local dates.

## Folded lenses

### attention (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Focus timer: `pomodoroStart`, `pomodoroStatus`, `pomodoroInterrupt`, `pomodoroComplete`, `pomodoroStats` | Focus room, the one timer; the running timer also sits in the top bar in every room |
| Day planner: `plannerGet`, `plannerAddTask`, `plannerMoveTask`, `plannerRemoveTask` | Today room, "Plan today" (timebox real tasks onto hours) |
| Distraction notes: `distractionLog`, `distractionUpdate`, `distractionDelete`, `distractionSummary` | Focus room, beside the running timer |
| Focus review: `focusAnalytics`, `focusScore`, `peakHours`, `energyTag` | Focus room, Review panel (minutes by day, task and project; peak hours) |
| Focus mode: `focusModeGet`, `focusModeSet` | Focus room toggle (mutes Concord toasts and the bell, or is renamed a label) |
| Attention budget: `attentionBudget` | Today room planner capacity line, Later, labelled an estimate |
| Focus blocks: `calendarReserve`, `calendarBlocks`, `calendarUpdate`, `calendarRelease` | Moves to Calendar as its focus-time events; the planner shows them as busy |
| Cognitive threads and the Cognition tab: `status`, `create_thread`, `complete_thread`, `list_threads`, `queue`, `add_background` (`server.js`), dream, forget and repair panels | Moves to Mind of Concord (Concord's own reasoning threads, not a person's focus) |

Dropped: `priorityMatrix` (a second Eisenhower matrix; productivity's `eisenhower-matrix` reads real tasks).

### goals (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Personal goals: generic records `goal`, lens actions `list`, `list_mine` | Goals room, the goal list (moved off generic records into one goals store) |
| Check-ins and progress: `checkin`, `progressChart`, `progressForecast` | Goals room, goal detail (forecast refuses under 2 check-ins) |
| Planning a goal: `goalDecomposition`, `dependencies`, `templates` | Goals room, new goal and "link tasks"; decomposed steps become tasks |
| Goal reminders: `reminder` | The one reminder engine (task reminders, bell and push) |
| Challenges (generic records `challenge`) | Habits room, as habits with a target count |
| Milestones panel (completed goals timeline, badges, XP) | Goals room, "Done" list; badges and XP off by default in Settings |
| Team OKRs: `okrScoring`, `alignmentTree`, `teamGoal` | Goals room, "Team OKRs" section off the first screen, until the owner picks whether Projects takes it |
| Agent goal autonomy (13 in `server.js`: `propose`, `evaluate`, `approve`, `activate`, `progress`, `complete`, `abandon`, `delete`, `list`, `get`, `auto_propose`, `config`, `status`) | Moves to Agents (Concord's own goal governance) |

Dropped: the Feed tab (a Reddit productivity feed, not the user's job here).

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
