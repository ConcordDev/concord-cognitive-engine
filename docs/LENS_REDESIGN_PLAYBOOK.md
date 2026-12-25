# Lens Redesign Playbook

How a lens gets rebuilt into its own product: the method used on the Retail
lens ("The Stall", 2026-11-18, branch `claude/modest-allen-u4breb`,
commits `f2b756286` → `992460ac2`, follow-ups in issue #2392). Follow it in
order. Each step has a gate, and a step isn't done until its gate passes.

Run this inside `docs/LENS_ASSEMBLY_LINE.md`, which adds the product stages
(users and jobs, parity with depth, first run, in and out, an outside role walk)
around these steps so a lens comes out finished in one pass.

Companion docs: `docs/LENS_CONSOLIDATION_PLAYBOOK.md` (un-stacking a welded
page; do it first if the lens scores heavy in `audit/lens-stacking-report.md`),
`docs/UI_QUALITY_RUBRIC.md` (the premium bar), CLAUDE.md "How we work here"
(honesty, compute-don't-guess, the anti-cheat guard).

---

## The two hard rules

1. **Shared: the left bar and the top bar. Nothing else.** The platform's
   left sidebar and the top bar (topbar plus the lens header row with
   destination tabs and share/export) stay exactly as they are on every lens.
   Everything below them, where the user actually works, belongs to the lens.
   No `NorthStarFrame`, `ShellPreview`, `RealtimeDataPanel`, generic action
   walls or shared hero banners inside the lens body.
2. **No two lenses share a theme or a look.** Each lens gets its own
   identity: its own concept, palette, type, textures, layout shape and
   signature interactions. Re-skinning another lens's identity with new
   colours doesn't count. Before designing, check the **Identity registry**
   at the bottom of this doc. When you ship, add your lens to it. If a
   proposed identity is close to a claimed one (same concept, same reference
   product, same palette family, same signature interaction), change it.

---

## 0. Start from the lens kit

Every redesign starts from `node scripts/new-lens.mjs <lens> --identity "<Name>"` (docs/LENS_KIT.md):
the receipt card, sourced numbers (no number on screen without a source and an uncertainty,
enforced by `tests/lens-kit-number-rule.test.ts`), honest loading/empty/error states, the
390px layout and tab strip, the dialog, the contrast contract and a starter check spec. The
kit shares behaviour and guarantees, never a look: the identity is still the lens's own.

## 1. Audit the lens

- List every backend action the lens has
  (`grep -c 'registerLensAction("<domain>"' server/domains/<domain>.js`,
  plus any inline `register(...)`) and read the current page and its
  components.
- Find the stacking: duplicate surfaces (Retail had **two** registers),
  shared chrome, tab strips piled on tab strips, panels nobody reaches.
- Read `docs/lens-specs/<lens>-capability-map.md` if it exists. Trust the
  code over it.

- **Use it, merge it, or retire it** (owner, 2026-12-24). A large share of the
  backend has no button leading to it. For this app, give every action one of
  these, and list the result in the dossier:
  - **Use:** it does something worth having, so a screen does it.
  - **Merge:** another action now does the job. Keep the old name working if
    agents or other apps call it.
  - **Retire:** it is wrong, fake or pointless. Remove it with its tests.
  - **Held:** it belongs to another app, or needs a key, moderation or a
    source. Say which.

**Gate:** you can name the user's core job, every surface that serves it,
and every duplicate or dead surface.
No action is left without one of the four.

## 2. Agree the identity before writing code

- Name the **job** (Retail: ringing up sales and running a small shop) and
  **one reference product** (Retail: Shopify POS + admin). One, precise.
- Pitch **2–3 directions with distinct personalities** to the owner, each
  with its feel, palette, type and "what makes it fun to stay". The owner
  picks or mixes (Retail: the Market Stall's energy plus the Corner Shop's
  warmth became "The Stall").
- Define the **fun**, and tie every bit of it to a real event: the bell
  rings on the server's `goal_hit` stamp, a till-roll line inks in when the
  server confirms it, the cha-ching plays on a completed sale. Motion with no
  event behind it is fake and not allowed.
- Check the Identity registry (rule 2).

**Gate:** the owner approved a named direction, and it's unique in the
registry.

## 3. Backend first: close the gaps the design needs

- Every feature in the design gets a **real macro**. If the design needs it
  and the backend can't do it, build it; never fake it in the client.
  Retail added: line edit / parked sales / void / customer attach / gift-card
  split tender, then custom price tags, product photos, hourly day board +
  goal, customer insights, till sessions, milestone stamps.
- **Reuse platform paths**, never parallel ones: photos go through the real
  `POST /api/artifact/upload` (type sniffing, quota, owned DTU) and are only
  *linked* by the lens; ledgers mint via `ctx.macro.run("dtu", "create", …)`.
- **Validate hard:** `finiteOrNull` / bounds on every number, whole-number
  quantities, ownership on every cross-object reference, file type and size,
  control characters stripped from text, per-user state isolation.
- Atomic money: validate every tender before writing anything, then write
  the order and spend balances in the same handler.

**Gate:** `node --check` clean; no client-only feature anywhere in the
design.

## 4. Test every new macro two ways

- **Behavioural:** exact expected values, computed and hand-checked, not
  pasted from output (`server/tests/depth/<lens>-*-behavior.test.js` via
  `lensRun`).
- **Adversarial:** garbage numbers (`NaN`, `Infinity`, `"1e999"`,
  negatives, zero, booleans, out-of-range), someone else's data / another
  shop's ids, double actions (close twice, open twice), injection-shaped
  text, wrong or oversized files, and "refused calls write nothing".
- Make time-dependent tests deterministic (Retail's day-board test was
  flaky in the last minutes before UTC midnight until fixed).
- Run the **whole domain's suite**, not only the new file (Retail: 328).

**Gate:** all green. A pre-existing red test you touch gets fixed or named
with its blocker (CLAUDE.md §8).

## 5. Frontend: the lens owns its body

- `app/lenses/<lens>/page.tsx` is a **thin mount** (Retail: 25 lines):
  `LensShell` + the lens app. One navigation state for the whole lens.
- Put the identity in **one token file** (`components/<lens>/app/<name>.css`):
  colours as CSS variables, textures, motion keyframes, a
  `prefers-reduced-motion` / `data-reduced-motion` off-switch. **No inline
  hex** in TSX. The lens's own fonts go through `next/font/google` in one
  module.
- Every on-screen number is a macro result. **Optimistic UI** reconciles
  with the server or rolls back visibly with the server's reason.
- **Cover every section.** Rebuild the core surfaces bespoke; give the
  remaining views the identity through a scoped theme layer (e.g.
  `.stall-page`) plus a header per view. No view may read as generic.
  Never define components inside render (it remounts panels and drops their
  state); use helpers.
- Sounds, if any: synthesized, opt-in, played only on confirmed results.
- **It has to look as deep as it works** (owner, 2026-12-24). Home must never be
  the best-looking page on the site. Each lens gets real material (grain, light,
  shadow, gloss where the material has it) and one signature moment as rich as
  the Orrery's, tied to something the server has confirmed. The working screens
  around it stay calm and quick, and reduced motion shows the finished state.
- Accessible names on every control. Check that labels don't collide
  (Retail's "Price" field collided with "Hand-written price tag").

**Gate:** `tsc --noEmit` clean (give it heap:
`NODE_OPTIONS=--max-old-space-size=12288`, and confirm the exit code, since an
OOM looks like an empty error list); eslint 0 errors; vitest for the lens
green.

## 6. Verify in a real browser against a real backend

- Boot `server.js` and `next dev`, register a user from the browser (the
  backend blocks non-browser clients), seed real data through the macros.
- **Drive the whole user day** in Playwright (Retail: open the till → set a
  goal → upload photos → sell with a regular and a price tag → cross the
  goal → close the till), then **cross-check every number through the API**
  (e.g. $145.75 + 8.875% tax = $158.69; drawer 100 + 200 − 41.31 = 258.69).
- Screenshot **desktop and phone**, and look at them. Load **every section
  view** and check none crashed (a contact sheet makes this fast).
- This step finds what tests miss. On Retail: a double-cart race on fast
  taps, the till ledger silently refused as a duplicate DTU title, phone
  overlap, unreadable numerals in a display font, a stamp colliding with
  content.

**Gate:** the full day works, the numbers reconcile, and screenshots
reviewed with no defects left open.

## 6b. Make it ready to share

Each app gets its own launch day (owner, 2026-12-24). It isn't finished until:

1. **One clean link opens it.** `/lenses/<lens>` works signed out, on a phone
   too, and lands in the app instead of an error or a sign-in wall.
2. **The link looks good when shared.** It has the app's own title, one plain
   sentence and its own picture, not the site-wide card. The sentence is in
   `lib/shell/app-lines.ts` and must stay true, so check it when the app
   changes. The picture (`/card/<app>.jpg`) is the app's icon beside a photo of
   its real screen. When a redesign is finished, give it sample work in
   `scripts/app-screen-samples.mjs` and run
   `node scripts/capture-app-screens.mjs <app>`; until then the card shows the
   icon large. After changing a symbol run `node scripts/generate-app-symbols.mjs`.
3. **A visitor can try it before signing up.** The sample is marked as a
   sample, saves nothing and runs the real tools. Never show a visitor
   "would not load".
4. **It has one moment worth recording.** Name it in the capability map: what
   to click, and the real result it ends on, in under 20 seconds.

Before building anything new for step 4, look through what the lens's backend
can already do that no screen shows.

## 7. Gate, commit, push

- Final run: tsc, lens vitest, eslint, the domain's backend suite,
  `node scripts/grade-ux-polish.mjs --honest` → the lens is `polished`, 0
  anti-patterns, 0 inline hex.
- Revert generated artifacts (`git checkout -- audit/`,
  `concord-frontend/next-env.d.ts`) and delete `concord-frontend/AGENTS.md`
  (written by `next dev`). Stage named files only.
- Commit by unit: backend + tests, then frontend. Messages state what was
  verified and with which numbers.
- Update `docs/lens-specs/<lens>-capability-map.md` with a dated note, add
  the lens to the **Identity registry** below, and log remaining limits as
  a follow-up issue.

---

## Identity registry

One row per redesigned lens. A new identity must differ from every row on
concept, reference product, palette family and signature interaction.

**The frame.** The top bar, side bar, the strip under the top bar and the phone's bottom bar stay in the same place in
every app, but they are made of that app's material: walnut round Finance, green glass round Real Estate, brushed steel
round Lab. Every redesign adds its line to `concord-frontend/lib/shell/app-frame.ts` (a dark base, the accent for the
inlay, a grain). `tests/app-frame.test.ts` fails if two apps share a material or the bars' text would be hard to read.

| Lens | Identity | Reference | Palette family | Type | Signature interactions | Tokens |
|---|---|---|---|---|---|---|
| `retail` | **The Stall**: a market stall at dusk | Shopify POS + admin | chalkboard green-black, wood, brass, receipt paper, tomato, leaf | Permanent Marker (sign), Caveat (chalk/hand, numerals), Courier Prime (till roll) | crates with stock fill + hanging price tags; till roll that inks lines in on server confirm; rubber-stamp milestones; goal bell; open/close the till | `components/retail/app/stall.css` (`--stall-*`) |
| `conkay` | **The Proving Ground** (approved 2026-12-20, identity B): Kay first, then the proving ground — every build a numbered run ending PASS/FAIL/MISMATCH, spec strip pinning material/units/run, PASS stamp only when checker geometry matches and recompute agrees | Iron Man workshop FUI (Jayse Hansen) for feel, Fusion 360 for function | asphalt #0C0F14, safety orange #F2762E (load/active/warning), signal green #3ECF6E PASS only, amber MISMATCH/not-checked, red FAIL | Chakra Petch (HUD labels), JetBrains Mono (numbers) | wireframe → materialise on a real solve; scan plane only while a solve is in flight; callouts anchored to the governing member; Kay as a ring of light driven by real mic level / speech / in-flight state; table · wall · under the hood; Kay first: a full-screen conversation with everyday starters (think it through / look it up / make something / your stuff), nothing typed there is read as an I-beam edit, the Workshop opens on a build and is one click back; Kay thinks then looks up — opinions, advice and explanations get her own reasoned view, facts that change or must be exact get a search, your own data goes to your lenses; **build anything** — Kay plans any physical thing as parts with every applicable solver check (frames, pressure, pipe flow, heat, DC power, mixtures, mass/cost), the report beside the 3D parts says what passed, failed and was not checked and why, in the person's own units; the fixed beam/robot/car/truss tools are fast paths | `components/conkay/workshop/workshop.css` (`--ws-*`, `.ws-tokens` for the ⌘J overlay) |
| `studio` | **The Booth**: a recording booth and control room; one song, three rooms (Write · Produce · Mix) | Ableton Live session/arrangement for workflow, an SSL/Neve console for feel | warm black walls, brushed-metal console, cream VU faces with amber backlight, tape-red record light, scribble-strip tape | Bebas Neue (engraved labels, room keys), Gochi Hand (scribble strips), Share Tech Mono (LED counters/readouts) | VU needles with real ballistics from analyser RMS; tuner needle from the live Pitch Correct worklet; record light lit only while recording; one-tap Tune vocal with measured before/after cents; MIDI learn from a real controller; song sections you jump and loop | `components/studio/booth/booth.css` (`--bo-*`) |
| `music` | **Liner Notes**: a bright, quiet gallery where independent artists release and sell their music | Apple Music (Listen Now, library, player) for clarity; Bandcamp for the artist storefront | paper white with ink, each page washed in its cover's measured colour, one red accent; warm ink in dark mode | Fraunces (serif headlines, the artist's note), Inter Tight (interface), IBM Plex Mono (durations, prices, BPM/key) | cover-tinted release and artist pages; the artist's liner note set like a printed sleeve with a drop cap; credits and a remix family tree that pays its sources; Buy that only turns to "In your library" on the server's word; equaliser bars only while audio plays | `components/music/liner/linernotes.css` (`--ln-*`) |
| `code` | **Proof**: a calm, keyboard-first editor where every change carries its evidence and GitHub opens only when that evidence is green | Zed and Linear for calm speed and keyboard-first flow; GitHub's pull-request review for reading a change | deep ink-graphite, hairline rules, no shadows; exactly one meaningful colour, lime "proved", used only where a check passed and on the push control when the whole proof is green | Geist (interface), Geist Mono (code, the ledger, every number) | the seal: a ring of five check segments, each in its check's state, that closes into a lime PROVED stamp only when the ledger is green (a mini seal rides the top bar); checks read as numbered ledger entries with dotted leaders to their verdict; the editor gutter marks exactly the lines the proved diff adds (lime) and where it removed lines (coral notch). The Proof Strip: types (TypeScript service), lint, tests and a run (in your browser, bound to a fingerprint of the code), and a per-file read diff, each proved or open with its reason; a check that turns proved lands visibly; push goes to a governed proposal on a new branch and only on approval; AI edits arrive as diffs to accept or discard, never silent writes; ⌘P / ⌘⇧P / ⌘↵ / ⌘⇧↵ / ⌥R | `components/code/proof/proof.css` (`--pf-*`) |
| `news` | **The Situation Room**: a night-shift operations room where the world map is the front page — where the world is reporting from, read from the stories' own words | A newsroom wall / ops-centre world board for the map-first layout; Ground News for comparing coverage across outlets | deep navy with a faint plotting grid; a violet → rose → coral heat ramp for reporting volume; coral only for live (last 3h, live lamp); periwinkle dashed rings for outlet-country-only placements | Barlow Condensed (labels, place names, big counts), Barlow (reading), Azeret Mono (UTC clock, timestamps, numbers) | countries heat by how many stories name them; pulses for the last 3h; great-circle arcs between places named in the same story; a 72/24/6h timeline you drag or replay; a dossier that says in words why every story sits where it does; the Desk drawer (briefing, alerts, library, analyst, delivery) | `components/news/room/room.css` (`--sr-*`) |
| `market` | **The Auction House**: an evening saleroom where people sell the DTUs they made for Concord Coin | Christie's / Sotheby's online catalogue and saleroom; Etsy-style filtering for browsing | oxblood band over warm cream catalogue paper, brass rules; oxblood is the house (navigation, buy), brass is the drawing, a red wax stamp marks sold | Cormorant Garamond (lot titles, italic; catalogue numbers in small caps), Jost (everything else) | lots as printed plates with an engraved catalogue number and cover; facet rail with real counts; two-step buy that shows the maker's net and your balance after; the front window drawn by lot every hour from a published seed the browser can redo; the commission pay board with escrowed rewards and server-run checks; consign with a live plate preview; keys 1–6 rooms, / search, esc close | `components/market/house/house.css` (`--ah-*`) |
| `art` | **The Atelier**: a north-lit painter's studio that opens straight onto the canvas | Procreate / Krita for the painting surface; a real studio's brush tray, mixing slab and pinned reference wall | raw linen and gesso white, charcoal ink, one cadmium-orange accent for what's in hand; ultramarine only for outside reference material | Young Serif (the piece's name, room titles), Work Sans (every control) | the canvas on an easel with north light; a brush tray with the tool in hand lifted and stained cadmium; a mixing slab (loaded colour, dabs, palette swatches that load the brush); the studio wall (layers, references + Met/AIC museums, colour, tools, notes); pieces as small stretched canvases; Put on sale renders the canvas and consigns it to the Auction House with the piece it came from; keys B/E/V/L/G/I/T/R/O/N, [ ], ⌘Z / ⇧⌘Z | `components/art/atelier/atelier.css` (`--at-*`) |
| `chat` | **The Notebook**: a working notebook on graph paper where every reply is a numbered entry and what backs it is pinned in the margin | Claude.ai / ChatGPT for the conversation; a lab notebook for the page (numbered entries, a ruled margin, evidence beside the claim) | warm paper with a faint blue plotting grid, pencil-grey ink, a red margin rule and red-ink entry numbers; highlighter yellow only for the current choice; blue ink for links | Newsreader (replies and headings, serif), Instrument Sans (interface), Kalam (the handwritten date, entry numbers and "you") | entries numbered in the margin; citations, tool runs and computed numbers pinned in the margin beside the entry that used them; one "Answer as" picker (your assistants, ways of answering, voices); starters as index cards that fill the composer, never send; signed in the server is the record (the list, thread, rename and Branch from here all live on the server; branching copies the saved rows into a new conversation); an honest note in place of a reply when no model is available | `components/chat/notebook/notebook.css` (`--nb-*`) |
| `podcast` | **The Transcript Page**: episodes read like magazine features; the transcript is the page and it follows the audio | Apple Podcasts / Pocket Casts for listening; Descript + Apple Podcasts transcripts for the read-along; Buzzsprout for the creator side | cool newsprint grey with a faint halftone grain, black ink, a double rule under the masthead; one signal orange for what is being said now (and the one action that matters) | DM Serif Display (masthead, headlines, chapters), Source Serif 4 (the transcript), Archivo (controls), DM Mono (timecodes, numbers) | the passage being spoken is underlined in signal orange as the audio moves through it, from real WebVTT/SRT/feed timings only (untimed text says it can’t follow along); tap a passage to hear it from there; timecodes in the margin, chapters as section heads, speakers as small caps; the press bar along the foot (resume, sync, speed, sleep, skip-intro, skip silences, chapter ticks, where a preview ends); supporters-only episodes stop at a dashed preview line with the pass beside it; tips that say what the creator gets after the transfer fee; Your show with a public RSS feed and Apple’s readiness list; keys 1–4, Space, Alt+←/→ | `components/podcast/press/press.css` (`--tp-*`) |
| `dtus` | **The Binder**: a collector's binder where every DTU is a card you design, filed on its shelf | NFT/trading-card collections (OpenSea-style card display, Pokémon/TCG binders) for the collecting and designing; Are.na for connecting blocks into new work | deep binder vinyl with clear pockets, white card stock, one ink per shelf (works magenta, specs cyan, documents amber, knowledge violet; data, records, parts, system muted), gold for the one action; holographic foil only on verified knowledge | Bricolage Grotesque (card names, masthead), Outfit (controls), Fragment Mono (serials, counts) | shelves that hide personal context and machine rows unless filtered in (and say how many); cards designed by their owners (frame, stock, accent, layout, title type, art); a 3D flip to the card's back (claims, sources, the check receipt claim by claim, lineage); connections with their reasons, cross-shelf pairs as fusion candidates; the fusion table makes a new card crediting both; Check its claims runs the real verification gate and publishing knowledge needs a current, non-refuted receipt (empirical needs a source); foil follows the pointer; keys m / l / [ / ] | `components/dtus/binder/binder.css` (`--bd-*`) |
| `film-studios` | **The Production Office**: a working film office, with a public cinema next door | StudioBinder for the office (stripboard, breakdown, call sheets); DaVinci Resolve for the cutting room and review | call-sheet paper on a dark slate wall, clapperboard stripes, gaffer-tape red for the one action; the stripboard's industry colours carry meaning (white INT. day, yellow EXT. day, blue INT. night, green EXT. night, pink dawn/dusk); screening rooms go dark | Oswald (slates, rooms, titles), Manrope (controls), Cutive Mono (sluglines, timecodes, codes) | productions as slates and scenes as coloured strips; rooms along a corridor (Script, Breakdown, Shots, The board with call sheets, Budget & crew, Cutting room, Screening room, Release); real footage uploads that keep their real length; a program monitor that plays the cut as cut, clip after clip from each clip's own footage, skipping clips without footage and saying so; versions with notes pinned to the exact timecode, click to jump; screenings joined by an unguessable code where only the host drives play/pause/seek and guests follow, chat signed by the signed-in person, guests may stream the host's private cut only while the screening runs; Release free or priced in CC (95% to the filmmaker), with a stream-enforced preview of 15–90 s that stops cleanly where it ends; the Cinema of one-sheets, film pages with credits, buy, a library, and screenings of a film only its owners can join | `components/film-studios/office/office.css` (`--fo-*`) |
| `animation` | **The Light Table**: a hand animator's desk | TVPaint / Toon Boom Harmony for the drawing desk; the paper exposure sheet (X-sheet) every studio times on | warm grey desk, a backlit drawing disc with a peg bar, white paper; onion skins in the animator's blue pencil (drawings before) and red pencil (drawings after); the X-sheet's printed blue rules with notes in pencil; the red pencil is also the one action | Josefin Sans (titles), Figtree (controls), Shadows Into Light (pencil notes on the X-sheet), Red Hat Mono (frame numbers) | draw on the disc with 0–3 onion skins either side, tinted and fading by distance; the X-sheet as the timeline, one row per film frame with each drawing held for its exposure (−/+ right on the sheet), action/dialogue/camera written in pencil, and the soundtrack's real waveform in the sound column; playback on the clock with the soundtrack (the animator's own uploaded audio) from each track's start; export that is what it says (WebM VP9+Opus, MP4 H.264, animated GIF, ZIP of PNGs) checked against the browser's real encoders; publish the render free or in CC with a preview shorter than the piece, or none; a screening wall for published work; share links that play signed out with their soundtrack and stop when revoked | `components/animation/table/table.css` (`--lt-*`) |
| `graph` | **The Star Chart**: the knowledge lattice as an engraved star atlas, your maps as your own constellations | Stellarium / old star atlases for the look; Obsidian's graph view and Neo4j Bloom for the exploring | deep indigo night, stars coloured by spectral class (the DTU's shelf: B specs, A knowledge, F data, G works, K documents, M parts, D your notes) and lit by magnitude, constellation figures in pale gold, a faint RA/Dec grid; parchment text; atlas gold is the one action, teal is "yours" | IM Fell English (constellation and star names, italic), Sora (controls), Space Mono (catalogue numbers, magnitudes, coordinates) | magnitude on the astronomical scale from real links + citations; constellations by deterministic Louvain, named for their brightest star, on a stable seeded chart; a telescope (scroll/pinch zoom about the pointer, drag, keys) that eases to a star you search for; a catalogue card with the magnitude's cause, lineage (builds on / built on by), links and your charts; routes plotted between two stars, never through what you can't see; your maps drawn over the sky for you alone; a survey running the graph's own analysis over exactly the charted stars; the Chart room for maps and mind maps | `components/graph/sky/sky.css` (`--sk-*`) |
| `photos` | **The Darkroom**: a photo editor — import, cull, develop and release; the photo large on a neutral surround | Adobe Lightroom Classic (Library / Develop, the panel stack, the filmstrip, cull keys) | neutral greys only (#0f0f10 → #2a2a2c), a true mid-grey surround so tones read by eye, one safelight red (#e0472f) for the active tool and the selection, stars in amber, colour labels red/yellow/green/blue/purple | IBM Plex Sans Condensed (tracked panel headings), Hanken Grotesk (controls), Chivo Mono (every number: slider values, exposure, ISO, sizes), Spectral (a photograph's title, italic) | one develop pipeline shared byte-for-byte by the live preview (a Web Worker on a proxy: small while dragging, sharp on release) and the full-resolution export (a render worker on the original), pinned by a parity test; a live RGB histogram with clipping triangles and a clipping overlay; sliders you drag, nudge, double-click to reset or type into; a monotone tone curve per channel; an 8-band colour mixer; crop with aspect presets, rotate, flip and straighten by drawing the horizon; radial, linear and brush masks with their own adjustments and an overlay; spot heal (auto-picked clean source, tone-matched) and clone; history, snapshots, presets, copy/paste of chosen setting groups; culling with 0–5 / P / X / U / 6–9 and smart albums; export keeps camera EXIF, location only when asked; releases free or sold in CC with a watermarked proof and the edit frozen at release | `components/photos/darkroom/darkroom.css` (`--dr-*`) |
| `board` | **The Cork Wall**: index cards pinned in columns on a cork wall, shared for real | Trello for the board and card back; a real office cork board for the feel | cork brown with a speckled grain, masking-tape column headers, cream ruled index cards with a red top rule, washi-tape labels (red/orange/yellow/green/blue/purple/pink/gray), pushpin red for the one action that matters | Reenie Beanie (marker on tape: column and board names), Nunito Sans (cards and controls), Overpass Mono (dates and counts) | real shared boards by username (viewer comments, editor changes, admin manages people and automations, owner deletes) with an honest refusal per role; live updates to everyone on the board with who did what; who's here now; drag with a pushpin drop line or [ ] keys, optimistic and rolled back visibly on refusal; card back with checklist, comments, links, history; automations that run on every move / add / finished checklist; templates; My tasks across every board; one-time import of the old task list; Timeline, Table and Flow (cycle/lead time from recorded column moves) | `components/board/wall/wall.css` (`--cw-*`) |
| `education` | **The Reading Room**: a library reading room where anyone teaches and anyone learns | Coursera and Khan Academy for the course, lesson and check; a real library card catalogue and reading carrel for the feel | library green walls, mahogany rail, brass label plates on a card-catalogue cabinet, typewritten cream index cards with a red rule and a punched hole, cream book pages, the green glass of a banker's lamp pooling light over the carrel; lamp green is the one action, a red ribbon is progress | Libre Baskerville (everything read: lessons, title pages, certificates), Special Elite (typewritten catalogue cards, call numbers, stamps), Public Sans (controls) | anyone publishes a course free or for sale in CC (dtu.create → marketplace.list → purchaseWithRoyalties, preview lessons open, the rest locked until bought); lessons hold a markdown reading, an uploaded or linked video and a check (one/several options, a number with tolerance, accepted words) graded on the server, answers never sent to the browser until passed; completion is earned (pass the check, or open the lesson) and a certificate needs every lesson, issued with an `RR-` code anyone verifies signed out; reviews only from learners who finished a lesson; the margin: a tutor that reads the lesson (honest when no model runs), private notes stamped at the video moment, the lesson's Q&A with the creator and classmates (accept an answer, one vote each), flashcards into a course deck with SM-2 review in My carrel; the creator's desk: title page, lesson editor with a check builder, publish/unpublish, learners funnel, pass rates, revenue | `components/education/reading/reading.css` (`--rr-*`) |
| `creative-writing` | **The Galley**: the page is the product, the app is the desk around it | Scrivener for the binder/manuscript/inspector; iA Writer for focus mode | warm paper (`#F4F1EA` / dark `#1B1A17`) on a slightly darker desk, ink, lead-grey controls, one proofing green for the action; amber only for unsaved text | Literata (all prose, 19px/1.65), Figtree (controls), Fragment Mono (counts and proof strip). Not Newsreader: Chat's Notebook owns it | three columns (binder 260, page, inspector 320, collapsible; bottom sheets on a phone); lens-owned focus overlay that hides all site chrome (Escape leaves); a proof strip slides in from the right only when the server confirms a snapshot; page rows with words, last edited and first line; one search over pages and scenes | `components/creative-writing/galley/galley.css` (`--gl-*`) |
| `hr` | **The Punch Clock**: a shop-floor time clock; every person is a manila time card in a steel rack, and the card is stamped only when the server confirms the punch | BambooHR for the records; Homebase for the time clock and the worker's phone punch | manila card stock on a mid steel grey-green rail, enamel black for ink and the clock case, carbon-copy blue as the one action colour (stamps, primary buttons) | Big Shoulders (rooms, card names), Mulish (controls), Sometype Mono (every time, hour total and money amount) | five rooms (Rack, Clock, Pay Window, Hiring Board, Back Office); a rack of time cards that show who is IN now and take an IN or OUT stamp only after `clock-in`/`clock-out` return ok; a refused punch says why in words and stamps nothing; a worker phone view (Punch, Time off, Pay stubs, Me) with a thumb-reach punch button and an invite-link sign-up; pay runs that preview, then confirm, and say they only calculate; keys 1–5 rooms, N add a person | `components/hr/app/punchclock.css` (`--pc-*`) |
| `projects` | **The Relay**: a relay race; every issue is a baton, every person a runner in a lane, and work changes hands only when the server records the hand-off (Projects, Consulting and Services are rooms of one lens) | Linear for the issue work, Harvest/Float for time and capacity, Calendly for the public booking page | dark slate track with faint chalk lane lines, chalk-white text, one hot signal orange (#ff6a1f) for the action and the baton; green/amber/red lamps only for load and refusals | Saira Condensed (rooms, titles), Albert Sans (controls), Spline Sans Mono (issue keys, hours, money) | rooms as stations along a lane (Work, Pipeline, People, Time & billing, Bookings, Portal, keys 1–6); the baton slides from the old assignee to the new one only after `task-update` returns ok, and never on a refusal; first-run "What do you run?" picks the rooms; one New menu; reduced motion rests the baton at the new runner | `components/projects/relay/relay.css` (`--rl-*`) |
| `manufacturing` (with `supplychain`, `logistics`) | **The Departure Board**: a freight-terminal board; every row is a work order, purchase order, shipment or stock line, and its status is a flap that flips letter by letter only when the server confirms a change | A freight/airport departure board for the look; Katana and Linnworks for what operations people do (make, stock, buy, ship) | charcoal panel and row greys, flap white, caution grey for secondary text and the "by hand" tag, signal green as the only action colour, exception red only for a real exception (short stock, late PO, failed delivery); light theme on paper | Archivo Narrow (rows, flaps), Archivo (controls), Space Mono (codes, quantities, times) | four places (Make, Stock, Buy, Ship) over one stock, one PO and one shipments store; board rows with a status flap that flips only after a refresh returns a different status; a record drawer with history; a shipment's status carries a "by hand" tag until a carrier event confirms it; keys 1–4 places, N new | `components/operations/app/departure.css` (`--db-*`) |
| `mental-health` (Mind, with `meditation`, `wellness`) | **The Cairn**: a quiet stone-grey place where each check-in or practice the server confirms sets one stone on a small cairn; no streaks, no flames, the count is "days you showed up" | Day One for the journal, Finch and How We Feel for the check-in, Insight Timer for the sit; none of their streaks or points | stone grey (#1C1F1E, #252A28), mist white text, sage for quiet accents, dawn apricot as the only action colour | Fraunces (headings), Nunito Sans (everything read), Recursive (numbers and times) | five places (Today, Journal, Practise, Patterns, Help); a one-tap Get help now in the same spot on every screen; five-face check-in with nothing preselected; the cairn grows only on the server's count of days showed up; practice clock-timed and logged only when you press Log; month calendar of mood with sentence-form patterns that stay quiet until there is enough data; PHQ-9 / GAD-7 check-ups where item 9 opens crisis help; report with only the sections you tick | `components/mind/cairn/cairn.css` (`--cn-*`) |
| `food` | **The Counter** (2026-12-19): a sunlit terrazzo kitchen counter under a glazed-tile backsplash; six rooms (Tonight, Recipes, Week, List, Pantry, Diary) | NYT Cooking for the recipe page and reading; Paprika for the box, plan, list and pantry | terrazzo cream with olive, saffron and terracotta chips; olive and cream glazed tiles; aubergine ink; terracotta is the one action; olive means "you have it", saffron "use soon", deep red only for allergens and past-date food | Shrikhand (recipe and room names), Plus Jakarta Sans (controls and reading), Martian Mono (quantities, times, timers) | every recipe without a photo is a plate seen from above whose food is drawn from its own ingredient list, same plate every time; a notch is cut in the plate's rim each time the server records a cook; Tonight opens on tonight's planned dinner or on what the pantry can make (`pantry-match`); the week as placemats on a linen runner you drag recipes onto; a grocery pad with share-a-copy and print; pantry jars on shelves coloured by their date; Cook Mode with mise-en-place bowls and cast-iron burners that glow only while a real timer runs; keys 1–6 rooms | `components/food/counter/counter.css` (`--ct-*`) |
| `calendar` | **The Almanac**: a printed almanac you can write in; buff paper, iron-gall brown ink, one sky-blue action | Cal.com / Calendly for the booking page, Google Calendar for the grid | buff paper, brown ink, ruled lines, sky blue; dark on near-black brown | Literata (dates, titles), Manrope (controls), Red Hat Mono (times) | the inked day: an event pencils in (dashed) until the server confirms, then inks; a guest's RSVP fills their dot only when the reply arrives; public booking page a signed-out guest books from in the owner's zone | `components/calendar/almanac.css` (`--alm-*`) |
| `healthcare` (with `pharmacy`) | **The Medicine Cabinet**: enamel-white cabinet of dispensed labels; every person is a shelf, every medicine a card with an amber label stripe | A pharmacy dispensing label and a home medicine cabinet; Apple Health / Medisafe for the household list; Epic stays behind a labelled Clinic switch | enamel white (#F7F5F0) and white cards, label black, chrome grey rules, pharmacy amber as the only action colour; review orange and danger red for safety only; green only for "Taken"; dark theme mirrors it | IBM Plex Serif (names), Inter Tight (body), IBM Plex Mono (doses, strengths, times) | a 24 px bottle that tips 20 degrees and drops one pill only after the server confirms a dose (a failed save shakes the row instead); 10-second Undo; reduced motion shows the tick with no tip | `components/healthcare/cabinet/cabinet.css` |
| `sports` | **The Scoreboard, floodlit** (2026-12-22): a hand-turned ballpark scoreboard at night, with a page of its own for every sport | A manual ballpark scoreboard for the numbers; Apple Sports for calm and speed; ESPN for depth | night green-black, the playing surface drawn faintly behind each heading, every team in its own colour, cream plates only for the winning score or a live one, a white lamp for live; one accent per sport (football leather, basketball orange, baseball stitch red, hockey ice blue, soccer pitch green, home gold) | Sofia Sans in three widths: Extra Condensed (headings, scores), Condensed (figures), normal (reading) | a plate drops only when a refresh brings a different score; sport bar and sport tiles share one drawn icon set | `components/sports/app/shell/scoreboard.css` (`--sb-*`, scoped to `.scoreboard`) |
| `fitness` | **The Platform** (look only, 2026-12-22): a lifting platform at 6 am; the full redesign and its three white lights are still to build | A competition lifting platform; Strava for the log | rubber black mats, an oak board, chalk white; platform turquoise is the only action colour | Anton (title), Rubik (controls), Roboto Mono (weights, times) | none yet; planned in `docs/lens-specs/fitness-product-sheet.md` | `components/lens/skins/platform.css` |
| `finance` | **The Envelope Desk**: cream paper budget envelopes on a walnut desk | YNAB for envelopes, Monarch for the overview | warm walnut, cream paper, brass; deep ink green is the only action colour | Besley (titles and sums), Libre Franklin (reading and controls) | a receipt slides into its envelope once the server has recorded it | `components/finance/desk/desk.module.css` |
| `marketplace` | **The Market Hall**: a bright indoor market hall with things standing on shelves | Etsy for the shop and seller desk | cream stone, terracotta and sage striped awning, dark wood, brass; terracotta is the only action colour | Yeseva One (titles), Karla (reading and controls), Patrick Hand (shelf cards) | a new listing is set on its shelf once the server confirms it | `components/marketplace/hall/hall.module.css` |
| `trades` | **The Blueprint Table** (approved 2026-12-22): one job on the table at a time, a cyanotype of it with a numbered pin for every quoted line, and one amber next step | Jobber and ServiceTitan for quote to paid; a site drawing table for the feel | cyanotype blue sheets on pale drafting paper, navy ink; amber is the pins and the one next action | the site face; monospace for money | the APPROVED stamp lands only when the server has recorded the customer's yes | `components/trades/table/table.module.css` |
| `welding` (a kit of `trades`) | **The Job Box** (look only, 2026-12-22): a steel gang box on a concrete floor | Jobber for the jobs; a site gang box for the feel | concrete, gang-box steel; safety yellow is the only action colour | Barlow Condensed (titles), Barlow (controls), JetBrains Mono (money, sizes) | none yet; the chalk-line snap is planned in `docs/lens-dossiers/trades.md` | `components/lens/skins/jobbox.css` |
| `research` | **The Margin**: a printed paper with wide margins; what you claim is pencilled with a question mark and inked only when a real source backs it | Zotero for the library and reader; Readwise Reader for reading; Obsidian for linked notes | ivory paper, graphite, one indigo ink; warm brown-black at night | Source Serif 4 (titles, reading), Instrument Sans (controls), IBM Plex Mono (identifiers) | the pencil "?" turning to an indigo tick on a source check, highlights that become margin notes, a selection turned into a note with its page | `components/research/desk/desk.css` |
| `accounting` | **The Day Book**: a cloth-bound ledger; every page is read off the same double entries | A bound account book; Xero for invoices, bills and bank matching | ink-navy cloth, cream ruled paper, a red double margin rule, a little brass; navy is the only action colour | Zilla Slab (titles), Commissioner (controls), Inconsolata (figures) | a wrong entry is struck through and answered by its opposite; bank line beside book entry until you press Match; index tabs along the cover | `components/accounting/book/book.module.css` |
| `environment` (Earth) | **The Flag Line** (approved 2026-12, built 2026-12-23): survey stakes on a topographic sheet, one stake per place you look after | ArcGIS Field Maps for the job; a USGS quad sheet for the feel | sage-white sheet, contour brown, spruce ink; flagging pink is only the tape and the action | Sofia Sans Condensed (map names), Atkinson Hyperlegible Next and Mono (reading, numbers) | contours traced live from open elevation tiles; the tape on a stake ties only when the server has the visit, and stays loose while a visit is on the device only | `components/lens/skins/flagline.css`, `components/environment/flag/flag.module.css` |
| `insurance` | **The Policy Folder**: a manila folder with cut tabs, kept for a bad day | A household policy folder; Everplans for keeping family papers | manila and cream paper, deep teal ink; amber is only for the renewal reminder | Reddit Sans (controls), Cousine (numbers, dates, money) | the year of cover, solid where a policy is written down and striped where none is; the claims number copied off the card in one press | `components/insurance/folder/folder.module.css` |
| `marketing` | **The Campaign Board** (approved 2026-12-22): a newsroom wall; every piece is pinned up as a proof | A newspaper's layout wall and a printer's proof sheet; Buffer and Later for planning posts by channel | newsprint grey wall, white proofs, solid cobalt bar; the five stages take the printer's inks (grey, yellow, cyan, cobalt, black) | Domine (headings), Radio Canada (everything else) | a heading prints slightly out of register until its words are approved, then snaps into place; the strip of ink patches fills one more at every stage | `components/marketing/board/board.module.css` |
| `crypto` | **The Coin Cabinet** (approved 2026-12-22): a collector's cabinet; each coin sits in a velvet recess with its catalogue card beside it | A numismatist's coin cabinet and auction catalogue; CoinTracker and Zerion for what a holder needs to know | charcoal-navy wood, dark teal velvet, brass label holders, cream card; mint is the only action colour | Marcellus (headings, coin letters), Wix Madefor Text (everything else) | coins are sized by their share of the cabinet, and the one you pick turns over to show it | `components/crypto/cabinet/cabinet.module.css` |
| `bounties` | **The Commission Board** (approved 2026-12-22): a bright public noticeboard; printed cards pinned to plaster in an oak frame, and the one you open laid out beside it | A town hall noticeboard; Trello for seeing where work stands, GitHub issues for handing it in and answering it | cream plaster, pale oak, warm white card; each kind of work has its own printed tab; deep teal is the only action colour | Rokkitt (headings, card titles), Cabin (everything else) | a card drops into place under its pin when its work moves on | `components/bounties/board/board.module.css` |
| `death-insurance` | **The Sealed Envelope** (approved 2026-12-22): one envelope on a desk, with what is in it showing above the fold | Everplans for gathering family papers; a letter on good stationery for the feel | ivory laid paper with a fine grain, lamplight from the upper left; plum belongs to the wax seal alone, sage is the only action colour | Bellefair (headings, the address), Lato (everything else) | once the server has a letter it folds, slides in, the flap comes down and the wax is pressed; the wax is lit and its shine follows the pointer | `components/death-insurance/envelope/envelope.module.css` |
| `restaurant` | **The Pass** (approved 2026-12-22): a kitchen's service pass; paper tickets clipped to an aluminium rail on subway tile | A real ticket rail and spike; Toast and Resy for the book and floor, meez for plate costs | white subway tile, brushed aluminium, warm paper, oak floor; allergen purple is the only action colour | Antonio (headings, figures), Host Grotesk (everything else) | a ticket leaves the rail for the spike only once the server has the party seated, the delivery in or the last prep job done | `components/restaurant/pass/pass.module.css` |
| `travel` | **The Steamer Trunk** (approved 2026-12-22): a trunk's lid covered in the labels of everything booked | Real steamer trunks and hotel labels of the 1930s; TripIt for getting bookings in, Wanderlog for the days | khaki canvas, cognac leather, brass, cream label paper; deco jade is the only action colour | Abril Fatface (headings, labels), Alegreya Sans (everything else) | a label is glued to the lid only once the server has saved a booking with its confirmation code | `components/travel/trunk/trunk.module.css` |
| `events` | **The Box Office** (approved 2026-12-22): a theatre's front of house; a bulb-lit marquee over a terrazzo lobby | Real cinema marquees, ticket stubs and will-call windows; Partiful and Paperless Post for the invitation, Eventbrite Organizer for the door | terrazzo, black enamel, cream ticket stock, warm bulbs; pale ticket aqua is the only action colour | Limelight (the sign), Hind (everything else), Syne Mono (codes) | the sign lights only once the server has published the page, and a stub tears only when it has let someone in | `components/events/box/box.module.css` |
| `realestate` | **The Estate Agent Window**: homes on lit cards, hung on brass rails behind green glass | A high-street estate agent's window; Zillow and Redfin for the monthly cost and comparison | bottle-green glass, cream cards, brass rails, slate ink; coral is only for the main action | Petrona (names, prices), Public Sans (everything else) | homes hang on the rails with stickers for shortlisted and ruled out; a home without a photo shows its door number | `components/realestate/window/window.module.css` |
| `lab` | **The Bench** (approved 2026-12-22): a stainless bench with everything in reach; full-height panels, never floating cards | Benchling for records; a real titration bench for the feel | lab-coat white, brushed stainless, borosilicate green-grey; flame orange is only ever the next thing to do | Inter (words), IBM Plex Mono (every number and id) | the burette empties as steps are recorded; a green ink seal stamps and locks a page only when the server has signed it | `components/lab/bench.module.css` |
| `engineering` | **The Calc Pad** (approved 2026-12-22): one beam per sheet of green computation paper, worked from the drawing to a double-ruled answer box, with the title block along the bottom | An engineer's hand calc on a pad; ClearCalcs and Tekla Tedds for clause-by-clause checks | pale green 20 px grid paper, white input rail, graphite ink; engineer's blue is the only action colour; red only for a check that fails | Architects Daughter (sheet headings), Hanken Grotesk (controls), IBM Plex Mono (every number) | the load, supports, braces and section draw themselves as they are typed; the answer greys to "Out of date" the moment an input changes | `components/engineering/pad/pad.module.css`, older rooms through `components/lens/skins/calcpad.css` |
| `carbon` | **The Ice Core** (2026-12-23): a glacier core in its aluminium tray, one layer a year, every saved record a bubble of trapped air | A drilled ice core and its lab tray; Watershed and Persefoni for the inventory, the EPA calculator for the factors | frost panels against a cold-store bay, slate ink, ice blues for the three scopes; ash umber is the only action colour and the drill mark | Encode Sans Semi Expanded (headings), Radio Canada (text), Nanum Gothic Coding (numbers) | the freeze: a bubble sets into its date only once the server has saved it, its area to scale; a correction leaves the drilled-out ring beside the new one | `components/carbon/ice/ice.module.css` |
