# Lens dossier — food

## 1. Purpose
The Food lens is Concord's kitchen workbench: a recipe library, an
AI meal planner with a shopping list, a pantry tracker, kitchen and
nutrition tracking, recipe discovery, and an Ops workbench (scaling,
 costing, waste, and minting recipes as private DTUs).

## 2. Layout map
Seven main views on a tab row: Recipes · Plan · Pantry · Kitchen ·
Nutrition · Discover · Ops. Header carries Export (JSON/CSV) and a
"Plan the week" floating button. Recipes: a status filter combobox
(accessible name "Recipe status": All statuses, Prep, Active, 86'd,
Seasonal, Archived), a search box, the recipe list, and "New Recipe"
opening a modal form (name field first). Plan: sub-views including
Plan AI ("AI generate", "Build list", the note "Saved for this week.
It stays after a reload."), a Meal Plan sub-tab ("AI Suggest"), and
Plan & Shop (pantry-aware "Generate"). Kitchen: a Nutrition tracker
(per-day calories). Nutrition: totals against a goal (0/2001 style)
fed by the nutrition log. Ops: a Kitchen workbench with action tiles
— Scale, Cost, Suggest, Waste (the waste report: "WASTE", kg/wk,
"Waste: 0kg."), Mint (recipe name + servings; "Mint (Private recipe
DTU)" → success reads "✓ Recipe DTU dtu_…" and the tile turns to
"Saved dtu_…"), plus DM/Publish/Agent tiles. A deprecation-style
honesty banner stands on views: "Not nutritional or dietary advice.
Numbers come from logged recipes and Open Food Facts — not a
clinician."

## 3. Data
Reads/writes via /api/lens/run, domain "food": recipe-list/-add/
-delete (lens-state recipes per user), meal-plan-generate/-list
(plans built from the user's recipe library by slot, or from the
Spoonacular meal-planner API when SPOONACULAR_API_KEY is set; rows
carry date, slot, title, servings, calories, protein, carbs, fat,
recipeId, source), nutrition-log + nutrition-day-summary, pantry and
waste actions, and the export bundle via the shared lens exporter.
The Ops Mint writes a DTU through the generic dtu create
(source "food:recipe:mint", meta.recipe {name, ingredients,
servings}, visibility private); recipe-list merges the caller's own
minted DTUs back in, flagged minted: true. Real data looks like:
Spoonacular plan meals (recipeId numeric, source "spoonacular",
titles like "Peanut Butter And Chocolate Oatmeal").

## 4. Core actions
- Create a recipe without the dialog eating keystrokes — WORKING
  (FIX-003/FIX-food-001: typing "d" then a full title lands whole;
  the global-hotkey capture does not reproduce).
- Generate a weekly meal plan and keep it — WORKING (FIX-food-002:
  the plan persists across a hard reload, with its saved-state note).
- See real nutrition for the plan — FAILING (FIX-food-003: every
  generated meal stored calories/protein/carbs/fat = null; fixed in
  this stack by enriching from the recipe-information bulk endpoint
  — pass-after proof is the post-deploy re-walk).
- Mint a private recipe DTU and find it in Recipes — FAILING on the
  legacy Tester account, WORKING on fresh accounts (FIX-005: the
  merge in recipe-list is proven live on builder09/builder05; on
  Tester the minted DTU surfaces nowhere — platform-layer premise,
  desk-owed; see Known gaps).
- Export the lens — WORKING with a scope note (NT-196: a genuinely
  empty lens states "Nothing to export yet" for both formats; with
  records, the bundle contains the meal plans — the walk's JSON/CSV
  held exactly the 21 plan meals; minted DTUs and the restaurant
  fixture are not in the bundle).

## 5. Check specs
In ~/workspace/cb1451/w3-results.jsonl (WALK_CHECKS.md format):
CS-food-fix-005 (mint → list), CS-food-fix-food-003 (plan nutrition),
CS-food-nt-export-nothing-196 (empty-state export).

## 6. Known gaps
- FIX-005 (platform, desk-owed): on the legacy shared Tester account
  a minted recipe DTU never appears in Recipes, export, or Global
  Library — in-session or after reload, across two mints. Fresh
  accounts work. Candidates of record: per-request cross-process
  cache staleness in the write-through DTU store (boot-only
  rehydration), an owner-stamp shape the merge's ownerId-only check
  misses, or the merge's catch-all aborting on a large legacy corpus.
  Adjacent: recipe-delete refuses minted rows (state recipes only);
  the exporter does not count merged mints.
- FIX-food-003's cure is stacked, not yet deployed: until it ships,
  Spoonacular-sourced plans still store null nutrition. Library-
  sourced plans copy the recipe's own figures and are unaffected.
- The generated meal plan has no delete/clear control in the UI; a
  plan is replaced only by generating over the same week.
- The Meal Plan sub-tab's "AI Suggest" button silently does nothing
  (observed twice); the pantry-aware Generate fails honestly when
  the library is empty.
- A pre-existing fixture restaurant (PR2FOOD-REST-1101) lives on the
  shared Tester account and is excluded from the export bundle.

## 7. Redesign notes
- The Plan AI grid overflows horizontally at desktop width (the
  Saturday column sits behind a scrollbar) — the week should fit
  its frame.
- The System Status button can be covered by the floating "Plan the
  week" button, making a failed-request detail unreachable exactly
  when it matters.
- Nutrition is invisible in the plan itself: meal cells show names
  only and are not interactive, so even once FIX-food-003 ships real
  figures, the per-meal display leans on one small kcal line
  (MealPlanner renders it; MealPlanAuto renders it only when > 0).
- Mint's success state ("Saved dtu_…") gives the user no path to
  the thing they just made — no "view in Recipes" affordance, which
  is how FIX-005 stayed invisible for so long.
