# Code (Proof): folded lenses

Code has no product sheet yet; when `docs/lens-specs/code-product-sheet.md` is written, it absorbs this file under "## Folded lenses".

Proof's navigation today (`components/code/proof/Workbench.tsx`): the start screen (Projects, New project, Import from GitHub, Trending), the rail panes Files, Search, History, Agent, Library and the flagged Fix pipeline, the editor with its Dock (Problems, Output, Tests, References, Blame), the Proof Strip, and the Review view with the push dialog. The folds below add two rail panes: **Quality** (scans, debt, rules, modernization) and **Repo** (issues, pull requests, actions, security, insights, forks). Every scan reads the open Code project, so the separate pasted-source and uploaded-codebase stores of the folded lenses go away.

## Folded lenses

### code-quality (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Scan the project for complexity, smells, duplication and a maintainability grade (`analyze`) | Quality pane, Scan (runs on the open project, not pasted source) |
| Per-line findings and promoting one to a tracked issue (`annotate`, `trackIssue`) | Editor gutter, and the Dock's Problems tab beside type and lint problems |
| Quality gate: set thresholds, check pass or fail (`getGate`, `setGate`, `evaluateGate`) | Proof Strip, as a "Quality gate" check, so push only on green includes it; thresholds set in Quality pane, Rules |
| Technical debt estimate, trend and duplication or complexity hotspots (`debt`, `trend`, `hotspots`) | Quality pane, Debt and hotspots |
| Issue workflow: assign, resolve, won't fix (`listIssues`, `updateIssue`) | Quality pane, Issues |
| New issues in this change (`decoratePR`) | Review view, findings shown on the diff before a push |

Dropped: the Detector Suite tab (`detectors` list, summary, findings) and `ReleaseCadence`, which report on Concord's own codebase; they go to an operator page.

### dx-platform (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Review a change with the rule set, accept, reject or ignore each finding, export SARIF (`reviewDiff`, `recordDetectorFire`, `recordFixOutcome`, `exportSarif`) | Review view, findings on the diff with Accept, Reject, Ignore and a SARIF download |
| CI: generate a GitHub Action, check the gate at a chosen severity, post a commit status to GitHub (`generateCiConfig`, `ciGateCheck`, `postCommitStatus`) | History pane, a CI section beside the push history |
| New, existing and resolved findings across commits (`issueTrend`) | Quality pane, Debt and hotspots (one trend with code-quality's) |
| Turn rules on or off per project, learned severity weights, which rules fire and how often fixes are accepted (`getDetectorConfig`, `setDetectorConfig`, `usageAnalytics`, `dx.list_codebases`, `dx.list_weights`) | Quality pane, Rules |
| Teams and a team dashboard of findings across members' projects (`createTeam`, `renameTeam`, `deleteTeam`, `inviteToTeam`, `joinTeam`, `leaveTeam`, `listMyTeams`, `teamDashboard`) | Start screen, a Team section; the dashboard must read Code projects instead of pasted codebases |
| Connect VS Code or JetBrains: onboarding steps, sign-in, cross-file context the plugin sends (`dx.onboarding_progress`, `/api/dx/sessions`, `dx.list_shadows`) | Library pane, a "Connect your editor" section beside Editor extensions |

Dropped: `indexCodebase`, `listCodebases`, `renameCodebase`, `deleteCodebase` (a pasted, in-memory codebase store; Code projects do this for real); `chatWithCodebase` (the Agent pane's Ask and `codebase-chat` read the real project); `searchCodebase` (the Search pane); the web-editor sub-page (a second Monaco editor); `DevToolingPulse` (the start screen's Trending already shows GitHub activity); the billing sub-page (metered CC billing is a platform account page, and payments wait).

### fork (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| A repo's fork network with health per fork (`github-repo`, `github-forks`, `forkHealth`) | Repo pane, Forks (for the project's linked GitHub repo, or any public repo) |
| Ahead and behind per fork, pull request overlay, network graph, stale forks, releases, file diff across forks (`commitCompare`, `pullRequests`, `networkGraph`, `staleForkScan`, `releases`, `fileDiff`) | Repo pane, Forks, one view per insight |
| Watched repos with a refreshable dashboard and an activity feed (`watch-add`, `watch-list`, `watch-update`, `watch-delete`, `watch-refresh`, `watch-dashboard`, `feed`, `feed-list`) | Start screen, Watched repos |
| Three-way compare of a base and two versions with a merge-effort estimate (`divergenceAnalysis`, `mergeComplexity`) | History pane, Compare, before a merge |

Dropped: the Lineage tab (hand-made fork records with no code behind them; History's branches do this for real); `instantiate_preview` (the lattice "forked self" preview) goes to Mind of Concord.

### legacy (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Scan source for size, complexity, imports, TODO debt and languages (`scanCodebase`, `rescanCodebase`) | Quality pane, Modernize (runs on the open project) |
| Dependency graph with cycles, fan-in and fan-out (`dependencyGraph`) | Quality pane, Modernize, Dependencies |
| Churn by complexity hotspots (`hotspotRanking`) | Quality pane, Debt and hotspots (merged with code-quality's hotspots into one ranked list) |
| Phased migration roadmap, rewrite, refactor or retire cost model, cloud readiness (`migrationRoadmap`, `modernizationROI`, `cloudReadiness`) | Quality pane, Modernize, Plan |
| Debt snapshots and trend with projection (`recordDebtSnapshot`, `debtTrend`) | Quality pane, Debt and hotspots (one trend) |
| Assessment without source: debt, migration readiness and risk from what the architect knows (`technicalDebt`, `migrationReadiness`, `riskMap`) | Quality pane, Modernize, "Assess without code" form |

Dropped: `listCodebases`, `getCodebase`, `updateCodebase`, `deleteCodebase` (a second store of uploaded codebases; Code projects replace it).

### repos (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Issues: list, create, detail, comment, open or close (`issue-list`, `issue-create`, `issue-detail`, `issue-comment`, `issue-set-state`) | Repo pane, Issues |
| Pull requests: create, list, review, comment, link an issue, merge, close (`pull-create`, `pull-list`, `pull-detail`, `pull-review`, `pull-comment`, `pull-link-issue`, `pull-merge`, `pull-set-state`) | Repo pane, Pull requests; the diff opens in the Review view |
| CI runs and step logs (`workflow-run`, `workflow-runs`, `workflow-logs`) | Repo pane, Actions |
| Dependency and code scanning alerts (`security-scan`, `security-alerts-get`) | Repo pane, Security (its CVE list is hardcoded today; needs a live advisory feed before it ships) |
| Contributors, activity, languages, commit patterns (`repo-insights`, `commitAnalysis`) | Repo pane, Insights |
| Complexity and dependency audit with saved results (`codeComplexity`, `dependencyAudit`, `analysis-save`, `analysis-get`) | Quality pane, Scan (Code already has `complexityAnalysis` and `dependencyAudit`; keep one engine of each) |
| Look up any public GitHub repo's commits, issues, languages, topic search (`github-commits-recent`, `github-issues`, `github-languages`, `github-topic-search`) | Start screen, Explore GitHub, beside Import from GitHub |
| Create, rename, delete a repo (`repo-create`, `repo-list`, `repo-update`, `repo-delete`) | Start screen, Projects (a repo becomes a Code project; one store) |
| Commit detail, branch delete, tags (`commit-detail`, `branch-delete`, `tag-create`, `tag-delete`) | History pane, log, branches and a Tags section |

Dropped: `file-tree`, `file-read`, `file-save`, `file-delete`, `branch-list`, `branch-create`, `commit-graph` (Code's Files and History do these with Monaco and the proof); `TrendingRepos` (the start screen's Trending).
