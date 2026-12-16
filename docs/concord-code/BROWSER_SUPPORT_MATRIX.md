# Concord Code: browser support matrix and how the runner boots (CC-SBX-12)

This replaces the cancelled Linux-VM runbook (Dutch Q1). There is no runner host to operate. The "instance" is a sandboxed frame plus a Web Worker inside the member's own Code lens tab.

## How the instance boots in the UI

1. **Proof opens a runner frame.** This is an `<iframe sandbox="allow-scripts">` pointing at the runner route, kept off-screen. Its origin is `"null"`, so it has no cookies and no storage, and it cannot reach the page (threat model C-1).
2. **The runner route answers with its own CSP.** It allows no network, scripts only from `/runner/` and `/pyodide/`, and `blob:` workers (C-2, C-3).
3. **The frame creates a `blob:` worker per run** and tells the host it is ready.
4. **JS/TS.** The host transpiles TypeScript (the `typescript` package already shipped), then sends the program, the tests and a per-run nonce. The worker runs them and replies on a private port (C-6).
5. **Python.** On first use the worker loads Pyodide 0.26.4 from `/pyodide/v0.26.4/` (vendored by `node scripts/vendor-pyodide.mjs`; standard library only) and reuses it for the session.
6. **Timeouts.** The run ends on the host's clock (default 10 s, maximum 30 s). On timeout the host removes the frame, which kills the worker (C-4), and opens a fresh one for the next run.
7. **Results.** The host labels results `DEVICE_EXECUTED` / "ran on your device" and reports device minutes to `cc_device_usage` (no cap; Dutch Q2).

Languages: JavaScript, TypeScript and Python run on the device. **Go, Rust, Java and anything needing a native toolchain are "not on device"**, and the UI says so (CC-SBX-05). There are no Linux images.

## Matrix

Legend: **verified** = RT cases run and passed on that engine and version · **unverified** = not run; do not enable the runner on it until a person runs RT-01..09 · **n/a** = not applicable.

| Property (threat-model id) | Chromium | Firefox | Safari / WebKit |
|---|---|---|---|
| Sandboxed iframe without `allow-same-origin` has origin `"null"` (C-1) | **verified** 158.0.8127.36 headless | unverified | unverified |
| `blob:` worker inside an opaque-origin frame, inheriting the frame CSP (C-2) | **verified** | unverified | unverified |
| `connect-src 'none'` blocks fetch / XHR / WebSocket from that worker (RT-01, RT-02) | **verified** | unverified | unverified |
| Path-scoped `script-src` blocks `importScripts` before any request (RT-03) | **verified** | unverified | unverified |
| No parent DOM, top navigation, popups or storage from the frame (RT-04, RT-05) | **verified** | unverified | unverified |
| Removing the frame terminates its worker (RT-07) | **verified** | unverified | unverified |
| Service worker unavailable in the opaque-origin frame (RT-09; RT-05 in the runner PR's script) | **verified** (`navigator.serviceWorker` absent in the worker) | unverified | unverified |
| Private `MessagePort` channel; forged `postMessage` dropped by nonce (RT-06, RT-08) | **verified** (#2722) | unverified | unverified |
| Pyodide 0.26.4 boots inside the frame under the runner CSP; `js.fetch` / `pyfetch` blocked | **verified** (#2722; also under `next dev` with the real middleware) | unverified | unverified |
| Mobile (Android Chrome, iOS Safari): memory and battery under soft limits | unverified | unverified | unverified |

"Verified" here means measured on 2026-12-03, first with the prototype described in `BROWSER_RUNNER_THREAT_MODEL.md` §5 and then with the committed runner in #2722 (`concord-frontend/scripts/redteam-isolated-runner.mjs`, 15/15), in headless Chromium in a Linux container. It does not cover headed Chrome, Edge, older versions, or any other Chromium build.

## What a person needs to run

- RT-01..09 on current stable Firefox and Safari (macOS and iOS). Playwright's `firefox` and `webkit` projects cover desktop; iOS needs a real device or simulator.
- One headed Chrome run on a low-memory phone with the Python runner, to check that the soft limits (`DEVICE_SOFT`) keep the tab alive.
