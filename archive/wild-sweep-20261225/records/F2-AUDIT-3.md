# F2 independent re-audit 3 — Family tree of inventions (pass 3)

Verdict: **trust it — small pass-4 list, then F3. Not quite generational
yet; nothing HIGH, no leak remains.** All four F2-AUDIT-2 defects are
closed as scoped and were re-executed independently: a shared-for-viewing
design is now viewable read-only from the sanitized allowlist, fresh-copy
changes read as a copy, migration 556 repairs duplicate-claim shapes, and
enum/id tokens cannot launder. What keeps it from generational is the
other side of the allowlist: it silently drops real solver inputs
(fatigue trio, corrosion environment/design-life — executed below), so
the view/copy claim "the design itself" thins for whole design classes,
and a copier renaming their version is never shown as a change despite
the handoff claiming name edits diff. Both small, named, one focused
pass; neither is a Claude seam.

Basis: sweep base `730ee5e76d`, F2 base `2d97d0d52e`, pass-2 head
`a90f495e43`, pass-3 head `a67c57eadf`. Pass-3 diff 6 files +761/−60;
cumulative F2 9 files +3,746/−1; stack 17 files +6,828/−7 — all exact.
`server/economy/royalty-cascade.js` diff 0. Patches `f2.patch` 206,772 B
sha256 `4f5a16a7…0fe1`, `f2-pass3.patch` 65,022 B sha256 `3462e40e…8383`,
both reverse-apply checked, sha exact. Fail-before log is the claimed
import failure (`sharedDesignView` not exported on pass-2 code). No
rebase (parent-scheduled at feature boundary). Worktree clean after
audit; probes scratch only (`/tmp/f2-audit3-probe.mjs`,
`/tmp/f2-audit3-probe2.mjs`). Disk observed 94% full, 12 G available —
builder's log-write crash claim is consistent; nothing deleted.

## Reruns exact

- Server family-tree + overnight: **68/68** (31 + 37).
- Frontend FamilyTreePanel 14/14 + OvernightPanel 12/12 = **26/26**.
- ESLint changed server + frontend clean; scoped tsc
  (`f2/tsconfig.scoped.json`) clean. Full-app tsc still owed CI/memory.
- Walk logs reconcile with the interruption honesty: `walk-pass3.out`
  16 `ASSERT PASS` incl. view-only view/copy-refused/allow+copy/
  view==copy/fresh-copy changes, with continuation asserts appended;
  `walk-pass3-phone6.out` is a timed-out attempt (4 PASS then
  TimeoutError, present in the record, not hidden);
  `walk-pass3-phoneonly3.out` final phone leg **6/6**, overflow 390/390,
  unshare → private `not_found`, 19 console errors recorded. Walk DB
  (`f2-pass3b/devdata`) reconciles: 3 builds (A, B seed, B copy with
  generic brief), 1 sharing row ending private (unshare leg), 1 manual
  lineage slot 0, 1 royalty row. Screenshots viewed: view-only shared
  view renders part-1/part-2 geometry, material-1 properties, loads,
  safety factor, no copy button; fresh-copy tree shows copy note + "no
  recorded changes since the copy"; phone 390 copy note framed.

## Audit-2 defects 1–4: closed, re-executed

Independent probe: **126 pass / 3 fail**; the 3 fails are the pass-4
defects below (rename ×1, top-level `fatigueCategory` dropped
child+grandchild ×2), everything else held.

1. **Shared view.** Private/missing/corrupt-sharing = `not_found`,
   guest/anon = `auth_required`, owner views own private, unshare
   closes the view. View-only: parts+geometry, materials, frame +
   top-level loads, requirements, check counts present, `canCopy`
   false, copy press still `versions_not_allowed` — viewing grants
   nothing. Secrets absent from view: brief/answers/headline/solver/
   summary/assumptions, material label/source/key, library label
   `steel-a36`, unknown material token, fix token. Library steel
   resolves to a generic entry carrying 7850 kg/m3 properties, no
   cost/label token; unknown material reference dropped, never
   dangling. View parts/materials/loadCases/requirements **deep-equal**
   the copy payload. Panel: "View the design" on shared rows
   (`FamilyTreePanel.tsx:635`), discovery seam named on screen
   (:598, no global surface yet), sole mount still BuildReportCard:429
   — panel-only discovery is stated, not hidden.
2. **Fresh-copy changes.** Copy note + "no recorded changes since the
   copy"; no ownerNote/solutes/chemistry/white-pine/material-1/
   conditions/load-case/material-definition artifacts. Real edits
   detected executed: height 3/4 in → 1 in, safety 2 → 3, frame load
   −24.3 → −99 lbf/ft, material material-1 → material-9, environment
   temperature (conditions/inputs: environment), added part. Legacy
   child with pre-genericisation ids/material keys: copy note, no
   dropped-field names, no added/removed artifacts (one "frame
   structure changed" traced to my fixture planting a fix token the
   baseline correctly drops — fixture artifact, not product). Rename
   is the exception: defect 2 below.
3. **Migration 556.** Beyond the builder matrix, executed: three
   duplicate manual rows on slot 0 with slot 1 taken → 4 rows
   preserved, slots distinct, earliest/taken kept, stable across
   re-up ×2; combined dup-winner + dup-manual + dup-child + dup-sharing
   (same timestamp) → one winner claim, earliest child lineage, one
   sharing row, idempotent; missing-column tables + duplicate rows
   repair with rows preserved; `hasFamilyTables` false pre-up in every
   partial shape (columns alone, indexes absent), true after; down/up
   clean. 556 remains unlanded in-stack, so in-stack edits are correct.
4. **Enum tokens.** 16 new planted tokens absent child + grandchild
   rows/loads/view: fayingSurface, fatigueCategory, support, kind,
   limb, massSource, tipping, role, nested chemistry salt, vehicle
   type, aero type, fix-array token, joint ids JA/JB, member MEM1,
   frame case id "books". Legitimate vocabulary retained: faying A,
   hole slotted, support pinned, NaCl, fix x/y/z/rx (token dropped
   from the same array). References remap and resolve: joint-N,
   member-N with i/j resolving, case-1 udl member resolving, edges
   resolving to part-N. Top-level `fatigueCategory` is dropped rather
   than retained — defect 1 below, completeness not laundering.

Fresh prompt sample executed: defaults private/off exact; no copy
private (`not_found`) or view-only (`versions_not_allowed`); double
press one copy, credit once; allow-off keeps copy + credit, stops new
copies; private parent placeholder exact keys
`{private,label,relation,depth,key}`, label "a private design", credit
line still names the visible shared grandparent generation 2;
own-ancestor and self refused; partial credit truthful (view-only
ancestor: no row, named reason, "Credit recorded for 1 of 2"); deep
chain 12 copies, 12 lineage rows, ancestors shown 12 omitted 0, credit
message counts only creditable ancestors (self-owned skipped, stated).
F1 winner lineage covered by the rerun suite (overnight 37/37 +
family winner tests inside 68/68).

## Pass-4 defects, executed

### 1. Allowlist silently drops real solver inputs — completeness

A Joint design carrying the catalogue's own declared inputs
(`catalogue-domains.js:429-437`): `props.fatigueCategory "C"`,
`fatigueCycles`, `fatigueStressRange`, `environment "outdoor-urban"`,
`designLifeYears 25`, `allowableSectionLoss 0.1`, plus holeDiameter/
edgeDistance/shearPlanes. Shared view and copy both retained **only**
holeDiameter/edgeDistance/shearPlanes; the fatigue trio and the whole
corrosion declaration vanished silently. These are solver-read inputs
(`long-term-limit-states.js:165,237` reads `props.designLifeYears`,
`props.fatigueCategory`; absent ⇒ NOT_COMPUTED naming the missing
declaration), so a copy of a checked joint re-runs to NOT_COMPUTED
where the original passed, and the view note "exactly what your own
version would carry: the design itself" is true only because both drop
the same inputs. Basis count: ~55 solver-read `props.*` keys
(`ctx.get(..., "props.X")` across `server/lib/conkay`) are absent from
`PROP_KEYS` — some are nested/id-reference props needing a
genericise-or-drop decision (trains/components/requires/anyOf), some
plain scalars/enums that should carry (fatigue trio, designLifeYears,
allowableSectionLoss, kFactor, tributaryWidth, grossArea…), and
`environment` is a real string enum with no vocabulary entry, so the
quantity check drops it. Privacy direction is safe (drop, never leak);
the defect is silent design loss under a completeness claim.

Fix: sweep `PROP_KEYS` against solver-read/catalogue props; carry
scalar/enum inputs with vocabulary where a vocabulary exists
(environment, supportKind, function…), genericise-or-drop id-reference
props by name, and pin a catalogue joint fixture view+copy retaining
fatigue + corrosion inputs. A completeness pin derived from the
catalogue/solver key list keeps the next domain from thinning silently.

### 2. Renaming your copy is never shown as a change — honesty

Executed: fresh copy, rename design to "Renamed by copier", tree
came-from changes still read copy note + height/safety/load/material
edits with **no name line**. Cause: `changesBetween` builds the
sanitized baseline with `after.design?.name`, so baseline name always
equals current name and the name diff can never fire on a manual-copy
edge. Handoff pass-3 claims "Real edits (height, safety factor, name,
load, material, conditions, added part) still diff and show" — name is
false as written, and no builder pin tested it. Prompt: tree shows
"what changed at each step"; a rename is the most ordinary copier edit.

Fix: baseline name = the generic copy name the press carried ("My
version"/slot form), so a later rename diffs against it while a fresh
copy still shows no name artifact. Pin both directions.

## Trivial residue, named not looped

- Quantity-unit token survives (`height: "3 SECRETunit"` carried
  child-ward): dimension strings are the design's own consented inputs,
  unlike enum/id tokens; a unit vocabulary risks breaking legitimate
  compound units. Named, accepted.
- Copy page screenshot honestly says "no shape to draw" for the copied
  beam (workshop renderer vs derived parts) — pre-existing surface,
  stated on screen, not F2 honesty surface.
- Phone copy-note clipped by the sheet fold mid-scroll; overflow exact.
- Generic "My version", Kay unwalked (brains offline), full tsc owed
  CI, shared = any signed-in person, discovery panel-only named on
  screen. All named in handoff.

## Claude seams, correct as-is

Royalty/licence meaning and amounts (money off), final security review
of sharing semantics, global discovery/invites, rename flow, Kay live
walk, full tsc in CI. Defects 1–2 are not seams: allowlist completeness
and change attribution are this feature's own honesty surface.

## Acceptance vs prompt

Share + choose, off by default: met. Make my own version, copy theirs,
original never changes: met. Tree who-from/what-came, changes, checks:
met with defect 2 thinning (rename invisible). No copy without
permission: met. Private parent only "a private design": met, exact
keys executed. Permission off keeps copies + credit: met. Own ancestor:
met. Press twice one copy: met. Credit all the way back, never
amounts: met, partial truthful, deep executed. Viewing a shared
design: met — with defect 1 thinning (view/copy omit whole solver-input
classes silently).

Pass 4 scope is exactly defects 1–2, pins fail-before/pass-after, walk
joint view/copy + rename desktop + fresh 390. Then re-audit defects
only; generational verdict starts F3 and triggers the parent-scheduled
rebase onto post-#3437 main + pin rerun.
