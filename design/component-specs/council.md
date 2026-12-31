# Council — The Meeting Hall

- **Archetype:** Meeting Hall & Sealed-Ballot Record
- **Component:** `concord-frontend/components/council/MeetingHall.tsx`
- **Purpose:** A real group raises a proposal, talks it through, meets
  with a quorum, votes by its bylaws, and keeps minutes and a record
  nobody can rewrite. Aggregates only — presence and turnout as
  counts, never a seat per voter.
- **Palette (identity colours, tokens `--cn-council-c1…c6`):** `#33231A`, `#F7EFE3`, `#D8C3A5`, `#C4A87E`, `#6B4A2F`, `#FDFBF5`
  Honey pine and ballot-paper white; curtain plum is the sole action
  colour.
- **Rooms (once):** Proposals · Polls · Minutes · Members · Bylaws.
- **Layout:** stage with current proposal and quorum gauge; ballot box
  beside aggregates; list beside detail; 390 px single column, ballot
  options at least 48 px rows, cast action reachable, no horizontal
  scroll.
- **Signature:** a blank slip drops into the ballot box only after the
  server accepts the ballot; on close, slips settle into labelled
  stacks with the server's counts. Reduced motion: instant count.
- **States:** honest empty ("Start a group, or open an invite");
  guest sees join copy, never a refusing form; signed-out visitors
  see no council records; open poll shows turnout and quorum only;
  closed poll reveals stacks; refusals inline in plain words;
  dirty-form guard.
- **Honesty:** ballots are secret — no voter–choice pairing in any
  projection, audit row, or export; no running tally while open;
  outcome set by the server from tally and quorum, never typed;
  decision archive written from closed polls; audit append-only and
  server-written; private draft titles stay private; illustrative
  board material labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled rooms
  and ballot radiogroup, live-region outcomes, text equivalent for
  gauge and stacks, AA contrast in both modes, colour never the only
  signal.
- **Board:** `../concept-boards/council.svg` (illustrative).
