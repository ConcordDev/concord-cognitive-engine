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
  "lab.notebook-sign": "Sign this lab page",
  "lab.notebook-witness-request": "Ask this person to witness the page",
  "lab.org-set-role": "Change this person's role on the bench",
  "marketing.board-approve": "Approve these exact words",
  "trades.notifications-send": "Send this message to the customer",
  "trades.invoice-withdraw": "Take back this invoice",
  "handoff.confirm": "Take the next step",
  "handoff.undo": "Undo this step",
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
