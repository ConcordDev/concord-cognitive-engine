// server/lib/handoff/takers.js
//
// The other half of a passport: what an app can take in, from any record in
// any other app. One entry here is a way in for all of them, so nobody writes
// "policy to calendar" and "task to calendar" twice. Where two apps need more
// than this (a design's parts on a quote, a job's time), steps.js has a step
// of its own and it is used instead.
//
// A taker reads the record's card (passports.js) and runs the app's own
// action, so that app's checks still decide. The parts are those of a step
// (steps.js), and:
//
//   kind      the kind of record it makes
//   as        what that is, for "Send to… Projects, a task"
//   takes     can it use this card
//   many      true when one record can lead to several, such as tasks

import { KINDS } from "./passports.js";
import { DAY, bookCurrency, cents, customers, dayText, isDay, momentOf, moneyText, projects, rows, wallAt, wallText } from "./read.js";
import { factsOf } from "./passports.js";

const refusal = (error, message) => Object.assign(new Error(message), { refusal: { ok: false, error, message } });
const HOURS = [1, 2, 3, 4, 6, 8];
const hourText = (h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
const tomorrow = (day) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The name to give what is made: the person's, or the record's own. */
function named(input, card, max) {
  const name = String(input.title ?? card.title ?? "").trim();
  if (!name) throw refusal("name_needed", "Give it a name.");
  return name.slice(0, max);
}
const nameField = (card, label, max) => ({ name: "title", label, type: "text", required: true, max, value: card.title.slice(0, max) });
function dayOf(input, name, { needed, message = "Pick a real day." } = {}) {
  const day = String(input[name] || "");
  if (!day && !needed) return undefined;
  if (!isDay(day)) throw refusal("day_needed", message);
  return day;
}
const from = (card, on) => { const [product, kind, id] = card.ref.split(/[.:]/); return { product, kind, id, ...(on ? { on } : {}) }; };
/** The card in words: what is known in a line each, then the record's own text. */
export const wordsOf = (card, userId) => [factsOf(card, userId).map((f) => `${f.label}: ${f.value}`).join("\n"), card.body].filter(Boolean).join("\n\n");
const carries = (card, userId) => (wordsOf(card, userId) ? "what this record says" : "a link back to this record");

/** Plain text as the blocks a page is made of. */
function blocksOf(text) {
  const blocks = [];
  let run = [];
  const flush = () => { if (run.length) blocks.push({ type: "paragraph", text: run.join("\n") }); run = []; };
  for (const line of String(text).split("\n")) {
    const t = line.trim(), m = /^(#{1,3}) (.+)$|^[-*•] (.+)$|^\d+[.)] (.+)$|^\[([ x])\] (.+)$/i.exec(t);
    if (!t || m) flush();
    if (!t) continue;
    if (!m) run.push(t);
    else if (m[2]) blocks.push({ type: "heading2", text: m[2] });
    else if (m[3]) blocks.push({ type: "bulleted_list", text: m[3] });
    else if (m[4]) blocks.push({ type: "numbered_list", text: m[4] });
    else blocks.push({ type: "todo", text: m[6], checked: m[5].toLowerCase() === "x" });
  }
  flush();
  // A paragraph holds 8,000 characters. A longer one carries on in the next.
  return blocks.flatMap((b) => (b.text.length <= 8000 ? [b] : (b.text.match(/[\s\S]{1,8000}/g) || []).map((text) => ({ ...b, text }))));
}

const ACCOUNTS = [["acct_6000", "Office Expense"], ["acct_5000", "Cost of Goods Sold"], ["acct_6100", "Rent"], ["acct_6200", "Utilities"]];
/** The kinds of cost this person's books have. Books not opened yet start with the usual ones. */
function costAccounts(userId) {
  const own = rows("accountingLens", "coa", userId).filter((a) => ["expense", "cogs"].includes(a.category) && !a.archived).map((a) => [a.id, a.name]);
  return (own.length ? own : ACCOUNTS).map(([value, label]) => ({ value, label }));
}
const BELONGINGS = [["electronics", "Electronics"], ["valuable", "Valuable"], ["jewelry", "Jewelry"], ["vehicle", "Vehicle"], ["property", "Property"], ["other", "Something else"]];

function visitOf(input, { card, today, tz }) {
  const date = dayOf(input, "date", { needed: true, message: "Pick a day for this." }) || card.on?.date;
  const allDay = String(input.hour ?? (card.on ? "all" : 9)) === "all";
  const hour = allDay ? null : Number(input.hour ?? 9), hours = Number(input.hours ?? 1);
  if (!allDay && (!Number.isInteger(hour) || hour < 0 || hour > 23)) throw refusal("hour_needed", "Pick a start time.");
  if (!allDay && !(hours > 0 && hours <= 24)) throw refusal("length_needed", "It can be up to 24 hours.");
  return { date, allDay, hours, wall: allDay ? null : `${date}T${String(hour).padStart(2, "0")}:00`, today, tz };
}

/** What a person might want others to hear about. A policy, a coin or a home they are looking at is their own business. */
const TELLABLE = new Set(["events.event", "conkay.design", "trades.job", "calendar.event", "projects.project", "docs.page", "research.note", "restaurant.dish"]);

export const TAKERS = [
  {
    id: "to-task", kind: "projects.task", app: "projects", as: "a task", many: true, label: () => "Make a task",
    takes: () => true,
    fields: (card, { who }) => [
      { name: "projectId", label: "Project", type: "select", options: projects(who.userId).filter((p) => !["completed", "canceled"].includes(p.status)).map((p) => ({ value: p.id, label: p.name })), other: "projectName", otherLabel: "New project", required: true, standing: true },
      { name: "projectName", label: "Name of the new project", type: "text", max: 160 },
      nameField(card, "Task", 240),
      { name: "dueDate", label: "Due (optional)", type: "date", value: card.on?.date || null },
    ],
    does: (card, input, { who }) => {
      const project = projects(who.userId).find((p) => p.id === input.projectId), due = dayOf(input, "dueDate"), fresh = !project && String(input.projectName || "").trim();
      return [...(fresh ? [{ app: "projects", text: `Starts a project called ${fresh}` }] : []), { app: "projects", text: `Adds "${named(input, card, 240)}"${project ? ` to ${project.name}` : ""}${due ? `, due ${dayText(due)}` : ""}` }, { app: "projects", text: `Puts ${carries(card, who.userId)} in its description` }];
    },
    run: async (card, input, { call, who }) => {
      const title = named(input, card, 240), dueDate = dayOf(input, "dueDate"), name = String(input.projectName || "").trim();
      if (!input.projectId && !name) throw refusal("project_needed", "Pick a project for this task, or name a new one.");
      const project = input.projectId ? null : (await call("projects", "project-create", { name: name.slice(0, 160), status: "started" })).project;
      const { task } = await call("projects", "task-create", { projectId: input.projectId || project.id, title, dueDate, status: "todo", description: wordsOf(card, who.userId).slice(0, 4000), source: from(card) });
      return { made: `projects.task:${task.id}`, back: { project: project?.id || null }, said: `${task.ref} is in ${project?.name || projects(who.userId).find((p) => p.id === task.projectId)?.name || "Projects"}.` };
    },
    undo: async ({ made, back }, { call, who }) => {
      await call("projects", "task-delete", { id: made.split(":")[1] });
      // The project started for it goes too, unless something else is in it by now.
      const empty = back?.project && !rows("projectsLens", "tasks", who.userId).some((t) => t.projectId === back.project);
      if (empty) await call("projects", "project-delete", { id: back.project });
      return empty ? "The task is gone, and the empty project with it." : "The task is gone.";
    },
  },
  {
    id: "to-calendar", kind: "calendar.event", app: "calendar", as: "a day", label: () => "Put it in your calendar",
    takes: () => true,
    fields: (card, { today, tz }) => [
      { ...nameField(card, "What", 200), value: (card.on && card.on.what !== "On" ? `${card.on.what}: ${card.title}` : card.title).slice(0, 200) },
      { name: "date", label: "Day", type: "date", required: true, value: card.on?.date || (wallAt(new Date().toISOString(), tz) >= `${today}T09:00` ? tomorrow(today) : today) },
      { name: "hour", label: "Start", type: "select", value: card.on ? "all" : "9", options: [{ value: "all", label: "All day" }, ...Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))] },
      { name: "hours", label: "How long", type: "select", value: 1, unless: { hour: "all" }, options: HOURS.map((h) => ({ value: h, label: h === 1 ? "1 hour" : `${h} hours` })) },
    ],
    when: (_card, input, env) => { const v = visitOf(input, env), start = v.allDay ? `${v.date}T00:00:00.000Z` : momentOf(v.wall, env.tz); return { start, end: new Date(Date.parse(start) + v.hours * 3_600_000).toISOString(), allDay: v.allDay, tz: env.tz }; },
    does: (card, input, env) => { const v = visitOf(input, env); return [{ app: "calendar", text: `Adds "${named(input, card, 200)}" on ${v.allDay ? `${dayText(v.date)}, all day` : wallText(v.wall)}` }]; },
    run: async (card, input, env) => {
      const { call, tz, zoneKnown, who } = env, v = visitOf(input, env), title = named(input, card, 200);
      if (!v.allDay && !zoneKnown) throw refusal("zone_needed", 'Say which time zone this is in: tz, such as "America/Chicago".');
      const start = v.allDay ? `${v.date}T00:00:00.000Z` : momentOf(v.wall, tz);
      const { event } = await call("calendar", "events-create", {
        title, description: wordsOf(card, who.userId).slice(0, 4000), start, end: v.allDay ? `${v.date}T23:59:00.000Z` : new Date(Date.parse(start) + v.hours * 3_600_000).toISOString(),
        ...(v.allDay ? { allDay: true } : { tz }), source: from(card, card.on?.date === v.date ? v.date : null),
      });
      return { made: `calendar.event:${event.id}`, said: `It's in your calendar for ${v.allDay ? dayText(v.date) : wallText(v.wall)}.` };
    },
    undo: async ({ made }, { call }) => { await call("calendar", "events-delete", { id: made.split(":")[1] }); return "Off your calendar. It's in the calendar's bin if you want it back."; },
  },
  {
    id: "to-page", kind: "docs.page", app: "docs", as: "a page", label: () => "Make a page",
    takes: () => true,
    fields: (card, { who }) => {
      const taken = new Set(rows("docsLens", "pages", who.userId).map((p) => p.title.toLowerCase()));
      let title = card.title.slice(0, 190);
      for (let i = 2; taken.has(title.toLowerCase()); i++) title = `${card.title.slice(0, 190)} (${i})`;
      return [{ ...nameField(card, "Page name", 200), value: title }];
    },
    does: (card, input, { who }) => [{ app: "docs", text: `Starts a page called "${named(input, card, 200)}"` }, { app: "docs", text: `Puts ${carries(card, who.userId)} on it, for you to carry on from` }],
    run: async (card, input, { call, who }) => {
      const { page } = await call("docs", "page-create", { title: named(input, card, 200), source: from(card) });
      const facts = factsOf(card, who.userId).map((f) => `${f.label}: ${f.value}`).join("\n");
      for (const b of [...(facts ? [{ type: "callout", text: facts }] : []), ...blocksOf(card.body)]) await call("docs", "block-add", { pageId: page.id, ...b });
      return { made: `docs.page:${page.id}`, said: `"${page.title}" is ready in Docs.` };
    },
    passed: (_t, { who, made }) => (rows("docsLens", "pages", who.userId).some((p) => p.parentId === made.split(":")[1]) ? "There are pages inside this one now. Move them out first." : null),
    undo: async ({ made }, { call }) => { await call("docs", "page-delete", { id: made.split(":")[1] }); return "The page is gone."; },
  },
  {
    id: "to-note", kind: "research.note", app: "research", as: "a note", label: () => "Make a research note",
    takes: (card) => card.is.includes("text") || card.app === "insurance",
    fields: (card) => [nameField(card, "Note name", 200)],
    does: (card, input, { who }) => [{ app: "research", text: `Adds a note called "${named(input, card, 200)}" with ${carries(card, who.userId)}` }],
    run: async (card, input, { call, who }) => ({ made: `research.note:${(await call("research", "note-create", { title: named(input, card, 200), body: wordsOf(card, who.userId).slice(0, 100_000), tags: card.tags.slice(0, 20), source: from(card) })).note.id}`, said: "The note is in Research." }),
    undo: async ({ made }, { call }) => { await call("research", "note-delete", { id: made.split(":")[1] }); return "The note is gone."; },
  },
  {
    // A design has predictions to check, so the Lab plans the test itself.
    id: "to-test", kind: "lab.protocol", app: "lab", as: "a test", label: () => "Plan a test",
    takes: (card) => card.ref.startsWith("conkay.design:"),
    stop: (_card, { record }) => (record.plan?.ir && record.report ? null : "This design isn't finished. Finish it in ConKay first."),
    does: () => [{ app: "lab", text: "Writes the test from the design's own numbers, step by step" }, { app: "lab", text: "You take and type every reading" }],
    run: async (card, _i, { call }) => ({ made: `lab.protocol:${(await call("lab", "test-plan-from-design", { buildId: card.ref.split(":")[1] })).protocol.id}`, said: "The test is ready in the Lab." }),
  },
  {
    id: "to-notebook", kind: "lab.page", app: "lab", as: "a notebook page", label: () => "Put it in the lab notebook",
    takes: (card) => card.is.includes("text") && !card.ref.startsWith("conkay.design:"),
    fields: (card) => [nameField(card, "Page name", 200)],
    does: (card, input, { who }) => [{ app: "lab", text: `Starts a draft page called "${named(input, card, 200)}" with ${carries(card, who.userId)}` }],
    run: async (card, input, { call, who }) => ({ made: `lab.page:${(await call("lab", "notebook-create", { title: named(input, card, 200), project: `From ${KINDS[card.ref.split(":")[0]].name.toLowerCase()}s`, body: wordsOf(card, who.userId).slice(0, 20_000), tags: card.tags.slice(0, 16), source: from(card) })).entry.id}`, said: "The draft page is in the Lab." }),
    undo: async ({ made }, { call }) => { await call("lab", "notebook-delete", { id: made.split(":")[1] }); return "The draft page is gone."; },
  },
  {
    id: "to-cost", kind: "accounting.expense", also: "accounting.bill", app: "accounting", as: "a cost", many: true, ask: true, label: () => "Record a cost",
    takes: (card) => card.is.includes("spend"),
    fields: (card, { who, today }) => [
      { name: "amount", label: `Amount${bookCurrency(who.userId) ? ` (${bookCurrency(who.userId)})` : ""}`, type: "money", required: true, value: card.cost ?? null },
      { name: "vendor", label: "Paid to", type: "text", required: true, max: 120, value: card.app === "insurance" && card.cost ? card.title.split(" ").slice(0, -1).join(" ") : null },
      { name: "paid", label: "Is it paid?", type: "select", value: "yes", options: [{ value: "yes", label: "Yes, already paid" }, { value: "no", label: "Not yet, it's a bill" }] },
      { name: "date", label: "Date", type: "date", required: true, value: today },
      { name: "accountId", label: "What for", type: "select", value: costAccounts(who.userId)[0].value, options: costAccounts(who.userId) },
    ],
    does: (card, input, { who }) => {
      const amount = cents(input.amount), sum = amount > 0 ? moneyText(amount, bookCurrency(who.userId)) : "the amount", to = String(input.vendor || "").trim();
      return [{ app: "accounting", text: `Writes ${sum}${to ? ` to ${to}` : ""} in your books as ${input.paid === "no" ? "a bill you owe" : "already paid"}` }, { app: "accounting", text: "Nothing is paid from here" }];
    },
    run: async (card, input, { call, who, today }) => {
      const amount = cents(input.amount), vendor = String(input.vendor || "").trim().slice(0, 120), accountId = input.accountId || costAccounts(who.userId)[0].value, memo = card.title.slice(0, 200), source = from(card);
      if (!(amount > 0)) throw refusal("amount_needed", "Enter what it cost.");
      if (!vendor) throw refusal("vendor_needed", "Say who it's paid to.");
      const date = dayOf(input, "date") || today, sum = moneyText(amount, bookCurrency(who.userId));
      if (input.paid === "no") {
        const { bill } = await call("accounting", "bills-create", { vendorName: vendor, total: amount, expenseAccountId: accountId, issuedAt: date, memo, source });
        return { made: `accounting.bill:${bill.id}`, said: `${sum} is in your books as a bill, due ${dayText(bill.dueAt)}.` };
      }
      const { expense } = await call("accounting", "expenses-create", { accountId, amount, vendor, memo, date, source });
      return { made: `accounting.expense:${expense.id}`, said: `${sum} is in your books.` };
    },
    undo: async ({ made }, { call }) => { const [kind, id] = made.split(":"); await call("accounting", kind === "accounting.bill" ? "bills-delete" : "expenses-void", { id }); return "Taken back out. The books show the entry and its reversal."; },
  },
  {
    id: "to-job", kind: "trades.job", app: "trades", as: "a job", label: () => "Open a job",
    takes: (card) => card.is.includes("work"),
    fields: (card, { who }) => [
      { name: "customerId", label: "Customer", type: "select", options: customers(who.userId).map((c) => ({ value: c.id, label: c.name })), other: "customerName", otherLabel: "New customer", required: true },
      { name: "customerName", label: "New customer", type: "text", max: 120 },
      nameField(card, "The work", 500),
    ],
    does: (card, input, { who }) => {
      const known = customers(who.userId).find((c) => c.id === input.customerId)?.name, name = known || String(input.customerName || "").trim();
      return [...(name && !known ? [{ app: "trades", text: `Adds ${name} as a customer` }] : []), { app: "trades", text: `Opens a job, "${named(input, card, 500)}"${name ? `, for ${name}` : ""}` }];
    },
    run: async (card, input, { call }) => {
      const name = String(input.customerName || "").trim(), description = named(input, card, 500);
      if (!input.customerId && !name) throw refusal("customer_required", "Pick a customer for this job, or add one.");
      const customerId = input.customerId || (await call("trades", "customer-upsert", { name: name.slice(0, 120) })).customer.id;
      const { job } = await call("trades", "job-create", { customerId, description, source: from(card) });
      return { made: `trades.job:${job.id}`, said: `${job.number} is open for ${job.customerName}.` };
    },
    undo: async ({ made }, { call }) => { await call("trades", "job-delete", { id: made.split(":")[1] }); return "The job is gone."; },
  },
  {
    id: "to-belonging", kind: "insurance.belonging", app: "insurance", as: "a belonging", label: () => "Add it to your belongings",
    takes: (card) => card.is.includes("thing"),
    fields: (card) => [
      nameField(card, "What it is", 120),
      { name: "kind", label: "Kind", type: "select", value: "electronics", options: BELONGINGS.map(([value, label]) => ({ value, label })) },
      { name: "value", label: "Worth (optional)", type: "money", value: card.cost ?? null },
      { name: "boughtOn", label: "Bought on (optional)", type: "date", value: card.bought },
    ],
    does: (card, input) => [{ app: "insurance", text: `Adds "${named(input, card, 120)}" to your belongings${cents(input.value) > 0 ? `, worth ${moneyText(input.value)}` : ""}` }, { app: "insurance", text: "It doesn't change what your insurance covers" }],
    run: async (card, input, { call }) => ({ made: `insurance.belonging:${(await call("insurance", "asset-add", { name: named(input, card, 120), kind: input.kind || "other", value: cents(input.value) > 0 ? cents(input.value) : null, boughtOn: dayOf(input, "boughtOn") || null, source: from(card) })).asset.id}`, said: "It's with your belongings in Insurance." }),
    undo: async ({ made }, { call }) => { await call("insurance", "asset-delete", { id: made.split(":")[1] }); return "It's off your list of belongings."; },
  },
  {
    // Starts the plan only. Every word is written, read and posted by the person, in Marketing.
    id: "to-campaign", kind: "marketing.campaign", app: "marketing", as: "a campaign", label: () => "Tell people about it",
    takes: (card) => TELLABLE.has(card.ref.split(":")[0]),
    fields: (card) => [nameField(card, "Campaign name", 120), { name: "goal", label: "What it's for", type: "text", required: true, max: 300, value: `Let people know about ${card.title}`.slice(0, 300) }],
    does: (card, input) => [{ app: "marketing", text: `Starts a draft campaign called "${named(input, card, 120)}"` }, { app: "marketing", text: "Nothing is posted. You write it, read it and post it yourself" }],
    run: async (card, input, { call }) => {
      const name = named(input, card, 120), goal = String(input.goal ?? `Let people know about ${card.title}`).trim().slice(0, 300);
      if (!goal) throw refusal("goal_needed", "Say what the campaign is for.");
      const { campaign } = await call("marketing", "board-campaign-create", { name, goal, source: from(card) });
      return { made: `marketing.campaign:${campaign.id}`, said: `"${campaign.name}" is a draft in Marketing.` };
    },
    passed: (_t, { who, made }) => (rows("marketingLens", "campaigns", who.userId).find((c) => c.id === made.split(":")[1])?.pieces?.length ? "There are pieces written for it now. Take it down in Marketing if you're sure." : null),
    undo: async ({ made }, { call }) => { await call("marketing", "board-campaign-delete", { id: made.split(":")[1] }); return "The draft campaign is gone."; },
  },
].map((t) => ({ ...t, send: true }));
export { DAY };
