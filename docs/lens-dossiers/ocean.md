# Lens dossier — Ocean

Filed by B9 on the close of the lens's CB-1451 W2 tickets (2026-11-29), in
the CB-1467 template. Sources: the W2 hand-walk of 2026-11-29 against
concord-os.org (Tester account), the builder09 empty-state retest the same
day, and code read from main 9ff75eadd2 (`server/domains/ocean.js`,
`concord-frontend/components/ocean/`, `server/lib/global-feed.js`).

## 1. Purpose

A marine operations lens: real NOAA tides and marine forecasts, wave and
water analysis, live vessel/buoy data, a personal dive/surf/fishing
logbook with saved spots, and a map. Public data (tides, forecasts) is
real and external; spots and logbook entries are the user's own records.

## 2. Layout map

Route `/lenses/ocean` (NorthStarFrame; header actions Export · Share).
Tabs: Tides · Waves & Water · Live Marine · Logbook · Map.

- **Tides**: station list (Boston MA, The Battery NY, La Jolla CA,
  Seattle WA, Charleston SC, Galveston Pier 21 TX, Nawiliwili HI) with
  next high/low heights and times from NOAA.
- **Waves & Water**: the wave analyzer — height/period inputs producing
  computed quantities (for H = 1 m the walk verified energy density at
  exactly 1257 J/m², the correct (1/8)·ρ·g·H² value).
- **Live Marine**: live vessel and buoy data.
- **Logbook**: the user's saved spots — create form (name, kind, notes)
  with a 160-character name limit refused inline by name; each spot row
  carries Edit (inline editor: name/kind/notes, persists across reload)
  and a trash-icon Delete that arms an inline confirm first.
- **Map**: spot map.
- **Live Feed** (`LensFeedPanel`, lensId "ocean"): global DTUs admitted
  to the lens feed by `selectGlobalFeed` — see §6 for the open fault.
- **Export dialog** (shell): "Export as JSON — Full DTU bundle" /
  "Export as CSV — Tabular data"; empty state states "Nothing to export
  yet. This lens has no saved items or records, so nothing was
  downloaded."

## 3. Data

Server domain `server/domains/ocean.js`: spot CRUD (actor-scoped),
logbook entries, the wave computations; tide and forecast data proxied
from NOAA. The feed is NOT ocean-domain data: the shared
`LensFeedPanel` fetches `GET /api/global/feed/:lensId`, served by
`selectGlobalFeed` in `server/lib/global-feed.js` over published-global
DTUs. Export bundles the actor's spots/logbook via the shared lens
exporter (the walk exported a 6-item bundle on the fixture account).

## 4. Core actions

- Read real tides for a station — WORKING (NOAA data, heights + times).
- Run the wave analyzer — WORKING (energy density verified against the
  physics by hand).
- Create, edit and delete a logbook spot — WORKING (inline editor,
  rename persists across reload; delete arms an inline confirm; an
  over-limit name is refused inline by name — "Spot name must be 160
  characters or fewer.").
- Share dialog discipline — WORKING (Esc closes, focus contained).
- Theme — WORKING (light theme renders the whole lens light; one
  cosmetic note in §6).
- Export — WORKING with records and WORKING empty (builder09 retest:
  "Nothing to export yet…", no download).

## 5. Check specs

In `~/workspace/cb1451/w2-results.jsonl`: CS-ocean-fix-ocean-009 (the
Live Feed shows only ocean-relevant cards) and
CS-ocean-nt-ocean-export_nothing-078 (empty-state export), in
WALK_CHECKS.md form.

## 6. Known gaps

- **FIX-ocean-009 — FAILING, HELD BY NAME at the desk (no ocean-local
  fix).** The Live Feed's only card at walk time was "HYPER — Response
  Variability and Stability in Human Reasoning", a cognitive-science
  synthesis DTU carrying an Ocean tag. Premise (filed in
  `~/workspace/cb1451/PREMISE-W2-ANALYTICS-FIXES.md`): rows with a
  `publishedFromLens` origin are confined to that lens, but ORIGIN-LESS
  rows are admitted to a lens feed by a matching tag or domain — a
  deliberate, commented rule in `selectGlobalFeed`. The fault is either
  the rule's looseness or the synthesis pipeline's tagging; both are
  shared-layer and one reverses a deliberate rule, so the disposition
  is a desk decision (feed-gate rule vs synthesis tagging). The office
  adopted this disposition entire (fleet log 34,301).
- **FIX-ocean-006 — surface-level verdict.** The whole lens loads and
  works, which a module-script-served-as-text/html fault would break;
  the browser console itself is not inspectable from this seat, so the
  claim stands recorded as neither confirmed nor ruled out.
- Minor, from the walk: the small trash-icon buttons on spot rows
  repeatedly refused mouse clicks as "covered" (keyboard activation
  worked); a validation message lingered after its field was cleared;
  the "All sessions" pill text is very faint in light theme.

## 7. Redesign notes

- The Live Feed is the lens's front door for discovery, and a single
  off-topic card is the whole feed — relevance failures here are
  total, not partial, when the feed is thin. Whatever the desk decides
  on admission, an empty-or-thin feed state would serve the lens
  better than a wrong card.
- The spot Delete affordance is hard to hit with a mouse at desktop
  width; the control's visible size and its clickable size disagree.
No visual decisions here — look and feel are Ramaj's.
