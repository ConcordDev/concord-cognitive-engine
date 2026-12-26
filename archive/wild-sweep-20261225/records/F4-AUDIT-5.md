# F4 Lab notebook — independent re-audit 5 (Pass 5 defects + fresh)

**Verdict: trust it — small Pass 6, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `4d936a6a90`, probes scratch only
(`f4-audit5-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **66/66** (notebook 22/22 within).
- Frontend Notebook **7/7**. ESLint changed clean. Scoped tsc
  clean; full tsc owed CI/memory.
- Pass-5 diff 2 files +122/−13 exact; cumulative F4 10 files
  +1,833/−5 exact. `f4.patch` 110,683 B sha256 `c5a74237…2fa5`,
  `f4-pass5.patch` 9,644 B sha256 `c997c0ca…be98`, both
  reverse-apply OK. Fail-before log matches pass5 pin 0/1,
  `javascript:alert(1)` pending on pass-4 code.
- Walk reconciles 14/14 (`f4/walk-pass5.out`): 7 scheme/defanged/
  IP/path shapes declined, Dr. Smith + Prof. Johnson + colon-space
  + ratio pending, overflow 1440/390, phone javascript: declined
  + Dr. Smith pending, console 10×401 named. Screenshot
  `03-decline-pending-390.webp` viewed: title pending with
  not-promised copy, javascript decline reason visible, no
  clipping.
- Safe/certified/selling grep on pass-5 diff clean.

## Audit-4 defects closed, re-executed

Independent probe **92 pass / 8 fail** (100 checks); every fail is
the Pass-6 defect below. One auditor fixture correction (claims
table name/schema) before the counted run.

- **Audit-4 defect 1 closed:** scheme-colon `javascript:` /
  `data:` / `tel:` / `magnet:` / `https:secret`, word dot/at,
  middle/bullet dots, underscore host, bracket IPv6, hex/decimal
  IPv4, `~secret/` / `/secret` / drive-relative / root-backslash /
  env-var path starts all declined, suite + walk + probe.
- **Builder extras verified declined:** `vbscript:`, `file:/`,
  `urn:isbn:`, `sms:`, `about:`, `blob:`, `secret [dot]`,
  `secret(at)host`, `secret (at) host (dot)`, `www.` host,
  host/path, `user:pass@host`, spaced host, `fe80::1`,
  `[v1.fe80::a+en1]`, `~root/`, UNC `\\server\share`,
  `$env:HOME/`, `%HOME%/`.
- **Audit-4 defect 2 closed, no over-decline:** Dr./Prof./St./
  Mr./Mrs./Ms. + capitalized pending, suite + walk + probe;
  probe extras Gen./Sen./Gov./Rev./Hon./Capt./Lt./Col./Sgt./Fr./
  Ave./Blvd. and Mt./Ft. also pending. Legit set held: time,
  ratio, colon-space prose, decimal, version, fraction, and/or,
  date, e.g., U.S., kg/m3, 50/50, heat/cooling, approx., No. 5,
  AC/DC, W/m2K, N·m, kg·m/s, kW ratio, Fig./Eq./Vol./vs.,
  `Result:` prose, pH colon, x:y ratio, `17.4.0-rc1` pending.
- **Fresh sample holds.** Private plant absent list deep scan,
  get `not_found`; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in
  list (incl. version-suffix `1.0-SECRETmodel` corrupt row);
  failed group couldnt; check-myself fresh verdict compared,
  claim untouched; throwing run → couldnt_test_now recorded
  stands; ask-first suggest/check classified, read null.
  Migration 558: all four index names squatted on another table
  repaired has=true, ensure idempotent each.

## Pass-6 defect (small, executed)

1. **Link/path normalization holes pending.** Same host/path class
   as audits 1–5 at new addresses, plain paste shapes:
   - fullwidth host `ｓｅｃｒｅｔ．ｔｅｃｈｎｏｌｏｇｙ` pending
     (NFKC-normalize before host detection);
   - bare IPv6 `::1` pending (bracketed and `fe80::1` decline);
   - numeric IPv4 forms `0177.0.0.1` (octal), `127.1` (short),
     `0x7f.0.0.1` (hex-dotted) pending, while plain `127.0.0.1`
     declines — pin against version/decimal legit set so
     `3.1.2` / `1.6` stay pending;
   - encoded traversal `..%2fsecret/file`, `%2e%2e/secret/file`,
     `..;/secret/file`, `....//secret/file` pending
     (percent-decode path segments / collapse dot segments
     before path-start grammar);
   - env command-substitution `$(HOME)/secret` pending
     (`$HOME/`, `${HOME}/`, `$env:HOME/`, `%HOME%/` decline).
   Fix structurally in the normalizer, pins fail-before/pass-after
   incl. legit pending set above.

## Trivial/seams named, not looped

Extra letter folds ø/đ/ł/þ; ZWJ grapheme counting; Kay unwalked
brains offline; live cycle/real DTU seeded TEST; real-engine check
unproven here mocked pins; full tsc CI; signed-in reading named
choice; planted-DTU store-existence Claude seam.

Pass 6 = defect 1 only, walk normalization declines + title/legit
pending desktop + fresh 390, defects-only re-audit. Generational
verdict starts F5.
