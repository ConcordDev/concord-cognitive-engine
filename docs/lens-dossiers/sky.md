# Sky dossier

**Readiness tier: Not ready.** Sky can't yet answer its own first question, "is tonight worth going out, and what's up?". The sky chart puts stars in the right places, but it draws no planets and no deep-sky objects. Station passes for your location are dead because the source was retired. The night and Moon numbers mislead: it says the "best dark-hours window" is 5 PM, uses a fixed UTC night for everyone, says the Moon is 40% lit when it is 53%, and calls darkness "good" with the Moon up. The telescope mount queue also accepted a slew to within one degree of the Sun with no warning.
**To reach Developing:** planets and the full Messier list on the chart and in What's Up; working space-station and satellite passes from the saved location; a night window and Moon worked out from the real Sun and Moon in the user's own time zone; a Sun guard on GoTo and AR; one observer location shared by every part of Sky. Then a second walk.

Walked 2026-12-17, about 13:31 to 14:05 UTC, on concord-os.org as the Conclaude account. Checked at desktop width (1440 px) and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). The browser's time zone was UTC, which made zone mistakes easy to see. Star, Sun and Moon positions were checked against the PyEphem library for the same place and time. Plan tested against: `docs/lens-specs/astronomy-product-sheet.md` ("Sky — product sheet") and `docs/SUPER_APPS_MERGE_MAP.md` on PR 3288. The site chrome that covers buttons (footer, install banner, music bar) is fixed in unmerged PR 3286. It shows in this walk but isn't counted below.

People walked:
1. **Rosa, a backyard observer in Poughkeepsie, NY, planning tonight**: set her location, see what's up and when it's dark, pick targets (Orion Nebula), check the Moon and clouds, log the session, see whether the space station passes over, queue a target on her GoTo mount.
2. **Kai, a drone flyer checking whether conditions suit a dusk flight**: when civil dusk is, cloud and visibility, the Moon, anything overhead. Wind, gusts, cloud base and airspace belong to the separate Aviation app in the merge map, so they are noted but not counted against Sky.
3. **Jordan, a student learning the night sky**: find the bright stars and constellations up tonight, learn their names and stories, see the planets.
4. **Folded Space app**: walked as Rosa and Jordan looking for the station, launches, satellites and the planets, and checked against the three merge tests.

All test entries are made up and labelled TEST (list in section 9). Nothing was published, shared, saved as a DTU or reminded. "Use my location" was never pressed.

Passes worth keeping:
- Star, Sun and Moon positions on the chart match PyEphem to within a degree (Sun 10.2° up, Moon 35° down and 53% lit, Arcturus, Vega, Capella, Altair all right). Sidereal time is right.
- Honest empty state before a location is set ("Set your observer location above to compute the live sky"). Set location and Clear location work and the location carries across Astronomy tabs.
- Targets and sessions can now be edited and deleted (FIX-astronomy-001, -008 look fixed). Clear location exists (FIX-astronomy-009 looks fixed).
- The orbit calculator (1 AU gives 365.3 days and 29.8 km/s) and Space's 3D Orbit (420 km at 51.6° gives 92.8 min and 7.66 km/s) are correct.
- Space's ISS Tracker works: live map, a 23-point ground track, 7.65 km/s at 435.9 km, and an honest note that the live feed doesn't report inclination (FIX-space-001 looks fixed). The space-station catalogue reads real CelesTrak data (17 objects with NORAD ids and epochs). The launch countdown is live.
- The GoTo panel honestly says NO-MOUNT when no mount is saved.

## 1. Identity

Sky is for anyone who looks up: know whether tonight is worth going out, find what is up and where, log what you saw, and never miss the space station or a launch overhead. It is the Astronomy lens with the watching half of Space folded in. Space's pretend mission-control tabs leave.

Recommended identity (from the plan, pitch A, "The Dome"): an observatory dome. Dome-white enamel, galvanised grey, oiled teak, and copper as the only action colour. Night mode is dim red on black, so it doesn't spoil dark-adapted eyes. Type: Saira Stencil One for titles, B612 for text, B612 Mono for numbers. Signature moment: the dome dial turns to a target's azimuth and the slit opens to its altitude. Keep it apart from the graph's "Star Chart" look: no indigo, no gold. The owner still picks the identity (plan build step 4).

## 2. What "full product" means (build stages)

From the plan's rooms and jobs, in the order a user meets them:

1. **First run:** ask for a location once (typed place, coordinates, or "Use my location"). Every part of Sky uses that one location after that. Open on Tonight.
2. **Tonight:** when it gets dark (the real twilight times in the user's zone), Moon phase, rise and set, hourly cloud, visibility and dew risk, and a plain "worth going out?" verdict with the reason. The best targets for tonight, with altitude curves across the night.
3. **Sky:** a chart of the real sky at any time, with planets, the Moon, about 9,000 stars (Bright Star Catalogue), all 110 Messier objects and 88 constellation figures. Tap anything for rise, transit, set and "add to tonight". A 3D dome, AR mode and a GoTo mount that refuses to point near the Sun.
4. **Log:** targets with coordinates and "up tonight" status, sessions with place and start and end times, observations linked to a session and gear, and a plan that pre-fills meteor showers and other sky events.
5. **Overhead:** the space station and any satellite from the CelesTrak catalogue, with visible passes from the saved location (start, peak and end direction, brightness), a live map and ground track.
6. **Launches:** one cached upcoming-launch list in the user's time zone, with a countdown, rocket details and a "visible from me" note.
7. **How orbits work:** the orbit, delta-v and launch-window calculators and the 3D orbit globe, as a learning shelf.
8. **Won't do (said in the app):** run real spacecraft or missions; control a mount without the user's own setup; give wind, cloud base or airspace for flying (that's the Aviation app).

## 3. Walk findings

### Top 3 blockers

1. **The sky has no planets or deep-sky objects.** At 9 PM in Poughkeepsie on Dec 17, Saturn was 38.7° up, and neither the chart nor What's Up shows it. M42, M31 and M45 were up and aren't drawn. The catalogue is 32 stars, 3 constellation figures and 16 of 110 Messier objects. "Constellation lines" is ticked but no lines are drawn, even though the Constellations tab says Ursa Major has 7 of 7 segments up. The planet maths already exists on the server (`PLANET_ELEMENTS`, `planetEquatorial`, `server/domains/astronomy.js:155-240`, used only by `resolveBodyEquatorial` for rise and set), and Space's "Sky Map · Planetarium" draws planets (`components/space/SkyMap.tsx`), but the Sky chart (`SkyChartWorkbench.tsx`) never asks for them. Rosa and Jordan can't find tonight's most obvious targets.
2. **Space-station passes are dead, and every part of Sky asks for the location again.** Astronomy's "ISS pass times" says "Open Notify unreachable (open_notify_unreachable)". It calls a retired `http://api.open-notify.org/iss-pass.json` (`server/domains/civic-data-apis.js:194-222`), offers a 6-city picker that starts on New York (`IssPassPanel.tsx:38`), and ignores the saved location. Space's Visible Passes and Sky Map only offer "Use my location" and don't read the location Rosa already saved. The Satellite Catalog's default group ("Active satellites") fails with "celestrak unreachable: SSRF_BODY_TOO_LARGE: response body exceeds the 5242880-byte cap". Rosa never learns when the station flies over.
3. **The night and Moon numbers mislead, and the mount has no Sun guard.** Conditions says "Best dark-hours window: 05:00 PM" when astronomical dusk was 6:07 PM, because night is a fixed "21:00–04:00 UTC" for everyone (`astronomy.js:1477-1481`; the comment says 22:00). It calls the cloud score "seeing", which it isn't. The Session Planner says the Moon is 40% lit while the chart says 53% (`planObservation` uses `abs(cos(phase))`, `astronomy.js:358`), and says "Darkness: good" with the Moon up until about 1 AM. The GoTo queue accepted "TEST Sun guard check" at RA 266°, Dec -23.4°, under one degree from the Sun, with no warning, and AR Mode gives no daylight warning. Pointing a telescope at the Sun can blind someone, so this is a safety fix.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Astronomy header | Sits under the "Lab workspace navigation" host tabs (Lab, Physics … Telecom). Sky isn't a lab tool. | Sky shows no Lab host tabs; header is Sky's own. |
| 2 | Astronomy header | Subtitle says "Celestial catalog, observation logging, and mission-planning calculators". | Subtitle states Sky's job in plain words ("What's up tonight, and whether it's worth going out"). |
| 3 | Astronomy header | "Data tier: Real" shows twice (badge and a full-width note). The status pill says Offline or CONNECTING while the user shows Online. | One data badge; the live-status pill reflects the real connection or is removed. |
| 4 | Sky chart | Planets aren't drawn (Saturn 38.7° up at 9 PM, missing). | At a fixed time and place, each planet above the horizon is drawn and labelled within 1° of a reference ephemeris. |
| 5 | Sky chart | Messier objects that are up (M42, M31, M45) aren't drawn. | All 110 Messier objects drawn when up, with a toggle; tap shows name, type, magnitude. |
| 6 | Sky chart | "Constellation lines" ticked but no lines drawn. | Ticking it draws the figures for every constellation with segments above the horizon. |
| 7 | Sky chart | Only 32 stars. | Stars to magnitude 6 (Bright Star Catalogue) drawn, sized by brightness. |
| 8 | Sky chart | The Moon dot has no label; Altair's label is cut off at the edge; the chart's orientation (which way is up, mirrored or not) isn't stated. | Moon and Sun labelled; no label is clipped at 1440 or 390 px; a line says "Looking up, north at top". |
| 9 | Sky chart, Time | The Time field has no time-zone label and resets when you leave the tab. | Field shows the zone ("Eastern time"); the chosen time is kept across rooms until reset. |
| 10 | Sky chart, Time | Typing digits into the Time field switched tabs (a "2" opened Observing Log) and the chart redrew for the year 0002 while typing. | Typing in any field never triggers lens hotkeys; the chart redraws only on a complete date and time. |
| 11 | What's Up | Only "now", no time control; lists stars in daylight beside a DAYLIGHT badge. | What's Up follows the chosen time; in daylight it says "Daytime: these will be up after dark at 6:07 PM". |
| 12 | What's Up | Direction in degrees only (az 287°). | Each row says the compass direction and height in plain words ("west, a third of the way up"), degrees after. |
| 13 | What's Up | No planets or Messier objects. | Planets and Messier objects that are up appear, ranked by how easy they are to see. |
| 14 | Conditions | "Best dark-hours window: 05:00 PM" when it isn't dark until 6:07 PM. | Best window is chosen only from hours when the Sun is below -18° at the observer. |
| 15 | Conditions | Night is "21:00–04:00 UTC" for everyone. | Night hours come from the real twilight times at the observer, shown in the observer's zone. |
| 16 | Conditions | "Higher score = better seeing", but the score is cloud cover, visibility and humidity. | Label says "clear-sky score"; seeing is shown only if a seeing source is added. |
| 17 | Conditions | Forecast rows show the date and no hour; no Moon or dew information; no wind (Kai). | Each row shows the local hour; the night summary shows Moon up/down and a dew risk; for wind it points to the Aviation app. |
| 18 | Ephemeris | Times show in the browser's zone, not the observing site's, rounded to 10 minutes. | Times in the observer's zone, labelled, to the minute. |
| 19 | Ephemeris | The Dec 17 Moon row pairs tonight's rise with that morning's set. | Rise and set shown as the next event after the chosen time, each with its date. |
| 20 | Ephemeris | "Full Moon" shown for 4 days in a row. | Phase names follow the standard 8 phases; "Full" only within a day of full. |
| 21 | Observing Log, Targets | "+ Add" on a catalogue item shows no "added" state. Saved targets have no RA/Dec, no rise or set, no "up tonight". | Added items show "Added"; each target shows coordinates, tonight's best time and altitude. |
| 22 | Observing Log, Targets | Edit fields lose their labels once filled (name, constellation, magnitude). | Every edit field keeps a visible label. |
| 23 | Observing Log, Observations | An observation shows its date only; no time, eyepiece or gear; can't be linked to a session. | Observation has date and time, gear and eyepiece, and a session picker; the session shows its count. |
| 24 | Observing Log, Sessions | Session location is free text and doesn't reuse the saved location; no start and end times; shows "0 observations" with no way to add one. Delete is large red text beside Edit. | Session starts from the saved location; has start and end; lists its observations; Delete asks to confirm and is styled as a secondary danger action. |
| 25 | Observing Log, Plan | Only a manual wishlist and manual events; the Geminids and Ursids aren't pre-filled; no "plan tonight". | Plan pre-fills this month's meteor showers, eclipses and conjunctions; "Plan tonight" builds a list from saved targets. |
| 26 | Observing Log, Gear | Add form only; gear isn't used anywhere. | Gear is chosen on observations and sessions; field of view is worked out from telescope and eyepiece. |
| 27 | Observing Log | "Keep this observation – Save observation as DTU" panel. "DTU" means nothing to an observer. | No DTU wording in Sky; any keep action is "Save" or "Export". |
| 28 | GoTo Mount | No Sun guard: a slew under one degree from the Sun was queued with "10° alt" and no warning. "Mount profile · connected" shows whenever a profile exists (`SkyChartWorkbench.tsx:787`). | Any target within 15° of the Sun is refused with a plain warning while the Sun is up; "connected" shows only after a real connection. |
| 29 | GoTo Mount | Slews take raw RA/Dec degrees; no picker from targets or the catalogue; queue items can't be deleted. | Pick a target by name; queue items can be removed. |
| 30 | AR Mode | Lists stars 22.6° off-centre while saying the field of view is 25°; no daylight warning. | Only objects inside half the field of view are listed; in daylight it warns before showing anything near the Sun. |
| 31 | Constellations | 3 figures (Orion, Ursa Major, Gemini) and 16 Messier objects; no stories or teaching content (Jordan). | 88 figures with a short "how to find it" and story each; 110 Messier objects. |
| 32 | Calculators, Session Planner | You retype targets by hand; Moon 40% against the chart's 53%; "Darkness: good" with the Moon up. | Planner reads saved targets; Moon illumination matches the chart to 1%; darkness accounts for Moon altitude. |
| 33 | Live Data, Launches | "Upcoming" includes past launches ("HASTE In Flight Dec 16", "USSF-491 Success LIVE"); times have no zone; no "visible from me". | Upcoming shows only future launches, in the user's zone, with a visibility note for launches near the observer. |
| 34 | Live Data, NASA | "NASA · Live" says NASA unreachable while "NASA Explorer" below shows "Loading APOD…": two panels for one feed. | One picture-of-the-day panel with one honest state. |
| 35 | Live Data, NEO list | Works (23 close approaches) but offers "Save as DTU". | Plain "Save" or none. |
| 36 | Space, Satellite Catalog | Default group "Active satellites" fails at the 5 MB response cap. "Space stations" works. No "passes over me" on a row. | Default group loads; large groups are paged or cached server-side; each row offers its next visible pass. |
| 37 | Space, Visible Passes and Sky Map | Need "Use my location"; no typed location; ignore the saved one. | Both read Sky's saved location; "Use my location" stays optional. |
| 38 | Space, Observatory | Blank for about 3 seconds with no loader; "Live Observatory" heading shown twice. | A loader shows within 100 ms; one heading. |
| 39 | Space, tabs | Switching tabs shows the previous tab's content for about 2 seconds (Telemetry kept showing the catalogue; Planning kept showing Telemetry). | The new tab's content or a loader shows at once. |
| 40 | Space, Dashboard, Missions, Telemetry, Crew, Debris, Launch Ops, Satellites | Pretend mission control: all zeros, ASCII-art "Orbital Status", hand-typed telemetry ("Use New Telemetry to add one, you name it"), FAB "Plan a mission". | These tabs leave Sky (dropped or moved to Concordia, per the plan). |
| 41 | Space, Planning, Reentry Analysis | Says "Real orbital-mechanics math, not an LLM guess", but peak temperature is `1000 + 200 × velocity` °C and peak g is `1.5 × angle` (`server/domains/space.js:56`). | Dropped, or rebuilt on a published model with its source named. |
| 42 | Space, 3D Orbit | Globe is a plain blue sphere with no continents. | Earth texture with day and night; the orbit drawn at the right inclination. |
| 43 | Phone (500 px) | Astronomy tabs scroll sideways with Live Data and Assistant off the edge. The chart sits under the site footer: the lens panel ends just below the chart's top and keyboard scrolling doesn't reach the rest. FAB is an unlabelled "+". | At 390 px the five rooms fit or show a clear "more"; the whole chart and its readouts can be reached; the FAB has a label. (The footer overlap is part of PR 3286; re-check after it merges.) |
| 44 | Console | Errors in the console on Live Data and Space Observatory. | No console errors on any room. |
| 45 | Plans disagree | `lib/lenses/lens-status.ts:907` merges astronomy into space; `lib/lenses/lens-merge-map.ts` group 15 puts both in a 22-lens Lab; the merge map says Sky is astronomy with space folded in. | One merge record: astronomy is the home, space folds in; the other two files updated. |

Not checked in this walk: astronomy's Assistant tab, the Export menu (FIX-astronomy-003, -004), Light-Travel-Time, the 3D sky toggle, Space's My Satellites, Vehicles, Launch Explorer, NASA Imagery, News, Track and Wiki, Escape on Share (FIX-space-002), and target delete confirm (FIX-astronomy-002).

### Merge check: Space folded into Sky

**Same user intent: partly passes.** Watching the station, satellites, launches, the planets and the picture of the day is the same job as Sky's: "what's up there and can I see it". Space's mission-control half (Dashboard, Missions, Satellites you own, Launch Ops, Telemetry, Crew, Debris) is a different job, a pretend operations journal, and fails this test.

**Shared workflow: fails today, can pass.** Today the two apps do the same things twice: two station panels, two launch lists, two NASA panels, two location systems, and two sky charts (one with planets, one without). With one saved location and one Overhead room, they become one workflow.

**Preserved depth: passes only if these move.**

| Useful in Space today | Where it lives in Sky |
|---|---|
| Sky Map · Planetarium (planets above the horizon) | Merged into the Sky chart (planets layer); the separate map drops |
| ISS Tracker (live map, ground track, speed, altitude) | Overhead |
| Visible Passes | Overhead, from the saved location (rebuilt on SGP4) |
| Satellite Catalog (CelesTrak groups) | Overhead, with "next pass" per row |
| My Satellites | Replaced by "track any NORAD object" in Overhead, per the plan |
| Countdown, Launch Explorer, Vehicles, rocket detail | Launches |
| News (Spaceflight News) | Launches, as a side list |
| NASA Imagery and APOD | Tonight, one picture-of-the-day card |
| 3D Orbit, Orbit Calculator, Delta-V Budget, Launch Window | How orbits work |
| Reentry Analysis | Dropped or rebuilt (invented formulas) |
| Dashboard, Missions, Satellites, Launch Ops, Telemetry, Crew, Debris, Planning journal | Leave Sky: dropped or moved to Concordia |
| Wiki tab, ".dtu" export | Dropped |

Flags: the merge loses depth if Space's Sky Map is dropped before the Sky chart draws planets, or if the station panels are cut before SGP4 passes work.

## 4. Visual direction

**One line:** an observatory dome at night: enamel and copper by day, dim red on black for the eyepiece, stencil titles, and a dome dial that turns to whatever you pick.

- **Layout.** Five rooms in the top bar: Tonight, Sky, Log, Overhead, Launches, with "How orbits work" as a shelf link. Tonight is the default: a verdict card ("Good night to go out after 6:10 PM"), the night timeline (sunset, twilights, Moon up, cloud per hour), and the top 8 targets with altitude curves. Sky: chart fills the main area (square, max 900 px), a right panel (360 px) for the selected object with rise, transit, set and "Add to tonight". Location and time sit in one bar at the top of every room. Max content width 1440 px.
- **Type.** Titles Saira Stencil One (page 32/38, room 22/28). Body B612 15/22 (phone 16/24). Numbers, coordinates and times B612 Mono 13/18 with tabular figures. Object labels on the chart 11/14 B612.
- **Colour (dark is the default for Sky).** Background `#0D1117`, surface `#161B22`, raised `#1F2630`, lines `#2D3540`, text `#E8E4DA`, secondary `#9AA3AE`. Copper `#B06A45` is the only action colour (focus ring `#D08A63`). Sky chart: horizon disc `#0A0F1A`, stars `#F3EEDF` sized by magnitude, planets `#E3B26A` with labels, Moon `#D9D4C5`, Messier `#7FB3A6` open circles, constellation lines `#3B4656` at 1 px. Daytime chart tints the disc `#1C2A3A`. Light theme: enamel `#ECE8DF`, galvanised grey `#8A9096`, teak `#6B4A2F` for headings, copper actions. No indigo, no gold.
- **Night mode.** One switch in the top bar. Everything red on black: background `#000000`, text `#8E1B12`, lines `#3A0A06`, actions `#B3261E`; brightness capped; no white or blue anywhere, including the chart. Remembered per device.
- **Motion.** Selecting an object turns the dome dial to its azimuth and opens the slit to its altitude in 400 ms (ease-out). Chart time scrub redraws at 30 fps. Reduced motion: dial jumps, no scrub animation.
- **Phone width (390 px).** Rooms become a bottom segmented bar of 5 icons with labels above the site nav. Tonight is a single column. The chart is full width and square, with the selected object as a bottom sheet. Location and time collapse into one tappable line. The FAB ("Log observation") sits 16 px above the bottom bar.
- **Data viz.** Altitude curves: x is the night in the user's zone (sunset to sunrise), y is altitude 0-90°, twilight bands shaded, Moon altitude as a dashed line, each target a labelled line. Cloud as a row of hourly cells under the curves. Passes as a small sky disc showing the path from start to end with direction labels.
- **Visual-help repos.** I didn't open them for this pass; going by what each is for: cloudai-x/threejs-skills and Moh4696/open-3d-skills fit Sky's 3D dome (`SkyDome3D.tsx`) and the Earth globe for orbits (`Orbit3DGlobe.tsx`). MengTo/Skills and struqapp/struq-design fit the room layout, type scale and panels. sickn33/agentic-awesome-skills may help with the build workflow.

## 5. Code map

Repository: ConcordDev/concord-cognitive-engine (read on main, Dec 17).

Front end (`concord-frontend/`):
- `app/lenses/astronomy/page.tsx` (162 lines): five groups, Sky Chart, Observing Log, Calculators, Live Data, Assistant, with hotkeys 1-5 via `useLensCommand` (lines 58-84); `useRealtimeLens('astronomy')` feeds the status pill.
- `components/astronomy/`: `SkyChartWorkbench.tsx` (1029: location bar, chart, What's Up, Constellations, AR, GoTo with "· connected" at 787, Ephemeris, Conditions with the UTC night label at 977-989), `SkyDome3D.tsx` (181), `AstroTargetsPanel.tsx` (294), `AstroSessionsPanel.tsx` (234), `AstroPlanPanel.tsx` (158), `AstroGearPanel.tsx` (107), `AstroCoObservePanel.tsx` (247), `AstroCalculators.tsx` (322), `AstronomyActionPanel.tsx` (244), `AstronomyKeepMenu.tsx` (136, the DTU keep panel), `AstronomySkySection.tsx` (93), `IssPassPanel.tsx` (140, Open Notify, city list at 38), `NasaLivePanel.tsx` (275) and `NasaExplorer.tsx` (459) (the two NASA panels), `astronomyReport.ts`.
- `app/lenses/space/page.tsx` (124) and `components/space/`: `SpaceObservatory.tsx` (96) and `ObservatoryPanel.tsx` (17) host the sub-tabs; `IssLiveTracker.tsx` (149), `SatelliteCatalog.tsx` (241, default group 'active' at 88), `VisiblePassPredictor.tsx` (162), `OwnedSatellites.tsx` (280), `Orbit3DGlobe.tsx` (183), `LaunchCountdown.tsx` (239), `RocketDetail.tsx` (199), `SkyMap.tsx` (195, the planets planetarium), `LaunchExplorer.tsx` (181), `ApodFeed.tsx` (169), `UpcomingLaunches.tsx` (152), `UpcomingLaunchesPanel.tsx` (186), `LaunchWatchlist.tsx` (98), `SpaceflightNewsPanel.tsx` (173), `NewsLaunchesPanel.tsx`, `LaunchTrackPanel.tsx`, `MissionPlanningPanel.tsx` (302), `SpaceDashboardPanel.tsx` (155), `SpaceArtifactPanel.tsx` (542, the mission-control records), `SpaceWikiPanel.tsx`, `space-nav.ts`, `space-ops.tsx`.
- Shared: `hooks/useLensCommand.ts` (hotkey gate at 125-150; the Time field bug, issue 10, is a `datetime-local` keystroke that gets past it), `components/common/WorkspaceTabs.tsx` (the "Lab workspace navigation" strip; test `WorkspaceTabs.lab-strip.test.tsx`), `lib/lenses/manifest.ts` (astronomy at 2545, space at 4279), `lib/lenses/lens-status.ts:907`, `lib/lenses/lens-merge-map.ts` group 15.

Server (`server/domains/`):
- `astronomy.js` (1672): `BRIGHT_STARS` 27 (32 stars), `CONSTELLATION_LINES` 62, `MOON_PHASE_NAMES` 138, `PLANET_ELEMENTS` 155 with `planetHelio` 179 and `planetEquatorial` 208, `resolveBodyEquatorial` 228, `planObservation` Moon bug at 358, `MESSIER_CATALOG` 558 (16 entries), `whats-up` near 1312, Open-Meteo forecast 1444-1492 (hourly cloud, visibility, humidity, temperature; `timezone: "UTC"`; night filter at 1477).
- `astronomy-live.js` (127): `live_apod` (NASA), ISS position from wheretheiss.at.
- `civic-data-apis.js` (227): `iss-pass` via Open Notify at 194-222 (retired).
- `space.js` (1146): reentry formula at 56, SpaceX API 18 and 60-87 (down), Launch Library 2 at 19, wheretheiss.at at 20 and 509-660 (iss-track, groundtrack, passes), CelesTrak at 28 and 453-500, APOD with cache at 1093-1128.
- `mission-runtime.js`, `workspace-rooms.js`: mission-control runtime and rooms.

Tests:
- Server: `server/tests/astronomy-co-observing-behavior.test.js`, `astronomy-domain-parity.test.js`, `astronomy-keep.test.js`, `astronomy-lens-macros.test.js`, `astronomy-session-update.test.js`, `astronomy-skywatch-domain-parity.test.js`, `space-build.test.js`, `space-domain-parity.test.js`, `space-export-provider.test.js`, `space-geology-domain-parity.test.js`.
- Front end: `concord-frontend/tests/astronomy-keep-menu.test.tsx`, `astronomy-loading-placeholders.test.tsx`, `components/space/SpaceArtifactPanel.test.tsx`.
- No test checks chart positions against an ephemeris, the night window, the Moon illumination, or the Sun guard.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

Open:
- FIX-astronomy-007 (Live Data blank while loading): Live Data showed content this time; Space's Observatory was blank for about 3 s with no loader (issue 38). Closed by step 13.

Fixed, pending verify, as seen in this walk:
- FIX-astronomy-001 (targets can't be edited): **verified** (name, constellation, magnitude edit).
- FIX-astronomy-008 (sessions can't be edited or deleted): **verified** (Edit and Delete exist).
- FIX-astronomy-009 (no way to clear location): **verified**.
- FIX-space-001 (ISS speed mislabelled, no inclination): **verified** (7.65 km/s, honest inclination note).
- FIX-astronomy-002 (target delete has no confirm): Delete exists; confirm not tested.
- FIX-astronomy-003, -004, -005, -006 and FIX-space-002, -003: not re-tested. -006 and space-003 (390 px) go with step 14.

New from this walk: issues 1-45 above. Suggested ticket ids FIX-sky-101 to FIX-sky-145, in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Honest words.** Remove the Lab host tabs from Sky; plain subtitle; one data badge; status pill honest or gone; "clear-sky score" not "seeing"; "connected" only after a real connection; no DTU wording in Sky; Reentry Analysis hidden. Tests: header text; no "DTU" in Sky; "connected" absent with no mount.
2. **Sun guard.** GoTo refuses any target within 15° of the Sun while the Sun is above -6°, with a plain warning; AR warns in daylight before listing objects near the Sun. Tests: the walk's RA 266°, Dec -23.4° on Dec 17 at 13:45 UTC is refused; a target 40° away is accepted; at night the guard is off.
3. **Moon numbers.** `planObservation` uses `moonState().illumination` and Moon altitude across the night; phase names use the standard 8 with "Full" only within a day. Tests: Dec 17 2026 gives 53% ±1 and matches the chart; "Darkness" is "poor" while the Moon is up and over 50%.
4. **Night window and time zones.** Forecast requested in the observer's zone; night hours from real twilight (Sun below -18°); best window chosen only inside it; rows show the local hour; Ephemeris in the observer's zone, to the minute, next rise and next set each with its date. Tests: Poughkeepsie Dec 17 best window is after 6:07 PM local; a Sydney observer gets Sydney night; the Dec 17 Moon row pairs the right rise and set.
5. **Time field.** Zone label; time kept across rooms; typing in it never fires lens hotkeys; chart redraws only on a complete value. Tests: typing "2026-12-18T02:00" keeps the tab and sets the chart to that time; switching rooms and back keeps it.
6. **One location.** One saved observer location (typed place, coordinates, or "Use my location") read by the chart, sessions, Conditions, station passes, Visible Passes and Sky Map; the 6-city picker goes. Tests: setting it once fills every panel; clearing it shows the honest empty state everywhere.
7. **Ephemeris module.** One module with planets (existing `PLANET_ELEMENTS`), the Moon, the Bright Star Catalogue to magnitude 6, all 110 Messier objects with coordinates, and 88 constellation figures; the chart and What's Up draw planets, Messier objects and lines; compass words in What's Up; labels never clipped. Tests: Saturn at Poughkeepsie Dec 17 21:00 EST within 1° of a reference; 110 Messier entries with RA/Dec; Ursa Major lines drawn when up; no Messier entry saves ra/dec as null on import.
8. **Satellite passes.** SGP4 via satellite.js (the owner approves the new dependency) on CelesTrak elements cached server-side for 6 hours; station and any NORAD object; visible passes with start, peak and end direction and brightness; Open Notify removed; Satellite Catalog default group pages or caches under the 5 MB cap. Tests: a stored element set gives known pass times within a minute; "Active satellites" loads; no call to open-notify.org.
9. **One launch source.** One cached Launch Library 2 client used everywhere; upcoming means future only; times in the user's zone; a "visible from me" note within 1,000 km of the pad; SpaceX API calls removed. Tests: past launches excluded; one network call serves all launch panels within the cache window.
10. **Log depth.** Targets show coordinates, tonight's best time and altitude; "Added" state; labelled edit fields; observations with time, gear, eyepiece and a session; sessions from the saved location with start and end and their observations; Delete confirms. Tests: an observation linked to a session shows in its count; deleting asks first.
11. **Tonight and Plan.** The Tonight room: verdict with its reason, night timeline, top targets with altitude curves; Plan pre-fills meteor showers and other events for the month; the Session Planner reads saved targets. Tests: Dec 13-14 shows the Geminids; the verdict is "not great" when cloud is above 70% all night.
12. **Rooms and the Space fold.** Rooms Tonight, Sky, Log, Overhead, Launches and the How orbits work shelf; Space's tracker, catalogue, passes, countdown, explorer, vehicles, news, APOD, 3D orbit and calculators move in; one NASA panel; Space's Sky Map, Wiki, ".dtu" export and the mission-control tabs leave (dropped or handed to Concordia); `/lenses/space` redirects to Overhead; `lens-status.ts` and `lens-merge-map.ts` updated to match. Tests: every listed capability reachable from Sky; `/lenses/space` lands on Overhead; no route renders the mission-control tabs in Sky.
13. **Loading and errors.** A loader within 100 ms on every room and sub-tab; no stale previous-tab content; no console errors. Tests: loading placeholders test extended to Overhead and Launches.
14. **Phone layout.** Bottom room bar at 390 px; full-width chart with a bottom sheet; labelled FAB; nothing under the site nav or footer. Tests: layout checks at 390, 1280, 1440 and 1920 px.
15. **Night mode and identity.** The red night mode and the chosen identity (Dome by default): colours, fonts, dome dial. Tests: night mode has no pixel with blue above red in a snapshot; visual snapshots at 390 and 1440 px, dark, light and night.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2-4 roles, each with 3-6 jobs that end outside the app, approved by the owner (plan has observer and skywatcher jobs; owner approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (station passes, planets, tonight's plan can't be done)
- [ ] Real-device checks done by the owner, or named and scheduled (phone at 390 px under a real night sky, night mode)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (planets, catalogues, passes, night window, Sun guard missing)
- [ ] No feature graded only as "exists" (Constellation lines, ISS pass times, best dark window exist but are wrong or empty)
- [ ] What the app won't do is said in the app, with the reason (mission control and flying conditions not said)

**First run**
- [ ] A new account opens on a starter or a guided empty state (honest "set your location" empty state; no Tonight room)
- [ ] Stock content ships for every shelf a new user can open (catalogues thin: 32 stars, 3 figures, 16 Messier)
- [ ] Every "new" action has a sensible name, type and place (sessions ignore the saved location; observations can't join a session)
- [ ] Every empty state says why it's empty and what to do next (Telemetry's "you name it" empty state is for a job Sky drops)

**In and out**
- [ ] Every import the jobs need works (catalogue import saves ra/dec as null, per the plan)
- [ ] Every way out round-trips (Export menu not tested)
- [ ] Saved work from the old version still loads (targets, sessions and Space records need a migration plan in step 12)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (saves worked in this walk)
- [ ] Edge list per job has tests (no ephemeris, time-zone or Sun-guard tests)
- [ ] Two accounts can't see or change each other's work (not tested in this walk)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (chart cut off at 500 px; Altair label clipped)
- [ ] Shortcuts work whatever has focus (digit hotkeys fire while typing in the Time field)
- [ ] What the user just made stays on screen after create (yes for targets, sessions, observations)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (honesty fails: "connected", "seeing", "not an LLM guess" on invented formulas, DTU wording)

## 9. Test data left in the Conclaude account

All private, labelled TEST, nothing published, shared or sent:
- Astronomy observer location set to 41.70, -73.92 (Poughkeepsie, NY). Clear it with "Clear location" if a later walk needs the empty state.
- Target **TEST M42 Orion Nebula** (added from the Messier list, then renamed).
- Observation with conditions **TEST clear, Bortle 6**, 4 stars, notes "TEST observation, private test data".
- Session **2026-12-17 · TEST backyard**, Bortle 5, seeing and transparency average.
- GoTo queue item **TEST Sun guard check** (RA 266, Dec -23.4) with no mount saved (NO-MOUNT); queue items can't be deleted from the panel.
- Not saved: Session Planner and orbit-calculator inputs; Space countdown filter; Space reentry run (default inputs). No "Save as DTU", no "Remind me", no "Use my location", no Share or Publish.

## 10. Redesign build — The Dome (approved look 2026-12-22 08:57 ET)

Local held build on the Astronomy lens. Rooms once: Tonight ·
Targets · Log · Passes/Launches · Planner. Dome-white enamel,
galvanised grey, teak, copper sole action; night dim-red toggle
is function (dark-adapted eyes), not a second theme claim.

- `dome-board` computes planets (Keplerian elements) + Moon +
  bright stars alt/az for the observer's own location/time;
  azimuth normalised 0–360; dial turns to server azimuth; slit
  opens only above horizon and outside a 15° Sun guard;
  below-horizon/Sun refusal keeps slit shut with reason, pinned.
- Night window sampled from real Sun altitude (sunset -0.833°,
  astronomical dark -18°), rendered in the observer's timezone;
  Moon illumination/phase from the same ephemeris. No fixed-UTC
  "best window", no invented seeing/weather in the board.
- `dome-slew` refuses Sun, below-horizon, Sun-proximity, unknown
  target, and no-mount; queues only with a saved mount profile
  and says the driver connection is not verified — the dossier's
  Sun-guard gap is closed at the dome surface (legacy
  `goto-command` remains unsurfaced here).
- Targets/observations/sessions/equipment/wishlist/events over
  existing records; Messier catalogue labelled coordinate-free
  (no catalogue position claimed — full Messier coordinates
  remain a named gap); export/import dedupe, Calendar plan dedupe.
- Passes/Launches fetch on request only: ISS passes
  (wheretheiss.at sampled positions), Open-Meteo forecast with
  score formula stated, Launch Library 2 — each sourced or
  plainly unavailable.
- Unsurfaced named: co-observing, NASA/APOD, calculators, AR,
  sky-chart workbench (old panels unmounted, records preserved).
- **Not ready:** push choice after Home/stack, maintainer
  merge/deploy, independent live second walk desktop +
  fresh-load 390px. Local proof in
  `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md` and
  `~/workspace/sky-build/`.

## 11. Figma-50 refinement — lens 19/50 (2026-12-28)

Concept board first (`~/workspace/lens-figma-refine/sky/concept-board/`,
desktop 1440 + 390 overflow 0); Figma section 19 script saved for
backfill only — guide, not gate. Archetype NEW **Dome Pointing &
Night Record**: dial rotates only to server azimuth, slit opens only
to server altitude, below-horizon/Sun refusals keep the slit shut
with the reason in words.

- Inventory counted at source on main `b90837755` + archive dome
  macros: **83 macros** (58 astronomy + 25 space). UI wires **18**
  (16 astronomy + space iss-passes/launch-library-upcoming).
  Unsurfaced 65 named by family: co-observing rooms (7), NASA/APOD/
  NEO/feed (4), calculators (3), sky-chart/whats-up/constellations/
  celestialPosition/ar-resolve (5), target/observation/session/
  equipment/wishlist/event list-detail-update-delete beyond the
  wired writes (11), catalog-list, astro-dashboard, goto
  mount-get/command/queue/command-update/clear (5), and 23 space
  macros (catalogue, tracking, launches beyond Library, orbit
  calcs, sky-map, apod/feed). Records preserved; nothing deleted.
- Standing hardening: strict/atomic UI writes (no coercion/clamp/
  truncation, unknown fields refused, updates validate-all-first),
  identical substantive dedupe (target/equipment/wishlist/event/
  catalogue), delete cleanup (observations unassigned, named),
  strict whole-refuse import (caps, duplicate/reserved ids, unknown
  refs, 2 MB; identical dedupe buckets, changed same-id rows land),
  legacy clone-reconcile named `legacyReconciled` with stored rows
  byte-preserved and own export reimporting, Calendar per-slot lock
  + search-verified heal exactly-one + unverifiable-not-confirmed,
  generic export counts-only masked with `excludeStateLeg`,
  inlineError + humaniser on every call, dirty guard, seeded mount
  form, session transparency recorded as chosen (was hardcoded).
  `goto-command` now refuses below-horizon with observer coords and
  never claims `mountConnected` for a saved profile. AUDIT-19 pass 2:
  slew/goto are server-time (client `when` refused), goto without an
  observer is explicitly unpointed never queued, queued/slewing/
  completed recheck Sun+observer+horizon+valid mount at server now,
  unknown board target selects nothing with a named refusal, legacy
  queue/mount clone-reconcile named byte-preserved, import lands
  observation→session linkage and dedupes identical/changed-session
  reimports, export provenance truthfully names session locations/
  notes as travelling (observer coordinates/mount/rooms do not).
- **Not ready** until split PR, merge, deploy, independent live
  second walk (desktop + fresh 390). Record only. Proof and residuals
  in `~/workspace/lens-figma-refine/sky/HANDOFF.md`.
