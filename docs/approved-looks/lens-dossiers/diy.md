# Lens dossier — DIY

## 1. Purpose
A maker's notebook for home projects: project records, tool and
material inventories, step instructions, an idea board, a photo
gallery, and a Workshop where builds carry steps, a bill of
materials, a tool gate and a cut list. Data tier: "Simulated".

## 2. Layout map
Eight views (with single-key shortcuts): Projects (1), Tools
(2), Materials (3), Instructions (4), Ideas (5), Gallery (6),
Dashboard (d), Workshop (w) — inside the Trades workspace nav
(Trades · Carpentry · Plumbing · Electrical · HVAC · Welding ·
Masonry · Construction · Home Improvement · DIY). A floating
"Start a project" button sits bottom-right.
- **Projects** — record cards (Activate / Delete), search,
  "Filter by status", "+ New" form.
- **Tools / Materials / Instructions / Ideas / Gallery** —
  per-type lists with their own "+ New" forms; empty states
  offer "Create First".
- **Dashboard** — stat cards (Total Items, Completed, Hours
  Spent, Total Cost).
- **Workshop** — My Builds / Remix Catalog; build cards open a
  detail with sub-tabs Steps, Materials (the BOM: total cost,
  owned value, still to buy), Tool Gate, Cut List, Insights;
  "New Project" creates a build.
Plus the shared Share & Publish and Export dialogs.

## 3. Data
Server domain `diy`. Two record families: notebook items stored
per type (Project / Tool / Material / Instruction / Idea /
GalleryItem — the Projects view's records carry the union of the
family's fields), and Workshop builds stored as "projects"
records whose steps and BOM are EMBEDDED arrays inside the
build record (not standalone records). The lens export (JSON +
CSV) emits exactly the stored records: notebook items under
their type, builds under type "projects" with steps and bom
riding inside — no record's data is omitted, but steps and BOM
entries never appear as top-level export rows. A Quick Capture
in this lens is stored as a "capture" record that exports but
surfaces in no view.

## 4. Core actions
- Track a project end-to-end — WORKING (create, edit, activate,
  delete; the walk's probe was created, edited and deleted).
- Run a Workshop build with steps and a BOM — WORKING (the
  fixture build shows 1/1 steps, BOM totals, tool gate).
- Export everything — WORKING (both formats carry every stored
  record; builds carry their steps/BOM embedded — see Data).
- Dismiss any form or dialog with Escape — WORKING (all six
  walked surfaces closed on a single Escape: New/Edit Project,
  New Instruction, Workshop new build, Share, Export).
- Keep tool/material/idea inventories — present (empty on the
  walked accounts).

## 5. Check specs
CS-diy-fix-diy-006 (export coverage, files read first-hand) ·
CS-diy-fix-diy-007 (Escape × 6 surfaces) · CS-diy-fix-diy-008
(390×844 nav/FAB) · CS-diy-fix-diy-010 (DOM a11y legs). Sibling
specs from earlier passes ride the sweep record; FIX-diy-009 was
verified in B9's post-queue grading set.

## 6. Known gaps
- Project deletes fire with NO confirmation step (the walk's
  probe vanished on one click) — the same no-confirm pattern
  recorded in the government lens.
- The Dashboard renders its four stat cards TWICE in two
  identical rows.
- A "capture" record exists in the account's data and exports,
  but no view surfaces it — an invisible record class.
- Export type taxonomy is inconsistent: the notebook project is
  type "Project" while a Workshop build is type "projects";
  consumers must know both spellings.
- FIX-diy-010's Lighthouse score itself (87 at sweep time)
  stands unmeasured in this seat's toolset; its DOM legs
  (unlabeled selects, small targets) measured clean on the
  walked view.
- At 390×844 the Trades workspace strip clips past Plumbing
  and scrolls (848 vs 115 visible) — the fleet-wide
  clipped-but-scrollable form; the FAB-versus-empty-state-card
  leg of FIX-diy-008 was not isolated in measurement.

## 7. Redesign notes
- Eight views plus a ten-stop workspace nav is heavy for a
  notebook; Tools/Materials/Instructions/Ideas/Gallery are one
  list pattern in five costumes.
- The Workshop is the lens's richest surface and its records
  are a different species from the notebook's — the two halves
  share a stats strip but not a vocabulary. No visual decisions
  recorded here — look and feel are the founder's.
