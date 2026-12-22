# Nonprofit — The Giving Tree (A, picked Ramaj 2026-12-22 17:58 ET)

Status: concept shown, PENDING Ramaj approve/change. Look only — money off, no fee logic.
Concept: `concept-givingtree.webp` beside this log.
Features source: `docs/lens-specs/nonprofit.md` (no product sheet) — campaigns, donation logging, donor CRM/segmentation/retention, giving pages, recurring pledges, grants + ProPublica/IRS 990 lookup, volunteers/shifts/hours, tax receipts, thank-you automation, peer-to-peer.

## Layout (distinct from Security Night Watch Desk)
Bright daylight cream/leaf-green/bark-brown, apricot sole action; no dark desk/log/lamp.
Centre hero: giving tree, each branch a campaign (tag: name, raised/goal, %, deadline, status in words), leaves = confirmed donations in aggregate, one leaf mid-appear. Caption: "A leaf appears only when a donation is confirmed — nothing grows on a typed number." Honest banner: "Payments are not open yet — this is a record of giving, no money moves here." No donor wall/faces/leaderboard.
Rooms once (tab strip): Campaigns · Donors · Giving page · Grants · Volunteers · Receipts.
Left: campaigns aggregate 6 active, 5 rows + "+1 more — search to narrow", progress/deadline/status words; donors aggregate by segment First-time 486 + Recurring 312 + Lapsed 203 + Major 41 + Anonymous 242 = 1,284, "+1,240 more — search to narrow", retention analysis labelled based on recorded donors.
Right: giving-page designer — phone preview, headline, editable suggested amounts, Recurring/Anonymous/Peer-to-peer toggles, "Draft — not published yet", sole apricot "Publish giving page", "a draft changes nothing donors see", no card fields/checkout/payment logos; Grants with report due/status words + ProPublica/IRS Form 990 source label; Volunteers by role, hours + sign-ups summing to 48, search to narrow; Receipts & thank-yous queue status in words, receipts from recorded donations only.
Bottom: next-step bar, ecosystem Calendar · Messages donors · Files · Events peer-to-peer.

## Render nits — do not reproduce
- "The Giving Tree / Nonprofit management" masthead; rooms duplicated icon rail + tabs.
- "Look-only concept — money is OFF" is meta copy, not product UI (keep the honest payments-not-open banner instead).
- Invented A. Rivera/Admin, campaign/funder names, dates, dollar amounts, retention 68%.
- Duplicate % labels on campaign rows; painterly tree is large — controls must dominate in build, leaves aggregate never per-person, tree must scale/collapse at 390px.
- Green "Give (preview)" and dark-green next-step bar compete with sole apricot primary — one primary only; preview give button disabled/labelled preview.
- Receipts "3 to send" contradicts 2 Ready to send + 1 Sent.
- All counts/amounts illustrative, must reconcile from server records; suggested amounts are org-configured, never a checkout while money off.
Giving Tree approved Ramaj 2026-12-22 18:01 ET.
