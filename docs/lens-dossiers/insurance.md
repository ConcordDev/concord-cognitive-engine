# Lens dossier — Insurance

Filed by B9 on the close of the lens's CB-1451 tickets (2026-11-29), in the
CB-1467 template. Sources: the W1 hand-walk of 2026-11-29 against
concord-os.org (Tester account) and code read from main 9ff75eadd2
(`server/domains/insurance.js`, `concord-frontend/app/lenses/insurance/`,
`concord-frontend/components/insurance/`).

## 1. Purpose

A personal/agency insurance workbench: track policies, claims, clients and
documents; run coverage summaries and gap analysis; manage an agency book
(carriers, renewals, FNOL, certificates, e-sign + binders, producers); and
host mutual-aid / inheritance pacts. The lens works only from the user's own
book — it refuses to invent market data (external quote comparison needs a
real broker API key).

## 2. Layout map

Route `/lenses/insurance` (NorthStarFrame; mode tabs across the top:
Overview · Quotes · GapAnalysis · AMS · Pacts; CTA "Compare quotes" jumps
to Quotes mode).

**Insurance Wallet** (always mounted, above the mode panels;
`InsuranceWalletSection`):
- Dashboard strip (read-only stats): Policies (active count) · Open claims ·
  Annual premium · Renewals due · Reminders · Assets (covered value).
- Tab **Policies** (`InsurancePoliciesPanel`): header count "{n} policies";
  "Add policy" button opens an inline form — fields Carrier, Policy number,
  Kind (select: auto/home/health/life/umbrella/renters/pet/travel/business),
  Insured name, Deductible, Premium, Start date, Renewal date — submit calls
  policy-add; server refusals render in a rose error banner above the form.
  Each policy row: view/edit (edit form has no Carrier field), delete
  (inline confirm), plus per-policy Documents and Beneficiaries sub-forms.
- Tab **Claims** (`InsuranceClaimsPanel`): "{n} claims"; file-a-claim form
  (policy link, carrier, description, amount, date) → claim-file; claim rows
  with status and delete.
- Tab **Vault** (`InsuranceVaultPanel`): stored documents list + upload.
- Tab **Clients** (`InsuranceClientsPanel`): client directory with search
  box; add-client form (name, contact fields) → client-add; per-client
  policy/claim aggregate counts; delete.

**Overview mode**: LiveFeed (domain articles) + RealtimeDataPanel, then
**Coverage Summary** (`InsuranceOverviewPanel`): cards Active / total
policies, Annual premium, Monthly equivalent, Lines of coverage; per-kind
breakdown bars; below it the Renewals-due list (carrier, kind, renewal date,
overdue/due-soon badge). Data: coverage-summary + renewals-due macros,
refreshed on mount and on the wallet's `insurance:data-changed` broadcast
(FIX-insurance-002).

**Quotes mode** (`QuoteCompare`): risk-profile form + "Compare" — runs
comparative rating over the user's own carrier roster (carrier-rate);
external comparison returns the broker-key banner verbatim: "Insurance
quotes require a live carrier broker API. Set INSURIFY_API_KEY or
ZEBRA_API_KEY to enable real quote comparison. Concord does not provide
simulated premium quotes."

**GapAnalysis mode** (`CoverageAnalyzer`): Coverage score (0–100), Critical
gaps count, Cost to close all gaps/mo; per-gap rows (area, current,
recommended, risk level, monthly cost, rationale). Data: coverage-analyze.

**AMS mode — Agency Workbench** (`AmsWorkbench`), tabs:
- Carriers: roster list; add-carrier form (name, AM Best rating, …) →
  carrier-add / carrier-delete; comparative-rate run with an inline error
  line (rateErr).
- Renewals: renewal pipeline list; build/advance controls →
  renewal-pipeline-*.
- FNOL: first-notice-of-loss intake form + list → fnol-intake / fnol-delete.
- Reconcile: statements reconciliation surface.
- Certificates: certificate list + issue form → certificate-*.
- Book: the agency book of business roll-up.
- **E-Sign & Binder** (`ESignBinder`): create-envelope form — Document
  title, Doc type (select: application/endorsement/cancellation/acord_form),
  Linked policy (select), signer rows (Name, Email, Role select:
  applicant/producer/insured/witness), "Add signer", "Create envelope" →
  esign-create. Envelope list: title, doc type, status badge (awaiting
  signatures / completed / voided), "{signed}/{total} signed"; per unsigned
  signer a "Sign now" control → (after FIX-insurance-011) an inline
  type-to-sign confirm: input "Type "{name}" to sign", "Confirm sign"
  (disabled until the typed name matches exactly), "Cancel"; sign refusals
  render as an inline rose error line. Completed envelopes: binder form
  (Term days, Binder carrier, "Issue binder" → binder-issue) and an issued
  binder summary line. Awaiting envelopes: "Void envelope" via
  StickyDeleteConfirm; voided envelopes: "Delete envelope" via
  StickyDeleteConfirm.
- Producers: producer list + compliance surface (`ProducerCompliance`).

**Pacts mode** (`MutualAidPactsPanel`): the pact surface shared with the
Death Insurance lens (see that dossier).

Below the modes: community discussion slot (InsurancePolicyTalk) and a
"More actions" panel (`InsuranceActionPanel`). `ClaimTracker.tsx` exists in
the components folder but is mounted nowhere (dead duplicate claims UI).

## 3. Data

All data flows through `lensRun('insurance', <action>, …)` →
POST /api/lens/run. Server domain: `server/domains/insurance.js`.

Read/written stores:
- The user's insurance artifact: policies[] (id, carrier, policyNumber,
  kind, insuredName, deductible, premium, dates, status), claims[],
  clients[], documents[], beneficiaries[] — per-user, persisted.
- AMS state (`globalThis._concordSTATE.insAms`): Maps keyed by user for
  carriers, renewalPipeline, fnol, statements, certificates, envelopes
  (per-user array capped at AMS_LIST_CAP = 200 via pushCapped). Envelope:
  {id, title, docType, policyId, signers[{name, email, role, signed}],
  status: awaiting_signatures|completed|voided, binder?}.
- Pacts (shared with Death Insurance): per-user pact buckets.

Actions used by the frontend include: policy-add/list/update/delete,
claim-file/list/delete, client-add/list/delete, insurance-dashboard,
coverage-summary, renewals-due, coverage-analyze, carrier-add/list/delete/
rate, renewal-pipeline-*, fnol-*, certificate-*, esign-create/list/sign/
void/delete, binder-issue, pact-write/list.
Validation is by-name refusal (names ≤ 120, identifiers ≤ 64, descriptions
≤ 5,000; real-date and renewal ≥ start checks) — errors return
`{ok:false, error:"carrier must be 120 characters or fewer"}`-style strings
the forms surface. Export rides the platform export (DTU bundle + CSV of
the lens artifact).

## 4. Core actions

The things a user must be able to do, with live verdicts (2026-11-29 walk):

1. **Add and keep a policy** — WORKING [FIX-insurance-001]: created with a
   $500 deductible, persisted across reload. Over-limit fields are refused
   BY NAME — was FAILING (silent truncation at the form cap) [006], fixed
   in the W1 stack.
2. **See an accurate coverage summary** — was FAILING [002]: the summary
   held its mount-time snapshot while policies changed in the wallet above
   it; fixed in the W1 stack (mutation broadcast + re-fetch). Create/delete
   round-trips themselves WORKING [004]; the add-policy form opens inline
   [005].
3. **Get a document signed and bound** — envelope creation WORKING [007];
   the "Create envelope" control exists with that exact label [012]; the
   final "Sign now" step was FAILING [011] (window.prompt gate — dead in
   automated/embedded browsers; refusals console-only), fixed in the W1
   stack with an inline type-to-sign confirm + visible errors.
4. **Compare quotes** — FAILING, held [008]: no create-quote control, and
   external comparison is dark until a broker API key is configured (by
   design — the lens will not simulate premiums). Config decision, not a
   code fix.
5. **Export the book** — WORKING [NT-insurance-export_nothing-062]: DTU
   (868 B) and CSV (411 B) downloads succeed in a near-empty state.

## 5. Check specs

Walker check specs (WALK_CHECKS.md format — route, control, action,
expected outcome) for all 11 of this lens's CB-1451 tickets are filed in
B9's CB-1451 record: `~/workspace/cb1451/w1-results.jsonl` (one check_spec
per ticket; ids CS-insurance-*). The three fix specs (002, 006, 011) are
the re-walk contracts for the W1 stack.

## 6. Known gaps

- FIX-insurance-008 held by name: quote comparison awaits a broker API key
  (INSURIFY_API_KEY / ZEBRA_API_KEY) — desk/founder config decision.
- Envelope-list observation, unreproduced in code: during the walk a
  pre-existing fixture envelope vanished from the list after a test
  envelope was created and deleted. Server storage is a per-user array
  capped at 200, so no single-slot mechanism exists in code; flagged for
  the re-walk to watch.
- Pact creation from this lens needs a second real user as beneficiary;
  the single-account walk proved resolution + rejections from the Death
  Insurance lens, not a completed cross-user pact.
- ClaimTracker.tsx is unmounted dead code carrying a stale duplicate form.

## 7. Redesign notes

No visual decisions here — look and feel are the founder's call. What is
clunky or confusing, functionally:

- The lens is two products on one route — a personal policy wallet and an
  agency management system (AMS). They serve different users; the AMS's
  eight tabs are a lot of chrome for a policyholder who only came to check
  a deductible, and the wallet's simplicity undersells the AMS to an agent.
- Cross-panel freshness depends on the `insurance:data-changed` broadcast
  (FIX-insurance-002); any restructure should keep one obvious mutation
  signal rather than re-coupling panels.
- The E-Sign flow's safety step (type-to-sign) now lives inline like the
  lens's other destructive confirms (StickyDeleteConfirm) — worth keeping
  that one-pattern consistency.
- Market reference points: agency management systems (EZLynx / Applied
  Epic class) for the AMS half; personal policy aggregators for the wallet
  half.

## 8. Policy Folder redesign (2026-12-23, Tier 2)

Approved look: The Policy Folder (Ramaj 2026-12-22 13:19 ET) — manila
folder tabs, cream paper, deep teal ink, amber sole action (Add renewal
reminder). Rooms once: Policies · Cover · Claims · Documents · Renewals.
Cover timeline hero: one row per policy type, solid = recorded period,
hatched = "No cover recorded here — check your documents", pale =
not yet started, diamond = recorded renewal date, real today line,
countdown computed from the same recorded date it displays. Banner:
"This shows what you have recorded. It is not advice."

Money and advice are off. No selling, quotes, pricing, recommendations,
coverage determination, claim filing, or payout prediction anywhere on
the surface. Server honesty (pins in
`server/tests/insurance-policyfolder-honesty.test.js`): empty means
unrecorded (no invented kind/dates/premium/deductible/status); status
derives from recorded dates (expired never active, future =
not_yet_started, no dates = dates_unrecorded; lapsed/cancelled/pending
only as user-recorded state); claim records start "recorded" with a
user-marked 4-step checklist and no auto-payout (claimAmount −
deductible is a prediction, stored only when the user records an actual
payout); `coverage-analyze` refuses instead of scoring/recommending/
pricing; `coverageGap` speaks recorded-period language only;
`premium-schedule` invents no next due date without recorded payments;
documents carry source tags and missing documents name their policy;
`folder-summary` aggregates with stated count basis and per-user
isolation. Manifest tier REAL_WORKSPACE (own records, no carrier feed).

Unsurfaced by design: agency AMS (carriers, renewal pipeline, FNOL,
certificates, e-sign/binders, producer compliance, book-of-business,
commission/loss-ratio/risk analytics), quote comparison (refuses
without a broker API; no quote surface), coverage score/advice, and
death-insurance pacts (their own lens). Old panels remain in tree
unmounted. Ecosystem: Docs, Calendar (renewal reminder + add-to-calendar
only on user action, server-confirmed), Wallet (payments not open),
Accounting records.

Classification: Product Standard — standalone recorded-policy folder;
not ready until merge/deploy + independent live second walk (desktop +
true 390px).
