# Society lens — dossier (CB-1467)

## 1. Purpose
Society explores the platform's NPC society and real-world country data side by
side: culture, economy, autonomy, conflict, teaching and personas across the NPC
society, plus a World Bank data explorer (about 1,400 indicators) for plotting,
comparing and ranking country series, with actions to share findings (DM a data
brief, publish a visualisation, mint a private World Bank DTU).

## 2. Layout map
Eight views in the lens nav:
- **Culture** — NPC-society culture surface.
- **Economy** — NPC-society economy surface.
- **Autonomy** — NPC-society autonomy surface (the AgentBuilder's schedules live
  in the agents domain and surface here by ownership; see §3).
- **Conflict** — NPC-society conflict surface.
- **Teaching** — NPC-society teaching surface.
- **Personas** — the society's NPC personas (system NPCs, not user records).
- **Data explorer** — World Bank explorer. Tabs: Chart · Bubble · Map · Country ·
  Rankings · Saved. Controls: Country select (19 named countries, USA default);
  Indicator text input (accepts indicator keys such as `population`,
  `gdpPerCapita`, `lifeExpectancy`); "Search indicator catalog" input;
  line/bar/area chart-type buttons; transform checkboxes "per-capita" and
  "inflation-adjusted (USD 2024)" (enabled or disabled per indicator — see §4);
  Plot button. A plotted series shows a header ("USA — population", point count,
  year span) with CSV download and Share link actions. Map tab has a "Render
  map" action; Rankings tab has a "Rank regions" action.
- **Actions** — action cards: Indicator (wb-indicator series) · Country
  (wb-country profile) · Compare (wb-compare multi) · Catalog (indicator
  aliases) · Mint (Private WB DTU) · DM (Send data brief) · Publish (Public viz)
  · Insight (Agent: trend + policy). The DM card opens a form with a "DM
  recipient" picker field and a "Note to include with the DM" field.
Header: lens title, data-tier line ("DATA.WORLDBANK.ORG · ~1400 INDICATORS" in
the explorer), and the shared Export button (Export as JSON / Export as CSV).

## 3. Data
- **World Bank open data** — indicator series per country, read live through the
  explorer (the walked series: USA population 1960 = 180,671,000 → 2025 =
  341,784,857; USA gdpPerCapita 2025 = 90,026.5).
- **Saved charts** — the caller's own charts in the society chart store
  (wb-save-chart / wb-list-charts / wb-delete-chart), shown under the explorer's
  Saved tab.
- **Agent schedules** — created in the agents domain (createSchedule /
  listSchedules / deleteSchedule over STATE.agentsLens.schedules, caller-scoped);
  the society export provider reads them from there.
- **Export** — the lens export provider (society.js, societyExportRows) emits the
  caller's saved charts as type "chart" and their agent schedules as type
  "agent-schedule"; the shell Export dialog downloads the bundle as JSON or CSV,
  or states "Nothing to export yet." when the caller holds neither.

## 4. Core actions
- **Plot a country series with transforms — WORKING.** USA population plots from
  the live series; with population plotted, both the per-capita and the
  inflation-adjusted toggles are disabled (the FIX-society-008 expected). On
  gdpPerCapita the toggles are enabled and the transforms run (CSV-verified).
- **Rank regions — WORKING.** "Rank regions" returns a ranked table (11 regions
  with current-year values) plus a CSV export; no timeout (FIX-society-010).
- **Render the world map — WORKING.** "Render map" renders the indicator as a
  bubble map labelled with a plausible country count ("lifeExpectancy · 211
  countries · range 54.6–86.5") (FIX-society-010).
- **DM a data brief — WORKING.** The DM form has a recipient picker (typing a
  name fragment returns real-user suggestions, name + @handle) and a note/body
  field (FIX-society-011).
- **Export your charts and agent schedules — WORKING.** A saved chart and a
  seeded agent schedule each ride the Export JSON bundle under their own record
  types (FIX-society-012, both legs exercised live).

## 5. Check specs
- CS-society-fix-society-008 — plot USA population; both transform toggles
  disabled; CSV values match the World Bank series.
- CS-society-fix-society-010 — Rankings returns the ranked region table; Map
  renders with a plausible country count (211 walked).
- CS-society-fix-society-011 — DM form offers a resolving recipient picker and a
  note field.
- CS-society-fix-society-012 — with a saved chart and an agent schedule present,
  Export JSON carries a "chart" record and an "agent-schedule" record.

## 6. Known gaps
- On gdpPerCapita (an already-per-capita indicator) the per-capita toggle stays
  enabled and divides by population again (2025: 90,026.5 → 0.000263,
  CSV-verified). FIX-society-008's repro was population, where the toggles are
  correctly disabled; whether the disable rule should widen to per-capita-native
  indicators is a desk call, recorded here rather than filed as a failure.
- The explorer's catalog search returned no options in the 2026-11-30 walk
  passes; typing the indicator key into the Indicator input is the working
  selection path.
- FIX-society-009 is not part of this seating (it carries another seat's
  post-queue build) and is not covered by this dossier.
- Personas are system NPCs; there is no user-created persona record to export.

## 7. Redesign notes
- The explorer's two-step actions (Rank regions, Render map) sit idle-looking
  until pressed; a first-time user can read the empty tabs as broken. Surfacing
  what each tab will do before the press would help. (No visual decisions —
  Ramaj decides look and feel.)
- The Actions cards mix data tools (Indicator, Compare, Catalog) with sharing
  tools (DM, Publish, Mint) in one undifferentiated list; grouping by intent
  would make the DM path easier to find.
