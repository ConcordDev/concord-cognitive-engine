# Lens dossier — docs

## 1. Purpose
The Docs lens is Concord's workspace for documents: block-based
pages in workspaces, databases, quick captures, backlinks, version
history, and an Ask route into Chat. It carries a deprecation
banner: the lens is scheduled to merge into the whiteboard lens as
a mode; everything made here remains the user's.

## 2. Layout map
Five view tabs in a scrollable strip: Workspace · Guide · Analysis ·
API Hub · Tooling. The Workspace view: a sidebar (sections
WORKSPACES, DESTINATIONS, WORK, CREATE, KNOWLEDGE, COMMS, SYSTEMS;
per-page rows with their own Delete buttons; stat cards "Workspace
Pages", "Total Blocks", "Open To-dos", "Words Written"), a Workspace
search box, and the page editor. The editor is block-based
(paragraph blocks, "Type paragraph…" placeholder, "Empty page — add
a block below."), with a "Text formatting" toolbar (Bold Ctrl+B,
Italic Ctrl+I, Strikethrough Ctrl+Shift+X, Code Ctrl+E, Link
Ctrl+K) and page actions: Save version, History, Comments,
Backlinks, Share, Export page, Delete page. Quick Capture opens a
dialog listing captures, each row with "Delete capture <title>" and
an inline confirm. Databases live in their own tab; each database
row has "Delete database". A floating "+ New doc" button sits
bottom-right. Header Export downloads the whole lens as JSON/CSV.
Overlays: Assistant and Cross-domain panels, both Escape-closed.

## 3. Data
Reads/writes via /api/lens/run, domain "docs": page-list and page
CRUD (pages are block lists; titles, icons, parentId for sub-pages),
database CRUD, quick captures, search across pages and databases.
Header export bundle composition (read first-hand): pages,
databases and captures in one file (a 10-record set exported as
7 pages + 1 database + 2 captures). Per-page export is its own
shape: { kind: "concord-docs-page", page: { id, title, icon,
parentId, blocks: [...] } }. [[Page title]] links inside blocks
surface in Backlinks.

## 4. Core actions
- Write with basic rich text — WORKING (FIX-docs-003: Ctrl+B wraps
  the selection in Markdown bold; the formatting toolbar works).
- Find pages by search without noise — WORKING (FIX-docs-004: a
  token search returned exactly the matching pages; unrelated
  Untitled pages stayed out).
- Delete what you made, in-lens — WORKING (FIX-docs-006 +
  NT-docs-161: captures, pages and databases all delete in-lens;
  a page's row Delete confirms with the page's exact name).
- Export everything, or one page — WORKING (FIX-docs-005: header
  export includes pages and databases, verified by file read;
  FIX-docs-013: per-page "Export page" downloads the page bundle).
- Start a new document — BEHAVIOUR CONFIRMED, design open
  (NT-docs-160: "+ New doc" instantly creates a blank "Untitled"
  page and opens its editor; no form-first step. Whether
  create-first is a defect or this lens's design is a product call
  — see Known gaps).

## 5. Check specs
In ~/workspace/cb1451/w3-results.jsonl (WALK_CHECKS.md format):
CS-docs-nt-docs-instant_create-160, CS-docs-nt-docs-export_nothing-159,
CS-docs-fix-docs-012.

## 6. Known gaps
- NT-docs-160: create-first New doc, undecided as defect vs design;
  no builder fix stacked — it waits on a product word. (On the
  shared Tester account the lens already holds two pre-existing
  "Untitled" pages, the shape this behaviour produces.)
- FIX-docs-015's adjacent sighting: the Ask-about-Docs conversation's
  message count in the Chat list read "3messages" against 4 in the
  log — a stale count, same family as the Workspace Pages stat card
  lagging deletions by a few seconds (both observed, neither
  ticketed).
- Export in a genuinely empty Docs lens is verified (NT-159,
  builder09); on the shared Tester account the lens is never empty
  (PR2 fixtures), so the with-records composition above is the
  Tester-side evidence.
- The lens is deprecated in favour of a whiteboard mode; the
  deprecation banner says so on the surface.

## 7. Redesign notes
- At 390×844 the first three tabs fit and the rest scroll — fine —
  but nothing signals the strip scrolls; a first-time phone user
  can reasonably conclude API Hub and Tooling do not exist.
- The sidebar carries seven section labels for what is, at heart,
  a page list plus a handful of destinations; the hierarchy reads
  heavier than the content under it.
- "Add sub-page" sits one misclick away from a page row's Delete
  (the walk created a nested Untitled by exactly that slip) — the
  two actions want more distance.
- Instant-created Untitled pages accumulate silently; if
  create-first stays, an empty-page cleanup or a title prompt on
  first edit would keep workspaces honest.
