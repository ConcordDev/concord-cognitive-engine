# Handoff: Fitness, the Platform

**Status:** built end to end from the first draft. Free, no money anywhere in it.

- What it is, its records and what became of every old action: `docs/lens-dossiers/fitness.md`
- Screens: `concord-frontend/components/fitness/` (`ThePlatform.tsx` and `platform/`), and the public page in
  `concord-frontend/app/w/`
- Records: `server/lib/fitness/`. The exercise list is `exercises.json`, the sample is `sample.js`
- Links: `?room=` a room, `?open=` a session, workout, activity or planned day. `/w/<name>` is a shared workout

**For an agent.** `fitness.floor-board` reads everything with the next thing to do. Ask the person before
`floor-share`, `floor-group-send`, joining a coach or club, or putting something on a calendar. Never tell
someone to add weight to a lift they marked as painful; the board doesn't.

**Not built, on purpose or for now:** live location for a friend, a direct link to a watch maker's account,
leaderboards, readiness scores, calories and diets.
