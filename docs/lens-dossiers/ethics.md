# Lens dossier — Ethics

_Written by B11 (builder seat) per the lens-dossier rule (Ramaj, 2026-11-29): a lens is not "done" until it has one. This dossier rides in the PR that closes the lens's last CB-1451 tickets (FIX-ethics-005/006 fixes, stack `fix/cb1451-w2-ethics`). Grounded in the live hand-walk of 2026-11-29 (Tester session, build 9ff75eadd2) and the code at origin/main 9ff75eadd2._

## 1. Purpose

Ethics is Concord's structured moral-reasoning workbench: run a dilemma through several ethical frameworks at once, map stakeholders, score a decision matrix, check for bias, and archive resolved cases into a personal library that can be exported as DTUs.

## 2. Layout map

North-star chrome (shared shell): header with lens crumb "Ethics", subtitle, and the CTA button **"Analyze a decision"** (hotkey N) which jumps to Multi-Framework and focuses the first field. A DepthBadge sits by the shell; a SessionRail sits below the main frame.

Main surface — the **Decision Toolkit** (`components/ethics/DecisionToolkit.tsx`), nine tools switched by a tab bar; each tab button is labelled with its single-letter hotkey:

- **Multi-Framework** (m) — form: "Describe the ethical dilemma..." textarea; per-option rows (name, description, Benefit 0-100, Harm 0-100); "Add Option"; **"Analyze"** button. Results list saved analyses with "Delete analysis".
- **Stakeholder Map** (s)
- **Decision Matrix** (d) — criteria + options + 0–10 score spinbuttons; **"Score Matrix"** button.
- **Bias Checklist** (b)
- **Ethics Review** (r)
- **Case Library** (c) — search field ("Search resolved cases..."), "All tags" filter select, **"Archive Case"** button opening the inline form **"Archive a resolved dilemma"** (fields: Case title, The dilemma, Reasoning applied, Resolution reached, Framework used, Tags (comma-separated); **"Save to Library"**; an X "Close" button). Case cards show title, framework, dilemma/reasoning/resolution, tags, and a "Delete case" button (two-step: Delete → Confirm).
- **Framework Analysis** (f)
- **Stakeholder Impact** (i)
- **Bias Audit** (a)

Below the toolkit: **Philosophy Q&A (Stack Exchange)** section (`components/ethics/PhilosophyStack.tsx`) — a read feed with an "ethics" topic combobox and a "top voted" sort combobox, plus a "Save as DTU" action.

Shared lens furniture: the Export button (menu: "Export as JSON — Full DTU bundle", "Export as CSV"), the Assistant (Ctrl+/), and System Status in the shell.

## 3. Data

- Domain macros (ethics domain, via lensRun): `multiFrameworkDilemma` (run an analysis), `listMultiFramework` (list saved analyses), `deleteAnalysis`, `searchCases` (Case Library list/search/filter). Case archive/delete ride the same domain.
- Record types in the caller's store: **analyses** (a Multi-Framework result: dilemma, options, recommended, conflicted flag) and **cases** (title, dilemma, reasoning, resolution, framework, tags, archivedAt).
- Export (JSON bundle) carries both types for the caller only, with real titles for cases (an analysis has no human title; its export row is titled by its record id). Verified byte-level at walk time: create → export carries the record; delete → export drops it; other caller records ride unchanged.
- Store architecture: **single-store** — cases and analyses live in the one domain store the export reads; list, search, delete, and export agree exactly (the healthy contrast to Debate's two-store split).

## 4. Core actions

1. **Run a Multi-Framework analysis** — WORKING. Scored analyses run and save; an unscored run (options named, benefit/harm empty) returns the guidance card verbatim: "Unscored — insufficient input. Provide benefit/harm scores or describe options with ethical keywords before frameworks can measure agreement." (FIX-ethics-011, VERIFIED.)
2. **Archive and delete a case** — WORKING. Create is stable with no error path (FIX-ethics-003, VERIFIED); delete removes the case from the list, search, and the export (FIX-ethics-007, VERIFIED).
3. **Export the lens** — WORKING both directions (NT-ethics-export_nothing-169, VERIFIED).
4. **Score a Decision Matrix** — WORKING validation: empty submit, missing option, and unscored option are each refused with a named message ("Add at least one criterion." / "Add at least one option." / "score at least one option against a criterion first — a matrix with no scores has no winner"); the historical junk result ("Winner: d") does not occur (FIX-ethics-012, VERIFIED).
5. **Keyboard-only work in the toolkit** — FAILING in two places, fixes built and stacked in this PR's branch: after Analyze, focus stranded on the button and the bare-letter tool hotkeys ate the next keystrokes, switching tools mid-entry (FIX-ethics-005); the archive form ignored Escape (FIX-ethics-006 — dismissal + focus return fixed; the focus-trap leg is ruled not applicable to an inline panel, office ruling 2026-11-29).

## 5. Check specs

In `~/workspace/b11-v1/rerun-20261129/check-specs/` (seat copies; WALK_CHECKS.md format): CS-ethics-fix-ethics-003 · CS-ethics-fix-ethics-004 · CS-ethics-fix-ethics-005 · CS-ethics-fix-ethics-006 · CS-ethics-fix-ethics-007 · CS-ethics-fix-ethics-008 · CS-ethics-fix-ethics-011 · CS-ethics-fix-ethics-012 · CS-ethics-nt-ethics-export_nothing-169. FIX-ethics-009 (mobile 390px) was walked and VERIFIED by B6 via its Playwright route (fleet log 34,304).

## 6. Known gaps

- FIX-ethics-005/006 fixes are frontend-only and NOT compile-verified on the builder VM (no frontend node_modules there); they verify on the post-ship re-walk against their check specs.
- Transient-error watch (FIX-ethics-004) is VERIFIED clean for the walked session; it is a session observation, not a load test.
- The Philosophy Q&A feed is third-party content (Stack Exchange, CC BY-SA); its metadata line is the lowest-contrast text on the page (legible; FIX-ethics-008 VERIFIED).

## 7. Redesign notes

- Nine tools behind single-letter tabs is a lot of surface for a first-time visitor; the tab bar gives no hint which tool is the "start here" one beyond Multi-Framework being first. (No visual decisions here — Ramaj decides look and feel.)
- The hotkey letters printed on the tab buttons invite keyboard use, which makes the focus behaviour after a submit the difference between a fast tool and a trap; any redesign should keep the "focus returns to the entry field after a run" behaviour this PR restores.
- The Case Library's archive form is an inline panel that preserves its draft across close/reopen — worth keeping; users treat it like a dialog (Escape expectation) even though it isn't modal.
