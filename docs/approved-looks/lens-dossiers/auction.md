# Lens Dossier — Auction

_Walked live 2026-11-29, guest view and builder05 (member) view, on the live build (frontend 9ff75eadd2, backend 8d54173acb). CB-1451 tickets on this lens: FIX-auction-007 — VERIFIED WORKING; FIX-auction-010 — open by design (see Known gaps); this dossier carries the lens with that gap named, not hidden._

## 1. Purpose

The Auction House: time-bound bidding on items, with 60-second snipe protection and a 5% platform fee (the lens's own heading). Members list items, bid against a deadline, and hold escrowed standing buy orders; a market tab carries price history and depth.

## 2. Layout map

- **Lens header**: title "Auction house" with the fee/snipe-protection strapline; on the right, a share icon button (the "Publish or share this content" control — icon-only in the member view, named in the accessibility tree), an **"Export"** button (Ctrl+E), and a **"Lens tools"** icon button.
- **Tabs**: Board ("Active auctions", with count) · Market ("Price history and depth", with count) · Buy orders ("Escrowed standing buy orders", with count).
- **Board view**: a "Refresh" icon button and a **"List item"** button (opens the listing flow); the active-auction list (empty at walk time — "No active auctions. Post one yourself."); a "From elsewhere" recents region (guests are told recents need sign-in); a **"Check the market"** button below the list.
- **Member header facts**: the signed-in view shows the member's balance (0 CC for the fresh walking account).
- Standard shell furniture: marketplace workspace nav (Marketplace · Auction House · Retail · Black Market · Sponsorship · Marketing · Real Estate · Housing · Questmarket), guest banner in the signed-out view ("You're looking around as a guest — everything here is read-only"), sidebar, search, notifications, theme switch, user menu, cookie notice.

## 3. Data

- **Auctions**: time-bound listings with a current bid state; the Board tab counts active auctions (1 shown in the tab count at guest-walk time; the member walk found no active auctions listed — the board was empty of live items to exercise).
- **Market data**: price history and depth (Market tab).
- **Buy orders**: standing buy orders with funds escrowed (Buy orders tab).
- **Money**: Concord Coin balances and escrow; the platform fee is 5% per the lens heading. Money is OFF platform-wide; no bidding, listing, or escrow action was executed in either walk.
- **Session/API**: member session confirmed (`/api/auth/me` 200); the lens rendered with zero console or page errors in the member view. Specific auction API routes were not probed — the data above is what the lens displays.

## 4. Core actions

- **Browse the auction board** — WORKING (walked in both views: tabs, counts, and the empty-board state render correctly).
- **Check the market (price history/depth)** — SURFACE PRESENT (Market tab and "Check the market" control render; not exercised against live auction data — the board held no live auctions at walk time).
- **List an item** — CONTROL PRESENT, FLOW NOT EXERCISED ("List item" renders in the board header; listing was not executed under the money-OFF walk discipline).
- **Place a bid / hold a buy order** — NOT EXERCISED (no live auctions to bid on at walk time; escrow actions sit behind the money-OFF discipline in any case).
- **Publish or share the lens content** — NEVER EXERCISED BY DESIGN (see Known gaps: this control is a WRITE_NEVER surface for walks).

## 5. Check specs

- CS-auction-fix-auction-007 — route /lenses/auction; no control labelled "Feed" exists on the lens in the guest or the member view; the walker's step 1 cannot bind (filed with FIX-auction-007, VERIFIED).
- CS-auction-fix-auction-010 — route /lenses/auction; the "Publish or share this content" control is present in the lens header; it is never executed under the WRITE_NEVER rule (filed with FIX-auction-010, IN_PROGRESS by design).

## 6. Known gaps

- **FIX-auction-010 is open by design.** Its recipe's first step targets the "Publish or share" control, which is safety-classed WRITE_NEVER: no automated replay and no builder walk may execute it, so the flow behind the control is unverifiable by walking. The control's presence is verified in both views; the ticket stays NEEDS_HUMAN for as long as that rule stands — that is the guard working, not a defect.
- The bidding lifecycle (list → bid → snipe-protection window → close → escrow release) has never been exercised end-to-end by a builder walk: the board held no live auctions at walk time and money is OFF. It remains unverified end-to-end.
- The Market tab's price history/depth had no live data to render against at walk time.

## 7. Redesign notes

_No visual decisions here — look and feel is Ramaj's call._

- The share control is an unlabelled icon in the member view: its name exists for assistive tech but a sighted user gets no text hint of what it does, unlike the labelled "Export" beside it.
- An empty board leaves "Check the market" as the only substantive action on the page; a new member gets no explanation of how an auction would appear or what listing one involves.
- The tab labels carry their descriptions ("Escrowed standing buy orders") only in some reads of the page; the concepts (escrow, snipe protection) are named without any in-lens explanation for a first-time user.
