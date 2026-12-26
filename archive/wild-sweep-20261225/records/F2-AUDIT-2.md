# F2 independent re-audit 2 — Family tree of inventions (pass 2)

Verdict: **trust it — small pass-3 list, then F3. Not quite generational
yet; nothing HIGH remains.** Every F2-AUDIT-1 must-fix is closed and was
re-executed independently, including both HIGHs. What remains is one
acceptance thinning (a "shared for viewing" design cannot actually be
viewed), copy-step change attribution that reports sanitization as if the
copier changed the design, a migration shape case that still throws, and
enum-token strings in known solver keys that survive the allowlist
unvalidated. All four are small, named, and fixable in one focused pass;
none is a Claude seam, because each is honesty/privacy surface this
feature itself created.

Basis: sweep base `730ee5e76d` (#3437 head when cut), F2 base
`2d97d0d52e`, first-pass head `70bc7c20fa`, pass-2 head `a90f495e43`.
Pass-2 diff 6 files +1,842/−387; cumulative F2 9 files +3,045/−1; stack
17 files +6,127/−7 — all exact. `server/economy/royalty-cascade.js`
diff 0. Patches `f2.patch` 166,629 B sha256 `71b0bcf1…286b8` and
`f2-pass2.patch` 146,596 B sha256 `187aaa7c…8ce0`, both reverse-apply
checked. No rebase (parent-scheduled at feature boundary after #3437
merge). Worktree clean after audit probes; probes scratch only
(`/tmp/f2-audit2-probe*.mjs`, xproc file DB in /tmp).

## Reruns exact

- Server family-tree + overnight: **64/64** (27 + 37).
- Frontend FamilyTreePanel 13/13 + OvernightPanel 12/12 = **25/25**.
- ESLint changed server + frontend files clean. Full-app tsc still owed
  CI/memory, as handoff states; scoped claim not reproduced.
- Walk log: 29 `ASSERT PASS`, 0 `ASSERT FAIL`; phone continuation 3/3,
  overflow 390/390, 5×401 recorded. Walk DB reconciles: 3 seeded
  accounts each with the secret in their **own** seeded brief; both
  copies carry the generic brief; lineage manual slots incl. seeded
  chain 90/101–108; royalty rows 3. Screenshots viewed: partial-credit
  (who/why list exact, navigation waits), shared-list (name/owner/
  checks/"Showing 1 of 1", tree press), phone-390 (private placeholders
  framed; deleted node clipped at top of sheet mid-scroll — evidence
  thin, not an overflow defect).

## Audit-1 must-fix list: closed, re-executed

1. **Copy allowlist (HIGH).** 28 planted secrets across brief, answers,
   summary, questions, assumptions, sources, headline, check text, node
   name, extra design/IR/node/props fields, nested arrays, unicode,
   material label/source/key, load-case/condition names: **all absent**
   from child row, copier load, grandchild row after original-private +
   child-reshared, and tree API. Geometry retained, fresh design id,
   original byte-identical. Residual enum-token class is defect 4 below.
2. **Credit consent (HIGH).** All five combinations executed:
   allow-versions ancestor → row, basis `allow_versions`; view-only
   without citation → no row, named partial; view-only/private **with**
   owner `allow_citation` → row, basis `allow_citation`; private
   without → no row. Message counts exact ("1 of 2"), never "stays
   attached"; panel who/why before navigation (walk shot + code).
   Deep chain: **56/56 credits, 56 royalty rows, max generation 56**;
   tree shows 50 ancestors, omitted 6 exact. Duplicate press credits
   once; explicit another credits its own child once. No amounts
   anywhere (grep clean outside "never amounts" copy).
3. **Cross-process busy.** Independent file-DB probe, barrier start:
   different users ×6 all ok slot 0; another ×4 same user slots 1–4
   exact; same-user press ×4 one build (1 fresh + 3 already-copied);
   revoke race 1 copy landed before revoke, 3 refused
   `versions_not_allowed`, sharing ends shared/view-only. **Zero raw
   throws**; lineage/build/royalty counts exact (11/11/11).
4. **Truncation true.** Depth-10 chain shown 6 omitted 4 (all by
   depth); branching 261 shown 120 omitted 141 (all by node cap),
   shown+omitted = 261 exact; API splits `omittedByDepth`/
   `omittedByNodeCap`, panel wording distinguishes caps.
5. **Changes honesty.** Matrix executed: name, spread load
   (−24 → −999 lbf/ft), safety factor 2 → 0.1, material, load cases,
   limits all detected; identical pair wording names compared fields,
   no "exact copy"; 30 parameter changes returned total 30, panel
   20-of-30 expand pinned in suite. Residual attribution defect 2.
6. **Private descendants.** Viewer sees exactly
   `{private,label,relation,depth,key}` placeholders, unique keys,
   deleted sibling distinct, shared grandchild behind a private node
   **not** revealed (name absent from whole tree JSON); private owner
   sees own nodes + grandchild; root owner sees placeholders. Deleted
   ancestor distinct, traversal continues to visible grandparent,
   credit line generation 2.
7. **Deleted copy.** Settings `myCopyBuildId:null, myCopyDeleted:true`;
   deleted+revoked press refused by name, no dead ok; re-allow →
   fresh copy slot 1, `freshAfterDeleted`, loads live, message names
   the deletion; shared list shows live copy, deleted flag cleared.
8. **Panel.** Error-not-empty + retry, stale labelled, unique keys,
   shared tree through same TreeView, heading "Shared designs",
   viewing-only labelled, open-after-revoke, pagination executed
   server-side (35 total, 30+5, nextOffset exact, zero overlap),
   phone placeholders framed.
9. **Robustness.** Cycle-60 reparent refused; corrupt sharing
   owner-mismatch fails closed (settings/copy `not_found`, list 0);
   strict booleans share/allow/another `"false"` → `bad_boolean`,
   nothing turned on; lib guest refusal all five actions;
   email-shaped username → "a Concord maker"; run id owner-only in
   winner tree and parent tree; credit failures sanitized. Migration
   residual is defect 3.

Fresh prompt sample: no copy without permission, private parent exact
placeholder, allow-off keeps copies+credit, own-ancestor refused,
double-press one copy (cross-process), F1 winner lineage — all in
rerun suite + probes above.

## Pass-3 defects, executed

### 1. "Shared for viewing" cannot be viewed; no design view before copy — acceptance thinning

Reachable surface for another person, executed: shared-list entry keys
are `buildId/name/owner/allowVersions/sharedAt/checks/myCopy*`; tree
root keys are name/owner/shared/checks/changes; settings likewise.
`loadBuild` for a non-owner returns null (owner-scoped, correct).
There is **no geometry, parts, material, loads, or dimensions anywhere**
pre-copy, and discovery exists only inside `FamilyTreePanel` mounted
on a build page (`BuildReportCard.tsx:429` is the sole mount) — a
person with no build open cannot find shared designs at all.

Prompt steps literally met: share+choose, press Make my own version,
copy is theirs, tree with changes/checks. But the builder invented a
"shared for viewing" state whose copy promises viewing ("Shared for
viewing. Others cannot make their own version…") while the person can
view only name/checks/tree metadata — never the design. And an
allow-versions press is blind: name + check count + tree, then copy to
find out what it is. That is below generational for a sharing feature.

Fix (small, server-first): a read-only shared summary action/panel
section serving the **sanitized** design view — parts with geometry,
material properties, load cases, limits, check counts — i.e. exactly
what a copy would carry, shown before the press, for shared designs
whether or not versions are allowed. Reuse `sanitizedCopy`'s allowlist
so the view can never exceed copy consent. Name discovery honestly in
the same pass (panel-only until Claude's global surface, or a My Work
entry point if cheap). Pin: view-only design viewable read-only, no
brief/answers/report text in view payload, private design view =
`not_found`, copy still gated by allow-versions.

### 2. Fresh-copy "what changed" reports sanitization as copier changes — honesty

Normal shelf copy, executed: came-from changes =
`["name: wall shelf → My version", "BOARD material: white-pine → material-1"]`.
The material did not change — properties carried, label/key genericised
by the allowlist. With dropped props planted, changes also listed
`"conditions/inputs changed: ownerNote, solutes, chemistry"` plus
"load cases changed / limits changed / material definitions changed" —
all sanitization artifacts, and the first **discloses the names of
dropped private fields** to the copier and any later tree viewer.
Prompt: tree shows "what changed at each step". A copy step should
read as a copy: generic name, brief/report not carried, material label
genericised — not as material/conditions edits nobody made.

Fix: changesBetween (or the copy edge) must not diff sanitization:
compare material by properties not label/key, suppress
conditions/load-case/limit diffs that are exactly the allowlist
dropping names/unknown keys, never emit dropped field names. A fresh
copy's change list should be the honest copy note; real later edits
still diff normally. Pins: fresh copy changes contain no material/
conditions/load-case artifact and no dropped-field names; edited copy
still shows the edit.

### 3. Migration 556 still throws on duplicate claim rows; hasFamilyTables overclaims — robustness

Missing-column partial table now repairs (executed, up ok). But a
pre-existing lineage table **without PK and with duplicate manual-claim
rows** still throws `UNIQUE constraint failed …copy_slot` at index
creation, and `hasFamilyTables` returns true (columns present) while
the claim indexes do not exist. Audit-1's defect was exactly
"throws + hasFamilyTables true"; pass 2 fixed the missing-column
shape, not this one. Blast radius is a hand-made/interrupted shape,
and immediate-transaction slot allocation still serialises copies, so
severity is low — but the handoff claim "shape-repairing … instead of
throwing" is false as written for this shape, and 556 is unlanded
in-stack so fixing it now is free.

Fix: dedupe/repair before unique-index creation, or catch and record
index absence; `hasFamilyTables` should also verify the claim indexes
exist (fail closed / not_ready) so truth matches shape. Pin both
shapes. (Editing unlanded sweep-local 556 in-stack: correct, not a
landed-migration violation.)

### 4. Enum/id-token strings in known solver keys survive unvalidated — privacy tail

Planted single-token secrets in known keys all propagated child →
grandchild: node id, load-case id, requirement id, frame member id,
props `salt`, props `component`, geometry `shape`, node `material`
reference (not in materials map, so also left dangling against the
remapped `material-1`), and report checked `solver`. Most are solver
inputs/structural ids that allow-versions consent plausibly covers —
the design itself — and the handoff claim ("known solver keys,
quantity/enum strings only") is literally true. But `shape`,
`component`, `material`, `salt`, `solver` are free enum strings with
no vocabulary check: a one-token client/project name placed there
launders through re-share exactly like the brief did, and report
`solver` contradicts "report detail text not copied" in spirit.

Fix: vocabulary-validate where a vocabulary exists (shape, solver),
genericise report solver like check text, remap or drop a material
reference absent from the materials map, and state in share copy that
design identifiers/inputs carry with the copy. Pin token secrets in
those keys absent or explicitly accepted-by-design in handoff.

## Trivial residue, named not looped

- Phone screenshot deleted node clipped mid-scroll; placeholders
  framed, overflow exact. Evidence, not product.
- Generic "My version" identity; Kay chat unwalked (brains offline,
  ask-first/action pinned); full-app tsc owed CI. All named in handoff.
- Credit failure reason for a visible ancestor assumes view-only
  cause; a non-consent failure (corrupt cycle) would mislabel. Rare,
  message-only.
- Shared = any signed-in person, no invites. Semantics stated on
  screen; per-person invites remain Claude's final-look/security call.

## Claude seams, correct as-is

Royalty/licence meaning and amounts (money off), final security review
of sharing semantics, global discovery surface/invites, rename flow,
Kay live walk, full tsc in CI. Defects 1–4 above are not seams: they
are this feature's own honesty/privacy surface.

## Acceptance vs prompt

Share + choose versions off-by-default: met. Make my own version, copy
theirs, original never changes: met, byte-identical executed. Tree
who-from/what-came, changes, checks: met with defect 2 thinning.
No copy without permission: met. Private parent only "a private
design": met, subtree collapse executed. Permission off keeps copies
+ credit: met. Own ancestor: met at depth 60. Press twice one copy:
met cross-process. Credit all the way back, never amounts: met,
56/56, truthful consent basis. Viewing a shared design: **not met**
(defect 1) — the one prompt-adjacent promise the screens themselves
make and don't keep.

Pass 3 scope is exactly defects 1–4, pins fail-before/pass-after,
walk shared view + fresh-copy changes desktop + fresh 390. Then
re-audit defects only; generational verdict starts F3 and triggers
the parent-scheduled rebase onto post-#3437 main + pin rerun.
