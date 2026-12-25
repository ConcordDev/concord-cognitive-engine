# Fitness — product sheet

> **Superseded (2026-12-25).** Fitness is now The Platform. The screens and components named below are
> gone. What exists today, and what became of each action, is in
> [`docs/lens-dossiers/fitness.md`](../lens-dossiers/fitness.md). The rest is history.

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** log every lift and every run in one place, see real progress from your own numbers, track your body weight without a diet attached, and coach clients from the same app.

## 0. Intake

Lenses merged in: `fitness` (home, standalone). Pieces coming in from `wellness` under the Mind sheet (`docs/lens-specs/mental-health-product-sheet.md`): weight, calories, body fat, blood pressure and workouts. Pieces coming in from `sports` under the Sports sheet (`docs/lens-specs/sports-product-sheet.md`): its athlete training actions, `TrainingLog` records and the Workbench tab.

`app/lenses/fitness/page.tsx` is a 4-line re-export of `components/fitness/FitnessApp.tsx` (2,429 lines). That file wraps everything in `NorthStarFrame` with 15 tabs: one "Training" tab that mounts `FitnessStravaSection` (10 sub-tabs of `Strava*` panels), six coach CRM tabs (Clients, Programs, Workouts, Classes, Teams, Recruiting) on the generic artifact store, and eight personal tabs (Log, HR zones, Recovery, Activity, AI plan, Finish, Routes, Feed).

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| fitness (personal training log) | 72 | Keep as the core: workouts, activities with kudos, comments and photos, GPS recording and GPX import, routes, HR zones, training load, VO2max and race predictor, HRV, goals, PRs, gear, plan calendar, segments, clubs, challenges, Beacon, the wger exercise feed |
| fitness (coach calcs) | 6 | Keep `progressionCalc`, `periodization`, `bodyCompReport`, `classUtilization`, `attendanceReport` for the Coach room. `recruitProfile` leaves the shelf with the Recruiting tab (below) |
| wellness metrics (body types only) | 5 shared | **Merge in:** `metrics-log`, `metrics-list`, `metrics-update`, `metrics-delete`, `metrics-trend` for `weight_kg`, `body_fat_pct`, `systolic`, `diastolic`. Sleep, resting HR, HRV, water and steps stay in Mind's store; Fitness reads them |
| wellness calories | part of the above | **Split:** calories eaten go to Food's nutrition (calorie goals off by default there); calories burned stay in Fitness as a device estimate, never a target |
| wellness workouts | 3 | **Merge** `workouts-log`, `workouts-list`, `workouts-delete` into the one Fitness session history |
| sports training | 5 | **Merge** `trainingPlan` into the one plan flow and `performanceStats` into progress; `training-delete` and `TrainingLog` fold into the session history. `injuryRisk` and `teamAnalysis` stay only if their "rule-of-thumb, not a validated model" note shows on screen; otherwise drop. Drop the Workbench's broken "Team" button, the raw-user-id "DM coach" that sends age, sleep and an injury score, and the one-click public "Publish report" |

The capability map says 69 actions; the domain registers 78 today. Trust the code.

**Proposal for the owner (count unchanged):** the Teams tab (roster, season schedule, practice plans) and the Recruiting tab (a college recruiting pipeline with `recruitProfile`) serve a team coach and a recruiter, not a person training or a personal trainer. The Sports sheet keeps Sports a fan app with no coach tool and no roster of minors, so neither tab has a home there. Recruits are often high school athletes, so the pipeline holds minors' details. Proposal: take both tabs off the shelf now (no domain deleted, records kept and exportable); a real team-coach app (TeamSnap) would be a new app later and would add 1. Fitness stays one app; the merge map stays at 164. If the owner follows `lens-status.ts` and folds all of Sports into Fitness instead, the count becomes 163. Blood pressure comes here as the Mind sheet asks; if the owner would rather keep vitals with Healthcare (its sheet already lists vitals and wearable vitals import), it moves there with no count change.

**Fix before ship:**
- **Readiness and "Body Battery" invent numbers for a new account.** `StravaTrainingPanel` pre-fills sleep at 7.5 h. `training-readiness` starts at 65 and adds 15 for that sleep, so a person with no data sees 80 "prime". `body-battery` defaults sleep to 7 on the server and gets 7.5 from the panel, so it shows 85 "charged". Show "not enough data yet" until real sleep, HRV or activity exists; never default sleep.
- **Wearables are not connected to anything.** `wearable-link` only writes a record; there is no OAuth with Garmin, Fitbit, Whoop or Apple. The panel says "Connected devices" and "Link", and readings typed by hand into "Sync a daily reading" are stored with `source: "garmin"` (or whichever provider was picked). Wellness's `WearableImportPanel` reads only a pasted `type,value,date` list, not an Apple Health `export.xml`, a Fitbit export or a Garmin `.fit` file. Rename to "Enter a reading" and "Import a file", label hand entries `manual`, and say in the app exactly which file and which fields each importer reads.
- **Calorie targets by default.** Body Comp Tools offers "Cut (-500 cal)" with no floor, so a small, older, sedentary person gets a daily target near 1,000 kcal. Every generated plan writes a kcal line (fat loss "~-400 kcal", hypertrophy "~+250 kcal"). The rings default the Move goal to 600 kcal. Calorie targets are off by default; a person turns them on, a floor applies (no target under 1,200 kcal, and never under the person's own BMR), and plan nutrition says "eat to your goal" with protein ranges only.
- **Anyone can comment on someone else's private activity.** `activity-kudos` takes `ownerUserId` from the request and writes a comment or kudos onto that user's activity with no visibility check. Activities need a visibility setting, and kudos and comments only on activities the caller can see.
- **No privacy zone.** GPS tracks, segments and Beacon show exact start and end points; a run from the front door shows the house. Add a privacy zone (hide the first and last 200 m to 1 km near a saved place) before any activity or segment is shared.
- **Heart-rate defaults are silent.** `hr-zones` uses age 30 and resting HR 60 when none are given; the effort score assumes max HR 190 when unknown. Ask for age or a measured max, name the formula on screen (Tanaka 208 - 0.7 × age by default), and say that age formulas can be off by 10 to 12 bpm.
- **Made-up physiology.** `vo2max-estimate` returns a "fitness age" from an invented line (0.4 per year from a baseline of 48) and rates VO2max with one table for every age and sex. Drop fitness age, or use a published norms table by age and sex with its source. `bodyCompReport` silently assumes male and 30 years old; ask instead. BMI shows with its limits ("a screening number; it can't tell muscle from fat").
- **Zeros shown as readings.** `recovery-history` fills a missing sleep quality or recovery score with 0, shown as 0%. Missing is "not recorded".
- **Misleading labels.** "Body Battery" and "Training Readiness" are Garmin product names and "Relative Effort" is Strava's; rename to "Energy estimate", "Readiness" and "Effort score". "AI plan" and "AI workout planner" run a fixed template unless `CONCORD_FITNESS_PLAN_LLM` is on; call it "Build a plan". Client "progress photos" are a date and a label with no picture.
- **Units.** The logger stores weight with no unit, the header totals it as kg, and plan progression says "add 2.5 to 5 lb". Store kg, show the person's choice of kg or lb everywhere.
- **No unsafe goals.** Weight goals have no pace check. A goal faster than 1% of body weight a week gets a plain warning, and weight-loss goals are off for anyone under 18.
- **Shared chrome in the body:** `NorthStarFrame`, `RealtimeDataPanel`, `LiveFeed`, `DepthBadge`, `CommunityRedditSlot`. Remove (playbook rule 1).
- `workout-save` stores the client's object as is (id, dates and sets unchecked). Validate every field and mint the id on the server.

Duplicates: **sessions** (fitness `workouts`, fitness `activities`, wellness `workouts`, coach "Workout" records, sports `TrainingLog`) become one history with a type; **two loggers** (`WorkoutLogger`, `WorkoutFinishPanel`) become one; **three plan makers** (`workout-plan-generate` with its alias `generate-program`, the `plan-*` calendar, sports `trainingPlan`) become one flow; **body fat** computed twice (client `calcBodyFatNavy` and server `bodyCompReport`); **goals** (fitness, wellness, the `goals` lens); **HRV and sleep** (fitness `hrvSamples` and `recoveryEntries`, wellness metrics, Mind); **recovery and strain** (fitness `recovery-history`, wellness `recovery-score`, `strainLog`). `FitnessCoachWorkspace.tsx` (2,035 lines) is imported by nothing: an older copy of the coach tabs. Drop it.

Surfaces: **keep** `WorkoutLogger` (as the one logger), `StravaActivitiesPanel`, `StravaGpsPanel`, `StravaPlanPanel`, `StravaGoalsPanel`, `StravaSegmentsPanel`, `StravaClubsPanel`, `StravaBeaconPanel`, `StravaDashboardPanel`, `HeartRateZones`, `ActivityRings`, `FitnessKeepMenu`, `WgerFeedPanel`; **merge** `WorkoutFinishPanel` into the logger's finish step, `RoutesPanel` into GPS, `SleepRecovery` into a read of Mind's sleep; **rework** `StravaTrainingPanel` and `StravaWearablePanel` per the fixes; **drop** `FitnessCoachWorkspace`, `FitnessFeed` (Reddit).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Lifter | Strong, Hevy | Log a session at the gym | Under the bar, phone in one hand | Trains the right weights; beats last week | Each set shows last session's numbers; rest timer runs with the phone locked; session saved |
| Lifter | Hevy | Follow a routine and progress | Push/pull/legs, week 3 | Adds weight when ready | Starting a routine fills last weights; PR and estimated 1RM per lift with the formula named |
| Runner or cyclist | Strava | Record or import a run and review it | Watch or phone after a 10 km run | Knows splits and effort; shares with the club | File imports; map, splits, pace, elevation, HR zones; privacy zone hides home |
| Runner | Strava, Garmin Connect | Train for a 5K or half | Race in 10 weeks | Crosses the line on plan | Plan on a calendar, move a session, race predictor with its method named |
| Person tracking body weight | MyFitnessPal (weight only), Happy Scale | See the real trend under daily swings | Weighs most mornings | Understands the trend; no panic over one day | 7-day trend line, weekly rate, optional goal with a safe-pace check; no calorie target unless turned on |
| Person checking blood pressure | Paper log for a doctor | Keep a clean record for an appointment | Home cuff, twice a day | Doctor reads two weeks of readings | Log with time and arm; category shown; PDF or CSV export of the range asked |
| Personal trainer | Trainerize, TrueCoach | Program clients and check their work | Six online clients | Clients train the program; trainer adjusts | Client record, program with blocks, client's logged sessions visible, check-in notes |

Real devices: phone in the gym at 390 px (one hand, chalky fingers, screen locked between sets); phone in an armband or a watch for runs; files exported from Garmin Connect, Apple Health and Strava; a home blood pressure cuff (readings typed). Owner runs a real outdoor run, a Garmin `.fit` import and an Apple Health export.

Won't do: give medical advice, diagnose from heart rate or blood pressure, or replace a doctor or physio ("Fitness is for training and tracking. It is not medical advice." shown once under the title); set calorie targets or diets by default; claim a live device connection that doesn't exist; keep GPS running with the phone locked (a browser limit: the app says to record on the watch or phone app and import the file); take payments for coaching or classes (payments wait on money work; revenue stays a calculation).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Lift · log | One workout logger | Must | exercise search, sets with weight, reps and RIR, warm-up flag, supersets, notes, last session's numbers beside each set, kg or lb | ~150 stock exercises with muscle groups (wger, licence shown) | `workout-save`, `workout-list` (one store) | 5 exercises logged on a phone, reload, every set there |
| Lift · rest | Rest timer | Must | per exercise default, +/-15 s, sound or vibrate, runs locked | none | client timer started on a saved set | timer ends with the screen off |
| Lift · routines | Routines | Must | save session as routine, start from routine, reorder, folders | 4 starters: full body, upper/lower, push/pull/legs, beginner 3-day | **new** `routine-*` | starting a routine fills last weights |
| Lift · progress | PRs and estimated 1RM | Must | best weight, best e1RM (Epley, Brzycki, named), volume per week | none | `personal-records` (extend to lifts), `progressionCalc` | 100 kg × 5 shows e1RM 117 kg (Epley) |
| Lift · plates | Plate calculator | Expected | bar weight, plates owned, kg or lb | standard plate sets | **new** | 100 kg on a 20 kg bar shows 25 + 15 a side |
| Move · import | File import | Must | GPX now; `.fit` and `.tcx`; Apple Health `export.xml`; Strava bulk export; Strong and Hevy CSV; each says which fields it reads | none | `gps-record` (gpx), **new** parsers | a Garmin `.fit` 10 km lands with distance within 1% of Garmin's |
| Move · record | Live GPS in the browser | Expected | start, pause, stop, auto-pause, "keep the screen on" note | none | `gps-record` | 1 km walk records within 5% of a measured route |
| Move · review | Activity page | Must | map, splits per km or mile, pace, elevation, HR zones, photos, comments | OpenStreetMap tiles with attribution (owner decides) | `activity-detail` (write splits; none are written today), `gps-track` | 10 km run shows 10 splits summing to the total |
| Move · privacy | Visibility and privacy zone | Must | only me (default), followers, everyone; zones of 200 m to 1 km | none | **new**; `activity-kudos` checks visibility | shared map starts outside the zone; stranger's comment refused |
| Train · zones | HR zones | Must | age or measured max, resting HR, method named (Tanaka default, Karvonen, Fox with its error), manual override | none | `hr-zones` | age 40, rest 60, Karvonen: zone 2 is 132 to 144 bpm |
| Train · load | Effort and form | Expected | effort from HR using the person's own max, 42-day and 7-day lines | none | `training-load`, `fitness-freshness` | three days hand-checked |
| Train · plan | Plan calendar | Must | sessions on dates from routines, move one, reschedule missed | 5K beginner and 3-day strength plans | `plan-*`, `plan-session-move`, `plan-reschedule` | moved session stays after reload |
| Train · predict | VO2max and race predictor | Expected | method shown (Daniels VDOT), source run named | none | `vo2max-estimate`, `race-predictor` | 5K in 25:00 gives VDOT about 38.3 |
| Train · readiness | Readiness | Expected | only from real sleep, HRV and load; each factor shown | none | `training-readiness`, `body-battery` (renamed) | new account shows "not enough data yet" |
| Body · weight | Weight and trend | Must | kg or lb, 7-day moving average, weekly rate, optional goal off by default, pace warning over 1% a week, none under 18 | none | wellness `metrics-*` (moved) | 10 entries: trend matches a hand average |
| Body · measures | Body fat and tape measures | Expected | Navy method named with its error (about 3 to 4 points), waist, hips, chest | none | `bodyCompReport` (one) | known example matches the Navy table |
| Body · BP | Blood pressure log | Expected | systolic, diastolic, pulse, time, arm; AHA 2017 category; 180/120 or above shows an urgent card | AHA categories with source | wellness `metrics-*` (systolic, diastolic) | 185/125 shows the urgent card at once |
| Move · day | Daily rings | Expected | three goals the person sets; Move in minutes by default, kcal only if chosen | none | `activity-summary`, `activity-log` | goals the person set survive reload |
| Coach · clients | Clients and programs | Must | client profile, program with blocks, assign, client's logged sessions, check-in notes, invite the client to their own login | none | coach records, `periodization`, `progressionCalc`, **new** client link | client logs a session; trainer sees it |
| Coach · classes | Class schedule | Later | slots, capacity, attendance | none | `classUtilization`, `attendanceReport` | utilisation matches a hand count |
| Club · together | Clubs, challenges, segments | Expected | join, leaderboard showing only visible athletes | none | `club-*`, `challenge-*`, `segment-*` | private athlete never named on a board |
| Share · live | Beacon | Expected | chosen people, ends on stop, expires after 24 h | none | `beacon-*` | link returns no position after stop |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's pitches: not The Job Box's steel and safety yellow, not The Cork Wall's pins, not The Open Caseback's watch, not The Departure Board's split-flap, not Sports' Hand-Turned Scoreboard.

**A. The Platform (recommended).** A lifting platform in a strength gym at 6 am: an oak centre board between black rubber mats, chalk dust, knurled steel, the judges' three lights on a stand at the front, and a chalk-marker records list on the wall.
- **Signature: three white lights.** In a meet, three white lights mean a good lift. When the server confirms a saved set, run, weigh-in or client session, the three lights come on white, one after another. When the server refuses a save, the lights show red with the server's reason in words, and nothing is marked done. A PR the server detects (`personal-records`) is written onto the records list in chalk marker, with its date.
- **Palette family:** oak plank, rubber black, chalk white, knurled steel grey, and platform turquoise (the painted border of the platform) as the only action colour. Red appears only on refused lights, never as an action.
- **Type:** Anton for titles and the records list, Rubik for controls, Roboto Mono for weights, times, paces and heart rates.
- **Fits every role:** the lifter's sets, the runner's sessions and the trainer's client logs all earn the same three lights; the records list holds PRs for any lift or distance.
- **Check at pitch:** turquoise against Projects' signal teal (bakelite) and ConKay's arc-reactor cyan; keep it lighter and greener than teal and never glowing. Black and chalk against the Darkroom's neutral greys and Proof's graphite; the rubber and oak textures carry the difference. No scoreboard and no optic yellow, which belong to Sports.

**B. The Track.** A 400 m oval seen from above: clay surface, white lane lines, numbered start boxes. Signature: a marker runs one lap round the oval when the server records a session. Risk: the clay red-brown sits among the many claimed reds (Food's paprika, The Booth's tape red), and it reads as running only.

**C. The Lane Line.** A pool from the deck: white tile, the black lane line with its T at the wall, rope floats. Signature: the swimmer touches the wall and the split shows on the touchpad when the server records a session. Risk: water blues are crowded (sky blue, engineer's blue, cobalt), and it reads as swimming only.

## 4. First ten minutes and defaults

First open: "What do you train?" with four chips, pick any: **Lift**, **Run or ride**, **Track my weight**, **Coach clients**. Then units once (kg or lb, km or mi). Age is optional and asked only when HR zones need it. No calorie goal, no weight goal and no readiness score is set or shown. The line "Fitness is for training and tracking. It is not medical advice." sits under the title once.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Start workout | "<Weekday> <morning/afternoon/evening> workout" | empty session | Lift | exercise search |
| Start from routine | the routine's name | last weights filled in | Lift | first set |
| Import a file | name from the file, else "<Type> (imported)" | type read from the file, visibility only me | Activities | the activity page |
| Record a run | "<Morning/Evening> run" | run, visibility only me | Activities | the live screen |
| Log weight | today's date | unit from settings | Body | the trend |
| Add client | name typed | active, no program | Coach | program field |

Empty states: Lift says "Start a workout or pick a starter routine." Activities says "Import a file from your watch or record a run." Body says "Log your weight and I'll show the trend after a week." Readiness says "Not enough data yet: it needs a few nights of sleep or HRV." Coach says "Add your first client."

Selection rules: a running session and its rest timer never stop when switching rooms; the scroll stays on the set just saved; the site music bar and install banner stay out of the logger's way on a phone.

## 5. Data, in and out, edges

Save: a lifter saves 20 to 30 sets a session, four times a week; each set saves on its own (small writes), offline in a basement gym, sent when back online and marked "waiting to save" until the server confirms. An hour of GPS at one point a second is 3,600 points; tracks are stored once, compressed, and old activities still load. Every entry is private by default.

| In / out path | Round-trip test |
|---|---|
| GPX out and back in | same distance and point count |
| Garmin `.fit`, `.tcx`, Strava bulk export in | 20 activities land with dates, types and distances right |
| Strong and Hevy CSV in; workouts CSV out | 50 sessions in, out again, totals match |
| Apple Health `export.xml` in | weights, workouts, resting HR on the right dates; unread fields listed |
| Weight and blood pressure CSV and PDF out | a doctor-friendly page for the chosen range only |
| Full export and delete-everything | export holds every entry; delete removes them from the server |

| Job | Edge case | Test or reason |
|---|---|---|
| Lift | session crosses midnight | stays one session on its start date |
| Lift | kg to lb switch mid-history | stored in kg; past sets display converted, PRs unchanged |
| Move | GPS jitter while standing | auto-pause; impossible speeds dropped and counted |
| Move | treadmill run, no GPS | distance typed; no map, no segments |
| Train | HR strap drops out | gap shown; zones from recorded time only |
| Body | two weigh-ins in a day | both kept; trend uses the daily average |
| Body | blood pressure 180/120 or above | urgent card: check again in a few minutes and contact a doctor; call emergency services if there's chest pain, shortness of breath or other symptoms |
| Body | person under 18 | no weight-loss goal offered |
| Club | second account opens the first's activity by id | refused unless visibility allows |

## Build plan

1. Owner picks the identity, and decides on taking Teams and Recruiting off the shelf and on where blood pressure lives.
2. Honesty and safety fixes first: readiness and energy show nothing without data; wearable wording and `manual` labels; activity visibility and the kudos ownership check; privacy zones; calorie targets off with a floor; pace check on weight goals; HR and body comp inputs asked, not assumed; renames; units.
3. One store each: sessions (fitness workouts and activities, wellness workouts, coach workouts), body measurements (from wellness metrics), goals; sleep and HRV read from Mind's store.
4. Thin mount; remove the shared chrome; delete `FitnessCoachWorkspace.tsx` and the Reddit feed.
5. Rooms: Today, Lift, Activities, Plan, Body, Coach, Club.
6. New backend: routines, last numbers per set, splits, file parsers (`.fit`, `.tcx`, `export.xml`, Strong and Hevy CSV), plate calculator, client link for trainers.
7. Builder walk on a phone in a gym and on a run, then role walks as a lifter, a runner, a person tracking weight and a trainer with two clients.

Reuse: the 78 fitness actions, sports' `trainingPlan` and `performanceStats`, `vdotFromEffort` and `trainingLoadSeries`, the GPX parser, `WorkoutLogger`, the `Strava*` panels, `HeartRateZones`, `ActivityRings`, `FitnessKeepMenu`, `WgerFeedPanel`, wellness's metric store with its bounds checks.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
