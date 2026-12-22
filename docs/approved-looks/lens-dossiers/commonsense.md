# Commonsense — lens dossier

## 1. Purpose

Commonsense is the obvious check: a personal capture journal where
the user asks a question, states the obvious answer in their own
words, and notes the exception — the boundary where the obvious
breaks. Nothing else answers: every finding is user-stated, dated,
and disputable by its author, and asking a question the thread
already holds answers FROM the thread, verbatim, instead of
duplicating it. The lens is deprecated (scheduled to merge into the
graph lens); it still works today, and its banner says so in those
words. Its checks persist server-side (commonsense_checks) behind a
small macro set (check-ask / check-list / check-detail /
check-answer / check-finding / check-exception / check-flag /
check-delete).

## 2. Layout map

- **One panel**: the thread. A heading + tagline, then the selected
  entry (question as heading, finding + provenance, exception +
  provenance), the thread list (entries carrying an exception wear
  a "*"), and the "Where the obvious breaks" section listing the
  exception-carrying entries.
- **Modes**: view · ask (Question input) · finding · exception —
  the modes replace the thread view inside the panel. A floating
  Ask / "Ask this" button (bottom right) drives the ask flow; the
  entry's own controls (Edit the finding / Edit the exception /
  Dispute / Delete, plus — since this batch — its Publish control
  and the chrome's ↓.dtu) sit under the selected entry.
- **Chrome**: the shared lens toolbar (Publish or share · Export
  JSON/CSV · Lens tools with "Ask about Commonsense — N DTUs").
- The ConceptNet/fact-desk panels exist in the tree but stay
  unmounted by design (the lens's own header says so).

## 3. Data

- **Checks**: per-user rows (question, finding, exception, flagged,
  finding/exception timestamps) in the commonsense_checks table
  with a STATE fallback; ids are ck_… — checks are lens records,
  not DTUs. The thread read is list-then-detail per entry, and the
  page only renders a finding/exception after check-detail returns
  it (read-back discipline in the client itself).
- **Selection** persists in localStorage and restores on load when
  the stored id still names a loaded check (F8's selection leg).
- **Exports**: the JSON bundle counts each entry under two record
  shapes ("check" + "checks") plus captures — 21 items for a
  10-entry thread with 1 capture; the banner's number is the file's
  true count, though the surface does not state the basis.
- **The Ask badge's DTUs** are real DTUs in the domain (lens.list's
  total — captures and saved items), a different set from the
  thread's checks.

## 4. Core actions — marked with evidence

- **Ask a new question** — WORKING (settles in place: "Question
  added.", list grows, persists across reload; F10 verified fixed
  this cycle — the whole write sequence now settles in place with
  an inline acknowledgement at every step).
- **Ask a standing question** — WORKING ("From your thread": the
  standing finding quoted verbatim with its date and boundary, and
  "Already in your thread — opened the standing entry instead of
  duplicating it.").
- **State / edit the finding, note / edit the exception, dispute /
  withdraw, delete** — WORKING, all settling in place with
  acknowledgements ("Finding saved." · "Exception saved." ·
  "Finding disputed — marked as yours to revisit." · "Dispute
  withdrawn." · "Entry deleted."; the two-step Delete names its
  scope: question + finding + exception).
- **Export JSON/CSV** — WORKING (21 items reconciled against the
  file by hand this cycle).
- **↓.dtu export** — ABSENT on the live build, BUILT in this batch
  (F6): the chrome now carries the standard DTUExportButton holding
  the thread as its payload.
- **Publish an entry** — ABSENT on the live build, BUILT in this
  batch (F7's remainder): the selected entry now carries the
  platform publisher scoped to itself (question as title, finding
  + boundary as text). The toolbar's Share & Publish sheet remains
  lens-level, as its own text says publishing happens from the
  item itself.
- **Ask about Commonsense (the badge)** — the destination read 0
  against the badge's count, REPAIRED in this batch (F9's badge
  arm): the chat context view accepted the lens and ignored it —
  its harvest ran with an empty candidate set by construction. The
  chat.context macro now seeds the working set with the named
  lens's DTUs for the viewer, so the destination names what the
  badge promises.
- **Ask-mode exit** — FAILING on the live build, REPAIRED in this
  batch: ask mode hid the thread and offered no Cancel/Back/Close
  with Escape inert. Every non-view mode now carries Cancel, and
  Escape returns to the thread.
- **Slow load (commonsense-011)** — NAMED-HELD: the premise census
  (8.4 s load, 291 static assets, no heavy lens API call) prices it
  as asset fan-out; it rides the bundle-scoping item, not a
  lens-local fix.

## 5. Check specs

- Write sequence: ask → finding → exception → dispute → withdraw →
  delete, each settling in place with its acknowledgement, and the
  thread count returning to its start.
- Ask-mode exit: enter ask mode; Cancel returns to the thread;
  Escape returns to the thread; nothing is submitted.
- Badge referent: open Lens tools (badge N DTUs), follow it to the
  chat context view — the working set names N DTUs of this lens
  (the same set the badge counts).
- Chrome: the ↓.dtu control is present and exports the thread.
- Entry publish: the selected entry's Publish control opens the
  share sheet scoped to the entry (its question as the title).
- Unit gates shipped with this repair:
  concord-frontend/tests/commonsense-batch1-repairs.test.tsx (4) ·
  server/tests/chat-context-lens-seed.test.js (3); the standing
  thread suite (8) stays green on the patched page.

## 6. Known gaps

- commonsense-011 stands named-held (asset fan-out genus; the
  bundle-scoping item owns it).
- The export banner states the bundle's count but not its basis
  (entries counted under two record shapes + captures) — a texture
  with its answer now on this record; the surface text is
  unchanged.
- The toolbar's share sheet stays lens-level: the publish-target
  mechanism it reads takes a DTU artifact id, and a check's ck_ id
  is not one — pointing the sheet at an entry would fabricate a
  DTU reference. The entry's own publisher control is the publish
  path; if checks ever become DTUs, the sheet can name them too.
- The "*" exception mark can lag one render behind the exception
  save (observed uncharged this cycle; the Exceptions section
  count itself updates in place).
- The deprecation banner's "as a engine" wording stands as filed
  (verbatim, uncharged).
- Sub-40px targets at 390px are shared-shell chrome only (verified
  2026-12-02, this seat); no horizontal overflow.

## 7. Redesign notes

- No visual decisions are made here (founder decides look and
  feel).
- The lens is deprecated toward a merge into the graph lens; any
  redesign conversation starts from that ruling, not from this
  dossier.
- The lens's discipline is its identity and should survive any
  merge: user-stated, dated, disputable findings; the thread
  answering from itself; read-back before render (the client never
  shows a finding the server has not returned).
- The mode-trap lesson generalizes: any mode that replaces the
  primary surface owes an exit that is not "submit or reload" —
  worth carrying into the graph merge as a stated requirement.
