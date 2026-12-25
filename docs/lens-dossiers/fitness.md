# Fitness: The Platform

## 1. Identity

Approved look 2026-12-22: a competition lifting platform at six in the morning. Rubber mats, an oak board, a
knurled steel strip for the rooms, a slate for records. Platform turquoise is the only action colour. Fonts:
Anton for the lift's name, Rubik for controls, Roboto Mono for weights and times. The oak, the rubber, the
plates and the three lamps are ray-traced (`concord-frontend/public/fitness/`). Colours and sizes live in
`components/fitness/platform/platform.module.css`.

**Signature moment.** The judges' three lights. White comes on only when the server has the set. Red means it
was refused, and says why. With no signal they stay dark and say "On this device".

Rooms, once each: **Today, Lift, Activities, Plan, Body, Coach, Club.**

## 2. What it does

- **Lift.** The bar is drawn loaded with the plates that person owns, and says so when their plates can't make
  the weight. Each set opens on last time's numbers, or the next step worked out from them, with the reason in
  a sentence. A lift marked as painful is never told to go up. One rest clock, right after the screen has been off.
- **It keeps going without a signal.** Sets are held on the device and sent in order later. One sent twice counts once.
- **Workouts** can be built, repeated, and shared as a page anyone can open and try without an account. The
  page has the exercises, never the sharer's sets or weights.
- **Activities.** Typed in, recorded with the phone, or read from a .gpx, .tcx or .fit file, many at once. A
  route brings splits, climb, heart-rate zones and best times. A stretch of road can be timed on every route
  that covers it, and only that person sees it.
- **Plan.** A block laid out from a few answers, by rules anyone can read. Missed days move or are let go, and
  either can be undone.
- **Body.** Weight as a seven-day average, sleep, resting heart rate, HRV and tape measurements. No calories,
  no target weight, no verdict.
- **Coach.** A code joins a group. Each person switches on what is seen, and a coach sees totals until they
  look for someone. A coach sends workouts; the person decides whether to take them.
- **Club.** Adds up what members choose to count. Nobody is named or ranked, and no total shows until enough
  people have said yes that nobody can be picked out.
- **History comes in** from Strong, Hevy, Apple Health and daily sheets (Whoop, Oura, Fitbit). **Everything goes
  out** as CSV, JSON and GPX.

It is not medical advice, and says so.

## 3. Records

`floor-*` actions in `server/lib/fitness/` (`floor.js` the log, `records.js` bests and the next step,
`track.js` routes, `plan.js` plans, `people.js` coach and club). They use the stores Fitness always had, so old
workouts, runs, gear and plans open here.

- Weights are kept in kilograms and distances in kilometres, and shown in the person's own units.
- Weight, sleep and heart rate are shared with the Wellness records, so a reading added in either shows in both.
- The shared workout is read at `/api/public-share/workout/:slug`, which runs one fixed action and has its own
  request limit.
- Files are read in the browser. Only the route, times, height and heart rate are sent.
- A photo is refused if it can't be read. (Before this, any photo over 10,000 characters sent through the
  shared action route was cut short on the way in. That is fixed for every app in `server/server.js`.)

## 4. The old actions: used, merged or retired

| | Actions |
|---|---|
| **Used** | `activity-photo-*` (photos), `activity-summary` (the card on Self), `generate-program` (a care-plan pipeline), `feed` (new exercises from wger, for agents; no button) |
| **Merged** | `workout-*`, `activity-*`, `gps-*`, `route-*`, `gear-*`, `goal-*`, `personal-records`, `plan-*`, `workout-plan-generate`, `periodization`, `progressionCalc`, `training-load`, `fitness-freshness`, `activity-heatmap`, `hr-zones`, `race-predictor`, `recovery-*`, `hrv-*`, `fitness-dashboard`: a room does each job. The old names still answer, for agents that use them |
| **Replaced, then removed** | `club-*` (now a club without ranks), `challenge-*` (now targets), `segment-*` (now private stretches), `workout-delete`, `plan-session-move` |
| **Retired, removed** | `activity-kudos`, `activity-comments` and leaderboards (a log, not a contest); `training-readiness`, `body-battery` and `vo2max-estimate` (a score with no honest basis here); `bodyCompReport` (BMI and body-fat verdicts); `classUtilization`, `attendanceReport`, `recruitProfile` (ran on typed-in lists); `wearable-*` (linked nothing); `feed-library` |
| **Held** | `beacon-*`, live location for a friend. It needs the lock-screen tracking only a phone app can do |

Clients, programs and classes written on the old Coach screen are shown there to whoever has some, to download
or delete. Blood pressure stays with Healthcare. Steps, water and calories are no longer logged here.

## 5. Connections

- A planned day goes on the **Calendar** in one action, from its button, the thread or an agent
  (`training-calendar` in `server/lib/handoff/steps.js`). It can be undone, and moving the day moves the booking.
- A **Travel** trip can put a no-equipment session on each day away (`trip-training`). That can be undone too.
- A session, workout, activity or planned day can become a note or a page. A workout or planned day can become a task.

## 6. Proof

`server/tests/fitness-floor.test.js`, `server/tests/handoff-passports.test.js`,
`server/tests/sanitize-keeps-files.test.js`, `concord-frontend/tests/fitness-platform.test.tsx` (the real screens
against the real actions). Walked in a browser at 1440 and 390 wide on 2026-12-25 with one, two and no accounts:
built, shared and started a workout, logged through a dropped signal, had a set refused, read files from a watch,
planned three weeks, coached and joined a club. Not tried yet: recording on a real phone outdoors, a real Apple
Health export, a real Whoop or Oura sheet.
