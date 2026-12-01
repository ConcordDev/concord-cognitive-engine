# Lens dossier — Strategic Adds

## 1. Purpose
Strategic Adds is a productized hub for eight "next adds" — eight
tracks, each wired to real substrate already in the repo (sovereign
APIs, focus/attention, learning, hazard data, labor data, provenance,
contacts, and a go-live platform reading live GitHub data).

## 2. Layout map
- **Track strip** — a horizontally scrollable nav of 8 track buttons:
  1) Sovereign API Hub · 2) Burnout + Focus · 3) Adaptive Learning
  Twin · 4) Disaster Hazard Suite · 5) Labor/Career Forecasting ·
  6) Provenance Shield · 7) Contact + Preference Network ·
  8) Go-live Platform. Arrow keys move focus between tracks and the
  panel follows the focused track.
- **Track 1 (Sovereign API Hub)** — "Search apps" connector catalog
  with per-app consent/request lists (Accept / Reject rows), sharing
  flows and DTU/session summaries.
- **Track 2 (Burnout + Focus)** — Focus Timer, Daily Attention
  Planner, Do-Not-Disturb / Focus Mode, Reserved Focus Blocks,
  Distraction Log, Focus Analytics.
- **Track 5 (Labor/Career Forecasting)** — BLS labor indicators,
  unemployment rate, labor & wage forecast panels.
- **Track 6 (Provenance Shield)** — "Quick claim verification" and a
  fact-grounding workbench.
- **Track 8 (Go-live Platform)** — live GitHub pull for a topic
  ("developer-tools"): REPOS / TOTAL STARS / OPEN ISSUES stat cards
  and a repo list, plus "Save as DTU".
- **Lens tools** — Assistant (⌘/), Agent mode, and Cross-domain
  connections dialogs; all three close on Escape.
- **Shell chrome** — the shared "Go-live platform" floating button
  (bottom-right) and Help button ride over the lens at phone widths.

## 3. Data
Each track reads its own substrate through the lens-run layer: the
connector catalog and consent state (Track 1), the attention/focus
stores (Track 2), BLS labor series (Track 5), provenance/claim
records (Track 6), and a live GitHub topic pull (Track 8 — walked
live: 25 repos, 2,055,647 total stars, 22,971 open issues for
"developer-tools"). No DTUs were created during the closing walk.

## 4. Core actions
All walked live 2026-11-29 (Tester desktop; 390×844 legs on
builder09 via Playwright):
- **Type without hotkey theft** — WORKING: typing in Track 1's Search
  apps field, then Ctrl+J / Ctrl+N / Ctrl+/ with the field focused,
  opened nothing and the text survived (CS-strategic-adds-009).
- **Escape closes the lens dialogs** — WORKING on all three:
  Assistant, Agent mode, Cross-domain (CS-strategic-adds-010).
- **Move between tracks by keyboard** — WORKING: Right Arrow moved
  focus Track 1 → Track 2 and the panel followed
  (CS-strategic-adds-011).
- **Read the small print** — WORKING: muted labels and hints across
  Tracks 2 and 8 and the sidebar all legible, desktop and at 2×
  (CS-strategic-adds-012).
- **Use it at phone width** — WORKING (qualified): the track strip is
  overflow-x auto and scrolls fully (scrollLeft max 1,372 at 390px);
  Track 8's button lands fully in view; no page-level horizontal
  overflow; the Go-live FAB covers no field or action at rest on
  Track 1 or Track 8 (CS-strategic-adds-013).
- **Switch tracks by tap at phone width** — WORKING: Track 5's panel
  is Labor; tapping Track 6 switches to Provenance
  (CS-strategic-adds-014).
- **Track 8 live refresh** — WORKING: the pull auto-started and
  completed with no rate-limit error; stats and the 25-repo list
  populated (CS-strategic-adds-015).

## 5. Check specs
CS-strategic-adds-fix-strategic-adds-009 ·
CS-strategic-adds-fix-strategic-adds-010 ·
CS-strategic-adds-fix-strategic-adds-011 ·
CS-strategic-adds-fix-strategic-adds-012 ·
CS-strategic-adds-fix-strategic-adds-013 ·
CS-strategic-adds-fix-strategic-adds-014 ·
CS-strategic-adds-fix-strategic-adds-015 (filed with this seat's
CB-1451 slice-2 dossier lines, 2026-11-29). Sibling tickets
FIX-strategic-adds-004 and -006 were closed VERIFIED by B7's
hand-walk the same day.

## 6. Known gaps
- Residual observation (filed with 013, routed to the shell family):
  an unnamed fixed bottom-left shell button overlaps the top 11px of
  Track 1's "Reject" content button at rest at 390×844; the button
  stays 75% visible. Not a failure of 013's claims as stated.
- Tracks 3, 4 and 7 were not exercised in this closing walk beyond
  the strip and panel switching; their ticketed claims, if any,
  stand with their own seats.

## 7. Redesign notes
No visual decisions here (Ramaj decides look and feel). Friction
worth his eye: eight full products share one lens behind a tab
strip — at phone width the strip is a 1,728px scroll to reach
Track 8, so the later tracks are effectively hidden until scrolled;
and the lens's own name collides with Track 8's ("Go-live platform"
is both a track and the shell's floating button label), which makes
directions like "open Go-live" ambiguous.
