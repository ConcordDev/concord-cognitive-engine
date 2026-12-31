# Handoff — Council · The Meeting Hall (lens 21/50)

Stack commit on design-record 101b40a77, base main b90837755
(ls-remote verified unmoved at commit). Record only; no push/PR/
merge/deploy/shared chrome. Not ready until split PR, merge,
deploy, independent live second walk (desktop + fresh 390).

- Concept board first (local, illustrative labelled); archive
  patch applied 3-way, one conflict resolved keeping main's
  stronger audit scrub. No security notice encountered.
- Rooms once: Proposals · Polls · Minutes · Members · Bylaws.
  Aggregates only; slip drops only after server acceptance;
  choice never shown; no running tally; stacks on close.
- Hardening: server-set outcomes only (typed decided/rejected/
  implemented refused), strict/atomic/no-coercion writes,
  signed-out board/export and legacy lists empty (account ids
  stripped signed-in), decision archive from closed polls only,
  closed statuses terminal + content lock after ballots + no
  delete of balloted/closed proposals (AUDIT-21 cure), audit
  server-written (client append refused), budget author-gated,
  strict numeric, no open-poll approval leak, member-only strict
  meeting scheduling with dedupe, RSVP bound to member account
  (guests organiser-recorded),
  identical draft dedupe, legacy junk clone-reconcile with stored
  records byte-preserved, generic export excludeStateLeg,
  UI humaniser + dirty guard + quorum minimum 1.
- Inventory: 47 actions, UI wires 19, unsurfaced 28 named in
  dossier §11. Design spec/board/tokens under `design/`.
- Contract updates named: decision-archive typed-count tests,
  meeting member-gate helpers, RSVP-for-others, member-list id
  hiding, audit-append refusal, quorum-threshold strictness,
  draft-privacy source slice, depth scheduledAt normalisation;
  AUDIT-21: legacy list authorId assertions, balloted-proposal
  delete assertion.
- Proof exact final (AUDIT-21 cure): server 220/220 (18 council/
  owner suites incl. depth), frontend 34/34 (5 suites), fresh
  walk 15/15 TEST council95913106 desktop 1440 + fresh-390 every
  room overflow 0, zero page errors, export content-checked.
  Fail-before: server hardening 10 red, frontend 3 red on archive
  state; AUDIT-21 pins 7 red on 5d72ae5fb. Full tsc CI-owed.
  Re-audit next; not self-graded.
- Penpot pilot blocked on account/key; design tokens travel in
  Git (`design/design-tokens/`), Figma backfill guide-not-gate.
