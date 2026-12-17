# Concord Chat lens: user walk and fix list

Dec 17, 2026 · Dutch

## Bottom line

Chat’s answers are already good: live streaming, real web sources, correct math, and AI edits that actually land in Canvas. What holds it back from top tier is everything around the answer: trust gaps, features buried in a drawer, and site chrome that crowds the notebook.

The five fixes that would move it most:

1. **Make the privacy promise true or change it.** Brain mode says nothing ever reaches an outside AI provider, while chat itself says it runs on Kimi from Moonshot AI.
2. **Make Stop actually stop.** The reply keeps generating on the server and appears after a reload.
3. **Clear the chrome off the Chat page.** A wrong “Data tier: Live” banner, 8 other lens tabs, an install banner, a music bar and a help bubble cover the notebook and the composer.
4. **Tie sources to claims.** Add numbered markers in the text, and show the sources the answer actually cites, not a different list in the margin.
5. **Bring Canvas, Run and Image out of the Studio drawer** and give them a real chart, a formatted preview and a live refresh.

Tested on concord-os.org as the Conclaude account, at 1440, 1920 and 500 pixels wide (the narrowest the test browser allows), against LENS\_ASSEMBLY\_LINE.md.

## Roles and jobs walked

Each job had to end with something the person could take outside the app.

| Role | Job | What worked | Where it fell short |
| --- | --- | --- | --- |
| Nursing student | Two-part question (how beta blockers work, plus 3 citable sources) | Both parts answered, streamed live, Web Search shown in the margin with 5 sources | No inline \[n\] markers; the 3 cited links differ from the 5 in the margin; one source dated “December 17, 2025” that I could not confirm; no PDF or Word export for a paper |
| Nursing student | 1,500-word study guide, then pressed Stop | Stop cleared the screen and put the prompt back in the composer | The server kept writing; the whole guide appeared after reload, with no “stopped” mark |
| Bakery owner | Write a flyer in Canvas, then ask Chat to rewrite it | Chat’s canvas-update really changed the document (76 to 328 characters) | The open Canvas panel never refreshed; the list still said “0 chars · 0 rev”; the result is raw markdown in a plain text box with no preview, formatting or export |
| Shop owner | Six months of sales: average, growth per month, a chart | Every number was right; the table looked good in the notebook | The “chart” is ASCII bars in a code block; the margin showed 12 evidence chips, 4 of them failed Compute calls with red marks |
| Analyst | Run code on data | A Run tab exists | It is a JavaScript-only box with a 1.5 second limit, no files, no Python and no link to the conversation |
| Anyone | Reload, copy, export, find old chats | Transcript survives reload; Copy shows a toast and a check; Export Markdown downloads | Options menu stays open after an action; no share link for someone signed out; the conversation list is hidden at 1440 behind a button |

Test data I left on the live site, all private: one conversation that starts “I’m a nursing student” (8 entries) and one canvas called “Bakery flyer test”. Nothing was posted publicly and no settings were changed.

## Ranked fix list

Three blockers, eight that slow a pro, seven polish items, in the order I would hand them to the builders. Grades follow stage 8 of the assembly line.

| # | Fix | Grade | What I saw |
| --- | --- | --- | --- |
| 1 | Make Brain mode’s privacy promise match reality, or reword it | Blocker | Settings says “Nothing you do here ever reaches an outside AI provider. No exceptions.” Chat’s own reply says it runs on Kimi from Moonshot AI. |
| 2 | Make Stop end generation on the server, and mark a stopped entry | Blocker | After Stop, the full 1,500-word reply appeared on reload. |
| 3 | Free the composer on phones | Blocker | At 500 px the help bubble sits on the Send button, and top bars, install banner and bottom nav leave about half the screen for the notebook. |
| 4 | Strip site chrome from Chat | Slows a pro | Wrong “Data tier: Live” banner, 8 other lens tabs, a second share/Export strip, install banner, music bar over the user menu and the composer, toasts behind the player. |
| 5 | Tie each claim to its source | Slows a pro | No \[n\] markers; the body cites 3 links, the margin lists 5 others. |
| 6 | Refresh Canvas live when Chat edits it | Slows a pro | Edit landed, panel stayed old, list said 0 chars and 0 revisions. |
| 7 | Draw real charts | Slows a pro | “Draw me a chart” gave ASCII bars in a code block. |
| 8 | Real code interpreter | Slows a pro | Run is JavaScript only, 1.5 s, no files, no Python, not connected to the chat. |
| 9 | Bring Canvas, Run, Image and Voice out of the Studio drawer | Slows a pro | The drawer covers the Answer-as picker and Send; the Image tab is cut off at the edge. |
| 10 | Show only useful evidence | Slows a pro | 12 chips on one answer, 4 of them failed Compute calls with red marks, plus duplicates. |
| 11 | Add a signed-out share link and PDF or Word export | Slows a pro | Options menu has JSON, Markdown and copy, but no link a classmate could open. |
| 12 | Clear the composer on send; give the “Working on it” bubble an entry number in the notebook style | Polish | Sent text stays greyed in the box; the bubble is a rounded card with a robot icon outside the margin. |
| 13 | Render previews as plain text in the conversation list and fix the count | Polish | Preview shows raw \*\* markdown; “3 messages” for one question and one reply. |
| 14 | Close menus after a pick; give the + menu a solid background | Polish | Options and + menus stay open; + menu paints see-through over text at first. |
| 15 | Keep the newest entry in view | Polish | At 1920 the last entry sat under the composer, and after one reply the view landed on blank paper. |
| 16 | Make message actions bigger and darker | Polish | Copy, read aloud, regenerate and the rest are tiny and faint (ticket FIX-chat-013 too). |
| 17 | Show the mic by default where the browser supports it | Polish | Voice mode is off until you find a toggle in the Studio drawer. |
| 18 | Use the wide-screen space | Polish | At 1920 the notebook column stays about 650 px with a large empty right side. |

## What Chat needs visually

The Notebook identity works where it is used: graph paper, the red margin rule, red entry numbers, serif answers and the Evidence column read as one designed thing, and tables look good in it. The work now is carrying that identity into every part of the page.

- **One frame, not three.** The dark site shell, the green data-tier strip and the cream notebook fight each other. On /lenses/chat, hide the lens tabs, the data tier, the extra share strip and the install banner, and let the notebook run edge to edge under a single slim header.
- **Notebook-style in-progress state.** Replace the rounded “Working on it” card and robot icon with the next red entry number and a handwritten “writing…” line in Kalam, inside the margin.
- **Chat Studio in the notebook’s clothes.** The drawer uses generic white panels and coral tabs. Restyle it as pinned pages or index-card tabs from notebook.css, and make it push the notebook over instead of covering the composer.
- **Charts drawn on the graph paper.** The grid is already there. Render chart answers as ink-style SVG on that grid, using the --nb-\* colours, instead of ASCII bars.
- **A real Canvas page.** Show the document as a typeset page with a markdown preview and a Revisions strip, not a grey text box.
- **Footnote-style sources.** Small red superscript numbers in the text that light up the matching card in the margin.
- **Quieter evidence.** Group tool calls into one “Worked it out” card that opens on tap, hide failed attempts, and keep web sources as the visible cards.
- **Readable controls.** Message actions at least 44 px tall on touch and dark enough to pass contrast; an entry’s actions shown on hover or focus.
- **Use the width.** At 1440 and above, show the conversation list as a left “table of contents” and widen the reading column to about 760 px.
- **Motion with restraint.** A short ink-in when an entry lands, a page-turn on New conversation, and nothing at all when reduced motion is on.

## The five 3D and UI skill repos

Only one repo fits Chat directly: cloudai-x/threejs-skills, for the 3D models Chat already shows. Chat is a reading and writing surface, so heavy WebGL in the main transcript would cost battery and frame rate without helping anyone finish a job. Concord already ships three 0.187, React Three Fiber 9.8, drei 10.7, GSAP 3.15 and framer-motion, and the chat folder already has a MeshArtifactView component for 3D output.

| Repo | License | Fit for Chat | Where it would help |
| --- | --- | --- | --- |
| [cloudai-x/threejs-skills](https://github.com/cloudai-x/threejs-skills) | MIT | Good | Targets Three r186 and R3F 9.8, which matches Concord’s versions. Its loaders, asset-pipeline, interaction and performance skills fit MeshArtifactView: orbit, raycast labels, Draco or KTX2 loading, and keeping a 3D answer cheap to render. |
| [Moh4696/open-3d-skills](https://github.com/Moh4696/open-3d-skills) | MIT | Partial | Its site-check skill (frame time, draw calls, blank canvases, reduced motion, three sizes in Chromium and WebKit) suits Chat’s stage 7 and 8 checks. Exploded-view could serve 3D answers. Scroll films and cursor rigs don’t fit a chat. |
| [MengTo/Skills](https://github.com/MengTo/Skills) | MIT | Small | The 14 hand-drawn SVG illustration skills could make starter-card and empty-state art that matches the Notebook. Optimize Web Animations is useful. The 3D showpieces (water, particle dissolve, glass) belong on a landing page, not in Chat. No accessibility notes. |
| [struqapp/struq-design](https://github.com/struqapp/struq-design) | MIT | No | Built for cinematic marketing sites with GSAP, Lenis and WebGL heroes. Its audit mode and static fallbacks for phones are good ideas, but its optional MCP sends the brief to struq.app. The project has 1 star. |
| [sickn33/agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills) | MIT code, CC BY 4.0 writing, imported skills carry their own terms | Small | I found no “3d-ui” skill at skills/3d-ui. The closest is skills/3d-web-experience (imported under Apache 2.0), a general guide to Three.js, R3F and Spline with fallbacks and performance. It overlaps cloudai-x and adds little for Chat. |

All five are read-only findings from their public GitHub pages; nothing was installed or run. Card tilt on the four starter index cards is the one small 3D touch I would add to Chat itself, done with CSS transforms rather than WebGL, and switched off for reduced motion.

## Old tickets rechecked

Four of the open chat tickets look fixed on the live site and can be closed after a builder confirms. One is only half fixed.

| Ticket | What it said | What I saw on Dec 17 |
| --- | --- | --- |
| FIX-chat-001 (high) | Replies don’t render live | Fixed: replies streamed in as they were written. |
| FIX-chat-002 (high) | Transcript blank or stale after reload | Fixed: all entries came back after two reloads. |
| FIX-chat-004 | Stop shows “signal is aborted” and the reply persists | Half fixed: no error now, but the reply still completes and persists. |
| FIX-chat-012 | Copy gives no feedback | Fixed: toast plus a check mark. |
| FIX-chat-005 | Mic-looking button opens ConKay | Not seen: no such button in the composer now. |
| FIX-chat-013 | Tap targets under 44 px on phones | Still open: message actions are small at every width. |

Not checked this round: rename persistence (003), delete confirmation (008), dark-theme contrast (009), read-aloud stop (010), shadow “AI:” DTUs in the vault (011), Thread Summarize (014), the Memory, GPTs, Share and Image tabs, and a true 390 px phone width.

## Sources

- Live walk of concord-os.org/lenses/chat on Dec 17, 2026, signed in as Conclaude.
- ConcordDev/concord-cognitive-engine at commit cab41a276: docs/lens-specs/chat.md, audit/fix-list/fix\_tickets.jsonl.
- The five repos’ GitHub pages, linked in the table above.
- LENS\_ASSEMBLY\_LINE.md from the Concord docs folder in this project.
