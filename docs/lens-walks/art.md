# Concord Art lens: user walk and fix list

Dec 17, 2026 · Dutch

## Summary

Art (the Atelier) is a pleasant sketchbook today, not yet a tool an illustrator would finish a piece in. Strokes draw, autosave and survive a reload, and layers, blend modes and colour harmonies work. Three things stop a working illustrator:

1. **No zoom or pan, and the canvas is cut off.** There is no way to zoom in for detail or see a whole portrait piece; the site footer, install banner and music bar cover the bottom of the canvas at 1440x900.
2. **Undo undoes the wrong thing.** Undo is per layer: with Layer 1 selected it removed an older Layer 1 line instead of the stroke I had just painted on Layer 2.
3. **Shipped features that do nothing.** A gaussian blur from the Pro Studio panel says “applied” and lists in the stack, but the canvas never changes, because the canvas never draws filters. The spec’s “\~95% of Procreate” claim does not hold up in use.

The Atelier’s warm paper look is the best start of any lens walked so far; it needs the whole screen and a tighter toolbar. Of the five skill repos, cloudai-x/threejs-skills fits best (GPU canvas for zoom, filters and soft brushes), with Moh4696’s site check for phone and wide-screen testing.

## Who I walked as and what happened

Walked on concord-os.org as Conclaude, December 17, desktop at 1440x900 and phone width at 500px. Code checked against main at commit cab41a276 (December 16).

**Digital illustrator, painting a fox in snow on a portrait canvas:**

1. Opened Art: it jumps straight into the latest piece, which is good. The banner above says “Data tier: Real. Real but static / open-access dataset”, which makes no sense to a painter. The top nav is the Studio set (Studio, Music, Visuals, Game...) with no Art entry, and the left rail lights the music icon.
2. New canvas from Pieces: only three sizes (1280x800, 800x1280, 1000x1000) and four grounds. No custom size, print size or DPI.
3. Painted with Studio Ink and Soft Airbrush. Strokes land and autosave (“Saved · just now”). The airbrush is a flat see-through band, not a soft spray. Opacity carries over between tools, so the next tool started at 16%.
4. The portrait canvas runs below the fold: the footer, install banner and music bar cover its lower part, and the work area jumps when I pick a brush or colour.
5. Added a layer: works, with 16 blend modes, opacity, duplicate, merge, clip. No layer thumbnails, so you can’t tell layers apart.
6. Undo with Layer 1 selected removed an older Layer 1 line, not my newest stroke on Layer 2. Redo brought it back.
7. Fill tints the whole layer. There is no flood fill inside a shape.
8. Text opens the browser’s own prompt box, with no font, size or edit after.
9. Select picks whole marks (strokes, the fill, the text), not pixels, and dragging them moves them. That part works.
10. Pro Studio gaussian blur, amount 8: “gaussian-blur applied”, canvas unchanged.
11. Colour panel: harmony generator works and loads swatches onto the brush. It sits beside a second, overlapping palette tool. No recent colours.
12. References: Met search said “No works”, then “MET unreachable (met\_unreachable)” and a “met 410” toast. The Art Institute search returned results, but every thumbnail was broken and “fox” matched the photographer Fox Talbot, not foxes.
13. PNG export downloaded a file at canvas size only. The site’s own Export menu offers only JSON and CSV, and Escape or a click outside won’t close it.
14. Reload: the piece came back whole. Brush and colour reset to the defaults.

**Hobbyist doing a quick painting on a phone:**

1. At 500px wide the canvas fills the screen width, which is right.
2. Brushes and tools sit in sideways-scrolling strips below the canvas, with layers further down. Changing brush means scrolling away from the painting and back.
3. A pencil stroke drew and saved. No pinch to zoom, no two-finger undo, and the install banner and bottom nav cover the lower canvas.

## Ranked fix list

Eleven fixes take Art from sketchbook to a tool an illustrator finishes work in. Where a line names code, it is in concord-frontend/components/art/ArtCanvas.tsx unless it says otherwise.

### Blocker

| # | Fix | What happens now | Where |
| --- | --- | --- | --- |
| 1 | Zoom, pan and fit-to-screen: scroll or pinch to zoom, space-drag or two-finger pan, a zoom readout, fit and 100% buttons | No zoom or pan at all; the canvas is capped at 64% of the window height and its bottom is covered by site chrome | toPoint and the canvas style (maxHeight 64vh); no wheel or pinch handling anywhere |
| 2 | One undo history for the whole piece, newest action first, across layers and actions (fill, move, layer changes) | Undo calls stroke-undo for the active layer only, so it removes whatever that layer did last | undo() and redo(); server art.js stroke-undo |
| 3 | Make every “shipped” Pro Studio feature draw on the canvas, or hide it until it does | Filters (blur, sharpen, liquify) are saved on the layer but render() never applies them | render(); ProStudioPanel.tsx; server art.js layer.filters |
| 4 | Export a finished piece properly: hide the selection before export, offer 2x/4x size, transparent PNG, JPEG, and a layered file (PSD or ORA) | PNG is the visible canvas at canvas size; selection boxes are drawn on that same canvas, so they bake into the file; the site Export menu has only JSON and CSV | exportPNG() (\~line 792); selection drawing in render() (\~line 319) |

### Slows a pro

| # | Fix | What happens now | Where |
| --- | --- | --- | --- |
| 5 | Real brushes: soft airbrush falloff, texture, tilt, smoothing (stabilizer), and brush size and opacity kept per brush | Soft Airbrush is a flat see-through band; opacity carries over from the last tool | Brush presets; drawElement() |
| 6 | Flood fill inside a closed shape (with tolerance), and a bucket that respects the selection | Fill tints the whole active layer | commit kind ‘fill’ |
| 7 | Pixel selection to go with mark selection: lasso and marquee that cut, copy, transform and feather pixels | Select and Lasso pick whole marks; you can’t select part of a stroke | Select tool; selection-lasso macro |
| 8 | A colour picker on the brush panel: wheel or square, recent colours, saved swatches | Only the browser’s native colour box; harmony swatches live on a separate tab | atelier brush panel; Colour tab |
| 9 | Fast canvas for big pieces: draw each stroke once into a cached layer bitmap, commit strokes in the background | Every pointer move redraws every stroke of every layer, and each stroke waits on a server round trip | render() on pointer move; commit() via enqueueMutation |
| 10 | Custom canvas size and resolution, including print sizes and DPI | Three preset sizes only | PiecesDrawer.tsx new canvas |
| 11 | Phone layout built for painting: a floating brush and colour bar over the canvas, pinch zoom, two-finger undo, chrome hidden | Tools sit below the canvas; you scroll away from the painting to change brush | Atelier layout at narrow widths |

### Polish

- Text tool with a real text box: font, size, edit after placing. It now uses the browser’s prompt.
- Layer thumbnails and rename on double-click.
- Toolbar that doesn’t wrap: a long title or the “Saved” status pushes Concept and Put on sale to a second row.
- Remember the last brush, colour and tool per piece after reload.
- References: fix the Met search (it returns HTTP 410 and shows the raw error code), fix the broken Art Institute thumbnails, merge the two overlapping museum panels and the two palette tools.
- Page title should say Art, not “Concord, A place to create, sell, and trade”; drop the “Data tier” banner on Art.
- Site Export menu should close on Escape and on a click outside.

## Open art tickets

Nine art tickets sit in audit/fix-list/fix\_tickets.jsonl; three look fixed in today’s code and two I could not reach on this walk.

| Ticket | Says | What I saw |
| --- | --- | --- |
| FIX-art-001 | Title takes 300+ characters | Looks fixed in code: the cap is enforced in PiecesDrawer.tsx. Not checked live |
| FIX-art-002 | “+ Save” saves a brush, not the artwork | Still reads “Save brush” next to brushes; autosave covers the artwork, so this is now a labelling question |
| FIX-art-003 | Save fails with HTTP 413 on big pieces | Not hit; my test piece was small |
| FIX-art-004 | Export menu and Gallery feedback don’t close on Escape | Still true for the site Export menu: Escape and a click outside both leave it open |
| FIX-art-005 | Canvas controls lack names and focus rings | Buttons now have names in the page structure; focus rings not checked |
| FIX-art-006 | Test-harness brush presets leaked into the list | Not seen: the list showed only the seven house brushes |
| FIX-art-007 | Deleting a piece has no confirmation | Looks fixed in code: Delete arms first, a second click deletes. Not checked live |
| FIX-art-008 | Lasso and Select can’t move or delete | Select can now drag-move and has Copy and Delete; lasso not tested (needs a drawn loop) |
| FIX-art-009 | Card stroke count stale after Clear | Not tested |

## What it needs visually

The Atelier look (warm paper, serif title, orange accent) already feels like a studio; what it needs is the whole screen and less clutter around the canvas.

- **Own the screen.** Hide the site footer, install banner, music bar and “Data tier” note while a piece is open, and put Art in its own nav instead of the Studio set. This is the same chrome crowding the Chat, Darkroom and Code walks found, confirmed again here.
- **Canvas first.** The canvas should fill the space between the two side panels at any window size, with a neutral grey surround so colours read true. Today a portrait piece sits small and cut off.
- **One-row toolbar.** Fixed height, title truncates, “Saved” status as a small dot, publishing buttons (Concept, Put on sale) moved into a menu so painting tools come first.
- **Brush panel.** Show a stroke preview for each brush instead of a pencil icon, and put a colour wheel with recent colours right under the brushes.
- **Layers panel.** Thumbnails, a clear highlight for the active layer, and the blend and opacity controls folded until asked for.
- **Collapsible side panels** (Tab hides both, as in Procreate and Photoshop) so the canvas can go full width.
- **Phone.** A floating tool bar over the canvas, panels as bottom sheets, and nothing fixed at the bottom while painting.

## Which skill repos help

cloudai-x/threejs-skills helps Art most, because blockers 1, 3 and 9 come down to drawing on the GPU.

| Repo | Fit for Art | Use it for |
| --- | --- | --- |
| cloudai-x/threejs-skills | Strong | Its shader and performance skills cover a WebGL canvas: zoom and pan for free, filters that actually render, soft brushes and fast redraws on big pieces. Its licence was not found on the registry pages during the Code walk, so check it before copying code |
| Moh4696/open-3d-skills | Good | Its site-check skill for testing the Atelier at phone, laptop and wide widths after each fix |
| MengTo/Skills | Good | Its design-review skills for the toolbar, panels and layer list cleanup |
| struqapp/struq-design | Low | Built for landing pages, not tools |
| sickn33/agentic-awesome-skills (3D UI) | Low | Landing-page and showcase oriented |

## Test content and what I left alone

One test piece stays in the Conclaude account: **Walk test - fox in snow** (800x1280, two layers, five marks, a gaussian blur filter on Layer 1). It is private and can be deleted from Pieces. The older piece “First study” was already there and I didn’t change it.

I did not press Put on sale, Concept, Material, or Critique. I opened the site’s Share and Publish dialog once to look and closed it without posting. No money steps were touched. No repo changes or PRs.
