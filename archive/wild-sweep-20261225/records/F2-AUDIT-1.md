# F2 independent audit 1 — Family tree of inventions

Verdict: **trust it with a named refinement list — send back for pass 2,
not generational yet, F3 waits.**

Core is real: defaults private/off, owner-only sharing, no copy without
shared+allow, claim-copy idempotency, original untouched, multi-generation
credit records, private ancestor node redacted in the tree API, overnight
winner lineage + pre-F2 derive, ask-first registration for share/copy.
The defects below are mostly privacy surface beyond the tree, consent
basis for credit, cross-process contention, and honesty of counts/copy.
Several were executed with independent probes (scratch only; no code,
branch, DB, or walk data changed).

Basis: F2 base `2d97d0d52e`, head `70bc7c20fa`, 3 commits, 9 files,
+1590/−1. Patch `f2.patch` 88,928 bytes, sha256
`b46167a3e7fa38aed4554dad27dcb49c98059028993f4515d957f8c3af93a1f2`,
reverse-apply checked. Cumulative `730ee5e76d..70bc7c20fa` = 17 files,
+4672/−7, exact. `server/economy/royalty-cascade.js` diff = 0 lines.
Worktree clean after audit probes.

## Reruns exact

- Server family-tree: **15/15**.
- Touched overnight: **37/37**.
- Frontend FamilyTreePanel 6/6 + OvernightPanel 12/12 = **18/18**.
- ESLint changed server files clean; ESLint changed frontend files clean.
- Full-app frontend typecheck not rerun; still owed CI/memory as handoff
  states. Scoped claim not independently reproduced.
- Walk log: 28 `ASSERT PASS`, 0 `ASSERT FAIL` in `walk-run3.log`;
  phone continuation JSON 6/6, overflow 390/390, 5×401 recorded.
  Walk DB reconciles: A root private/off at end, B copy shared/allowed,
  lineage B←A and C←B, royalty C→B gen1 + C→A gen2 + B→A gen1.
  Screenshots viewed: third-generation, private-parent, shared-list,
  phone-390. Design/work is biggest on desktop; panel text/buttons meet
  stated floors in code; phone shot is mid-scroll with cookie/Kay bars
  covering lower panel, root card clipped — evidence thin, not a product
  overflow defect by itself.

## Material defects, executed

### 1. Copy inherits private record fields and propagates them to grandchildren — HIGH privacy

Probe: parent shared+allowed with distinct secrets in `brief`, `answers`,
report headline, plan assumptions, `ir.design.id`, a node name, and an
extra `ir.design.ownerNote`. Copy to u2, parent then made private, child
shared+allowed, u3 copies child.

Result: **all seven secrets present in the child build row and in
`loadBuild` for the copier, and all seven again in the grandchild row**
after the original went private. Tree API for u3 leaked none of them —
the leak is the copied record itself.

Judgement split:

- Geometry/node names are the design being copied; owner shared +
  allowed versions, so design content transfer is the feature.
- `brief`, `answers`, full `report`, plan summary/assumptions/sources,
  extra design-object fields, and the parent's `ir.design.id` are **not**
  shown on the shared surface and are not necessary to make a version.
  Brief/answers are exactly where client names, addresses, budgets and
  constraints live. Sharing a design is not consent to hand over the
  working brief, and re-sharing the child must not launder a now-private
  ancestor's brief to a third person.

Fix: copy payload is an allowlist, not the row. Generic brief (or empty),
no answers, sanitized plan metadata, fresh `ir.design.id`, strip unknown
design/IR fields to schema, and either recompute checks on the copy or
carry only a sanitized checked-count summary with no headline/text.
Pin: secrets in every inherited field absent from child **and**
grandchild rows/loads; design geometry still copies; original
byte-identical.

Related: inherited `status` and full report make the copy's check label
the parent's stored report. Identical geometry makes the count arguably
true, but headline/report text transfer is not needed for that.

### 2. Credit consent basis is fabricated for view-only ancestors; partial credit is hidden behind a success claim — HIGH consent/honesty

Probe: ancestor shared **view-only** (`allowVersions:false`), no
`allow_citation` consent, descendant shared+allowed, third person copies
descendant. Result: generation-2 credit `ok:true`, royalty_lineage row
created for the view-only ancestor.

Cause: `creditAncestors` passes every shared ancestor to
`registerCitation` as `visibility:"public"`, and
`canCiteSpecificDtu` treats public as implied citation licence. Shared
for viewing is not allow-versions, and neither is it the owner's
`allow_citation`. The direct parent consented to versions; ancestors who
turned versions off, or never turned it on, did not consent to a royalty
lineage record. Money is off and no amounts move/show, but this record
is precisely the future royalty/licence substrate Claude inherits —
consent basis must be true when written, not repaired later.

Private-ancestor probe: credit correctly fails
`citation_consent_not_granted`, copy still succeeds — but copy message
still says "the line of credit stays attached to yours", and
`FamilyTreePanel.copy()` ignores `result.credits` entirely. Partial or
failed credit is invisible to the person. That is a false success claim.

Deep-chain probe: 55 distinct-user generations. Last copy returned
**51 credits, max generation 51**, royalty rows 51. Generations 52–55
silently uncredited (`ancestorIds` cap 50 + parent). Tree truncation is
labelled; credit truncation is not. Prompt: "Everybody in the line gets
credit, all the way back."

Fix: consent basis per ancestor from actual state — allow-versions (or
owner `allow_citation`) passes the gate; shared-view-only/private goes
through the private gate. Surface partial credit in panel + message
("credit recorded for X of Y; Z could not be recorded — no amounts
move"), never claim attached when failed. Credit all ancestors or
return/surface an explicit truncated count with a resumable/backfill
path. Pins: view-only ancestor no royalty row without allow_citation;
allow ancestor row; private failure visible in UI result handling;
55-generation credit count/truncation honest.

### 3. Cross-process concurrent copies throw raw `SQLITE_BUSY` — material robustness

Independent multi-process probe, file DB, WAL, `busy_timeout=5000`,
barrier start:

- Same user, 6 processes × 3 rounds: **one build, one lineage, one
  royalty row every round**; losers returned existing. Claim is excellent.
- Different users copying same parent concurrently: **one succeeded, one
  threw `database is locked` / `SQLITE_BUSY`**.
- Explicit `another:true` ×4 concurrent: two succeeded (slots 1,2),
  **two threw `SQLITE_BUSY`**.
- Revoke-vs-copy ×10: copy won 1, refused 9, no throws. Copy-won round
  is legitimate ordering evidence only; no proof revoke committed first.

Cause: deferred transaction read-then-write upgrade
(`SQLITE_BUSY_SNAPSHOT` ignores busy_timeout). Single-process server
copy is synchronous and cannot interleave, but multi-instance deployment
can, and domain action has no busy mapping — raw throw reaches macro
error handling. House pattern exists: `db.transaction(fn).immediate()`
in claims/ai-allowance/overnight.

Fix: immediate transaction for claim-copy (and sharing toggle if it
races it), bounded busy retry or named `busy_try_again` result, never
raw throw. Pins: cross-process different-user and another-concurrent
probes all resolve ok/named-refusal, counts exact.

### 4. Descendant truncation count and panel wording are false — honesty

Probes:

- Chain depth 10: shown 6, `omittedDescendants:1`, true beyond-depth = 4.
  Only the first omitted frontier node is counted; its children are
  never traversed/counted.
- Branching 261 true descendants: shown 120, `omittedDescendants:130`,
  true not-shown = **141**.
- Panel then renders: "{omitted} more versions **deeper than 6
  generations** are not shown" — wrong count, and wrong reason when the
  120-node cap (not depth) truncated at depth 2–3.

Fix: count all omitted (traverse counting without rendering, with its
own safety cap) or label "at least N more not shown" and name both caps
truthfully ("shown up to 6 generations / 120 versions"). Pin chain +
branching counts/wording basis.

### 5. "Exact copy" change wording is false; changes silently cap at 20 — honesty

Probe: child differs only in design name, loads (999 kN), safety factor
(0.1), conditions. Tree changes =
`["no size or part changes recorded yet — an exact copy so far"]`.
`planChanges` covers geometry nodes + listed parameters (material does
appear, executed: `material: pine → steel-…`), but name/loads/safety/
conditions changes are invisible, and the fallback sentence upgrades
"no size/part change found" to "exact copy". In an engineering tree,
load/safety are the changes that matter most.

Probe: 30 parameter changes → `planChanges` returns 20, last is part19,
**no truncation marker**. Tree presents the list as what changed.

Fix: either extend change detection to name/material/loads/safety/
conditions (both-visible rule retained) or narrow wording to exactly
what was compared ("no size or part changes recorded — loads, safety
and name are not compared here") and delete "exact copy". Add
"+N more changes not shown" marker. Pins: load-only, safety-only,
name-only, 30-change truncation.

### 6. Private-node structure leaks beyond the placeholder — privacy, medium

Executed:

- Private **descendant** placeholder keys are
  `[depth,label,parentBuildId,private,relation]` — not the claimed exact
  four. `parentBuildId` is the visible parent's id, so severity is low,
  but the handoff/API claim is false as written.
- Root shared → private child → shared grandchild: a fourth viewer sees
  private placeholder at depth1 **and** the shared grandchild at depth2
  (name/owner/checks/source), parentBuildId null. Branching count,
  depth, and existence of private versions are visible to anyone who can
  see the parent; traversal continues through private nodes.
- Leaf tree: private parent placeholder, then visible grandparent with
  name/owner and credit line generation 2. Ancestor node itself is exact
  four keys and deep-scan clean; surrounding line reveals position and
  the shared design beyond it. Grandparent consented to sharing itself,
  so this half is defensible and arguably required for credit.
- Deleted child build renders as "a private design · version" —
  deleted is mislabelled private (see defect 7).

Judgement: ancestor placeholder + visible shared grandparent = accept,
name semantics in share copy. Descendant structure = must-fix or
explicit owner-facing semantics before generational: a private version's
existence/count/branching is the copier's private activity. Preferred:
collapse private descendant subtree to one placeholder, do not traverse
through it for non-owners, count it only as omitted/private without
structure; owner still sees own. At minimum remove `parentBuildId` from
private placeholders and state existence semantics on the share switch.
Pins: branching private descendants, private intermediate with shared
grandchild, placeholder key exactness API+UI.

### 7. Deleted copy becomes a dead "already copied" success — material correctness

Probe: copy, delete child build row, then:

- `familySettings.myCopyBuildId` still returns the dead id (panel
  "Open my version" → dead open).
- Press again returns `ok:true, alreadyCopied:true, name:null` with the
  dead buildId and "opening that one" message. No way to make a fresh
  copy except explicit another (which works only while parent exists).
- Parent tree shows deleted child as private placeholder.
- Delete parent: press-again and another both `not_found` — correct,
  no leak.

Fix: validate child exists in settings/press-again/shared-list; deleted
copy reads as no copy (fresh copy allowed, slot semantics named) or a
named `copy_deleted` state with a make-fresh press. Tree node for
missing build = "a version that is no longer there" or omitted with
count, never "private". Pins: delete child, delete parent, missing
ancestor/descendant rows.

### 8. Panel honesty/UI defects — must-fix polish

Code-read + screenshot evidence:

- Shared-list load failure is swallowed (`load()` only sets shared on
  success); panel then renders "Nobody has shared a design yet" —
  false empty state on error. Same for stale shared list after failure.
- Private descendant React keys `private-desc-${depth}-${relation}`
  (shared tree: `shared-desc-${depth}`) collide for private siblings —
  reconciliation can drop/mix nodes exactly in branching private trees.
  Server gives no stable placeholder key; add positional key from API
  index or a non-identifying ordinal.
- Shared-tree sub-panel omits credit line, private-ancestor count,
  came-from changes, and truncation notes that the main tree shows.
- Heading "Shared designs you can build on" lists view-only designs
  that cannot be built on; row copy corrects it, heading still wrong.
- Root panel: view-only + existing copy (`canCopy:false`) shows no
  "Open my version" (shared list does). Revoke-allow strands the
  existing copier's entry point on the design page.
- Shared list limit 30, no truncation/pagination/search note: older
  shared designs silently undiscoverable. Discovery only inside a build
  panel (named gap) compounds it.
- Copy success notice ignores credits (defect 2); copy-then-open
  navigation discards notice anyway.
- Phone screenshot root card clipped under cookie/Kay bars; overflow
  390/390 verified, but exact-final phone evidence should show tree
  nodes + switches unobscured after scroll.

### 9. Robustness tails — fix or explicitly accept

- `assertNoCycle` walks ancestors capped at 51: probe 60-chain,
  re-parenting gen0 under gen59 returns `ok:true` (cycle beyond cap
  missed); shallow cycle correctly refused. Internal-only today, but
  recordLineage is the guard every future path trusts. Walk uncapped
  with seen-set (chain is finite) or cap by table count.
- Corrupt sharing row with `owner_id` ≠ build owner is honoured:
  settings `canCopy:true`, copy succeeds. `canSee`/copy never validate
  sharing owner. DB-corruption-only, but consent table should fail
  closed: ignore sharing rows whose owner_id ≠ build owner.
- `setBuildSharing` truthiness coercion: `shared:"false"` (string)
  turns sharing **on**. JSON UI sends booleans; Kay/agent params may
  not. Accept only boolean/null, refuse other types by name. Same for
  `another` in domain (`!!p.another`, `"false"` → another copy).
- Migration 556 on a pre-existing partial `conkay_build_lineage`
  (child_build_id only): `up` throws `no such column: parent_build_id`
  at index creation, after sharing table creation; `hasFamilyTables`
  still returns true. Fresh/upgrade/down/up on clean DB verified by
  suite. Migration runner transactionality determines blast radius;
  either shape-check/repair in up or hasFamilyTables column-check.
- Direct-function guest: `familySettings`/`listSharedBuilds` with
  `userId:null` return shared data; domain auth blocks it and tree/copy
  refuse. Defence in depth: auth check inside lib functions too.
- Owner display is `users.username` verbatim. Registration regex
  excludes `@`, so email-as-username is legacy/test only; handoff claim
  "never email" is not enforced in `ownerName`. Filter email-shaped
  usernames to "a Concord maker" for the claim to be true.
- Credit failure `message` can carry raw exception text in API credits;
  panel ignores it today. Map to named errors before surfacing partial
  credit (defect 2 fix must not render raw DB errors).
- `cameFrom.overnightRunId` / visible node run ids expose run
  identifiers to shared viewers; overnight actions are owner-checked,
  so impact is identifier disclosure only. Consider dropping run id
  from non-owner node views.

## What verified strong

- Defaults private/off; allow-without-share `share_first`; non-owner
  share/settings/tree on private = `not_found`, same shape as missing.
- View-only copy refused by name; own copy refused; press-again after
  revoke returns existing to copier only; explicit another next slot;
  another after revoke refused; original byte-identical in suite.
- Same-user cross-process double-press: one copy/lineage/royalty,
  18/18 processes resolved ok.
- Multi-generation credit generations/creators exact in suite and walk
  DB; duplicate press credits once; explicit another credits its own
  child once; no amounts/rates/licence in API/UI/migration (grep:
  only "never amounts" copy + royalty-cascade import/comments);
  royalty file untouched.
- Private ancestor node exact four keys, deep-scan clean for
  name/owner/id/brief/size in suite; changes null when either side
  private; descendant parentBuildId null when parent private.
- Tree multi-branch/caps terminate; corrupt cycle terminates with
  truncation flag; self/own-ancestor refused within cap.
- Check labels from stored report counts; not-checked honest; edit path
  re-runs solvers and rewrites report (no stale-report path found in
  real edit flow; copy inherits report — defect 1).
- F1 winner structured lineage, reopen one row, pre-F2 derive-on-read
  in suite; overnight suite no regression.
- Ask-first: share+copy registered; bridge classifier maps ask-first
  to HIGH risk (code-read); Kay chat unwalked, brains offline — named.
- Build routes load/list/edit owner-scoped; no other reachable build
  action found that bypasses family privacy for private builds.
  Shared build plan itself is not exposed by family actions; copy is
  the transfer point (defect 1).

## Pass 2 must-fix, prioritized

1. Copy payload allowlist + fresh design id + sanitized/absent
   brief/answers/report/plan metadata; grandchild propagation pin.
2. Credit consent basis truthful per ancestor; partial-credit
   surfacing + message honesty; deep-generation credit completeness
   or explicit truncation.
3. Immediate transaction + busy handling for claim-copy; cross-process
   different-user/another pins.
4. Truncation counts/wording truthful (descendants + changes + shared
   list limit).
5. Change detection completeness or narrowed wording; delete
   "exact copy" unless proven; >20 marker.
6. Private descendant structure semantics + placeholder exact keys;
   deleted-node state distinct from private.
7. Dead myCopy validation + fresh-copy path; panel false-empty,
   duplicate keys, shared-tree completeness, heading, root open-copy
   after revoke.
8. Robustness tails: uncapped cycle walk, sharing-owner fail-closed,
   boolean type refusal, migration shape guard, lib-level auth,
   email-shaped username filter.

## Claude seams, correct as-is

Royalty/licence meaning and amounts (money off), final security review
of sharing semantics, per-person invites/global discovery surface,
generic "My version" identity/rename flow, Kay live walk when brains
return, full-app typecheck in CI. Brief/answers inheritance and
credit-gate consent were listed as audit points — this audit judges
both must-fix now, not Claude seams, because records written today
carry the leak/consent basis forward.

## Acceptance vs prompt

Share + choose versions off-by-default: met. Make my own version, copy
is theirs, original never changes: met. Tree who-from/what-came,
changes, checks: met with defects 4–6 thinning. No copy without
permission: met. Private parent only "a private design": met for the
ancestor node, thinned by surrounding structure + inherited record.
Permission off keeps copies+credit: met. Own ancestor: met within
51-cap. Press twice one copy: met, cross-process same-user proven.
Credit all the way back, never amounts: thinned — consent basis,
partial surfacing, 51-generation cap.
