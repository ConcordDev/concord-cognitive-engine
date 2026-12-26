# Mind dossier

**Readiness tier: Not ready.** Rated after the first walk on Dec 17, 2026: risk words such as "hopeless" open no crisis help, and there is no "Get help now" button on any screen.

**To reach Developing:** a shared risk check on every free-text save, "Get help now" on every screen, one check-in and one mood store, and writing that never gets lost (blockers 1 to 3). Production then needs a second walk passed.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Mind does not exist yet as one app: it is the merge of `mental-health` (home), `meditation` and `wellness` (merge map batch 1, 3→1). The walk used /lenses/mental-health end to end, plus /lenses/meditation and /lenses/wellness. Plan tested against: `docs/lens-specs/mental-health-product-sheet.md` on PR 3288.

People walked:
1. **Sam, tracks mood and habits daily** (Daylio user): quick check-in, tag what happened, see patterns, report for a therapist.
2. **Ree, journaling through a stressful month**: write it down most nights, do CBT homework, find help on a bad night.
3. Light pass as a **new meditator** (timer, breathing) and a **person on a bad night at 2 a.m. on a phone**.

All test entries are made up and labelled TEST (list in section 9).

## 1. Identity

Mind is a quiet place to notice how you are, write it down, practise, and get help fast when it's bad. It is self-care, not therapy or a medical device, and it says so in one plain line, once.

Recommended identity (from the plan, pitch A, "The Cairn"): stone grey, sage and mist white, with dawn apricot as the only action colour. Each check-in or practice the server confirms "sets a stone" on a small cairn. No streaks and no flames; the count is "days you showed up". One plain "Get help now" button sits in the same place on every screen. Owner still picks between A Cairn, B Lantern, C Tide Line (plan build step 1).

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **One app, one door.** /lenses/mind replaces three lenses; old routes redirect. Mind leaves the Healthcare strip (it isn't a clinical tool).
2. **First open asks "How are you right now?"** Five labelled faces, then feelings chips and factor chips with a starter set, an optional note, Save. Under 20 seconds. After saving: Breathe for a minute / Write it down / Set a reminder.
3. **One store per thing.** One mood store (today 4: mental-health mood-log, mood-log-tagged, meditation mood-checkin, wellness mood), one sleep store, one practice-session store, one reminder store, one CBT store. Migrate old rows.
4. **Safety built in.** Risk check on every free-text field (note, journal, worksheet, companion, safety plan) that opens the crisis card. "Get help now" on every screen opens the user's safety plan plus lines for their country, with the date the numbers were last checked.
5. **Journal.** A real free-form journal with prompts, drafts that keep, search, edit, delete, export.
6. **Patterns.** Calendar, factor correlations ("too few days to tell" under 10 days), sleep vs mood.
7. **Practise.** Timer with sound (honest naming), breathing pacer, courses; a session counts only when the server confirms it.
8. **Worksheets** (CBT/DBT) as a stepper that saves each step; half-done reopens where it stopped.
9. **Screeners** PHQ-9 / GAD-7 (Expected), item 9 opens crisis help.
10. **Report** for a therapist: pick range and sections, PDF and CSV.
11. **Companion** clearly "not a therapist", routes risk words to crisis help.
12. Weight, calories, body fat, blood pressure and workouts move to Fitness.

## 3. Walk findings

### Top 3 blockers

1. **Risk words don't reach crisis help, and there's no always-visible help button.** Typed "I feel hopeless, there's no point trying" into a Thought Record and "some nights I feel hopeless" to the Companion: no crisis card, the Companion gave a generic reflective reply. The server check (`server/domains/mentalhealth.js:659`, `RISK_RE`) only covers the Companion and only phrases like "kill myself / want to die / self-harm"; worksheets, mood notes, gratitude and the safety plan are never checked. Crisis lines live in the 4th top view ("Support"); on a phone at night there is no help on screen at all.
   - Acceptance: every free-text save runs one shared risk check (including hopeless, no point, can't go on, better off without me, disappear); a hit shows a calm crisis card with the safety plan and country lines before anything else; "Get help now" is visible on every screen at 1440 and 390 px and opens in one tap.
2. **No single check-in, so patterns never arrive.** The Mood tab check-in has faces (no labels) and a note but no feelings or factors. Factor tagging is a second, separate "Tagged mood check-in" form inside the Factors tab, which only appears after you invent a factor (no starter list, Enter doesn't add one, you must press +). Correlations say "log a few", and a daily tracker would never find the second form. Wellness keeps a third mood store (its Avg mood showed "—" after two check-ins) and Meditation a fourth.
   - Acceptance: one check-in (faces with words, feelings chips, starter factor chips, note) used everywhere; one mood store; Patterns read from it; the check-in takes under 20 seconds on a phone.
3. **Writing gets lost, and there's no journal.** A half-filled Thought Record vanished silently when I switched sub-tabs and came back (answers are only in React state in `MhWorksheetsPanel.tsx`, and every sub-tab switch remounts). Reflect has only a goal and a 3-line gratitude list; Toolkit's "Journal" button shows prompts and says "Write freely for 10 minutes" with nowhere to write.
   - Acceptance: a Journal with autosaved drafts; worksheet answers save per step and reopen where you stopped; switching tabs never loses typing.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Worksheets, Companion, notes | Risk words don't open crisis help (blocker 1) | Shared risk check on every free-text save; tests with 10+ phrasings |
| 2 | Every screen | No "Get help now"; crisis lines are in Support view; safety plan is a sub-tab | One button, same place, every screen and width; opens safety plan + lines |
| 3 | Mood vs Factors tabs | Two separate check-in forms; tagged Log gave no confirmation (blocker 2) | One check-in form; toast "Saved"; tagged entries listed |
| 4 | Factors | No starter factors; Enter doesn't add a factor, only "+" | Starter set (sleep, exercise, work, social, caffeine, alcohol, weather...); Enter adds |
| 5 | Mood check-in | Faces have no words; default neutral pre-selected | Labels under faces (awful...great); nothing pre-selected |
| 6 | Reflect / Toolkit | No free-form journal; Journal prompts have no box (blocker 3) | Journal with prompts, autosave, edit, delete, search, export |
| 7 | Worksheets | Draft lost on tab switch; all steps in one long form, no help text | Stepper, one step per screen, per-step save, "Resume" |
| 8 | Stats strip | "1 DAY STREAK" (plan forbids streaks); Meditation shows flame + "day streak", milestone copy uses streaks | "Days you showed up", no flame, no broken-streak language |
| 9 | Lens header | Status says "CONNECTING" then "Offline" while saves work and the top bar says Online | Status reflects real save state, or remove it |
| 10 | First screen | Opens on Practice, not "How are you right now?"; two stacked notices + "Not medical advice" tag + data-tier strip take the top third (at phone width the whole first screen has no tool) | First screen = check-in; one plain line about self-care |
| 11 | Navigation | 4 top views × 11 sub-tabs; at phone width ~4 sub-tabs show, rest scroll off | 4-5 top-level places (Today, Journal, Practise, Patterns, Help) |
| 12 | Every sub-tab switch | "Loading your wellness dashboard…" and page jump | Keep panels mounted or cache; no spinner on tab change |
| 13 | Calendar | Year-in-pixels works (both forms counted, good) but uses ~25% of width at 1440, cells tiny | Fills the column; month view by default; tap a day to see entries |
| 14 | Companion | Generic reply to distress; "Clear" deletes history with no confirm | Risk routing (see 1); confirm before clearing |
| 15 | Safety plan | Works (4/7 sections saved, date shown). Not reachable from a crisis button; no tap-to-call for contacts | Opens from "Get help now"; people lines can hold a phone link |
| 16 | Report | Works: 7/30/90 days, preview text, Text and Mood CSV. No PDF, can't pick sections, no mood chart | Pick sections; PDF + CSV; chart; nothing shared without the user's step |
| 17 | Sleep | Logs and charts (6.5 h). Logs only "today"; Bedtime is free text; no wake time; no list to edit/delete | Date picker (last night default), time pickers, list with edit/delete |
| 18 | Practice | Breathing pacer works (count + circle, stop says "no completed rounds to log"). Pacer opens mid-page below the fold | Pacer full-screen or pinned in view; same pacer in one place |
| 19 | Support | UK switch now works (FIX-mental-health-005 looks fixed). No "last checked" date; no other-country fallback on screen; each hotline has a "Save as DTU" button | Show last-checked date; findahelpline fallback; remove Save as DTU |
| 20 | Support | Veterans line link is `tel:988+1` (and Spanish `tel:988+2`): not a valid dial string | `tel:988` with "then press 1"; test the links |
| 21 | Analysis | "Wellness Score 54" from 1 night of sleep and 2 check-ins, with advice "Improve sleep" | Drop the single score or show "too few days to tell" under 10 days |
| 22 | Toolkit | Developer-style panel: State/Year boxes, "journalPrompt seed", "Mint Private wellness DTU", free-text "DM recipient", "paste a mood series" | Remove from Mind or hide behind an advanced menu; DM only with preview and ask (plan) |
| 23 | Meditation | Separate app and store: mental-health showed 0 sessions/min while Meditation has its own; "Focus · single-pointed attention" labels a session called "Open monitoring" (contradiction); "Meditation" heading appears twice | One practice store; honest names; one heading |
| 24 | Wellness | Separate mood and sleep (my 6.5 h didn't show); weight, calories, body fat, systolic/diastolic, workouts, "Whoop-style recovery score" with raw `sleep_hours, hrv_ms` text; recommends "train... avoid going to failure" with no data | Move body metrics to Fitness; no advice without data; plain words |
| 25 | Site chrome | Footer, Install banner, music player bar and a floating "Find a coping strategy" button cover the bottom of every screen; at phone width the install banner, help button and bottom nav overlap the lens | Same chrome fix as PR 3286; floating button never covers content |
| 26 | Healthcare strip | Mind sits in "Healthcare workspace navigation" next to Pharmacy, Organ, Veterinary | Mind is its own app in the shelf, not a clinical workspace |
| 27 | Reminders | Not walked in depth this pass (three reminder stores exist: mental-health, meditation, wellness) | One reminder store; label max length (FIX-meditation-004) |

## 4. Visual direction

**One line:** a calm, warm, low-light journal (The Cairn): stone and sage on mist, one apricot action colour, big readable type, nothing that flashes, glows or counts streaks.

- **Layout.** One column, max 680 px for writing and check-ins; Patterns can go to 960 px. Top: a single line "How are you right now?" with five faces. Bottom bar (phone) or left rail (desktop) with 5 places: Today, Journal, Practise, Patterns, Help. "Get help now" sits top right on every screen, 44 px tall, plain text, no red siren styling.
- **Type.** Headings Fraunces 28/34 (phone 24/30), body Nunito Sans 17/26 (never below 16 on phone), times and numbers Recursive Mono 15. Journal text 18/30.
- **Colour.** Dark: background stone 900 `#1C1F1E`, surface `#252A28`, text mist `#E9EDEA`, secondary `#A7B0AB`, sage `#8FAF9A` for selected states and the cairn, apricot `#F2B48C` for the one primary action. Light: mist `#F5F6F3` background, text `#1F2421`. Crisis card uses the same calm palette with a sage border, not alarm red. Contrast AA at minimum.
- **Motion.** 200-300 ms fades only; the breathing circle scales smoothly with the count (respect reduced motion: show the count only). No confetti, no bouncing. Setting a stone: a 400 ms settle once, after the server confirms.
- **Phone width (390 px).** Check-in fits above the fold under the header; faces 56 px each; chips wrap; no horizontal tab strip. Sheet-style editors that take the full screen for journal and worksheet steps. The floating coping button goes (its job moves into Help).
- **Data viz.** Calendar month grid with soft sage tints by mood; tap a day for its entries. Factor patterns as short sentences ("On days with a walk your mood averages 4.1, without 3.2, over 14 days") before any chart.
- **Visual-help repos.** I didn't open them for this pass; going by what each is for: MengTo/Skills and struqapp/struq-design fit Mind (type scale, spacing, calm components, empty states). sickn33/agentic-awesome-skills may help with the build workflow. The 3D repos (Moh4696/open-3d-skills, cloudai-x/threejs-skills) aren't needed; if the cairn is ever drawn, keep it 2D SVG so it is light on old phones at night.

## 5. Code map

Repo: ConcordDev/concord-cognitive-engine (main).

**Routes (frontend, `concord-frontend/app/lenses/`)**
- `mental-health/page.tsx` (434 lines): 4 views Today/Analysis/Toolkit/Support, notices, LiveIndicator ("Offline"), DTU export.
- `meditation/page.tsx` (92): 7 views Session/Library/Breathe/Sounds/Courses/Reminders/For You.
- `wellness/page.tsx` (217): Today/Mind/Body.
- `affect/` exists (plan proposes check-ins could come from here).
- No `mind/` route yet.

**Components**
- `components/mental-health/`: `MentalHealthSection.tsx` (164; stats strip incl. "Day streak" line 117, sub-tab switch + "Loading your wellness dashboard…" line 97), `MhMoodPanel` (184), `MhFactorsPanel` (193; `factor-correlations` line 37, `mood-log-tagged` line 69), `MhCalendarPanel` (120), `MhReflectPanel` (215), `MhWorksheetsPanel` (159; answers only in `useState`, lost on unmount), `MhCompanionPanel` (129), `MhSafetyPlanPanel` (158), `MhReportPanel` (127), `MhSleepPanel` (116), `MhPracticePanel` (236), `MhRemindersPanel` (145), `CrisisPanel` (124), `MentalHealthActionPanel` (305, the Toolkit).
- `components/meditation/`: `SessionPlayerPanel` (801; streak and milestone copy ~376, 439), `BreathingVisual` (194), `SoundscapePlayer` (282), `CoursesPanel` (211), `RemindersPanel` (268), `InsightsPanel` (166), `MeditationStudio` (202).
- `components/wellness/`: `WellnessSection` (575), `WellnessActionPanel` (338), `CBTPanel` (251), `SessionsPanel` (280), `WearableImportPanel` (181), `SelfFieldsPanel` (144), `DailyRecommendationPanel` (128), `WellnessFeed` (76).
- `components/suffering/CrisisResources.tsx`, `components/lens/LiveIndicator.tsx`.

**Server (`server/domains/`)**
- `mentalhealth.js` (1123): state in `globalThis._concordSTATE.mentalHealthLens` maps (sessions, courses, moods, breathing, sleep, gratitude, goal, companion, factors, reminders, worksheets, safetyPlan), saved by `_concordSaveStateDebounced`. Actions incl. `crisis-hotlines` (27; country lists, findahelpline fallback 60), `cdc-mental-health-stats` (83), `mood-log`/`mood-history`/`mood-update`/`mood-delete` (306-359), `sleep-log` (417), `gratitude-*` (448-490), `wellness-score-tracked` (567), `companion-chat` (640; `RISK_RE` 659), `factor-*` (698-759), `mood-log-tagged` (735), `factor-correlations` (759), `mood-calendar` (807), `reminder-*` (841-879), `worksheet-*` (947-986), `safety-plan-*` (1008-1045), `therapist-report` (1059).
- `meditation.js` (942): own sessions, streak (138, 304), `mood-checkin` (336), reminders (656-733), courses, `milestones` (867).
- `wellness.js` (1422): own mood, sleep, metrics, CBT ("therapy") stores, `register("wellness", ...)` style.

**Tests**
- Server: `server/tests/mental-health-lens-build.test.js`, `mental-health-lens-macros.test.js`, `mental-health-tier-live.test.js`, `mentalhealth-domain-parity.test.js`, `meditation-full-build.test.js`, `meditation-lens-macros.test.js`, `meditation-recomplete.test.js`, `meditation-domain-parity.test.js`, `wellness-domain-parity.test.js`, `wellness-entry-edit-delete.test.js`, `wellness-goal-form-007.test.js`, `wellness-002-import-range.test.js`, `medium-wellness-self.test.js`.
- Frontend: `concord-frontend/tests/mental-health-mobile-layout.test.tsx`, `mental-health-labels.test.ts`, `mental-health-panels-render.test.tsx`, `meditation-full-build.test.tsx`, `meditation-depth-badge.test.ts`, `wellness-entry-edit.test.tsx`.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

Open:
- FIX-mental-health-004 (privacy note, DM, Publish, "Live" tier): privacy note now present; DM and Publish still in Toolkit. Closed by build step 9.
- FIX-mental-health-005 (UK country switch): **looks fixed in this walk**; verify and close.
- FIX-mental-health-010 (no in-lens search): closed by step 6 (journal search).
- FIX-meditation-001 (export scope): closed by step 3 (one store, one export).
- FIX-meditation-002 (Micro-practice agent empty): closed by step 8 (drop or fill).
- FIX-meditation-003 (journal not viewable/deletable; missing from export; rows lack ownerId): closed by step 6.
- FIX-meditation-004 (reminder label length, mobile overflow): closed by step 3 (one reminder store with limits).
- FIX-wellness-001 (export scope), FIX-wellness-004 (24h plan empty; Publish trend "No DTU id returned"), FIX-wellness-008 (a11y selects, heading order): closed by steps 3, 9, 10.

Fixed, pending verify: FIX-mental-health-001 (edit/delete check-ins: **seen working**), -002, -003, -006, -007, -008, -009; FIX-wellness-002, -003, -005, -006, -007, -009. Re-walk after step 3 migrates the stores.

New from this walk: issues 1-27 above. Suggested ticket ids FIX-mind-001 (risk check) to FIX-mind-027, in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Crisis link fixes.** `tel:988` for the Veterans and Spanish lines with "then press 1/2"; remove "Save as DTU" on hotlines; show the last-checked date from `crisis-hotlines`. Test: snapshot of hotline links, date rendered.
2. **Shared risk check.** One `riskCheck(text)` in a shared server helper with a wider phrase list (hopeless, no point, can't go on, better off without me, disappear, plus the current ones); call it from mood notes, tagged notes, gratitude, worksheet-save, safety-plan-save, companion-chat; return `riskFlag`. Frontend shows one calm `CrisisCard`. Tests: table of 20 phrasings true/false; each action returns riskFlag.
3. **"Get help now" everywhere.** A button in the lens header at every width opening a sheet: safety plan (if any), country lines, "call emergency". Test: renders at 390/1440, one tap opens, safety plan shown.
4. **No streaks.** Replace "Day streak" (MentalHealthSection 117, SessionPlayerPanel 376/439, meditation `milestones`) with "Days you showed up"; remove flame; reword milestones. Test: no "streak" string in Mind UI.
5. **Honest status.** Fix or remove the LiveIndicator "Offline" when saves succeed. Test: status after a successful save.
6. **Journal.** New `journal-*` actions (create/update/delete/list/search, owner-scoped, risk-checked) and a Journal panel with prompts and autosaved drafts; Toolkit "Journal" prompts open it. Test: create, edit, delete, search, export; draft survives tab switch.
7. **Worksheet stepper with drafts.** Save answers per step (`worksheet-save` with `status: draft`), reopen at last step; keep panels mounted so tab switches don't remount. Test: fill 3 steps, switch tab, return, answers present.
8. **One check-in.** Merge Mood and Tagged forms: labelled faces, feelings chips, starter factors (Enter adds), note; writes `mood-log-tagged`; toast "Saved". Remove the separate tagged form. Test: 20-second path, correlations need 10 days ("too few days to tell").
9. **Toolkit cleanup.** Remove State/Year/DM recipient/mood-series/Mint/Publish from Mind (CDC card can stay as read-only info if wanted; DM only with preview + ask). Test: Toolkit has no free-text recipient.
10. **One store per thing + migration.** Mood (4→1), sleep (2→1), sessions (3→1), reminders (3→1), CBT (wellness CBTPanel into worksheets). Migration script reading old maps; exports cover all. Tests: migration idempotent; two accounts can't see each other; export round-trips.
11. **/lenses/mind route and new nav.** Five places (Today, Journal, Practise, Patterns, Help); first screen "How are you right now?"; one plain self-care line; redirects from mental-health, meditation, wellness; leave Healthcare strip. Test: redirects; first screen check-in; mobile layout test at 390.
12. **Move body metrics to Fitness.** Weight, calories, body fat, BP, workouts, recovery score out of Mind. Test: none appear in Mind.
13. **Patterns.** Full-width calendar month view, tap-a-day, sleep vs mood, sentence-first correlations; drop the single Wellness Score or gate it under 10 days. Test: empty-state text under 7 check-ins.
14. **Practise.** Pacer pinned/full screen, "Timer with sound" naming, sessions count only after server confirm, fix "Open monitoring" label. Test: stopped pacer logs nothing; completed one logs once.
15. **Sleep form.** Date (last night default), bedtime/wake pickers, list with edit/delete. Test: log yesterday, edit, delete.
16. **Report.** Pick sections, PDF + CSV, mood chart. Test: only picked sections in output.
17. **Screeners PHQ-9 / GAD-7** (Expected), item 9 > 0 opens crisis card. Test: scoring and item-9 routing.
18. **Identity pass (The Cairn)** with tokens from section 4, reduced motion, AA contrast; chrome overlap fix shared with PR 3286. Test: visual snapshots at 390/1280/1440/1920.
19. **Phone-at-night re-walk** (plan step 6) and close tickets.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner (plan has 6 jobs; owner approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: partial, Conclaude not fresh)
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (check-in, journal, crisis routing, worksheet drafts missing)
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason (partly: "not medical advice" appears 3 times; say it once, plainly)

**First run**
- [ ] A new account opens on a starter or a guided empty state (opens on Practice)
- [ ] Stock content ships for every shelf a new user can open (no starter factors; no journal prompts in a journal)
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next (mostly yes: sleep, safety plan, report)

**In and out**
- [ ] Every import the jobs need works (wearable import not walked)
- [ ] Every way out round-trips (report Text/CSV yes; no PDF; .dtu export not round-tripped)
- [ ] Saved work from the old version still loads (needs migration, step 10)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (worksheet drafts lost)
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (check after migration; FIX-meditation-003 ownerId)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (chrome overlap; tab strip overflows)
- [ ] Shortcuts work whatever has focus; Space never toggles a control when it means play
- [ ] What the user just made stays on screen after create, play, stop and undo (tagged check-in gave no confirmation)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (streaks, "Offline", Wellness Score)

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in the Conclaude account

All private ("Private · only you"), all labelled TEST, dated 2026-12-17:
- Mental health → Mood: check-in mood 4, note "TEST mind walk: slept 6h, walked at lunch, one coffee".
- Mental health → Factors: factor "TEST Walk outside" (activity) and a tagged check-in mood 4, note "TEST mind walk tagged".
- Mental health → Worksheets: one completed Thought Record (CBT) with TEST answers.
- Mental health → Companion: one message starting "TEST walk message: ..." (Companion has Clear).
- Mental health → Safety plan: 4 lines ("TEST not sleeping, skipping meals", "TEST walk around the block", "TEST friend (placeholder, no number)", "TEST my dog").
- Mental health → Sleep: one entry 6.5 h, quality 3, bedtime 23:30.
- Nothing published, shared, sent or bought. The 30-day report was generated as an on-screen preview only.
