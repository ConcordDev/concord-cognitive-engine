# AGENTS.md

[`CLAUDE.md`](CLAUDE.md) applies to every agent, whichever tool you run in. Read it first. This page adds the rules for working on an app's screens.

## One app at a time

Follow [`docs/LENS_REDESIGN_PLAYBOOK.md`](docs/LENS_REDESIGN_PLAYBOOK.md). An app is finished when it does its main job as well as the usual app for that job, every button works, saving was confirmed in a real browser on a computer and a phone, and nothing on screen is made up.

Before removing or merging a screen, list its `lensRun(`, `useLensData(` and `/api/lens/run` calls, and confirm each one still exists afterwards. A feature that quietly disappears is a bug.

Start with `node scripts/redesign.mjs brief <lens>` and push only when `node scripts/redesign.mjs check <lens>` says it is ready. If you are drafting an app for someone else to finish, use [`docs/FIRST_DRAFT_CHECKLIST.md`](docs/FIRST_DRAFT_CHECKLIST.md).

## Use the data layer that exists

| Need | Use | Not |
|---|---|---|
| One board an app reads and saves to | `useAppBoard` | your own load, save and sample code |
| Saved lists and items | `useLensData` | a new `useEffect` and `fetch` |
| An app's actions | `lensRun(domain, name, input)` | your own `fetch('/api/lens/run')` |
| Live updates | `useLensRealtime` | a polling timer |
| Keyboard shortcuts | `useLensCommand` | hidden key handlers |
| Handing work to another app | the actions in `server/domains/handoff.js` | copying data in the browser |

- Each screen is `components/<name>/<Screen>.tsx` and owns its own data hooks.
- Lift state to a context or store only when two sibling panels share something they both change.
- Call each action from one place, so loading and errors behave the same everywhere.

## Look

- The left bar and top bar are shared. The app owns everything below them, and no two apps share a look.
- Use `lib/design-system.ts` for spacing and type. Follow [`docs/UI_QUALITY_RUBRIC.md`](docs/UI_QUALITY_RUBRIC.md).
- Motion marks something real, such as a confirmed save, and respects reduced-motion settings.

## Before you say it is done

Run type-check, lint and the tests that mention the app. Then use it as a person would, on a wide screen and a phone: every tab, one real save, and the empty, loading and error states.
