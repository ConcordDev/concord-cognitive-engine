# Fashion — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** know what you own and get dressed faster: photograph your closet once, pick today's outfit for the weather, log what you wear, and see which pieces earn their place and which to pass on.

## 0. Intake

Lenses merged in: `fashion` (home, standalone). It has no row in `docs/SUPER_APPS_MERGE_MAP.md`, and nothing in that map sends pieces to it or takes pieces from it.

**Who the user is, from the code.** Every one of the 69 actions in `server/domains/fashion.js` serves a person managing their own wardrobe: items, outfits, a wear log, cost per wear, packing, capsules, a wishlist and resale of their own clothes. The code's own comments name Stylebook and Whering as the references. There is nothing for a fashion brand or designer: no tech packs, line sheets, size grading, bills of materials, samples or production orders. So the wardrobe owner leads and is the only user of this app.

If brand work is ever wanted, it should not be built here. Production (tech packs, bills of materials, factory orders) belongs in Operations, and selling a line belongs in Retail ("The Stall"). The one brand-side trace in the code is a "fashion" launch checklist type in `server/domains/creative.js` (Lookbook Published, Buyer Outreach), which can stay where it is.

One conflict to settle: the older `concord-frontend/lib/lenses/lens-merge-map.ts` says a "Creative Production" group absorbs fashion. The new merge map keeps Fashion on its own, and this sheet agrees, because a closet app and a photo or video production tool serve different people. **The count in the merge map does not change (164).**

| Area | Actions | Keep / merge / drop |
|---|---|---|
| Closet items (`item-*`, `item-remove-bg`, `vision`) | 7 | Keep as the core. Add real photo upload; fix the background-removal labels |
| Outfits (`outfit-*`, incl. `outfit-set-item-position`) | 7 | Keep. Fold the separate Collage tab into the outfit itself |
| Wear calendar (`calendar-log/view/delete/update`) | 4 | Keep. Make the log the only source of wear counts |
| Packing and lookbooks (`packing-*`, `lookbook-*`) | 9 | Keep. Add packed check-off and trip dates; add lookbook delete |
| Insights (`closet-stats`, `wear-insights`, `fashion-dashboard`) | 3 | Keep, one Insights view |
| Stylist (`weather-forecast`, `ai-outfit-generate`, `style-quiz-*`, `style-profile-get`) | 5 | Keep, renamed "Suggest outfits"; it is a rule-based scorer, not a model |
| Resale (`declutter-suggestions`, `resale-*`) | 4 | Keep as "Pass it on", relabelled as a plan to sell, not a live listing |
| Community (`social-*`) | 6 | Keep, friends by default; public sharing is an opt-in |
| Capsules and #30wears (`capsule-*`, `challenge-*`) | 8 | Keep. Fix the challenge count |
| Wishlist (`wishlist-*`) | 5 | Keep |
| Moodboards (`moodboard-*`) | 6 | Keep. Add pinning from the Met archive |
| Legacy sandbox (`styleProfile`, `outfitSuggest`, `costPerWear`, `trendAnalysis`) | 4 | **Drop from the UI and retire.** Each is a weaker copy of a real action; the Trends tab asks people to type in their own trend data |
| Met Museum costume feed (`feed`) | 1 | Keep as an inspiration source for moodboards, not a panel on every tab |

**Photo features, checked against the code.** `vision` is a real vision-model call; it returns free text, labelled "AI read of this photo", and is never auto-filled into fields. That is honest and should stay. `item-remove-bg` makes a real cutout only when `REMOVEBG_API_KEY` is set. There is **no** virtual try-on, **no** colour analysis from a photo and **no** body-shape feature anywhere in the code. The style quiz's "palette" is a stated preference, not an analysis of the person. No body measurements or sizes are stored. The legacy `styleProfile` accepts a `bodyType` string and only echoes it back, unstored; it goes with the legacy drop.

**Fix before ship:**
- **Resale reads as live when it is not.** "List" on Depop, Vinted, Poshmark or eBay only writes a note to the item; nothing is posted anywhere, yet the panel shows "Active resale listings: $40 on depop". Call it "Plan to sell", give copyable listing text and the marketplace's own sell page, and say Concord does not post for you. Listing also sets `condition = "donate"`, and unlisting never clears it.
- **The resale estimate is a fixed rule, not market data:** 15% off plus 5% per wear, never below 15% of cost (`declutter-suggestions`). Show it as "rough guide" with the rule written out.
- **Background removal without a key fakes the look.** With no `REMOVEBG_API_KEY`, `item-remove-bg` returns ok and the closet applies a radial vignette, then offers "Re-cut background" as if a cut had happened. Label it "Soft edge (no cutout)". When the key is set, the user's photo is sent to remove.bg, a third party; say so before the first use.
- **No photo upload.** Items take a pasted photo URL only, so nobody can photograph a shirt with their phone. Photo fields are cut to 500 characters, so a `data:image` URL that moodboard validation accepts is stored broken. Route photos through `POST /api/artifact/upload`, as the playbook requires.
- **Wear counts drift.** `calendar-delete` removes the log entry but leaves `timesWorn` raised, so cost per wear and #30wears stay wrong. `item-add` also lets a user type a starting `timesWorn`. Make the wear log the only source; show any starting count as "worn before Concord".
- **#30wears completes on the spot.** `challenge-list` counts all lifetime wears and ignores the stored `startWears`, so a piece already worn 30 times finishes the moment it is enrolled.
- **Cloning shares what a friend paid.** `social-clone-item` copies the source item's cost (and photo) into the cloner's closet. Another person's spending must not travel; clone name, category, colour and brand only.
- **Community posts are global by default.** "Post to community feed" puts the outfit in front of every signed-in user without saying so. Default to friends, make public an explicit choice, and keep the pseudonym "Stylist 1234" from being built from the user id.
- **"AI Stylist" is not AI.** `ai-outfit-generate` scores items by category, season and how rarely they are worn. Rename it "Suggest outfits" and show each reason; keep "AI read" only for the real vision call.
- **Dates use the server's UTC day.** `item-wear` and `outfit-wear` default to `new Date().toISOString()`, so a wear logged at 9 pm in New York lands on tomorrow. Send the user's local date.
- Weather is Celsius only and the warmth bands are fixed (4, 14, 24 °C); show the user's own unit.
- Wishlist links are stored with any scheme and rendered as links; accept only http and https on the server.
- `resale-list-item` has no upper bound on asking price, unlike item cost, which uses the platform money check.
- `item-update` cannot change season or photo.
- The Met feed's search uses the `v1.1` path while every other Met caller in the server uses `v1`; confirm it returns results in the builder walk. Its seen-set is a `Set` inside saved state and may not survive a restart (inference, not checked).

Duplicates: three ways to log a wear (`item-wear`, `outfit-wear`, `calendar-log`) that all bump counters separately; Outfits and Collage as two tabs for one outfit; the four legacy sandbox actions; 13 tabs under a shared `NorthStarFrame`, with a Reddit "community chatter" panel and the Met archive stacked below every tab.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Person getting dressed | Stylebook, Whering | Put the closet in the app | A full closet, nothing recorded | Every piece findable without opening the wardrobe | 40 pieces added from phone photos in one sitting; filter by category and colour finds them |
| Person getting dressed | Whering | Choose today's outfit | 7:30 am, raining | Dressed in two minutes, dressed for the weather | Today's weather with its source; three suggested outfits from clean items only; one tap logs the wear |
| Person who wants to buy less | Indyx, #30wears | See what earns its place | Feels like "nothing to wear" | Wears more of what they own; skips one purchase | Cost per wear from the log; never-worn list; #30wears progress counts only new wears |
| Traveller | Stylebook packing | Pack for a trip | Five days away, one carry-on | Nothing forgotten, nothing extra | Packing list built from planned outfits, ticked off as packed |
| Person clearing out | Vinted, Depop | Pass on what they don't wear | Pieces unworn for a year | Items sold, donated or given away | Declutter list with a labelled rough price; listing text copied; marked sold or donated by hand |
| Person planning a season | Whering capsules | Build a capsule | New season | A small set that mixes well | Capsule of a target size; outfits possible from it counted |
| Friend sharing looks | Whering friends | Share an outfit with friends | An outfit they like | Friends see it; one copies a piece idea | Friends-only post by default; clone carries no price |

Real devices: a phone in the bedroom in the morning (one hand, half awake, camera for adding pieces); a laptop on a weekend for a big closet entry session or a trip plan.

Won't do: virtual try-on, body-shape typing or colour analysis from photos (none exists, and none gets added unless it computes something real and says what); size or fit advice; storing body measurements (if sizes are ever added, they stay private to the owner, never appear in posts, clones, DTUs or exports to others, and can be deleted); buying from the wishlist or selling through a marketplace (money work is off, so payments wait); fashion brand production or selling a line (Operations and Retail).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Catalogue · add | Add a piece from a phone photo | Must | camera or file, name, category, colour, brand, season, cost | none | `item-add` + `/api/artifact/upload` (**new link**) | a 4 MB phone photo saves and shows after reload |
| Catalogue · tag | Photo description to help tagging | Expected | read-only text, user fills fields | vision model | `vision` | fields stay empty until the user types |
| Catalogue · cutout | Background removal | Expected | honest state: cut, soft edge, or unavailable | remove.bg when keyed | `item-remove-bg` | no key shows "Soft edge (no cutout)", never "Re-cut" |
| Catalogue · find | Closet grid with filters | Must | category, colour, season, laundry status, archived | none | `item-list`, `item-update` | "clean tops for winter" filter returns exactly those |
| Dress · today | Suggest outfits for weather and occasion | Must | location once or typed temperature, occasion, reasons shown | Open-Meteo | `weather-forecast`, `ai-outfit-generate` | dirty items never suggested; reasons list the season match |
| Dress · build | Outfit builder with collage | Must | pick pieces, drag and resize on the outfit | none | `outfit-create/update`, `outfit-set-item-position` | layout survives reload |
| Log · wear | One-tap wear log on the user's local date | Must | today or a picked day, undo | none | `outfit-wear`, `item-wear`, `calendar-log` | 9 pm wear in New York logs today's date |
| Log · correct | Edit or delete a wear | Must | change date, delete | none | `calendar-update`, `calendar-delete` | deleting a wear lowers the count by one |
| Know · value | Cost per wear and never-worn list | Must | per item, whole closet, sorted | none | `closet-stats`, `wear-insights` | $60 jacket worn 4 times shows $15.00 |
| Plan · trip | Packing list from outfits | Must | add an outfit's pieces, tick packed, trip dates | none | `packing-*` (**add packed flag and dates**) | ticks survive reload |
| Plan · capsule | Capsule with target size | Expected | add and remove pieces, outfits possible | none | `capsule-*` | full capsule refuses a 34th piece at 33 |
| Plan · pledge | #30wears per piece | Expected | target, progress since enrolment | none | `challenge-*` (**count from `startWears`**) | piece worn 30 times before enrolment shows 0 of 30 |
| Pass on · declutter | Declutter list and listing text | Must | months unworn, rough price with its rule, copy text | none | `declutter-suggestions`, `resale-*` | nothing claims to be posted to a marketplace |
| Want · wishlist | Wishlist with price and link | Expected | convert to a closet item when bought | none | `wishlist-*` | converted entry appears once in the closet |
| Inspire · boards | Moodboards with pins from the Met archive | Expected | pin, note, move | Met Open Access | `moodboard-*`, `feed` | a Met piece pins with its credit line |
| Share · friends | Share an outfit with friends | Expected | friends by default, public opt-in, delete | none | `social-*` | a non-friend cannot see a friends-only post; clone has no cost |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not a market or price tag (The Stall), not a card that gets punched (The Punch Clock), not a dated stamp (The Recipe Tin, The Stall), not a magazine page (The Transcript Page, Liner Notes), not pink (The Flag Line, Chambers).

**A. The Cleaner's Rail (recommended).** A neighbourhood dry cleaner's: the motorised garment rail turning slowly, every piece on a wire hanger in a clear bag with a paper tag, pressed cotton, a little steam on the window. It fits the job because the closet's real state is clean, worn, at the cleaner or lent out, and the rail shows exactly that.
- **Signature: the bag comes off.** When the server records a wear, that piece's clear bag lifts off its hanger and the piece swings once on the rail, now shown as worn. When the server records it clean again, the bag slides back down over it. Nothing moves until the server confirms; a refusal shows in words on the tag.
- **Palette family:** garment-bag frost (pale cool white with a faint plastic sheen), chrome wire grey, pressed-cotton white, warm tag paper, graphite ink, and one hanger-tag periwinkle as the only action colour.
- **Type:** Abril Fatface for piece, outfit and room names (a shopfront Didone, like gilt lettering on a cleaner's window), Epilogue for controls, Inconsolata for tag numbers, dates, counts and money.
- **Rooms on the rail:** Closet, Today, Log, Plans (trips and capsules), Pass on, and Friends.
- **Check at pitch:** periwinkle against Calendar's sky blue, Game Design's lilac, Messages' tube violet and The Situation Room's periwinkle rings (decorative there, not an action); keep it nearer cornflower and test it beside each. The rail's chrome and frost must not read as The Bench's stainless and glass.

**B. The Suitcase.** A hard-shell case open on a bed, travel stickers on the lid, garments folded in rows. Signature: a sticker goes on the lid when the server marks a packing list fully packed. Risk: it puts a once-a-month job (packing) in front of the daily one (getting dressed), and sticker collections drift toward a game.

**C. The Fitting Room.** A boutique fitting room: curtain on a brass rail, a bench, hooks, a numbered fitting tag. Signature: the curtain draws back on a suggested outfit only when the server returns it. Risk: a fitting room invites mirror selfies and body judgement, which pulls toward try-on and body-shape features the app should not claim, and its brass sits close to The Auction House.

## 4. First ten minutes and defaults

First open: "Start with what you wore this week." Two buttons: **Photograph a piece** (opens the camera on a phone) and **Add five pieces fast** (a quick form: name and category only, photo later). No style quiz, location or social prompt on first open. The quiz appears after ten pieces, as an optional card.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Photograph a piece | typed, or "Untitled top" | category from a one-tap picker, season "all" | Closet | the piece, colour field |
| New outfit | "Outfit, <weekday>" | pieces picked from the closet | Outfits, collage open | the outfit, Wear today button |
| Wore this today | the outfit or piece | local date | Log | the log day |
| New trip | "<destination> trip" | dates, empty list | Plans | add-an-outfit picker |

Empty states: Closet says "Photograph one thing you wore this week." Today with fewer than a top, a bottom and shoes says which category is missing. Insights with no wears says "Log what you wear for a week and cost per wear appears here." Pass on says "Pieces you haven't worn in six months show up here."

Selection rules: the open piece stays open across rooms; location is asked only when the user taps "Use my location", used for that request and not stored (as `weather-forecast` does today).

## 5. Data, in and out, edges

Save: a large closet is 300 to 500 pieces, each with one or two photos. Photos go to the platform's upload path, thumbnails load in the grid, and the item shows "photo uploading" until the server has it. Closet data, wear history and the style profile are private to the owner; only an explicitly shared outfit leaves the closet.

| In / out path | Round-trip test |
|---|---|
| Closet in from CSV (name, category, brand, colour, season, cost) | 300 rows, categories mapped, unknown categories flagged, not guessed |
| Closet and wear history out as CSV | re-import gives the same counts and cost per wear |
| Packing list out as a printable page | fits one sheet, tick boxes included |
| Listing text out for a marketplace | copies name, brand, condition and price; posts nothing |

| Job | Edge case | Test or reason |
|---|---|---|
| Log | wear deleted after a #30wears enrolment | progress drops by one |
| Log | late-evening wear across time zones | logged on the user's local date |
| Suggest | every top is dirty | says so and offers laundry, no empty or fake outfit |
| Suggest | weather service down | says it failed, offers a typed temperature |
| Cutout | remove.bg out of credits | shows remove.bg's own reason, keeps the original photo |
| Share | friend unfriends after a post | the post stops showing to them |
| Clone | source piece deleted | "no longer in that closet", nothing created |

## Build plan

1. Owner confirms Fashion stays standalone (the old Creative Production grouping is retired) and picks the identity.
2. Honesty fixes: resale as "Plan to sell" with the rough-price rule shown, background-removal labels and the remove.bg notice, "Suggest outfits" naming, clone without cost, friends-by-default sharing.
3. Data fixes: photo upload through `/api/artifact/upload`, the wear log as the only source of counts, local dates, #30wears from `startWears`, link scheme check, resale price bound, season and photo editable.
4. Retire the four legacy sandbox actions from the UI and drop the Trends tab; move the Met feed into moodboards and the Reddit panel out of the body.
5. Rooms: Closet, Today, Log, Plans, Pass on, Friends; remove `NorthStarFrame`; Outfits and Collage become one outfit view.
6. CSV in and out, packed check-off and trip dates, lookbook delete.
7. Builder walk on a phone in a bedroom at 390 px, then a role walk as a person entering their closet and dressing for a rainy week.

Reuse: the 69 actions and their tests, `buildWardrobeItem` (the one item constructor), the Open-Meteo wiring, the friend graph in `server/lib/friendships.js`, the collage layout action, the Met feed, and the existing panels' honest copy (the vision note, the trend-feed banner's tone).

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
