# What a Concord tab holds in memory (the 4.4 GB Safari tab)

**Measured 2026-11-29 in headless Chromium on Linux, not in Safari on the Mac.** Safari wasn't available. What a page *keeps* (detached DOM, listeners, caches, timers holding closures, WebAssembly memory) is the page's own doing and is kept in both browsers. The absolute sizes differ between engines.

## Short answer

A normal session doesn't grow the tab toward 4 GB. The tour below moves one tab through 14 heavy lenses twice, signed in, on a 60k-DTU database:
- **JS heap:** levels off at about 28 MB;
- **renderer process:** about 350 MB;
- **GPU process:** about 130 MB;
- **heap snapshots:** no detached DOM, and 1.5 MB of growth between rounds, almost all compiled code.

So the 4.4 GB comes from something this tour can't exercise. In order of likelihood:

1. **A dev server.** Check whether the Mac serves the site with `next dev`. In development React keeps extra bookkeeping per component, Turbopack loads each lens's code unminified with source maps, and HMR keeps old module versions. I tried to measure that here and couldn't. Partway through the dev tour the backend (`main`) locked up: three inspector stack samples all sat in the repair agent's O(n²) lattice-audit loop (`emergent/index.js:3241`), the freeze #2446 fixes. From then on the lenses rendered only their error shells, so the dev row below is not a measurement. On the Mac, the cheap test is to look at what serves the site.
2. **The Unity world.** `apps/concordia-living-world/unity-client/ProjectSettings/ProjectSettings.asset` starts the WebGL heap at 32 MB and lets it grow geometrically to **2,048 MB** (`webGLMaximumMemorySize`). WebAssembly memory can grow but never shrink, so a long session in the world keeps its high-water mark, up to 2 GB plus textures in GPU memory, until the iframe goes away. The player lives in an iframe that only the world lens mounts, so leaving the lens should free it. Safari returns that memory to the system lazily. The Unity build in this repo is a stub (`public/unity-client/Build/*` are about 130 bytes each), so it couldn't be run here.
3. **Hours, not minutes.** The tour lasts about 6 minutes, with no live socket traffic or media playback. Anything that appends to an array per realtime event (feeds, chat streams, presence) only shows up over hours.

## The numbers

Tour: `concord-frontend/scripts/memory-tour.mjs`. It signs in, opens the first lens, then moves through the rest with the app's own client-side router (as a person does, keeping one document), and dwells 8 s on each lens. Two passes. After each lens it forces two garbage collections over CDP, then records the JS heap, DOM nodes, listeners, documents, and renderer and GPU process RSS.

Lenses: chat, world, graph, feed, music, studio, code, news, healthcare, finance, calendar, conkay, dtus, atlas.

| run | data | JS heap, first → end of round 1 → end of round 2 | renderer RSS | GPU RSS |
|---|---|---|---|---|
| production build (`next build` + `next start`) | nearly empty account | 11.8 → 24 → 25 MB (12 lenses) | 287 → 380 MB | 107 → 161 MB |
| production build | 60k DTUs | 12.3 → 27.9 → 28.7 MB | 288 → 356 MB | 105 → 138 MB |
| `next dev` | 60k DTUs | not valid: the backend (`main`, without #2446) locked up in the lattice audit mid-run, so the lenses didn't render (DOM nodes stayed near 700–1,300, and ConKay never reached the GPU) | — | — |

Largest single steps:
- **ConKay:** +6 MB JS heap and +70 MB GPU, from its three.js workshop. It gives most of it back on the next lens.
- **atlas:** +2.7 MB.

Heap diff, round 1 → round 2 (`scripts/heap-snapshot-diff.mjs`, production build): total self size 41.9 → 43.4 MB. Detached DOM stays at 0 nodes. The largest growth is +1.4 MB of compiled `code`, and nothing else is over 0.1 MB.

## Finding it on the Mac, in Safari

1. **Is the frontend a dev server?** Check what serves the site (`ps aux | grep next`). If it's `next dev`, see (1) above.
2. **Which page is it?** Safari: Develop → Show Web Inspector → Timelines, with the Memory and JavaScript Allocations instruments on. Record while moving through lenses. The Memory timeline splits JavaScript, Images, Layers and Page. A big "Page" or "Layers" share points at WebGL or canvas, which means Unity, ConKay or the graph.
3. **Is it the world?** Note the tab's size in Activity Monitor, open the world lens and stay a few minutes, then leave it. If the size jumps on entering and stays after leaving, that's Unity's WASM heap. Lowering `webGLMaximumMemorySize`, or making sure the iframe is removed, is then the fix.
4. **Is it time?** Leave one ordinary lens open for an hour with the Memory timeline running. Steady growth with no navigation is a realtime accumulator.
5. **The same tour in Chromium on the Mac**, against the real data:

   ```sh
   cd concord-frontend
   CONCORD_WALK_MEMBER_USER=you@example.com CONCORD_WALK_MEMBER_PASS=… \
     node scripts/memory-tour.mjs --base http://localhost:3000 --rounds 2 \
       --lenses chat,world,graph,feed,music,studio,code,news --out tour.json --snapshots snaps
   node scripts/heap-snapshot-diff.mjs snaps/round-1.heapsnapshot snaps/round-2.heapsnapshot
   ```

   Renderer and GPU memory are only read on Linux. On macOS those columns are empty, so use Activity Monitor alongside.
