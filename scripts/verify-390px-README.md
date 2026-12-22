# verify-390px — permanent 390px phone-width verification harness

**Single home:** `scripts/verify-390px.mjs` (this README beside it). Do not copy
the script elsewhere — extend it here. It lives in the repo's `scripts/` area
next to the `lens-proof-*.mjs` proofs and follows their conventions: real
Chromium via Playwright, real routes, screenshots as evidence.

## Why it exists

Cloud browsers cannot be resized to a true 390px viewport (verified
2026-12-08: two cloud browsers stuck at 1920px, no resize or DevTools
control). Several CB-1451 tickets only fail at phone width, so checking them
needed a route that can actually hold 390 CSS px. This script is that route:
it opens the live site at exactly 390x844 and measures what is really
visible, tappable, and overlapped — no cloud browser involved.

Founder direction (2026-12-08 ~07:59 ET): this is a permanent part of
Concord's verification harness, not a one-off. Parameterized for any 390px
ticket; settings-002 was only the first run.

## Run it

```sh
# from the repo root (playwright is already a repo dependency)
node scripts/verify-390px.mjs --ticket FIX-settings-002
node scripts/verify-390px.mjs --ticket FIX-settings-002 --base https://concord-os.org
node scripts/verify-390px.mjs --ticket FIX-settings-002 --storage-state /path/to/state.json
node scripts/verify-390px.mjs --list
```

Output goes to `~/.zuko/lens-northstar/proof/390px/<ticket>-<stamp>/`
(or `--out <dir>`): `report.json` plus `bottom-viewport.png` and
`full-page.png`. Exit code 0 = a verdict was reached, 2 = blocked,
1 = script error.

Egress: the VM reaches the internet only through its `HTTPS_PROXY` env
proxy, which MITMs TLS (Chromium does not trust its CA, so the script
sets `ignoreHTTPSErrors`, same as `lens-proof-lib.mjs`) and rejects
CONNECTs sent by Chromium directly. The script therefore starts a
localhost-only forward proxy for the run that tees Chromium's CONNECTs
to the real proxy (credentials from env, in memory only, never logged)
and shuts it down when the run ends. No extra setup; if the VM's egress
changes, this is the one place to fix it.

## What counts as pass / fail

Each check is `pass`, `fail`, or `blocked`, and the verdict is derived:

- `REPRODUCES` — at least one check failed: a named control is hidden,
  covered, or overlapped at 390px.
- `DOES-NOT-REPRODUCE` — every check passed at 390px.
- `BLOCKED` — the page could not be exercised (e.g. signed-out redirect to
  `/login` with no session, or the lens did not load). The reason is in
  the report; a blocked run is not a pass.

Current checks: `viewport` (measured width must be 390), `review-cta`
(Settings NorthStarFrame CTA), `help-button` (global Help launcher),
`footer-overlap` (fixed bottom controls vs footer links / Linked
providers when scrolled to the bottom), `horizontal-overflow` (page must
not scroll sideways at 390px; no primary control may be clipped beyond
the viewport without a scrollable container — an internally-scrolling
tab strip is contained overflow, a pass, not a defect; a closed
off-canvas drawer and hidden UI are excluded, not counted as clipped), `fixed-nav-overlap` (fixed bottom nav and floating buttons must be tappable at their centre, intercept no interactive element, and clear the bottom nav; overlap with non-interactive text is recorded, not failed). "Tappable" is proven by geometry —
the centre point must hit the control itself via `elementFromPoint` — not
by clicking. The script never clicks, types, submits, or writes anything
to the site: scrolling and measuring only.

## Add a ticket

Add one entry to the `TICKETS` registry at the top of
`verify-390px.mjs`:

```js
'FIX-astronomy-006': {
  lens: 'astronomy',
  path: '/lenses/astronomy',
  title: 'Astronomy: <what fails at 390px>',
  checks: ['viewport', 'footer-overlap'],
  notes: 'Premise: ...',
},
```

A ticket lists the checks it needs from `CHECKS`. If a ticket needs a new
kind of measurement, add a `CHECKS` function — do not fork the file.

## Sessions (signed-in checks)

Lenses that redirect signed-out visitors to `/login` need a session.
Pass a Playwright storage-state file:

```sh
node scripts/verify-390px.mjs --ticket FIX-settings-002 --storage-state /path/to/tester-state.json
```

The file is a standard Playwright `storageState` JSON (cookies +
localStorage) exported from a signed-in browser context, e.g. from
`context.storageState({ path })` in any Playwright script. It lives
**outside the repo**, is never committed, and its contents are never
printed or logged by this script.

Known limitation (2026-12-08): the cloud browser's signed-in Tester
session lives in the leased browser VM, not on this VM — no Chromium
profile on this VM holds concord-os.org cookies (searched `~/.config`,
`~/.cache`, `/tmp`, `~/workspace`, `~/concord`). Until a storage-state
export path exists for that session, authenticated lenses run BLOCKED
without `--storage-state`. Do **not** work around this by guessing
passwords, asking for credentials, or trying other accounts.

## Landing

Do not commit, push, or open a PR from a check run. The script + this
README land through the normal route (builder PR, desk ships under
Option B). Run artifacts (`report.json`, screenshots) are evidence, not
repo files — they live under `~/.zuko/lens-northstar/proof/390px/`.

## History

- **v1.4.3 (2026-12-08):** debate-006 registry entry (same fixed-nav-overlap legs as council-005; the lens-row leg is graded by horizontal-overflow, the FAB legs by fixed-nav-overlap; the Floor is empty in the signed-out repro, so the signed-out run grades the empty Floor — a populated Floor needs a signed-in run).
- **v1.4.2 (2026-12-08):** council-005 registry entry + fixed-nav-overlap check (B9). Fixed bottom nav and floating buttons must be tappable at their centre, intercept no interactive element, and clear the bottom nav.
- **v1.4.1 (2026-12-08):** scroll fix. The shell is 100dvh — the window
  never scrolls, `#main-content` is the scroll container — so the
  footer-overlap and fab-overlap checks' `window.scrollTo` calls were
  no-ops and measured the viewport top instead of the page bottom. All
  scrolls now target `#main-content` (falling back to the window when
  it is absent), and the footer-overlap position math reads
  `#main-content`'s `scrollTop`/`scrollHeight`. The settings-002
  overlap finding itself stands (confirmed by screenshot), but
  bottom-of-page measurements on longer pages were unreliable before
  this fix.
- **v1.4.0:** generic fab-overlap check + housing-008/inheritance-009
  registry entries (Review 3).
- **v1.3.1:** mining-010 entry + horizontal-overflow check.
- **v1.2.0:** first run (FIX-settings-002, signed-out, true 390x844).
