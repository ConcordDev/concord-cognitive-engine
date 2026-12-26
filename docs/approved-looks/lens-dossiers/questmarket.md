# Lens Dossier — Questmarket

_Walked live 2026-11-29 as builder05 (member) on the live build (frontend 9ff75eadd2, backend 8d54173acb). CB-1451 tickets on this lens: FIX-questmarket-003, FIX-questmarket-007, FIX-questmarket-009 — all VERIFIED WORKING; this dossier closes the lens for CB-1451._

## 1. Purpose

A quest board where members post tasks ("quests") for Quest Credits (QC), and other members accept, complete, and get them verified through an escrow lifecycle (accept → submit → verify). QC is local to Questmarket — the lens states plainly it is "not Concord Coin". Around the board sit reputation, achievements, guilds, and a planner.

## 2. Layout map

- **Lens header**: title "Questmarket" with a "Live" indicator; "Export" button (top right); "Lens tools" icon button.
- **Tabs** (main navigation, all buttons): Quest Board · My Claims · Verify · Bounties · Achievements · Leaderboard · Economy · Guilds · Planner.
- **Stats strip** (top of the Quest Board view): Available Quest Credits (balance, QC) · In Escrow · Total · Open · To Verify · Escrowed · Paid Out · Guilds — each a labelled count.
- **Recent Escrow Ledger**: a list under the stats strip showing recent escrow movements (escrow lock / escrow refund), each with a QC amount and a time.
- **Filter bar**: free-text search input · difficulty select (All difficulty / Easy / Medium / Hard / Legendary) · status select (All status / Open / In Progress / Resolved / Cancelled) · tag select (populated from live quest tags) · reward range input · sort select (Recent / Reward / Difficulty) · "Mine" toggle button · **"Post Quest" button** (opens the quest-posting flow).
- **Quest list**: cards, one per quest, each showing title, description, difficulty, status, claim count (e.g. 0/1 claimed), reward (QC), author, date, and — on open quests — an **"Accept" button**.
- **"Post a quest" button**: a second, larger create control rendered beside the quest list below the filter bar.
- Standard shell furniture: marketplace workspace nav (Marketplace · Auction House · Retail · Black Market · Sponsorship · Marketing · Real Estate · Housing · Questmarket), sidebar, search, notifications, theme switch, user menu, cookie notice.

## 3. Data

- **Currency**: Quest Credits (QC), lens-local, explicitly not Concord Coin. Walk-time stats: balance 1,000 QC (the fresh member's starting balance), Total 33 quests, Open 9, To Verify 1, Escrowed 81 QC, Paid Out 110 QC, Guilds 3.
- **Quest records** (as rendered): title, description, difficulty (easy/medium/hard/legendary), status (open / in progress / resolved / cancelled), claimed count vs cap, reward in QC, author username, creation date, tags.
- **Escrow ledger entries**: kind (escrow lock / escrow refund), QC amount, timestamp.
- **Session/API**: the lens loads under a member session (`/api/auth/me` returned 200 for the walking account). The page rendered with zero console or page errors. Specific quest/escrow API routes were not probed in this walk — the data above is what the lens itself displays.

## 4. Core actions

- **Browse and filter the quest board** — WORKING (walked 2026-11-29: list renders, filters and sort present and populated from live data, cards legible).
- **Read the escrow ledger and lens stats** — WORKING (walked: ledger entries and all stat counts render with real values).
- **Post a quest** — CONTROL PRESENT, FLOW NOT EXERCISED in this walk (two create controls on the main view: "Post Quest" in the filter bar and "Post a quest" beside the list; posting was not executed under the money-OFF walk discipline).
- **Accept a quest** — CONTROL PRESENT, FLOW NOT EXERCISED (an "Accept" button renders on every open card — 11 on the walked view; accepting commits the member into the escrow lifecycle and was not executed in this walk).
- **Track claims / verify submissions** — SURFACES PRESENT (My Claims and Verify tabs render in the tab bar; not exercised in this walk).

## 5. Check specs

- CS-questmarket-fix-questmarket-003 — route /lenses/questmarket; the lens loads clean as a member and renders tabs, stats, ledger, filters, and legible quest cards (filed with FIX-questmarket-003, VERIFIED).
- CS-questmarket-fix-questmarket-007 — route /lenses/questmarket; controls "Post Quest" / "Post a quest" present on the main view; no "Feed" control exists on the lens (filed with FIX-questmarket-007, VERIFIED).
- CS-questmarket-fix-questmarket-009 — route /lenses/questmarket; the "Post a quest" button and the Recent Escrow Ledger block have disjoint bounding boxes and both render fully legibly (filed with FIX-questmarket-009, VERIFIED).

## 6. Known gaps

- No open CB-1451 tickets remain on this lens.
- The posting and accept flows were observed at the control level only; their end-to-end exercise (post → accept → submit → verify with QC moving through escrow) has not been walked by a builder under the money-OFF discipline and remains unverified end-to-end.
- The live board carries many leftover QA/harness quests from earlier test passes (harness-value titles and tags); they are data litter, not defects, and they populate the tag filter with raw test values.

## 7. Redesign notes

_No visual decisions here — look and feel is Ramaj's call._

- Two create controls with near-identical labels ("Post Quest" in the filter bar, "Post a quest" beside the list) do the same job from two places; a first-time user has no way to know they are the same action.
- The tag filter exposes raw internal test tags, which reads as noise next to the otherwise plain-language filters.
- The stats strip mixes balances (QC available, escrowed, paid out) with counts (quests open, guilds) in one undifferentiated row; the escrow ledger sits directly under it, so the money story of the lens is present but takes work to read.
