# F2 handoff — Family tree of inventions (wild sweep, pass 2)

Pass 2 (2026-12-25, closing F2-AUDIT-1) is recorded in the final section
of this file and supersedes the first-pass gaps/seams where they conflict.
Current head `a90f495e43`; ready for independent re-audit, not claimed
generational. Base unchanged per Ramaj update 2026-12-25 16:33 ET:
PR #3437 merge expected ~18:00 ET, do not rebase mid-pass; parent
schedules rebase onto post-merge main at the feature boundary + pin rerun.

For Claude finishing + independent audit. Builder does not grade itself:
this is **ready for independent audit**, not claimed generational, done,
merged, deployed, or proven live. Local held only. Money off everywhere.
No push, PR, merge, deploy, live DB, prod data, Tailscale, or spend.

## Branch / base / head

- Worktree: `~/workspace/wild-sweep/wt`
- Branch: `local/wild-sweep-held-20261225`
- Sweep base: `730ee5e76d1540f58e6627dead4cd89c72ccf54b`
  (`claude/merge-train`, PR #3437 head when cut; Ramaj chose this base,
  rebase to main after #3437 merges)
- F2 base: `2d97d0d52e` (F1 generational head after F1-AUDIT-3)
- F2 head: `70bc7c20fa63f4156db4316154a8b6c5656790ab`
- Commits (3):
  1. `046c2daa6c` backend: sharing consent, claim-copy, credit chain,
     redacted tree, winner lineage
  2. `dfc8606633` screens: share switches, lineage rail, shared designs
  3. `70bc7c20fa` walk polish: ancestor edge source/changes shown once,
     on the right node
- Feature patch: `~/workspace/wild-sweep/f2.patch`
  (88,928 bytes, diff F1 head..F2 head, reverse-apply checked,
  sha256 `b46167a3e7fa38aed4554dad27dcb49c98059028993f4515d957f8c3af93a1f2`)
- Cumulative stack at F2 head: diff `730ee5e76d..70bc7c20fa` =
  17 files, 4,672 insertions, 7 deletions (F1 + F2; queue log carries
  the cumulative note, feature patches stay per-feature).
- Files (9): `server/migrations/556_conkay_family_tree.js`,
  `server/lib/conkay/build/family-tree.js`,
  `server/lib/conkay/build/overnight.js` (winner lineage + derive),
  `server/domains/conkay-design.js`, `server/lib/ask-first.js`,
  `server/tests/conkay-family-tree.test.js`,
  `concord-frontend/components/conkay/workshop/FamilyTreePanel.tsx`,
  `.../FamilyTreePanel.test.tsx`, `.../BuildReportCard.tsx` (mount).
- Worktree clean at handoff; dev servers stopped, ports 3000/5050 free.
  The dev-generated `next-env.d.ts` change was restored, not committed.

## Step-zero substrate verdicts (read in-tree before building)

- `registerCitation` (`server/economy/royalty-cascade.js`) **not edited**.
  Its consent gate: purchased licence, parent DTU public/published/
  global, or parent creator global `allow_citation`. It records
  `royalty_lineage`, cycle-checks, returns a lineage id only. F2 calls
  it for credit records and reads/returns/shows no amounts.
- Builds are **not DTUs**: `dtu_surface.provenance_trail` / `where_used`
  and `dtus.lineageTree` walk DTU records and cannot carry a build
  tree. Named deviation: F2 lineage is a structured build table (the
  source of truth for the tree); `registerCitation` records the credit
  chain with build ids as content ids. No second DTU version invented.
- `conkay_builds` (migration 518) has no sharing/visibility/parent
  columns, and `conkay_shares` (migration 541) is a per-user ACL for
  chains/designs, not public-share + allow-versions consent for builds.
  Consent + lineage tables were truly needed; migration 556 was free
  after 555 and follows the one-file up/down idiom.
- `planChanges(before, after)` (`server/lib/conkay/build/repair.js`)
  supplies plain-language step changes (geometry nodes added/removed,
  parameter value changes, capped 20). Reused, not forked.
- F1 winner lineage before F2 was only `ir.design.id` / name suffix +
  overnight version `opened_build_id`. F2 records a structured row and
  lazily backfills pre-F2 winners from the version row (F1's
  derive-from-rows pattern preserved for opened state).
- `server/lib/lattice-fork.js` not used, per prompt.

## What was built

### Migration 556

- `conkay_build_sharing(build_id PK, owner_id, shared, allow_versions,
  updated_at)` — no row = private, versions not allowed (defaults off).
- `conkay_build_lineage(child_build_id PK, parent_build_id,
  parent_owner_id, copied_by, source_kind, copy_slot, run_id,
  version_id, created_at)`; source kinds `manual_copy` and
  `overnight_winner`.
- Unique claim indexes: manual `(copied_by, parent_build_id, copy_slot)`
  and overnight `(run_id, version_id)` — the concurrent/double-press
  claim. Down drops lineage then sharing.
- No amounts, royalty rates, or licence terms stored anywhere.

### Sharing semantics (named, server-checked)

- Owner-only set; non-owner/private reads return `not_found` (no
  existence leak). Allow-versions without sharing refused `share_first`.
- **Shared = visible to any signed-in person** (tree node + shared
  list); there is no per-person invite in this pass. Owner display is
  `users.username` or “a Concord maker”, never email; own = “you”.
- Turning allow off stops new copies; existing copies and their credit
  stay. Turning shared off redacts the design prospectively in other
  people's trees (placeholder below); existing copies/credit remain.
  Both semantics are stated in the server note and on screen.

### Make my own version (claim-copy)

- Requires shared + allow-versions for a new copy. Private parent =
  `not_found`; shared view-only = `versions_not_allowed` by name; own
  design = `own_design`; no plan = `no_plan`.
- Synchronous transaction; permission rechecked inside it, so a revoke
  race makes no copy. The unique claim index makes double-press and
  concurrent presses one copy; the loser returns the existing child and
  its duplicate build insert rolls back. Pressing again returns the
  existing version (even after revoke — only the copier has that row,
  so nothing leaks); a second copy needs explicit `another: true` and
  takes the next slot. Never a silent second copy.
- Copy is the copier's own new `conkay_builds` row; original untouched
  (pinned byte-identical). Plan IR is copied under the generic name
  **“My version” / “My version N”** — deliberate privacy choice:
  embedding the parent name would leak it if the parent later went
  private, including to third parties through a shared child. The tree
  carries the credit line instead. Brief/answers/report/status are
  inherited by the copier's own record (audit point below).
- Credit: parent + ancestors nearest-first with generation distance,
  inside the same transaction. Self-owned ancestors skipped with an
  honest note. Each non-self ancestor gets a `registerCitation`
  attempt: a shared ancestor is passed to the gate as visibility
  `"public"` (shared + allow/viewing is the consent basis, commented
  in code); a private ancestor is passed `"private"` so the gate
  decides on the owner's `allow_citation`. A failed credit attempt is
  recorded in the returned `credits` and never blocks the copy; the
  tree credit line still names visible ancestors and counts private
  ones. Credit only — no amounts read, returned, or shown (regex-pinned).

### Tree + privacy

- Root must be owner or shared, else `not_found`. Ancestors
  nearest-first in the API (rendered oldest-first), credit line =
  visible ancestors + private-ancestor count; descendants breadth-first.
- Caps are honest: ancestors 50, descendant depth 6, descendant nodes
  120, with `ancestorsTruncated`, `omittedDescendants`,
  `descendantDepthCap` surfaced on screen.
- A private node is exactly `{private:true, label:"a private design",
  relation, depth}` — no id, name, owner, dates, metrics, source,
  changes, or checks, in API or UI (deep-scan pinned + walked).
- Visible node: name, owner display, mine/shared/allow, relation,
  depth, source kind, overnight run id where relevant, check summary,
  changes, timestamps. Changes via `planChanges` only when **both**
  sides are visible to the viewer; private on either side ⇒
  `changes: null`, so sizes/values cannot leak through the edge.
  Exact copy with both sides visible says so honestly.
- Check summary comes from the stored report's real `checked` list:
  none ⇒ “not checked yet”; otherwise “passed the N checks we ran” /
  “passed X of N checks we ran — Y did not pass”. Never safe/certified.
- Cycle safety: self-parent and own-ancestor refused; corrupt cycles
  terminate via seen-set and mark truncation.
- Descendant `parentBuildId` is null when the parent is private.
  A private descendant still appears as a placeholder node (existence
  + relation/depth visible to someone who can see its parent) — named
  audit point below.

### F1 winner lineage

- Opening an overnight winner records structured lineage
  (`overnight_winner`, parent = starting build, run/version ids) after
  the landed `opened_build_id`, best-effort so a missing 556 never
  fails the open; derive-on-read backfill is the backstop, including
  pre-F2 winners. Reopening stays one row/one build. Tree shows the
  overnight derivation, `planChanges` step, and passed checks.

### Actions + ask-first (button and Kay, same code)

`conkay_design.family-settings | family-share | family-shared-list |
family-copy | family-tree`. Auth required, owner/permission checked
server-side on every one. Ask-first added for Kay:
`family-share` (sharing/publishing) and `family-copy` (creates a
version in the person's account from someone else's design — chosen
conservatively; the button press itself is the person's own action).
Kay prepares the exact press; the person takes it. Kay chat itself was
not walked (brains offline in the walk, as F1); action + ask-first
registration are pinned by test.

### Screens

`FamilyTreePanel` mounted in the build Design section as “Family tree”
under “Improve overnight”, keyed by build id, `lensRun` only, no
polling. Share/allow switches (separate presses, allow disabled until
shared, turning share off sends allow off, server note shown), honest
private/shared/view-only/allowed explanations, credit line, lineage
rail (ancestors oldest-first, root highlighted, descendants indented),
private placeholder with lock, per-node checks/changes/source badge,
open-my-version where mine, root came-from changes labelled overnight
vs manual, honest empty state, truncation notes, and a shared-designs
list inside the panel (owner, checks, see-its-tree, make/open/another
version, view-only text; selected shared tree rendered below).
Double-click copy is busy-guarded in UI; the server claim is the real
idempotency. Text/tap floors follow the workshop panel (≥14px,
≥40px targets; phone sheet raises targets to 44px).

## Tests (exact)

- New server `tests/conkay-family-tree.test.js`: **15/15** — migration
  up/down/up; defaults private/allow off; allow-without-share; owner-only
  sharing; no copy unshared/view-only/own; copy ownership, original
  byte-identical, credit, no-amounts regex; double-press one copy;
  explicit another slot; claim index throws; claim loser returns
  existing; multi-generation credit generations/creators; private-parent
  deep scan (name/owner/id/brief/size absent); direct private
  tree/settings `not_found`; owner sees own + private descendant;
  revoke-allow keeps copy/credit/lineage, stops new; cycle
  self/descendant/corrupt termination; changes/checks/not-checked/
  empty; descendant depth truncation omitted count; shared-list
  privacy; overnight winner structured lineage/tree/reopen one row;
  pre-F2 winner derive-on-read; domain actions/auth/ask-first/
  cross-share refusal; ancestor edge source/changes shown once on the
  right node (walk-polish pin).
- Touched overnight suite rerun: **37/37** (no F1 regression).
- Frontend: FamilyTreePanel **6/6**, OvernightPanel **12/12**,
  combined **18/18** — private default/share-then-allow separate
  presses, private placeholder + credit line, overnight derivation/
  changes/checks, shared-list copy double-click once/open/view-only
  no button, existing copy open/another, quiet shared list.
- Server lint changed files clean; frontend lint changed files clean;
  scoped frontend `tsc` (FamilyTreePanel + BuildReportCard, app config)
  exit 0. **Full-app typecheck still owed** where memory allows/CI
  (VM OOM in F1 attempts) — do not claim full tsc green.

## Live walk (exact-final code, isolated TEST DB)

Dev servers on this VM (backend `DATA_DIR=~/workspace/wild-sweep/f2/
devdata`, intensity idle; frontend Next dev), three TEST accounts
`f2walk3a/b/c`, deterministic steel I-beam builds. Walk scripts/logs in
`~/workspace/wild-sweep/f2/` (`walk.mjs`, `walk-run3.log`,
`walk-phone.mjs`, `walk-phone-log.json`, `walk-screenshots.mjs`).

- Desktop 1440 main walk: **28/28 assertions passed** — A private +
  honest empty → share + allow via UI → server state exact; B sees A in
  shared list, double-click copy makes exactly one, press-again returns
  same copy; B edits flange thickness 8→12mm (real edit, checks pass),
  shares version, tree shows what changed; C sees both shared designs,
  copies B's version, credit chain 2 generations both ok, third-gen
  tree ancestors + credit line; A revoke-allow ⇒ new copy refused
  `versions_not_allowed`, existing copy + credit remain; A private ⇒
  B tree placeholder “a private design”, owner absent from panel,
  API deep scan (no owner username, no parent build id), private
  ancestor counted, direct private tree read `not_found`.
- Fresh-load phone 390×844 continuation (same TEST builds, B's copy
  after A private, real `phone-sheet-handle` opened): **6/6 passed** —
  login, panel reachable, private placeholder, private ancestor
  counted, no parent-owner leak, overflow 390/390. Console errors: 5×
  401 resource loads (auth-refresh/age-status pattern seen across the
  app in these walks) — recorded, not hidden.
- Walk history, honestly: run 1 and run 2 each stopped at C's first
  build page (panel not visible / auth-refresh redirect) after 14
  assertions; run 3 completed desktop but its phone leg used the wrong
  drawer handle selector and timed out, so phone was completed as the
  labelled continuation above and the main script's handle was fixed.
  One C-copy page load needed a relogin retry in run 3. The isolated
  TEST DB was reused across attempts, so shared lists in screenshots
  also show earlier TEST accounts' shared designs (`f2walk2b` etc.) —
  real records, labelled TEST by account name, not sample data.
- Walk-caught product defect fixed + pinned + re-walked exact-final:
  ancestor node wore the child's derivation label and duplicated the
  edge changes; now source/changes describe how that ancestor was
  derived from its own parent, and the root edge shows once under
  came-from (`70bc7c20fa`).
- Screenshots (PNG + WebP q82) in `f2/screenshots/`: owner-private,
  owner-shared-allowed, shared-list, copier-tree, copier-edited-tree,
  third-generation-tree, private-parent-tree, phone-390-copier-tree.
  Private/third-gen/phone shots were retaken scrolled to the tree
  nodes (A temporarily reshared view-only for the full credit line,
  then restored private; both states verified in the script log).

## Named gaps / audit points (not hidden)

- Shared means any signed-in person; no per-person share invite, no
  global shared-designs surface — discovery lives inside the panel on
  a build page, so a person needs a build open to find shared designs.
  Audit may judge either or both too thin for generational.
- Copy inherits brief/answers/report into the copier's own record.
  Tree/shared list never show them, but the copier can read the brief
  they copied from in their own build. Audit: strip/genericise, or is
  inheriting the working brief correct for “make my own version”?
- Generic “My version” name is privacy-strong, identity-weak in
  My Work. Renaming by the copier is the existing build flow; no
  family-specific rename was added.
- Credit gate semantics: shared ancestor ⇒ `"public"` to the gate even
  if allow-versions is off (viewing consent); private ancestor credit
  may fail at the gate while the tree still counts it privately.
  Failed credit attempts return in the copy action result but the
  panel shows only success + tree. Audit: surface partial credit?
- Private descendant placeholder reveals existence/relation/depth to
  viewers of its parent. Prompt's private-parent rule is met exactly;
  descendant-existence semantics are the open judgement.
- Copy check label inherits the parent's stored report (same record
  the parent shows); editing the copy re-runs solvers and updates it.
- Kay chat not walked (brains offline); ask-first/action level only.
- Full-app frontend typecheck owed CI/memory (scoped clean above).

## Claude seams

Royalty/licence meaning of a credit record (amounts, terms, payout —
money stays off until Ramaj's gate), final security review of sharing
semantics + credit-gate consent basis, final look/discovery surface
(global shared designs, per-person invites if wanted), partial-credit
surfacing, brief/answers inheritance decision. Nothing here needs a
second lineage system: extend `family-tree.js` + migration 556 tables.

## Pass 2 — closing F2-AUDIT-1 (2026-12-25)

Head `a90f495e43` on the same base stack (sweep base `730ee5e76d`,
F2 base `2d97d0d52e`, first-pass head `70bc7c20fa`). No rebase mid-pass
(Ramaj update 16:33 ET: #3437 merge expected ~18:00 ET; rebase onto
post-merge main at the feature boundary, rerun pins). Commits:
`f2de9a958c` backend, `d94b38d34e` screens, `7849f9a6bd` walk fix
(sanitized report opens), `a90f495e43` run-id pin. Pass-2 diff
`70bc7c20fa..a90f495e43`: 6 files, +1,842/−387. Cumulative F2
`2d97d0d52e..a90f495e43`: 9 files, +3,045/−1. Cumulative stack
`730ee5e76d..a90f495e43`: 17 files, +6,127/−7.
Patches: `f2.patch` 166,629 B sha256
`71b0bcf1bad7265ab8db149d07e955c58daeaf1c62ac19264a09d82610d286b8`;
`f2-pass2.patch` 146,596 B sha256
`187aaa7c150e772eb87a16829551ec92ed97f81eb58bab5bfcc3e45f18938ce0`;
both reverse-apply checked at head. Royalty cascade file untouched
(diff 0). Money off; no amounts/rates/licence terms anywhere.

Fail-before: the 12 new server pins were written first and run against
first-pass code — 12/12 failed, including reproduced cross-process
`SQLITE_BUSY`. The walk-found report-shape pin also failed before its fix.

### Defects closed, by audit number

1. **Copy allowlist.** Retained, and why: node geometry/position/
   material + known solver props (the design itself), edges between
   retained nodes, top-level loadCases/requirements solver demands,
   material numeric properties (keys remapped `material-N`, label
   generic, source dropped), report verdict + checked pass/fail counts
   (the check label the shared surface showed). Dropped/genericised:
   brief (generic sentence), answers `[]`, plan summary/questions/
   assumptions/sources, report headline/check text (generic headline,
   `check N`, one honest gap naming what was not copied), design name
   generic + fresh `design_<hex>` id, node names = structural id,
   unknown fields at every level. Parts/parameters in the copy report
   derive from the sanitized design so the copy opens as a real,
   editable build (walk-found: count-only report lacked
   gaps/parts/parameters and the workshop would not open the copy).
   Pin: 7 planted secrets absent from child + grandchild rows, loads
   and tree API after original-private + child-reshared; geometry
   retained; original byte-identical.
2. **Credit consent truthful.** `registerCitation` gate read in-tree:
   public/published visibility is an implied licence. Pass 2 passes
   `"public"` only for shared + allow-versions ancestors (basis
   `allow_versions`); view-only/private go as `"private"` so the
   owner's `allow_citation` decides (basis `allow_citation`). No
   fabricated royalty row for view-only. Partial credit surfaced in
   copy result + panel who/why list, navigation waits for the person;
   message never claims the line stays attached. Deep chain: parent +
   55 ancestors = 56 credits, no cap. Credit failures sanitized
   (`citation_error`, plain reason, no raw exception).
3. **Cross-process busy.** Claim-copy is one `immediate()` transaction
   (house pattern) with `busy_timeout=5000`, permission/slot/copy/
   lineage/credit inside; bounded retry, residual named
   `busy_try_again`, never a raw throw. Pin: different users ×4 +
   another ×4 across processes, exact copies/lineage/credit;
   same-user one-copy preserved.
4. **Truncation true.** Depth-10 chain omitted 4; branching 261 shown
   120 omitted 141; API splits `omittedByDepth`/`omittedByNodeCap`,
   panel wording distinguishes the caps; ancestor cap 50 with exact
   `ancestorsOmitted` (null on corrupt cycle).
5. **Changes honesty.** Detects name, parts added/removed, sizes,
   material, loads, safety factor, condition scalars, kind, position,
   frame structure/loads, other props, requirements, material
   definitions. Identical wording names the compared fields; "exact
   copy" deleted. Full change list returned with `changesTotal`;
   panel shows 20 with "+N more — showing 20 of T" expand (30 pinned).
6. **Private descendants.** Placeholder exact keys
   `{private,label,relation,depth,key}` (positional key, no
   parentBuildId). Traversal stops at a private node: its subtree —
   including a shared grandchild — is collapsed to the one placeholder
   for non-owners, so branching/depth behind it is not revealed; the
   owner still sees their own. Deleted child is its own state
   (`deleted:true`, "a version that is no longer there"), never
   private. Ancestor placeholder preserved; deleted ancestor distinct,
   traversal continues past it via the lineage row.
7. **Deleted copy.** Settings/shared-list/tree validate live existence;
   `myCopyBuildId` live-only + `myCopyDeleted`. Press-again after
   deletion makes a fresh copy (next slot, named in the message) when
   permission allows; deleted + revoked shows the distinct note, no
   dead ok id anywhere.
8. **Panel.** Shared-list failure is an error state with retry, never
   false-empty; stale list preserved and labelled. Placeholder keys
   unique/stable/non-leaking. Shared tree renders through the same
   TreeView (credit line, private/deleted counts, came-from changes,
   truncation parity). Heading "Shared designs" with viewing-only
   rows labelled. Open-my-version visible after revoke (root section
   unit-pinned; shared-list row walked — a shared build does not open
   in another person's workshop, owner-scoped load, so the row is the
   reachable path). Shared list paginates: total/truncated/nextOffset,
   "Showing X of Y", Show more. Phone shot frames the placeholders.
9. **Robustness.** Cycle guard walks the full chain (60+ refused).
   Corrupt sharing row (owner mismatch) fails closed everywhere.
   Strict booleans: `"false"` refused `bad_boolean`, never turns
   anything on (share/allow/another). Migration 556 is shape-repairing
   (ensure tables/columns/indexes; partial lineage table repaired,
   `hasFamilyTables` column-level truth) — note it edits the unlanded
   sweep-local 556 inside the same feature stack, never a landed
   migration. Lib-level guest refusal (null/anon) defence in depth.
   Email-shaped legacy username displays as "a Concord maker".
   Overnight run ids owner-only in tree API (pinned both sides).

### Tests (exact, at head `a90f495e43`)

- Server family-tree **27/27** (15 first-pass + 12 pass-2 pins).
- Server overnight regression **37/37**.
- Frontend FamilyTreePanel 13/13 + OvernightPanel 12/12 = **25/25**.
- ESLint changed server + frontend files clean.
- Scoped isolated tsc on FamilyTreePanel clean (config
  `f2/tsconfig.scoped.json`); project-config tsc OOMs on this VM —
  **full-app typecheck still owed CI/memory**, not claimed.

### Live walk (exact-final, isolated TEST DB `f2-pass2/devdata`)

Three TEST accounts `f2p2a/b/c`, deterministic steel I-beam, secret
planted in A's brief. Desktop 1440: **29/29 assertions** — share/allow
copy-scope wording, shared heading + count, B copy auto-opens on
complete credit, child row/brief/answers/design-id sanitized with
geometry retained, A private + B reshared, C partial credit 1 of 2
shown who/why before navigation (no auto-open, no "stays attached"),
open-after-credit, grandchild row secret-free (no laundering),
private ancestor placeholder + credit line, deleted ancestor
distinct, deleted-copy + view-only note with no dead open button,
fresh-copy press after re-allow (live, sanitized), private-subtree
collapse (shared grandchild hidden from C), depth-truncation wording
+ API counts split by cap (`omittedByDepth=2, omittedByNodeCap=0` on
the seeded chain). Fresh-load 390 continuation on the same TEST DB
(desktop run's phone leg timed out on panel load under walk load;
labelled continuation, same pattern as first pass): **3/3** — panel
attached via phone sheet, private placeholders + depth truncation in
shared tree, grandchild name absent, overflow 390/390, 5× 401 console
resource errors (auth refresh, as first pass).
Screenshots PNG+WebP in `f2/screenshots-pass2/` (7 desktop + phone +
1 phone debug attempt). Walk scripts `f2/walk-pass2.mjs`,
`f2/walk-pass2-phone.mjs`; logs `f2/walk-pass2.out`,
`f2/walk-pass2-phone.out`, `f2/walk-pass2-phone-log.json`.
Walk honesty notes: several page-load retries under VM load (panel
attach >120s, relogin recovered); open-after-credit settled at t=20s
in the final run after two earlier runs timed out at that step;
deletion and truncation/private-subtree lineage were seeded in the
isolated TEST DB (labelled in script), user-visible steps went
through the real UI/actions. Servers stopped, ports free, worktree
clean, `next-env.d.ts` restored.

### Remaining gaps / Claude seams (pass 2)

- Shared = any signed-in person; discovery still panel-only inside a
  build page; no per-person invites, no global surface. A shared
  build does not open read-only in another person's workshop
  (owner-scoped load) — shared list + shared tree are the surface.
- Generic "My version" identity in My Work; copier rename is the
  existing build flow.
- Kay chat unwalked (brains offline); ask-first/action level only.
- Full-app tsc owed CI/memory.
- Claude seams unchanged in kind: royalty/licence meaning of a credit
  record (amounts/terms/payout, money off until Ramaj's gate), final
  security review of sharing semantics, final look/discovery surface.
  Brief/answers inheritance and credit-gate consent are no longer
  seams — closed above. Extend `family-tree.js` + 556 tables; no
  second lineage system.

Ready for independent re-audit. Not generational, merged, deployed, or
proven live. F3 waits on the re-audit verdict.

## Pass 3 — closing F2-AUDIT-2 defects 1–4 (2026-12-25)

Head `a67c57eadf` on the same base stack (sweep base `730ee5e76d`,
F2 base `2d97d0d52e`, pass-2 head `a90f495e43`). No rebase mid-pass
(parent rebases onto post-#3437 main at the feature boundary + pin
rerun). Commits: `8f5e0c59b9` backend, `c3541e6f99` screens,
`a67c57eadf` walk fix (library material refs). Pass-3 diff
`a90f495e43..a67c57eadf`: 6 files, +761/−60. Cumulative F2
`2d97d0d52e..a67c57eadf`: 9 files, +3,746/−1. Cumulative stack
`730ee5e76d..a67c57eadf`: 17 files, +6,828/−7.
Patches: `f2.patch` 206,772 B sha256
`4f5a16a7e0ee381ca0f0c87f19677a6e5915045fc678f12ad40c3afdba560fe1`;
`f2-pass3.patch` 65,022 B sha256
`3462e40eff77de105885933eb006732e15eb809d17aa797df6565ce672c23383`;
both reverse-apply checked at head. Royalty cascade untouched.
Money off; no amounts/rates/licence terms anywhere.

Fail-before: 4 new server pins written first, run against pass-2 code —
failed at import (no `sharedDesignView` export), log
`f2/pass3-fail-before.log`. Frontend shared-view pin added with screens.

### Defects closed, by audit-2 number

1. **Shared-for-viewing is viewable.** New `family-shared-view` action
   (`sharedDesignView` in family-tree.js, read-only, no ask-first —
   reading a shared design publishes/contacts nothing) serves the
   sanitized design from the SAME allowlist a copy carries: parts with
   geometry/position, material properties, frame + top-level loads,
   limits, check counts. View-only included; private/corrupt-sharing =
   `not_found`; guest = `auth_required`; viewing never grants copy
   (view-only copy press still `versions_not_allowed`). Panel: "View the
   design" on every shared row + root non-mine section, read-only
   summary rendered before any copy press, discovery seam named on
   screen ("shared designs appear here inside a design page for now —
   there is no global shared-designs surface yet"). Pin: view parts/
   materials/loads/requirements deep-equal the copy payload; no
   brief/answers/headline/check/solver text in view. Walk-found:
   library material references (steel-a36, no ir.materials entry) were
   dropped dangling, so the beam view had no material — they now
   resolve via `getMaterial` to a sanitized property entry under a
   generic key (density/modulus/poisson/yield/ultimate, no label/
   source/cost); unknown refs still drop.
2. **Fresh-copy changes read as a copy.** Manual-copy edges diff the
   child against the sanitized copy baseline (aligned to the child's
   identifiers by position for legacy/hand-edited records), so
   genericised name/material labels, dropped private fields (names
   never disclosed: ownerNote/solutes/chemistry absent), and allowlist
   load/limit shaping are not reported as copier edits. Copy step line:
   "copied as their own version — brief, answers and report details
   were not carried, and part names, identifiers and material labels
   were genericised" + "no recorded changes since the copy …" when
   untouched. Real edits (height, safety factor, name, load, material,
   conditions, added part) still diff and show; material definitions
   compare sanitized on both sides. Pass-2 30-change pin now 31
   (30 edits + copy note), updated with reason.
3. **Migration 556 dup-claim repair.** `repairDuplicates` runs before
   index creation: duplicate sharing rows keep latest state, duplicate
   child rows keep earliest lineage, duplicate manual-claim slots
   reassign to next free slot (rows preserved), duplicate
   overnight-winner claims keep earliest run/version and clear the
   later row's. `hasFamilyTables` now verifies columns AND both unique
   claim indexes (`pragma_index_list`), fail-closed. Matrix pin:
   dup-manual / dup-winner / dup-child+sharing / columns-no-indexes,
   idempotent re-up. 556 remains unlanded in-stack only.
4. **Enum-token vocabulary.** Known solver-key strings survive only in
   their real vocabulary: shape/kind/salt (mirrors SALT_NAMES)/dim/
   axis/fix/fayingSurface/holeType/fatigueCategory/support/edge-type
   sets; `component` validated against the real component library
   (`getComponent`); report `solver` genericised to "solver"; material
   references remap-or-drop (library refs resolve, above); structural
   identifiers genericise consistently — parts `part-N`, joints
   `joint-N`, members `member-N`, cases `case-N`, requirements
   `requirement-N`, references remapped so frame/loads still resolve.
   Share copy states identifiers genericise. Pin: 14 planted tokens
   (node/kind/material/shape/component/salt/axis/role/solute/edge/
   case/requirement/dim/solver) absent child + grandchild rows/loads/
   view; legitimate box/KNO3/library-component/axis-z/steel properties
   retained.

### Tests (exact, at head `a67c57eadf`)

- Server family-tree **31/31** (27 + 4 pass-3 pins), overnight
  regression **37/37** — combined **68/68**.
- Frontend FamilyTreePanel 14/14 + OvernightPanel 12/12 = **26/26**.
- ESLint changed server + frontend files clean.
- Scoped isolated tsc on FamilyTreePanel clean; **full-app typecheck
  still owed CI/memory**, not claimed.

### Live walk (exact-final, isolated TEST DB `f2-pass3b/devdata`)

Accounts `f2p3a/b`, steel I-beam with secret in A's brief. Desktop
1440 main run: **16 assertions passed** before a runtime restart
interrupted the copy-page load — A share view-only via UI with honest
viewing wording, B shared list viewing-only + discovery seam, B
view-only shared view renders parts/geometry/material/loads/checks
with no secret and no copy button, view API canCopy false, copy press
refused `versions_not_allowed`, A allow-versions, B copy via UI,
lineage recorded, **view parts/materials deep-equal copy payload**,
copy row secret-free, fresh-copy changes copy-note with no artifacts.
Continuation (same DB/accounts, labelled): copier tree copy-step note
on screen with no artifacts, A unshare, private shared view
`not_found`. Fresh-load 390 phone-only continuation: **6/6** — panel
attached (attempt 2; attempt 1 attach timeout under VM load, as
pass 2), copy-step note on phone, overflow 390/390, unshare +
private `not_found` re-verified. Honesty notes: backend crashed twice
mid-walk on log-write errors (disk 94% full) and was restarted on the
same TEST DB; one continuation screenshot was overwritten by a
skip-desktop rerun and retaken real in the final run; console errors
recorded in walk logs (19 in phone run, auth-refresh pattern).
Screenshots PNG+WebP in `f2/screenshots-pass3/` (4). Scripts
`f2/walk-pass3.mjs`, `f2/walk-pass3-phone.mjs`,
`f2/walk-pass3-phoneonly.mjs`; logs `f2/walk-pass3.out`,
`f2/walk-pass3-phone6.out`, `f2/walk-pass3-phoneonly3.out`.
Servers stopped, ports free, worktree clean, `next-env.d.ts` restored.

### Remaining gaps / Claude seams (pass 3)

- Shared = any signed-in person; discovery panel-only inside a design
  page, now named on screen; no per-person invites/global surface.
- Generic "My version" identity; Kay chat unwalked (brains offline);
  full-app tsc owed CI/memory.
- Claude seams unchanged: royalty/licence meaning (money off), final
  security review of sharing semantics, final look/discovery/invites,
  rename flow. Defects 1–4 are closed in-feature, no longer seams.

Ready for defects-only independent re-audit. Not generational, merged,
deployed, or proven live. F3 waits on the verdict; generational
verdict triggers parent rebase onto post-#3437 main + pin rerun.

## Pass 4 — closing F2-AUDIT-3 defects 1–2 (2026-12-25)

Head `03e530eaed` on the same base stack (sweep base `730ee5e76d`,
F2 base `2d97d0d52e`, pass-3 head `a67c57eadf`). No rebase mid-pass
(parent rebases onto post-#3437 main at the feature boundary + pin
rerun). Commits: `7199341e97` backend, `03e530eaed` screens.
Pass-4 diff `a67c57eadf..03e530eaed`: 4 files, +387/−20. Cumulative
F2 `2d97d0d52e..03e530eaed`: 9 files, +4,113/−1. Cumulative stack
`730ee5e76d..03e530eaed`: 17 files, +7,195/−7.
Patches: `f2.patch` 231,529 B sha256
`cf40d90db4bdfde0720efa9c5eda5980608bcd13023d3dfdacac821521f11ee7`;
`f2-pass4.patch` 33,084 B sha256
`e019d079b42ef47a49c4b542feaf787e5ebcab25d88e6a10c93a407979e9f507`;
both reverse-apply checked at head. Royalty cascade untouched
(diff 0). Money off; no amounts/rates/licence terms anywhere.

Fail-before: 3 new server pins written first, run against pass-3
code — 31 pass / 3 fail (`f2/pass4-fail-before.log`): joint solver
inputs dropped, completeness exports absent, rename invisible.

### Defects closed, by audit-3 number

1. **Allowlist completeness.** `SOLVER_PROP_KEYS` sweeps every
   solver-read (`ctx.get "props.…"`) and catalogue-example props key
   into the copy/view allowlist (378 keys added): fatigue trio,
   corrosion declaration (environment/designLifeYears/
   allowableSectionLoss), kFactor, tributaryWidth, grossArea and the
   rest now carry. Values still pass `cleanString` — numbers,
   booleans and quantities carry; strings only in a real vocabulary
   (new: environment, supportKind, fuelType, speedRating, axle,
   jointType, classId, basis, schema, state, foot, rail, face,
   metric, unit). Node-id reference props (safety function/train/
   trains/components/requires/anyOf/dcBus, stability contacts,
   vehicle drag/frontal-area sources, stanceLegBodies) genericise
   through the copy's part map and still resolve; unmapped drops.
   Keys intentionally not carried are named in
   `FAMILY_COPY_DROPPED_PROP_KEYS` with the reason (49 keys:
   provenance source/basis prose, free-text name/title/method,
   drawing metadata, engineRun payload, compiler packaging layout,
   unitCost — money off — link-tree parent/robotTree seams, …).
   Completeness pin derives the key list from the solver +
   catalogue sources at test time and asserts every key is carried
   or named dropped, so the next domain cannot thin silently.
   Catalogue joint pin: view parts deep-equal copy parts, fatigue +
   corrosion inputs retained on joint/plate/bolt, actuator fatigue
   + kFactor/tributaryWidth/grossArea retained, safety graph
   references remapped and resolving, planted tokens in newly
   carried keys (environment/supportKind/speedRating/fuelType/
   sources/basis/cost) absent child + grandchild + view, and the
   copy re-runs `joint.fatigue` to the same PASS and allowable as
   the original. Walk-found adjacent: sanitized material entries
   were not valid solver IR (no source, `ultimateTensile` key) —
   now honest carried-source wording and `ultimate`, so a copy
   opens in the solver. Shared-view screen now renders each part's
   solver inputs (frameModel excluded) before the copy press.
   Named seam: corrosion/galvanic solvers key material family off
   the library material id, which genericisation drops by design
   (pass-3 pin) — a copy re-runs those NOT_COMPUTED naming the
   material, never a fake pass.
2. **Rename shows as a change.** Manual-copy baseline name is the
   generic copy name the press carried ("My version" / slot form),
   so a fresh copy shows no name artifact and a later rename diffs
   as `name: My version → Renamed by copier`. Legacy/hand-edited
   copies that kept the parent's design name align instead of
   inventing a rename. Pin covers fresh, renamed, and slot copies;
   pass-2 changes pin still green.

### Tests (exact, at head `03e530eaed`)

- Server family-tree **34/34** (31 + 3 pass-4 pins), overnight
  regression **37/37** — combined **71/71**.
- Frontend FamilyTreePanel 14/14 + OvernightPanel 12/12 = **26/26**.
- ESLint changed server + frontend files clean.
- Scoped isolated tsc on FamilyTreePanel clean; **full-app
  typecheck still owed CI/memory**, not claimed.

### Live walk (exact-final, isolated TEST DB)

Accounts `f2p4c/d`; catalogue joint seeded in the isolated TEST DB
(labelled), B's beam seeded through the real build API. Desktop
1440: **13 assertions passed** — share+allow, shared joint listed,
shared view shows environment/fatigueCategory/designLifeYears
inputs secret-free, copy via UI press carries fatigue+corrosion
inputs (DB-verified), fresh copy reads as a copy with no name
artifact, rename (labelled TEST DB edit — no rename UI yet, seam)
shows `name: My version → Renamed by copier` in the real panel.
Fresh-load 390 phone continuation (phone leg timed out in the
combined run under VM load; labelled continuation, same DB):
**3/3** — panel attached attempt 2 (sheet-handle pattern), rename
change visible, overflow 390/390, 5 console errors (401
auth-refresh pattern). Honesty notes: backend crashed twice on
disk-quota log/state writes (disk 94–95% full) and was restarted;
final runs used a /tmp copy of the TEST DB; first walk attempts
(auth 500 on crashed backend, B shelf panel attach timeout) are in
`f2/walk-pass4.out` / `walk-pass4b.out`, not hidden. Screenshots
PNG+WebP in `f2/screenshots-pass4/` (4). Scripts
`f2/walk-pass4.mjs`, `f2/walk-pass4-phone.mjs`; logs
`f2/walk-pass4d.out`, `f2/walk-pass4-phone2.out`.
Servers stopped, ports free, worktree clean, `next-env.d.ts`
restored.

### Remaining gaps / Claude seams (pass 4)

- Shared = any signed-in person; discovery panel-only inside a
  design page, named on screen; no per-person invites/global
  surface.
- Generic "My version" identity; no rename UI yet; Kay chat
  unwalked (brains offline); full-app tsc owed CI/memory.
- Corrosion/galvanic material-family seam above; link-tree
  parent/robotTree/actuatorSpecs genericisation seams named in
  `FAMILY_COPY_DROPPED_PROP_KEYS`.
- Claude seams unchanged: royalty/licence meaning (money off),
  final security review of sharing semantics, final
  look/discovery/invites, rename flow. Defects 1–2 are closed
  in-feature, no longer seams.

Ready for defects-only independent re-audit. Not generational,
merged, deployed, or proven live. F3 waits on the verdict;
generational verdict triggers parent rebase onto post-#3437 main
+ pin rerun.

### Pass 5 (F2-AUDIT-4 defects 1–3) — head `eca6382d2d`

One backend commit from `03e530eaed`, 2 files +514/−16
(`server/lib/conkay/build/family-tree.js`,
`server/tests/conkay-family-tree.test.js`). Cumulative F2 9 files
+4,611/−1; stack 17 files +7,693/−7. Royalty cascade untouched,
no amounts. Fail-before: extended completeness pin + 3 new pins on
pass-4 code, 33 pass / 4 fail (`f2/pass5-fail-before.log`), 63
declared keys unaccounted.

Closed: (1) completeness derivation covers declared-input sources
— solver `"props.…"` reads, validator-schema kind-qualified keys
(RULES + schema JSON), catalogue-domains and catalogue.js example
props recursive, direct `.props.X` reads; all 63 keys carried or
named dropped (validator joint inputs spacing/
holeCountLoadDirection/boltPretension/plateGrossWidth/
boltCoordinates/loadVector, grade IR vocabulary, qty, flangeYield,
purchased, shear/tension/axial/moment load-case carry, pipeNetwork
sub-ids genericised remapped, chemistry vocabularies element-formula
validated, tipping/conduction/boltScreen; named dropped
designChoice/output/smiles/needs). Pins: validator joint view ==
copy, copy re-runs bolt checks to original statuses, bolt-shear
capacity identical honest WARN generic-material seam, purchased
stays buy, planted tokens absent child+grandchild+view.
(2) presence/structured keys carry sanitized — notFitted generic
reason (mass/CG exclusion), applicability ok+mismatches
vocabulary-checked, massExcludes/massCoveredElsewhere
count-preserving generic, drawing presence; copy `mass.budget`
knownMass identical 15 kg, warning preserved, tokens absent.
(3) 80-key cap fixed filter-first, 1000 bound; 92+ key Joint
retains designLifeYears/fatigueCategory/environment past old cap.

Tests at head: server family 38/38 + overnight 37/37 = 75/75,
frontend 26/26, eslint + scoped tsc clean, full tsc owed CI.

Walk exact-final isolated TEST DB (resume after disk cleanup
2026-12-25: 22 non-wild-sweep `.next` caches deleted, used
187G→173G, writes restored; quota-blocked first attempts in
`f2/walk-pass5.out`/`walk-pass5b.out`): desktop 1440 **17
assertions passed** — share+allow, shared joint listed, shared
view kind slip-critical/spacing 0.06/grade astm-a490 secret-free,
copy via UI carries validator inputs + bolt grade/qty + purchased
stays bought + load shear 5 kN secret-free (DB-verified), fresh
copy reads as copy no name artifact, rename (labelled TEST DB
edit, no rename UI seam) shows in panel. Phone leg in combined
run timed out panel attach ×3 (sheet pattern); labelled fresh-390
continuation same DB (`f2/walk-pass5-phone.mjs`) **3/3** panel
attached, rename visible, overflow 390/390, 5 console errors
(401 auth-refresh). Screenshots PNG+WebP `f2/screenshots-pass5/`
(4). Logs `f2/walk-pass5-resume.out`, `f2/walk-pass5-phone.out`.
Servers stopped, ports free, worktree clean, `next-env.d.ts`
restored. Pass-5 record originals in /tmp were swept before
append; this section reconstructed from builder handoff + resume
walk, patches regenerated byte-identical sha to builder report.

Patches `f2.patch` 260,229 B sha256 `5136710d…619e45` +
`f2-pass5.patch` 38,381 B sha256 `ff700401…6bd99`,
reverse-apply checked.

Seams unchanged: corrosion material-family + bolt-shear WARN
generic-material truthful never fake PASS, panel-only discovery
named on screen, generic "My version"/no rename UI, Kay unwalked
brains offline, full tsc CI. Claude: royalty/licence meaning,
final security review, look/discovery/invites, rename flow.

Ready for defects-only independent re-audit. Not generational,
merged, deployed, or proven live. F3 waits on verdict;
generational verdict triggers parent rebase onto post-#3437 main
+ pin rerun. Money off, local held.

### Pass 6 (F2-AUDIT-5 defects 1–2) — head `2080f91797`

One backend commit from `eca6382d2d`, 2 files +415/−15
(`server/lib/conkay/build/family-tree.js`,
`server/tests/conkay-family-tree.test.js`). Cumulative F2 9 files
+5,011/−1; stack 17 files +8,093/−7. Royalty cascade untouched,
no amounts. Fail-before: 3 new pins on pass-5 code, 38 pass / 3 fail
(`f2/pass6-fail-before.log`).

Closed: (1) geometry allowlist swept like props — derivation pin over
catalogue example geometry/section keys, shapes.js profile contract,
cad-body LENGTHS/NUMBERS/skinOffset (single-sourced from
`cad/body-params.js`), design-ir shape params, `geometry.X` reads and
validator-schema geometry keys; every key carried sanitized or named
dropped in `FAMILY_COPY_DROPPED_GEOMETRY_KEYS` (compiled
derived/capacity/inner/circles regenerated; assembly/frame-panel/doc
reads named not node geometry). Extrude profile/holes (polygon +
circle), revolve profile/outline/angle, loft sections
at/shape/naca/twist/offset, shell area, all 42 cad-body keys retained
view == copy; token coordinate invalidates its point list, section
shape/naca vocabulary-checked, planted geometry tokens absent
child+grandchild+view. Copy opens and re-runs original verdicts per
solver/run, except cost.part PASS→NOT_COMPUTED (generic material has
no price per kg; money off, named seam). (2) quantity strings:
middle-dot/superscript units carry (`3 N·m` loadCase moment,
`0.003 kN·m` props, `10 W/m²K`, `5 kg·m/s`) and bolt-group re-runs
original status; unit validated through `units/universal.js`
parseAmount, so unknown-unit token `3 SECRETunit` now drops
(re-decided from audit-3 trivial) in props, loadCases and geometry.

Tests at head: server family 41/41 + overnight 37/37 = 78/78,
frontend 26/26, eslint + scoped tsc clean, full tsc owed CI.

Walk exact-final isolated TEST DB (`/tmp/f2-pass6-devdata`, accounts
f2p6a/b): desktop 1440 **16 assertions passed** — share+allow, shared
geometry listed, shared view shows extrude profile / loft naca 2412 /
cad-body skinOffset+tailExtension secret-free, copy via UI carries
profile+holes, loft sections, all 42 cad-body keys (DB-verified),
fresh copy no name artifact, rename (labelled TEST DB edit) shows.
Phone leg in combined run timed out panel attach ×3 (sheet pattern,
in `f2/walk-pass6.out`); labelled fresh-390 continuation same DB
(`f2/walk-pass6-phone.mjs`) **3/3** panel attached, rename visible,
overflow 390/390, 5 console errors (401 auth-refresh). Screenshots
PNG+WebP `f2/screenshots-pass6/` (8). Servers stopped, ports free,
worktree clean, `next-env.d.ts` restored.

Patches `f2.patch` 283,808 B sha256 `f29adad4…0c3ce` +
`f2-pass6.patch` 27,379 B sha256 `fa83fc44…f1c`, reverse-apply
checked.

Seams unchanged: corrosion material-family + bolt-shear WARN +
cost.part generic-material truthful never fake PASS, panel-only
discovery named on screen, generic "My version"/no rename UI, Kay
unwalked brains offline, full tsc CI. Claude: royalty/licence
meaning, final security review, look/discovery/invites, rename flow.

Ready for defects-only independent re-audit. Not generational,
merged, deployed, or proven live. F3 waits on the verdict;
generational verdict triggers parent rebase onto post-#3437 main
+ pin rerun. Money off, local held.
