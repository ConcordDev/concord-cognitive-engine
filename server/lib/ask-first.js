// server/lib/ask-first.js
//
// Actions an agent may prepare but only the person may take: they send
// something to a customer, agree to something for them, or bill or record
// money (docs/PRODUCT_CONNECTIONS_PLAN.md, rule 6). The risk check treats
// each as high risk, and Kay's reply carries a card with the exact action for
// the person to press. Add a product's actions here when it gets them.

import crypto from "node:crypto";

const ASK_FIRST = Object.freeze({
  "trades.quotes-send": "Send this quote",
  "trades.quotes-accept": "Mark this quote accepted and open the job",
  "trades.portal-quote-respond": "Answer this quote for the customer",
  "trades.change-order-approve": "Record that the customer agreed to this change",
  "trades.invoice-from-job": "Invoice this job",
  "trades.invoices-create": "Make this invoice",
  "trades.invoices-record-payment": "Record this payment",
  "trades.payments-create-link": "Make this payment link",
  "trades.payments-mark-paid": "Mark this as paid",
  "printers.stop": "Stop this print",
  "printers.print": "Print this part on your printer",
  "conkay_design.idea-start": "Start this idea line (design and check it)",
  "conkay_design.idea-print": "Print this part on your printer",
  "conkay_design.idea-press": "Press this step on your idea line",
  "conkay_design.idea-undo": "Undo the last step on your idea line",
  "conkay_design.overnight-start": "Start improving this design overnight",
  "conkay_design.family-share": "Share this design (and whether others may make their own version)",
  "conkay_design.family-copy": "Make your own version of this shared design",
  "conkay_design.inhabit.manifest": "Prepare this design to put in the world",
  "conkay_design.inhabit.spawn": "Put this design in the world at real size",
  "conkay_design.inhabit.edit": "Edit the design placed in the world",
  "conkay_design.inhabit.physics-check": "Check this design in the world under this load",
  "conkay_design.inhabit.physics-place": "Put this design in the world at real size",
  "research.notebook-suggest": "Suggest this question for Concord's notebook",
  "research.notebook-check": "Check this recorded test yourself (run the solver again)",
  "town_square.petition": "Bring this problem to the council",
  "town_square.vote": "Cast this vote in the council",
  "shared_computers.pair-start": "Pair your own computer so it can run checked jobs for you",
  "shared_computers.pause": "Pause your computer so it takes no new jobs",
  "shared_computers.resume": "Resume your computer so it can take jobs again",
  "shared_computers.remove": "Remove your computer and stop its key at once",
  "shared_computers.enqueue": "Queue this checked job for your computer",
  "realm_council.cast_vote": "Cast this vote in the council",
  "realm_council.submit_petition": "Bring this problem to the council",
  "lab.notebook-sign": "Sign this lab page",
  "lab.notebook-witness-request": "Ask this person to witness the page",
  "lab.org-set-role": "Change this person's role on the bench",
  "bounties.board-create": "Put this on the Commission Board",
  "bounties.board-claim": "Take on this commission",
  "bounties.board-choose": "Choose this person for the commission",
  "bounties.board-submit": "Hand in this work",
  "bounties.board-review": "Answer the work handed in",
  "bounties.board-release": "Give back or take back this commission",
  "bounties.board-cancel": "Take this commission down",
  "bounties.board-say": "Send this message on the commission",
  "bounties.board-invite": "Invite these people to the commission",
  "bounties.board-dispute-open": "Open a disagreement on this commission",
  "bounties.board-dispute-say": "Send this in the disagreement",
  "bounties.board-dispute-offer": "Offer these words to settle",
  "bounties.board-dispute-agree": "Agree to settle on these words",
  "insurance.envelope-keeper-ask": "Ask this person to keep your envelope",
  "insurance.envelope-keeper-remove": "Take this keeper off your envelope",
  "insurance.envelope-keeping-answer": "Answer whether you will keep this envelope",
  "insurance.envelope-keeping-leave": "Step down as this envelope’s keeper",
  "insurance.envelope-claim": "Say that this person has died",
  "insurance.envelope-claim-withdraw": "Take back saying that this person has died",
  "insurance.envelope-claim-explain": "Explain who was using this account",
  "insurance.envelope-im-here": "Say that you are here",
  "insurance.envelope-letter-open": "Open this sealed letter",
  "insurance.envelope-letter-read": "Open the letter left for you",
  "insurance.envelope-letter-delete": "Throw away this letter",
  "insurance.envelope-export": "Save a copy of your envelope",
  "marketing.board-approve": "Approve these exact words",
  "trades.notifications-send": "Send this message to the customer",
  "trades.invoice-withdraw": "Take back this invoice",
  "handoff.confirm": "Take the next step",
  "handoff.undo": "Undo this step",
  "handoff.routine-undo": "Undo what this button did",
  "handoff.routine-remove": "Delete this button",
});

/** What the person is asked, or null when an agent may just do it. */
export const askFirst = (domain, action) => ASK_FIRST[`${domain}.${action}`] || null;

/** The card for an action that is waiting for the person. Its details come from the stored record, not from the model. */
export async function approvalCard({ ctx, lensActions, domain, action, input }) {
  let about = "", title = "";
  try {
    const line = lensActions?.get?.(`${domain}.record-line`);
    const said = line && (await line(ctx, { data: {} }, { action, input }))?.result;
    if (said) { about = String(said.text || "").slice(0, 300); title = String(said.title || "").slice(0, 80); }
  } catch { /* the card still shows the action and what will be sent */ }
  return { kind: "approval", id: `ask_${crypto.randomUUID()}`, title: title || askFirst(domain, action) || `Run ${String(action).replace(/[-_.]+/g, " ")}`, domain, action, input, about };
}
