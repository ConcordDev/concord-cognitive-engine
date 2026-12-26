# Legal (Chambers) — product sheet

Status: stages 0–5 drafted, stage 6 partly built · last updated 2026-12-17 · builder: open · tester: open

**Identity:** Chambers, from `docs/lens-dossiers/chambers/DOSSIER.md` (approved to build; **the look still needs the owner's yes**). The shell already exists: `components/legal/chambers/ChambersShell.tsx` with six rooms and `/lenses/law` redirecting to `?room=contracts`.

**One line:** run a small legal practice, or get one contract, lease or dispute handled properly, in one set of chambers.

## 0. Intake

Lenses merged in: `legal` (home), `law`, `disputes`, `ethics`, plus the compliance parts of `privacy` and `audit`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| legal | 72 | Keep all. Matters, time, trust, intake, docket, research |
| law | 50 | Keep all. Contracts, clauses, redline, approvals, obligations, e-sign, CourtListener, RECAP, USPTO |
| disputes | 25 | Keep the case flow (case-*, evidence-*, offer-*, mediator-*, sla-check) as a **Dispute** matter type. Hide `escrow-*` until money work is back on: today they only write a record |
| ethics | 27 | Review cases (`submitReview`, `addReviewOpinion`, `recordVerdict`) go to Intake & Conflicts. The framework tools (`frameworkAnalysis`, `decisionMatrix`, `biasChecklist`) go to Research. Proposal: confirm at build |
| privacy | 26 | DSAR and DPO work becomes a Compliance panel. The platform privacy page stays where it is |
| audit | 30 | Compliance suite comes in with privacy. The platform audit log and CVE checks stay out |

Surfaces:
- **Keep:** ChambersShell and its six rooms (Matters, Time & Trust, Contracts, Research, Docket, Intake & Conflicts), `ConflictsPanel`, `ContractStageStrip`, `chambers.css`.
- **Merge:** law's contract tabs (already in Contracts), the disputes page (becomes a matter type), ethics and privacy pages (become panels).
- **Drop:** the orphans `ClioSection`, `DocsShell`, `LegalTextSearch` (nothing mounts them).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Solo lawyer | Clio Manage | Open a matter and clear conflicts | New client calls | Engagement letter signed by the client | Conflict search shows no hit, matter exists, signed letter on file |
| Solo lawyer | Clio Manage | Track time and bill it | Timer running on a matter | Client gets an invoice | Invoice PDF lists every time entry, totals match |
| Solo lawyer | Clio Manage | Keep trust money straight | Retainer received | Three-way reconciliation a bar auditor would accept | `trust-reconcile` balances, a mismatch shows in words |
| Solo lawyer | Clio + court rules | Never miss a court deadline | A served complaint | Response filed on time | Deadline on the docket and on their own calendar (.ics) |
| Small business or creator | Ironclad | Get a contract drafted, redlined and signed | A deal agreed by email | Both parties hold the signed PDF | Signature certificate verifies, last knot unties |
| Small business or creator | Ironclad | Keep the promises a contract makes | A signed contract | Insurance certificate sent by 30 Jun | Obligation marked complete before its date |
| Family or tenant | Rocket Lawyer (inference) | Work out a dispute with a landlord | Deposit withheld | Written settlement both sides accept | Dispute case resolved with the accepted offer on file |
| Firm's privacy lead | OneTrust (inference) | Answer a data request in time | A DSAR arrives | Requester gets their data or deletion confirmation | Request closed before its legal due date, with the real deletion done (today only the status changes) |

Real devices and outside services: phone at 390 px for the timer and the docket (the lawyer in a courthouse hallway); CourtListener, RECAP and USPTO live; an email client receiving the signature request.

Won't do: give legal advice ("Chambers organizes your matter; it is not a lawyer"); hold client money (escrow stays a record until money work, and the page says so); e-file with a court.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Open matter · conflicts | Conflict search across contacts and parties | Must | fuzzy name match, show why it hit | none | `conflict-search`, `conflictCheck` | search finds a near-spelling |
| Open matter · intake | Intake form → matter | Must | custom fields, convert | 2 starter forms | `intake-*`, `intake-convert` | convert keeps every answer |
| Bill · time | Timer and manual entries | Must | start/stop, edit, rate per matter, round to 0.1 h | none | `timer-*`, `time-entries-*` | stop after 7 min → 0.2 h |
| Bill · invoice | Invoice from time | Must | pick entries, write-off, PDF | 1 invoice layout | `invoices-from-time`, `generateInvoice` | totals equal sum of entries |
| Trust · reconcile | Trust ledger and three-way reconcile | Must | per-client ledger, bank figure, mismatch in words | none | `trust-*` | a 1-cent mismatch is shown |
| Deadline · compute | Court-rule deadline from a served date | Must | rule set, holidays, service method | FRCP only today; state rules are Expected | `court-rules-deadline`, `deadlineCalculator` | 21-day answer lands on a business day |
| Deadline · out | Docket to the user's calendar | Must | .ics export per matter | none | `calendar-*` (+ .ics, Proposal) | file opens in Google and Apple calendars |
| Contract · draft | Contract from template and clause library | Must | variables, clause insert | 5 starter templates (NDA, services, lease, licence, release) | `contract-create`, `clause-*`, `doc-generate` | variables fill everywhere |
| Contract · redline | Redline, versions, compare | Must | strike/insert, accept/reject, version list | none | `contract-redline-*`, `contract-diff`, `contract-version-*` | diff of v1→v2 shows every change |
| Contract · sign | One e-sign path | Must | signer order, reminders, certificate | none | pick **one** of `law.contract-esign` or `legal.esign-envelope-*` (dossier question 2) | certificate verifies with `contract-verify` |
| Contract · keep promises | Obligations with due dates | Must | owner, date, complete | none | `obligation-*` | knot unties only on server confirm |
| Research · case law | CourtListener and RECAP search | Must | court, date range, save alert | none | `courtlistener-search`, `recap-*`, `search-alert-*` | a saved alert returns new hits |
| Dispute · settle | Dispute case with offers and mediator | Must | evidence list, offer/counter, SLA | none | disputes `case-*`, `offer-*`, `mediator-*` | accepted offer resolves the case |
| Privacy · DSAR | Request intake with legal due date | Expected | type, due date, real deletion | none | privacy DSAR actions | deletion actually removes the data |

## 3. Identity

Keep **Chambers** as written in the dossier: silk-black rail, white paper, one brief-ribbon pink, Crimson Pro / Schibsted Grotesk / Anonymous Pro, and the **ribbon-knot** signature (a knot unties only when the server confirms an obligation, a cleared deadline or a signature). Add it to the playbook's Identity registry when the owner approves the look.

Owner decisions still open (dossier): ribbon pink or deeper rose; which e-sign path survives; where compliance sits; five or six rooms (the build already has six); dark mode.

## 4. First ten minutes and defaults

First open: "Today in chambers", with one sample matter clearly marked **Sample** that the user can delete in one click, and two buttons: **New matter** and **New contract**.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New matter | "Untitled matter" + next matter number | General, with Dispute as a choice | Matters room | the new brief, conflict search open |
| New contract | "Untitled contract" | from template picker | Contracts room, Draft stage | the new contract sheet |
| Start timer | none | on the open matter | stays put, timer pinned in the rail | unchanged |

Empty states: Docket with no dates says "No deadlines yet. Add a served date and Chambers works out the rest." Trust with no account says "Set up a trust account before taking a retainer."

Selection rules: the open matter stays selected across rooms; switching rooms never closes a running timer.

## 5. Data, in and out, edges

Save: a busy practice is about 50 matters, 2,000 time entries a year, a few hundred contracts. Every write goes through the server; a failed save shows on the item, never a silent retry.

| In / out path | Round-trip test |
|---|---|
| Contract out as PDF and DOCX | open in Word, text and redlines intact |
| Contacts in from CSV (Clio export) | 200 rows in, conflict search finds them |
| Docket out as .ics | events land on the right dates and time zone |
| Invoice out as PDF | numbers match the time entries |

| Job | Edge case | Test or reason |
|---|---|---|
| Deadline | served on a Friday before a federal holiday | rule skips the holiday |
| Trust | withdrawal larger than the client's balance | refused in words |
| Sign | signer declines | knot stays tied, contract back to Approval |
| Conflict | same name, different person | shows both with their matters |

## Build plan

1. Settle the dossier questions, then register the identity.
2. Pick one e-sign path and retire the other behind it (no domain deleted).
3. Fold disputes in as a matter type; put ethics review cases in Intake & Conflicts.
4. Add .ics docket export and state court rules (Expected).
5. Make privacy deletion real before the DSAR panel ships.
6. Builder walk at 390/1280/1440/1920, then the role walk by an outside tester.

Reuse: ChambersShell and rooms, `ContractStageStrip`, the lens kit's `SourcedNumber` and honest states, law's redline and diff engine.

## Folded lenses

### tools, e-signature part only (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| E-sign envelopes with HMAC signatures, audit trail, send, verify, void and delete (`esign-create`, `esign-sign`, `esign-send`, `esign-verify`, `esign-verify-token`, `esign-list`, `esign-detail`, `esign-void`, `esign-delete`) | Contracts, Sign. This is a third e-sign path beside `law.contract-esign` and `legal.esign-envelope-*`; it joins the "pick one e-sign path" decision and the losers retire behind the winner |

Moves out: web research (`research`, `research-history`, `research-clear`) to Research; compile (`compile`, `compile-history`) and the GitHub tooling list to Code.

### anon, privacy lab part only (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| k-anonymity generalization, re-identification risk under three attack models, Laplace differential privacy (`anonymize`, `privacyRisk`, `differentialPrivacy`) | Compliance, Privacy lab (wherever the owner settles compliance) |
| Epsilon budget ledger and reset (`privacyBudgetStatus`, `privacyBudgetReset`) | Compliance, Privacy lab, Budget |
| Tor network status (live Onionoo relay and bridge counts) | Compliance, Privacy lab, as a reference card |

The ten-row example dataset stays labelled as a teaching example. The messenger part of anon goes to Messages.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
