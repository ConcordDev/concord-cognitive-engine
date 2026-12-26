// server/lib/handoff/steps.js
//
// What one record can become next. Each step runs the action the receiving
// app already has, so its checks still decide; a step adds the link, a
// description of what will happen, and a way back.
//
//   from      the kind of record it starts at
//   ask       true when only the person may press it: it bills, records money
//             or speaks for a customer (rule 6)
//   fits      does it apply to this thread at all
//   stop      what is in the way, in words, or null
//   offer     may it be the one suggestion (default: yes)
//   fields    what to ask, already filled in with what Concord knows
//   does      what will happen, one line per app, before it happens
//   run       do it, and say what was `made`, or give a `proof` that reads the
//             records again; a step isn't reported done until that holds.
//             `back` is kept so `undo` can put things as they were
//   undo      absent when it cannot be taken back, and the person is told so
//   passed    why it is too late to undo, or null
//   across    it changes more than the app it starts in
//   when      the time it would put on the calendar, to hold against the person's house rules (rules.js)
//   chain     the steps this one takes in order, in place of run
//   node      the record it starts at, when it isn't the job's own of that kind
//
// These are the steps with something of their own to do. "Send to…", which
// works between any two apps, is in takers.js.

import { DAY, bookCurrency, cents, customers, dayText, eventDay, momentOf, usd, wallAt, wallText } from "./read.js";
import { sayTime } from "../events/box.js";
import { LIVE_COMMISSION, LIVE_EVENT, LIVE_JOB as LIVE, LIVE_TABLE, LIVE_TRAINING, LIVE_TRAVEL, LIVE_VIEWING } from "./passports.js";
import { TAKERS } from "./takers.js";
import { unpriced } from "../trades-design-quote.js";
import { billOf } from "../trades-job-flow.js";

const stop = (error, message) => Object.assign(new Error(message), { refusal: { ok: false, error, message } });
/** The record of this kind that the job on this thread runs through. */
const get = (t, kind) => t.work[kind]?.record || null;
/** An event as it would be from another start, as long as it was. */
const moved = (e, start) => ({ start, end: new Date(Date.parse(start) + (Date.parse(e.end) - Date.parse(e.start))).toISOString(), allDay: e.allDay, tz: e.tz });
/** The same time of day on another day. */
const movedTo = (e, day) => (e.allDay ? `${day}${String(e.start).slice(10)}` : momentOf(`${day}${wallAt(e.start, e.tz).slice(10)}`, e.tz));
const drifted = (t) => t.disagree.find((d) => d.id === "date");
const waitingChange = (j) => (j.changeOrders || []).find((o) => o.status === "draft");
const owed = (i) => cents(i.total - (i.amountPaid || 0));
function billSays(job, quote) {
  if (!quote) return "Makes the invoice from its quote";
  const changes = (job.changeOrders || []).filter((o) => o.status === "approved").length;
  return `Makes the invoice for ${usd(billOf(job, quote).total)}: the quote${changes ? ` and ${changes === 1 ? "the change" : `${changes} changes`} the customer agreed to` : ""}`;
}
async function addCustomer(call, name) {
  if (!String(name || "").trim()) throw stop("customer_required", "Pick a customer for this quote, or add one.");
  return (await call("trades", "customer-upsert", { name: String(name).trim().slice(0, 120) })).customer.id;
}
const HOURS = [1, 2, 3, 4, 6, 8];
/** The day to offer for a 9 AM start: today, or tomorrow once today's has gone. */
const nextMorning = (today, tz) => (wallAt(new Date().toISOString(), tz) >= `${today}T09:00` ? new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : today);

/** Day, start and length for a booking, checked. */
function bookingOf(input, job) {
  const date = String(input.date || job.scheduledFor?.slice(0, 10) || "");
  const hour = Number(input.hour ?? job.scheduledFor?.slice(11, 13) ?? 9);
  const length = Number(input.hours ?? (job.estimatedHours > 0 ? job.estimatedHours : 2));
  if (!DAY.test(date) || Number.isNaN(Date.parse(date))) throw stop("day_needed", "Pick a day for this job.");
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw stop("hour_needed", "Pick a start time.");
  if (!(length > 0 && length <= 24)) throw stop("length_needed", "A visit can be up to 24 hours.");
  return { date, hour, length, wall: `${date}T${String(hour).padStart(2, "0")}:00` };
}

/** An invoice's lines as the books take them. A credit, or a part of a cent, has no line there, so those become one line for the whole. */
function bookLines(invoice) {
  const net = cents(invoice.total - invoice.tax);
  const lines = invoice.lineItems.map((l) => ({ description: String(l.description || l.desc || "Work").slice(0, 200), qty: Number(l.qty) || 1, unitPrice: Number(l.unitPrice) || 0 }));
  const asIs = lines.length <= 100 && lines.every((l) => l.qty > 0 && l.unitPrice >= 0) && cents(lines.reduce((n, l) => n + cents(l.qty * l.unitPrice), 0)) === net;
  return asIs ? lines : [{ description: `Work on ${invoice.number}, changes included`, qty: 1, unitPrice: net }];
}
/** The tax rate the books would use. They keep a rate to a thousandth of a percent. */
const bookRate = (i) => Math.round((Number(i.taxRate) || 0) * 1000) / 1000;
function bookStop(i, userId) {
  const currency = bookCurrency(userId);
  if (currency && currency !== "USD") return `Your books are in ${currency} and this invoice is in USD. Add it in Accounting at the rate you used.`;
  if (!(i.total - i.tax > 0)) return "There's nothing to put in the books on this invoice.";
  return i.tax && cents(cents(i.total - i.tax) * bookRate(i) / 100) !== cents(i.tax) ? `${usd(i.tax)} of tax doesn't come to ${i.taxRate}% of this invoice, so the books would show a different total. Add it in Accounting instead.` : null;
}

async function payBooks({ call, tz }, booked, amount) {
  if (!(amount > 0)) return;
  await call("accounting", "invoice-mark-paid", { id: booked.id, amount: Math.min(amount, cents(booked.total - (booked.amountPaid || 0))), paidAt: wallAt(new Date().toISOString(), tz).slice(0, 10) });
}

/** The record on screen, when it is of this kind. */
const only = (kind) => (t) => (t.here.kind === kind ? t.here : null);
/** Every other day of a trip, starting the day after arriving. Four at most. */
const awayDays = (t, today) => { const out = []; for (let d = Date.parse(t.startDate) + 86_400_000; d < Date.parse(t.endDate) && out.length < 4; d += 2 * 86_400_000) { const day = new Date(d).toISOString().slice(0, 10); if (day >= today) out.push(day); } return out; };
const already = (t, kind) => t.graph.kids(t.here).some((n) => n.kind === kind);

export const STEPS = [
  {
    id: "quote-design", from: "conkay.design", app: "trades", makes: "Quote", label: "Quote this design",
    fits: (t) => !get(t, "trades.quote"),
    stop: (b) => (b.plan?.ir && b.report ? null : "This design isn't finished. Finish it in ConKay first."),
    fields: (b, { who }) => [
      { name: "customerId", label: "Customer", type: "select", options: customers(who.userId).map((c) => ({ value: c.id, label: c.name })), other: "customerName", otherLabel: "New customer", required: true },
      { name: "customerName", label: "New customer", type: "text", max: 120 },
    ],
    does: (b, input, { who }) => {
      const name = customers(who.userId).find((c) => c.id === input.customerId)?.name || String(input.customerName || "").trim();
      return [
        ...(name && !input.customerId ? [{ app: "trades", text: `Adds ${name} as a customer` }] : []),
        { app: "trades", text: `Drafts a quote${name ? ` for ${name}` : ""} with the design's parts and materials` },
        { app: "trades", text: "Leaves labour and any part ConKay can't price for you to fill in" },
      ];
    },
    run: async (b, input, { call }) => {
      const customerId = input.customerId || (await addCustomer(call, input.customerName));
      const { quote } = await call("trades", "quote-from-design", { buildId: b.id, customerId });
      return { made: `trades.quote:${quote.id}`, said: "Draft quote made. Fill in the prices left blank." };
    },
    undo: async ({ made }, { call }) => { await call("trades", "quotes-delete", { id: made.split(":")[1] }); return "The draft quote is gone. The design is untouched."; },
  },
  {
    id: "say-yes", from: "trades.quote", app: "trades", makes: "Job", label: "The customer said yes", ask: true,
    fits: (t) => ["draft", "sent"].includes(get(t, "trades.quote").status),
    stop: (q) => { const open = unpriced(q.lineItems); return open.length ? `Set a price for ${open.slice(0, 2).map((l) => l.desc).join(" and ")}${open.length > 2 ? ` and ${open.length - 2} more` : ""} first.` : null; },
    does: (q) => [{ app: "trades", text: `Marks the quote for ${usd(q.total)} as accepted` }, { app: "trades", text: "Opens the job, with everything you quoted on it" }],
    run: async (q, _i, { call }) => ({ made: `trades.job:${(await call("trades", "quotes-accept", { id: q.id })).job.id}`, said: "The job is open." }),
  },
  {
    id: "change-order", from: "trades.job", app: "trades", makes: "Change order", label: "Draft the change for the customer",
    fits: (t) => t.disagree.some((d) => d.id === "design") && LIVE(get(t, "trades.job")) && !waitingChange(get(t, "trades.job")),
    does: () => [{ app: "trades", text: "Drafts a change order with what the new design adds and takes off" }, { app: "trades", text: "What the customer agreed to stays as it is until they say yes" }],
    run: async (j, _i, { call }) => {
      const r = await call("trades", "change-order-from-design", { jobId: j.id });
      return { made: null, proof: (t) => !r.changeOrder || !!waitingChange(get(t, "trades.job")), said: r.changeOrder ? `Change ${r.changeOrder.number} is drafted. It's waiting for the customer's yes or no.` : "The change makes no difference to the parts or the price." };
    },
  },
  {
    id: "calendar-follows-job", from: "trades.job", app: "calendar", label: "Move it in your calendar",
    fits: (t) => t.disagree.some((d) => d.id === "time"),
    when: (j, _i, { thread, tz }) => moved(get(thread, "calendar.event"), momentOf(j.scheduledFor, get(thread, "calendar.event").tz || tz)),
    does: (j) => [{ app: "calendar", text: `Moves the booking to ${wallText(j.scheduledFor)}` }],
    run: async (j, _i, { call, thread, tz }) => {
      const e = get(thread, "calendar.event"), zone = e.tz || tz, start = momentOf(j.scheduledFor, zone);
      const back = { id: e.id, start: e.start, end: e.end };
      await call("calendar", "events-update", { id: e.id, start, end: new Date(Date.parse(start) + (Date.parse(e.end) - Date.parse(e.start))).toISOString() });
      return { made: null, proof: (t) => !t.disagree.some((d) => d.id === "time"), back, said: `Your calendar now says ${wallText(j.scheduledFor)}.` };
    },
    undo: async ({ back }, { call }) => { await call("calendar", "events-update", back); return "The booking is back where it was in your calendar."; },
  },
  {
    id: "job-follows-calendar", from: "trades.job", app: "trades", label: "Move the job instead", offer: () => false,
    fits: (t) => t.disagree.some((d) => d.fixes.includes("job-follows-calendar")),
    does: (j, _i, { thread }) => { const e = get(thread, "calendar.event"); return [{ app: "trades", text: `Moves the job to ${wallText(wallAt(e.start, e.tz))}` }]; },
    run: async (j, _i, { call, thread }) => {
      const e = get(thread, "calendar.event"), wall = wallAt(e.start, e.tz), back = { jobId: j.id, date: j.scheduledFor.slice(0, 10), slot: Number(j.scheduledFor.slice(11, 13)) };
      await call("trades", "schedule-set", { jobId: j.id, date: wall.slice(0, 10), slot: Number(wall.slice(11, 13)) });
      return { made: null, proof: (t) => !t.disagree.some((d) => d.id === "time"), back, said: `The job now says ${wallText(wall)}.` };
    },
    undo: async ({ back }, { call }) => { await call("trades", "schedule-set", back); return "The job is back at its old time."; },
  },
  {
    id: "calendar-follows", app: "calendar", label: "Move it in your calendar",
    node: (t) => t.line.find((n) => n.ref === drifted(t)?.between[1]),
    fits: (t) => !!drifted(t),
    when: (e, _i, { thread }) => moved(e, movedTo(e, drifted(thread).day)),
    does: (e, _i, { thread }) => [{ app: "calendar", text: `Moves "${e.title}" to ${dayText(drifted(thread).day)}` }],
    run: async (e, _i, { call, thread }) => {
      const { day, between } = drifted(thread), back = { id: e.id, start: e.start, end: e.end }, { start, end } = moved(e, movedTo(e, day));
      await call("calendar", "events-update", { id: e.id, start, end });
      return { made: null, proof: (t) => { const now = t.line.find((n) => n.ref === between[1]); return !!now && eventDay(now.record) === day; }, back, said: `Your calendar now says ${dayText(day)}.` };
    },
    undo: async ({ back }, { call }) => { await call("calendar", "events-update", back); return "It's back where it was in your calendar."; },
  },
  {
    id: "book-job", from: "trades.job", app: "calendar", makes: "Booking", label: "Put it on your calendar",
    fits: (t) => LIVE(get(t, "trades.job")) && !get(t, "calendar.event"),
    fields: (j, { today, tz }) => [
      { name: "date", label: "Day", type: "date", required: true, value: j.scheduledFor?.slice(0, 10) || nextMorning(today, tz) },
      { name: "hour", label: "Start", type: "hour", required: true, value: Number(j.scheduledFor?.slice(11, 13) || 9) },
      { name: "hours", label: "How long", type: "select", value: j.estimatedHours > 0 ? j.estimatedHours : 2, options: [...new Set([...HOURS, ...(j.estimatedHours > 0 ? [j.estimatedHours] : [])])].sort((a, b) => a - b).map((h) => ({ value: h, label: h === 1 ? "1 hour" : `${h} hours` })) },
    ],
    when: (j, input, { tz }) => { const b = bookingOf(input, j), start = momentOf(b.wall, tz); return { start, end: new Date(Date.parse(start) + b.length * 3_600_000).toISOString(), tz }; },
    does: (j, input) => { const b = bookingOf(input, j); return [{ app: "calendar", text: `Adds "${j.description}" on ${wallText(b.wall)}` }, ...(j.scheduledFor?.slice(0, 16) === b.wall ? [] : [{ app: "trades", text: `Books ${j.number} for the same time` }])]; },
    run: async (j, input, { call, tz, zoneKnown }) => {
      const b = bookingOf(input, j), start = momentOf(b.wall, tz);
      if (!zoneKnown) throw stop("zone_needed", 'Say which time zone the visit is in: tz, such as "America/Chicago".');
      const back = { jobId: j.id, scheduledFor: j.scheduledFor || null };
      const booked = j.scheduledFor?.slice(0, 16) !== b.wall;
      const { event } = await call("calendar", "events-create", {
        title: j.customerName ? `${j.description} (${j.customerName})` : j.description, description: [j.number, j.notes].filter(Boolean).join("\n"), location: j.desk?.address || "",
        start, end: new Date(Date.parse(start) + b.length * 3_600_000).toISOString(), tz, source: { product: "trades", kind: "job", id: j.id },
      });
      if (booked) await call("trades", "schedule-set", { jobId: j.id, date: b.date, slot: b.hour });
      return { made: `calendar.event:${event.id}`, back: booked ? back : { jobId: j.id }, said: `Booked for ${wallText(b.wall)}.` };
    },
    undo: async ({ made, back }, { call }) => {
      await call("calendar", "events-delete", { id: made.split(":")[1] });
      if ("scheduledFor" in back) await call("trades", "schedule-clear", { jobId: back.jobId, scheduledFor: back.scheduledFor });
      return "Off your calendar. It's in the calendar's bin if you want it back.";
    },
  },
  {
    id: "finish-job", from: "trades.job", app: "trades", label: "Mark the work done",
    fits: (t) => LIVE(get(t, "trades.job")),
    offer: (j, { today }) => !!j.scheduledFor && j.scheduledFor.slice(0, 10) <= today,
    does: (j) => [{ app: "trades", text: `Marks ${j.number} completed` }],
    run: async (j, _i, { call }) => { const back = { id: j.id, status: j.status }; await call("trades", "job-update-status", { id: j.id, status: "completed" }); return { made: null, proof: (t) => get(t, "trades.job").status === "completed", back, said: "Work done. It's ready to bill." }; },
    passed: (t) => (get(t, "trades.job").status === "completed" ? null : "This job has moved on since. Undo its invoice first."),
    undo: async ({ back }, { call }) => { await call("trades", "job-update-status", back); return "The job is open again."; },
  },
  {
    id: "bill-job", from: "trades.job", app: "trades", makes: "Invoice", label: "Bill it", ask: true,
    fits: (t) => get(t, "trades.job").status === "completed" && !get(t, "trades.invoice"),
    stop: (j) => { const o = waitingChange(j); return o ? `Change ${o.number} is still waiting for the customer's yes or no.` : null; },
    fields: (j) => [
      ...(j.quoteId ? [] : [{ name: "amount", label: "Amount", type: "money", required: true, value: j.desk?.value > 0 ? j.desk.value : null }]),
      { name: "dueDate", label: "Due (optional)", type: "date" },
    ],
    does: (j, input, { thread }) => [
      { app: "trades", text: j.quoteId ? billSays(j, get(thread, "trades.quote")) : `Makes an invoice${Number(input.amount) > 0 ? ` for ${usd(input.amount)}` : ""} to ${j.customerName}` },
      { app: "trades", text: "Nothing is sent and no money moves" },
    ],
    run: async (j, input, { call }) => {
      const dueDate = input.dueDate || undefined;
      let invoice;
      if (j.quoteId) ({ invoice } = await call("trades", "invoice-from-job", { jobId: j.id, dueDate }));
      else {
        const amount = cents(input.amount);
        if (!(amount > 0)) throw stop("amount_needed", "Enter what this job costs.");
        if (dueDate && (!DAY.test(dueDate) || Number.isNaN(Date.parse(dueDate)))) throw stop("invalid_due_date", "Pick a due date.");
        ({ invoice } = await call("trades", "invoices-create", { customerName: j.customerName, jobId: j.id, dueDate, lineItems: [{ description: j.description, qty: 1, unitPrice: amount }] }));
        await call("trades", "job-update-status", { id: j.id, status: "invoiced" });
      }
      return { made: `trades.invoice:${invoice.id}`, said: `${invoice.number} is made for ${usd(invoice.total)}.` };
    },
    undo: async ({ made }, { call }) => { await call("trades", "invoice-withdraw", { id: made.split(":")[1] }); return "The invoice is withdrawn. The job is ready to bill again."; },
  },
  {
    // The whole finish in one press. Each part is its own step, checked again when its turn comes, and undone on its own.
    id: "wrap-up", from: "trades.job", app: "trades", label: "Finish this job", ask: true, offer: () => false,
    chain: ["finish-job", "bill-job", "keep-books"], across: () => true,
    fits: (t) => !["invoiced", "cancelled"].includes(get(t, "trades.job").status) && !get(t, "trades.invoice"),
    stop: (j, env) => stepById("bill-job").stop(j, env),
    fields: (j, env) => stepById("bill-job").fields(j, env),
    does: (j, input, env) => [
      ...(LIVE(j) ? stepById("finish-job").does(j, input, env) : []),
      ...stepById("bill-job").does(j, input, env).slice(0, 1),
      { app: "accounting", text: "Puts that invoice in your books, with any sales tax set aside" },
      { app: "trades", text: "Nothing is sent and no money moves" },
    ],
  },
  {
    id: "keep-books", from: "trades.invoice", app: "accounting", makes: "In your books", label: "Put it in your books", ask: true,
    fits: (t) => !get(t, "accounting.invoice"),
    stop: (i, { who }) => bookStop(i, who.userId),
    does: (i) => [
      { app: "accounting", text: `Adds ${usd(i.total - i.tax)} of income from ${i.customerName}` },
      ...(i.tax > 0 ? [{ app: "accounting", text: `Sets aside ${usd(i.tax)} of sales tax at ${i.taxRate}%` }] : []),
      ...(i.amountPaid > 0 ? [{ app: "accounting", text: `Records the ${usd(i.amountPaid)} already paid` }] : []),
    ],
    run: async (i, _x, ctx) => {
      const { call, tz } = ctx;
      let taxCodeId;
      if (i.tax > 0) {
        const { taxCodes } = await call("accounting", "tax-code-list", {});
        taxCodeId = (taxCodes.find((c) => c.rate === bookRate(i)) || (await call("accounting", "tax-code-create", { name: "Sales tax", rate: bookRate(i) })).taxCode).id;
      }
      const issuedAt = wallAt(i.createdAt, tz).slice(0, 10);
      const { invoice } = await call("accounting", "invoice-create", {
        customerName: i.customerName, lines: bookLines(i), taxCodeId, issuedAt, dueAt: i.dueDate && i.dueDate >= issuedAt ? i.dueDate : issuedAt,
        notes: `${i.number} in Trades`, source: { product: "trades", kind: "invoice", id: i.id },
      });
      const made = `accounting.invoice:${invoice.id}`;
      try { await payBooks(ctx, invoice, cents(i.amountPaid)); } catch (e) { return { made, said: `${usd(i.total)} is in your books, but the payment isn't: ${e.message}` }; }
      return { made, said: `${usd(i.total)} is in your books.` };
    },
    undo: async ({ made }, { call }) => { await call("accounting", "invoice-void", { id: made.split(":")[1], reason: "Taken back out from the thread" }); return "Taken back out. The books show the entry and its reversal."; },
  },
  {
    id: "books-catch-up", from: "trades.invoice", app: "accounting", label: "Record it in your books", ask: true,
    fits: (t) => t.disagree.some((d) => d.fixes.includes("books-catch-up")),
    does: (i, _x, { thread }) => { const b = get(thread, "accounting.invoice"); return [{ app: "accounting", text: `Records ${usd(i.amountPaid - (b.amountPaid || 0))} received from ${i.customerName}` }]; },
    run: async (i, _x, ctx) => { const b = get(ctx.thread, "accounting.invoice"), amount = cents(i.amountPaid - (b.amountPaid || 0)); await payBooks(ctx, b, amount); return { made: null, proof: (t) => !t.disagree.some((d) => d.id === "paid"), said: `${usd(amount)} recorded in your books.` }; },
  },
  {
    id: "get-paid", from: "trades.invoice", app: "trades", label: "Record a payment", ask: true,
    fits: (t) => owed(get(t, "trades.invoice")) > 0,
    offer: (_i, { thread }) => !!get(thread, "accounting.invoice"), across: (t) => !!get(t, "accounting.invoice"),
    fields: (i) => [
      { name: "amount", label: "Amount", type: "money", required: true, value: owed(i) },
      { name: "method", label: "Paid by", type: "select", value: "cash", options: [["cash", "Cash"], ["check", "Check"], ["ach", "Bank transfer"], ["card", "Card"]].map(([value, label]) => ({ value, label })) },
    ],
    does: (i, input, { thread }) => {
      const amount = input.amount === undefined ? owed(i) : cents(input.amount);
      return [{ app: "trades", text: `Records ${usd(amount)} on ${i.number}` }, ...(get(thread, "accounting.invoice") ? [{ app: "accounting", text: "Records the same money received in your books" }] : [])];
    },
    run: async (i, input, ctx) => {
      const amount = input.amount === undefined ? owed(i) : cents(input.amount), booked = get(ctx.thread, "accounting.invoice");
      if (!(amount > 0 && amount <= owed(i))) throw stop("amount_needed", `Enter an amount up to the ${usd(owed(i))} still owed.`);
      const want = cents((i.amountPaid || 0) + amount), proof = (t) => cents(get(t, "trades.invoice").amountPaid) === want;
      await ctx.call("trades", "invoices-record-payment", { id: i.id, amount, method: input.method });
      if (!booked) return { made: null, proof, said: `${usd(amount)} recorded.` };
      // The payment is already on the invoice. If the books refuse, the thread shows the two disagree and offers to settle it.
      try { await payBooks(ctx, booked, amount); } catch (e) { return { made: null, proof, said: `${usd(amount)} recorded in Trades. Your books didn't take it: ${e.message}` }; }
      return { made: null, proof, said: `${usd(amount)} recorded in Trades and in your books.` };
    },
  },
  // These three press the button the app itself has, so a day or a task is never added twice.
  {
    id: "viewing-calendar", from: "realestate.viewing", app: "calendar", makes: "Booking", label: "Put this viewing on your calendar",
    node: only("realestate.viewing"), fits: (t) => LIVE_VIEWING(t.here.record) && !already(t, "calendar.event"),
    offer: (v, { today }) => v.date >= today,
    does: (v) => [{ app: "calendar", text: `Adds the viewing on ${v.time ? wallText(`${v.date}T${v.time}`) : dayText(v.date)}` }, { app: "realestate", text: "The agent isn't contacted. Agree the time with them yourself" }],
    run: async (v, _i, { call, tz, zoneKnown }) => {
      if (!zoneKnown) throw stop("zone_needed", 'Say which time zone this is in: tz, such as "America/Chicago".');
      const { viewing } = await call("realestate", "viewing-confirm", { id: v.id, tz });
      return { made: `calendar.event:${viewing.calendarEventId}`, said: `The viewing is in your calendar for ${dayText(viewing.date)}.` };
    },
    undo: async ({ on }, { call }) => { await call("realestate", "viewing-confirm", { id: on.split(":")[1], remove: true }); return "Off your calendar. The viewing is still planned in Real Estate."; },
  },
  {
    id: "table-calendar", from: "restaurant.booking", app: "calendar", makes: "Booking", label: "Put this table on your calendar",
    node: only("restaurant.booking"), fits: (t) => LIVE_TABLE(t.here.record) && !already(t, "calendar.event"),
    stop: (b) => (b.status === "accepted" ? null : "Accept the booking first."),
    offer: (b, { today }) => b.date >= today,
    does: (b) => [{ app: "calendar", text: `Adds ${b.guest}'s table on ${wallText(`${b.date}T${b.time}`)}` }, { app: "restaurant", text: "The guest isn't told" }],
    run: async (b, _i, { call, tz, zoneKnown }) => {
      if (!zoneKnown) throw stop("zone_needed", 'Say which time zone this is in: tz, such as "America/Chicago".');
      const r = await call("food", "pass-booking-calendar", { bookingId: b.id, tz });
      if (!r.calendarConfirmed) throw stop("calendar_refused", r.note);
      return { made: `calendar.event:${r.eventId}`, said: `${b.guest}'s table is in your calendar for ${dayText(b.date)}.` };
    },
    undo: async ({ on }, { call }) => { await call("food", "pass-booking-calendar", { bookingId: on.split(":")[1], remove: true }); return "Off your calendar. The booking is still in your book."; },
  },
  {
    id: "trip-calendar", from: "travel.trip", app: "calendar", makes: "Booking", label: "Block these days on your calendar",
    node: only("travel.trip"), fits: (t) => !!t.here.record.startDate && !already(t, "calendar.event"),
    offer: (t, { today }) => t.endDate >= today,
    does: (t) => [{ app: "calendar", text: `Marks ${dayText(t.startDate)} to ${dayText(t.endDate)} as ${t.name}` }],
    run: async (t, _i, { call }) => { const r = await call("travel", "trunk-calendar", { tripId: t.id }); return { made: `calendar.event:${r.eventId}`, said: `${t.name} is on your calendar.` }; },
    undo: async ({ on }, { call }) => { await call("travel", "trunk-calendar", { tripId: on.split(":")[1], remove: true }); return "Off your calendar. The trip is still in Travel."; },
  },
  {
    id: "travel-calendar", from: "travel.booking", app: "calendar", makes: "Booking", label: "Put this on your calendar",
    node: only("travel.booking"), fits: (t) => LIVE_TRAVEL(t.here.record) && !already(t, "calendar.event"),
    offer: (b, { today }) => b.date >= today,
    does: (b) => [{ app: "calendar", text: `Adds it on ${dayText(b.date)}, at the clock where it happens` }],
    run: async (b, _i, { call, tz }) => { const r = await call("travel", "trunk-booking-calendar", { tripId: b.tripId, id: b.id, tz }); return { made: `calendar.event:${r.eventId}`, said: r.note, back: { tripId: b.tripId, id: b.id } }; },
    undo: async ({ back }, { call }) => { await call("travel", "trunk-booking-calendar", { ...back, remove: true }); return "Off your calendar. The booking is still in Travel."; },
  },
  {
    id: "event-calendar", from: "events.event", app: "calendar", makes: "Booking", label: "Put it on your calendar",
    node: only("events.event"), fits: (t) => LIVE_EVENT(t.here.record) && !already(t, "calendar.event"),
    offer: (e, { today }) => e.date.slice(0, 10) >= today,
    does: (e) => [{ app: "calendar", text: `Adds ${e.name} on ${dayText(e.date.slice(0, 10))}` }, { app: "events", text: "Guests aren't told" }],
    run: async (e, _i, { call }) => { const r = await call("events", "box-calendar", { eventId: e.id }); return { made: `calendar.event:${r.eventId}`, said: `${e.name} is on your calendar.` }; },
    undo: async ({ on }, { call }) => { await call("events", "box-calendar", { eventId: on.split(":")[1], remove: true }); return "Off your calendar. The event is still in Events."; },
  },
  {
    id: "training-calendar", from: "fitness.day", app: "calendar", makes: "Booking", label: "Put it on your calendar",
    node: only("fitness.day"), fits: (t) => LIVE_TRAINING(t.here.record) && !already(t, "calendar.event"),
    offer: (d, { today }) => d.date >= today,
    fields: () => [{ name: "time", label: "What time", type: "select", value: "", options: [{ value: "", label: "All day" }, ...Array.from({ length: 18 }, (_, i) => i + 5).map((h) => ({ value: `${String(h).padStart(2, "0")}:00`, label: `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}` }))] }],
    does: (d, input) => [{ app: "calendar", text: `Adds ${d.title || "Training"} on ${dayText(d.date)}${input?.time ? ` at ${sayTime(input.time)}` : ", all day"}` }],
    run: async (d, input, { call, tz }) => { const r = await call("fitness", "floor-plan-calendar", { id: d.id, tz, ...(input?.time ? { time: input.time } : {}) }); return { made: `calendar.event:${r.eventId}`, said: r.note }; },
    undo: async ({ on }, { call }) => (await call("fitness", "floor-plan-calendar", { id: on.split(":")[1], remove: true })).note,
  },
  {
    id: "trip-training", from: "travel.trip", app: "fitness", makes: "Planned day", label: "Keep training while you're away",
    node: only("travel.trip"), fits: (t) => !!t.here.record.startDate && !!t.here.record.endDate && !already(t, "fitness.day"),
    offer: (t, { today }) => t.endDate > today && awayDays(t, today).length > 0,
    does: (t, _i, { today }) => [{ app: "fitness", text: `Plans the no-equipment workout for ${awayDays(t, today).map(dayText).join(", ")}` }],
    run: async (t, _i, { call, today }) => {
      const ids = []; for (const date of awayDays(t, today)) ids.push((await call("fitness", "floor-plan-day-save", { date, kind: "lift", routineId: "starter-home", source: `travel.trip:${t.id}`, note: `While you're away: ${t.name}` })).planDayId);
      return { made: `fitness.day:${ids[0]}`, said: `${ids.length === 1 ? "One session that needs" : `${ids.length} sessions that need`} no equipment ${ids.length === 1 ? "is" : "are"} in your plan.`, back: { ids } };
    },
    undo: async ({ back }, { call }) => { for (const id of back.ids) await call("fitness", "floor-plan-day-delete", { id }).catch(() => null); return "Out of your plan again. The trip hasn't changed."; },
  },
  {
    id: "commission-calendar", from: "bounties.commission", app: "calendar", makes: "Booking", label: "Put the date on your calendar",
    node: only("bounties.commission"), fits: (t) => LIVE_COMMISSION(t.here.record) && !!t.here.record.due && !already(t, "calendar.event"),
    does: (c) => [{ app: "calendar", text: `Adds "${c.title}" on ${dayText(c.due)}, all day` }],
    run: async (c, _i, { call, who }) => { const r = await call("bounties", "board-to-calendar", { id: c.id }); return { made: r.commission && `calendar.event:${c.made.calendar[who.userId]}`, said: `It's in your calendar for ${dayText(c.due)}.` }; },
    undo: async ({ on }, { call }) => { await call("bounties", "board-to-calendar", { id: on.split(":")[1], remove: true }); return "Off your calendar."; },
  },
  {
    id: "commission-task", from: "bounties.commission", app: "projects", makes: "Task", label: "Make it a task",
    node: only("bounties.commission"), fits: (t) => LIVE_COMMISSION(t.here.record) && !already(t, "projects.task"), offer: () => false,
    does: (c) => [{ app: "projects", text: `Adds "${c.title}" to your Commissions project${c.due ? `, due ${dayText(c.due)}` : ""}` }],
    run: async (c, _i, { call }) => { const { task } = await call("bounties", "board-send-to-projects", { id: c.id }); return { made: `projects.task:${task.id}`, said: `${task.ref} is in ${task.project}.` }; },
    undo: async ({ on }, { call }) => { await call("bounties", "board-send-to-projects", { id: on.split(":")[1], remove: true }); return "The task is gone."; },
  },
  {
    // One idea, whole business (wild sweep F3): a checked design can have its
    // launch drafted on the Marketing board from its own thread. Draft only —
    // nothing is sent and nothing is published. A design that has not passed
    // the checks we ran does not get launch words.
    id: "launch-draft", from: "conkay.design", app: "marketing", makes: "Campaign", label: "Draft the launch",
    offer: () => false, // there when asked for; never the suggestion over the work itself
    fits: (t) => t.here.kind === "conkay.design" && !get(t, "marketing.campaign"),
    stop: (b) => {
      const questions = (b.plan?.questions || []).filter((q) => q.blocking);
      if (questions.length) {
        return `ConKay needs an answer before it can check this design: ${questions.map((q) => q.text || q.question).filter(Boolean).join(" ")} Answer in ConKay first.`;
      }
      return b.report?.verdict === "passes_checked" ? null
        : "This design has not passed the checks we ran, so it doesn't get launch words yet. Finish it in ConKay first.";
    },
    does: (b) => [
      { app: "marketing", text: `Drafts launch words for ${b.plan?.ir?.design?.name || "this design"} on your board` },
      { app: "marketing", text: "Nothing is sent and nothing is published" },
    ],
    run: async (b, _i, { call }) => {
      const name = b.plan?.ir?.design?.name || "This design";
      const { campaign } = await call("marketing", "board-campaign-create", {
        name: `${name} launch`.slice(0, 120), goal: `Tell people about ${name}`.slice(0, 300),
        source: { product: "conkay", kind: "design", id: b.id } });
      try {
        await call("marketing", "board-piece-save", { campaignId: campaign.id, channel: "other",
          title: `Meet ${name}`.slice(0, 160), origin: "generated_draft",
          body: `Meet ${name}. It was designed and checked in ConKay. More soon.` });
      } catch (e) {
        // No orphan campaign with no undo record: take back the campaign
        // this run just created, then surface the original failure. If
        // even the cleanup fails, name the kept campaign in the refusal.
        try {
          await call("marketing", "board-campaign-delete", { campaignId: campaign.id });
        } catch {
          const refusal = e?.refusal || { error: "refused", message: e.message };
          throw stop(refusal.error || "refused",
            `${refusal.message} The empty launch campaign ${campaign.id} is kept on your Marketing board — delete it there or add words to it.`);
        }
        throw e;
      }
      return { made: `marketing.campaign:${campaign.id}`, said: "Launch words are drafted. Nothing has been sent or published." };
    },
    undo: async ({ made }, { call }) => { await call("marketing", "board-campaign-delete", { campaignId: made.split(":")[1] }); return "The launch draft is gone. Nothing was ever sent."; },
  },
];

/** Where a step of our own takes a record into an app, in place of the general way in. */
export const OWN_WAY = { "conkay.design": { trades: "quote-design", marketing: "launch-draft" }, "trades.job": { calendar: "book-job" }, "trades.invoice": { accounting: "keep-books" }, "realestate.viewing": { calendar: "viewing-calendar" }, "bounties.commission": { calendar: "commission-calendar", projects: "commission-task" } };

const ALL = [...STEPS, ...TAKERS];
export const STEP_IDS = ALL.map((s) => s.id);
export const stepById = (id) => ALL.find((s) => s.id === id) || null;
export { stop as refusal };
