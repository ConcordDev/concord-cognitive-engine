# APPROVED LOOKS — lens redesign tracker

Set up 2026-12-22 on Ramaj's direction (01:40 ET): *"get the approved looks per lens
out the way first before anymore coding and log them next to their dossier or future
to be dossier this way we can focus more on making the concept reality based on what
we have currently."*

**Programme rule:** identity pick → usable-screen concept → Ramaj approves look →
log here + `APPROVED-LOOK.md` beside the concept in `~/workspace/lens-redesign/<lens>/`
→ only then coding, one lens per PR, built against the approved concept and current
code. No concept image is generated before Ramaj picks an identity.

## Counts (counted at source 2026-12-22, main `f7be1cf06c`)

- 53 distinct dossier subjects: 12 redesigned/shipped on main, 3 PR-open
  (Calendar #3333, Wallet #3334, ConKay #3337), 1 built-but-judged-not-matching
  (Legal/Chambers), **37 dossier-only left**.
- **Correction 2026-12-22 (Ramaj: "Thought we already did writing"):** the count
  above missed open Claude lens PRs not yet on main. Writing **The Galley** is
  built on open PR #3301 (`claude/writing-lens`, 17 commits ahead of main,
  updated 2026-12-22), Mind **The Cairn** on PR #3316, Projects **The Relay**
  on PR #3310, Legal/Chambers on PR #3303. None merged; main/live still old.
  Do not re-pitch Writing/Mind/Projects.
- Shelf-app basis (Dec 17 walk dossiers, Earth covering Earth/Carbon/Mine):
  14 apps were left; Mind/Writing/Projects are PR-open above, so
  **11 shelf apps still need a pick** — Trades, Research, Lab, Earth, Carbon,
  Mine, Sky, Engineering, Language, Council, Analytics — plus the Education
  teacher room (Reading Room identity already shipped; room unbuilt).
- **Open-PR audit 2026-12-22:** 35 open PRs total; lens-identity PRs are
  #3301 Writing/Galley, #3303 Legal/Chambers, #3310 Projects/Relay,
  #3316 Mind/Cairn, #3333 Calendar/Almanac, #3334 Wallet/Ledger,
  #3337 ConKay/Proving Ground (+ #3338 Concord Local, not a lens identity).
  All other open PRs are dependabot/infra/coin/harness/gameplay — no other
  lens identity hiding. Corrected dossier-only-with-no-identity count:
  **34** (37 minus Mind/Writing/Projects now PR-open).

## Claimed identities — do not repeat

Checked 2026-12-22 against repo playbook registry
(`docs/LENS_REDESIGN_PLAYBOOK.md`, 21 rows) + workspace `IDENTITY-REGISTRY.md`
(14 rows, stale — missing several repo rows; repo registry wins).

Repo-claimed: Retail The Stall · ConKay The Proving Ground · Studio The Booth ·
Music Liner Notes · Code Proof · News The Situation Room · Market The Auction
House · Art The Atelier · Chat The Notebook · Podcast The Transcript Page ·
DTUs The Binder · Film The Production Office · Animation The Light Table ·
Graph The Star Chart · Photos The Darkroom · Board The Cork Wall · Education
The Reading Room · HR The Punch Clock · Manufacturing/Logistics The Departure
Board · Food The Counter · Healthcare/Pharmacy The Medicine Cabinet.

Also picked/approved outside that registry: Legal Chambers · Calendar The
Almanac · Wallet The Ledger · Mind The Cairn (2026-12-22; also built on
PR #3316) · Writing The Galley (built, PR #3301, registry row on that branch)
· Projects The Relay (built, PR #3310, registry row on that branch). Social The Commons,
Messages The Pneumatic Tube, Home The Fridge Door, Operations The Departure
Board (per Dec 22 count). Healthcare and Education must **not** be re-pitched —
already redesigned; Healthcare needs a live walk, Education only its teacher room.

Every pitch below was checked against both registries and the other pitches;
near-neighbour risks are named per lens. Most A/B/C sets come from the Dec 17
product sheets (`docs/lens-specs/<lens>-product-sheet.md` §3, registry-checked
there) and are restated here so Ramaj picks from one file.

## Tracker — shelf apps (pick order)

Dossier = repo `docs/lens-dossiers/<name>.md` unless noted. Future dossier +
concept home = `~/workspace/lens-redesign/<lens>/` (`DOSSIER.md`,
`concept-<identity>.webp`, `APPROVED-LOOK.md`).

| # | Lens | Dossier | Identity status | Concept | Approved |
|---|---|---|---|---|---|
| 1 | Mind | `mind.md` | **A The Cairn v2 — PR #3316 reconciles to v2 before merge; do not code a second Cairn** | `mind/concept-cairn-v2.webp` | **2026-12-22 06:41 ET** |
| 2 | Writing | `writing.md` (+ sheet `creative-writing`) | **The Galley — built on PR #3301, unmerged; do not re-pitch** | — (PR is the concept) | — |
| 3 | Lab | `lab.md` | **A The Bench v2 approved** | `lab/concept-bench-v2.webp` | **2026-12-22 06:45 ET** |
| 4 | Education teacher room | Reading Room shipped; room unbuilt | **A The Register v2 approved** | `education/concept-register-v2.webp` | **2026-12-22 08:27 ET** |
| 5 | Trades | `trades.md` | **B Blueprint Table v2 approved** | `trades/concept-blueprint-v2.webp` | **2026-12-22 08:41 ET** |
| 6 | Projects | `projects.md` | **The Relay — built on PR #3310, unmerged; do not re-pitch** | — (PR is the concept) | — |
| 7 | Research | `research.md` | Pitch ready below; **set aside 2026-12-22 09:11 ET while the rest are done** | — | — |
| 8 | Earth | `earth.md` (+ sheet `environment`) | **A The Flag Line approved** | `earth/concept-flagline.webp` | **2026-12-22 08:50 ET** |
| 9 | Carbon | sheet `carbon` (Earth dossier covers) | **A The Ice Core approved** | `carbon/concept-icecore.webp` | **2026-12-22 08:55 ET** |
| 10 | Mine | sheet `mining` (Earth dossier covers) | **A The Long Section approved** | `mine/concept-longsection.webp` | **2026-12-22 08:56 ET** |
| 11 | Sky | `sky.md` (+ sheet `astronomy`) | **A The Dome approved** | `sky/concept-dome.webp` | **2026-12-22 08:57 ET** |
| 12 | Engineering | `engineering.md` | **A The Calc Pad approved** | `engineering/concept-calcpad.webp` | **2026-12-22 08:59 ET** |
| 13 | Language | `language.md` (+ sheet `linguistics`) | **A The Phrasebook approved** | `language/concept-phrasebook.webp` | **2026-12-22 09:00 ET** |
| 14 | Council | `council.md` | **A The Meeting Hall v2 approved** | `council/concept-meetinghall-v2.webp` | **2026-12-22 09:03 ET** |
| 15 | Analytics | `analytics.md` | **A The Green-Bar approved** | `analytics/concept-greenbar.webp` | **2026-12-22 09:07 ET** |

## Tracker — remaining dossier-only subjects (37 basis)

Not shelf apps or folds; no pitch yet. Each gets dossier → pitch → concept →
approval in the same way when its turn comes. Future dossier home
`~/workspace/lens-redesign/<name>/`.

accounting · affect · commonsense (→Research) · death-insurance · diy (→Home) ·
docs · ethics · expedition-journal (Concordia) · forecast · government ·
hypothesis · inheritance · insurance · ledger (Concordia world-books, not Wallet) ·
lock (platform) · marketing · neuro (→Lab) · ocean · platform · questmarket
(Concordia) · realestate · society (Concordia) · strategic-adds (platform) ·
welding (→Trades) · whiteboard — 25 subjects, plus the 12 shelf dossiers above
(Mind included; Carbon/Mine split out of the Earth dossier) = 37.
Money-adjacent ones: look/pitch work proceeds; NO fee logic, money stays off until Ramaj ruling.

---

# Identity pitches — pick one per lens, concept screen follows

Signature moments fire only on server confirmation. Shared chrome = left + top
bars only; everything below belongs to the lens.

## Writing — SUPERSEDED 2026-12-22: The Galley already built on PR #3301

Pitch below kept for record only; do not re-pick. On main the studio is still
unmounted; the PR mounts it, adds autosave/save-bar/search/compile and the
Galley identity (`galley/galley.css`). Remaining: Ramaj merge click, deploy,
independent live walk; other studio panels still old colours per PR body.

- **A. The Galley (recommended).** Print-shop proof room. Newsprint `#F4F1EA`,
  ink `#1A1A1A`, lead grey, proofing green `#2F7D5B` sole action, amber only
  unsaved. Newsreader prose 19px/1.65, Figtree controls, Fragment Mono counts.
  Binder 260px / paper centre / inspector 320px; save state in top bar, never a
  floating button; phone one column, binder bottom sheet. Signature: pulling a
  proof — server-confirmed snapshot slides a proof strip out with time + word
  count; strips stack into history, tap opens diff.
- **B. The Writing Shed.** Garden hut, ochre, green baize board, index cards;
  pencil shortens as server-counted words accrue. Risk: board overlaps Cork Wall.
- **C. The Serial.** Weekly magazine, issue numbers, masthead per project;
  chapter gets issue number on server publish. Weak for poets.

## Lab — rooms: Notebook · Protocols · Samples · Benches · Safety

Current reality: wrong GHS hazard classes, self-witnessed notebook, duplicate
notebooks/tables/converters. Honesty fix + 7→1 merge.

- **A. The Bench (recommended).** Lab-coat white, brushed stainless,
  borosilicate glass green-grey, flame orange sole action. Inter Display/Inter,
  IBM Plex Mono numbers/SMILES. Benches (Chem/Bio/Physics/Materials/Maths/
  Quantum) as drawers; every result tagged computed-here / PubChem / Materials
  Project / teaching model with source + date. Signature: witness seal stamps
  page corner (signer ≠ witness, enforced server-side) and locks it. Hazard
  rows from PubChem GHS only; not-found shows nothing. Near-echo: unpicked
  Assay Bench pitch for ConKay — different concept, flagged.
- **B. The Blackboard.** Chalk on slate; worked solution chalks line by line as
  server returns steps. Strong teaching, weak signed notebook.
- **C. The Specimen Cabinet.** Wooden labelled drawers; accession number on
  server registration. Wood near Reading Room.

## Education teacher room — inside The Reading Room (identity shipped, keep tokens)

Rooms: Class · Assignments · Gradebook · Roster, beside Catalogue/Carrel/Studio.
Current reality: teacher→student flow doesn't exist (per-user silos), teacher
macros unwired, Studio fee copy says 5% (neither figure in open ruling).

- **A. The Register (recommended).** Teacher's class register: ruled rows,
  attendance ticks, gradebook grid in Reading Room serif/mono, one ink action.
  Hand-in state per student from shared store. Signature: returning work stamps
  register row with date + grade on server confirmation. Near-echo: Retail's
  registers — different concept, flagged.
- **B. The Homeroom.** Noticeboard + pigeonholes per student. Risk: Cork Wall.
- **C. The Staff Room.** Teacher desk, planner + markbook. Risk: Almanac.

## Trades — rooms: Jobs · Quote · Schedule · On Site · Invoice · Kits

Current reality: quote→job→invoice breaks at every hand-off, three job stores.

- **A. The Job Box (recommended).** Steel gang box: safety yellow sole action,
  scuffed steel, concrete, ink. Barlow Condensed job names, Barlow controls,
  JetBrains Mono measurements/money. Each trade's calculators in a drawer.
  Signature: chalk line snaps across job card when server marks stage done.
- **B. The Blueprint Table.** Cyanotype blue, drafting table; "Approved" stamp
  on customer portal acceptance. Risk: deep blue near Star Chart.
- **C. The Tailgate.** Truck tailgate desk, clipboard flips to next job on
  server-confirmed done. Strong phone, thinner laptop.

## Projects — SUPERSEDED 2026-12-22: The Relay already built on PR #3310

Pitch below kept for record only; do not re-pick. PR body: owner picked
option C The Relay, six rooms Work/Pipeline/People/Time & billing/Bookings/
Portal, baton moves only on server-confirmed assignment, registry row on
branch. Remaining: browser day against live backend (PR body names it
unverified), Ramaj merge click, deploy, independent live walk.

Current reality on main: owner records client approval/signature themselves,
"Posted to Slack" when nothing posted.

- **A. The Switchboard (recommended).** Telephone exchange: bakelite brown,
  cream, steel jacks, signal teal sole action. Space Grotesk / Public Sans /
  Martian Mono. Every person a line, every engagement a jack. Signature:
  assigning plugs a cord in on server confirmation; lamps show load/capacity.
- **B. The Drafting Room.** Vellum, T-squares, plan chest; revision stamp on
  server-saved milestone. Risk: Production Office paperwork feel.
- **C. The Relay.** Baton passes on server-recorded hand-off. Thin for invoicing.

## Research — rooms: Library · Paper · Claims · Notes · Citations

- **A. The Margin (recommended).** Printed paper, wide margins: ivory, graphite,
  indigo ink sole action. Source Serif 4 / Instrument Sans / Commit Mono DOIs.
  Signature: verified tick — reference starts pencil "?", inked indigo tick when
  server resolves it (DOI/Crossref/source); unresolved stays pencilled, says so.
- **B. The Seminar Table.** Oak table, papers, name cards; paper slides centre
  when group adds it. Risk: wood near Reading Room.
- **C. The Evidence Locker.** Numbered evidence bags/tags; claim sealed when
  every part sourced. Strong fact-check, cold for reading.

## Earth — rooms: Map · Places · Field Log · Kits · Monitoring

- **A. The Flag Line (recommended).** Survey crew: topo quad, contour sienna,
  lichen grey-green, slate ink, flagging-tape pink sole action. Sofia Sans
  Condensed place names, Atkinson Hyperlegible controls, Spline Sans Mono
  coordinates. Signature: pink tape knots onto a place's stake when server
  confirms a field record; offline record shows untied strip until synced.
- **B. The Core Tray.** Drill-core boxes; segment drops in on server save.
  Risk: geology-only, shelf pattern near Binder.
- **C. The Ranger Station.** Weather screen, barometer, tide clock; needle moves
  only on agency reading. Risk: instrument wall near Departure Board.

## Carbon — rooms: Inventory · Activities · Factors · Report · Audit Trail

- **A. The Ice Core (recommended).** Glacier core store: frost white, aluminium
  grey, glacial blue-grey, ash-band umber sole action. Encode Sans Semi
  Expanded / Radio Canada / Nanum Gothic Coding. Each year a core section, each
  activity a bubble sized by tonnes. Signature: bubble freezes into the layer
  on server-confirmed save; corrections leave a drill mark, never vanish.
- **B. The Gas Holder.** Victorian gasometer bell rises per confirmed activity.
  Risk: single total invites subtracting credits (forbidden); iron near
  Departure Board.
- **C. The Duplicate Book.** Carbonless receipt book; copy tears off on save.
  Risk: Punch Clock / Stall till-roll territory.

## Mine — rooms: Sites · Sections · Drilling · Production · Safety/Permits

- **A. The Long Section (recommended).** Mine drafting office: drafting-linen
  blue-white, sepia lines, graphite hatching, malachite sole action. Tektur /
  Gantari / VT323 (≥16px). Signature: drill trace extends by interval length on
  server-confirmed save, banded by grade; block-model estimates always hatched,
  never solid — estimate can never look drilled.
- **B. The Weighbridge.** Pit-gate scale office; ticket prints on confirmed
  production record. Risk: Stall till roll / thermal tickets.
- **C. The Headframe.** Shaft headframe, cage drops per confirmed interval.
  Risk: underground image for mostly open-pit lens.

## Sky — rooms: Tonight · Targets · Log · Passes/Launches · Planner

- **A. The Dome (recommended).** Amateur observatory, copper dome: dome-white
  enamel, galvanised grey, teak, copper (`#B06A45`) sole action; night mode dim
  red is a function, not identity. Saira Stencil One / B612 / B612 Mono.
  Signature: dome dial rotates to server-returned azimuth, slit opens to
  altitude; refusal (below horizon) keeps slit shut with reason in words.
  Kept apart from Star Chart: no engraved figures, no indigo/gold.
- **B. The Red Lamp.** Paper logbook under red torch. Risk: Darkroom + Notebook.
- **C. The Range.** Launch-range stand, status lights. Risk: Departure Board /
  Situation Room; leaves backyard observer out.

## Engineering — rooms: Pad · Frames · Calcs · Tolerance · Robots · BOM

Distinct from ConKay (builds things) — Engineering is the calc/check desk.

- **A. The Calc Pad (recommended).** Engineer's green computation pad: pale
  green grid sheets, title block (Project/Subject/Sheet/By/Checked/Date) with
  Checked printed "Not checked or sealed by a licensed engineer", engineer's
  blue sole action. Architects Daughter titles, Rethink Sans controls, Ubuntu
  Sans Mono numbers. Signature: answer box — governing value double-ruled only
  when server returns; failing check boxed with clause beside it.
- **B. The Load Frame.** Testing machine; curve draws on solve, specimen
  fractures only on reported utilization >1. Risk: close to Lab Bench.
- **C. The Surface Plate.** Granite plate, dial needle settles on tolerance
  closing gap. Risk: Operations shop floor / ConKay.

## Language — rooms: Learn · Cards · Translate · Lexicon · Progress

- **A. The Phrasebook (recommended).** Pocket phrasebook/dictionary: onionskin
  show-through, typewriter black, graphite pencil, berry sole action. Gentium
  Book Plus headwords/IPA, Noto Sans + per-script fallbacks, Noto Sans Mono.
  Two-page spread, my language left, other right. Signature: pencil to ink —
  machine/unconfirmed output stays pencil grey, inks only on server confirmation
  (card mastered, segment stored). Machine output never inks itself.
- **B. The Language Lab.** 1970s headphone positions, tape counter advances on
  recorded review. Risk: Booth; fits translator badly.
- **C. The Passport.** Visa per mastered deck. Risk: stamps most-claimed
  signature in registry; tourist framing.

## Council — rooms: Proposals · Polls · Minutes · Members · Bylaws

- **A. The Meeting Hall (recommended).** Town hall weeknight: honey pine,
  folding-chair steel, ballot-paper white, curtain plum sole action. Alfa Slab
  One notices, Atkinson Hyperlegible controls, Spline Sans Mono counts/receipts.
  Signature: ballot slip drops through slot on server-accepted ballot (never
  shows choice); on close, slips settle into labelled stacks with server counts.
- **B. The Polling Station.** School gym, privacy booths, roster ruled through
  on recorded ballot. Risk: booth curtains near The Booth; formal for everyday.
- **C. The Circle.** Sociocracy consent circle, talking piece passes on recorded
  round. Risk: soft palette near Mind Cairn.

## Analytics — rooms: Tables · Procedures · Results · Reports · Reproduce

- **A. The Green-Bar (recommended).** 1970s fanfold printout: pale green bars,
  tractor-feed holes, dot-matrix graphite, olive sole action. Doto headers
  (large only), Libre Franklin controls, PT Mono numbers. Header per run
  (`PROC TTEST · TABLE sales_q3 · N = 412`). Signature: overstrike — re-run on
  same table/procedure/seed returning same numbers strikes result bold with
  "REPRODUCED" + date; differing numbers both print with what changed.
- **B. The Pen Plotter.** Plotter pen draws fitted line/band on server series.
  Risk: Calc Pad / Blueprint drafting film.
- **C. The Statistical Atlas.** Du Bois 1900 data portraits, gouache on buff.
  Risk: buff near Almanac, "atlas" near Star Chart, shapes exaggerate diffs.

---

## Decision sequence

One pick at a time, in tracker order (Writing/Mind/Projects already PR-open,
above): Lab → Education room → Trades → Research → Earth → Carbon → Mine →
Sky → Engineering → Language →
Council → Analytics. Each pick → concept screen → Ramaj approves look → logged
here + beside future dossier → coding queue. Merge queue (#3333→#3334→#3337→
#3338) + live walks and Darkroom deviations still gate landing; approved looks
can all be settled ahead of coding regardless.


## Mind Cairn duplicate-pick flag (2026-12-22 audit)

Same identity, not exact look. PR #3316 (`claude/mind-lens`) already builds
**The Cairn** from dossier option A: same five rooms
(Today/Journal/Practise/Patterns/Help), Get help now every screen, no
streaks, server-confirmed check-in sets a stone, one store. Ramaj's
2026-12-22 pick/approval therefore duplicates an existing build, it does
not start one.

Concept vs PR divergence: approved concept has five faces, apricot sole
action, stone-grey/sage tokens, Fraunces/Nunito Sans; PR design pass has
five river stones (faces replaced), a tarn/ridge/mist scene with clock sky
and mood-tinted stones, Journal by lamplight, dusk-pond sit, mood ridge.
Ramaj decided 2026-12-22: PR #3316 look judged not advanced/full enough;
Cairn v2 (`mind/concept-cairn-v2.webp`) approved, #3316 reconciles to v2
before merge. Do not code a second Cairn. Also approved that morning:
Lab Bench v2 (`lab/concept-bench-v2.webp`). Education Register v2
(`education/concept-register-v2.webp`, distinct full-width table layout
after v1 "looked like the last design") awaiting approval.

## Design rule — Ramaj 2026-12-22
Lens content fills the full product area except top bar and side bar. No redundant lens title/masthead taking space — it takes away from the lens. Concepts must read advanced, cool, full product, not scrunched panels under a title block. Applies to every pitch/concept in this tracker; PR #3316 Cairn judged not advanced/full enough under this rule.

## Full-product rule (Ramaj, 2026-12-22)
Every lens concept/build: full product area except slim top/side bars; NO redundant title/masthead taking space; not scrunched/centered column; advanced, cool, full product with real actions/data. Applies to all tracker pitches/concepts. Mind Cairn v2 concept: `mind/concept-cairn-v2.webp` (supersedes v1 layout; identity unchanged).

---

# Remaining 25 — pitches prepared 2026-12-22

Checked dossiers/product sheets/open PRs (7 lens PRs, none of these) and
registries. Rules: full-product, no masthead, distinct layout each, clean/
intuitive, ecosystem links plain, scalable aggregates, signature only on
server confirmation.

## Formerly parked (19) — SUPERSEDED 2026-12-22, all unparked below
- Folds: commonsense→Research, diy→Home, neuro→Lab, welding→Trades,
  hypothesis→Paper/Research mode, affect→Paper/Mind (deprecation banners).
- Platform/system: lock, platform, strategic-adds.
- Concordia-side: expedition-journal, ledger (world-books), questmarket, society.
- Money-adjacent waiting fee ruling: accounting, death-insurance, inheritance,
  insurance, marketing, realestate.

## Real lenses to pick (6), order
Whiteboard → Docs → Ocean → Government → Forecast → Ethics.
(Research unparked 2026-12-22, queued below.)

## Whiteboard — rooms: Boards · Canvas · Workshop · Shared · Templates
Sheet identity restated. Distinct: infinite canvas hero, tray toolbar bottom.
- **A. The Marker Tray (recommended).** Enamel white, aluminium tray, dry-erase
  inks, facilitator green sole action. Patrick Hand titles/Wix Madefor/M PLUS
  1 Code. Signature dot sheet: dot lands only server-recorded vote, winners
  circled green on tally. Ecosystem: Send to Board cards, Docs page, Calendar
  session, Local export.
- **B. The Easel Pad.** Flip-chart sheets on walls; sheet tears off on save.
  Risk Cork Wall/Calc Pad.
- **C. The Glass Wall.** Frosted glass liquid chalk. Risk neon/HUD.

## Docs — rooms: Spaces · Pages · Databases · Captures · Shared
Sheet says Docs stays a product (dossier deprecation superseded). Distinct:
page spread + tree, slips stack.
- **A. The Herbarium (recommended).** Archival white/cabinet grey, petrol sole
  action, Lora/Cabin/Lekton. Signature version slip pasted on server save,
  loan tag on access grant. Ecosystem: Writing, Whiteboard embed, Local files,
  Reading Room.
- **B. The Roll-Top Desk.** Pigeonholes, lid rolls on share. Risk Reading Room.
- **C. The Staff Room.** Named pigeonholes. Risk Pneumatic Tube/Cork Wall;
  also Education pitch C name — avoid.

## Ocean — rooms: Tides · Waves & Water · Live Vessels · Logbook · Alerts
Real NOAA/Open-Meteo/NDBC, sources named, AIS credential held honestly.
Distinct: tide curve full-width hero with station strip.
- **A. The Tide Staff (recommended).** Harbour tide gauge: weathered timber,
  enamel white, harbour red sole action, depth-band blues. Fraunces? no —
  Archivo Expanded/Atkinson/Spline Mono. Signature waterline rises to
  server-returned observed level, prediction dashed, gap labelled. Ecosystem:
  Earth places, Sky planner, Calendar tide alerts, Local logbook export.
- **B. The Harbourmaster's Window.** Signal flags, shipping forecast. Risk
  Departure Board.
- **C. The Dive Slate.** Underwater slate/pencil. Risk Notebook/Darkroom,
  weak vessels.

## Government — rooms: Oversight · Congress · 311/Permits · Case Files · Open Data
Sandbox honesty: not official, nothing filed. Distinct: case queue lanes by
status aggregate, map pin panel.
- **A. The Permit Counter (recommended).** Civic counter: limestone, civic
  blue sole action, form-paper white, red only violation. Public Sans/IBM Plex
  Mono. Signature counter stamp ISSUED only server-issued permit; queue counts
  aggregate scalable. Ecosystem: Council, Calendar hearings, Local documents,
  Wallet fees money-off honest.
- **B. The Town Clerk's Vault.** Record books. Risk Chambers/Ledger.
- **C. The Notice Board.** Public notices. Risk Cork Wall/Commons.

## Forecast — rooms: Outlook · Consistency · Alerts · Archive · Real Weather
World forecast + Open-Meteo, confidence honest. Distinct: 24h ribbon hero.
- **A. The Barograph (recommended).** Recording barometer: drum chart paper,
  ink violet sole action, brass. Signature pen trace draws only returned
  series, confidence band hatched, drift marked. Ecosystem: Earth/Sky/Ocean,
  Calendar alerts, DTU save.
- **B. The Weather House.** Folk house figures. Risk toy, weak consistency.
- **C. The Signal Mast.** Flags/cones. Risk Departure Board/Ocean.

## Ethics — rooms: Dilemma · Stakeholders · Matrix · Review · Cases · Bias Audit
Simulated tier labelled, personal log. Distinct: balance/beam hero with
framework pans, aggregate stakeholders.
- **A. The Deliberation Table (recommended).** Round table top-view aggregate
  seats by group (scalable, not per person), slate/ivory, aubergine sole
  action. Signature verdict seal only recorded verdict, dissent kept visible.
  Ecosystem: Council proposals, Research claims, Docs case, Analytics audit.
- **B. The Scales.** Justice scales. Risk Legal Chambers cliché.
- **C. The Casebook.** Bound cases. Risk Reading Room/Ledger.


---

# UNPARKED QUEUE — Ramaj 2026-12-22 09:09 ET: "Nothing should be parked anymore"

All 19 formerly parked + Research are active. Nothing parked.
Rules unchanged: full-product, no masthead, distinct layout, clean/intuitive,
ecosystem links plain, scalable aggregates (no per-person/per-item walls),
signature only on server confirmation, no coding before look approval.
Money-adjacent = LOOK ONLY: no fee logic, no money-on, prices/fees shown as
"not open yet" until Ramaj's fee ruling. Folds = room inside host lens with
its own look, not a new standalone lens. Platform/Concordia = surface look.

## Full remaining queue (26 picks; status 2026-12-22 11:37 ET)
**Done:** Whiteboard C The Glass Wall v2 approved 09:20 ET; Docs A The Herbarium approved 09:36 ET; Ocean A The Tide Staff approved 11:08 ET; Government B The Town Clerk's Vault approved 11:32 ET; Forecast The Barograph approved 11:37 ET (Weather House rejected — house overbearing).
**Current:** Ethics identity pitch shown 11:37 ET (A Deliberation Table recommended / B The Scales / C Casebook), awaiting Ramaj's pick — silence is not a ruling, do not re-send or generate the next concept.
**Process (Ramaj 09:11–09:12 ET):** Research set aside while the rest are done; one at a time, never generate all at once.
Queue: 1 Whiteboard ✓ → 2 Docs ✓ → 3 Ocean ✓ → 4 Government ✓ → 5 Forecast ✓ →
6 Ethics (current) → 7 Research (set aside for now) → 8 Commonsense (room in Research) → 9 Hypothesis
(room in Research) → 10 Affect (room in Mind) → 11 DIY (room in Home) →
12 Neuro (room in Lab) → 13 Welding (room in Trades) → 14 Lock (platform) →
15 Platform (platform) → 16 Strategic Adds (platform) →
17 Expedition Journal (Concordia) → 18 Ledger (Concordia world-books) →
19 Quest Market (Concordia) → 20 Society (Concordia) → 21 Accounting →
22 Insurance → 23 Death Insurance → 24 Inheritance → 25 Real Estate →
26 Marketing.
Each: pick A/B/C → concept screen → approve/change → log beside dossier/home.

## Research — rooms: Library · Paper · Claims · Notes · Citations
Pitch already prepared above (A Margin recommended / B Seminar Table /
C Evidence Locker); now queued #7, no longer parked.

## Commonsense — room inside Research (Claims): Check · Examples · Sources · History
- **A. The Commonplace Book (recommended).** Indexed notebook of everyday
  claims, indigo Margin ink kept; claim inks only when sourced, folk belief
  stays pencil labelled. Ecosystem: Research claims, Language lexicon.
- **B. The Kitchen Table.** Plain talk cards sorted agree/depends/myth.
  Risk Fridge Door.
- **C. The Proverb Wall.** Sayings tiles. Risk Cork Wall.

## Hypothesis — room inside Research: Question · Prediction · Test · Result
- **A. The Test Card (recommended).** Lab-style card in Margin paper: prediction
  sealed (timestamped) before result can be entered; result stamps
  supported/not-supported/inconclusive from recorded data. Ecosystem: Lab
  protocols, Analytics reproduce.
- **B. The Wager Slip.** Bet-against-yourself slip. Risk gambling framing.
- **C. The Seed Tray.** Idea sprouts on evidence. Risk Mind Cairn softness.

## Affect — room inside Mind (Patterns): Mood Map · Triggers · Coping · Share
Care rules: no streaks, Get help now stays, no diagnosis claims.
- **A. The Weather Inside (recommended).** Cairn stone-grey/sage kept; mood as
  passing weather over ridge, recorded check-in moves marker only. Ecosystem:
  Mind journal, Calendar patterns.
- **B. The Tide Chart.** Emotion tides. Risk Ocean.
- **C. The Colour Wheel.** Feeling wheel picker. Risk toy/clinical.

## DIY — room inside Home: Projects · Steps · Materials · Safety · Done
- **A. The Workbench Drawer (recommended).** Fridge Door home kept; drawer of
  projects, step ticks only server-confirmed, materials link Marketplace/
  Trades kits, safety warnings plain. Ecosystem: Trades quote if too big,
  ConKay measure, Local photos.
- **B. The Pegboard.** Tool outlines. Risk Trades Job Box.
- **C. The Instruction Sheet.** Flat-pack diagram. Risk Blueprint Table.

## Neuro — room inside Lab (Benches): Signals · Models · Experiments · Safety
Teaching-model labels honest, no medical claims.
- **A. The Signal Bench (recommended).** Bench identity kept; waveform hero,
  model vs measured traces never blended, source chips. Ecosystem: Lab
  notebook, Analytics, Healthcare referral plain.
- **B. The Brain Atlas.** Engraved plates. Risk Star Chart.
- **C. The Patch Bay.** Cable routing. Risk Switchboard.

## Welding — room inside Trades (Kits/On Site): Process · Settings · Joints · Safety · Inspect
- **A. The Weld Card (recommended).** Blueprint Table kept; joint diagram hero,
  settings from sourced tables, PPE/interlock checklist, inspection stamp on
  recorded pass. Ecosystem: ConKay part, Marketplace consumables, Calendar job.
- **B. The Arc Screen.** Dark screen, arc flash. Risk Darkroom.
- **C. The Bead Chart.** Bead profile samples. Risk Core Tray.

## Lock — platform surface: Devices · Keys · Sessions · Recovery · Audit
Security plain-language, no fake hardware.
- **A. The Key Cabinet (recommended).** Numbered hooks aggregate by device
  group, key tag turns only server-confirmed session; revoke obvious.
  Ecosystem: Concord Local devices, Wallet security, Council members.
- **B. The Vault Door.** Heavy dial. Risk theatre, slow.
- **C. The Night Watch.** Rounds log. Risk Situation Room.

## Platform — platform surface: Health · Jobs · Storage · Limits · Incidents
Operator honesty, aggregates scalable.
- **A. The Engine Room (recommended).** Gauges by system group, incident
  timeline, limits in plain words; status from real checks only, stale labelled.
  Ecosystem: Analytics, Docs runbooks, Calendar maintenance.
- **B. The Control Tower.** Risk Departure Board.
- **C. The Boiler Plate.** Riveted plates. Risk Load Frame.

## Strategic Adds — platform surface: Proposals · Impact · Cost · Roadmap · Decisions
- **A. The Drawing Board (recommended).** Proposal cards on board lanes by
  stage aggregate, impact/cost plain, decision stamp recorded only.
  Ecosystem: Council vote, Docs spec, Calendar roadmap.
- **B. The War Table.** Map pins. Risk Flag Line/Meeting Hall.
- **C. The Suggestion Box.** Risk toy, weak costing.

## Expedition Journal — Concordia surface: Route · Days · Finds · Party · Map
- **A. The Field Journal (recommended).** Weatherproof notebook, route line
  hero, day entries stamp on server save, finds link DTUs. Ecosystem: Earth
  places, Darkroom photos, Marketplace finds (money-off honest).
- **B. The Treasure Map.** Risk cliché, exaggerates.
- **C. The Ship's Log.** Risk Ocean.

## Ledger (Concordia world-books, NOT Wallet) — Books · Entries · Houses · Audit
- **A. The World Book (recommended).** Bound guild book distinct from Wallet
  Ledger (different palette/type, in-world framing labelled); entry inks on
  server record, corrections ruled through never erased.
- **B. The Counting House.** Risk Wallet/Ledger confusion.
- **C. The Tally Sticks.** Split tallies. Risk Punch Clock.

## Quest Market — Concordia surface: Quests · Bounties · Party · Turn-in · Reputation
Money-off honest: rewards shown not-open until ruling.
- **A. The Quest Board (recommended).** Town board lanes by level aggregate,
  quest card seals on accepted, turn-in stamp recorded. Ecosystem: Society,
  Expedition Journal, Wallet state plain.
- **B. The Bounty Office.** Wanted posters. Risk violence framing.
- **C. The Adventurers' Hall.** Risk Meeting Hall.

## Society — Concordia surface: Houses · Factions · Events · Standing · News
Scalable aggregates by house/faction, no per-member wall.
- **A. The Guild Hall (recommended).** Banners by house aggregate, event
  calendar strip, standing meter from recorded acts. Ecosystem: Council,
  Calendar events, Messages.
- **B. The Town Square.** Risk Commons.
- **C. The Court Circular.** Gazette. Risk Situation Room/News.

## Accounting — LOOK ONLY, rooms: Books · Entries · Reconcile · Reports · Tax Pack
No fee logic/money-on. Distinct from Wallet Ledger: accountant's desk.
- **A. The Day Book (recommended).** Ruled day book, double-entry columns,
  reconcile tick only matched server record, unbalanced shown plain red.
  Ecosystem: Wallet export, Local receipts, Analytics reports.
- **B. The Adding Machine.** Tape totals. Risk Green-Bar/Punch Clock.
- **C. The Shoebox.** Receipts sorted. Risk Binder, messy at scale.

## Insurance — LOOK ONLY, rooms: Policies · Cover · Claims · Documents · Renewals
No selling/pricing logic; cover gaps plain, not advice.
- **A. The Policy Folder (recommended).** Folder tabs aggregate by policy,
  cover timeline hero, claim steps plain, expiry alerts Calendar.
  Ecosystem: Local documents, Wallet payments not-open honest.
- **B. The Umbrella.** Risk cliché.
- **C. The Strongbox.** Risk Lock/Key Cabinet.

## Death Insurance — LOOK ONLY, rooms: Plan · Beneficiaries · Documents · Wishes · Review
Sensitive: plain, calm, no sales pressure, no pricing logic.
- **A. The Sealed Envelope (recommended).** Quiet paper, wishes sealed until
  recorded trigger, beneficiaries aggregate, review reminders gentle.
  Ecosystem: Inheritance, Local documents, Calendar review.
- **B. The Memorial Book.** Risk grief framing.
- **C. The Safety Deposit Box.** Risk Lock.

## Inheritance — LOOK ONLY, rooms: Estate · Wishes · Executors · Assets · Timeline
Not legal advice labelled; no money movement.
- **A. The Estate Box (recommended).** Document box lanes by stage, asset
  list aggregate, wishes version-stamped recorded only. Ecosystem: Chambers
  legal, Death Insurance, Local files.
- **B. The Family Tree.** Risk per-person wall, privacy.
- **C. The Will Reading.** Risk theatre.

## Real Estate — LOOK ONLY, rooms: Places · Listings · Viewings · Offers · Documents
No transaction/fee logic; listings state honest.
- **A. The Street Atlas (recommended).** Map hero aggregate pins by area,
  place card, viewing Calendar, documents Local. Ecosystem: Earth places,
  Trades repairs, Wallet not-open honest.
- **B. The Estate Agent Window.** Cards in window. Risk Stall/Marketplace.
- **C. The Key Board.** Risk Lock.

## Marketing — LOOK ONLY, rooms: Campaigns · Audience · Content · Results · Budget
No ad spend/money-on; results sourced, no dark patterns (platform rule).
- **A. The Campaign Board (recommended).** Lanes by stage aggregate, audience
  counts never per-person targeting wall, content link Studio/Docs, results
  Analytics. Ecosystem: Marketplace listings, Calendar schedule.
- **B. The Billboard.** Risk ads framing vs free-platform rule.
- **C. The Megaphone.** Risk toy.
Ramaj 2026-12-22 12:20 ET: leave anything Research alone, already worked by Claude open PR. Skip Hypothesis.

## Delivery ruling 2026-12-22 17:22 ET
Finish remaining shelf looks first, then ONE draft branch via Ramaj's Mac
(git credentials there) carrying concept images + APPROVED-LOOK.md logs +
tracker, as a draft PR so Claude can see images on GitHub. Muse GitHub
snapshot push is UTF-8 text only — cannot carry binary .webp concepts.

## Completion 2026-12-22 18:24 ET
Clear shelf queue + money four (Finance Envelope Desk, Marketplace Market Hall, Crypto Coin Cabinet, Bounties Commission Board) approved. Skips: Sports PR-owned, Concordia full game (Ramaj 18:19 ET), Research/Hypothesis held Claude PR, Vault skipped. Package: approved-looks-package/concord-approved-looks-2026-12-22.zip — 157 files (71 APPROVED-LOOK.md logs incl. skips, 81 concept webp incl. rejected versions, tracker/registry/playbook/standard/README), 32,879,391 bytes, copied to Mac ~/Desktop same bytes 2026-12-22. Draft branch/PR NOT yet created — images not on GitHub until verified push.
