# Lens dossier — Forecast

## 1. Purpose

Forecast shows the composed outlook for a Concord world — its 24-hour and multi-day
forecast, consistency against the archived record, and real-world weather via
Open-Meteo — and lets a user save forecasts as DTUs and subscribe to alerts that trip
when a fresh forecast clears their confidence floor.

## 2. Layout map

- **World id** (textbox) + **Refresh forecast** (button; lens hotkey C) — composes a
  fresh forecast for the named world.
- **24h view** — the Weather card for the current world; **Save forecast as DTU**
  (button); the "Keep this forecast" bar with **Draft in Thread**; below it the
  **Archive** (persisted forecast rows: timestamp — kind — temperature — event count).
- **Consistency view** — SAMPLES / KIND AGREEMENT / MEAN TEMP DRIFT summary plus one
  row per comparable sample pair, each marked "agrees" or "diverges" with its drift.
- **Alerts view** (`AlertSubscriptions`) — a **New subscription** form (Trigger
  combobox: Severe event / Drift (high/critical) / Weather kind / Any of the above;
  **Min confidence** slider; a **Weather kinds** text field shown for the weather/any
  triggers; **Add subscription** button); a live-delivery status line (socket
  connected or not, honestly labelled "while this tab is open"); **Your
  subscriptions (N)** list — each row shows the trigger label, weather kinds, a
  ≥NN% floor, "last fired …" when stamped, and remove (edit joins it with the
  FIX-forecast-004 fix); **Check against fresh forecast** (button) evaluates the
  current subscriptions on demand.
- **Open-Meteo panel** — a real-world 7-day forecast (San Francisco at walk time)
  with **Save as DTU** opening a dialog (Title / Tags / PREVIEW / CONTENT CLASS /
  LICENSE SCOPES / Save DTU) that offers delete/undo after saving.
- **Export** (button, Ctrl+E) — a dialog with two separated choices, **Export as
  JSON — Full DTU bundle** and **Export as CSV — Tabular data**, plus Close; a
  separate **Export forecast data as .dtu** button also sits top-right.
- **Share** ("Publish or share this content" button) — the shared Share & Publish
  dialog (Feed/Lens/External/Market tabs, caption field, Post to Feed).
- **Lens tools > Quick Capture** — Title (optional) + thought fields; captures list
  under "CAPTURES IN THIS LENS" with two-step Delete > Confirm delete.
- Views switch by the lens's number hotkeys (1–7) as well as by their controls.

## 3. Data

- Forecast macros are registered in `server/server.js` under the `forecast` domain
  and delegate to `server/lib/world-forecast.js`: compose (24h), multiDay, hourly,
  regional, accuracy (the Consistency view), archive, subscribeAlert, listAlerts,
  unsubscribeAlert, checkAlerts — and updateAlert, added by the FIX-forecast-004 fix.
- Alert subscriptions persist per user in the `forecast_alert_subs` SQLite table
  (id, user_id, world_id, kind, min_confidence, weather_kinds_json, created_at,
  last_fired_at); the forecast-alert-sweep heartbeat evaluates them about every
  5 minutes and pushes `forecast:alert-triggered` to the owner's open tabs.
- Composed forecasts persist in the forecast archive the Consistency view derives
  from (a sample exists only when a later forecast lands inside its 24h window —
  at walk time, 24 archived forecasts yielded 17 samples).
- Store architecture (named per the office's standing practice): **captures ride
  lens-data** (Quick Capture) and **alert subscriptions ride as domain
  `forecast-alert` records**; the caller's export carries both, plus archived
  forecasts via the domain's export provider.
- Saved forecast DTUs are ordinary private DTUs (duplicate saves are refused with
  `duplicate_blocked`).

## 4. Core actions

1. **Read a world's forecast and refresh it** — WORKING (2026-11-29 hand-walk:
   concordia-hub forecast displayed, clear, 15.2°C; an unknown world id returns an
   honest empty state naming the world — CS-forecast-fix-forecast-006).
2. **Save a forecast as a DTU** — WORKING (fresh forecast saved as a private DTU
   with its id shown and a new Archive row; an already-saved forecast is refused
   clearly as a duplicate; the Open-Meteo save completes the same way —
   CS-forecast-fix-forecast-007).
3. **Export the lens** — WORKING (JSON and CSV are separate, labelled choices; a
   seeded capture exports under its real title and leaves the export once deleted,
   both files read byte-level — CS-forecast-fix-forecast-002,
   CS-forecast-nt-forecast-export_nothing-123).
4. **Manage alert subscriptions** — PARTIAL at walk time: add and list WORKING;
   remove deleted instantly with no confirmation (FAILING — the two-step cure is
   B8's W2 stack); no edit control existed (FAILING — the edit path is built in
   B11's FIX-forecast-004 stack: an edit button per row, an in-place server update
   preserving id and fire history; verifies on the post-ship re-walk —
   CS-forecast-fix-forecast-004).
5. **Review forecast consistency** — WORKING (values rounded, timestamps distinct,
   wild swings marked "diverges" with their true drift — CS-forecast-fix-forecast-005).

## 5. Check specs

- CS-forecast-nt-forecast-export_nothing-123 — seeded export, both directions.
- CS-forecast-fix-forecast-002 — export format choices are unambiguous.
- CS-forecast-fix-forecast-004 — subscription remove confirmation + edit path
  (the blank-kind and long-name legs are recorded not-applicable: the form has no
  name field and the Trigger combobox has no blank option).
- CS-forecast-fix-forecast-005 — Consistency honesty (rounding, duplicates, swings).
- CS-forecast-fix-forecast-006 — unknown world gets a named empty state.
- CS-forecast-fix-forecast-007 — Save-as-DTU paths, duplicate refusal.
- CS-forecast-fix-forecast-008 — Share dialog Escape + focus return.
- CS-forecast-fix-forecast-009 — typing in fields is never eaten by view hotkeys.

(All in the CB-1451 check-spec set, WALK_CHECKS.md format from PR #2428.)

## 6. Known gaps

- A forecast saved as a DTU has **no delete control anywhere in the UI** (Archive
  rows are plain text) — an unticketed observation held by the office; the
  Open-Meteo DTU path does offer delete, so the two save paths are asymmetric.
- The remove-confirmation half of FIX-forecast-004 lands in B8's stack, not the
  stack this dossier rides; the lens fully closes when both have landed and the
  re-walk passes.
- A transient "Connection lost. Working offline with cached data." banner appeared
  once after a CSV download and cleared on its own (observed 2026-11-29, not filed).
- The Min confidence slider's DOM value can read 0.699999988079071 while displaying
  70% (cosmetic float, recorded in CS-forecast-fix-forecast-004).

## 7. Redesign notes

- The Archive is a dead end: rows are plain text with no actions at all — no view,
  no delete, no "load this forecast". Any future pass should give rows at least the
  actions the rest of the lens already has patterns for.
- What a subscription *does* is explained only in the small live-delivery note
  under the form; a first-time user meets the form before the explanation.
- The number-key view switching (1–7) is invisible — nothing on screen names the
  keys, so the feature is discoverable only by accident or by the stray kbd hint
  buried in the subscriptions footnote.
- (No visual decisions here — look and feel are Ramaj's call.)
