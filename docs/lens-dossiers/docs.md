# Docs — The Herbarium dossier

## 1. Identity and approved look

Docs is **The Herbarium**: archival white and cabinet grey, specimen-label
chips, serif page heads, and petrol as the sole primary action colour.
Identity A was picked by maintainer on 2026-12-22 09:20 ET and the concept
(`concept-herbarium.webp`) was **approved on 2026-12-22 09:36 ET**.
The concept is a layout target only — its invented dates, coordinates, plot
and specimen numbers, species entries and counts are not data and are not
reproduced. No archive wordmark, fake “Saved just now”, or second petrol
primary is reproduced.

Signature moments, server-confirmed only: a **version slip pastes** when a
snapshot is stored, and a **loan tag** appears only from real share state
(a non-private page with a live read-only link). Current wording is not a
version until a slip is saved.

Rooms, once each: **Spaces · Pages · Databases · Captures · Shared**.
No new font was added; existing system serif/sans/mono stacks are used
rather than claiming Lora/Cabin/Lekton that are not loaded.

## 2. Product job and standalone use

A person who has never heard of Concord can file pages into spaces, write
block pages with checklists/tables/embeds, save explicitly, keep version
slips and restore them, catalogue typed database rows, capture notes and
web clips into an inbox and file them into pages with provenance, comment
and accept suggestions, search across the cabinet, and loan a page
read-only by link.

The Pages room is the concept hero: left cabinet-drawer tree (spaces,
nested/unassigned pages with slip counts, databases with row counts,
captures inbox), centre open page spread with block editor, checklist,
first-database-in-cabinet table (labelled not attached to the page;
no page↔database association exists) and next-step bar, right rail version slips,
shared loan state, captures and comments.

## 3. Data model, provenance, and legacy preservation

The redesign adds `herb-*` macros in `server/domains/docs.js` over the
existing per-user Docs substrate: pages/blocks/tree, databases/columns/
rows, snapshots, comments/suggestions, shares/invites, templates and
[[Title]] backlinks read through the herbarium board/detail. A per-user
herbarium record adds spaces, page-to-space filing, captures and Calendar
receipts. Legacy pages read through as unassigned until filed; legacy
databases, versions, comments and shares keep working on the same records.

Counts reconcile on a stated basis: spaces/pages/databases/captures count
records; database rows sum across databases; captures split inbox vs filed;
open/done checklist and open comments sum page blocks/comment records;
shared pages count non-private visibility. Invite view/edit counts are
collaborator-list entries, explicitly not people with access.

Old workspace/guide/analysis/API-hub/tooling panels remain in
`components/docs/` unmounted (do-not-rewire in the route shell). Their
records are preserved where a surface is unsurfaced below. No shared menu,
top bar, Home, manifest or shared hooks were touched; manifest label/tier
is held for the Home pass.

## 4. Honesty, privacy, and safety boundaries

- Form-first page creation: a title is required, duplicate titles are
  refused (links resolve by title), and templates are empty scaffolds —
  no silent Untitled accumulation and no demo content filed as yours.
- Explicit save only. Unsaved edits are labelled as only in the editor;
  no autosave, saved-just-now or offline claim is made. Save validates
  block types (unknown types refuse the whole save, page unchanged),
  embed URLs (http/https only), and refuses non-string or over-long
  title/block text instead of coercing or truncating it. While edits
  are unsaved, unrelated actions reload around the draft and keep it;
  opening another page, restoring a slip, accepting a suggestion,
  filing a capture into the open page, deleting it, or reloading the
  browser asks before discarding (restore/accept are held disabled).
- Version slips paste only on server-confirmed snapshots, numbered from
  the real snapshot list. Restore first keeps a “Before restore” slip, so
  restoring never silently destroys the replaced wording; restoring onto
  a title another page now holds is refused before mutating, and
  restoring the wording already on the page is deduped, not re-pasted.
- Comments notify nobody from here. A suggestion changes nothing until
  accepted, and acceptance overwrites only its target block. Empty
  suggestions are refused (accepting would blank the block), re-accept
  is deduped, and reopening an accepted suggestion clears its accepted
  state so open counts reconcile and it can be accepted again.
- Database cells are typed: select values must be the operator's options,
  numbers are bounded 0–1,000,000, dates must be real, duplicate column
  names refuse, and blank numbers stay blank — never zero-filled.
- Captures carry provenance. A web clip requires its source URL; unsafe
  schemes refuse. Photo/voice/scan captures are records with a source
  note/link — the file itself is not uploaded or stored in Docs, and the
  UI says so. Filing a capture appends a provenance block to the page and
  cannot file twice; deleting a page returns its filed captures to inbox.
- Sharing: link/public visibility creates a read-only loan. There is no
  public write path, so the link never grants editing even when the
  recorded role says edit — that role is labelled intent only. Returning
  to private removes the loan tag and kills the link. Invites are a
  collaborator list only: invitees are not notified and gain no access,
  and aggregates never present list entries as people who can view/edit.
- Delete requires typing the exact page/database name; page delete
  cascades sub-pages and cleans slips/comments/share state, named in the
  result. The legacy macros share these guards (AUDIT-1 pass 2):
  page-move cycle, suggestion re-accept/empty, identical snapshot,
  invalid share visibility/role, and page-delete orphan/capture cleanup
  behave the same on legacy and herb-* paths. Export carries provenance
  and excludes share links and invitee names. Import dedupes by title
  and names rejected rows — including over-long title/body, over-200
  paragraphs, and unknown space names, never silently truncated or
  filed unassigned; imported pages carry no version slip until saved.
- Cross-user isolation is pinned. Search covers only the actor's spaces,
  pages, databases and captures, with matched-in stated per result.

## 5. Ecosystem connections

Counted connection: **Calendar**. “Add review to Calendar” in Spaces calls
the existing `calendar.events-create` dispatch, stores the returned event
id, and dedupes by date plus title. Absent/failed dispatch is explicitly
record-only. No push reminder is claimed.

Link-only, labelled and not counted: Draft in Writing, Sketch in
Whiteboard, Read in Reading Room (nothing is copied automatically), and
Files on your computer via the provenance export download.

## 6. Unsurfaced and unbuilt, named

Unsurfaced with records preserved where they exist: real-time co-editing
presence/cursors, readability/cross-reference/version-diff analysis panels,
API hub, tooling gallery, guide/handbook panel, mentions graph view
(backlinks/outgoing links are shown on the page), and the old workspace
editor panels.

Unbuilt, named in the UI footer: file uploads for photo/voice/scan
captures, public editing through share links, invite emails/notifications,
per-person access grants, autosave/offline editing, database board/gallery
views and formulas/relations, page cover images/specimen illustrations,
and signed-out herbarium browsing beyond the existing read-only shared
page route.

Held shared items: manifest label/tier/icon for the Home pass; concept
picture binary for a later PR (`concept-herbarium.webp` in the
approved-looks package); named Lora/Cabin/Lekton font loading if maintainer
wants it, with the frontend test font list updated in that same pass.

## 7. Verification

Pins-first server honesty suite:
`server/tests/docs-herbarium-honesty.test.js` — 24 tests covering
spaces/pages/isolation/counts, explicit-save validation and word/todo
counts, version-slip/restore, comments/suggestions, typed database cells,
captures/file-into-page, share loan/invite honesty, search/export/import,
Calendar dedupe/absent honesty, plus Figma-refine standing pins (lens
5/50, Creative Production archetype): page-move atomicity, import
over-cap/non-string rows reconciling to total, suggestion re-accept and
identical version-slip idempotence, invalid share role refused,
herb-export version blocks, generic export provider (own buckets once,
token/invitees masked, state leg excluded), and Calendar stale-event
heal to exactly one, plus AUDIT-1 pass-2 pins: legacy cycle/suggestion/
snapshot/share/delete-orphan guards, restore title-collision and
duplicate-slip dedupe, empty-suggestion and reopen-count coherence,
import truncation/unknown-space rejection, and non-string/over-long
save refusal. Every Herbarium call is an inlineError spec.

Frontend suite: `concord-frontend/tests/docs-herbarium.test.tsx` — rooms,
cabinet counts, slip/loan state, dirty-save honesty, dirty-draft guard
(comment add keeps the draft; page switch asks first; restore/accept
held while dirty), first-database-in-cabinet labelling and tap floor,
blank cells, and Databases/Captures/Shared honesty copy; existing Docs
panel suites remain green for the unmounted panels. On 390px the open
page leads and the cabinet tree follows (empty cabinet keeps the
create form first).

Live proof is recorded in `~/workspace/lens-figma-refine/docs/HANDOFF.md`
with exact walk/test counts, screenshot paths, base/head and held items.
Readiness remains **Not ready** until a later push choice after Home/stack
clears, maintainer merges/deploys, and an independent live second walk passes on
desktop and fresh-load 390px.

## 8. Product Standard classification

Classification: **standalone documents cabinet, record only**. One identity,
rooms once, sole petrol action colour, honest empty/dirty/inbox states,
server-confirmed version-slip and loan-tag signatures, traceable counts,
provenance on captures/export/import, named unsurfaced substrate, and no
invented pages, rows, saves, access or notifications. It is not a
real-time co-editor, file store, public wiki or access-control system for
named people, and must not be described as one. Final classification for
release remains **Not ready** pending merge, deploy and independent live
proof as stated above.
