# Council dossier

**Tier: Not ready.** Secret ballots aren't secret, other members' private items show in a shared audit that authors can rewrite, results and outcomes can be typed by hand, and one council serves every account instead of real groups.
**To reach Developing:** ship build steps 1–6 in section 7 (secret ballots, an append-only audit with private rows filtered, server-set outcomes and tallies, sign-in and owner checks on the session routes, groups with membership checks), then re-walk with two accounts.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Council does not exist yet as one app: it is the merge of `council` (home), `vote`, `alliance` and `federation` (merge map batch 3, 4→1). The walk used /lenses/council end to end, plus /lenses/vote, /lenses/alliance and /lenses/federation, each checked against Dutch's three merge tests. Plan tested against: `docs/lens-specs/council-product-sheet.md` on PR 3288 (and `cognition-product-sheet.md` for the AI council that moves to Mind of Concord). Site chrome (music bar, footer, install banner covering buttons) is fixed in unmerged PR 3286; it is noted where it blocked a step but not counted.

People walked:
1. **Rosa, community member** (tenants' group): join, raise a proposal, discuss it, vote, see the result.
2. **Kwame, moderator / chair**: run a council session: schedule a meeting, check quorum, take minutes, close a vote, archive the decision.
3. **Jo, newcomer**: open Council cold and try to understand how decisions get made here, without joining.
4. Light passes as an **election officer** (Vote lens: set up a poll, check receipts) and a **group admin** (Alliance lens: make a group, invite, set roles).

All test entries are made up and labelled TEST (list in section 9). Nothing was published, shared, sent or bought; no vote, poll, meeting or proposal was left visible to others.

## 1. Identity

Council is where a real group (a board, co-op, club, tenants' association, union local, team) makes decisions together: raise a proposal, talk it through, meet with a quorum, vote by the method its bylaws use, and keep minutes and a record nobody can rewrite. It is not Concord's own AI council (that moves to Mind of Concord) and not game politics (that moves to Concordia).

Recommended identity (plan pitch A, **The Meeting Hall**): a small town hall on a weeknight. Honey pine floor, steel grey folding chairs, ballot-paper white, minutes-book ink black, and a dark red-leaning plum curtain as the only action colour. Signature: when the server accepts a ballot, a blank slip drops into a wooden ballot box and the turnout ticks up; at close the lid opens and slips settle into stacks labelled with the server's counts. Nothing moves until the server confirms, and a secret poll never shows names. Owner still picks between A Meeting Hall, B Polling Station, C The Circle (plan build step 1).

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **One app, one door, three kinds of governance split.** /lenses/council is for real groups only. The AI council (BrainCouncil, CouncilVoices, CouncilTheaterPanel, GovernanceVotingPanel, council.vote/tally/reviewGlobal/weeklyDebateTick, propose-promotion) moves to Mind of Concord. Game governance and Faction Intel move to Concordia. Old routes redirect: /lenses/vote → `?room=ballots`, /lenses/alliance → `?room=members`, /lenses/federation → a platform page.
2. **Groups first.** First open says "Start a group, or open an invite." A group has a name, a kind, and owner/admin/member/guest roles, invites, join, leave, transfer (from Alliance). Every council read and write is scoped to a `groupId` and checked against membership on the server. Today's single `_shared` council migrates into one admin-owned group.
3. **Proposals.** Draft (author only), discussion with comments under each member's own name, amendments, impact note.
4. **One ballot engine.** Five methods (plurality, ranked choice with IRV rounds, approval, score, quadratic), quorum and threshold, opens/deadline, one ballot per member (re-cast replaces, closed means closed), secret ballots on by default for elections, results shown "while open" or "only when closed", delegation inside the group, and a SHA-256 receipt shown once to the voter. The server sets the outcome (passed, rejected, failed quorum, tie); nobody types it.
5. **Meetings.** Agenda with timed items and a board packet, RSVP by your own account only, chair check-in, a quorum gate that stops a motion's poll from opening, minutes drafted from the meeting and approved at the next one, action items with owners and due dates that carry forward.
6. **The record.** Decision archive written by the server from closed polls; search; an append-only audit (who did what, when) that nobody can edit or delete and that never shows a secret ballot's choice or a private item's title.
7. **Learn.** A "Compare voting methods" calculator (from vote's tallyVotes / fairnessCheck / consensusMeasure), labelled "calculator, not a vote". Method explainers.
8. **Rooms:** Hall (home), Ballot box, Meetings, Minutes book, Members.
9. **Out of the app:** group chat and DMs go to Messages; Alliance's 3 diplomacy calculators go to Analytics; Fediverse identity goes to Social settings; Federation's admin pages become a platform page.

## 3. Walk findings

### Top 3 blockers

1. **Ballots aren't secret.** Council's Audit tab lists other members' votes with their names and choices ("Tester Voted … support"), and one entry shows a raw user UUID as the actor. The server writes the choice and voter name into the audit (`server/domains/council.js`, proposal-vote) and `cPublicProposal` (line 313) returns a votes/voters map keyed by user id to every viewer. In the Vote lens, a poll's Audit Trail prints each 8-hex receipt next to the voter's raw user id, which ties voter to receipt; the receipt is a 32-bit djb2 hash that leaves out the choice. Vote's New Poll form has no secret-ballot option at all.
   - Acceptance: with a secret poll, no response to anyone (owner and admins included) pairs a voter with a choice; the audit says "a ballot was cast"; receipts are SHA-256 over the stored ballot, shown once to the voter only; a test signs in as a second member and checks every council and vote response for the first member's choice.
2. **Private items leak through a shared audit that authors can rewrite, and the session routes have no sign-in.** As Conclaude I could read other members' private draft titles, debate titles ("PR3 debate: should the council publish its minutes?", "PR4 Council Debate Probe"), budget lines ("PR3 expense ($250)", "PR3 revenue ($1,000)") and a committee name in the Audit tab. My own audit entry had Edit and Delete buttons (`audit-update` / `audit-delete`), and `cActorName` (line 225) takes the name from the request before the account. `/api/council/sessions` and `/sessions/:id` (`server/server.js` ~76811/76820), `/api/council/debate` (~71418/71445), `/api/council/proposals` (~58703) and `/api/council/deliberate` (~76799) have no sign-in or owner check. The sessions store was empty when I looked (`{"ok":true,"sessions":[],"total":0}`), so the cross-member session leak Mind of Concord's plan found is confirmed in code, not with live data. I couldn't test signed out because the test browser is shared.
   - Acceptance: audit rows are written only by server events, never edited or deleted (a client call to append, update or delete is refused); a private row's title never appears in anyone else's audit; the four routes need sign-in and return only the caller's own sessions/debates (or their group's), with a two-account test for each.
3. **Results and outcomes can be typed by hand.** The Workbench "Vote" took members "TestA, TestB" and positions "TestA for, TestB for, Nobody for, Ghost for" and showed "Vote PASSED ✓4 ✗0 · 67% supermajority": two made-up non-members counted (`CouncilActionPanel.tsx:115`). On my own TEST draft the author's view offered Reject and Open Discussion, so an author can set the outcome (`proposal-update` sets any status). Votes are accepted at any status or after the deadline. The method picker offers five methods, but the tally is for/against only and the chosen method is never used. Vote showed "Quorum 2/0 · met" (default quorum 0). Decision Archive and the Ranked-Choice Tabulator take typed counts unconnected to any proposal. And every account shares one council (`_shared`), so a tenants' group and a book club would vote in the same room.
   - Acceptance: only the server sets a proposal's outcome, from a closed poll's count, using the poll's method; ballots after the deadline or on a non-open poll are refused in words; quorum can't be 0 and comes from the group's bylaws or member count; the archive is written from the closed poll and refuses typed counts; IRV matches a hand-worked five-ballot example round by round.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Audit tab, Vote audit trail | Voter names, ids and choices visible (blocker 1) | Secret poll: no voter↔choice pairing in any response; two-account test |
| 2 | Audit tab | Other members' private draft, debate, budget, committee titles visible (blocker 2) | Private titles never in another account's audit |
| 3 | Audit tab | Own entries have Edit and Delete; actor name taken from request | Append-only; actor from session; client append/update/delete refused |
| 4 | Server routes | /api/council/sessions, /:id, /debate, /proposals, /deliberate: no sign-in, no owner filter | 401 signed out; owner/group filter; tests |
| 5 | Workbench | Typed Vote counts non-members; PASSED 4–0 from 2 members (blocker 3) | Remove typed tally, or move to "Compare methods" calculator labelled "not a vote" |
| 6 | Proposal detail | Author sees Reject / status control on own proposal | Outcome set only by server from a closed poll |
| 7 | Proposal form | Method dropdown (Simple Majority, Supermajority, Ranked Choice, Approval, Consent) ignored; tally is for/against | The poll uses the chosen method; method explainer shown |
| 8 | proposal-vote | No status or deadline check | Ballot on closed/expired poll refused in words |
| 9 | Whole lens | One shared council for every account | Groups with groupId; membership checked server side |
| 10 | Audit tab | Compliance Checklist all green with no data (checks like `conflicts.length>=0`) | Real checks or remove the panel |
| 11 | Audit tab | Same "Advanced to discussion" entry ~9 times | One entry per event |
| 12 | Proposal detail | "Process Audit" 33% then 67% with no explanation | Explain each step or remove the meter |
| 13 | Guest view | Guest banner works ("opening this page never joins you", FIX-council-008 verified). Guest can open New Proposal and Create is enabled; server refuses "Join the council to author a proposal"; toast hidden under music bar | Guest sees "Join to propose" instead of the form |
| 14 | Proposal form | After joining, the old "Join the council" error stayed in the form | Clear errors on membership change |
| 15 | Join / leave / remove draft | Join, Leave and Remove happen instantly, no confirm, no undo | Confirm on leave and delete, or undo toast |
| 16 | Header | Top strip is "Chat workspace navigation" (Chat, Threads, Forum…); Vote's strip is "Council workspace navigation" (Council, Government, Alliance, Federation, Civic Bonds) | One nav: the five rooms |
| 17 | Header | "Data tier: Live. Real, polled live from an external source." Council isn't an external source | Remove or say "Saved to Concord" |
| 18 | Header, proposal detail | Status pill flips CONNECTING/Offline while top bar says Online; a second CONNECTING pill and a .dtu button inside the detail | Status reflects real save state, or remove |
| 19 | Header | Two stat rows of 4 cards each, duplicated; Quorum "Needed" in yellow with 0 proposals | One row; quorum only shown with an open vote |
| 20 | Header | Two New Proposal buttons; the floating one half under the music bar (chrome, PR 3286) | One primary action per room |
| 21 | Voting tab | "Governance Vote #latest" with Creation/Bridge/Refusal buttons and "Council Live Theater — in recess": the AI council, unexplained | Move to Mind of Concord (plan split) |
| 22 | Meetings tab | Another account's meeting visible to me; I see its status dropdown, Delete meeting, and Complete/Delete on someone else's action item | Meetings scoped to the group; only chair/owner edits; owner of an action item completes it |
| 23 | Meetings tab | "Quorum not met — 0/0 present. Tally blocked." 3 open, 2 overdue action items; meeting card first didn't paint, then appeared | Quorum from member count; card renders on first paint |
| 24 | Schedule Meeting form | Quorum Threshold typed (3), not tied to members; no visibility option; RSVP action has no gate (anyone can RSVP for anyone) | Threshold from bylaws/members; RSVP only for yourself |
| 25 | Debates tab | Personas (Ethicist, Engineer, Historian, Economist) with empty descriptions; debates are private rows but their titles leak via audit | Move personas to Mind of Concord; debates scoped to the group |
| 26 | Budget tab | Empty for me ($0) while audit shows another member's budget lines; scenarios Current/Proposed/Alternative unexplained | Group budget or drop from Council v1 |
| 27 | Stakeholders tab | Empty with 10 members; New Committee, Add Stakeholder; no member list; weights and delegation are client-only rows | Members room lists real members; delegation on the server |
| 28 | Archive tab | Decision Archive takes typed counts; Ranked-Choice Tabulator is a separate typed IRV calculator | Archive from closed polls; tabulator moves to "Compare methods" |
| 29 | Workbench | "DAO · IBIS" jargon; raw path "/api/council/voices · live archetype evaluator"; buttons Mint "Private session DTU", DM, Publish "Public minutes DTU + federation", Amend "Agent" | Plain words; Publish/DM only with preview and ask; AI voices to Mind of Concord |
| 30 | Export Decisions | Downloads a file now (FIX-council-011 produces something); contents not inspected | Export round-trips; covers proposals, polls, minutes |
| 31 | Guide button | Can't be reached under the music bar (chrome, PR 3286) | Re-check after PR 3286 |
| 32 | Vote lens | 16 closed polls by other users, public to everyone; no group | Polls belong to a group |
| 33 | Vote lens | Detail panel not sticky; with a long list it sits far up the page | Detail pinned beside the list |
| 34 | Vote lens | Stats show "…" while loading; results bar chart empty at first, then drew | Skeletons sized to content; chart draws with data |
| 35 | Vote New Poll | Quorum default 0; no secret option; no group; "Custom vote weighting" with no explanation | Quorum default from members; secret on by default for elections |
| 36 | Alliance lens | Types Research, Security, Development, Governance (not real group kinds) | Board, co-op, club, tenants, union local, team |
| 37 | Alliance lens | Joint Proposals: a third proposal system | One proposal system in Council |
| 38 | Alliance Analytics | Compatibility/Network/Risk calculators with typed comma-separated fields; ~1.5 s tab switch | Move to Analytics (plan) |
| 39 | Alliance Faction Intel | Raw path "/api/faction-war/active … returned 93 entries without faction data" | Move to Concordia; no raw paths |
| 40 | Federation lens | Titled "Network"; status Disabled; "POST /api/federation/register is admin-only"; 10 tabs, row clipped at 1440 ("Fedive…") and at 500 | Platform page for admins; Fediverse identity to Social settings |
| 41 | Federation Sync | Says no manual trigger (FIX-federation-001 partly fixed), but the empty state says "trigger a sync to populate" | Empty state matches what the page can do |
| 42 | Phone width 500 | Header actions (Start Debate, Call Vote, Export) pushed off screen right; CONNECTING pill cut; horizontal scrollbar (FIX-council-005/012 still open) | No horizontal scroll at 390; actions in an overflow menu |
| 43 | Phone width 500 | 8 stat cards fill the first screen | First screen shows the Hall's open items |
| 44 | Phone width 500 | Bottom tab bar (Props/Vote/Meet/Debate/Budget/Archive…) covered by the floating New proposal and help buttons | Five rooms in the bottom bar; floating buttons never cover it |

### Merge tests (folded lenses)

| Lens | Same intent | Shared workflow | Preserved depth: what it brings, where it lives | Verdict |
|---|---|---|---|---|
| **Vote** ("Governance") | Pass: deciding as a group | Pass: a poll is the decision step of a proposal | 5 methods (plurality, IRV, approval, score, quadratic), options, duration/deadline, quorum, pass threshold, eligibility list, weighting, delegation, receipts, results view → **Ballot box** room. tallyVotes / fairnessCheck / consensusMeasure → "Compare voting methods" calculator in Ballot box. Drop the public VoteFeed. | Fold in. Fix secrecy, receipts and quorum 0 first. |
| **Alliance** | Pass for groups and roles; fail for diplomacy and Faction Intel | Pass for membership; DMs/channels are Messages' job | Groups with owner/admin/member/guest, invite by @handle with role, pending invites, join/leave/transfer, delete with a clear confirm ("Deletes its 1 channel, all messages and 0 proposals") → **Members** room and the group backbone. Channels and DMs → Messages. Compatibility/Network/Risk calculators → Analytics. Faction Intel → Concordia. Joint Proposals → merged into Council proposals. | Fold in the group backbone; send the rest out. |
| **Federation** ("Network") | Fail: node peering, defederation, relays and actor keys are platform admin, not a group deciding | Fail | Network/Peers/Defederation/Moderation/Sync/Relays/Metrics/Actor keys → admin platform page. Fediverse identity panel → Social settings. | Does not fold. Move out. |

## 4. Visual direction

**One line:** The Meeting Hall: honey pine and ballot-paper white with one dark plum action colour, wood-type headings, and a ballot box where a blank slip drops only when the server accepts the vote.

- **Layout.** Left rail (desktop) or bottom bar (phone) with five rooms: Hall, Ballot box, Meetings, Minutes book, Members. Group switcher at the top of the rail. Hall: one column of "Needs you" cards (open polls you haven't voted in, meetings this week, drafts waiting) at max 760 px, with the ballot box card on the right at ≥1280 px. Ballot box: list left (360 px), poll detail right and sticky. Meetings: agenda as a numbered list with timed items; minutes editor beside it at ≥1280. One stat line, never two rows of cards.
- **Type.** Alfa Slab One for room titles and hall notices, 32/38 (phone 26/32), used sparingly. Atkinson Hyperlegible for all controls and body, 16/24 (never below 16 on phone). Spline Sans Mono 14 for counts, deadlines and receipt codes.
- **Colour.** Floor honey pine `#E8C98E` as a light surface tint, paper `#FAF7F0` background, ink `#1E1B18` text, secondary `#5E5852`, folding-chair steel `#8A9096` for borders and idle chairs, curtain plum `#6B1E3F` for the one primary action (white text on it, AA). Dark mode: ink `#16130F` background, surface `#221E19`, paper `#EFEAE0` text, plum lifted to `#9A3A62`. No inline hex in components: tokens only (today's NorthStarFrame/RealtimeDataPanel use inline hex).
- **Motion.** Ballot slip drop 350 ms ease-out after the server accepts; turnout number ticks once. At close, lid opens 300 ms and stacks settle 400 ms, each labelled with the server's count. Reduced motion: no drop, just the number change. Nothing animates before the server confirms; a secret poll's stacks never show names.
- **Phone width (390 px).** Bottom bar with the five rooms; header actions in a "⋯" menu; no horizontal scroll; Hall first screen shows "Needs you" cards, not stat cards. Voting is one screen per poll with large options (min 48 px rows) and a fixed "Cast ballot" button above the bottom bar. No floating buttons over the bar.
- **Empty states.** Hall with no group: "Start a group, or open an invite." Group with no proposals: three buttons, Invite members / New proposal / Plan a meeting. Nothing filled with fake members or votes.
- **Visual-help repos.** I didn't open them for this pass; going by what each is for: **struqapp/struq-design** and **MengTo/Skills** fit Council best (tokens, type scale, forms, tables, empty states, the five-room layout). **sickn33/agentic-awesome-skills** may help with the build workflow. **Moh4696/open-3d-skills** and **cloudai-x/threejs-skills** aren't needed: the ballot box should be a light 2D SVG/CSS animation so it runs on old phones.

## 5. Code map

Repo: ConcordDev/concord-cognitive-engine (main; plan on PR 3288, walk docs and chrome fix on PR 3286).

**Routes (frontend, `concord-frontend/app/`)**
- `lenses/council/page.tsx` → `components/council/CouncilChamber.tsx` (3,464 lines): tabs 228–236; mobile tabs 3449–3457 (Props, Vote, Meet, Debate, Budget, Archive, Audit, People, Tools); hotkeys 739–748; explicit join/leave ~391–425 (auto-join retired).
- `lenses/vote/page.tsx` (164), `lenses/alliance/page.tsx` (156), `lenses/federation/page.tsx` (177).
- `council/page.tsx` (a second council route), `lib/lenses/lens-merge-map.ts` (merge entries).

**Components**
- `components/council/`: `CouncilChamber.tsx`, `CouncilActionPanel.tsx` (353; typed tally at 115), `BrainCouncil.tsx` (261), `CouncilVoices`, `CouncilTheaterPanel`, `DecisionArchive`, `MeetingsWorkspace`.
- `components/emergent/GovernanceVotingPanel.tsx` (AI governance; moves to Mind of Concord).
- `world/concordia-hud/panels/CouncilPanel.tsx` (game; stays in Concordia).
- `lib/council/council-audit.ts`.

**Server**
- `server/domains/council.js` (1,294): `cUid` 205; `cList` ignores userId 218; `cActorName` takes params first 225; `cProposalQuorum` = live majority of all members 296; `cPublicProposal` returns votes/voters map to all viewers 313; `cAppendAudit` 332; `cManageGate` 353. Actions: `proposal-create` (sign-in + membership, draft), `proposal-update` (author sets any status), `proposal-vote` (no status/deadline check; audit logs choice with voter name). Ungated: `deliberate`, `voteCount`, `generateMinutes`, `meeting-list/create`, `attendee-rsvp` (no gate), `quorum-check`, `action-list`, `ranked-choice-tabulate`, `decision-archive` (typed counts), `decision-search`, `audit-list`, `member-list` (all members). `audit-update`/`audit-delete` let authors edit or delete their own entries. One council under `_shared`. Actions registered with `registerLensAction`, wrapped by `guardAnonWrites`.
- `server/server.js`: `/api/council/vote` 58658 (requireAuth; persona voter id at ~48079); `/api/council/proposals` 58703 (no auth); `/api/council/debate` 71418/71445 (no auth, returns all); `/api/council/deliberate` 76799 (no auth); `/api/council/sessions` 76811 and `/:id` 76820 (no auth, no owner filter).
- Vote domain: `tallyPoll`, `tallyVotes`, `fairnessCheck`, `consensusMeasure`, `delegate-vote`, receipts (djb2 `receiptHash`, 32-bit, excludes the choice).
- Alliance domain: `alliance-create`, `invite-*`, `member-set-role`, `member-remove`, `alliance-leave`, `alliance-transfer`; `eligibleVoters` drift.

**Tests**
- Frontend: `CouncilExplicitMembership.test.tsx`, `council-004-escape.test.tsx`, `council-010-publish.test.tsx`, `client-lensrun-council-carry.test.ts`.
- Missing: secret-ballot response test, audit append-only test, two-account private-row test, session-route auth test, IRV round-by-round test, deadline/status refusal test.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

**Verified fixed in this walk (close):** FIX-council-001 (private draft visibility), -002 and -009 (slow typing), -003 (200-char title limit), -004 (Esc closes form), -008 (guest banner; opening never joins).
**Partly fixed:** FIX-council-011 (Export Decisions now downloads; contents not checked; closed by step 12). FIX-federation-001 (Sync has no manual trigger, but the empty state still says "trigger a sync"; closed by step 15).
**Still open:** FIX-council-005 and -012 (phone overflow; seen at 500 px; step 14), -006, -007/-013 and -010 (step 9 and step 13 cover the panels they name; re-check after), FIX-alliance-001 to 006 (step 7 and step 15), FIX-vote-001 to 003 (steps 1, 3, 8), FIX-federation-002 to 008 (step 15 moves Federation out; re-file there).
**Related elsewhere:** FIX-bridge-001 to 011 and the "Council rejected DTU" tickets in ml, srs, society and reasoning belong to the AI council and move with it to Mind of Concord.

New from this walk: issues 1–44 above. Suggested ticket ids FIX-council-014 (secret ballot) to FIX-council-057, in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Secret ballot, part 1: stop the leak.** `proposal-vote` audit writes "a ballot was cast" with no choice; `cPublicProposal` returns counts only (no voters map) to non-admins, and to nobody when the poll is secret; Vote's Audit Trail drops voter ids. Test: second account reads every council/vote response and never finds the first account's choice.
2. **Session routes need sign-in and an owner.** `/api/council/sessions`, `/:id`, `/debate`, `/proposals`, `/deliberate` require auth and filter to the caller (or group). Test: 401 signed out; account B can't read A's session by id.
3. **Append-only audit.** Retire `audit-update`, `audit-delete` and client `audit-append`; actor from the session, not params (`cActorName`); private rows (draft, debate, budget, committee) logged without their title to anyone but the owner; collapse repeat events. Test: client delete refused; B's audit never shows A's private titles.
4. **Server-set outcomes.** `proposal-update` can't set decided statuses; outcome written from the closed poll's count; ballots refused after deadline or when not open, in words. Test: author can't Reject own proposal; late ballot refused.
5. **Remove typed tallies.** Workbench Vote, Decision Archive typed counts and the Ranked-Choice Tabulator stop pretending to be votes: move them into a "Compare voting methods" calculator labelled "calculator, not a vote". Test: archive refuses typed counts; calculator has the label.
6. **Groups.** `groupId` on proposals, polls, meetings, actions, audit; membership checked on every read and write (`cList` uses userId); migrate `_shared` into one admin-owned group; Alliance's roles/invites become the group backbone; real group kinds. Test: non-member gets "not a member" on every group read; migration idempotent.
7. **Members room.** Members list from the group, roles, invite link, remove, transfer, leave with confirm; delegation stored on the server; RSVP only for yourself. Test: member can't RSVP for someone else; delegation survives reload.
8. **One ballot engine.** Poll on a proposal using the chosen method (5 methods), quorum from bylaws (never 0), threshold, `secret` flag (on by default for elections), `resultsAt` ("only when closed"), one ballot per member with re-cast, SHA-256 receipt shown once. Test: IRV matches a hand-worked five-ballot example; 10 members, 5 ballots, quorum 6 shows failed quorum; results hidden before close.
9. **Honest panels.** Remove the fake Compliance Checklist (or make real checks), the unexplained Process Audit meter, the "Data tier: Live" banner and the CONNECTING/Offline pill (or make them truthful). Test: no green check without data.
10. **Split the AI council out.** BrainCouncil, CouncilVoices, CouncilTheaterPanel, GovernanceVotingPanel, Debate personas and the AI Workbench actions move to Mind of Concord; Faction Intel to Concordia. Test: no AI-council component renders under /lenses/council.
11. **Meetings and minutes.** Meetings scoped to the group; chair/owner edit only; agenda with timed items and packet; quorum gate blocks opening a motion's poll; minutes drafted from the meeting list each motion with its server count; action items carry forward. Test: poll won't open below quorum; only the item's owner completes it.
12. **Exports round-trip.** Export proposals, polls (counts, never secret choices), minutes and decisions; import back. Test: export → import gives the same records.
13. **Rooms and nav.** Hall, Ballot box, Meetings, Minutes book, Members; one nav replacing the Chat/Council strips; one stat line; guest sees "Join to propose" not the form; confirms on leave/delete. Test: guest can't open the form; mobile layout test.
14. **Phone layout.** Bottom bar with five rooms, header actions in an overflow menu, no horizontal scroll, floating buttons never over the bar. Test: layout at 390, 1280, 1440, 1920.
15. **Redirects and moves.** /lenses/vote → `?room=ballots`, /lenses/alliance → `?room=members`, /lenses/federation → admin platform page; Fediverse identity → Social settings; Alliance calculators → Analytics; DMs/channels → Messages. Test: redirects; no 404s.
16. **First ten minutes.** "Start a group, or open an invite"; empty Hall with Invite members / New proposal / Plan a meeting; method explainers. Test: new account lands on the starter.
17. **Identity pass (The Meeting Hall).** Tokens from section 4, ballot box animation after server confirm only, reduced motion, AA contrast, no inline hex; chrome overlap re-check after PR 3286. Test: visual snapshots at 390/1280/1440/1920.
18. **Builder walk with two accounts** (plan step 7), then close tickets.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner (plan has organizer, member, board secretary, chair, election officer, group admin; owner approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: partial; Conclaude not fresh; one account only)
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (secret ballot, server outcome, groups, append-only audit missing)
- [ ] No feature graded only as "exists" (method picker exists but isn't used)
- [ ] What the app won't do is said in the app, with the reason

**First run**
- [ ] A new account opens on a starter or a guided empty state (opens on a shared council of strangers)
- [ ] Stock content ships for every shelf a new user can open (method explainers, minutes template missing)
- [ ] Every "new" action has a sensible name, type and place (two New Proposal buttons; three proposal systems)
- [ ] Every empty state says why it's empty and what to do next (Stakeholders empty with 10 members; Federation's says to trigger a sync it can't)

**In and out**
- [ ] Every import the jobs need works
- [ ] Every way out round-trips (export downloads; not checked)
- [ ] Saved work from the old version still loads (needs `_shared` migration, step 6)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests (late ballot, quorum 0, duplicate ballot missing)
- [ ] Two accounts can't see or change each other's work (fails: audit leak, meeting edit, RSVP for anyone)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (overflow at 500; Federation tabs clipped at 1440)
- [ ] Shortcuts work whatever has focus
- [ ] What the user just made stays on screen after create and undo (deletes have no undo)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (fake compliance, "Live" banner, typed tallies)

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

**Merged apps**
- [ ] Vote's jobs move into Ballot box (election officer role)
- [ ] Alliance's group jobs move into Members (group admin role); diplomacy and Faction Intel dropped from Council with a line saying where they went
- [ ] Federation dropped from Council with a line saying why (platform admin, not a group decision)

## 9. Test data left in the Conclaude account

- **Council audit (shared):** my entries remain: "Conclaude Created proposal prop_mxrlv8g6_39vjhq / Draft proposal" with the title "TEST private draft (Conclaude walk): hire a property manager?", my TEST comment on it, and join/leave entries. I left them on purpose: deleting audit entries is the bug being reported, and other members can see them through the same leak.
- **Removed:** the TEST draft proposal (Remove), my council membership (Leave; back to 9 voters), and the "TEST Conclaude walk group" alliance (deleted with its channel).
- **Not saved anywhere:** the Workbench typed vote (local only).
- **Browser only:** one Export Decisions download.
- No polls, meetings, debates, budget lines, committees or alliances remain. Nothing published, shared, sent or bought.

## 10. Redesign build — The Meeting Hall v2 (approved look 2026-12-22 09:03 ET)

Local held build over the shared council. Rooms once: Proposals ·
Polls · Minutes · Members · Bylaws. Honey pine frame, plum curtain
stage, ballot-paper panels, curtain plum sole action. Aggregates
only (quorum gauge, turnout/presence bars, member search +N more);
no seat-per-voter and no district bars — member records carry no
district field, stated in the room.

- `hall-board` is the privacy boundary: open polls carry ballot
  count/quorum/hasVoted only — tally null, voter map and own choice
  never leave the server; closed polls reveal stacks. Drafts stay
  author-only and audit rows targeting others' drafts are scrubbed.
- `hall-vote` enforces member + open status + deadline + one
  ballot; receipt carries counts only. `hall-close` (author/admin)
  computes outcome from quorum + method threshold, reveals stacks,
  writes the decision record and audit counts. `hall-discuss`
  lets members comment (proposal-update remains author-gated).
- Minutes over existing meetings/agenda/attendees/packet/actions/
  decisions/audit; attendance labelled organiser's record, not
  verified identity. Meeting → Calendar confirmed+deduped
  (`hall-calendar`). Hall export carries visible records and
  closed stacks only; ballot choices never exported; no import
  (shared records keep their authors).
- Bylaws room states the server-enforced standing rules plainly
  (explicit membership, draft privacy, secret ballot, quorum,
  append-only audit) and lists adopted amendments/policies with
  stacks — no invented articles.
- Legacy `proposal-vote`/`proposal-list` carry the same gates (open
  status, deadline, one ballot, tally null while open) so no API
  path bypasses the hall; ballot audit rows name no voter, and
  account ids are stripped from hall board/export projections.
  Ranked-choice/approval polls are refused in the hall with the
  reason named — never balloted on the support/oppose scale or
  closed as a simple-majority result.
- Unsurfaced named: brain-council/theatre/voices, ranked-choice
  tabulator, budget simulator, deliberation/conflict calculators,
  federation/alliance (old panels unmounted, records preserved).
- **Not ready:** push choice after Home/stack, maintainer
  merge/deploy, independent live second walk desktop +
  fresh-load 390px. Local proof in
  `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md` and
  `~/workspace/council-build/`.

## 11. Refinement pass — standing hardening (lens 21)

Concept board first (local, illustrative labelled); archive patch
applied 3-way onto current main, the one conflict resolved keeping
main's stronger audit scrub (legacy vote rows reduced to "a ballot
was cast"). Design record: `design/component-specs/council.md`,
`design/concept-boards/council.svg`, council tokens in
`design/design-tokens/`.

Hardening over the archive build:

- Outcome is server-set only: `proposal-update` refuses
  decided/rejected/implemented and wholesale discussion/amendments/
  coSponsors/budget replacement; strict, atomic, no coercion;
  voting method and status cannot move back after ballots.
  Closed statuses (decided/rejected/implemented) are terminal — no
  reopen or content edit, no second decision (AUDIT-21 cure);
  content/method/deadline lock once ballots are cast, and a
  balloted or closed proposal cannot be deleted.
- Signed-out board/export carry no meetings, members, actions or
  decisions; legacy meeting-list/action-list/decision-search are
  likewise empty signed-out and strip account ids signed-in;
  member-list hides account ids.
- Decision archive refuses typed counts/outcomes — written from a
  closed poll with the server tally, deduped per proposal.
- Audit is server-written: client `audit-append` refused alongside
  update/delete.
- Budget simulation is author-gated, strict numeric (finite
  amounts/totals at least 0, variance 0–1, no string coercion;
  refused simulations store nothing), and carries no approval
  rate while a poll is open (no running-tally leak).
- Meeting scheduling is member-only, strict dates, quorum at
  least 1, identical meetings dedupe; RSVP binds to the attendee's
  member account (a same-name account cannot impersonate; guests
  are organiser-recorded) or by the organiser; meeting-update
  strict and atomic.
- Proposal create strict (no coercion, unknown method/type and
  junk deadlines refused), identical drafts dedupe.
- Legacy junk reconciles in board projections (agenda/attendees/
  packet/discussion normalised in the clone), stored records
  byte-preserved.
- Generic export provider excludes the raw state leg; hall export
  requires sign-in; Calendar requires membership.
- UI: error-code humaniser (raw codes never shown), dirty-form
  guard, quorum threshold minimum 1, non-members get join copy
  instead of a refusing meeting form.

Inventory: 47 registered council actions (45 named + audit-update/
delete refusals). UI wires 19: hall-board, hall-vote, hall-close,
hall-discuss, hall-calendar, hall-export, proposal-create,
proposal-update, meeting-create, agenda-add, agenda-update,
attendee-add, attendee-rsvp, attendee-check-in, packet-add,
action-create, action-update, member-join, member-leave.
Unsurfaced 28, named: deliberate, voteCount, generateMinutes,
conflictResolution (calculators/AI voices — Mind of Concord /
compare-methods), meeting-list, meeting-update, meeting-delete,
agenda-remove, agenda-reorder, attendee-remove, quorum-check,
packet-remove, action-list, action-delete, action-carry-forward,
ranked-choice-tabulate (own tabulator), decision-archive,
decision-search, decision-delete (archive written by hall-close),
member-list, proposal-list, proposal-vote, proposal-delete,
audit-append, audit-list, audit-update, audit-delete,
budget-simulate. Old panels unmounted, records preserved.

Not ready until split PR, merge, deploy, independent live second
walk (desktop + fresh 390). Record only; no shared chrome changes.
