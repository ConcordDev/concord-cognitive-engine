# Government — The Town Clerk's Vault

- **Archetype:** Bound Register & Practice-Copy Record
- **Component:** `concord-frontend/components/government/TownClerkVault.tsx`
- **Purpose:** Prepare civic paperwork in a practice register —
  311 requests, permits, inspections, FOIA drafts, meetings,
  advocacy, documents — with stamps that derive from real record
  status, then review and send anything real yourself on the
  official site. Nothing here is filed with any agency.
- **Palette (identity colours, tokens `--cn-government-c1…c6`):** `#1E4630`, `#F3EDD8`, `#FCF8EC`, `#D8CFB4`, `#175C3A`, `#B08A3C`
  Vault-green spines with gilt labels, archival paper/limestone,
  brass index tabs; deep civic green is the sole action colour;
  red only for overdue/failed flags. No official seals, no scales,
  no money columns.
- **Rooms (once):** Oversight · Congress · 311/Permits ·
  Case Files · Open Data.
- **Layout:** open bound register spread as the Case Files hero —
  index of record books with reconciling counts and one search
  home on the left page, ruled case register with mono record
  numbers, stamp chips (Received / In review / Waiting on you /
  Closed), queue bar summing to the register total
  (closed-this-week a labelled subset), pagination Showing X–Y
  of Z, selected-entry detail, next-step rail; 390 px single
  column, rooms once, no horizontal scroll.
- **Signature:** the SANDBOX and "LOGGED — practice copy" stamps
  sit on the register itself; a record's stamp chip is computed
  server-side from its real status (applied+unpaid waits on you,
  past-due scheduled inspection is In review with an overdue
  flag), never chosen by the client.
- **States:** honest empty register; signed-out visitors see no
  practice records (legacy anonymous bucket unreachable);
  refusals inline in plain words; external feeds carry a named
  source or a plain unavailable state; dirty-form guard.
- **Honesty:** practice space, not an official government site —
  311 prepare-only, FOIA draft-only never sent, voter record is
  practice-only with name/address/date-of-birth never on the
  board or export, permits/inspections/fines are practice copies,
  offline fee recording charges no card, online payments not
  offered (record only, ledger read-only), typed document
  signature is a fingerprint record not a legal e-signature,
  notification subscriptions record preference only (no email/SMS
  sent), advocacy recording sends nothing. Strict inputs never
  coerce (coordinates, amounts, ISO calendar dates, enums);
  terminal records (closed request, issued/denied permit,
  completed inspection, published minutes) cannot change state.
  Export strips contact, date-of-birth and payment secrets via
  allowlist projection; import allowlists and validates every
  row, dedupes by natural key, refuses over-cap sections instead
  of silently truncating. Illustrative board material labelled,
  never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled
  rooms and forms, live-region outcomes, AA contrast, colour
  never the only signal (stamp text + flag text).
- **Board:** `../concept-boards/government.svg` (illustrative).
