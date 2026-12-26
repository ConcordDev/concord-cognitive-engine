# F4 Lab notebook — independent re-audit 3 (Pass 3 defects + fresh)

**Verdict: trust it — small Pass 4, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `8f699f40f8`, probes scratch only
(`f4-audit3-tmp/probe.mjs`), no push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **64/64** (notebook 20/20 within), workspace TMPDIR.
- Frontend Notebook **7/7**. ESLint changed server + frontend clean.
  Scoped tsc clean per handoff; full tsc owed CI/memory.
- Pass-3 diff 5 files +160/−18 exact; cumulative F4 10 files
  +1,677/−5 exact. `f4.patch` 102,690 B sha256 `8f3e28d3…7095e3`,
  `f4-pass3.patch` 16,678 B sha256 `fa325506…2162`, both
  reverse-apply OK. Fail-before logs match server 0/3, frontend 0/1.
- Walk reconciles 14/14 (`f4/walk-pass3.out`): fresh empty no stale
  label, stale-empty labelled desktop + fresh 390, 8 link/path
  shapes declined, decimal + version pending, overflow 1440/390,
  console 14×401 named, rerun/scroll-fix honesty in handoff.
  Screenshot `01-stale-empty.webp` viewed: stale label visible above
  "None yet", entries real with supported/refuted stamps.
- Safe/certified/selling grep on pass-3 diff clean.

## Audit-2 defects mostly closed, re-executed

Independent probe **79 pass / 6 fail**; every fail is the Pass-4
defect below.

- **Version suffix closed.** Token suffixes drop: `1.0-SECRETmodel`,
  `1.0+SECRETbuild`, `v2-SECRET`, `1.0-rcSECRET`, `1.0-alphaSECRET`,
  `1.0-dev-SECRET`, `1.0-preview-SECRET`, `1.0-RC1-SECRET`,
  `1.0-rc1+SECRET`, `1.0-buildSECRET123`, over-length numeric suffix;
  no SECRET in list/get deep scan. Retained exact: `17.4.0-rc1`,
  `2.0.0-alpha.2`, `2.0.0-beta+build.7`, `2.0-dev20261225`,
  `2.0-preview3`, `3.1.2`, `v2.0`, `1.0-rc.1`, `1.0-BETA2`.
- **Link core closed.** Audit-2 eight shapes all declined
  (dotted any-TLD, spaced host, email no-TLD, Unix, Windows
  backslash, UNC, localhost:port, IPv4) plus extras `hxxp://`,
  `ftp://` dotted host, host:port, `a@b.co`. Legit decimal
  `1.6 versus 0.8`, version `3.1.2`, percent decimals, `100.5`,
  `3.14159` stay pending.
- **Migration truth closed.** All four index names squatted on
  another table: migrate no-throw, `hasNotebookTables` true, ensure
  idempotent. Wrong-shape unique `idx_notebook_checks_claim`
  has=false, ensure repairs true. Rows preserved through squat
  repair (1 question row intact, has=true).
- **Panel stale-empty closed.** Code: entries stale is
  `error && entries !== null` with label in empty branch; questions
  empty branch renders stale label above "None yet". Screenshot
  viewed label visible; walk phone leg labelled too.
- **Fresh sample holds.** Private plant absent list deep scan,
  get `not_found`; counts total 2 = supported 1 + couldnt 1,
  refuted 0; failed label couldn't-be-tested never refuted;
  ask-first suggest/check set, list/get null.

## Pass-4 defect (small, executed)

1. **Link/path structural detection still has shape holes.**
   Pending executed, all should decline under the stated
   links-not-accepted rule:
   - scheme link `file:///etc/passwd` (only http/www/mailto schemes
     are named; any `scheme://` is a link);
   - Windows forward-slash path `C:/secret/file` (backslash form
     declines, slash form does not);
   - defanged host `secret[.]technology`;
   - unicode-dot host `secret。technology` (ideographic full stop);
   - home path `~/secret/file`;
   - relative path `../secret/file`.
   Audit-2's fix direction was structural, not enumerating shapes;
   these are the same host/path class at new addresses. Fix
   structurally: any `scheme://`, drive-letter `X:/` or `X:\`,
   `~/` and `../` path starts, defanged `[.]`/`(.)` and unicode
   dot variants normalized before host detection. Pins must keep
   legit pending: decimals, versions, fractions (`1/2 load`),
   `and/or`-style single-slash words, dates — no over-decline of
   ordinary questions.

## Trivial/seams named, not looped

Extra letter folds ø/đ/ł/þ; ZWJ grapheme counting; Kay unwalked
brains offline; live cycle/real DTU seeded TEST; real-engine check
unproven here mocked pins; full tsc CI; signed-in reading named
choice; planted-DTU store-existence Claude seam.

Pass 4 = defect 1 only, pins fail-before/pass-after incl. legit
pending shapes, walk link/path declines desktop + fresh 390,
defects-only re-audit. Generational verdict starts F5.
