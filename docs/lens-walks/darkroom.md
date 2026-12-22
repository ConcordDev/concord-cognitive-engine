# Darkroom walk: what it needs to be top tier

Walked on the live site on December 17, 2026, as the Conclaude test account, with generated test photos (no one’s personal images). Read-only: no repo changes, nothing released or posted. Code read at the main branch as of December 16.

## The short version

Darkroom is already a real editor. Import, culling keys, a non-destructive develop pipeline with autosave and history, healing, crop and straighten, and export from the original all work, and the preview updates in 50 to 160 ms. What stops it being a free Lightroom is three things: it can’t open RAW files, it never shows you the photo at real pixels, and the site around it eats the bottom of the screen so the photo and filmstrip don’t fit. After those, the gap is volume work: culling and exporting hundreds of photos at once, and a way to hand a shoot to a client while selling is off.

## Who it’s for and the job each one does

- **Wedding or event photographer:** imports 500 to 2,000 frames, culls to 80, syncs one look across them, exports a full set at once, delivers a gallery to the couple.
- **Portrait retoucher:** works one photo deep: skin, spots, local light, checks sharpness at 100%, exports for print and web.
- **Hobbyist or phone shooter:** imports from a phone or laptop, taps Auto, fixes a horizon, shares or saves a few.
- **Concordia player:** photos taken in the world land in From Concordia, get a light edit, go on their wall.

## What I did, step by step

1. **First open:** clean empty state with one Import button. Fine.
2. **Import:** four photos, including a 6000 by 4000 landscape. Camera, lens, ISO, focal length, size and place were read and shown. Multi-file import and drag and drop exist (my tool could only send one file at a time).
3. **Cull:** number keys rate, P picks, X rejects, arrows move, labels on 6 to 9. Rejects dim. Filtering to Picks works and offers to save a smart album.
4. **Develop:** exposure and temperature changes rendered in about 50 to 80 ms, saved on their own, and appeared in History. Sliders take arrow keys. Before and after works. Zoom to 1:1 did not show real pixels (see below).
5. **Retouch:** one click with Spot removal healed with a clean source picked for me, with clear help text. Crop has aspect presets, a straighten slider and draw-along-the-horizon.
6. **Export:** JPEG, WebP or PNG, quality, long-edge presets, camera details kept, location off by default, rendered from the original. A 2048 px JPEG came out at 0.1 MB.
7. **Back in Library:** the edited photo’s thumbnail still showed the unedited original.
8. **Phone width and 1920 width:** both load; problems listed below.
9. **Prints:** looked only. Out of scope while money is off.

## Ranked list of what it needs

Graded as the assembly line asks: Blocker, Slows a pro, Polish.

### Blockers

1. **No RAW import.** Import takes JPEG, PNG, WebP, TIFF, GIF and AVIF. Pros shoot RAW, so today this is a JPEG editor. Start with DNG plus the big three camera formats through a RAW decoder on the server, keep the RAW as the original, and render previews from it. Add HEIC at the same time, because photos copied off an iPhone to a computer are HEIC and won’t import.
2. **No real 100% view.** The server makes one preview with a 2048 px long edge and the 1:1 button shows that preview’s pixels. On a 24 MP file nobody can check focus, sharpening or noise. Needs a render of just the zoomed region from the original when you zoom in.
3. **The workspace doesn’t fit the screen.** At 1440 by 813 the site footer, install banner, music player and creator nav take about 200 px. A portrait at Fit is cut off at the bottom, the filmstrip is below the fold, and the bottom crop handles are hidden. Darkroom needs a full-bleed mode that hides the footer, player and banner in this lens.

### Slows a pro

4. **Library thumbnails never show edits.** They’re made once from the original. After a session of editing, the grid shows none of the work. Re-render the thumbnail on save.
5. **Culling at volume.** No loupe (one big photo with the filmstrip), no compare (two side by side), no survey (a handful at once), no grid size control, no auto-advance after a rating or flag. Thumbnails sit at 125 to 165 px even on a 1920 screen.
6. **Batch export.** Settings can be copied and pasted across a selection, and presets apply to a selection, but export is one photo at a time. Needs export of a selection with a filename template and saved export settings.
7. **No way to hand a shoot to a client while money is off.** Prints only sells. A wedding photographer needs a private album link the client can view and mark favourites on. The Photography lens’s shoots and client field belong here.
8. **Export options a pro expects:** colour space, output sharpening, watermark, 16-bit TIFF.
9. **Deletes are permanent.** They ask first, but there’s no trash to get a photo back.
10. **Editing depth:** effects are vignette only (no grain, no colour grading), no lens corrections, and masks are radial, linear and brush only (no subject or sky masks). The core is right; these are what a Lightroom user reaches for next.
11. **Phone:** presets, snapshots and history are hidden below desktop width, so a phone user can’t undo from history or apply a saved look. The photo shows small above stacked panels.
12. **Stale counts and mixed signals:** Picks and Rejects in the sidebar stayed at 0 until I changed the filter, and after filtering the batch bar said 1 selected while the info panel said Select a photo.

### Polish

13. The Auto button sits on the White balance row but sets exposure, whites and blacks. Call it Auto tone and move it to Tone, and add a white balance eyedropper.
14. Before and after is a whole-image switch only. Add a split view.
15. The Keywords box placeholder (harbour, dawn, film) reads as if it’s already filled in.
16. The search icon overlaps the placeholder text in Library search.
17. The red D shortcut badge inside the red Develop button is nearly invisible.
18. Keyboard shortcut badges show on phone, where there’s no keyboard.
19. One thing, four names: Darkroom on the page, Photos in the header and nav, Photography and Gallery as separate lenses next to it.
20. Two Export buttons: the creator toolbar’s and Develop’s.
21. The Prints empty state is one grey line.
22. Records: the photos capability map in the repo still describes the old four-action gallery page, and there’s no Darkroom product sheet yet.
23. The camera-data reader skips one number format some files use for shutter speed and aperture. Real cameras rarely use it, so this is minor; my generated files did, which is why they showed ISO only.

### Keep these, they’re good

- Non-destructive edits with autosave and named history steps.
- Fast preview with a quick draft render first.
- Culling keys that match Lightroom habits.
- Healing that picks its own clean source.
- Export from the original, with location off by default.
- Private photos stay private: previews, thumbnails and originals are checked against the owner.

## What it needs visually

- **Full-bleed canvas:** no site footer, player or banner in Darkroom. The photo is the page.
- **Neutral surround:** colour judgement needs a neutral mid or dark grey around the photo, with a switch between them. Keep colour, glass and glow out of the editor chrome.
- **Scale to the screen:** at 1920 the grid stays tiny with large empty space, and labels are 11 px. Let thumbnails, panels and type grow with the screen; raise small labels to 12 or 13 px.
- **Grid that shows the work:** edited thumbnails, a size slider, a small edited mark that’s easy to read.
- **Loupe and compare views** in Library.
- **Histogram:** larger, with the colour value under the cursor.
- **Red means something:** today red marks Import, Develop, Export and Release. Keep red for the one main action per room. Hide Release while money is off.
- **Empty states with intent:** a real drop zone on first run, and a wall that explains itself.
- **Phone layout:** a bigger photo and panels in a bottom sheet, with history and presets reachable.

## Which of the five skill repos can help

I read each repo’s README, its skill files and its license. I installed and ran nothing. All five are MIT licensed; the awesome-skills repo also puts its non-code content under CC BY 4.0, which asks for credit.

1. **cloudai-x/threejs-skills (MIT): most useful.** The shaders, textures and performance skills cover what a GPU preview needs: loading big images as textures, colour spaces, render targets, keeping frames fast. That’s the path to fixing Blocker 2 and making slider drags live at full size. Three.js itself is more than a flat image editor needs, so use the skills for the patterns, with plain WebGL2 or WebGPU underneath. Later, the same skills could power a 3D gallery room.
2. **Moh4696/open-3d-skills (MIT): one skill fits.** Its site-check skill screenshots a page in Chromium and Safari’s engine at phone, tablet and desktop widths and measures frame time. That’s the builder walk from the assembly line, automated, and it would have caught the cut-off portrait and the hidden filmstrip. The scroll films, cursor rigs and exploded views are for landing pages, not this lens.
3. **MengTo/Skills (MIT): two skills fit, plus one for later.** The two design-review skills (audit and prevent generic AI design) are a good gate for Darkroom’s visual pass because they cut defects without redesigning. The virtual tour skill suits a walk-through gallery room if Gallery merges in. Skip the glass and rain controls: refraction around a photo works against colour judgement.
4. **sickn33/agentic-awesome-skills, 3D UI skill (MIT code, CC BY 4.0 content): low value here.** A general guide to tilt cards and perspective. At most a light tilt on wall thumbnails; nothing for the editor.
5. **struqapp/struq-design (MIT): not for the editor.** It’s for award-level landing pages. It could shape a Darkroom marketing page or a photographer’s public portfolio page later.

**Bottom line:** the editor should stay calm and neutral. The 3D work belongs in the wall and a future gallery room, not around the photo being edited.

## Merge notes: Photography and Gallery

- **Photography** is a separate page for rolls of uploaded photos with its own Develop section and a client field. It duplicates Darkroom. Fold rolls into Darkroom albums as shoots, and carry the client field into the client-delivery album in item 7.
- **Gallery** is a favourites wall, with museum search, exhibits and virtual rooms as other actions. It fits as Darkroom’s wall: the Prints room without prices while money is off, and the place where the 3D room skills could land.

## Assembly line checklist gaps

- **Users:** covered above; no written product sheet yet.
- **Depth:** RAW, real 100%, batch export and loupe or compare are the parity gaps.
- **First run:** good empty state; needs a sample photo or a drop zone that shows it’s welcome.
- **In and out:** export works per photo; no batch, no client handoff, no RAW in.
- **Holds up:** fast on a 24 MP JPEG; unknown on RAW or 50 MP files.
- **Feels right:** blocked by the site chrome and small scale on big screens.
- **Record:** the capability map is stale.

## What I couldn’t test

- RAW files, since they won’t import.
- Real camera metadata: my generated files used an unusual number format.
- A real phone, touch input and Safari. My browser goes no narrower than 500 px, so the 390 px check is from that width.
- Precise brush and mask drawing, which needs mouse drags my tool can’t place exactly.
- Signed-out behaviour; the code shows a sign-in message.

## Left on the test account

Four generated test photos in Conclaude’s Darkroom, private. Two have test edits (exposure and temperature on the landscape, one heal spot on the portrait). One 2048 px export was downloaded in the test browser. Nothing was released or shared.
