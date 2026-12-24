# How Concord's products connect

Each product on the shelf stands on its own. Under one account, work moves
between them without retyping. This is the contract every redesign builds to.

## Rules

1. **One handoff, one server action.** The button a person presses and the tool an
   agent calls run the same action, with the same checks.
2. **The sender keeps the original.** The receiver stores what it needs plus a link
   back: `{ product, id, version }`. Nothing is copied and forgotten.
3. **Nothing changes silently.** When the original changes, the receiver shows
   "changed since" and what changed. A person decides whether to update.
4. **Warnings travel.** An unchecked design is still marked "not checked" on the
   quote, the job and the invoice.
5. **One quiet suggestion.** A product offers at most one next step, only when it
   has everything the step needs. Dismissed means gone for that item.
6. **Agents ask first** before money, contacting anyone, or moving equipment.
   Drafting never needs asking.
7. **Shared people, jobs and dates.** One customer, one job, one booking, read by
   every product that shows it.
8. **Handoffs repeat safely.** Pressing twice opens the same draft, not a second one.

## Who builds what

Muse builds the approved screens. The server action, the link between records and
the agent tool come from the connection work, so a redesign calls the action
below and does not make its own copy.

## First pair: ConKay and Trades

| # | Step | Server action | Result |
|---|---|---|---|
| 1 | Quote this design | `trades.quote-from-design {buildId, customerId, title?, taxRate?}` | Draft quote with parts, stock and ConKay's material estimate. Labour and markup are blank for the tradesperson. |
| 2 | Customer approves | `trades.quotes-accept {id}` | One job, linked to the quote and the design. |
| 3 | Do the work | `trades.job-build-sheet {jobId}` | Cut list, build order, drawings and load test from the quoted version. |
| 4 | Measure on site | `trades.site-measure {jobId, dimension, value, unit}`, then `trades.site-change-apply {jobId, changeId}` | The design solved at the measured size, shown before anything changes. Applying it updates ConKay and drafts the change order. |
| 5 | Design changed | `trades.quote-design-diff {quoteId}` | Quantity and cost differences. A sent or accepted quote is never rewritten; `trades.change-order-from-design {jobId}` drafts a change order for the customer to agree to. |
| 6 | Bill it | `trades.invoice-from-job {jobId}` | One invoice: quote lines and approved change orders, same tax. Logged hours are shown and not added, because the quote already priced the labour. |

Built: all six. A person starts with "Quote this job" in ConKay and finishes in
Trades on the Blueprint Table. Kay runs the same actions. Sending, agreeing and billing
are on the ask-first list (`server/lib/ask-first.js`): Kay prepares them and
shows a card, and only the person's press runs them.

These hold for every step:
- Prices ConKay does not know are left blank and marked, never guessed.
- A failed design cannot be quoted as passed. Its draft carries the failure.
- A test covers the whole chain, once as a person and once as an agent.

This chain uses the Trades job, quote and invoice stores. The Blueprint Table
reads only these. The project desk, a tool in the Jobs room, still holds older job
records people saved there; it says so, and nothing is moved without them.

## Second pair: ConKay and the Lab

| # | Step | Server action | Result |
|---|---|---|---|
| 1 | Test this design | `lab.test-plan-from-design {buildId}` | A step-by-step load test in the person's Lab protocols, from the design's own numbers. Asking again opens the same one. |
| 2 | Do the test | `lab.protocol-run {id}`, `lab.protocol-run-step {runId, reading}` | The person takes and types every reading. |
| 3 | Send it back | `lab.test-results-to-design {runId}` | Each reading is compared with ConKay's prediction and kept on the design. One that cannot be read is named, not dropped. |

A person starts with "Test this in the Lab" in ConKay under Make. Signing a page
and asking for a witness are on the ask-first list.

## Threads: how connections work now

A record made in one app can become the next record in another. Joined records make a
**thread**, and it is drawn as one glowing line in the bar above every app (a slim strip
inside a dialog that covers that bar, and "Work in motion" on Home).

- **Records** (`server/lib/handoff/records.js`): each kind says how to find it, what it
  came from and what was made from it. The links live on the records themselves, so a
  thread is read, never stored. This is also where two records that disagree are caught.
- **Steps** (`server/lib/handoff/steps.js`): each says when it fits, what stops it, what
  it will do, how to do it and how to undo it. It works only through the apps' own
  actions, so their rules still hold.
- **One way to run them** (`server/lib/handoff/engine.js`, `server/domains/handoff.js`):
  the button and a person's agent call the same action. It says what will happen first,
  asks when money or a customer's answer is involved, reads the record back before
  reporting it done, and keeps the way back open for a week.
- **To connect another app:** add its record kind and its steps, then put
  `<ThreadLine on="app.kind:id" />` on the page that shows the record.

Built: ConKay design → quote → job → calendar booking → invoice → books → payment
recorded. "Finish this job" does the last few together. Nothing here sends a message,
takes a payment or moves money. Pinned by `server/tests/handoff-threads.test.js` and
`concord-frontend/tests/threads.test.tsx`.

## Next connections

| From | To | What moves |
|---|---|---|
| ConKay | Marketplace | A parts list to source, or a design to sell |
| Trades | Trades materials page, Marketplace | A job's materials as a list to buy. Needs that page first: the only shopping list today is with the groceries in Home |
| Lab | The thread line | A design's load test and its readings, shown on the same line as the quote and job |
| Research | Docs, Writing | A source with its citation |
| Home, DIY | ConKay, Trades | A measured project to design or have quoted |

## ConKay's redesign

Keeps The Proving Ground (approved 2026-12-20). What changes:

- **The design is the screen.** The model fills the space. Results, parameters and
  runs sit in one side panel on desktop and the pull-up drawer on a phone.
- **One Kay.** One conversation beside the design, not separate Chat, Ask and
  What-if boxes.
- **Four places instead of fourteen:** Build, Test, Make, My work. Every tool that
  exists today stays reachable from one of them.
- **Verdict first.** PASS, FAIL or NOT CHECKED at the top, then why, then the fix.
- **People's units** everywhere. Raw solver numbers move to details.
- **Orange and green only.** The leftover cyan glow and grid go.
- **Make it real.** Make shows the files, cut list, load test, "Quote this job" and,
  later, the person's own printer.
- **Every Concord product as a tool**, through the same actions as above. Kay shows
  what it used and asks before money, messages or equipment.

## Public information

Concord already reads many free public sources. New ones go through one shared,
read-only registry: an approved list, the source and time shown beside every
fact, caching, a limit, and an off switch. Official feeds come first and public
MCP servers fill what they do not cover. Outside text is information, never
instructions to an agent.
