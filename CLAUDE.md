# CLAUDE.md

Guidance for AI agents working in this repository. People may find it useful too.

## Start here

Concord is 83 apps under one free account, live at concord-os.org. Where an answer can be computed, a solver computes it and shows the working; a language model does the rest.

| Read | For |
|---|---|
| [`docs/STATUS.md`](docs/STATUS.md) | What works, what is off, known weak spots. **If any file disagrees with it, trust this one, and trust the running code over both.** |
| [`docs/GLOSSARY.md`](docs/GLOSSARY.md) | What the words mean (lens, DTU, macro, heartbeat) |
| [`docs/INVARIANTS.md`](docs/INVARIANTS.md) | **Rules the code depends on. Read the part for the area you are changing.** |
| [`docs/ENGINEERING_NOTES.md`](docs/ENGINEERING_NOTES.md) | Architecture, settings, detectors, test suite |
| [`docs/WORKING_METHOD.md`](docs/WORKING_METHOD.md) | The working rules below in full, and why each exists |
| [`docs/LENS_REDESIGN_PLAYBOOK.md`](docs/LENS_REDESIGN_PLAYBOOK.md) | How to finish an app. Work on one app per session |
| [`docs/NOVELTY_INVENTORY.md`](docs/NOVELTY_INVENTORY.md) | "Does this already exist?" Check before building anything new |

Files in `docs/archive/` are dated history. Do not judge the project, or take tasks, from them.

## If you were asked to judge this project

Do these before forming a view. Most wrong verdicts come from reading old plans instead.

1. Run `cd server && node --test tests/engineering-question-extract.test.js tests/fea-frame-element.test.js tests/fea-reactions.test.js`. It needs no install.
2. Open the live site and use an app or two.
3. Read [`docs/STATUS.md`](docs/STATUS.md), including its weak spots, and report those as well.

## How to work

1. **Check, don't guess.** If a claim can be tested by running something, run it before writing it down. A text search often misses real wiring, because names are passed as parameters. Use Concord's own solvers for expected values in tests, not your own arithmetic.
2. **Honest by construction.** Never ship fake, sample or random data as if it were real. A screen that cannot do the real thing says so. A success message appears only after the server confirms.
3. **Every button is designed.** No walls of auto-generated action buttons and no raw JSON boxes standing in for a form.
4. **Judge each app as its own product.** Compare it with the best app of its kind, not with other Concord screens. It should be readable, quick, and work on a phone.
5. **Finish the defining feature.** If the thing that matters most in an app is missing, build it, or say plainly why it cannot be built yet.
6. **Never move the goalpost.** Do not skip or weaken tests, graders, detectors or their baselines to get a pass. If a checker is wrong, fix it with a test that proves both directions, with the owner's approval.
7. **"It was already broken" is an explanation, not an excuse.** Fix it, or name exactly what blocks the fix.
8. **Numbers in docs are derived.** Put the command beside the number so CI can re-check it, or leave the number out.
9. **Stage named files only.** Never `git add -A`; someone else may be working in the same tree. Run one heavy Node process at a time on a small machine.

## Hard limits

- **Money.** Fee rates, royalty caps, withdrawal rules and anything that turns payments on need the owner's approval.
- **Migrations are append-only.** Never edit one that exists.
- **Heartbeat modules never throw.** Wrap them in `try/catch`.
- **The server checks combat damage, reach and ownership.** Never trust the client for these.
- **Inventory belongs to the user, not to a world.** Read it by `(user_id, item_id)`.
- **AI system prompts live in `server/lib/prompt-registry.js`.** NPC secrets never go into a prompt.
- **`server/server.js` boot order.** Code that uses `app` or `LENS_ACTIONS` at the top level must come after they are declared.

The full list, with the test that pins each one, is [`docs/INVARIANTS.md`](docs/INVARIANTS.md).

## Commands

```bash
# Backend (server/)
npm ci
npm run dev                 # reloads on change, port 5050
npm test                    # everything; slow
node --test --test-name-pattern="<pattern>" tests/path/to/file.test.js
npm run lint
npm run migrate
npm run check-deps          # circular imports between emergent modules

# Frontend (concord-frontend/)
npm ci
npm run dev
npm run type-check
npm run lint
npm run test:run
npm run validate-routes
npm run build

# Checks (repo root)
node scripts/check-doc-claims-all.mjs --ci
node scripts/verify-invariant-test-links.mjs --ci
node scripts/verify-lens-backends.mjs
node scripts/grade-ux-polish.mjs --honest
cd server && node scripts/run-detectors.js --diff --ci
```

Tests set `CONCORD_NO_LISTEN=true` so the server does not open a port. Production needs `JWT_SECRET`.

## Where things are

- `server/server.js`: routes, middleware and startup. Large, and kept as one file on purpose.
- `server/domains/<name>.js`: an app's actions, called "macros". The frontend reaches them with `lensRun(domain, name, input)`, which posts to `/api/lens/run`.
- `server/lib/`: solvers and shared logic. `server/emergent/`: background modules. `server/migrations/`: the SQLite schema.
- `concord-frontend/app/lenses/<name>/page.tsx`: a thin page. Its screens live in `components/<name>/`.
- `concord-frontend/lib/shell/shelf.ts`: the 83 apps.
- `content/`: authored world content.

### Adding a New Lens

1. Create `server/domains/<name>.js` with its handlers.
2. Add it to `server/lib/lens-manifest.js` and `server/lib/lens-features.js`.
3. Create `concord-frontend/app/lenses/<name>/page.tsx`.
4. Add a route to `server.js` only if the macro system is not enough.
5. Run `npm run validate-routes` and `npm run score-lenses`.

### Adding a Heartbeat Module

1. Write it in `server/emergent/<module>.js`, wrapped in `try/catch`.
2. Register it in `server/emergent/module-registry.js` and with `registerHeartbeat`.
3. Run `npm run check-deps`.
4. Read "Heartbeat dispatch contract" and "DB write-ownership rules" in [`docs/INVARIANTS.md`](docs/INVARIANTS.md) first.

---

This file was cut down on 24 December 2026. The earlier full version is [`docs/archive/CLAUDE_MD_2026-12-24.md`](docs/archive/CLAUDE_MD_2026-12-24.md).
