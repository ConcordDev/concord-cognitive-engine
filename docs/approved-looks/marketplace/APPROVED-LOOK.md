# Marketplace — Market Hall (A)
Status: DRAFT concept, pending Ramaj approval (picked 2026-12-22 18:22 ET)
Concept: concept-markethall.webp
Look only — purchases not open, no fee/checkout logic, price-0 free stays free.

## Identity
Bright indoor market hall / stall arcade: warm cream stone, terracotta
and sage striped stall awnings, dark wood counters, brass lamps,
hand-lettered cream shelf cards, terracotta sole action colour.
Distinct from Finance Envelope Desk (walnut desk, paper envelopes,
ink-green) and Market Auction House (auction room). Awnings/lamps are
framing only; controls dominate.

## Layout
- Content fills workspace except slim top bar + icon rail; no masthead.
- Rooms once: Shop · Listings · Orders · Analytics · Promotions ·
  Reviews · Messages.
- Centre hero: listings arcade grid as stall shelves — product
  thumbnail, title, category, status in words (Published / Draft /
  Low stock / Free), views/saves, shelf tag. No price numbers except
  Free tag; no buy/cart/checkout.
- Aggregate header 128 listings = 96 published + 24 drafts + 8 low
  stock, search-to-narrow, filter chips All/Published/Drafts/Free/
  Low stock, "+116 more — search to narrow".
- Signature: one draft listing mid-placement onto its shelf, caption
  "A listing goes on the shelf only when publishing is confirmed —
  a draft stays in the back room."
- Left: Your shop card, status in words, storefront preview;
  Orders aggregate 42 = 6 to ship + 31 delivered + 5 returned,
  search-to-narrow, status in words, no buyer faces/face wall.
- Right: Analytics views/impressions with date range + top listings;
  Promotions On/Off in words; Reviews average + rating bars;
  Messages unread grouped by order, no avatars.
- Honesty banner: "Purchases are not open yet — listings and orders
  are a record here. Free listings stay free." No fees, commission,
  payout, earnings or coin amounts anywhere.
- Next-step bar, sole terracotta "Publish listing", "2 drafts ready
  to review"; ecosystem Creator Studio · Messages · Files · Calendar.

## Render nits (do not reproduce)
- "Market Hall / Seller Studio" masthead, invented Tue 21 May date,
  YS avatar, "Last saved 2 min ago" / "All changes saved" — save
  state only from real server confirmation.
- Low stock counted as a third bucket beside published/drafts
  (96+24+8=128) — low stock is a subset of published in reality;
  one counting rule, state the basis. "+116 more" beside 6 shelf
  cards + 1 dragging draft does not reconcile to 128 shown.
- Draft "Arch print A3" shows 214 views / 19 saves — an unpublished
  draft has no public views; draft metrics labelled preview only.
- Reviews bars sum to 213 but weight to ~4.7, not the shown 4.8 —
  average computed from real reviews.
- Shop status "Open" beside "Purchases are not open yet" — wording
  must agree (storefront visible vs purchases closed).
- Terracotta promotion toggles, unread badges and status dots
  dilute the sole action colour; green Published/Free dots beside it.
- Dragging draft card overlaps two published cards and obscures
  their titles/views — placement state must not hide other listings.
- Invented shop/listings/orders/dates/counts throughout; all figures
  illustrative from server records, dates from user locale.
Market Hall approved Ramaj 2026-12-22 18:23 ET.
