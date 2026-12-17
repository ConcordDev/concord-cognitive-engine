# Mind — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** notice how you're doing, practise what helps, and bring something useful to your therapist, with help one tap away on every screen.

## 0. Intake

Lenses merged in: `mental-health` (home; domain file `server/domains/mentalhealth.js`), `meditation`, `wellness`. Proposal, not counted yet: the person's check-ins from `affect` (its system affect engine stays with Mind of Concord).

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| mental-health | 50 + `live_medlineplus` | Keep. Mood and factors, CBT/DBT worksheets, safety plan, therapist report, breathing, sleep, gratitude, goals, companion chat, crisis lines, CDC stats |
| meditation | 31 | Keep. Library, player, courses, breathwork, sleep timer, reminders, milestones |
| wellness | 49 | Keep habits, sleep and recovery scores, wearable import, daily recommendation, sessions. **Move** weight, calories, body fat and workouts to Fitness. Owner decides on "self-fields" |

Duplicates to settle into one each: **mood** (4 stores: mental-health, meditation `mood-checkin`, wellness, affect), **sleep** (mental-health, wellness, fitness), **practice sessions** (3), **breathing** (2), **reminders** (3), **goals** (with fitness), **CBT records** (mental-health worksheets and wellness `cbt-record-*`).

Surfaces: **keep** `MhMoodPanel`, `MhFactorsPanel`, `MhCalendarPanel`, `MhWorksheetsPanel`, `MhSafetyPlanPanel`, `MhReportPanel`, `MhSleepPanel`, `MhCompanionPanel`, `CrisisPanel`, `BreathingVisual`, `SoundscapePlayer`, `SessionPlayerPanel`, `CoursesPanel`, `WearableImportPanel`; **merge** wellness `CBTPanel` into the worksheets; **drop** the mood-trend DM button unless it shows exactly what will be sent and asks first.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Person tracking their mood | Daylio, Bearable | See what lifts or drags their mood | A few rough weeks | They change one habit (sleep, caffeine, walks) | 30 days of check-ins; factor correlations shown with how many days back them |
| Person in therapy | Therapist handout | Bring a clear picture to the next session | Session on Thursday | Therapist reads a one-page summary | Report export (PDF/CSV) covers the dates asked, nothing else |
| Person doing CBT homework | Woebot, paper thought record | Work through a thought record | Upset after a meeting | Calmer, with a balanced thought written down | Worksheet saved with all steps |
| Person who struggles to sleep | Calm | Wind down and fall asleep | Bedtime | Sleeps | Sleep timer ends the sound; sleep log next morning |
| New meditator | Headspace, Insight Timer | Build a practice | Never meditated | Sits 10 minutes most days | Sessions stored by the server; "days practised this month" grows |
| Person in crisis | 988, Stanley-Brown safety plan | Get help now | Thinking of harming themselves | Talks to a person | Crisis button reachable from every screen in one tap; their safety plan opens with their own contacts |

Real devices: phone at 390 px first (check-ins and breathing happen on a phone, often at night); wearables via CSV export from Apple Health, Fitbit or Oura.

Won't do: diagnose, treat or replace a therapist; act as a medical device; count calories or weight inside Mind (those live in Fitness); shame a missed day; share anything without a preview and a yes.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Notice · check in | One mood check-in | Must | 5-point mood, feelings, factors, note, 20-second path | starter factor list | `mood-log-tagged` (one store) | a meditation check-in shows in the same history |
| Notice · see patterns | Calendar and factor correlations | Must | range, factor filter, days behind each finding | none | `mood-history`, `factor-correlations` | a finding with under 10 days says "too few days to tell" |
| Notice · screen | PHQ-9 and GAD-7 with scores | Expected | standard wording, score band, date | public-domain screeners | **new** | a positive answer on PHQ-9 item 9 opens crisis resources at once |
| Practise · breathe | Breathing pacer | Must | box, 4-7-8, coherent, length | 3 patterns | `breathing-*`, `breathwork` (one) | pacer holds time with the screen locked off |
| Practise · sit | Timer and sessions | Must | length, bells, ambient sound | synthesized soundscapes | meditation `play`, `history` | session stored only when the server confirms |
| Practise · guided | Guided sessions with a voice | Expected | script, voice, length | **none today**: sessions are titles plus a tone bed | **new content** | until then the list says "Timer with sound", not "Guided" |
| Practise · sleep | Sleep timer and sleep log | Must | fade-out, log quality and hours | none | `sleep-log`, sleep timer | sound fades and stops |
| Work through · CBT | Thought records and DBT skills | Must | all steps, saved drafts | 4 templates | `worksheet-*` (one) | half-done worksheet reopens where it stopped |
| Plan · safety | Safety plan | Must | warning signs, coping, people, places, professionals | Stanley-Brown steps | safety plan actions | opens from the crisis button |
| Get help · crisis | Crisis lines by country | Must | country pick, call and text links | 988 (US), UK, CA, AU lists, findahelpline fallback | `crisis-hotlines` | numbers re-checked each quarter, date shown |
| Share · therapist | Report export | Must | date range, sections picked | none | `therapist-report` | export holds only the picked sections |
| Talk · companion | Companion chat | Expected | private, deletable | none | companion actions | says it isn't a therapist; risk words route to crisis help |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry: no star chart (graph), no reading room green, no darkroom red, no notebook (chat), no cork wall.

**A. The Cairn (recommended).** A path through the hills where walkers stack stones. River-stone greys, lichen sage, one warm dawn apricot.
- **Signature: setting a stone.** Each check-in or practice the server stores sets one stone on the month's cairn. Stones never fall: a missed day leaves a gap and nothing is lost. The cairn shows "days you showed up this month", never an unbroken streak.
- **Palette family:** stone grey, sage, mist white, dawn apricot as the only action colour.
- **Type:** Fraunces (soft) for headings, Nunito Sans for controls, Recursive Mono for times.
- **Why it fits:** steady and kind; progress you can see without a score to lose.

**B. The Lantern.** An evening ritual: low warm light, a paper lantern that glows a little brighter for each practice the server records this week. Risk: warm amber sits near The Booth's VU-meter amber, so the palette needs care.

**C. The Tide Line.** A shoreline: the breathing pacer is the tide coming in and out, and each check-in leaves a shell on the sand. Risk: water and sky blues are common in health apps and less distinct.

Fun tied to server events: stones (stored check-ins and sessions), the pacer finishing a set, the safety plan saving.

Crisis button: same place on every screen, not styled into the theme, always plain text "Get help now".

## 4. First ten minutes and defaults

First open: one question, "How are you right now?" with five faces, then a short note that entries are private to them. After the first check-in: **Breathe for a minute**, **Write it down**, **Set a reminder**. A plain line under the title: "Mind is for self-care. It is not therapy or a medical device." The crisis button is visible from the first screen.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Check in | date and time | mood + optional factors | Today | the saved check-in |
| New worksheet | template name + date | thought record by default | Work through | step 1 |
| Start a session | "<length> minute sit" | 10 min, soft bell | Practise | the running timer |

Empty states: Patterns with fewer than 7 check-ins says "Check in for a week and I'll show what seems to go with your better days." Reminders off by default; one suggestion after the third check-in.

Selection rules: a running session never stops when switching rooms; the crisis button never moves.

## 5. Data, in and out, edges

Save: a daily user makes 1–3 check-ins and 1 session a day. Every entry is private to its owner by default. Nothing about mood is published or sent to another person without a preview of exactly what goes and a yes.

| In / out path | Round-trip test |
|---|---|
| Wearable CSV in (Apple Health, Fitbit, Oura exports) | sleep and HRV land on the right dates |
| Therapist report out (PDF, CSV) | opens, holds only the chosen range |
| Full export and delete-everything | export holds every entry; delete removes them from the server |

| Job | Edge case | Test or reason |
|---|---|---|
| Check in | offline at night | saved on the phone, sent when back online, marked "waiting to save" until then |
| Crisis | user outside the four listed countries | findahelpline link, no wrong number |
| Journal | risk words in a worksheet or check-in note | a calm card with crisis lines appears; nothing is reported to anyone |
| Patterns | two factors always logged together | says they can't be told apart |

Safety fixes (Must before ship): extend the companion's risk check to every free-text entry; move weight, calories, body fat and workouts out to Fitness; change milestone copy like "A full week unbroken" to days practised; stop the CDC request pasting `stateAbbr` and `year` straight into the URL; re-verify the crisis numbers (last checked 2026-05-16) and show the date.

## Build plan

1. **First, before any redesign: crisis help.** One shared risk check on every free-text save (notes, journal, worksheets, companion, safety plan), covering words like "hopeless", "no point", "can't go on" and "better off without me", which opens the crisis card with the safety plan and country lines. A "Get help now" button in the same place on every screen at every width. The Dec 17 walk found neither (`docs/lens-dossiers/mind.md`, blocker 1).
2. Owner picks the identity and decides on wellness "self-fields" (it must not be called therapy).
3. One mood store, one sleep store, one CBT store, one reminders set; migrate the old entries.
4. The remaining safety fixes above, and the safety plan in the new shell.
5. Practise room with honest names ("Timer with sound") until guided audio exists.
6. Screeners (Expected) with the item-9 rule.
7. Builder walk on a phone at night (dark), then a role walk by an outside tester.

Reuse: the `Mh*` panels, `CrisisPanel`, `BreathingVisual`, `SoundscapePlayer` and `useAmbientAudio` (no licensing issue), `SessionPlayerPanel`, `WearableImportPanel`.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
