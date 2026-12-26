# Lens Redesign Playbook

How one app becomes a finished product. Follow the steps in order; each ends in a gate. The long version, with the
story behind each rule, is in [the archive](archive/LENS_REDESIGN_PLAYBOOK_2026-12-25.md); you don't need it to work.

## The two hard rules

1. **Only the left bar and the top bar are shared.** Everything below them belongs to the app. No shared hero banners,
   generic action walls or live-data panels in the body. The bars keep their place and take the app's material.
2. **No two apps share a look.** Concept, reference product, palette, type and signature moment must all differ from
   every row in [the registry](IDENTITY_REGISTRY.md). `node scripts/redesign.mjs looks` prints a short list to check.

## What is already built

| Piece | Where |
|---|---|
| One-page picture of the app today | `node scripts/redesign.mjs brief <lens>` |
| Dossier and handoff, started for you | `node scripts/redesign.mjs start <lens> --identity "The …"` |
| Everything to pass before a push | `node scripts/redesign.mjs check <lens>` |
| Load, save, queue, sample replay, "Saved, but…" | `useAppBoard` and `appRun` in `concord-frontend/lib/app-board.ts` |
| Card, field, form, fold, remove, copy, in the app's own clothes | `appPieces(css)` in `concord-frontend/components/lens/app-pieces.tsx` |
| The visitor's sample, replayed on the server | `registerAppSample` in `server/lib/app-sample.js` |
| Sourced numbers, receipts, dialogs, contrast | [the lens kit](LENS_KIT.md) |
| A finished app to copy the shape of | Travel: `components/travel/TheTrunk.tsx`, `server/lib/travel/` |

These share behaviour, never a look. **One app, one fresh session**, starting from the brief and this page.

## 1. Know the app

Run the brief. Name the person's main job, every screen that serves it, and every duplicate. Trust the code over old docs.
Give **every backend action** one of these, listed in the dossier (owner, 2026-12-24):

- **Use:** a screen does it. **Merge:** another action does the job now; keep the old name working if anything calls it.
- **Retire:** wrong, fake or pointless; remove it with its tests. **Held:** needs a key, a source, moderation or another app. Say which.

**Gate:** no action is left without one of the four.

## 2. Settle the identity

Name the job and **one** precise reference product. An approved look or a first draft is a starting point: the finished
app must beat it. With neither, offer the owner two or three directions. Tie every flourish to something the server
confirmed; motion with no event behind it is not allowed.

**Gate:** a named direction the owner has approved, unlike every row in the registry.

## 3. Server first

- Every feature gets a real action. Never fake one in the browser. Reuse platform paths for photos, records and sharing.
- Check every number, date, length and id; check who owns what; strip control characters; write nothing on a refusal.
- One change is one atomic step. Money stays off unless the owner has said otherwise.
- Work that can move to another app does so through `server/lib/handoff/`, one action used by both the button and an agent.

**Gate:** nothing in the design exists only in the browser.

## 4. Test it two ways

Exact values worked out by hand or by Concord's own solvers, and hostile input: `NaN`, `1e999`, negatives, someone else's
id, the same press twice, wrong files. Tests must not depend on the time of day. Run the app's whole suite.

**Gate:** green. A red test you found is yours to fix, or name what blocks it.

## 5. Build the screens

- `app/lenses/<lens>/page.tsx` only mounts the app. One navigation. Colours, texture and motion live in one stylesheet,
  with a reduced-motion state; fonts in one module; no hex in the code.
- Every number comes from the server. A success message appears after the save, never before.
- No screen may read as generic. Never define a component inside a render: it loses what was typed.
- **It looks as deep as it works.** Real material (grain, light, gloss where the material has it) and one signature moment
  as rich as the Orrery. The working screens stay calm and quick. Fill the space: no huge type, no stretched cards, no
  empty half-screens.

These fail CI, and `check` finds them first:

| Rule | Do |
|---|---|
| Phone columns | never a bare `grid-cols-3` or `grid-cols-4`; give the phone its own, or wrap |
| Form fields | each has a `name` or `id`, and a label |
| Links from public pages into an app | a plain `<a>`, so the app loads with the right sign-in state |
| The app's one sentence | 84 characters or fewer, and true |
| Images | `webp`; new `png`, `jpg`, `glb`, `ogg` and `zip` files go to storage that is full |
| Public pages and their data | on the public list, rate limited, and in `docs/audits/GUEST_READ_AUDIT.md` |
| Frontend tests that load server code | nothing they load may import an npm package; the frontend job doesn't have the server's |
| Files people bring in | read them as data; never through `DOMParser`, `innerHTML` or a built page |
| Changed components | at least 60% covered by tests |

## 6. Walk it in a real browser

Run the server and the site. Sign up, live one whole day in the app on a **computer and a phone**, press **every** button,
reload to prove each save, and check the totals against the server. Look at every screenshot. This finds what tests miss.

**Gate:** the day works, the numbers agree, nothing overlaps, no console errors.

## 7. Make it ready to share

1. `/lenses/<lens>` opens for a visitor, on a phone too, straight into a sample they can work. It says it is a sample.
2. Its link has its own title, a true sentence (`lib/shell/app-lines.ts`) and a photo of its real screen (sample work in
   `scripts/app-screen-samples.mjs`, then `node scripts/capture-app-screens.mjs <app>`).
3. It has **one moment worth recording**, under 20 seconds, ending on a real result. Name it in the dossier.

## 8. Check, then push once

`node scripts/redesign.mjs check <lens>` must say **Ready to push**. Then put back generated files
(`git checkout -- audit concord-frontend/next-env.d.ts`), stage named files only, and say in the PR what was tried, with
which numbers, and what was not. Wait for the checks to finish rather than looking in on them.
