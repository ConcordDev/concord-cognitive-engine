# F4 Lab notebook — independent re-audit 2 (Pass 2 defects-only + fresh)

**Verdict: trust it — small Pass 3, then F5. Not quite generational yet;
nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `bd4bcca9a3`, probes scratch only
(`f4-audit2-tmp/probe.mjs`), no push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **61/61** (notebook 17/17 within), workspace TMPDIR.
- Frontend Notebook **6/6**. ESLint changed files 0 errors. Scoped tsc
  clean; full tsc owed CI/memory.
- Pass-2 diff 5 files +208/−37 exact; cumulative F4 10 files
  +1,535/−5 exact. `f4.patch` 96,305 B sha256 `06cab8e8…2267`,
  `f4-pass2.patch` 26,464 B sha256 `6ea45abf…d34`, both
  reverse-apply OK. Fail-before logs match server 0/3, frontend 0/2.
- Walk reconciles 11/11 (`f4/walk-pass2.out`): questions loading not
  None-yet, Showing 20 of 28 → 28 of 28, corrupt claim sanitized,
  bare domain declined, ß saved / ss duplicate once, emoji counter
  code points, 200-emoji pending, desktop overflow 1440, fresh 390
  pagination + Show more overflow 390, 4 screenshots viewed,
  console 10×401 named.

## Audit-1 defects mostly closed, re-executed

Independent probe 25 pass / 18 fail; fails resolve to Pass-3 defects
below plus named trivial residue. Cross-process suggest duplicate
separately executed: two processes, one row, second
`alreadySuggested`.

- **Status/subject closed.** Corrupt/case/empty statuses aggregate
  `unknown` couldnt in entry + `counts.byStatus`, counts reconcile;
  no-hypothesis/corrupt subject fallback generic, paths/domains/model
  words absent list/get deep scan. Valid `17.4.0-rc1`/`3.1.2` retained.
- **Suggest core closed.** Bare `example.com`/`secret.xyz`, subdomain,
  hxxp, mailto declined; ß/ẞ/æ/œ folding duplicate; distinct
  >5,000-char declined distinct full-hash rows; 10,000 code points
  stored full declined, 10,001 refused nothing saved; emoji
  code-point length server + panel; rate/concurrent/cross-person
  behaviour suite-green.
- **Migration core closed.** Four builder squat shapes + expression
  index + partial columns repaired rows preserved, ensure idempotent,
  hash index unique+partial+columns truthful.
- **Panel core closed.** Loading reads “Reading your suggested
  questions…” never None-yet; Showing X of Y + Show more remaining;
  stale label with rows present; suggest invalidates questions query.
- **Fresh sample holds.** Private plant get/check `not_found`, failed
  couldnt never refuted, ask-first suggest/check set reads null.

## Pass-3 defects (small, executed)

1. **Version suffix still launders a token.** `versionOf` allows any
   alphanumeric prerelease/build suffix: corrupt versions
   `1.0-SECRETmodel`, `1.0+SECRETbuild`, `v2-SECRET` surface verbatim
   as solver version — the provider/model-token class Audit-1 named,
   moved one character right. Fix suffix vocabulary
   (rc/alpha/beta/dev/preview + numeric) or drop suffix entirely;
   pin token shapes absent, `17.4.0-rc1` retained.
2. **Link detection is a TLD list, paths slip through.** Pending
   executed: bare `secret.technology`, `secret.museum`, spaced
   `example . com`, email without TLD `secret@host`, unix
   `/etc/passwd`, Windows `C:\secret\file`, UNC `\\secretserver\share`,
   `localhost:3000`, `127.0.0.1`. Links-declined is the stated rule;
   a host/path-shaped question must decline structurally, not by
   enumerating TLDs. Fix structural host/email/path detection;
   pins keep legit decimal (`1.6 versus 0.8`) and version
   (`3.1.2`) questions pending.
3. **Migration shape truth incomplete.** `hasNotebookTables` verifies
   only question indexes: wrong-shape `idx_notebook_checks_claim`
   (unique) reads has=true, ensure never repairs. Index name squatted
   on another table: migration leaves has=false forever, ensure
   re-runs every call — Audit-1's exact failure shape, new address.
   Fix verify all four expected indexes in hasTables; drop/recreate
   named index wherever it squats. 558 unlanded, free.
4. **Panel stale-empty.** Questions refresh failure with a previously
   empty list renders “None yet” with no stale label (stale branch
   requires rows). Same false-empty class, empty edition. Show stale
   label whenever error + prior data, empty included.

## Trivial/seams named, not looped

Extra letter folds ø/đ/ł/þ not duplicate (distinct letters, ß was the
named defect); ZWJ family emoji counted code points not graphemes
(consistent server+panel, named choice); descending user index
functionally equivalent; Kay unwalked brains offline; live cycle/real
DTU seeded TEST; real-engine check unproven here mocked pins; full
tsc CI; signed-in reading named choice; planted-DTU store-existence
Claude seam.

Pass 3 = defects 1–4 only, pins fail-before/pass-after, walk
link/path declines + stale-empty desktop + fresh 390, defects-only
re-audit. Generational verdict starts F5.
