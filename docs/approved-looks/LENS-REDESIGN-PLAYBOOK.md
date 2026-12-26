# LENS REDESIGN PLAYBOOK — the redesign formula

Founder-directed (Ramaj, 2026-11-18). This is the standing programme for every future
lens redesign. Distilled from the Retail redesign, which is the worked example
throughout and the first entry in the identity registry.

Registry: `~/workspace/lens-redesign/IDENTITY-REGISTRY.md` — check it before
designing (step 2), add a row when a redesign ships (step 7).

Companion: `CONCORD-LENS-PRODUCT-STANDARD.md` — the standalone acceptance
criteria (founder-directed 2026-12-07). The playbook governs execution; the
standard governs what the finished lens must be.

## The two hard rules

1. **Only the left bar and the top bar are shared. Everything below them belongs
   to the lens.**
2. **No two lenses share a theme or look.** A new set of colours on another
   lens's concept does not count as a new identity.

## The 7 steps

Each step has a check that must pass before moving on.

### 1. Audit the lens first

- List every backend macro the lens has (Retail had about 117) and read the
  current page.
- Find the stacking: duplicate surfaces, shared chrome, tab strips piled on
  tabs. Retail had two separate registers and two stacked tab strips.

**Check:** the full macro inventory and the stacking map are written down
before any design work starts.

### 2. Agree the identity before writing code

- Name the job the user is doing and one reference product (Retail: Shopify
  POS plus admin).
- Pitch two or three directions with distinct personalities (Retail: Corner
  Shop, Market Stall, Boutique). The owner picks or mixes them — Retail shipped
  as a mix of Stall energy and Corner Shop warmth.
- Define what makes it fun to stay, and tie every bit of fun to a real event:
  the bell on the server's goal stamp, lines that ink in on confirmation, a
  cha-ching on a completed sale.

**Check:** the owner has picked or mixed a direction; every piece of fun is
tied to a real event; the concept has been checked against the identity
registry and does not collide with a shipped lens.

### 3. Backend first: close the gaps the design needs

- Each new feature gets a real macro: custom price tags, product photos as
  DTUs, the hourly day board, regulars, till sessions, stamps (Retail's set).
- Use the platform's existing paths instead of new ones: the real upload route
  for photos, `dtu.create` for ledgers.
- Validate inputs hard: finite numbers, bounds, ownership, file type and size.

**Check:** every feature in the agreed design has a real macro behind it, built
on existing platform paths, with hard input validation.

### 4. Test every new macro two ways

- Behavioural: exact expected values, computed rather than guessed.
- Adversarial: garbage numbers (NaN, Infinity, 1e999, negatives), someone
  else's data, double actions, injection-shaped text, wrong file types.
- Then run the whole domain's suite; for Retail that was 328 tests.

**Check:** every new macro passes both behavioural and adversarial tests, and
the whole domain suite is green.

### 5. Frontend: shared chrome only, the lens owns everything else

- Keep only the left bar and the top bar (hard rule 1). The page becomes a thin
  mount of one app with one navigation state.
- Put the identity in one token file (Retail: `stall.css`) with no inline
  colours, and give it its own fonts.
- Every element reads a real macro result. Optimistic UI reconciles with the
  server or rolls back visibly.
- Cover every section: a scoped theme layer and a header per view, so nothing
  reads as generic.

**Check:** nothing below the shared bars uses shared chrome or another lens's
theme; all styling comes from the lens's token file; every element is bound to
a real macro result.

### 6. Verify in a real browser against a real backend

- Seed real data and drive the whole user day in Chromium, then cross-check the
  numbers through the API.
- Screenshot desktop and phone, and look at the screenshots.
- This step caught bugs the tests didn't (Retail):
  - the double-cart race
  - the ledger blocked as a duplicate
  - the phone overlap
  - unreadable numbers in the marker font

**Check:** a full user day has been driven in a real browser against a real
backend, the numbers cross-checked through the API, and the desktop and phone
screenshots have actually been looked at.

### 7. Gate, commit, push

- Typecheck, vitest, lint (no errors), and the UX grader (polished, 0
  anti-patterns).
- Revert the generated audit artifacts and the dev-server files.
- Fix pre-existing failures you trip over, as the repo's rules require.
- Commit by unit (backend, then frontend), write down the remaining limits
  honestly, and log follow-ups as tickets.

**Check:** all gates pass; commits land by unit; remaining limits are written
down honestly; follow-ups are logged as tickets; **the lens's row has been
added to the identity registry.**
