# Events: The Box Office

## 1. Identity

Approved look 2026-12-22: a theatre's front of house. Terrazzo floor, black enamel, cream ticket stock and a
marquee of glass bulbs. Pale ticket aqua, with ink lettering, is the only action colour. Fonts: Limelight for
the sign, Hind for everything else, Syne Mono for ticket codes. The floor, the stock and the two marquee frames
(lit and dark) are ray-traced (`concord-frontend/public/events/`). Colours and sizes live in
`components/events/box/box.module.css`; the page guests see has its own, `guest.module.css`.

**Signature moment.** The letters go up and the bulbs light only once the server has published the page. At
the door, a ticket's stub tears only when the server has let that person in. A refusal turns the ticket pink
and says why.

Rooms, once each: **Lobby, Design RSVP, Will call, Door, Floor, Run of show, Back office.**

## 2. What it does

For anything people are invited to, from a wedding to a street market.

- **The page.** Seven looks, four layouts, five letterings, a photo and the host's own questions, shown as a
  guest will see it while it is being typed. Nothing is public until Publish, and later changes wait for it too.
- **Replies need no account.** A guest answers for their whole party, with a meal for each, and gets a ticket
  with a code. Their link is their ticket and the way back to change the reply. When places run out they join a
  waiting list, and the page becomes a ticket if the host lets them in.
- **Will call.** Paste names or bring in a spreadsheet; people already there are updated, not doubled.
- **The door.** Scan with the camera or type a name. A helper opens the door on their own phone from a link,
  with no account. With no signal it goes on working from its own copy, and the scans go up in order later;
  one sent twice counts once. The host can switch the link off.
- **The floor.** Tables are dragged, or moved with the arrow keys. "Seat everyone left" keeps parties together.
- **Run of show.** Running late moves every row after the one that slipped.
- **Back office.** Costs, suppliers and jobs, kept as a record.
- **It checks the event adds up:** one person in two places at once, more guests than seats, a supplier not
  booked, a meal not chosen. The bar under the sign names one thing to do.

Money is off. Events sells no tickets and has no prices, card fields, fees or payouts.

## 3. Records

`box-*` actions in `server/lib/events/box.js`, on the events domain's own stores, so events made in the old
screens open here.

- The published page is a copy. It holds what the host chose to show, and never the guest list.
- Public routes are in `server/server.js` under `/api/public-share/event`: read, photo, reply and door. Each
  runs one fixed action. Replies and scans are rate limited. A ticket's secret and the door's key sit after
  the `#` in a link, so they reach no server log. The door shows names and tables, never emails.
- Messages go from the host's own Gmail, one to each person, and never to anyone who asked for none. If Gmail
  isn't linked the screen says nothing was sent and offers the words and addresses to copy.
- Reading a code uses the phone's own reader, or `jsqr` where there isn't one (ADR 020). No picture leaves
  the phone.

## 4. The old actions: used, merged or retired

| | Actions |
|---|---|
| **Used** | Gmail sending, public pages, seating, the calendar |
| **Merged** | `event-*`, `events-dashboard`, `register-attendee`, `registration-*`, `publish-page`, `public-page`, `table-*`, `seat-*`, `floor-plan`, `budget-*`, `budgetReconcile`, `agenda-*`, `advanceSheet` (now the running sheet), `task-*`, `vendor-*`, `check-in*`, `blast-*`: a room does each job. The old names still answer, for agents that use them |
| **Retired** | `techRiderMatch` (compared two lists of words) has no button |
| **Held** | `tier-*` prices and `settlementCalc`: no ticket money until money is switched on |

Removed from the screen: a coin transfer on the old registration panel, automatic posts to Social, a list kept
only in one browser (Operations Store), and NASA's natural events, which Earth and World show.

## 5. Connections

- An event goes on the **Calendar** in one action, from its button, the thread or an agent (`event-calendar`
  in `server/lib/handoff/steps.js`). It can be undone, and moving the event moves the booking.
- An event can become a task, a page, a note or a draft campaign. Other apps are told how many are coming, never who.
- A supplier's cost can go to **Accounting**, if it was agreed in US dollars.

## 6. Proof

`server/tests/events-box-office.test.js`, `server/tests/handoff-passports.test.js`,
`concord-frontend/tests/events-box-office.test.tsx`. Walked in a browser at 1440 and 390 wide on 2026-12-25:
made an event, published it, replied as a guest, seated people, let one in with the phone offline and saw it
counted once. A real camera has not been tried yet, and no email was sent from a real Gmail account.
