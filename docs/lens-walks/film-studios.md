# Concord Film Studios lens: user walk and fix list

Dec 17, 2026 · Walked on concord-os.org as Conclaude, 1440 px and 500 px, read and test only. Code read at main cab41a276.

## What the lens is for

Film Studios has two faces. The Production Office runs a short film from script to release: Script, Breakdown, Shots, The board, Budget & crew, Cutting room, Screening room and Release. The Cinema shows films released on Concord. Its own spec says it targets StudioBinder for pre-production, DaVinci Resolve for the cut and Frame.io for review, and grades itself about 95% of StudioBinder.

## Who I played and what happened

**Indie filmmaker making a 3-shot short.** I made a production, added a scene, wrote an action line, uploaded two test shots, built a 24 fps sequence, put both shots on the timeline with a dissolve, played the cut, made a review version, pinned a note, then tried to release it.

- Planning works: the production, scenes, a solid shot list vocabulary (size, angle, move, lens) and a stripboard legend are all there.
- Cutting works only as a list. Clips are added by typing a name and seconds, then linking footage in a dropdown. The monitor then plays V1 clips in order. That was the best moment of the walk.
- The film can’t leave the lens. The dissolve plays as a hard cut, the A1 to A3 tracks are never played, there is no title or caption tool, and there is no render or export of the cut. Release only offers raw uploads, so the cut I made can’t be released or downloaded.
- Review works well: a version made from the sequence plays, and notes pin to a timecode with a done tick. This is the Frame.io part and it holds up.

**Creator making a quick vertical video.** The job stops at the first step. A new sequence asks only for a name and frame rate, with no aspect ratio, so there is no 9:16 canvas, no captions, no music bed under the picture and no export. A creator would leave for CapCut within a minute.

## Ranked fix list

### Blockers

1. **No way to finish a film.** Add a render of a sequence to a video file (server side ffmpeg is enough to start), let Release pick a sequence or its render, and add a plain Download. Today the cut only exists as a preview.
2. **No sound or titles in the cut.** Play A1 to A3 under the picture with clip volume, add a title or caption clip type on V2, and render dissolves and fades in both the monitor and the export.
3. **The timeline is a form, not a timeline.** Draw tracks as horizontal lanes with clip blocks sized by duration, drag from the bin, trim by dragging edges, a playhead you can scrub, and J K L plus Space as shortcuts. Add a source viewer to mark in and out.
4. **No vertical or square projects.** Add aspect ratio (16:9, 9:16, 1:1, 4:5) to the sequence, size the monitor to it, and carry it into the render. The server already knows these ratios for shot generation.
5. **Stripboard stays on “Nothing selected”** with a scene in the production (open ticket FIX-001, still there today).

### Slows a pro

6. Tab labels are swapped: screenplay writing sits under Breakdown and element tagging under Script.
7. The screenplay editor needs Final Draft style flow: Enter makes the next element, Tab changes element type, focus moves into the new line, autosave instead of a Save button, Courier page layout, and a real page count (it stays at 0).
8. Footage shows as file names with no thumbnails, and there are two separate media lists (Footage and Media bin). Merge them into one bin with thumbnails, durations and drag out.
9. “1 file in the bin” stays stale after a second upload, and the monitor says to make a sequence until you press Load the latest cut. It should load the current sequence by itself.
10. Playback timecode runs past the runtime (05:07 of 05:00).
11. Shots are not linked to timeline clips, so the shot list never meets the edit. Let a clip carry its scene and shot number.
12. New production asks for a title only. Ask for format, aspect ratio and frame rate up front, and carry them into the first sequence.
13. Export in the header is .dtu only (ticket FIX-film-studios-002). Add PDF script, shot list, call sheet and an EDL or XML of the cut.

### Polish

14. First run is empty with no sample production or guided first step. A short sample film would show the whole path in one look.
15. The data tier banner says “Real but static open-access dataset”, which is wrong for a production office.
16. Release defaults to “Sell it” at 3 CC. A first film should default to Free. (Money is off for now, so I left pricing untested.)
17. The festival tracker has an unlabeled date field.
18. Open tickets still true: low contrast header buttons (FIX-film-studios-003), small touch targets (004), long scene location with no limit (001).

## What it needs visually

The paper and slate look of the Office is distinctive and worth keeping for planning rooms. The Cutting room needs the opposite: a dark, dense editor with the monitor on top, a full width multi-track timeline below, thumbnails and waveforms on clips, and a scrub bar. At 500 px the room tabs scroll sideways and the work area sits below the production and stripboard cards, so a phone user sees no editor on the first screen. The shared site chrome (footer, install banner, music bar) crowds this lens the same way it crowds every lens; not logged again here.

## Do the suggested repos help?

None of them fixes a blocker, since the blockers are rendering, audio and timeline work. MengTo’s design review skills help with the visual cleanup and contrast items, and Moh4696’s site check helps test the 390 to 1920 widths. cloudai-x three.js skills only matter later if the monitor moves to WebGL compositing. struq and sickn33 are for landing pages and don’t apply.

## Test content left in the Conclaude account

Production “QA Walk Short (test)” with scene INT. DINER - DAY and one action line, two uploaded synthetic test clips (6 s and 5 s colour bars), sequence “Rough cut v1” with 2 clips, and version “RC1 (test)” with one note. Nothing was released, shared, priced or posted. Deleting the production should clear it.
