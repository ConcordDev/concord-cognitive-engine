# Legal dossier (Chambers)

**Readiness tier: Not ready.** Rated after the first walk on Dec 17, 2026: case-law search fails without its CourtListener key while the page says it is live, and billing totals are wrong until reload.

**To reach Developing:** research that works or says plainly it isn't set up, trustworthy time and billing, and the Chambers look applied in every room (blockers 1 to 3). Production then needs a second walk passed.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width 500 px (the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Browser time zone was UTC. Legal is the merged app "Chambers" at /lenses/legal (`ChambersShell`, six rooms). Law already redirects into it (/lenses/law → /lenses/legal?room=contracts). Disputes, Ethics, Privacy and Audit are still separate pages linked from the top strip. Plan tested against: `docs/lens-specs/legal-product-sheet.md` and `docs/SUPER_APPS_MERGE_MAP.md` on PR 3288, and `docs/lens-dossiers/chambers/` (identity, tokens) on main. Repo read at main 689ae110.

People walked:
1. **Solo litigator in New York** running a small practice: conflict check a new client, open the matter, run a timer, bill the time, take a retainer into trust and reconcile, work out the answer deadline, look up the law, set up intake.
2. **Small business owner** (a bakery) with a vendor contract and a dispute: start a services agreement from a starter, review its risk, get it ready to sign; then try to raise a dispute with the vendor.

Everything made is labelled TEST and private (list in section 9). Nothing was published, sent, signed or paid.

## 1. Identity

Chambers is a solo or small firm's whole practice in one quiet set of rooms: matters, time and trust money, contracts, research, the docket, and intake with conflicts. It is practice management and research help, not legal advice, and says so once, in readable type.

Identity (already chosen, `docs/lens-dossiers/chambers/DOSSIER.md`): silk black rail, paper white sheets, brief-ribbon pink as the one action colour, foolscap blue-grey hairlines; Crimson Pro for titles and documents, Schibsted Grotesk for controls, Anonymous Pro for docket numbers, hours and money. Signature: a ribbon knot that ties when a contract or bill is sent for signature/payment and unties only when the server confirms it signed or paid.

Roles and jobs (from the product sheet, each ends outside the app):
| Role | Reference | Job | Result outside the app |
|---|---|---|---|
| Solo lawyer | Clio, PracticePanther | Conflict check, open matter, track time, bill | Invoice PDF the client can open |
| Solo lawyer | Clio, LawPay trust | Take a retainer into trust, three-way reconcile | Reconciliation report a bar auditor accepts |
| Solo lawyer | Clio calendar, CompuLaw | Work out the answer deadline under FRCP and put it on the calendar | .ics event in their real calendar |
| Solo lawyer | CourtListener, Westlaw (light) | Find cases and dockets, save an alert | Saved search that reports new results |
| Business owner | Ironclad, DocuSign | Draft a services agreement from a starter, redline, sign | Signed PDF both sides hold |
| Business owner | ODR / small claims | Raise a dispute, exchange offers, settle | Settlement record both sides hold |

## 2. What full product means (build stages)

In the order a user meets them (LENS_ASSEMBLY_LINE stages in brackets):

1. **One door** [0]. /lenses/legal is the only Legal app. Law already redirects; Disputes becomes a matter type ("Dispute") inside Matters with offers and mediator; Ethics review goes to Intake, its frameworks to Research; Privacy DSAR and Audit become one Compliance panel. Drop orphans `ClioSection`, `ClioShell`, `DocsShell`, `LegalTextSearch`. Top strip links to Audit (404) and the other old lenses go.
2. **First ten minutes** [4]. "Today in chambers" shows a Sample matter (clearly labelled, removable) with a timer entry, a trust deposit and a deadline, plus New matter and New contract. Empty states say why and what next.
3. **Matter is the spine** [1–2]. The open matter is chosen once and stays selected in every room (timer, bill, trust, docket, contracts, research save). New matter has client (creates or links a contact), adverse parties, responsible lawyer, open date, practice area, rate, court, case number, statute of limitations date.
4. **Conflicts that catch near misses** [2]. Fuzzy match (Harbor/Harbour, Inc/LLC, initials), each hit says why it hit, and a cleared check is saved on the matter.
5. **Time to money** [2, 5]. Timer rounds up to 0.1 h (7 minutes → 0.2 h), switching rooms never stops it; bill all unbilled time into an invoice with firm and client header, due date and a PDF; billed time leaves the unbilled total at once; payments in, realization report to the cent.
6. **Trust held right** [2, 5]. Deposits and disbursements per client ledger; overdraw refused in words; three-way reconcile (book, client ledgers, bank) that names the exact difference, including one cent; reconciliation report PDF.
7. **Deadlines you can trust** [2, 5]. FRCP and state rules, weekends and federal holidays (including observed days and the next calendar year), a "how we counted" line, and .ics export of one event or the whole docket.
8. **Contracts end to end** [2]. Five starters (present today), value, start, end and renewal dates, jurisdiction, clause library without duplicates, tracked-change redline, versions with diff, one e-sign path, obligations from clauses, PDF and DOCX export.
9. **Research that works or says plainly it can't** [2]. CourtListener and RECAP with a configured key, saved alerts, Legal Q&A that saves an answer to the matter; nothing labelled "live" that isn't.
10. **Disputes inside a matter** [2]. Offers and counter-offers, mediator, settlement record; escrow hidden (money is off).
11. **Intake to matter** [2]. Starter intake form, private preview, a submission that converts to a matter after the conflict check.
12. **Holds up and feels right** [5, 7]. Two accounts can't see each other's matters; screens at 390/1280/1440/1920; nothing covered by site chrome; keyboard works with focus anywhere.

## 3. Walk findings

### Top 3 blockers

1. **Research room doesn't work, while the page says it does.** Case law search: "CourtListener now requires an account key for search, and none is configured here" plus two stacked error toasts. RECAP docket search shows the same message (wrongly calling itself case law). Patent search is labelled "free, no key" and returns "PATENTSVIEW_API_KEY env required", showing an internal variable name. "Court Wire" has an empty body; "Recent court opinions" shows unrelated arXiv papers. Meanwhile the top banner says "Data tier: Live … case law searches CourtListener". A lawyer can't do the core research job and is told it's live.
   - Acceptance: with keys configured, a case search for "UCC 2-725 warranty limitations New York" returns CourtListener results with court, date and a link; RECAP returns dockets; with no key, each panel shows one plain line ("Case search isn't set up yet") and the tier banner doesn't claim it; no env names on screen; Court Wire either shows court items or is removed; the opinions feed shows only court opinions.
2. **Time to bill isn't trustworthy yet.** A 1 min 22 s timer became 0.02 h ($5.50); no 0.1 h rounding (`server/domains/legal.js` ~line 763 rounds to 0.01 h). After Generate invoice, the time entry still showed UNBILLED and the header "$5.50 / 0.02h unbilled" until a page reload (each panel holds its own state; `InvoicesPanel` refresh doesn't reach `TimeTracker` or `ReportsPanel`), so a second invoice looked possible. Reports showed $0 until reload, then rounded $5.50 to "$6". The invoice has no PDF or download, no firm or client address, and no due date on screen (the server sets one). The open matter isn't carried between rooms, so the timer, bill and trust pickers each start blank.
   - Acceptance: timer stop at 1:22 gives 0.1 h, at 7:00 gives 0.2 h (firm setting, default 0.1 h, round up); after Generate invoice the entry reads Billed and the unbilled total is $0.00 without reload; Reports show $5.50 to the cent; invoice opens as a PDF with firm header, client address, matter, entries, total and due date; the open matter chosen in Matters is preselected in Time & Trust, Docket and Contracts.
3. **The Chambers look isn't applied inside the rooms, and much text can't be read.** The shell is paper and silk, but every room panel is the old dark zinc card with amber buttons; pink appears only on the active room tab; no ribbon or knot anywhere. On paper: the disclaimer (amber on cream), docket calculator rows and links (pale yellow), the deadline result (pale green on pale green), the Research "Case Law Search" heading (white on paper, invisible), the contract stage strip's current step and the redline help text are close to unreadable. At phone width the room nav appears twice (top strip and bottom "Lens tabs" bar), the bottom bar sits on top of the site's own bottom nav, the help button covers "Intake & Conflicts", and the pink "Ask a question" pill is hidden under the bars.
   - Acceptance: every room uses `--ch-*` tokens (paper sheets, silk text, pink only for the one main action per panel, foolscap hairlines); all text ≥ 4.5:1 (axe/contrast test in CI on all six rooms); at 390 px one room switcher, nothing covered by site chrome, help and Ask reachable.

### Every issue

| # | Grade | Where | What happened | Acceptance check |
|---|---|---|---|---|
| 1 | Blocker | Research | Case law, RECAP, patents all fail; banner claims live (blocker 1) | See blocker 1 |
| 2 | Blocker | Time & Trust | No 0.1 h rounding (blocker 2) | Rounding unit test 1:22→0.1, 6:00→0.1, 7:00→0.2 |
| 3 | Slows a pro | Time & Trust | Billed time stays "unbilled" and reports $0 until reload (blocker 2) | One shared store or query invalidation; test generate→entry billed, total $0 |
| 4 | Blocker | Bills | No invoice PDF, no address, due date hidden (blocker 2) | PDF opens with header, entries, total, due date |
| 5 | Slows a pro | All rooms | Open matter not kept across rooms; timer matter picker resets | Matter stays selected in all rooms; switching rooms keeps a running timer |
| 6 | Slows a pro | Reports | Whole-dollar rounding ($5.50 shows "$6") | Money to the cent everywhere |
| 7 | Slows a pro | Trust | Money shows "$2500.00", no thousands separator | "$2,500.00" in every money cell |
| 8 | Slows a pro | Trust | Green "3-way reconciled" before any activity or bank figure | Shows "Not reconciled yet: enter a bank statement balance" |
| 9 | Slows a pro | Trust | Bank $2,499.99 vs book $2,500.00: "out of balance" but the $0.01 difference isn't stated; server compares floats with `< 0.01` / `> 0.01` | Shows "Bank is $0.01 short of book"; reconcile in integer cents; test at exactly 1 cent |
| 10 | Polish | Trust | Overdraw refused in words (good) but toast shown twice and over the form | One toast, not covering inputs |
| 11 | Polish | Trust | Account number field says "last 4 ok" but accepts more | Accept 4 digits only, label "Last 4 of account" |
| 12 | Polish | Payments | Defaults to CARD with a note about Concord's token-purchase fee | Default CHECK or ACH; no Concord fee copy in a law office (money is off; hide fees until payments ship) |
| 13 | Slows a pro | Time & Trust | Billing Calculator is a session-only duplicate of real time entries | Remove it, or make it a "what if" inside Bills |
| 14 | Blocker | Conflicts | "Harbor" doesn't find "Harbour Bakery"; exact hit shown pink on pink with no reason | Fuzzy match with reason ("name 1 letter off", "same org"); readable hit card; test with Harbor/Harbour, Inc/LLC |
| 15 | Slows a pro | Matters | New matter lacks responsible lawyer, open date, adverse party, statute of limitations; client name doesn't create a contact; unlabelled empty listbox; empty state shows under the form | Fields present; client creates/links a contact; every control labelled |
| 16 | Slows a pro | Today in chambers | Open matters tile stayed 0 after creating one; tiles washed grey | Tiles update on create; readable |
| 17 | Slows a pro | Docket | Three separate case lists (Matters, Docket quick log, Case Files); quick log showed 0 with a litigation matter open | One list: the matter's court details; remove quick log and Case Files or make them views of matters |
| 18 | Pass | Docket | FRCP 12(a)(1)(A), served 2026-12-04 → 2026-12-28 (Dec 25 holiday rolled) | Keep as regression test |
| 19 | Blocker | Docket (code) | Holidays built from the start date's year only and no observed-day shift: served 2026-12-11 + 21 days lands on Fri 2027-01-01 and is not rolled; a deadline landing on Fri 2026-07-03 (Independence Day observed, since July 4 is a Saturday) is not rolled either | Build holidays for every year the count crosses, add observed dates; tests for Jan 1 next year and Saturday holidays |
| 20 | Slows a pro | Docket | Calendar event shows raw id "frcp-12-answer", not the matter name | Event title "Answer due: Harbour Bakery v. Ridgeline" |
| 21 | Blocker | Docket | No .ics export; Export menu has only JSON (DTU bundle) and CSV | Download .ics for one event and the docket; imports into Google/Apple calendar with right date |
| 22 | Polish | Docket | Case Files placeholder "Case title… n focuses" | Real placeholder text |
| 23 | Slows a pro | Intake | No starter intake form; builder can only "Publish form"; no private preview; no visible submission → conflict check → matter path | Starter form, Save as draft, Preview, a test submission converts to a matter after conflicts |
| 24 | Slows a pro | Research | Legal Q&A answered NY UCC 2-725 correctly with a marked unverified cite (good) but defaults to California for a NY matter and can't save to the matter | Jurisdiction from the open matter; "Save to matter" |
| 25 | Polish | Research | Community Q&A shows a 12/11 cached copy; Saved alerts are on-demand only | Say last refresh time; alerts run daily and notify |
| 26 | Slows a pro | Contracts | No value, start, end, renewal or jurisdiction fields, yet risk review penalises "no expiry date" and "value zero"; Governing Law clause says "the stated jurisdiction" with nowhere to state it (FIX-law-002 marked fixed, still true on live) | Fields on the contract; risk review re-scores when filled; clause fills from jurisdiction |
| 27 | Slows a pro | Contracts | Clause library offers clauses already in the contract | Hide or mark "already in contract" |
| 28 | Slows a pro | Contracts | Status dropdown (draft…terminated) and stage strip (Draft…Executed) are two separate states | One state machine; the strip is the control |
| 29 | Blocker | Contracts | Redline tab is a plain textarea stuck on "connecting…", no tracked changes | Tracked-change view (insert/delete marks), accept/reject, works without the live socket |
| 30 | Blocker | Contracts | No PDF or DOCX export of a contract | Export both; DOCX opens in Word with clauses in order |
| 31 | Polish | Contracts | Compliance screener and Framework coverage show code names (`law.check-compliance`, `law.analyze`) | No internal names on screen |
| 32 | Slows a pro | Contracts | Two signing places: contract E-Sign tab and "Generic document signing" envelopes | One e-sign path (owner decision open) |
| 33 | Blocker | Disputes | Not merged: separate dark cyan page, "Simulated" tier, 0 cases; "Report Problem" opens a marketplace purchase form (Transaction ID), not a legal dispute; AI analysis buttons disabled; "File a case" button covered by bottom chrome and can't be clicked | Dispute is a matter type in Chambers with parties, offers, mediator, settlement; marketplace problems stay in the marketplace |
| 34 | Slows a pro | Header | Top strip links Law/Disputes/Ethics/Audit/Privacy; Audit is a 404 | Strip removed after merge; no dead links |
| 35 | Slows a pro | Header | "Live" pill shows while the lens status says Connecting/Disconnected | One honest status |
| 36 | Slows a pro | Whole lens | "Legal workbench" strip under every room repeats room features with code labels (deadlineCheck, conflictCheck) and has DM and Publish buttons | Remove; its useful bits live in rooms |
| 37 | Polish | Shell | Escape doesn't close the Export menu; menu stays open after switching rooms | Escape and room switch close menus |
| 38 | Slows a pro | Site chrome | Footer, install banner and music bar cover the bottom ~110 px at 1440; at phone width two stacked bottom bars | Chrome fix (PR 3286) applied here; nothing covered |
| 39 | Polish | Phone | Room strip scrolls sideways with a visible teal scrollbar; trust table columns run together ("$0.00$2500.00"); time entry text truncated | Strip fits or scrolls cleanly; trust ledger becomes cards under 600 px |

What worked well: matter create, timer, invoice generation, trust overdraw refusal in plain words, FRCP deadline with holiday roll-forward, five contract starters, risk review naming missing clauses, Legal Q&A with an honest "not verified" cite.

## 4. Visual direction

Use the tokens that already exist in `docs/lens-dossiers/chambers/tokens.css` (copied into `components/legal/chambers/chambers.css`). The work is applying them inside the rooms.

- **Layout (desktop ≥ 1280):** silk rail left, 232 px, room list with keyboard numbers; main area is paper; each room is a column of "sheets" (paper, 1 px foolscap hairline, 8 px radius, no shadow, 24 px padding). A right "matter card" 320 px shows the open matter (name, client, next deadline, unbilled, trust balance) in every room. Max content width 1200 px.
- **Type:** Crimson Pro 600 for room titles (32/40) and sheet titles (20/28); Schibsted Grotesk 400/500 for controls and body (15/22); Anonymous Pro for docket numbers, hours, dates and money (14/20, tabular). Money always "$2,500.00".
- **Colour:** paper `#FBFBF8`, ink `#16161A` (17.4:1), secondary text `#5F6B7A` (not `#A9B4C2`, which is 2.03:1 and is for hairlines only). Pink `#D46A86` only for the one primary button per sheet and the active room, with silk text on it (5.33:1; white on pink fails at 3.38:1). Status: ok `#067647`, warn `#93370d`, danger `#b42318`, as text or 4 px left bar, never pale-on-pale fills. Remove every `zinc-*`, `amber-*`, `yellow-*` and white-on-dark card in `components/legal/*` and `components/law/*` used by the rooms.
- **Disclaimer:** one line under the title, secondary text on paper, no amber box.
- **Signature, ribbon knot:** a 16 px pink ribbon glyph beside a bill or contract sent out; it ties (200 ms) when sent and unties (300 ms ease-out) only when the server confirms paid or signed; a declined signer keeps it tied with a line saying who declined.
- **Motion:** 150 ms fades for sheet changes; no motion on money; `prefers-reduced-motion` turns the knot into a state change with no animation.
- **Phone (≤ 600, check at 390):** rail becomes one bottom room bar of six icons with labels, placed above nothing (the site's own bottom nav hides on this lens, or the room bar replaces it); no top room strip; the matter card collapses to a one-line chip under the title; tables (trust ledger, reports, time entries) become stacked cards; tap targets 44 px; help and Ask sit above the room bar, never on it.
- **Visual-help repos:** MengTo/Skills `agent-skills/ui/no-ai-design-slop` and `audit-ai-design-slop` (to strip the generic dark-card look) and its `book-serif-index` / `editorial-tech` layouts (serif document layouts fit Chambers); struqapp/struq-design `skills/struq/references/craft.md`, `tells.md` and `copy.md` (type pairing, spacing, plain microcopy). Not needed here: Moh4696/open-3d-skills and cloudai-x/threejs-skills (no 3D in a law office); sickn33/agentic-awesome-skills not checked for this lens.

## 5. Code map

Paths in ConcordDev/concord-cognitive-engine (main 689ae110).

Routes:
- `concord-frontend/app/lenses/legal/page.tsx` → `<ChambersShell />`
- `concord-frontend/app/lenses/law/page.tsx` (redirects to legal?room=contracts)
- `concord-frontend/app/lenses/disputes/page.tsx`, `app/lenses/ethics/page.tsx`, `app/lenses/privacy/…` (to merge)

Shell and rooms (`concord-frontend/components/legal/chambers/`):
- `ChambersShell.tsx` (room state from `?room=`, keys 1–6, amber disclaimer, `LegalActionPanel` below rooms, Ask pill, `LensAgentFab`, `MobileTabBar`)
- `chambersRooms.ts`, `chambers.css`, `chambersFonts.ts`, `ConflictsPanel.tsx`, `ContractStageStrip.tsx`
- `rooms/MattersRoom.tsx`, `TimeTrustRoom.tsx`, `ContractsRoom.tsx`, `ResearchRoom.tsx`, `DocketRoom.tsx`, `IntakeConflictsRoom.tsx`

Panels used by rooms:
- `components/legal/`: `LegalDashboard`, `MattersPanel`, `ContactsPanel`, `TimeTracker`, `InvoicesPanel`, `PaymentsPanel`, `TrustAccountsPanel`, `ReportsPanel` (`maximumFractionDigits: 0` at line 77), `CalendarPanel`, `CaseTracker`, `IntakeFormsPanel`, `DocumentsPanel`, `ESignaturePanel`, `LegalCaseSearch`, `LegalQA`, `CourtProcedureReference`, `ContractAnalyzer`, `LegalActionPanel` (workbench, remove), orphans `ClioSection`, `ClioShell`, `DocsShell` (drop)
- `components/law/`: `LawContracts`, `ContractRedline`, `ContractVersions`, `ContractEsign`, `ClauseExtractor`, `ContractPlaybooks`, `ObligationTracker`, `ContractRepositorySearch`, `ComplianceScreener`, `FrameworkCoverage`, `BillingCalculator` (remove), `CaseFiles`, `CaseAnalytics`, `RecapDocketSearch`, `PatentSearch`, `SearchAlertsPanel`, `LawFeed`, `LegalTextSearch` (drop)

Server:
- `server/domains/legal.js` (2147 lines): `matters-*`, `contacts-*`, `conflict-search` (~line 650, substring `includes` only), `timer-start/stop` (~763, rounds to 0.01 h), `time-entries-*`, `trust-*` incl. `trust-reconcile` (~944, float compare), `invoices-from-time` (~972, sets `dueAt`, marks entries billed), `invoices-list`, `invoices-mark-paid`, `payment-*`, `realization-rollup`, `budget-*`, `calendar-*`, `court-rules-deadline` (~1328, holidays ~1374), `intake-*` incl. `intake-convert`, `doc-*`, `esign-envelope-*`, `dashboard-summary`, plus macros `deadlineCheck`, `conflictCheck`, `generateInvoice` etc.
- `server/domains/law.js` (contracts, case law, RECAP, patents, alerts; CourtListener and PatentsView keys), `disputes.js`, `ethics.js`, `privacy.js`, `audit.js`

Tests that exist:
- Server: `server/tests/legal-full-build.test.js`, `legal-lens-macros.test.js`, `legal-domain-parity.test.js`, `integration-legal.test.js`, `routes-legal.test.js`, `law-*.test.js` (billing hours, clause headings, courtlistener message, redline yjs …), `disputes-*.test.js`; depth: `server/tests/depth/legal-behavior.test.js`, `law-behavior.test.js`, `law-chambers-esign.test.js`, `law-search-alerts-behavior.test.js`, `disputes-behavior.test.js`
- Frontend: `concord-frontend/tests/chambers-*.test.tsx` (conflicts panel, stage strip, sign retirement, esign cancel), `legal-*.test.tsx` (mobile layout, states, matter menu, qa typing, coverage), `law-*.test.tsx`

## 6. Open fix tickets (latest status in `audit/fix-list/fix_tickets.jsonl`)

| Ticket | Status | This dossier |
|---|---|---|
| FIX-legal-004 case law search fails | OPEN | Closes (PR 4) |
| FIX-legal-008 Audit prefetch 404, /api/lens/run 400 | OPEN | Closes (PR 1) |
| FIX-legal-001, 002, 003, 005, 006, 007, 009, 010, 011 | FIXED_PENDING_VERIFY | 002/005/009 re-check in PR 3; 010 and 011 still fail on live at 500 px / on paper (issues 3, 39) → closed by PR 2 and PR 12; others verify only |
| FIX-law-001 CourtListener/RECAP/patent errors | OPEN | Closes (PR 4) |
| FIX-law-002 contracts no value/date fields | FIXED_PENDING_VERIFY | Still true on live (issue 26) → reopen, closes in PR 9 |
| FIX-law-003 clause extract one Preamble | OPEN | Not walked; fold into PR 9 tests |
| FIX-law-004, 005, 006 | FIXED_PENDING_VERIFY | 005 made moot by removing Billing Calculator (PR 3); 006 re-check at 390 |
| FIX-law-007 Audit 404 prefetch | OPEN | Closes (PR 1) |
| FIX-audit-001 /lenses/audit 404 | OPEN | Closes (PR 1, by removing link; Compliance panel in PR 13) |
| FIX-disputes-002, 005, 009 | OPEN | Closed by the merge (PR 13) |
| FIX-disputes-003, 008, 010 | FIXED_PENDING_VERIFY | 008 and 010 still fail on live: File a case covered by bottom chrome → closed by the merge (PR 13) |
| FIX-ethics-003, 004, 011, 012 | OPEN | Out of scope until Ethics merges (PR 13 moves review to Intake) |
| FIX-privacy-001…015 | OPEN | Out of scope; Compliance panel (PR 13) must not inherit them |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

One PR each, smallest first. Every PR names the issue numbers it closes.

1. **Remove dead links and the workbench.** Drop the Law/Disputes/Ethics/Audit/Privacy strip links that 404 or duplicate (keep Disputes until PR 13), remove `LegalActionPanel` from `ChambersShell`, delete `ClioSection`, `ClioShell`, `DocsShell`, `LegalTextSearch`. Tests: shell renders without workbench; no link to /lenses/audit. Closes 34, 36; FIX-legal-008, FIX-law-007, FIX-audit-001.
2. **Readable text everywhere.** Replace amber/zinc/yellow/white classes in the six rooms and their panels with `--ch-*` tokens; disclaimer as one plain line. Tests: jest-axe colour-contrast on each room; snapshot no `amber-`/`zinc-` classes under `components/legal/chambers`. Closes the contrast half of blocker 3, 16, 31 (hide code names).
3. **Time and money to the cent.** Timer rounding to 0.1 h round-up (firm setting), money formatter with thousands separators and cents in all panels, remove Billing Calculator. Tests: `timer-stop` 82 s → 0.1, 420 s → 0.2; formatter `2500` → "$2,500.00"; reports `5.5` → "$5.50". Closes 2, 6, 7, 13.
4. **Honest research.** Configure CourtListener key path; when missing, one plain line and tier banner without the CourtListener claim; RECAP and patents same; no env names; Court Wire removed or wired; opinions feed filtered to courts. Tests: no-key response renders the plain line; snapshot no "_API_KEY" text; feed filter test. Closes 1, 25 (refresh time); FIX-legal-004, FIX-law-001.
5. **Shared open matter.** A Chambers matter context (URL `?matter=` + context) read by timer, bills, trust, docket, contracts; running timer survives room switch; one data cache so generating an invoice refreshes time entries and reports. Tests: select matter in Matters → Time & Trust picker preselected; generate invoice → entry billed, unbilled $0 without reload. Closes 3, 5.
6. **Trust reconcile in cents.** Integer-cent math in `trust-reconcile`, exact difference message, "Not reconciled yet" state, single toast, last-4 field. Tests: book 250000 vs bank 249999 → "Bank is $0.01 short"; zero-activity state; 5-digit account rejected. Closes 8, 9, 10, 11.
7. **Deadlines across years and observed holidays, plus .ics.** Holiday set for every year the count spans, observed Fri/Mon shifts; event title from matter; .ics download for one event and the docket. Tests: served 2026-12-11 + 21 → 2027-01-04; a deadline on 2026-07-03 rolls to 2026-07-06; .ics parses (VEVENT, DTSTART date, SUMMARY). Closes 18 (keep), 19, 20, 21.
8. **Invoice PDF.** Firm profile (name, address), client address from contact, due date shown, PDF download; "1 time entry" grammar. Tests: PDF has header, entries, total, due date; matter with 1 entry says "1 time entry". Closes 4.
9. **Contract fields and one status.** Value, start, end, renewal, jurisdiction fields; risk re-scores; Governing Law clause fills jurisdiction; clause library hides present clauses; stage strip is the only status. Tests: risk drops when dates/value set; library excludes existing; status from strip. Closes 26, 27, 28; FIX-law-002 (reopened), FIX-law-003 tests.
10. **Redline and export.** Tracked-change view that works offline from the live socket (accept/reject), PDF and DOCX export. Tests: insert/delete marks render; DOCX round-trip keeps clause order. Closes 29, 30.
11. **Conflicts and new matter.** Fuzzy conflict search with reasons; New matter fields (adverse parties, responsible lawyer, open date, SOL); client creates/links contact; labels on all controls; one case list (fold Docket quick log and Case Files into matter court details); dashboard tiles refresh. Tests: "Harbor" finds "Harbour Bakery LLC" with reason; creating matter adds contact; tile count updates. Closes 14, 15, 16, 17, 22.
12. **Phone layout and the knot.** One bottom room bar replacing the site nav on this lens, matter chip, tables as cards under 600 px, help/Ask above bars; ribbon knot on sent bill/contract that unties on server confirm. Tests: `legal-mobile-layout` at 390 (no top strip, no overlap with nav); knot state follows server status, reduced motion. Closes blocker 3 phone half, 37, 38, 39; FIX-legal-010.
13. **Merge Disputes, Ethics review, Compliance.** Dispute matter type with parties, offers, mediator, settlement record (no escrow); Ethics review into Intake; DSAR + audit log as a Compliance panel; old routes redirect. Tests: create dispute matter → offer → settlement record; /lenses/disputes redirects. Closes 33; FIX-disputes-002/005/008/009/010.
14. **Intake to matter and Q&A save.** Starter intake form, draft and preview without publishing, test submission → conflict check → matter; Legal Q&A jurisdiction from matter and "Save to matter"; daily saved alerts. Tests: intake-convert creates matter with conflict result attached; Q&A defaults to matter's state. Closes 23, 24, 25.
15. **First ten minutes.** Removable Sample matter with a time entry, trust deposit and deadline; empty states with next steps. Tests: new account sees sample; removing it leaves clean empty states.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner (roles in section 1; owner approval open)
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: 2 roles, most jobs stop before their outside result)
- [ ] Real-device checks done by the owner, or named and scheduled (none needed beyond a real calendar import of the .ics and opening invoice/contract PDFs in Acrobat and Word)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason (no payments while money is off; not legal advice)

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open (contract starters: yes; intake form starter: no)
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works (contacts CSV)
- [ ] Every way out round-trips (invoice PDF, contract PDF/DOCX, .ics, reconciliation report)
- [ ] Saved work from the old version still loads (Law contracts, Disputes cases after merge)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests (Jan 1 next year, Saturday holiday, 1-cent reconcile, overdraw, signer declines, same name different person)
- [ ] Two accounts can't see or change each other's work

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus
- [ ] What the user just made stays on screen after create
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to the line: (a) panels that share data must share one store, or billed time looks unbilled; (b) deadline calculators need cross-year and observed-holiday tests

## 9. Test data left in the Conclaude account

All private, all labelled TEST:
- Matter MAT-00001 "TEST walk - Harbour Bakery v. Ridgeline Supply" (client "TEST Harbour Bakery LLC", litigation, $275/hr, NY, S.D.N.Y., case no. TEST-26-cv-0001)
- Time entry 0.02 h "TEST review served complaint", $5.50 (now billed)
- Invoice INV-00001, $5.50, open (not marked paid)
- Trust account "TEST walk IOLTA" (TEST Bank, account last 4 "0000"), ledger deposit $2,500.00 "TEST retainer (ledger record only)", saved bank figure $2,499.99 (no real money moved)
- Calendar event 2026-12-28 "FRCP 12(a)(1)(A) — Answer to complaint", linked to MAT-00001
- Contract "TEST walk - Bakery POS services agreement", counterparty "TEST Tillwise POS Co", draft, 6 clauses
- Not left: no intake form saved or published, no dispute filed, nothing signed, sent, shared or paid
