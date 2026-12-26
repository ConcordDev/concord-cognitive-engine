# Lens dossier — graph

## 1. Purpose
Graph renders the platform's connected knowledge as a star chart: DTUs and their clusters appear as stars in constellations, brighter with more links and citations, so a user can browse what connects to what, open any item's detail and lineage, and build their own charts (mind maps) over the same sky.

## 2. Layout map
Two views, switched by the buttons at the top of the lens:
- **THE SKY** — the chart itself.
  - Canvas (aria-label: "Star chart: N stars in M constellations. Drag to pan, scroll to zoom, arrow keys to move, Enter on the list to open a star.") — drag pans, scroll zooms, keyboard navigable.
  - Toggles: **Figures** · **Grid** · **Names** — show/hide constellation figures, the coordinate grid, and star names.
  - Zoom cluster: **+** (aria-label "Zoom in") · **−** ("Zoom out") · **Whole sky** (reset view).
  - Count line: "50 of 50 stars · 2 constellations", with the class key (B specs & designs · A knowledge · F data) and the rule "brighter = more links & citations".
  - **BRIGHTEST STARS** list — ranked star buttons (title + source + magnitude); clicking one opens its detail panel.
  - **Find a star** search input (placeholder "Point the telescope at…", aria-label "Find a star").
  - Survey actions: **Survey the sky** · **Count the groups** · **Find the hubs**.
  - Detail panel (opens on a star): coordinates (e.g. "CC B16D99 · 04h58m −49.4°"), title, **Magnitude** ("3.74 from 7 links"), **Class** ("A · knowledge"), **First seen** date, and a description naming what the node represents, including its cluster lineage (the member DTU ids it stands for).
- **CHART ROOM** — the user's own charts. Explains the ownership rule in its own copy: each map is one of the user's constellations; a node linked to a DTU is drawn between those stars; lines drawn from someone else's star stay on the user's chart and are never written into theirs. **Graph Toolkit** panel: Map selector ("Select a mind map…", empty state "No maps yet — create one in the Mind Map Builder below."), **Local Graph** · **Saved Filters** · **Color Groups** · **Timeline** · **Auto-Layout**.
- Shell: header **Export** button and **Lens tools** as on every lens.
- Mobile (390×844, walked 2026-12-02): the Find a star input renders at y≈260, clear of the shell bottom nav (y≈787); no horizontal overflow.

## 3. Data
- Stars are DTUs and cluster nodes over DTUs: HYPER nodes are cluster representatives standing for a set of member DTUs (the detail panel lists the member ids as the node's promotion lineage); MEGA nodes are individual large items. Magnitude derives from link/citation counts ("3.74 from 7 links").
- Constellations group stars by class (specs & designs · knowledge · data, per the on-canvas key).
- Charts (Chart Room) are per-user objects: a chart's nodes link to DTUs, and a user's drawn lines are stored on their own chart only — never written into another user's chart (the surface states this rule itself).
- The lens reads the caller's visible DTU graph; the walked account saw 50 stars in 2 constellations, all public/feed material plus its own items.

## 4. Core actions
1. **Browse the sky and open a star's detail** — WORKING (walked 2026-12-02 as builder05: canvas renders 50 stars / 2 constellations; the brightest-stars entry "HYPER — Causally Fair Generation with Large Language Models" opens a detail panel with coordinates, magnitude from 7 links, class, first-seen date, and the cluster lineage naming its 9 member DTUs; zero console errors).
2. **Find a star by search** — WORKING (searching "DPNL" surfaces "MEGA — DPNL: A DPLL-based Algorithm for Probabilistic Neurosymbolic Learning" in the results/star list).
3. **Pan and zoom the canvas** — WORKING (the canvas carries the pan/zoom contract in its own aria-label — drag to pan, scroll to zoom, arrow keys to move — and the + / − / Whole sky controls are present and fire without error; this is the surface FIX-graph-004 found bare).
4. **Inspect a star's lineage / neighbours from the detail panel** — WORKING per the Pair 6 checker cycle (B9's filings closed FIX-graph-001, the lineage neighbour-click crash, VERIFIED; fleet log 37,469). Scope note: in this seat's dossier walk the lineage rendered as the panel's member-id list; a discrete neighbour-click control was not separately re-exercised here.
5. **Build a chart in the Chart Room** — PARTIALLY EXERCISED (the Chart Room renders with its toolkit — map selector, Local Graph, Saved Filters, Color Groups, Timeline, Auto-Layout — and the honest empty state for an account with no maps; creating a map end-to-end was not exercised in this walk).

## 5. Check specs
- The Pair 6 cycle check filings for this lens (checker B9, builder B5), fleet log 37,469: the five tickets below each carry a full-cycle check (evidence, tracing, 390px leg) in the shared dossier, in WALK_CHECKS.md form.
- Ticket set: FIX-graph-001 (lineage neighbour click) · FIX-graph-003 (search suggestions) · FIX-graph-004 (canvas pan/zoom) · FIX-graph-005 (mobile bottom nav coverage) · NT-graph-export_nothing-145 (export scope).

## 6. Known gaps
- No open CB-1451 tickets: the Pair 6 cycle closed this lens 5/5 VERIFIED (fleet log 37,469), zero repairs owed.
- The Chart Room's map-creation flow has not been exercised end-to-end by this seat (render + empty state verified only) — a coverage gap in this dossier's evidence, not a known defect.
- The Find a star input measures 36px tall at 390×844 — under both the 44px sweep floor and the founder's 40px shell floor; recorded as an observation for the office's tap-target genus, not filed as a ticket from this seat.

## 7. Redesign notes
- The sky metaphor is strong but the two views' names (THE SKY / CHART ROOM) don't tell a first-time user which one is "browse everything" vs "my maps" until they click both; the Chart Room's explanatory copy does that work well once you're there.
- The detail panel's lineage is presented as a raw list of DTU ids inside prose — accurate, but a reader can't act on those ids from the panel (no per-member open control was found in this walk).
- The class key (B/A/F letters) reads as grades rather than categories until the legend is noticed.
- No visual decisions are made here — look and feel are Ramaj's call.
