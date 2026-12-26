# F4 Lab notebook — independent re-audit 6 (Pass 6 defect + fresh)

**Verdict: trust it — small Pass 7, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `5ced604d34`, probes scratch only
(`f4-audit6-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **67/67** (notebook 23/23 within).
- Frontend Notebook **7/7**. ESLint changed clean both sides
  (1 pre-existing ResearchDesk set-state warning). Scoped tsc
  clean; full tsc owed CI/memory.
- Pass-6 diff 2 files +120/−6 exact; cumulative F4 10 files
  +1,947/−5 exact. `f4.patch` 116,750 B sha256 `1a6ea790…cd11`,
  `f4-pass6.patch` 9,450 B sha256 `91eaebd3…a7fa`, both
  reverse-apply OK. Fail-before log matches pass6 pin 0/1,
  fullwidth host pending on pass-5 code.
- Walk reconciles 17/17 (`f4/walk-pass6.out`): 10 normalization
  shapes declined, Dr. Smith + version 3.1.2 + 100.5 degrees +
  3:2 ratio pending, overflow 1440/390, phone ::1 declined +
  Dr. Smith pending, console 10×401 named. Screenshot
  `03-decline-pending-390.webp` viewed: title pending with
  not-promised copy, ::1 decline reason visible, no clipping.
- Safe/certified/selling grep on pass-6 diff clean.

## Audit-5 defect closed, re-executed

Independent probe **63 pass / 4 fail** on counted set; the 4
"fails" are auditor expectation errors, not defects —
`secret∕file` / `secret／file` / `secret＼file` normalize to
word/word single-slash shapes, which the legit set intentionally
pends (`and/or`, `heat/cooling`, plain `secret/file` pending;
`secret/file.txt` declines), and backtick `` `HOME`/secret `` is
not a plain env start. Exploratory shapes reported below.

- **Audit-5 defect closed:** fullwidth host, bare `::1`, octal
  `0177.0.0.1`, short `127.1`, hex-dotted `0x7f.0.0.1`, encoded
  `..%2f` / `%2e%2e/`, semicolon `..;/`, collapsed `....//`,
  `$(HOME)/secret` all declined, suite + walk + probe.
- **Builder extras verified declined:** fullwidth scheme, percent-
  encoded scheme, encoded `@`/host-dot, double-encoded traversal,
  encoded/fullwidth semicolon, overlong slash/backslash bytes,
  `fe80::1%25eth0`, full IPv6, numeric 8-group, `0x7f.1`,
  `127.000.1`, `192.168.1`, trailing-dot host, `${HOME:-/}`,
  homoglyph labels, small-form `@`, one-dot-leader host.
- **Legit pending held:** Dr. Smith, version 3.1.2 / 127.1-as-
  version, 100.5 degrees, 3:2 ratio, 1.6 versus 0.8, ½ fraction,
  50% prose, dotted date 2026.12.25, 12:30, ellipsis, e.g., U.S.,
  kg/m3, and/or, heat/cooling, 1/2, dates, No. 5, approx.,
  17.4.0-rc1, ligature, m².
- **Fresh sample holds.** Private plant absent list deep scan,
  get `not_found`; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in
  list incl. version-suffix corrupt row; check-myself throwing
  run → couldnt_test_now, claim untouched; ask-first suggest/
  check classified, read null. Migration 558 index squatted on
  another table repaired has=true, ensure idempotent. Panel
  stale/loading/Showing-X-of-Y code verified.

## Pass-7 defects (small, executed)

1. **Invisible format characters break host/path grammar.**
   `secret\u200b.technology`, `secret.\u200btechnology`,
   `secret\u200d.technology`, `secret\u00ad.technology`
   (soft hyphen), `secret\u2060.technology` (word joiner) and
   `.. \u200b/secret/file` all pending — same normalization
   class as audit 5, plain paste shapes. Strip Unicode format
   characters (Cf) in the link normalizer only (question text
   and counting untouched); pin host + traversal shapes.
   Spaced command substitution `$( HOME )/secret` also pending
   while `$(HOME)/secret` declines — same env-start grammar.
2. **Numeric grammar over-declines legit numbers.** Pass-6
   short-form signal is too broad and four-label form ignores
   the unit/version exception:
   - `version 1.2.3.4` and `10.0.0.5 degrees` declined — four
     numeric labels return address before version/unit check;
   - dotted dates `31.12.2026` and `12.25.2026` declined while
     `2026.12.25` pends — date exception is YMD-only;
   - two-label measurements `100.200 hotter…` and
     `192.168 change…` declined with no unit/version beside
     them (reserved-first / 100+ signal alone).
   Fix: version/unit exception applies to four-label form,
   dotted-date exception covers DMY/MDY orders, two-label
   short form needs a stronger address signal than reserved
   first octet / 100+ alone — while `127.1`, `192.168.1`,
   octal/hex forms and plain IPv4 keep declining, and the
   legit pending set above stays pending.

## Trivial/seams named, not looped

Quadruple percent-encoding (bounded decode is named design),
`%u2215` legacy encoding, unicode separator glyphs in
word/word shapes (legit slash class), backtick env shape,
extra letter folds ø/đ/ł/þ; ZWJ grapheme counting; Kay
unwalked brains offline; live cycle/real DTU seeded TEST;
real-engine check unproven here mocked pins; full tsc CI;
signed-in reading named choice; planted-DTU store-existence
Claude seam.

Pass 7 = defects 1–2 only, walk invisible-format declines +
version/date/measurement pending desktop + fresh 390,
defects-only re-audit. Generational verdict starts F5.
