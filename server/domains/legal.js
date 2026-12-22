// Track D (CURATION): `procedure-reference` below reads a small, authored,
// cited reference table of real state civil-procedure rules
// (content/court-procedure-reference.json via
// server/lib/court-procedure-reference.js) — mirroring the
// healthcare.protocolMatch / content/healthcare-protocols.json pattern. See
// that lib file's header for the full honesty rationale. This closes the
// "No cross-jurisdiction state-specific court rules... no free/open
// equivalent dataset to wire" gap noted in
// docs/lens-specs/legal-capability-map.md as DATA-SOURCING — reclassified
// to CURATION because the primary source (state rules of civil procedure)
// is real public-domain legal text, just not aggregated behind a free API.
import { matchName } from "../lib/legal-conflicts.js";
import { buildInvoicePdf } from "../lib/legal-invoice-pdf.js";
import { buildIcs } from "../lib/legal-ics.js";
import { rollForward } from "../lib/legal-holidays.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { getProcedureForState, listProcedureStates, listProcedureStateSummaries } from "../lib/court-procedure-reference.js";
import { createHash } from "node:crypto";
import { moneyOrNull, badNumber, boundedNum } from "../lib/finite-input.js";
import { measuredPercent } from "../lib/measured-rate.js";
import { registerEsignProvider, issueSigningLinks, deliverSigningLinks, revokeSigningLinks } from "../lib/esign-links.js";

export default function registerLegalActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  const _legalHandlers = new Map();
  { const _reg = registerLensAction; registerLensAction = (d, n, f) => { if (d === "legal") _legalHandlers.set(n, f); return _reg(d, n, f); }; }
  // Fail-CLOSED numeric coercion. parseFloat("Infinity") === Infinity and
  // Number("1e999") === Infinity both slip past a bare `|| 0`, leaking a
  // non-finite value into a rendered total. finiteNum rejects NaN/±Infinity and
  // any non-finite coercion back to the supplied fallback (default 0).
  const finiteNum = (v, fallback = 0) => {
    const n = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  };

  registerLensAction("legal", "deadlineCheck", (ctx, artifact, params) => {
    const now = new Date();
    const items = artifact.data?.items || [];
    const upcoming = items.filter(i => {
      if (!i.deadline) return false;
      const dl = new Date(i.deadline);
      const daysUntil = (dl - now) / (1000 * 60 * 60 * 24);
      return daysUntil >= 0 && daysUntil <= (params.daysAhead || 30);
    }).map(i => ({
      ...i,
      daysUntil: Math.ceil((new Date(i.deadline) - now) / (1000 * 60 * 60 * 24)),
    })).sort((a, b) => a.daysUntil - b.daysUntil);
    return { ok: true, result: { upcoming, count: upcoming.length } };
  });

  registerLensAction("legal", "contractRenewal", (ctx, artifact, _params) => {
    const expiryDate = artifact.data?.expiryDate ? new Date(artifact.data.expiryDate) : null;
    if (!expiryDate) return { ok: true, result: { status: "no_expiry", message: "No expiry date set" } };
    // Fail-CLOSED: an unparseable expiry date would yield a NaN daysUntilExpiry
    // that leaks into the rendered urgency band — reject it as no_expiry.
    if (Number.isNaN(expiryDate.getTime())) return { ok: true, result: { status: "no_expiry", message: "Invalid expiry date" } };
    const now = new Date();
    const daysUntilExpiry = Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24));
    const autoRenewal = artifact.data?.renewalType === 'auto';
    return {
      ok: true,
      result: {
        contractId: artifact.id,
        title: artifact.title,
        expiryDate: artifact.data.expiryDate,
        daysUntilExpiry,
        autoRenewal,
        actionRequired: daysUntilExpiry <= 60,
        urgency: daysUntilExpiry <= 14 ? 'critical' : daysUntilExpiry <= 30 ? 'high' : daysUntilExpiry <= 60 ? 'medium' : 'low',
      },
    };
  });

  registerLensAction("legal", "conflictCheck", (ctx, artifact, params) => {
    const parties = artifact.data?.parties || [];
    const client = artifact.data?.client || '';
    const opposingParty = artifact.data?.opposingParty || '';
    const conflicts = [];
    const names = Array.isArray(params.checkAgainst) ? params.checkAgainst.map(String).filter(Boolean) : [];
    for (const name of names) {
      if (parties.includes(name) || client === name || opposingParty === name) {
        conflicts.push({ name, conflictType: 'direct_party', caseId: artifact.id });
      }
    }
    // Workspace search (LG-S6): the check previously read ONLY the names
    // supplied with the artifact, so it printed CLEAR over records it
    // never looked at — the Contacts conflict search found the same name
    // in the workspace in the same sitting (R5 full pass, F7). It now
    // searches the caller's contacts + matters with conflict-search's
    // matching, and the result names its scope either way.
    const s = getLegalState();
    if (s && names.length) {
      const userId = ctx?.actor?.userId || ctx?.userId || "anon";
      const contacts = s.contacts instanceof Map ? (s.contacts.get(userId) || []) : [];
      const matters = s.matters instanceof Map ? (s.matters.get(userId) || []) : [];
      for (const name of names) {
        const q = name.toLowerCase();
        for (const c of contacts) {
          const hay = `${c.name || ''} ${c.organization || ''} ${c.email || ''}`.toLowerCase();
          if (hay.includes(q)) {
            const related = matters.filter(m => (m.partyIds || []).includes(c.id) || m.clientId === c.id || (m.clientName || '').toLowerCase().includes((c.name || '').toLowerCase()));
            conflicts.push({ name, conflictType: 'workspace_contact', detail: `contact ${c.number || c.id}${related.length ? ` · in ${related.map(m => m.number || m.name).join(', ')}` : ''}` });
          }
        }
        for (const m of matters) {
          const hay = `${m.name || ''} ${m.clientName || ''} ${m.caseNumber || ''}`.toLowerCase();
          if (hay.includes(q)) {
            conflicts.push({ name, conflictType: 'workspace_matter', detail: `matter ${m.number || m.id} (${m.name})` });
          }
        }
      }
    }
    return { ok: true, result: { conflicts, hasConflict: conflicts.length > 0, scope: 'workspace contacts + matters, plus the names supplied with this check', checkedAt: new Date().toISOString() } };
  });

  registerLensAction("legal", "caseSummary", (ctx, artifact, _params) => {
  try {
    const parties = artifact.data?.parties || [];
    const client = artifact.data?.client || '';
    const opposingParty = artifact.data?.opposingParty || '';
    const status = artifact.data?.status || 'unknown';
    const filingDate = artifact.data?.filingDate || null;
    const closingDate = artifact.data?.closingDate || null;
    const documents = artifact.data?.documents || [];
    const timeEntries = artifact.data?.timeEntries || [];
    const billingTotal = Math.round(timeEntries.reduce((sum, e) => {
      const hours = finiteNum(e.hours);
      const rate = finiteNum(e.rate);
      return sum + hours * rate;
    }, 0) * 100) / 100;
    const keyDates = [];
    if (filingDate) keyDates.push({ event: 'Filing', date: filingDate });
    if (closingDate) keyDates.push({ event: 'Closing', date: closingDate });
    if (artifact.data?.nextHearing) keyDates.push({ event: 'Next Hearing', date: artifact.data.nextHearing });
    if (artifact.data?.trialDate) keyDates.push({ event: 'Trial', date: artifact.data.trialDate });
    return {
      ok: true,
      result: {
        caseId: artifact.id,
        title: artifact.title,
        client,
        opposingParty,
        parties,
        status,
        keyDates,
        relatedDocumentsCount: documents.length,
        billingTotal,
        generatedAt: new Date().toISOString(),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "complianceAudit", (ctx, artifact, _params) => {
    const requirements = artifact.data?.requirements || [];
    const now = new Date();
    const findings = [];
    let passCount = 0;
    let failCount = 0;
    const checked = requirements.map(req => {
      const deadline = req.deadline ? new Date(req.deadline) : null;
      const isOverdue = deadline && deadline < now && req.status !== 'compliant';
      const passed = req.status === 'compliant' && !isOverdue;
      if (passed) passCount++; else failCount++;
      if (!passed) {
        findings.push({
          requirement: req.name || req.description || 'Unknown',
          reason: isOverdue ? 'overdue' : (req.status || 'non-compliant'),
          deadline: req.deadline || null,
          severity: isOverdue ? 'high' : 'medium',
        });
      }
      return {
        requirement: req.name || req.description || 'Unknown',
        status: passed ? 'pass' : 'fail',
        deadline: req.deadline || null,
      };
    });
    const measured = measuredPercent(
      requirements.length,
      requirements.length > 0 ? Math.round((passCount / requirements.length) * 100) : null,
    );
    const score = measured.value;
    return {
      ok: true,
      result: {
        auditedAt: new Date().toISOString(),
        totalRequirements: requirements.length,
        passed: passCount,
        failed: failCount,
        score,
        rating: score == null ? null : score >= 90 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'fair' : 'poor',
        reason: measured.reason,
        findings,
        checklist: checked,
      },
    };
  });

  registerLensAction("legal", "deadlineCalculator", (ctx, artifact, params) => {
    const filingDate = artifact.data?.filingDate || params.filingDate;
    if (!filingDate) return { ok: true, result: { error: 'No filing date provided' } };
    const base = new Date(filingDate);
    // Fail-CLOSED: an unparseable filing date yields an Invalid Date whose
    // .toISOString() throws RangeError inside addDays — reject before computing.
    if (Number.isNaN(base.getTime())) return { ok: true, result: { error: 'Invalid filing date' } };
    const jurisdiction = artifact.data?.jurisdiction || params.jurisdiction || 'default';
    // UTC-based arithmetic: a plain "YYYY-MM-DD" filingDate parses as UTC
    // midnight (per the Date spec), and the result is formatted back via
    // .toISOString() (also UTC). Using local getDate()/setDate() in between
    // silently shifts the calendar day by the local UTC offset whenever
    // local midnight of that UTC instant falls on the previous calendar
    // day (any negative-UTC-offset timezone) — off-by-one-day deadlines.
    const addDays = (d, n) => { const r = new Date(d); r.setUTCDate(r.getUTCDate() + n); return r.toISOString().split('T')[0]; };

    const rules = {
      federal: { responseDays: 21, discoveryDays: 180, motionDays: 14, trialDays: 365, extensionDays: 30 },
      state: { responseDays: 30, discoveryDays: 120, motionDays: 21, trialDays: 270, extensionDays: 14 },
      default: { responseDays: 30, discoveryDays: 150, motionDays: 21, trialDays: 300, extensionDays: 21 },
    };
    const r = rules[jurisdiction] || rules.default;

    const deadlines = [
      { event: 'Response Due', date: addDays(base, r.responseDays), daysFromFiling: r.responseDays },
      { event: 'Response Extension', date: addDays(base, r.responseDays + r.extensionDays), daysFromFiling: r.responseDays + r.extensionDays },
      { event: 'Discovery Cutoff', date: addDays(base, r.discoveryDays), daysFromFiling: r.discoveryDays },
      { event: 'Motion Deadline', date: addDays(base, r.discoveryDays + r.motionDays), daysFromFiling: r.discoveryDays + r.motionDays },
      { event: 'Estimated Trial', date: addDays(base, r.trialDays), daysFromFiling: r.trialDays },
    ];

    const now = new Date();
    for (const dl of deadlines) {
      const d = new Date(dl.date);
      dl.daysRemaining = Math.ceil((d - now) / (1000 * 60 * 60 * 24));
      dl.status = dl.daysRemaining < 0 ? 'past' : dl.daysRemaining <= 7 ? 'urgent' : dl.daysRemaining <= 30 ? 'upcoming' : 'future';
    }

    return { ok: true, result: { filingDate, jurisdiction, deadlines, generatedAt: new Date().toISOString() } };
  });

  registerLensAction("legal", "generateInvoice", (ctx, artifact, params) => {
  try {
    const timeEntries = artifact.data?.timeEntries || [];
    const expenses = artifact.data?.expenses || [];
    const taxRate = finiteNum(params.taxRate, 0);

    let totalHours = 0;
    const lineItems = timeEntries.map((entry, idx) => {
      const hours = finiteNum(entry.hours);
      const rate = finiteNum(entry.rate);
      const amount = Math.round(hours * rate * 100) / 100;
      totalHours += hours;
      return {
        line: idx + 1,
        date: entry.date || null,
        description: entry.description || entry.task || '',
        attorney: entry.attorney || entry.provider || '',
        hours,
        rate,
        amount,
      };
    });

    const laborSubtotal = Math.round(lineItems.reduce((s, l) => s + l.amount, 0) * 100) / 100;
    const expenseItems = expenses.map((e, idx) => ({
      line: idx + 1,
      description: e.description || e.name || '',
      amount: Math.round(finiteNum(e.amount) * 100) / 100,
    }));
    const expenseSubtotal = Math.round(expenseItems.reduce((s, e) => s + e.amount, 0) * 100) / 100;
    const subtotal = Math.round((laborSubtotal + expenseSubtotal) * 100) / 100;
    const taxAmount = Math.round(subtotal * taxRate * 100) / 100;
    const total = Math.round((subtotal + taxAmount) * 100) / 100;

    return {
      ok: true,
      result: {
        invoiceDate: new Date().toISOString().split('T')[0],
        client: artifact.data?.client || '',
        matter: artifact.title || '',
        timeEntries: lineItems,
        totalHours: Math.round(totalHours * 100) / 100,
        laborSubtotal,
        expenseItems,
        expenseSubtotal,
        subtotal,
        taxRate,
        taxAmount,
        total,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "complianceScore", (ctx, artifact, _params) => {
    const items = artifact.data?.requirements || [];
    if (items.length === 0) {
      return { ok: true, result: { score: null, compliant: 0, overdue: 0, total: 0, reason: "no_sample" } };
    }
    const now = new Date();
    const compliant = items.filter(i => i.status === 'compliant').length;
    const overdue = items.filter(i => i.status === 'overdue' || (i.deadline && new Date(i.deadline) < now && i.status !== 'compliant')).length;
    const score = Math.round((compliant / items.length) * 100);
    return { ok: true, result: { score, compliant, overdue, total: items.length, rating: score >= 90 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'fair' : 'poor' } };
  });

  // ─── Parity-sprint macros ──

  function getLegalState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.legalLens) STATE.legalLens = { cases: new Map() };
    const s = STATE.legalLens;
    // Phase 2 (Clio-parity) backfills — append-only, never break older buckets.
    if (!s.matters)      s.matters      = new Map();
    if (!s.contacts)     s.contacts     = new Map();
    if (!s.timeEntries)  s.timeEntries  = new Map();
    if (!s.timers)       s.timers       = new Map();
    if (!s.trustAccts)   s.trustAccts   = new Map();
    if (!s.trustTxns)    s.trustTxns    = new Map();
    if (!s.invoices)     s.invoices     = new Map();
    if (!s.documents)    s.documents    = new Map();
    if (!s.templates)    s.templates    = new Map();
    if (!s.esignEnv)     s.esignEnv     = new Map();
    if (!s.calendar)     s.calendar     = new Map();
    if (!s.seq)          s.seq          = new Map();
    // Parity backlog (May 2026) — intake forms, payments, matter budgets.
    if (!s.intakeForms)  s.intakeForms  = new Map();   // form definitions
    if (!s.intakeSubs)   s.intakeSubs   = new Map();   // submitted responses
    if (!s.payments)     s.payments     = new Map();   // client payment records
    if (!s.budgets)      s.budgets      = new Map();   // matter budgets (keyed matterId)
    if (!s.firm)         s.firm         = new Map();   // firm letterhead per user
    return s;
  }
  function saveLegalState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  registerLensAction("legal", "contract-analyze", async (ctx, _artifact, params = {}) => {
    if (!ctx?.llm?.chat) return { ok: false, error: "llm unavailable" };
    const contract = String(params.contract || "").trim();
    const perspective = ["sign", "send", "review"].includes(params.perspective) ? params.perspective : "sign";
    if (contract.length < 200) return { ok: false, error: "contract too short (min 200 chars)" };
    const sys = `You analyze contracts. Output ONLY JSON, no prose, no fences:
{"documentType":"e.g. NDA","partyCount":2,"effectiveDate":"YYYY-MM-DD or null","termLength":"e.g. 12 months or null","riskFlags":[{"severity":"high|moderate|low|info","category":"...","clause":"...","excerpt":"...","whatItMeans":"...","recommendation":"..."}],"obligationsForYou":["..."],"obligationsForCounterparty":["..."],"terminationConditions":["..."],"governing":{"law":"...","venue":"..."},"summary":"..."}
Reading perspective: ${perspective}. Decision-support, NOT legal advice.`;
    try {
      const llmRes = await ctx.llm.chat({
        messages: [{ role: "system", content: sys }, { role: "user", content: `Contract:\n${contract.slice(0, 12000)}\n\nAnalyze.` }],
        temperature: 0.1, maxTokens: 3000, slot: "conscious",
      });
      const raw = String(llmRes?.text || llmRes?.content || "").trim();
      const parsed = extractJsonLegal(raw);
      if (!parsed?.documentType) return { ok: false, error: "could not parse analysis", raw: raw.slice(0, 200) };
      return { ok: true, result: parsed };
    } catch (e) {
      return { ok: false, error: e?.message || "analysis failed" };
    }
  });

  registerLensAction("legal", "case-list", (ctx, _artifact, params = {}) => {
    const state = getLegalState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    let cases = state.cases.get(userId) || [];
    if (params.matterId) cases = cases.filter(c => c.matterId === String(params.matterId));
    return { ok: true, result: { cases } };
  });

  registerLensAction("legal", "case-delete", (ctx, _artifact, params = {}) => {
    const state = getLegalState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const cases = state.cases.get(userId) || [];
    const id = String(params.id || "");
    const next = cases.filter((c) => c.id !== id);
    if (next.length === cases.length) return { ok: false, error: "case not found" };
    state.cases.set(userId, next);
    saveLegalState();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("legal", "case-add", (ctx, _artifact, params = {}) => {
  try {
    const state = getLegalState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const caption = String(params.caption || "").trim();
    const caseNumber = String(params.caseNumber || "").trim();
    if (!caption || !caseNumber) return { ok: false, error: "caption and caseNumber required" };
    // Optional matter link (LG-S6): the docket and the matter file were
    // two record systems that never met (R5 full pass, F8). A supplied
    // matterId must resolve to one of the caller's matters — no dangling
    // links.
    let matterId = null;
    if (params.matterId) {
      const matters = state.matters instanceof Map ? (state.matters.get(userId) || []) : [];
      if (!matters.some(m => m.id === String(params.matterId))) return { ok: false, error: "matter not found" };
      matterId = String(params.matterId);
    }
    if (!state.cases.has(userId)) state.cases.set(userId, []);
    const c = {
      id: `case_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      caption, caseNumber,
      court: String(params.court || ""),
      jurisdiction: String(params.jurisdiction || ""),
      filedAt: params.filedAt || new Date().toISOString().slice(0, 10),
      status: "active",
      matterId,
      matterType: ["civil", "criminal", "family", "probate", "corporate", "admin"].includes(params.matterType) ? params.matterType : "civil",
      events: [{ date: new Date().toISOString().slice(0, 10), kind: "filed", description: "Case opened" }],
    };
    state.cases.get(userId).push(c);
    saveLegalState();
    return { ok: true, result: { case: c } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "legal-question", async (ctx, _artifact, params = {}) => {
    const question = String(params.question || "").trim();
    const jurisdiction = String(params.jurisdiction || "US-Federal");
    if (!question) return { ok: false, error: "question required" };
    if (!ctx?.llm?.chat) return { ok: true, result: { answer: "AI unavailable. Consult a licensed attorney.", jurisdiction, citations: [], caveats: ["This response indicates AI is offline."] } };
    const sys = `You are a legal research assistant. NEVER provide legal advice. Output ONLY JSON:
{"answer":"plain-language explanation","jurisdiction":"${jurisdiction}","citations":[{"title":"e.g. California Civil Code § 1542","url":"optional","section":"optional"}],"caveats":["..."]}
Rules: cite real statutes/cases/regs; ALWAYS include not-legal-advice caveat; if outside jurisdiction, say so; for criminal, recommend criminal defense attorney.`;
    try {
      const llmRes = await ctx.llm.chat({
        messages: [{ role: "system", content: sys }, { role: "user", content: `Question: ${question}\n\nAnswer for jurisdiction ${jurisdiction}.` }],
        temperature: 0.2, maxTokens: 1500, slot: "conscious",
      });
      const raw = String(llmRes?.text || llmRes?.content || "").trim();
      const parsed = extractJsonLegal(raw);
      if (!parsed?.answer) return { ok: true, result: { answer: "Could not generate a confident answer. Consult an attorney.", jurisdiction, citations: [], caveats: ["AI parse failure."] } };
      const caveats = Array.isArray(parsed.caveats) ? parsed.caveats : [];
      if (!caveats.some(c => /not legal advice|consult.*attorney/i.test(String(c)))) {
        caveats.unshift("This is not legal advice. Consult a licensed attorney in your jurisdiction for a binding answer.");
      }
      const citations = verifyLegalCitations(
        Array.isArray(parsed.citations) ? parsed.citations.slice(0, 8) : [],
        String(parsed.answer),
        jurisdiction,
        caveats,
      );
      return { ok: true, result: { answer: String(parsed.answer), jurisdiction, citations, caveats } };
    } catch (e) {
      return { ok: true, result: { answer: `Error: ${e?.message || "unknown"}. Consult an attorney.`, jurisdiction, citations: [], caveats: ["AI request failed."] } };
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // Clio 2026 parity — matter management, contacts, time tracking,
  // IOLTA trust accounting, document automation, e-signature,
  // court-rules-aware deadline calculator, Manage AI features.
  // ═══════════════════════════════════════════════════════════════

  function aid(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function uid(prefix) { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function isoNow() { return new Date().toISOString(); }
  function isoDay() { return new Date().toISOString().slice(0, 10); }
  function ensureBucket(m, userId) { if (!m.has(userId)) m.set(userId, []); return m.get(userId); }
  function ensureSeqLegal(s, userId) {
    if (!s.seq.has(userId)) s.seq.set(userId, { mat: 1, party: 1, te: 1, inv: 1, doc: 1, env: 1, ev: 1, ta: 1, frm: 1, sub: 1, pay: 1 });
    const seq = s.seq.get(userId);
    for (const k of ['mat','party','te','inv','doc','env','ev','ta','frm','sub','pay']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }

  const MATTER_TYPES = ['litigation','transactional','family','probate','criminal','employment','ip','real_estate','corporate','immigration','tax','bankruptcy','dispute','other'];
  const MATTER_STATUSES = ['intake','open','pending','closed','archived'];
  const CONTACT_KINDS = ['client','opposing_party','opposing_counsel','witness','court','expert','other'];

  // ── Matters ────────────────────────────────────────────────────

  registerLensAction("legal", "matters-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const status = params.status && MATTER_STATUSES.includes(params.status) ? params.status : null;
    const list = ensureBucket(s.matters, userId);
    const filtered = status ? list.filter(m => m.status === status) : list;
    return { ok: true, result: { matters: filtered.slice().sort((a, b) => (b.openedAt || '').localeCompare(a.openedAt || '')) } };
  });

  registerLensAction("legal", "matters-create", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const hourlyRate = boundedNum(params.hourlyRate, { min: 0, max: 10_000 }, 0);
    if (hourlyRate === null) return badNumber("hourlyRate", "must be from 0 to 10000");
    const flatFee = boundedNum(params.flatFee, { min: 0, max: 1_000_000 }, 0);
    if (flatFee === null) return badNumber("flatFee", "must be from 0 to 1000000");
    const seq = ensureSeqLegal(s, userId);
    // A client typed by name becomes (or links to) a real contact, so conflicts and bills see it.
    let clientId = params.clientId ? String(params.clientId) : null;
    const clientName = String(params.clientName || "").trim();
    let clientContactCreated = false;
    if (!clientId && clientName) {
      const contacts = ensureBucket(s.contacts, userId);
      const same = contacts.find((c) => String(c.name).trim().toLowerCase() === clientName.toLowerCase());
      if (same) clientId = same.id;
      else {
        const contact = {
          id: uid("party"), number: `P-${String(seq.party).padStart(5, "0")}`, name: clientName, kind: "client",
          email: "", phone: "", organization: "", address: "", notes: "", createdAt: isoNow(),
        };
        seq.party++;
        contacts.push(contact);
        clientId = contact.id;
        clientContactCreated = true;
      }
    }
    const adverseParties = (Array.isArray(params.adverseParties) ? params.adverseParties : String(params.adverseParties || "").split(/[,;\n]/))
      .map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
    const dayOrNull = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
    const matter = {
      id: uid("matter"),
      number: `MAT-${String(seq.mat).padStart(5, "0")}`,
      name,
      clientId,
      clientName,
      adverseParties,
      responsibleLawyer: String(params.responsibleLawyer || "").trim().slice(0, 120),
      statuteOfLimitations: dayOrNull(params.statuteOfLimitations),
      matterType: MATTER_TYPES.includes(params.matterType) ? params.matterType : 'other',
      status: 'open',
      jurisdiction: String(params.jurisdiction || ""),
      court: String(params.court || ""),
      caseNumber: String(params.caseNumber || ""),
      hourlyRate,
      flatFee,
      billingType: ['hourly','flat','contingency','pro_bono'].includes(params.billingType) ? params.billingType : 'hourly',
      openedAt: dayOrNull(params.openedAt) || isoDay(),
      closedAt: null,
      description: String(params.description || "").slice(0, 1000),
      partyIds: Array.isArray(params.partyIds) ? params.partyIds.map(String) : [],
    };
    seq.mat++;
    ensureBucket(s.matters, userId).push(matter);
    saveLegalState();
    return { ok: true, result: { matter, clientContactCreated } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "matters-update", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = String(params.id || "");
    const m = ensureBucket(s.matters, aid(ctx)).find(x => x.id === id);
    if (!m) return { ok: false, error: "matter not found" };
    for (const k of ['name','clientName','jurisdiction','court','caseNumber','description','responsibleLawyer']) {
      if (typeof params[k] === 'string') m[k] = params[k];
    }
    for (const k of ['hourlyRate','flatFee']) {
      if (Number.isFinite(Number(params[k]))) m[k] = Number(params[k]);
    }
    if (MATTER_TYPES.includes(params.matterType)) m.matterType = params.matterType;
    if (MATTER_STATUSES.includes(params.status)) m.status = params.status;
    if (['hourly','flat','contingency','pro_bono'].includes(params.billingType)) m.billingType = params.billingType;
    if (Array.isArray(params.partyIds)) m.partyIds = params.partyIds.map(String);
    if (Array.isArray(params.adverseParties)) m.adverseParties = params.adverseParties.map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
    if (params.statuteOfLimitations !== undefined) m.statuteOfLimitations = /^\d{4}-\d{2}-\d{2}$/.test(String(params.statuteOfLimitations || '')) ? String(params.statuteOfLimitations) : null;
    saveLegalState();
    return { ok: true, result: { matter: m } };
  });

  registerLensAction("legal", "matters-close", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = ensureBucket(s.matters, aid(ctx)).find(x => x.id === String(params.id || ""));
    if (!m) return { ok: false, error: "matter not found" };
    if (m.status === "closed") return { ok: true, unchanged: true, result: { matter: m } };
    m.status = 'closed';
    m.closedAt = isoDay();
    saveLegalState();
    return { ok: true, result: { matter: m } };
  });

  registerLensAction("legal", "matters-delete", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = ensureBucket(s.matters, aid(ctx));
    const id = String(params.id || "");
    const idx = list.findIndex((x) => x.id === id);
    if (idx < 0) return { ok: false, error: "matter not found" };
    list.splice(idx, 1);
    saveLegalState();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("legal", "matters-detail", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const id = String(params.id || "");
    const m = ensureBucket(s.matters, userId).find(x => x.id === id);
    if (!m) return { ok: false, error: "matter not found" };
    const contacts = ensureBucket(s.contacts, userId);
    const parties = (m.partyIds || []).map(pid => contacts.find(c => c.id === pid)).filter(Boolean);
    const time = ensureBucket(s.timeEntries, userId).filter(t => t.matterId === id);
    const totalBilled = time.filter(t => t.status === 'billed').reduce((sum, t) => sum + (t.amount || 0), 0);
    const totalUnbilled = time.filter(t => t.status === 'unbilled').reduce((sum, t) => sum + (t.amount || 0), 0);
    const totalHours = time.reduce((sum, t) => sum + (t.hours || 0), 0);
    const unbilledHours = time.filter(t => t.status === 'unbilled').reduce((sum, t) => sum + (t.hours || 0), 0);
    const invoices = ensureBucket(s.invoices, userId).filter(i => i.matterId === id);
    const documents = ensureBucket(s.documents, userId).filter(d => d.matterId === id);
    const linkedCases = (s.cases instanceof Map ? (s.cases.get(userId) || []) : []).filter(c => c.matterId === id);
    const trustBalance = (() => {
      const txns = ensureBucket(s.trustTxns, userId).filter(t => t.matterId === id);
      return txns.reduce((sum, t) => sum + (t.kind === 'deposit' ? t.amount : -t.amount), 0);
    })();
    const events = ensureBucket(s.calendar, userId).filter(e => e.matterId === id);
    return {
      ok: true,
      result: {
        matter: m,
        parties,
        time,
        invoices,
        documents,
        cases: linkedCases,
        events,
        totals: { billed: totalBilled, unbilled: totalUnbilled, hours: totalHours, unbilledHours, trustBalance },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Contacts (clients, opposing parties, etc) ──────────────────

  registerLensAction("legal", "contacts-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const kind = CONTACT_KINDS.includes(params.kind) ? params.kind : null;
    const list = ensureBucket(s.contacts, aid(ctx));
    const filtered = kind ? list.filter(c => c.kind === kind) : list;
    return { ok: true, result: { contacts: filtered.slice().sort((a, b) => a.name.localeCompare(b.name)) } };
  });

  registerLensAction("legal", "contacts-create", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const seq = ensureSeqLegal(s, userId);
    const c = {
      id: uid("party"),
      number: `P-${String(seq.party).padStart(5, "0")}`,
      name,
      kind: CONTACT_KINDS.includes(params.kind) ? params.kind : 'client',
      email: String(params.email || "").trim(),
      phone: String(params.phone || "").trim(),
      organization: String(params.organization || "").trim(),
      address: String(params.address || "").trim(),
      notes: String(params.notes || "").slice(0, 1000),
      createdAt: isoNow(),
    };
    seq.party++;
    ensureBucket(s.contacts, userId).push(c);
    saveLegalState();
    return { ok: true, result: { contact: c } };
  });

  registerLensAction("legal", "contacts-update", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = ensureBucket(s.contacts, aid(ctx)).find(x => x.id === String(params.id || ""));
    if (!c) return { ok: false, error: "contact not found" };
    for (const k of ['name','email','phone','organization','address','notes']) {
      if (typeof params[k] === 'string') c[k] = params[k];
    }
    if (CONTACT_KINDS.includes(params.kind)) c.kind = params.kind;
    saveLegalState();
    return { ok: true, result: { contact: c } };
  });

  registerLensAction("legal", "contacts-delete", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = ensureBucket(s.contacts, aid(ctx));
    const i = list.findIndex(c => c.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "contact not found" };
    list.splice(i, 1);
    saveLegalState();
    return { ok: true, result: { deleted: true } };
  });

  // ── Conflict check (real STATE-backed) ────────────────────────

  registerLensAction("legal", "conflict-search", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const query = String(params.name || params.query || "").trim().toLowerCase();
    if (!query) return { ok: false, error: "name or query required" };
    const contacts = ensureBucket(s.contacts, userId);
    const matters = ensureBucket(s.matters, userId);
    const matches = [];
    const best = (q, names) => names.map((n) => (n ? matchName(q, n) : null)).filter(Boolean).sort((x, y) => y.score - x.score)[0] || null;
    for (const c of contacts) {
      let hit = best(query, [c.name, c.organization]);
      if (!hit && c.email && String(c.email).toLowerCase().includes(query) && query.length >= 3) hit = { score: 65, reason: "matches the email address" };
      if (hit) {
        const relatedMatters = matters.filter(m => (m.partyIds || []).includes(c.id) || (m.clientId === c.id) || (m.clientName || '').toLowerCase().includes(String(c.name || '').toLowerCase()));
        matches.push({ kind: 'contact', contact: c, matters: relatedMatters, reason: hit.reason, score: hit.score });
      }
    }
    for (const m of matters) {
      const hit = best(query, [m.name, m.clientName, ...(m.adverseParties || [])]) || (String(m.caseNumber || "").toLowerCase().includes(query) && query.length >= 3 ? { score: 65, reason: "matches the case number" } : null);
      if (hit && !matches.some(x => x.kind === 'matter' && x.matter.id === m.id)) {
        matches.push({ kind: 'matter', matter: m, reason: hit.reason, score: hit.score });
      }
    }
    matches.sort((x, y) => y.score - x.score);
    return { ok: true, result: { query, hits: matches.length, matches, hasConflict: matches.length > 0 } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Time tracking ──────────────────────────────────────────────

  registerLensAction("legal", "time-entries-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = params.matterId ? String(params.matterId) : null;
    const status = ['unbilled','billed','non_billable','all'].includes(params.status) ? params.status : 'all';
    const list = ensureBucket(s.timeEntries, userId);
    let filtered = list;
    if (matterId) filtered = filtered.filter(t => t.matterId === matterId);
    if (status !== 'all') filtered = filtered.filter(t => t.status === status);
    return { ok: true, result: { entries: filtered.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')) } };
  });

  registerLensAction("legal", "time-entries-create", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = String(params.matterId || "");
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    const hours = Number(params.hours);
    if (!Number.isFinite(hours) || hours <= 0) return { ok: false, error: "hours must be > 0" };
    if (hours > 336) return { ok: false, error: "hours must be at most 336" };
    const seq = ensureSeqLegal(s, userId);
    const billable = params.billable !== false;
    const rate = Number.isFinite(Number(params.rate)) && Number(params.rate) > 0 ? Number(params.rate) : (matter.hourlyRate || 0);
    const entry = {
      id: uid("te"),
      number: `TE-${String(seq.te).padStart(6, "0")}`,
      matterId,
      matterName: matter.name,
      date: String(params.date || isoDay()),
      description: String(params.description || "").slice(0, 500),
      hours,
      rate,
      amount: billable ? Math.round(hours * rate * 100) / 100 : 0,
      status: billable ? 'unbilled' : 'non_billable',
      activityCode: String(params.activityCode || ""),
      createdAt: isoNow(),
      invoiceId: null,
    };
    seq.te++;
    ensureBucket(s.timeEntries, userId).push(entry);
    saveLegalState();
    return { ok: true, result: { entry } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "time-entries-delete", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = ensureBucket(s.timeEntries, aid(ctx));
    const i = list.findIndex(t => t.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "entry not found" };
    if (list[i].status === 'billed') return { ok: false, error: "cannot delete a billed entry" };
    list.splice(i, 1);
    saveLegalState();
    return { ok: true, result: { deleted: true } };
  });

  // Multiple concurrent timers (Clio-parity).
  registerLensAction("legal", "timer-start", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = String(params.matterId || "");
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    const timer = {
      id: uid("timer"),
      matterId, matterName: matter.name,
      description: String(params.description || ""),
      startedAt: isoNow(),
      elapsedSec: 0,
    };
    ensureBucket(s.timers, userId).push(timer);
    saveLegalState();
    return { ok: true, result: { timer } };
  });

  registerLensAction("legal", "timer-stop", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const timers = ensureBucket(s.timers, userId);
    const i = timers.findIndex(t => t.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "timer not found" };
    const timer = timers[i];
    const elapsedMs = Date.now() - new Date(timer.startedAt).getTime();
    // Billable time rounds UP to the billing increment (default 0.1 h = 6 minutes).
    // Whole milliseconds, so exactly 6:00 is 0.1 h and 6:00.001 is 0.2 h.
    const incrementHours = Number(params.incrementHours);
    const unitMs = (Number.isFinite(incrementHours) && incrementHours >= 0.01 && incrementHours <= 1 ? incrementHours : 0.1) * 3_600_000;
    const units = Math.max(1, Math.ceil(Math.round(elapsedMs) / Math.round(unitMs)));
    const hours = Math.round(units * (Math.round(unitMs) / 3_600_000) * 100) / 100;
    timers.splice(i, 1);
    // Auto-create time entry from timer
    const matter = ensureBucket(s.matters, userId).find(m => m.id === timer.matterId);
    if (!matter) {
      saveLegalState();
      return { ok: true, result: { timer, stoppedNoEntry: true } };
    }
    const seq = ensureSeqLegal(s, userId);
    const rate = matter.hourlyRate || 0;
    const entry = {
      id: uid("te"),
      number: `TE-${String(seq.te).padStart(6, "0")}`,
      matterId: timer.matterId,
      matterName: timer.matterName,
      date: isoDay(),
      description: timer.description || `Auto from timer ${timer.id}`,
      hours,
      rate,
      amount: Math.round(hours * rate * 100) / 100,
      status: 'unbilled',
      activityCode: "",
      createdAt: isoNow(),
      invoiceId: null,
      fromTimer: true,
    };
    seq.te++;
    ensureBucket(s.timeEntries, userId).push(entry);
    saveLegalState();
    return { ok: true, result: { timer, entry, hours } };
  });

  registerLensAction("legal", "timer-list", (ctx, _a, _p = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = ensureBucket(s.timers, aid(ctx)).map(t => ({
      ...t,
      elapsedSec: Math.floor((Date.now() - new Date(t.startedAt).getTime()) / 1000),
    }));
    return { ok: true, result: { timers: list } };
  });

  // ── IOLTA Trust Accounting ─────────────────────────────────────

  registerLensAction("legal", "trust-account-create", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const name = String(params.name || "Operating Trust (IOLTA)").trim();
    const accountNumber = String(params.accountNumber || `IOLTA-${Date.now().toString(36).slice(-6)}`);
    const seq = ensureSeqLegal(s, userId);
    const account = {
      id: uid("trustacct"),
      number: `TA-${String(seq.ta).padStart(3, "0")}`,
      name,
      accountNumber,
      bankName: String(params.bankName || ""),
      isIOLTA: params.isIOLTA !== false,
      bankStatementBalance: 0,    // user-entered for 3-way recon
      createdAt: isoNow(),
    };
    seq.ta++;
    ensureBucket(s.trustAccts, userId).push(account);
    saveLegalState();
    return { ok: true, result: { account } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "trust-accounts-list", (ctx, _a, _p = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { accounts: ensureBucket(s.trustAccts, aid(ctx)) } };
  });

  registerLensAction("legal", "trust-deposit", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const accountId = String(params.accountId || "");
    const matterId = String(params.matterId || "");
    const amount = Number(params.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount must be > 0" };
    const acct = ensureBucket(s.trustAccts, userId).find(a => a.id === accountId);
    if (!acct) return { ok: false, error: "trust account not found" };
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    const txn = {
      id: uid("trtxn"),
      accountId, matterId, matterName: matter.name,
      clientId: matter.clientId, clientName: matter.clientName,
      kind: 'deposit',
      amount,
      memo: String(params.memo || "Retainer/deposit"),
      date: String(params.date || isoDay()),
      checkNumber: String(params.checkNumber || ""),
      createdAt: isoNow(),
    };
    ensureBucket(s.trustTxns, userId).push(txn);
    saveLegalState();
    return { ok: true, result: { txn } };
  });

  registerLensAction("legal", "trust-disburse", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const accountId = String(params.accountId || "");
    const matterId = String(params.matterId || "");
    const amount = Number(params.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount must be > 0" };
    const acct = ensureBucket(s.trustAccts, userId).find(a => a.id === accountId);
    if (!acct) return { ok: false, error: "trust account not found" };
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    // ENFORCE: cannot overdraw client's trust balance.
    const txns = ensureBucket(s.trustTxns, userId).filter(t => t.matterId === matterId);
    const clientBal = txns.reduce((sum, t) => sum + (t.kind === 'deposit' ? t.amount : -t.amount), 0);
    if (amount > clientBal) {
      return { ok: false, error: `IOLTA violation: client trust balance is $${clientBal.toFixed(2)}, cannot disburse $${amount.toFixed(2)}.` };
    }
    const txn = {
      id: uid("trtxn"),
      accountId, matterId, matterName: matter.name,
      clientId: matter.clientId, clientName: matter.clientName,
      kind: 'disbursement',
      amount,
      memo: String(params.memo || "Disbursement"),
      payee: String(params.payee || ""),
      date: String(params.date || isoDay()),
      checkNumber: String(params.checkNumber || ""),
      invoiceId: params.invoiceId ? String(params.invoiceId) : null,
      createdAt: isoNow(),
    };
    ensureBucket(s.trustTxns, userId).push(txn);
    saveLegalState();
    return { ok: true, result: { txn } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "trust-balance", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const accountId = params.accountId ? String(params.accountId) : null;
    const matterId = params.matterId ? String(params.matterId) : null;
    let txns = ensureBucket(s.trustTxns, userId);
    if (accountId) txns = txns.filter(t => t.accountId === accountId);
    if (matterId) txns = txns.filter(t => t.matterId === matterId);
    const total = txns.reduce((sum, t) => sum + (t.kind === 'deposit' ? t.amount : -t.amount), 0);
    // per-matter ledger
    const byMatter = new Map();
    for (const t of txns) {
      const mk = t.matterId;
      const cur = byMatter.get(mk) || { matterId: mk, matterName: t.matterName, clientName: t.clientName, deposits: 0, disbursements: 0, balance: 0 };
      if (t.kind === 'deposit') cur.deposits += t.amount; else cur.disbursements += t.amount;
      cur.balance = cur.deposits - cur.disbursements;
      byMatter.set(mk, cur);
    }
    return { ok: true, result: { total, byMatter: Array.from(byMatter.values()), txnCount: txns.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "trust-reconcile", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const accountId = String(params.accountId || "");
    const acct = ensureBucket(s.trustAccts, userId).find(a => a.id === accountId);
    if (!acct) return { ok: false, error: "trust account not found" };
    if (params.bankBalance != null && params.bankBalance !== "" && Number.isFinite(Number(params.bankBalance))) {
      acct.bankStatementBalance = Number(params.bankBalance);
      acct.lastReconcileAt = isoDay();
      saveLegalState();
    }
    const txns = ensureBucket(s.trustTxns, userId).filter(t => t.accountId === accountId);
    const bookBalance = txns.reduce((sum, t) => sum + (t.kind === 'deposit' ? t.amount : -t.amount), 0);
    // Sum of client ledgers (third leg).
    const clientLedgerTotal = (() => {
      const byMatter = new Map();
      for (const t of txns) {
        byMatter.set(t.matterId, (byMatter.get(t.matterId) || 0) + (t.kind === 'deposit' ? t.amount : -t.amount));
      }
      return Array.from(byMatter.values()).reduce((s, v) => s + v, 0);
    })();
    // Integer cents throughout: floats made $2,500.00 vs $2,499.99 compare "equal".
    const cents = (n) => Math.round(Number(n) * 100);
    const money = (c) => `$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const hasBank = Boolean(acct.lastReconcileAt) && Number.isFinite(acct.bankStatementBalance);
    const bookC = cents(bookBalance), clientC = cents(clientLedgerTotal), bankC = hasBank ? cents(acct.bankStatementBalance) : null;
    const bookVsClientC = bookC - clientC;
    const bookVsBankC = hasBank ? bookC - bankC : null;
    const reconciled = hasBank && bookVsClientC === 0 && bookVsBankC === 0;
    const bankMsg = bookVsBankC > 0 ? `Bank is ${money(bookVsBankC)} short of book` : `Bank is ${money(bookVsBankC)} over book`;
    const warnings = [
      bookVsClientC !== 0 ? `Book is ${money(bookVsClientC)} ${bookVsClientC > 0 ? "over" : "under"} the client ledgers — check each matter's balance` : null,
      hasBank && bookVsBankC !== 0 ? `${bankMsg} — match deposits and checks against the bank statement` : null,
    ].filter(Boolean);
    return {
      ok: true,
      result: {
        accountId,
        bookBalance: bookC / 100,
        clientLedgerTotal: clientC / 100,
        bankBalance: hasBank ? bankC / 100 : null,
        bookVsClient: bookVsClientC / 100,
        bookVsBank: hasBank ? bookVsBankC / 100 : null,
        cents: { book: bookC, clientLedgers: clientC, bank: bankC, bookVsClient: bookVsClientC, bookVsBank: bookVsBankC },
        reconciled,
        state: !hasBank ? "not_reconciled_yet" : reconciled ? "reconciled" : "out_of_balance",
        message: !hasBank ? "Not reconciled yet: enter a bank statement balance." : reconciled ? "Book, client ledgers and bank agree to the cent." : warnings[0],
        warnings,
      },
    };
  });

  // ── Invoices (matter-scoped, from time entries) ────────────────

  registerLensAction("legal", "invoices-from-time", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = String(params.matterId || "");
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    const entries = ensureBucket(s.timeEntries, userId).filter(t => t.matterId === matterId && t.status === 'unbilled');
    if (entries.length === 0) return { ok: false, error: "no unbilled time entries for this matter" };
    const subtotal = entries.reduce((sum, t) => sum + (t.amount || 0), 0);
    const tax = Number(params.taxRate) > 0 ? Math.round(subtotal * Number(params.taxRate) * 100) / 100 : 0;
    const seq = ensureSeqLegal(s, userId);
    const invoice = {
      id: uid("inv"),
      number: `INV-${String(seq.inv).padStart(5, "0")}`,
      matterId, matterName: matter.name,
      clientId: matter.clientId, clientName: matter.clientName,
      issuedAt: isoDay(),
      dueAt: String(params.dueAt || new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)),
      lineItemIds: entries.map(e => e.id),
      lineItems: entries.map(e => ({ entryId: e.id, date: e.date, description: e.description, hours: e.hours, rate: e.rate, amount: e.amount })),
      subtotal,
      taxRate: Number(params.taxRate) || 0,
      tax,
      total: subtotal + tax,
      status: 'open',
      paidAt: null,
    };
    seq.inv++;
    for (const e of entries) { e.status = 'billed'; e.invoiceId = invoice.id; }
    ensureBucket(s.invoices, userId).push(invoice);
    saveLegalState();
    return { ok: true, result: { invoice } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Firm letterhead used on invoices.
  registerLensAction("legal", "firm-profile-get", (ctx) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { firm: s.firm.get(aid(ctx)) || { name: "", address: "", phone: "", email: "" } } };
  });
  registerLensAction("legal", "firm-profile-set", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const clip = (v, n) => String(v ?? "").trim().slice(0, n);
    const firm = { name: clip(params.name, 120), address: clip(params.address, 400), phone: clip(params.phone, 40), email: clip(params.email, 120) };
    s.firm.set(aid(ctx), firm);
    saveLegalState();
    return { ok: true, result: { firm } };
  });

  // The invoice as a PDF the client can open: firm header, client address, matter, entries, total, due date.
  registerLensAction("legal", "invoices-pdf", async (ctx, _a, params = {}) => {
    try {
      const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aid(ctx);
      const invoice = ensureBucket(s.invoices, userId).find((i) => i.id === String(params.id || ""));
      if (!invoice) return { ok: false, error: "invoice not found" };
      const contact = invoice.clientId ? ensureBucket(s.contacts, userId).find((c) => c.id === invoice.clientId) : null;
      const pdf = await buildInvoicePdf(invoice, s.firm.get(userId) || {}, { name: contact?.name || invoice.clientName, address: contact?.address || "" });
      return { ok: true, result: { encoding: "base64", body: pdf.toString("base64"), mime: "application/pdf", fileName: `${invoice.number}.pdf` } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("legal", "invoices-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const status = ['open','paid','all'].includes(params.status) ? params.status : 'all';
    const matterId = params.matterId ? String(params.matterId) : null;
    let list = ensureBucket(s.invoices, userId);
    if (status !== 'all') list = list.filter(i => i.status === status);
    if (matterId) list = list.filter(i => i.matterId === matterId);
    return { ok: true, result: { invoices: list.slice().sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || '')) } };
  });

  registerLensAction("legal", "invoices-mark-paid", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const inv = ensureBucket(s.invoices, aid(ctx)).find(i => i.id === String(params.id || ""));
    if (!inv) return { ok: false, error: "invoice not found" };
    inv.status = 'paid';
    inv.paidAt = String(params.paidAt || isoDay());
    inv.paidVia = String(params.paidVia || "manual");
    saveLegalState();
    return { ok: true, result: { invoice: inv } };
  });

  // ── Documents (templates + generated) ─────────────────────────

  registerLensAction("legal", "doc-templates-list", (ctx, _a, _p = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const list = ensureBucket(s.templates, userId);
    // Seed once. A later empty list means the owner deleted the last template.
    if (!s.templatesTouched) s.templatesTouched = {};
    if (list.length === 0 && !s.templatesTouched[userId]) {
      // seed a few canonical templates so users see something on first run.
      const seed = [
        { name: "Engagement Letter", body: "Dear {{client_name}},\n\nThis letter confirms our agreement to represent you in {{matter_name}}. Our hourly rate is {{hourly_rate}}.\n\nSincerely,\n{{attorney_name}}", kind: 'letter' },
        { name: "Demand Letter", body: "To {{opposing_party}},\n\nMy client, {{client_name}}, demands {{relief_sought}} regarding {{matter_name}}. Please respond within 14 days.\n\n{{attorney_name}}", kind: 'letter' },
        { name: "Settlement Agreement", body: "SETTLEMENT AGREEMENT\n\nThis agreement is between {{client_name}} and {{opposing_party}}, dated {{today}}, in re: {{matter_name}}.\n\nTerms: ...", kind: 'agreement' },
      ];
      for (const tpl of seed) {
        list.push({ id: uid("tpl"), createdAt: isoNow(), ...tpl });
      }
      s.templatesTouched[userId] = true;
      saveLegalState();
    }
    return { ok: true, result: { templates: list } };
  });

  registerLensAction("legal", "doc-templates-create", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = String(params.name || "").trim();
    const body = String(params.body || "").trim();
    if (!name || !body) return { ok: false, error: "name and body required" };
    const tpl = {
      id: uid("tpl"),
      name,
      body,
      kind: String(params.kind || 'document'),
      createdAt: isoNow(),
    };
    ensureBucket(s.templates, aid(ctx)).push(tpl);
    saveLegalState();
    return { ok: true, result: { template: tpl } };
  });

  registerLensAction("legal", "doc-templates-delete", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = ensureBucket(s.templates, aid(ctx));
    const id = String(params.id || "");
    const idx = list.findIndex((t) => t.id === id);
    if (idx < 0) return { ok: false, error: "template not found" };
    list.splice(idx, 1);
    if (!s.templatesTouched) s.templatesTouched = {};
    s.templatesTouched[aid(ctx)] = true;
    saveLegalState();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("legal", "doc-generate", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const templateId = String(params.templateId || "");
    const matterId = String(params.matterId || "");
    const tpl = ensureBucket(s.templates, userId).find(t => t.id === templateId);
    if (!tpl) return { ok: false, error: "template not found" };
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    const parties = (matter.partyIds || []).map(pid => ensureBucket(s.contacts, userId).find(c => c.id === pid)).filter(Boolean);
    const opposingParty = parties.find(p => p.kind === 'opposing_party')?.name || (params.opposing_party || "");
    const mergeData = {
      client_name: matter.clientName || (parties.find(p => p.kind === 'client')?.name) || "[CLIENT]",
      matter_name: matter.name,
      case_number: matter.caseNumber || "[CASE]",
      hourly_rate: matter.hourlyRate ? `$${matter.hourlyRate}/hr` : "[RATE]",
      opposing_party: opposingParty || "[OPPOSING PARTY]",
      relief_sought: String(params.relief_sought || "[RELIEF]"),
      attorney_name: String(params.attorney_name || ctx?.actor?.fullName || "[ATTORNEY]"),
      today: isoDay(),
      ...(params.merge && typeof params.merge === 'object' ? params.merge : {}),
    };
    const body = tpl.body.replace(/\{\{(\w+)\}\}/g, (_match, key) => {
      const val = mergeData[key];
      return val !== undefined && val !== null ? String(val) : `{{${key}}}`;
    });
    const seq = ensureSeqLegal(s, userId);
    const doc = {
      id: uid("doc"),
      number: `DOC-${String(seq.doc).padStart(5, "0")}`,
      name: `${tpl.name} — ${matter.name}`,
      matterId, matterName: matter.name,
      templateId,
      templateName: tpl.name,
      body,
      version: 1,
      status: 'draft',
      createdAt: isoNow(),
    };
    seq.doc++;
    ensureBucket(s.documents, userId).push(doc);
    saveLegalState();
    return { ok: true, result: { document: doc } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "documents-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const matterId = params.matterId ? String(params.matterId) : null;
    let list = ensureBucket(s.documents, aid(ctx));
    if (matterId) list = list.filter(d => d.matterId === matterId);
    return { ok: true, result: { documents: list.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) } };
  });

  // ── E-signature envelope ──────────────────────────────────────

  registerLensAction("legal", "esign-envelope-create", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const documentId = String(params.documentId || "");
    const doc = ensureBucket(s.documents, userId).find(d => d.id === documentId);
    if (!doc) return { ok: false, error: "document not found" };
    const recipients = Array.isArray(params.recipients) ? params.recipients : [];
    if (recipients.length === 0) return { ok: false, error: "recipients required" };
    const seq = ensureSeqLegal(s, userId);
    const envelope = {
      id: uid("env"),
      number: `ENV-${String(seq.env).padStart(5, "0")}`,
      documentId,
      documentName: doc.name,
      matterId: doc.matterId,
      recipients: recipients.map((r, i) => ({
        id: `${uid("rcpt")}_${i}`,
        name: String(r.name || ""),
        email: String(r.email || ""),
        role: String(r.role || "signer"),
        // The one recipient the sender signs as; everyone else signs from their link.
        isSender: r.isSender === true,
        status: 'pending',
        signedAt: null,
        delivery: null,
      })),
      // Fingerprint of the exact text being signed, so a later edit is detectable.
      documentHash: createHash("sha256").update(String(doc.body || doc.name || "")).digest("hex"),
      // Nothing is sent until esign-envelope-send runs.
      status: 'draft',
      createdAt: isoNow(),
      sentAt: null,
      completedAt: null,
      esignActDisclosure: "Consents recorded under E-SIGN Act 15 USC § 7001 + UETA § 7.",
    };
    seq.env++;
    ensureBucket(s.esignEnv, userId).push(envelope);
    saveLegalState();
    return { ok: true, result: { envelope } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  function applyRecipientSignature(s, ownerId, env, r, { via, typedName = "", ip = "", userAgent = "", signedAt = isoNow() }) {
    if (env.status === 'voided') return { ok: false, error: "envelope was voided" };
    if (r.status === 'signed') return { ok: false, error: "recipient already signed" };
    r.status = 'signed';
    r.signedAt = signedAt;
    r.signedVia = via;
    r.typedName = typedName || null;
    r.ip = ip || null;
    r.userAgent = userAgent || null;
    if (env.recipients.every(x => x.status === 'signed')) {
      env.status = 'completed';
      env.completedAt = signedAt;
      const doc = ensureBucket(s.documents, ownerId).find(d => d.id === env.documentId);
      if (doc) doc.status = 'signed';
    }
    saveLegalState();
    return { ok: true, result: { envelope: env } };
  }

  // The sender signs only as themselves; other recipients sign from their link.
  registerLensAction("legal", "esign-envelope-sign", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const env = ensureBucket(s.esignEnv, userId).find(e => e.id === String(params.envelopeId || ""));
    if (!env) return { ok: false, error: "envelope not found" };
    const r = env.recipients.find(x => x.id === String(params.recipientId || ""));
    if (!r) return { ok: false, error: "recipient not found" };
    if (!r.isSender) return { ok: false, error: "this recipient signs from their own link — send the envelope instead" };
    return applyRecipientSignature(s, userId, env, r, { via: "sender", typedName: String(params.typedName || "").slice(0, 120) });
  });

  // Send signing links: emailed from the sender's Gmail when connected,
  // otherwise returned for the sender to share. Status reflects what happened.
  registerLensAction("legal", "esign-envelope-send", async (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const env = ensureBucket(s.esignEnv, userId).find(e => e.id === String(params.envelopeId || ""));
    if (!env) return { ok: false, error: "envelope not found" };
    if (env.status === 'completed' || env.status === 'voided') return { ok: false, error: `envelope is ${env.status}` };
    const targets = env.recipients.filter(r => !r.isSender && r.status !== 'signed' && (!params.recipientId || r.id === String(params.recipientId)));
    if (targets.length === 0) return { ok: false, error: "no one left to send to" };
    const links = issueSigningLinks("legal", userId, env.id, targets);
    const delivery = await deliverSigningLinks(ctx?.db, userId, links, { title: env.documentName, senderName: ctx?.actor?.fullName || ctx?.actor?.displayName || "A Concord user" });
    const at = isoNow();
    for (const d of delivery) {
      const r = env.recipients.find(x => x.id === d.recipientId);
      if (r) r.delivery = { method: d.delivered, reason: d.reason || null, at };
    }
    env.status = 'sent';
    env.sentAt = env.sentAt || at;
    const doc = ensureBucket(s.documents, userId).find(d => d.id === env.documentId);
    if (doc && doc.status !== 'signed') doc.status = 'sent_for_signature';
    saveLegalState();
    return { ok: true, result: { envelope: env, links: delivery.map(d => ({ recipientId: d.recipientId, url: d.url, delivered: d.delivered, reason: d.reason || null })) } };
  });

  registerLensAction("legal", "esign-envelope-void", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const env = ensureBucket(s.esignEnv, userId).find(e => e.id === String(params.envelopeId || ""));
    if (!env) return { ok: false, error: "envelope not found" };
    if (env.status === 'completed') return { ok: false, error: "cannot void a completed envelope" };
    env.status = 'voided';
    revokeSigningLinks("legal", userId, env.id);
    saveLegalState();
    return { ok: true, result: { envelope: env } };
  });

  registerEsignProvider("legal", {
    view(entry) {
      const s = getLegalState();
      const env = s && ensureBucket(s.esignEnv, entry.ownerId).find(e => e.id === entry.envelopeId);
      const r = env?.recipients.find(x => x.id === entry.recipientId);
      if (!env || !r) return { ok: false, error: "link_not_found" };
      const doc = ensureBucket(s.documents, entry.ownerId).find(d => d.id === env.documentId);
      return { ok: true, result: {
        document: { title: env.documentName, text: doc?.body || "", hash: env.documentHash || null },
        signer: { name: r.name, email: r.email, role: r.role, status: r.status, signedAt: r.signedAt },
        envelopeStatus: env.status,
        parties: env.recipients.map(x => ({ name: x.name, role: x.role, status: x.status })),
        disclosure: env.esignActDisclosure,
      } };
    },
    sign(entry, sig) {
      const s = getLegalState();
      const env = s && ensureBucket(s.esignEnv, entry.ownerId).find(e => e.id === entry.envelopeId);
      const r = env?.recipients.find(x => x.id === entry.recipientId);
      if (!env || !r) return { ok: false, error: "link_not_found" };
      const out = applyRecipientSignature(s, entry.ownerId, env, r, { via: "link", ...sig });
      return out.ok ? { ok: true, result: { signed: true, envelopeStatus: env.status, completed: env.status === 'completed' } } : out;
    },
  });

  registerLensAction("legal", "esign-envelopes-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const status = ['draft','sent','completed','voided','all'].includes(params.status) ? params.status : 'all';
    let list = ensureBucket(s.esignEnv, aid(ctx));
    if (status !== 'all') list = list.filter(e => e.status === status);
    return { ok: true, result: { envelopes: list.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) } };
  });

  // ── Calendar / deadlines + court-rules deadline calc ──────────

  registerLensAction("legal", "calendar-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const matterId = params.matterId ? String(params.matterId) : null;
    let list = ensureBucket(s.calendar, aid(ctx));
    if (matterId) list = list.filter(e => e.matterId === matterId);
    return { ok: true, result: { events: list.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '')) } };
  });

  registerLensAction("legal", "calendar-create", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const date = String(params.date || isoDay());
    let title = String(params.title || "").trim();
    if (!title) return { ok: false, error: "title required" };
    // A bare rule id ("frcp-12-answer") isn't a title a person can read: lead with the matter.
    const evMatter = params.matterId ? ensureBucket(s.matters, userId).find((m) => m.id === String(params.matterId)) : null;
    if (evMatter && /^[a-z0-9]+(-[a-z0-9]+)+$/.test(title)) title = `${evMatter.name} — ${title.replace(/-/g, " ")}`;
    const seq = ensureSeqLegal(s, userId);
    const event = {
      id: uid("ev"),
      number: `EV-${String(seq.ev).padStart(5, "0")}`,
      matterId: params.matterId ? String(params.matterId) : null,
      title,
      kind: ['deadline','hearing','meeting','filing','other'].includes(params.kind) ? params.kind : 'deadline',
      date,
      time: String(params.time || ""),
      location: String(params.location || ""),
      description: String(params.description || ""),
      sourceRule: String(params.sourceRule || ""),
      createdAt: isoNow(),
    };
    seq.ev++;
    ensureBucket(s.calendar, userId).push(event);
    saveLegalState();
    return { ok: true, result: { event } };
  });

  // Export one event (id) or the whole docket as an .ics file the user's own calendar can import.
  registerLensAction("legal", "calendar-export-ics", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    let events = ensureBucket(s.calendar, userId);
    if (params.id) events = events.filter((e) => e.id === String(params.id));
    if (params.matterId) events = events.filter((e) => e.matterId === String(params.matterId));
    if (events.length === 0) return { ok: false, error: "nothing_to_export", message: "There are no docket events to export yet." };
    return {
      ok: true,
      result: {
        fileName: params.id ? `${events[0].number || "event"}.ics` : "chambers-docket.ics",
        mime: "text/calendar",
        body: buildIcs(events),
        count: events.length,
      },
    };
  });

  registerLensAction("legal", "calendar-delete", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = ensureBucket(s.calendar, aid(ctx));
    const id = String(params.id || "");
    const idx = list.findIndex((e) => e.id === id);
    if (idx < 0) return { ok: false, error: "event not found" };
    list.splice(idx, 1);
    saveLegalState();
    return { ok: true, result: { deleted: id } };
  });

  // Court rules deadline calculator. Supports federal civil + a few state rules.
  // Returns the calendar date for a deadline N days after a trigger event,
  // accounting for weekends and major federal holidays (FRCP 6(a)).
  registerLensAction("legal", "court-rules-deadline", (ctx, _a, params = {}) => {
  try {
    const trigger = String(params.triggerDate || isoDay());
    const rule = String(params.rule || "").toLowerCase();
    const jurisdiction = String(params.jurisdiction || "US-Federal");
    // Rule library (days from trigger). The number is the deadline-from-event
    // statutory window. All "days" here are calendar days per FRCP 6(a)(1)
    // except where noted. State-specific rules can be added by extending this map.
    const RULES = {
      'frcp-12-answer':           { days: 21, name: "FRCP 12(a)(1)(A) — Answer to complaint" },
      'frcp-12-answer-removed':   { days: 7,  name: "FRCP 81(c)(2) — Answer after removal" },
      'frcp-12-motion':           { days: 21, name: "FRCP 12 — Motion to dismiss" },
      'frcp-26-conference':       { days: 21, name: "FRCP 26(f) — Discovery conference" },
      'frcp-26-disclosures':      { days: 14, name: "FRCP 26(a)(1)(C) — Initial disclosures" },
      'frcp-33-interrogatories':  { days: 30, name: "FRCP 33(b)(2) — Answer interrogatories" },
      'frcp-34-rfp':              { days: 30, name: "FRCP 34(b)(2) — Respond to RFP" },
      'frcp-36-rfa':              { days: 30, name: "FRCP 36(a)(3) — Respond to RFA" },
      'frcp-56-msj-response':     { days: 21, name: "FRCP 56 — MSJ response (local rule typical)" },
      'frap-4-notice-appeal':     { days: 30, name: "FRAP 4(a)(1)(A) — Notice of appeal (civil)" },
      'us-statute-limitations-tort': { days: 365 * 2, name: "Generic 2-year tort SOL (state-specific)" },
    };
    // State response-time rules (LG-S5), sourced live from the lens's own
    // procedure reference: a state is offered only where the reference
    // carries a "Time to respond/answer/appear" rule with a stated day
    // count — correcting the reference corrects this calculator. (PA's
    // entry speaks to subsequent pleadings, so it is not offered as a
    // response rule.) Before this, the library was federal-only in a lens
    // whose Procedure Reference leads with state rules (R5 full pass, F4).
    const stateRules = {};
    for (const entry of listProcedureStates()) {
      const refRule = (entry.rules || []).find((r) => /time to (respond|answer|appear)/i.test(r.topic || ""));
      const days = refRule ? Number((String(refRule.summary || "").match(/(\d+)\s*days/) || [])[1]) : NaN;
      if (refRule && Number.isFinite(days)) {
        stateRules[`${entry.stateCode.toLowerCase()}-response`] = {
          days,
          name: `${refRule.citation} — ${refRule.topic} (${entry.state})`,
          citation: refRule.citation,
          state: entry.state,
          disclaimer: entry.disclaimer,
        };
      }
    }
    const ALL_RULES = { ...RULES, ...stateRules };
    if (!ALL_RULES[rule]) return { ok: false, error: `unknown rule. Supported: ${Object.keys(ALL_RULES).join(', ')}` };
    const start = new Date(trigger);
    if (isNaN(start.getTime())) return { ok: false, error: "triggerDate invalid" };
    // FRCP 6(a)(1): count calendar days from the trigger (UTC, so the browser's
    // time zone can't shift the date), then roll past weekends and legal holidays,
    // including observed Friday/Monday holidays and holidays in the next year.
    const triggerDay = start.toISOString().slice(0, 10);
    const raw = new Date(`${triggerDay}T00:00:00Z`);
    raw.setUTCDate(raw.getUTCDate() + ALL_RULES[rule].days);
    const rawDeadline = raw.toISOString().slice(0, 10);
    const { date: adjustedDeadline, skipped } = rollForward(rawDeadline);
    const stateRule = stateRules[rule] || null;
    return {
      ok: true,
      result: {
        rule,
        ruleName: ALL_RULES[rule].name,
        jurisdiction: stateRule ? stateRule.state : jurisdiction,
        triggerDate: trigger,
        rawDeadline,
        adjustedDeadline,
        rolledForward: adjustedDeadline !== rawDeadline,
        howWeCounted: `${ALL_RULES[rule].days} calendar days after ${triggerDay} is ${rawDeadline}.` + (skipped.length ? ` Rolled forward past ${skipped.map((x) => `${x.date} (${x.why})`).join(", ")} to ${adjustedDeadline}.` : " No weekend or legal holiday, so no roll."),
        days: ALL_RULES[rule].days,
        ...(stateRule ? {
          citation: stateRule.citation,
          state: stateRule.state,
          disclaimer: stateRule.disclaimer,
          countingNote: "Counted in calendar days with a weekend/holiday roll-forward. State counting rules and service-method additions vary — see the disclaimer.",
        } : {}),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Clio "Manage AI" parity — matter update + court-doc → calendar ─

  registerLensAction("legal", "ai-matter-update", async (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = String(params.matterId || "");
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    // Build a deterministic activity digest first.
    const cutoff = String(params.since || new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10));
    const recentTime = ensureBucket(s.timeEntries, userId).filter(t => t.matterId === matterId && t.date >= cutoff);
    const recentDocs = ensureBucket(s.documents, userId).filter(d => d.matterId === matterId && (d.createdAt || '').slice(0, 10) >= cutoff);
    const recentEvents = ensureBucket(s.calendar, userId).filter(e => e.matterId === matterId && e.date >= cutoff);
    const recentInvoices = ensureBucket(s.invoices, userId).filter(i => i.matterId === matterId && (i.issuedAt || '') >= cutoff);
    const trustTxns = ensureBucket(s.trustTxns, userId).filter(t => t.matterId === matterId && t.date >= cutoff);
    const hoursRecent = recentTime.reduce((sum, t) => sum + (t.hours || 0), 0);
    const billed = recentTime.reduce((sum, t) => sum + (t.amount || 0), 0);
    const context = `Matter ${matter.name} (${matter.number}, ${matter.matterType}). Since ${cutoff}: ${recentTime.length} time entries (${hoursRecent.toFixed(2)} hrs, $${billed.toFixed(2)}), ${recentDocs.length} documents created, ${recentEvents.length} calendar events, ${recentInvoices.length} invoices issued, ${trustTxns.length} trust transactions.`;
    const deterministic = `Update on ${matter.name} since ${cutoff}: We have logged ${hoursRecent.toFixed(1)} hours of work. ${recentDocs.length > 0 ? `Drafted ${recentDocs.length} document(s) including ${recentDocs.slice(0, 2).map(d => d.name).join(', ')}.` : ''} ${recentEvents.length > 0 ? `Upcoming/recent ${recentEvents.length} event(s).` : ''} ${recentInvoices.length > 0 ? `Issued ${recentInvoices.length} invoice(s) totaling $${recentInvoices.reduce((s, i) => s + i.total, 0).toFixed(2)}.` : ''}`.trim();
    const brain = ctx?.llm?.chat;
    if (typeof brain !== 'function') {
      return { ok: true, result: { summary: deterministic, context, source: 'deterministic' } };
    }
    try {
      const r = await brain({
        messages: [
          { role: 'system', content: "You are a legal assistant drafting a brief client update. Reply in 2-3 short professional sentences. Use only facts from the snapshot. Do not provide legal advice." },
          { role: 'user', content: `Snapshot: ${context}\n\nDraft the client update.` },
        ],
        temperature: 0.2,
        maxTokens: 300,
      });
      const summary = String(r?.content || r?.text || r || '').trim();
      return { ok: true, result: { summary: summary || deterministic, context, source: summary ? 'brain' : 'deterministic' } };
    } catch (e) {
      return { ok: true, result: { summary: deterministic, context, source: 'deterministic_after_brain_error', error: String(e) } };
    }
  });

  // Parse a court document body for deadline language → suggest calendar events.
  registerLensAction("legal", "ai-court-doc-to-calendar", (ctx, _a, params = {}) => {
  try {
    const text = String(params.text || "").slice(0, 12000);
    if (!text || text.length < 40) return { ok: false, error: "text too short" };
    // Deterministic regex pass — pull "within N days" / "by [date]" phrases.
    const suggestions = [];
    const triggerDate = String(params.triggerDate || isoDay());
    const within = /within\s+(\d{1,3})\s+days?(?:\s+of\s+([^.,;]+))?/gi;
    let m;
    while ((m = within.exec(text)) !== null) {
      const days = parseInt(m[1], 10);
      if (days > 0 && days <= 730) {
        const d = new Date(triggerDate);
        d.setUTCDate(d.getUTCDate() + days);
        suggestions.push({
          kind: 'deadline',
          source: 'within_clause',
          days,
          context: text.slice(Math.max(0, m.index - 60), Math.min(text.length, m.index + 120)).trim(),
          suggestedDate: d.toISOString().slice(0, 10),
        });
      }
    }
    const byDate = /by\s+(?:on\s+or\s+before\s+)?([A-Z][a-z]+ \d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})/g;
    while ((m = byDate.exec(text)) !== null) {
      const parsed = new Date(m[1]);
      if (!isNaN(parsed.getTime())) {
        suggestions.push({
          kind: 'deadline',
          source: 'by_date',
          context: text.slice(Math.max(0, m.index - 60), Math.min(text.length, m.index + 120)).trim(),
          suggestedDate: parsed.toISOString().slice(0, 10),
        });
      }
    }
    // Find every month-day-year and ISO date; classify as 'hearing' if surrounding text mentions hearing/trial/conference.
    const allDates = /([A-Z][a-z]+ \d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})/g;
    const seen = new Set(suggestions.map(s => s.suggestedDate));
    while ((m = allDates.exec(text)) !== null) {
      const parsed = new Date(m[1]);
      if (isNaN(parsed.getTime())) continue;
      const dayKey = parsed.toISOString().slice(0, 10);
      if (seen.has(dayKey)) continue;
      const ctx = text.slice(Math.max(0, m.index - 80), Math.min(text.length, m.index + 80)).toLowerCase();
      if (/hearing|trial|conference/.test(ctx)) {
        seen.add(dayKey);
        suggestions.push({
          kind: 'hearing',
          source: 'hearing_clause',
          context: text.slice(Math.max(0, m.index - 60), Math.min(text.length, m.index + 120)).trim(),
          suggestedDate: dayKey,
        });
      }
    }
    return { ok: true, result: { suggestions, count: suggestions.length, triggerDate } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Dashboard summary ─────────────────────────────────────────

  registerLensAction("legal", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matters = ensureBucket(s.matters, userId);
    const time = ensureBucket(s.timeEntries, userId);
    const invoices = ensureBucket(s.invoices, userId);
    const trustTxns = ensureBucket(s.trustTxns, userId);
    const calendar = ensureBucket(s.calendar, userId);
    const timers = ensureBucket(s.timers, userId);
    const today = isoDay();
    const openMatters = matters.filter(m => m.status === 'open' || m.status === 'pending' || m.status === 'intake').length;
    const unbilledTime = time.filter(t => t.status === 'unbilled').reduce((sum, t) => sum + (t.amount || 0), 0);
    const unbilledHours = time.filter(t => t.status === 'unbilled').reduce((sum, t) => sum + (t.hours || 0), 0);
    const openInvTotal = invoices.filter(i => i.status === 'open').reduce((sum, i) => sum + (i.total || 0), 0);
    const overdueCount = invoices.filter(i => i.status === 'open' && (i.dueAt || '') < today).length;
    const trustBalance = trustTxns.reduce((sum, t) => sum + (t.kind === 'deposit' ? t.amount : -t.amount), 0);
    const upcoming = calendar.filter(e => e.date >= today).slice(0, 5);
    return {
      ok: true,
      result: {
        openMatters,
        unbilledHours: Math.round(unbilledHours * 100) / 100,
        unbilledTime: Math.round(unbilledTime),
        openInvTotal: Math.round(openInvTotal),
        overdueInvoices: overdueCount,
        trustBalance: Math.round(trustBalance),
        runningTimers: timers.length,
        upcomingEvents: upcoming,
        contactCount: ensureBucket(s.contacts, userId).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══════════════════════════════════════════════════════════════
  // Parity backlog (May 2026) — client intake forms, online client
  // payment portal, and matter budgeting + realization reporting.
  // ═══════════════════════════════════════════════════════════════

  const FIELD_TYPES = ['text','textarea','email','phone','date','number','select','checkbox'];

  // ── Client intake forms ────────────────────────────────────────
  // A firm builds a reusable intake form (custom fields); a prospective
  // client submits responses; the submission can be converted to a real
  // contact + matter in one call.

  registerLensAction("legal", "intake-forms-list", (ctx, _a, _p = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const forms = ensureBucket(s.intakeForms, userId);
    const subs = ensureBucket(s.intakeSubs, userId);
    const withCounts = forms.map(f => ({
      ...f,
      submissionCount: subs.filter(x => x.formId === f.id).length,
      newCount: subs.filter(x => x.formId === f.id && x.status === 'new').length,
    }));
    return { ok: true, result: { forms: withCounts.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) } };
  });

  registerLensAction("legal", "intake-forms-create", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const rawFields = Array.isArray(params.fields) ? params.fields : [];
    const fields = rawFields.map((f, i) => ({
      key: String(f.key || `field_${i + 1}`).trim().replace(/[^a-z0-9_]/gi, '_').toLowerCase() || `field_${i + 1}`,
      label: String(f.label || `Field ${i + 1}`).trim(),
      type: FIELD_TYPES.includes(f.type) ? f.type : 'text',
      required: f.required === true,
      options: Array.isArray(f.options) ? f.options.map(String) : [],
    })).filter(f => f.label);
    if (fields.length === 0) return { ok: false, error: "at least one field required" };
    const seq = ensureSeqLegal(s, userId);
    const form = {
      id: uid("intakeform"),
      number: `IF-${String(seq.frm).padStart(4, "0")}`,
      name,
      matterType: MATTER_TYPES.includes(params.matterType) ? params.matterType : 'other',
      description: String(params.description || "").slice(0, 500),
      fields,
      status: params.draft === true ? 'draft' : 'published',
      createdAt: isoNow(),
    };
    seq.frm++;
    ensureBucket(s.intakeForms, userId).push(form);
    saveLegalState();
    return { ok: true, result: { form } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // A starter form (name, email, phone, what happened, other side) saved as a draft for preview.
  registerLensAction("legal", "intake-starter-create", (ctx, _a, params = {}) => {
    const create = _legalHandlers.get("intake-forms-create");
    return create(ctx, null, {
      name: String(params.name || "New client intake"),
      matterType: params.matterType,
      description: "Who is asking, what happened, and who is on the other side.",
      draft: true,
      fields: [
        { key: "name", label: "Full name", type: "text", required: true },
        { key: "email", label: "Email", type: "text", required: true },
        { key: "phone", label: "Phone", type: "text" },
        { key: "description", label: "What happened?", type: "textarea", required: true },
        { key: "adverse_party", label: "Who is on the other side?", type: "text" },
      ],
    });
  });

  registerLensAction("legal", "intake-forms-publish", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const form = ensureBucket(s.intakeForms, aid(ctx)).find((f) => f.id === String(params.id || ""));
    if (!form) return { ok: false, error: "form not found" };
    form.status = "published";
    saveLegalState();
    return { ok: true, result: { form } };
  });

  registerLensAction("legal", "intake-forms-delete", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = ensureBucket(s.intakeForms, aid(ctx));
    const i = list.findIndex(f => f.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "form not found" };
    list.splice(i, 1);
    saveLegalState();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("legal", "intake-submit", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const formId = String(params.formId || "");
    const form = ensureBucket(s.intakeForms, userId).find(f => f.id === formId);
    if (!form) return { ok: false, error: "form not found" };
    if (form.status === 'draft' && params.test !== true) return { ok: false, error: "form_not_published", message: "This form is still a draft. Publish it to take real submissions, or send a test submission." };
    const answers = params.answers && typeof params.answers === 'object' ? params.answers : {};
    const missing = form.fields.filter(f => f.required && !String(answers[f.key] ?? '').trim()).map(f => f.label);
    if (missing.length > 0) return { ok: false, error: `required fields missing: ${missing.join(', ')}` };
    const contactName = String(params.contactName || answers.name || answers.full_name || answers.client_name || "").trim();
    if (!contactName) return { ok: false, error: "contactName (or a name answer) required" };
    const seq = ensureSeqLegal(s, userId);
    const sub = {
      id: uid("intakesub"),
      number: `IS-${String(seq.sub).padStart(5, "0")}`,
      formId,
      formName: form.name,
      contactName,
      contactEmail: String(params.contactEmail || answers.email || "").trim(),
      contactPhone: String(params.contactPhone || answers.phone || "").trim(),
      matterType: form.matterType,
      answers: form.fields.reduce((acc, f) => { acc[f.key] = answers[f.key] ?? ''; return acc; }, {}),
      status: 'new',
      test: params.test === true,
      convertedContactId: null,
      convertedMatterId: null,
      createdAt: isoNow(),
    };
    seq.sub++;
    ensureBucket(s.intakeSubs, userId).push(sub);
    saveLegalState();
    return { ok: true, result: { submission: sub } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "intake-submissions-list", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const formId = params.formId ? String(params.formId) : null;
    const status = ['new','converted','declined','all'].includes(params.status) ? params.status : 'all';
    let list = ensureBucket(s.intakeSubs, aid(ctx));
    if (formId) list = list.filter(x => x.formId === formId);
    if (status !== 'all') list = list.filter(x => x.status === status);
    return { ok: true, result: { submissions: list.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) } };
  });

  // Convert an intake submission into a real client contact + open matter.
  registerLensAction("legal", "intake-convert", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const sub = ensureBucket(s.intakeSubs, userId).find(x => x.id === String(params.id || ""));
    if (!sub) return { ok: false, error: "submission not found" };
    if (sub.status === 'converted') return { ok: false, error: "submission already converted" };
    // Conflict check before anything is created: the person, and the other side if the form asked.
    const queries = [sub.contactName, String(sub.answers.adverse_party || sub.answers.opposing_party || "").trim()].filter(Boolean);
    const hits = [];
    for (const q of queries) {
      const r = _legalHandlers.get("conflict-search")(ctx, null, { query: q });
      if (r.ok) for (const m of r.result.matches) hits.push({ searched: q, name: m.kind === "contact" ? m.contact.name : m.matter.name, kind: m.kind, reason: m.reason, score: m.score });
    }
    if (hits.length > 0 && params.acknowledgeConflicts !== true) {
      return { ok: false, error: "conflicts_found", message: "These may conflict. Review them, then convert again to confirm.", conflicts: hits };
    }
    const conflictCheck = { ranAt: isoNow(), searched: queries, hits, acknowledged: hits.length > 0 };
    const seq = ensureSeqLegal(s, userId);
    const contact = {
      id: uid("party"),
      number: `P-${String(seq.party).padStart(5, "0")}`,
      name: sub.contactName,
      kind: 'client',
      email: sub.contactEmail,
      phone: sub.contactPhone,
      organization: String(sub.answers.organization || ""),
      address: String(sub.answers.address || ""),
      notes: `Created from intake submission ${sub.number}`,
      createdAt: isoNow(),
    };
    seq.party++;
    ensureBucket(s.contacts, userId).push(contact);
    const matter = {
      id: uid("matter"),
      number: `MAT-${String(seq.mat).padStart(5, "0")}`,
      name: String(params.matterName || `${sub.contactName} — ${sub.formName}`),
      clientId: contact.id,
      clientName: contact.name,
      matterType: sub.matterType,
      status: 'intake',
      jurisdiction: "",
      court: "",
      caseNumber: "",
      hourlyRate: Number(params.hourlyRate) || 0,
      flatFee: 0,
      billingType: 'hourly',
      openedAt: isoDay(),
      closedAt: null,
      description: String(sub.answers.description || sub.answers.matter_description || `Intake: ${sub.formName}`).slice(0, 1000),
      adverseParties: sub.answers.adverse_party ? [String(sub.answers.adverse_party)] : [],
      conflictCheck,
      partyIds: [contact.id],
    };
    seq.mat++;
    ensureBucket(s.matters, userId).push(matter);
    sub.status = 'converted';
    sub.convertedContactId = contact.id;
    sub.convertedMatterId = matter.id;
    saveLegalState();
    return { ok: true, result: { submission: sub, contact, matter } };
  });

  // ── Online client payment portal ───────────────────────────────
  // Records client payments against an invoice (or a matter as a general
  // retainer/credit). Self-service: the client pays online → status flips.

  const PAYMENT_METHODS = ['card','ach','check','wire','cash'];

  registerLensAction("legal", "payment-record", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const amount = Number(params.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount must be > 0" };
    const method = PAYMENT_METHODS.includes(params.method) ? params.method : 'card';
    const invoiceId = params.invoiceId ? String(params.invoiceId) : null;
    const matterId = params.matterId ? String(params.matterId) : null;
    let invoice = null;
    let matter = null;
    if (invoiceId) {
      invoice = ensureBucket(s.invoices, userId).find(i => i.id === invoiceId);
      if (!invoice) return { ok: false, error: "invoice not found" };
    }
    if (matterId) {
      matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
      if (!matter) return { ok: false, error: "matter not found" };
    }
    if (!invoice && !matter) return { ok: false, error: "invoiceId or matterId required" };
    const resolvedMatterId = invoice ? invoice.matterId : matterId;
    // Card payments incur a processing fee (Concord token-purchase rate parity).
    const feeRate = method === 'card' ? 0.029 : 0;
    const processingFee = Math.round(amount * feeRate * 100) / 100;
    const netAmount = Math.round((amount - processingFee) * 100) / 100;
    const seq = ensureSeqLegal(s, userId);
    const payment = {
      id: uid("pay"),
      number: `PMT-${String(seq.pay).padStart(5, "0")}`,
      invoiceId,
      invoiceNumber: invoice ? invoice.number : null,
      matterId: resolvedMatterId,
      matterName: invoice ? invoice.matterName : (matter ? matter.name : ""),
      clientName: invoice ? invoice.clientName : (matter ? matter.clientName : String(params.clientName || "")),
      amount,
      method,
      processingFee,
      netAmount,
      reference: String(params.reference || ""),
      memo: String(params.memo || (invoice ? `Payment for ${invoice.number}` : "Retainer / account credit")),
      portalPaid: params.portalPaid === true,
      date: String(params.date || isoDay()),
      createdAt: isoNow(),
    };
    seq.pay++;
    ensureBucket(s.payments, userId).push(payment);
    // Apply against the invoice — flip to paid when fully covered.
    if (invoice) {
      const paidSoFar = ensureBucket(s.payments, userId)
        .filter(p => p.invoiceId === invoice.id)
        .reduce((sum, p) => sum + p.amount, 0);
      payment.invoiceBalanceAfter = Math.round((invoice.total - paidSoFar) * 100) / 100;
      if (paidSoFar + 0.01 >= invoice.total && invoice.status !== 'paid') {
        invoice.status = 'paid';
        invoice.paidAt = payment.date;
        invoice.paidVia = method;
      }
    }
    saveLegalState();
    return { ok: true, result: { payment, invoice: invoice || null } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("legal", "payments-list", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const matterId = params.matterId ? String(params.matterId) : null;
    const invoiceId = params.invoiceId ? String(params.invoiceId) : null;
    let list = ensureBucket(s.payments, aid(ctx));
    if (matterId) list = list.filter(p => p.matterId === matterId);
    if (invoiceId) list = list.filter(p => p.invoiceId === invoiceId);
    const total = list.reduce((sum, p) => sum + p.amount, 0);
    const fees = list.reduce((sum, p) => sum + (p.processingFee || 0), 0);
    return {
      ok: true,
      result: {
        payments: list.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')),
        total: Math.round(total * 100) / 100,
        processingFees: Math.round(fees * 100) / 100,
        netReceived: Math.round((total - fees) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Client-facing portal view: what a given client owes + has paid.
  registerLensAction("legal", "payment-portal-summary", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = params.matterId ? String(params.matterId) : null;
    let invoices = ensureBucket(s.invoices, userId);
    let payments = ensureBucket(s.payments, userId);
    if (matterId) {
      invoices = invoices.filter(i => i.matterId === matterId);
      payments = payments.filter(p => p.matterId === matterId);
    }
    const openInvoices = invoices.filter(i => i.status === 'open').map(inv => {
      const paid = payments.filter(p => p.invoiceId === inv.id).reduce((sum, p) => sum + p.amount, 0);
      return {
        id: inv.id,
        number: inv.number,
        matterName: inv.matterName,
        clientName: inv.clientName,
        issuedAt: inv.issuedAt,
        dueAt: inv.dueAt,
        total: inv.total,
        paid: Math.round(paid * 100) / 100,
        balance: Math.round((inv.total - paid) * 100) / 100,
        overdue: (inv.dueAt || '') < isoDay(),
      };
    });
    const totalDue = openInvoices.reduce((sum, i) => sum + i.balance, 0);
    const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
    return {
      ok: true,
      result: {
        openInvoices: openInvoices.sort((a, b) => (a.dueAt || '').localeCompare(b.dueAt || '')),
        totalDue: Math.round(totalDue * 100) / 100,
        totalPaid: Math.round(totalPaid * 100) / 100,
        overdueCount: openInvoices.filter(i => i.overdue).length,
        paidInvoiceCount: invoices.filter(i => i.status === 'paid').length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Matter budgeting + realization / collection-rate reporting ─

  registerLensAction("legal", "budget-set", (ctx, _a, params = {}) => {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = String(params.matterId || "");
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    const budgetAmount = Number(params.budgetAmount);
    if (!Number.isFinite(budgetAmount) || budgetAmount < 0) return { ok: false, error: "budgetAmount must be >= 0" };
    const budgetHours = Number.isFinite(Number(params.budgetHours)) ? Number(params.budgetHours) : 0;
    const budget = {
      matterId,
      matterName: matter.name,
      budgetAmount,
      budgetHours,
      alertThreshold: Number.isFinite(Number(params.alertThreshold)) && Number(params.alertThreshold) > 0 && Number(params.alertThreshold) <= 1
        ? Number(params.alertThreshold) : 0.8,
      note: String(params.note || "").slice(0, 300),
      updatedAt: isoNow(),
    };
    s.budgets.set(`${userId}::${matterId}`, budget);
    saveLegalState();
    return { ok: true, result: { budget } };
  });

  // Realization report for one matter: budget vs worked vs billed vs collected.
  registerLensAction("legal", "budget-report", (ctx, _a, params = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matterId = String(params.matterId || "");
    const matter = ensureBucket(s.matters, userId).find(m => m.id === matterId);
    if (!matter) return { ok: false, error: "matter not found" };
    const budget = s.budgets.get(`${userId}::${matterId}`) || null;
    const time = ensureBucket(s.timeEntries, userId).filter(t => t.matterId === matterId);
    const invoices = ensureBucket(s.invoices, userId).filter(i => i.matterId === matterId);
    const payments = ensureBucket(s.payments, userId).filter(p => p.matterId === matterId);
    // Worked value = potential value of all billable hours at their rate.
    const workedValue = Math.round(time.filter(t => t.status !== 'non_billable')
      .reduce((sum, t) => sum + (t.amount || 0), 0) * 100) / 100;
    const workedHours = Math.round(time.reduce((sum, t) => sum + (t.hours || 0), 0) * 100) / 100;
    const billableHours = Math.round(time.filter(t => t.status !== 'non_billable')
      .reduce((sum, t) => sum + (t.hours || 0), 0) * 100) / 100;
    const billedValue = Math.round(invoices.reduce((sum, i) => sum + (i.subtotal || 0), 0) * 100) / 100;
    const collectedValue = Math.round(payments.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
    // Realization = billed / worked.  Collection = collected / billed.
    const realizationRate = workedValue > 0 ? Math.round((billedValue / workedValue) * 1000) / 1000 : null;
    const collectionRate = billedValue > 0 ? Math.round((collectedValue / billedValue) * 1000) / 1000 : null;
    const overallRate = workedValue > 0 ? Math.round((collectedValue / workedValue) * 1000) / 1000 : null;
    const utilizationRate = workedHours > 0 ? Math.round((billableHours / workedHours) * 1000) / 1000 : null;
    let budgetStatus = null;
    if (budget && budget.budgetAmount > 0) {
      const consumed = workedValue / budget.budgetAmount;
      budgetStatus = {
        consumedFraction: Math.round(consumed * 1000) / 1000,
        remaining: Math.round((budget.budgetAmount - workedValue) * 100) / 100,
        overBudget: workedValue > budget.budgetAmount,
        alert: consumed >= budget.alertThreshold,
        hoursConsumedFraction: budget.budgetHours > 0
          ? Math.round((workedHours / budget.budgetHours) * 1000) / 1000 : null,
      };
    }
    return {
      ok: true,
      result: {
        matterId,
        matterName: matter.name,
        budget,
        budgetStatus,
        workedValue,
        workedHours,
        billableHours,
        billedValue,
        collectedValue,
        realizationRate,
        collectionRate,
        overallRate,
        utilizationRate,
        unbilledValue: Math.round((workedValue - billedValue) * 100) / 100,
        uncollectedValue: Math.round((billedValue - collectedValue) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Firm-wide realization rollup across every matter.
  registerLensAction("legal", "realization-rollup", (ctx, _a, _p = {}) => {
  try {
    const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aid(ctx);
    const matters = ensureBucket(s.matters, userId);
    const time = ensureBucket(s.timeEntries, userId);
    const invoices = ensureBucket(s.invoices, userId);
    const payments = ensureBucket(s.payments, userId);
    const rows = matters.map(m => {
      const mt = time.filter(t => t.matterId === m.id);
      const worked = mt.filter(t => t.status !== 'non_billable').reduce((sum, t) => sum + (t.amount || 0), 0);
      const billed = invoices.filter(i => i.matterId === m.id).reduce((sum, i) => sum + (i.subtotal || 0), 0);
      // What clients were actually invoiced, tax included — the basis a
      // payment settles. Collection was previously measured against the
      // subtotal alone while payments arrive gross, printing 108% on an
      // exactly-settled invoice (R5 full pass, F7).
      const billedTotal = invoices.filter(i => i.matterId === m.id).reduce((sum, i) => sum + (Number.isFinite(i.total) ? i.total : (i.subtotal || 0) + (i.tax || 0)), 0);
      const collected = payments.filter(p => p.matterId === m.id).reduce((sum, p) => sum + p.amount, 0);
      const budget = s.budgets.get(`${userId}::${m.id}`) || null;
      return {
        matterId: m.id,
        matterName: m.name,
        status: m.status,
        worked: Math.round(worked * 100) / 100,
        billed: Math.round(billed * 100) / 100,
        billedTotal: Math.round(billedTotal * 100) / 100,
        billedBasis: 'subtotal (fees, before tax)',
        collected: Math.round(collected * 100) / 100,
        realizationRate: worked > 0 ? Math.round((billed / worked) * 1000) / 1000 : null,
        collectionRate: billedTotal > 0 ? Math.round((collected / billedTotal) * 1000) / 1000 : null,
        collectionBasis: 'collected / invoiced total (incl. tax)',
        budgetAmount: budget ? budget.budgetAmount : null,
        overBudget: budget && budget.budgetAmount > 0 ? worked > budget.budgetAmount : false,
      };
    });
    const totWorked = rows.reduce((sum, r) => sum + r.worked, 0);
    const totBilled = rows.reduce((sum, r) => sum + r.billed, 0);
    const totBilledTotal = rows.reduce((sum, r) => sum + r.billedTotal, 0);
    const totCollected = rows.reduce((sum, r) => sum + r.collected, 0);
    return {
      ok: true,
      result: {
        matters: rows.sort((a, b) => b.worked - a.worked),
        totals: {
          worked: Math.round(totWorked * 100) / 100,
          billed: Math.round(totBilled * 100) / 100,
          billedTotal: Math.round(totBilledTotal * 100) / 100,
          collected: Math.round(totCollected * 100) / 100,
          firmRealizationRate: totWorked > 0 ? Math.round((totBilled / totWorked) * 1000) / 1000 : null,
          firmCollectionRate: totBilledTotal > 0 ? Math.round((totCollected / totBilledTotal) * 1000) / 1000 : null,
          mattersOverBudget: rows.filter(r => r.overBudget).length,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Real-world reference: state court-procedure rule pointers ─────
  // (Track D, CURATION — see the file-header note above and
  // server/lib/court-procedure-reference.js for the full rationale.)
  const PROCEDURE_DISCLAIMER =
    "This is a paraphrased, simplified summary of real published rules for " +
    "educational reference only — it is NOT legal advice. Deadlines have " +
    "numerous exceptions (extensions, local court rules, service method, " +
    "party type). Verify the current rule text and consult a licensed " +
    "attorney before relying on this for an actual filing.";

  registerLensAction("legal", "procedure-reference", (_ctx, _a, params = {}) => {
    try {
      const state = String(params.state || params.stateCode || "").trim();
      const statesCovered = listProcedureStateSummaries();
      if (!state) {
        return {
          ok: true,
          result: {
            covered: false,
            message: "No state supplied.",
            statesCovered,
            representativeSubset: true,
            disclaimer: PROCEDURE_DISCLAIMER,
          },
        };
      }
      const entry = getProcedureForState(state);
      if (!entry) {
        return {
          ok: true,
          result: {
            covered: false,
            state,
            message: `"${state}" is not in this reference set. This is a representative subset of US states, not full 50-state coverage.`,
            statesCovered,
            representativeSubset: true,
            disclaimer: PROCEDURE_DISCLAIMER,
          },
        };
      }
      return {
        ok: true,
        result: {
          covered: true,
          state: entry.state,
          stateCode: entry.stateCode,
          rulesBody: entry.rulesBody,
          source: entry.source,
          rules: entry.rules,
          representativeSubset: true,
          disclaimer: entry.disclaimer || PROCEDURE_DISCLAIMER,
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("legal", "procedure-reference-states-list", (_ctx, _a, _params = {}) => {
    try {
      const statesCovered = listProcedureStateSummaries();
      return {
        ok: true,
        result: {
          statesCovered,
          total: statesCovered.length,
          representativeSubset: true,
          message: "Representative subset of US states, not full 50-state coverage.",
          disclaimer: PROCEDURE_DISCLAIMER,
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // Disputes inside a matter (dossier step 13): a matter of type "dispute" carries the other side
  // (adverseParties), a mediator, an offer log and a settlement record. These are RECORDS of what was
  // offered and agreed; no money moves and nothing is held in escrow.
  const disputeOf = (m) => { if (!m.dispute || typeof m.dispute !== "object") m.dispute = { mediator: "", offers: [], settlement: null }; return m.dispute; };
  const findDispute = (ctx, matterId) => {
    const s = getLegalState(); if (!s) return { error: "STATE unavailable" };
    const m = ensureBucket(s.matters, aid(ctx)).find((x) => x.id === String(matterId || ""));
    if (!m) return { error: "matter not found" };
    if (m.matterType !== "dispute") return { error: "not_a_dispute", message: "This matter is not a dispute. Change its type to Dispute first." };
    return { m, d: disputeOf(m) };
  };

  registerLensAction("legal", "dispute-mediator-set", (ctx, _a, params = {}) => {
    const r = findDispute(ctx, params.matterId); if (r.error) return { ok: false, ...r };
    r.d.mediator = String(params.mediator || "").trim().slice(0, 160);
    saveLegalState();
    return { ok: true, result: { dispute: r.d } };
  });

  registerLensAction("legal", "dispute-offer-add", (ctx, _a, params = {}) => {
    const r = findDispute(ctx, params.matterId); if (r.error) return { ok: false, ...r };
    if (r.d.settlement) return { ok: false, error: "already_settled", message: "This dispute is already settled." };
    const from = params.from === "them" ? "them" : "us";
    const amount = params.amount === "" || params.amount == null ? null : Number(params.amount);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 1e9)) return badNumber("amount", "must be an amount from 0 to 1,000,000,000");
    const terms = String(params.terms || "").trim().slice(0, 1000);
    if (amount === null && !terms) return { ok: false, error: "an offer needs an amount or terms" };
    // A new offer from one side answers the last open offer from the other side as "countered".
    for (const o of r.d.offers) if (o.status === "open" && o.from !== from) o.status = "countered";
    const offer = { id: uid("offer"), from, amount, terms, status: "open", at: isoNow() };
    r.d.offers.push(offer);
    saveLegalState();
    return { ok: true, result: { offer, dispute: r.d } };
  });

  registerLensAction("legal", "dispute-offer-respond", (ctx, _a, params = {}) => {
    const r = findDispute(ctx, params.matterId); if (r.error) return { ok: false, ...r };
    const offer = r.d.offers.find((o) => o.id === String(params.offerId || ""));
    if (!offer) return { ok: false, error: "offer not found" };
    if (offer.status !== "open") return { ok: false, error: "offer_not_open", message: `That offer is already ${offer.status}.` };
    if (!["accepted", "rejected"].includes(params.response)) return { ok: false, error: "response must be accepted or rejected" };
    offer.status = params.response;
    offer.respondedAt = isoNow();
    saveLegalState();
    return { ok: true, result: { offer, dispute: r.d } };
  });

  registerLensAction("legal", "dispute-settle", (ctx, _a, params = {}) => {
    const r = findDispute(ctx, params.matterId); if (r.error) return { ok: false, ...r };
    if (r.d.settlement) return { ok: false, error: "already_settled", message: "This dispute is already settled." };
    const accepted = r.d.offers.find((o) => o.status === "accepted");
    const amount = params.amount === "" || params.amount == null ? (accepted ? accepted.amount : null) : Number(params.amount);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 1e9)) return badNumber("amount", "must be an amount from 0 to 1,000,000,000");
    const terms = String(params.terms || (accepted ? accepted.terms : "") || "").trim().slice(0, 2000);
    if (amount === null && !terms) return { ok: false, error: "a settlement needs an amount or terms" };
    r.d.settlement = { amount, terms, date: /^\d{4}-\d{2}-\d{2}$/.test(String(params.date || "")) ? String(params.date) : isoDay(), recordedAt: isoNow(), moneyMoved: false };
    saveLegalState();
    return { ok: true, result: { settlement: r.d.settlement, dispute: r.d } };
  });

  // Legal Q&A "Save to matter" (dossier step 14): keep the answer, its citations and the jurisdiction on the matter.
  registerLensAction("legal", "matter-research-save", (ctx, _a, params = {}) => {
    try {
      const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const m = ensureBucket(s.matters, aid(ctx)).find((x) => x.id === String(params.matterId || ""));
      if (!m) return { ok: false, error: "matter not found" };
      const question = String(params.question || "").trim().slice(0, 1000);
      const answer = String(params.answer || "").trim().slice(0, 8000);
      if (!question || !answer) return { ok: false, error: "question and answer required" };
      if (!Array.isArray(m.research)) m.research = [];
      const note = {
        id: uid("rsch"), question, answer,
        jurisdiction: String(params.jurisdiction || "").slice(0, 40),
        citations: (Array.isArray(params.citations) ? params.citations : []).slice(0, 8).map((c) => ({ title: String(c?.title || "").slice(0, 200), url: String(c?.url || "").slice(0, 300) })),
        savedAt: isoNow(),
      };
      m.research.unshift(note);
      saveLegalState();
      return { ok: true, result: { note, count: m.research.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // First ten minutes (Legal dossier step 15): a removable Sample matter with a time entry,
  // a trust deposit and a deadline, so a new account sees a working practice. Everything it
  // creates carries `sample: true`, and `sample-matter-remove` deletes exactly those rows.
  registerLensAction("legal", "sample-matter-add", (ctx, _a, _p = {}) => {
    try {
      const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aid(ctx);
      if (ensureBucket(s.matters, userId).some((m) => m.sample)) return { ok: false, error: "already_added", message: "The sample matter is already here." };
      const h = (n) => _legalHandlers.get(n);
      const m = h("matters-create")(ctx, null, { name: "Sample matter: Harbour Bakery lease dispute", clientName: "Harbour Bakery LLC", matterType: "litigation", hourlyRate: 250, jurisdiction: "California", description: "A made-up matter so you can try time, trust and the docket. Remove it any time." });
      if (!m.ok) return m;
      const matter = m.result.matter;
      const mark = (list, id) => { const row = ensureBucket(list, userId).find((x) => x.id === id); if (row) row.sample = true; };
      matter.sample = true;
      // Only a contact this call created is sample data; a reused real client must survive removal.
      if (m.result.clientContactCreated) mark(s.contacts, matter.clientId);
      const te = h("time-entries-create")(ctx, null, { matterId: matter.id, hours: 1.5, description: "Sample: review lease and draft demand letter" });
      if (te.ok) mark(s.timeEntries, te.result.entry.id);
      const acct = h("trust-account-create")(ctx, null, { name: "Sample trust account", accountNumber: "0000" });
      if (acct.ok) {
        mark(s.trustAccts, acct.result.account.id);
        const dep = h("trust-deposit")(ctx, null, { accountId: acct.result.account.id, matterId: matter.id, amount: 2500, memo: "Sample retainer" });
        if (dep.ok) mark(s.trustTxns, dep.result.txn.id);
      }
      const due = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
      const ev = h("calendar-create")(ctx, null, { matterId: matter.id, title: "Sample: file response", kind: "deadline", date: due });
      if (ev.ok) mark(s.calendar, ev.result.event.id);
      saveLegalState();
      return { ok: true, result: { matterId: matter.id } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("legal", "sample-matter-remove", (ctx, _a, _p = {}) => {
    try {
      const s = getLegalState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aid(ctx);
      let removed = 0;
      for (const key of ["matters", "contacts", "timeEntries", "trustAccts", "trustTxns", "calendar", "invoices"]) {
        const list = ensureBucket(s[key], userId);
        for (let i = list.length - 1; i >= 0; i--) if (list[i].sample) { list.splice(i, 1); removed++; }
      }
      saveLegalState();
      return { ok: true, result: { removed } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });
};

// ── Citation verification for legal-question (LG-S3) ──────────────────
// legal-question's answers are LLM-drafted; their citations used to pass
// through verbatim — the walked Q1 answer was numerically right and cited
// CCP §416.10 for the §412.20 proposition (R5 full pass, F3: a research
// surface is worse with a wrong cite than none). Citations are now checked
// against the lens's own authored procedure reference
// (content/court-procedure-reference.json, via getProcedureForState):
//   · a citation whose section matches a reference entry is marked
//     verification: "reference";
//   · a citation offered for the reference's response-time proposition
//     carrying a different section of the same code is corrected to the
//     reference citation, marked corrected: true, and the correction is
//     disclosed in the caveats;
//   · a citation naming the state's code but absent from the reference
//     subset is marked verification: "unverified" and caveated once;
//   · anything outside the reference's coverage is verification: null —
//     returned unchecked, never laundered into a verified claim.
function verifyLegalCitations(citations, answerText, jurisdiction, caveats) {
  // The Q&A surface sends jurisdictions as "US-CA" (and bare "CA" there
  // means Canada) — resolve only the US-<state> form and plain state
  // names/codes against the reference; anything else stays unchecked.
  const usState = /^US-([A-Z]{2})$/i.exec(String(jurisdiction || "").trim());
  const entry = getProcedureForState(usState ? usState[1] : jurisdiction);
  if (!entry) return citations.map((c) => ({ ...c, verification: null }));
  const refSections = new Map();
  for (const rule of entry.rules || []) {
    // A citation may carry a section list ("§§ 415.10, 415.20") — index
    // every section it names. Section numbers may end in a letter (§437c).
    const list = (String(rule.citation || "").match(/§§?\s*((?:[0-9]+(?:\.[0-9]+)?[a-z]?)(?:\s*,\s*[0-9]+(?:\.[0-9]+)?[a-z]?)*)/) || [])[1];
    if (list) for (const s of list.split(",").map((x) => x.trim()).filter(Boolean)) refSections.set(s, rule);
  }
  const responseRule = (entry.rules || []).find((r) => /time to respond/i.test(r.topic || ""));
  const responseSection = responseRule
    ? (String(responseRule.citation).match(/§§?\s*([0-9]+(?:\.[0-9]+)?[a-z]?)/) || [])[1]
    : null;
  const answerStatesResponseWindow =
    /\d+\s*(?:calendar\s*)?days[^.]{0,100}?(respond|answer|responsive pleading)/i.test(answerText) ||
    /(respond|answer)[^.]{0,100}?\d+\s*(?:calendar\s*)?days/i.test(answerText);
  const codeHints = [entry.state, entry.stateCode, "Civil Procedure", "Civ. Proc", "CCP"];
  let corrected = false;
  let sawUnverified = false;
  const out = citations.map((c) => {
    const cit = { ...c };
    // The LLM may give the section as a bare number ("416.10") or only
    // inside the title ("… § 416.10") — accept both shapes.
    const bareSection = String(cit.section || "").replace(/^§§?\s*/, "").trim();
    const sec = (/^[0-9]+(?:\.[0-9]+)?[a-z]?$/i.test(bareSection) ? bareSection : null)
      || (String(cit.title || "").match(/§\s*([0-9]+(?:\.[0-9]+)?[a-z]?)/i)?.[1] || null);
    const namesStateCode = codeHints.some((h) => h && String(cit.title || "").toLowerCase().includes(String(h).toLowerCase()));
    if (sec && refSections.has(sec)) {
      cit.verification = "reference";
    } else if (sec && namesStateCode && answerStatesResponseWindow && responseSection && sec !== responseSection) {
      cit.section = responseSection;
      cit.title = responseRule.citation;
      cit.verification = "reference";
      cit.corrected = true;
      corrected = true;
    } else if (namesStateCode) {
      cit.verification = "unverified";
      sawUnverified = true;
    } else {
      cit.verification = null;
    }
    return cit;
  });
  if (corrected) {
    caveats.push(`A citation was corrected against the procedure reference: ${responseRule.citation} governs the time to respond in ${entry.state}.`);
  }
  if (sawUnverified) {
    caveats.push("Some citations could not be verified against the lens's reference sources — verify each cite before relying on it.");
  }
  return out;
}

function extractJsonLegal(text) {
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const first = body.indexOf("{");
  const last = body.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try { return JSON.parse(body.slice(first, last + 1)); } catch { return null; }
}
