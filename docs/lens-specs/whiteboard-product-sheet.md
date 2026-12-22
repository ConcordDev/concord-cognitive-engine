# Whiteboard — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** think out loud on an infinite canvas: draw, stick notes, connect shapes, then run the workshop live with cursors, a timer and dot votes, and send the result out as a picture, a PDF, a view link or cards on a Board.

## 0. Intake

Lenses merged in: none. `lens-status.ts` still points eleven lenses here as "Collaboration modes" (`collab`, `forum`, `thread`, `feed`, `daily`, `news`, `docs`, `anon`, `timeline`, `board`, `calendar`), but every one of them has another home: `collab` goes to Docs, `anon` to Messages, `forum`, `thread` and `feed` to Social, `timeline` to Calendar and then Social, `daily` and `docs` stay Products, `news` and `board` keep their identities, `calendar` is its own app. Nothing in `docs/SUPER_APPS_MERGE_MAP.md` sends pieces here or takes pieces from here. So Whiteboard takes no rooms from other lenses, and those `mergeTarget` lines get corrected when the build starts.

**Whiteboard and Board are two apps (recommendation, count unchanged).** Board, The Cork Wall, is Trello: work items move through columns over days, with due dates, assignees, checklists, automations and a calendar view (56 actions in `server/domains/board.js`). Whiteboard is Miro and Excalidraw: a live thinking session on open space, with ink, shapes, stickies, connectors, frames, votes and a timer. The start state differs (a list of work versus a blank wall and a meeting) and so does the result (done cards versus a picture, a deck or a decision). They meet at one hand-off: select stickies and **Send to Board** makes one card per sticky in a chosen column. If the owner still wants one app, Board becomes a "Columns" frame inside Whiteboard and the shelf count drops by one (74 to 73 in the sort, 164 to 163 in the map), but Trello users lose the list, calendar and due-date views they came for. Not recommended.

Actions: 71 (61 in `server/domains/whiteboard.js`, 10 in `server/server.js`).

| Group | Actions | Keep / merge / move / drop |
|---|---|---|
| Board store (domain) | 8: `board-list`, `board-save`, `board-load`, `board-delete`, `board-restore`, `boards-trash-list`, `board-delete-permanent`, `board-duplicate` | Keep as the one board store, with soft delete and trash |
| DTU board store (`register` in server.js, REST `/api/whiteboard`) | 6: `create`, `update`, `get`, `list`, `rename`, `delete` | Merge into the board store. The Studio canvas uses this store today and the Collab canvas uses the other. A DTU stays only as the "Keep" version record |
| Artifact actions (server.js) | 4: `render`, `layout`, `collaborate`, `snapshot` | `render` merges into export, `layout` into `layoutOptimize`, `snapshot` becomes version history. **Drop** `collaborate`: it writes a session naming "anon" and nothing reads it |
| Sharing | 8: `board-grant`, `board-revoke`, `board-access`, `board-shared-with-me` (platform ACL); `share-board`, `shared-list`, `join-shared`, `leave-shared` (participants) | Keep the ACL four and add a commenter level. Merge the participant four into it: `share-board` copies the board into a second store that then drifts from the original |
| Live | 7: `broadcast-scene`, `broadcast-cursor`, `ops-apply`, `ops-since`, `presence-ping`, `presence-list`, `reaction-send` | Keep. `ops-apply` becomes the one write path; `broadcast-scene` (whole-board overwrite) goes once ops work |
| Structure | 11: `frame-*` (4), `connector-*` (3), `embed-*` (4) | Keep, but store frames, connectors and embeds as scene elements, not in side buckets the export and op log never read |
| Workshop | 12: `timer-*` (3), `vote-cast`, `vote-tally`, `shared-vote-cast`, `shared-vote-tally`, `comments-*` (4), `presentation-build` | Keep; one vote ledger instead of two |
| Templates | 2: `templates-list`, `template-load` | Keep; grow from 6 to 12 starters |
| Analyze and AI | 7: `vision`, `shapeDetect`, `layoutOptimize`, `clusterGroup`, `ai-cluster-stickies`, `ai-summarize-board`, `ai-generate-board` | Keep cluster, summarize, generate and tidy, each showing its `source`. Merge `clusterGroup` into `ai-cluster-stickies`; `shapeDetect` moves behind "Board stats" |
| Export | 3: `exportPrep`, `export-raster-plan`, `board-export-json` | Keep; merge `exportPrep` into `export-raster-plan` |
| Concordia bridge | 2: `publish-as-blueprint`, `published-blueprint-coverage` | **Move** behind one "Send to Concordia" item; owner decides whether it lives here or in Concordia's own builder |
| Summary | 1: `workspace-summary` | Keep for the board list |

Surfaces:
- **Studio canvas** (`WhiteboardStudio.tsx`, HTML canvas, "sketch" model with `type`): keep as the one canvas.
- **Collab tab** in the inspector: a whole second board editor (`CollabBoardSection` plus `WhiteboardCanvas`, "shape" model with `kind`, domain store) squeezed into a 520 px side panel. Move its live sync, votes, comments, frames, connectors and embeds onto the main canvas, then drop it.
- **Moodboard mode:** client-only zones, nothing saved. Becomes a Moodboard template.
- **Arrangement mode:** a song arrangement (Intro, Verse, Chorus, bars, pace), client-only, opening on a filled-in nine-section preset. **Drop**; The Booth already has song sections. The ceremony frames also borrow these song colours and `bars: 14`.
- **Tools tab** (`WhiteboardRepos`): a GitHub topic browser for whiteboard repos. **Drop**; not a user's job.
- **Session tab and Workbench (W):** fold sharing into one Share sheet and import, Keep and publish into a File menu.
- `WhiteboardCanvas` is also imported by `components/lens/ShellPreview.tsx`, shared chrome the playbook bans in a lens body; check it when the second canvas goes.

**Fix before ship** (each read in code):
- `ops-apply` rebuilds the stored scene from the op log alone (`elements: foldOps([], entry.ops)`). Anything that came from a save, a template or a share, and everything compacted after 1,000 ops, disappears from the stored board on the next op. The tests only ever start from an empty scene.
- `share-board` writes `params.sharedId` without checking it exists, so anyone who knows a shared board's id (every participant does) can replace it with their own board and become its owner.
- View-only grantees can still write. `frame-*`, `connector-*`, `embed-*`, `timer-*` and `reaction-send` never call `wbWriteRefusal`; only `comments-add`, `comments-resolve` and `ops-apply` do.
- The timer checks no membership at all: any signed-in account can start, stop or read the timer on any board id.
- `comments-add`, `reaction-send` and `presence-ping` take `authorName`, `name` and `color` from the request, so a comment can be signed with anyone's name. Take the name from the session.
- Live rooms: `server/lib/whiteboard-room.js` admits only participants and owners, so platform-ACL grantees never get live updates, and after a restart participants saved as an array are refused (`.has?.()` without the domain's normalizing). The main canvas has no live collaboration at all; only the side-panel canvas does.
- Export: the PDF plan says "Board spans N PDF pages" but the download is always one page. Frames, connectors and embeds made through their own actions are not in the export.
- Images go into the elements as JPEG data URLs, and every edit sends the whole board twice (a PUT to `/api/whiteboard` after 2 s and a `board-save` mirror after 1.5 s). A board with ten photos sends megabytes per stroke. Upload through `POST /api/artifact/upload` and link the file.
- `whiteboard.create` stamps no `ownerId` when there is no actor, and `_wbVisible` treats an ownerless board as everyone's, so `update` lets anyone overwrite it. Whether the REST route ever admits a caller with no actor was not checked.
- Arrangement and Moodboard save nothing, and Arrangement shows a made-up song as if it were the user's.
- Link embeds send every pasted URL to `api.microlink.io` for a title without saying so. Say it in the dialog, or read the page title server-side through the SSRF guard `vision` already uses.
- `docs/lens-specs/whiteboard.md` lists OKR and flowchart templates that do not exist (the code has SWOT, retro, journey, mind map, crazy 8s, brainstorm) and grades itself "~95%". Parity must come from the role walk.

Duplicates: two board stores, two canvases with two element models, three frame models (scene frames, Studio sections, the `frame-*` bucket), two connector models, two image paths, two vote ledgers, two sharing systems, two export paths with the same CRC and PNG-receipt code copied into `WhiteboardStudio.tsx` and `WhiteboardCollabPanel.tsx`.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Workshop facilitator | Miro | Run a 45-minute remote retro for six people | A calendar invite and an empty screen | Action items posted in the team chat | Six named cursors seen, stickies grouped, dot vote counted by the server, timer kept, summary exported |
| Workshop facilitator | Miro, FigJam | Brainstorm with twelve people, cluster and pick the top three | A question and a team | Three ideas as cards on the team's Board | Clusters hold every sticky once; Send to Board makes three cards |
| Workshop facilitator | Miro | Present the outcome to leadership | A finished board | A five-frame walk-through, then a PDF in their inbox | Present shows frames in order; the PDF has one page per frame |
| Product designer | FigJam | Map a user flow with connected shapes and get feedback | A feature idea | A stakeholder opens a view link signed out and comments come back | Connectors stay attached when shapes move; comments resolve; the link opens in a private window |
| Product designer | FigJam | Turn a sketch into a handoff | A rough flow | An SVG and a PNG of one frame in the design doc | The files open elsewhere and match the board |
| Anyone sketching | Excalidraw, tldraw | Draw a quick architecture diagram during a call | A blank board | An SVG pasted into a README or doc | Text stays text in the SVG; transparent background works |
| Anyone sketching | Excalidraw | Bring an old Excalidraw sketch over | A `.excalidraw` file | The sketch on a Concord board, editable | Shapes, arrows and text land in place (Expected) |

Real devices and outside services: a pen tablet (iPad with Apple Pencil or a Surface pen) for pressure, palm rejection and pinch zoom (owner tests); two real accounts on two machines for live cursors and conflicts (tester); a projector or second screen for Present (owner); a trackpad for two-finger pan.

Won't do: video or voice calls inside the board (the app says "Start the call in your usual app; paste the board link in the invite"); third-party app integrations like Jira cards; anonymous guests editing without an account (signed-out people get view links only). Payments wait: no paid plans, paid templates or template sales while money work is off.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Any · draw | Canvas tools | Must | select, pan (Space-drag, two fingers), zoom 10–400% with fit and zoom-to-selection; pen with pressure, highlighter, eraser; rectangle, ellipse, diamond, line, arrow, text, sticky; colour, stroke, fill, font size; multi-select, group, lock, align, distribute, z-order; undo and redo 100 steps; copy and paste across boards | 8 sticky colours, 5 stroke widths | one scene through `ops-apply` | draw 20 of every kind, undo all, redo all, reload: identical |
| Sketch · connect | Connectors | Must | straight, elbow, curved; snap to shape sides; stay attached when moved; label; arrowheads at either end | none | `connector-*` as scene elements | move a shape; its three connectors follow |
| Organize · frames | Frames | Must | named, resizable, children move with the frame, frame list with jump-to | none | `frame-*` | move a frame; its 12 stickies move with it |
| Facilitate · start | Templates | Must | preview, insert into the open board beside existing work, or start a new board | 12: retro, brainstorm, SWOT, journey map, mind map, crazy 8s, flowchart, user story map, affinity map, impact/effort 2x2, icebreaker, moodboard | `templates-list`, `template-load` | each inserts, is editable and survives reload |
| Facilitate · live | Live cursors and sync | Must | named cursor per person in their colour, follow a person, bring everyone to me, remote edits shown within 300 ms, offline edits merge on reconnect | none | `ops-apply`, `ops-since`, `presence-ping`, `broadcast-cursor` | two accounts edit one sticky; both end with the same text; no element lost |
| Facilitate · timer | Timer | Must | start, pause, add a minute, seen by all, chime off by default | none | `timer-*` | started on one screen, counting on the other |
| Facilitate · vote | Dot voting | Must | dots per person set by the facilitator, anonymous or open, limit to a frame, close the vote, ranked results | none | `vote-cast`, `vote-tally` (one ledger) | six voters with three dots each: tally is 18, never more |
| Facilitate · cluster | Group stickies | Expected | drag into groups, suggested clusters to accept or reject, group labels | none | `ai-cluster-stickies` | 20 stickies: each suggested once |
| Review · comment | Comments | Must | pinned to an element or a point, threads, @mention, resolve, open-only filter | none | `comments-*` | a commenter can comment but not move anything |
| Share · people | Permissions | Must | owner, editor, commenter, viewer by username; change and revoke; revoke drops them from the live room | none | `board-grant`, `board-revoke`, `board-access` (commenter to build) | a viewer calling every write action directly is refused each time |
| Share · link | View link | Must | view link that works signed out, expiry, revoke | none | to build, from `studio-share-links.js` | revoked link shows "This link was turned off" in a private window |
| Present | Present mode | Must | frames in order, arrow keys, laser pointer, hide tools, viewers follow | none | `presentation-build` | five frames present in order on a second account |
| Out · export | PNG, SVG, PDF | Must | whole board, one frame or the selection; scale 1–4x; transparent background for PNG and SVG; PDF one page per frame | none | `export-raster-plan`, `render` | SVG matches in a browser; PDF page count equals frame count |
| In · images | Images and files | Must | drag, drop and paste; real upload with a size cap; link cards for URLs | none | `embed-*`, `POST /api/artifact/upload` | a 10 MB photo lands; the next save stays under 50 KB |
| Out · Board | Send stickies to Board | Expected | pick board and column; one card per sticky with its text; link back to the board | none | to build, through Board's `card-create` | five stickies make five cards |
| Holds up · scale | Performance | Must | viewport culling, a spatial index for hit-testing, ops instead of whole-board saves | none | client render, `ops-apply` | 2,000 objects pan and zoom at 60 fps on a 2020 laptop; 10,000 open in under 3 s (measured) |
| Keep · versions | Version history | Expected | named versions, restore, who changed what | none | `snapshot`, Keep DTU | restore yesterday's version on a fresh load |
| Find · search | Search the board | Expected | text in stickies, shapes and comments; jump to each hit | none | client | finds a word on sticky 300 of 400 |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR: not The Cork Wall (cork, index cards, pushpin red), not The Atelier (linen canvas, cadmium orange), not The Light Table (backlit disc), not The Calc Pad (green grid pad), not The Notebook (graph paper).

**A. The Marker Tray (recommended).** A wall-to-wall white enamel whiteboard in a workshop room, with a brushed aluminium tray along the bottom holding the markers, the eraser, a box of round magnets, a pad of sticky notes and a strip of dot stickers. The tray is the toolbar and the board is the canvas. Erased marks leave a faint grey ghost, like a real board that has been used all week. It fits every role: the facilitator's room, the designer's wall, the engineer's quick sketch.
- **Signature: the dot sheet.** Each person holds a strip of round dot stickers, as many as the facilitator set. A dot lands on a sticky only when the server records that vote, and the strip loses that dot at the same moment. When the facilitator closes the vote and the server returns the tally, the winners get circled in facilitator green. Nothing lands on a click alone.
- **Palette family:** gloss enamel white with a grey ghost haze, brushed aluminium frame and tray, the classic dry-erase inks (black, blue, red) for content, each person's cursor as a marker in their own colour, and facilitator green as the only action colour.
- **Type:** Patrick Hand for board and frame names (a clean marker hand, titles only), Wix Madefor Text for controls, M PLUS 1 Code for counts, zoom, the timer and coordinates.
- **Check at pitch:** facilitator green against The Departure Board's signal green, The Galley's proofing green, The Reading Room's lamp green and Daily's moss green (pitched in parallel); keep it a bright kelly marker green that only ever sits on white enamel, never on a dark or paper panel. The hand-lettered titles sit near The Cork Wall's Reenie Beanie and The Calc Pad's Architects Daughter; Patrick Hand is rounder and cleaner and stays on titles.

**B. The Easel Pad.** A workshop room with flip-chart sheets torn off and stuck around the walls; each frame is a sheet and the infinite canvas is the room. Signature: a sheet tears off the pad and goes up on the wall when the server saves a new frame. Risk: paper sheets on a wall sit close to The Cork Wall's pinned cards, and big ruled paper close to The Calc Pad.

**C. The Glass Wall.** A frosted glass partition in a studio office, written on with bright liquid-chalk markers in a dim room. Signature: a stroke glows briefly as it arrives from another person through the server. Risk: bright ink on dark glass reads like ConKay's workshop HUD and the platform's current neon look, which is what the redesign moves away from.

## 4. First ten minutes and defaults

First open with no boards: "Start with a template or a blank board." Tiles for Retro, Brainstorm, Flowchart, Mind map and Blank; nothing is created until one is picked. With boards: the last board opens where its view was left.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New board from a template | "Retro, 17 Dec" (template and date) | template frames | top of the board list, opened | the first frame, zoomed to fit |
| New blank board | "Untitled board" | empty | top of the board list, opened | the sticky tool, title editable |
| New sticky (S, or double-click) | empty | yellow sticky | at the pointer, or the centre of the view | the sticky, typing open |
| New shape from the tray | none | the shape picked | where it was drawn or dropped | the shape; typing adds a label |
| New frame (F) | "Frame 1", "Frame 2" | frame | around the selection, else the centre of the view | the frame name |
| Insert a template into a board | the template's name | frames | right of the existing work; the view moves to it | the template's first frame |
| Paste or drop an image | the file name | image, uploaded | at the pointer | the image |
| New comment (C) | none | pinned comment | where clicked | the comment box |
| Start a vote | "Vote, 3 dots each" | on this frame or the whole board | vote bar at the top | the vote settings |

Empty states: board list: "No boards yet. Pick a template or start blank." Shared with me: "Boards people share with you show up here." Comments: "No comments. Press C and click anywhere." A vote with no stickies: "Add stickies to vote on." Export on an empty board: "Nothing on the board to export yet."

Selection rules: the view never moves because someone else edited; Follow is opt-in and shows whose view you follow. What you just made stays selected and on screen. Undo undoes only your own changes. Typing in a sticky or comment never triggers tool shortcuts, and Space pans; it never toggles a focused control.

Noise: while a board is open, the site music bar and install banner stay out of the canvas, toasts sit outside it, and the timer chime is off until turned on.

## 5. Data, in and out, edges

Save: a busy workshop board holds 500 to 2,000 objects with 6 to 15 people, and a vote produces several writes a second. Save by op (one small op per change), never the whole board; images are uploaded files linked by id. Targets to measure before build: a typical op under 2 KB, a 2,000-object scene under 1 MB, and the request rate of 12 people with cursors and presence against the server's admission limits. When the server is busy, ops queue locally, retry with backoff, and the strip says "Saving, 12 changes waiting" calmly. Old data: boards from both old stores (DTU boards and domain boards) migrate into one; a test opens a board saved by each old path.

| In / out path | Round-trip test |
|---|---|
| PNG of the board, a frame or the selection | pixel size equals the plan; the receipt rides in the PNG text chunk |
| SVG | opens in a browser and in Inkscape; text stays selectable |
| PDF, one page per frame | page count equals frames; prints on A4 and Letter |
| `concord-whiteboard/v1` JSON export and import | import into a fresh account; element and comment counts match |
| `.excalidraw` import (Expected) | shapes, arrows and text land in place |
| Images in by drag, paste or upload | same pixels after reload; over the cap is refused in words |
| View link | opens signed out in a private window; after revoke it says it was turned off |
| Send stickies to Board | cards appear in the chosen column with each sticky's text |
| Keep, and Send to Concordia | the kept version reopens; the blueprint path keeps its traversal guard |

| Job | Edge case | Test or reason |
|---|---|---|
| Live | two people edit the same sticky at once | the higher clock wins; both screens show the same text |
| Live | someone is offline for five minutes mid-edit | ops queue and merge on reconnect; their cursor greys out |
| Live | the server restarts mid-session | participants rejoin the live room without being refused |
| Vote | six people close or cast at the same moment | tally counted once on the server |
| Share | a viewer calls each write action directly | refused with the reason, nothing written |
| Share | the owner revokes someone during a session | they drop from the room within seconds |
| Scale | a 10,000-object board | opens under 3 s; culling keeps pan smooth |
| Export | a board wider than 16,384 px at 4x | scale drops with a note, or export by frame |
| Images | a 30 MB photo or a dropped PDF | refused in words, or becomes a file card |
| Undo | undo after someone else moved the same shape | only your own change is undone |

## Build plan

1. Owner picks the identity and confirms Whiteboard and Board stay two apps.
2. Close the first six fix-before-ship items (op log keeps the base scene, shared-board id check, view-only refusal on every write, timer membership, names from the session, live room reads the ACL and normalizes participants), each with an adversarial test.
3. One store: migrate DTU boards and domain boards into one record with ops as the write path; frames, connectors and embeds become scene elements; one vote ledger; one sharing model (owner, editor, commenter, viewer) plus revocable view links.
4. One canvas: the Studio canvas gains live sync, cursors, comments, votes and the timer. Remove the side-panel canvas and the Arrangement and Tools tabs; Moodboard becomes a template.
5. Images through artifact upload; viewport culling and a spatial index; measure 2,000 and 10,000 objects.
6. Twelve templates insertable into an open board; Present with follow; export of board, frame or selection with one PDF page per frame.
7. Send stickies to Board; correct the `lens-status.ts` merge targets; rewrite `whiteboard.md` without the self-graded parity.
8. Builder walk at 390, 1280, 1440 and 1920 px with a pen tablet, then a role walk: a facilitator running a six-person retro on real accounts.

Reuse: the domain board store with trash and duplicate; the platform ACL wiring (`artifact-acl.js`); `ops-apply`, `ops-since` and `foldOps`; presence and reactions; frames, elbow-routed connectors and embeds; comments; the timer; `export-raster-plan` with `buildExportSvg` and `pngWithReceipt` (kept once, not twice); the AI cluster, summarize and generate actions with their source labels; `board-export-json` and the Workbench JSON import; `studio-share-links.js` and animation's `share-create`, `share-get`, `share-revoke` for view links; Board's `card-create` for Send to Board; the SSRF guard behind `vision` for link titles.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
