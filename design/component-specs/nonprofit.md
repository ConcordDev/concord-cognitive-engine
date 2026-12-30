# Nonprofit — The Giving Tree

- **Archetype:** Giving Tree & Stewardship Record (new — a watch-log
  or catalogue layout would distort this work: each branch is a
  campaign, the canopy is aggregate recorded giving, and stewardship
  queues reconcile on stated bases)
- **Component:** `concord-frontend/components/nonprofit/GivingTree.tsx`
- **Purpose:** A stewardship record for a small nonprofit: campaigns,
  donors and gifts, giving pages, grants, volunteers and shifts, and
  receipts/thank-yous. It records giving received elsewhere; it takes
  no payments, sells no tickets, and publishes no donor wall.
- **Palette (identity colours, tokens `--cn-nonprofit-c1…c6`):** `#FBF6E9`, `#2F5D33`, `#6FA84F`, `#6B4A2F`, `#F2994A`, `#D8C9A3`
  Bright daylight cream, leaf-green canopy, bark-brown; apricot is
  the sole primary action colour; status and due state in words.
- **Rooms (once):** Campaigns · Donors · Giving page · Grants ·
  Volunteers · Receipts.
- **Layout:** Campaigns spread — campaign and donor aggregates left,
  giving tree centre with branch tags, giving-page designer, grants,
  volunteers and receipts rail right; 390 px single column, tree
  scales/collapses, rooms once, no horizontal scroll.
- **Signature:** a leaf appears only when a donation is confirmed —
  canopy density follows recorded campaign donations in aggregate,
  never one leaf per person and no donor named on the tree.
- **States:** honest sapling when empty (no invented people, counts,
  dates or retention rate); signed-out visitors see no per-user
  records; refusals inline in plain words and change nothing;
  deletes arm first; dirty-form guard; unavailable external sources
  named plainly with nothing invented in their place.
- **Honesty:** campaign, donor, giving-page and event totals are
  separate bases that may overlap and are never summed; primary
  donor segments are mutually exclusive and sum to the donor total,
  overlapping tags labelled; retention has no rate without a
  prior-year recorded basis; receipts and thank-yous reconcile on
  two axes; a message is sent only on delivery acceptance, otherwise
  not-sent with reason and acknowledgement stays pending; receipts
  make no tax-treatment claim; pledge installments record offline
  payments already received and processor methods refuse; the public
  giving page takes no payments and shows no donor identities;
  suggested amounts are the organiser's own, never invented defaults;
  volunteer hours are time given, never cash; export warns donor
  contact data travels with the file, import validates whole,
  reconciles added/skipped and refuses over-cap files whole.
  Illustrative board material labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled
  rooms and forms, live-region outcomes, AA contrast, colour never
  the only signal (status, due state and queue state in words).
- **Board:** `../concept-boards/nonprofit.svg` (illustrative).
