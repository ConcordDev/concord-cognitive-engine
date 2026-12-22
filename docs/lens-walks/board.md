# Board lens walk: what it needs to be top tier

Dec 17, 2026 · Dutch

## Summary

Board works for a person running their own list, but it is not yet a Trello a team lead would move to. The core loop works on desktop and saves: make a board, add cards, set a due date, tick a checklist, drag work to Done. Rules fire, and the Flow panel exists. What stops a pro is mostly what the spec says is already there.

**Top 3 blockers**

1. **No way to make labels, covers or custom fields.** The server has all three, but no screen calls them. The label picker on a card and the label filter only appear once labels exist, so a new user never sees them. The spec claims about 95% of Trello.
2. **Phone use is close to impossible.** At narrow width the board starts more than halfway down the screen, and the install banner and bottom nav cover the rest. You see about one card.
3. **First open is an empty “My tasks” page.** There is no starter board, template or sample cards, so a new team lead has to guess where to begin.

**Visuals in one line:** keep the cork wall, but give the board title room, put real colour on cards through labels and covers, and take back the bottom of the screen from the site chrome.

**Skill repos in one line:** Moh4696’s site check (widths and keyboard) and MengTo’s design review help here. cloudai-x, struq and sickn33 don’t fit a task board.

## Roles and jobs walked

Walked live on concord-os.org on Dec 17, 2026, signed in as Conclaude, at 1440 by 813, then 500 wide and 1920 wide.

**Role: a small team lead launching a café’s website, the way they would in Trello.** The job end to end: make a board for the launch, list the work, give each card a date, an owner, notes, a checklist, a link and a file, talk on a card, move work along, set a rule for finished work, see how the team is doing, and invite a teammate.

What happened, step by step:

- **First open:** lands on “My tasks”, empty. No starter board or template. The page banner says “Data tier: Live. Real, polled live from an external source,” which is wrong for a personal task board.
- **Make a board:** works. It seeds To Do, In Progress and Done, with views Wall, Timeline, Table and BGG.
- **Add cards:** the add box stays open for quick entry, which is good. Pasting several lines made one card with line breaks in the title. Trello offers to split them into cards.
- **Card back:** title, due date (date only), one owner, notes, one checklist, links, files, comments, history, save as template, archive, delete. No labels, cover, custom fields, priority, start date, due time, reminder, extra owners or watchers.
- **Notes:** plain text. Markdown like \*\*bold\*\* shows as typed. Once, notes typed together with a due date change were lost.
- **Comments:** post fine. “`@Conclaude`” is plain text: no picker and no notice to the person.
- **Files and links:** both attach. Upload needs a second click after choosing the file.
- **Moving work:** drag between columns works on desktop. The keyboard keys \[ and \] move a card one column, then focus drops to the page, so a second press does nothing.
- **Rules:** “When a card is moved into Done, tick the whole checklist” saved and ran when I dragged a card in. The card’s checklist went to 1/1.
- **Flow panel:** shows Done 2/3 and “1 in progress” while In Progress held 0, and shows 0 cards in Done while Done held 2.
- **Timeline view:** read-only strip. One dated card shows; no drag, no start dates.
- **Table view:** read-only. The Labels column is always empty. Due dates match the card.
- **BGG view:** “BoardGameGeek is unreachable right now.”
- **Share:** invite by exact username only, with Viewer, Editor or Admin. A made-up name gives “no one is called …”. Real sharing needs a second account, which I didn’t make.
- **Export:** JSON and CSV. No import from Trello.
- **Widths:** at 500 wide the board is nearly hidden. At 1920 wide the board title is still cut off.

## Ranked fix list

### Blocker

1. **Labels, covers and custom fields have no screen.** Add a label manager on the board (name and colour), a cover picker and a custom-field editor on the card. The server already has label-create, card-set-cover and the custom-field calls; the frontend never calls them. Show the label picker even when the board has no labels yet.
2. **The board can’t be used on a phone.** At 500 wide the boards list stacks on top and the board starts around 570px down; the install banner and bottom nav cover what’s left. Collapse the boards list into a menu, put the board first, and let one column fill the screen with a swipe between columns.
3. **No first-run path.** Open on a starter board (or a choice of 3 templates: project launch, weekly team work, content plan) with a few sample cards that show dates, checklists and owners.
4. **Sharing can’t be tested with one account, and only works by exact username.** Test with a second account that the other person sees the board, can edit as Editor and can’t as Viewer. Add an invite link or email invite, since a new teammate won’t have a Concord username yet.

### Slows a pro

5. **Flow numbers don’t match the board.** “1 in progress” with an empty In Progress column, and Done shows 0 while it holds 2 cards. Same family as open ticket FIX-board-005.
6. **Keyboard move loses focus.** After \[ or \] the card moves but focus drops to the page. Keep focus on the moved card so it can be moved again.
7. **Escape doesn’t close menus.** The column “…” menu and the Export menu ignore Escape, and Export also ignores a click outside.
8. **Dates are too thin.** Add a due time, a start date and a reminder. A card in Done still shows a red overdue chip; mark it done in green instead.
9. **One owner per card.** Allow several members and watchers, and notify a person on assign or `@`-mention with a picker.
10. **Notes can be lost.** Notes typed alongside a due-date change didn’t save. Save notes as you type, or before any other field saves.
11. **Pasting several lines makes one card.** Offer to split the lines into separate cards.
12. **Column tools are thin.** Add move left, sort, a work-in-progress limit and colour to the column menu. Add moving a card to another board.
13. **Timeline and Table are read-only.** Let a card be dragged on the Timeline to change its date, and let Table cells be edited in place.
14. **No import from Trello.** A Trello JSON import would make switching a one-step job.
15. **Board title is cut off at every width.** “Test: Café website l…” even at 1920 wide with empty space beside it.

### Polish

16. **Take the BGG tab off work boards.** It’s a BoardGameGeek feed, it is down (FIX-board-010), and it doesn’t belong on a team’s task board. Offer it only on a games board.
17. **Fix the “Data tier: Live” banner.** A personal board isn’t polled from an external source.
18. **Render notes as markdown.** Bold, lists and links in notes.
19. **One upload click.** Start the upload once a file is chosen, and clear the chooser after.
20. **Share errors.** “no one is called …” should start with a capital and show once, not also as a toast. It also tells anyone which usernames exist, so consider a softer message.
21. **Panels cover the board.** Share, Flow and Automations sit over the Done column. Push the board aside or make the panel a drawer.

## Visual needs

The cork wall with pinned paper cards is a real identity and worth keeping. It reads warm and different from Trello. What it needs:

- **Colour that carries meaning.** Right now every card is the same cream paper, so a lead can’t scan for what’s urgent or whose it is. Labels as coloured tape strips across the top of a card, and covers as a photo pinned to the card, would fit the cork look.
- **Room for the board title.** The handwritten font is wide, and the title box is fixed, so the name is cut off even at 1920. Let it wrap or shrink, and show the full name on hover.
- **More board, less chrome.** At 1440 by 813 the footer, install banner and music player take roughly the bottom 180px, and the board scrolls inside a short box with its own horizontal bar. This is the known site-wide issue, confirmed here; no new entry.
- **Contrast on column headers.** The count and the handwritten column name on tan paper are faint (open ticket FIX-board-013). Darken the ink.
- **Done should look done.** A finished card keeps its red overdue chip. Turn the chip green or grey, and consider a light stamp or tick on cards in the last column.
- **Drag feedback.** Give the card a lift and a slight tilt while dragging, with a clear drop line, so moving work feels like moving paper.
- **Phone layout.** One column at a time, full width, with the column names as tabs across the top.
- **Panels.** Flow, Share and Automations look good as cream sheets but cover the board; slide them in as a drawer that pushes the wall over.

## Open repo tickets for Board

From audit/fix-list/fix\_tickets.jsonl in the repo as of Dec 16, latest status per ticket. Several were written against the older Board (a drawer, a slider, KPI tiles) and may no longer apply.

**Still open**

- **FIX-board-003** due date one day early in Timeline and Table: Table showed Dec 15 correctly today. On the Timeline the card sits near Dec 14 to 15, too close to call by eye. Check in code.
- **FIX-board-005** In Progress count includes a To Do task: the same kind of mismatch shows in today’s Flow panel (fix list item 5).
- **FIX-board-007** blank title gives no feedback: not checked today.
- **FIX-board-009** icon-only controls lack names: the card and column buttons I used were named; not checked page-wide.
- **FIX-board-010** BGG unreachable: still true today.
- **FIX-board-011** overlong title fails silently: not checked today.
- **FIX-board-013** header contrast below 4.5:1: still looks faint.
- **FIX-board-016** burndown has no forecast, **FIX-board-017** prioritisation counts: those screens aren’t in the current Board; likely stale.

**Marked fixed, waiting to be checked**

- **FIX-board-006** file upload: checked today, works.
- **FIX-board-008** Escape or outside click closes the card: Escape closes the card, checked. The column and Export menus don’t close on Escape (fix list item 7).
- **FIX-board-012, 014, 015, 006 (mobile)** mobile drag, view switcher, drawer and Add task: the phone layout is the bigger problem now (fix list item 2), so check these after that redesign.
- **FIX-board-001, 002, 004** title edit, description, slider: title and notes edit today; there is no slider in the current Board.

## 3D/UI skill repos and test content left

**Which repos help Board**

- **Moh4696/open-3d-skills (site check):** yes. Run it at 390, 1280, 1440 and 1920 wide with keyboard-only passes; it would catch the phone layout, the cut-off title and the menus that ignore Escape.
- **MengTo/Skills (design review):** yes, for the visual pass: labels as tape, column contrast, panel layout.
- **cloudai-x/threejs-skills:** no. Board has nothing to draw in 3D.
- **struqapp/struq-design and sickn33/agentic-awesome-skills:** no. They’re for landing pages.

**Test content left in the Conclaude account**

- Board **“Test: Café website launch”** with cards “Shoot menu photos” (in Done, due Dec 15, owner Conclaude, notes, checklist “Book photographer” now ticked, link example.com/shotlist, comment “Can we do this Saturday? `@Conclaude`”, file shot-list.txt), “Write homepage copy” (in Done) and “Pick a color palette” (in To Do).
- One rule on that board: when a card moves into Done, tick the whole checklist.
- No one was invited. The only share attempt was a made-up username that doesn’t exist.
- Project file board-test/shot-list.txt, a two-line made-up shot list used for the upload.

Nothing was published, sold, shared or exported, and no repo changes were made.
