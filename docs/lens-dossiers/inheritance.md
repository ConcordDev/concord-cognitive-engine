# Lens dossier — inheritance

## 1. Purpose
Inheritance is the estate planner: a user designates beneficiaries with shares, authors a will and directives, inventories assets, names executors, and follows a probate timeline — plus an heir-slot market (heir slots can be locked and traded) and a cited intestacy reference for what happens with no will. Everything added appears in the probate timeline.

## 2. Layout map
Nine tabs: **Overview** · **Beneficiaries** · **Will & Directives** · **Asset Inventory** · **Executors** · **Probate Timeline** · **My Notices** · **Heir-Slot Market** · **Intestacy Reference**. Shell Export + Lens tools as on every lens. A fixed **Add a beneficiary** action button (FAB) rides at the lower right on mobile (measured at (266,736) at 390×844).
- **Overview** — estate summary. Empty state: "Your estate is empty — Start planning: name a beneficiary, author a will, or inventory an asset. Everything you add appears in the probate timeline." with **Name your first beneficiary** / **Add a beneficiary** entries.
- **Beneficiaries** — "Designate a beneficiary" form: **Name** (with a character counter, N/200) · **Relationship** · **Share %** · **Contingent on… (optional)** · **Heir user ID (optional)**, and **Add**. The form's own note: "Link an heir user ID to send them a designation notice they can accept or decline." Each beneficiary card shows name · relationship · share, its designation state ("designation not yet sent"), **Notify heir**, and **Remove** (aria-label "Remove beneficiary <name>") — removal asks first ("Remove <name>?") before anything is deleted. The list footer tracks **Unallocated remainder: N%**.
- **Will & Directives** — will authoring and version history (versions list with Restore; see Known gaps for the delete leg in the wider fold).
- **Asset Inventory** — the estate's asset records.
- **Executors** — executor designations (add/remove carry the same confirm pattern as beneficiaries).
- **Probate Timeline** — the chronological estate timeline the Overview promises ("everything you add appears" here).
- **My Notices** — designation notices received (accept/decline side of the beneficiary flow).
- **Heir-Slot Market** — the heir-slot market (locking a slot is FIX-inheritance-004's surface in the wider fold).
- **Intestacy Reference** — "What happens to an estate when there's no will?" A cited reference set of real state intestate-succession statutes, honestly scoped on its face as "a representative subset of US states, not full 50".

## 3. Data
- Estate records are per-user: beneficiaries (name, relationship, share %, optional contingency, optional linked heir user id), will + directives with versions, assets, executors — all feeding the probate timeline.
- Shares are accounted on the surface: designating 50% moves the unallocated remainder from 100% to 50% (walked).
- A beneficiary linked to an heir user ID produces a designation notice the heir can accept or decline (the My Notices tab is the receiving side); unlinked designations sit as "not yet sent".
- Intestacy content is reference data (state statutes, cited), not user data.

## 4. Core actions
1. **Designate a beneficiary with a share** — WORKING (walked 2026-12-02 as builder05: Name + Relationship + Share % → "Beneficiary added.", the card renders with its designation state, and the unallocated remainder drops 100% → 50%; zero console errors). Note: with Share % left empty the same Add click silently does nothing — no message (see §7).
2. **Remove a beneficiary — with confirmation** — WORKING (the Remove control raises "Remove b5 walk heir?" and the record survives the first click; this is FIX-inheritance-005's no-confirm surface in the wider fold, and the confirm is present at live. The walk did not complete the deletion — the fixture beneficiary remains on the walk account as evidence.)
3. **Read the intestacy reference** — WORKING (the tab renders its cited statute set at desktop and at 390×844, overflow 0).
4. **Author a will / manage versions, inventory assets, name executors, follow the probate timeline, use the heir-slot market** — NOT EXERCISED end-to-end in this walk (tabs render in the nav; their flows stand on the pair checker's cycle for the pair set — see §5 — and on the wider fold for the rest).

## 5. Check specs
- The Pair 6 cycle check filings for this lens (checker B9, builder B5): the pair's set closed 3/3 VERIFIED including inheritance-001 (fleet log 37,549).
- The wider CB-1451 row set for this lens (programme fold): FIX-inheritance-003 · -004 (lock heir slot HTTP 400) · -005 (remove confirmations) · -006 · -007 (share dialog) · -008 (will version delete) · -009 (mobile probate/intestacy layout) · NT-inheritance-export_nothing-268.

## 6. Known gaps
- No open tickets in the pair's set: the Pair 6 cycle closed this lens 3/3 VERIFIED, zero repairs owed.
- The wider-fold tickets (-003 · -004 · -006 · -007 · -008 · -009 · export_nothing-268) were not re-walked for this dossier beyond two observations: -005's confirm is present at live (§4.2), and at 390px the Add-a-beneficiary FAB is present over the Intestacy view at (266,736) — whether it obscures the intestacy table's rows when scrolled (the -009 leg) was not separately graded here.
- Will authoring/versioning, assets, executors, probate timeline, notices, and the heir-slot market were not exercised end-to-end in this walk — coverage gaps in this dossier's evidence, not known defects.

## 7. Redesign notes
- The beneficiary form's silent gate (Add does nothing, with no message, until Share % is filled) is the one rough edge found in the core flow — the form knows what's missing and could say so; every other field reads optional by its label, so the user has no way to guess it's the share.
- The nine-tab strip is a lot of near-equal labels; the Overview's "start planning" trio (beneficiary / will / asset) is a good guided entry that the tab order doesn't mirror.
- The Intestacy Reference's honesty about being a subset ("not full 50") is exactly right for legal reference content and worth keeping verbatim in any redesign.
- No visual decisions are made here — look and feel are maintainer call.

## 8. Estate Box redesign (2026-12-23, local only — PR held)
Approved look: The Estate Box (2026-12-22). Rooms Estate · Wishes · Executors · Assets · Timeline once; walnut archival box, brass holders, cream cards, deep navy, muted teal sole "Add document". Four lanes Gathered · Needs a check · Signed and recorded · Stored safely, one document one state (server transitions), lane counts reconcile to document total, missing slots separate and never counted in lanes, "+N more — search to narrow" exact. Record only: no values/prices/payment/transfer/advice; amount-like fields never read into box records; generic (shell) export sanitized on the same basis as the box export — no values, no will/wishes bodies, no beneficiary/executor names, no contacts (provider row only; raw state leg excluded via the lens-export seam, AUDIT-2 pass 3). Plain note: own record, not legal advice, nothing moves or is paid; recording wishes/executors is not a will, appoints nobody, transfers nothing. "Signed" = user-recorded date (signature not verified); "stored safely" = user-stated place (not Concord custody). Assets aggregate counts only, labelled a different aggregate from documents. Executors aggregate in rail, names owner-only in room, contacts masked and excluded from export. Wishes version stamped only when recorded; body owner-only, absent from overview/export; legacy will versions kept as metadata. Beneficiaries, notices and the cited intestacy reference are preserved inside Executors/Timeline. Calendar review reminder server-confirmed + deduped, otherwise record-only stated. Sealed-envelope summary metadata read if present on base (Death Insurance PR unmerged at build time — link-only labelled, sealed text never transfers).
Unsurfaced while money is off: heir-slot market, locks/escrow, designation-notify sending, discussion. Held shared-file item: manifest still labels this "NPC Inheritance Market" with browse/lock_heir actions — not touched per app-files-only scope; rename/tier for Home/PR pass. No new font (system serif), so no tests/setup.ts change.

## 9. Figma refinement (2026-12-26, pilot 1/50, local only)
Archetype: **Records & Readiness** (new — pilot finding: Finance implies
values/money, Health implies clinical records, Administration implies org
permissions; none alone fits calm personal estate readiness). Combines
records/timeline + governance-lite + gentle task next-step. Figma file
"Concord Lens Archive Refinement", section "01 Inheritance — Estate Box"
(desktop 1440, mobile 390, states/purpose acceptance; illustrative layout
data labelled, never product data). Refinements over archive build: one sole
"Add document" (duplicate removed, pinned), contextual "Do this next",
rooms one scrollable row at 390, brass-plaque lanes + walnut grain/depth,
amber needs-check chips, circular wishes stamp with "Not a will. No legal
effect.", selected-document Close, ≥40px targets + focus rings, rail
timeline last 3. Record only, not legal advice/not a will unchanged.
Classification: Identity/Completeness/Depth/Trust/Independence — builder
evidence in handoff; independent auditor grades, builder does not self-grade.
AUDIT-1 send-back fixes (pass 2, 2026-12-26): document updates validate
before mutating (refusal changes nothing); executor contacts masked on
every legacy surface and owner-confirmed is never recorded as the other
person's consent (consent only from a recorded response); lens refusals
render in words inline with no raw-code shell toast; review date changes
move the existing Calendar event (delete+create fallback, refusal if the
old event cannot be removed — never an orphan); timeline is real recorded
events only (no synthetic review duplicate); impossible dates
(e.g. 2026-02-31) refused; generic export provider matches the box basis
(box data counts, beneficiary/executor names + contacts + wishes text
withheld). Pins: server honesty 18, frontend 9; live walk 23/23 incl.
Calendar event count asserted via events-search and fresh-load 390.
AUDIT-2 send-back fixes (pass 3, 2026-12-26): consent writing is
authenticated — respond_executor_consent records only when the actor is
the invited executor (actor == executorUserId); owner/stranger refused,
no invited user id means no consent can be recorded (owner note stays
boxStatus). Named residual: a seeded legacy executor already carrying
consentStatus "accepted" with no respondedAt/boxStatus still reads
accepted (indistinguishable from real pre-box consent; no current write
path manufactures it). Generic export truth through the FULL collector:
the shared lens-export seam (named shared-file exception,
server/lib/lens-export.js) lets a provider exclude or sanitize the raw
state leg — inheritance excludes it, so shell Export carries only the
sanitized provider row (no raw inheritanceEstates/inheritanceNotices:
no contacts, wishes/will bodies, shares, values or beneficiary names);
seam is generic/opt-in for the other 49, throwing sanitizer fails
closed. Held P3s from AUDIT-2: reminder stuck if the Calendar event was
deleted externally (honest refusal, record must be cleared);
delete-ok/create-fail reminder loss stated record-only.
