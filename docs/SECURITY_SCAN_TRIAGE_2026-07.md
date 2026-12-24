> **Written earlier, last changed 2026-10-27.** Kept here because code refers to it. Its counts, plans and hosting details may be out of date. For what is true now, read [`STATUS.md`](STATUS.md).

# Security scan triage — 2026-07-27

An external scan (Aikido) produced ~40 findings. This file records the
**determinations**, so the same noise isn't re-triaged from scratch next
quarter, and so the fixes have a written rationale.

**2026-07-30 addendum:** after the scan's own findings were closed, a
follow-on sweep for the exact same "identity/tier read from the request body,
not verified against the authenticated caller" shape turned up several MORE
real instances the original scan never flagged, including a genuine
wallet-drain vulnerability across `/api/connective-tissue`. See the bottom of
the "Real, fixed" table and its own subsection below — this file now covers
both the original scan and this follow-on sweep.

Two rules governed the pass:

1. **Verify before fixing.** Several findings were wrong in one direction or
   the other, and two of the most serious problems were *not* in the report at
   all — they were found by opening the code a flagged item pointed at.
2. **Never fix by weakening a checker.** `scripts/autoloop/guard.mjs` protects
   the graders and detector baselines. Nothing here was resolved by
   re-baselining or loosening a rule.

---

## Real, fixed

| ID | Finding | Severity as found | Commit |
|----|---------|-------------------|--------|
| SEC-1 | **Authenticated RCE** in `domains/invariant.js` | Critical | `d54fd030` |
| SEC-2 | SSRF in `cooking.import-from-url` + `productivity.calendar-import-ics` | High | `296609be` |
| SEC-3 | Unguarded RBAC mutations | *Latent* (see below) | `be3b8033` |
| SEC-4 | Open redirect in the connector OAuth callback | High | `a58c22ac` |
| — | **Systemic SSRF**: `lib/external-fetch.js` (38 importers) | High | `48108fe1` |
| — | **SSRF** in `emergent/ingest-engine.js`, bypassable at any tier | High | `97fdc3d3` |
| — | Timing-unsafe secret comparison + `timingSafeEqual` throw-on-length | Medium | `2d11a73a` |
| — | Frontend document served without HSTS | Medium | `63fdf7d4` |
| — | `req.body?.tier` privilege read in `routes/operations.js` (ingest submit) | Low (impact already removed by the SSRF fix; wrong on its own terms) | `7ce35c5d` |
| — | IDOR on `/api/social/analytics/creator` + publish/unpublish (missing ownership) | Medium | `78c671e9` |
| — | Admin-gated DTU tier mutation + bulk-route IDOR in `helpers-extended.js` | High (arbitrary delete of another user's DTUs) | `f9a3c03a` |
| — | **Wallet-drain IDOR across `/api/connective-tissue`** (tip/bounty/claim/purchase) | Critical | `360a3a24` |
| — | Wallet-drain IDOR on `/api/artifacts/:id/purchase` (creative-marketplace) | High | `ec7b4bba` |
| — | Bounty escrow fee-drain (human-authorized `balances.js` edit) | Correctness/economy, not IDOR | `535e4817` |
| — | 4 CVEs via abandoned `@xenova/transformers` — migrated to `@huggingface/transformers` | High (4 chained CVEs, unfixable upstream) | `c5bc54f0` |
| — | SSRF guard's DNS-rebinding-resistant fetch path silently never ran (2 compounding bugs) | High (defense-in-depth control was fully dead) | `04600684` |
| — | Frontend CSP — was entirely absent; now fully enforced with a real per-request nonce | Medium | `4f017e80`, flipped to enforced `40966fd3` |

### SEC-1 was not in the report as an RCE

The scanner flagged `new Function` generically. Opening it showed
`validateExpressionAST` (an acorn allowlist) validated the *original*
expression while `new Function` compiled a **different** string — the output of
a regex pass that spliced resolved state values into the expression text via
`JSON.stringify`, which emits its own quotes. A value landing inside a string
literal broke out of it and became code.

Worth recording how it was confirmed: the first proof-of-concept asserted on
the expression's *return value* and read as "no bypass". The return value was
irrelevant — the payload had already executed. Only a **side-effect canary**
proved it. When testing for code execution, assert on the side effect.

### SEC-3 was over-stated in the report

Graded as live privilege escalation; it is not. `globalThis._assignRole` /
`_revokeRole` / `_getUserRole` / `_checkPermission` **do not exist anywhere in
the tree**, so those handlers optional-chain into no-ops, and
`STATE.rbacCustomRoles` is write-only — no authorization path reads it. A
self-authored `permissions: ["*"]` role granted nothing. Fixed anyway, because
wiring either helper later turns it into real privesc with no other change.

### SEC-4's "tokenKey leak" is not a leak

`resolveTokenKey` returns a *storage key name* (`"gmail"`, `"google"`, a
connector id), never a credential. The open redirect is the real issue.

### The two findings the scan missed entirely

- **`lib/external-fetch.js`** — imported by 38 files, documented as being for
  "free public APIs", used a bare `fetch()`. Two callers were live and
  **reflected** (response body returned to the caller):
  `import.fetchFromConnector` (`cfg.url` is `params.url` straight off the macro
  input) and `custom.bindingTest`. Fixed at the shared helper so all 38
  importers are covered.
- **`emergent/ingest-engine.js`** — guarded only by a *name* check, whose
  blocklist contains two `example.com` placeholders, and whose tier gate reads
  `req.body?.tier`. A caller could declare itself `sovereign` and skip every
  check. Fixed at the transport, so it holds for a spoofed tier.

### 2026-07-30 follow-on sweep — the same shape, found by grepping for it deliberately

After closing the scan's own list, `routes/operations.js`'s ingest-tier fix
prompted a targeted re-grep across `routes/` and `domains/` for the identical
pattern: an identity or privilege field read from `req.body` and trusted
without checking it against `req.user`. Three more real instances turned up,
none in the original scan:

- **`routes/helpers-extended.js`** — `POST /api/atlas/tiers/promote|demote/:dtuId`
  had `requireAuth()` only (no ownership, no admin check) and set
  `dtu.tier = req.body.tier || "verified"/"regular"` — a raw client override
  on a field the DTU-consolidation pipeline reads for regular/mega/hyper
  classification across dozens of files. `POST /api/dtus/bulk` had the same
  `requireAuth()`-only gate with **zero per-item ownership check** — any
  authenticated user could bulk-delete, bulk-retag, or bulk-promote up to 100
  of *any other user's* DTUs by id. Fixed: the atlas routes are now
  admin-gated and stopped accepting a body override (the endpoint name
  already declares the direction); `/api/dtus/bulk` gained a per-item
  ownership check reusing `dtu.delete`'s own field convention, plus an
  admin-only gate on `action: "promote"`. Confirmed dead from the real
  frontend (only the raw API client wrapper exists; the real bulk-ops UI
  calls an unrelated macro) — zero legitimate-usage impact. `f9a3c03a`.
- **`routes/connective-tissue.js`** — the most severe finding in this whole
  document, in either pass. Every money-moving route
  (`/tip`, `/bounties`, `/bounties/:id/claim`, `/dtu/purchase`) read the
  **funds-source identity** — `tipperId`, `posterId`, `claimerId`, `buyerId`
  — straight off the request body. `executeTransfer()` (`economy/transfer.js`)
  has no caller-identity check of its own by design, so nothing stood between
  an authenticated attacker and moving money out of an arbitrary victim's
  wallet: tip yourself using the victim's `tipperId`, escrow the victim's
  funds into a bounty only you can claim, or — worst of the four, since it
  needs no setup — copy any open bounty's id + its real `posterId` straight
  off the *public* `GET /bounties` listing and claim its full escrowed reward
  with an arbitrary `claimerId`, since `claimBounty()` never checked the
  claimer's identity or the submitted solution at all. Fixed with a shared
  `requireSelf(bodyField)` middleware requiring the claimed identity match
  `req.user.id`, deliberately permissive only when `req.user` is absent
  entirely (mirrors `dtu.delete`'s own `AUTH_MODE=public` exception — that
  deployment mode has exactly one real user). `360a3a24`.
  - **A second, unrelated, pre-existing bug was found while verifying this
    — now FIXED (`535e4817`)**: `postBounty`'s escrow-in transfer was typed
    `TRANSFER` (`FEES.TRANSFER = 0.0146`), so `__ESCROW__` only ever received
    `bounty.amount * (1 - 0.0146)`, while `claimBounty` tried to release the
    full original `bounty.amount` — every real bounty claim failed with
    `insufficient_balance`, independent of the identity fix above. Fixed via
    migration 399: new fee-exempt `BOUNTY_ESCROW`/`BOUNTY_CLAIM` ledger types,
    following the exact precedent of the existing `STAKE_ESCROW`/
    `STAKE_RETURN` types (both absent from `fees.js`'s `FEES` map). This
    required a **human-authorized** edit to `economy/balances.js` — one of
    the five money-invariant files `guard.mjs` requires explicit sign-off
    for — because `executeTransfer()`'s debit+credit-row split (the same
    shape `TRANSFER`/`MARKETPLACE_PURCHASE` use) needed the two new types
    added to `CREDIT_ROW_PREDICATE`'s exclusion list, or every bounty
    escrow/claim would have double-credited its recipient. See
    `tests/economy/ledger-conservation.test.js`'s bounty-specific cases.
- **`routes/creative-marketplace.js`** — `POST /api/artifacts/:id/purchase`
  had the identical `buyerId`-from-body shape as `/dtu/purchase` above (the
  router's own `authForWrites` middleware guarantees some session is valid
  on every non-GET request, but never checked it against `buyerId` before
  calling `purchaseArtifact()`, which debits `buyerId`'s wallet for real).
  Fixed with the same requireSelf-shaped inline check (fail-open only when
  `req.user` is absent). `world.js`'s `POST /businesses/:id/sale` was
  checked for the same pattern (`buyerId` from body) and is a confirmed
  false positive: `recordBusinessSale()` only increments an in-memory
  `revenue`/`customersServed` game-stat counter — no real economy transfer
  — and the route's positional call args don't even match the function's
  actual `(businessId, { amount })` signature (a separate, non-security,
  not-in-scope functional bug).

---

## The most important CI finding — also not in the report

**The Trivy container CVE gate had never scanned anything.**
`.github/workflows/platinum-security.yml` gated every step on
`if [ -f Dockerfile ]` at the repo root. No root `Dockerfile` has ever existed
(the real ones are `server/` and `concord-frontend/`), so the job emitted
`::notice::No Dockerfile at repo root` and passed green on every run — while
its own comment described that step as "the actual CVE gate".

A gate whose skip path is indistinguishable from a pass is worse than no gate,
because it is counted as coverage. Fixed in `1a326dc6`. **Expect its first real
run to be red**; that is the gate working, not a regression.

The same class was found twice more: `constant-time` was tagged into no
blocking consumer, and `secret-leak` ran only under `code-quality`. See
`9f5fd71d`.

---

## False positives — do NOT "fix" these

Each was checked against the code, not assumed.

| Finding | Determination |
|---------|---------------|
| GitHub Actions **script injection** | All 50 `${{ }}` expressions across 24 workflows enumerated; **none** reference `event.*.title/body`, `comment.body`, `review.body`, or `head_ref`. Likely trigger was `deploy.yml` `username: ${{ github.actor }}` — a registry username field, not a `run:` body. |
| **`immer`** prototype pollution (CVE-2021-23436) | Advisory targets `<9.0.6`. Every copy here is `10.2.0` / `11.1.4`. |
| **`@ungap/structured-clone`** deserialize RCE | Advisory targets `<1.0.1`; installed is `1.3.0`. |
| **GitHub org IP allowlist** not enabled | `ConcordDev` is a **User** account, not an Organization. IP allow lists are an Org/Enterprise feature — not applicable. |
| **Secrets in `k8s/secrets.yaml`** | One commit in the file's entire history. All credential values are `CHANGE_ME…` placeholders or empty strings. The scanner matched a tracked `kind: Secret` manifest with base64-looking values without decoding them. |
| **Secret in `SensorDashboard.tsx`** | The flagged fingerprint appears only in an untracked, gitignored `concord.db` and in audit-snapshot commits (detector `sha256(...)` fingerprints). The historical value was a mock display-only key — nothing to rotate. |
| **HSTS missing** | *Partially* false: the API (Helmet) and nginx both set it correctly. Real only for the Next.js document layer, now fixed. |
| **Godot binary fetch unverified** | Already exemplary — `godot-client.yml` asserts the pin exists *before* fetching, then SHA-512 verifies. This is the model the k6 fix copied. |
| **Rust `Command::arg` injection** | Only spawn site is `process_supervisor.rs`; all inputs come from operator env vars with hardcoded defaults, selected via a fixed `match`. No shell interpolation, no `sh -c`. |
| **k8s images on `:latest`** | Moot: `deploy.yml` follows every `kubectl apply` with `kubectl set image ...:${IMAGE_TAG}` using the commit short-SHA. Pinning the manifests would be cosmetic and could break a pull. |
| **Missing Gradle dependency locking** (`concord-jetbrains`) | Technically accurate, practically empty. `concord-jetbrains` is a 984-byte scaffold with no wrapper, no `settings.gradle`, no version catalog — and **no workflow builds it**; it is referenced only from docs and its own README, which calls it "a thin shell". Adding `dependencyLocking` to a module nothing builds produces configuration no one exercises and no lockfile (generating one needs a working Gradle build). Left alone deliberately. If it ever becomes a real, built, shipped plugin, locking should land *with* the wrapper and a CI build, not before them. |

**On the repo being public:** `ConcordDev/concord-cognitive-engine` is public
and has two third-party forks (`netzkontrast`, `5mhyjt8mk8-cyber`). History
rewriting therefore cannot un-expose anything. If a real secret is ever
committed, **rotation is the only remedy** — which is why `secret-leak` was
promoted into the blocking gate.

---

## Known-open, deliberately not closed here

- ~~The security detector gate is RED on one pre-existing `authz-coverage`
  high~~ **CLOSED (2026-08-01, `15ec8fd4`), and the "RED" framing above was
  itself already stale by the time this was checked.** `/api/welding/portal/`
  in `WRITE_AUTH_PUBLIC_PATHS` is the reviewed, intentional, end-to-end-tested
  bypass this bullet describes (`server/tests/e2e/welding-portal-routes.
  test.js`, 13/13, re-verified passing before touching anything) — but live
  `node scripts/run-detectors.js --diff --ci` (both the `security`-consumer
  scope and the full suite) reported **"CI check PASSED"** even against the
  stale baseline: the fingerprint scheme's line-shift matcher had already
  classified the finding as "moved" (same message, new location), not "new,"
  so it was never actually failing the ratchet. What *was* real: the finding
  sat baselined at two stale locations (`server.js:7331` and `:7508`) instead
  of its current `:7557`, alongside 29 other real-but-tolerated (medium/low/
  info, 0 critical/high) findings accumulated since the 2026-07-25 baseline.
  Owner explicitly authorized a refresh; `--rewrite-baseline` took it from 45
  to 70 fingerprints, and a follow-up `--diff --ci` against the fresh
  baseline came back an exact match (0 added/removed/moved). `BUDGET.json`
  untouched (well under its `maxTotal`). This is baseline hygiene, not an
  unblock — the lesson for next time is to run the live diff before writing
  down that something is red.
- **`next` 15→16 — done (`3f1a08f6`)**, closing 15 flagged CVEs. Full
  production build + `type-check:ci` + the whole vitest suite (7433/7433
  passing) all verified clean; two real Next 16 changes handled (mandatory
  `jsx: "react-jsx"` tsconfig change, removal of the now-dead build-time
  `eslint` config in `next.config.js` — Next 16 dropped build-time ESLint
  integration entirely). One deprecation noted but not migrated: the
  `middleware.ts` file convention is deprecated in favor of a `proxy.ts`
  rename — still fully functional, left alone since the exact new API shape
  couldn't be verified against live docs in this environment.
  (`uuid` 9→14 was already done — `0a3d70e3`.)
- **A pre-existing, unrelated frontend test-collection failure was found
  while verifying the Next 16 bump — now FIXED (`04600684`), and it led to
  a materially more important finding.** `concord-frontend/tests/
  law-tracked-changes.test.ts` failed to even collect
  (`Failed to resolve import "undici" from "../server/lib/ssrf-guard.js"`)
  because `undici` — used by `fetchWithPinnedIp()`, this codebase's
  DNS-rebinding-resistant SSRF defense, described in its own header comment
  as "the happy path" — was never declared as a dependency anywhere and was
  not resolvable at real Node runtime either (confirmed directly:
  `node -e "import('undici')"` throws `Cannot find package 'undici'`). Per
  the owner's explicit instruction that a pre-existing bug still needs
  fixing, not just documenting, this was chased down properly rather than
  left as a test-only curiosity, and it uncovered **two independent,
  compounding bugs that both silently defeated the pinned-IP defense on
  every single call, in every environment**:
  1. The missing `undici` dependency above — the try block's
     `await import("undici")` always threw, silently falling to the weaker,
     honestly-documented-as-imperfect unpinned fallback (re-validates the
     URL but doesn't pin the connection, leaving a real DNS-rebinding TOCTOU
     gap between validation and connect).
  2. Even after adding the dependency, the `lookup` callback used the wrong
     shape for this undici/Node combination (`cb(null, resolvedIp, family)`,
     the older 3-arg `dns.lookup` form) — confirmed by direct reproduction
     to throw `Invalid IP address: undefined` deep in Node's `net`
     internals under undici 6.28.0 + Node 22. The correct shape is the
     `{all:true}` array form: `cb(err, [{ address, family }])`.
  A bare `catch {}` (no error binding) made bug (2) indistinguishable from
  the expected "undici not installed" case, so a real internal bug hid
  behind an intentional graceful-degradation pattern for who knows how
  long. Fixed both; added a distinguishing log line so a future regression
  here is observable instead of silently eating the stronger defense again.
  New test `ssrf-guard-pinned-ip.test.js` (3/3) proves the fix itself, not
  just the absence of a crash — building a `check` object whose hostname
  cannot resolve via real DNS at all, confirming the request only succeeds
  because the connection is genuinely pinned to the validated IP. As a
  direct consequence (Node resolves a bare specifier relative to the
  *importing* file's own directory, so `server/node_modules/undici` is
  visible even to a frontend test reaching across the boundary), this also
  fixed the original test-collection failure with zero frontend-side
  change needed.

### Frontend CSP — flipped from report-only to fully enforced (`40966fd3`, 2026-07-30)

The report-only rollout above (`4f017e80`) was always meant to be interim —
this is a 260-lens app that can't be exhaustively browser-verified in this
sandbox, so report-only was the honest way to ship the header at all rather
than claim "enforced" without having checked. Before flipping it, a dedicated
pre-flight audit was run instead of a browser pass across all 260 lenses:

- Zero raw `<script>` tags, zero `javascript:` URLs, and zero `next/script`
  usage anywhere in `app/` or `components/` — `script-src`'s nonce +
  `'strict-dynamic'` covers everything that's actually there (Next's own
  bootstrap script and the chunks it loads).
- `style-src 'self' 'unsafe-inline'` is unaffected by the flip on its own
  terms — CSP only disables `'unsafe-inline'` for a directive when a
  nonce/hash competes with it in *that same directive*, and no nonce is
  present on `style-src`. The one previously-flagged un-nonced `<style>` tag
  in `AmbientFeedback.tsx` was never actually at risk from this change.
- All 13 files using `<iframe>` were traced to their `src`: Forge/AppBuilder/
  PreviewPane's live previews all use `srcDoc` (an inline, sandboxed,
  same-origin document — not a `frame-src`-gated navigation), and
  `LensStationOverlay`/`ArtifactRenderer` use same-origin relative paths —
  both classes already covered by `'self'`. Two real external cases remained:
  `LaunchCountdown.tsx`'s `ytEmbed()` (always builds a
  `https://www.youtube.com/embed/...` URL for rocket-launch webcasts) and
  NASA's APOD API, whose video-of-the-day entries are also YouTube-hosted
  (`NasaLivePanel.tsx`/`NasaExplorer.tsx`). Added
  `frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com`
  to cover both before flipping.

With that audit clean, `middleware.ts`'s `withCspHeaders()` now sets
`Content-Security-Policy` instead of `Content-Security-Policy-Report-Only`.
`middleware.test.ts` and `platinum-security-headers.test.js` were updated to
assert the enforced header (20/13 tests green). The residual, honestly
stated: this was verified by static analysis and unit test, not a live
browser pass across all 260 lenses — if a genuinely-missed inline pattern
exists somewhere in that surface, it would now block instead of just report.
Report-only's violation-collection value is gone now that it's enforced; if
a real breakage surfaces post-deploy, the fastest revert is flipping the one
header key back in `withCspHeaders()`.

### `@xenova/transformers` — 4 flagged CVEs — DONE (`c5bc54f0`, 2026-07-30)

This one subtree accounts for four flagged packages: `sharp` 0.32.6 and
`onnxruntime-{node,web,common}` 1.14.0. The obvious move is an npm `overrides`
entry forcing newer versions. **Don't** — the situation is worse and simpler
than that:

- `@xenova/transformers` is at **2.17.2, its final release**. The package was
  renamed; the maintained successor is `@huggingface/transformers` (now 4.2.0).
  It will therefore *never* ship a fix for its dependencies.
- It **pins `onnxruntime-web` to exactly `1.14.0`**. Forcing 1.2x under a
  package built against the 1.14 API risks silently breaking inference rather
  than failing loudly — trading a known CVE for an unknown correctness bug.

What it actually is, in this codebase (`server.js:17265`): an **optional
dependency**, used only as the **CPU fallback** for embeddings when the Ollama
embedding backend fails, imported as
`await import("@xenova/transformers").catch(() => ({}))` and degrading to an
honest `{ ok:false, reason:"package_not_installed" }`. The deployed box uses
Ollama for embeddings (`CONCORD_EMBED_OLLAMA_URL`), so this path is not the
production one.

**Recommended fix, in order:** migrate the single call site to
`@huggingface/transformers` (same `pipeline("feature-extraction", ...)` API
family), which drops the whole stale subtree at once. Failing that, drop the
optional dependency entirely — the fallback already degrades honestly without
it.

**Done.** Migrated the single call site to `@huggingface/transformers@4.2.0`
(identical `pipeline()` API, same maintainer — only the npm package name
changed; the model id `Xenova/all-MiniLM-L6-v2` is a Hugging Face Hub repo
name, unaffected by the npm rename). `@huggingface/transformers`'s own
`onnxruntime-node` dependency pulled in one new high-severity chain
(`adm-zip <0.6.0`, an install-time-only 4GB-allocation DoS unpacking
prebuilt native binaries — not reachable via untrusted runtime input),
fixed with an `overrides: {"adm-zip": "^0.6.0"}` entry using the same
pattern this `package.json` already uses for `protobufjs`/`sharp`. Net:
`npm audit` now reports **0 vulnerabilities**, down from the 4 unfixable
ones.

Verified as far as this sandbox allows: the package imports correctly and
`pipeline()` is callable; `tests/embeddings.test.js` +
`tests/circuit-breaker.test.js` pass unchanged (28/28). Full model download
from huggingface.co could **not** be verified end-to-end here — egress to
that host is blocked in this environment (confirmed the exact "Forbidden
access" error is a generic sandbox network restriction, reproducible
independent of which npm package does the fetching, not a defect
introduced by this change). The deployed production box uses Ollama for
embeddings as the primary path regardless; this is only the CPU fallback.
