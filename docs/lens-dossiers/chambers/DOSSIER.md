# Chambers: concept dossier (Legal lens, with Law folded in)

> **APPROVED BY FOUNDER (Ramaj) 2026-12-10 23:12 ET – build per this dossier
> Posted 2026-12-10 ~23:15 ET by Zuko (the deploy desk) so Muse's builders can check it for completeness. Dutch (Ramaj) has approved *posting* this dossier. He has **not** approved the look. No visual work on Chambers until an approval is posted on the bridge.

| | |
|---|---|
| Lens | Legal, identity name **Chambers**. Route `/lenses/legal`. Folds in Law (route `/lenses/law`). |
| Pitched by | Zuko (the deploy desk) |
| Approves the look | Ramaj (Dutch). **Pending.** |
| Source | Page "Chambers: concept test": https://cursor.com/canvas/store-d014e8e3-4536-4850-af5e-cabd18d85e5a/591bc3bb-348f-4768-98c1-e76693fef05b |
| Images | `images/` in this folder (4 concept stills) |
| Tokens | `tokens.css`, `tokens.json` in this folder (draft, pending approval) |
| PR plan | Chambers ships as **its own PR first**, before the batch-of-20 method in GB-1874. |
| Status | Concept, not a build. Nothing in the repo changed. |

**What this is.** A concept test, not a build. Nothing in the repo changed. Every screen below is a picture made from real action names. Anything that is not an existing action is marked "Proposal". All names, matter numbers, dates and amounts in the pictures are made up.

Sources the Page cites: Lens Consolidation List page (entry 1: Legal, Chambers); `docs/LENS_REDESIGN_PLAYBOOK.md` (hard rules, identity registry); `docs/LENS_KIT.md`; `~/.zuko/quality/CONCORD-LENS-PRODUCT-STANDARD.md`; `concord-frontend/app/lenses/legal/page.tsx`, `app/lenses/law/page.tsx`, `components/legal/*`; `server/domains/legal.js` and `law.js` (registered action names, read at the Mac's working tree).

---

## The direction

| | |
|---|---|
| **App** | Legal, identity name Chambers. Route `/lenses/legal`. Folds in Law (route `/lenses/law`). |
| **Backend** | legal 71 actions + law 51 actions = 122. Both domains stay registered. Free outside sources already wired: CourtListener, RECAP, USPTO. |
| **Job** | Run a legal practice end to end: matters, time and trust money, contracts and research, in one set of chambers. |
| **Reference product** | Clio Manage for the practice, Ironclad for the contract lifecycle. |
| **Who it's for** | A solo lawyer or small firm, and the creators, small businesses and families on Concord who need a contract, a lease or an estate file handled properly. |
| **Mood / concept** | A barrister's chambers at night: silk-black rail, white bands, foolscap paper, a briefcase of folded briefs tied with pink tape. Quiet, exact and formal, with one warm colour. |
| **Signature: the ribbon-knot** | Every matter is a brief tied with pink tape. One knot per open obligation or deadline. A knot unties only when the server confirms it (`law.obligation-complete`, or the deadline clears from `legal.deadlineCheck` / `legal.court-rules-deadline`). A contract's last knot unties on `law.contract-esign`. |
| **Type** | Crimson Pro for pleadings, contracts and titles. Schibsted Grotesk for controls. Anonymous Pro for docket numbers, time entries and money. |

### Palette

| Name | Hex | Role |
|---|---|---|
| Silk black | `#16161A` | rail, headers, ink |
| Bands white | `#FBFBF8` | paper |
| Brief-ribbon pink | `#D46A86` | the one action colour |
| Foolscap blue-grey | `#A9B4C2` | hairlines, secondary text |

### Rooms (5)

Matters, Time & Trust, Contracts, Research, Docket. Together they cover the 71 legal and 51 law actions (see "What moves in from Law").

---

## Images

| File | Screen |
|---|---|
| `images/chambers-a-desktop-home.jpg` | A. Desktop home: Today in chambers |
| `images/chambers-b-contract-file.jpg` | B. A contract file: redline, approve, sign |
| `images/chambers-c-mobile.jpg` | C. Phone: the matter in your pocket |
| `images/chambers-d-identity-sheet.jpg` | D. Identity sheet: palette, type, icons, ribbon |

## A. Home: Today in chambers

*Picture: `images/chambers-a-desktop-home.jpg`. Desktop home. Briefs are the matters; the ribbon is the one accent. Black left rail with five rooms, three briefs tied with pink ribbon, a deadlines list and a trust-reconciled card.*

| On the screen | Real action behind it | Status |
|---|---|---|
| Row of briefs, each with a matter number | `legal.matters-list`, `matters-detail`; `legal.dashboard-summary` | Exists |
| Knots on each brief | `law.obligation-tracker`, `legal.deadlineCheck`, `legal.court-rules-deadline` | Exists; the knot count is a Proposal (a sum of those results) |
| Deadlines list | `legal.calendar-list`, `legal.deadlineCheck`, `legal.ai-court-doc-to-calendar` | Exists |
| Trust account: reconciled | `legal.trust-accounts-list`, `trust-balance`, `trust-reconcile` | Exists. It shows 'reconciled' only if trust-reconcile returned balanced; a mismatch must show in words, not a green tick |
| Five rooms in the rail: Matters, Time & Trust, Contracts, Research, Docket | Maps the current five workbenches (Practice, Analyzer, Docket, Q&A, Case Law) plus Law's contract tabs | Proposal: new information layout |

## B. A contract file: redline, approve, sign

*Picture: `images/chambers-b-contract-file.jpg`. The contract lifecycle on one sheet. The right column is the ribbon, with one knot per open item. Stage strip Draft, Redline, Approval, Sign, Executed; a clause with a redline; a right column of three open knots; version history; Request signature button.*

| On the screen | Real action behind it | Status |
|---|---|---|
| Contract title and sheet | `law.contract-create`, `contract-detail`, `contract-update`, `clause-library`, `clause-add` | Exists |
| Redline: strike and insert | `law.contract-redline-init`, `contract-redline-link`, `contract-diff`, `contract-version-save`, `contract-version-list` | Exists |
| Version history with Compare | `law.contract-version-list`, `contract-diff` | Exists |
| Landlord approval knot | `law.approval-route`, `approval-decide`, `approval-status` | Exists |
| Obligation knot ('insurance certificate by 30 Jun') | `law.obligation-add`, `obligation-tracker`, `obligation-complete` | Exists |
| E-signature knot and the Request signature button | `law.contract-request-signature`, `law.contract-esign`, `contract-verify` | Exists. Law's page calls these; legal also has `esign-envelope-create/send/sign/void`, a second e-sign path (see open questions) |
| Stage strip: Draft, Redline, Approval, Sign, Executed | Derived from the contract's state and the actions above | Proposal: confirm the contract record's real status values first |
| Handwritten margin note | No such action found in legal or law | Proposal, and probably cut. It is generated art, not a spec |
| Playbook check, clause extract | `law.playbook-list`, `playbook-apply`, `clause-extract`, `clause-extract-apply` | Exists, not drawn in this picture; belongs in a side panel |

## C. Phone: the matter in your pocket

*Picture: `images/chambers-c-mobile.jpg`. Phone view of one matter: knots, next hearing, the running timer. One brief tied with pink ribbon reading "3 knots open", then hearing, affidavit, a running timer with a stop button and trust reconciled.*

| On the screen | Real action behind it | Status |
|---|---|---|
| Running timer with a stop button | `legal.timer-start`, `timer-stop`, `timer-list`; `time-entries-create` | Exists |
| Hearing and affidavit deadlines | `legal.calendar-list`, `court-rules-deadline` | Exists |
| Trust: reconciled | `legal.trust-reconcile` | Exists |
| Bottom tab bar with five rooms | Same five rooms as desktop; the kit's 390px tab strip and 44px controls apply | Proposal for the layout; the kit rules exist |

## D. Identity sheet

*Picture: `images/chambers-d-identity-sheet.jpg`. Palette, type, icons and the ribbon texture. Four colour swatches with hex codes, type specimens, six thin-line icons and a pink ribbon with three knots.*

Iconography is thin-line, one weight, in black or foolscap blue-grey, with pink only on the active room. Icons: scales, tied brief, stopwatch, quill, ledger, gavel. Texture is fine paper grain on the canvas and a silk ribbon with real knots.

---

## What moves in from Law (rooms with the actions mapped)

Today there are two pages that point at each other. Legal's header says document depth lives in the Law lens. Chambers makes them one.

| Room | From Legal (71 actions) | From Law (51 actions) |
|---|---|---|
| **Matters** | `matters-*`, `contacts-*`, `conflict-search`, `conflictCheck`, `caseSummary`, `intake-forms-*`, `intake-submit`, `intake-convert`, `ai-matter-update` | `caseAnalysis` |
| **Time & Trust** | `timer-*`, `time-entries-*`, `invoices-from-time`, `invoices-list`, `invoices-mark-paid`, `generateInvoice`, `payment-record`, `payments-list`, `payment-portal-summary`, `trust-*`, `budget-set`, `budget-report`, `realization-rollup` | `billingCalculator` |
| **Contracts** | `contract-analyze`, `contractRenewal`, `doc-templates-*`, `doc-generate`, `documents-list`, `esign-envelope-*` | `contract-*` (create, list, detail, update, delete, review, sign, dashboard, trends, version-save, version-list, diff, redline-init, redline-link), `clause-*`, `approval-*`, `obligation-*`, `contract-request-signature`, `contract-esign`, `contract-verify`, `playbook-*`, `repository-search` |
| **Research** | `legal-question`, `procedure-reference`, `procedure-reference-states-list` | `courtlistener-search`, `recap-docket-search`, `recap-docket-documents`, `citation-graph`, `uspto-patent-search`, `patent-claims`, `statuteLookup`, `search-alert-add/list/remove/check`, `feed` |
| **Docket** | `calendar-*`, `court-rules-deadline`, `deadlineCheck`, `deadlineCalculator`, `ai-court-doc-to-calendar`, `case-list`, `case-add`, `case-delete` | `deadlineTracker` |

Compliance (`legal.complianceAudit`, `complianceScore`) has no obvious room yet. See the questions below.

---

## Signature interactions, motion and states

The Page has no separate motion section. These rules come from its signature definition, screen tables and quality-bar check:

- **The ribbon-knot is the signature.** Every matter is a brief tied with pink tape; one knot per open obligation or deadline.
- **Knots untie only on a server event.** A knot unties when the server confirms it: `law.obligation-complete`, or the deadline clears from `legal.deadlineCheck` / `legal.court-rules-deadline`. A contract's last knot unties on `law.contract-esign`.
- **Pending state is honest.** While the action is in flight, show the pending state. No optimistic untie.
- **Trust state in words.** "Reconciled" shows only if `trust-reconcile` returned balanced; a mismatch must show in words, not a green tick.
- **Numbers carry a source.** Use the kit's `SourcedNumber`: trust balance from `trust-balance`, billed hours from time entries.
- **Knot count** is a Proposal: a sum of `law.obligation-tracker`, `legal.deadlineCheck` and `legal.court-rules-deadline` results.
- **Active room** is the only place pink appears in the icon rail.
- **Reduced motion:** the kit's `prefers-reduced-motion` rule applies (kept in `tokens.css`).
- Loading, empty and error states: use the kit's honest states (not drawn in the concept pictures).

---

## Why it is distinct from the shipped identities

| Shipped identity | Its look | Chambers is different because |
|---|---|---|
| The Booth (studio) | Warm black, brushed metal console, cream VU faces with amber light, tape-red record light. Bebas Neue, Gochi Hand, Share Tech Mono. | Cool silk black with white paper and a pink ribbon. No metal, no amber, no hand-written face. |
| The Auction House (market) | Oxblood band on cream catalogue paper, brass rules, red wax stamp. Cormorant Garamond, Jost. | This is the nearest neighbour: both are serif on cream. Chambers separates on a black rail, pink not oxblood, hairline blue-grey not brass, Crimson Pro, and a ribbon not a wax stamp. See the drift note below. |
| The Reading Room (education) | Library green and mahogany, typewritten cards. Libre Baskerville, Special Elite. | No green, no wood, no typewriter. Chambers is paper and tape. |

> **Drift to fix.** In the phone picture the matter title rendered in oxblood instead of silk black. That moves it toward the Auction House. In a real build, all titles stay in silk black, and pink stays the only warm colour. The same picture is a reminder that image models do not hold a palette exactly.

---

## Quality bar check

Against the playbook's hard rules and the Product Standard:

| Rule | What the concept does | What the build must still do |
|---|---|---|
| Only the left bar and top bar are shared | Chambers draws its own rail, matter strip and body | The current legal page still mounts ShellPreview, RealtimeDataPanel, LensFeedPanel, a floating Ask button and a Court Wire feed. All of these come out of the body. |
| Every motion is tied to a server event | Knots untie only on the named actions | Show the pending state honestly while the action is in flight; no optimistic untie |
| No number without a source and uncertainty | Trust balance, hours and invoice totals appear | Use the kit's SourcedNumber: trust balance from trust-balance, billed hours from time entries |
| Product Standard: complete core workflow | Intake, conflicts, matter, time, invoice, trust, contract, e-sign, research all have a room | Check the 12 requirements per room. Import/export and collaboration are not shown in these pictures |
| Standalone and ecosystem | Research and contracts work alone | Ecosystem links to propose: a matter saved as a DTU, publish a template, message a client |

---

## Open questions for Dutch

1. **Ribbon or pink for lawyers.** Do you like the ribbon as the signature? It is the one idea that makes this read as a law product and not a dashboard. The risk is that pink-on-paper looks soft for a law audience. The alternative is a dark, brass-free direction with the knots in a deeper rose.
2. **The two e-sign paths.** Two exist: `legal.esign-envelope-*` and `law.contract-request-signature` / `contract-esign`. Should Chambers keep both under one Sign button, or retire one? A knot should only untie from one source of truth.
3. **Where compliance and risk flags go.** Compliance (`complianceAudit`, `complianceScore`) and the Analyzer's AI contract risk flags: do they sit inside Contracts as a Review panel, or get their own room?
4. **5 or 6 rooms.** Matters, Time & Trust, Contracts, Research, Docket. Intake and Conflicts could be a sixth room for firms.
5. The Page's route note says `/lenses/law` redirects to `/lenses/legal?tab=contracts`. Is that still the intent now that the rooms are renamed?
6. Do you want a dark mode where the rail colour takes over the whole canvas? This concept is paper-first.

---

## Desk notes on the tokens (added when posting, for the completeness check)

Measured with the kit's WCAG formula (`lib/lens-kit/contrast.ts`) on the four concept colours:

| Pair | Ratio | Kit minimum |
|---|---|---|
| Silk black on paper | 17.41:1 | 4.5 (text) |
| Foolscap blue-grey `#A9B4C2` on paper | **2.03:1** | 4.5 for secondary text. Fine for hairlines, **fails as secondary text** |
| Pink `#D46A86` on paper | 3.26:1 | 3.0 as a control; fails 4.5 as small text |
| White on pink (as in the "Request signature" button in picture B) | **3.38:1** | 4.5 for button text |
| Silk black on pink | 5.33:1 | 4.5 |
| Foolscap blue-grey on silk black | 8.59:1 | 4.5 |
| Pink on silk black | 5.33:1 | 3.0 / 4.5 |

So in a build: foolscap blue-grey stays on hairlines (or on the black rail), secondary text needs a darker blue-grey chosen in the same family, and text on the pink button should be silk black or paper rather than white. These are build fixes inside the palette, not a new look, and still wait for approval.

Other gaps: the Page defines no radii, spacing scale or shadows, so `tokens.css` / `tokens.json` leave those unset rather than invent it. No dark mode is defined (open question 6). The status colours (`--lk-ok/warn/danger`) are not in the concept; the token files carry the kit's light defaults, clearly marked as placeholders.

---

## Cost of this test

| Item | Count |
|---|---|
| Images generated | 4 (home, contract file, phone, identity sheet), no retries |
| One call rejected before generating | 1 (a wrong argument; produced nothing) |
| Files read on the Mac | Playbook, lens kit, product standard, the legal and law pages, and the action names from both server domains. Read-only |
| Page | One |

Plan usage is not on this page: ask for the usage report after this run for the credit number.

## Next steps if you approve the direction

1. **Answer the questions.** Mainly the ribbon, the two e-sign paths and the room count.
2. **Audit pass.** Step 1 of the playbook: confirm each action name against the server, check the contract status values, list the dead surfaces on both pages.
3. **Builders build to this look.** One PR for Legal and Law, with desktop and phone screenshots, old Law links redirecting, and no domain deleted.

> **APPROVED BY FOUNDER (Ramaj) 2026-12-10 23:12 ET – build per this dossier
