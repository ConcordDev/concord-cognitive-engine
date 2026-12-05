# How many people can Concord hold on the Mac?

**Measured 2026-11-29 on a simulated Mac, not the Mac itself.** Re-run it on the Mac
(below) before quoting these numbers as the Mac's.

## The answer

A step **holds** when page p95 ≤ 1.5 s and fewer than 1 % of requests fail. Capacity is
the last step of the unbroken run of steps that held.

| build | capacity | first step that fails, and how |
|---|---:|---|
| **A — `main` today** (no DTU sidecar) | **50 people** | 100: 56 % of requests time out; 150 and up: **every** request times out, and it never recovers |
| **C — #2446 + #2443 + #2442, sidecar off** | 50 people | 100: no errors, but page p95 1.65 s (200 people: 2.8 s; 300: 5.6 s and 9.7 % failures) |
| **B — the same, sidecar on** | **200 people** | 300: still **no errors**, but page p95 7.3 s |

Per step (page p95 ms / % failed / server RSS MB):

| people | A | C | B |
|---:|---|---|---|
| 10 | 395 / 0 / 2108 | 321 / 0 / 2160 | 220 / 0 / 2141 |
| 25 | 403 / 0 / 2117 | 129 / 0 / 2183 | 199 / 0 / 2203 |
| 50 | 418 / 0 / 1915 | 110 / 0 / 1992 | 131 / 0 / 2071 |
| 100 | 10,002 / 56 / 2194 | 1,652 / 0 / 2282 | 211 / 0 / 2263 |
| 150 | 10,002 / 100 / 1961 | 2,128 / 0 / 2320 | 802 / 0 / 2311 |
| 200 | 10,001 / 100 / 1961 | 2,788 / 0 / 2075 | **1,442 / 0 / 2073** |
| 300 | 10,002 / 100 / 1962 | 5,578 / 9.7 / 2335 | 7,273 / 0 / 2354 |

**Why `main` falls over at 100:** a stall watchdog paused the server through its inspector
during the collapse; both captures were inside the repair agent's lattice audit, which
compared every claim with every other claim (`emergent/index.js`, ~5×10⁹ pairs on 60k
DTUs). It runs on a timer, users or not; an idle server froze on it too. #2446 makes it
O(claims). Once it starts on `main`, the server answers nothing until it ends.

**Why the sidecar is the difference between 50 and 200:** with the fixes, the remaining
cost is the anonymous and signed-in DTU list, filtered on the main thread for each
request. The sidecar moves that filter off it.

## What "simulated Mac" means

| | the Mac (Apple M2, 16 GB) | this run |
|---|---|---|
| Node heap | `--max-old-space-size=3072 --expose-gc` (launchd plist) | the same |
| `NODE_ENV` | production | production (rate limits and the load shedder on) |
| embedder | local CPU embedder | the same (`Xenova/all-MiniLM-L6-v2`, its own process) |
| CPU | 4 performance + 4 efficiency cores | 4 cores (Linux) — fewer than the Mac; the Mac should do at least as well |
| memory | 16 GB shared with Ollama, the frontend and Safari | 15 GB, no Ollama; the server peaked at 2.35 GB RSS |
| DTUs | the real corpus | a 60k-DTU copy |
| LLM | Ollama on the Mac | none (LLM macros fail fast instead of waiting on a model) |
| visitors | each with their own IP through the Cloudflare tunnel | each sends its own `CF-Connecting-IP` (what the tunnel sends) |

Not modelled: swap (the Mac's limit is RAM shared with Ollama — at 2.35 GB the server is
not what fills it), chat/LLM latency, websockets, and the frontend's own CPU.

## A simulated person

Signed in (80 %) with their own account, or a visitor (20 %). Opens a page: the requests a
lens page makes on load, in parallel — `/api/auth/me`, two read macros through
`/api/lens/run`, the DTU list, the Web Vitals beacon; "page time" is until all have
answered. Reads it 4–12 s, opens another. Signed in, polls notifications and guidance
every 15 s. Seeded, so runs are comparable. Failures: 5xx (including a 503 shed), 429 and
timeouts (10 s).

## Re-run it on the Mac

Against a test copy of the data, never the live server (it creates accounts):

```sh
# backend: the launchd flags, a copy of the DB, a spare port
cp server/data/concord.db /tmp/cap.db
PORT=5071 DB_PATH=/tmp/cap.db NODE_ENV=production ... node --max-old-space-size=3072 --expose-gc server/server.js &
node scripts/load/mac-capacity.mjs --base http://127.0.0.1:5071 --pid $! --out cap.json
```

Repeat with `CONCORD_DTU_SIDECAR=1` and the sidecar running for the "after". Add
`--macros file` to use your own list of read macros ("domain name" per line).

Mistakes the first runs made, so a re-run doesn't repeat them: sharing a few accounts
among many simulated people trips the per-user limits (one account per person is the
default now); without per-visitor IPs every visitor is one IP and the per-IP limiter
throttles them as one (the script sends `CF-Connecting-IP`; pass `--no-cf-ip` for a server
reached directly); in `NODE_ENV=production` `CONCORD_RATE_LIMIT_BYPASS` is ignored by design.
