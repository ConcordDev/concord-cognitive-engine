// server/lib/handoff/passports.js
//
// Each app's passport: the records it makes, described once
// (docs/PRODUCT_CONNECTIONS_PLAN.md). Every other app reads these, so a new
// app needs one entry here and works with all of them.
//
//   app, name   the app, and what one of these is called
//   all         this person's records of the kind, oldest first
//   from        what it was made from. With several, the first that still exists
//   made        records it points at that don't point back
//   view        what a thread shows for it
//   card        what another app can use, all optional:
//                 on      { date, what } the day that matters, while it still does
//                 body    its words, plain
//                 cost    what it costs, when that is known
//                 url, tags
//   is          what it can become: "spend" costs money, "work" can be a job,
//               "thing" can be owned, "text" is words to work from

import { loadBuild, listBuilds } from "../conkay/build/index.js";
import { coinId, costOf, fromNetwork } from "../coin-cabinet.js";
import { unpriced } from "../trades-design-quote.js";
import { bookCurrency, cents, customers, dayText, eventDay, moneyText, plain, ref, rows, sourceRef, usd, wallAt, wallText } from "./read.js";
import { boxOf, countsOf as eventCounts } from "../events/box.js";
import { sayWeight, sessionView, workSets } from "../fitness/records.js";

export const LIVE_JOB = (j) => !["completed", "invoiced", "cancelled"].includes(j.status);
const JOB_SAYS = { completed: "Work done", invoiced: "Billed", cancelled: "Cancelled" };
const TASK_SAYS = { backlog: "Not started", todo: "To do", in_progress: "In progress", in_review: "In review", done: "Done" };
const PROJECT_SAYS = { planned: "Planned", started: "Under way", paused: "Paused", completed: "Finished", canceled: "Cancelled" };
const notChecked = (d) => (d && !d.ready ? `ConKay: ${d.headline}` : null);
/** What a step of a protocol asks for. */
const stepText = (s) => plain(s.text);
const words = (n) => (n === 1 ? "1 word" : `${n.toLocaleString("en-US")} words`);
const countWords = (t) => (plain(t).match(/[\p{L}\p{N}]\S*/gu) || []).length;
const go = (app, query) => `/lenses/${app}?${new URLSearchParams(Object.entries(query).filter(([, v]) => v)).toString()}`;
/** The day that matters on a record, or nothing once it's settled. */
const on = (date, what, live = true) => (live && date ? { on: { date: String(date).slice(0, 10), what } } : {});

const lab = (store, userId) => rows("labLens", store, userId);
const books = (store, userId) => rows("accountingLens", store, userId);
const inBooks = (n, userId) => moneyText(n, bookCurrency(userId));
const ended = (p) => ["cancelled", "lapsed"].includes(p.userStatus || p.status);
const homeOf = (v, userId) => rows("realestateLens", "listings", userId).find((h) => h.id === v.listingId);
/** Money as this person's homes are priced. Without a currency picked, the number alone. */
const homeMoney = (userId) => { const currency = globalThis._concordSTATE?.realestateLens?.windowSettings?.get?.(userId)?.currency; return (n) => (currency ? moneyText(n, currency) : Number(n).toLocaleString("en-US")); };
export const LIVE_VIEWING = (v) => v.status !== "cancelled" && !v.seen;
const CAMPAIGN_SAYS = { draft: "Draft", in_review: "In review", approved: "Approved", scheduled: "Scheduled", run_recorded: "It's out" };
const trips = (userId) => rows("travelLens", "trips", userId);
const tripMoney = (t, userId) => t.currency || globalThis._concordSTATE?.travelLens?.trunk?.get?.(userId)?.settings?.currency || null;
const tripBookings = (userId) => trips(userId).flatMap((t) => rows("travelLens", "bookings", t.id));
const tripState = (t) => { const today = new Date().toISOString().slice(0, 10); return !t.startDate || t.startDate > today ? "ahead" : t.endDate < today ? "over" : "on"; };
export const LIVE_TRAVEL = (b) => b.trunkStatus !== "cancelled" && !!b.date;
const events = (userId) => rows("eventsLens", "events", userId);
const eventMoney = (e) => e.boxOffice?.currency || null;
const EVENT_SAYS = (e) => { const today = new Date().toISOString().slice(0, 10), day = e.date?.slice(0, 10); return e.status === "cancelled" ? ["Called off", "off"] : !day ? ["No date yet", "live"] : day < today ? ["Been and gone", "done"] : [day === today ? "Today" : `On ${dayText(day)}`, "live"]; };
export const LIVE_EVENT = (e) => e.status !== "cancelled" && !!e.date;
const KIND_OF_TRAVEL = { flight: "Flight", hotel: "Hotel", car: "Car", rail: "Train", activity: "Activity", cruise: "Boat" };
/** One list of somebody's training, and how they like a weight written. */
const training = (store, userId) => rows("fitnessLens", store, userId);
const lifterUnit = (userId) => globalThis._concordSTATE?.fitnessLens?.floorSettings?.get?.(userId)?.unit || "kg";
const planned = (userId) => training("trainingPlans", userId).flatMap((p) => (p.sessions || []).filter((d) => d.date && d.type !== "rest"));
export const LIVE_TRAINING = (d) => !d.doneId && !d.skipped && !d.completedActivityId;
const setText = (l, unit) => l.sets.map((x) => (l.mode === "time" ? `${x.secs} s` : `${x.reps}${x.kg ? ` at ${sayWeight(x.kg, unit)}` : ""}`)).join(", ");
const aimText = (l) => `${l.sets} × ${l.lo === l.hi ? l.lo : `${l.lo} to ${l.hi}`}${l.mode === "time" ? " seconds" : ""}`;
const howLong = (secs) => { const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = String(Math.round(secs % 60)).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`; };
/** One list from this person's restaurant. Its records are kept with Food's. */
const pass = (store, userId) => globalThis._concordSTATE?.foodLens?.restaurantPass?.get?.(userId)?.[store] || [];
const passMoney = (userId) => pass("settings", userId).currency;
export const LIVE_TABLE = (b) => ["requested", "accepted"].includes(b.status);
const TABLE_SAYS = { requested: "Asked for", seated: "Seated", completed: "Finished", cancelled: "Cancelled", "no-show": "Did not come" };
const supplierOf = (o, userId) => pass("suppliers", userId).find((x) => x.id === o.supplierId)?.name;
const orderTotal = (o) => (o.lines.every((l) => l.costPerUnit != null) ? cents(o.lines.reduce((n, l) => n + l.qtyOrdered * l.costPerUnit, 0)) : null);
export const LIVE_COMMISSION = (c) => ["open", "claimed", "in_review"].includes(c.status);
const COMMISSION_SAYS = { open: "On the board", claimed: "Being done", in_review: "Handed in", finished: "Finished", cancelled: "Taken down" };
const coinQty = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 8 });
const pageText = (p) => p.blocks.map((b) => {
  const t = plain(b.text);
  if (!t) return "";
  if (b.type === "todo") return `${b.checked ? "[x]" : "[ ]"} ${t}`;
  return /^heading/.test(b.type) ? `# ${t}` : /list$/.test(b.type) ? `- ${t}` : t;
}).filter(Boolean).join("\n");

/**
 * What decides a project's finish date: its open tasks, each as long as its own
 * dates say (a day when they don't), one after another where one blocks the next.
 */
export function holdsUp(project, userId) {
  const run = globalThis.__concordLensActions?.get("timeline.criticalPath");
  const open = rows("projectsLens", "tasks", userId).filter((t) => t.projectId === project.id && t.status !== "done"), ids = new Set(open.map((t) => t.id));
  const before = new Map(open.map((t) => [t.id, new Set()]));
  for (const r of rows("projectsLens", "relations", userId)) {
    const [first, then] = r.kind === "blocks" ? [r.fromTaskId, r.toTaskId] : r.kind === "blocked_by" ? [r.toTaskId, r.fromTaskId] : [];
    if (ids.has(first) && ids.has(then)) before.get(then).add(first);
  }
  // With nothing waiting on anything else, no task holds up the rest.
  if (!run || ![...before.values()].some((b) => b.size)) return null;
  const days = (t) => (t.startDate && t.dueDate ? Math.max(1, Math.round((Date.parse(t.dueDate) - Date.parse(t.startDate)) / 86_400_000) + 1) : 1);
  const r = run({}, { data: { tasks: open.map((t) => ({ id: t.id, name: t.title, duration: days(t), dependencies: [...before.get(t.id)] })) } }, {});
  return r?.ok ? r.result.criticalPath[0]?.name || null : null;
}

export const KINDS = {
  "conkay.design": {
    app: "conkay", name: "Design", is: ["spend", "thing", "text"],
    // Designs are in the database, so one is read when a record points at it.
    find: (id, { db, userId }) => (db ? loadBuild(db, id, userId) : null),
    ids: ({ db, userId }) => (db ? listBuilds(db, userId, 100).map((b) => b.id) : []),
    all: () => [], from: () => null,
    view: (b) => ({
      title: b.plan?.ir?.design?.name || b.brief.slice(0, 80), at: new Date(b.createdAt * 1000).toISOString(),
      status: b.report?.verdict === "passes_checked" ? "Checks pass" : b.report ? b.report.headline : "Not finished", state: b.report?.verdict === "passes_checked" ? "done" : "live",
      href: go("conkay", { build: b.id }), warning: b.report && b.report.verdict !== "passes_checked" ? `ConKay: ${b.report.headline}` : null,
    }),
    card: (b) => ({ body: [plain(b.brief), b.report?.headline].filter(Boolean).join("\n\n") }),
  },
  "trades.quote": {
    app: "trades", name: "Quote",
    all: ({ userId }) => rows("tradesLens", "quotes", userId),
    from: (q) => [q.design?.product === "conkay" && ref("conkay", "design", q.design.id), sourceRef(q)],
    view: (q, { userId }) => ({
      title: q.title, who: customers(userId).find((c) => c.id === q.customerId)?.name || "", amount: q.total, at: q.createdAt,
      status: q.status === "accepted" ? "Customer said yes" : q.status === "rejected" ? "Turned down" : unpriced(q.lineItems).length ? "Needs prices" : q.status === "sent" ? "Sent" : "Draft",
      state: q.status === "accepted" ? "done" : q.status === "rejected" ? "off" : "live",
      href: go("trades", { room: "quote", quote: q.id }), warning: notChecked(q.design),
    }),
    card: (q) => ({ body: (q.lineItems || []).map((l) => `- ${l.desc}${l.qty > 1 ? ` × ${l.qty}` : ""}`).join("\n") }),
  },
  "trades.job": {
    app: "trades", name: "Job", is: ["spend", "text"],
    all: ({ userId }) => rows("tradesLens", "jobs", userId),
    from: (j) => [ref("trades", "quote", j.quoteId), sourceRef(j)],
    view: (j) => ({
      title: j.description, who: j.customerName, at: j.createdAt, number: j.number,
      status: JOB_SAYS[j.status] || (j.scheduledFor ? `Booked for ${wallText(j.scheduledFor)}` : "Not booked"),
      state: j.status === "cancelled" ? "off" : LIVE_JOB(j) ? "live" : "done",
      href: go("trades", { room: "onsite", quote: j.id }), warning: notChecked(j.design),
    }),
    card: (j) => ({ ...on(j.scheduledFor, "Visit", LIVE_JOB(j)), body: plain(j.notes) }),
  },
  "calendar.event": {
    app: "calendar", name: "Booking", is: ["spend", "work", "text"],
    all: ({ userId }) => rows("calendarLens", "events", userId).filter((e) => !e.deletedAt),
    from: sourceRef,
    view: (e) => ({
      title: e.title, at: e.createdAt, status: e.allDay ? dayText(eventDay(e)) : wallText(wallAt(e.start, e.tz)),
      state: new Date(e.end) < new Date() ? "done" : "live", href: go("calendar", { event: e.id, day: eventDay(e) }),
    }),
    card: (e) => ({ ...on(eventDay(e), "On", new Date(e.end) > new Date()), body: plain(e.description), url: e.conferenceLink || "" }),
  },
  "trades.invoice": {
    app: "trades", name: "Invoice",
    all: ({ userId }) => rows("tradesLens", "invoices", userId),
    from: (i) => [ref("trades", "job", i.jobId), sourceRef(i)],
    view: (i) => ({
      title: i.number, who: i.customerName, amount: i.total, at: i.createdAt,
      status: i.status === "paid" ? "Paid" : i.amountPaid > 0 ? `${usd(i.total - i.amountPaid)} still owed` : "Waiting to be paid", state: i.status === "paid" ? "done" : "live",
      href: go("trades", { room: "invoice", quote: i.jobId || "" }), warning: notChecked(i.design),
    }),
    card: (i) => on(i.dueDate, "Payment due", i.status !== "paid"),
  },
  "accounting.invoice": {
    app: "accounting", name: "In your books",
    all: ({ userId }) => books("invoices", userId).filter((i) => i.status !== "void"),
    from: sourceRef,
    view: (i) => ({
      title: i.number, who: i.customerName, amount: i.total, at: i.journalEntryId ? `${i.issuedAt}T12:00:00.000Z` : null,
      status: i.status === "paid" ? "Paid" : i.amountPaid > 0 ? "Part paid" : i.status === "credited" ? "Credited" : "Owed to you", state: i.status === "open" ? "live" : "done",
      href: go("accounting", { room: "owed", invoice: i.id }),
    }),
    card: (i) => on(i.dueAt, "Payment due", i.status === "open"),
  },
  "accounting.expense": {
    app: "accounting", name: "Expense", is: ["thing"],
    all: ({ userId }) => books("expenses", userId).filter((e) => e.status !== "void" && !e.voidedAt),
    from: sourceRef,
    view: (e, { userId }) => ({ title: e.memo || e.vendor || e.number, who: e.vendor, amount: e.amount, at: e.createdAt, number: e.number, status: `Paid ${inBooks(e.amount, userId)}`, state: "done", href: go("accounting", { room: "entries" }) }),
    card: (e) => ({ cost: e.amount, bought: e.date }),
  },
  "accounting.bill": {
    app: "accounting", name: "Bill", is: ["thing"],
    all: ({ userId }) => books("bills", userId).filter((b) => b.status !== "void"),
    from: sourceRef,
    view: (b, { userId }) => ({ title: b.memo || b.vendorName, who: b.vendorName, amount: b.total, at: b.createdAt || `${b.issuedAt}T12:00:00.000Z`, number: b.number, status: b.status === "paid" ? "Paid" : `${inBooks(b.total, userId)} due ${dayText(b.dueAt)}`, state: b.status === "paid" ? "done" : "live", href: go("accounting", { room: "owed", bill: b.id }) }),
    card: (b) => ({ ...on(b.dueAt, "Bill due", b.status !== "paid"), cost: b.total, bought: b.issuedAt }),
  },
  "projects.project": {
    app: "projects", name: "Project", is: ["spend", "work", "text"],
    all: ({ userId }) => rows("projectsLens", "projects", userId),
    from: sourceRef,
    view: (p, { userId }) => {
      const tasks = rows("projectsLens", "tasks", userId).filter((t) => t.projectId === p.id), over = ["completed", "canceled"].includes(p.status), first = over ? null : holdsUp(p, userId);
      return {
        title: p.name, at: p.createdAt, number: p.key, state: p.status === "canceled" ? "off" : over ? "done" : "live", href: go("projects", { project: p.id }),
        status: tasks.length && !over ? `${tasks.filter((t) => t.status === "done").length} of ${tasks.length} done${first ? `. "${first}" decides the finish` : ""}` : PROJECT_SAYS[p.status] || "Planned",
      };
    },
    card: (p) => ({ ...on(p.targetDate, "Finish", !["completed", "canceled"].includes(p.status)), body: plain(p.description) }),
  },
  "projects.task": {
    app: "projects", name: "Task", is: ["spend", "work", "text"],
    all: ({ userId }) => rows("projectsLens", "tasks", userId),
    from: sourceRef,
    view: (t) => ({ title: t.title, at: t.createdAt, number: t.ref, status: t.status !== "done" && t.dueDate ? `Due ${dayText(t.dueDate)}` : TASK_SAYS[t.status] || "Not started", state: t.status === "done" ? "done" : "live", href: go("projects", { project: t.projectId, task: t.id }) }),
    card: (t) => ({ ...on(t.dueDate, "Due", t.status !== "done"), body: plain(t.description), tags: t.labels }),
  },
  "docs.page": {
    app: "docs", name: "Page", is: ["work", "text"],
    all: ({ userId }) => rows("docsLens", "pages", userId),
    from: sourceRef,
    view: (p) => ({ title: p.title, at: p.createdAt, status: words(p.blocks.reduce((n, b) => n + countWords(b.text), 0)), state: "done", href: go("docs", { page: p.id }) }),
    card: (p) => ({ body: pageText(p) }),
  },
  "lab.protocol": {
    app: "lab", name: "Protocol", is: ["text"],
    all: ({ userId }) => lab("protocols", userId),
    from: (p) => [p.sourceLink?.product === "conkay" && ref("conkay", "design", p.sourceLink.id), sourceRef(p)],
    view: (p) => ({ title: p.name, at: p.createdAt, status: `${p.steps.length} ${p.steps.length === 1 ? "step" : "steps"}`, state: "done", href: go("lab", { room: "protocols", protocol: p.id }), warning: p.warnings?.[0] || null }),
    card: (p) => ({ body: [plain(p.description), ...p.steps.map((s, i) => `${i + 1}. ${stepText(s)}`)].filter(Boolean).join("\n") }),
  },
  "lab.run": {
    app: "lab", name: "Test run", is: ["spend", "text"],
    all: ({ userId }) => lab("runs", userId).filter((r) => r.kind === "protocol"),
    from: (r) => [ref("lab", "protocol", r.protocolId), r.sourceLink?.product === "conkay" && ref("conkay", "design", r.sourceLink.id)],
    view: (r) => ({ title: r.protocolName || r.name, at: r.startedAt, status: r.status === "completed" ? "Finished" : `Step ${Math.min(r.currentStep, r.steps.length)} of ${r.steps.length}`, state: r.status === "completed" ? "done" : "live", href: go("lab", { room: "protocols", protocol: r.protocolId, run: r.id }), warning: r.warnings?.[0] || null }),
    card: (r) => ({ body: r.steps.filter((s) => s.reading != null && s.reading !== "").map((s) => `- ${stepText(s)}: ${plain(String(s.reading))}`).join("\n") }),
  },
  "lab.page": {
    app: "lab", name: "Lab page", is: ["text"],
    all: ({ userId }) => lab("notebook", userId),
    from: (e) => [ref("lab", "run", e.runId), sourceRef(e)],
    view: (e) => ({ title: e.title, at: e.createdAt, status: { signed: "Signed", witnessed: "Witnessed" }[e.status] || "Draft", state: e.status === "draft" ? "live" : "done", href: go("lab", { room: "notebook", page: e.id }), warning: e.warnings?.[0] || null }),
    card: (e) => ({ body: plain(e.body), tags: e.tags }),
  },
  "research.source": {
    app: "research", name: "Source", is: ["text"],
    all: ({ userId }) => rows("researchLens", "references", userId),
    from: sourceRef,
    view: (r) => ({ title: r.title, who: r.authors ? plain(r.authors).split(/[;,]| and /)[0] : "", at: r.createdAt, status: [r.year, r.journal].filter(Boolean).join(", ") || "Saved", state: "done", href: go("research", { source: r.id }) }),
    card: (r) => ({ body: plain(r.abstract), url: r.url || (r.doi ? `https://doi.org/${r.doi}` : ""), tags: r.tags }),
  },
  "research.note": {
    app: "research", name: "Note", is: ["work", "text"],
    all: ({ userId }) => rows("researchLens", "notes", userId),
    from: sourceRef,
    view: (n) => ({ title: n.title, at: n.createdAt, status: words(countWords(n.body)), state: "done", href: go("research", { tab: "notes", note: n.id }) }),
    card: (n) => ({ body: plain(n.body), tags: n.tags }),
  },
  "insurance.policy": {
    app: "insurance", name: "Policy", is: ["spend"],
    all: ({ userId }) => rows("insLens", "policies", userId),
    from: sourceRef,
    // Insurance puts a renewal in the calendar itself, and the link is kept on the policy.
    made: (p) => [ref("calendar", "event", p.calendar?.eventId)],
    view: (p) => {
      const over = ended(p);
      return { title: `${p.carrier} ${p.kind || "policy"}`, who: "", at: p.createdAt, number: p.policyNumber, status: over ? "Ended" : p.renewalDate ? `Renews ${dayText(p.renewalDate)}` : "No renewal date", state: over ? "off" : "live", href: go("insurance", { room: "policies", open: p.id }) };
    },
    card: (p) => ({ ...on(p.renewalDate, "Renews", !ended(p)), cost: p.annualPremium || undefined }),
  },
  "insurance.claim": {
    app: "insurance", name: "Claim", is: ["work", "text"],
    all: ({ userId }) => rows("insLens", "claims", userId),
    from: (c) => [ref("insurance", "policy", c.policyId), sourceRef(c)],
    view: (c) => ({ title: plain(c.description).slice(0, 80) || "Claim", who: "", at: c.createdAt, status: c.status ? c.status[0].toUpperCase() + c.status.slice(1).replace(/_/g, " ") : "Recorded", state: ["closed", "denied", "paid", "settled"].includes(c.status) ? "done" : "live", href: go("insurance", { room: "claims", open: c.id }) }),
    card: (c) => ({ body: [plain(c.description), c.incidentDate && `Happened ${dayText(c.incidentDate)}`].filter(Boolean).join("\n") }),
  },
  "insurance.belonging": {
    app: "insurance", name: "Belonging", is: ["spend"],
    all: ({ userId }) => rows("insLens", "assets", userId),
    from: sourceRef,
    view: (a) => ({ title: a.name, at: a.createdAt, status: a.value ? `Worth ${usd(a.value)}` : "No value yet", state: "done", href: go("insurance", { room: "belongings", open: a.id }) }),
    card: () => ({}),
  },
};

Object.assign(KINDS, {
  "realestate.home": {
    app: "realestate", name: "Home", is: ["text"],
    all: ({ userId }) => rows("realestateLens", "listings", userId),
    from: () => null,
    view: (h) => ({ title: h.title || h.address, at: h.createdAt, status: { yes: "Shortlisted", maybe: "Maybe", no: "Not this one" }[h.verdict] || "Not decided", state: h.verdict === "no" ? "off" : "live", href: go("realestate", { home: h.id }) }),
    card: (h, { userId }) => {
      const money = homeMoney(userId), open = h.openHouse?.date;
      const known = [h.price > 0 && `Asking ${money(h.price)}`, h.beds > 0 && `${h.beds} bed`, h.baths > 0 && `${h.baths} bath`, h.sqft > 0 && `${h.sqft.toLocaleString("en-US")} sq ft`, h.yearBuilt && `built ${h.yearBuilt}`].filter(Boolean).join(", ");
      const yearly = [h.annualTax != null && `Property tax ${money(h.annualTax)} a year`, h.monthlyFees != null && `Fees ${money(h.monthlyFees)} a month`].filter(Boolean).join(". ");
      const notes = rows("realestateLens", "notes", userId).filter((n) => n.listingId === h.id).map((n) => `- ${plain(n.text)}`);
      return { ...on(open, "Open house", open >= new Date().toISOString().slice(0, 10)), body: [h.title && h.address, known, yearly, plain(h.description), plain(h.why) && `Why: ${plain(h.why)}`, notes.length && `# Notes\n${notes.join("\n")}`].filter(Boolean).join("\n\n"), url: h.listingUrl || "" };
    },
  },
  "realestate.viewing": {
    app: "realestate", name: "Viewing", is: ["text"],
    all: ({ userId }) => rows("realestateLens", "tours", userId),
    from: (v) => ref("realestate", "home", v.listingId),
    made: (v) => [v.status === "booked" && ref("calendar", "event", v.calendarEventId)],
    view: (v, { userId }) => {
      const home = homeOf(v, userId), off = v.status === "cancelled";
      return { title: `Viewing: ${home?.title || home?.address || "a home you took out"}`, at: v.requestedAt, status: off ? "Cancelled" : v.seen ? "Seen" : v.time ? wallText(`${v.date}T${v.time}`) : dayText(v.date), state: off ? "off" : v.seen ? "done" : "live", href: go("realestate", { room: "viewings", home: v.listingId }) };
    },
    card: (v, { userId }) => ({ ...on(v.date, "Viewing", LIVE_VIEWING(v)), body: [homeOf(v, userId)?.address, plain(v.notes) && `To remember: ${plain(v.notes)}`, plain(v.thoughts) && `Afterwards: ${plain(v.thoughts)}`].filter(Boolean).join("\n") }),
  },
  "travel.trip": {
    app: "travel", name: "Trip", is: ["work", "text"],
    all: ({ userId }) => trips(userId),
    from: () => null,
    made: (t, { userId }) => [ref("calendar", "event", globalThis._concordSTATE?.travelLens?.trunk?.get?.(userId)?.calendarLinks?.[t.id]?.eventId)],
    view: (t) => ({ title: t.name, at: t.createdAt, status: { ahead: t.startDate ? `Leaves ${dayText(t.startDate)}` : "No dates yet", on: "Away now", over: "Home again" }[tripState(t)], state: tripState(t) === "over" ? "done" : "live", href: go("travel", { trip: t.id }) }),
    card: (t) => ({ ...on(t.startDate, "Leaving", tripState(t) === "ahead"), body: [`${t.destination}, ${dayText(t.startDate)} to ${dayText(t.endDate)}`, ...rows("travelLens", "itinerary", t.id).filter((x) => !x.fromBooking).slice(0, 40).map((x) => `- ${x.day ? `${dayText(x.day)}: ` : ""}${x.title}`), plain(t.notes)].filter(Boolean).join("\n")}),
  },
  "travel.booking": {
    app: "travel", name: "Booking", is: ["spend", "text"],
    all: ({ userId }) => tripBookings(userId),
    from: (b) => ref("travel", "trip", b.tripId),
    made: (b, { userId }) => [ref("calendar", "event", globalThis._concordSTATE?.travelLens?.trunk?.get?.(userId)?.calendarLinks?.[b.id]?.eventId)],
    view: (b) => ({ title: b.type === "flight" && b.number ? `${b.number}, ${b.from || ""} to ${b.to || ""}` : b.provider || [KIND_OF_TRAVEL[b.type], b.to].filter(Boolean).join(" to "), at: b.createdAt, status: !LIVE_TRAVEL(b) ? "Cancelled" : b.confirmationCode ? `Booked for ${dayText(b.date)}` : "Needs its code", state: LIVE_TRAVEL(b) ? "live" : "off", href: go("travel", { trip: b.tripId, room: "bookings", open: b.id }) }),
    // Another app shows a cost in dollars, so only one paid in dollars is passed on.
    card: (b, { userId }) => { const t = trips(userId).find((x) => x.id === b.tripId) || {}; return { ...on(b.date, KIND_OF_TRAVEL[b.type], LIVE_TRAVEL(b)), ...(Number(b.cost) > 0 && (b.currency || tripMoney(t, userId)) === "USD" ? { cost: cents(b.cost) } : {}), body: [b.provider, [b.from, b.to].filter(Boolean).join(" to "), b.address, plain(b.note)].filter(Boolean).join("\n") }; },
  },
  "events.event": {
    app: "events", name: "Event", is: ["work", "text"],
    all: ({ userId }) => events(userId),
    from: () => null,
    made: (e) => [ref("calendar", "event", e.boxOffice?.calendar?.eventId)],
    view: (e) => { const [status, state] = EVENT_SAYS(e); return { title: e.name, at: e.createdAt, status, state, href: go("events", { event: e.id }) }; },
    // Who is coming stays in Events: another app gets how many, never a name or an email.
    card: (e) => { const b = boxOf(e), { coming } = eventCounts(e), start = b.start ? `, ${b.start}` : ""; return { ...on(e.date?.slice(0, 10), "Day", LIVE_EVENT(e)), body: [[e.date && `${dayText(e.date.slice(0, 10))}${start}`, e.venue, b.address].filter(Boolean).join(", "), coming && `${coming} coming`, plain(b.draft.blurb), e.agenda.length && `# Running order\n${e.agenda.slice(0, 40).map((x) => `- ${x.startTime ? `${x.startTime} ` : ""}${x.title}`).join("\n")}`, e.tasks.some((t) => !t.done) && `# To do\n${e.tasks.filter((t) => !t.done).slice(0, 40).map((t) => `- ${t.title}`).join("\n")}`].filter(Boolean).join("\n\n") }; },
  },
  "events.supplier": {
    app: "events", name: "Supplier", is: ["spend", "text"],
    all: ({ userId }) => events(userId).flatMap((e) => (e.vendors || []).map((v) => ({ ...v, event: e }))),
    from: (v) => ref("events", "event", v.event.id),
    made: () => [],
    view: (v) => ({ title: v.name, at: v.createdAt || v.event.createdAt, status: v.booked ? "Booked" : "Not booked yet", state: v.event.status === "cancelled" ? "off" : "live", href: go("events", { event: v.event.id, room: "office", open: v.id }) }),
    // Another app shows a cost in dollars, so only one agreed in dollars is passed on.
    card: (v) => ({ ...on(v.event.date?.slice(0, 10), v.event.name, LIVE_EVENT(v.event)), ...(Number(v.cost) > 0 && eventMoney(v.event) === "USD" ? { cost: cents(v.cost) } : {}), body: [`${v.role || "Supplier"} for ${v.event.name}`, v.arrives && `Arrives ${v.arrives}`, plain(v.contact)].filter(Boolean).join("\n") }),
  },
  "fitness.session": {
    app: "fitness", name: "Session", is: ["text"],
    all: ({ userId }) => training("workouts", userId),
    from: (w) => ref("fitness", "day", w.planDayId),
    view: (w) => { const v = sessionView(w); return { title: v.name, at: v.start, status: v.live ? "Under way" : `${v.sets} ${v.sets === 1 ? "set" : "sets"}`, state: v.live ? "live" : "done", href: go("fitness", { room: v.live ? "lift" : "today", session: v.live ? null : v.id }) }; },
    // Pain and how it felt stay in Fitness. Another app gets what was lifted.
    card: (w, { userId }) => { const v = sessionView(w), unit = lifterUnit(userId); return { body: [v.day && dayText(v.day), ...v.lifts.filter((l) => workSets(l).length).map((l) => `- ${l.name}: ${setText({ ...l, sets: workSets(l) }, unit)}`)].filter(Boolean).join("\n") }; },
  },
  "fitness.workout": {
    app: "fitness", name: "Workout", is: ["work", "text"],
    all: ({ userId }) => training("routines", userId), from: () => null,
    view: (r) => ({ title: r.name, at: r.createdAt, status: `${r.lifts.length} ${r.lifts.length === 1 ? "exercise" : "exercises"}`, state: "live", href: go("fitness", { room: "lift", workout: r.id }) }),
    card: (r) => ({ body: [plain(r.about), ...r.lifts.map((l) => `- ${l.name}: ${aimText(l)}`)].filter(Boolean).join("\n") }),
  },
  "fitness.activity": {
    app: "fitness", name: "Activity", is: ["text"],
    all: ({ userId }) => training("activities", userId), from: () => null,
    view: (a) => ({ title: a.name || "Activity", at: a.startedAt || a.createdAt, status: a.distanceKm ? `${Math.round(a.distanceKm * 100) / 100} km` : howLong(a.durationSec || 0), state: "done", href: go("fitness", { room: "activities", open: a.id }) }),
    // Where they went stays in Fitness: a route can show where someone lives.
    card: (a) => ({ body: [a.date && dayText(a.date), a.distanceKm ? `${Math.round(a.distanceKm * 100) / 100} km in ${howLong(a.durationSec)}` : howLong(a.durationSec || 0), a.elevationGainM ? `${a.elevationGainM} m of climbing` : null].filter(Boolean).join("\n") }),
  },
  "fitness.day": {
    app: "fitness", name: "Planned day", is: ["work", "text"],
    all: ({ userId }) => planned(userId),
    from: (d) => { const m = /^([a-z]+)\.([a-z]+):(.+)$/.exec(d.source || ""); return m ? ref(m[1], m[2], m[3]) : null; },
    made: (d) => [ref("calendar", "event", d.calendarId)],
    view: (d) => ({ title: d.title || "Training", at: null, status: LIVE_TRAINING(d) ? `Planned for ${dayText(d.date)}` : d.skipped ? "Let go" : "Done", state: LIVE_TRAINING(d) ? "live" : d.skipped ? "off" : "done", href: go("fitness", { room: "plan", open: d.id }) }),
    card: (d) => ({ ...on(d.date, "Training", LIVE_TRAINING(d)), body: [d.targetDistanceKm ? `${d.targetDistanceKm} km` : d.targetDurationMin ? `${d.targetDurationMin} minutes` : null, plain(d.notes)].filter(Boolean).join("\n") }),
  },
  "restaurant.booking": {
    app: "restaurant", name: "Booking", is: ["text"],
    all: ({ userId }) => pass("bookings", userId),
    from: () => null,
    made: (b) => [b.calendar?.confirmed && ref("calendar", "event", b.calendar.eventId)],
    view: (b) => ({ title: `${b.guest}, table for ${b.partySize}`, at: b.createdAt, status: b.status === "accepted" ? wallText(`${b.date}T${b.time}`) : TABLE_SAYS[b.status] || b.status, state: LIVE_TABLE(b) || b.status === "seated" ? "live" : b.status === "completed" ? "done" : "off", href: go("restaurant", { room: "floor", open: b.id }) }),
    card: (b) => ({ ...on(b.date, "Booking", LIVE_TABLE(b)), body: [`${b.partySize} at ${b.time}`, plain(b.notes)].filter(Boolean).join("\n") }),
  },
  "restaurant.order": {
    app: "restaurant", name: "Order", is: ["spend", "text"],
    all: ({ userId }) => pass("purchaseOrders", userId),
    from: () => null,
    view: (o, { userId }) => ({ title: `Order for ${supplierOf(o, userId) || "the kitchen"}`, at: o.createdAt, status: { draft: "Drafted", "recorded-sent": "Sent", received: "Delivered" }[o.status] || "Part delivered", state: o.status === "received" ? "done" : "live", href: go("restaurant", { room: "ordering", open: o.id }) }),
    // Another app shows a cost in dollars, so only a kitchen that works in dollars passes one on.
    card: (o, { userId }) => { const total = orderTotal(o); return { ...(total != null && passMoney(userId) === "USD" ? { cost: total } : {}), body: o.lines.map((l) => `- ${l.qtyOrdered} ${l.unit} ${l.name}`).join("\n") }; },
  },
  "restaurant.dish": {
    app: "restaurant", name: "Dish", is: ["text"],
    all: ({ userId }) => pass("dishes", userId),
    from: () => null,
    view: (d, { userId }) => ({ title: d.name, at: d.createdAt, status: d.price == null ? "No price yet" : passMoney(userId) ? moneyText(d.price, passMoney(userId)) : String(d.price), state: "live", href: go("restaurant", { room: "menu", open: d.id }) }),
    card: (d) => ({ body: [d.section, d.allergenStatus === "declared" ? `Contains ${d.allergens.join(", ")}` : d.allergenStatus === "none-declared" ? "None of the listed allergens declared. Traces are possible" : "Allergens not declared yet"].filter(Boolean).join("\n") }),
  },
  "marketing.campaign": {
    app: "marketing", name: "Campaign", is: ["text"],
    all: ({ userId }) => rows("marketingLens", "campaigns", userId),
    from: sourceRef,
    made: (c) => (c.pieces || []).map((p) => ref("calendar", "event", p.calendarEventId)),
    view: (c) => {
      const pieces = c.pieces || [], out = pieces.filter((p) => p.out).length, stage = CAMPAIGN_SAYS[c.boardStage] ? c.boardStage : "draft";
      return { title: c.name, at: c.createdAt, status: `${CAMPAIGN_SAYS[stage]}${out ? `, ${out} of ${pieces.length} out` : ""}`, state: stage === "run_recorded" ? "done" : "live", href: go("marketing", { campaign: c.id }) };
    },
    card: (c) => {
      const waiting = (c.pieces || []).filter((p) => !p.out), next = waiting.map((p) => p.date).filter(Boolean).sort()[0];
      return { ...on(next, "Next piece", true), body: [plain(c.boardGoal), ...(c.pieces || []).map((p) => [plain(p.title) && `# ${plain(p.title)}`, plain(p.body), p.link].filter(Boolean).join("\n"))].filter(Boolean).join("\n\n") };
    },
  },
  "crypto.coin": {
    // A coin is every record of it still held. What it is worth moves by the minute, so no price is copied out.
    app: "crypto", name: "Coin", is: ["text"],
    all: ({ userId }) => {
      const coins = new Map();
      for (const l of rows("cryptoLens", "holdings", userId)) {
        const id = coinId(l);
        if (!(l.qtyRemaining > 0) || !/^[\w-]{1,80}$/.test(id || "")) continue;
        const c = coins.get(id) || { id, name: l.name || l.ticker || id, ticker: l.ticker || id.toUpperCase(), lots: [] };
        c.lots.push(l); coins.set(id, c);
      }
      return [...coins.values()];
    },
    from: () => null,
    view: (c) => ({ title: c.name, at: null, status: `${coinQty(c.lots.reduce((n, l) => n + l.qtyRemaining, 0))} ${c.ticker}`, state: "done", href: go("crypto", { coin: c.id }) }),
    card: (c) => ({
      body: c.lots.map((l) => { const paid = costOf(l); return `- ${[`${coinQty(l.qtyRemaining)} ${c.ticker}`, l.acquiredAt && `got ${dayText(l.acquiredAt)}`, paid === null ? "cost not known" : `paid ${usd(paid * l.qtyRemaining)}`, !fromNetwork(l) && plain(l.notes)].filter(Boolean).join(", ")}`; }).join("\n"),
    }),
  },
  "bounties.commission": {
    // Only the two people on it. Somebody else's notice on the board is not this person's work.
    app: "bounties", name: "Commission", is: ["text"],
    all: ({ userId }) => { const all = globalThis._concordSTATE?.bountiesLens?.commissions; return all instanceof Map ? [...all.values()].filter((c) => c.posterId === userId || c.workerId === userId) : []; },
    from: () => null,
    made: (c, { userId }) => [ref("projects", "task", c.made?.projects?.[userId]?.id), ref("calendar", "event", c.made?.calendar?.[userId])],
    view: (c) => ({ title: c.title, at: c.createdAt, status: LIVE_COMMISSION(c) && c.due ? `${COMMISSION_SAYS[c.status]}, due ${dayText(c.due)}` : COMMISSION_SAYS[c.status] || "On the board", state: LIVE_COMMISSION(c) ? "live" : c.status === "finished" ? "done" : "off", href: go("bounties", { commission: c.id }) }),
    card: (c) => ({ ...on(c.due, "Needed by", LIVE_COMMISSION(c)), body: [plain(c.brief), ...(c.steps || []).map((s) => `[${s.status === "confirmed" ? "x" : " "}] ${plain(s.title)}`)].filter(Boolean).join("\n"), url: c.links?.[0] || "" }),
  },
});

/** The one word an app is called by on screen. */
export const APP_NAMES = { conkay: "ConKay", trades: "Trades", calendar: "Calendar", accounting: "Accounting", projects: "Projects", docs: "Docs", lab: "Lab", research: "Research", insurance: "Insurance", realestate: "Real Estate", restaurant: "Restaurant", travel: "Travel", events: "Events", fitness: "Fitness", marketing: "Marketing", crypto: "Crypto", bounties: "Bounties" };

/** A record as any other app can take it in. The words are the owner's own; nothing is made up for a field that is empty. */
export function cardOf(node, who) {
  const kind = KINDS[node.kind], v = kind.view(node.record, who), c = kind.card(node.record, who);
  return { ref: node.ref, app: kind.app, name: kind.name, title: v.title, who: v.who || "", number: v.number || "", status: v.status, warning: v.warning || "", href: v.href, amount: v.amount, on: c.on || null, body: c.body || "", url: c.url || "", tags: c.tags || [], cost: c.cost, bought: c.bought || null, is: kind.is || [] };
}

/** What a card says about its record in a line each, before its own words. */
export function factsOf(card, userId) {
  return [
    ["For", card.app === "accounting" ? "" : card.who], ["Paid to", card.app === "accounting" && card.cost !== undefined ? card.who : ""], ["Number", card.number === card.title ? "" : card.number],
    ["Amount", card.amount !== undefined ? (card.app === "accounting" ? inBooks(card.amount, userId) : usd(card.amount)) : card.cost !== undefined ? usd(card.cost) : ""],
    [card.on?.what, card.on ? dayText(card.on.date) : ""], ["Link", card.url], ["Take care", card.warning],
  ].filter(([k, v]) => k && v).map(([label, value]) => ({ label, value }));
}
