# Docs — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** your team's pages in one place: write together live, decide exactly who can read each page, get any old version back, and take the work out as Markdown or Word.

## 0. Intake

Lenses merged in: `docs` (home), `collab`.

**Which plan this follows.** `docs/STANDALONE_APPS_SORT.md` makes Docs a product that absorbs collab. `lib/lenses/lens-status.ts` says the opposite: docs is `deprecated` and collab is a `mode`, both folding into whiteboard. This sheet follows the sort, for three reasons. The job is different (writing and keeping pages, not drawing on a canvas). The reference is different (Notion and Google Docs, not Miro). And lens-status is older: it marks news the same way, yet news shipped as its own app. Whiteboard has its own sheet; the two link by embedding (a page can embed a board, a board can link a page). If the owner picks lens-status instead, this sheet's jobs become a "Pages" mode inside Whiteboard and the count drops by one.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| docs pages and blocks (`page-*` 6, `block-*` 4, `docs-search`, `docs-dashboard`) | 12 | **Keep as the core:** nested pages, 14 block types, search, the workspace counts |
| docs history and review (`version-*` 3, `comment-*` 4, `suggestion-accept`) | 8 | Keep; add auto-versions, replies, reject, mentions |
| docs presence (`presence-ping/list/leave`) | 3 | Merge into collab's live layer; name comes from the account |
| docs databases (`db-*`) | 8 | Keep as Expected (table view) |
| docs templates and links (`template-list/apply`, `backlinks`, `mentions-graph`) | 4 | Keep |
| docs sharing (`share-set/get/public/invite/revoke`) | 5 | Keep the read-only link; turn invites into real access |
| docs analysis (`readabilityScore`, `crossReference`, `versionDiff`, `docs-analyze`) | 4 | Keep `versionDiff` as "Compare versions"; readability becomes a line in page info; drop the "AI" label |
| collab documents (`docCreate/Delete/List/State/Op/Sync`, `docSnapshot/History/Restore`, `docCrdtSnapshot/SnapshotList/Restore`, `cursorUpdate`, `presenceState`, `setFollow`) | 15 | **Merge:** the live co-editing layer for pages; its plain-text documents migrate into pages |
| collab access and review (`setPermission`, `getPermissions`, `addComment`, `listComments`, `resolveThread`, `notifications`, `markNotificationRead`) | 7 | Merge: the view / comment / edit tiers, mention parsing and the notification bell |
| collab rooms (`room-*`) | 16 | **Merge as Spaces:** members with tiers, invite and accept, archive, saved in `collab_rooms` and the ACL tables. This is the best permission code in the group |
| collab sessions (`sessionJoin/Leave/Roster/Close/Invite/InviteRespond/InviteList`) | 7 | **Move to Messages:** live rooms with group chat, screen share and file drop are calls, not pages |
| collab facilitation (`sessionAnalytics`, `contributionScore`, `detectConsensus`, `balanceWorkload`) and `server.js` `summarize_thread`, `extract_actions` | 6 | **Move to Projects** (team running) |
| `server.js` `run_council` | 1 | **Move to Council** |

Totals: docs 44 actions; collab 49 in `collab.js` plus 3 in `server.js` (52). The sort lists collab at 60; recount at build. Also in collab's page: `WorkspaceRoster` (DTU comment workspaces over `/api/collab/workspaces`) **moves to DTUs** (The Binder).

Surfaces: Workspace (keep, becomes the app). Guide (a handbook about Concord, DTUs and Forge) and API Hub (Concord's own API reference) move to platform help and developer pages. Tooling (a GitHub gallery of docs tools) is dropped. Collab's Rooms become Spaces, Documents become pages, Sessions go to Messages, Archived becomes the Spaces archive. Shared chrome in the body (`RealtimeDataPanel`, `ConnectiveTissueBar`, `CrossLensRecentsPanel`, `DepthBadge`, `DTUExportButton`, the `LiveIndicator`) comes out under the playbook's rule 1.

**Fix before ship** (ranked):
1. **Collab documents are open to every account.** `docCreate` sets `defaultTier: "edit"`; `docList` returns every user's documents (its visibility check is an empty `if` block); `docState`, `docSync`, `docHistory` and `listComments` check no tier at all. Any signed-in account can read and edit anyone's document. There is no "no access" tier, so a document can't be made private.
2. **The Yjs socket has no auth.** `attachYjsSync` in `server/lib/yjs-realtime.js` answers `yjs:sync-request` and applies `yjs:update` for any socket and any doc id, so the tiers are skipped entirely on the live path.
3. **Docs "co-editing" is one person in two tabs.** Pages live in a per-user map (`STATE.docsLens.pages` keyed by user id). No second account can open a page, so presence only ever shows your own tabs and comments are notes to yourself. The capability map's "live multi-user presence" is not true.
4. **Misleading share labels.** The panel offers "Can edit" for links, but `share-public` is always read-only. "Public" and "Anyone with link" behave the same. An invite's "edit" role grants nothing (the server note says so; the role picker implies otherwise). "copied" shows without checking that the clipboard write worked.
5. **Live edits overwrite.** `CollabDocWorkspace` deletes the whole `Y.Text` and inserts the new text on every change, so two people typing at once clobber each other. The same text is also kept twice: Yjs in memory (lost on restart, per the file's own note) and the op-log in STATE.
6. **Session privacy is a label.** "Private" and "Invite only" sessions sit in the shared artifact store and `sessionJoin` never checks privacy. (Goes to Messages with this fix attached.)
7. **The app tells users to leave.** lens-status marks docs deprecated, and `LensShell` shows a banner saying new work belongs in whiteboard.
8. **"AI Document Analysis" runs no model.** It is Flesch, Gunning Fog and a PageRank sum. Collab's "Facilitate" button calls `chat_agent` and never says which model answered.
9. **Upload goes nowhere.** The Guide tab's "Upload Document" takes .md and .docx, makes a DTU, and `onUploadComplete` does nothing; no page appears.
10. **Presence trusts the request.** `presence-ping` takes the display name from `params.name`; `presence-leave` removes any session on any page with no owner check; `presence-list` returns names for any page id.
11. **Tree and delete gaps.** `page-move` has no cycle check (a page can move under its own child). `page-delete` leaves the page's versions and comments in state.
12. **Nothing comes in, only JSON goes out.** Export is `page.json` and the header's JSON/CSV. No Markdown, Word or PDF; no import.

Duplicates: two document stores (docs pages, collab docs), two version histories, two comment systems, three presence systems (docs, collab docs, rooms), three sharing models (docs shares, collab tiers, room members with ACL), two invite flows (room invites, session invites). Writing (The Galley) has its own manuscript editor for a different job and stays separate.

**Count:** no change. The merge map has no Docs row and sends nothing here; the sort's 74 holds. The moves above relocate pieces, not apps.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Team lead | Confluence spaces, Notion teamspaces | Set up the team wiki | Know-how sits in chat threads and people's heads | A new hire, on their own account, finds and reads the onboarding pages on day one | The new hire's account opens the space; a non-member's account is refused |
| Team lead | Notion import | Move the old wiki in | A Notion export zip and a folder of Word files | The same pages in the same tree, links working | Page count and tree match; `[[links]]` resolve |
| Co-writer | Google Docs | Write a proposal with a teammate at the same time | Blank page, due tonight | A .docx the client opens in Word | Two accounts typed at once with no lost text; the export opens with its headings |
| Reviewer | Google Docs suggesting mode | Review a draft | Draft shared to them at comment level | The author accepts or rejects each suggestion; threads resolved | The reviewer can't change text but can suggest; the author's bell shows the mention |
| Anyone on the team | Notion page history | Undo a bad edit | Someone pasted over a section yesterday | The page as it was | Restore a version; "Before restore" holds the bad state |
| Solo note-taker | Notion, Apple Notes | Keep meeting notes and to-dos | A meeting starting | Action items pasted into an email or chat | Template applies; the open to-do count is right; copied Markdown pastes clean |
| Outside reader | Google Docs view link | Read a page someone sent | A link in an email, no account | Reads it on a phone | The link opens signed out at 390 px; after revoke it stops |

Real devices and outside services: two browsers on two accounts at once (tester; a third account for edge cases); a phone at 390 px for shared links; Word or LibreOffice and Google Docs to open exports (tester); a real Notion export zip (owner supplies one).

Won't do: no public directory, search-engine indexing or editing by link, only a read-only link the owner turns on. No AI writing until it names the model that ran on every result. No offline editing in this pass (the app says edits need a connection). Payments wait: no paid plans, seat billing or paid pages. Canvases stay in Whiteboard.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Write · page | Pages and blocks | Must | nested pages; 14 block types; "/" menu; Markdown shortcuts (#, -, 1., [], >, ```); drag to reorder and between pages; undo and redo; saves while typing, not only on blur | 5 templates | `page-*`, `block-*`, **new** cycle check | type 500 words, reload, every block back in order |
| Write together · live | Real-time co-editing | Must | several editors in one block at once; carets with each account's name; follow a teammate; edits merge | none | Yjs per page (one `Y.Text` per block) over `yjs-realtime` **with auth**; `setFollow` | two accounts type in one paragraph for 60 s; both texts survive; reload matches |
| Share · people | Page and space access | Must | private by default; add a member by username at view, comment or edit; child pages inherit the space; remove; only the owner changes access | none | `share-invite` becomes a real grant through `room-invite`, `room-invite-respond`, `room-members`, `room-member-remove` and the room ACL | second account refused before, reads after accepting, edits only at edit, refused after removal |
| Share · link | Read-only link | Must | off by default; turn on, copy, revoke; says "Anyone with the link can read" | none | `share-set/get/public/revoke` | opens signed out; after revoke returns "not found" |
| History | Versions | Must | auto-version every 10 minutes of editing; named versions; author and time; compare two; restore keeps "Before restore" | none | `version-*`, `versionDiff`, **new** auto-version | restore yesterday's; the overwritten text is in "Before restore" |
| Review | Comments and suggestions | Must | on a block or selection; replies; @mention notifies; resolve and reopen; suggest, accept, reject | none | `comment-*`, `suggestion-accept`, `notifications`, **new** replies and reject | commenter account comments; author sees it and the bell; accept changes the block |
| Find | Search | Must | titles and text across pages and databases the user can read, shared ones included | none | `docs-search`, extended to shared | a shared page's word finds it for a member, not for a stranger |
| Bring in | Import | Must | .md files, Word .docx, Notion export zip (Markdown plus CSV), paste from Google Docs keeps headings, lists, tables | none | **new** `docs-import` | a 10-page Notion export lands as 10 pages in the same tree |
| Send out | Export | Must | page or space to Markdown, .docx, PDF; workspace zip; JSON kept as backup | none | **new** `docs-export` | .docx opens in Word with Heading 1 to 3 |
| Organise | Spaces | Must | members and a page tree per space; archive and restore | none | `room-*` | an archived space hides for members and comes back intact |
| Read | Phone reading view | Must | 390 px, no editor chrome | none | `share-public` | a shared page reads cleanly at 390 px |
| Delete | Trash | Expected | 30 days, restore with history; emptying removes versions and comments | none | **new** trash; `page-delete` cleanup | a restored page has its versions |
| Link | Backlinks | Expected | `[[Page]]` links, backlinks panel; rename keeps links | none | `backlinks`, `mentions-graph` | renamed page still linked |
| Structure | Databases | Expected | text, number, select, checkbox, date columns; sort, filter | none | `db-*` | sort by date matches a hand check |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR, including Productivity's Tickler File, Daily's Five-Year Diary and Atlas's Fingerpost, which appeared while this was written.

**A. The Herbarium (recommended).** A university herbarium's sheet room: archival sheets in folders, each sheet carrying a small stack of printed, signed and dated slips that later hands added without ever removing the earlier ones. It fits the job: the collection is closed unless you are given access, sheets go out on loan only to named borrowers, and nothing written is lost. No plants on screen; the look is the paper, the slips and the loan tags.
- **Signature: the slip.** When the server confirms a saved version, a small printed slip with the editor's name, the date and the words changed is pasted onto the page's lower corner. Slips stack, newest on top; tap one to open that version. When the server grants someone access, a loan tag with their name hangs on the page's edge, and it comes off only when the server confirms the removal.
- **Palette family:** archival white, pale cabinet grey, linen-tape cream, graphite; accession-stamp petrol blue as the only action colour. Co-editors' carets use muted pencil tints that never match petrol.
- **Type:** Lora for titles and page text, Cabin for controls, Lekton for dates, slip numbers and counts.
- **Check at pitch:** petrol against Projects' signal teal, Travel's deco jade, Fitness's platform turquoise and Productivity's ultramarine; keep it dark and grey-blue and test them side by side. Slips are printed labels on the sheet, not handwriting, so they don't read as The Margin's pencilled notes. No drawers or numbered folders, so it stays clear of The Tickler File and The Punch Clock.

**B. The Roll-Top Desk.** Pigeonholes for the page tree and a slatted lid that rolls down over private pages. Signature: the lid rolls up over a page only when the server confirms it is shared, and down again when it is private. Risk: one person's desk undersells team spaces, and the oak and brass sit near The Reading Room and The Auction House.

**C. The Staff Room.** A wall of named pigeonholes; a page drops into a person's hole when the server confirms their access. Risk: delivery overlaps The Pneumatic Tube, and a staff-room notice board drifts toward The Cork Wall.

## 4. First ten minutes and defaults

First open: a personal space called "My pages" holding one starter page, "Start here", that shows headings, a to-do, a `[[link]]` and how to share; it is a real page the user owns and can delete. Three buttons: **New page**, **Import**, **Make a team space**. No deprecation banner.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New page | "Untitled" until typed | private, in the current space | top of the current space | the title field |
| New sub-page | "Untitled" | child of the open page | under its parent, expanded | the title field |
| Make a team space | name typed | private, you as owner | Spaces list | the add-member box |
| Import | file or page names | pages | the current space, tree kept | the first imported page |
| Name this version | "Version <date, time>" | named version | History | the new slip |
| Comment | on the selection | thread | beside the block | the reply box |

A new page that is never typed in is not kept (this settles the dossier's open NT-docs-160: no more piles of empty "Untitled" pages). Add sub-page sits away from Delete in the row menu.

Empty states: a space with no pages says "No pages yet. Start one, or import Markdown, Word or a Notion export." History says "No versions yet. One saves on its own every 10 minutes while you edit, or name one now." Comments says "No comments. Select text and press Comment." Shared with me says "Nothing shared with you yet. When someone adds you to a page or space, it shows here."

Selection rules: the open page stays open across rooms; a teammate's edit never moves your caret or scroll; a restore keeps you on the same page; the site music bar and install banner stay quiet while you type (the lens walks found them crowding every lens).

## 5. Data, in and out, edges

Save: blocks save while typing with a 1 s debounce (today text saves on blur and table cells write on every keystroke). A busy team wiki is about 1,000 pages of 2,000 words; versions are full copies capped at 50 per page today, so store them as diffs before launch. On a busy server, keep the edit locally, show "Saving" then "Saved", retry with back-off, and never toast errors while typing. Old data: each user's existing pages move into their "My pages"; collab plain-text documents become private pages for their owner, with snapshots as versions; collab permission entries become members only after the owner confirms them, because the old default gave everyone edit.

| In / out path | Round-trip test |
|---|---|
| Markdown in and out | import a .md, export it, the two match apart from whitespace |
| Word .docx in and out | headings, lists, tables, bold and italic survive both ways |
| Notion export zip in | tree, links and CSV databases intact |
| PDF out | opens; long tables break across pages cleanly |
| Read-only link | opens signed out; after revoke, "not found" |
| Old `page.json` in | still imports, so old exports aren't stranded |

| Job | Edge case | Test or reason |
|---|---|---|
| Write together | two people delete the same paragraph at once | one deletion, no error |
| Write together | an editor drops offline for 5 minutes | says "Offline, not saving"; on return the edits merge or are shown as unsaved |
| Share | a member is removed with the page open | next edit refused, page closes with the reason |
| Share | page made private again | old link returns "not found" |
| Share | a stranger tries a page id | refused, no title or names leak |
| Organise | move a page under its own child | refused in words |
| Import | 50 MB .docx or a zip of 2,000 files | refused, or done in parts with a count |
| Review | restore a version that removes a commented block | comment kept, marked "on removed text" |
| Same account | two tabs on one page | presence shows "you, another tab" |

## Build plan

1. Owner confirms Docs is a product (the sort's plan) and picks the identity; update `lens-status.ts` so the banner goes.
2. Close the open doors first: collab documents private by default with read checks on every read action, auth and tier checks on the Yjs socket, `docList` lists only what you can read, presence names from the account. Tests: a second account is refused everywhere.
3. One store: pages and blocks held by spaces, access from the room ACL; migrate old pages and collab documents.
4. Live co-editing on blocks over the checked Yjs channel; drop the whole-text rewrite; keep Yjs state across restarts.
5. Sharing panel with members and tiers, a read-only link, and honest wording.
6. Versions (auto, named, compare, restore), comments with replies, mentions and reject.
7. Import and export: Markdown, Word, PDF, Notion zip.
8. Move out what isn't Docs: sessions to Messages, facilitation to Projects, `run_council` to Council, DTU workspaces to DTUs, Guide and API Hub to platform pages; drop Tooling; remove shared chrome; redirect `/lenses/collab` to `/lenses/docs?room=spaces`. No domain deleted.
9. Builder walk at 390, 1280, 1440 and 1920 px with two accounts, then a role walk as a team lead setting up a wiki and two co-writers on one proposal.

Reuse: docs' page and block store and its 14 block types, `BlockEditorRow`, inline marks, `TemplatePicker`, `BacklinksPanel`, `VersionHistoryPanel`, the `DeleteSafety` undo window, `newShareToken` and `PublicShareView` at `/shared/docs/[token]`; collab's room ACL, `collab_rooms` tables, `RoomSharingPanel`, the invite-and-accept flow, mention parsing and notifications, follow mode, `yjs-realtime.js` and `useYjsDoc`, CRDT snapshot and restore; the readability maths as a page info line.

## Folded lenses

### collab (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Live co-editing: `docCreate`, `docDelete`, `docList`, `docState`, `docOp`, `docSync`, `cursorUpdate`, `presenceState`, `setFollow` | The page editor: live carets by account name, follow a teammate (collab documents migrate into pages) |
| Saved states: `docSnapshot`, `docHistory`, `docRestore`, `docCrdtSnapshot`, `docCrdtSnapshotList`, `docCrdtRestore` | History (versions and the slips; restore keeps "Before restore") |
| Access tiers: `setPermission`, `getPermissions` | Share panel (view, comment, edit; private by default) |
| Comments: `addComment`, `listComments`, `resolveThread` | Comments beside the block |
| Mentions and alerts: `notifications`, `markNotificationRead` | The notification bell |
| Rooms as Spaces: `room-open`, `room-list`, `room-detail`, `room-update`, `room-close`, `room-archive`, `room-unarchive` | Spaces list and space settings (archive and restore) |
| Space members: `room-invite`, `room-invite-respond`, `room-invite-list`, `room-members`, `room-member-remove` | Space settings, members; invites in "Shared with me" |
| Space talk and presence: `room-comment-add`, `room-comment-list`, `room-presence-update`, `room-presence-state` | The space's home page (comments, who's here now) |
| Live sessions: `sessionJoin`, `sessionLeave`, `sessionRoster`, `sessionClose`, `sessionInvite`, `sessionInviteRespond`, `sessionInviteList` | Moves to Messages (calls with chat, screen share and file drop) |
| Facilitation: `sessionAnalytics`, `contributionScore`, `detectConsensus`, `balanceWorkload`, `summarize_thread`, `extract_actions` (`server.js`) | Moves to Projects (running a team) |
| `run_council` (`server.js`) | Moves to Council |
| DTU comment workspaces (`WorkspaceRoster`, `/api/collab/workspaces`) | Moves to DTUs (The Binder) |

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
