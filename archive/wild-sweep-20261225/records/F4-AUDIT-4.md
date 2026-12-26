# F4 Lab notebook — independent re-audit 4 (Pass 4 defect + fresh)

**Verdict: trust it — small Pass 5, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `30dae695ee`, probes scratch only
(`f4-audit4-tmp/probe.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **65/65** (notebook 21/21 within).
- Frontend Notebook **7/7**. ESLint changed server + frontend clean.
  Scoped tsc clean; full tsc owed CI/memory.
- Pass-4 diff 2 files +58/−11 exact; cumulative F4 10 files
  +1,724/−5 exact. `f4.patch` 104,979 B sha256 `611cb89d…c398`,
  `f4-pass4.patch` 5,128 B sha256 `f285c18a…8199`, both
  reverse-apply OK. Fail-before log matches 20/21 pristine pass-3,
  failing shape `file:///etc/passwd` pending.
- Walk reconciles 13/13 (`f4/walk-pass4.out`): 6 audit shapes
  declined, fraction/and-or/date/decimal pending, overflow
  1440/390, phone home-path declined + fraction pending, console
  10×401 named. Screenshot `03-decline-pending-390.webp` viewed:
  decline reason + pending fraction visible, no clipping.
- Safe/certified/selling grep on pass-4 diff clean.

## Audit-3 defect closed, re-executed

Independent probe **68 pass / 23 fail** (91 checks); every fail is
the Pass-5 defect below. One auditor fixture correction
(`totalLossMW` output field) before the counted run.

- **Audit-3 six closed:** `file:///etc/passwd`, `C:/secret/file`,
  `secret[.]technology`, `secret。technology`, `~/secret/file`,
  `../secret/file` all declined, suite + walk + probe.
- **Builder extras verified declined:** `gopher://`, `ssh://`,
  `git://`, `view-source:https://…`, `http:secret.example`,
  `//secret.example/path`, `http:/\secret.example`,
  `http:\\secret.example`, `hxxps://`, `secret{.}technology`,
  `secret(dot)technology`, spaced `secret .technology` /
  `secret. technology`, U+2024/U+FF61 dots, `xn--…` host,
  host:port, `user@secret.technology`, `localhost.` /
  `localhost/path`, plus-tag and bracket-IP emails, `~\secret\file`,
  `../../`, `.hidden/file`, `secret/file.txt`.
- **No over-decline on claimed legit set:** decimals, versions,
  fractions, and/or, both date shapes, `e.g.`, `U.S.`, ratios,
  `kg/m3`, `50/50`, `heat/cooling` pending — plus probe extras
  `3.5kW/2.5kW`, pH decimals, `approx.`, section numbers, `12:30`
  schedule, on/off, charge/discharge, `W/m2K`, `m/s`, `kWh/day`,
  AC/DC, min/max, `2026/12/25`, percent decimals, `No. 5` pending.
- **Fresh sample holds.** Private plant absent list deep scan,
  get `not_found`; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in list;
  failed group couldnt; check-myself fresh verdict compared, claim
  untouched; throwing run → couldnt_test_now recorded stands;
  migration 558 wrong-shape hash index has=false, repair has=true,
  idempotent. Panel code: stale labels entries + questions
  empty/non-empty, questions loading never "None yet", Showing
  X of Y + Show more both lists.

## Pass-5 defect (small, executed)

1. **Link/path structural detection still has plain shape holes.**
   Pending executed, all should decline under the stated
   links-not-accepted rule:
   - scheme without slashes: `javascript:alert(1)`,
     `data:text/plain;base64,…`, `tel:+15551234567`,
     `magnet:?xt=urn:btih:…`, `https:secret`;
   - defanged word forms: `secret dot technology`,
     `secret at host dot technology`; middle/bullet dots
     `secret·technology`, `secret•technology`; underscore host
     `secret_host.technology`;
   - bracket IPv6 `[::1]`, `[2001:db8::1]`; hex/decimal IPv4
     `0x7f000001`, `2130706433`;
   - path starts: `~secret/file`, single-segment absolute
     `/secret`, drive-relative `C:secret\file` / `C:secret/file`,
     root backslash `\secret\file`, env-var `%USERPROFILE%\secret`,
     `$HOME/secret`, `${HOME}/secret`.
   Same host/path/contact class as audits 1–4 at new addresses;
   several are plain paste shapes, not exotics. Fix structurally:
   scheme-colon token (no space after colon; keep time/ratio/
   colon-space prose pending), normalize word `dot`/`at` and
   `·`/`•` before host/email detection, underscore host labels,
   bracket-IPv6, path-start grammar (`~user/`, `/segment`,
   `X:segment`, `\segment`, env-var starts).
2. **Over-decline:** `Does Dr. Smith heating change runtime?`
   declined — spaced-host rule reads title abbreviation + name as
   host. Title abbreviations (Dr/Mr/Mrs/Ms/Prof/St) before a
   capitalized word stay pending, pinned with the legit set above.

## Trivial/seams named, not looped

Extra letter folds ø/đ/ł/þ; ZWJ grapheme counting; Kay unwalked
brains offline; live cycle/real DTU seeded TEST; real-engine check
unproven here mocked pins; full tsc CI; signed-in reading named
choice; planted-DTU store-existence Claude seam.

Pass 5 = defects 1–2 only, pins fail-before/pass-after incl. legit
pending + title shapes, walk scheme/path declines + title pending
desktop + fresh 390, defects-only re-audit. Generational verdict
starts F5.
