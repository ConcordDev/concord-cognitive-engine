# Productivity — The Tickler File

## 1. Identity
31 numbered day-folder tabs, month tabs behind, today's red-rope
folder pulled forward with task slips, recurring slip refiled with an
ultramarine "Next:" stamp. Rooms Today · Upcoming · Projects ·
Focus · Habits · Goals once. Approved look 2026-12-22 (maintainer);
concept `concept-ticklerfile.webp` in the approved-looks package
(snapshot transport is text-only — include/reference the picture in
the PR when it opens).

## 2. Substrate
Existing `productivity.*` records preserved: tasks (priority, labels,
subtasks, comments, assignee), projects, labels, habits, focus
sessions, reminders, saved filters, ICS calendar, collaboration.
Tickler layer adds `tickler-board/parse/add/update/habits/
habit-checkin/focus-stats/export/import/calendar-reminder`,
`goal-*`, `focus-log-elapsed` over the same records — no second
task store. Saved slips/projects/habits read back unchanged.

## 3. Honesty rules
- Recurrence is civil-date math: monthly Jan 31 → Feb 28 → Mar 31
  (anchor preserved), yearly Feb 29 → Feb 28 → leap Feb 29,
  monthly last/nth weekday computed, weekday skips weekends,
  every-N-days crosses DST as calendar days. Stamp date is the
  server-computed next due and agrees with the refiled slip.
- Quick-add previews first: parse creates nothing, no project is
  created and no person assigned from a parse; @words are labels.
  Confirm files exactly the edited preview. Invalid dates flagged.
- Counts reconcile on stated bases: today open = due today +
  carried over, done today separate; day-tab count = open slips due
  that day; open = carried + due today + upcoming + no date.
- Habits are recorded check-in dots, last 14 days, no streak kept
  or shown, future check-ins refused. "Missed a day? Nothing is
  broken."
- Focus logs actual elapsed seconds from the timer, never the
  target; no productivity score. Karma/streak macros remain
  registered for their own tests, unsurfaced here.
- Goals progress only from recorded milestones + linked slips
  done, basis stated; no typed percentage.
- Calendar reminder via existing Calendar dispatch, exactly one
  event per slip: dedupe basis slip+date+time+timezone; a
  date/time/timezone change moves the existing event
  (`events-update`, else delete+create — never a stale second
  event); slip delete removes its event. Absent/failed dispatch
  says so honestly, no reminder claimed sent. In-app only — no
  push notification claimed. Location reminders unsurfaced (they
  never fire in substrate).
- Legacy/agent macros (`task-add/update`, `subtask-add/update`)
  validate-then-mutate on the same basis as the Tickler surface:
  real-calendar dates, existing project, recognised recurrence,
  priority 1–4, assignee through the account resolver — refused
  writes change/store nothing. Completing an already-done slip
  is idempotent (no second refile, `completedAt` unchanged);
  reopening a recurring slip keeps its already-refiled next slip
  (named in the result/UI) and re-completing dedupes against it.
  Impossible reminder times and board `today` values are refused
  / fall back — never rolled over, never a throw.
- Done-today slips stay listed in today's folder and reopen by
  unchecking; counted separately from open slips.
- Saved/filed copy only after server confirm; overdue is calm
  "carried over", no guilt framing.

## 4. Ecosystem
Calendar reminder is the one real handoff (above). Calendar /
Projects / Daily / Messages footer links are link-only, labelled
nothing shared automatically. Export JSON carries provenance;
import dedupes content+due date and names rejected rows.

## 5. Unsurfaced (named, records preserved)
Karma + completion/habit streaks, Eisenhower matrix, project
sharing/assignment/comments, ICS import/export, saved smart
filters, location reminders, open-source tooling repos panel.
Month/day tabs are current-month folder indicators (open-slip
counts, hover title), not navigation — held because the board
serves the viewer's current month and Upcoming already lists
slips filed ahead; month browsing needs a board month parameter
and is named here rather than faked with dead tab buttons.
Old panels remain in tree unmounted — do not re-wire into the
Tickler File page.

## 6. Held for Home/PR pass
Manifest label/tier/actions still describe the old
notebook/spreadsheet suite (`REAL_LIVE`, artifact macros) — shared
file untouched per Claude scope; rename/tier owed when Home lands.
No new font used (system serif), so no `tests/setup.ts` change.

## 7. Proof
Server honesty pins `productivity-tickler-honesty.test.js`;
frontend `productivity-ticklerfile.test.tsx`; live dev walk with
labelled TEST data, fresh-load true-390 every room. Exact counts
in the build report / PR when opened. Not ready until merge +
deploy + independent live second walk.

## 8. Product Standard
Standalone task file a person can keep open: file a slip the way
you'd say it, see today pulled forward, recurring slips refile
themselves on the right civil date, habits without streak
pressure, focus time as it actually passed, goals that only move
when recorded work moves. Classification: REAL_WORKSPACE record
surface (manifest tier held, §6).

## 9. Figma refine (lens 3/50, 2026-12-26)
Archetype: Task Workspace (existing foundations set; fit earned —
capture/file-by-date/return-today/refile-recurring; Records implies
custody, Private Page reflection, Creative production). Tickler File
identity distinct, not a template. Figma file
XxzP5rS2X3ZCbgavqSBj1K, section 03 Productivity (desktop 1440 +
390 + states, illustrative labelled), 1 batched write.
Archive 1a5856f24 applied onto the stack preserving main since
archive base: reminder timezone/fireAtUtc, location refusal,
missed/seen reminders — the missed banner ("Came due while you
were away" + Got it) now surfaces in the Tickler File; the old
page's responsive header class was in the replaced page only.
Standing checks: tickler-update validate-then-mutate atomic
(refused update changes nothing, fail-before pin); generic shell
export provider with excludeStateLeg (own tasks/projects/labels/
habits/focus/goals/reminders/filters/calendar-reminders/owner
shares once; assignee/collaborator/comment ids masked, names/
roles only; other user absent — full-collector pin); every
Tickler call inlineError via run() spec object with humanised
refusals; cross-user update/delete/seen refused; counts on
stated bases; project sharing remains owner-asserted and
unsurfaced (grants no read path; consent flow unbuilt, named).
Record only. Not ready until split PR, merge, deploy, independent
live second walk.

AUDIT-1 pass 2 (SEND BACK P2×4 P3×3, fixed): legacy
task/subtask atomic + valid date/project/assignee/recurring;
double-complete idempotent with reopen interplay named above;
Calendar reminder lifecycle move/timezone/delete exactly-one;
impossible reminder/board dates refuse/fall back. P3: open-slip
checkbox is an explicit empty white box (ultramarine check when
done); generic-export pin asserts all 10 row types; done-today
listed + reopenable, month/day tabs named held in §5. Fail-before
pins: server honesty 18 pass/8 fail and frontend 4/5 on
262ec5f11; after fix server related 89/89, frontend 5/5, live
re-walk of touched paths (records in the refine queue folder).
No Figma writes this pass (checkbox fix matches the existing
section 03 empty-box frame). Record only; not ready until split
PR, merge, deploy, independent live second walk.
