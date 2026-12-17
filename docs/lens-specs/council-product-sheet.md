# Council — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** run a real group's decisions: members propose, discuss and vote once each, meetings keep quorum and minutes, and every result is counted by the server and kept in a record nobody can quietly edit.

## 0. Intake

Lenses merged in: `council` (home), `vote`, `alliance`, `federation`.

`app/lenses/council/page.tsx` is a 4-line re-export of `components/council/CouncilChamber.tsx` (3,464 lines, nine tabs: Proposals, Voting, Meetings, Debates, Budget, Archive, Audit, Stakeholders, Workbench).

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| council | 41 in `domains/council.js`, plus 4 lens actions and 12 `register()` macros in `server.js` | Keep proposals, meetings, agenda, attendees, quorum check, packet, action items, decision archive, minutes. **Move** Concord's own council (see below) |
| vote | 16 | Keep as the **one ballot engine**: polls with five methods (plurality, ranked/IRV, approval, score, quadratic), quorum, pass threshold, lifecycle, delegation, receipts. Keep `tallyVotes`, `fairnessCheck`, `consensusMeasure` as a "Compare voting methods" calculator, labelled as one. **Drop** the Reddit feed (`VoteFeed`) |
| alliance | 34 | Keep the **group backbone**: groups with owner/admin/member/guest roles, invites, join, leave, transfer. Its quorum proposals fold into the ballot engine. **Move** DMs (`dm-*`) and channel chat to Messages; **move** the three diplomacy calculators to Analytics; **move** Faction Intel to Concordia |
| federation | 24 in the domain, plus 10 `register()` macros in `server.js` | **Move out** as a platform page for instance operators. It is server-to-server peering (peers, relays, ActivityPub, actor keys), not a group's governance. The user's own fediverse handle (`FediverseIdentityPanel`) goes to Social settings |

**Main finding: three kinds of governance are mixed together.**
1. **Real groups deciding things** (a co-op, a board, a club, a tenants' association, a union local). This is the app. Nothing in today's code gives a group its own council: `council.js` stores every proposal, member, meeting, action item and decision under one `_shared` key, so all of Concord is one council. Alliance already has the right container (a group with roles and invites); Council should use it.
2. **Concord governing itself.** `BrainCouncil` (mounted on the home page), `CouncilVoices`, `CouncilTheaterPanel`, `GovernanceVotingPanel` (`/api/emergent/proposals`), the DTU promotion ballot (`council.vote`, `tally`, `reviewGlobal`, `weeklyDebateTick`, `/api/council/propose-promotion`), and the keyword-scored `deliberate` and `conflictResolution` voices. These belong with Mind of Concord (`cognition`) as its council room, not on a shelf app for groups.
3. **Game governance.** Faction Intel reads `/api/faction-war/active`, which is driven by `emergent/faction-strategy-cycle.js` over `content/world/**/factions.json`: Concordia. `domains/realm-council.js` (kingdom petitions) has no caller here and stays in Concordia.

**Count change: none.** The merge map already takes `vote`, `alliance` and `federation` off the shelf. Federation leaving as a platform page (like `event-timeline` in Calendar) keeps the count at 164. Pieces moving to Mind of Concord, Concordia, Messages and Analytics are parts of lenses, not lenses.

**Fix before ship:**
- **One council for everyone.** Every account that joins is in the same council; quorum is a majority of every account that ever joined. `meeting-list`, `action-list` and `decision-search` have no sign-in check, so a group's meetings and action items are readable by anyone, signed out included. Every record needs a group id and a membership check.
- **Secret ballots are not secret.** Council's "Anonymous" switch only hides names on the viewer's own screen: `proposal-list` returns every member's vote keyed by user id, and the shared audit log writes "Voted: support" with the voter's name. Vote's `audit-trail` lists who voted on any poll to any caller, and `poll-results` gives running results before close with no way to hold them.
- **Tallies that trust input.** `council.vote` (`server.js:48079`) takes the voter id from `ctx.actor.id || ctx.actor.odId || persona`; lens actors carry `userId`, not `id` (inference from every actor built in `server.js`), so the voter is the `persona` string the caller sends and one account can vote many times. Its artifact branch takes `weight` from the request and never stops a second vote. The Workbench "Vote" button (`CouncilActionPanel.tsx:115`) tallies positions the user types for other people and shows PASSED or FAILED. `ranked-choice-tabulate` counts ballots sent in the request, and `decision-archive` stores typed `votesFor` and `votesAgainst`.
- **Outcomes are typed, not counted.** The author can set a proposal to decided, implemented or rejected through `proposal-update` whatever the tally. `proposal-vote` accepts ballots in any status and after `votingDeadline` (stored, never checked). The chosen method (ranked, approval, consent) is never used: the tally is always for/against.
- **The audit trail can be rewritten.** Any signed-in user can `audit-append` free text, the actor name comes from the request (`cActorName` reads `params.authorName`), and authors can `audit-update` and `audit-delete` their own entries. Proposal comments also take the display name from the request.
- **Fake checks.** The compliance list marks "All stakeholders have declared conflicts" with `conflicts.length >= 0` (always true) and "Audit log maintained with no gaps" with `auditLog.length > 0`.
- **Stakeholder weights and delegation do nothing.** They are the viewer's own client rows; no server tally reads them. Debates, budgets and committees are also private rows, so a debate on a shared proposal is visible only to whoever started it.
- **Anyone can RSVP for anyone.** `attendee-rsvp` has no gate, and attendees are typed names, not accounts.
- **"Verifiable receipt" is not verifiable.** `receiptHash` is a 32-bit djb2 hash of poll, voter, ballot id and time; it leaves out the choice, so it cannot show a ballot was counted as cast.
- **Federation labels mislead.** Defederation, sync policy, moderation, trust history and the metrics dashboard are per-user records that no other server code reads (grep finds no reader outside the domain), and the metrics are numbers typed by hand.
- **Alliance quorum drifts.** `eligibleVoters` is counted once at proposal creation while later members can still vote, so turnout can pass 100%.
- **Shared chrome.** Vote's page mounts `NorthStarFrame`, Council mounts `RealtimeDataPanel`, and `CouncilActionPanel` has inline hex accents.

Duplicates: five vote paths (council `proposal-vote`, vote `cast-ballot`, alliance `proposal-vote`, `council.vote` DTU ballots, emergent proposal votes); IRV twice (`ranked-choice-tabulate`, vote's ranked tally); delegation twice; four quorum rules; three member lists (council members, alliance members, vote eligibility strings); two audit trails; group chat beside Messages.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Co-op or tenants' association organizer | Loomio | Decide a proposal with the members | "Should we hire a property manager?" | The group acts on a decision everyone could weigh in on | Proposal, discussion, poll closes, server sets the outcome from quorum and threshold |
| Member | Loomio app | Have a say once | Invite in their email | Their vote counted, nobody else's vote changed | One ballot per account, re-cast replaces, receipt checks out |
| Board secretary (nonprofit, club) | Convene, BoardEffect | Run the board meeting | Meeting in two weeks | Minutes approved, actions owned | Agenda, packet, check-in, quorum met, motions voted, minutes drafted, actions carried forward |
| Chair | Robert's Rules of Order | Take a motion to a vote | Motion on the floor | A clean, recorded vote | Motion, second, amendment, vote blocked until quorum, result in the minutes |
| Election officer (union local, club officers) | ElectionBuddy, OpaVote | Run a secret officer election | Roster and three candidates | Results nobody disputes | Secret ranked ballot, eligible roster, results only at close, IRV rounds, who-voted list without choices |
| Group admin | Loomio group settings | Keep the roster right | People join and leave | Only current members decide | Invites, roles, removal; eligibility fixed when a poll opens |

Real devices: members vote on a phone at 390 px from an email or text link; the secretary and chair work on a laptop during the meeting.

Won't do: public government elections; voting weighted by coins or stake (payments wait, money work is off); dues collection (payments wait); identity checks beyond one Concord account per member, said plainly on every poll ("one vote per member account in this group"); legal advice on bylaws ("check your bylaws; this app records, it does not interpret them").

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Group · set up | Group with roles and invites | Must | name, kind, owner/admin/member/guest, invite link, remove, transfer | none | `alliance-create`, `invite-*`, `member-set-role`, `member-remove`, `alliance-leave`, `alliance-transfer` | non-member gets "not a member" on every group read |
| Propose · draft | Proposal with discussion | Must | draft (author only), discussion, amendments, impact note | none | `proposal-create`, `proposal-update`, **new** `proposal-comment` | member B comments under their own account name; cannot edit A's text |
| Decide · ballot | Poll on a proposal | Must | method, options, opens, deadline, quorum, threshold | none | `poll-create` with **new** `groupId`, `cast-ballot` | eligibility comes from group membership on the server; a request naming another voter is ignored |
| Decide · one vote | One ballot per member | Must | re-cast replaces, closed means closed | none | `cast-ballot` | second ballot replaces the first; count equals members who voted; ballot after deadline refused in words |
| Decide · secret | Secret ballot | Must | on by default for elections | none | **new** `secret` flag on polls | no response to anyone (owner and admins too) pairs a voter with a choice; audit says "a ballot was cast" |
| Decide · results | Results at close | Must | "show while open" or "only when closed" | none | `poll-results` with **new** `resultsAt` | before close returns "results open when the poll closes" and no counts |
| Decide · outcome | Server sets the outcome | Must | passed, rejected, failed quorum, tie | none | `poll-results` resolution writes the proposal status | author cannot set decided by hand; 10 members, 5 ballots, quorum 6 shows failed quorum |
| Decide · methods | Five methods | Must | plurality, ranked (IRV rounds), approval, score, quadratic | method explainers | vote's `tallyPoll` | IRV matches a hand-worked five-ballot example round by round |
| Decide · proxy | Delegation inside the group | Expected | per poll or standing, revoke | none | `delegate-vote` with **new** `groupId` | direct ballot beats the delegation |
| Meet · plan | Agenda and board packet | Must | timed items, presenter, order, documents | none | `meeting-*`, `agenda-*`, `packet-*` | agenda order keeps after reload |
| Meet · attend | RSVP and check-in by account | Must | own RSVP only; chair checks people in | none | `attendee-*` tied to user ids | member cannot RSVP for someone else |
| Meet · quorum | Quorum gate | Must | threshold from bylaws, present count | none | `quorum-check` | a motion's poll will not open below quorum |
| Meet · record | Minutes and action items | Must | draft from the meeting, approve at next meeting, owners, due dates, carry forward | Robert's Rules minutes template | `generateMinutes`, `action-*`, `action-carry-forward` | minutes list every motion with its server count |
| Keep · archive | Decision archive and search | Must | outcome, date, linked proposal and poll | none | `decision-archive` written by the server from a closed poll, `decision-search` | archive counts equal the poll's counts; typed counts refused |
| Keep · audit | Append-only audit log | Must | who did what, when; no edit, no delete | none | server events only; retire `audit-append`, `audit-update`, `audit-delete` | a client call to append or delete is refused |
| Keep · receipt | Ballot receipt | Expected | code shown once to the voter | none | `verify-receipt` with SHA-256 over the stored ballot | changing a stored ballot breaks its receipt |
| Learn · compare | Compare voting methods | Expected | paste ballots, see each method's winner | none | `tallyVotes`, `fairnessCheck`, `consensusMeasure` | labelled "calculator, not a vote" |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and the A pitches in this PR: not The Commons' village green and notice post, not Chambers' courtroom, not The Cork Wall's pinned cards, not The Departure Board's flipping characters.

**A. The Meeting Hall (recommended).** A small town meeting hall on a weeknight: honey pine floorboards, rows of grey steel folding chairs, a plum velvet curtain on the low stage, a wooden ballot box with a brass slot on the front table, a bound minutes book.
- **Signature: the ballot box and the count.** When the server accepts a ballot, a blank paper slip drops through the slot and the turnout window ticks up by one; the slip never shows the choice. When the server closes the poll and returns the count, the box's lid opens and the slips settle into stacks, one per option, each stack labelled with the server's number. Nothing drops or stacks until the server confirms, and a secret poll's stacks never show names.
- **Palette family:** honey pine, folding-chair steel grey, ballot-paper white, minutes-book ink black, curtain plum as the only action colour.
- **Type:** Alfa Slab One for hall notices and titles (wood-type poster), Atkinson Hyperlegible for controls (made for legibility, which fits a tool every member must be able to read), Spline Sans Mono for counts, deadlines and receipt codes.
- **Check at pitch:** nearest neighbour is The Commons (Social), another civic place; the Hall is indoors, wood and plum, with no dusk sky or marigold. Plum sits between Messages' tube violet and the Auction House's oxblood: keep it a red-leaning, dark velvet plum, clearly neither. The pine floor must stay pale honey so it does not drift toward The Stall's wood or the Reading Room's mahogany.

**B. The Polling Station.** A school gym on election day: privacy booths with short curtains, a pencil on a string, a printed roster with a ruler and a highlighter. Signature: the voter's line on the roster is ruled through when the server records their ballot. Strong for elections and the secret-ballot promise; heavy and formal for an everyday "should we buy a new boiler?" proposal. Risk: booth curtains read close to The Booth (studio).

**C. The Circle.** A consent circle from sociocracy: chairs in a ring, a talking piece, round-by-round objections. Signature: the talking piece passes to the next person only when the server records their round. Gentle and good for small co-ops; thin for a board with packets and quorum. Risk: the soft palette sits near The Cairn (Mind).

## 4. First ten minutes and defaults

First open: "Start a group, or open an invite." **Start a group** asks the name and kind (board, co-op, club, tenants, union local, team), makes the user owner, and lands on an empty Hall with three buttons: **Invite members**, **New proposal**, **Plan a meeting**. Nothing is pre-filled with fake members or votes.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Start a group | name typed | owner | the group's Hall | Invite members, link ready to copy |
| New proposal | title typed | draft, author only | Hall, Drafts | discussion box |
| Open a vote | "Vote on <proposal>" | simple majority, quorum = majority of members, 7 days, results at close | Ballot box | the poll, Share with members |
| Elect officers | "Election for <office>" | ranked, **secret on**, results at close | Ballot box | candidate list |
| Plan a meeting | "<Group> meeting, <date>" | quorum from the group setting | Meetings | agenda, first item |

Stock content: a one-page Robert's Rules card (motion, second, amend, vote, table), a minutes template, and plain explainers for the five methods. Empty states: Hall with no proposals says "Write a proposal and the members can discuss it before anyone votes." Ballot box empty says "Open a vote on a proposal or an election." Every poll shows its rules in one line: method, quorum, threshold, secret or open, when results show.

Selection rules: the open proposal stays open across rooms; a member who opens an email link lands on that poll's ballot, signed in, with nothing else in the way.

## 5. Data, in and out, edges

Save: a busy group is 100 members and 200 polls a year. Ballots, audit entries and minutes are kept for the life of the group; a member who leaves keeps their past ballots counted and their name in the record.

| In / out path | Round-trip test |
|---|---|
| Members in from CSV (name, email) as invites | 100 rows, duplicates named and skipped |
| Minutes out as PDF and Markdown | motions and counts match the polls |
| Results out as PDF and CSV | counts and IRV rounds match the screen |
| Meetings out as .ics (with Calendar) | members see the meeting in their own calendar |
| Loomio group export (CSV) in as archive | threads and closed polls land read-only (inference: format to confirm) |

| Job | Edge case | Test or reason |
|---|---|---|
| Ballot | member joins while a poll is open | not eligible for that poll; says why |
| Ballot | member leaves while a poll is open | their cast ballot stays counted; eligibility fixed at open |
| Ballot | deadline passes mid-vote | refused in words: "This vote closed at 8:00 pm." |
| Secret | only two members voted | results show with a note that a small count can reveal votes |
| Outcome | exact tie | marked "tie", never passed; the chair decides by the group's rule |
| Ranked | every ranking exhausted | exhausted count shown per round |
| Proxy | delegate and delegator both vote | delegator's own ballot counts, delegation ignored |
| Meeting | quorum lost mid-meeting | open motions cannot start a vote; minutes note the time |

## After the Dec 17 walk

- Vote passes the merge tests and becomes Council's Ballot box room.
- Alliance's groups, roles and invites become the Members room; its chat, calculators and Faction Intel move out as step 1 says.
- Federation fails the tests and becomes an admin page.

## Build plan

0. **Privacy first (from the Dec 17 walk).** Ballots aren't secret, and private items leak to other members through the shared audit. Make secret ballots store no voter-to-choice link that members can read, scope the audit to each record's own audience, and test both.
1. Owner picks the identity and approves the splits: Concord's own council to Mind of Concord, federation to a platform page, Faction Intel to Concordia, DMs and channels to Messages, diplomacy calculators to Analytics.
2. Groups: reuse alliance's groups, roles and invites as Council groups. Add `groupId` and a membership check to every council and vote record. Move today's `_shared` council into one group owned by an admin so its records still load.
3. One ballot engine: vote's polls with `groupId`, `secret`, `resultsAt`, eligibility from membership at open, outcome written by the server. Council and alliance proposal votes become calls to it; retire `council.vote`'s persona path and the Workbench "Vote".
4. Honesty fixes from section 0: append-only audit, account names only, own RSVP only, SHA-256 receipts, no typed counts, remove the fake checks and the dead stakeholder weights, refuse ballots outside the voting window.
5. Rooms: Hall (proposals), Ballot box, Meetings, Minutes book (minutes, actions, archive), Members. No shared chrome.
6. Redirects: `/lenses/vote` to `?room=ballots`, `/lenses/alliance` to `?room=members`, `/lenses/federation` to the platform page; no domain deleted.
7. Builder walk on a phone and a laptop, then a role walk as a co-op secretary running a members' vote and an officer election end to end with three test accounts.

Reuse: vote's poll store, five-method tally, delegation and lifecycle; alliance's groups, roles and invites; council's meetings, agenda, attendees, quorum check, packet, action items, minutes and decision search; `MeetingsWorkspace.tsx` and `DecisionArchive.tsx`; `BallotAnalysisLab` as the method calculator.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
