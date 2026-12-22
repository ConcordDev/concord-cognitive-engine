# Atlas — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** find a place, save it to a list you can share, get there by car, foot, bike or transit, and keep the map on your phone for when there is no signal, with your location never shown to anyone you did not choose.

## 0. Intake

Lenses merged in: none. `atlas` is a standalone app (Product in `docs/STANDALONE_APPS_SORT.md`, reference Google Maps). It has no row in `docs/SUPER_APPS_MERGE_MAP.md`, and nothing in the map sends pieces to it or takes pieces from it.

The `atlas` macro domain has 59 actions, but they belong to three unrelated products that share a name. The page also calls 9 actions on a fourth domain, `cortex`.

| Source | Actions | Keep / merge / move / drop |
|---|---|---|
| `server/domains/atlas.js`: search (`nominatim-geocode`, `nominatim-reverse`, `overpass-poi`, `place-details`, `street-imagery`) | 5 | Keep as the core: search, what's here, nearby, the place card |
| atlas.js: saved places and lists (`places-*` 4, `lists-*` 5) | 9 | Keep. Lists get a share link and import/export (to build) |
| atlas.js: routing (`directions-multimodal`, `route-stops`, `transit-directions`, `nav-*` 4) | 7 | Keep. Transit says it has stops but no timetables |
| atlas.js: `directions` | 1 | Merge into `directions-multimodal` (no frontend caller; strict subset) |
| atlas.js: `live-traffic-eta` | 1 | Drop the "live traffic" claim; see Fix before ship |
| atlas.js: `trips-*` | 6 | Keep as **saved routes** (one ordered set of stops). Multi-day planning goes to Travel |
| atlas.js: `ai-trip-plan` | 1 | Move to Travel (multi-day itineraries are Travel's job) |
| atlas.js: offline (`offline-areas-*`) | 4 | Keep, rebuilt on a real tile cache |
| atlas.js: `distanceMatrix`, `routeOptimize` | 2 | Keep the optimizer as "Best order for my stops" inside Directions, labelled straight-line until it uses road times |
| atlas.js: `geocode` (16 built-in cities) | 1 | Drop; replaced by address import through Nominatim |
| atlas.js: `regionStats` | 1 | Move to Analytics (a calculator on typed numbers, not a maps job) |
| atlas.js: `recent-searches-*`, `atlas-dashboard-summary` | 4 | Keep inside search; add an off switch |
| `free-api-live.js`: `live_geocode` | 1 | Drop from the lens (second Nominatim path, no caller) |
| `server.js` ~33651: Foundation Atlas signal tomography (`tile`, `volume`, `material`, `subsurface`, `change`, `coverage`, `live`, `query`, `metrics`) | 9 | **Move** to an operator system screen beside `mesh` |
| `server.js` ~33696: `cortex.*` signal cortex (`taxonomy`, `unknown`, `anomalies`, `classify`, `spectrum`, `privacy.zones`, `privacy.verify`, `privacy.stats`, `metrics`) | 9 (other domain) | **Move** with tomography to the same operator screen |
| `server.js` ~37310 and ~37632: "Concord Global Atlas" DTU checks (`search`, `status`, `chat`, `get`, `list`, `contradictions`, `score-explain`) | 7 | Not a maps feature. Stays with the DTU verification layer (The Binder); never shown in Atlas |

Count: 42 + 1 + 9 + 7 = 59 on `atlas`, matching the sort.

**Terrain, Signals, Anomalies, Coverage, Privacy and Query tabs.** The sort is right: these are Concord internals. They reconstruct terrain from mesh-network signal paths (`server/lib/foundation-atlas.js`, `server/lib/atlas-signal-cortex.js`). Nothing in this deployment feeds them (`collectSignal` is imported but never called, per the capability map), so every panel is honestly empty, and a person looking for a coffee shop meets "Signal tomography and spatial intelligence" as half the app. They go to an operator-only system screen next to `mesh` (the DTU transport mesh is the only thing that could ever feed them), not to Mind of Concord. Its privacy-zone guarantee is a platform promise about signal data, not a feature of a maps app. The "Concord Global Atlas" DTU subsystem and its orphaned components (`CitationCard`, `RightsDisplay`, `AtlasStatusBadge`, only re-exported from `components/index.ts`) belong with The Binder; renaming that subsystem would end the name collision. **App count does not change** (these are tabs, not lenses); the sort's 74 holds.

**Fix before ship:**
1. **Offline areas are not offline.** `OfflineAreas.tsx` warms at most 64 randomly picked tiles into the browser's HTTP cache with opaque `no-cors` fetches, then marks the area "ready" if even one fetch did not throw. The browser can evict those any time. It also allows zoom up to 19 (`offline-areas-create`) and bulk-fetches from `tile.openstreetmap.org`, which the OSM Foundation tile usage policy does not allow for offline prefetch (my reading of that policy; confirm at build). Rebuild on the Cache API store in `lib/desert/tile-cache.ts` with its size and count caps, mark "ready" only when every tile is stored, and use a tile source whose terms allow offline use.
2. **Publishing a place is one tap and public.** `PlaceShareSheet` "Publish" writes the exact coordinates and full address as a public DTU and calls `/publish` ("federation will pick up") with no confirm step and no warning when the address is a home. A user who searched their own street can publish it. Add a confirm that shows exactly what goes public, refuse or warn on residential addresses and on places saved as home or work, and default sharing to a private link.
3. **The map tiles come from OSM's volunteer server with no switch.** `lib/maplibre/osm.ts` hardcodes `tile.openstreetmap.org`. That server is for light use; a public product needs a tile provider or its own tiles, behind an env setting like `NOMINATIM_BASE`. Attribution is in a compact control that collapses to an icon on narrow screens; keep "© OpenStreetMap contributors" visible.
4. **"Live traffic & ETA" is a guess.** `live-traffic-eta` multiplies OSRM's free-flow time by a rush-hour curve, with the local hour worked out from longitude (no time zones, no daylight saving, always "now"), and the panel says "heavy traffic". There is no traffic data. Drop the panel, or call it "Rush-hour estimate" and say how it is made.
5. **Saving a place can fail silently.** Explore's `save()` ignores `r.data.ok`, refreshes as if it worked and sends errors to the console, so a signed-out user's "Sign in to make changes" never shows. The same pattern is in `refresh()`, search and nearby.
6. **Map pins show raw tags.** `AtlasSection` builds popups as `<b>name</b><br/>…`, and `MapView` escapes popup text, so people see the literal tags.
7. **The main button goes to the internals.** The header CTA is "Query a tile", which opens tomography. The page also mounts `NorthStarFrame` and `DepthBadge` in the lens body (playbook rule 1).
8. **Access tier taken from request input.** `atlas.volume` and `atlas.subsurface` pass `input.tier` straight to the store, so a caller picks their own access level, and the "Research tier" refusal can be skipped by sending another tier. Fix when it moves: the tier comes from the actor's role.
9. **Signal reports leak location.** `cortex.classify` stores each submitted signal with its exact origin into one global store that every user can read through `taxonomy` and `unknown`. Make it operator-only when it moves.
10. **Misleading tool labels.** "Batch geocode" only knows 16 built-in cities; the distance matrix and route optimizer are straight-line; "Embed" copies a plain OSM link. Say what each one is.
11. **Outside services.** OSRM's public servers (`router.project-osrm.org`, `routing.openstreetmap.de`) are fair-use demo services and the foot and bike graphs cover Europe only (the code already refuses an off-graph snap over 50 km, keep that). The unused `directions` sends no User-Agent. Mapillary's call has no timeout. Plan a routing provider or a self-hosted OSRM before launch.
12. The share sheet's DM asks for a raw user id, not a person; it has inline hex accents (`#ec4899`).

Checked and fine: every place, list, route, recent search, offline area and navigation session is keyed by `ctx.actor` (`aidAt`), never by request input, and `guardAnonWrites` blocks signed-out writes. Nominatim use follows its policy in `server/lib/geo-feed-sources.js`: one request a second app-wide, an identifying User-Agent (`OSM_CONTACT`), a 30-day cache, a switchable base, and search on Enter only (no search-as-you-type, which the policy forbids). Overpass calls send a User-Agent and report a 429 in words. Navigation clears the GPS watch on unmount, and `nav-update` stores progress along the route, not a trail of positions.

Duplicates: two Nominatim actions (`nominatim-geocode`, `live_geocode`); `directions` inside `directions-multimodal`; the "Quick actions" bench (`AtlasActionPanel`) repeating search, reverse and nearby; `PlacesGraph`, a force graph of saved places that a maps user does not need (drop it from Atlas; `GraphView` stays shared); Atlas trips and the planner against Travel's itinerary; Atlas offline areas against Earth's desert tile cache.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Everyday navigator | Google Maps, Apple Maps | Find a place and get there | "The pharmacy open near me", on a phone | Arrives at the right door | Search lists matches with addresses; place card shows hours from OSM; route drawn with time and turns |
| Everyday navigator | Google Maps | Get walking or transit directions | Downtown, no car | Walks to the right stop | Walking route with steps; transit shows nearby stops and lines and says it has no timetables |
| Driver with errands | Google Maps multi-stop | Do four stops in a sensible order | Four addresses | Done in one loop | Saved route, best order, road distance and time per leg |
| Place keeper | Google Maps lists, Apple Maps Guides | Keep a list and share it | Ten restaurants to try | A friend opens the list on their phone | Share link opens signed out and shows only that list |
| Offline traveller | OsmAnd, Organic Maps | Take a city map with no data plan | Hotel wifi tonight, no signal tomorrow | Finds the way with the phone in airplane mode | Cached area shows its map and saved places in airplane mode |
| Small team map maker | Felt | Put our sites on one map | A spreadsheet of 40 addresses | A shared map the team opens and a GeoJSON for the GIS person | CSV import geocodes each row with a pick list for misses; GeoJSON out opens in QGIS |

Real devices and outside services: a phone at 390 px outdoors with GPS (owner tests location permission, navigation on a short walk, and airplane mode); a laptop for list building and import. Outside services: Nominatim, Overpass, OSRM, Wikipedia, Mapillary (token), the tile server.

Won't do, said in the app: live traffic (no source); reviews and ratings of businesses (no honest open data, and none will be made up); offline search and routing (the router runs on a server; offline is the map and your saved places); turn-by-turn voice for driving at speed (a browser limit; the app says "pull over to change the route"). Payments wait: no paid places, bookings or ads.

**Location privacy rule.** A user's location is never visible to another person unless they share it. Device location stays in the browser unless the user starts navigation, which sends positions to Concord's server and, on a reroute, to the routing service; the app says so on the Navigate button. Saved places, lists, routes and searches are private by default. Sharing is per list, by link, revocable. Recent searches can be cleared and turned off.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Find · search | Search places and addresses | Must | search on Enter, up to 8 matches with full address, pick one, busy message with retry time | none | `nominatim-geocode` | "Springfield" lists several states; a busy geocoder says when to retry |
| Find · point | What's here | Must | long-press or right-click the map gives the address | none | `nominatim-reverse` | a pin on a known building returns its street address |
| Find · nearby | Nearby by category | Must | cafés, food, fuel, hotels, parking, pharmacy, toilets near the place or map view | none | `overpass-poi` | a city centre returns named cafés; a 429 says busy |
| Find · card | Place card | Must | name, address, hours, phone, website from OSM tags, Wikipedia summary, open in OSM, save, directions, share | none | `place-details` | a museum shows its hours and summary |
| Find · street | Street imagery | Expected | nearby photos when a token is set, coverage only without | none | `street-imagery` | with no token the card says why there are no photos |
| Keep · save | Saved places | Must | name, category (incl. home, work), notes, edit, delete | none | `places-save`, `places-update`, `places-delete` | an edited note survives reload |
| Keep · lists | Lists | Must | create, add, remove, reorder, colour, note per list | none | `lists-*` | a place in two lists shows in both |
| Keep · share | List share link | Must | private link, view only, revoke | none | **to build** (`lists-share`, `lists-share-revoke`, public read by token) | link opens signed out; after revoke it refuses |
| Go · route | Directions | Must | drive, walk, bike; swap; up to 10 stops; time, distance, every turn; refuses off-graph snaps in words | none | `directions-multimodal` | a US walking route outside the Europe graph is refused, not drawn in Portugal |
| Go · stops | Best order for my stops | Expected | keep first and last, reorder the middle, then road route | none | `routeOptimize` then `directions-multimodal` | the reordered loop is no longer than the typed order |
| Go · transit | Transit | Expected | walk, ride, walk legs from OSM stops; "no timetables" shown | none | `transit-directions` | the label shows on every result |
| Go · navigate | Navigation | Must | start, follow GPS, reroute when off route, arrive, stop; permission explained first | none | `nav-start`, `nav-update`, `nav-status`, `nav-stop` | walking off route by 100 m reroutes once |
| Go · save | Saved routes | Must | name, ordered stops, open again, send to Travel | none | `trips-*` renamed in the UI | a saved route reopens with its stops in order |
| Carry · offline | Offline area | Must | draw the area, zoom cap, size shown before download, progress, delete | none | `offline-areas-*` plus `lib/desert/tile-cache.ts` | airplane mode shows the area and its saved places |
| In · import | Import places | Must | CSV with addresses or lat/lng, GeoJSON, KML (Google My Maps), GPX (OsmAnd); pick list for misses | none | **to build** (`places-import`, Nominatim at 1/s with progress) | 40 addresses land with 0 silent misses |
| Out · export | Export a list | Must | GeoJSON, KML, GPX, CSV | none | **to build** (`lists-export`) | GeoJSON opens in QGIS with names |
| Out · phone | Open in phone maps | Expected | Apple Maps, Google Maps, `geo:` link | none | client only, from the place's coordinates | the link opens the same point |
| Trust · credit | Attribution | Must | OSM and tile credit always visible; Nominatim, OSRM, Wikipedia named on their results | none | `OSM_ATTRIBUTION` | credit visible at 390 px |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not The Star Chart (engraved night atlas), not The Situation Room (dark world ops map), not The Flag Line (topo quad and survey stakes), not The Steamer Trunk (luggage labels), not The Departure Board (split-flap), not The Cork Wall (pushpins).

**A. The Fingerpost (recommended).** A cast-iron fingerpost at a country crossroads on a clear day: white painted arms with black lettering, the distance painted on each arm, a round finial on top naming where you stand. Your saved places are arms on your post; the map is the land around it.
- **Signature: an arm goes up.** When the server confirms a saved place (`places-save`) or returns a route (`directions-multimodal`), a new arm is fixed to the post and swings round to the real compass bearing, with the distance painted on: straight-line for a saved place, the router's road distance and time for a route. A refused save or a failed route puts up nothing. The bearing is computed in the browser from the map centre, or from the device only if the user turned location on, so no position leaves the phone for it.
- **Palette family:** signpost white, cast-iron graphite, verge grass grey-green and asphalt grey for neutrals; tourist-sign brown (the brown of road signs for places worth visiting) as the only action colour. Map data keeps its own colours inside the map, never on buttons.
- **Type:** Signika for place names, arms and room titles (a face drawn for signage and wayfinding), Asap for controls, Oxygen Mono for coordinates, distances and times.
- **Check at pitch:** nearest neighbours are The Flag Line (a marker on a post in the open) and The Cairn (a waymark). Keep the post typographic and civic, painted letters at a road junction, never stakes, tape, stones or contour lines. Tourist-sign brown must stay a cool chocolate, apart from The Switchboard's bakelite, The Almanac's iron-gall ink and The Recipe Tin's rust, none of which is an action colour.

**B. The Transit Diagram.** A schematic metro map: white ground, lines at 45 degrees, station ticks and interchange rings; your route drawn as one new line when the router returns it. Clean and very readable on a phone. Risk: a metro map lives on many line colours, which fights the one-action-colour rule, and its terminal feel sits near The Departure Board.

**C. The Glovebox Map.** A folded paper road map from the car glovebox, with fold creases, a coffee ring and a "you are here" sticker; a confirmed route is traced in pen. Warm and familiar. Risk: it is close to Travel's Road Atlas pitch (its C) and to The Flag Line's paper map, and paper folds read poorly at 390 px.

## 4. First ten minutes and defaults

First open: the map, centred on a wide view (no location prompt), with the search box focused and the words "Search for a place or address". Under it three buttons: **Use my location** (asks the browser, explains that the location stays on this device), **Get directions** and **Save an area offline**. Today the app opens on an empty Saved tab; it should open on the map. The tomography tabs are gone.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Save place | OSM name, else the first part of the address | category from the OSM tag, else "Other" | Saved, and an arm on the post | the place card stays open |
| New list | "Untitled list", name field focused | private | Lists | the empty list, "Add places" open |
| Get directions | "To <place>" | drive; from "Your location" only if granted, else empty | Directions | the From field |
| Save route | "<first stop> to <last stop>" | ordered stops | Saved routes | the route on the map |
| Save area offline | "Area around <map centre place>" | current view, zoom capped, size shown | Offline | progress bar |
| Share list | the list's name | view-only link, off until turned on | the list's share panel | the Copy link button |

Empty states: Saved: "Places you save from search land here, with an arm on your post." Lists: "Make a list for trips, favourites or a team, and share it by link." Offline: "Nothing saved offline. Frame the area on the map, then save it." Transit with no stops nearby: "No transit stops found in OpenStreetMap near here."

Selection rules: the open place card follows the selected pin; the map never re-zooms after the user pans unless they search or ask for a route; a drawn route stays on the map across rooms until cleared; navigation keeps running when the user opens another room.

What else makes noise: the site music player and install banner stay quiet while navigating; navigation shows its own top bar and nothing else takes focus.

## 5. Data, in and out, edges

Save: per-user maps in STATE (places, lists, routes, recent searches, offline areas, one navigation session), saved through the debounced state save. A heavy user with 2,000 places is well under 1 MB (inference). Geocoding is the slow part: imports queue at one Nominatim request a second with progress and the 30-day cache; a full queue says "geocoder busy, retry in N s" (exists as `geocoder_busy`). Data saved by the old version loads unchanged; "trips" show as saved routes.

| In / out path | Round-trip test |
|---|---|
| CSV of addresses in | 40 rows land; misses go to a pick list, never a silent first hit |
| Google My Maps KML in, GeoJSON and KML out | names, notes and coordinates survive in and out |
| GPX in and out (OsmAnd, Organic Maps) | waypoints round-trip to OsmAnd with names |
| List share link | opens signed out; a second account sees only that list; revoke refuses |
| Open in phone maps | the Apple and Google links land on the same point within 5 m |
| Saved route to Travel | Travel receives the ordered stops and Atlas's road times |

| Job | Edge case | Test or reason |
|---|---|---|
| Search | ambiguous name, or nothing found | pick list; "no match in OpenStreetMap" in words |
| Search | geocoder down or rate-limited | outage message with retry time, never "no results" |
| Route | waypoint off the routing graph (US on the Europe foot graph, mid-ocean) | refused in words (existing 50 km snap check) |
| Navigate | location permission denied, or GPS lost in a tunnel | says so, keeps the last instruction, never guesses a position |
| Navigate | two tabs open | one session per user; the second tab follows, not forks |
| Offline | area over the size cap, or zoom above the cap | refused with the size and a smaller suggestion |
| Offline | area across the 180° meridian | today refused (`west < east`); split into two areas or say so |
| Share | a list holding a place saved as home | warns before the link turns on |
| Privacy | a second account asks for the first one's places by id | refused; covered by an adversarial test |

## Build plan

1. Owner picks the identity and agrees the tab moves (tomography and cortex to an operator screen beside `mesh`; Global Atlas DTU checks to The Binder; `regionStats` to Analytics; `ai-trip-plan` to Travel).
2. Move the six tomography tabs and their components out; delete the "Query a tile" CTA, `NorthStarFrame` and `DepthBadge` from the lens body. Fix the tier-from-input and global signal-origin problems as they move.
3. Honesty fixes: offline on the real Cache API cache with caps; silent save and search failures; popup tags; drop the live-traffic claim; straight-line labels; drop the 16-city batch geocode and the Quick actions bench.
4. Privacy fixes: confirm and home-address warning on publish, private list links with revoke, a recent-searches off switch, a plain note on what navigation sends where.
5. Sources: a tile provider and routing provider behind env settings, visible attribution; keep Nominatim as it is.
6. Rooms: Map (search, place card, nearby), Saved (places, lists, routes), Directions (route, stops, transit, navigate), Offline. Build import, export and list sharing.
7. Builder walk on a phone outdoors and in airplane mode; then a role walk as a place keeper sharing a list and a navigator walking to a pharmacy.

Reuse: `server/lib/geo-feed-sources.js` (Nominatim policy, cache), `osmFetch` with its SSRF guard, `snapRefusal`, `lib/maplibre/osm.ts` and `MapView`, `lib/desert/tile-cache.ts` (shared with Earth), `NavigationMode`, `PlaceDetails`, `TransitDirections`, `RouteStops`, the safe parts of `PlaceShareSheet`, `guardAnonWrites`.

Overlap, only where real: **Travel** keeps multi-day trips and the planner; it needs road distances (its sheet marks OSRM routing "to build"), so Travel calls Atlas's `directions-multimodal` and receives saved routes instead of building a second router. **Earth** keeps field places with observations; Atlas keeps everyday places. They share the offline tile cache and the GPX and KML import code, nothing else.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
