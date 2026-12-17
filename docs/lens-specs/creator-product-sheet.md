# Creator — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** run your work as a small business: plan what you make, see who follows and supports you, know what each piece earned on Concord and elsewhere, and hand a brand a media kit you can stand behind.

## 0. Intake

Lenses merged in: `creator` (home). Nothing folds into Creator: `docs/SHELF_LIST.md` gives it no fold rows and there is no `creator-folds.md`. The merge map sends `sponsorship` to Marketplace (money work) and `artistry` (portfolio network) to Social, so neither comes here. `lib/lenses/lens-status.ts:914` still says Marketing merges into Creator as a "mode"; the sort and the shelf keep them apart, and this sheet agrees (Marketing serves a business marketing to customers, Creator serves one person and their audience). App count unchanged.

The app has two halves today, and the build plan keeps them visibly apart. **Concord side** (real, server-computed): DTU listings and sales, royalty flow, the citation cascade, Concord followers and profile, the Concord Coin withdrawal. **Outside side** (typed by the creator): platforms, follower snapshots, demographics, per-piece views, revenue, payouts, supporters and comments from YouTube, Patreon and the rest.

| Domain or surface | Actions | Keep / merge / drop |
|---|---|---|
| creator · plan (`content-*`, `content-calendar`, `publish-queue-*`) | 10 | Keep. Merge the Pipeline, Calendar and Scheduled views into one Plan room: the queue and the pipeline's "scheduled" stage are the same thing twice |
| creator · audience (`platform-*`, `audience-log/history/summary`, `audience-demographic-log`, `audience-demographics`) | 8 | Keep, relabel as "you entered", add CSV import. `platform-list` has no caller (`audience-summary` returns the same rows); keep for the API |
| creator · performance (`content-track`, `content-performance`) | 2 | Keep, add per-video CSV import |
| creator · supporters (`membership-tier-*`, `subscription-*`, `membership-summary`) | 7 | Keep as a record of supporters; real recurring billing waits on money work |
| creator · money logs (`revenue-*`, `payout-*`) | 7 | Keep as logs of money received outside Concord |
| creator · comments (`comment-*`) | 4 | Merge with real Concord comments on the creator's posts and DTUs |
| creator · goals and rollup (`creator-goal-set/status`, `creator-dashboard`) | 3 | Keep |
| creator · `dashboard`, `royalty-summary` | 2 | Drop from the app (no caller; the code says both are superseded). Domain stays |
| REST `/api/creator/*` (dashboard, royalty-flow, cascade, leaderboard, trending-citations, influence-drift, badges, withdrawal-status, listings) | 10 routes | Keep all but `/api/creator/listings`, which reads the orphaned `STATE.marketplaceListings` store |
| marketplace seller macros (`list`, `updateListing`, `unlist`, `relist`) | 4 | Keep as the Concord shop shelf; buying belongs to Marketplace and the Auction House |
| social (`/api/social/profile`, followers, following, unfollow) | 4 routes | Keep as reads; Social owns the profile and follow graph |
| `components/creator/CreatorStudioSection.tsx` | 0 | Drop: 180 lines, imported by nothing |

**Fix before ship:**
- **Typed numbers dressed as analytics.** Reach, Demographics, Performance, Trends, Revenue and Membership all show only numbers the creator typed, under names YouTube Studio uses for pulled data, and the manifest marks the lens `REAL_LIVE`. Every outside number gets a "you entered" or "imported from <file> on <date>" source line, and the tier becomes `REAL_WORKSPACE`.
- **"Publish due now" publishes nothing.** `publish-queue-run-due` flips queued items to `published` and the linked pipeline item to `published`, but posts nothing anywhere, and no scheduler runs it. Either post to Concord for real (`/api/social/post`) or rename it "Mark as posted" with the platform named.
- **Comments are typed in by the creator.** The Comments view has "Log a comment" with a commenter name and body field; real comments on the creator's Concord posts and DTUs (`/api/social/comments/:postId`, `/api/dtus/:id/comments`) never appear. Show real ones first; keep logging only for outside platforms, labelled.
- **Supporters and MRR are hand-kept.** `subscription-add` records a supporter by name and `membership-summary` turns that into MRR and ARR; "Cancel subscription" cancels nothing real. Label them "supporters you recorded"; real billing waits on money work.
- **Two payout ideas on one screen.** The Payouts view records bank, Stripe, PayPal or crypto payouts that move no money, while Home's Withdraw button calls the real `/api/economy/withdraw`. Withdraw stays as it is (money work); the log becomes "Money I received elsewhere" with no payment-company names as choices.
- **Listing tier prices are not enforced.** Usage, remix and commercial prices are saved on `dtu.marketplace.tierPrices` but no purchase reads them (capability map, finding 3). Hide the tier fields or mark them "not enforced yet" until money work.
- **No way to fix a typo in money.** There is no `revenue-delete`, `revenue-update` or audience-snapshot delete, so a wrong entry skews every chart forever.
- **Dollars only.** Revenue, tiers and payouts print `$` with no currency field.
- **Shared chrome in the body.** The teal Refresh button, `LensAgentFab` and `CrossLensRecentsPanel` sit in the lens body (playbook rule 1).

User id is always taken from the session (`crtAid` reads `ctx.actor`; social and creator REST routes read `req.user`). Anonymous reads fall into one shared "anon" bucket, but `guardAnonWrites` stops anonymous writes, so it is always empty; refuse instead of reading it.

Duplicates: Calendar, Scheduled and the pipeline's scheduled stage; Revenue, Trends and Home's earnings tiles; Reach (outside followers) beside Followers (Concord followers) with no words saying which is which; the orphaned listing store and its routes.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Video creator | YouTube Studio | Plan next month's uploads | Ideas in notes and DMs | Shoot days in the phone's calendar | Plan room shows the month; .ics opens in Google and Apple Calendar |
| Video creator | YouTube Studio | See how last month's videos did | Studio export CSV on the laptop | Knows the top three and why | Import keeps every row; views, watch time and click rate match the file |
| Video creator | Beacons, Stan media kits | Send a brand a media kit | A sponsor asked for numbers | A one-page PDF in the brand's inbox | Every number on it shows its source and date |
| Membership creator | Patreon | Set up tiers and know who supports me | A Patreon members CSV | A supporter list the creator trusts | Import matches Patreon's count; tiers match |
| Membership creator | Patreon | Thank new supporters this week | Three joined | Three thank-you messages sent | List of supporters joined since a date; message goes through Messages |
| Concord maker | Gumroad, Bandcamp for Artists | Know what my work earned and which piece earned it | Sales and royalties on Concord | A monthly earnings CSV for the accountant | CSV totals equal the royalty ledger rows for the month |
| Concord maker | Gumroad | See who built on my work | A DTU others cite | Credit given in public | Cascade lists every descendant the viewer may see |
| Any creator | Patreon, YouTube comments | Answer comments in one place | Comments on Concord posts | Replies visible signed out | Reply posts through Social and shows on the post |

Real devices and outside services: a phone at 390 px for comments and quick logging; a laptop for imports and the media kit. YouTube Analytics and Patreon APIs need each platform's OAuth app and review: not built, so CSV import comes first and the app says so. The owner tests a real YouTube Studio export and a real Patreon members export.

Won't do: pull analytics from YouTube, TikTok or Instagram automatically ("Import your export file; live connections are not built"); charge supporters or pay out (money work: payments wait); post to outside platforms; sell followers or "growth" tricks.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Plan · board | Content pipeline | Must | stages idea to published, format, platform, date, notes, drag between stages | starter formats | `content-add/update/advance/delete/list` | stage change survives reload |
| Plan · month | One calendar of pipeline and queue | Must | month and week, drag to a date, .ics out | none | `content-calendar`, `publish-queue-list` | an item dated the 14th shows once, on the 14th |
| Plan · release | Release to Concord or mark as posted | Must | post now, post at a time, or mark posted on a named platform | none | `publish-queue-*` plus `/api/social/post` (to wire) | a timed Concord post appears signed out at its time |
| Audience · Concord | Followers and following | Must | list, unfollow, counts over time | none | `/api/social/followers`, `/following`, `/unfollow` | a new follow shows on refresh |
| Audience · outside | Platforms and follower snapshots | Must | add platform and handle, log or import counts, growth | none | `platform-*`, `audience-*` | growth equals last minus first snapshot |
| Audience · import | CSV import | Must | YouTube Studio, Patreon, generic mapping, preview before save | column maps for both | **to build** `audience-import`, `performance-import` | real exports import with no lost rows |
| Know · performance | Per-piece table | Must | views, clicks, conversions, revenue, rates, sort, source line | none | `content-track`, `content-performance` | click rate = clicks / views to 2 places |
| Know · demographics | Segments | Expected | geography, age, referral, device | none | `audience-demographic-*` | shares add to 100% |
| Sponsor · kit | Media kit | Must | pick numbers, each with source and date, PDF out | one layout | **to build** `media-kit` | PDF opens on a phone; sources printed |
| Support · tiers | Tiers and supporters | Must | tier price and perks, import, joined since, cancel record | none | `membership-tier-*`, `subscription-*`, `membership-summary` | MRR = sum of active supporters' prices |
| Earn · Concord | Royalties and sales | Must | by month, by piece, by generation, CSV | none | `/api/creator/dashboard`, `/royalty-flow`, `/cascade/:dtuId` | CSV total = ledger rows |
| Earn · outside | Money received elsewhere | Must | add, edit, delete, source, currency | none | `revenue-*` plus **to build** `revenue-update`, `revenue-delete` | deleting an entry changes the month total |
| Talk · comments | Comment inbox | Must | real Concord comments first, reply, pin, hide, resolve | none | `/api/social/comments`, `/api/dtus/:id/comments`, `comment-*` | a reply shows on the post signed out |
| Shop · listings | Concord shelf | Expected | price, withdraw, relist, CSV | none | `marketplace.list/updateListing/unlist/relist` | relisted DTU is buyable again |
| Goal · track | One goal | Expected | followers, monthly revenue or posts | none | `creator-goal-set/status` | goal met when current reaches target |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not The Stall's selling, not The Booth's room, not Liner Notes' sleeve, not The Commons' green.

**A. The Fan Club (recommended).** A fan club kit that came in the post: a glossy signed 8x10, a membership card with a member number, a felt pennant, a hard-enamel pin, and the club newsletter with the next dates. It fits every role: tiers are membership cards, supporters are the member roll, the plan is the newsletter's dates, earnings are the dues book.
- **Signature: the pin on the pennant.** When the server reports a goal met (`creator-goal-status` returns `met: true`) or the first royalty row lands for a piece (`/api/creator/royalty-flow`), a small enamel pin is pressed onto the club pennant with its date. Nothing is pressed for a typed number until the server has stored it, and nothing for a goal the server has not called met.
- **Palette family:** felt and enamel: faded denim-blue felt, cream chain-stitch lettering, glossy photo white, nickel pin metal, and mustard as the only action colour.
- **Type:** Shrikhand for titles and tier names (a bold retro script, large sizes only), Questrial for controls, Libertinus Mono for member numbers, counts and money (a typewriter face, like the club newsletter).
- **Check at pitch:** mustard against The Commons' marigold, The Job Box's safety yellow and The Auction House's brass. Keep it duller and greener than marigold and browner than safety yellow.

**B. The Merch Table.** The folding table at the back of a gig: a cash box, folded tees by size, a hand-lettered price board. Signature: a shirt comes off the pile when a real sale lands. Risk: it puts money at the centre while payments wait, and it sits near The Stall's market selling.

**C. The Ring Light.** A bedroom setup: ring light, phone on a tripod, a paper backdrop. Signature: the ring light comes up to full when the server reports a goal met. Risk: a lit ring and a dark room read close to The Booth's record light and The Darkroom, and it says "video" to podcasters and painters.

## 4. First ten minutes and defaults

First open: "What do you make, and where do people find it?" with format chips (video, shorts, podcast, writing, music, art) and platform chips. Then three buttons: **Plan this month**, **Import a YouTube or Patreon export**, **See what I earned on Concord**. A creator with Concord sales sees those first, already real; nothing outside is shown until they add or import it.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New idea | title typed | the format picked at first open, stage idea | Plan, idea column | the card, title field |
| Add platform | "YouTube" etc. | handle optional | Audience | the follower count field |
| Import a file | the file's name | preview with column map | Audience or Performance | the preview, Save button |
| New tier | "Tier 1" until named | monthly, currency from the account | Supporters | name field |
| New media kit | "Media kit, <month>" | Concord numbers ticked, outside numbers unticked | Sponsor | the first number |

Empty states: Plan says "Add an idea or drag one onto a date." Audience says "Add a platform and its follower count, or import your export file. Nothing here is pulled live." Comments says "Comments on your Concord posts show here. Outside comments can be logged by hand." Supporters says "Import your Patreon members, or add supporters as they join. Charging supporters is not built yet."

Selection rules: the open piece stays open across Plan, Performance and Comments; the month in Plan never jumps on save; the inspector follows the selected card.

Page noise: the site music bar and install banner stay out of Plan while a card is being edited; no toasts for autosave.

## 5. Data, in and out, edges

Save: a busy creator is about 300 pieces and 50 snapshots a year, under 1 MB. Saves are small per action; on a busy server the action retries with back-off and the card says "Saving…", never a red error for a retry.

| In / out path | Round-trip test |
|---|---|
| YouTube Studio CSV in | 50 rows, totals equal the file |
| Patreon members CSV in | count and tiers equal Patreon's |
| Plan out as .ics | events open in Google and Apple Calendar |
| Concord earnings out as CSV | totals equal royalty ledger rows |
| Media kit out as PDF | opens on a phone; every number has its source line |
| Whole workspace out as JSON and back in | counts and stages identical |

| Job | Edge case | Test or reason |
|---|---|---|
| Import | a column renamed by the platform | asks to map it, saves nothing until mapped |
| Import | the same file twice | detects duplicates by date and title; asks |
| Money | entry in another currency | stored with its currency; totals per currency, no silent conversion |
| Plan | item dated in the past | shown as overdue, not moved |
| Comments | comment deleted on Concord | gone from the inbox, reply kept in history |
| Media kit | number older than 90 days | printed with its date and a "may be out of date" line |
| Accounts | second account asks for the first's pieces | refused; every macro reads `ctx.actor` |

## Build plan

1. Owner picks the identity and approves the roles and Musts.
2. Honesty first: source lines on every outside number, tier `REAL_WORKSPACE`, rename "Publish due now", label supporters and payouts as records, hide or mark tier prices.
3. Real Concord data where it exists: comments from Social and DTUs, releases through `/api/social/post`.
4. Add `revenue-update`, `revenue-delete`, snapshot delete, a currency field, and the CSV imports.
5. Rooms: Plan, Audience, Supporters, Earnings (Concord and elsewhere, side by side), Comments, Sponsor. Thin page mount, one token file, chrome out of the body.
6. Media kit PDF and .ics out.
7. Builder walk at 390, 1280, 1440 and 1920 px, then a role walk as a video creator importing a real export and sending a media kit.

Reuse: the 41 surfaced creator macros, `computeCreatorDashboard`, `computeRoyaltyFlow`, `computeCascadeTree`, the four marketplace seller macros, Social's profile, follow and comment routes, and the ListingsPanel CSV export.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
