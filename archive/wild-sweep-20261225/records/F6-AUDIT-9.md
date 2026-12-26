# F6 independent re-audit 9 — Real physics in Concordia web (Pass 9)

**Verdict: trust it — small Pass 10 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `180681df29`; probes scratch only
(`f6-audit9-tmp/probe.mjs`, `probe2.mjs`, `probe3.mjs`),
workspace TMPDIR. No push/PR/merge/deploy/Tailscale/deletion.
Unity diff zero.

## Reruns exact

- Server touched **59/59** (world-physics incl. pass9 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 9).
- Cumulative diff 14 files +3,277/−52; pass9 diff 2 files
  +243/−25. `f6.patch` 201,141 B sha `2728903f…abee`,
  `f6-pass9.patch` 19,605 B sha `e8995151…a38b5b`, both
  reverse-apply OK, diff-check clean, Unity name grep 0.
  Fail-before 0/1 log matches (café alias kept the INDEXED BY
  hint on pass-8 code).
- Walk desktop 10 ASSERT PASS, fresh-390 separate process
  10/10, screenshots-pass9 viewed (desktop + 390 holds,
  "passed the checks we ran", 7,848 N stated, no clipping).
- Safe/certified/guaranteed grep over panel/lib/migration: clean.

## Audit-8 defects closed, re-executed

Independent probes (340 pass / 4 fail in probe 1, of which 1 is
an auditor expectation error — sq alias `'INDEXED BY x'` text
itself contains the words while the real hint dropped and firing
echoed aside, sql-checked in probe 2; the other 3 are the
Pass-10 address below):
- Unicode bare aliases beyond the builder set (CAFÉ, `a$b`,
  `_é`, ZWJ emoji, Hebrew, Devanagari, NBSP-inside, Greek, ß):
  hint drops, echo aside, canonical delta 0, stable snapshots.
- Mixed quoting schema/table (`"main".'T'`, `'main'."T"`,
  `[main].'T'`, `main.'T'`, `'main'.\`T\``), sq+unicode trigger
  (`'écho''x'`), sq schema-qualified trigger name, sq unicode
  extra index hint, sq alias named `'main'`, temp sq trigger:
  all detach and echo aside.
- Body forms with sq refs: REPLACE INTO, INSERT OR IGNORE INTO,
  UPDATE, DELETE (canonical `old` row intact), EXISTS subquery,
  nested-paren sq comma factors: detach, delta 0.
- Literals/comments verbatim: table-name literal in select list,
  escaped-quote literal containing `FROM T -- x`, comment
  containing sq table text, control chars in quoted alias and in
  literal (placeholder collision handling): preserved, real refs
  still rewrite.
- Other table with unicode tail (`Té`): ref not rewritten, echo
  reads the other table aside. Reserved-name sq views on table /
  lookup / key names: preserved aside, converge, insert works.
- Setting variants fresh: only exact `"1"` on
  (unset/empty/0/true/`"1 "`/`" 1"`/`"01"`/TRUE/yes all off).
  Forgery/wind/owner suite pins green in the 59 rerun.
- Zero-gap object rename is fine: `CREATE TRIGGER'echo'`,
  `CREATE INDEX'idxévil'`, `CREATE VIEW'T'` all rename aside
  unmangled (SQLite normalizes stored SQL there).

## Pass-10 defects, executed (migration 560 shape, remaining address)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. One root cause: every keyword→ref/ident
gap in `rewriteDetached` requires whitespace/comments (`gap`),
but SQLite needs no separator before a quoted identifier or
single-quoted spelling, and stored trigger SQL keeps the
zero-gap form verbatim:

- `FROM'T'` / `FROM"T"` / `FROM[T]` / ``FROM`T` ``,
  `JOIN'T'`: ref not rewritten, aside copy reads canonical,
  echo missing aside.
- `INSERT INTO'T'` / `INSERT INTO"T"`: aside copy writes
  canonical rows (delta +1). `DELETE FROM'T'` deletes the
  canonical row. `UPDATE'T'` not rewritten (sql-checked).
- `ON'T'` abort trigger: stays live on canonical, has=false
  forever, a fresh snapshot per ensure, firing throws.
- `INDEXED BY'idx…'` / `INDEXED BY"idx…"`: hint never drops,
  firing the preserved copy throws `no such index`.
- `AS'café'` alias: hint after it never drops, same throw.

Fix structurally: allow a zero gap where the following token
is a quoted identifier / masked single-quoted spelling (ref,
hint name, alias) — keyword gaps become optional only before
`"`, `` ` ``, `[`, or a lit placeholder, never before a bare
word (which would merge into the keyword). Pins
fail-before/pass-after: zero-gap FROM/JOIN/INSERT/DELETE/
UPDATE/ON in sq+dq forms, INDEXED BY zero-gap hint, AS zero-gap
alias; ensure converges has=true, snapshots stable, echo
aside, canonical delta 0, no throw from ensure or firing.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 10 = migration defect above only, defects-only re-audit.
Generational verdict starts F7.
