# Analytics dossier

**Readiness: Not ready.** None of the three jobs ends well. A shop owner can't bring in a sales table, and the anomaly check misses the month sales fell. A product analyst can only type events in one at a time. A data scientist can't train a run from the page, and Compare ranked the less accurate model first. Statistics are the strong part: Welch's t-test and the A/B test match R to the last digit shown. To reach Developing: one table import (quoted CSV fields intact) feeds charts, tests and funnels; the anomaly and forecast tools give honest answers with dates and intervals; and the hypothesis lifecycle checks who owns a hypothesis before it is confirmed, rejected or deleted.
Claude Doc: https://claude.ai/artifact/2F8gyAkxA8DjGB8Fd68igN

Lens: **Analytics** = Analytics (home, `/lenses/analytics`) + ML (`/lenses/ml`) + Hypothesis (`/lenses/hypothesis`). Moving out: Forecast to Concordia (real weather to Earth), Inference to Research. Coming in: Council's alliance calculators (only the HHI one fits). Batch 3 of the merge map.
Walked: Dec 17, 2026, 13:38–13:46 UTC, on concord-os.org as the test account Conclaude. Desktop at 1440 px wide; phone at 500 px wide (the narrowest the test browser allows, so the 390 px check is not done). Read and test only: nothing published, shared, minted or sent; no hypothesis proposed (the engine can auto-confirm one into a public Fact).
Product plan: PR 3288, `docs/lens-specs/analytics-product-sheet.md` ("The Green-Bar"). Frame: `LENS_ASSEMBLY_LINE.md`.

## 1. Identity

**Who it's for.** Someone with a table and a question: a small-business owner asking why September's sales dipped, a product analyst turning an events export into a funnel and a retention chart, a data scientist comparing two trained runs and writing up which won.
**What it replaces.** Excel or Google Sheets pivots and charts, Mixpanel or Amplitude (funnels, retention, paths), JASP or R for classical tests and APA write-ups, Weights & Biases or MLflow for comparing runs, and a simple forecasting tool.
**One-line pitch (plan's pick, "The Green-Bar").** A 1970s statistics printout: every result prints under its procedure header, and a re-run on the same table and seed overstrikes the line in bold with "REPRODUCED" in the margin.
**Three roles walked.** Shop owner (12 months of sales in the Actions bench: Anomalies, Forecast), product analyst (Events: track, funnel, segment, retention, paths), data scientist (Statistics: t-test, A/B, power, CSV import; ML: experiments, Compare).

**Merge tests (Dutch's three).**

| Lens | Same user intent | Shared workflow | Preserved depth | Verdict |
|---|---|---|---|---|
| analytics (home) | Yes: reading your numbers | Event engines are the funnel and retention room | Bench calculators are toys; Platform view belongs on an admin page | Keep as the home |
| hypothesis | Yes: the statistics battery is the analyst's core | Its dataset store should be the one table store | Deep (Welch, ANOVA, power, APA, pre-registration); the propose/confirm Lab is Concord's belief engine, not the analyst's | Merge the Statistics view; move the Lab to Mind of Concord (plan) |
| ml | Partly: comparing trained runs fits; browsing Hugging Face doesn't | Run tracking fits beside tests; Model Hub, Playground, Deployments, Spaces are model shopping | 11 tabs; the real CPU trainer isn't reachable from the page | Merge Experiments, Compare and the trainer; Hub, Playground, Deploy, Spaces to Agents (plan) |
| forecast | No: it forecasts Concordia's weather and faction moves ("war · soon") | None | n/a | Move to Concordia, as planned. Confirmed live: tier label "Simulated", world id `concordia-hub` |
| inference | No: formal logic (facts, syllogisms, unification) | None | n/a | Move to Research, as planned. Its banner says it merges into Reasoning, which is in Research, so they agree |
| alliance calculators | Only HHI: "how concentrated are my customers?" | HHI as a recipe on any column | `networkAnalysis` is graph work; `compatibilityScore` is fixed-weight tag overlap | Take HHI only (plan). Not walked live; Council's own walk covers the page |
| neuro (not in the plan) | No: EEG/MEG workbench | None | n/a | Linked from every Analytics workspace tab bar, but absent from the merge map; its banner says it merges into Sim. Needs a home decision |

## 2. What full product means

| Stage | Done means | Analytics today |
|---|---|---|
| 0 Intake | Every action and panel listed | Done on PR 3288 sheet: hypothesis 23 + 19 macros, analytics 33 + 6, ml 30, forecast 13, inference 13, alliance 3 |
| 1 Users and jobs | 2–4 roles, 3–6 jobs each, owner approved | Drafted on the sheet (analyst with a CSV); not owner-approved |
| 2 Parity with depth | Musts built to depth with tests | Tests battery matches R; import, charts, pivot, forecast, anomaly, model comparison don't reach depth |
| 3 Identity | Owner picks one pitch | Three pitches; "The Green-Bar" recommended |
| 4 First ten minutes | Starter or guided empty state | Opens on social counters (DTUs, followers, posts); no "Bring a table" start, no example tables |
| 5 Data in and out | Every import and export round-trips | CSV import splits quoted fields; no events import; Export empty (FIX-analytics-008, FIX-hypothesis-005) |
| 6 Build | Mount, merge, restyle | Not started; five separate routes; in-app banners send hypothesis to Paper and neuro to Sim |
| 7–9 Walks | Builder walk, role walk, one re-walk | This dossier is the first role walk |
| 10 Ship | Record and follow-up issue | — |

**Full product, concretely:**
1. One Analytics app that opens on "Bring a table and ask it a question" with Import a table and Try an example table (R's `sleep`, `mtcars`, Anscombe, a 36-month sales series, each stamped "example").
2. One table store: CSV, TSV and pasted cells with RFC 4180 quoting, decimal-comma and date prompts, a column profile with correct median and types, owned storage and a table hash.
3. Explore: pivot and chart (line for dates, bar otherwise), PNG and SVG out.
4. Test: the hypothesis battery as it is today, plus refusals in words for impossible input, and an APA paragraph that pastes into Word.
5. Forecast: dated periods, seasonality when the data shows it, a prediction interval, and a robust anomaly flag (median and MAD) that catches drops as well as spikes.
6. Funnels: an events import (Mixpanel and GA4 CSV with event, user, time), funnels, labelled retention with cohort and return event, paths, segments.
7. Model: train from a table with the existing CPU trainer (`lib/ml-trainer.js`), track only trained runs, and compare on one chosen metric with a baseline.
8. Reports: a page of results you tear off as Markdown or a DTU; the re-run overstrike proves it reproduces.
9. "Your Concord numbers": the user's own DTUs, revenue and posts, read-only. Platform-wide growth moves to an admin page.

## 3. Walk findings

### Top 3 blockers

1. **No way to bring a table, and the one import breaks real files.** The Analytics home has no import at all: the Actions bench takes hand-typed JSON, and Events takes one event at a time with no time field. The only table import is in Hypothesis → Statistics → Datasets, and it splits on every comma (`server/domains/hypothesis.js:1328`, `line.split(delim)`). A test CSV with `"Smith, John"` imported as "10 rows × 3 cols", but the shifted cells turned the numeric `score` column into "categorical", so no test could run on it. There is no chart or pivot anywhere in Analytics.
   - Check: import a CSV saved from Excel with quoted commas, UTF-8 names and blank cells; every column keeps its type; `score` runs a Welch t-test by `group`; the same table draws a line chart and a pivot. Import a 3-column events CSV (event, user, time) and the funnel counts equal the file's totals.
2. **Anyone signed in can confirm, reject or delete anyone's hypothesis, and list shows everyone's.** Confirmed in code, not live (proving it live needs a second account's data). The Ghost Fleet macros (`server/server.js:22947–22966`) pass only an id for `confirm`, `reject`, `delete`, `add_evidence`, `refine`, `archive` and the rest; `hypothesis-engine.js` checks no owner in `confirmHypothesis` (:593), `rejectHypothesis` (:618) or `deleteHypothesis` (:691). `list` is registered `public: true` (:18918) and calls `listHypotheses` (:348), which returns every user's records; `listHypothesesForOwner` (:369) exists but isn't used. Confirm promotes a hypothesis to a public Fact DTU (`_promoteToFact`), so a stranger can publish someone's unfinished claim as fact.
   - Check: a server test with two accounts: B's `confirm`, `reject`, `delete`, `add_evidence` on A's hypothesis each return "not found" and change nothing; `list` for B returns only B's; an unauthenticated `list` returns nothing.
3. **The numbers a shop owner sees mislead.** Twelve months of sales with a September drop (3,200 against about 4,500) and a December spike (9,800). Anomalies flagged only December (z = 3.11) and missed September (z ≈ -1.17), because the spike inflates the standard deviation (`analytics.js:67`, mean and SD including the outlier, |z| > 2). Forecast said "upward · slope 243.357 · last 9800" and then forecast 6,582 for next month, a 33% fall it called upward, with no dates, no interval and no seasonality (`analytics.js:84`, straight line on row number). In ML Compare, a model with accuracy 0.85 and AUC 0.70 ranked below a model with accuracy 0.80 and nothing else, because the score averages whatever metrics are present (`ml.js:625`).
   - Check: on the 12-month series a robust rule (median and MAD) flags both September and December; Forecast prints dated months with an 80% and 95% interval and the word for its direction matches the forecast; Compare ranks on one metric the user picks, shows every metric entered, and refuses to rank models that share no metric.

The site chrome (floating buttons, music bar and banners crowding the bottom) is fixed in unmerged PR 3286. It shows up here too (Ask the analyst sits under the music bar; Run a model and New hypothesis cover content) but is not counted as this lens's blocker.

### Every issue

**Blockers**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| B1 | All | No table import in Analytics; Hypothesis CSV import splits quoted fields (top 1) | Excel CSV with quoted commas imports intact and runs a test |
| B2 | Hypothesis Lab | No owner checks on lifecycle; list returns all users (top 2, code) | Two-account server test |
| B3 | Actions bench, ML Compare | Anomaly misses the drop; forecast undated, no interval, "upward" over a fall; Compare averages unlike metrics (top 3) | Robust anomaly, dated interval forecast, single-metric ranking |
| B4 | ML Experiments | Nothing trains from the page ("nothing trains in the browser"). `experiment-train` (the real CPU trainer, `ml.js:399`) has no caller in the frontend. Simulate epoch writes random numbers into the same metrics a real run would, and the stored epoch isn't marked synthetic; the run then shows "running" forever | Train from a table in the page; synthetic points never stored, or stored and labelled; status reads "waiting for logs", not "running" |

**Serious**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| S1 | A/B test | 150 conversions out of 100 visitors accepted: "Control rate 150%", CI "NaN pp … NaN pp", "Control wins" | Refused in words when conversions exceed visitors |
| S2 | Platform view | Any signed-in user sees platform-wide figures (Users 20, DTUs 533); raw API path "/api/analytics/growth + marketplace" shown as a subtitle (`PlatformGrowth.tsx:65`); chart draws no line or dates, its tag reads 527 against the header's 533 | Move to an admin page; the analyst sees only their own numbers |
| S3 | Events → Retention | D0 50%, D1–D7 0%; bars unlabelled, no cohort or return event shown. D0 should be 100% by definition | Retention names its cohort and return events, D0 = 100%, bars labelled |
| S4 | Advanced → Dashboards | Backend accepts a "retention" widget (`analytics.js:405`) but `computeWidget` (:407) has no branch for it; the UI offers metric, trend, topEvents, segment, funnel only | Retention widget computes, or the backend refuses it |
| S5 | Power analysis | d = 0.5, power 0.8 gives "63 per group"; R's `pwr.t.test` gives 64 (63.77 rounded up). The z approximation undercounts | t-based solve; test against R |
| S6 | Banners and merge plumbing | Hypothesis banner says it merges into **Paper**; `lens-status.ts` has hypothesis → paper, ml → agents, neuro → sim, inference → reasoning; the docs merge map folds hypothesis and ml into Analytics; `lens-merge-map.ts` lists hypothesis as a Research source | One source of truth; banners and redirects match the merge map |
| S7 | Header | "Data tier: Live" beside a status dot that says Offline or CONNECTING on every lens walked; Overview says "your posts have engagement but no views yet" while Posts = 0 | Status matches the connection; the note shows only when it is true |
| S8 | Ask the analyst | Teal button opens Chat; earlier tickets show it answering with platform-wide numbers (FIX-analytics-005) | Answers with the user's own numbers or is removed |

**Works (keep)**

- Welch t-test on R's `sleep` data: t = -1.86081, df = 17.77647, p = 0.07939, d = 0.83, 95% CI [-3.37, 0.21]. Matches R.
- A/B 200/1000 against 240/1000: z = 2.15917, p = 0.03084, CI 0.37 to 7.63 pp, power 58%. Matches the hand calculation (z = 2.16, p = 0.031).
- Events: funnel visit → signup gave 2 → 1, 50%, correct; segment by plan gave free 1, pro 1, correct.
- Event tracking is scoped to the signed-in account (`analytics.js:186`).
- ML Experiments says plainly that nothing trains in the browser; ML log refuses accuracy outside 0–1.

**Minor**

| # | Where | What happened |
|---|---|---|
| M1 | Analytics view switch | Each tab click leaves the old panel or a blank area for about 2–4 s before the new view (AnimatePresence `mode="wait"` keyed on the view) |
| M2 | Advanced → Paths | "1 journeys"; a one-step journey (walktest-u2's single visit) isn't counted |
| M3 | Events | No time field, so events can't be backdated; `distinctId` defaults to "anon" (`analytics.js:199`) |
| M4 | Workspace tab bar | Lists Forecast, Inference and Neuro, which aren't part of this app |
| M5 | ML | 11 tabs, two of them (arXiv, Repos) belong to Research and Code |
| M6 | Phone, 500 px | View strips scroll with no cue and the active tab can sit off-screen (ML on Compare showed Model Hub, Playground, Experiments); the workspace bar cuts "Hypothesis" to "Hypo"; Run a model covers Compare fields. 390 px not checked |

## 4. Visual direction

Go with the plan's **"The Green-Bar"**: a statistics printout you tear off and keep.

- **Layout (desktop ≥1280):** a left rail of rooms (Tables, Explore, Test, Forecast, Model, Funnels, Reports, Your Concord numbers) at 220 px; the open table's name and row count pinned at the top; results print down the centre as pages of fanfold, each under a procedure header line (`PROC TTEST · TABLE sales_q3 · N = 412`); a 300 px right margin for assumptions, notes and the "REPRODUCED" stamp. No floating buttons: Import, New chart, Compare groups live in the top bar.
- **Type:** Doto for room titles and procedure headers only (large sizes), Libre Franklin 13–14 px for controls, PT Mono for every number, column name and run line, tabular figures.
- **Colour:** fanfold white `#F6F7F2` with green-bar stripes kept near grey `#E7ECE4`, dot-matrix graphite ink `#2A2D2A`, perforation grey `#9AA19A`; **olive `#5F6B1F`** as the only action colour. Dark: carbon `#161815`, stripes `#1E211D`, ink `#DDE2D8`, olive lifted to `#8C9A3A`. Red `#A3402E` only for a refused test or failed assumption. Drop the teal pill and the inline hex in RealtimeDataPanel.
- **Signature:** when the server re-runs a saved result on the same table hash, procedure and seed and gets the same numbers, the line is struck a second time in bold with "REPRODUCED" and the date in the margin; if they differ, both lines print and the margin says what changed. Nothing bolds on the client's say-so.
- **Charts:** graphite lines on the green-bar paper, olive for the selected series, intervals as light hatching, dates on every x-axis.
- **Phone (390 px):** one column; rooms become a short menu at the top; the table header stays pinned; the margin becomes a bottom sheet; results scroll as pages.
- **Motion:** almost none. A new page feeds in 160 ms; respect reduced motion.

**Visual-help repos:** MengTo/Skills helps most (`design-first-ui-prompting`, `no-ai-design-slop`, `audit-ai-design-slop`) to keep the printout honest and spare. struqapp/struq-design helps a little: its single token block suits the paper, ink and olive tokens. sickn33/agentic-awesome-skills: only for a general front-end or accessibility skill. Moh4696/open-3d-skills and cloudai-x/threejs-skills don't fit; charts should stay 2D.

## 5. Code map

Repo ConcordDev/concord-cognitive-engine, read at main `689ae1108` on Dec 17.

**Routes and pages**
- `concord-frontend/app/lenses/analytics/page.tsx` (148 lines): eight views (overview, revenue, dtus, actions, platform, events, advanced, funnels); AnimatePresence `mode="wait"` keyed on the view; fixed teal "Ask the analyst" :136–140 (`fixed bottom-8 right-8 z-30`, `bg-teal-400`) to `/lenses/chat?context=analytics`.
- `app/lenses/hypothesis/page.tsx` (141): Lab, Statistics, arXiv; teal fixed "New hypothesis".
- `app/lenses/ml/page.tsx` (203, plus `page.url-tab.test.tsx`, `space/[slug]/page.tsx`): 11 tabs.
- Moving out: `app/lenses/forecast/page.tsx` (321), `app/lenses/inference/page.tsx` (157). Not in the plan: `app/lenses/neuro`.

**Components**
- `components/analytics/`: AnalyticsDeskPanel 526, AdvancedAnalytics 1072, AnalyticsActionPanel 273 (the JSON bench), EventAnalytics 244, FunnelsPanel 154, PlatformGrowth 129 (:65 raw API path), analytics-shared 200, AnalyticsKeepMenu 141.
- `components/hypothesis/`: StatsWorkbench 1432 (CSV paste and file :533, :649; `runTestOnDataset` :587), HypothesisLab 511 (list :107, propose :128, confirm :167, delete :174, id only), ExperimentDesignPanel 219, HypothesisRegistryMenu 146, ArxivFeed 56.
- `components/ml/`: ExperimentTracker 378 (Simulate epoch writes random metrics through `experiment-log` ~:90–105; start :318), ModelComparePanel 176 (:51), MlActionPanel 351, ModelHubPanel 289, DatasetHubPanel 282, DeploymentsPanel 222, SpacesPanel 218, AutoMLPanel 193, InferencePlayground 142, MlRepos 70.
- `lib/lenses/lens-status.ts`: analytics :950 product; ml :104 → agents; hypothesis :234 → paper; inference :248 → reasoning; neuro :365 → sim; forecast :1229 viewer. `lib/lenses/lens-merge-map.ts` lists hypothesis under Research (~:77).

**Server**
- `server/domains/analytics.js`: funnelAnalysis :34, cohortAnalysis :51, detectAnomalies :67, trendForecast :84, event-track :186 (`distinctId` "anon" :199), funnel-build :289, segment :329, retention-report :348, `WIDGET_KINDS` :405, `computeWidget` :407 (no retention branch).
- `server/domains/hypothesis.js`: zTest :310, abTest :368, bayesianInference :427, powerAnalysis :529, tTest :606, anova :716, chiSquare :791, correlation :899, regression :1000, assumptionCheck :1103, multipleComparison :1235, datasetImport :1312 (split :1328), runTestOnDataset :1455, preregister :1559, apaReport :1694.
- `server/domains/ml.js`: experiment-start :326, experiment-log :357, experiment-train :399 (no frontend caller), experiment-finish :490, model-compare :625, automl-templates ~:650.
- `server/emergent/hypothesis-engine.js`: listHypotheses :348, listHypothesesForOwner :369, confirmHypothesis :593, rejectHypothesis :618, deleteHypothesis :691; in-memory `_hypotheses` Map.
- `server/server.js`: hypothesis macros 18856–18960 (list `public: true` :18918), shadowed by the Ghost Fleet loader 22947–22966.
- `server/domains/alliance.js`: compatibilityScore :20, networkAnalysis :150, riskAssessment (HHI) :332.

**Tests today**
- Server: analytics-bench-natural-shapes, analytics-domain-parity, analytics-event-delete, analytics-growth-contract, analytics-keep, analytics-lens-macros, analytics-route; hypothesis-domain-parity, hypothesis-full-build, hypothesis-lab-delegation, hypothesis-status-route; ml-domain-parity, ml-lens-macros, ml-mobile-affordances, ml-public-spaces, ml-training.
- Frontend: HypothesisLab.coverage, StatsWorkbench.coverage, ExperimentTracker.manual-log, MlPanels.coverage.
- Missing: RFC 4180 import, hypothesis owner checks across two accounts, robust anomaly on a series with a drop, forecast interval and dates, A/B refusal, power against R, retention D0, retention widget, Compare on one metric, any test against R's outputs.

**Plan docs on pr3288:** `docs/lens-specs/analytics-product-sheet.md` (this walk confirms its fix list, including the owner checks, CSV split, toy formulas, A/B input, power and retention widget), `docs/SUPER_APPS_MERGE_MAP.md` (Analytics 3 → 1, batch 3).

## 6. Open fix tickets

From `audit/fix-list/fix_tickets.jsonl`.

| Ticket | Status | What | This plan |
|---|---|---|---|
| analytics-001 (high) | fixed, pending verify | 300-char dashboard name gives 500 | Not retested; verify in step 4 |
| analytics-002 | open | Dashboard delete has no confirm | Step 4 |
| analytics-003 | open | Forecast accepts bad dates, zeroes non-numbers | Code now refuses unreadable dates and values (`analytics.js:84` on); verify in step 3 |
| analytics-004 | open | Tracked events can't be deleted | Server test exists (analytics-event-delete); UI not retested; step 5 |
| analytics-005 | open | Ask answer uses platform numbers | Not retested; S8, step 9 |
| analytics-006, 008, 010, 011 | fixed, pending verify | Share Esc, empty export, 390 strip, chat thread delete | 390 not checked; strip still clips at 500; verify in step 9 |
| analytics-007 | open | Platform metrics dashes under Live | Seen again (no line, no dates); S2, step 8 |
| analytics-009 | open | No sort on dashboards or events | Step 5 |
| hypothesis-004 (high) | open | Propose returns "Hypothesis not found" | Not retested (nothing proposed); the Lab moves to Mind of Concord, step 7 |
| hypothesis-001 | open | Reload with 12 lens-run failures | Not measured; step 9 |
| hypothesis-002 | open | New hypothesis clipped at 390 | 390 not checked; Lab moves out |
| hypothesis-003 | open | No validation on statement, α=2 | A/B impossible input seen again (S1); step 3 |
| hypothesis-005 | open | Export empty | Step 2 (tables export) |
| hypothesis-006 | open | Ask answers about Materials | Not retested; step 9 |
| hypothesis-007 | open | Light theme stays dark | Not retested; step 9 |
| hypothesis-008 | open | No deprecation notice | Now shows a notice, but it names Paper (S6); close and fix the text in step 8 |
| ml-001 (high) | open | Playground inference fails for gpt2 etc. | Not retested; Playground moves to Agents |
| ml-002 (high) | open | AutoML templates guidance only; run trains nothing | Not retested; plan drops AutoML |
| ml-003, 004 | open | Experiments never progress; Log metrics no effect | Confirmed: nothing trains from the page (B4); step 6 |
| ml-005 | open | Validation gaps | Step 6 |
| ml-007, 010, 012 | open | Compare renders Playground DOM; tab not in URL; public spaces | Tab is in the URL now (`?tab=compare`), close ml-010; others fold into step 6 or Agents |
| ml-011 | open | Publish: Council rejected DTU, no reason | Not tested (nothing minted) |
| ml-006, 008, 009, 013 | fixed, pending verify | Escape, theme label, 390 overlap, delete layout shift | Delete confirm worked first click today; Run a model still covers fields at 500; verify in step 9 |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

Smallest first. Each ships with the tests named.

1. **Owner checks on the hypothesis lifecycle.** Pass the actor into every Ghost Fleet macro (`server.js:22947–22966`) and the earlier registrations; check ownership in `confirmHypothesis`, `rejectHypothesis`, `deleteHypothesis`, `addEvidence`, `refine`, `archive`; `list` uses `listHypothesesForOwner` and is not public. Test: two-account server test (B gets "not found" on A's items; lists are separate; unauthenticated list empty).
2. **One table store.** RFC 4180 parser (quotes, escaped quotes, CRLF, BOM, blank cells), decimal-comma and day-first prompts, 95%-numeric columns stay numeric with the rest listed, correct median, caps (200,000 rows, 100 columns) said before import, owned storage with a table hash; tables export as CSV (hypothesis-005). Test: Excel fixture with `"Smith, John"` round-trips identical; column profile of 1–10 gives median 5.5.
3. **Honest numbers.** Anomaly by median and MAD with both directions; forecast with dates, 80/95% intervals and seasonality when 24+ periods, direction word from the forecast; A/B refuses conversions above visitors; t-based power (64); Beta CI and `modelEvaluate` recall fixes from the plan; `ok:false` on failures. Test: each against R or a hand calculation, including the 12-month series flagging September and December.
4. **Explore room.** Chart and pivot from any table (line for dates, bar otherwise), PNG and SVG out; dashboards get delete confirm (analytics-002) and length validation (analytics-001). Test: a table draws a dated line chart; SVG opens in Slides.
5. **Events import and funnels.** Import an events CSV (event, user, time; Mixpanel and GA4 presets); retention names cohort and return events with D0 = 100% and labelled bars; retention widget computes; paths count one-step journeys; delete and sort events (analytics-004, 009). Test: imported totals equal the file's; retention fixture with known D1 and D7.
6. **Model room.** Wire `experiment-train` to a "Fit a model" button on a table (logistic or linear, 80/20, seed shown); remove Simulate epoch or store its points labelled synthetic and kept out of Compare; status says "waiting for logs" until a point arrives; Compare ranks on one chosen metric, shows every metric entered, refuses models with no shared metric, shows a baseline. Test: train on Anscombe or `mtcars`; Compare fixture where averaging and single-metric ranking disagree.
7. **Lab out, HHI in.** Move the propose/confirm Lab to Mind of Concord; add Concentration (HHI) as a recipe on any column (50/30/20 gives 3,800); `networkAnalysis` to Graph; drop `compatibilityScore`. Test: HHI fixture; Lab route redirects.
8. **One map, honest headers.** `lens-status.ts` and `lens-merge-map.ts` match the docs merge map (hypothesis and ml → analytics; forecast → concordia; inference → research); decide neuro's home; banners match; Platform growth moves to an admin page; workspace bar lists only this app's rooms; status pill matches the connection (S7). Test: each old route lands on the right room; a non-admin can't see platform totals.
9. **Green-Bar restyle and first ten minutes.** Tokens, Doto / Libre Franklin / PT Mono, rooms rail, printout pages, the overstrike on re-run; "Bring a table" start with example tables stamped "example"; Ask the analyst uses the user's own numbers or is removed; phone layout at 390. Test: visual snapshots at 390/1280/1440/1920 with nothing overlapping; re-run of a saved t-test overstrikes; a new account reaches a test result from an example table in two clicks.
10. **Redirect and walk.** `/lenses/hypothesis` and `/lenses/ml` redirect to rooms; Hub, Playground, Deployments and Spaces go to Agents; builder walk at 1440 and 390, then a role walk with a real Shopify export. Test: route redirects; walk recorded on the product sheet.

## 8. Finished-product checklist

From `LENS_ASSEMBLY_LINE.md`. Ticked only where true today.

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: shop owner blocked at import and anomaly, analyst blocked at import, data scientist blocked at training and Compare)
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (the test battery is close; import, charts, forecast and models aren't)
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason (ML says nothing trains in the browser; A/B and anomaly say nothing about their limits)

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works (CSV splits quoted fields; no events import)
- [ ] Every way out round-trips (Export empty per tickets)
- [ ] Saved work from the old version still loads (not tested; no earlier work in this account)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (hypothesis lifecycle fails in code)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus
- [x] What the user just made stays on screen after create (events, dataset, experiment, Compare result all stayed)
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in Conclaude

All private; nothing minted, published, shared or sent.
- Analytics event log, 3 events: `walktest_visit` (user walktest-u1, plan=free), `walktest_signup` (walktest-u1, plan=free), `walktest_visit` (walktest-u2, plan=pro). There's no delete in the page (FIX-analytics-004).
- Hypothesis Statistics history may hold the t-test, A/B and power runs from this walk, if History records them.
- Deleted after use: dataset "walktest CSV quote check" and ML experiment "walktest run A".
- Not saved anywhere: the Actions bench sales series and the ML Compare entries (walktest-m1, walktest-m2).
- No hypotheses, DTUs, dashboards or spaces created.
