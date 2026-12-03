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
- No visual decisions are made here — look and feel are Ramaj's call.
