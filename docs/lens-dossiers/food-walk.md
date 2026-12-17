# Food dossier

**Readiness tier: Not ready.** A home cook can't get from a recipe to a cooked meal: an imported recipe never reaches the recipe list or the meal plan, no recipe can hold steps so Cook Mode never opens, and the app keeps at least four separate pantries and recipe stores that don't see each other. On top of that, the "new recipe" and "new pantry item" forms are restaurant forms (menu price, 86'd, Appetizers), and a calorie goal of 400 a day saves with no floor or warning.
**To reach Developing:** one recipe store that import, the list, the plan, Cook Mode and the shopping list all read; steps stored and shown; one pantry that the shopping list subtracts from; home-cook forms (no menu price or restaurant status); a calorie floor or warning; an allergen check against the household. Then a second walk.

Lens: **Food** = Food (home, `/lenses/food`) + Cooking (`/lenses/cooking`, folded in by the merge map). Batch 2 of the walks; merge map row "Food | `food` | `cooking` | 2 → 1".
Walked: Dec 17, 2026, 13:15–13:30 UTC, on concord-os.org as the test account Conclaude. Desktop at 1440 px wide; phone at 500 px wide (the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Read and test only: nothing ordered, paid, published, shared or sent. `/lenses/cooking` was read in code, not walked.
Product plan: PR 3288, `docs/lens-specs/food-product-sheet.md`. Frame: `LENS_ASSEMBLY_LINE.md`.
The site chrome that covers buttons (music bar, install banner, footer) is fixed in unmerged PR 3286. It shows in this walk (the "Plan the week" button sits under the music bar) but isn't counted below.

**Restaurant split (Dutch hasn't decided).** The walk points clearly toward splitting Restaurant out. Every place a home cook adds something (New Recipe, New MealPlan, New PantryItem) is a restaurant form, and the Kitchen and Ops tabs are entirely back-of-house (revenue, covers, menu, shifts, plate costing). The restaurant tools that work (plate costing) would be better in their own app with "The Pass" identity; the home app gets simpler forms and fewer tabs. Notes below mark each finding **[Home]** or **[Restaurant]** so it can be filed either way.

## 1. Identity

**Who it's for.** People who cook at home and want to waste less: plan the week, shop once, use what's in the cupboard, and know roughly what they eat. Secondary today: a small restaurant owner costing plates and running prep.
**What it replaces.** Paprika and Mela (recipe box, import, Cook Mode), Mealime and Plan to Eat (meal plan to shopping list), a pantry app with expiry (Fridgely, NoWaste), and MyFitnessPal for a light food diary. Restaurant side: MarketMan or meez for costing and prep.
**One-line pitch (plan's pick, "The Recipe Tin").** Cook at home with less waste: your recipes, your week and your pantry on index cards that collect a dated stamp each time you cook them.
**Three roles walked.** Home cook planning meals and a grocery list; someone tracking what they eat; small restaurant owner handling menus and prep.

## 2. What full product means

Stages from the assembly line, with where Food stands today.

| Stage | Done means | Food today |
|---|---|---|
| 0 Intake | Every action and panel listed | Done on PR 3288 sheet: food ~84 server actions, cooking ~41; up to four overlapping stores named |
| 1 Users and jobs | 2–4 roles, 3–6 jobs each, owner approved | Drafted on the sheet; not owner-approved |
| 2 Parity with depth | Musts built to depth with tests | Most Musts exist as server actions; the UI doesn't connect them (import, steps, pantry subtraction, allergens) |
| 3 Identity | Owner picks one pitch | Three pitches; "The Recipe Tin" recommended; Restaurant split still open |
| 4 First ten minutes | Starter or guided empty state | Opens on a restaurant-style recipe list with status filter, Cost Plate and Menu Analysis |
| 5 Data in and out | Every import and export round-trips | URL import parses (ingredients, steps, nutrition) then drops steps and lands in a store the list doesn't read |
| 6 Build | Merge, one store, restyle | Not started |
| 7–9 Walks | Builder walk, role walk, one re-walk | This dossier is the first role walk |
| 10 Ship | Record and follow-up issue | — |

**Full product, concretely:**
1. One Food app that opens on "Paste a recipe link, or start from what's in your kitchen" with **Import a recipe** and **Add what's in my pantry**. No calorie goal asked for.
2. One recipe box: import from a link or photo, keep ingredients and steps, scale to any serving count (4 → 6), read view first and edit second, a "clipped" corner on imports, a dated cooked stamp.
3. Cook Mode that keeps the screen awake, reads one step at a time, starts timers from the step text, and shows USDA safe temperatures for meat and fish.
4. Meal plan by drag from the recipe box into a week grid, with a "Plan my week" helper that respects allergens and what's in the pantry.
5. Shopping list grouped by aisle, with pantry items subtracted and shown as "in pantry", shareable to the household.
6. One pantry with barcode add, expiry dates and "what can I cook?" from it.
7. Light tracking: log a meal or a barcode with a portion, a diary you can see and edit, optional goals with a floor, and a clear "not nutritional advice" note.
8. Allergen check against the household on every recipe and plan, with synonyms ("groundnut" = peanut).
9. If Restaurant splits out: plate costing, prep lists, menu engineering, POs, waste and shifts move there.

## 3. Walk findings

### Top 3 blockers

1. **An imported recipe goes nowhere.** **[Home]** I imported an Allrecipes pancake link. The preview parsed it (Serves 8, 158 kcal, the steps listed), and Save said it was saved. It never appeared in Recipes, in the meal-plan recipe picker or anywhere else. The import writes to the lens-state store through `recipe-add`; the Recipes list reads a different store (`useLensData('food','Recipe')`). The save message also says the library "doesn't store steps yet", so the steps are thrown away. Ticket FIX-005 (minted recipe missing from Recipes) is the same family.
   - Check: import a recipe link, it appears in Recipes within 2 s with its ingredients and numbered steps, and can be picked in the meal plan and opened in Cook Mode. A test covers import → list → plan → Cook Mode.
2. **Cook Mode can never open.** **[Home]** Cook Mode says "No recipe with steps yet". The New Recipe form has no steps field, and import drops steps (above), so no recipe can ever have steps. The one feature a home cook uses at the stove is unreachable.
   - Check: a recipe made by hand or by import has steps; Cook Mode opens on it, shows one step at a time with Next/Back, keeps the screen awake, and starts a timer from "simmer 10 minutes".
3. **Four stores that don't see each other, behind restaurant forms.** **[Home, decides the split]** The recipe I made in Recipes didn't show in Kitchen → Menu ("No menu found") or in the Dashboard's status counts. The pantry item in Pantry didn't show in Pantry+ ("0 items, Empty pantry"). The shopping list didn't subtract the soy sauce sitting in the pantry. Every "new" form is a restaurant form: New Recipe asks for Status (Prep/Active/86'd/Seasonal/Archived), Section (Appetizers…), Cost $ and Menu Price $; the recipe card then shows "Cost $0.00 Price $0.00 0% margin" in red.
   - Check: one recipe store and one pantry store; a recipe made anywhere shows everywhere; a pantry item marks its line "in pantry" on the shopping list; the home New Recipe form has title, servings, times, ingredients, steps, tags and allergens only.

### Every issue

**Blockers**
| # | Where | What happened | Acceptance check |
|---|---|---|---|
| B1 | Recipes → Import URL [Home] | Imported recipe saved to a store the list, plan and Cook Mode don't read; steps dropped (top 1) | Import shows in Recipes with ingredients and steps; test import → plan → Cook Mode |
| B2 | Cook Mode [Home] | "No recipe with steps yet"; no way to add steps anywhere (top 2) | Steps field on New Recipe; Cook Mode opens on any recipe with steps |
| B3 | Recipes, Pantry, Kitchen [Home] | Separate stores: Recipes vs Kitchen Menu vs import store; Pantry vs Pantry+; Dashboard counts 0 (top 3) | One store per thing; counts match the list |
| B4 | New Recipe, New MealPlan, New PantryItem [Home] | Restaurant fields (86'd, Appetizers, Cost $, Menu Price $); card shows red "0% margin" and a stray "0" (top 3) | Home forms have no price, margin or restaurant status |
| B5 | Nutrition → Goals [Home] | Calorie goal 400 kcal/day saved with no floor and no warning; ring showed "139 over" | Goals optional and off by default; values under a set floor (plan sheet) refused or warned, with the reason |
| B6 | Recipes [Home] | Recipe "TEST walk - Peanut chicken noodles" with peanut butter and soy: no allergen note anywhere; no household allergen setting found | Household allergens set once; recipe, plan and list show a warning, synonyms included |

**Should fix**
| # | Where | What happened | Acceptance check |
|---|---|---|---|
| S1 | Plan [Home] | Week grid cells unlabelled; clicking Thu dinner opened a generic "New MealPlan" form defaulting to Monday / Breakfast; Section jumped to "Appetizers" | Clicking a cell opens a picker for that day and meal, from the recipe box |
| S2 | Plan [Home] | Plan entry shows the plan's name, not the recipe; Daily Nutrition Totals all 0 with a recipe planned | Cell shows recipe title and photo; totals add up from the recipe |
| S3 | Shopping [Home] | "Auto-Generate from Meals" gives no feedback; all 7 items in "Other"; "a pinch of salt" became "1 ea" | Toast with count; items grouped by aisle; "a pinch"/"to taste" kept as written |
| S4 | Shopping [Home] | Ticked item jumps to the top of the list | Ticked items drop to a "Got it" section at the bottom |
| S5 | Shopping [Home] | Soy sauce in the pantry (expired) still listed with no "in pantry" marker; re-run made no duplicates (good) | In-pantry items marked or removed; expired ones flagged "replace" |
| S6 | Recipes → Scaler [Home] | Only fixed factors 0.5/1/2/3/5/10; can't go 4 → 6; "1000 g" not "1 kg"; "Batch Conversion Home/Catering/Commercial" | Type a serving count; units roll up (1 kg, 1 cup); catering options in Restaurant |
| S7 | Recipes [Home] | Clicking a recipe card opens Edit; there is no read view | Card opens a read view; Edit is a button |
| S8 | Import URL [Home] | URL box has no label; preview omits ingredients; meal type defaults to "Dinner" for pancakes | Labelled field; preview shows ingredients; meal type from the recipe or left blank |
| S9 | Nutrition → Barcode [Home] | Nutella logged at a full 539 kcal per 100 g with no portion picker; product image broken | Portion picker (serving, grams); image or no image box |
| S10 | Nutrition [Home] | "1 logged today" but no diary list to see, edit or delete the entry | Today's diary list with edit and delete |
| S11 | Nutrition tab [Home] | Opens "Nutrition & Recipe Workbench" with its own Track / Recipes / Plan & Shop / Discover tabs, duplicating the top tabs | One set of tabs; Nutrition shows tracking only |
| S12 | Every surface | Purple "Analyze with Vision" button with no context; server `vision-identify` returns ok with "Vision unavailable" and 0 kcal on failure; prompt anchors "350" kcal | Button only where there's an image; failure is an error the user sees; no anchor number in prompt |
| S13 | Kitchen → Dashboard [Restaurant] | "Covers Forecast 120 vs 0 actual" with no data behind it; Revenue "$0, 0 covers × $42 avg" | No invented numbers; empty state says what to add |
| S14 | Kitchen → Quick Actions [Restaurant] | Cost Plate pressed: no result or feedback | Result card or a message saying what's missing |
| S15 | Kitchen sidebar | "Food DTUs" lists unrelated items from other creators (an ESG paper, a whiteboard, "Members meta, chicken3") | Only food items, or a labelled public feed |
| S16 | Kitchen sidebar | "Food Artifacts" lists my own edits ("Lens:food create PantryItem", "update ShoppingItem") as PDF downloads | Edits aren't artifacts; list shows recipes and plans only |
| S17 | Discover [Restaurant] | Restaurant Finder shows a leftover automated test record "PR2FOOD-REST-1101 probe", "Closed", 1 review, to every user | Probe data removed; seed or empty state |
| S18 | Ops [Restaurant] | Button captions show raw action names ("scaleRecipe", "costPlate", "suggestMeals"); DM and Publish sit beside Scale with the same weight | Plain words; Publish and DM separated and confirmed |
| S19 | Tab switch, all tabs | `AnimatePresence mode="wait"` keeps the old tab's content for 1.5–4 s after a click (Kitchen showed Nutrition content); screenshots catch a blank page | New tab content within 200 ms; no blank frame |
| S20 | Header | "Offline" shown the whole walk while data saved fine; data badge "Real: static / open-access dataset" over the user's own recipes | Live state true; no tier badge on user-authored work |

**Polish**
| # | Where | What happened | Acceptance check |
|---|---|---|---|
| P1 | Pantry [Home] | Form title "New PantryItem" (raw type name); expiry as text, not a date picker | "Add to pantry"; date picker |
| P2 | Pantry [Home] | Expiry alert works ("Expired 7d ago"), flagged not deleted (good) | Keep; add "use soon" for 3 days |
| P3 | Shopping, Plan | Checkboxes and grid cells have no accessible names; status filter unlabelled (FIX-food-005) | Every control labelled |
| P4 | Phone 500 px | Two bottom bars stacked (lens tabs + site nav, ~110 px); help button covers the Kitchen tab; Ops missing from the phone tabs; top tab pill scrolls with Nutrition cut off; Discover tab uses a shopping-cart icon | One bottom bar; nothing under the help button; every tab reachable; compass icon for Discover |
| P5 | Phone 500 px | Recipe sub-tabs wrap to two rows; "New Recipe" is a large cyan block beside small grey buttons | One row that scrolls; one button style |
| P6 | Console | Errors on Nutrition (barcode image) and tab switches | Clean console on the walk path |

**What worked:** URL import parses JSON-LD well (title, servings, nutrition, steps); typing in the New Recipe dialog no longer closes it (FIX-003 / FIX-food-001 look fixed); shopping generation doesn't duplicate on re-run; expiry flagging; barcode lookup (Open Food Facts) returns real data; goals save and the rings update; Ops plate costing is correct and clear ("39.38% food cost, ingredients $6.30, price $16.00, margin $9.70" with a line per ingredient); a "Not nutritional or dietary advice" banner is on every tab.

## 4. Visual direction

Go with the plan's **"The Recipe Tin"** for Food, and keep **"The Pass"** for Restaurant if it splits.

- **Layout (desktop ≥1280):** recipe box as a grid of index cards (3–4 across, 280 px cards, 4:3 photo or a plain tinted card). A recipe opens as a single card at reading width (~680 px): ingredients left column (260 px) with checkboxes, steps right, numbered large. Week plan is a 7-column grid with Breakfast/Lunch/Dinner rows, each cell a small card you drag from a recipe tray on the right (300 px). Shopping list one column grouped by aisle. Four top tabs for home: **Recipes, Week, Shopping, Pantry**, plus a small **Track** if kept. No Kitchen or Ops tabs in the home app.
- **Type:** Young Serif for recipe titles (28 px on the open card, 18 px on grid cards). Hanken Grotesk for controls and body at 14–16 px. Kode Mono only for quantities, times and timers (16 px; 48 px for the Cook Mode timer).
- **Colour:** tin cream `#F3ECDD` background (light) / `#1E1B17` (dark); card `#FFFBF2` / `#2A2520`; rust brown `#8A4B2A` for headers and rules; pencil grey `#6E6A63` for secondary text; paprika red `#B5482D` (kept browner, per the plan sheet's check) as the only action colour. Amber `#B7791F` only for "use soon" and expired. Drop the cyan "New Recipe" block, the purple Vision button and the red margin text.
- **Signature:** the dated cooked stamp on a card (rubber-stamp ring, rotated −6°, rust ink, date in Kode Mono) that builds up over time; a clipped corner with the source's domain on imported recipes.
- **Motion:** quiet. Stamp lands with a 160 ms scale-in when the server records a cook. Tab switch crossfade ≤120 ms with the new content shown at once (no wait mode). Respect reduced motion.
- **Cook Mode:** full screen, one step at a time at 28–32 px, ingredients for this step above it, big Next/Back, timer chips from the step text, safe-temp chip on meat steps, screen wake lock on.
- **Phone (390 px):** one bottom bar with the four home tabs; recipe card full width; week view becomes a day list with a swipe between days; shopping list with large tap rows (48 px) and the "in pantry" marker on the right.
- **Restaurant (if split):** "The Pass": dark steel, ticket cards on a rail, monospace for costs; plate costing panel from Ops is the starting point.

**Visual-help repos:** MengTo/Skills helps most: `design-first-ui-prompting` and `no-ai-design-slop` / `audit-ai-design-slop` to get away from the generic dashboard look, and its card-grid and editorial layouts for the recipe box and the open card. struqapp/struq-design helps a little: one design-token block for the tin/rust/paprika palette. cloudai-x/threejs-skills and Moh4696/open-3d-skills don't fit Food. sickn33/agentic-awesome-skills: not checked closely; use only for a general front-end or accessibility skill.

## 5. Code map

Repo ConcordDev/concord-cognitive-engine, read at main on Dec 17.

**Routes and pages**
- `concord-frontend/app/lenses/food/page.tsx` (160 lines): seven views (cook/plan/pantry/kitchen/track/discover/ops, keys r m p k n d o). `cook/plan/pantry/kitchen` all render `FoodKitchenWorkbench`; `track` renders `FoodParityPanel`; `discover` stacks `FoodYelpSection`, `UsdaFoodSearch`, `BreweryPanel`, `OpenFoodFactsSearch`; `ops` renders `FoodActionPanel`. `AnimatePresence mode="wait"` around the views is the slow tab switch (S19). `MobileTabBar` at :144 has no Ops and labels Nutrition "Nutri".
- `concord-frontend/app/lenses/cooking/page.tsx` (257 lines): the Cooking lens to fold in (Recipes/Cook/Nutrition/Timer/Convert/Bench).

**Components**
- `components/food/FoodKitchenWorkbench.tsx` (2910 lines): reads `useLensData('food','Recipe'|'MealPlan'|'ShoppingItem'|'PantryItem')` (~:312–329); restaurant fields in the create forms; `createMealPlan` (~:480) defaults status `prep`; `generatePrepList` (~:505); shopping create (~:1564).
- `components/food/RecipeImporter.tsx` (153): calls `recipe-import-url` (:40) then `lensRun('food','recipe-add')` (:60), which writes the lens-state store the list never reads (B1).
- Also in `components/food/`: `RecipeLibrary` (504), `YelpDiscoverPanel` (397), `MealPlanAuto` (335), `FoodActionPanel` (288, Ops), `MacroGoalRings` (205), `RestaurantMap` (206), `MealPlanner` (197), `CookMode` (179), `BarcodeScanner` (171), `BreweryPanel` (164), `PantryTracker` (154, the separate "Pantry+"), `PlateScan` (133), `FoodKeepMenu` (137), `IngredientSubstitute` (134).
- `components/cooking/`: `RecipeBoxSection` (683), `RecipeKitchen` (524), `NutritionExplorer` (450), `CookingActionPanel` (430), `CookMode` (258, a second Cook Mode), `UsdaFoodSearch` (198), `RecipeImportBar` (144, a second importer), `UnitConverter` (128).
- Overlaps: `components/household/MealPlanner.tsx` and `lib/household-meal-projection.ts` (household meal plans and grocery); `lib/hooks/use-food-ops.ts`; `food/mealPlanSuggest.ts`; `foodRecipeReport.ts`.

**Server**
- `server/domains/food.js` (2380 lines, ~84 actions). Lens state at `getFoodState`/`getFoodState2` (~:565, `STATE.foodLens`, debounced save). `vision-identify` :883 (returns ok with "Vision unavailable" on failure; prompt anchors 350 kcal). `nutrition-log` :915. `recipe-import-url` :1081 (LLM extraction asks for steps; JSON-LD path `parseInstructions` ~:2330). `barcode-lookup` :1620 (Open Food Facts). `recipe-add` :1677 (no steps field; slot defaults "Dinner"). `nutrition-goal-set` :1908 (only refuses all-zero; no floor, B5). Meal-plan generator errors "No recipe library configured" (:1037) when `recipe-add` store is empty, so it can't see Recipes-list items.
- `server/domains/cooking.js` (1333 lines, ~41 actions): `nutritionEstimate` uses a 10-food table (plan sheet).
- Also `server/lib/food-feed-sources.js`, `validators/food-validator.js`, `render-templates/meal-plan.js`, `ecosystem/food-web.js`, `artifact-schemas/food-schemas.js`, `dtu-validators/recipe-validators.js`. The plan sheet notes `live_breweries` registered twice and two Open Food Facts integrations.

**Tests today**
- Server: `food-domain-parity`, `cooking-domain-parity`, `cooking-pantry-subtract`, `food-recipe-keep`, `food-recipe-delete`, `food-create-validation`, `cooking-minted-recipes-005`, `cooking-full-build`, `cooking-lens-macros`, `usda-food-search`, `household-mealplan-projection`, `food-feed-cache`, `cooking-feed-cache`, `ecosystem-food-web`, `depth/food-behavior`, `depth/cooking-behavior`, `depth/food-floorplan-waste-prep-behavior`, `e2e/cooking-full-build`.
- Frontend: `food-ai-suggest-weekly-plan`, `food-ops-contract`, `food-keep-menu`, `food-recipe-report`, `food-workbench-save`, `food-recipe-delete`, `household-meal-projection`, `Food.coverage.test.tsx`, `CookingBench.coverage.test.tsx`. Script `scripts/lens-proof-food.mjs`.
- Missing: import → list → plan → Cook Mode round trip; pantry subtraction in the Food UI; allergen check; goal floor; steps stored.

## 6. Open fix tickets

From `audit/fix-list/fix_tickets.jsonl`.

| Ticket | Status | What | This plan |
|---|---|---|---|
| FIX-003 | fixed, pending verify | New Recipe closes on first keystroke | Verified fixed live (typed a full recipe); close |
| FIX-food-001 | fixed, pending verify | Same, global shortcuts | Verified fixed live; close |
| FIX-005 | open | Minted recipe missing from Recipes after reload | Same family as B1; closes with step 2 |
| FIX-food-002 | open | Generated weekly plan lost after reload | Not retested; closes with step 2 (one store) |
| FIX-food-003 | open | Meal-plan nutrition repeats 667 kcal | Saw totals at 0 instead; step 4 |
| FIX-food-004 | open | Waste report shows "undefined kg" | Not retested; Restaurant (step 9) |
| FIX-food-005 | open | Status filter has no accessible name | Still unlabelled; step 4 |
| FIX-food-006 | open | Low-contrast headings in dark theme | Not measured; step 8 restyle |
| FIX-food-007 | fixed, pending verify | Mobile tabs clipped at ~400 px | Still clipped at 500 px and Ops missing (P4); reopen; step 8 |
| FIX-cooking-001 | fixed, pending verify | Arrow keys on tablist | Cooking not walked |
| FIX-cooking-002 | open | No search on recipes list | Food has search; closes when Cooking folds in (step 3) |
| FIX-cooking-003 | open | Empty New recipe shows no validation | Step 3 |
| FIX-cooking-004 | fixed, pending verify | Escape on Share/Export | Not retested |
| FIX-cooking-005 | open | Broken-image fallback on cards | Step 8 (tinted card, no broken image) |
| FIX-cooking-006 | fixed, pending verify | Mobile FAB and bottom nav cover content | Same problem in Food at 500 px (P4); step 8 |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

Smallest first. Each ships with the tests named.

1. **Honest small fixes.** `vision-identify` returns `ok:false` with a message on failure and drops the "350" anchor; hide "Analyze with Vision" where there's no image; `nutrition-goal-set` refuses calories under the plan sheet's floor with a reason, and goals stay off by default; remove the "PR2FOOD-REST-1101 probe" record; plain captions on Ops buttons; Covers Forecast hidden when there's no data. Test: server unit tests for vision failure and the goal floor.
2. **One recipe store, with steps.** Make `recipe-add`/`recipe-import-url` and the Recipes list, meal-plan picker and Kitchen Menu read and write one store (pick the `Recipe` artifact type and migrate lens-state recipes into it once). Add `steps` to the recipe schema and the form; import keeps steps. Test: import → list → plan picker → reload, steps present (closes FIX-005, FIX-food-002).
3. **Fold Cooking in and pick one Cook Mode.** Keep one importer and one Cook Mode (the stronger of `components/food/CookMode` and `components/cooking/CookMode`), with wake lock, one step at a time, timers parsed from step text and USDA safe temps. Retire the duplicate USDA search and Open Food Facts integration. Test: Cook Mode opens on an imported recipe; a "simmer 10 minutes" step offers a 10:00 timer.
4. **Home forms and the week.** New Recipe / Add to pantry / plan cell forms without price, margin or restaurant status; clicking a plan cell opens a picker for that day and meal; plan cells show the recipe title; daily totals sum from recipes; read view on card click; labels on every control (FIX-food-005). Test: plan Thursday dinner from the cell in two clicks; totals non-zero.
5. **One pantry and a real shopping list.** Merge Pantry and Pantry+ (`PantryTracker`); shopping list grouped by aisle, pantry items marked "in pantry", "a pinch"/"to taste" kept as text, ticked items to the bottom, a count toast after generate. Test: pantry soy sauce → generate list → soy sauce marked; reuse `cooking-pantry-subtract`.
6. **Allergens.** Household allergen setting; check on recipe, plan and list with synonyms ("groundnut" = peanut); "Plan my week" (rename of `ai-meal-plan`) skips flagged recipes. Test: peanut recipe flagged on all three; synonym case.
7. **Tracking that makes sense.** Portion picker on barcode and search logs; today's diary list with edit and delete; Nutrition tab shows tracking only (drop the nested Recipes/Plan & Shop/Discover tabs); cooking `nutritionEstimate` uses USDA data, not the 10-food table. Test: log 30 g of a barcode item = 30% of per-100 g values; delete an entry.
8. **The Recipe Tin restyle and phone.** Tokens, Young Serif / Hanken Grotesk / Kode Mono, index-card grid, cooked stamp, clipped corner, tab crossfade without wait mode, one bottom bar with every tab reachable and nothing under the help button, no tier badge on user recipes. Test: visual snapshots at 390/1280/1440/1920; tab content within 200 ms.
9. **Restaurant (if Dutch splits it).** Move Kitchen, Ops, plate costing, prep, menu analysis, waste (fix FIX-food-004 "undefined kg"), floor plan, shifts and Restaurant Finder to a Restaurant app with "The Pass"; Cost Plate in Quick Actions shows a result. If not split, put them behind a "Restaurant tools" switch that's off by default. Test: Food home shows no restaurant fields; Restaurant costs a plate.
10. **First ten minutes.** "Paste a recipe link, or start from what's in your kitchen" with Import a recipe / Add what's in my pantry; a few starter recipes; empty states that say what to do next. Test: new account reaches a recipe in Cook Mode in under three clicks after import.

## 8. Finished-product checklist

From `LENS_ASSEMBLY_LINE.md`. Ticked only where true today.

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: home cook blocked at import and Cook Mode; tracker partly; restaurant owner partly)
- [ ] Real-device checks done by the owner, or named and scheduled (barcode camera and Cook Mode wake lock need a phone)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [x] What the app won't do is said in the app, with the reason ("Not nutritional or dietary advice" on every tab; Cooking lacks it per the plan sheet)

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open
- [ ] Every "new" action has a sensible name, type and place ("New PantryItem", restaurant fields)
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works (URL import parses but doesn't land)
- [ ] Every way out round-trips (not tested beyond the Export menu's presence)
- [x] Saved work from the old version still loads (recipe, plan, pantry and shopping items held across tab switches and views)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (not tested; one account; note the probe record visible to all)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus
- [x] What the user just made stays on screen after create (recipe, plan entry, pantry item, shopping items, cost result)
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in Conclaude

All private; nothing ordered, paid, published, shared or sent (Ops DM, Publish and Mint were not pressed).
- Imported recipe **"Good Old-Fashioned Pancakes"** (from an Allrecipes link), saved to the lens-state store; not visible in the UI (B1).
- Recipe **"TEST walk - Peanut chicken noodles"** (status Prep).
- Meal plan **"TEST walk - Thursday dinner"** (Thu Dec 17, dinner).
- 7 shopping items generated from that plan (scallions ticked).
- Pantry item **"soy sauce"** (description "TEST walk pantry item", expired date).
- Nutrition diary: one Nutella barcode entry, 539 kcal, today.
- Nutrition goals set to 2000 kcal / 150 g protein / 200 g carbs / 60 g fat (unset before; briefly 400 kcal during the floor test).
- Ops workbench cost run for "TEST walk - noodle bowl" (not saved as a recipe).
- Auto-created private "Food Artifacts" entries for the edits above.
