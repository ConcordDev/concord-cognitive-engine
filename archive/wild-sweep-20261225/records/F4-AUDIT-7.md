# F4 Lab notebook — independent re-audit 7 (Pass 7 defects + fresh)

**Verdict: trust it — small Pass 8, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `53a8418599`, probes scratch only
(`f4-audit7-tmp/probe.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **68/68** (notebook 24/24 within), single run.
- Frontend Notebook **7/7**. ESLint changed clean both sides
  (1 pre-existing ResearchDesk set-state warning). Scoped tsc
  clean; full tsc owed CI/memory.
- Pass-7 diff 2 files +84/−18 exact; cumulative F4 10 files
  +2,013/−5 exact (base F3 head `3a1feb5050`). `f4.patch`
  120,091 B sha256 `126cd5c4…55ab`, `f4-pass7.patch` 9,127 B
  sha256 `20778ae7…d994`, both reverse-apply OK. Fail-before log
  matches pass7 pin 0/1, `secret\u200b.technology` pending on
  pass-6 code.
- Walk reconciles 15/15 (`f4/walk-pass7.out`): 7 declines
  (invisible-format host ×3, invisible traversal, spaced
  `$( HOME )`, `127.1`, `192.168.1`), version 1.2.3.4 +
  10.0.0.5 degrees + 31.12.2026 + 100.200 + 192.168 pending,
  overflow 1440/390, phone invisible host declined + 12.25.2026
  pending, console 10×401 named. Screenshot
  `03-decline-pending-390.webp` viewed: date pending with
  not-promised copy, decline reason visible, no clipping.
- Safe/certified/selling grep on pass-7 diff clean.

## Audit-6 defects closed, re-executed

Independent probe **69 pass / 4 fail**; every fail is a Pass-8
defect below.

- **Defect 1 closed:** audit-6 six (`secret\u200b.technology`,
  `secret.\u200btechnology`, `secret\u200d.technology`,
  `secret\u00ad.technology`, `secret\u2060.technology`,
  `.. \u200b/secret/file`) and spaced `$( HOME )/secret` +
  `${ HOME }/secret` all declined, suite + walk + probe.
  Extras declined: BOM/isolate/Mongolian-vowel-separator/
  Arabic-letter-mark/tag-char hosts, Cf inside scheme
  (`java\u200bscript:`), Cf env (`$\u200bHOME/`,
  `$(HO\u200bME)/`), Cf defanged, Cf numeric (`127\u200b.1`),
  lowercase env, lowercase `%home%`.
- **Defect 2 closed:** `version 1.2.3.4`, `10.0.0.5 degrees`,
  DMY/MDY/YMD dotted dates, `100.200`, `192.168` pending;
  bare `10.0.0.5`, quad-with-port, `127.1`, `0x7f.1`,
  `192.168.1`, octal/hex quads, `8.8.8.8`, `255.255.255`
  declined. Fresh pending held: `version 10.0.0.5`,
  `10.0.0.5°C`, `10.0.0.5K`, `10.0.0.5 Pa`, `v1.2.3.4`,
  short DMY/YMD dates, `1.2.3`, `10.1`, `172.16`,
  `version 127.1`, `127.1 degrees`.
- **Legit set held + text untouched:** Dr. Smith, version
  3.1.2, 100.5 degrees, 12:30, 3:2, 1.6 versus 0.8, e.g.,
  ZWJ/ZWNJ inside a legit word pending, and the stored
  question returns byte-identical incl. the Cf character —
  stripping is normalizer-only as claimed.
- **Fresh sample holds.** Private plant absent list deep scan,
  get refused; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in
  list incl. version-suffix corrupt row; check-myself throwing
  run → couldnt_test_now, claim count untouched; ask-first
  suggest/check classified, notebook-list/get null. Migration
  558 index name squatted on another table: has=false, ensure
  repairs has=true, second ensure idempotent. Panel
  stale/loading/Showing-X-of-Y code verified.

## Pass-8 defects (small, executed)

1. **Mn invisibles break host grammar, same class as audit 6.**
   `secret\ufe0f.technology` (variation selector) and
   `secret\u034f.technology` (combining grapheme joiner)
   pending — Cf strip does not cover the Mn invisible marks.
   Strip variation selectors (U+FE00–FE0F, U+E0100–E01EF) and
   U+034F in the link normalizer only; pin host shapes, legit
   combining-mark prose stays pending.
2. **Command substitution with an argument slips env grammar.**
   `$(echo HOME)/secret` pending while `$(HOME)/secret` and
   spaced `$( HOME )/secret` decline — the env-start pattern
   allows one token inside `$(…)`. Allow multi-token command
   substitution before the slash; pin decline, colon/ratio/
   legit prose pending.
3. **Version exception is colon-blind.** `the version:
   1.2.3.4` declined while `version 1.2.3.4` pends — the
   before-token check requires "version" immediately before
   the number. Allow `version:` / `version =` separators;
   bare quad and quad-with-port keep declining.

## Trivial/seams named, not looped

Two-label private forms (`10.1`, `172.16`) pending is the
audit-6 decimal ruling working as decided, not a hole;
quadruple percent-encoding (bounded decode named), `%u2215`,
unicode separator word/word, backtick env, letter folds
ø/đ/ł/þ, ZWJ grapheme counting; Kay unwalked brains offline;
live cycle/real DTU seeded TEST; real-engine check unproven
here mocked pins; full tsc CI; signed-in reading named
choice; planted-DTU store-existence Claude seam.

Pass 8 = defects 1–3 only, walk invisible-Mn + cmd-subst
declines and version-colon pending desktop + fresh 390,
defects-only re-audit. Generational verdict starts F5.
