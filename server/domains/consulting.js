// server/domains/consulting.js
import { randomBytes } from "node:crypto";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { isHarnessFixtureName } from "../lib/harness-fixture.js";
import { toCsv } from "../lib/csv-lite.js";
import { buildInvoicePdf, buildProposalPdf, invoiceFigures } from "../lib/consulting-pdf.js";
export default function registerConsultingActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // Fail-CLOSED numeric coercion for the pure-compute money macros below.
  // `parseFloat("1e999")`/`parseFloat("Infinity")` both yield Infinity, and
  // `Infinity || fallback` is Infinity — so the old `parseFloat(x) || d` pattern
  // let a poisoned rate/hours flow straight into a fee/utilization total and emit
  // a money field rendering Infinity/NaN. `finPos` collapses any non-finite (or
  // negative) value to the supplied finite default, guaranteeing FINITE output.
  // SANE_MAX caps a single finite-but-absurd input (e.g. 1e308 from the assassin)
  // so the PRODUCT of rate × hours can never overflow to Infinity. 1e12 is far
  // above any real consulting rate/hour, so realistic values pass untouched.
  const SANE_MAX = 1e12;
  const finPos = (v, fallback = 0) => {
    const n = typeof v === "number" ? v : parseFloat(v);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.min(n, SANE_MAX);
  };
  // Finite signed coercion (NPS spans -100..+100), clamped to a sane band.
  const finSigned = (v, lo, hi, fallback = 0) => {
    const n = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
  };
  registerLensAction("consulting", "engagementScope", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const deliverables = Array.isArray(data.deliverables) ? data.deliverables : [];
    const rate = finPos(data.hourlyRate, 200) || 200;
    const hours = deliverables.reduce((s, d) => s + (finPos(d && d.hours, 8) || 8), 0);
    const totalFee = Math.round(hours * rate * 100) / 100;
    const contingency = Math.round(totalFee * 0.15 * 100) / 100;
    // Coerce each deliverable name to a string-or-null label. A poisoned
    // deliverables entry that is itself a bare number (e.g. NaN) makes
    // `d && d.name` short-circuit to that NaN — leaking a non-finite number into
    // the output. Normalise so `name` is never a raw number.
    const safeName = (d) => { const v = d && typeof d === "object" ? d.name : undefined; return (v == null || typeof v === "number") ? (typeof v === "string" ? v : null) : String(v); };
    return { ok: true, result: { client: data.client || artifact.title, deliverables: deliverables.map(d => { const h = finPos(d && d.hours, 8) || 8; return { name: safeName(d), hours: h, fee: Math.round(h * rate * 100) / 100 }; }), totalHours: hours, hourlyRate: rate, subtotal: totalFee, contingency, grandTotal: Math.round((totalFee + contingency) * 100) / 100, timeline: `${Math.ceil(hours / 40)} weeks at full-time` } };
  });
  registerLensAction("consulting", "utilizationRate", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const billableHours = finPos(data.billableHours, 0);
    const totalHours = finPos(data.totalHours, 40) || 40; // guard divide-by-zero
    const rate = billableHours / totalHours;
    const ratePct = Math.round(rate * 100);
    return { ok: true, result: { billableHours, totalHours, utilizationRate: ratePct, target: 75, variance: ratePct - 75, status: rate >= 0.8 ? "excellent" : rate >= 0.65 ? "on-target" : rate >= 0.5 ? "below-target" : "critical" } };
  });
  registerLensAction("consulting", "proposalScore", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const sections = ["executive-summary", "methodology", "timeline", "pricing", "team", "references"];
    const present = sections.filter(s => data[s] || data[s.replace("-", "")]);
    const score = Math.round((present.length / sections.length) * 100);
    return { ok: true, result: { score, sectionsPresent: present, sectionsMissing: sections.filter(s => !present.includes(s)), completeness: score >= 80 ? "ready-to-submit" : score >= 50 ? "needs-work" : "incomplete" } };
  });
  registerLensAction("consulting", "clientHealth", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const nps = finSigned(data.nps, -100, 100, 0);
    const invoicesPaid = finPos(data.invoicesPaid, 0);
    const invoicesTotal = finPos(data.invoicesTotal, 1) || 1; // guard divide-by-zero
    const responseTime = finPos(data.avgResponseDays, 3);
    const paymentRate = Math.round((invoicesPaid / invoicesTotal) * 100);
    const health = Math.round((Math.min(nps + 100, 200) / 200 * 30 + paymentRate / 100 * 40 + Math.max(0, 1 - responseTime / 14) * 30));
    return { ok: true, result: { client: data.client || artifact.title, nps, paymentRate, avgResponseDays: responseTime, healthScore: health, risk: health >= 70 ? "low" : health >= 40 ? "medium" : "high" } };
  });

  // ─── Engagement / client substrate (per-user, STATE-backed) ─────────
  function getConsultingState() {
    const STATE = globalThis._concordSTATE; if (!STATE) return null;
    if (!STATE.consultingLens) STATE.consultingLens = {};
    if (!(STATE.consultingLens.engagements instanceof Map)) STATE.consultingLens.engagements = new Map();
    return STATE.consultingLens;
  }
  function saveConsulting() { if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* */ } } }
  const csId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const csActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const csClean = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);
  const csNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const csEng = (s, u) => { if (!s.engagements.has(u)) s.engagements.set(u, []); return s.engagements.get(u); };

  registerLensAction("consulting", "engagement-create", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = csClean(params.name, 160);
    if (!name) return { ok: false, error: "engagement name required" };
    const eng = { id: csId("eng"), name, client: csClean(params.client, 160) || "Unspecified",
      rate: Math.max(0, csNum(params.rate)), budgetHours: Math.max(0, csNum(params.budgetHours)),
      status: "active", timeEntries: [], createdAt: new Date().toISOString() };
    csEng(s, csActor(ctx)).push(eng); saveConsulting();
    return { ok: true, result: { engagement: eng } };
  });
  registerLensAction("consulting", "engagement-list", (ctx, _a, _p = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const pj = globalThis._concordSTATE?.projectsLens;
    const myProjects = (pj && pj.projects instanceof Map && pj.projects.get(u)) || [];
    const myTasks = (pj && pj.tasks instanceof Map && pj.tasks.get(u)) || [];
    const engs = csEng(s, u).map((e) => {
      const linked = myProjects.find((p) => p.engagementId === e.id && !p.archived);
      const projectInfo = linked ? {
        projectId: linked.id, projectName: linked.name, projectKey: linked.key,
        openIssues: myTasks.filter((t) => t.projectId === linked.id && t.status !== "done" && t.status !== "cancelled").length,
      } : { projectId: null, projectName: null, projectKey: null, openIssues: 0 };
      const hours = e.timeEntries.reduce((n, t) => n + t.hours, 0);
      const billedHours = e.timeEntries.filter((t) => t.invoiceId).reduce((n, t) => n + t.hours, 0);
      return { ...e, ...projectInfo, loggedHours: csRound2(hours), billed: csRound2(hours * e.rate),
        unbilled: csRound2((hours - billedHours) * e.rate), invoiced: csRound2(billedHours * e.rate),
        utilizationPct: e.budgetHours > 0 ? Math.round((hours / e.budgetHours) * 100) : 0 };
    });
    return { ok: true, result: { engagements: engs, count: engs.length } };
  });
  registerLensAction("consulting", "engagement-update", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const e = csEng(s, csActor(ctx)).find((x) => x.id === params.id);
    if (!e) return { ok: false, error: "engagement not found" };
    if (params.status && ["active", "complete", "on_hold"].includes(params.status)) e.status = params.status;
    if (params.rate != null) e.rate = Math.max(0, csNum(params.rate));
    if (params.budgetHours != null) e.budgetHours = Math.max(0, csNum(params.budgetHours));
    saveConsulting();
    return { ok: true, result: { engagement: e } };
  });
  registerLensAction("consulting", "engagement-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = csEng(s, csActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "engagement not found" };
    const hours = (arr[i].timeEntries || []).reduce((n, t) => n + (Number(t.hours) || 0), 0);
    if (hours > 0 && params.confirmDeleteTime !== true) {
      return {
        ok: false,
        error: "engagement_has_time",
        hours: csRound2(hours),
        entries: (arr[i].timeEntries || []).length,
        message: `This engagement has ${(arr[i].timeEntries || []).length} time ${(arr[i].timeEntries || []).length === 1 ? "entry" : "entries"} (${csRound2(hours)} h) logged. Deleting it also deletes those time records.`,
      };
    }
    arr.splice(i, 1); saveConsulting();
    return { ok: true, result: { deleted: params.id, deletedHours: csRound2(hours) } };
  });
  registerLensAction("consulting", "time-log", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const e = csEng(s, csActor(ctx)).find((x) => x.id === params.engagementId);
    if (!e) return { ok: false, error: "engagement not found" };
    const hours = csNum(params.hours);
    if (hours <= 0) return { ok: false, error: "hours must be positive" };
    const entry = { id: csId("te"), hours, note: csClean(params.note, 300) || "",
      date: csClean(params.date, 30) || new Date().toISOString().slice(0, 10) };
    e.timeEntries.push(entry); saveConsulting();
    return { ok: true, result: { entry, billed: csRound2(hours * e.rate) } };
  });
  registerLensAction("consulting", "consulting-dashboard", (ctx, _a, _p = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const engs = csEng(s, csActor(ctx));
    let hours = 0, billed = 0;
    for (const e of engs) { const h = e.timeEntries.reduce((n, t) => n + t.hours, 0); hours += h; billed += h * e.rate; }
    return { ok: true, result: { engagements: engs.length, active: engs.filter((e) => e.status === "active").length,
      loggedHours: csRound2(hours), billed: csRound2(billed) } };
  });

  // ─── Per-user collection helpers for the extended workflow ──────────
  function csColl(s, key, u) {
    if (!(s[key] instanceof Map)) s[key] = new Map();
    if (!s[key].has(u)) s[key].set(u, []);
    return s[key].get(u);
  }
  const csRound2 = (n) => Math.round(n * 100) / 100;
  // A forgotten timer must not bill days. The clock and the logged entry
  // both stop at 12 hours; the caller can still discard instead of logging.
  // After CS_TIMER_ASK_HOURS the timer will not log on a plain Stop: the person is asked how many
  // hours were really worked (FIX-consulting-002), so a forgotten timer never bills by accident.
  const CS_TIMER_ASK_HOURS = 4;
  function csTimerElapsed(startedAt, now = Date.now()) {
    const raw = Math.max(0, (now - Number(startedAt || 0)) / 3600000);
    const capped = raw > 12;
    return { raw, hours: csRound2(capped ? 12 : raw), capped };
  }

  // ═══════════════════════════════════════════════════════════════════
  // [M] Invoice generation from logged time — paid/overdue states
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("consulting", "invoice-create", (ctx, _a, params = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const eng = csEng(s, u).find((x) => x.id === params.engagementId);
    if (!eng) return { ok: false, error: "engagement not found" };
    // Roll up unbilled time entries (no invoiceId yet).
    const unbilled = eng.timeEntries.filter((t) => !t.invoiceId);
    // FIX-consulting-013: the refusal reached the user as the raw
    // lowercase code. Keep the code (callers branch on it) and carry
    // the helpful sentence in `message`, the envelope's display field
    // (same shape as engagement-delete's refusal above).
    if (unbilled.length === 0) return { ok: false, error: "no unbilled time entries", message: "Log time on this engagement first — an invoice is generated from unbilled time entries." };
    const lineItems = unbilled.map((t) => ({
      timeEntryId: t.id, hours: t.hours, date: t.date,
      note: t.note || "Consulting services", rate: eng.rate, amount: csRound2(t.hours * eng.rate),
    }));
    const subtotal = csRound2(lineItems.reduce((n, l) => n + l.amount, 0));
    const taxRate = Math.max(0, Math.min(1, csNum(params.taxRate)));
    const tax = csRound2(subtotal * taxRate);
    const dueInDays = csNum(params.dueInDays) > 0 ? csNum(params.dueInDays) : 30;
    const issued = new Date();
    const due = new Date(issued.getTime() + dueInDays * 86400000);
    const invoices = csColl(s, "invoices", u);
    const number = `INV-${String(invoices.length + 1).padStart(4, "0")}`;
    const invoice = {
      id: csId("inv"), number, engagementId: eng.id, engagementName: eng.name,
      client: eng.client, lineItems, subtotal, taxRate, tax, total: csRound2(subtotal + tax),
      // A new invoice is a draft: nothing is owed until the owner issues it on purpose.
      status: "draft", dueInDays, issuedAt: null,
      dueDate: due.toISOString().slice(0, 10), paidAt: null, createdAt: issued.toISOString(),
    };
    for (const t of unbilled) t.invoiceId = invoice.id;
    invoices.push(invoice); saveConsulting();
    return { ok: true, result: { invoice } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "invoice-list", (ctx, _a, _p = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = new Date().toISOString().slice(0, 10);
    const invoices = csColl(s, "invoices", csActor(ctx)).map((inv) => ({
      ...inv,
      status: inv.status === "issued" && inv.dueDate < today ? "overdue" : inv.status,
    }));
    const outstanding = csRound2(invoices.filter((i) => i.status === "issued" || i.status === "overdue").reduce((n, i) => n + i.total, 0));
    const overdue = csRound2(invoices.filter((i) => i.status === "overdue").reduce((n, i) => n + i.total, 0));
    const collected = csRound2(invoices.filter((i) => i.status === "paid").reduce((n, i) => n + i.total, 0));
    return { ok: true, result: { invoices, count: invoices.length, outstanding, overdue, collected } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Files to hand to a client or an accountant (step 17) ────────────
  // The PDF and the CSV read the same records the screen shows, to the cent, with the same rounding.
  registerLensAction("consulting", "invoice-pdf", async (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const inv = csColl(s, "invoices", csActor(ctx)).find((x) => x.id === params.id);
    if (!inv) return { ok: false, error: "invoice not found" };
    const buf = await buildInvoicePdf(inv);
    return { ok: true, result: { fileName: `${inv.number}.pdf`, mime: "application/pdf", base64: buf.toString("base64"), total: inv.total, printed: invoiceFigures(inv) } };
  });
  registerLensAction("consulting", "proposal-pdf", async (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = csColl(s, "proposals", csActor(ctx)).find((x) => x.id === params.id);
    if (!p) return { ok: false, error: "proposal not found" };
    const buf = await buildProposalPdf(p);
    return { ok: true, result: { fileName: `${String(p.title).replace(/[^A-Za-z0-9]+/g, "-").slice(0, 60) || "proposal"}.pdf`, mime: "application/pdf", base64: buf.toString("base64") } };
  });
  registerLensAction("consulting", "time-export", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const engs = csEng(s, csActor(ctx)).filter((e) => !params.engagementId || e.id === params.engagementId);
    if (params.engagementId && !engs.length) return { ok: false, error: "engagement not found" };
    const rows = [];
    for (const e of engs) {for (const t of e.timeEntries || []) {
      rows.push([e.client, e.name, t.date, t.hours, e.rate, csRound2(t.hours * e.rate), t.issueRef || "", t.note || "", t.invoiceId ? "Invoiced" : "Unbilled"]);
    }}
    rows.sort((a, b) => String(a[2]).localeCompare(String(b[2])));
    const csv = toCsv(["Client", "Engagement", "Date", "Hours", "Rate", "Amount", "Issue", "Note", "Billing"], rows);
    return { ok: true, result: { fileName: "time-entries.csv", mime: "text/csv", text: csv, count: rows.length, hours: csRound2(rows.reduce((n, r) => n + Number(r[3]), 0)) } };
  });
  registerLensAction("consulting", "invoice-mark-paid", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const inv = csColl(s, "invoices", csActor(ctx)).find((x) => x.id === params.id);
    if (!inv) return { ok: false, error: "invoice not found" };
    if (inv.status !== "issued") return { ok: false, error: "invoice_not_issued", message: inv.status === "draft" ? "Issue the invoice before marking it paid." : `A ${inv.status} invoice cannot be marked paid.` };
    inv.status = "paid";
    inv.paidAt = csClean(params.paidAt, 30) || new Date().toISOString().slice(0, 10);
    saveConsulting();
    return { ok: true, result: { invoice: inv } };
  });
  registerLensAction("consulting", "invoice-issue", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const inv = csColl(s, "invoices", csActor(ctx)).find((x) => x.id === params.id);
    if (!inv) return { ok: false, error: "invoice not found" };
    if (inv.status !== "draft") return { ok: false, error: "invoice_not_draft", message: "Only a draft can be issued." };
    const now = new Date();
    inv.status = "issued";
    inv.issuedAt = now.toISOString().slice(0, 10);
    inv.dueDate = new Date(now.getTime() + (inv.dueInDays || 30) * 86400000).toISOString().slice(0, 10);
    saveConsulting();
    return { ok: true, result: { invoice: inv } };
  });
  function csReleaseEntries(s, u, inv) {
    const eng = csEng(s, u).find((x) => x.id === inv.engagementId);
    if (eng) for (const t of eng.timeEntries) if (t.invoiceId === inv.id) delete t.invoiceId;
  }
  // Only a draft can be deleted. An invoice that was issued stays on the books and is voided.
  registerLensAction("consulting", "invoice-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const arr = csColl(s, "invoices", u);
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "invoice not found" };
    if (arr[i].status !== "draft") return { ok: false, error: "invoice_not_draft", message: "An issued invoice cannot be deleted. Void it instead; it stays on the record." };
    csReleaseEntries(s, u, arr[i]);
    arr.splice(i, 1); saveConsulting();
    return { ok: true, result: { deleted: params.id } };
  });
  registerLensAction("consulting", "invoice-void", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const inv = csColl(s, "invoices", u).find((x) => x.id === params.id);
    if (!inv) return { ok: false, error: "invoice not found" };
    if (inv.status !== "issued") return { ok: false, error: "invoice_not_voidable", message: inv.status === "paid" ? "A paid invoice cannot be voided." : `A ${inv.status} invoice cannot be voided.` };
    inv.status = "void"; inv.voidedAt = new Date().toISOString().slice(0, 10);
    csReleaseEntries(s, u, inv);
    saveConsulting();
    return { ok: true, result: { invoice: inv } };
  });
  // Plain-text invoice document for PDF/print export (client renders to PDF).
  registerLensAction("consulting", "invoice-export", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const inv = csColl(s, "invoices", csActor(ctx)).find((x) => x.id === params.id);
    if (!inv) return { ok: false, error: "invoice not found" };
    const lines = [
      `INVOICE ${inv.number}`,
      `Client: ${inv.client}`,
      `Engagement: ${inv.engagementName}`,
      `Issued: ${inv.issuedAt}    Due: ${inv.dueDate}`,
      "",
      ...inv.lineItems.map((l) => `${l.date || ""}  ${l.hours != null ? `${l.hours}h  ` : ""}${l.note}  $${l.amount.toFixed(2)}`),
      "",
      `Subtotal: $${inv.subtotal.toFixed(2)}`,
      `Tax (${(inv.taxRate * 100).toFixed(1)}%): $${inv.tax.toFixed(2)}`,
      `TOTAL: $${inv.total.toFixed(2)}`,
    ];
    return { ok: true, result: { document: lines.join("\n"), invoice: inv } };
  });

  // ═══════════════════════════════════════════════════════════════════
  // [L] Proposal builder — reusable section templates + e-signature
  // ═══════════════════════════════════════════════════════════════════
  const PROPOSAL_TEMPLATES = {
    "executive-summary": "Engagement overview, business context, and the value this work delivers.",
    "scope-of-work": "Detailed list of deliverables, in-scope and out-of-scope boundaries.",
    "methodology": "Phased approach, frameworks applied, and how progress is measured.",
    "timeline": "Milestone schedule with start/end dates and dependency notes.",
    "team": "Named consultants, roles, and relevant qualifications.",
    "pricing": "Fee structure, payment schedule, and assumptions.",
    "terms": "Contractual terms, confidentiality, and change-order process.",
    "references": "Comparable past engagements and outcomes.",
  };
  registerLensAction("consulting", "proposal-templates", (_ctx, _a, _p = {}) => {
    return { ok: true, result: {
      sections: Object.entries(PROPOSAL_TEMPLATES).map(([key, prompt]) => ({ key, prompt })),
    } };
  });
  registerLensAction("consulting", "proposal-create", (ctx, _a, params = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = csClean(params.title, 160);
    if (!title) return { ok: false, error: "proposal title required" };
    const sectionKeys = Array.isArray(params.sections) ? params.sections : Object.keys(PROPOSAL_TEMPLATES);
    const sections = sectionKeys
      .filter((k) => PROPOSAL_TEMPLATES[k])
      .map((k) => ({ key: k, prompt: PROPOSAL_TEMPLATES[k], content: "" }));
    const proposal = {
      id: csId("prop"), title, client: csClean(params.client, 160) || "Unspecified",
      value: Math.max(0, csNum(params.value)), sections, status: "draft",
      signature: null, createdAt: new Date().toISOString(),
    };
    csColl(s, "proposals", csActor(ctx)).push(proposal); saveConsulting();
    return { ok: true, result: { proposal } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "proposal-list", (ctx, _a, _p = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const proposals = csColl(s, "proposals", csActor(ctx)).map((p) => {
      const filled = p.sections.filter((sec) => sec.content && sec.content.trim()).length;
      // F5: expose the section counts beside the content completeness so a
      // surface can show "8 sections · 0% complete" — the creation-time
      // sections counted, the percentage still computed from real content.
      return { ...p, sectionCount: p.sections.length, filledCount: filled,
        completeness: p.sections.length ? Math.round((filled / p.sections.length) * 100) : 0 };
    });
    return { ok: true, result: { proposals, count: proposals.length } };
  });
  registerLensAction("consulting", "proposal-update-section", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = csColl(s, "proposals", csActor(ctx)).find((x) => x.id === params.id);
    if (!p) return { ok: false, error: "proposal not found" };
    const sec = p.sections.find((x) => x.key === params.sectionKey);
    if (!sec) return { ok: false, error: "section not found" };
    sec.content = csClean(params.content, 4000);
    saveConsulting();
    return { ok: true, result: { proposal: p } };
  });
  // FIX-consulting-013: proposals could be assembled, filled and signed
  // but never generated into a document. proposal-generate assembles
  // the caller's proposal (title, client, value, filled sections in
  // order) into a plain-text/markdown document the surface can hand
  // the user. Owner-scoped like every other proposal verb.
  registerLensAction("consulting", "proposal-generate", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = csColl(s, "proposals", csActor(ctx)).find((x) => x.id === params.id);
    if (!p) return { ok: false, error: "proposal not found" };
    const lines = [
      `# ${p.title}`,
      "",
      `Client: ${p.client}`,
      `Estimated value: $${Number(p.value || 0).toLocaleString()}`,
      `Status: ${p.status}`,
    ];
    if (p.signature) lines.push(`Signed by ${p.signature.signerName} on ${p.signature.signedAt}`);
    for (const sec of p.sections) {
      lines.push("", `## ${sec.key.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`, "");
      lines.push(sec.content && sec.content.trim() ? sec.content.trim() : "_(not yet written)_");
    }
    const filled = p.sections.filter((sec) => sec.content && sec.content.trim()).length;
    return { ok: true, result: {
      document: lines.join("\n"),
      filename: `${p.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "proposal"}.md`,
      completeness: p.sections.length ? Math.round((filled / p.sections.length) * 100) : 0,
    } };
  });
  // Only the client signs, from their own link. The owner cannot sign for them (dossier step 9).
  registerLensAction("consulting", "proposal-sign", (_ctx, _a, _params = {}) => ({
    ok: false, error: "client_must_sign",
    message: "Only the client can sign. Send them the link and they sign it themselves.",
  }));
  // Send = mint a client link (192 random bits). Sending again replaces the old link.
  registerLensAction("consulting", "proposal-send", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = csColl(s, "proposals", csActor(ctx)).find((x) => x.id === params.id);
    if (!p) return { ok: false, error: "proposal not found" };
    if (p.status === "accepted") return { ok: false, error: "already_signed", message: "This proposal is already signed." };
    const days = Math.min(365, Math.max(0, csNum(params.expiresInDays)));
    p.signToken = randomBytes(24).toString("base64url");
    p.signExpiresAt = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null;
    p.status = "sent"; p.sentAt = new Date().toISOString();
    saveConsulting();
    return { ok: true, result: { proposal: p } };
  });
  function csFindProposalByToken(s, token) {
    const t = String(token || "");
    if (t.length < 20 || !(s.proposals instanceof Map)) return null;
    for (const [, arr] of s.proposals) {
      const item = arr.find((x) => x.signToken === t);
      if (item) return item;
    }
    return null;
  }
  const csProposalState = (p) => !p ? "unknown" : (p.signExpiresAt && Date.parse(p.signExpiresAt) < Date.now()) ? "expired" : "ok";
  const csProposalClientView = (p) => ({
    title: p.title, client: p.client, value: p.value, status: p.status,
    sections: p.sections.filter((x) => x.content && x.content.trim()).map((x) => ({ key: x.key, content: x.content })),
    signature: p.signature ? { signerName: p.signature.signerName, signedAt: p.signature.signedAt } : null,
    expiresAt: p.signExpiresAt || null,
  });
  registerLensAction("consulting", "proposal-view", (_ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = csFindProposalByToken(s, params.token);
    const st = csProposalState(p);
    if (st === "unknown") return { ok: false, error: "link_not_found" };
    if (st !== "ok") return { ok: false, error: `link_${st}` };
    return { ok: true, result: { proposal: csProposalClientView(p) } };
  });
  registerLensAction("consulting", "proposal-client-sign", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = csFindProposalByToken(s, params.token);
    const st = csProposalState(p);
    if (st === "unknown") return { ok: false, error: "link_not_found" };
    if (st !== "ok") return { ok: false, error: `link_${st}` };
    if (p.status === "accepted") return { ok: false, error: "already_signed" };
    const signer = csClean(params.signerName, 120);
    if (!signer) return { ok: false, error: "name_required" };
    if (params.consent !== true) return { ok: false, error: "consent_required" };
    p.signature = { signerName: signer, signedAt: new Date().toISOString(), ip: csClean(params.ip, 60) || "unknown" };
    p.status = "accepted";
    // A signed proposal becomes an engagement on the consultant's side. The rate is theirs to set.
    let owner = null;
    for (const [u, arr] of s.proposals) if (arr.includes(p)) owner = u;
    if (owner) {
      const eng = { id: csId("eng"), name: p.title, client: p.client, rate: 0, budgetHours: 0,
        status: "active", timeEntries: [], createdAt: new Date().toISOString(), proposalId: p.id };
      csEng(s, owner).push(eng);
      p.engagementId = eng.id;
    }
    saveConsulting();
    return { ok: true, result: { proposal: csProposalClientView(p) } };
  });
  registerLensAction("consulting", "proposal-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = csColl(s, "proposals", csActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "proposal not found" };
    arr.splice(i, 1); saveConsulting();
    return { ok: true, result: { deleted: params.id } };
  });

  // ═══════════════════════════════════════════════════════════════════
  // [M] Resource / staffing planner — allocate consultants over time
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("consulting", "consultant-create", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = csClean(params.name, 120);
    if (!name) return { ok: false, error: "consultant name required" };
    // FIX-consulting-012: refuse new harness fixtures at the door (the
    // art.js pattern) — a consultant named like a test-harness value
    // is a fixture, not a person on the roster.
    if (isHarnessFixtureName(name)) return { ok: false, error: "that name looks like a test-harness value — give the consultant a real name" };
    const consultant = {
      id: csId("con"), name, role: csClean(params.role, 80) || "Consultant",
      weeklyCapacity: csNum(params.weeklyCapacity) > 0 ? csNum(params.weeklyCapacity) : 40,
      costRate: Math.max(0, csNum(params.costRate)), createdAt: new Date().toISOString(),
    };
    csColl(s, "consultants", csActor(ctx)).push(consultant); saveConsulting();
    return { ok: true, result: { consultant } };
  });
  // Staffing reads project members: everyone with access to the project becomes a person on the
  // roster (once). Names come from their Concord account; nothing is invented.
  registerLensAction("consulting", "staffing-from-project", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const pj = globalThis._concordSTATE?.projectsLens;
    const project = pj && pj.projects instanceof Map ? (pj.projects.get(u) || []).find((x) => x.id === params.projectId) : null;
    if (!project) return { ok: false, error: "project not found" };
    const members = typeof globalThis._concordProjectMembers === "function" ? globalThis._concordProjectMembers(u, project.id) : null;
    if (!members) return { ok: false, error: "members_unavailable", message: "Project members could not be read." };
    const roster = csColl(s, "consultants", u);
    const added = [];
    for (const m of members) {
      if (roster.some((c) => c.memberUserId === m.userId)) continue;
      const c = { id: csId("con"), name: csClean(m.name, 120) || "Concord member", role: m.level === "owner" ? "Owner" : "Team member",
        weeklyCapacity: 40, costRate: 0, memberUserId: m.userId, createdAt: new Date().toISOString() };
      roster.push(c); added.push(c);
    }
    if (added.length) saveConsulting();
    return { ok: true, result: { added, alreadyOnRoster: members.length - added.length } };
  });
  registerLensAction("consulting", "consultant-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const arr = csColl(s, "consultants", u);
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "consultant not found" };
    arr.splice(i, 1);
    const allocs = csColl(s, "allocations", u);
    for (let j = allocs.length - 1; j >= 0; j--) if (allocs[j].consultantId === params.id) allocs.splice(j, 1);
    saveConsulting();
    return { ok: true, result: { deleted: params.id } };
  });
  registerLensAction("consulting", "allocation-create", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const consultant = csColl(s, "consultants", u).find((x) => x.id === params.consultantId);
    if (!consultant) return { ok: false, error: "consultant not found" };
    const eng = csEng(s, u).find((x) => x.id === params.engagementId);
    if (!eng) return { ok: false, error: "engagement not found" };
    const week = csClean(params.week, 20);
    if (!week) return { ok: false, error: "week required (e.g. 2026-W21)" };
    const hours = csNum(params.hours);
    if (hours <= 0) return { ok: false, error: "hours must be positive" };
    const alloc = { id: csId("alloc"), consultantId: consultant.id, engagementId: eng.id,
      week, hours, createdAt: new Date().toISOString() };
    csColl(s, "allocations", u).push(alloc); saveConsulting();
    return { ok: true, result: { allocation: alloc } };
  });
  registerLensAction("consulting", "allocation-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = csColl(s, "allocations", csActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "allocation not found" };
    arr.splice(i, 1); saveConsulting();
    return { ok: true, result: { deleted: params.id } };
  });
  registerLensAction("consulting", "staffing-plan", (ctx, _a, _p = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    // FIX-consulting-012: harness fixture rows that leaked into the
    // roster in earlier QA runs stay out of the staffing lists (the
    // art/mentorship pattern). Read-side only — the stored rows are
    // never rewritten from code, and the owner can still delete the
    // fixture through consultant-delete.
    const consultants = csColl(s, "consultants", u).filter((c) => !isHarnessFixtureName(c?.name));
    const allocs = csColl(s, "allocations", u);
    const engs = csEng(s, u);
    const rows = consultants.map((c) => {
      const own = allocs.filter((a) => a.consultantId === c.id);
      const weeks = {};
      for (const a of own) weeks[a.week] = (weeks[a.week] || 0) + a.hours;
      const byWeek = Object.entries(weeks).map(([week, hours]) => ({
        week, hours, capacity: c.weeklyCapacity,
        utilizationPct: c.weeklyCapacity > 0 ? Math.round((hours / c.weeklyCapacity) * 100) : 0,
        overbooked: hours > c.weeklyCapacity,
      })).sort((x, y) => x.week.localeCompare(y.week));
      return { consultantId: c.id, name: c.name, role: c.role, weeklyCapacity: c.weeklyCapacity, byWeek };
    });
    const allocations = allocs.map((a) => ({
      ...a,
      consultantName: (consultants.find((c) => c.id === a.consultantId) || {}).name || "—",
      engagementName: (engs.find((e) => e.id === a.engagementId) || {}).name || "—",
    }));
    return { ok: true, result: { rows, allocations, consultants: consultants.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══════════════════════════════════════════════════════════════════
  // [M] Expense tracking + reimbursables attached to engagements
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("consulting", "expense-create", (ctx, _a, params = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const eng = csEng(s, u).find((x) => x.id === params.engagementId);
    if (!eng) return { ok: false, error: "engagement not found" };
    const amount = csNum(params.amount);
    if (amount <= 0) return { ok: false, error: "amount must be positive" };
    const desc = csClean(params.description, 200);
    if (!desc) return { ok: false, error: "description required" };
    const expense = {
      id: csId("exp"), engagementId: eng.id, engagementName: eng.name,
      description: desc, category: csClean(params.category, 60) || "General",
      amount: csRound2(amount), reimbursable: params.reimbursable !== false,
      // Billable-to-client is its own control (Consulting F7), distinct from
      // reimbursable-by-the-firm; it is set deliberately, never pre-checked.
      billable: params.billable === true,
      status: "pending", date: csClean(params.date, 30) || new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString(),
    };
    csColl(s, "expenses", u).push(expense); saveConsulting();
    return { ok: true, result: { expense } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "expense-list", (ctx, _a, params = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let expenses = csColl(s, "expenses", csActor(ctx));
    if (params.engagementId) expenses = expenses.filter((e) => e.engagementId === params.engagementId);
    const total = csRound2(expenses.reduce((n, e) => n + e.amount, 0));
    const reimbursable = csRound2(expenses.filter((e) => e.reimbursable).reduce((n, e) => n + e.amount, 0));
    const billable = csRound2(expenses.filter((e) => e.billable).reduce((n, e) => n + e.amount, 0));
    const approved = csRound2(expenses.filter((e) => e.status === "approved").reduce((n, e) => n + e.amount, 0));
    return { ok: true, result: { expenses, count: expenses.length, total, reimbursable, billable, approved } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "expense-update", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const e = csColl(s, "expenses", csActor(ctx)).find((x) => x.id === params.id);
    if (!e) return { ok: false, error: "expense not found" };
    if (params.status && ["pending", "approved", "rejected", "reimbursed"].includes(params.status)) e.status = params.status;
    if (params.amount != null && csNum(params.amount) > 0) e.amount = csRound2(csNum(params.amount));
    if (params.reimbursable != null) e.reimbursable = !!params.reimbursable;
    saveConsulting();
    return { ok: true, result: { expense: e } };
  });
  registerLensAction("consulting", "expense-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = csColl(s, "expenses", csActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "expense not found" };
    arr.splice(i, 1); saveConsulting();
    return { ok: true, result: { deleted: params.id } };
  });

  // ═══════════════════════════════════════════════════════════════════
  // [S] Live start/stop timer
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("consulting", "timer-start", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const eng = csEng(s, u).find((x) => x.id === params.engagementId);
    if (!eng) return { ok: false, error: "engagement not found" };
    if (!(s.timers instanceof Map)) s.timers = new Map();
    if (s.timers.get(u)) return { ok: false, error: "timer already running" };
    const timer = { engagementId: eng.id, engagementName: eng.name,
      note: csClean(params.note, 300) || "", startedAt: Date.now() };
    s.timers.set(u, timer); saveConsulting();
    return { ok: true, result: { timer } };
  });
  registerLensAction("consulting", "timer-status", (ctx, _a, _p = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.timers instanceof Map)) s.timers = new Map();
    const timer = s.timers.get(csActor(ctx));
    if (!timer) return { ok: true, result: { running: false } };
    const elapsed = csTimerElapsed(timer.startedAt);
    return { ok: true, result: { running: true, timer,
      elapsedHours: elapsed.hours, capped: elapsed.capped, capHours: 12,
      needsConfirm: elapsed.raw > CS_TIMER_ASK_HOURS, askAfterHours: CS_TIMER_ASK_HOURS } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "timer-stop", (ctx, _a, params = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    if (!(s.timers instanceof Map)) s.timers = new Map();
    const timer = s.timers.get(u);
    if (!timer) return { ok: false, error: "no timer running" };
    const eng = csEng(s, u).find((x) => x.id === timer.engagementId);
    if (!eng) { s.timers.delete(u); return { ok: false, error: "engagement no longer exists" }; }
    const elapsed = csTimerElapsed(timer.startedAt);
    let hours = Math.max(0.01, elapsed.hours);
    if (elapsed.raw > CS_TIMER_ASK_HOURS) {
      const said = params.confirmHours == null ? null : csNum(params.confirmHours);
      if (said == null) {
        return { ok: false, error: "timer_needs_confirm",
          message: `This timer has run ${elapsed.hours} hours. Say how many hours you actually worked, or discard it.`,
          elapsedHours: elapsed.hours, capped: elapsed.capped, askAfterHours: CS_TIMER_ASK_HOURS };
      }
      if (!(said > 0) || said > elapsed.hours) {
        return { ok: false, error: "confirm_hours_out_of_range",
          message: `Hours must be more than 0 and no more than ${elapsed.hours}.` };
      }
      hours = csRound2(said);
    }
    const entry = { id: csId("te"), hours, note: csClean(params.note, 300) || timer.note,
      date: new Date().toISOString().slice(0, 10) };
    if (timer.issueRef) { entry.issueRef = timer.issueRef; entry.taskId = timer.taskId || null; }
    eng.timeEntries.push(entry); s.timers.delete(u); saveConsulting();
    return { ok: true, result: { entry, billed: csRound2(hours * eng.rate) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "timer-cancel", (ctx, _a, _p = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.timers instanceof Map)) s.timers = new Map();
    s.timers.delete(csActor(ctx)); saveConsulting();
    return { ok: true, result: { cancelled: true } };
  });

  // ═══════════════════════════════════════════════════════════════════
  // [M] Retainer / recurring-billing support
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("consulting", "retainer-create", (ctx, _a, params = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const client = csClean(params.client, 160);
    if (!client) return { ok: false, error: "client required" };
    const amount = csNum(params.monthlyAmount);
    if (amount <= 0) return { ok: false, error: "monthlyAmount must be positive" };
    const cadence = ["weekly", "monthly", "quarterly"].includes(params.cadence) ? params.cadence : "monthly";
    const retainer = {
      id: csId("ret"), client, label: csClean(params.label, 120) || `${client} retainer`,
      monthlyAmount: csRound2(amount), cadence,
      includedHours: Math.max(0, csNum(params.includedHours)),
      status: "active", periods: [], nextBillDate: csClean(params.startDate, 30) || new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString(),
    };
    csColl(s, "retainers", csActor(ctx)).push(retainer); saveConsulting();
    return { ok: true, result: { retainer } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "retainer-list", (ctx, _a, _p = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const retainers = csColl(s, "retainers", csActor(ctx));
    const mrr = csRound2(retainers.filter((r) => r.status === "active").reduce((n, r) => {
      const mult = r.cadence === "weekly" ? 4.33 : r.cadence === "quarterly" ? 1 / 3 : 1;
      return n + r.monthlyAmount * mult;
    }, 0));
    return { ok: true, result: { retainers, count: retainers.length, mrr } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "retainer-bill", (ctx, _a, params = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const r = csColl(s, "retainers", csActor(ctx)).find((x) => x.id === params.id);
    if (!r) return { ok: false, error: "retainer not found" };
    const period = {
      id: csId("rp"), amount: r.monthlyAmount, hoursUsed: Math.max(0, csNum(params.hoursUsed)),
      includedHours: r.includedHours,
      billedAt: csClean(params.billedAt, 30) || new Date().toISOString().slice(0, 10),
      status: "billed",
    };
    period.overageHours = Math.max(0, period.hoursUsed - r.includedHours);
    // Close the retainer→invoice loop (Consulting F6): billing a period
    // mints a real invoice in the same collection and numbering the
    // time-based invoice path uses, so the period's charge exists in
    // invoice-list / collected / mark-paid like any other invoice. The
    // invoice carries retainerId (engagementId stays null — a retainer is
    // not an engagement and has no time entries to roll up).
    const invoices = csColl(s, "invoices", csActor(ctx));
    const number = `INV-${String(invoices.length + 1).padStart(4, "0")}`;
    const taxRate = Math.max(0, Math.min(1, csNum(params.taxRate)));
    const tax = csRound2(period.amount * taxRate);
    const dueInDays = csNum(params.dueInDays) > 0 ? csNum(params.dueInDays) : 30;
    const due = new Date(new Date(period.billedAt + "T00:00:00Z").getTime() + dueInDays * 86400000);
    const invoice = {
      id: csId("inv"), number, engagementId: null, retainerId: r.id,
      engagementName: r.label, client: r.client,
      lineItems: [{ date: period.billedAt, note: `${r.label} — ${r.cadence} retainer period`, amount: period.amount }],
      subtotal: period.amount, taxRate, tax, total: csRound2(period.amount + tax),
      status: "issued", issuedAt: period.billedAt,
      dueDate: due.toISOString().slice(0, 10), paidAt: null, createdAt: new Date().toISOString(),
    };
    invoices.push(invoice);
    period.invoiceId = invoice.id;
    period.invoiceNumber = number;
    r.periods.push(period);
    // advance nextBillDate
    const days = r.cadence === "weekly" ? 7 : r.cadence === "quarterly" ? 91 : 30;
    r.nextBillDate = new Date(new Date(r.nextBillDate + "T00:00:00Z").getTime() + days * 86400000)
      .toISOString().slice(0, 10);
    saveConsulting();
    return { ok: true, result: { retainer: r, period, invoice } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("consulting", "retainer-update", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const r = csColl(s, "retainers", csActor(ctx)).find((x) => x.id === params.id);
    if (!r) return { ok: false, error: "retainer not found" };
    if (params.status && ["active", "paused", "ended"].includes(params.status)) r.status = params.status;
    if (params.monthlyAmount != null && csNum(params.monthlyAmount) > 0) r.monthlyAmount = csRound2(csNum(params.monthlyAmount));
    saveConsulting();
    return { ok: true, result: { retainer: r } };
  });
  registerLensAction("consulting", "retainer-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = csColl(s, "retainers", csActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "retainer not found" };
    arr.splice(i, 1); saveConsulting();
    return { ok: true, result: { deleted: params.id } };
  });

  // ═══════════════════════════════════════════════════════════════════
  // [S] Project profitability report — cost vs billed margin
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("consulting", "profitability-report", (ctx, _a, _p = {}) => {
  try {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const engs = csEng(s, u);
    const expenses = csColl(s, "expenses", u);
    const consultants = csColl(s, "consultants", u);
    const allocs = csColl(s, "allocations", u);
    // Blended internal cost rate: average of consultant costRates, fallback 60% of bill rate.
    const avgCostRate = consultants.length
      ? consultants.reduce((n, c) => n + c.costRate, 0) / consultants.length : 0;
    const rows = engs.map((e) => {
      const hours = e.timeEntries.reduce((n, t) => n + t.hours, 0);
      const billed = csRound2(hours * e.rate);
      const engExpenses = csRound2(expenses.filter((x) => x.engagementId === e.id).reduce((n, x) => n + x.amount, 0));
      const allocHours = allocs.filter((a) => a.engagementId === e.id).reduce((n, a) => n + a.hours, 0);
      const costRate = avgCostRate > 0 ? avgCostRate : csRound2(e.rate * 0.6);
      const laborCost = csRound2((hours || allocHours) * costRate);
      const totalCost = csRound2(laborCost + engExpenses);
      const margin = csRound2(billed - totalCost);
      const marginPct = billed > 0 ? Math.round((margin / billed) * 100) : 0;
      return { engagementId: e.id, name: e.name, client: e.client, hours, billed,
        laborCost, expenses: engExpenses, totalCost, margin, marginPct,
        health: marginPct >= 40 ? "healthy" : marginPct >= 15 ? "thin" : "loss-making" };
    });
    const totalBilled = csRound2(rows.reduce((n, r) => n + r.billed, 0));
    const totalCost = csRound2(rows.reduce((n, r) => n + r.totalCost, 0));
    const totalMargin = csRound2(totalBilled - totalCost);
    return { ok: true, result: { rows, totalBilled, totalCost, totalMargin,
      overallMarginPct: totalBilled > 0 ? Math.round((totalMargin / totalBilled) * 100) : 0 } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══════════════════════════════════════════════════════════════════
  // [M] Client portal — shared deliverables + external approvals
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("consulting", "portal-share", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const u = csActor(ctx);
    const title = csClean(params.title, 160);
    if (!title) return { ok: false, error: "deliverable title required" };
    let engagementName = "";
    if (params.engagementId) {
      const eng = csEng(s, u).find((x) => x.id === params.engagementId);
      if (!eng) return { ok: false, error: "engagement not found" };
      engagementName = eng.name;
    }
    const expiresInDays = Math.min(365, Math.max(0, csNum(params.expiresInDays)));
    const item = {
      id: csId("share"), title, engagementId: params.engagementId || null, engagementName,
      client: csClean(params.client, 160) || "Unspecified",
      summary: csClean(params.summary, 1000),
      link: csClean(params.link, 500),
      // 192 random bits: the token is the only thing between a stranger and the client's deliverable.
      shareToken: randomBytes(24).toString("base64url"), approvalStatus: "awaiting",
      expiresAt: expiresInDays > 0 ? new Date(Date.now() + expiresInDays * 86400000).toISOString() : null,
      revokedAt: null,
      approvalNote: "", approvedBy: "", approvedAt: null,
      sharedAt: new Date().toISOString(),
    };
    csColl(s, "shares", u).push(item); saveConsulting();
    return { ok: true, result: { share: item } };
  });
  registerLensAction("consulting", "portal-list", (ctx, _a, _p = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const shares = csColl(s, "shares", csActor(ctx));
    return { ok: true, result: { shares, count: shares.length,
      awaiting: shares.filter((x) => x.approvalStatus === "awaiting").length,
      approved: shares.filter((x) => x.approvalStatus === "approved").length } };
  });
  // ── Public, token-only client side ─────────────────────────────────────
  // The client has no Concord account. The token is the only identifier; it resolves to exactly one
  // share, never expires silently (an expired or revoked link says so), and only the client's own
  // decision can change the approval fields. The owner can no longer record a decision for them.
  function csFindByToken(s, token) {
    const t = String(token || "");
    if (t.length < 20 || !(s.shares instanceof Map)) return null;
    for (const [, arr] of s.shares) {
      const item = arr.find((x) => x.shareToken === t);
      if (item) return item;
    }
    return null;
  }
  function csLinkState(item) {
    if (!item) return "unknown";
    if (item.revokedAt) return "revoked";
    if (item.expiresAt && Date.parse(item.expiresAt) < Date.now()) return "expired";
    return "ok";
  }
  const csClientView = (item) => ({
    title: item.title, client: item.client, engagementName: item.engagementName,
    summary: item.summary, link: item.link, sharedAt: item.sharedAt,
    approvalStatus: item.approvalStatus, approvalNote: item.approvalNote,
    approvedBy: item.approvedBy, approvedAt: item.approvedAt, expiresAt: item.expiresAt,
  });
  registerLensAction("consulting", "portal-view", (_ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = csFindByToken(s, params.token);
    const state = csLinkState(item);
    if (state === "unknown") return { ok: false, error: "link_not_found" };
    if (state !== "ok") return { ok: false, error: `link_${state}` };
    return { ok: true, result: { share: csClientView(item) } };
  });
  registerLensAction("consulting", "portal-client-respond", (_ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = csFindByToken(s, params.token);
    const state = csLinkState(item);
    if (state === "unknown") return { ok: false, error: "link_not_found" };
    if (state !== "ok") return { ok: false, error: `link_${state}` };
    const decision = ["approved", "rejected", "changes-requested"].includes(params.decision) ? params.decision : null;
    if (!decision) return { ok: false, error: "decision must be approved|rejected|changes-requested" };
    const name = csClean(params.name, 120);
    if (!name) return { ok: false, error: "name_required" };
    if (item.approvalStatus === "approved") return { ok: false, error: "already_approved" };
    item.approvalStatus = decision;
    item.approvalNote = csClean(params.note, 1000);
    item.approvedBy = name;
    item.approvedAt = new Date().toISOString();
    saveConsulting();
    return { ok: true, result: { share: csClientView(item) } };
  });
  // Revoke kills the link at once (the record and any decision stay); the owner can share again for a new token.
  registerLensAction("consulting", "portal-revoke", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = csColl(s, "shares", csActor(ctx)).find((x) => x.id === params.id);
    if (!item) return { ok: false, error: "shared item not found" };
    item.revokedAt = new Date().toISOString(); saveConsulting();
    return { ok: true, result: { share: item } };
  });
  registerLensAction("consulting", "portal-delete", (ctx, _a, params = {}) => {
    const s = getConsultingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = csColl(s, "shares", csActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "shared item not found" };
    arr.splice(i, 1); saveConsulting();
    return { ok: true, result: { deleted: params.id } };
  });
}
