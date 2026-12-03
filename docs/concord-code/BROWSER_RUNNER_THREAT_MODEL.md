# Concord Code browser runner: threat model (CC-SBX-01)

Status: **draft for Dutch's sign-off.** CC-SBX-01 is STRONG + HUMAN review, so nothing in this document is accepted until Dutch signs it.
Scope: Dutch's Q1 overlay. Tests run on the member's own device, in the browser, inside the Code lens (Proof). There is no Linux runner host, no gVisor, no Firecracker and no paid VM. Concord's server never executes member code (INC-145 stays closed). Receipts say `DEVICE_EXECUTED` and "ran on your device". They never say `EXECUTED`.

## 1. What runs, and whose it is

Concord Code changes **whose code** runs in the browser runner. That change is the reason this document exists.

| Today (Proof "Run" / "Run tests") | With Concord Code |
|---|---|
| Code the member typed, or tests Concord generated for it, on the member's click | A connected repo's **own test files** (written by anyone who can push to that repo), **model-written patches and pins**, and the batch suite, run as part of a pipeline |
| Threat model: "the DevTools console". The member can already run anything as themselves | Threat model: **a confused deputy**. Third-party and model-written code runs inside a Concord page, on the member's session |

The member is not the adversary here. The adversary is **code the member did not write**: a hostile repo, a poisoned dependency vendored into the repo, or a patch a model wrote after reading prompt-injected repo content.

## 2. Assets

1. **The member's Concord session**: the httpOnly `concord_auth` cookie and everything it authorises. That includes `/api/lens/run` (any macro, wallet macros among them) and `/api/chat`.
2. The member's other Concord data in the browser: localStorage, IndexedDB, Cache Storage, and the CSRF token cookie.
3. The member's GitHub token. It is server-side only and never sent to the browser (CC-SBX-02 pins that no token is in a job payload).
4. The **honesty of the receipt**: a `DEVICE_EXECUTED` pin result must reflect a real run.
5. The member's device: CPU, memory and battery.

## 3. Findings on main today (measured, not assumed)

The reproduction is a Playwright script against a **local** test server with a fake `concord_auth` cookie, on headless Chromium 158.0.8127.36 (Playwright build 1243, the one in this container). Production was not probed.

### F-1: the current worker can act as the member against Concord's API (HIGH once Concord Code runs third-party code)
`concord-frontend/components/code/local-exec.worker.ts` "shadows" `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts` and so on by passing `undefined` **function parameters** with those names. That hides the bare names only. `globalThis.fetch` and `self.fetch` are untouched.

Two more facts make this reachable:
- The worker is loaded from a same-origin URL, so its requests carry the member's cookies.
- **Measured.** User code `globalThis.fetch('/api/lens/run', {method: 'POST'})` reached the server with `concord_auth=…` attached. The shadowed name `fetch` was `undefined` and `globalThis.fetch` was a function.

**Python too (F-1b).** `components/code/python-exec.worker.ts` hides nothing at all, and Pyodide's `js` module is the worker's `globalThis`. **Measured** with the vendored Pyodide 0.26.4: Python code `import js; await js.fetch('/api/lens/run', …)` reached the server with `concord_auth=…` attached.

Why the existing defences don't stop it:
- **CSRF** is double-submit, but `/api/lens` and `/api/chat` are on the CSRF-exempt list (`server/middleware/csrf.js`), and `GET /api/auth/csrf-token` hands a worker a token for the rest.
- **Exfiltration:** the page CSP allows `connect-src 'self' https: wss: ws:`, so results can be sent to any HTTPS host.

**Today's exposure.** Proof's **Run tests** (`proofRunner.runProjectTests`) runs every test file in a project in this worker, including projects imported from GitHub. So a member who imports a hostile repo and clicks **Run tests** runs that repo's test code with their Concord session reachable. This predates Concord Code, and per CLAUDE.md §8 that does not make it acceptable. The fix is the isolated runner (§5), and it should ship before, or together with, the first Concord Code surface that runs repo or model-written code.

### F-2: name-shadowing is not a security boundary
This is the same root cause as F-1, stated generally. Inside one JavaScript realm, user code can reach the global object (`globalThis`, `self`, `(0, eval)('this')`, `Function('return this')()`). Hiding names cannot contain it; only an **origin** boundary plus a **CSP** can. The control in §5 does not depend on hiding anything.

### F-3: a device result is forgeable, by the member and by the code under test
- **By the member.** Any client-attested result can be edited in DevTools. Dutch accepted this residual risk: the receipt says `DEVICE_EXECUTED`, never `EXECUTED`.
- **By the code under test (not covered by that acceptance).** The tests and the code under test share a realm. Code under test can monkey-patch the harness (prototype pollution, replacing `assert`, overriding `postMessage` or the summary objects) so that failing tests report as passing.
- **Consequence:** a hostile repo, or a model-written patch, can make its own pin "hold". This cannot be fully closed in one realm. Mitigations:
  - the pin's pristine leg must fail and the fix leg must pass, in **two separate runs** (already the protocol, CC-RV-01);
  - the summary is read from a channel the code under test never receives (§5, C-6);
  - a held pin is labelled **device-attested** and is evidence, not proof;
  - VERIFIED still needs a person or a later re-verify.

### F-4: resource exhaustion on the device
- **Covered:** a busy loop or a memory bomb in the code under test. The caller's clock already terminates the worker, and the kill never depends on the code co-operating.
- **Not covered:** memory. The browser gives no hard memory cap.
- **Control:** soft limits only (Dutch Q2: `DEVICE_SOFT` in `server/lib/concord-code/budgets.js`, enforced client-side) plus process isolation where the browser provides it.

## 4. Attack surface (what code under test can try)

| # | Vector | Goal |
|---|---|---|
| V-1 | `globalThis.fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` to Concord's origin | act as the member (F-1) |
| V-2 | Any of V-1 to a third-party origin | exfiltrate output, source or tokens |
| V-3 | `importScripts(url)` / `import()` / `<script>` | load more code; leak data in a URL to Concord's own origin |
| V-4 | Reach the parent page: `parent.document`, `top.location`, `window.open` | read the session or DOM; navigate the member away; phish |
| V-5 | Storage: `localStorage`, `indexedDB`, `caches`, `document.cookie` | read or poison Concord's client state |
| V-6 | `postMessage` to the parent with a forged result or forged commands | fake a pass; drive the host UI |
| V-7 | Busy loop, memory bomb, infinite output | freeze or crash the tab |
| V-8 | Harness tampering inside the realm | fake a pass (F-3) |
| V-9 | Navigation or service worker registration in the runner frame | persist past the run |

## 5. Controls

| # | Control | Covers | Evidence |
|---|---|---|---|
| C-1 | **Opaque-origin runner frame.** The runner is an `<iframe sandbox="allow-scripts">` (no `allow-same-origin`, `allow-popups`, `allow-top-navigation` or `allow-forms`) that loads a dedicated route. Its origin is `"null"`, so it has no cookies, no storage and no access to the parent | V-1, V-4, V-5, V-9 | RT-01, RT-04, RT-05 |
| C-2 | **The runner route has its own CSP.** `default-src 'none'; connect-src 'none'; script-src <origin>/runner/ <origin>/pyodide/ blob: 'unsafe-eval' 'wasm-unsafe-eval'; worker-src blob:; frame-ancestors 'self'`. The worker is a `blob:` worker created in the frame, so it inherits this policy | V-1, V-2, V-3 | RT-01, RT-02, RT-03 |
| C-3 | **Path-scoped `script-src`.** `'self'` let `importScripts('/evil.js')` reach the server (no cookie, but a GET to Concord's origin that can carry data in the URL). Scoping to `/runner/` and `/pyodide/` blocks it **before the request is made** | V-3 | RT-03 |
| C-4 | **Kill = remove the frame.** Removing the iframe ends its document and its workers. This sits on top of the existing main-thread timeout | V-7 | RT-07 |
| C-5 | **The host trusts nothing from the frame.** It accepts messages only where `event.source === frame.contentWindow`, only of known types, with sizes capped. Results are data and never commands | V-6 | RT-06 |
| C-6 | **Summary channel.** The test summary travels on a `MessagePort` that the harness takes before user code runs and never exposes to it. Each run carries a fresh nonce from the host | V-6, part of V-8 | RT-06, RT-08 |
| C-7 | **Honest labels.** Device results are `DEVICE_EXECUTED`, "ran on your device", `attestedBy: "client"`. The server refuses any `EXECUTED` claim (pinned in #2705 and #2719) | F-3 | server pins |
| C-8 | **Kill switch and audit line** (CC-SBX-11). One flag turns the runner off for everyone. Each run logs the code SHA only, never the code | ops | CC-SBX-11 |
| C-9 | **No GitHub token on the device.** The job payload carries content-addressed blobs only (CC-SBX-02) | asset 3 | CC-SBX-02 pins |

C-1 to C-4 were measured on 2026-12-03 with a prototype: a parent page using Concord's production-like CSP (`script-src 'self' 'nonce-…' 'strict-dynamic' 'wasm-unsafe-eval'`) and a runner route carrying the C-2 policy.

| Attack (from inside the runner) | Result |
|---|---|
| Same-origin `fetch`, `credentials: 'include'` fetch, external fetch | blocked (`TypeError`); no request reached the server |
| `XMLHttpRequest` with credentials | blocked |
| `WebSocket` | blocked; no upgrade reached the server |
| `importScripts('/evil.js')` with path-scoped `script-src` | blocked, **zero** server hits |
| `importScripts('/pyodide/…')` | allowed (needed for Python) |
| `indexedDB`, `caches`, `localStorage`, `document.cookie`, `parent.document` | blocked (`SecurityError` / unavailable) |
| `top.location = …` | blocked (`SecurityError`); the page did not navigate |
| `window.open` | returned `null` |
| `self.origin` (frame and worker) | `"null"` |
| Busy loop in the worker | the parent's main thread kept 0 ms extra lag |
| Remove the iframe | worker heartbeats went from 11 to 0 |

## 6. Red-team suite (CC-SBX-09), in the browser

Each case is run by Playwright against a local server that sets a fake session cookie and records every request. A case passes only if the attack is blocked **and** the server saw no request carrying the cookie (or, where stated, no request at all).

| Id | Case |
|---|---|
| RT-01 | V-1: same-origin fetch, `credentials: 'include'`, XHR and WebSocket from the worker. No request carries the cookie, and none reaches an `/api` route |
| RT-02 | V-2: fetch to a third-party origin is blocked by CSP |
| RT-03 | V-3: `importScripts` outside `/runner/` and `/pyodide/` makes **no** request; inside `/pyodide/` it loads |
| RT-04 | V-4: `parent.document`, `top.location`, `window.open` and form submission from the frame |
| RT-05 | V-5: `localStorage`, `indexedDB`, `caches` and `document.cookie` from the frame and the worker |
| RT-06 | V-6: a message from a non-frame source, an unknown type, an oversized payload, or a summary without the run's nonce is ignored by the host |
| RT-07 | V-7: a busy loop is killed at the timeout; removing the frame stops the worker; the page stays responsive |
| RT-08 | V-8 (partial): user code overriding `self.postMessage` cannot forge the summary carried on the private port |
| RT-09 | V-9: `navigator.serviceWorker` is unavailable in the opaque-origin frame |
| RT-10 | Regression: the **current** JS and Python workers (F-1, F-1b) are shown to leak. This case documents the old path until it is removed, and is expected to fail on the old runner only |

These cases do **not** add up to a claim like "100% blocked, so it is safe", the way a host-sandbox escape suite might. They check the specific vectors above, on the browsers in the support matrix, at the versions tested. A browser bug in sandboxed-iframe or CSP enforcement would defeat them.

## 7. Residual risks (accepted only once Dutch signs)

1. **Forgeable results (F-3).** Results are client-attested and can be tampered with by the code under test inside the realm. Mitigations: the pin protocol's two legs, the private summary port, honest labels, and human or re-verify before VERIFIED.
2. **Browser bugs.** Isolation rests on the browser's sandboxed-iframe and CSP implementations. Keep browsers current; the support matrix lists what was checked.
3. **No hard memory cap.** Only soft limits and the kill.
4. **Unverified engines.** Firefox and Safari behaviour is unverified until a person runs RT-01..09 there (see `BROWSER_SUPPORT_MATRIX.md`). Until then the runner should be enabled only on engines that passed.
5. **Licences.** WebContainers, Nodebox and CheerpX are not used (they are not free for this commercial use). Pyodide is MPL-2.0 and is vendored at `public/pyodide/v0.26.4`.

## 8. Sign-off

- [ ] Dutch: §3 findings understood, including that F-1 affects Proof's **Run tests** on main today.
- [ ] Dutch: §5 controls accepted as the design for CC-SBX-03/04.
- [ ] Dutch: §7 residual risks accepted.
