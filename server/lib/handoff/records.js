// server/lib/handoff/records.js
//
// A thread: the records joined to one another, and where two of them stop
// agreeing. What a record is and what it came from is in its app's passport
// (passports.js). Everything here only reads: the records stay in the app that
// owns them, so a thread shows work made long before threads existed and can
// never disagree with the app.
//
// A record is named by a ref, "trades.job:job_abc".

import { loadBuild } from "../conkay/build/index.js";
import { agreed } from "../trades-job-flow.js";
import { fingerprint } from "../trades-design-quote.js";
import { KINDS, LIVE_JOB, cardOf, factsOf } from "./passports.js";
import { cents, dayText, eventDay, isDay, ref as link, rows, usd, wallAt, wallText } from "./read.js";

export * from "./read.js";
export { KINDS, cardOf, factsOf };

const DESIGN = "conkay.design:";
const node = (kind, record) => ({ ref: `${kind}:${record.id}`, kind, id: record.id, record });

export function parseRef(ref) {
  const m = /^([a-z]+\.[a-z]+):([\w-]{1,80})$/.exec(String(ref || ""));
  return m && KINDS[m[1]] ? { kind: m[1], id: m[2] } : null;
}

/** All of this person's records and how they are joined, read once for one request. */
export function graphOf(who) {
  const all = new Map(), up = new Map(), down = new Map();
  for (const [kind, k] of Object.entries(KINDS)) for (const record of k.all(who)) all.set(`${kind}:${record.id}`, node(kind, record));
  const known = (ref) => !!ref && (all.has(ref) || ref.startsWith(DESIGN));
  const join = (child, parent) => {
    if (!known(parent) || !all.has(child) || child === parent || up.has(child)) return;
    up.set(child, parent);
    down.set(parent, [...(down.get(parent) || []), child]);
  };
  for (const n of all.values()) join(n.ref, [KINDS[n.kind].from(n.record)].flat().find(known));
  for (const n of all.values()) for (const ref of KINDS[n.kind].made?.(n.record, who) || []) join(ref, n.ref);
  const get = (ref) => {
    if (!all.has(ref) && String(ref || "").startsWith(DESIGN)) {
      const record = KINDS["conkay.design"].find(ref.slice(DESIGN.length), who);
      if (record) all.set(ref, node("conkay.design", record));
    }
    return all.get(ref) || null;
  };
  const order = Object.keys(KINDS);
  return {
    who, get, parent: (n) => get(up.get(n.ref)),
    /** Every record that came from another, newest first. */
    joined: () => [...up.keys()].reverse(),
    kids: (n) => (down.get(n.ref) || []).map(get).filter(Boolean).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
    /** Every record, the designs too, newest first. */
    every: () => { for (const id of KINDS["conkay.design"].ids(who)) get(DESIGN + id); return [...all.values()].reverse(); },
  };
}

/** The records above this one, the first of them where it all started. */
function lineage(here, g) {
  const up = [here];
  while (up.length < 12) {
    const next = g.parent(up[0]);
    if (!next || up.some((n) => n.ref === next.ref)) break;
    up.unshift(next);
  }
  return up;
}

/** The records a job runs through. Joined to any of them, a record is part of that job. */
const JOB = new Set([DESIGN.slice(0, -1), "trades.quote", "trades.job", "trades.invoice"]);
const KIDS_SHOWN = 20;

/**
 * Every record joined to this one, each after the one it came from. A record
 * that is part of a job shows the whole job, so all of them show the same
 * thread. Any other shows what it came from and what came of it.
 */
export function followThread(ref, g) {
  const here = g.get(ref);
  if (!here) return null;
  const up = lineage(here, g), top = up.find((n) => JOB.has(n.kind)) || here, onWay = new Set(up.map((n) => n.ref));
  const kid = (n, kind) => (n && g.kids(n).find((k) => k.kind === kind)) || null, last = (kind) => up.findLast((n) => n.kind === kind) || null;

  // One design can be quoted to several customers. Each is its own thread; a design follows the one still alive, newest first.
  const alive = (n) => Number(n.record.status !== "rejected");
  const quotes = top.kind === "conkay.design" ? g.kids(top).filter((n) => n.kind === "trades.quote").sort((a, b) => alive(b) - alive(a) || String(b.record.createdAt).localeCompare(String(a.record.createdAt))) : [];
  const followed = quotes.find((q) => onWay.has(q.ref)) || quotes[0] || null, others = quotes.filter((q) => q !== followed);

  const jobAbove = last("trades.job"), above = jobAbove && g.parent(jobAbove);
  const quote = jobAbove ? (above?.kind === "trades.quote" ? above : null) : last("trades.quote") || followed;
  const job = jobAbove || kid(quote, "trades.job"), design = (quote && g.parent(quote)) || top;
  const invoice = job ? kid(job, "trades.invoice") : last("trades.invoice");
  const work = {
    "conkay.design": design.kind === "conkay.design" ? design : null, "trades.quote": quote, "trades.job": job, "calendar.event": kid(job, "calendar.event"),
    "trades.invoice": invoice, "accounting.invoice": kid(invoice, "accounting.invoice"),
  };

  const seen = new Set(others.map((q) => q.ref)), line = [];
  let hidden = 0;
  const walk = (n, from) => {
    seen.add(n.ref);
    line.push({ ...n, from });
    const kids = g.kids(n).filter((k) => !seen.has(k.ref)), first = kids.length - KIDS_SHOWN;
    kids.forEach((k, i) => { if (i >= first || onWay.has(k.ref)) walk(k, n.ref); else hidden++; });
  };
  const start = up.indexOf(top);
  up.slice(0, start).forEach((n, i) => { seen.add(n.ref); line.push({ ...n, from: up[i - 1]?.ref || null }); });
  walk(top, up[start - 1]?.ref || null);
  return { here, centre: job || quote || invoice || top, work, others, line, hidden };
}

/** What this record looks like on the thread. */
export function viewOf(n, who) {
  const kind = KINDS[n.kind];
  return { ref: n.ref, kind: n.kind, app: kind.app, name: kind.name, from: n.from || null, ...kind.view(n.record, who) };
}

/**
 * Where two linked records no longer agree (rule 3). Nothing is changed for
 * the person; each names the steps that would settle it.
 */
export function disagreements(thread, { db, userId }) {
  const [quote, job, event, invoice, booked] = ["trades.quote", "trades.job", "calendar.event", "trades.invoice", "accounting.invoice"].map((kind) => thread.work[kind]?.record);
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
  // A day copied into the calendar, and moved since where it came from.
  for (const n of thread.line) {
    const was = n.kind === "calendar.event" && n.record.source?.on, parent = was && thread.line.find((p) => p.ref === n.from), now = parent && cardOf(parent, { db, userId });
    if (!now?.on || !isDay(now.on.date) || now.on.date === was || eventDay(n.record) === now.on.date) continue;
    out.push({ id: "date", between: [parent.ref, n.ref], says: `${now.title} now says ${dayText(now.on.date)}. Your calendar says ${dayText(eventDay(n.record))}.`, fixes: out.some((d) => d.id === "date") ? [] : ["calendar-follows"], day: now.on.date });
  }
  return out;
}

/** Where to look for work still going: open quotes and jobs, the last touched first, then anything that came from another app. The first 400. */
export function workRefs(userId, graph) {
  const quotes = rows("tradesLens", "quotes", userId).filter((q) => !q.jobId && q.status !== "rejected");
  const jobs = rows("tradesLens", "jobs", userId).filter((j) => j.status !== "cancelled");
  return [...quotes.map((q) => [link("trades", "quote", q.id), q.sentAt || q.createdAt]), ...jobs.map((j) => [link("trades", "job", j.id), j.updatedAt || j.createdAt])]
    .sort((a, b) => String(b[1]).localeCompare(String(a[1]))).map(([ref]) => ref).concat(graph.joined()).slice(0, 400);
}

/** What a person calls their records, so "the Henderson job" looks for Henderson. */
const SMALL = new Set(["the", "a", "an", "my", "of", "for", "to", "on", "s", ...Object.values(KINDS).flatMap((k) => k.name.toLowerCase().split(" "))]);

/** Records with every word of `text`: in the name, customer or number first, then in their own words. */
export function findRecords(text, who, limit = 8) {
  const said = String(text || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean), words = said.filter((w) => !SMALL.has(w));
  if (!words.length) return [];
  const has = (s) => { const t = s.toLowerCase(); return words.every((w) => t.includes(w)); };
  // A job already shows its quote and invoice, so only the furthest along of the three is listed.
  const past = (n) => (n.kind === "trades.quote" && n.record.jobId) || (n.kind === "trades.invoice" && n.record.jobId);
  const named = [], within = [];
  for (const n of graphOf(who).every()) {
    if (past(n)) continue;
    const c = cardOf(n, who), title = [c.title, c.who, c.number].join(" ");
    if (has(title)) named.push([n, title]); else if (has(`${title} ${c.body} ${(c.tags || []).join(" ")}`)) within.push([n, title]);
  }
  // "the Henderson policy": the kind they named comes first.
  const asked = ([n]) => Number(KINDS[n.kind].name.toLowerCase().split(" ").some((w) => said.includes(w)));
  return [...named.sort((a, b) => asked(b) - asked(a)), ...within.sort((a, b) => asked(b) - asked(a))].slice(0, limit).map(([n]) => viewOf(n, who));
}
