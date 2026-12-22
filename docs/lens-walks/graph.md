# Graph lens walk: what it needs to be top tier

Dec 17, 2026 · Dutch

## Summary

The Star Chart is the most distinctive lens I’ve walked so far: the sky look is beautiful, search works, and a map you build in the Chart room really does show up as your own private constellation. It isn’t top tier yet because the chart hides what you point at, the sky is mostly feed noise instead of your own thinking, and connecting your notes to other people’s stars takes a raw DTU id.

Top 3 blockers:

1. **Pointing hides the star:** Point telescope and search centre the star in the middle of a canvas that is taller than the screen, so you see empty sky until you scroll.
2. **Your notes don’t connect to the sky:** your map’s nodes become stars, but linking one to an existing star (a paper, a document) needs a typed DTU id in the DTU Sync tab. Nobody will do that.
3. **The sky is feed noise:** on first open 58 stars are crypto tickers, flights, minutes and duplicate MEGA/HYPER papers, so a note-taker opening the lens sees nothing of their own and nothing they’d want to explore.

Walked on concord-os.org as Conclaude at 1440 and 500 px wide on Dec 17, against main at cab41a276. PR 3286 (site chrome hidden inside lenses) is assumed for layout, but blocker 1 stays even without the footer and player.

## Who uses it and the jobs I walked

Graph promises “a chart of everything that connects”: the sky shows every DTU you can see as a star, and the Chart room is where you build your own maps, which then appear over the sky as your constellations.

**Someone mapping their own notes** (I mapped “Test: Sleep and focus notes” with Morning light, a child step and Caffeine cutoff at 2pm):

- Building the map works: the Mind Map Builder is an indented outline with branch inputs, rename, key/value properties and a path finder.
- After a page reload the map shows under Your constellations (4 stars, 3 lines), my notes appear as a new “D your notes” class, and search finds each node.
- The constellation is hard to read: my four notes land far apart, so the dashed lines run across the whole chart and three of the four stars sit off-screen.
- Linking a note to a paper already on the sky needs a raw DTU id typed into the Toolkit’s DTU Sync tab.

**A researcher exploring connections** (search, catalogue card, route, survey):

- Title search is quick and works (“reasoning” found 2, “Pearl” found 1).
- Point telescope and picking a search hit centre the star below the fold, so the view looks empty.
- The catalogue card shows raw markdown (**bold** markers) and long lists of raw dtu\_ ids in the summary.
- Route from here only takes a destination clicked on the canvas; picking it from search changes the card but leaves the banner asking you to choose on the chart. A route to a lone star says “no route within 8 jumps” (correct, but nothing suggests a next step).
- Survey the sky and Find the hubs print density 0.009, clustering 0.557 and deg/btw scores, which mean nothing to a reader.

**Phone (500 px):** the telescope panel covers about a third of the sky, star names clip at the right edge, and the card opens below the sky, so pointing scrolls you away from it.

## Ranked fix list

### Blockers

1. **Keep the target in view:** size the sky canvas to the visible area (not min-height 620 plus header) and centre Point telescope, search hits and routes inside what the user can see. Today the star lands below the fold.
2. **Link a note to a star without ids:** in the Mind Map Builder, let a node pick a star by search (“Link to a star…”) and from the catalogue card offer “Add to my map”. Drop the raw DTU id box from the normal path.
3. **Make the first sky about the user:** open on your constellations and the stars you made or saved, with the public feed as a filter you turn on. Hide or merge feed duplicates (two HYPER Causally Fair cards) and give raw upload names a readable title.
4. **Pick a route destination by search or keyboard:** while a route is waiting, choosing a search hit or a list item should finish the route. Today only a mouse click on the canvas does, so keyboard and screen-reader users can’t route at all.

### Slows a pro

5. **Draw constellations together:** place a map’s stars near each other (or near the star they link to) so a constellation reads as a shape on one screen instead of lines running off the chart.
6. **Refresh live:** a map built in the Chart room should appear in Your constellations without a page reload, and the Toolkit map list should update after you create a map.
7. **One map picker:** the Toolkit and the Builder each have their own map selector and the Builder forgets the open map after a reload. Share one selection and remember it.
8. **Clean the catalogue card:** render markdown, replace dtu\_ id lists with titled links, show the note’s own properties for your stars, and say what Class “not charted (records)” means or drop it.
9. **Plain-language survey:** turn density, clustering and deg/btw into sentences (“Most stars stand alone; these 3 connect the most”) and let each hub point the telescope.
10. **A real map canvas in the Chart room:** Local Graph is a text list and Export View shows a picture only after you export. Draw the map (or the local neighbourhood) as a picture you can drag, using the same star look as the sky.
11. **Lone-star route result:** when there’s no route, suggest linking the two stars from your map instead of only saying none was found.

### Polish

12. **Telescope panel and route banner overlap chart labels** at 1440; collapse the panel to the search box until used.
13. **Brightest stars list shows magnitude numbers** (3.7 to 6.0) that read as a score nobody asked for; show link count or nothing.
14. **Grammar:** “1 constellations”, “within 1 hop(s)”.
15. **Phone:** shrink the telescope panel to a search pill, stop names clipping at the edge, and open the card as a bottom sheet over the sky.
16. **Export View:** preview before exporting and keep nodes inside the frame (the top node is cut in half today).

## What it needs visually

The sky already has a look worth keeping: deep navy, serif star names, a gold atlas grid and spectral-class dots. The work is making the Chart room and the side panels match it.

- **Chart room:** the Graph Toolkit and Mind Map Builder are generic zinc boxes from the old parity panel. Restyle them as part of the atlas (paper-chart panels, the same serif and gold), and put a drawn map at the centre instead of two stacked tool panels.
- **Your stars should stand out:** your notes are pale grey dots that look like dim feed stars. Give them their own colour and a soft halo, and draw your constellation lines brighter than public figures.
- **Depth on the canvas:** stars are flat dots on a 2D canvas. A gentle twinkle, glow by magnitude and a smooth fly-to when you point the telescope would make it feel like an observatory.
- **Card and lists:** wrap or tooltip long titles instead of cutting them mid-word; one type size for the card body; show tags as quiet chips.
- **Phone:** sky first and full width, search as a pill, card as a bottom sheet.

The site chrome (footer, install banner, music player) crowds this lens the same as every other one; PR 3286 covers that.

## Open tickets

The 11 Graph tickets in audit/fix-list/fix\_tickets.jsonl were opened Nov 9, before the Star Chart redesign, so most describe the old page.

- **Still marked open:** 003 stale search suggestions, 004 canvas has no pan/zoom, 006 Maps/Mind map spinner, 008 edit title not summary, 009 inconsistent link counts, 010 Ecosystem dashes.
- **Marked fixed, waiting to be checked:** 001 lineage click crash, 002 no node delete, 005 mobile nav covers controls, 007 Ask about Graph gives no answer, 011 Escape and faint labels.

What I saw today: search suggestions were current (003 looks fixed), the sky pans and zooms with drag, scroll, arrows and +/- (004 looks fixed), the Builder loaded with no stuck spinner (006 looks fixed), and Escape closes the card. Link counts still differ between places: the Survey counts 16 links over 62 stars while the card says “from 2 links” for notes with one map edge each way, so 009 is worth a recheck. I didn’t reach 008 or 010. Suggest closing 003, 004 and 006 after a builder confirms, and filing this doc’s list as the new tickets.

The lens spec (docs/lens-specs/graph.md) says it covers about 95% of Obsidian’s graph view with every backlog box ticked. The features exist, but several are lists or forms rather than pictures (Local Graph, Export View), so I’d call it closer to half of what an Obsidian user expects.

## Which skill repos help

- **cloudai-x/threejs-skills:** the best fit. Moving the sky to WebGL (Three.js points with glow, picking stars by ray, smooth camera fly-to) fixes the flat look and gives proper star picking and keyboard focus.
- **Moh4696/open-3d-skills (site-check):** useful to test the sky at 390, 1280, 1440 and 1920 px, since the main blocker is about what fits on screen.
- **MengTo/Skills (design-review):** good for restyling the Chart room and catalogue card to match the atlas.
- **struqapp/struq-design and sickn33/agentic-awesome-skills:** landing-page tools; they don’t help Graph.

## Test content left in the account

- One private mind map in Conclaude, “Test: Sleep and focus notes”, with 4 nodes (Morning light, 10 min outside before 9am, Caffeine cutoff at 2pm and the map itself) and 3 edges. It now shows as Conclaude’s private constellation on the sky. Delete it from the Mind Map Builder when you like.
- One SVG export of that map, downloaded to my own browser only.
- Nothing saved as a DTU, nothing published or shared, no new star made.
