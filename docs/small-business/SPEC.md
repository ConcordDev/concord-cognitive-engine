# Small Businesses: storefront and booking spec

Status: **PLANNED. Nothing in this document is built yet** unless a row says BUILT.
Written 2026-12-11 for Muse's builders. Product rules are Dutch's, locked 2026-12-11 (1:14–1:26 AM ET).
Code references were checked against `origin/main` at `8c669f76df` (#3167). Line numbers drift: search by name if one has moved.

Legend: **BUILT** (works today), **PARTIAL** (real but unusable for this), **MISSING**, **PLANNED** (this spec), **UNSAFE** (do not reuse).

---

## 1. Goal and pitch

Concord gives service entrepreneurs (barbers, tattoo artists, and similar) a free storefront that is also their booking website. They design it, publish it, and clients book and pay a deposit with or without a Concord account. Concord provides the infrastructure and takes only its 2% platform fee.

First users: barbers, tattoo artists, other people who sell time more than products. No subscription, no listing fee.

## 2. Locked product rules

1. Concord is free for these businesses. No subscription.
2. Anyone, with no Concord account, can shop and book any Small Business store.
3. **Every appointment requires a deposit.** A service cannot be bookable with a zero deposit.
4. **Money is not on yet.** Stripe stays off. Build everything behind the existing off switch (`stripeSecretKey()` returns `""` for a missing or placeholder key, `server/lib/stripe.js:75`). Coin and the quick checkout account are the paths that work today.
5. Once money is on, card payments go through **each business's own Stripe Connect account**. Concord takes **only its 2% platform fee**, never the 6% marketplace fee. Store checkout has its **own fee path**, separate from the marketplace's.
6. **Deposits are non-refundable unless the seller cancels.** Buyer cancels or no-shows: the seller keeps the deposit.
7. **Seller cancels:** the buyer gets the **full deposit back**. Concord keeps its 2%, and the seller covers it. Stripe also keeps its fee. **There is no separate cancellation fee anywhere.** Net effect for the seller: they lose the deposit and the fees on it are not returned; they pay nothing extra.
8. **Reschedule by mutual agreement:** the deposit carries to the new time. No refund, no fees, no new deposit. This is the way to avoid both a forfeit and a refund, and it saves both sides the cancellation cost.
9. UI names are neutral: "Small Businesses", "Storefront", "Book", "Service menu", "Shop tab", "Walk-in list". Do not use any other platform's feature names or brand terms in UI copy.

## 3. User stories

**Seller setup**
- As a seller I sign in with a free Concord account (verified email) and create a business: name, slug, category, bio, logo, banner, address text, time zone, policies.
- I add staff (names for now), a **Service menu** (name, duration, price, deposit), **weekly hours** per staff member, and days off.
- I pick a theme and section order for my Storefront, pin portfolio work, and publish. Before payments are on, deposits are in coin; I see a plain note saying card payments are not available yet.
- I get a public link `/shop/<slug>` and a booking link `/book/<slug>`.

**Guest booking (no account)**
- I open `/book/<slug>`, choose a service, optionally a staff member, then a time (shown in the business's time zone).
- I enter name and email (phone optional). I see the deposit amount and the rule "Deposits are non-refundable unless the seller cancels" **before** I pay, and must accept it.
- I pay the deposit. The slot is held while I pay (15 minutes) and released if I do not.
- I get a confirmation page and an email with a private **manage link**. No account is needed to cancel, propose a reschedule, or pay the balance.
- If I have an account, the booking also shows in "My bookings".

**Deposit**
- The deposit is part of the price. At the appointment it is applied toward the total and only the balance is due.

**Reschedule**
- Either side proposes a new time. The other side accepts or declines. Nothing changes until acceptance; the original slot stays held. On accept, the deposit carries and both get reminders for the new time.

**Seller cancel**
- The seller cancels. The seller sees what it costs ("the buyer is refunded X in full; fees of Y are not returned"). The buyer is refunded in full and told. No cancellation fee is charged to anyone.

**Buyer cancel**
- The buyer cancels from the manage link. The deposit is forfeited to the seller. The slot reopens and the Walk-in list/waitlist is offered the slot.

**No-show**
- After start time plus a grace period (default 15 min) the seller marks no-show. The deposit is forfeited to the seller. The buyer is notified.

**Pay balance link**
- After the service the seller marks it complete and, if a balance is due, sends a **balance link** (`/book/manage/<token>`). The buyer pays by coin today or card once money is on. The seller can also "Mark paid in person" (recorded as cash received, never shown as processed by Concord).

**Walk-in list**
- A customer can join a business's Walk-in list online or the seller adds a walk-in by hand. It shows position and an estimated wait. The Walk-in list is not an appointment and takes no deposit (open question 5).

## 4. Data model (PLANNED, new tables, real SQL, not in-memory STATE)

Reason: every existing booking, shop, and calendar action stores data in in-memory `STATE` Maps with a debounced snapshot (`server/domains/services.js:302-313`, `calendar.js`, `marketplace.js`, `retail.js:649-660`). A public directory and money-bearing bookings need real tables, constraints, and transactions. Migration numbers: take the next free number when you cut the PR (latest on main is `537_coin_checkout_sessions.js`).

All money is stored as **integer cents** (`*_cents`). All instants are **UTC** ISO strings ending in `Z`. Convert to the ledger's two-decimal coin values only at the ledger boundary.

| Table | Key columns |
|---|---|
| `sb_business` | `id`, `owner_user_id`, `slug` UNIQUE COLLATE NOCASE, `name`, `category`, `tagline`, `bio`, `logo_url`, `banner_url`, `theme`, `section_order_json`, `tz` (IANA), `address_text`, `status` (`draft`, `published`, `suspended`), `verified_at`, `created_at`, `updated_at` |
| `sb_staff` | `id`, `business_id`, `display_name`, `user_id` NULL (phase 4), `active`, `sort` |
| `sb_service` | `id`, `business_id`, `name`, `description`, `duration_min`, `buffer_min`, `price_cents`, `deposit_cents`, `active`. CHECK `deposit_cents > 0 AND deposit_cents <= price_cents` |
| `sb_service_staff` | `service_id`, `staff_id` (who can perform what) |
| `sb_hours` | `staff_id`, `weekday` 0–6, `start_min`, `end_min` (local wall time in the business tz; several rows allow split shifts) |
| `sb_time_off` | `staff_id`, `start_utc`, `end_utc`, `reason` |
| `sb_booking` | `id`, `business_id`, `staff_id`, `service_id`, `buyer_user_id` NULL, `guest_name`, `guest_email`, `guest_phone`, `manage_token_hash`, `start_utc`, `end_utc`, `status`, snapshots (`service_name`, `price_cents`, `deposit_cents`), `source` (`online`, `seller`), `cancelled_by`, `created_at`, `updated_at` |
| `sb_booking_slot` | `staff_id`, `slot_start_utc`, `booking_id`. **PRIMARY KEY (`staff_id`, `slot_start_utc`)**. This is the double-booking guard (section 7) |
| `sb_deposit` | `id`, `booking_id`, `rail` (`coin`, `card`), `amount_cents`, `fee_cents` (2%), `state`, `carried_count`, `ledger_batch_id`, `escrow_ref`, `stripe_payment_intent_id`, `created_at`, `settled_at` |
| `sb_reschedule` | `id`, `booking_id`, `proposed_by` (`buyer`, `seller`), `new_start_utc`, `new_staff_id`, `state` (`open`, `accepted`, `declined`, `expired`), `expires_at` |
| `sb_reminder` | `id`, `booking_id`, `kind`, `due_utc`, `channel`, `state`, `attempts`, `last_error` |
| `sb_walkin` | `id`, `business_id`, `name`, `contact`, `party_size`, `status`, `joined_at` |
| `sb_waitlist` | `id`, `business_id`, `service_id`, `staff_id` NULL, `contact`, `preferred_date`, `status` |
| `sb_review` | `id`, `booking_id` UNIQUE, `business_id`, `rating`, `body`, `seller_reply`, `created_at`. Only the booking's buyer can review, only after `completed` |
| `sb_portfolio` | `id`, `business_id`, `media_ref`, `caption`, `sort` |
| `sb_booking_event` | append-only log: `booking_id`, `event`, `actor`, `data_json`, `at` |

`sb_booking.status`: `pending_deposit`, `confirmed`, `completed`, `cancelled_by_seller`, `cancelled_by_buyer`, `no_show`, `expired`.

**Slugs:** globally unique, case-insensitive, with a reserved list (`admin`, `api`, `shop`, `book`, `small-businesses`, `login`, brand and platform names) and an impersonation check on names. The slug namespace is shared with the retail storefront's slugs (decision in open question 7).

**Time zones:** `sb_business.tz` is an IANA zone. Weekly hours are local wall minutes; slot generation walks local days with `Intl.DateTimeFormat({ timeZone })` and converts to UTC. Non-existent local times (spring forward) are skipped; ambiguous ones (fall back) use the first occurrence. Every API returns the UTC instant and the business tz. Show times in the business tz with the zone label, and in the viewer's zone when different. Do not store bare `HH:MM` strings, as `services.js:355` does today.

## 5. Routes and pages

### Public pages (server-rendered, no login) PLANNED
| Path | Purpose |
|---|---|
| `/shop/<slug>` | Storefront: hero, service menu, products (phase 2), portfolio, reviews, hours, location text. **Takes over** the `/shop/<slug>` path used today by the retail public page |
| `/book/<slug>` | Booking flow (service, staff, time, details, deposit) |
| `/book/manage/<token>` | Manage a booking: cancel, propose or accept a reschedule, pay balance. `noindex` |
| `/small-businesses` and `/small-businesses/<category>` | Directory with search |

Requirements:
- Render on the server (Next server components). Do **not** copy the profile page's `'use client'` approach (`concord-frontend/app/profile/[username]/page.tsx`). Provide `generateMetadata`, Open Graph, and `LocalBusiness` JSON-LD.
- Add `'/shop/'`, `'/book/'`, `'/small-businesses'` to `PUBLIC_PREFIXES` in `concord-frontend/middleware.ts:258`. Today `/shop/<slug>` returns a 307 to `/login` (checked live 2026-12-11).
- Add published businesses to `concord-frontend/app/sitemap.ts`, which currently lists only lens pages.

### Public API (no login) PLANNED
Do **not** route guest writes through `/api/lens/run`. The `guestRead` mark (`server/lib/lens-action-dispatch.js:40-49`) is only for reads. Use dedicated routes allowlisted like the public share routes (`server/server.js:9008`, handler at `:64344`), each with a fixed method and path pattern:

- `GET /api/small-business/public/:slug`: profile, menu, hours, portfolio, reviews
- `GET /api/small-business/public/:slug/slots?serviceId&staffId&from&to`
- `GET /api/small-business/directory?category&q&page`
- `POST /api/small-business/public/:slug/bookings`: create a booking and deposit hold
- `GET /api/small-business/booking/:token`
- `POST /api/small-business/booking/:token/cancel`
- `POST /api/small-business/booking/:token/reschedule` (propose) and `/reschedule/:id/accept|decline`
- `POST /api/small-business/booking/:token/pay-balance`
- `POST /api/small-business/public/:slug/walkin`

Also expose the three read actions as lens actions marked `{ guestRead: true }` (pattern at `server/domains/code.js:513-515`) so client components can use them. SSR uses the GET routes.

### Seller routes (login required) PLANNED
Business, staff, menu, hours, time off, portfolio, bookings list, complete / no-show / cancel / propose reschedule, send balance link, mark paid in person, Walk-in list. Owner-only checks on every route (the owner of `business_id`); staff roles come in phase 4.

### Rate limits and abuse controls for guest writes
Use `perEndpointRateLimit` (pattern: `server.js:74567`). Proposed starting values, adjust after launch:
- Slot reads: 60/min per IP.
- Create booking: 5/hour per IP, 3/hour per email, and one open `pending_deposit` hold per email per business. At most 10 open holds per business at once.
- Token routes: 20/min per IP, plus the token itself.
- Body cap 8 KB. Honeypot field. Add a bot challenge if abuse shows up.
- Manage tokens: 32 random bytes, only the SHA-256 hash stored, shown once and emailed, revocable by the seller.

## 6. Deposit state machine

States on `sb_deposit.state`. All transitions run inside one DB transaction together with the booking status change and an `sb_booking_event` row.

| From | Event | To | Money effect |
|---|---|---|---|
| (none) | booking started | `pending` | Slot held 15 min. No money moved |
| `pending` | hold expires or abandoned | `expired` | Slot released. Nothing to refund |
| `pending` | payment confirmed | `held` | Deposit paid. Concord's 2% is taken at payment. The rest is held for the seller |
| `held` | **mutual reschedule accepted** | `held` (`carried_count` + 1) | **None.** No refund, no fees, no new deposit |
| `held` | seller marks completed | `applied` | Deposit counts toward the price. Seller is credited. Balance = price − deposit |
| `held` | **seller cancels** | `refunded` | Buyer gets the **full deposit**. Concord keeps its 2%; the seller covers it. Stripe keeps its fee. No other fee |
| `held` | **buyer cancels** | `forfeited` | Seller keeps the deposit (less the normal 2%) |
| `held` | **no-show** marked | `forfeited` | Same as buyer cancel |

Terminal states: `applied`, `refunded`, `forfeited`, `expired`.

Rules builders must enforce:
- A pending reschedule never changes the deposit or the slot until accepted.
- A reschedule proposal expires after 48 hours or at the original start time, whichever is first.
- Buyer-only change of time with no seller agreement is just a buyer cancel.
- Every money transition is **idempotent** and keyed by deposit id, so a double click or a retried webhook cannot pay or refund twice.
- A refund to the buyer is never blocked by the seller's balance (see the fee table).

## 7. Double-booking guard (database level)

The database is SQLite, which has no overlap constraint. Use a **slot grid**:
- Fixed 15-minute cells. A booking occupies `ceil((duration + buffer) / 15)` cells for its staff member.
- `sb_booking_slot` has `PRIMARY KEY (staff_id, slot_start_utc)`. Creating a booking inserts all its cells in **one transaction** (`BEGIN IMMEDIATE`). If any cell already exists the insert fails with a constraint error, the whole transaction rolls back, and the API returns `409 slot_taken`.
- Cancel, expire, or a reschedule that moves the booking deletes its old cells in the same transaction that inserts the new ones. If the new cells collide, nothing changes.
- Hours and time off are checked in application code, and the grid is the final authority. The existing `services.js` checks (`:344-349`, `:380-383`, `:510-513`) are in-memory only and are not enough.
- Required tests: two parallel bookings for the same slot, exactly one wins; a reschedule that collides leaves the original intact; overlapping durations with different start times collide.

## 8. Fee rules

These apply to **store checkout** (deposits, balances, and storefront products). They do not apply to the marketplace.

| Item | Rule |
|---|---|
| Concord fee | **2%** of the amount paid, taken at payment |
| Marketplace fee (4% + 2% coin fee, 6% total) | **Never** applied to store checkout |
| Card payments (money on) | The buyer pays on the business's **own Stripe Connect account**. Concord takes its 2% as the application fee. Stripe's fee is paid by the business |
| Coin payments (works today) | Buyer pays coin. The 2% goes to Concord at payment. The rest goes to the seller when the deposit is applied or forfeited |
| Seller cancels | Buyer refunded the full amount. Concord keeps the 2%, charged to the seller. Stripe keeps its fee (card rail). No other fee |
| Reschedule | No fees |
| Paid in person | No fees, no Concord involvement, recorded as cash received |
| Fee on balance | 2% of the balance, same rails |

Implementation notes (**Claude owns these**):
- Add a **new fee type** for store checkout, separate from `MARKETPLACE_PURCHASE`. Storefront code must never call `executeMarketplacePurchase` (`server/economy/transfer.js:237`). Add a test that proves it.
- `docs/COIN_MONEY_SPEC.md` D6 already says lens payments stay in USD through the owner's Stripe Connect account with a 2% application fee. Today `LENS_PLATFORM_FEE_RATE = 0` (`server/lib/stripe.js:~122`) and `fees.js:8` still has the old 4% marketplace rate. The 2% constants are part of the coin fee work and need to land before this feature charges anything.
- Card refunds on seller cancel: refund the full amount with the application fee **not** refunded to the buyer's side, and reverse the transfer from the seller's account (`reverse_transfer`) if destination charges are used.
- Coin refunds on seller cancel: refund the buyer in full from escrow; collect the 2% from the seller. If the seller's balance cannot cover the 2%, record a receivable netted against their next earnings. The buyer's refund is never delayed.
- Deposits forfeited in coin are earned coin for the seller and follow the existing earned-coin rules (14-day hold, cash-out 2%).

## 9. Money-off behaviour (what works today)

- Money is **not on**. Stripe stays off. Check `stripeSecretKey()` (`server/lib/stripe.js:75`) before every card step and return the same honest "card payments are not available right now" message that `retail.js:1359` uses. Never show a charge that did not happen.
- Everything is built and tested with the card rail behind the off switch, then enabled by configuration, not code changes.
- Coin rail: the buyer pays from a Concord coin balance. A guest who has no account is offered a **quick checkout account** (email plus a magic link, no password) so there is a ledger identity. See open question 1 about guests with no coin while money is off.
- The seller needs a coin wallet only. Stripe Connect onboarding is not required until money is on.

## 10. Reminders (server-side timer, in-app plus email)

Today nothing sends booking reminders: the self-booking reminder is dated at the appointment time instead of 24 hours before (`services.js:528-536`), and `reminderDispatch` only marks reminders "queued" because there is no gateway (`services.js:922-924`).

PLANNED:
- Table `sb_reminder` (section 4). Rows are created on booking confirmation: `confirmed` (immediate), `reminder_24h`, `reminder_2h`, plus seller notices (`new_booking`, `reschedule_proposed`, `cancelled`) and `balance_link`.
- A **server timer** runs every 60 seconds (pattern: `server/emergent/*-cycle.js`, for example `byo-budget-alert-cycle.js`). It claims due rows atomically (`UPDATE ... SET state='sending' WHERE id=? AND state='pending'`), sends, and records `sent` or `failed` with the error. Retry up to 3 times with backoff.
- In-app: `createNotification` (`server/emergent/social-layer.js`, used by `calendar.js:1900-1912`) for users with an account.
- Email: `server/lib/email-service.js` (SMTP). Guests have email only. If SMTP is not configured, record `failed: not_configured`. **Never mark a reminder sent when nothing was sent.**
- Optional for sellers: Telegram or Discord via `routeNotification` (`server/channels/index.js:251`) for sellers who linked a channel.
- A carried reschedule deletes and recreates the reminders for the new time. A cancel deletes the pending ones.
- Times in messages use the business tz with its label.

## 11. Reuse map (verified against `8c669f76df`)

| Need | Existing piece | Status | Use |
|---|---|---|---|
| Booking grid, move, cancel, waitlist promote | `server/domains/services.js:332-450, 1205-1291` | BUILT (owner only, in-memory) | Copy the logic and tests, move to SQL |
| Staff shifts, availability | `services.js:961-1050` | PARTIAL (per date, names only) | Replace with weekly hours |
| Self-booking | `services.js:454-539` | **UNSAFE** (`selfBookConfirm` writes to the *caller's* store) | Replace, do not reuse |
| Payments, refund | `services.js:559-846` | PARTIAL; `paymentRefund` (`:832`) only edits a status | Do not reuse for money |
| Appointment schedules | `server/domains/calendar.js:1395-1575` | PARTIAL (owner only, no price) | Slot loop and `slotEventConflict` (`:1448`) as reference |
| iCal export | `calendar.js:102` | PARTIAL | Reuse for a per-business booking feed |
| Public page and slug lookup | `server/domains/events.js:573`, `server.js:9008`, `:64344`, `middleware.ts:258` | BUILT | Pattern for public routes |
| Customer waitlist (position, wait estimate) | `server/domains/food.js:1499-1518`; host-stand queue `:744` | BUILT | Pattern for the Walk-in list |
| Shop profile fields | `server/domains/marketplace.js:122-165, 813` | BUILT (no slug uniqueness) | Field list, not the code |
| Coin order flow and ledger | `marketplace.js:1297, 1446`; `server/economy/transfer.js` | BUILT | **Do not call** `executeMarketplacePurchase` for store checkout |
| Escrow pattern | `server/economy/commission-service.js` | BUILT | Pattern for deposit holds |
| Stripe Connect helpers | `server/lib/stripe.js:132` (`payeeConnectedAccount`), `:150` (`destinationChargeFields`) | BUILT (off) | Card rail |
| Public storefront (retail) | `server/domains/retail.js:2305-2480`, `components/retail/PublicStorefront.tsx` | PARTIAL; `storefront-checkout` (`retail.js:2429`) is **UNSAFE** | Replaced at `/shop/<slug>` |
| Portfolio pins | `concord-frontend/components/social/ShowcaseShelf.tsx` | BUILT | Reuse for portfolio |
| Notifications, channels | `social-layer.js`, `server/channels/index.js:251`, `email-service.js` | BUILT | Reminders |
| Builder canvas | `server/domains/appmaker.js:442-455`; publish does not host (`:1097-1116`) | PARTIAL | Phase 5 only |
| Profile tabs | `concord-frontend/app/profile/[username]/page.tsx:66, 176` | BUILT | Add a Shop tab |

## 12. Known bugs to fix first (Phase 0)

1. `services.selfBookConfirm` writes the booking into the **caller's own** store (`services.js:498-509`). A client booking a barber would book themselves. Replace with the new public booking route.
2. The feed **Buy** button sends a raw coin transfer using a client-supplied price and recipient, creates no order, and delivers nothing (`FeedTimelinePanel.tsx:480-495`; `economy/routes.js:191`). Tagged products are stored unvalidated (`social-layer.js:838`). Route it through a listing-based purchase and validate tags against real listings.
3. **Slugs are not unique**: retail (`retail.js:2339`) and marketplace shop (`marketplace.js:157`) accept any string and `storefront-public` returns the first match. Add a unique, case-insensitive check and a reserved list.
4. `retail.storefront-checkout` (`retail.js:2429`) writes an order marked `paid` with no payment, using the caller's own storefront. Do not reuse; disable until replaced.
5. `/shop/<slug>` and the storefront reads are not public (`middleware.ts:258`; reads are not `guestRead`).
6. Reminders: wrong send time (`services.js:528-536`) and nothing is sent (`services.js:922-924`).
7. Booking and shop data sits in in-memory STATE. Booking data must be SQL.
8. `fees.js:8` and `LENS_PLATFORM_FEE_RATE` do not yet match the locked 2% (Claude, with the coin fee work).

## 13. Phases, sizes, and owners

Sizes are rough builder effort: S = a few days, M = 1–2 weeks, L = 2–4 weeks.

| Phase | Scope | Size | Owner |
|---|---|---|---|
| 0. Fix first | Bugs 1–7 above; unique slugs; public path allowlist | S | Builders. Claude reviews bug 2 (it moves coin) |
| 1. Booking MVP (barber) | Tables, business and menu setup, weekly hours, `/shop` and `/book` SSR pages, guest booking, slot-grid guard, manage link (cancel, reschedule), no-show and complete, reminders (in-app plus email), directory | L | Builders for everything except money. **Claude** for the deposit service (coin hold, apply, carry, refund, forfeit), the new fee type, and idempotency tests. Builders build against a `deposits` interface with the transitions in section 6 |
| 2. Storefront polish | Portfolio, reviews (verified bookings only), Shop tab on profiles, products on the storefront with the 2% path, Walk-in list and waitlist, seller dashboard | M | Builders. **Claude** for product checkout |
| 3. Money on | Stripe Connect card rail for deposits and balance links, 2% application fee, refund on seller cancel with the fee kept, webhooks, test-mode run | L | **Claude only.** Gated by Dutch's decision to turn money on |
| 4. Teams | Business members with logins and roles (owner, manager, staff), per-staff calendars, permissions on every seller route | M | Builders. Claude reviews permission checks on money actions |
| 5. Builder and domains | Block editor on the app-maker canvas with real publishing, themes, `name.concord-os.org`, then custom domains | L | Builders; Dutch for DNS and Cloudflare |
| 6. Safety | Verified badge, report and takedown, suspend (auto-refund open deposits), no-show disputes, impersonation review | M | Builders. Claude for refund-on-suspend |

**Contract between builders and Claude:** builders own state, routes, pages, and tests; they call `deposits.hold / carry / apply / refund / forfeit` and must not move coin or touch Stripe directly. Claude implements those functions and their ledger and Stripe effects, and does not change the state names or table columns without telling the builders. Claude cannot read the Mac bridge, so anything for Claude goes through a GitHub PR or comment.

## 14. Open questions for Dutch

1. **Guests with no coin while money is off.** A guest cannot buy coin until money is on, so a booking by a brand-new guest cannot meet the deposit rule. Options: launch with people who already hold coin, let sellers gift coin, or turn money on first.
2. **Seller-entered bookings** (phone or walk-up): require a deposit link, or let the seller waive the deposit for that one booking? Default in this spec: require the deposit.
3. **No-show disputes.** Not in the locked rules. Proposal: the buyer can dispute within 7 days and an admin reviews, to stop sellers from marking false no-shows.
4. **Default deposit.** Proposal: sellers set it per service, between 10% and 100% of the price, with a 5-coin minimum.
5. **Walk-in list takes no deposit** in this spec (not an appointment). Confirm.
6. **Seller cancel wording.** This spec treats "the seller covers Concord's 2%, and Stripe keeps its fee" as the seller losing the deposit and the fees on it, with no extra charge. Confirm that matches the intent.
7. **`/shop/<slug>` takeover.** This spec replaces the retail lens's public page at that path and migrates retail slugs into the unique namespace. Confirm.
8. **Terms of service.** Non-refundable deposits need clear terms and may be restricted in some places. Needs a review before launch.

## 15. Risks

- **Payments compliance:** Stripe stays off. No copy may claim a card was charged. Concord is a facilitator and does not hold the seller's funds beyond the deposit escrow.
- **Abuse of guest writes:** rate limits, caps on open holds, hashed tokens, and the slot grid. Expect hold-flooding and plan to tighten limits.
- **False no-shows and false cancels:** the dispute path and event log exist for this.
- **Time zones and daylight saving:** test across DST in both directions.
- **Naming:** no other platform's names in UI or marketing copy.
- **State size:** moving to real tables is required before a public directory; do not copy the in-memory patterns.
