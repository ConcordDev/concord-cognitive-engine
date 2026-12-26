# F6 independent re-audit 8 — Real physics in Concordia web (Pass 8)

**Verdict: trust it — small Pass 9 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `52a1d7303f`; probes scratch only
(`f6-audit8-tmp/probe.mjs`, `probe2.mjs`, `probe3.mjs`),
workspace TMPDIR. No push/PR/merge/deploy/Tailscale/deletion.
Unity diff zero.

## Reruns exact

- Server touched **58/58** (world-physics incl. pass8 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 8).
- Cumulative diff 14 files +3,059/−52; pass8 diff 2 files
  +92/−1. `f6.patch` 189,187 B sha `4983f33c…22e8f2`,
  `f6-pass8.patch` 6,409 B sha `4674ba05…63586`, both
  reverse-apply OK, diff-check clean, Unity name grep 0.
  Fail-before 0/1 log matches (escaped-quote alias kept the
  INDEXED BY hint on pass-7 code).
- Walk desktop 10 ASSERT PASS, fresh-390 separate process
  10/10, screenshots-pass8 viewed (desktop + 390 holds,
  "passed the checks we ran", 7,848 N stated, no clipping).
  The named first-desktop walk-script filter bug is in the
  handoff record; the rerun log is clean.
- Safe/certified/guaranteed grep over panel/lib/migration: clean.

## Audit-7 defects closed, re-executed

Independent probes executed the pass-8 shapes plus adjacent
identifier spellings. Every material fail is a Pass-9 address
below; three probe-1 expectation errors are not defects
(alias text itself contains "INDEXED BY" four times while the
real hint dropped and firing echoed aside; temp snapshot
lives in the temp schema, stable 1/1 there; literal/comment
text containing INDEXED BY is preserved verbatim while the
real hint dropped).
- Escaped-quote alias/index/trigger: only-quote, leading-quote
  and trailing-quote identifiers in both quoting forms,
  INDEXED BY name itself escaped, schema-qualified and
  comment-gap escaped trigger names, schema-qualified /
  unique / expression escaped indexes, temp escaped
  trigger+alias, aside-name collision suffix unmangled:
  ensure converges has=true, snapshots stable, hint dropped,
  firing echoes aside, canonical delta 0, canonical insert
  does not fire the aside copy.
- Alias containing comment/semicolon/newline text, bracket
  alias/index/trigger, NOT INDEXED, schema-qualified ref,
  JOIN and nested-comma escaped alias: all detach and echo
  aside. Literal/comment contents preserved verbatim.
- Fresh setting variants: only exact `"1"` on
  (unset/empty/0/true/`"1 "`/`"01"` all off).
  Forgery/wind/owner suite pins green in the 58 rerun.
- Unreachable, verified: a temp index cannot be created on
  the non-temp canonical table; INDEXED BY on UPDATE/DELETE
  inside a trigger is rejected by SQLite; dollar-start bare
  alias is a syntax error; a single-quoted qualifier
  (`'T'.id`) never resolves, canonical or aside.

## Pass-9 defects, executed (migration 560 shape, remaining addresses)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. Two identifier-spelling classes the
detach rewrite still does not speak:

1. **Bare identifiers are ASCII-only in `IDENT`** — SQLite
   bare identifiers also carry bytes ≥ 0x80, so
   `AS café / élan / cafe◌́ / 表 / 🚀 INDEXED BY
   idx_world_physics_lookup` (also no-AS and comma-second
   forms) keeps the hint on the aside copy; firing throws
   `no such index: idx_world_physics_lookup`, echo missing.
   Worse at object level: extra trigger `echoévil` and extra
   indexes `idxévil` / `idx🚀` make ensure itself throw
   `near "évil": syntax error` (rename matches only the ASCII
   prefix, leaving the rest glued to the quoted aside name);
   has=false, snapshots accumulate, never converges.
2. **Single-quoted identifier spelling is absent from
   `IDENT`, the mask, and the canonical-ref pattern** —
   SQLite accepts it in identifier positions, and every
   position breaks differently:
   - alias `AS 'a''b'` (+ no-AS, comma-second) keeps the
     INDEXED BY hint; firing throws `no such index`.
   - extra index `'idx''evil'` / trigger `'echo''x'`
     (incl. schema-qualified and temp forms): rename matches
     nothing, ensure throws `index/trigger … already exists`,
     never converges.
   - reserved-name view `'idx_world_physics_lookup'`
     (canonical index dropped first): ensure "succeeds" by
     dropping the squat — definition not preserved aside.
   - canonical refs spelled `'conkay_world_physics_results'`
     / `'main'.T` / `'main'.'T'` in ON target, INSERT INTO,
     FROM, JOIN, comma factor, UPDATE and DELETE bodies are
     not rewritten: ON stays live on canonical (has=false,
     snapshot per ensure), INSERT/UPDATE write canonical,
     DELETE deletes the canonical row, FROM/JOIN/comma read
     canonical so the echo never lands aside.

Fix structurally: `IDENT` bare alternative admits SQLite's
non-ASCII identifier bytes and a single-quoted alternative
allows doubled-quote escapes (`'(?:[^']|'')+'`), covering
alias, index-name and object-rename matches; the tokeniser
bare-word alternative likewise. In `rewriteDetached`, a
masked single-quoted token in an identifier position (alias,
INDEXED BY name, ON/keyword/comma ref) is an identifier
spelling — canonical-ref placeholders rewrite only when the
saved text resolves to main/temp/table, so string literals
and comments stay verbatim and other tables stay untouched.
Pins fail-before/pass-after: unicode/combining/CJK/emoji
alias+trigger+index, single-quoted alias/index/trigger/view
and ON/body refs, ensure converges has=true, aside stable
and preserved, firing echoes aside with canonical delta 0,
no throw from ensure or firing.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 9 = migration defects above only, defects-only re-audit.
Generational verdict starts F7.
