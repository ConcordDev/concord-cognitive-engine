# Concord Local panel — remaining-code notes

Settings → Local files: browser folder grant (Tier 1), imported copies
(Tier 0.5), paired devices + phone approvals (Tier 2). Design:
`workspace/concord-local/DESIGN.md` (outside the repo). This file records
the stub/TODO audit and the shape of the help, diagnostics, i18n,
accessibility and CI work so the next lane does not re-derive it.

## Stub / TODO audit (2026-12-21, branch diff vs base)

Grepped every branch-changed file for `TODO|FIXME|XXX|HACK|stub|
not implemented|live:false|placeholder|coming soon`. Findings, all
closed or labelled — none left as silent debt:

| Hit | Verdict |
|---|---|
| `model.ts` `code_execute … live: false` | Deliberate, now commented in place: commands exist only on a paired Tier 2 device with an exec grant; the panel states "not live in this tier" with the reason. Not a stub. |
| `TODO` strings in tests/fixtures (`search TODO`, `todo.md`) | Test data, not debt. |
| `vi.stubGlobal` in panel tests | Test harness, not debt. |
| `server/domains/agents.js` other tools `live:false` (`dtu_update`, `db_query`, …) | Pre-existing catalog entries outside Concord Local; untouched. |
| Shared-file hits (`server.js`, `chat-agent.js` "stub" comments) | Pre-existing, outside the branch's added lines; untouched. |
| Daemon `approval_timeout` flake in queue tests | Fixed: queue-flow tests' approval window 5s → 30s (returns when the queue settles; 5s starved under parallel load and masked the queue verdict). |

One real gap found by the audit and closed: the server sends each
device's daemon `version` on heartbeat, but `normalizeDevice` dropped
it. It now flows to the device card ("companion vX") and diagnostics.

## Help / docs in-app

`HelpSection.tsx` — native `<details>` topics (tiers, no grant button,
reconnect, propose-not-written, skipped secrets, pairing, approvals,
root-changed, revoke, diagnostics) at the bottom of the panel.
Keyboard/screen-reader operable with no JS state; static documentation,
nothing sent anywhere.

## Diagnostics export (telemetry-free)

`diagnostics.ts` — user-clicked local JSON download
(`concord-local-diagnostics/1`), built field-by-field from an allowlist:
schema/receipt versions, browser capability, grant names+modes, imported
copy counts, device name/platform/version/status/grant modes, recent
activity **kind + time only** (detail redacted wholesale — it can contain
file paths), pending-diff count. No contents, tokens, pairing codes, ids,
or paths beyond workspace/device names; device root paths are dropped
even when the server sent one. Device-list load failure exports as
`{state:"unavailable"}`, never a fake empty list. Pinned in
`tests/concord-local-help-diagnostics.test.ts` + panel download test.
The web-app build version is not exposed to this panel and is exported
as `unknown (…)` rather than invented.

## i18n shape

`i18n.ts` — one `en` catalog, dotted keys, `{name}` placeholders,
`t(key, vars, locale?)` + `createTranslator`. Only `en` is registered:
no fake locales. Missing vars stay visible; fallback is English, never
the raw key. Migrated so far: panel chrome/headings/actions, help,
diagnostics. Still inline English (migrate key-by-key, same shape):
mode/tool copy in `model.ts`, Devices/Approvals sections, notices/log
lines in the panel. Pluralisation is deliberately not invented until a
real locale needs ICU rules; this module is the single seam.

## Accessibility pass

- Named controls: repeated Revoke/Forget/Reconnect/Remove/Download and
  diff Approve/Reject + approval Approve…/Deny… carry the workspace /
  file / summary in their accessible name, visible text first
  (label-in-name).
- Focus: shared `FOCUS_RING` (focus-visible ring, light-theme variant)
  on every button/select/radio/summary in the panel.
- Live regions: notice `role=status` polite, errors `role=alert`
  assertive, both atomic. Per-second countdowns (pairing, approval
  expiry) are explicitly `aria-live="off"` — they were implicit live
  regions and would spam screen readers.
- Diff lines carry sr-only "added:/removed:" (not colour-only).
- Contrast (computed): dark default slate-400 on lattice-elevated
  `#1a1a24` = 6.7:1, slate-300 = 11.6:1 (AA body text); slate-500
  (3.6:1) removed from this surface. Light theme flips lattice surfaces
  but not slate utilities, so the panel root remaps text colours under
  `.light` (slate-600 on `#f8f8fc` = 7.2:1; accent-800s ≥ 6.7:1);
  code/diff blocks stay dark in both themes with light text restored.
  Verified by compiling the utilities with Tailwind and checking the
  generated `.light` rules (24). Not verified in a real browser —
  owed in the post-merge live walk, both themes, desktop + 390px.
- Pre-existing lint warnings (3× set-state-in-effect in panel/devices/
  approvals mount loads) left as-is; 0 errors.

## CI + scoped typecheck

- `.github/workflows/concord-local.yml` — path-filtered jobs: daemon
  suite (zero-dep, bare Node), server concord-local suites incl.
  cross-lane e2e, frontend scoped vitest + scoped typecheck. Daemon
  runs on Linux in CI; real macOS/Windows verification remains a named
  gap, not claimed by the workflow.
- `concord-frontend/tsconfig.concord-local.json` +
  `npm run type-check:concord-local` — strict, incremental check of
  exactly this surface (panel, core lib, settings page, its tests).
  The full `type-check:ci` (8 GB heap) remains the whole-app gate.
