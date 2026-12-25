> Kept for its history. The working version is [`docs/LENS_REDESIGN_PLAYBOOK.md`](../LENS_REDESIGN_PLAYBOOK.md); the registry moved to [`docs/IDENTITY_REGISTRY.md`](../IDENTITY_REGISTRY.md).

# Lens Redesign Playbook

How a lens gets rebuilt into its own product: the method used on the Retail
lens ("The Stall", 2026-11-18, branch `claude/modest-allen-u4breb`,
commits `f2b756286` → `992460ac2`, follow-ups in issue #2392). Follow it in
order. Each step has a gate, and a step isn't done until its gate passes.

Run this inside `docs/LENS_ASSEMBLY_LINE.md`, which adds the product stages
(users and jobs, parity with depth, first run, in and out, an outside role walk)
around these steps so a lens comes out finished in one pass.

Companion docs: `docs/LENS_CONSOLIDATION_PLAYBOOK.md` (un-stacking a welded
page; do it first if the lens scores heavy in `audit/lens-stacking-report.md`),
`docs/UI_QUALITY_RUBRIC.md` (the premium bar), CLAUDE.md "How we work here"
(honesty, compute-don't-guess, the anti-cheat guard).

---

## The two hard rules

1. **Shared: the left bar and the top bar. Nothing else.** The platform's
   left sidebar and the top bar (topbar plus the lens header row with
   destination tabs and share/export) stay exactly as they are on every lens.
   Everything below them, where the user actually works, belongs to the lens.
   No `NorthStarFrame`, `ShellPreview`, `RealtimeDataPanel`, generic action
   walls or shared hero banners inside the lens body.
2. **No two lenses share a theme or a look.** Each lens gets its own
   identity: its own concept, palette, type, textures, layout shape and
   signature interactions. Re-skinning another lens's identity with new
   colours doesn't count. Before designing, check the **Identity registry**
   at the bottom of this doc. When you ship, add your lens to it. If a
   proposed identity is close to a claimed one (same concept, same reference
   product, same palette family, same signature interaction), change it.

---

## 0. Start from the lens kit

Every redesign starts from `node scripts/new-lens.mjs <lens> --identity "<Name>"` (docs/LENS_KIT.md):
the receipt card, sourced numbers (no number on screen without a source and an uncertainty,
enforced by `tests/lens-kit-number-rule.test.ts`), honest loading/empty/error states, the
390px layout and tab strip, the dialog, the contrast contract and a starter check spec. The
kit shares behaviour and guarantees, never a look: the identity is still the lens's own.

## 1. Audit the lens

- List every backend action the lens has
  (`grep -c 'registerLensAction("<domain>"' server/domains/<domain>.js`,
  plus any inline `register(...)`) and read the current page and its
  components.
- Find the stacking: duplicate surfaces (Retail had **two** registers),
  shared chrome, tab strips piled on tab strips, panels nobody reaches.
- Read `docs/lens-specs/<lens>-capability-map.md` if it exists. Trust the
  code over it.

- **Use it, merge it, or retire it** (owner, 2026-12-24). A large share of the
  backend has no button leading to it. For this app, give every action one of
  these, and list the result in the dossier:
  - **Use:** it does something worth having, so a screen does it.
  - **Merge:** another action now does the job. Keep the old name working if
    agents or other apps call it.
  - **Retire:** it is wrong, fake or pointless. Remove it with its tests.
  - **Held:** it belongs to another app, or needs a key, moderation or a
    source. Say which.

**Gate:** you can name the user's core job, every surface that serves it,
and every duplicate or dead surface.
No action is left without one of the four.

## 2. Agree the identity before writing code

- Name the **job** (Retail: ringing up sales and running a small shop) and
  **one reference product** (Retail: Shopify POS + admin). One, precise.
- Pitch **2–3 directions with distinct personalities** to the owner, each
  with its feel, palette, type and "what makes it fun to stay". The owner
  picks or mixes (Retail: the Market Stall's energy plus the Corner Shop's
  warmth became "The Stall").
- Define the **fun**, and tie every bit of it to a real event: the bell
  rings on the server's `goal_hit` stamp, a till-roll line inks in when the
  server confirms it, the cha-ching plays on a completed sale. Motion with no
  event behind it is fake and not allowed.
- Check the Identity registry (rule 2).

**Gate:** the owner approved a named direction, and it's unique in the
registry.

## 3. Backend first: close the gaps the design needs

- Every feature in the design gets a **real macro**. If the design needs it
  and the backend can't do it, build it; never fake it in the client.
  Retail added: line edit / parked sales / void / customer attach / gift-card
  split tender, then custom price tags, product photos, hourly day board +
  goal, customer insights, till sessions, milestone stamps.
- **Reuse platform paths**, never parallel ones: photos go through the real
  `POST /api/artifact/upload` (type sniffing, quota, owned DTU) and are only
  *linked* by the lens; ledgers mint via `ctx.macro.run("dtu", "create", …)`.
- **Validate hard:** `finiteOrNull` / bounds on every number, whole-number
  quantities, ownership on every cross-object reference, file type and size,
  control characters stripped from text, per-user state isolation.
- Atomic money: validate every tender before writing anything, then write
  the order and spend balances in the same handler.

**Gate:** `node --check` clean; no client-only feature anywhere in the
design.

## 4. Test every new macro two ways

- **Behavioural:** exact expected values, computed and hand-checked, not
  pasted from output (`server/tests/depth/<lens>-*-behavior.test.js` via
  `lensRun`).
- **Adversarial:** garbage numbers (`NaN`, `Infinity`, `"1e999"`,
  negatives, zero, booleans, out-of-range), someone else's data / another
  shop's ids, double actions (close twice, open twice), injection-shaped
  text, wrong or oversized files, and "refused calls write nothing".
- Make time-dependent tests deterministic (Retail's day-board test was
  flaky in the last minutes before UTC midnight until fixed).
- Run the **whole domain's suite**, not only the new file (Retail: 328).

**Gate:** all green. A pre-existing red test you touch gets fixed or named
with its blocker (CLAUDE.md §8).

## 5. Frontend: the lens owns its body

- `app/lenses/<lens>/page.tsx` is a **thin mount** (Retail: 25 lines):
  `LensShell` + the lens app. One navigation state for the whole lens.
- Put the identity in **one token file** (`components/<lens>/app/<name>.css`):
  colours as CSS variables, textures, motion keyframes, a
  `prefers-reduced-motion` / `data-reduced-motion` off-switch. **No inline
  hex** in TSX. The lens's own fonts go through `next/font/google` in one
  module.
- Every on-screen number is a macro result. **Optimistic UI** reconciles
  with the server or rolls back visibly with the server's reason.
- **Cover every section.** Rebuild the core surfaces bespoke; give the
  remaining views the identity through a scoped theme layer (e.g.
  `.stall-page`) plus a header per view. No view may read as generic.
  Never define components inside render (it remounts panels and drops their
  state); use helpers.
- Sounds, if any: synthesized, opt-in, played only on confirmed results.
- **It has to look as deep as it works** (owner, 2026-12-24). Home must never be
  the best-looking page on the site. Each lens gets real material (grain, light,
  shadow, gloss where the material has it) and one signature moment as rich as
  the Orrery's, tied to something the server has confirmed. The working screens
  around it stay calm and quick, and reduced motion shows the finished state.
- Accessible names on every control. Check that labels don't collide
  (Retail's "Price" field collided with "Hand-written price tag").

**Gate:** `tsc --noEmit` clean (give it heap:
`NODE_OPTIONS=--max-old-space-size=12288`, and confirm the exit code, since an
OOM looks like an empty error list); eslint 0 errors; vitest for the lens
green.

## 6. Verify in a real browser against a real backend

- Boot `server.js` and `next dev`, register a user from the browser (the
  backend blocks non-browser clients), seed real data through the macros.
- **Drive the whole user day** in Playwright (Retail: open the till → set a
  goal → upload photos → sell with a regular and a price tag → cross the
  goal → close the till), then **cross-check every number through the API**
  (e.g. $145.75 + 8.875% tax = $158.69; drawer 100 + 200 − 41.31 = 258.69).
- Screenshot **desktop and phone**, and look at them. Load **every section
  view** and check none crashed (a contact sheet makes this fast).
- This step finds what tests miss. On Retail: a double-cart race on fast
  taps, the till ledger silently refused as a duplicate DTU title, phone
  overlap, unreadable numerals in a display font, a stamp colliding with
  content.

**Gate:** the full day works, the numbers reconcile, and screenshots
reviewed with no defects left open.

## 6b. Make it ready to share

Each app gets its own launch day (owner, 2026-12-24). It isn't finished until:

1. **One clean link opens it.** `/lenses/<lens>` works signed out, on a phone
   too, and lands in the app instead of an error or a sign-in wall.
2. **The link looks good when shared.** It has the app's own title, one plain
   sentence and its own picture, not the site-wide card. The sentence is in
   `lib/shell/app-lines.ts` and must stay true, so check it when the app
   changes. The picture (`/card/<app>.jpg`) is the app's icon beside a photo of
   its real screen. When a redesign is finished, give it sample work in
   `scripts/app-screen-samples.mjs` and run
   `node scripts/capture-app-screens.mjs <app>`; until then the card shows the
   icon large. After changing a symbol run `node scripts/generate-app-symbols.mjs`.
3. **A visitor can try it before signing up.** The sample is marked as a
   sample, saves nothing and runs the real tools. Never show a visitor
   "would not load".
4. **It has one moment worth recording.** Name it in the capability map: what
   to click, and the real result it ends on, in under 20 seconds.

Before building anything new for step 4, look through what the lens's backend
can already do that no screen shows.

## 7. Gate, commit, push

- Final run: tsc, lens vitest, eslint, the domain's backend suite,
  `node scripts/grade-ux-polish.mjs --honest` → the lens is `polished`, 0
  anti-patterns, 0 inline hex.
- Revert generated artifacts (`git checkout -- audit/`,
  `concord-frontend/next-env.d.ts`) and delete `concord-frontend/AGENTS.md`
  (written by `next dev`). Stage named files only.
- Commit by unit: backend + tests, then frontend. Messages state what was
  verified and with which numbers.
- Update `docs/lens-specs/<lens>-capability-map.md` with a dated note, add
  the lens to the **Identity registry** below, and log remaining limits as
  a follow-up issue.

---
