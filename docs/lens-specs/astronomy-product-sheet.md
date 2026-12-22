# Sky — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** know whether tonight is worth going out, find what is up and where, log what you saw, and never miss the space station or a launch overhead.

## 0. Intake

Lenses merged in: `astronomy` (home), `space`.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| astronomy | 59 (53 in `astronomy.js`, 3 `live_*` in `astronomy-live.js`, 3 shared from `curated-free-apis.js` and `civic-data-apis.js`) | **Keep as the core:** sky chart, what's up, ephemeris calendar, observing forecast, targets, observation log, sessions with Bortle/seeing/transparency, gear, wishlist, events, co-observing rooms, AR resolve, GoTo queue, calculators |
| space: watching | 16 (`iss-track`, `iss-groundtrack`, `iss-passes`, `satellite-catalog`, `launch-library-upcoming`, `launches-filtered`, `launch-countdown`, `launch-track`, `launch-watchlist`, `launch-mark-watched`, `launch-untrack`, `rocket-detail`, `orbit-3d`, `feed`, `apod`, shared news) | **Merge** into an Overhead room (passes, satellites) and a Launches room. Same user as astronomy: someone in a backyard looking up |
| space: calculators | 4 (`orbitCalc`, `deltaVBudget`, `launchWindow`, `reentryAnalysis`) | **Keep three** as a small "How orbits work" shelf, labelled as estimates. **Drop or rebuild `reentryAnalysis`** (see below) |
| space: own satellites | 4 (`satellite-track`, `-list`, `-untrack`, `-passes`) | **Replace** with "track a real satellite by NORAD number" from CelesTrak. The made-up satellite with estimated passes leaves the shelf; Concordia can take a play version if the owner wants one |
| space: Mission Control journal | 6 tabs on generic `useLensData` records (Dashboard, Missions, Satellites, Launch Ops, Telemetry, Crew, Debris) | **Drop from Sky** (proposal). It is pretend mission control with hand-typed "telemetry" and no real user or job. Offer it to Concordia as a play space if the owner wants it |
| space: `sky-map`, `spacex-upcoming`, Wiki tab | 2 + 1 tab | **Drop.** `sky-map` duplicates `sky-chart`; the SpaceX API is down (below); the Wiki tab is the shared Wikipedia panel and can be a link |

**Does `space` belong here?** Yes for its watching half: ISS passes, satellites and launches are things people go outside to see, and they use the same location, clock and darkness maths. Its mission-design half has no real user Concord can serve (real planners use GMAT or STK). The app count in `docs/SUPER_APPS_MERGE_MAP.md` stays **164**: Sky is still 2 → 1, and the journal is part of a lens, not a lens. Two plans disagree with this row: `lib/lenses/lens-status.ts:907` merges astronomy *into* space, and `lib/lenses/lens-merge-map.ts` group 15 puts both into a 22-lens Lab. The owner picks one.

**Fix before ship:**
- **ISS passes are dead or wrong.** `live_iss_pass` (mounted in astronomy's Live Data tab as `IssPassPanel`) calls Open Notify's `iss-pass.json` over plain http; that endpoint was retired (outside knowledge; the panel already shows "Open Notify unreachable" honestly). Space's `iss-passes` looks only 95 minutes ahead, counts any pass above 10° day or night, and the panel titles them "Visible ISS Passes". A pass is only visible when the observer's sky is dark and the station is sunlit. Rebuild on CelesTrak elements with SGP4, 10 days ahead, visible passes only.
- **The sky has no planets.** `sky-chart` returns 32 bright stars, the Sun and the Moon. `whats-up` says in its comment that it ranks planets and the Messier list, but its code returns bright stars and the Moon only. Planets exist only behind `celestialPosition` by name and in space's separate `sky-map`.
- **Catalogues too thin to observe from.** 32 stars, 3 constellation figures (Gemini is one line), and 16 of the 110 Messier objects. `catalog-import` saves Messier targets with `ra: null, dec: null`, so an imported target can't be placed, pointed at or sent to GoTo.
- **Moon brightness is wrong in the planner.** `planObservation` uses `abs(cos(phase))` from a rough epoch, so it reads 100% at both new and full moon. `moonState` in the same file is correct; use it.
- **GoTo says "connected" when nothing is.** `SkyChartWorkbench.tsx:787` shows "· connected" once a mount profile is saved. Nothing in the repo reads the command queue, and "Slew" only queues. Say "profile saved, no bridge running" until a real bridge reports in.
- **No Sun guard (safety).** `goto-command`, `celestialPosition` and AR accept the Sun or a target beside it with no warning. Pointing a telescope at the Sun blinds. Refuse GoTo within 15° of the Sun, and show a solar-filter warning on any Sun result.
- **Forecast night is the wrong night.** `observing-forecast` treats 21:00 to 04:00 UTC as night everywhere (for Poughkeepsie that is 4 pm to 11 pm in December). A missing cloud value becomes 0% cloud through `asNum`'s default and scores "excellent". Its comment calls it a light-pollution proxy; it has no light-pollution data.
- **Silent defaults read as answers.** `celestialPosition` assumes New York when no location is sent; `orbitCalc` assumes 400 km and `reentryAnalysis` 1,000 kg, 7.8 km/s and 6° on bad input. Ask instead, or show "assumed" beside the number.
- **Invented physics.** `reentryAnalysis` gives peak g as angle × 1.5 and peak temperature as 1,000 + 200 × velocity, shown as results. Drop it or rebuild it on a published model with its source shown.
- **Dead and rate-limited feeds.** The SpaceX API (`api.spacexdata.com/v4`) is called by `spacex-upcoming`, the SpaceX branch of `launch-countdown`, and first by `rocket-detail`; the code's own comment says it has been durably down (522). Launch Library 2 is called uncached from five places on version 2.2.0 against an anonymous limit of about 15 requests an hour (code comment); the current version is 2.3.0 (outside knowledge, check). One cached launch source, LL2 only.
- **Hand-typed records labelled as live.** The space dashboard counts typed records as "Telemetry Feeds" and "operational satellites". Goes with the journal.
- **Co-observing rooms join by id alone.** `session-join` admits anyone holding the room id, made from `Date.now` and `Math.random`. Use an unguessable invite code, like Film Studios' screenings.
- **Shared chrome.** Both pages wrap their body in `NorthStarFrame`; space adds `RealtimeDataPanel` and `DepthBadge` (playbook rule 1).
- **No night mode.** Nothing in either lens dims or turns red. A white screen at the eyepiece ruins 20 minutes of dark adaptation.

Failures that are already honest: APOD, NEO, ISS position, CelesTrak and Open-Meteo all return `ok: false` with a reason; APOD and NEO report `usingDemoKey`. User state is per user and anonymous writes are refused (`guardAnonWrites` in both domains).

External feeds and how they fail today:

| Feed | Used for | Key | On failure |
|---|---|---|---|
| NASA APOD and NeoWs | picture of the day, near-Earth objects | optional, `DEMO_KEY` fallback (about 30 calls an hour) | honest `ok: false`; demo key reported |
| wheretheiss.at | ISS position, ground track, current passes | none | honest `ok: false` |
| Open Notify `iss-pass.json` | `live_iss_pass` | none | retired (outside knowledge); panel says unreachable |
| CelesTrak GP | satellite catalogue | none | honest, cached at least 6 hours |
| Launch Library 2 (2.2.0) | launches, countdown, vehicles | none, about 15 calls an hour | honest on 429, but five uncached callers burn the limit |
| SpaceX r-spacex v4 | SpaceX launches and rockets | none | down (code says 522); `rocket-detail` falls back to LL2 |
| Spaceflight News API | news | none | honest `ok: false` |
| Open-Meteo | observing forecast | none | honest `ok: false`; missing hours read as clear (above) |

No JPL Horizons call exists; planet positions come from the Standish approximate elements (valid 1800 to 2050), good to a few arcminutes, which is enough for observing. Horizons can serve as the test oracle.

Duplicates: APOD five ways (`apod` in both domains, `live_apod`, two `feed` actions that mint public DTUs), ISS position three ways (`iss-current-location`, `live_iss`, `iss-track`), passes three ways, NEOs twice (`near-earth-objects`, `live_neo`), upcoming launches five ways, two copies of the Standish planet elements (astronomy has 8 planets, `sky-map` 5), two sky views, two satellite stores (`useLensData` "Satellite" records and `satellite-track`), and the news and launches panels mounted in both lenses.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Backyard observer | Clear Outside, Astrospheric | Decide if tonight is worth setting up | After dinner, scope in the garage | Goes out on a clear night, stays in on a cloudy one | Hour-by-hour clouds in local time across the dark window, Moon up and down times; the sky matches it |
| Backyard observer | SkySafari | Find tonight's targets | Scope cooled, binoculars round the neck | Sees Saturn and M13 | What's up lists planets first, with direction and height in words ("south-west, a fist above the horizon") |
| Backyard observer | SkySafari observing log | Log what was seen | Just looked at M13 | A log they can show a club or award committee | Log entry with time, seeing, eyepiece, notes in two taps under a red screen |
| Program chaser | Astronomical League Messier program | Work through a list | 37 of 110 done | The certificate | Program progress with dates and conditions; printable log |
| Astrophotographer | Telescopius | Plan an imaging night | New camera, one target in mind | A captured image | Target's altitude curve through astronomical darkness, Moon separation, framing for their scope and camera |
| Satellite watcher | Heavens-Above | Show the kids the space station | Wants a time and a direction | They see it cross | Pass starts at the predicted minute from the predicted direction |
| Launch watcher | Next Spaceflight, Go4Liftoff | Not miss a launch | A launch is "this week" | Watches it live or from the viewing site | Reminder before the launch; date changes show on the watchlist |

Real devices: a phone in the dark at 390 px (gloves, cold, red screen, compass and tilt for AR); a laptop for planning; a GoTo mount only once a bridge exists.

Won't do: design real missions (GMAT, STK); stack or process astrophotos (Darkroom's job); drive a mount until a bridge confirms it is connected; give solar observing advice beyond "use a certified solar filter". Payments wait for the money work: no paid tiers or print sales.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Tonight · go or not | Observing forecast | Must | local night from real dusk to dawn, clouds by hour (low, mid, high), humidity, dew risk, Moon up/down and brightness | Open-Meteo; 7Timer ASTRO for seeing and transparency (to build) | `observing-forecast` (fix), `ephemeris-calendar` | dark window matches USNO twilight times for a fixed place and date within 2 minutes |
| Tonight · what's up | Target list | Must | planets, Moon, bright stars, Messier, best time tonight, direction and height in words, minimum altitude | one ephemeris module | `whats-up` (rebuild) | Jupiter listed when up; positions match a JPL Horizons fixture within 0.1° |
| Find · sky view | Local horizon view | Must | alt/az grid, compass points, horizon line, planets, Moon, stars to magnitude 6, Messier, time slider | Yale Bright Star Catalogue (about 9,100 stars), Messier 110 with J2000 positions | `sky-chart`, `constellations` | Polaris sits within a degree of the observer's latitude in altitude |
| Find · point phone | AR finder | Expected | compass and tilt, calibration prompt, field size | none | `ar-resolve` | a known alt/az returns that object |
| Find · telescope | GoTo | Expected | mount profile, slew, queue, honest state, Sun guard | none | `goto-*` | GoTo to the Sun is refused with the reason |
| Log · observation | Observing log | Must | target, local time, seeing (1–5), transparency, eyepiece from gear, magnification shown, notes, sketch or photo upload | none | `observation-log`, `session-*`, `equipment-*` | entry links its session and eyepiece; survives reload |
| Log · programs | Observing programs | Must | Messier list, own lists, progress, printable log | Messier 110 | `catalog-*`, `wishlist-*`, program lists (to build) | logging M13 ticks it on the Messier program |
| Plan · imaging | Night plan | Expected | altitude curve per target, Moon separation, field of view from scope and camera | none | to build (`target-night-curve`, `fov`) | 600 mm with an APS-C sensor gives the textbook field |
| Overhead · passes | Visible passes | Must | 10 days, any NORAD number, start/peak/end direction and time, brightness, visible only | CelesTrak GP elements | `iss-passes` rebuilt on SGP4 | ISS pass matches a Heavens-Above fixture within one minute |
| Overhead · now | Where it is now | Expected | ground track, footprint, sunlit or not | wheretheiss.at | `iss-track`, `iss-groundtrack` | position refreshes; a failure says so |
| Launches · follow | Launch watchlist | Must | upcoming by provider and pad, countdown, webcast, reminder, date-change note | Launch Library 2, cached | `launches-filtered`, `launch-countdown`, `launch-track`, `launch-watchlist` | a moved launch date shows on the watchlist |
| Together · star party | Co-observing room | Expected | invite code, shared target, each observer's own alt/az, shared log | none | `session-share`, `session-join`, `session-target-*`, `session-log-*` | New York and Sydney get different alt/az (already pinned by a test) |
| At the eyepiece | Night mode | Must | whole screen dim red, no white dialogs or toasts, brightness slider | none | frontend | no pixel outside the red channel in night mode |
| Learn | How orbits work | Later | orbit period, launch window, delta-v sum, each marked as an estimate | none | `orbitCalc`, `launchWindow`, `deltaVBudget` | 400 km gives about 92 minutes |

## 3. Identity (pitch: three directions, owner picks)

**A. The Dome (recommended).** An amateur observatory with a copper dome: whitewashed steel ribs, the slit, a teak floor, the azimuth ring painted round the base in stencilled numbers, a clipboard log on the pier. Everything is the observer's own local view: horizon, compass, altitude. No star-atlas art.
- **Signature: the dome turns.** A small dome dial in the room header rotates to the azimuth the server returns for the chosen target, and the slit opens to its altitude. It moves only on the server's computed position. If the server refuses (below the horizon, too near the Sun), the slit stays shut and the reason shows in words.
- **Palette family:** dome-white enamel, galvanised steel grey, oiled teak; **copper** is the only action colour. Night mode swaps every colour for dim red on black; that is a function every observing app has, not the identity.
- **Type:** Saira Stencil One for titles and the azimuth ring, B612 for controls and B612 Mono for coordinates, times and magnitudes. B612 was drawn for aircraft cockpit screens, so it stays readable dimmed and in red.
- **Check at pitch:** the nearest neighbour is graph's **The Star Chart**, because both show the sky. Keep it apart: no engraved figures, no RA/Dec grid by default, no indigo night ground, no gold. Copper must also be tested beside the Recipe Tin's paprika, the Bench's flame orange and the Stall's brass; keep it a pink-brown metal (start near `#B06A45`). Night red sits near the Darkroom's safelight, which is why it stays a mode the user turns on.

**B. The Red Lamp.** An observer's paper logbook read under a red torch: red on black throughout, pencil entries, a signature where an entry is pencilled in when the server records the observation. Risk: very close to the Darkroom (red light in the dark) and the Notebook (numbered entries), red action colours are already taken several times, and a red-only app is hard to plan in by day.

**C. The Range.** A launch range viewing stand: countdown clocks, range status lights, boards of passes and launches; a range light goes green when Launch Library confirms GO. Risk: it serves launch watchers and leaves the backyard observer out (fails stage 3's "fits every role"), and it sits next to the Departure Board and the Situation Room.

## 4. First ten minutes and defaults

First open asks one thing: "Where do you observe from?" with **Use my location**, **Type a town** (Open-Meteo geocoding, to build) and a map pin. Nothing is computed for a place the user did not give. Then Tonight opens: a go or no-go line for tonight with the dark window in local time, the Moon, the top five things up (planets first), the next visible space station pass, and the next launch.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Start a session | "<date> · <place>" | conditions prefilled from the forecast | Log | seeing field |
| Log an observation | target name | linked to tonight's session | Log | notes |
| Add gear | as typed | telescope, eyepiece, camera, filter, mount | Gear | focal length |
| Follow a launch | launch name | watchlist row with reminder on | Launches | the launch |
| Watch a satellite | name from NORAD number | pass list | Overhead | next pass |
| Start a program | "Messier" or own name | list of targets | Log, Programs | first unseen target |

Empty states: Log says "Nothing logged yet. Start tonight's session and log the first thing you see." Programs says "Pick the Messier list or make your own." Overhead says "The space station is already here. Add any satellite by its NORAD number." Launches says "Follow a launch and I'll remind you before liftoff."

Selection rules: choosing a target turns the dome and opens its card; the time slider never moves on its own. In night mode, toasts and the site music bar stay hidden.

## 5. Data, in and out, edges

Save: per-user maps in `STATE.astronomyLens` (targets, observations, sessions, gear, wishlist, events, GoTo); logs are small. Old records with null RA/Dec get positions filled from the Messier table on load.

| In / out path | Round-trip test |
|---|---|
| Observing list in (Stellarium observing list JSON, SkySafari `.skylist`) | 20 targets arrive with positions |
| Observation log out as CSV and printable PDF | re-imported CSV gives the same entries; PDF meets the Messier program's log fields |
| Passes and launches out as `.ics` | events open in a phone calendar at the right local minute |
| Co-observing invite code | a second account joins and sees its own alt/az |

| Job | Edge case | Test or reason |
|---|---|---|
| Tonight | far north in June: no astronomical darkness | says "no full dark tonight", shows twilight hours |
| Tonight | forecast missing an hour | shown as missing, never as clear |
| Find | target never rises at this latitude | says so, not "below horizon now" |
| Find | target within 15° of the Sun | refused for GoTo; warning on every view |
| Passes | elements older than 7 days or CelesTrak down | cached elements with their age; refused when too old |
| Launches | LL2 rate limit | cached list with "as of" time, never an empty list |
| Log | clocks change overnight | entries keep true UTC; shown in local time |
| Rooms | a stranger guesses a room id | refused without the invite code |

## Build plan

0. **Sun guard first (from the Dec 17 walk).** The telescope mount accepts a GoTo target less than 1 degree from the Sun with no warning. Refuse any target within 15 degrees of the Sun unless the user confirms a solar filter, and test it.
1. Owner picks the identity, the fate of the Mission Control journal (drop or Concordia) and which merge plan wins.
2. One ephemeris module (merge the two planet tables), the Bright Star Catalogue, Messier 110 with positions, planets in `sky-chart` and `whats-up`.
3. Honesty and safety fixes: Sun guard, GoTo state, Moon brightness, forecast night window and missing values, silent defaults, `reentryAnalysis`, dead SpaceX calls.
4. Passes on SGP4 from CelesTrak (needs an SGP4 library such as satellite.js; the owner approves the dependency), and one cached Launch Library source.
5. Rooms: Tonight, Sky, Log, Overhead, Launches, with How orbits work as a shelf; night mode across all of them.
6. Builder walk outdoors at night on a phone, then role walks as a backyard observer logging Messier objects and a parent catching a space station pass.

## Reuse

Astronomy's Meeus transforms, `moonState`, `riseSetTimes`, the Standish elements, the target, log, session and gear stores, co-observing rooms, `SkyChartWorkbench` panels and `AstroCoObservePanel`; space's CelesTrak fetch with its cache, `launch-countdown`'s past-launch roll-forward, `LaunchWatchlist`, `IssLiveTracker`, `Orbit3DGlobe`, and the `orbitalPeriodMinutes` helper.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
