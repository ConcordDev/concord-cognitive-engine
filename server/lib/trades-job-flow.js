// server/lib/trades-job-flow.js
//
// What happens to a quoted job after the customer says yes: a measurement on
// site proposes a change to the ConKay design, a changed design becomes a
// change order, and the finished job becomes one invoice. A quote that went
// out is never rewritten (docs/PRODUCT_CONNECTIONS_PLAN.md, steps 4 to 6).
// A person's button and an agent call these same actions.

import { designForQuote, designDiff, drawingForQuote, fingerprint, keepNeedsPrice, partLine, unpriced } from "./trades-design-quote.js";
import { loadBuild, tryEdit, editBuild } from "./conkay/build/index.js";
import { listParameters } from "./conkay/build/edit.js";
import { parseAmount } from "./conkay/units/universal.js";
import { handlerFailure } from "./lens-action-dispatch.js";

const cents = (n) => Math.round(n * 100) / 100;
const qtyOf = (l) => Number(l.qty) || 1;
const signed = (l) => (l.credit ? -1 : 1) * (Number(l.unitPrice) || 0);
const money = (lines, taxRate) => {
  const sum = lines.reduce((t, l) => t + qtyOf(l) * signed(l), 0), tax = sum * (taxRate / 100);
  return { subtotal: cents(sum), taxRate, tax: cents(tax), total: cents(sum + tax) };
};
const refuse = (error, message) => ({ ok: false, error, message });
const askForPrices = (lines) => refuse("needs_price", `Set a price for, or remove: ${lines.map((l) => l.desc).join("; ")}.`);
export const CHANGE_LABOUR = "Labour for this change";

/** What a quoted job comes to: the quote, and every change the customer said yes to. */
export function billOf(job, quote) {
  const line = (l) => ({ description: l.desc || l.description || "", qty: qtyOf(l), unitPrice: signed(l) });
  const agreedTo = (job.changeOrders || []).filter((o) => o.status === "approved");
  const lineItems = [...quote.lineItems.map(line), ...agreedTo.flatMap((o) => o.lineItems.map((l) => ({ ...line(l), description: `Change ${o.number}: ${l.desc}` })))];
  return { lineItems, ...money(lineItems, Number(quote.taxRate) || 0) };
}

/** The design the customer has agreed to so far: the quote's, or the last approved change's. */
export const agreed = (job, quote) => (job.changeOrders || []).filter((o) => o.status === "approved" && o.design).at(-1)?.design || quote.design;

/** A cancelled-out draft leaves its number unused, so numbers are never shared. */
const nextNumber = (orders) => orders.reduce((n, o) => Math.max(n, o.number), 0) + 1;

/** What `design` has that `other` doesn't, part by part: two alike parts on one line are still two parts. */
function onlyIn(design, other) {
  const specOf = (p) => partLine(p, [""]).desc;
  const eachCopy = (p) => p.ids.length === p.qty;
  const has = new Map(other.sheet.parts.flatMap((p) => p.ids.map((id) => [`${id} ${specOf(p)}`, eachCopy(p) ? 1 : p.qty])));
  return design.sheet.parts.flatMap((p) => {
    const missing = (id) => (eachCopy(p) ? 1 : p.qty) - (has.get(`${id} ${specOf(p)}`) || 0);
    const at = p.ids.map((id, i) => i).filter((i) => missing(p.ids[i]) > 0);
    if (!at.length) return [];
    const whole = partLine(p);
    return [{ ...partLine(p, at.map((i) => p.names[i])), qty: at.reduce((n, i) => n + missing(p.ids[i]), 0), quotedAs: whole.desc }];
  });
}

/** Lines for what is different: more is charged, less is credited at what the customer was quoted. */
function changeLines(base, now, quotedLines, earlier) {
  const count = (lines) => lines.reduce((m, l) => m.set(l.desc, { ...l, qty: (m.get(l.desc)?.qty || 0) + l.qty }), new Map());
  const a = count(onlyIn(base, now)), b = count(onlyIn(now, base));
  const priceOf = (desc) => [...(earlier || []), ...quotedLines].find((l) => l.desc === desc && Number(l.unitPrice) > 0)?.unitPrice;
  const out = [];
  for (const [desc, l] of b) {
    const more = l.qty - (a.get(desc)?.qty || 0);
    if (more <= 0) continue;
    const unitPrice = priceOf(desc) || priceOf(l.quotedAs) || l.unitPrice || 0;
    out.push({ desc, qty: more, unitPrice, ...(unitPrice > 0 ? {} : { needsPrice: true }) });
  }
  for (const [desc, l] of a) {
    const less = l.qty - (b.get(desc)?.qty || 0);
    if (less <= 0) continue;
    const name = `Less: ${desc}`, unitPrice = priceOf(name) || priceOf(desc) || priceOf(l.quotedAs) || l.unitPrice || 0;
    out.push({ desc: name, qty: less, unitPrice, credit: true, ...(unitPrice > 0 ? {} : { needsPrice: true }) });
  }
  const labour = priceOf(CHANGE_LABOUR) || 0;
  return [...out, { desc: CHANGE_LABOUR, qty: 1, unitPrice: labour, ...(labour > 0 ? {} : { needsPrice: true }) }];
}

export function registerJobFlow(registerLensAction, { state, save, actor, bucket, uid }) {
  const at = () => new Date().toISOString();

  /** Wraps a handler with the job and quote it is about. */
  const onJob = ({ design = false, open = false }, fn) => async (ctx, _a, params = {}) => {
    try {
      const s = state(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const job = s.jobs.get(userId)?.get(String(params.jobId || ""));
      if (!job) return refuse("job_not_found", "That job wasn't found.");
      const quote = bucket(s, "quotes", userId).find((q) => q.id === job.quoteId) || null;
      if (design && !quote?.design) return refuse("no_design", "This job didn't come from a ConKay design.");
      if (open && job.invoiceId) return refuse("already_invoiced", "This job has already been invoiced.");
      if (open && job.status === "cancelled") return refuse("job_cancelled", "This job was cancelled.");
      return await fn({ s, db: ctx?.db, userId, job, quote, params });
    } catch (e) { return handlerFailure(e); }
  };
  const stamp = (job) => { job.updatedAt = at(); save(); };

  /**
   * site-measure
   * input: { jobId: string, dimension?: string, value?: string, unit?: string }
   * Without a dimension: the sizes that can be measured. With one: the design
   * solved again at the measured size. Nothing changes until it is applied.
   */
  registerLensAction("trades", "site-measure", onJob({ design: true, open: true }, async ({ db, userId, job, quote, params }) => {
    const build = loadBuild(db, quote.design.id, userId);
    if (!build?.plan?.ir) return refuse("design_not_found", "The design behind this job is no longer in your account.");
    const dimensions = listParameters(build.plan.ir).filter((p) => p.dim === "length").map((p) => ({ id: p.id, part: p.nodeName, what: p.label, now: p.value }));
    if (!params.dimension) return { ok: true, result: { jobId: job.id, dimensions, changes: job.siteChanges || [] } };
    const dim = dimensions.find((d) => d.id === String(params.dimension));
    if (!dim) return refuse("unknown_dimension", "Pick one of this design's sizes.");
    const typed = String(params.value ?? "").trim(), value = params.unit ? `${typed} ${String(params.unit).trim()}` : typed;
    if (!typed) return refuse("value_required", "Enter what you measured.");
    if (/^[\d.,\s/-]+$/.test(value)) return refuse("unit_required", "Say the unit too, like 24 in or 610 mm.");
    const size = parseAmount(value, { expectDim: "length" });
    if (!size.ok || !(size.si > 0)) return refuse("invalid_value", `"${value}" isn't a length Concord can read.`);
    const list = (job.siteChanges ||= []);
    const version = fingerprint(build);
    const same = list.find((c) => c.status === "proposed" && c.dimension === dim.id && c.to === value && c.basedOn === version);
    if (same) return { ok: true, result: { jobId: job.id, change: same, existing: true } };
    const was = parseAmount(dim.now, { expectDim: "length" });
    if (was.ok && Math.abs(was.si - size.si) <= 1e-6 * size.si) return { ok: true, result: { jobId: job.id, matches: true, dimension: dim } };
    const r = await tryEdit(db, { id: build.id, userId, edits: [{ id: dim.id, value }] });
    if (!r.ok) return refuse(r.error, r.message || (r.errors || []).join("; ") || "The design could not be solved at that size.");
    // a new reading of the same size replaces the one waiting
    for (const c of list) if (c.status === "proposed" && c.dimension === dim.id) c.status = "replaced";
    const change = {
      id: uid("site"), dimension: dim.id, part: dim.part, what: dim.what, from: dim.now, to: value,
      headline: r.report.headline, verdict: r.report.verdict,
      failing: (r.report.checked || []).filter((c) => !c.pass).slice(0, 8).map((c) => `${c.targetName}: ${c.check}`),
      basedOn: version, status: "proposed", measuredAt: at(),
    };
    list.push(change);
    if (list.length > 100) list.splice(0, list.length - 100);
    stamp(job);
    return { ok: true, result: { jobId: job.id, change, existing: false } };
  }));

  /**
   * site-change-apply
   * input: { jobId: string, changeId: string }
   * Puts the measured size into the ConKay design and drafts the change order.
   */
  registerLensAction("trades", "site-change-apply", onJob({ design: true, open: true }, async ({ db, userId, job, quote, params }) => {
    const change = (job.siteChanges || []).find((c) => c.id === String(params.changeId || ""));
    if (!change) return refuse("change_not_found", "That measurement wasn't found.");
    if (change.status === "applied") return { ok: true, result: { jobId: job.id, change, existing: true, changeOrder: (job.changeOrders || []).find((o) => o.status === "draft" && o.design) || null } };
    if (change.status !== "proposed") return refuse("change_closed", "A newer measurement took this one's place.");
    const build = loadBuild(db, quote.design.id, userId);
    const p = build?.plan?.ir && listParameters(build.plan.ir).find((x) => x.id === change.dimension);
    if (!p) return refuse("design_not_found", "The design behind this job no longer has that size.");
    if (change.basedOn !== fingerprint(build)) {
      change.status = "replaced"; stamp(job);
      return refuse("design_changed", "The design changed since this was measured. Enter the measurement again to check it against the new design.");
    }
    const r = await editBuild(db, { id: build.id, userId, edits: [{ id: change.dimension, value: change.to }] });
    if (!r.ok) return refuse(r.error, r.message || (r.errors || []).join("; ") || "The design could not be changed.");
    change.status = "applied"; change.appliedAt = at();
    stamp(job);
    const drafted = await draftChange({ db, userId, job, quote, why: `Measured on site: ${change.part} ${change.what} is ${change.to}, not ${change.from}.` });
    return { ok: true, result: { jobId: job.id, change, headline: r.report.headline, changeOrder: drafted.changeOrder || null } };
  }));

  registerLensAction("trades", "site-change-dismiss", onJob({ design: true }, ({ job, params }) => {
    const change = (job.siteChanges || []).find((c) => c.id === String(params.changeId || ""));
    if (!change) return refuse("change_not_found", "That measurement wasn't found.");
    if (change.status !== "proposed") return refuse("change_closed", "That measurement is already settled.");
    change.status = "dismissed"; stamp(job);
    return { ok: true, result: { jobId: job.id, change } };
  }));

  async function draftChange({ db, userId, job, quote, why = "" }) {
    const now = await designForQuote(db, { buildId: quote.design.id, userId });
    if (!now.ok) return now;
    const base = agreed(job, quote), diff = designDiff(base, now.design);
    const orders = (job.changeOrders ||= []);
    const draft = orders.find((o) => o.status === "draft" && o.design);
    if (!diff.changed) {
      // the design went back to what was agreed: nothing left to charge
      if (draft) { orders.splice(orders.indexOf(draft), 1); stamp(job); }
      return { ok: true, changed: false };
    }
    if (draft?.design.version === now.design.version) return { ok: true, changed: true, existing: true, changeOrder: draft, diff };
    // A part added by an earlier change is credited at what that change charged.
    const approved = (job.changeOrders || []).filter((o) => o.status === "approved").reverse().flatMap((o) => o.lineItems.filter((l) => !l.credit && l.desc !== CHANGE_LABOUR));
    const lineItems = changeLines(base, now.design, [...approved, ...quote.lineItems], draft?.lineItems);
    const order = draft || { id: uid("chg"), number: nextNumber(orders), status: "draft", createdAt: at() };
    Object.assign(order, { reason: [draft?.reason, why].filter(Boolean).join(" ").slice(0, 1000), lineItems, ...money(lineItems, quote.taxRate), design: now.design, updatedAt: at() });
    if (!draft) orders.push(order);
    stamp(job);
    return { ok: true, changed: true, existing: false, changeOrder: order, diff };
  }

  /**
   * change-order-from-design
   * input: { jobId: string }
   * What the changed design adds or takes off, as a draft for the customer to agree to.
   */
  registerLensAction("trades", "change-order-from-design", onJob({ design: true, open: true }, async (a) => {
    const r = await draftChange(a);
    if (!r.ok) return r;
    return { ok: true, result: { jobId: a.job.id, changed: r.changed, existing: !!r.existing, changeOrder: r.changeOrder || null, toPrice: unpriced(r.changeOrder?.lineItems).map((l) => l.desc) } };
  }));

  /**
   * change-order-create
   * input: { jobId: string, desc: string, amount: number }
   * Extra work agreed on site that has nothing to do with a design: one draft
   * for the customer to agree to, at the quote's tax. A negative amount takes work off.
   */
  registerLensAction("trades", "change-order-create", onJob({ open: true }, ({ job, quote, params }) => {
    if (!quote) return refuse("no_quote", "This job has no quote to change. Put the extra work on its invoice.");
    const desc = String(params.desc || "").trim().slice(0, 500), amount = Number(params.amount);
    if (!desc) return refuse("desc_required", "Say what the extra work is.");
    if (!Number.isFinite(amount) || !cents(amount) || Math.abs(amount) > 1e9) return refuse("amount_required", "Enter what it costs.");
    const orders = (job.changeOrders ||= []);
    const lineItems = [{ desc, qty: 1, unitPrice: Math.abs(cents(amount)), ...(amount < 0 ? { credit: true } : {}) }];
    const order = { id: uid("chg"), number: nextNumber(orders), status: "draft", reason: "", lineItems, ...money(lineItems, Number(quote.taxRate) || 0), createdAt: at(), updatedAt: at() };
    orders.push(order);
    stamp(job);
    return { ok: true, result: { jobId: job.id, changeOrder: order } };
  }));

  /** change-order-list input: { jobId: string } */
  registerLensAction("trades", "change-order-list", onJob({}, ({ job }) => ({ ok: true, result: { jobId: job.id, changeOrders: job.changeOrders || [] } })));

  /**
   * quote-drawing
   * input: { quoteId: string }
   * The design behind a quote as blueprint lines, with a place for each quoted part.
   */
  registerLensAction("trades", "quote-drawing", (ctx, _a, params = {}) => {
    try {
      const s = state(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const quote = bucket(s, "quotes", userId).find((q) => q.id === String(params.quoteId || ""));
      if (!quote?.design) return refuse("no_design", "This quote didn't come from a ConKay design.");
      const job = s.jobs.get(userId)?.get(quote.jobId);
      const drawing = drawingForQuote(ctx?.db, { design: job ? agreed(job, quote) : quote.design, userId });
      return drawing ? { ok: true, result: { quoteId: quote.id, drawing } } : refuse("design_not_found", "The design behind this quote is no longer in your account.");
    } catch (e) { return handlerFailure(e); }
  });

  const onDraft = (fn) => onJob({ open: true }, (a) => {
    const order = (a.job.changeOrders || []).find((o) => o.id === String(a.params.changeOrderId || ""));
    if (!order) return refuse("change_order_not_found", "That change order wasn't found.");
    if (order.status !== "draft") return refuse("change_order_closed", `This change order is already ${order.status}.`);
    return fn({ ...a, order }) || (stamp(a.job), { ok: true, result: { jobId: a.job.id, changeOrder: order } });
  });

  /**
   * change-order-update
   * input: { jobId: string, changeOrderId: string, lineItems: [{ desc, qty, unitPrice, credit?, noCharge? }] }
   */
  registerLensAction("trades", "change-order-update", onDraft(({ order, params }) => {
    const lines = (Array.isArray(params.lineItems) ? params.lineItems : []).slice(0, 200)
      .map((l) => ({ desc: String(l?.desc || "").trim().slice(0, 500), qty: Number(l?.qty), unitPrice: Number(l?.unitPrice), ...(l?.credit || order.lineItems.some((o) => o.credit && o.desc === l?.desc) ? { credit: true } : {}), ...(l?.noCharge && !(Number(l.unitPrice) > 0) ? { noCharge: true } : {}) }));
    if (!lines.length) return refuse("lines_required", "Keep at least one line.");
    const bad = lines.find((l) => !l.desc || !(l.qty > 0) || !Number.isFinite(l.unitPrice) || l.unitPrice < 0);
    if (bad) return refuse("invalid_line", "Each line needs a description, a quantity above zero and a price that isn't negative.");
    order.lineItems = keepNeedsPrice(order.lineItems, lines).map(({ needsPrice, ...l }) => (needsPrice && !l.noCharge ? { ...l, needsPrice } : l));
    Object.assign(order, money(order.lineItems, order.taxRate), { updatedAt: at() });
    return null;
  }));

  /** change-order-approve input: { jobId, changeOrderId } — the customer agreed to it. */
  registerLensAction("trades", "change-order-approve", onDraft(({ order }) => {
    const left = unpriced(order.lineItems);
    if (left.length) return askForPrices(left);
    order.status = "approved"; order.approvedAt = at();
    return null;
  }));

  /** change-order-decline input: { jobId, changeOrderId } — the customer said no. The design is not touched. */
  registerLensAction("trades", "change-order-decline", onDraft(({ order }) => { order.status = "declined"; order.declinedAt = at(); return null; }));

  const hours = (s, userId, job) => {
    const mine = bucket(s, "timesheets", userId).filter((t) => t.jobId === job.id);
    return { loggedHours: cents(mine.reduce((n, t) => n + (Number(t.durationMin) || 0), 0) / 60), stillClockedIn: mine.some((t) => !t.clockOut) };
  };

  /**
   * invoice-from-job
   * input: { jobId: string, dueDate?: string }
   * One invoice: what was quoted plus the changes the customer agreed to, at
   * the quote's tax. The hours logged are shown beside it and not added, as
   * the quote already priced the labour. Asking twice returns the same invoice.
   */
  registerLensAction("trades", "invoice-from-job", onJob({}, ({ s, userId, job, quote, params }) => {
    const invoices = bucket(s, "invoices", userId);
    const made = invoices.find((i) => i.id === job.invoiceId);
    if (made) return { ok: true, result: { invoice: made, existing: true, ...hours(s, userId, job) } };
    if (!quote || quote.status !== "accepted") return refuse("no_quote", "This job has no accepted quote to bill from. Make the invoice in Invoices.");
    if (job.status !== "completed") return refuse("job_not_finished", "Mark this job completed first, then invoice it.");
    const orders = job.changeOrders || [];
    const waiting = orders.find((o) => o.status === "draft");
    if (waiting) return refuse("change_waiting", `Change order ${waiting.number} is still waiting. Record the customer's yes or no first.`);
    let dueDate = null;
    if (params.dueDate) {
      dueDate = String(params.dueDate).slice(0, 10);
      if (!/^\d{4}-\d\d-\d\d$/.test(dueDate) || Number.isNaN(Date.parse(dueDate))) return refuse("invalid_due_date", "Pick a due date.");
    }
    const { lineItems, ...sums } = billOf(job, quote);
    if (!(sums.total > 0)) return refuse("nothing_to_bill", "The changes bring this job to zero or less, so there is nothing to bill.");
    if (!s.seq.has(userId)) s.seq.set(userId, { job: 1, invoice: 1 });
    const seq = s.seq.get(userId);
    const invoice = {
      id: uid("inv"), number: `INV-${String(seq.invoice).padStart(5, "0")}`,
      customerId: job.customerId, customerName: job.customerName || s.customers.get(userId)?.get(job.customerId)?.name || "", jobId: job.id, quoteId: quote.id,
      lineItems, ...sums, amountPaid: 0, status: "unpaid", dueDate, method: null, createdAt: at(),
      ...(job.design ? { design: agreedSummary(job, quote) } : {}),
    };
    seq.invoice++;
    invoices.push(invoice);
    job.invoiceId = invoice.id; job.status = "invoiced";
    stamp(job);
    return { ok: true, result: { invoice, existing: false, ...hours(s, userId, job) } };
  }));
  const agreedSummary = (job, quote) => { const d = agreed(job, quote); return { product: d.product, id: d.id, version: d.version, name: d.name, ready: d.ready, headline: d.headline }; };

  /**
   * record-line
   * input: { action: string, input: object }
   * One plain line about the record an approval card is asking about.
   */
  registerLensAction("trades", "record-line", (ctx, _a, params = {}) => {
    // A look-up: it reads what is there and must not create an empty shelf (state() and bucket() do).
    const s = globalThis._concordSTATE?.tradesLens;
    const userId = actor(ctx), i = params.input && typeof params.input === "object" ? params.input : {};
    const list = (name) => s?.[name]?.get(userId) || [];
    const job = s?.jobs.get(userId)?.get(String(i.jobId || ""));
    const usd = (n) => `$${(Number(n) || 0).toFixed(2)}`;
    const who = (id) => s?.customers.get(userId)?.get(id)?.name || "";
    const order = job?.changeOrders?.find((o) => o.id === i.changeOrderId);
    const quote = list("quotes").find((q) => q.id === (i.id || (job && !i.changeOrderId ? job.quoteId : "")));
    const invoice = list("invoices").find((v) => v.id === i.id);
    const text = order ? `Change order ${order.number}, ${job.description}, ${job.customerName}: ${usd(order.total)}`
      : invoice ? `${invoice.number}, ${invoice.customerName}: ${usd(invoice.total)}`
        : job && quote ? `${job.description}, ${job.customerName}: quoted ${usd(quote.total)}`
          : quote ? `${quote.title}, ${who(quote.customerId)}: ${usd(quote.total)}` : "";
    return { ok: true, result: { text } };
  });
}
