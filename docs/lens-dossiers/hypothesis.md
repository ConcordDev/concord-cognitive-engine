# Lens dossier — hypothesis

## 1. Purpose
Hypothesis is the formal hypothesis lab: a user states a falsifiable claim, tracks it through a lifecycle (proposed → testing → confirmed / rejected / refined / archived) with a computed confidence, and runs the classical statistics battery (t-tests, ANOVA, chi-square, correlation, regression) on hand-entered or imported data to test claims. The lens carries a deprecation banner: it is scheduled to merge into the paper lens as a mode; it still works today and everything made here remains the user's.

## 2. Layout map
Three tabs (with keyboard hints): **Lab** (g l) · **Statistics** (g s) · **arXiv** (g a). Shell Export + "Export hypothesis data as .dtu" (↓ .dtu) as on every lens; the deprecation banner sits above the lens header.
- **Lab** — "Hypothesis Lab · FORMAL LIFECYCLE".
  - Stats strip: **total** count · per-status counts (e.g. proposed) · **avg conf** % · **How confidence is computed** (explainer control).
  - **Propose a hypothesis** form: statement textarea (placeholder 'A falsifiable claim, e.g. "Users who complete onboarding day-1 retain 2x longer"', live counter "N / 280"), **Domain (optional)** input, confidence select (**low / normal / high**), **Propose** button.
  - **Search statements…** input and status filter chips: **all · proposed · testing · confirmed · rejected · refined · archived**.
  - Hypothesis list: each card shows the statement, its status, and its confidence %. Empty state: "No hypotheses yet. Propose one above." Detail hint: "Select a hypothesis to track evidence, tests, and predictions."
  - **New hypothesis** button (bottom of the Lab view).
- **Statistics** — "Run the full classical test battery on hand-entered values or imported CSV datasets: t-tests, ANOVA, chi-square, correlation and regression, with assumption diagnostics, multiple-comparison correction, pre-registration…" Per-test panels with value inputs; the significance input is a number field with min 0.001 / max 0.999 and the inline rule "α must be between 0 and 1 (exclusive)"; **Run Test** is disabled until the inputs are valid.
- **arXiv** — paper search/reading surface for the lens (tab present; not exercised in this walk).
- Mobile (390×844, walked 2026-12-02): the **New hypothesis** button renders at y≈736–780, clear of the shell bottom nav (y≈787); no horizontal overflow. (This is the surface FIX-hypothesis-002 found clipped.)

## 3. Data
- Hypotheses are per-user records: statement (280-character counter on the form), optional domain, a lifecycle status, and a confidence the platform computes (the Lab links its own explainer, "How confidence is computed"; a freshly proposed hypothesis walked at 50% with the default 'normal' prior).
- Statistics runs on hand-entered values or imported CSV datasets; tests are computed by the lens's statistics actions (t-test family and the battery named in the tab's intro).
- The lens also offers the standard lens export (header Export + the .dtu export).

## 4. Core actions
1. **Propose a hypothesis and see it tracked** — WORKING (walked 2026-12-02 as builder05: statement proposed → the Lab's stats move to total 1 · proposed 1 · avg conf 50%, and the card renders in the list with its status and confidence; zero console errors).
2. **Run a statistical test with validated inputs** — WORKING on the validation legs (Statistics tab: **Run Test** is disabled with empty inputs; entering α = 2 with samples filled keeps Run Test disabled and the surface states "α must be between 0 and 1 (exclusive)" — the input also carries min/max attributes. A full numeric run to a p-value was not completed in this walk.)
3. **Filter and search the hypothesis list** — PRESENT, lightly exercised (status chips and the search input render; the proposed card appears under its status; deep filter behaviour not separately graded in this walk).
4. **Read related papers (arXiv tab)** — NOT EXERCISED in this walk.

## 5. Check specs
- The Pair 6 cycle check filings for this lens (checker B9, builder B5): the pair's set closed 2/2 DECIDED, VERIFIED entire (fleet log 37,513, corrected at 37,556) — hypothesis-005's split closed on B10's registry leg + B9's Lab leg.
- The wider CB-1451 row set for this lens (programme fold): FIX-hypothesis-001 · -002 (390px New hypothesis clipping) · -003 (Lab/Statistics validation) · -004 · -006 (Ask banner) · -007 (light theme) · NT-hypothesis-export_nothing-177.

## 6. Known gaps
- **Statement length is not enforced (observed live 2026-12-02, this walk):** the Propose form's counter reads "300 / 280" for a 300-character statement, Propose stays enabled, and the submit is ACCEPTED — the over-limit statement lands in the list (the account total went 1 → 2). This is the first leg of FIX-hypothesis-003, still reproducing; that ticket's other two legs (t-test empty input · α range) read CURED in the same walk (see §4.2). The pair cycle's 2/2 closure did not cover this ticket; its state in the wider fold is the office's to reconcile. No fix built at this seat — the dossier walk's deliverable is the finding.
- A full statistical run (values → result) and the arXiv tab were not exercised end-to-end in this walk — coverage gaps in this dossier's evidence, not known defects.
- The lens is deprecated toward the paper lens (banner); no migration date is stated on the surface.

## 7. Redesign notes
- The 280 counter turning into "300 / 280" with no other signal is the kind of quiet over-limit state that reads as permission; whatever the enforcement decision, the counter and the button should agree.
- The Lab's confidence percentage appears on cards with no on-card hint of what moves it; the explainer exists but sits in the stats strip, away from the number it explains.
- The deprecation banner is honest and well-worded; a reader still can't tell whether to invest in this lens or wait for the paper mode — a date or a "your hypotheses carry over" line would close that (the banner does promise work remains yours).
- No visual decisions are made here — look and feel are Ramaj's call.
