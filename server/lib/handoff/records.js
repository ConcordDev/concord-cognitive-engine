// server/lib/handoff/records.js
//
// The records a thread runs through, and how each one points at the one it
// came from (docs/PRODUCT_CONNECTIONS_PLAN.md, rule 2). Everything here only
// reads: the records stay in the app that owns them, so a thread shows work
// made long before threads existed and can never disagree with the app.
//
// A record is named by a ref, "trades.job:job_abc".

import { loadBuild, listBuilds } from "../conkay/build/index.js";
import { agreed } from "../trades-job-flow.js";
import { fingerprint, unpriced } from "../trades-design-quote.js";

export const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const usd = (n) => cents(n).toLocaleString("en-US", { style: "currency", currency: "USD" });

const lens = (name) => globalThis._concordSTATE?.[name];
const rows = (store, userId) => { const v = store?.get?.(userId); return v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : []; };
const trades = (name, userId) => rows(lens("tradesLens")?.[name], userId);
export const events = (userId) => rows(lens("calendarLens")?.events, userId).filter((e) => !e.deletedAt);
export const bookInvoices = (userId) => rows(lens("accountingLens")?.invoices, userId).filter((i) => i.status !== "void");
export const bookCurrency = (userId) => lens("accountingLens")?.daybookSettings?.get?.(userId)?.currency || null;
export const customers = (userId) => trades("customers", userId);

/** "2027-01-05T09:00" as people read it. The stored time is the job's own wall clock, so no zone is applied. */
export function wallText(wall) {
  const d = new Date(`${String(wall).slice(0, 16)}:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", ...(d.getUTCMinutes() ? { minute: "2-digit" } : {}) });
}

/** The wall clock in `tz` at a moment, as "2027-01-05T09:00". */
export function wallAt(iso, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** The moment a wall clock in `tz` reads `wall`. */
export function momentOf(wall, tz) {
  const want = Date.parse(`${wall.slice(0, 16)}:00Z`);
  let at = want;
  // Twice, because the first guess can land on the other side of a clock change.
  for (let i = 0; i < 2; i++) at += want - Date.parse(`${wallAt(new Date(at).toISOString(), tz)}:00Z`);
  return new Date(at).toISOString();
}

const link = (product, kind, id) => (id ? `${product}.${kind}:${id}` : null);
const sourceRef = (r) => (r?.source?.product ? link(r.source.product, r.source.kind, r.source.id) : null);
const LIVE_JOB = (j) => !["completed", "invoiced", "cancelled"].includes(j.status);
const JOB_SAYS = { completed: "Work done", invoiced: "Billed", cancelled: "Cancelled" };
const notChecked = (d) => (d && !d.ready ? `ConKay: ${d.headline}` : null);

/**
 * Each kind of record. `find` returns the stored record of this person or
 * null; `from` names what it was made from; `made` lists what was made from
 * it; `view` is what the thread shows.
 */
export const KINDS = {
  "conkay.design": {
    app: "conkay", name: "Design",
    find: (id, { db, userId }) => loadBuild(db, id, userId),
    from: () => null,
    made: (b, { userId }) => trades("quotes", userId).filter((q) => q.design?.id === b.id).map((q) => link("trades", "quote", q.id)),
    view: (b) => ({
      title: b.plan?.ir?.design?.name || b.brief.slice(0, 80), at: new Date(b.createdAt * 1000).toISOString(),
      status: b.report?.verdict === "passes_checked" ? "Checks pass" : b.report ? b.report.headline : "Not finished", state: b.report?.verdict === "passes_checked" ? "done" : "live",
      href: `/lenses/conkay?build=${encodeURIComponent(b.id)}`,
      warning: b.report && b.report.verdict !== "passes_checked" ? `ConKay: ${b.report.headline}` : null,
    }),
  },
  "trades.quote": {
    app: "trades", name: "Quote",
    find: (id, { userId }) => trades("quotes", userId).find((q) => q.id === id) || null,
    from: (q) => (q.design?.product === "conkay" ? link("conkay", "design", q.design.id) : null),
    made: (q) => [link("trades", "job", q.jobId)].filter(Boolean),
    view: (q, { userId }) => ({
      title: q.title, who: customers(userId).find((c) => c.id === q.customerId)?.name || "", amount: q.total, at: q.createdAt,
      status: q.status === "accepted" ? "Customer said yes" : q.status === "rejected" ? "Turned down" : unpriced(q.lineItems).length ? "Needs prices" : q.status === "sent" ? "Sent" : "Draft",
      state: q.status === "accepted" ? "done" : q.status === "rejected" ? "off" : "live",
      href: `/lenses/trades?room=quote&quote=${encodeURIComponent(q.id)}`, warning: notChecked(q.design),
    }),
  },
  "trades.job": {
    app: "trades", name: "Job",
    find: (id, { userId }) => trades("jobs", userId).find((j) => j.id === id) || null,
    from: (j) => link("trades", "quote", j.quoteId),
    made: (j, { userId }) => [
      ...events(userId).filter((e) => sourceRef(e) === link("trades", "job", j.id)).map((e) => link("calendar", "event", e.id)),
      ...trades("invoices", userId).filter((i) => i.jobId === j.id).map((i) => link("trades", "invoice", i.id)),
    ],
    view: (j) => ({
      title: j.description, who: j.customerName, at: j.createdAt, number: j.number,
      status: JOB_SAYS[j.status] || (j.scheduledFor ? `Booked for ${wallText(j.scheduledFor)}` : "Not booked"),
      state: j.status === "cancelled" ? "off" : LIVE_JOB(j) ? "live" : "done",
      href: `/lenses/trades?room=onsite&quote=${encodeURIComponent(j.id)}`, warning: notChecked(j.design),
    }),
  },
  "calendar.event": {
    app: "calendar", name: "Booking",
    find: (id, { userId }) => events(userId).find((e) => e.id === id) || null,
    from: sourceRef,
    made: () => [],
    view: (e) => ({
      title: e.title, at: e.createdAt, status: e.allDay ? e.start.slice(0, 10) : wallText(wallAt(e.start, e.tz)),
      state: new Date(e.end) < new Date() ? "done" : "live", href: `/lenses/calendar?event=${encodeURIComponent(e.id)}&day=${wallAt(e.start, e.tz).slice(0, 10)}`,
    }),
  },
  "trades.invoice": {
    app: "trades", name: "Invoice",
    find: (id, { userId }) => trades("invoices", userId).find((i) => i.id === id) || null,
    from: (i) => link("trades", "job", i.jobId),
    made: (i, { userId }) => bookInvoices(userId).filter((b) => sourceRef(b) === link("trades", "invoice", i.id)).map((b) => link("accounting", "invoice", b.id)),
    view: (i) => ({
      title: i.number, who: i.customerName, amount: i.total, at: i.createdAt,
      status: i.status === "paid" ? "Paid" : i.amountPaid > 0 ? `${usd(i.total - i.amountPaid)} still owed` : "Waiting to be paid", state: i.status === "paid" ? "done" : "live",
      href: `/lenses/trades?room=invoice&quote=${encodeURIComponent(i.jobId || "")}`, warning: notChecked(i.design),
    }),
  },
  "accounting.invoice": {
    app: "accounting", name: "In your books",
    find: (id, { userId }) => bookInvoices(userId).find((i) => i.id === id) || null,
    from: sourceRef,
    made: () => [],
    view: (i) => ({
      title: i.number, who: i.customerName, amount: i.total, at: i.journalEntryId ? `${i.issuedAt}T12:00:00.000Z` : null,
      status: i.status === "paid" ? "Paid" : i.amountPaid > 0 ? "Part paid" : i.status === "credited" ? "Credited" : "Owed to you", state: i.status === "open" ? "live" : "done",
      href: `/lenses/accounting?room=owed&invoice=${encodeURIComponent(i.id)}`,
    }),
  },
};

export function parseRef(ref) {
  const m = /^([a-z]+\.[a-z]+):([\w-]{1,80})$/.exec(String(ref || ""));
  return m && KINDS[m[1]] ? { kind: m[1], id: m[2] } : null;
}

/** One record of this person's, or null. */
export function readRef(ref, who) {
  const at = parseRef(ref);
  const record = at && KINDS[at.kind].find(at.id, who);
  return record ? { ref: `${at.kind}:${at.id}`, kind: at.kind, id: at.id, record } : null;
}

/** The records above this one, the first of them where it all started. */
function lineage(here, who) {
  const up = [here];
  while (up.length < 12) {
    const next = readRef(KINDS[up[0].kind].from(up[0].record, who), who);
    if (!next || up.some((n) => n.ref === next.ref)) break;
    up.unshift(next);
  }
  return up;
}

/** What a thread is about: its job, or its quote until there is one. So every record on a thread shows the same thread. */
function centreOf(here, who) {
  const up = lineage(here, who), at = (kind) => up.find((n) => n.kind === kind);
  if (at("trades.job")) return at("trades.job");
  const quoted = at("trades.quote") || (here.kind === "conkay.design" && quotesFor(here, who)[0]);
  if (!quoted) return here;
  return readRef(KINDS["trades.quote"].made(quoted.record)[0], who) || quoted;
}

/** The quotes made from a design, the one to follow first: those still alive, newest first. */
function quotesFor(design, who) {
  const alive = (n) => Number(n.record.status !== "rejected");
  return KINDS["conkay.design"].made(design.record, who).map((ref) => readRef(ref, who)).filter(Boolean)
    .sort((a, b) => alive(b) - alive(a) || String(b.record.createdAt).localeCompare(String(a.record.createdAt)));
}

/** Every record joined to this one, oldest first: up to where it started, then down through all that came of it. */
export function followThread(ref, who) {
  const here = readRef(ref, who);
  if (!here) return null;
  const centre = centreOf(here, who);
  const line = lineage(centre, who).map((n, i, all) => ({ ...n, from: all[i - 1]?.ref || null }));
  const seen = new Set(line.map((n) => n.ref));
  const down = (node) => {
    for (const ref2 of KINDS[node.kind].made(node.record, who)) {
      const n = !seen.has(ref2) && readRef(ref2, who);
      if (!n) continue;
      seen.add(ref2);
      line.push({ ...n, from: node.ref });
      down(n);
    }
  };
  if (centre.kind !== "conkay.design") down(centre);
  const order = Object.keys(KINDS), design = line.find((n) => n.kind === "conkay.design");
  // One design can be quoted to several customers. Each is its own thread.
  const others = design ? quotesFor(design, who).filter((q) => !seen.has(q.ref)) : [];
  return { centre, others, line: line.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)) };
}

/** What this record looks like on the thread. */
export function viewOf(node, who) {
  const kind = KINDS[node.kind];
  return { ref: node.ref, kind: node.kind, app: kind.app, name: kind.name, from: node.from || null, ...kind.view(node.record, who) };
}

/**
 * Where two linked records no longer agree (rule 3). Nothing is changed for
 * the person; each names the steps that would settle it.
 */
export function disagreements(line, { db, userId }) {
  const at = (kind) => line.find((n) => n.kind === kind)?.record;
  const [quote, job, event, invoice, booked] = ["trades.quote", "trades.job", "calendar.event", "trades.invoice", "accounting.invoice"].map(at);
  const out = [];
  const design = quote?.design && (job ? agreed(job, quote) : quote.design);
  if (design && !invoice && quote.status !== "rejected") {
    const build = loadBuild(db, design.id, userId);
    if (build?.plan?.ir && fingerprint(build) !== design.drawn) {
      out.push({ id: "design", between: [`conkay.design:${design.id}`, job ? `trades.job:${job.id}` : `trades.quote:${quote.id}`], says: `${design.name} has changed since ${job ? "the customer agreed to it" : "it was quoted"}.`, fixes: job ? ["change-order"] : [] });
    }
  }
  if (job?.scheduledFor && event && !event.allDay && LIVE_JOB(job)) {
    const on = wallAt(event.start, event.tz), want = job.scheduledFor.slice(0, 16);
    if (on !== want) out.push({ id: "time", between: [`trades.job:${job.id}`, `calendar.event:${event.id}`], says: `The job says ${wallText(want)}. Your calendar says ${wallText(on)}.`, fixes: ["calendar-follows-job", ...(on.endsWith(":00") ? ["job-follows-calendar"] : [])] });
  }
  if (invoice && booked && cents(invoice.total) !== cents(booked.total)) {
    out.push({ id: "total", between: [`trades.invoice:${invoice.id}`, `accounting.invoice:${booked.id}`], says: `The invoice is ${usd(invoice.total)} in Trades and ${usd(booked.total)} in your books.`, fixes: [] });
  } else if (invoice && booked) {
    const [taken, inBooks] = [cents(invoice.amountPaid), booked.status === "paid" ? cents(booked.total) : cents(booked.amountPaid)];
    if (booked.status !== "credited" && taken > inBooks) out.push({ id: "paid", between: [`trades.invoice:${invoice.id}`, `accounting.invoice:${booked.id}`], says: `${usd(taken)} was paid in Trades. Your books show ${inBooks ? usd(inBooks) : "nothing"} received.`, fixes: ["books-catch-up"] });
    else if (inBooks > taken) out.push({ id: "paid", between: [`trades.invoice:${invoice.id}`, `accounting.invoice:${booked.id}`], says: `Your books show ${usd(inBooks)} received. Trades shows ${taken ? usd(taken) : "nothing"}.`, fixes: [] });
  }
  return out;
}

/** This person's open quotes, and jobs that are not cancelled: the 400 touched last, newest first. */
export function workRefs(userId) {
  const quotes = trades("quotes", userId).filter((q) => !q.jobId && q.status !== "rejected");
  const jobs = trades("jobs", userId).filter((j) => j.status !== "cancelled");
  return [...quotes.map((q) => [link("trades", "quote", q.id), q.sentAt || q.createdAt]), ...jobs.map((j) => [link("trades", "job", j.id), j.updatedAt || j.createdAt])]
    .sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, 400).map(([ref]) => ref);
}

/** Records whose name, customer or number has every word of `text`. */
export function findRecords(text, { db, userId }) {
  const words = String(text || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !["the", "job", "quote", "invoice", "design", "for", "s"].includes(w));
  if (!words.length) return [];
  const all = [
    ...trades("jobs", userId).map((j) => link("trades", "job", j.id)), ...trades("quotes", userId).filter((q) => !q.jobId).map((q) => link("trades", "quote", q.id)),
    ...trades("invoices", userId).filter((i) => !i.jobId).map((i) => link("trades", "invoice", i.id)), ...listBuilds(db, userId, 100).map((b) => link("conkay", "design", b.id)),
  ];
  return all.map((ref) => readRef(ref, { db, userId })).filter(Boolean).map((n) => viewOf(n, { db, userId }))
    .filter((v) => { const said = [v.title, v.who, v.number].join(" ").toLowerCase(); return words.every((w) => said.includes(w)); }).slice(0, 8);
}
