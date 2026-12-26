# F6 Real physics in Concordia web — first-pass handoff (ready for independent audit)

Not generational, not merged, not deployed, not live. Money off, local held.
Builder never grades itself; independent audit next, refinement loop until
generational verdict. Web only; Unity archive untouched.

## Stack state

- Worktree `~/workspace/wild-sweep/wt`, branch `local/wild-sweep-held-20261225`
- Live main drifted during F6: `5e5a737579` → `efb1a5509d` (751 files;
  main took migration 562, stack 555–560 still free, 561 = F7). Whole stack
  rebased conflict-free at the boundary (65 commits; backup branch
  `local/wild-sweep-pre-rebase-20261226` holds pre-rebase head `4f21711a03`).
  F1–F5 heads moved with the rebase; their patches/handoffs stand as records.
- F6 base (rebased F5 generational) `93cfcda8b5` → head `e0bf1a714e`
- Commits: `e3dfcaf729` backend, `ef6beaa492` screens,
  `6ea439bc80` walk fixes, `e0bf1a714e` place-state pin
- Diff vs F6 base: 13 files +1,387/−34. Patch `f6.patch` 90,502 B,
  sha256 `95d55be135255a98be614492556e89614433f3dbfc1ef2b2bb59e4ef76247f13`,
  reverse-checked on rebased head.

## What was built

ConKay build report gains a setting-gated section **Put it in the world**
(`WorldPhysicsPanel` in `BuildReportCard`, design part, only when the flag
is on). Pick people standing / a cart crossing / wind, press Check, then
Place in the world at real size. Game physics is never evidence:
engineering solvers decide holds/fails; the collapse illustration only
shows that result, starting at the named failing part.

- `server/lib/conkay/inhabit/world-physics.js` — setting, load derivation,
  check, persistence, read/superseded, place.
  - Loads exact and stated: people `N × 80 kg × 9.81` as UDL over the
    longest horizontal frame member; cart `500 kg × 9.81 = 4,905 N` at
    midspan (member split at midpoint in the derived copy — never split
    to the supports); wind `20 m/s`, air `1.225`, `q = ½ρv² = 245 Pa`
    × exposed envelope area, horizontal UDL perpendicular to the member.
    Beam/plate/joint top-level load cases only where the design already
    loads that target and the direction maps honestly. No load path →
    `couldnt`, named ("no deck/member to put this load on"), neither
    holds nor collapse. Derived IR copy only; original byte-identical;
    design's own load cases stay, scenario load additional and stated.
  - Holds: closeness = max margin utilization with closest check/part,
    demand/capacity. Fails: failing part/check named (member→part map),
    demand vs capacity, adjacent parts (shared frame node), deterministic
    timeline (failed-first → adjacent → fall), replay, reduced-motion
    static final state. Copy: "passed/failed the checks we ran", never
    safe/certified/guaranteed; "animation shows the engineering result;
    it is not a physics simulation."
  - Game-load badge separate: `GAME_LOAD_LABEL` verbatim, dashed badge,
    not run by the check, never merged/hiding engineering.
  - Manifest binds placement to the checked load (envelope/mass from the
    solved design, verdict from the loaded copy, sha256 manifest hash).
    Place requires a current holds/fails result; not-checked/superseded/
    couldnt refused with one-press Check guidance (recommendation:
    refuse placement until checked). FAIL spawns damaged, PASS/WARN
    standing, true size, price-0/private blueprint, same building row
    replaced on Improve + recheck.
  - Edit clears: result keyed to canonical design hash; mismatch reads
    superseded (history only, place disabled). Reload reads stored
    result, solver not re-run (counting-solver pin).
  - Idempotency: key unique per owner, fingerprint over
    owner/build/world/scenario/inputs/design-hash; replay returns same
    row, mismatch refused, concurrent same-key cross-process = one row.
- Migration **560** (free in stack; main took 562): 
  `conkay_world_physics_results` owner/design/world/revision/design-hash/
  manifest-hash/scenario/inputs/fingerprint/status/closeness/failing
  part+check/demand/capacity/result+manifest JSON/building/idempotency/
  checked-at. Shape-repair: partial columns added, wrong-shape named
  indexes dropped/rebuilt, duplicate keys keep earliest + clear later,
  rows never deleted; ensure idempotent, has-schema verified.
- Actions `conkay_design.inhabit.physics-check` / `physics-place`
  (ask-first HIGH, generic risk pinned) and `inhabit.physics-result`
  (read, not ask-first). Owner server-side from the build record;
  client artifact/verdict refused (`client_artifact_refused`).
- Stored-owner hardening (prep gap): `inhabit.manifest` no longer accepts
  a client artifact (saved design or IR solved server-side only);
  `inhabit.spawn`/`edit`/`stress`/`get` require the stored artifact owned
  by the signed-in caller. Phase2 example now solves its IR; one existing
  pin updated to the stored shape.
- Setting `CONCORD_WORLD_REAL_PHYSICS` default OFF, only exact `1` on.
  Server refuses check/place when off regardless of client; client mirror
  via client-config flag `worldRealPhysics` (section hidden when off).
  Documented in `.env.example`.
- Panel states: not-checked/superseded/couldnt grey hatched, neither
  animation, place disabled; holds green closeness + standing scene;
  fails red named part + fall + replay; stated numbers listed; real size
  (small dims in mm); Improve button (same design in ConKay; new version
  replaces building, clears result); earlier-checks history with
  superseded marks. Text ≥14px, targets ≥40px.

## Tests

- Fail-before: `f6/fail-before.log` (module missing, exit 1).
- Server `conkay-world-physics.test.js` 10/10: setting exact-1, exact
  loads (people UDL, cart midspan nodal 4,905, wind q=245/area) +
  original untouched, holds closeness, fails part identity/demand>
  capacity/animation start, couldnt neither state, store/reload-no-rerun/
  replay/mismatch/edit-supersedes, cross-account not_found, setting-off
  refusal, place-requires-check/true-size/price-0-private/replace-damaged
  + state pin, concurrent same-key one row (cross-process), migration
  partial/dup repair, action forgery refused + ask-first HIGH + game-load
  label separate.
- Touched server 44/44 (world-physics, phase2-actions, inhabit,
  client-config) — rerun green after rebase.
- Frontend panel 5/5 (setting-off hidden, not-checked neither/place
  disabled, holds closeness/badge/no-safe-words/place, fails named/
  replay/not-simulation/damaged, superseded history-only); touched
  workshop 54/54 pre-rebase, 31/31 (panel+family+overnight) post-rebase.
- ESLint changed files clean (one pre-existing warning in
  `useClientConfig.ts`, untouched line). Scoped tsc: no errors in F6
  files; 2 pre-existing in `lib/api/base.ts` (process types) in the
  scoped graph. Full-app tsc owed CI/memory, as every feature.

## Walk (exact-final code, pre-rebase head; pins rerun post-rebase)

Dev servers on this VM, isolated TEST DB `f6/devdata`, flag on, fresh TEST
account, labelled TEST bridge (6 m steel deck) seeded into the account's
own build record. Walk-found defects fixed + re-walked: action result
double-wrap (panel never showed the stored result), Check button contrast
in dark theme, real-size 0 m → mm formatting, headline number grouping,
place return missing damaged/standing state (UI said standing for a
damaged building; DB was right) — each pinned or screenshot-verified.

- Desktop 1440: 15/15 assertions — not-checked neither state + place
  disabled, people holds (7,848 N, closeness, badge, no safe-words),
  placed standing, wind q=245, edit supersedes + place disabled, cart
  fails naming deck (4,905 N) + not-a-simulation, replay, replaced
  damaged, reload stored result, overflow 0.
- Fresh-load 390 new context: stored fails result in phone drawer,
  overflow 0 (401s are pre-login probes, expected).
- Setting-off (backend restarted without flag): section absent,
  check/place API refused `world_physics_off`.
- Screenshots `f6/screenshots/` 01–11 PNG+WebP, viewed. Servers stopped,
  ports free, next-env.d.ts restored, worktree clean.

## Seams for Claude / auditor attention

- Strength adequacy: single stated load added to existing cases; load
  combinations, dynamics/impact, fatigue, foundations/soil, connections
  beyond the frame checks are not assessed — Claude/founder call.
- Other players: nobody is hurt, nothing of theirs is damaged, no
  exclusion zone or warning to bystanders when a placed design fails.
- Collapse art/realism: panel SVG illustration only; world renderer
  shows standing/damaged building state, no per-part GLB collapse
  (GLB part-node naming contract unverified) — art seam.
- Unchecked-placement policy: implemented as refuse-until-checked
  (recommended option); founder may choose allow-unchecked-grey instead.
- World/position are typed inputs (world id + xyz metres); picking a
  spot in the 3D world is a discovery seam. Overlap refusal comes from
  spawn (bounding box + pad).
- Kay chat unwalked (brains offline); ask-first/action level pinned.
- Revision is 0 with design-hash binding (builds have no revision count);
  spawn replace keys on design id + manifest hash.


## Pass 2 (2026-12-26) — Audit-1 defects 1-10 closed, ready defects-only re-audit

Head `45a72d9c23` (backend `8924613a14`, screens `45a72d9c23`) on
first-pass `e0bf1a714e`, F6 base `93cfcda8b5`. Local held, web only,
Unity untouched, money off, setting default off. Not generational
(builder does not grade), not merged/deployed/live.

Fail-before pins: server 0/8 (`f6/pass2-fail-before.log`), frontend
0/7 (`f6/pass2-fe-fail-before.log`). Pass-after exact-final: server
touched 52/52 (world-physics + phase2-actions + inhabit +
client-config), frontend panel+family+overnight 38/38 (panel 12/12),
server lint clean, frontend lint 0 errors / 1 warning
(`react-hooks/set-state-in-effect` fetch-in-effect, same pattern as
sibling panels), scoped tsc only 2 pre-existing `lib/api/base.ts`
process-type errors, full-app tsc still owed CI/memory.

Defect closures:
1. Owner forgery: client IR manifest identity namespaced
   `unsaved:<owner>:<ir-hash>`, supplied designId never claimed;
   saved-design manifest owner-only; spawn refuses foreign-owner
   artifact; existing-building lookup binds owner+design; ask-first
   HIGH added for inhabit.manifest/spawn/edit.
2. Wind: exposed face = envelope extent along member axis x height;
   stated area/total and applied UDL reconcile (x/y/diagonal pins).
3. Invalid scenario/people refused (`bad_scenario`/`bad_people`)
   before solve/store; earlier current holds stays placeable.
4. Read/place select latest row matching current design hash
   (edit-back restores current); history latest 10 with
   total/truncation named, current excluded in panel.
5. Holds with no margin-bearing structural check = couldnt, holds
   not claimed; tiny utilization labelled `<0.1%`, never bare `0%`.
6. Panel: keyed loading/read-error states (never false not-checked),
   stale world/build result unshown+unplaceable, blank position
   refused (no invented 0), check key retained after lost response,
   Improve opens/focuses real design section, text >=14px.
7. Re-place at new position moves building (overlap-checked,
   `moved`+actual position returned); coordinates bounded
   +/-100,000 m both layers.
8. Migration 560 shape: column types, PK exactly id, not WITHOUT
   ROWID, index owner/unique/partial/columns/direction/exact
   predicate; wrong shapes rebuilt preserving rows (dup IDs
   suffixed, dup keys earliest kept), index-name table squat renamed
   aside preserving rows. Unlanded in-stack repair.
9. Walk evidence: exact-final desktop+fresh-390 24/24
   (`f6/walk-pass2-run.log`; 390 separate browser process after
   combined timeout, `f6/walk-390-run.log`), setting-off real build
   page (sibling sections visible, panel count 0, check/place
   `world_physics_off`, `f6/walk-off-run.log`). Screenshots
   `f6/screenshots-pass2/` 01-11 PNG+WebP, viewed (people holds,
   wind <0.1%, cart fails, 390, setting-off).
10. Attribution: failing non-scenario case named possibly
    pre-existing; scene includes target/failing/closest parts,
    failing first, capped 8 with `+N more not drawn`, positive
    widths; envelope/no-GLB stated in result, panel, placed message.

Walk also asserted live: manifest IR cannot claim victim id,
invalid people/scenario API refusal, invalid people UI refusal,
blank position refusal, wind 1.2 m2 / 294 N / 49 N/m, edit-back
restores current, re-place moved message, overflow 0 desktop+390.
Console errors 7 (401 auth-refresh noise + THREE deprecation).

Patches: cumulative `f6.patch` 134,543 B sha256
`b135e3f22bde9b36175be72b812cc3c0671d1942d13e3b1a699640bcfc5f719a`;
pass2 `f6-pass2.patch` 79,620 B sha256
`d693029ffbf5c63339604a9e2efa79376da8d019a5778eabd8e7160497fd1f2f`;
both reverse-apply checked. Servers stopped, ports 3000/5050 free,
tree clean.

Seams unchanged: full tsc owed, Kay chat unwalked (brains offline),
placed building is envelope (no GLB) now stated on screen, 3D-world
spot discovery seam, revision 0 + design-hash binding.

## Pass 3 (2026-12-26) — Audit-2 migration-560 defect closed, ready defects-only re-audit

Head `de3eb853bb` (single backend commit) on pass-2 `45a72d9c23`, F6
base `93cfcda8b5`. Local held, web only, Unity untouched, money off,
setting default off. Not generational (builder does not grade), not
merged/deployed/live.

Fail-before pin 0/1 (`f6/pass3-fail-before.log`, view squat throws
`view … already exists`). Pass-3 diff 2 files +159/−17; cumulative
14 files +2,179/−52.

Defect closure (structural, migration 560 only):
- Any squat on a reserved name (table name or either index name)
  that is not the canonical table/index-on-table is renamed aside
  preserving it: tables rename in place; views/triggers/indexes
  (SQLite cannot rename them) are recreated under the aside name
  from stored SQL first, then the original dropped. Every
  sqlite_master row wearing a reserved name is judged — a trigger
  sharing an index/table name beside the canonical object is also
  moved aside. Aside-name collisions suffix `_2`, `_3`, …
- Constraint-bearing table rebuilt preserving rows: shape truth now
  rejects CHECK / UNIQUE / FOREIGN KEY / REFERENCES / GENERATED /
  COLLATE / AUTOINCREMENT / STRICT in stored SQL, extra NOT NULL
  column with no default, and per-column NOT NULL/default mismatch
  vs the declared shape. `hasWorldPhysicsSchema` false on all of
  these; ensure idempotent; valid rows the old shape rejected
  insert after repair (pinned CHECK owner + UNIQUE design shapes).
- Pin covers 8 shapes: view/trigger/index squats on table name,
  view/trigger squats on index name, trigger sharing index name
  beside canonical table+rows, CHECK, UNIQUE — ensure twice,
  has=true, squat preserved aside, two valid inserts, idempotent.
  Builder probe 7/7 extra shapes (aside taken + quoted view,
  trigger beside canonical, extra NOT NULL defaulted/no-default,
  FK/generated/STRICT, full-canonical+CHECK, unique index squat
  on other table preserved).

Tests exact-final: server touched **53/53** (52 pass-2 basis + 1
pass-3 pin; world-physics + phase2-actions + inhabit +
client-config), frontend panel+family+overnight **38/38**, ESLint
changed clean, full-app tsc owed CI/memory (no frontend files
changed in pass 3).

Walk exact-final: audit shapes seeded into isolated TEST DB
(view on table name + trigger on lookup index name; prior 18-row
table renamed aside preserved as `…_prepass3`). Desktop 1440
4/4 assertions (panel not-checked over squats, people holds
7,848 N after repair, overflow 0); fresh-load 390 separate
process 9/9 (drawer taps, not-checked, people holds, overflow
390, DB: view/trigger squats aside preserved, canonical
table+indexes, prior rows aside, new rows stored). Combined
390-in-desktop-process timed out on section attach (phone drawer
needs taps, as pass 2) — separate-process 390 is the evidence.
Screenshots `f6/screenshots-pass3/` 01–03 PNG+WebP viewed
(desktop holds, 390 holds). Console errors 5×401 auth-refresh
noise on 390 run. Servers stopped, ports 3000/5050 free,
next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 141,706 B sha256
`3eacbed6e63a1f139ca5fb5f0128b7663d424270a0ff16365f9c6d0a4fe7db1e`;
pass3 `f6-pass3.patch` 11,072 B sha256
`d2412631a4e90e680d9477b90fe237898e2977529ce3725d55a1d3ec15de2299`;
both reverse-apply checked at head.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full tsc
CI, revision 0 + hash binding. Generational verdict starts F7.

## Pass 4 (2026-12-26) — Audit-3 migration-560 defects closed, ready defects-only re-audit

Head `1965b53214` (single backend commit) on pass-3 `de3eb853bb`, F6
base `93cfcda8b5`. Local held, web only, Unity untouched, money off,
setting default off. Not generational (builder does not grade), not
merged/deployed/live.

Fail-before pin 0/1 (`f6/pass4-fail-before.log`, extra unique index
not detached). Pass-4 diff 2 files +232/−17; cumulative 14 files
+2,394/−52.

Defect closures (structural, migration 560 only):
- Extra objects on canonical table: any extra index (unique/
  partial/expression) or trigger on the table makes has=false;
  ensure recreates it detached on an aside snapshot copy of the
  rows, then drops the original — definition + data preserved,
  valid inserts/updates no longer rejected. Autoindexes (PK/
  UNIQUE constraints) remain table-shape business.
- Canonical index semantics: collation verified BINARY on every
  key column (COLLATE NOCASE owner index rebuilt; U1/u1 stay
  distinct owners); key predicate exact after canonicalisation,
  not substring (extra `AND owner_id<>'u1'` rebuilt, dup keys
  deduped, unique enforced). Parenthesised predicate accepted.
- Rebuild preservation: old table renamed aside, never dropped —
  ON DELETE CASCADE child rows survive (incl. inside a
  transaction with foreign_keys ON, where the pragma cannot be
  turned off), extra-column values preserved in the aside table,
  child FK references follow the rename to the preserved aside.
  Referencing views / trigger bodies rewritten back to the
  canonical name after rebuild.
- Temp-schema squats judged first (they shadow unqualified
  queries): temp view/table/index-name squats renamed aside in
  the temp schema preserved; temp trigger ON canonical detached
  onto a temp aside snapshot. has=false while any temp squat
  stands.
- Pin covers 7 shapes (extra unique, abort trigger, collate,
  predicate, FK cascade, extra column, temp view): ensure twice,
  has=true, aside preservation, valid insert after repair,
  idempotent. Builder probe 10/10 extra shapes (temp table/
  trigger, partial+expression unique, lookup collate, predicate
  parens/reorder, FK in transaction, view/trigger-body restore,
  extra column no-rebuild, aside collisions, canonical index
  recreated after rebuild).

Tests exact-final: server touched **54/54** (53 pass-3 basis + 1
pass-4 pin; world-physics + phase2-actions + inhabit +
client-config), frontend panel+family+overnight **38/38**, ESLint
changed clean, full-app tsc owed CI/memory (no frontend files
changed in pass 4).

Walk exact-final: extra unique index + abort trigger seeded on
canonical in isolated TEST DB. Desktop 1440 4/4 assertions (panel
not-checked over evil objects, people holds 7,848 N after repair,
overflow 0); fresh-load 390 separate process 8/8 (drawer taps,
not-checked, people holds, overflow 390, evil index+trigger aside
detached in DB dump, canonical table+indexes, rows stored).
Combined 390-in-desktop-process timed out on section attach (phone
drawer needs taps, as passes 2–3) — separate-process 390 is the
evidence. Screenshots `f6/screenshots-pass4/` 01–03 PNG+WebP
viewed (desktop holds, 390 holds). Console errors 5 on 390 run
(401 auth-refresh noise). Servers stopped, ports 3000/5050 free,
next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 153,280 B sha256
`829b0a54725e873d371ef83c3b35e12781aa856542878781a8a1225bca0e253a`;
pass4 `f6-pass4.patch` 17,377 B sha256
`019b7a8e2976fba215e76ca66a626d9934f6bc0189184a5038cc3d0f30d791a0`;
both reverse-apply checked at head.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full tsc
CI, revision 0 + hash binding. Child FK references follow a
rebuild rename to the preserved aside table (rows preserved;
canonical re-parenting is a Claude seam if ever needed).
Generational verdict starts F7.

## Pass 5 (2026-12-26) — Audit-4 migration-560 defects closed, ready defects-only re-audit

Head `61636aa390` (single backend commit) on pass-4 `1965b53214`, F6
base `93cfcda8b5`. Local held, web only, Unity untouched, money off,
setting default off. Not generational (builder does not grade), not
merged/deployed/live.

Fail-before pin 0/1 (`f6/pass5-fail-before.log`, schema-qualified
`ON main.T` abort trigger never converges). Pass-5 diff 2 files
+131/−9; cumulative 14 files +2,516/−52.

Defect closures (structural, migration 560 only):
- Detach rewrite (`rewriteDetached`) points the ON target at the
  aside snapshot for every quoting form, bare or schema-qualified
  (`main.T`, `"main"."T"`, `[main].[T]`, `` `main`.`T` ``): the
  abort trigger no longer stays live on canonical under the aside
  name, ensure converges has=true, aside snapshot count stable
  across repeated ensures (no snapshot per ensure).
- Trigger-body canonical references rewritten to the aside table
  with the ON target: keyword-anchored INTO/FROM/JOIN/UPDATE
  (incl. UPDATE OR …, REPLACE INTO, DELETE FROM) plus `T.column`
  qualifiers, outside string literals/comments (preserved
  verbatim). Firing the preserved aside copy writes aside only;
  canonical delta 0, echo row lands aside. SQLite forbids
  schema-qualified INSERT/UPDATE/DELETE inside triggers and
  cross-database trigger bodies, so body write refs are bare/
  quoted and schema-qualified refs arrive via SELECT … FROM
  (pinned). Object-name rename also handles schema-qualified
  trigger names (`main.evil`, `"main" . "evil"`).
- Pin: 4 ON quoting forms (ensure ×3, has=true, one snapshot,
  trigger detached, valid insert, old row canonical+aside) + 5
  body shapes (bare/quoted/bracket/backtick INSERT, INSERT …
  SELECT FROM main.T) + UPDATE body. Builder probe 8/8 extra
  shapes (temp trigger ON main.T, qualified trigger names,
  literal preservation, cross-db unreachable, DELETE body, WHEN
  subquery FROM main.T, REPLACE/JOIN/qualifier refs).

Tests exact-final: server touched **55/55** (54 pass-4 basis + 1
pass-5 pin; world-physics + phase2-actions + inhabit +
client-config), frontend panel+family+overnight **38/38**, ESLint
changed clean, full-app tsc owed CI/memory (no frontend files
changed in pass 5).

Walk exact-final: schema-qualified abort trigger + body-echo
trigger seeded on canonical in isolated TEST DB. Desktop 1440
4/4 assertions (panel not-checked over evil triggers, people
holds 7,848 N after repair, overflow 0); fresh-load 390 separate
process 9/9 (drawer taps, not-checked, people holds, overflow
390, both triggers aside detached in DB dump, no echo rows
canonical, canonical table+indexes, rows stored). Combined
390-in-desktop-process timed out on section attach (phone drawer
needs taps, as passes 2–4) — separate-process 390 is the
evidence. Screenshots `f6/screenshots-pass5/` 01–03 PNG+WebP
viewed (desktop holds, 390 holds). Console errors 5 on 390 run
(401 auth-refresh noise). Servers stopped, ports 3000/5050 free,
next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 160,188 B sha256
`626c2af841b3d310db938072b4d25d1a525f06e8e54ea0651d2c2d17bf5b3560`;
pass5 `f6-pass5.patch` 9,642 B sha256
`fedd2a677142b5d9e36dd9fc5c1e976ae010920e0b9c5e56a32dfabe769e568a`;
both reverse-apply checked at head.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full tsc
CI, revision 0 + hash binding, child FK references following a
rebuild rename to the preserved aside. Generational verdict
starts F7.

## Pass 6 (2026-12-26) — Audit-5 migration-560 defects closed, ready defects-only re-audit

Head `f29c1a4943` (single backend commit) on pass-5 `61636aa390`, F6
base `93cfcda8b5`. Local held, web only, Unity untouched (diff grep
0), money off, setting default off. Not generational (builder does
not grade), not merged/deployed/live.

Fail-before pin 0/1 (`f6/pass6-fail-before.log`, `ON /*x*/ main.T`
abort trigger never converges). Pass-6 diff 2 files +330/−25;
cumulative 14 files +2,821/−52.

Defect closures (structural, migration 560 only):
- Comments are whitespace in every gap. `rewriteDetached` masks
  string literals and comments behind placeholders (tokenizer:
  quoted identifiers stay in the code stream), treats comment
  placeholders as gap whitespace in ON / keyword / schema-dot /
  qualifier-dot gaps, and restores literals and comments verbatim
  — never matched inside (`'keep FROM T -- x'`, `-- don't FROM T`
  pinned). Comments swallowed inside a matched ref ride along
  after the aside name, so no preserved text is lost. ON forms
  `ON /*x*/ main.T`, `ON --x\n main.T`, `ON main /*x*/ . T`,
  quoted with comments in every gap all detach, ensure converges
  has=true, one aside snapshot stable across 3 ensures, abort no
  longer live canonical, old row canonical + aside.
- Body refs: keyword gaps carry comments (`INSERT INTO /*x*/ T`,
  `DELETE FROM /*x*/ T`, `FROM/JOIN /*x*/ T`, `FROM main /*x*/ . T`,
  `UPDATE /*x*/ T` pinned; INSERT/REPLACE/DELETE/UPDATE-OR keyword
  parts, LEFT OUTER JOIN gaps probed). Parenthesized table factors
  detach (`FROM (T)`, `JOIN (T) b`, `FROM (T a, T b)`, double
  paren, paren schema-comment probed). Comma-join factors detach
  via same-level table-list context decision (`FROM T a, T b`,
  `FROM T a, (T) b` pinned; comma after ON condition, subquery
  factor then comma, comma schema-quoted probed) — select-list /
  function-arg columns named as the table are not rewritten
  (probed). Aside firing echoes aside only (aside-only probe row:
  echo missing if any factor still reads canonical), canonical
  delta 0. Qualifier comment dots (`main /*x*/ . T /*x*/ . id`)
  pinned. Object-name rename and temp-keyword insertion also take
  comment gaps (`CREATE /*x*/ TRIGGER/UNIQUE INDEX`, temp trigger
  `ON /*x*/ main.T` probed).
- Builder probe 18/18 extra shapes (`f6/probe-pass6.mjs`; CTE
  WITH…INSERT is a SQLite syntax error inside trigger bodies, so
  unreachable there). Audit-5 probes re-run: probe2 10/10, probe1
  19/20 with the 1 fail the auditor-named temp-snapshot assertion
  error (temp aside lives in temp schema).

Tests exact-final: server touched **56/56** (55 pass-5 basis + 1
pass-6 pin; world-physics + phase2-actions + inhabit +
client-config), frontend panel+family+overnight **38/38**, ESLint
changed clean, full-app tsc owed CI/memory (no frontend files
changed in pass 6).

Walk exact-final: comment-ON abort trigger (`ON /*x*/ main.T`) +
comma/paren body-echo trigger seeded on canonical in isolated
TEST DB. Desktop 1440 9/9 assertions (seed build, panel not-checked
over evil triggers, people holds 7,848 N after repair, overflow 0,
both triggers aside detached in DB dump, no echo rows canonical,
canonical table+indexes, row stored). Fresh-load 390 separate
process 9/9 (seed, panel not-checked, people holds, overflow 390,
both triggers aside detached, no echo canonical, canonical
table+indexes, rows stored) — first two 390 processes timed out on
section attach (drawer), goto hardened with retry/taps, third
process clean. Screenshots `f6/screenshots-pass6/` 01–03 PNG+WebP
viewed (desktop holds, 390 holds, no clipping). Console errors 5
on each run (401 auth-refresh noise). Servers stopped, ports
3000/5050 free, next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 175,731 B sha256
`3075b872363e743b42d0d49f48245da9a29eb1d7a0130686f25b9cf5c6bb1e53`;
pass6 `f6-pass6.patch` 20,956 B sha256
`dd39b0a7b4138e9ee6905bf6c6de07185f276fa556369535c2fcb9e6074b54e5`;
both reverse-apply checked at head.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full tsc
CI, revision 0 + hash binding, child FK references following a
rebuild rename to the preserved aside. Generational verdict
starts F7.

## Pass 7 (2026-12-26) — Audit-6 migration-560 defects closed, ready defects-only re-audit

Head `6a90865ab8` (single backend commit) on pass-6 `f29c1a4943`,
branch `local/wild-sweep-held-20261225`. Pass-7 diff 2 files
+151/−4 (`server/migrations/560_conkay_world_physics.js`,
`server/tests/conkay-world-physics.test.js`); cumulative F6
14 files +2,968/−52 vs base `93cfcda8b5`. Fail-before pin 0/1
(`f6/pass7-fail-before.log`, nested comma `FROM ((T a, T b))`
echo missing aside on pass-6 code).

Defects closed (migration 560 only, structural):

1. **Comma inside nested factor parens detaches** —
   `commaIsTableList` walks out through nested `(` factor parens
   (`FROM ((T a, T b))`, triple-paren, `JOIN ((T a, T b))`,
   comment between parens) to the FROM/JOIN/comma that opened the
   factor; a SELECT at any intervening level still vetoes
   (subquery select-list column named like the table stays a
   column, pinned executable with a real same-named column).
2. **`INDEXED BY` aside copy usable** — planner hint naming a
   canonical index after a canonical ref (alias/AS, quoted index,
   comment gaps) is dropped in the detached rewrite (hint only,
   semantics preserved, comments carried); the aside snapshot has
   no such index, so the preserved copy no longer throws
   `no such index` when fired. `NOT INDEXED` unchanged; other
   tables' hints preserved verbatim (pinned).

Pin: 7 echo shapes (nested/triple/JOIN/comment-paren comma,
INDEXED BY lookup, INDEXED BY key alias+quoted+comments,
NOT INDEXED) + subquery select-list guard + other-table hint;
ensure ×3 converges has=true, one stable snapshot, aside echo,
canonical delta 0. Builder probe `f6/probe-pass7.mjs` 45/0 extra
shapes (`FROM (T a, (T b, T c))`, paren-join then comma, EXISTS
nested comma, comma second factor INDEXED BY, schema ref +
bracket index, INDEXED BY extra evil index, DELETE with INDEXED
BY subquery — direct DELETE INDEXED BY is rejected by SQLite
inside triggers, unreachable — temp trigger nested+INDEXED BY).

Tests exact at head: server touched **57/57** (56 pass-6 basis +
1 pass-7 pin; world-physics + phase2-actions + inhabit +
client-config, `f6/pass7-server-tests.log`), frontend
panel+family+overnight **38/38** (`f6/pass7-fe-tests.log`),
ESLint changed clean, full-app tsc owed CI/memory (no frontend
files changed in pass 7).

Walk exact-final (nested-comma echo trigger + INDEXED BY echo
trigger seeded on canonical in isolated TEST DB `f6/devdata`):
desktop 1440 **9/9** assertions (seed build, panel not-checked
over evil triggers, people holds 7,848 N after repair, overflow
0, both triggers aside detached in DB dump, no echo rows
canonical, canonical table+indexes, row stored;
`f6/walk-pass7-run.log`). Fresh-load 390 separate process **9/9**
(seed, panel not-checked, people holds, overflow 390, both
triggers aside detached, no echo canonical, canonical
table+indexes, rows stored; `f6/walk-pass7-390-run.log`, clean
first process). Screenshots `f6/screenshots-pass7/` 01–03
PNG+WebP viewed (desktop holds, 390 holds, no clipping).
Console errors 5 on each run (401 auth-refresh noise). Servers
stopped, ports 3000/5050 free, next-env.d.ts restored, tree
clean.

Patches: cumulative `f6.patch` 184,035 B sha256
`8424e5406cb1148b6e8a408790595416be4f6ced662bb5c8f0c53b07caa0ab66`;
pass7 `f6-pass7.patch` 11,041 B sha256
`8e796bc6f55334b407dfec091787221b4cbe4c271601dda901f687e2cf445851`;
both reverse-apply checked at head. Unity diff 0.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full tsc
CI, revision 0 + hash binding, child FK references following a
rebuild rename to the preserved aside. Generational verdict
starts F7.

## Pass 8 (2026-12-26) — Audit-7 migration-560 defects closed, ready defects-only re-audit

Head `52a1d7303f` (single backend commit) on pass-7 `6a90865ab8`,
branch `local/wild-sweep-held-20261225`. Pass-8 diff 2 files
+92/−1 (`server/migrations/560_conkay_world_physics.js`,
`server/tests/conkay-world-physics.test.js`); cumulative F6
14 files +3,059/−52 vs base `93cfcda8b5`. Fail-before pin 0/1
(`f6/pass8-fail-before.log`, escaped-quote alias kept INDEXED BY
hint on aside copy).

Defect closed (migration 560 only, structural): `IDENT` quoted
alternatives now allow SQLite doubled-quote escapes
(`"(?:[^"]|"")+"`, `` `(?:[^`]|``)+` ``), so an identifier
containing an escaped quote matches whole instead of stopping at
the first doubled quote. One place covers alias, index-name and
object-rename matches: escaped-quote alias (`AS "a""b"` /
`` AS `a``b` ``) + INDEXED BY drops the hint (aside copy fires,
no `no such index`); escaped-quote index hint
(`INDEXED BY "idx""evil"` / `` `idx``evil` ``) drops whole (no
mangled ref, ensure no longer throws on the backtick form);
extra escaped-quote index recreates aside unmangled
(`idx"evil_squat560…`); escaped-quote trigger name renames whole.

Pin: 5 echo shapes (alias dq/bt, index dq/bt with extra index,
trigger name) — ensure ×3 converges has=true, aside snapshots
stable, hint dropped, aside index name unmangled, aside echo,
canonical delta 0, canonical insert does not fire aside copy.
Builder probe `f6/probe-pass8.mjs` 59/0 extra shapes (alias no-AS
dq/bt, multi-escape alias, comma second factor escaped alias +
hint, comment gaps, extra index alone dq/bt, temp trigger).

Tests exact at head: server touched **58/58** (57 pass-7 basis +
1 pass-8 pin; world-physics + phase2-actions + inhabit +
client-config, `f6/pass8-server-tests.log`), frontend
panel+family+overnight **38/38** (`f6/pass8-fe-tests.log`),
ESLint changed clean, full-app tsc owed CI/memory (no frontend
files changed in pass 8).

Walk exact-final (escaped-quote alias trigger + escaped-quote
index trigger + both escaped-quote extra indexes seeded on
canonical, isolated TEST DB `f6/devdata`): desktop 1440 **10/10**
assertions (seed build, panel not-checked over evil triggers,
people holds 7,848 N after repair, overflow 0, both triggers
aside detached, extra indexes aside unmangled, no echo rows
canonical, canonical table+indexes, row stored;
`f6/walk-pass8-run.log`; first desktop run failed only the new
unmangled assertion's master-query filter — walk-script bug,
fixed and rerun clean). Fresh-load 390 separate process **10/10**
(seed, panel not-checked, people holds, overflow 390, both
triggers aside detached, indexes unmangled, no echo canonical,
canonical table+indexes, rows stored;
`f6/walk-pass8-390-run.log`). Screenshots
`f6/screenshots-pass8/` 01–03 PNG+WebP viewed (desktop holds,
390 holds, no clipping). Console errors 5 on each run (401
auth-refresh noise). Servers stopped, ports 3000/5050 free,
next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 189,187 B sha256
`4983f33c77f40b706757b4397c09c693f4e31cad9e4abb93b30a6639b922e8f2`;
pass8 `f6-pass8.patch` 6,409 B sha256
`4674ba05fbeefe7f2eff4c5b8e42dcd373e2d81cfa96a49bce80eeaa69963586`;
both reverse-apply checked at head. Unity diff 0.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full tsc
CI, revision 0 + hash binding, child FK references following a
rebuild rename to the preserved aside. Generational verdict
starts F7.

## Pass 9 (2026-12-26) — Audit-8 migration-560 defects closed, ready defects-only re-audit

Head `180681df29` (single backend commit) on pass-8 `52a1d7303f`,
branch `local/wild-sweep-held-20261225`. Pass-9 diff 2 files
+243/−25 (`server/migrations/560_conkay_world_physics.js`,
`server/tests/conkay-world-physics.test.js`); cumulative F6
14 files +3,277/−52 vs base `93cfcda8b5`. Fail-before pin 0/1
(`f6/pass9-fail-before.log`, unicode alias café kept INDEXED BY
hint on aside copy).

Defects closed (migration 560 only, structural):
1. Bare identifiers admit SQLite non-ASCII bytes in `IDENT` and
   the tokeniser (`[A-Za-z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*`):
   café/élan/combining/CJK/emoji alias + INDEXED BY hint drops,
   unicode trigger `echoévil` and indexes `idxévil`/`idx🚀`
   rename whole aside (ensure no longer throws).
2. Single-quoted identifier spelling: `IDENT` gains
   `'(?:[^']|'')+'` (alias/index/trigger/view rename, reserved
   view `'idx_world_physics_lookup'` preserved aside, never
   dropped); in `rewriteDetached` a masked single-quoted token
   in an identifier position (alias, INDEXED BY name, ON /
   keyword / comma ref, qualifier) is an identifier spelling —
   canonical-ref placeholders rewrite only when the saved text
   resolves to main/temp/table (`validRef`, position-aware,
   case-insensitive), so `'T'` / `'main'.T` / `'main'.'T'` refs
   detach while string literals, comments and other tables
   stay verbatim. Mask placeholders moved to control chars
   (outside every identifier spelling; the old private-use
   markers are bare-identifier bytes now). Bare ref spellings
   no longer match the tail/head of a longer bare identifier
   (`mainé.T`, `Té`).

Pin: 17 echo shapes (5 unicode aliases, unicode trigger/index/
emoji index, sq alias/index/trigger/schema-qualified/temp,
sq ON+INSERT/FROM, sq JOIN/comma, sq UPDATE/DELETE with
canonical-untouched checks, literal/comment verbatim) +
reserved sq view preserved — ensure ×3 converges has=true,
aside snapshots stable, hint dropped, aside names unmangled,
aside echo, canonical delta 0, canonical insert does not fire
aside copy. Builder probe `f6/probe-pass9.mjs` 153/0 extra
shapes (no-AS/comma-second unicode+sq aliases, sq canonical
hint name, uppercase `'MAIN'.'T…'`, comment gaps, nested comma
sq, sq qualifiers, temp unicode trigger, schema-qualified sq
index, other-table sq hint preserved, select-list literals,
sq views on lookup/table names; `'temp'.T` in a main trigger
is SQLite-rejected at CREATE, unreachable).

Tests exact at head: server touched **59/59** (58 pass-8 basis +
1 pass-9 pin; world-physics + phase2-actions + inhabit +
client-config, `f6/pass9-server-tests.log`), frontend
panel+family+overnight **38/38** (`f6/pass9-fe-tests.log`),
ESLint changed clean, full-app tsc owed CI/memory (no frontend
files changed in pass 9).

Walk exact-final (unicode alias/index + single-quoted
trigger/refs/hint evil objects seeded on canonical, isolated
TEST DB `f6/devdata`): desktop 1440 **10/10** assertions (seed
build, panel not-checked over evil objects, people holds
7,848 N after repair, overflow 0, both triggers aside
detached, extra indexes aside unmangled, no echo rows
canonical, canonical table+indexes, row stored;
`f6/walk-pass9-run.log`). Fresh-load 390 separate process
**10/10** (`f6/walk-pass9-390-run.log`). Screenshots
`f6/screenshots-pass9/` 01–03 PNG+WebP viewed (desktop holds,
390 holds, no clipping). Console errors 5 on each run (401
auth-refresh noise). Servers stopped, ports 3000/5050 free,
next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 201,141 B sha256
`2728903f1cfb8878027726321316cc27ebcb3e2e0cd08f42f472d1edb18fabee`;
pass9 `f6-pass9.patch` 19,605 B sha256
`e89951518a85b2a683463ed019c55b545545edfa95b50c45e343ab6799a38b5b`;
both reverse-apply checked at head. Unity diff 0.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full
tsc CI, revision 0 + hash binding, child FK references
following a rebuild rename to the preserved aside.
Generational verdict starts F7.

## Pass 10 (2026-12-26) — Audit-9 migration-560 defect closed, ready defects-only re-audit

Head `4a59418d5c` (single backend commit) on pass-9 `180681df29`,
branch `local/wild-sweep-held-20261225`. Pass-10 diff 2 files
+208/−11 (`server/migrations/560_conkay_world_physics.js`,
`server/tests/conkay-world-physics.test.js`); cumulative F6
14 files +3,474/−52 vs base `93cfcda8b5`. Fail-before pin 0/1
(`f6/pass10-fail-before.log`, zero-gap `FROM'T'` echo missing
aside on pass-9 code).

Defect closed (migration 560 only, structural): SQLite needs no
separator before a quoted identifier or single-quoted spelling
and stored trigger SQL keeps the zero-gap form verbatim, but
every keyword→ref/ident gap in `rewriteDetached` required
whitespace/comments. Keyword gaps are now empty only before a
quoted / bracket / backtick / masked single-quoted token
(`gapZ`, plus `gapP` allowing zero before a parenthesized
factor), never before a bare word (which would merge into the
keyword): ON'T'/ON"T" abort triggers detach and converge,
FROM/JOIN/INSERT INTO/DELETE FROM/UPDATE zero-gap refs rewrite
aside (no canonical read/write/delete), `INDEXED BY'idx…'` /
`INDEXED BY"idx…'` hints drop, `AS'café'` aliases parse so the
hint after them drops, and `'T'INDEXED BY…` / `"T"INDEXED BY…`
ref-glued hints drop. Standalone ref matches (INDEXED BY,
qualifiers) split quoted-start vs bare-start guards: a
quoted-start ref may sit zero-gap after a keyword and is blocked
only by a preceding schema dot (comment-aware `refStartOk`, so
`other./*x*/"T"` stays other-schema); a bare-start ref keeps
the full identifier-tail guard. Literals and comments carrying
zero-gap text stay verbatim. Qualified INSERT/UPDATE/DELETE and
other-schema references inside triggers are SQLite-rejected at
CREATE, unreachable (probe-verified).

Pin: 18 echo shapes (zero-gap FROM in sq/dq/bracket/backtick/
paren forms, JOIN'T', INSERT INTO'T'/INTO"T", FROM'main'.'T',
UPDATE'T'/DELETE FROM'T' with canonical-untouched checks,
INDEXED BY'idx…'/BY"idx…" hints, AS'café'/AS"café" aliases,
'T'INDEXED/"T"INDEXED ref-glued hints, WHERE'T'.id qualifier,
literal/comment zero-gap text verbatim) + 5 zero-gap ON abort
forms (sq/dq/bracket/backtick/'main'.'T') — ensure ×3 converges
has=true, one stable snapshot, hint dropped, aside echo,
canonical delta 0, canonical insert does not fire aside copy,
preserved abort copy still aborts aside. Builder probe
`f6/probe-pass10.mjs` 173/0 extra shapes (temp zero-gap, comma
second factor, nested paren, UPDATE OR IGNORE'T', REPLACE/
INSERT OR IGNORE INTO'T', EXISTS/WHEN zero-gap, comment-then-
zero-gap, no-AS alias, bare alias after quoted ref, AS[café] +
INDEXED BY[idx…], extra evil index hint, other-table/Té guards,
literal+real-ref mix, unreachable qualified/other-schema).

Tests exact at head: server touched **60/60** (59 pass-9 basis +
1 pass-10 pin; world-physics + phase2-actions + inhabit +
client-config, `f6/pass10-server-tests.log`), frontend
panel+family+overnight **38/38** (`f6/pass10-fe-tests.log`),
ESLint changed clean, full-app tsc owed CI/memory (no frontend
files changed in pass 10).

Walk exact-final (zero-gap single/double-quoted evil triggers
seeded on canonical, isolated TEST DB `f6/devdata`): desktop
1440 **10/10** assertions (seed build, panel not-checked over
evil objects, people holds 7,848 N after repair, overflow 0,
both triggers aside detached, hints dropped, no echo rows
canonical, canonical table+indexes, row stored;
`f6/walk-pass10-run.log`). Fresh-load 390 separate process
**10/10** (`f6/walk-pass10-390-run.log`; its final console line
still read PASS9, script label fixed after the run, assertions
are pass-10). Screenshots `f6/screenshots-pass10/` 01–03
PNG+WebP viewed (desktop holds, 390 holds, no clipping).
Console errors 5 on each run (401 auth-refresh noise). Servers
stopped, ports 3000/5050 free, next-env.d.ts restored, tree
clean.

Patches: cumulative `f6.patch` 212,175 B sha256
`4b2efe09956d84e1b619fbde00ff2f82cd0d592b54cabdbe6570ff9df312b5f6`;
pass10 `f6-pass10.patch` 16,490 B sha256
`15d3c1de705e134bbadd4c2b598c5e192d01ae739cd3a0bd7df560677f3cfdbe`;
both reverse-apply checked at head. Unity diff 0.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full
tsc CI, revision 0 + hash binding, child FK references
following a rebuild rename to the preserved aside.
Generational verdict starts F7.

## Pass 11 (Audit-10 defects, migration 560 only)

Head `6636d3f0bc` (single backend commit) on pass-10
`4a59418d5c`, branch `local/wild-sweep-held-20261225`. Pass-11
diff 2 files +243/−12; cumulative F6 14 files +3,705/−52 vs
base `93cfcda8b5`. Fail-before pin 0/1
(`f6/pass11-fail-before.log`, `FROM"T""café"` aside copy threw
`no such table: …_squat560"café` — exact Audit-10 shape).

Defects closed, structural:

1. **Escaped-quote other-table ref whole-identifier** — a quoted
   canonical spelling must be the whole identifier. The spelling
   consumes the first quote of the escaped pair as its closing
   quote, so any quote char immediately after it (`"T""café"`,
   `` `T``café` ``, schema forms too) blocks the ref match in
   every position (FROM/JOIN/comma/qualifier/keyword/ON/
   INDEXED BY). Legit glued alias `FROM"T"café` still rewrites
   with hint dropped; single-quoted spelling was already masked
   whole. Pin: dq/bt zero-gap + spaced + schema FROM, JOIN +
   qualifier, comma, INSERT INTO / UPDATE / DELETE FROM other
   table — echo reads other-owner, writes land in the other
   table, canonical delta 0.
2. **UPSERT conflict-target arbiters on aside snapshot** —
   snapshot mirrors every unique constraint canonical actually
   carries (PK/UNIQUE autoindexes by columns incl. collate/desc,
   unique indexes incl. expression/partial via stored SQL),
   definitions captured once per ensure before the first extra
   object detaches (later snapshots keep arbiters whose index
   was itself detached earlier in the same ensure), plus
   canonical arbiters attempted (id; owner+idempotency_key
   partial) when columns exist. Each attempt best-effort:
   corrupt data already violating an arbiter (duplicate ids on
   a wrong-shape table) does not stop ensure converging.
   Arbiter names live under the snapshot name (no collision
   with the detached object's aside name, no sqlite_ reserved
   names). Pin: ON CONFLICT(id) / (owner_id, idempotency_key)
   DO UPDATE, DO NOTHING target + no-target, SELECT echo
   upsert. Probe `f6/probe-pass11.mjs` 18/0 extra (temp upsert,
   expression + COLLATE NOCASE + partial arbiters, dup-id
   corrupt convergence, dropped key index, qualifier other).
   Note: snapshot is now PK-faithful — pass5/pass6 UPDATE pins
   that inserted a duplicate 'old' id aside now fire via a
   probe row (assertions unchanged).

Tests exact at head: server touched **61/61** (60 pass-10 basis
+ 1 pass-11 pin; world-physics + phase2-actions + inhabit +
client-config), frontend panel+family+overnight **38/38**,
ESLint changed clean, full-app tsc owed CI/memory (no frontend
files changed).

Walk exact-final (escaped-quote other-table + upsert evil
triggers seeded on canonical, isolated TEST DB `f6/devdata`):
desktop 1440 **11/11**, fresh-load 390 separate process
**11/11** — panel not-checked over evil triggers, people holds
7,848 N after repair, overflow 0/390, both triggers aside
detached, other-table ref verbatim + upsert target kept in
aside copies, snapshots carry unique arbiters, no echo rows
canonical, canonical table+indexes, rows stored. Screenshots
`f6/screenshots-pass11/` 01–03 PNG+WebP viewed (desktop holds,
390 holds, no clipping). Console errors 5 on each run (401
auth-refresh noise). Servers stopped, ports 3000/5050 free,
next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 225,465 B sha256
`7c7c8d64b7fe74e613a0a87c218d0241e4677e3ef9a18da69ad1a66aeeb15e86`;
pass11 `f6-pass11.patch` 19,941 B sha256
`23506e7d8f44f887b04abf0e94f3340680bc545190cbf600696a69acd5126a5c`;
both reverse-apply checked at head. Unity diff 0.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full
tsc CI, revision 0 + hash binding, child FK references
following a rebuild rename to the preserved aside.
Generational verdict starts F7.

## Pass 12 (Audit-11 defect, migration 560 only)

Head `12df1b2060` (single backend commit) on pass-11
`6636d3f0bc`, branch `local/wild-sweep-held-20261225`. Pass-12
diff 2 files +322/−16; cumulative F6 14 files +4,011/−52 vs
base `93cfcda8b5`. Fail-before pin 0/1
(`f6/pass12-fail-before.log`, echo snapshot gained the attempted
owner/key arbiter — exact Audit-11 shape).

Defect closed, structural: attempted canonical arbiters (id;
owner+idempotency_key partial) are added to an aside snapshot
only when the detached trigger actually needs that arbiter to
fire — an `ON CONFLICT` target on the canonical table matching
it (`neededAttemptedArbiters`: statement-split on masked
tokens, `INSERT INTO <canonical ref>` in the same statement,
balanced-paren target, columns normalized for quoting /
COLLATE BINARY / ASC / DESC / reversed key order; key arbiter
only for a canonical-equivalent target predicate — reversed /
weaker / stronger / absent predicates throw aside as they did
on canonical, untightened). Actual canonical constraints keep
mirroring everywhere (pass11); plain echo / REPLACE /
INSERT OR IGNORE / other-table-upsert / extra-index snapshots
gain no attempted arbiter. Single-quoted conflict target is a
literal expression, not a column, and attempts nothing.
Canonical-ref pattern extracted to `refKit` shared with the
detach rewrite (same quoting/schema/zero-gap forms). Pin:
14 trigger shapes + extra-index snapshot + multi-extra
(echo untightened beside upsert arbitered in one ensure),
ensure ×3 converges has=true, snapshots stable, aside echo /
upsert fires, canonical delta 0. Builder probe
`f6/probe-pass12.mjs` 103/0 extra (zero-gap/comment/bracket/
backtick upsert forms, predicate variants, COLLATE NOCASE /
expression / other-table / escaped-other targets attempt
nothing, extra unique index actual-mirrored only; schema-
qualified and WITH…INSERT trigger bodies are SQLite-rejected
at CREATE, unreachable). Probe-pass11 rerun 18/0.

Tests exact at head: server touched **62/62** (61 pass-11 basis
+ 1 pass-12 pin; world-physics + phase2-actions + inhabit +
client-config), frontend panel+family+overnight **38/38**,
ESLint changed clean, full-app tsc owed CI/memory (no frontend
files changed).

Walk exact-final (key index dropped + echo duplicate owner/key
+ key-upsert evil triggers seeded on canonical, isolated TEST
DB `f6/devdata`): desktop 1440 **13/13**, fresh-load 390
separate process **13/13** — panel not-checked over evil
triggers, people holds 7,848 N after repair, overflow 0/390,
both triggers aside detached, echo snapshot unique cols `[id]`
only (no attempted key arbiter), upsert snapshot carries
owner/key + id, echo duplicate owner/key lands aside, key
upsert fires aside, no echo rows canonical, canonical
table+indexes, rows stored. Honesty: first 390 run failed a
walk-script bug (`find` returned the desktop run's aside
trigger, probe row already present) — fixed to latest aside +
unique probe id, both walks rerun clean with final script.
Screenshots `f6/screenshots-pass12/` 01–03 PNG+WebP viewed
(desktop + 390 holds, no clipping). Console errors 5 on each
run (401 auth-refresh noise). Servers stopped, ports 3000/5050
free, next-env.d.ts restored, tree clean.

Patches: cumulative `f6.patch` 242,521 B sha256
`ccfd3d9e1d2e5da8ebaafa9d66a505b5c54d1859576c6443e51b829026b5cd41`;
pass12 `f6-pass12.patch` 22,421 B sha256
`bcb557977157cd364239a6ae42f87f143b47f9d6e9929ec268f5ebfbf384d8b9`;
both reverse-apply checked at head. Unity diff 0.

Seams unchanged: Claude strength/combinations/other-players/
collapse-art/GLB naming, unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live brains offline, full
tsc CI, revision 0 + hash binding, child FK references
following a rebuild rename to the preserved aside.
Generational verdict starts F7.
