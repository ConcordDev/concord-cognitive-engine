# Food — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** cook at home with less waste: keep your recipes, plan the week, shop once from a list that knows your pantry, and cook from a screen you can read with flour on your hands.

## 0. Intake

Lenses merged in: `food` (home), `cooking`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| cooking | 39 | Keep as the core: one recipe store shared by Recipe Box and Cook Mode, meal plan, shopping by aisle with pantry subtracted, "what can I cook", USDA nutrition, URL and photo import with SSRF guard, cook history |
| food (home cooking part) | 27 | Merge into cooking's store: recipes, scaling, substitutions, barcode to nutrition, macro rings, JSON-LD recipe import |
| food (restaurant back of house) | 16 + Kitchen/Ops tabs | **Split out** (proposal): plate costing, purchase orders, prep lists, menu engineering, pour cost, waste, floor plan, waitlist, shifts. This is a restaurant business tool (MarketMan, Toast, 7shifts), not home cooking |
| food (Yelp clone) | 30 | **Split out with the restaurant tool or drop** (proposal): businesses, reviews, photos, check-ins, reservations |

**Proposal for the owner:** two apps instead of one. **Food** (home cooking, this sheet) and a **Restaurant** app (back of house, with reviews and reservations). That would make the count in `docs/SUPER_APPS_MERGE_MAP.md` 165. If the owner keeps one app, the restaurant tools become a separate room and this sheet's first screen still leads with home cooking.

**Fix before ship:**
- Up to four overlapping stores for recipes, plans, shopping and pantry (generic records, state-backed lists, minted DTUs, PantryTracker). One store each.
- `vision-identify` returns ok with "Vision unavailable" and 0 kcal when it fails. It must say it failed.
- `cooking nutritionEstimate` is a 10-food table; `ai-meal-plan` is round-robin. Use USDA for nutrition; call the planner "Plan my week", not AI.
- The plate-scan prompt includes an example "350 kcal" that can anchor the answer. Remove it.
- Calorie goals have no lower bound. Set a floor and keep calorie goals optional and off by default; nutrition shows as information, not targets.
- No safe cooking temperatures or storage guidance anywhere. Add USDA safe minimum internal temperatures to Cook Mode for meats, poultry, eggs and leftovers.
- Recipe allergens are never checked against the household's allergies. Check and warn on the recipe and the plan.
- Cooking has no "not nutritional advice" line; food does.

Duplicates: two Cook Modes, USDA search mounted twice, two Open Food Facts integrations (one in household), `live_breweries` registered twice, household meal plans and grocery (fold here).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Home cook | Paprika | Keep recipes in one place | Recipes in tabs, screenshots, a card box | Finds Grandma's recipe in seconds | Import from URL keeps ingredients and steps; search finds it |
| Home cook | Mealime, Plan to Eat | Plan the week's dinners | Sunday evening | Five dinners cooked, no 6 pm panic | Week plan; shopping list built from it |
| Shopper | AnyList | Shop once | Plan done | One trip, nothing forgotten | List by aisle, pantry items left off, shared with the family |
| Cook at the stove | Paprika Cook Mode, NYT Cooking | Cook from the screen | Ingredients out | Dinner on the table | Screen stays on, big steps, timers, scaled quantities |
| Person using up food | SuperCook | Cook what's in the fridge | Half a cabbage, eggs | A meal, less waste | "What can I cook" ranks recipes by pantry match |
| Family with an allergy | Any | Keep a child safe | Peanut allergy | No exposure | Recipes and plans warn on the allergen |

Real devices: a phone or tablet propped in the kitchen (wet hands, so big targets and voice-free next/back); phone in the shop for the list.

Won't do: diet plans or calorie targets by default; medical nutrition advice ("Not nutritional or dietary advice" on every nutrition view); order groceries (money work).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Keep · import | Recipe import from URL and photo | Must | JSON-LD first, review before save | none | `recipe-import-url`, cooking import | a major recipe site imports cleanly |
| Keep · organize | Recipe box with collections and tags | Must | search, rating, notes, source link | none | one recipe store | food and cooking recipes show once |
| Keep · scale | Scale and convert | Must | servings, metric/US | none | `scaleRecipe` | 4 → 6 servings scales every line |
| Plan · week | Meal plan | Must | drag recipes to days, leftovers | none | meal plan actions | plan survives reload |
| Shop · list | Shopping list from plan | Must | aisles, pantry subtracted, share | none | shopping actions | pantry item not on the list |
| Shop · pantry | Pantry | Must | add by barcode, expiry | Open Food Facts | pantry, barcode lookup | scanned item lands with its name |
| Cook · mode | Cook Mode | Must | screen awake, big steps, timers, safe temps | USDA safe temps | one Cook Mode | screen stays on for 30 minutes |
| Cook · use up | What can I cook | Must | match %, missing items | none | pantry ranking | recipe with all items ranks first |
| Know · nutrition | Nutrition per serving | Expected | from USDA, with source | USDA FoodData Central | USDA actions | matches USDA for a known food |
| Safety · allergens | Allergen check against the household | Must | per person allergies | none | **new** check | peanut recipe warns |
| Log · cooked | Cook history | Expected | date, notes, rating | none | cook history | "cooked 3 times" shows |

## 3. Identity (pitch: three directions, owner picks)

**A. The Recipe Tin (recommended).** A family's enamel recipe tin full of index cards, splattered and annotated: tin cream, a little rust, pencil notes, one paprika red.
- **Signature: the cooked stamp.** When the server records that you cooked a recipe, its card gets a small dated stamp, and the stamps build up on favourite cards over time. A recipe imported from the web gets a "clipped" corner showing its source.
- **Palette family:** tin cream, rust brown, pencil grey, paprika red as the only action colour.
- **Type:** Young Serif for recipe titles, Hanken Grotesk for controls, Kode Mono for quantities and timers.
- **Check at pitch:** paprika red against The Booth's tape-red and the Fridge Door's tomato; keep paprika browner.

**B. The Farmers' Market.** Chalkboard prices and crates. Signature: a shopping item is chalked off when bought. Close to The Stall (retail).

**C. The Pass.** A restaurant pass with tickets on a rail. Signature: a ticket moves along the rail as each step is done. Best kept for the Restaurant app if it splits out.

## 4. First ten minutes and defaults

First open: "Paste a recipe link, or start from what's in your kitchen." Two buttons: **Import a recipe** and **Add what's in my pantry**. No calorie goal is set or asked for.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Import a recipe | from the page | review before saving | Recipe box | the recipe |
| New recipe | title typed | blank card | Recipe box | ingredients field |
| Plan this week | "Week of <date>" | 5 dinners | Plan | Monday |

Empty states: Recipe box empty says "Paste a link from any recipe site." Plan empty says "Drag recipes onto days, and I'll make the shopping list."

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Paprika export in (.paprikarecipes) | recipes with photos and categories |
| Recipe out as PDF and printable card | prints on an index card size |
| Shopping list share | another phone sees ticks live |

| Job | Edge case | Test or reason |
|---|---|---|
| Import | site blocks the fetch | says so, offers paste text |
| Scale | "a pinch", "to taste" | left as is |
| Pantry | item past expiry | flagged, not deleted |
| Allergen | ingredient called something else ("groundnut") | caught by synonyms |

## Build plan

1. Owner decides on splitting out the Restaurant app and picks the identity.
2. One store each for recipes, plans, shopping, pantry; one Cook Mode.
3. Honesty and safety fixes (vision failure, calorie floor and default off, safe temps, allergen check, the anchoring example).
4. Rooms: Recipe Box, Plan, Shop, Pantry, Cook.
5. Builder walk on a tablet in a kitchen, then a role walk as a family cook planning a week.

Reuse: cooking's recipe store, Cook Mode, aisle grouping, USDA wiring, food's JSON-LD import and barcode lookup.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
