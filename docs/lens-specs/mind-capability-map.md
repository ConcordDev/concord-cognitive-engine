# Mind: capability map

Dossier: `docs/lens-dossiers/mind.md`. Identity: The Cairn (registry in `docs/LENS_REDESIGN_PLAYBOOK.md`).
One store (`mental-health` domain), one app at `/lenses/mind`. `/lenses/mental-health`, `/lenses/meditation`
and `/lenses/wellness` redirect there.

## Places and what each does

| Place | What is there | Backed by |
|---|---|---|
| Today | five-face check-in (nothing preselected), feelings, factors, note; the cairn; one small thing to try; reminders | `checkin-options`, `checkin-save`, `wellness-dashboard` |
| Journal | free-form entries with prompts, drafts that keep, edit, delete; worksheet stepper with drafts | `journal-*`, `worksheet-*` |
| Practise | timed sit (logs only when you press Log, 60 s minimum), breathing (full screen), library, courses, sounds | `meditation.*`, `sessionLog` |
| Patterns | month calendar of mood, sentence patterns (quiet until enough days), mood log, sleep (date, time pickers, edit, delete), factors, PHQ-9 / GAD-7 check-ups, report | `mood-day`, `sleep-*`, `factor-correlations`, `screener-*`, `therapist-report` |
| Help | Get help now (same place on every screen), crisis lines by country with last-checked date, safety plan, things to try, "look it up" | `crisis-hotlines`, `safety-plan-*` |

## Safety and privacy

- Risk wording in any saved text (check-in note, journal, worksheet, gratitude, companion) returns `riskFlag` and opens the crisis card; the save is never blocked.
- PHQ-9 item 9 above zero opens the crisis card.
- Crisis numbers come from the server (`tel:` links), nothing typed in the client.
- No streaks, flames or wellness score. The count is "days you showed up".
- Report contains only ticked sections; journal is off by default and only titles ever leave.
- `mind-export` returns all of a person's data, owner only.

## Not done, and why

- Habits, goals, self-fields, the wellness workbench, the daily recommendation and the community feed are no longer mounted anywhere (macros kept). Needs an owner decision on whether they come back.
- Wellness sleep entries were not migrated (only the mental-health sleep log is in the one store).
- Old unmounted components (`MentalHealthSection`, `MhReflectPanel`, old worksheets, `MhPracticePanel`, wellness components) remain because older tests still import them.
- Outside tester and real-device passes (dossier step 19) need a person.
- Audible check of the practice bell on a real device.
