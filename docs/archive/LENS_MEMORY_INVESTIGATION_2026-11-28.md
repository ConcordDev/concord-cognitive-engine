> **Dated history, last changed 2026-11-28.** It does not describe Concord today. For that, read [`docs/STATUS.md`](../STATUS.md).

# Lens browser memory: signed-in investigation (2026-11-28)

**Report:** a background Safari tab on `/lenses/code`, signed in for about 10 days, grew
to ~4.4 GB. A guest-mode run (headless Chromium, foreground, 4–25 min per lens, 18
lenses) didn't reproduce it.

**This pass:**
1. read the signed-in paths the brief named;
2. measured a signed-in soak on the code lens;
3. fixed what could be proven, with tests.

## Found and fixed: Monaco providers that outlive their editor

`components/code/MonacoWrapper.tsx` registers Monaco language providers. Monaco's
provider registry is **global** (one per page), so a provider stays registered until
it's disposed.

| Provider | Before | After |
|---|---|---|
| inline completions | registered on **every** editor mount, never disposed | the registration is disposed with the editor (`editor.onDidDispose`) |
| hover / completions / signature (once per language) | read the **first** editor's `semanticRef` forever | each editor maps its model to its own ref (`WeakMap`), and a provider looks up the model it's asked about |

**Why the inline-completion providers piled up:** the Proof workbench keys the editor
`path:rev`. It remounts on every file switch, and on every server-side change to an
open file (`useProject.reload`: renames, replaces, accepted proposals). Each remount
registered one more provider. Monaco then asked **every** registered provider on each
keystroke, so typing sent N requests, and N grew for the life of the tab.

**The semantic providers' problem:** reading the first editor's ref kept that unmounted
instance alive. It also answered hover and completions with the first file's project and
path.

**Tests:** `tests/components/code/monaco-provider-lifecycle.test.tsx` mounts and unmounts
the real `MonacoWrapper` 20 times against a page-global fake Monaco. It checks:
- exactly one live inline provider while mounted, and **zero** after;
- that the shared hover provider answers for the second editor's path, not the first's.

Both tests **fail on `main`** and pass with the fix.

**How big:** each provider is small (closures plus a config object), so this doesn't
add up to gigabytes by itself in a day. It is unbounded, it multiplies traffic per
keystroke, and it's on exactly the lens in the report. It is the one real leak this read
found.

## Read and found bounded (pinned by a test)

`tests/hooks/useSocket-bounded.test.tsx` mounts `useSocket` against a fake socket. It
checks:
- 200 mount/unmount cycles add **no** socket listeners beyond the one-time forwarders;
- event-bus subscriptions return to zero;
- **5,000** of each routed event leave every store at its cap, and all toast timers
  drain.

What the read covered:

- **`hooks/useSocket.ts`.** The forwarders are registered once per page
  (`_globalListenersRegistered`). The per-mount `connect`, `disconnect` and `connect_error`
  handlers and the manager listeners are removed on unmount.
- **`routeToStores`:** every target is capped:

  | Store | Cap |
  |---|---:|
  | `recentDTUs` | 50 |
  | `systemAlerts` | 50 |
  | `dreams` | 50 |
  | `recentMetaEvents` | 30 |

  Invalidations replace cached data rather than adding to it.
- **`lib/realtime/socket.ts`.** One socket for the whole page; the `online` listener is
  wired once; handlers are registered once at construction; `subscribe()` returns a
  matching `off`.
  - `_eventBuffer` is **declared but never used**, so it can't grow.
  - `_lastSeq` has one key per event name.
  - `_joinedRooms` and `_confirmedRooms` only hold rooms someone joined, and are cleared
    on disconnect.
- **`lib/realtime/event-bus.ts`.** `onEvent` returns an unsubscribe, which also deletes
  empty sets; `useEvent` and `useEvents` clean up on unmount.
- **The clock offset** (`lib/offline/db.ts`) is a single number, not a history.
- **The toast slice.** Every toast has a timer that removes it.
- **`lib/api/restart-window.ts`** holds entries only while its window is open, and
  `lib/public-lookup.ts` uses a `WeakMap`.
- **React Query.** No `gcTime: Infinity` anywhere. The shell pollers use fixed keys and
  replace their data; the default 5-minute gcTime drops unobserved entries.
- **Proof autosave timers** (`useProject.ts`) are cleared on unmount.
- **Stores the brief listed as lower probability:**
  - `store/sessions.ts` `activeMessages` grows only within the chat you're in;
  - `store/lattice.ts` `addDTU` has no caller outside its own store, and the socket path
    uses the capped `addRecentDTU`;
  - `store/history.ts` is capped at `maxSize`.

## Measured: signed-in soak, code lens

Setup: local stack, `next dev`, headless Chromium, signed in as a member (the
per-user pollers `social/notifications`, `dm/conversations` etc. confirm it), foreground,
18 minutes. Every 2 minutes it forced GC twice and sampled CDP metrics, plus an init
script that recorded the creation site of every live timer and listener.

| | 0.5 min | 4.5 min | 18.5 min |
|---|---:|---:|---:|
| post-GC JS heap (MB) | 24.34 | 24.74 | 25.08 |
| DOM nodes | 826 | 826 | 826 |
| JS listeners | 895 | 895 | 895 |
| live intervals | 18 | 18 | 18 |
| live timeouts | 41 | 39 | 35 |

After warmup the heap grew about **0.024 MB/min, and the rate fell over the run**: about
35 MB a day if it held, not 4.4 GB over 10 days. All the counters were flat.

The ~51 intervals a minute that are created and cleared are React Query re-arming each
query's refetch interval after every update (`#updateRefetchInterval`). It clears the
previous one, so this is churn, not a leak.

## Still open: what this couldn't see

- **Safari.** WebKit's memory behaviour differs (JIT, back-forward cache, how a hidden
  tab is throttled). The leak may be Safari-specific.
- **Days, not minutes.** A slow leak below ~0.02 MB/min wouldn't show in 18 minutes. The
  long-run soak (job 4) is the instrument for that.
- **Server-pushed churn.** The local box sends few socket events and makes no
  server-side file edits. On production, Kay, agents and accepted proposals change open
  files, and each change remounted the editor and leaked a provider before this fix.
  That matches "signed-in, code lens, long-lived" better than anything else found.
- **Monaco models.** `MonacoWrapper` passes no `path`, so `@monaco-editor/react` reuses
  one model and disposes it with the editor. Models don't accumulate.

**Suggested next measurement:** on Safari, open `/lenses/code` signed in with a project,
switch files and accept a few proposals, then compare Web Inspector → Timelines → Memory
before and after this branch.
