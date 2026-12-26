# Analytics — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** bring a table, get a straight answer: import a CSV, explore it with pivots and charts, test a difference properly, forecast a series with honest error bars, fit a simple model, and send a chart and two sentences to the person who asked.

## 0. Intake

Lenses merged in: `analytics` (home), `hypothesis`, `ml`. Proposed to leave the group: `forecast`, `inference`. Arriving from Council: alliance's three "diplomacy calculators".

Who this app is for: an **analyst with a CSV** (Hex, Observable, Tableau, JASP), not a data scientist training models. Today the five lenses answer five different questions. Only `hypothesis` (a real statistics battery over imported CSV tables) and `analytics` (funnels, retention and paths over an event log) serve that analyst; `ml` is mostly a Hugging Face browser; `forecast` is Concordia's weather; `inference` is formal logic.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| hypothesis | 23 in `domains/hypothesis.js`, plus 19 macro names in `server.js` (18856–18960, some shadowed by the Ghost Fleet loader at 22947) | **Keep the statistics battery as the core:** `tTest` (Student, Welch, paired, one-sample), `anova`, `chiSquare`, `correlation`, `regression`, `zTest`, `abTest`, `bayesianInference`, `powerAnalysis`, `assumptionCheck`, `multipleComparison`, `apaReport`, `preregister`, `recordOutcome`, `analysisHistory`. Its `datasetImport` / `datasetList` / `runTestOnDataset` become **the one table store**. **Move** the lifecycle engine (`propose` … `confirm`, `HypothesisLab.tsx`) to Mind of Concord: it is Concord's own belief engine and promotes hypotheses into public Fact DTUs. **Drop** the arXiv tab (Research owns arXiv) |
| analytics | 33 in `domains/analytics.js`, plus 6 `register()` macros in `server.js` (37254–37300) | **Keep** the event engines (`funnel-build`, `retention-report`, `path-analysis`, `segment`, `breakdown`, `cohort-build`, `range-compare`, `alert-*`, `dashboard-*`) and feed them from an imported events table. The bench calculators (`funnelAnalysis`, `cohortAnalysis`, `detectAnomalies`, `trendForecast`) fold into the Explore and Forecast rooms after the fixes below. **Keep** Overview, Revenue and DTUs (`/api/social/*`, `/api/economy/transactions`, server-scoped to the caller) as a read-only "Your Concord numbers" room. **Move** `world-summary` to Concordia and `global-summary` plus Platform growth to a platform admin page |
| ml | 30 in `domains/ml.js` | **Keep** `datasetProfile`, `modelEvaluate`, `experiment-train` (the seeded CPU trainer in `lib/ml-trainer.js`) and run tracking for trained runs as the Model room. **Move (proposal)** `model-hub`, `model-card`, `playground-infer`, `dataset-hub`, `deploy-*`, `space-*` to Agents: that is someone choosing a hosted AI model, not someone analysing a table. **Drop** `hyperparameterSuggest`, `automl-templates`, `automl-run` (rules of thumb presented as a run), `MlRepos` (Code has repos) and the arXiv tab |
| forecast | 13 `register()` macros in `server.js` (12 at 95950–96080 calling `lib/world-forecast.js`, `realWeather` at 39788), an export provider at 96083; no `domains/forecast.js` | **Move out.** It forecasts a Concordia world's weather, faction momentum and drift events (`worldId = "concordia-hub"`), not a user's data. World forecast, alerts and archive go to Concordia; `realWeather` (Open-Meteo, 7 fixed cities) goes to Earth |
| inference | 13 in `domains/inference.js`, plus 6 macros in `server.js` (18801–18829) behind `/api/inference/*` in `routes/domain.js` | **Move to Research** as the argument map's logic checker: facts, rules, syllogisms, forward and backward chaining, unification. It is formal logic, not statistical inference. **Drop** `InferenceFrameworks.tsx`, a GitHub list of LLM serving engines (a third meaning of the word) |
| alliance (from Council) | 3 in `domains/alliance.js` | **Partly fits.** `riskAssessment` computes a real Herfindahl-Hirschman index of dependency shares: keep it as a general **Concentration (HHI)** recipe on any column (customer revenue, supplier spend). `networkAnalysis` (degree, structural holes) is graph analysis: send it to Graph, whose survey already analyses the charted stars. `compatibilityScore` is Jaccard overlap of typed tag lists with fixed weights (0.3 / 0.35 / 0.15 / 0.2): drop it |

**Count change: none.** The Analytics row in `docs/SUPER_APPS_MERGE_MAP.md` becomes `analytics`, `hypothesis`, `ml` (3 → 1); `forecast` joins the Concordia list (25 → 26) and `inference` joins Research (6 → 7). Every one of them still leaves the shelf, so the total stays 164. The Agents and Graph moves are parts of lenses.

**Fix before ship:**
- **Anyone can confirm anyone's hypothesis into a public Fact.** `hypothesis.confirm`, `reject`, `delete`, `add_evidence` and the rest (`server.js` 18946–18960) pass no actor and the engine checks no owner; `list` calls `listHypotheses`, which returns every user's hypotheses although the dossier calls them per-user. `confirmHypothesis` writes a DTU with `ownerId: "hypothesis-engine"` and `visibility: "public"` (`emergent/hypothesis-engine.js` around line 196), and the engine also auto-confirms from its own confidence score. Fix with owner checks before it moves to Mind of Concord.
- **One shared rule base for everyone.** `inference.add_rule` is registered `public: true`, takes no actor, and writes to `STATE.reasoning.knowledgeBase.rules`; `forward_chain` derives over that shared base. A rule one person adds changes everyone's answers. Scope rules per user before the move to Research.
- **Event analytics has no way in.** There is no ingest endpoint, key, SDK or CSV import; the only caller of `event-track` is the one-event form. `distinctId` defaults to "anon", so typed events collapse into one "user" and funnels and retention count one person. `docs/lens-specs/analytics.md` claims "~95% of Mixpanel"; that cannot hold without data. Add an events-table import (event, user, time, properties) as a Must.
- **Typed numbers shown as results.** `experiment-log` stores hand-typed accuracy and loss in the same record and chart as trained runs (only a `local-trained` tag differs) and `model-compare` ranks them and names a "winner". `dataset-register` stores typed sample and feature counts as a "versioned dataset hub" with no data in it, and `automl-run` marks "Profile dataset" done from those typed counts. `docs/lens-specs/ml.md` claims "~85% of Hugging Face" and "deployments with scaling"; `deploy-scale` refuses every call.
- **Toy formulas labelled as analysis.** `featureImportance` is 0.7 × |correlation| + 0.3 × min(1, variance), so changing a column's units reorders the ranking. `trendForecast` fits a straight line on row number, ignores the dates, gives no interval, and its "confidence: moderate" means only n ≥ 10. `detectAnomalies` flags |z| > 2 with the outlier inside its own mean and SD, which hides big spikes in short series; the alert version also skips days with zero events. `model-compare` averages AUC with accuracy into one "score".
- **Numbers that come out wrong.** `datasetProfile` takes median and quartiles as index picks (median of 1 to 10 reads 6, not 5.5). The Beta "95% credible interval" in `bayesianInference` is mean ± 1.96 SD clipped to 0 and 1, not Beta quantiles, which is wrong for small counts. `abTest` accepts more conversions than visitors and zero visitors (NaN), and reports post-hoc "statistical power" from the observed effect, which tells you nothing new. `powerAnalysis` uses the z approximation: 63 per group for d = 0.5 where the t-based answer is 64. `modelEvaluate` builds its classes from the actuals only, so a prediction of a class that never occurs vanishes from the matrix and recall is overstated; F1 is computed from already-rounded percentages.
- **CSV import breaks on ordinary files.** `datasetImport` splits each line on the delimiter, so a quoted field such as "Smith, John" becomes two columns. There is no row or size cap, and whole tables live in the shared state blob (`hypothesisLens` in `lib/lens-state-persistence.js`).
- **Failures dressed as answers.** The bench calculators and `experiment-train` answer bad input with `ok: true` and a message (for example `trendForecast` on an unreadable date), so a screen can draw a result card. Return `ok: false` with the reason.
- **A widget that can't work.** `dashboard-save` accepts kind "retention", but `computeWidget` has no branch for it, so the saved widget shows "unknown widget kind".
- **Shared chrome and loose colour.** `RealtimeDataPanel` sits in the hypothesis, inference and ml pages; `AnalyticsActionPanel.tsx` carries inline hex accents; the teal "Ask the analyst" button opens Chat, which answered with platform-wide figures in the 2026-11-29 walk (dossier FIX-analytics-005).

**What already computes correctly (checked in code, keep it):** the t, F and chi-square p-values use the regularised incomplete beta and gamma functions (`betaInc`, `gammaP` in `domains/hypothesis.js`), not lookup tables; Welch degrees of freedom, the pooled and paired forms, Holm and Benjamini-Hochberg, and the D'Agostino skewness and kurtosis normality test follow the textbook formulas. The Beta-Binomial Bayes factor is a Savage-Dickey ratio at p = 0.5, which is fine if the screen says the null is 0.5. `funnel-build` respects event order per user, and `riskAssessment`'s HHI is the standard sum of squared shares. `lib/ml-trainer.js` is honest about its limits (seeded, CPU, 5,000-row cap, refuses degenerate input), though it standardises before the split, so the holdout's own mean leaks in slightly: standardise on the training rows only.

The Agents sheet (`docs/lens-specs/agents-product-sheet.md`) does not list the Hugging Face pieces yet; that move needs the owner's yes and a line there.

Duplicates: three data stores (hypothesis tables with real rows, ml's typed dataset registry, analytics' event log); two funnel engines (`funnelAnalysis` over typed counts, `funnel-build` over events); three cohort and retention tools (`cohortAnalysis`, `cohort-build`, `retention-report`); two anomaly detectors; three "forecast" meanings (`trendForecast`, `temporal.forecast` in `domains/temporal.js`, Concordia's world forecast); two power calculators (`powerAnalysis`, the sample size inside `abTest`); two hosted-inference paths (`playground-infer`, `deploy-invoke`); three arXiv feeds counting Research's; two "hypothesis" ideas (a statistical null versus the belief engine).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Analyst with a spreadsheet (ops, marketing, small business) | Hex, Tableau, Excel pivot tables | Answer "why did sales drop last quarter?" | A Shopify or QuickBooks CSV export | A chart and two sentences in Monday's email | Pivot totals match the source file's totals; the chart exports as PNG and SVG |
| Product or growth lead | Mixpanel, Amplitude | Find where sign-ups drop off | An events export (event, user, time) | One fix picked at stand-up | Funnel counts match a hand count on a 20-user sample; paths and retention agree with the funnel |
| Student or researcher | JASP, GraphPad Prism | Compare two groups and write it up | Lab or survey data in a CSV | A results paragraph in the thesis | Test chosen with its assumptions checked; numbers match R to 4 decimals; APA paragraph pastes cleanly |
| Marketer | Evan Miller's A/B tools, Optimizely stats | Decide whether the variant wins | Visitors and conversions per arm, and a planned sample size | Ship or don't ship | Planned n set before the test; z, p and the interval match a hand calculation; no "winner" before the planned n |
| Planner or shop owner | Excel FORECAST.ETS, Prophet | Forecast next quarter's demand | Three years of monthly sales | An order quantity | Forecast with 80% and 95% bands, a holdout error (MAPE) shown, seasonality detected or not, said plainly |
| Data-curious builder | scikit-learn, JASP Machine Learning | Predict churn yes or no from a customer table | A table with a churned column | A list of at-risk customers to call | Model trained on a split it never tested on; holdout accuracy, confusion matrix and baseline shown side by side |

Real devices: a laptop at 1280 to 1920 px (tables need width); a phone at 390 px to read a saved report or check an alert.

Won't do: GPU or deep-learning training (the trainer is a small CPU trainer, say so); hosting or serving models (Agents); live database connections in v1 (Later); financial, medical or legal advice from a result; paid plans, seats or billing (payments wait, money work is off). The Revenue view in "Your Concord numbers" only reads the caller's ledger.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Bring · import | Import a table | Must | CSV, TSV, paste; quoted fields; header on or off; decimal comma; date detection; preview before saving; row cap stated | example tables, each stamped "example" with its source | `datasetImport` with a **new** RFC 4180 parser and caps | "Smith, John" lands in one column; 1,5 reads as 1.5 when decimal comma is chosen |
| Bring · events | Import an events table | Must | map columns to event, user, time, properties | none | **new** `events-import` into the event log | 3 users, 10 events: `funnel-build` counts match a hand count |
| Look · profile | Column profile | Must | type, count, missing, distinct, min, max, mean, median, quartiles, histogram | none | `datasetProfile` with interpolated quantiles | median of 1 to 10 is 5.5 |
| Look · pivot | Group, filter, summarise | Must | rows, columns, sum, mean, count, distinct, filters, sort | none | **new** `table-pivot` (reuse `breakdown` logic) | totals equal the column sum |
| Look · chart | Chart from columns | Must | line, bar, scatter, histogram, box; axis labels with units; export PNG and SVG | none | **new** `table-chart-data` (bins and aggregates on the server) | histogram bin counts add up to n |
| Test · groups | Compare groups | Must | t-test (Welch default), ANOVA, chi-square; assumptions shown before the result; effect size with interval | plain explainers per test | `tTest`, `anova`, `chiSquare`, `assumptionCheck`, `runTestOnDataset` | Welch on R's `sleep` data: t = -1.8608, df = 17.776, p = 0.0794 |
| Test · relate | Correlation and regression | Must | Pearson and Spearman, simple regression, multiple regression (**new**: today's `regression` is one x only), coefficients with CIs, residual plot | none | `correlation`, `regression` | coefficients match R's `lm()` on `mtcars` mpg ~ wt |
| Test · many | Multiple-comparison correction | Must | Bonferroni, Holm, BH | none | `multipleComparison` | Holm matches R's `p.adjust` |
| Test · A/B | A/B test with a plan | Must | planned n first, two-proportion z, interval, refuse impossible input, no post-hoc power | none | `abTest`, `powerAnalysis` (t-based) | 200/1000 vs 240/1000 gives z = 2.16, p = 0.031; d = 0.5 needs 64 per group |
| Test · write | Results paragraph | Expected | APA style, copy as text | none | `apaReport` | pastes into a document with symbols intact |
| Forecast · series | Forecast with error | Must | uses the date column, gaps shown, linear trend or seasonal (ETS), 80% and 95% bands, holdout MAPE, horizon cap | none | `trendForecast` rebuilt, **new** ETS | a straight line y = 2x + 1 forecasts exactly; bands widen with the horizon |
| Watch · anomalies | Anomaly flags | Must | robust rule (median and MAD), zero days filled, the rule named on screen | none | `detectAnomalies`, `alert-*` rebuilt | one spike in 30 days is flagged even when it doubles the mean |
| Funnel · steps | Funnel, retention, paths, cohorts | Must | ordered steps, conversion window, day 0 to 30 retention, top paths, did-X-not-Y | none | `funnel-build`, `retention-report`, `path-analysis`, `cohort-build`, `range-compare` | retention day 1 matches a hand count |
| Model · fit | Fit a simple model | Must | logistic regression, linear regression (**new**), k-means; holdout split; baseline; confusion matrix | none | `experiment-train`, `modelEvaluate` fixed | a prediction of an unseen class counts against recall |
| Model · track | Compare trained runs | Expected | only server-trained runs on the leaderboard; typed runs labelled "reported, not run here" | none | `experiment-list`, `model-compare` | a typed run never wins the leaderboard |
| Share · report | Saved report | Must | charts, tables, test results, notes; reload shows the same numbers | none | `dashboard-*` widened to table widgets | a retention widget renders |
| Business · concentration | Concentration (HHI) | Expected | any share column, bands named | none | alliance `riskAssessment` generalised | shares 50/30/20 give HHI 3,800 |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and the A pitches in this PR: not The Star Chart's star atlas, not The Situation Room's ops wall, not The Margin's ivory and indigo, not The Calc Pad's green computation paper, not The Notebook's graph paper.

**A. The Green-Bar (recommended).** The fanfold printout from a 1970s computing centre's statistics run: pale green-and-white bars, tractor-feed holes down both edges, perforations between pages, dot-matrix type, the analyst's pencil ticks in the margin. Every procedure prints under a header line (`PROC TTEST · TABLE sales_q3 · N = 412`), and a report is a stack of pages you tear off and keep.
- **Signature: the overstrike.** When the server re-runs a saved result on the same table, procedure and seed and gets the same numbers, the result line is struck a second time in bold, the way line printers made bold, with "REPRODUCED" and the date in the margin. If the numbers differ, both lines print and the margin says what changed. A first run never overstrikes; nothing bolds until the server's re-run returns.
- **Palette family:** fanfold white, green-bar stripes kept pale and greyed, dot-matrix graphite ink, perforation grey; **olive** (a dark yellow-green, like an old keypunch's olive housing) is the only action colour.
- **Type:** Doto for procedure headers and room titles (a dot-matrix face, large sizes only), Libre Franklin for controls, PT Mono for every number, column name and run line.
- **Check at pitch:** nearest neighbour is The Stall's till roll, another paper strip; the Green-Bar's signature is a re-run and overstrike, never a line feeding out on a sale. Olive sits near Proof's lime and The Departure Board's signal green: keep it dark and yellow, never bright. The green bars must stay near grey so olive reads as the only colour.

**B. The Pen Plotter.** A plotter on drafting film with a carousel of fibre-tip pens. Signature: the fitted line and its band are drawn by the pen only when the server returns the series. Clear for charts and forecasts, thin for tables and tests. Risk: drafting film sits close to The Calc Pad (Engineering) and Trades' Blueprint pitch.

**C. The Statistical Atlas.** W.E.B. Du Bois's hand-drawn data portraits for the 1900 Paris Exposition: bold gouache shapes on buff board. Signature: a chart's fill paints in only when the server returns its numbers. Beautiful and memorable. Risk: buff sits near The Almanac, "atlas" near The Star Chart, and bold painted shapes can make small differences look large, which matters in a stats app.

## 4. First ten minutes and defaults

First open: "Bring a table and ask it a question." Two buttons: **Import a table** and **Try an example table**. Examples are public datasets (R's `sleep`, `mtcars`, Anscombe's quartet, a 36-month sales series), each stamped "example" on every page that uses it, and never mixed into the user's own tables.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Import a table | file name without extension | types guessed, shown for confirming | Tables | the column profile |
| New chart | "<y> by <x>" | line if a date column is picked, else bar | Explore | the y-axis picker |
| Compare groups | "<measure> by <group>" | Welch t for two groups, ANOVA for more, chi-square for two categories | Test | assumptions panel, then result |
| New forecast | "<series> forecast" | needs a date column; 12 periods; seasonal if the data shows it | Forecast | the horizon |
| Fit a model | "<target> model" | logistic for yes/no, linear for numbers; 80/20 split, seed 42 shown | Model | the confusion matrix |
| Import events | file name | event, user, time mapped | Funnels | a two-step funnel from the top two events |

Empty states: Tables says "Import a CSV or paste a table. Nothing leaves your account." Funnels says "Import an events export (one row per event: name, user, time) to see funnels and retention." Test never shows a p-value without the test's name, n and assumptions beside it.

Selection rules: the open table stays open across rooms; a result always names its table and the time of the run.

## 5. Data, in and out, edges

Save: v1 caps a table at 200,000 rows and 100 columns and says so before import. Tables move out of the shared state blob into the database or artifact storage, owned by the user; results store the table's hash so a re-run can prove it used the same data.

| In / out path | Round-trip test |
|---|---|
| CSV, TSV, pasted cells in | Excel "Save as CSV" with quoted commas, UTF-8 names and blank cells imports intact |
| Events export in (Mixpanel and GA4 CSV) | event counts equal the source's totals |
| Table out as CSV | re-imported, identical |
| Chart out as PNG and SVG | opens in Slides and Word at full sharpness |
| Report out as Markdown and DTU | numbers and run times match the screen |
| Results paragraph copied | APA symbols (t, p, η²) survive a paste into Word |

| Job | Edge case | Test or reason |
|---|---|---|
| Import | decimal commas and day-first dates | asks once, then parses correctly |
| Import | a column that is 95% numbers | stays numeric; the 5% listed as unreadable, never zeroed |
| Test | n below 8 | normality check refuses in words; test still runs with a warning |
| Test | zero variance | refused in words, no p-value |
| Forecast | gaps in the dates | shown on the chart; not silently closed up |
| Forecast | horizon longer than the history | refused past one season or the history length |
| A/B | conversions above visitors | refused in words |
| Model | one class is 95% of rows | baseline accuracy shown next to the model's |

## Build plan

0. **Owner check first (from the Dec 17 walk).** Any signed-in user can confirm, reject or delete anyone's hypothesis. Take the user from the session, check ownership on all three actions, and test it. This holds wherever the hypothesis lifecycle ends up.
1. Owner picks the identity and approves the moves: forecast to Concordia (real weather to Earth), inference to Research, the hypothesis lifecycle to Mind of Concord, the Hugging Face pieces to Agents, `networkAnalysis` to Graph.
2. One table store from hypothesis' datasets: RFC 4180 parser, caps, owned storage, table hash. `dataset-register` becomes a view of it; the event log takes imported events.
3. Correctness and honesty fixes from section 0, each with a test against R or a hand calculation.
4. Rooms: Tables, Explore (pivot and chart), Test, Forecast, Model, Funnels, Reports, Your Concord numbers. No shared chrome, one token file.
5. Redirect `/lenses/hypothesis` and `/lenses/ml` to rooms here; `/lenses/forecast` and `/lenses/inference` to their new homes. No domain deleted.
6. Builder walk at 1440 px and 390 px, then a role walk as an analyst with a real Shopify export answering one question end to end.

Reuse: hypothesis' numerics (`logGamma`, `betaInc`, `gammaP`, `normInv`) and the whole test battery, `assumptionCheck`, `multipleComparison`, `apaReport`, `preregister`; analytics' event engines; `lib/ml-trainer.js`; alliance's HHI.

## Folded lenses

### global (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Search the World Bank catalogue and pull an indicator in as a table (`searchIndicators`, `indicatorTimeseries`) | Tables, a "World data" source beside Import a table |
| Country profile and quick country facts (`countryProfile`, the REST Countries atlas) | Tables, World data, Country profile panel |
| World map of one indicator, latest value per country (`choropleth`) | Explore, Map chart type |
| Countries side by side over the years (`compareCountries`) | Explore, line chart with one line per country |
| Two indicators across countries, year by year (`scatterExplorer`) | Explore, scatter chart with a year slider |
| Correlation matrix of 2 to 6 indicators with collinearity flags (`correlationMatrix`) | Test, Relate, Correlation matrix view (works on any table, not only World Bank) |
| Development index: rank countries on several indicators with min-max scores and grades (`aggregateDashboard`) | Explore, Composite index recipe, beside Concentration (HHI) |
| Saved and shared explorer views (`saveView`, `listViews`, `renameView`, `deleteView`) | Reports, saved views |

Dropped: `crossDomainSearch` (search across apps belongs to platform search); the Search tab's DTU browser (The Binder already lists DTUs); the stat cards, which only count curated lists.

### temporal (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Import, list, open and delete a series (`dataset-import`, `dataset-list`, `dataset-get`, `dataset-delete`) | Tables (into the one table store; temporal's own series store retires) |
| Forecast with confidence bands, Holt-Winters with holiday effects (`forecast`, `holidayForecast`) | Forecast, as the engine behind the ETS Must (replaces the straight-line `trendForecast`) |
| Backtest five baseline models, ranked by MAE, RMSE and MAPE (`backtest`) | Forecast, Accuracy tab (the holdout MAPE Must) |
| Trend, seasonal and residual split; several seasonal periods at once (`timeSeriesDecompose`, `multiSeasonality`) | Forecast, Decompose tab |
| Changepoints with the size of each shift (`changepoints`) | Forecast, Changes tab |
| Anomalies by z-score and IQR with a consensus flag (`anomalyDetection`) | Forecast, Anomalies panel, feeding `alert-*` (the robust anomaly Must) |
| Lead and lag between two series (`crossCorrelation`) | Test, Relate, Lead and lag view |
| Expected, optimistic and pessimistic trend scenarios (`simulate`) | Forecast, Scenarios tab |

Dropped: the Rhythms tab (time crystals, archaeology and substrate diff read Concord's own activity, so they go to Mind of Concord); the Tooling tab (a GitHub repo list; Code has repos); the five `server.js` temporal-reasoning helpers (`validate`, `subjective`, `recency`, `frame`, `simTimeline`), which have no screen and stay as REST utilities.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
