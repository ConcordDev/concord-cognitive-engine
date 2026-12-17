# Code lens (Proof): user walk and fix list

Dec 17, 2026 · Dutch

## Summary

Proof works end to end for a new project, but a working developer hits four blockers before it can be their daily editor. I built a small TypeScript project with a deliberate bug. A failing test caught it, the agent fixed it with a correct one-line diff, and the seal turned to PROVED 5/5. That loop is the best thing in the lens.

The four blockers, in order:

1. **Imported repos can’t run.** A real public repo’s tests fail with `require is not defined`. There’s no npm install, no CommonJS and no mocha.
2. **Code can’t leave except by a GitHub push.** Export offers only Concord’s generic JSON/CSV bundle. There’s no zip and no download of the files.
3. **The editor is boxed in by site chrome.** The Live banner, sub-nav, footer, Install banner and music bar take most of the screen. At 1440×813 the editor gets about 370–550px of height, and the page scrolls.
4. **Scratch save can lose work.** Ticket FIX-code-001 (high) is still open. The save returns 422 while the screen says saved.

None of the five 3D skill repos fixes any of these. Two are worth borrowing small pieces from, and that’s covered further down.

The spec’s “\~98% of Cursor’s surface” is self-graded. This walk suggests real parity is much lower for anyone bringing an existing project.

## Who I walked as

I used the Conclaude account on concord-os.org and took three roles. I worked at 1440×813 and at 500×844, the narrowest width this browser allows.

| Role | Job | Where it ended |
| --- | --- | --- |
| Developer starting fresh | New TypeScript project, write a small todo module and a test, find and fix a bug, review, push | Reached PROVED 5/5. I stopped at Push because the project isn’t linked to GitHub, and I didn’t connect one |
| Maintainer bringing a repo | Import a public repo (jonschlinkert/is-odd), run its tests, make a change | Blocked: the tests can’t run in the browser runner |
| Developer on a smaller screen | Same loop on a narrow window | Cramped: the editor is about 330px tall and the dock output sits under the banners |

I checked the lens against the assembly line’s finished-product checklist: users, depth, first run, in and out, holds up, feels right and record. The ranked list below uses its three grades: Blocker, Slows a pro and Polish.

## Ranked fix list

The list has 19 items: 4 Blockers, 10 that slow a pro, and 5 polish. Each one says what I saw, then the fix.

### Blockers

1. **Imported repos can’t run (Depth).** I ran test.js in is-odd and got `exit 1 · ReferenceError: require is not defined`, with a raw blob: stack trace. The runner rewrites tests to node:test and runs one ES-module file. It has no npm install, no CommonJS and no mocha or jest. Before a change, ⌘⇧↵ does nothing visible. Fix: support CommonJS, resolve dependencies from package.json (a server sandbox or a WebContainer-style runtime), and map mocha/jest `describe`/`it` to the harness. Let tests run on an unchanged import so a maintainer sees the starting state.
2. **No way out but GitHub (In and out).** Export shows only “Export as JSON (Full DTU bundle)” and “Export as CSV (Tabular data)”. Fix: add “Download project as .zip” and a single-file download, and hide the generic DTU exports in this lens.
3. **The editor is boxed in (Feels right).** On the editor page you see the “Data tier: Live. Real, polled live from an external source.” banner, which is wrong for a code project. You also see the Debug/Database/Repos/Quality/Legacy sub-nav, the site footer, the Install Concord banner and the music player bar. The whole page scrolls, so the header scrolls away. Fix: a full-height IDE layout with no page scroll, no footer and no Live banner in this lens, the Install banner suppressed, and the music bar collapsible.
4. **Scratch save can lose work (Holds up).** FIX-code-001 is still open: “Save script” sometimes returns 422 “symbol or position required” while the UI shows saved. Fix: show saved only after the server confirms, keep a local copy until it does, and close the ticket with a re-walk.

### Slows a pro

5. **Test failures are hard to act on.** The failure said “AssertionError: expected 0 to strictly equal 1” with no line number, no stack and no jump to the line. Program stdout was mixed into the test output. Fix: show file:line with a click-to-jump, an expected/actual diff, and separate program output from test results.
6. **No path from a failure to a fix.** A failing test offers no “Fix with agent” or “Explain”. Typing the request into the Agent pane worked well. Fix: a one-click action on each failure that opens the agent prefilled with the test, the error and the file.
7. **Accepting an agent change doesn’t run the proof.** The diff said “Not run yet: accept it, then the proof runs it.” After Accept, Tests only went stale and I had to run them by hand. The Agent tasks list also kept showing “running” long after. Fix: auto-run the affected checks on accept, or change the copy, and clear finished tasks.
8. **Ghost text guesses wrong.** It fired on nearly every keystroke, once duplicated line 1, and suggested `.completed` fields that don’t exist on `Todo`. Fix: ground completions in the TypeScript service’s types, and debounce them.
9. **Review can be rubber-stamped.** Pressing r six times marked all six files read in about 2 seconds. There are no comments or line notes. Fix: require scrolling through a diff or a minimum dwell before marking it read, and add line comments that travel with the push.
10. **5/5 when nothing was proved.** A fresh import shows “5/5” in the header while the ledger says “Nothing to prove yet” and every check is N/A. Fix: show “—” or “0 to prove” when all checks are N/A.
11. **The Push button names someone else’s repo.** On the import it reads “Push to jonschlinkert/is-odd”, a repo the user can’t write to, with no fork explanation. Fix: detect that write access is missing and offer “Fork and push”.
12. **Trending on GitHub is unfiltered.** The start page listed repos like all-uncensored-ai next to crypto-trading bots. Fix: curate the list, filter by language and licence, or drop it for “Recent projects” and templates.
13. **History and the ledger disagree.** History said 2 files changed while the proof ledger counted 6. Fix: use one source of truth for the change set.
14. **Export won’t close with Escape.** The Export popover stayed open over the seal and its Close button sat outside the viewport. Fix: Escape and click-outside to close, and keep it inside the viewport.

### Polish

15. **Outline is noisy.** It lists object properties and callbacks, labels imports as `typ`, and on JS files says “typescript” and shows `<unknown>`.
16. **“an empty project”.** The header says this even when the template’s files are there.
17. **Selection doesn’t follow a new file.** After New file, the tree highlight and Outline stay on the previous file.
18. **Project rows show no proof state.** The Projects list could show each project’s seal or count.
19. **The template has no test script.** The TypeScript starter’s package.json has no `test` entry, and the ledger starts at 2/5.

Three tickets marked fixed-pending-verify need a re-walk on a phone: FIX-code-004 (no Tab escape from the editor), FIX-code-005 (Settings ignores Escape) and FIX-code-006 (search input behind the bottom nav at 390px). FIX-code-002 (scratch scripts can’t be named or deleted) and FIX-code-007 (Lighthouse 76, 874 KiB unused JS) are still open.

## What already works well

These parts are already at a pro level, so the builders should keep them:

- **Agent diffs:** “Fix the bug in src/todo.ts” came back in about 4 seconds with a correct one-line diff, syntax-checked, to accept or discard.
- **The seal:** reaching PROVED 5/5 with the lime stamp is a real signature moment. It gives you a reason to finish the loop.
- **Honest states:** Run and Tests go STALE after an edit instead of staying green.
- **Review signals:** change risk, cyclomatic and cognitive complexity and imports per file, labelled “inform, never gate”, with a j/k/r keyboard flow.
- **Command palette:** proof-centred commands with their shortcuts shown. Push greys out when it can’t run.
- **Import speed:** a public repo pulled in about 4 seconds and showed its branch in the header.

## Visual needs

The Proof identity in the redesign playbook is right: calm and keyboard-first like Zed or Linear, ink-graphite with lime used only for “proved”, and Geist / Geist Mono. Most of what’s needed visually is taking things away, not adding them.

1. **Give the editor the screen.** In this lens, remove the page scroll, footer, Live banner and sub-nav, and collapse the music bar to an icon. A pro expects the editor to fill the window, with the dock resizable.
2. **Narrow widths.** At 500px the ledger hides behind a 5/5 chip and the banners cover the dock. Use a tabbed layout: Editor, Proof and Output as tabs, one at a time, with nothing pinned over them.
3. **Diff room in Review.** The agent pane stays open and squeezes the diff. Close side panes when Review opens, and offer split or unified diffs.
4. **Failure styling.** Put a coral gutter mark on the failing assertion’s line, matching the removed-line notch, so a failure is found by eye.
5. **Start page and empty states.** This is the one place a richer visual fits. A quiet animated seal that assembles its five segments could replace “Trending on GitHub” as the first thing a new user sees.
6. **The seal moment.** A short, one-time ring-close animation and the stamp landing when 5/5 is reached, under 600 ms, skipped under reduced motion.
7. **Consistency check.** Outline labels (`typ`, `<unknown>`), the “· typescript” tag on JS files and the toast hidden behind the Install banner all read as unfinished. Fix those before adding new visuals.

## Do the five 3D skill repos help?

None of them fixes a blocker. Each one is built for 3D landing pages, games or video, not for an editor. Two have small pieces worth borrowing. I read the public README or registry page for each and installed nothing. GitHub’s own API wasn’t open to me, so the licences come from those pages.

| Repo | What it is | Licence | Use for Proof |
| --- | --- | --- | --- |
| [MengTo/Skills](https://raw.githubusercontent.com/MengTo/Skills/main/README.md) | About 200 SKILL.md playbooks, mostly landing pages, Three.js scenes, games and video | MIT | Borrow **no-ai-design-slop** and **audit-ai-design-slop** for the builders’ style pass, and **optimize-web-animations** for the Lighthouse ticket. Skip the 3D scenes |
| [Moh4696/open-3d-skills](https://skillsmp.com/creators/moh4696/open-3d-skills) | 9 skills for 3D and animated sites (the post said 8) | MIT (exploraX, 2026) | Borrow **site-check**: headless Chromium and WebKit at phone, tablet and desktop widths, reporting frame time, errors and layout overflow. That matches the assembly line’s builder walk. Skip the rest |
| [cloudai-x/threejs-skills](https://tessl.io/registry/skills/github/cloudai-x/threejs-skills) | 13 Three.js skills: R3F, shaders, post-processing, raycast picking | None shown on the [registry page](https://awesome.ecosyste.ms/projects/github.com%2FCloudAI-X%2Fthreejs-skills) | Only if you build a 3D view, such as a project dependency graph. With no licence shown, don’t copy from it until the repo’s LICENSE is checked |
| [sickn33 3d-ui](https://www.skillsdirectory.com/skills/sickn33-3d-ui) | CSS and native card tilt and perspective tricks | [MIT](https://claudeskills.info/zh/skills/sickn33/agentic-awesome-skills/3d-ui/) | Not a fit. Tilt fights a calm editor, and the skill has no reduced-motion guidance |
| struqapp/struq-design | WebGL, GSAP and Lenis landing pages | Unknown | I couldn’t find a public copy. Lenis smooth scroll would also fight an editor that shouldn’t scroll |

Where 3D could fit later: the start page’s empty state and the seal animation, built flat in SVG or CSS first. A WebGL scene in the editor itself would cost load time on a page that already scores 76 on Lighthouse.

## Not tested, and test data left behind

I ran out of time for these, so they need a second walk: search and replace, the Library pane, a Fix pipeline plan, the Python runner, rename and delete, reload persistence, widths 1280 and 1920, the Tab-escape keyboard check, and a real 390px phone. I didn’t use publish or share, didn’t connect GitHub and didn’t push.

Two throwaway projects remain in the Conclaude account and can be deleted: **proof-walk-todo** (the TypeScript todo test) and **is-odd** (the import of the public repo jonschlinkert/is-odd). I made no changes to the Concord repo.
