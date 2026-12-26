# F2 log — Family tree of inventions (first pass, 2026-12-25)

Base `2d97d0d52e` (F1 generational) → head `70bc7c20fa`, 3 commits,
9 files, local held on `local/wild-sweep-held-20261225`. Detail and
audit points in `F2-HANDOFF.md`; this is the short record.

## Built

- Migration 556 (free after 555): `conkay_build_sharing` +
  `conkay_build_lineage` with unique claim indexes. No amounts/rates/
  licence terms stored. Consent table truly needed: `conkay_builds`
  has no sharing columns; `conkay_shares` is a per-user ACL, not
  share + allow-versions consent.
- `family-tree.js`: owner-only share/allow (defaults private/off,
  allow-without-share refused), shared = any signed-in viewer,
  allow-off keeps copies+credit, share-off redacts prospectively.
  Claim-copy transaction (permission rechecked inside, double/concurrent
  = one copy, explicit `another` = next slot, press-after-revoke returns
  existing), generic “My version” name so a later-private parent cannot
  leak through the child, original byte-identical.
- Credit all the way back via untouched `registerCitation`
  (shared ancestor passed as public-consent, private ancestor left to
  the gate; failures recorded, never block copy; credit only, no
  amounts). Builds are not DTUs, so provenance/where_used/lineageTree
  could not carry this; structured lineage table is the source.
- Tree: ancestors/descendants, credit line + private count, caps
  50/6/120 with honest truncation, private node exactly
  “a private design” (API deep-scan pinned), changes via `planChanges`
  only when both sides visible, check labels from stored report
  (“not checked yet” when none), cycle/self/corrupt guards.
- F1 winner structured lineage (`overnight_winner` + run/version),
  pre-F2 winners derive on read, reopen one row.
- Actions `family-settings/-share/-shared-list/-copy/-tree` in
  `conkay_design`, same for button and Kay; ask-first on share + copy.
- `FamilyTreePanel` in Design section under Improve overnight:
  switches, credit line, lineage rail, shared-designs list + shared
  tree, honest empty/truncation states, no polling.

## Tests

Server family-tree 15/15, touched overnight 37/37, frontend
FamilyTreePanel 6/6 + OvernightPanel 12/12 = 18/18. Lint changed
files clean both sides; scoped frontend tsc clean; full-app tsc owed
CI/memory (named, not claimed).

## Walk

Exact-final dev servers, isolated TEST DB `f2/devdata`, accounts
`f2walk3a/b/c`. Desktop 1440: 28/28 assertions (share/allow UI,
double-click one copy, real 8→12mm edit + what-changed, third
generation credit 2/2, revoke-allow keeps copy + refuses new, private
placeholder + API deep scan + direct read not_found). Fresh 390 phone
continuation via real phone-sheet handle: 6/6, overflow 390/390,
5× 401 console resource errors recorded. Runs 1–2 stopped at C's page
load (auth-refresh/panel visibility) and run 3's phone leg used the
wrong handle selector — all named in handoff; scripts fixed.
Walk-caught defect fixed/pinned/re-walked: ancestor edge source/changes
duplicated on parent node (`70bc7c20fa`). Screenshots PNG+WebP in
`f2/screenshots/` (8). Servers stopped, ports free, worktree clean.

## State

Ready for independent audit. Not generational, merged, deployed, or
proven live. Patch `f2.patch` (88,928 B, reverse-apply checked).
Open audit points: shared-to-signed-in semantics, panel-only discovery,
brief/answers inheritance, credit-gate consent + partial-credit
surfacing, private-descendant existence, generic copy name, Kay chat
unwalked, full tsc owed. Claude seams: royalty/licence meaning,
final security/look. Money off throughout.

## Pass 2 (2026-12-25, closing F2-AUDIT-1)

Head `a90f495e43` (backend `f2de9a958c`, screens `d94b38d34e`, walk
fix `7849f9a6bd`, run-id pin `a90f495e43`), same base stack, no rebase
mid-pass per Ramaj 16:33 ET update (#3437 merge expected ~18:00 ET;
rebase at feature boundary + rerun pins). Detail in `F2-HANDOFF.md`
pass-2 section. Fail-before: 12 new server pins 12/12 failed on
first-pass code (incl. reproduced cross-process SQLITE_BUSY).

Closed: copy allowlist (7 secrets absent child+grandchild, generic
brief, no answers, sanitized plan/report, fresh design id; parts/
parameters derived so the copy opens — walk-found); truthful credit
consent (public only shared+allow-versions, view-only no royalty row,
partial who/why in result+panel before navigation, deep-55 = 56
credits, no "stays attached"); immediate claim transaction + busy
handling (different-users/another ×4 exact); true truncation counts
split by cap; changes honesty (name/load/safety/conditions/material/
size/part, no exact-copy, 20-of-30 expand); private descendant exact
keys + subtree collapse, deleted distinct; deleted-copy fresh path,
no dead ids; panel error-not-empty, unique keys, shared-tree parity,
accurate heading, open-after-revoke, pagination; robustness
(cycle60, corrupt sharing fail-closed, strict booleans, 556 partial
repair, guest lib refusal, email username, sanitized credit error,
run id owner-only).

Tests at head: server family-tree 27/27, overnight 37/37, frontend
25/25 (Family 13 + Overnight 12), eslint changed clean, scoped tsc
clean, full-app tsc owed CI/memory. Walk exact-final isolated TEST
DB, three accounts: desktop 1440 29/29 (sanitized propagation,
partial credit, deleted/fresh, private collapse, truncation),
fresh-390 continuation 3/3 overflow 390/390 (phone leg timed out in
desktop run under load; labelled continuation same DB). Screenshots
PNG+WebP `f2/screenshots-pass2/`. Patches `f2.patch` 166,629 B +
`f2-pass2.patch` 146,596 B, reverse-apply checked, sha256 in handoff.
Servers stopped, ports free, worktree clean.

Ready for independent re-audit; not generational/merged/deployed/
proven live. F3 waits on verdict. Money off, local held.

## Pass 3 (2026-12-25, closing F2-AUDIT-2 defects 1–4)

Head `a67c57eadf` (backend `8f5e0c59b9`, screens `c3541e6f99`, walk
fix `a67c57eadf`), same base stack, no rebase mid-pass. Detail in
`F2-HANDOFF.md` pass-3 section. Fail-before: 4 new pins failed at
import on pass-2 code (`f2/pass3-fail-before.log`).

Closed: (1) read-only shared view from the sanitized allowlist,
view-only included, private `not_found`, view == copy payload pinned
+ walked, discovery seam named on screen, library material refs
resolve to sanitized entries (walk-found); (2) fresh-copy changes
diff against sanitized baseline — copy step reads as a copy, no
material/conditions/load artifacts, no dropped-field names, real
edits still show; (3) migration 556 dup-claim repair (manual slots
reassigned, winner claim cleared on later rows, child/sharing dedupe)
+ `hasFamilyTables` verifies claim indexes; (4) enum vocabulary
(shape/kind/salt/dim/axis/…), component-library validation, solver
genericised, material remap-or-drop, structural ids genericised
part/joint/member/case-N with references remapped.

Tests at head: server family 31/31 + overnight 37/37 = 68/68,
frontend 26/26 (Family 14 + Overnight 12), eslint clean, scoped tsc
clean, full tsc owed CI. Walk exact-final isolated TEST DB: desktop
16 assertions (view-only view, copy refused, allow+copy, view==copy,
fresh-copy changes) interrupted by runtime restart at copy-page load;
labelled continuations same DB: copier-tree copy note, unshare,
private `not_found`, fresh-390 phone 6/6 overflow 390/390. Backend
log-write crashes (disk 94%) restarted same DB, named in handoff.
Screenshots PNG+WebP `f2/screenshots-pass3/` (4). Patches `f2.patch`
206,772 B + `f2-pass3.patch` 65,022 B, reverse-apply checked,
sha256 in handoff. Servers stopped, ports free, worktree clean.

Ready for defects-only re-audit; not generational/merged/deployed/
proven live. F3 waits on verdict. Money off, local held.

## Pass 4 (2026-12-25, closing F2-AUDIT-3 defects 1–2)

Head `03e530eaed` (backend `7199341e97`, screens `03e530eaed`),
same base stack, no rebase mid-pass. Detail in `F2-HANDOFF.md`
pass-4 section. Fail-before: 3 new server pins on pass-3 code,
31 pass / 3 fail (`f2/pass4-fail-before.log`).

Closed: (1) allowlist completeness — solver-read + catalogue
props keys swept into the copy/view allowlist (378 keys), enum
vocabularies for newly carried string inputs, node-id reference
props genericise through the part map, 49 intentionally dropped
keys named with reasons in `FAMILY_COPY_DROPPED_PROP_KEYS`,
completeness pin derives the list from solver + catalogue
sources; catalogue joint view == copy, fatigue re-run PASS same
allowable, tokens in new keys absent child/grandchild/view;
sanitized material entries made valid solver IR (honest carried
source, `ultimate`); shared-view screen renders solver inputs.
(2) rename change — baseline is the generic copy name, fresh
copy no artifact, rename diffs, legacy parent-name copies align.

Tests at head: server family 34/34 + overnight 37/37 = 71/71,
frontend 26/26 (Family 14 + Overnight 12), eslint clean, scoped
tsc clean, full tsc owed CI. Walk exact-final isolated TEST DB:
desktop 1440 13 assertions (joint shared view inputs, copy
carries inputs, fresh-copy note, rename change), fresh-390 phone
continuation 3/3 overflow 390/390. Backend quota crashes +
restarts and failed first attempts named in handoff/logs.
Screenshots PNG+WebP `f2/screenshots-pass4/` (4). Patches
`f2.patch` 231,529 B + `f2-pass4.patch` 33,084 B,
reverse-apply checked, sha256 in handoff. Servers stopped,
ports free, worktree clean.

Ready for defects-only re-audit; not generational/merged/
deployed/proven live. F3 waits on verdict. Money off, local held.

## Pass 5 — head `eca6382d2d`

F2-AUDIT-4 defects 1–3 closed, one backend commit from
`03e530eaed`, 2 files +514/−16; cumulative F2 9 files +4,611/−1,
stack 17 files +7,693/−7. Fail-before 33 pass / 4 fail, 63
declared keys unaccounted (`f2/pass5-fail-before.log`).
Completeness derivation now covers validator-schema, catalogue.js
and direct `.props.X` sources, all keys carried or named dropped;
presence/structured keys (notFitted/applicability/massExcludes/
drawing) carry sanitized; 80-key cap filter-first 1000 bound.
Tests family 38/38 + overnight 37/37 = 75/75, frontend 26/26,
eslint + scoped tsc clean, full tsc owed CI. Walk quota-blocked
first attempts named; after disk cleanup (22 non-wild-sweep
`.next` deleted, 187G→173G used, writes ok) exact-final walk
desktop 17 assertions + fresh-390 continuation 3/3 overflow
390/390, screenshots PNG+WebP `f2/screenshots-pass5/` (4), logs
`f2/walk-pass5-resume.out` + `f2/walk-pass5-phone.out`. Patches
`f2.patch` 260,229 B + `f2-pass5.patch` 38,381 B reverse-checked
sha in handoff. Servers stopped, ports free, worktree clean.
Ready for defects-only re-audit; F3 waits. Money off, local held.

## Pass 6 — head `2080f91797`

F2-AUDIT-5 defects 1–2 closed, one backend commit from
`eca6382d2d`, 2 files +415/−15; cumulative F2 9 files +5,011/−1,
stack 17 files +8,093/−7. Fail-before 38 pass / 3 fail
(`f2/pass6-fail-before.log`). Geometry allowlist swept like props
(derivation pin catalogue/shapes-contract/cad-body/shape-params/
geometry-reads/schema carried-or-named-dropped; extrude
profile/holes, revolve outline/angle, loft at/shape/naca/twist/
offset, shell area, 42 cad-body keys view == copy, copy opens
re-runs original verdicts except cost.part generic-material
NOT_COMPUTED named seam; tokens absent child/grandchild/view).
Quantity middle-dot/superscript units carry props+loadCases
(`3 N·m`, `10 W/m²K`), unit validated via parseAmount so
`3 SECRETunit` drops (re-decided). Tests family 41/41 + overnight
37/37 = 78/78, frontend 26/26, eslint + scoped tsc clean (full tsc
owed CI). Walk exact-final isolated TEST DB desktop 16 assertions,
phone leg timed out panel attach ×3 in record, fresh-390
continuation 3/3 overflow 390/390, screenshots PNG+WebP
`f2/screenshots-pass6/` (8), logs `f2/walk-pass6.out` +
`f2/walk-pass6-phone.out`. Patches `f2.patch` 283,808 B +
`f2-pass6.patch` 27,379 B reverse-checked sha in handoff. Servers
stopped, ports free, worktree clean. Ready for defects-only
re-audit; F3 waits. Money off, local held.
