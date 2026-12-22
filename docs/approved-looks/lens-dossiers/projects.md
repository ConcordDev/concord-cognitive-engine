# Projects dossier

**Readiness tier: Not ready.** A client can't open or approve anything (there is no client page), the owner records the client's approval and e-signature themselves, and the app says "Posted to Slack" when nothing was posted.
**To reach Developing:** a real client page behind a strong share token where only the client approves and signs; one link from project to engagement so time and invoices agree; honest wording for Slack, CI and the data badges; payments hidden. Then a second walk.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Projects does not exist yet as one app: it is the merge of `projects` (home), `consulting` and `services` (merge map batch 2, 3→1). The walk used /lenses/projects, /lenses/consulting and /lenses/services. Plan tested against: `docs/lens-specs/projects-product-sheet.md` on PR 3288.

People walked:
1. **Rae, a freelancer running two client projects** (a bakery website and a second client): make the project and issues, track time against the client, bill it.
2. **Tomas, a small team lead planning a sprint**: backlog, sprint, burndown, team, reports, integrations.
3. **The bakery owner, a client checking progress in the portal**: see status, approve a deliverable, sign a proposal.
4. Light pass as a **salon owner taking bookings** (Services): booking grid, double booking, self-booking, reminders.

All test entries are made up and labelled TEST (list in section 9). Nothing was shared, sent, charged or posted.

## 1. Identity

Projects runs client work from proposal to paid: win the work, plan and do it, track the time, bill it, and let the client see progress and sign off, with bookings for service businesses in the same place.

Recommended identity (from the plan, pitch A, "The Switchboard"): bakelite brown, switchboard cream and steel, with signal teal as the only action colour. When the server confirms an assignment, a cord "plugs in" from the person to the work; small lamps show each person's load. Owner still picks between A Switchboard, B Drafting Room, C Relay (plan build step 1).

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **First run:** "What do you run?" (Client projects / Service business with bookings / Both) sets which rooms show. Empty states say what to do next.
2. **Pipeline:** proposal from a template, sent to the client, **signed by the client** in the portal, which turns it into an engagement with a project.
3. **Work:** issues with sub-issues, relations, labels, custom fields; C creates, / searches; board with swimlanes and WIP limits that warn in words; sprints with burndown and carryover.
4. **People:** allocation across engagements; over 100% shows red with the number; no one at 140% without a warning.
5. **Time & Billing:** timer on any issue that survives reload; time and expenses roll up to the engagement; invoice drafted from time and expenses with totals that match to the cent; PDF; retainers and profitability (Expected).
6. **Portal:** a client sees only their engagement: status, deliverables, approvals, proposals to sign. Another client's link is refused.
7. **Bookings:** booking grid with no double booking, a public self-book link, reminders tied to bookings, waitlist (Expected).
8. **In and out:** Linear/Jira CSV import, time CSV, invoice and proposal PDF, .ics and a public booking link.
9. **Won't do (said in the app):** take payments; post to Slack.

## 3. Walk findings

### Top 3 blockers

1. **A client can't see or approve anything.** Consulting's Client portal makes a share item with a token, but no page reads that token, so there is nothing to send a client. The owner then records the client's decision ("Record the decision a client made") and types a signer name to "sign" a proposal, which is stamped `ip: "client-portal"` and set to accepted (`server/domains/consulting.js:341-352`, `691-742`). The token is `Math.random` based (`consulting.js:74`). The client job and the "proposal signed in portal" job both fail, and the record says something that didn't happen.
2. **Work, time and money don't connect.** A Projects project and a Consulting engagement are separate worlds; issues have no time field and the timer lives only in Consulting. Stop & Log gives no confirmation. The engagement then showed "$1 billed" while the invoice from the same time was $0.85 and the Hours tile said 0 (engagement rounds to whole dollars and calls all logged time "billed", `consulting.js:94,135`). Generate makes an invoice straight to ISSUED with no draft. The consultant can't trust the bill.
3. **The app says things that aren't true.** Linking a Slack thread notifies "Posted to <target>" (`server/domains/projects.js:2301`). A CI link with a typed "passed" status closes in-review issues (`projects.js:2279-2287`). Projects' badge says "Live. Real, polled live from an external source" and Services' says "Simulated. Not real data", though both hold the user's own records; Projects' status chip sits on "Disconnected" while saves work. Services shows a Charge button though money is off.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Consulting > Client portal | No client-facing page reads the share token; nothing to send. | A signed-out browser opens the share link and sees only that engagement's status and deliverables; another engagement's link is refused (404). |
| 2 | Consulting > Client portal | The owner records the client's approve/reject (`portal-respond`, `respondedBy` defaults "Client"). | Only the client's portal action can approve; the owner's view shows who approved and when, read-only. |
| 3 | Consulting > Proposals | `proposal-sign` takes a signer name from the owner, stamps `ip: "client-portal"`, sets accepted. | The owner can't sign; the client signs on the portal page; signature row stores name, time and real request IP. |
| 4 | consulting.js:74 | Share token from `Date.now` + `Math.random`. | Token from `crypto.randomBytes(24)` base64url; revoke and expiry; test that guessing fails. |
| 5 | Projects + Consulting | Project and engagement aren't linked; New project has no client, dates or engagement. | New project can pick or create an engagement; engagement page lists its project and open issues. |
| 6 | Projects > issue detail | No time logging or estimate hours on an issue. | Start/stop timer and manual entry on an issue; time rolls up to its engagement. |
| 7 | Consulting > Timer | Stop & Log resets the form with no confirmation or entry list. | After Stop, a line shows "Logged 36 s to TEST Bakery website build" and the entry appears in the list below. |
| 8 | Consulting > Engagements | "0.01h logged · $1 billed" vs invoice $0.85; Hours tile 0; "billed" counts unbilled time. | Engagement shows Logged hours, Unbilled $ and Invoiced $ to the cent, matching the invoice; test with 36 s at $85/h = $0.85. |
| 9 | Consulting > Invoices | Generate made INV-0001 straight to ISSUED, no preview or draft. | Generate makes a Draft with line items; Issue is a separate, confirmed step. |
| 10 | Projects > Collab, projects.js:2301 | Slack link notifies "Posted to …" though nothing posts. | Notice says "Linked Slack thread …"; test asserts no "Posted" without a real post. |
| 11 | projects.js:2279-2287 | A manually typed CI "passed" closes an in-review issue; UI says so as a feature. | Only a verified CI webhook can change status; manual links never do. |
| 12 | Projects, Services badges | Projects REAL_LIVE ("polled live from an external source"), Services SIM_GRADE_A ("Not real data") in `concord-frontend/lib/lenses/manifest.ts`. | Both read Workspace, like Consulting. |
| 13 | Projects header | Chip goes Connecting → Disconnected and stays, while saves work. | Chip shows Saved / Saving / Offline truthfully, or is removed. |
| 14 | Services > POS Payments | Charge button and card fields visible; plan says hide `bookingCreatePaymentIntent`, `paymentCapture`, `paymentRefund`. Two unlabelled fields (8.25, 18). | Payments room hidden with one line "Concord doesn't take payments yet"; actions refuse server side. |
| 15 | Services > Self-Booking | Owner-side slot search only; no public link a customer opens. | A public booking page books an open slot and refuses a taken one. |
| 16 | Services > Reminders | Manual form not tied to bookings; "Dispatch due now" only marks queued (honest, but nothing sends). FIX-services-006. | Each booking offers a reminder; the app says plainly that Concord doesn't send it and shows the text to copy, or sends through a real gateway. |
| 17 | Services > Desk | "100% Show-up rate" with zero bookings. | Shows "No bookings yet" until there is data. |
| 18 | Projects views | 12 tabs overflow at 1440 px (Portfolio cut off). | Plan's 6 rooms (Pipeline, Work, People, Time & Billing, Bookings, Portal); nothing cut at 1280/1440/1920. |
| 19 | Projects | Two "New project" buttons plus a floating one under the music bar (1440) and over the Help button (500 px). | One New project control, never covered. |
| 20 | Projects > issue detail | Escape doesn't close the modal. | Escape closes; focus returns to the card. |
| 21 | Projects > issue detail | Enter in New sub-issue doesn't add; the Add button does. | Enter adds, like the board's Task title. |
| 22 | Projects | No C to create or / to search (plan Must); ⌘K bar only shown inside Collab. | C opens new issue, / focuses search, ⌘K anywhere; none fire while typing. |
| 23 | Projects > issue detail | No way to add a label in the issue; labels and custom fields must be made in Settings first, with no hint. | "New label" inline in the label picker. |
| 24 | Projects > Sprints | Sprint row shows no issues; no add-to-sprint from the sprint or bulk bar (bulk only status/priority). | Sprint expands to its issues; bulk bar has "Move to sprint"; carryover on Complete. |
| 25 | Projects > Sprints | "3/3 pts" doesn't say which is done. | "3 of 3 pts done". |
| 26 | Projects > issue detail | Parent set to done while its sub-issue is still open, no warning. | Warns in words: "1 sub-issue still open". |
| 27 | Projects > Collab | Live collaborators shows a raw user id, not a name. | Shows display name and avatar. |
| 28 | Projects | Reload reopened on My Work, another time on Board, not where I left. | Reopens on the last project and view. |
| 29 | Projects | Status options lowercase ("planned", "on track"); Services error lowercase ("conflict with …"). | Sentence case everywhere. |
| 30 | Projects | "Project management tooling (GitHub)" box under every project. | Moves to Settings > Integrations. |
| 31 | Consulting | Opens on Client portal under the heading "Consulting · Shared deliverables and recorded approvals". | Opens on today's work (engagements, running timer). |
| 32 | Consulting at 500 px | The 26-tool rail hides behind a thin scroll strip; the card header says "Engagements" while the portal shows; timer hard to reach (plan says phone for timer). | Phone shows a bottom bar of rooms; running timer pinned at top. |
| 33 | Consulting | Panels fade in slowly; captures are blank mid-fade. | Content visible within 150 ms; reduced motion shows at once. |

Passes worth keeping: issue create by Enter on the board; issue fields update the card live; project and issues persist across reload; timer survives a reload; sprint burndown draws; status report sentence in Reports; team members added by Concord username with access level; Services refuses a double booking at the same time for the same staff.

## 4. Visual direction

**One line:** a warm, solid operator's desk (The Switchboard): cream panels on bakelite brown, steel hairlines, one signal-teal action colour, monospace times, and lamps that show load.

- **Layout.** Left rail (desktop) or bottom bar (phone) with the plan's 6 rooms: Pipeline, Work, People, Time & Billing, Bookings, Portal. A thin top bar holds the project switcher, the running timer (always visible when on) and one New button. Work room: board by default, list and timeline as toggles, issue detail as a right-side panel (560 px) not a modal. Max content width 1280 px.
- **Type.** Headings Space Grotesk 600, 28/34 (phone 22/28); controls and body Public Sans 15/22 (phone 16/24); times, money and issue keys Martian Mono 14 with tabular figures.
- **Colour.** Dark: background bakelite `#1E1712`, surface `#2A211A`, raised `#352A21`, text cream `#F3EAD8`, secondary `#BBAF9C`, steel hairlines `#5C5650`, signal teal `#2FB3A3` for the one primary action and confirmed links. Light: cream `#F7F1E4` background, text `#22190F`. Load lamps: off `#4A4038`, OK teal, near full amber `#E0A63A`, over 100% red `#D9544A` with the number next to it. Contrast AA at minimum.
- **Motion.** The cord "plugs in" (250 ms ease-out) only after the server confirms an assignment; lamps change in 150 ms. No looping animation. Reduced motion: state change only.
- **Phone width (390 px).** Bottom bar with 5 rooms (Portal lives in Pipeline on phone). Timer pinned under the header with a 48 px Stop button. Board columns swipe one at a time; issue detail is a full-screen sheet. Booking grid shows one staff column with a staff picker. No floating buttons over the bottom bar or Help.
- **Data viz.** Burndown and velocity as plain line and bar charts in teal and steel; allocation as one row of lamps per person per week with the % in mono. Money as numbers first, charts second.
- **Visual-help repos.** I didn't open them for this pass; going by what each is for: MengTo/Skills and struqapp/struq-design fit Projects (type scale, spacing, dense-but-calm tables, side panels, empty states). sickn33/agentic-awesome-skills may help with the build workflow. The 3D repos (Moh4696/open-3d-skills, cloudai-x/threejs-skills) aren't needed; draw cords and lamps as 2D SVG.

## 5. Code map

Front end (`concord-frontend/`):
- `app/lenses/projects/page.tsx` (70 lines) hosts `components/projects/ProjectsSection.tsx` (530) and the view panels: `PjBoardPanel` (318), `PjBacklogPanel` (292), `PjSprintsPanel` (240), `PjReportsPanel` (162), `PjPlanningPanel` (231), `PjTeamPanel` (119), `PjCollabPanel` (623), `PjActivityPanel`, `PjSettingsPanel` (376), `PjPortfolioPanel`, `PjMyWorkPanel`, `PjTimelinePanel`, `PjTaskDetail` (668, the issue modal: no Escape handler; integration links live here).
- `app/lenses/consulting/page.tsx` (13) hosts `components/consulting/ConsultingDeskPanel.tsx` (706) and `ConsultingWorkspace` (307), `LiveTimer` (117), `InvoiceManager` (168), `ProposalBuilder` (227), `StaffingPlanner` (187), `ClientPortal` (189), `EngagementTracker` (228), `ExpenseTracker`, `RetainerManager`, `ProfitabilityReport`, `consulting-shared.ts`.
- `app/lenses/services/page.tsx` (128) hosts `components/services/ServicesDeskPanel.tsx` (1342), `BookingSuite.tsx` (1026: grid, self-booking, POS, reminders, shifts, profiles, recurring + waitlist), `BookingActionDock.tsx` (692), `RevenueRetentionPanel`, `services-model.ts`.
- Data badges: `lib/lenses/manifest.ts` (services ~2030 SIM_GRADE_A, consulting ~2838 REAL_WORKSPACE, projects ~4111 REAL_LIVE), captions in `hooks/useDepthBadge.ts`.
- No client-facing route exists. The only token routes are `app/welding-portal/[token]` and `app/share/chat/[token]`; copy that shape for `app/portal/[token]`.

Server (`server/`):
- `domains/projects.js` (2590 lines, 108 actions): projects, issues, sprints, boards, team, integrations (2204-2307: false "Posted to", CI auto-advance).
- `domains/consulting.js` (743, 47 actions): engagements, time-log and timer, invoices (164-230), proposals and `proposal-sign` (256-352), staffing, expenses, retainers, profitability, portal (691-742). `csId` at 74, rounding at 94 and 135.
- `domains/services.js` (1293, 39 actions): bookings, POS and Stripe (`paymentCapture` 559, `bookingCreatePaymentIntent` 708, `bookingConfirmPayment` 785, `paymentRefund` 832), reminders (`reminderDispatch` 905, queues only), waitlist 1205-1290.
- Also `emergent/projects.js` (639), `domains/agent-projects.js`, `migrations/378_projects.js`.
- Tests: 31 server files (`server/tests/projects-*`, `consulting-*`, `services-*`, including `services-stripe-payment-intent` and `services-honest-payment`), 27 front-end files (`concord-frontend/tests/projects-*`, `consulting-*`, `services-*`), `tests/consulting-proposal-generate-error.test.mjs`, `scripts/lens-proof-consulting.mjs`.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

Open:
- FIX-projects-001 (sprints have no rename/delete): **looks fixed in this walk** (Rename, Delete, Complete shown); verify and close.
- FIX-projects-006 (no board search or filter): **looks fixed** (board search, label and assignee filters, swimlanes); verify and close.
- FIX-consulting-002 (timer ran ~325 h, no idle cap): not re-tested; closed by step 7.
- FIX-consulting-007 (a11y 92, CSP eval): closed by step 13.
- FIX-consulting-009 (no in-lens search): closed by step 6 (C and / and ⌘K across rooms).
- FIX-consulting-010 (issued invoices delete with no confirm or void) and FIX-consulting-011 (deleting an engagement silently deletes its time): closed by step 8.
- FIX-consulting-012 (test-harness name in Staffing): not seen in this account; check in step 11.
- FIX-consulting-013 (generate invoice-only, raw error): partly addressed in code (proposal-generate exists); verify in step 8.
- FIX-services-002 (Desk vs Booking suite client stores diverge): closed by step 12 (one client store).
- FIX-services-005 (bare-letter hotkey navigated to Board): closed by step 6 (shortcuts yield while typing).
- FIX-services-006 (reminders only to a real channel): closed by step 10.
- FIX-services-007 (infra stats, Simulated badge): badge closed by step 2; "100% show-up" by step 10.

Fixed, pending verify: FIX-projects-002, -003, -004, -005, -007; FIX-consulting-001, -003, -004, -005, -006, -008; FIX-services-001, -003, -004. Seen in this walk: the consulting floating "+ New" no longer sits over footer links at desktop; the Projects floating button still sits under the music bar (desktop) and over Help (500 px), so FIX-projects-002 needs a re-check at 390 px.

New from this walk: issues 1-33 above. Suggested ticket ids FIX-projects-101 to FIX-projects-133, in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Honest Slack and CI.** `projects.js:2301` says "Linked" for every kind; manual CI links never change status (remove the auto-advance or gate it on a verified webhook); update the Collab copy. Tests: link slack → notice has no "Posted"; manual CI "passed" on in_review issue → status unchanged.
2. **Data badges and status chip.** Projects and Services to REAL_WORKSPACE in `manifest.ts`; replace the Disconnected chip with a real save state. Tests: badge snapshot per lens; chip reads Saved after a successful save.
3. **Hide payments.** Hide POS Payments in `BookingSuite.tsx`; `paymentCapture`, `bookingCreatePaymentIntent`, `bookingConfirmPayment`, `paymentRefund` refuse with "Concord doesn't take payments yet". Tests: each action returns that error; no Charge button rendered.
4. **Strong share token.** `crypto.randomBytes(24).toString('base64url')`, revoke and optional expiry on `portal-share`. Tests: token length and charset; revoked token refused.
5. **Client portal page.** `app/portal/[token]` (no sign-in) shows one engagement: status, deliverables, approve / request changes; new server actions `portal-view` and `portal-client-respond` that take the token, not the owner. Remove the owner's "Record the decision" path. Tests: client approves → owner list shows approved with time; wrong token 404; token for engagement A can't read B.
6. **Keys and dialogs.** Escape closes issue detail and returns focus; Enter adds sub-issue; C, / and ⌘K across Projects; all yield while typing. Tests: keyboard tests per key, and typing "c" in a field creates nothing.
7. **Timer feedback and idle cap.** Stop & Log shows the logged line and the list; idle cap with a "still working?" prompt after a set time (FIX-consulting-002). Tests: stop shows entry; timer over cap asks before logging.
8. **Money that adds up.** Engagement shows Logged h, Unbilled $, Invoiced $ to the cent (drop `Math.round` to dollars at `consulting.js:94,135`); invoices start as Draft, Issue is a confirmed step; issued invoices void instead of delete; deleting an engagement asks and says how many time entries go with it. Tests: 36 s at $85/h → $0.85 everywhere; draft → issue flow; delete warns with count.
9. **Client signs proposals.** Move `proposal-sign` to the portal (token + signer name + time + request IP); owner can't call it; signed proposal creates the engagement. Tests: owner call refused; portal sign sets accepted and creates engagement.
10. **Bookings honesty.** "No bookings yet" instead of 100%; reminders offered from each booking, with the plain line that Concord doesn't send them and the text to copy. Tests: empty-state metric; reminder created from a booking carries its time and client.
11. **Link project and engagement.** New project picks or creates an engagement (client, dates); engagement shows its project and open issues; consulting staffing reads project members. Tests: create linked pair; engagement lists the project's issues.
12. **Time on issues.** Timer and manual entry in issue detail write consulting time entries tagged with the issue; one client store for Services (FIX-services-002). Tests: issue timer → entry on engagement with issue key; one client visible in both Desk and Booking suite after reload.
13. **One shell, six rooms.** Pipeline, Work, People, Time & Billing, Bookings, Portal; first-run "What do you run?"; redirect /lenses/consulting and /lenses/services; one New button; no floating button over Help or the music bar; issue detail as side panel; sentence-case options; collaborator names. Tests: redirects; rooms shown per first-run answer; layout checks at 390, 1280, 1440, 1920 px; a11y score 95+.
14. **Sprints and labels depth.** Sprint expands to its issues; "Move to sprint" in bulk bar; carryover on Complete; inline New label; parent-done warns about open sub-issues; "3 of 3 pts done". Tests: carryover moves open issues; warning text.
15. **Public self-booking.** Public page from a booking link, books an open slot, refuses a taken one, sends nothing it can't send. Tests: double booking refused through the public path; another business's slots not visible.
16. **Identity pass.** Apply the chosen identity (Switchboard by default): colours, type, cords and lamps on allocation. Tests: visual snapshots at 390 and 1440 px.
17. **Import and export.** Linear/Jira CSV import, time CSV, invoice and proposal PDF, .ics feed. Tests: round-trip a 20-issue CSV; invoice PDF totals equal the on-screen totals.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2-4 roles, each with 3-6 jobs that end outside the app, approved by the owner (plan has them; owner approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (client portal, proposal signing and public booking can't be done)
- [ ] Real-device checks done by the owner, or named and scheduled (laptop; phone 390 px for timer and customer booking)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (e-sign, portal, C and /, invoice-from-time totals, self-book link missing or not to depth)
- [ ] No feature graded only as "exists" (labels, sprint contents, reminders)
- [ ] What the app won't do is said in the app, with the reason (payments and Slack sends: not said; POS visible)

**First run**
- [ ] A new account opens on a starter or a guided empty state (Projects has a sample project; no "What do you run?")
- [ ] Stock content ships for every shelf a new user can open
- [ ] Every "new" action has a sensible name, type and place (New project lacks client and dates)
- [ ] Every empty state says why it's empty and what to do next (Services "100% show-up" fails)

**In and out**
- [ ] Every import the jobs need works (no Linear/Jira CSV import seen)
- [ ] Every way out round-trips (not tested: PDF, .ics, public link)
- [ ] Saved work from the old version still loads (needed after the merge into one app)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (saves worked; chip says Disconnected)
- [ ] Edge list per job has tests (timezone, time off, mid-sprint change, other-client link)
- [ ] Two accounts can't see or change each other's work (portal token is guessable; no client page to test)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (tabs cut at 1440; floating button overlaps)
- [ ] Shortcuts work whatever has focus (Escape, C, / missing)
- [ ] What the user just made stays on screen after create (timer entry vanishes after Stop)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (honesty fails: Slack, CI, badges, owner-signed proposals)

## 9. Test data left in the Conclaude account

All private, labelled TEST, nothing shared or sent:
- Projects: project **TEST Harbor Bakery website** (key HBW) with HBW-1 "Design homepage mockup" (done, high, 3 pts, Conclaude, TEST description, in TEST Sprint 1), HBW-2 "Build contact form", HBW-3 "Pick font pairing" (sub-issue of HBW-1); sprint **TEST Sprint 1** (2026-12-17 to 2026-12-31).
- Consulting: engagement **TEST Bakery website build** (client TEST Harbor Bakery, $85/h, 40 h budget); one time entry of about 36 s "TEST homepage mockup"; invoice **INV-0001** for TEST Harbor Bakery, $0.85, status Issued (a record only; nothing sent, not marked paid).
- Services: one booking on 2026-12-17 at 10:00, **TEST Client A**, TEST Haircut, 60 min, staff TEST Stylist (no price). The second booking (TEST Client B) was refused as a double booking, so it isn't there.
- Not created: no portal share, no proposal, no reminder, no payment, no team member, no integration.
