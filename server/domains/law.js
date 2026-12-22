// server/domains/law.js
// Domain actions for law: case analysis, statute lookup, deadline
// tracking, billing calculation, plus real USPTO PatentsView (patent
// search) and CourtListener (federal + state case opinions).
//
// USPTO PatentsView PatentSearch API requires PATENTSVIEW_API_KEY
// (keyless Legacy API retired 2025-05-01). CourtListener search is free
// without auth; full text + dockets require a free COURTLISTENER_API_TOKEN
// env (courtlistener.com/help/api/rest/).

import { buildContractPdf, buildContractDocx } from "../lib/legal-contract-export.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { lineDiff } from "../lib/law-line-diff.js";
import { createHash } from "node:crypto";
import { moneyOrNull, badNumber } from "../lib/finite-input.js";
import { KNOWN_SCOPES, getDoc } from "../lib/yjs-realtime.js";
import { cachedFetchJson } from "../lib/external-fetch.js";
import { registerEsignProvider, issueSigningLinks, deliverSigningLinks, revokeSigningLinks } from "../lib/esign-links.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";

const USPTO_PATENTSVIEW = "https://search.patentsview.org/api/v1";
const COURTLISTENER_BASE = "https://www.courtlistener.com/api/rest/v4";

// ── CourtListener client (LG-S4) ──────────────────────────────────────
// Every CourtListener call in this domain goes through courtlistenerGet:
// it sends a real User-Agent (CourtListener's edge drops UA-less
// requests) plus the optional account token, and it maps EVERY upstream
// failure to a plain-language unavailable state. The walked surfaces
// printed the raw plumbing ("courtlistener unreachable: courtlistener
// 405") as panel text and notifications, and the rate-limit branch named
// the server's env var to end users (Legal F6 · Law F2). Neither reaches
// a caller now: thrown errors carry a user-safe message (the upstream
// status rides on `upstreamStatus` for logs only), and handlers return
// them as { ok: false, unavailable: true }.
// Upstream truth (probed 2026-11-04): the v4 search endpoints now
// require an account token (401 + Bearer challenge, while /courts/
// still answers unauthenticated). The token is a founder/ops
// provisioning item; with one configured, this same client returns
// results.
const COURTLISTENER_UA = "Concord/1.0 (concord-os.org; case-law integration)";
async function courtlistenerGet(pathAndQuery) {
  const token = process.env.COURTLISTENER_API_TOKEN;
  const headers = { "User-Agent": COURTLISTENER_UA, Accept: "application/json" };
  if (token) headers.Authorization = `Token ${token}`;
  let r;
  try {
    r = await fetch(`${COURTLISTENER_BASE}${pathAndQuery}`, { headers });
  } catch {
    const err = new Error("Case law is unavailable right now — CourtListener could not be reached. Try again shortly.");
    err.unavailable = true;
    throw err;
  }
  if (!r.ok) {
    let message;
    if (r.status === 429) {
      message = "Case law search is busy — CourtListener's rate limit was reached. Try again shortly.";
    } else if (r.status === 401 || r.status === 403) {
      message = token
        ? "Case law is unavailable — the configured CourtListener access was refused."
        : "Case law search is unavailable — CourtListener now requires an account key for search, and none is configured here.";
    } else {
      message = token
        ? "Case law is unavailable right now — CourtListener returned an error. Try again shortly."
        : "Case law search is unavailable — CourtListener now requires an account key for search, and none is configured here.";
    }
    const err = new Error(message);
    err.unavailable = true;
    err.upstreamStatus = r.status;
    err.setupNeeded = !token && r.status !== 429;
    throw err;
  }
  return r.json();
}
// The handlers' catch shape: only the client's own user-safe messages
// pass through; anything unexpected degrades to the generic state.
function courtlistenerFailure(e) {
  return {
    ok: false,
    unavailable: true,
    error: e?.unavailable ? e.message : "Case law is unavailable right now. Try again shortly.",
    // Plain line for the screen; the long `error` keeps the detail for logs and tests.
    message: e?.setupNeeded ? "Case search isn't set up yet." : (e?.unavailable ? e.message : "Case law is unavailable right now. Try again shortly."),
    setupNeeded: Boolean(e?.setupNeeded),
  };
}
// Granted-patent claim text never changes once granted — safe to cache
// long. Cuts real network traffic to search.patentsview.org (rate limit
// 45 req/min per API key) for repeat views of the same patent.
const PATENT_CLAIMS_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// USPTO PatentsView field → column mapping, shared by the single-field
// quick-search path and the multi-field boolean query builder below (closes
// docs/lens-specs/law-capability-map.md's "Combined multi-field boolean
// query builder" gap — the macro previously accepted exactly one `field` at
// a time with no combinator, even though PatentsView's own query DSL
// natively supports `_and`/`_or` of nested clauses).
const USPTO_FIELD_COLUMN = {
  title: "patent_title",
  abstract: "patent_abstract",
  inventor: "inventor_name_last",
  assignee: "assignee_organization",
};
function _usptoFieldClause(field, value) {
  const column = USPTO_FIELD_COLUMN[field] || USPTO_FIELD_COLUMN.title;
  return { _text_phrase: { [column]: value } };
}

// Normalizes a user-typed patent number ("US 10,000,000 B2", "10000000",
// "10,000,000") down to the bare digit string PatentsView's `patent_id`
// column expects. Grant numbers for utility patents (the overwhelming
// common case for a claims lookup) are numeric; a non-numeric remainder
// (e.g. a design patent "D987654") simply won't match `g_claim` and the
// macro returns an honest empty result rather than throwing.
//
// A naive "strip every non-digit" pass would corrupt the number on a
// fully-formatted input like "US10000000B2" — the kind-code suffix's own
// digit(s) ("2") would get appended onto the real grant number, turning
// 10000000 into 100000002. So a leading "US" country prefix and a
// trailing kind-code (one letter + 1-2 digits, e.g. "B2"/"A1"/"S1") are
// stripped as whole tokens FIRST — the kind code is only stripped when
// at least 5 digits already precede it, so it can never eat a genuine
// short number's real trailing digit.
function _normalizePatentId(raw) {
  let s = String(raw || "").trim().replace(/^US\s*/i, "");
  s = s.replace(/\s*[A-Z]\d{1,2}\s*$/i, (m, offset, str) => {
    const digitsBefore = (str.slice(0, offset).match(/\d/g) || []).length;
    return digitsBefore >= 5 ? "" : m;
  });
  return s.replace(/[^0-9]/g, "");
}

// ─── Contract redlining — pure helpers, module-scope + exported ───
// Hoisted out of the registerLawActions closure (unchanged implementation,
// just relocated) so they're independently importable: the
// contract-version-save/-list/-diff macros below use them exactly as
// before, and WAVE4's collaborative redlining reuses `clauseTextBlock` to
// seed the shared Yjs Y.Text with the live contract body and `lineDiff` to
// power a real accept/reject tracked-changes UI on top of `contract-diff`
// (server/tests + concord-frontend/tests import this directly so expected
// diffs are computed from the real engine, never pasted output).
export function clauseTextBlock(c) {
  return c.clauses.map((cl) => `[${cl.title}]\n${cl.text}`).join("\n\n");
}
// Line-level diff lives in lib/law-line-diff.js (pure, import-free) so the frontend's tracked-changes test can
// use the real engine without pulling this domain's server-only imports (yjs, esign, ...). Re-exported here.
export { lineDiff };

export default function registerLawActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * caseAnalysis
   * Analyze case data: compute duration, categorize by type, track outcomes and win rates.
   * artifact.data.cases = [{ id, type, filedDate, closedDate, outcome, parties, judge, ... }]
   */
  registerLensAction("law", "caseAnalysis", (ctx, artifact, _params) => {
  try {
    const cases = requireList(artifact.data?.cases, "cases");
    if (!Array.isArray(cases)) return cases;
    if (cases.length === 0) {
      return { ok: true, result: { message: "No case data provided. Supply artifact.data.cases as an array of case objects with fields: id, type, filedDate, closedDate, outcome." } };
    }

    const now = new Date();
    const r = (v) => Math.round(v * 100) / 100;

    // Compute duration for each case
    const analyzed = cases.map(c => {
      const filed = c.filedDate ? new Date(c.filedDate) : null;
      const closed = c.closedDate ? new Date(c.closedDate) : null;
      const endDate = closed || now;
      const durationDays = filed ? Math.ceil((endDate - filed) / (1000 * 60 * 60 * 24)) : null;
      return {
        id: c.id,
        type: (c.type || "unknown").toLowerCase(),
        outcome: (c.outcome || "pending").toLowerCase(),
        durationDays,
        isOpen: !closed,
        parties: c.parties || [],
        judge: c.judge || null,
      };
    });

    // Categorize by type
    const byType = {};
    for (const c of analyzed) {
      if (!byType[c.type]) byType[c.type] = { count: 0, totalDuration: 0, withDuration: 0, outcomes: {} };
      byType[c.type].count++;
      if (c.durationDays !== null) {
        byType[c.type].totalDuration += c.durationDays;
        byType[c.type].withDuration++;
      }
      const out = c.outcome;
      byType[c.type].outcomes[out] = (byType[c.type].outcomes[out] || 0) + 1;
    }

    // Compute averages per type
    const typeBreakdown = Object.entries(byType).map(([type, data]) => ({
      type,
      count: data.count,
      avgDurationDays: data.withDuration > 0 ? r(data.totalDuration / data.withDuration) : null,
      outcomes: data.outcomes,
    }));

    // Overall outcome tracking
    const outcomeCounts = {};
    let closedCount = 0;
    for (const c of analyzed) {
      if (!c.isOpen) {
        closedCount++;
        outcomeCounts[c.outcome] = (outcomeCounts[c.outcome] || 0) + 1;
      }
    }

    // Win rate calculation (outcomes containing "won", "win", "favorable", "settled")
    const winKeywords = ["won", "win", "favorable", "settled", "dismissed"];
    const lossKeywords = ["lost", "loss", "unfavorable", "adverse"];
    let wins = 0;
    let losses = 0;
    for (const [outcome, count] of Object.entries(outcomeCounts)) {
      if (winKeywords.some(k => outcome.includes(k))) wins += count;
      if (lossKeywords.some(k => outcome.includes(k))) losses += count;
    }
    const decided = wins + losses;
    const winRate = decided > 0 ? r((wins / decided) * 100) : null;

    // Duration statistics
    const durations = analyzed.filter(c => c.durationDays !== null).map(c => c.durationDays);
    const avgDuration = durations.length > 0 ? r(durations.reduce((s, d) => s + d, 0) / durations.length) : null;
    const sortedDurations = [...durations].sort((a, b) => a - b);
    const medianDuration = sortedDurations.length > 0
      ? sortedDurations.length % 2 === 0
        ? r((sortedDurations[sortedDurations.length / 2 - 1] + sortedDurations[sortedDurations.length / 2]) / 2)
        : sortedDurations[Math.floor(sortedDurations.length / 2)]
      : null;

    // Judge breakdown
    const byJudge = {};
    for (const c of analyzed) {
      if (c.judge) {
        if (!byJudge[c.judge]) byJudge[c.judge] = { total: 0, wins: 0, losses: 0 };
        byJudge[c.judge].total++;
        if (!c.isOpen) {
          if (winKeywords.some(k => c.outcome.includes(k))) byJudge[c.judge].wins++;
          if (lossKeywords.some(k => c.outcome.includes(k))) byJudge[c.judge].losses++;
        }
      }
    }
    const judgeStats = Object.entries(byJudge).map(([judge, data]) => ({
      judge,
      totalCases: data.total,
      wins: data.wins,
      losses: data.losses,
      winRate: (data.wins + data.losses) > 0 ? r((data.wins / (data.wins + data.losses)) * 100) : null,
    }));

    return {
      ok: true,
      result: {
        totalCases: cases.length,
        openCases: analyzed.filter(c => c.isOpen).length,
        closedCases: closedCount,
        duration: { avgDays: avgDuration, medianDays: medianDuration, minDays: sortedDurations[0] || null, maxDays: sortedDurations[sortedDurations.length - 1] || null },
        typeBreakdown,
        outcomes: outcomeCounts,
        winRate: { wins, losses, decided, percentage: winRate },
        judgeStats,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * statuteLookup
   * Search statutes by keyword in provisions array, rank by relevance.
   * artifact.data.statutes = [{ code, title, provisions: [{ section, text }], jurisdiction }]
   */
  registerLensAction("law", "statuteLookup", (ctx, artifact, _params) => {
  try {
    const statutes = artifact.data?.statutes || [];
    const query = (artifact.data?.query || _params.query || "").toLowerCase().trim();

    if (statutes.length === 0) {
      return { ok: true, result: { message: "No statutes provided. Supply artifact.data.statutes as an array of statute objects with code, title, and provisions." } };
    }
    if (!query) {
      return { ok: true, result: { message: "No search query provided. Supply artifact.data.query or params.query with keywords to search.", totalStatutes: statutes.length } };
    }

    const keywords = query.split(/\s+/).filter(k => k.length > 0);

    // Score each provision against the query
    const results = [];
    for (const statute of statutes) {
      const provisions = statute.provisions || [];
      for (const provision of provisions) {
        const text = (provision.text || "").toLowerCase();
        const title = (provision.title || statute.title || "").toLowerCase();
        const section = provision.section || "";

        // Count keyword matches in text and title
        let textMatches = 0;
        let titleMatches = 0;
        const exactPhraseMatch = text.includes(query) || title.includes(query);

        for (const kw of keywords) {
          // Count occurrences in text
          let idx = 0;
          let count = 0;
          while ((idx = text.indexOf(kw, idx)) !== -1) { count++; idx += kw.length; }
          textMatches += count;

          // Count occurrences in title
          idx = 0;
          count = 0;
          while ((idx = title.indexOf(kw, idx)) !== -1) { count++; idx += kw.length; }
          titleMatches += count;
        }

        if (textMatches === 0 && titleMatches === 0) continue;

        // Relevance scoring: title matches weighted 3x, exact phrase bonus, normalize by text length
        const textLen = Math.max(text.split(/\s+/).length, 1);
        const density = textMatches / textLen;
        const relevanceScore = (titleMatches * 3) + textMatches + (density * 10) + (exactPhraseMatch ? 5 : 0);

        results.push({
          code: statute.code,
          jurisdiction: statute.jurisdiction || null,
          section,
          title: statute.title || provision.title || "",
          snippet: extractSnippet(text, keywords, 120),
          relevanceScore: Math.round(relevanceScore * 100) / 100,
          keywordHits: textMatches + titleMatches,
          exactPhraseMatch,
        });
      }
    }

    // Sort by relevance descending
    results.sort((a, b) => b.relevanceScore - a.relevanceScore);

    // Group by statute code
    const byCode = {};
    for (const r of results) {
      if (!byCode[r.code]) byCode[r.code] = { code: r.code, jurisdiction: r.jurisdiction, matchCount: 0, topScore: 0 };
      byCode[r.code].matchCount++;
      byCode[r.code].topScore = Math.max(byCode[r.code].topScore, r.relevanceScore);
    }

    return {
      ok: true,
      result: {
        query,
        keywords,
        totalMatches: results.length,
        matches: results.slice(0, 20),
        statuteSummary: Object.values(byCode).sort((a, b) => b.topScore - a.topScore),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * deadlineTracker
   * Calculate days remaining for legal deadlines, flag overdue and urgent items.
   * artifact.data.deadlines = [{ id, description, dueDate, category, status, filingType }]
   */
  registerLensAction("law", "deadlineTracker", (ctx, artifact, _params) => {
  try {
    const deadlines = requireList(artifact.data?.deadlines, "deadlines");
    if (!Array.isArray(deadlines)) return deadlines;
    if (deadlines.length === 0) {
      return { ok: true, result: { message: "No deadlines provided. Supply artifact.data.deadlines as an array with id, description, dueDate, category, and status fields." } };
    }

    const now = new Date();
    const urgentThresholdDays = _params.urgentDays || 7;
    const warningThresholdDays = _params.warningDays || 14;

    const processed = deadlines.map(d => {
      const due = d.dueDate ? new Date(d.dueDate) : null;
      if (!due || isNaN(due.getTime())) {
        return { ...d, daysRemaining: null, status: "invalid_date", priority: "unknown" };
      }

      const daysRemaining = Math.ceil((due - now) / (1000 * 60 * 60 * 24));
      const isCompleted = (d.status || "").toLowerCase() === "completed" || (d.status || "").toLowerCase() === "done";

      let priority;
      if (isCompleted) priority = "completed";
      else if (daysRemaining < 0) priority = "overdue";
      else if (daysRemaining <= urgentThresholdDays) priority = "urgent";
      else if (daysRemaining <= warningThresholdDays) priority = "warning";
      else priority = "on_track";

      return {
        id: d.id,
        description: d.description || "Untitled deadline",
        category: d.category || "general",
        filingType: d.filingType || null,
        dueDate: d.dueDate,
        daysRemaining,
        priority,
        isCompleted,
        isOverdue: daysRemaining < 0 && !isCompleted,
        isUrgent: daysRemaining >= 0 && daysRemaining <= urgentThresholdDays && !isCompleted,
      };
    });

    // Sort: overdue first (most overdue at top), then by days remaining ascending
    processed.sort((a, b) => {
      if (a.isCompleted && !b.isCompleted) return 1;
      if (!a.isCompleted && b.isCompleted) return -1;
      if (a.daysRemaining === null) return 1;
      if (b.daysRemaining === null) return -1;
      return a.daysRemaining - b.daysRemaining;
    });

    // Category breakdown
    const byCategory = {};
    for (const d of processed) {
      const cat = d.category;
      if (!byCategory[cat]) byCategory[cat] = { total: 0, overdue: 0, urgent: 0, onTrack: 0, completed: 0 };
      byCategory[cat].total++;
      if (d.isOverdue) byCategory[cat].overdue++;
      else if (d.isUrgent) byCategory[cat].urgent++;
      else if (d.isCompleted) byCategory[cat].completed++;
      else byCategory[cat].onTrack++;
    }

    // Summary counts
    const overdue = processed.filter(d => d.isOverdue);
    const urgent = processed.filter(d => d.isUrgent);
    const completed = processed.filter(d => d.isCompleted);
    const upcoming = processed.filter(d => !d.isOverdue && !d.isUrgent && !d.isCompleted && d.daysRemaining !== null);

    // Average days remaining for non-completed items
    const activeDays = processed.filter(d => !d.isCompleted && d.daysRemaining !== null).map(d => d.daysRemaining);
    const avgDaysRemaining = activeDays.length > 0 ? Math.round((activeDays.reduce((s, d) => s + d, 0) / activeDays.length) * 100) / 100 : null;

    return {
      ok: true,
      result: {
        summary: {
          total: processed.length,
          overdue: overdue.length,
          urgent: urgent.length,
          upcoming: upcoming.length,
          completed: completed.length,
          avgDaysRemaining,
        },
        overdue: overdue.map(d => ({ id: d.id, description: d.description, daysOverdue: Math.abs(d.daysRemaining), category: d.category })),
        urgent: urgent.map(d => ({ id: d.id, description: d.description, daysRemaining: d.daysRemaining, category: d.category })),
        byCategory,
        allDeadlines: processed,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * billingCalculator
   * Compute legal billing from time entries: hourly rates, totals, by-attorney breakdown.
   * artifact.data.timeEntries = [{ attorney, hours, rate, date, description, category, billable }]
   */
  registerLensAction("law", "billingCalculator", (ctx, artifact, _params) => {
  try {
    const entries = requireList(artifact.data?.timeEntries, "timeEntries");
    if (!Array.isArray(entries)) return entries;
    if (entries.length === 0) {
      return { ok: true, result: { message: "No time entries provided. Supply artifact.data.timeEntries as an array with attorney, hours, rate, date, description, category, and billable fields." } };
    }

    const r = (v) => Math.round(v * 100) / 100;
    const taxRate = _params.taxRate || 0;
    const discountPercent = _params.discountPercent || 0;

    // Process each entry
    for (const e of entries) {
      if (e.hours != null && e.hours !== "" && !(Number(e.hours) > 0)) {
        return { ok: false, error: "invalid_input", message: "Hours must be a number greater than 0." };
      }
      if (e.rate != null && e.rate !== "" && !(Number(e.rate) >= 0)) {
        return { ok: false, error: "invalid_input", message: "Rate must be a number that is 0 or greater." };
      }
    }
    const processed = entries.map(e => {
      const hours = parseFloat(e.hours) || 0;
      const rate = parseFloat(e.rate) || 0;
      const isBillable = e.billable !== false;
      return {
        attorney: e.attorney || "Unassigned",
        hours,
        rate,
        amount: r(hours * rate),
        date: e.date || null,
        description: e.description || "",
        category: e.category || "general",
        billable: isBillable,
      };
    });

    // By-attorney breakdown
    const byAttorney = {};
    for (const e of processed) {
      if (!byAttorney[e.attorney]) {
        byAttorney[e.attorney] = { totalHours: 0, billableHours: 0, nonBillableHours: 0, totalAmount: 0, billableAmount: 0, rates: new Set(), entryCount: 0 };
      }
      byAttorney[e.attorney].totalHours += e.hours;
      byAttorney[e.attorney].entryCount++;
      if (e.billable) {
        byAttorney[e.attorney].billableHours += e.hours;
        byAttorney[e.attorney].billableAmount += e.amount;
      } else {
        byAttorney[e.attorney].nonBillableHours += e.hours;
      }
      byAttorney[e.attorney].totalAmount += e.amount;
      if (e.rate > 0) byAttorney[e.attorney].rates.add(e.rate);
    }

    const attorneyBreakdown = Object.entries(byAttorney).map(([attorney, data]) => ({
      attorney,
      totalHours: r(data.totalHours),
      billableHours: r(data.billableHours),
      nonBillableHours: r(data.nonBillableHours),
      billableAmount: r(data.billableAmount),
      totalAmount: r(data.totalAmount),
      utilizationRate: data.totalHours > 0 ? r((data.billableHours / data.totalHours) * 100) : 0,
      rates: [...data.rates].sort((a, b) => a - b),
      effectiveRate: data.billableHours > 0 ? r(data.billableAmount / data.billableHours) : 0,
      entryCount: data.entryCount,
    })).sort((a, b) => b.billableAmount - a.billableAmount);

    // By category
    const byCategory = {};
    for (const e of processed) {
      if (!byCategory[e.category]) byCategory[e.category] = { hours: 0, amount: 0, count: 0 };
      byCategory[e.category].hours += e.hours;
      byCategory[e.category].amount += e.amount;
      byCategory[e.category].count++;
    }
    const categoryBreakdown = Object.entries(byCategory).map(([category, data]) => ({
      category,
      hours: r(data.hours),
      amount: r(data.amount),
      count: data.count,
    })).sort((a, b) => b.amount - a.amount);

    // By date (monthly)
    const byMonth = {};
    for (const e of processed) {
      if (e.date) {
        const month = e.date.substring(0, 7); // YYYY-MM
        if (!byMonth[month]) byMonth[month] = { hours: 0, amount: 0, count: 0 };
        byMonth[month].hours += e.hours;
        byMonth[month].amount += e.amount;
        byMonth[month].count++;
      }
    }
    const monthlyBreakdown = Object.entries(byMonth)
      .map(([month, data]) => ({ month, hours: r(data.hours), amount: r(data.amount), count: data.count }))
      .sort((a, b) => a.month.localeCompare(b.month));

    // Grand totals
    const totalBillableHours = r(processed.filter(e => e.billable).reduce((s, e) => s + e.hours, 0));
    const totalNonBillableHours = r(processed.filter(e => !e.billable).reduce((s, e) => s + e.hours, 0));
    const subtotal = r(processed.filter(e => e.billable).reduce((s, e) => s + e.amount, 0));
    const discount = r(subtotal * (discountPercent / 100));
    const afterDiscount = r(subtotal - discount);
    const tax = r(afterDiscount * (taxRate / 100));
    const grandTotal = r(afterDiscount + tax);

    return {
      ok: true,
      result: {
        totals: {
          billableHours: totalBillableHours,
          nonBillableHours: totalNonBillableHours,
          totalHours: r(totalBillableHours + totalNonBillableHours),
          subtotal,
          discountPercent,
          discount,
          afterDiscount,
          taxRate,
          tax,
          grandTotal,
          entryCount: processed.length,
        },
        attorneyBreakdown,
        categoryBreakdown,
        monthlyBreakdown,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * uspto-patent-search — Real US patent search via USPTO PatentsView.
   * Searches by inventor name, title keyword, or assignee. Returns patent
   * number, title, abstract, grant date, inventor, assignee.
   *
   * API-KEY REALITY (aligned with `patent-claims` below): PatentsView
   * retired its keyless Legacy API on 2025-05-01. The live PatentSearch
   * API at `search.patentsview.org/api/v1` requires an `X-Api-Key` header
   * on every request. A keyless GET was a guaranteed 401/403 (or a bare
   * undici "fetch failed" when the edge drops the connection) — never a
   * silent empty success. Fail fast when `PATENTSVIEW_API_KEY` is unset.
   * Free key: patentsview-support.atlassian.net/servicedesk/customer/portals.
   *
   * params: { query: string, field?: "title"|"abstract"|"inventor"|"assignee", limit?: 1-100 }
   *
   * Advanced mode — combined multi-field boolean query builder (closes
   * docs/lens-specs/law-capability-map.md's "Combined multi-field boolean
   * query builder" gap): pass `params.filters: [{ field, value }]` +
   * optional `params.combinator: "and"|"or"` (default "and") instead of
   * the single `query`/`field` pair. Each filter reuses the exact same
   * `_text_phrase` clause the single-field path builds via
   * `_usptoFieldClause`, wrapped in PatentsView's native `_and`/`_or`
   * combinator — e.g. two filters combined with "and" produce:
   *   { _and: [ { _text_phrase: { patent_title: "..." } },
   *             { _text_phrase: { assignee_organization: "..." } } ] }
   * Filter rows missing a recognized `field` or an empty/whitespace-only
   * `value` are dropped; if that leaves zero valid filters, this
   * byte-identically falls back to the pre-existing single-`query`/`field`
   * behavior below (honest degrade, never a silent empty query) — so
   * `filters: []` or `filters: [{field:'bogus', value:''}]` behaves
   * exactly as if `filters` had never been passed.
   */
  registerLensAction("law", "uspto-patent-search", async (_ctx, _artifact, params = {}) => {
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 25));

    const rawFilters = Array.isArray(params.filters) ? params.filters : [];
    const validFilters = rawFilters
      .map((f) => ({
        field: Object.prototype.hasOwnProperty.call(USPTO_FIELD_COLUMN, f?.field) ? f.field : null,
        value: String(f?.value || "").trim(),
      }))
      .filter((f) => f.field && f.value);

    let query, field, queryShape, combinator = null, filters = null;

    if (validFilters.length > 0) {
      combinator = params.combinator === "or" ? "or" : "and";
      const clauses = validFilters.map((f) => _usptoFieldClause(f.field, f.value));
      queryShape = combinator === "or" ? { _or: clauses } : { _and: clauses };
      field = "combined";
      query = validFilters.map((f) => f.value).join(combinator === "or" ? " OR " : " AND ");
      filters = validFilters;
    } else {
      query = String(params.query || "").trim();
      if (!query) return { ok: false, error: "query required" };
      field = ["title", "abstract", "inventor", "assignee"].includes(params.field) ? params.field : "title";
      queryShape = _usptoFieldClause(field, query);
    }

    // Validate inputs before the key gate so empty-query still says
    // "query required" (depth pin) rather than the API-key message.
    const apiKey = process.env.PATENTSVIEW_API_KEY;
    if (!apiKey) {
      return {
        ok: false,
        error: "PATENTSVIEW_API_KEY env required — PatentsView's PatentSearch API has required an API key on every request since its keyless Legacy API was retired 2025-05-01 (free key: patentsview-support.atlassian.net/servicedesk/customer/portals)",
        // What the screen shows: one plain line, no setting names.
        message: "Patent search isn't set up yet.",
        setupNeeded: true,
      };
    }

    try {
      const url = `${USPTO_PATENTSVIEW}/patent/?q=${encodeURIComponent(JSON.stringify(queryShape))}&f=${encodeURIComponent(JSON.stringify(["patent_id","patent_title","patent_abstract","patent_date","inventors","assignees"]))}&o=${encodeURIComponent(JSON.stringify({ per_page: limit }))}`;
      const headers = { "X-Api-Key": apiKey, Accept: "application/json" };
      const r = await fetch(url, { headers });
      if (!r.ok) {
        if (r.status === 401 || r.status === 403) {
          return { ok: false, error: `patentsview auth rejected — check PATENTSVIEW_API_KEY validity (uspto ${r.status})` };
        }
        return { ok: false, error: `uspto unreachable: uspto ${r.status}` };
      }
      const data = await r.json();
      const patents = (data.patents || []).map((p) => ({
        patentId: p.patent_id,
        title: p.patent_title,
        abstract: p.patent_abstract,
        grantDate: p.patent_date,
        inventors: (p.inventors || []).map((i) => `${i.inventor_name_first} ${i.inventor_name_last}`.trim()),
        assignees: (p.assignees || []).map((a) => a.assignee_organization || a.assignee_individual_name).filter(Boolean),
      }));
      return {
        ok: true,
        result: {
          query, field,
          ...(filters ? { filters, combinator } : {}),
          patents, count: patents.length,
          totalHits: data.count || data.total_patent_count,
          source: "uspto-patentsview",
        },
      };
    } catch (e) {
      return { ok: false, error: `uspto unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * patent-claims — real patent CLAIMS TEXT via USPTO PatentsView's
   * PatentSearch API `g_claim` entity (verbatim per-claim text for a
   * granted US patent), enriched with title + grant date from the
   * sibling `g_patent` entity. Closes the
   * docs/lens-specs/law-capability-map.md patent-claims-text gap:
   * `uspto-patent-search` above returns only the abstract, never the
   * claims — the part that actually defines the scope of protection.
   *
   * API-KEY REALITY CHECK (verified 2026-07-17): PatentsView retired its
   * truly keyless Legacy API on 2025-05-01, and the PatentSearch API (the
   * SAME `search.patentsview.org/api/v1` base both this macro and
   * `uspto-patent-search` hit) has required an `X-Api-Key` header on every
   * request since. Both macros fail FAST and HONEST when
   * `PATENTSVIEW_API_KEY` is unset. Free key: PatentsView's support portal
   * (patentsview-support.atlassian.net/servicedesk/customer/portals).
   *
   * FIELD NAMES: the `g_claim`/`g_patent` field names below
   * (claim_sequence, claim_number, claim_text, claim_dependent,
   * exemplary, patent_title, patent_date) were cross-checked against
   * PatentsView's public release notes and third-party citations of the
   * schema — the docs site fetch itself is blocked here, same as above —
   * and are read DEFENSIVELY with fallback keys; an unrecognized/renamed
   * field degrades to `null`, never a fabricated value, matching this
   * file's established convention.
   *
   * HONESTY — legal status is NEVER computed or implied. PatentsView's
   * data is grant-time bibliographic + claim text only: no reexamination,
   * reissue, terminal-disclaimer, maintenance-fee-lapse, or litigation
   * signal. This macro has no basis to say whether a patent is currently
   * active, expired, or invalidated, and it never guesses — `legalStatus`
   * is always the literal string `"not_available"` with a `disclosure`
   * string explaining why. A UI consuming this MUST NOT infer status from
   * whether claims were found, how many, or their content. There is no
   * free bulk source for legal status; verifying it requires USPTO Patent
   * Center (public, free, but not a bulk API) or a paid PAIR/legal-status
   * provider.
   *
   * params: { patentId?: string, query?: string (alias for patentId — a
   *           raw patent-number string like "10,000,000" or
   *           "US10000000B2", normalized to digits-only via
   *           `_normalizePatentId`), limit?: 1-200 claims (default 50) }
   * requires patentId OR query.
   */
  registerLensAction("law", "patent-claims", async (_ctx, _artifact, params = {}) => {
  try {
    const patentId = _normalizePatentId(params.patentId || params.query);
    if (!patentId) return { ok: false, error: "patentId or query (a patent number) required" };
    const limit = Math.max(1, Math.min(200, Math.round(Number(params.limit) || 50)));

    const apiKey = process.env.PATENTSVIEW_API_KEY;
    if (!apiKey) {
      return {
        ok: false,
        error: "PATENTSVIEW_API_KEY env required — PatentsView's PatentSearch API has required an API key on every request since its keyless Legacy API was retired 2025-05-01 (free key: patentsview-support.atlassian.net/servicedesk/customer/portals)",
        // What the screen shows: one plain line, no setting names.
        message: "Patent search isn't set up yet.",
        setupNeeded: true,
      };
    }
    const headers = { "X-Api-Key": apiKey, Accept: "application/json" };

    const patentUrl = `${USPTO_PATENTSVIEW}/g_patent/?q=${encodeURIComponent(JSON.stringify({ patent_id: patentId }))}&f=${encodeURIComponent(JSON.stringify(["patent_id", "patent_title", "patent_date"]))}`;
    const claimUrl = `${USPTO_PATENTSVIEW}/g_claim/?q=${encodeURIComponent(JSON.stringify({ patent_id: patentId }))}&f=${encodeURIComponent(JSON.stringify(["patent_id", "claim_id", "claim_sequence", "claim_number", "claim_text", "claim_dependent", "exemplary"]))}&o=${encodeURIComponent(JSON.stringify({ per_page: limit }))}`;

    const [patentSettled, claimSettled] = await Promise.allSettled([
      cachedFetchJson(patentUrl, { ttlMs: PATENT_CLAIMS_TTL_MS, opts: { headers } }),
      cachedFetchJson(claimUrl, { ttlMs: PATENT_CLAIMS_TTL_MS, opts: { headers } }),
    ]);

    // Claims are the entire point of this macro — a failure here is a
    // genuine honest failure, never papered over with empty/fabricated data.
    if (claimSettled.status === "rejected") {
      const msg = claimSettled.reason instanceof Error ? claimSettled.reason.message : String(claimSettled.reason);
      if (/HTTP 40[13]/.test(msg)) {
        return { ok: false, error: `patentsview auth rejected — check PATENTSVIEW_API_KEY validity (${msg})` };
      }
      return { ok: false, error: `patentsview unreachable: ${msg}` };
    }

    const claimData = claimSettled.value;
    const rawClaims = Array.isArray(claimData?.g_claim) ? claimData.g_claim
      : Array.isArray(claimData?.claims) ? claimData.claims : [];
    const claims = rawClaims
      .map((c) => ({
        claimId: c.claim_id ?? c.claimId ?? null,
        sequence: c.claim_sequence != null ? Number(c.claim_sequence) : (c.claimSequence != null ? Number(c.claimSequence) : null),
        number: c.claim_number ?? c.claimNumber ?? null,
        text: c.claim_text ?? c.claimText ?? null,
        dependent: c.claim_dependent ?? c.dependent ?? null,
        exemplary: typeof c.exemplary === "boolean" ? c.exemplary : (c.exemplary != null ? !!Number(c.exemplary) : null),
      }))
      .filter((c) => c.text)
      .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

    // Title/date is enrichment, not the core value of this macro — a
    // failure here degrades honestly to null fields rather than failing
    // the whole call (the real claim text is still useful without it).
    let title = null, date = null, titleLookupFailed = false;
    if (patentSettled.status === "fulfilled") {
      const rows = Array.isArray(patentSettled.value?.g_patent) ? patentSettled.value.g_patent
        : Array.isArray(patentSettled.value?.patents) ? patentSettled.value.patents : [];
      const row = rows[0] || null;
      if (row) { title = row.patent_title ?? null; date = row.patent_date ?? null; }
    } else {
      titleLookupFailed = true;
    }

    return {
      ok: true,
      result: {
        patentId,
        title,
        date,
        claims,
        count: claims.length,
        ...(titleLookupFailed ? { titleLookupFailed: true } : {}),
        source: "uspto-patentsview",
        legalStatus: "not_available",
        disclosure: "Legal status (active / expired / lapsed / invalidated / litigated) is NOT available from this free data source and is never inferred from claim presence, count, or content — verify current status directly with USPTO Patent Center before relying on this for any filing, licensing, or freedom-to-operate decision.",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * courtlistener-search — Real federal + state case opinion search
   * via CourtListener (Free Law Project). Search-only endpoint is
   * unauthenticated; full-text + dockets require COURTLISTENER_API_TOKEN
   * env (free at courtlistener.com/help/api/rest/).
   *
   * params: { query: string, court?: court code (e.g. "scotus"|"ca9"|"cal-1"),
   *           dateAfter?: "YYYY-MM-DD", dateBefore?: "YYYY-MM-DD", limit?: 1-50,
   *           semantic?: boolean — natural-language mode, see below }
   *
   * Semantic mode (2026-07-12, closes docs/lens-specs/law-capability-map.md's
   * "Semantic / natural-language search" gap): CourtListener's v4 Search API
   * added real semantic search on 2025-11-05 (Free Law Project, "Semantic
   * Search API Now Live!"). The GET-request shape (the one this macro already
   * uses) is: add `semantic=true` to the query string — CourtListener embeds
   * the query server-side and returns conceptually-similar opinions even when
   * no keyword overlaps, instead of requiring the caller to POST a
   * pre-computed embedding vector. Verified directly against CourtListener's
   * own open-source Django source (network access to courtlistener.com /
   * free.law itself is blocked in this environment, so this was NOT taken on
   * faith from the blog post alone — cross-checked against the real code):
   *   - github.com/freelawproject/courtlistener: cl/search/forms.py — the
   *     `SearchForm` used by `SearchV4ViewSet.list` (the exact GET `/search/`
   *     view this macro calls) declares `semantic = forms.BooleanField(...)`.
   *   - cl/search/api_views.py — the sibling embedding-POST path explicitly
   *     restricts semantic search to `SEARCH_TYPES.OPINION` ("Semantic search
   *     is only supported for type 'o'"), which this macro already hardcodes
   *     (`type: "o"`), so the restriction is satisfied by construction.
   *   - cl/search/api_serializers.py — `MainDocumentMetaDataSerializer
   *     .get_score()` returns `SemanticSearchScoreSerializer` (fields `bm25`
   *     + `semantic`, both floats) instead of the plain `ScoreDataSerializer`
   *     (`bm25` only) when `request.GET.get("semantic")` is truthy — so a
   *     semantic-mode result carries a `meta.score.semantic` relevance score
   *     alongside the always-present `meta.score.bm25`.
   * Additive only: when `params.semantic` is not set, the outgoing query
   * string is byte-identical to the pre-existing keyword-only request (no
   * `semantic` key is added at all) — existing keyword-search callers are
   * unaffected.
   */
  // Named (not anonymous) so `search-alert-check` below can invoke this SAME
  // handler directly, in-process, with no macro-dispatch round trip — the
  // alert-check path re-runs the real case-law search, not a re-implementation
  // of it. See the `search-alert-*` family for the caller.
  const courtlistenerSearchHandler = async (_ctx, _artifact, params = {}) => {
    const query = String(params.query || "").trim();
    if (!query) return { ok: false, error: "query required" };
    const limit = Math.max(1, Math.min(50, Number(params.limit) || 10));
    const semantic = params.semantic === true || params.semantic === "true";
    const token = process.env.COURTLISTENER_API_TOKEN;
    const qs = new URLSearchParams({ q: query, type: "o" });  // type=o = opinions
    if (params.court) qs.set("court", String(params.court));
    if (params.dateAfter) qs.set("filed_after", String(params.dateAfter));
    if (params.dateBefore) qs.set("filed_before", String(params.dateBefore));
    qs.set("page_size", String(limit));
    if (semantic) qs.set("semantic", "true");
    try {
      const data = await courtlistenerGet(`/search/?${qs.toString()}`);
      const results = (data.results || []).map((o) => ({
        id: o.id,
        caseName: o.caseName,
        court: o.court,
        courtId: o.court_id,
        dateFiled: o.dateFiled,
        absoluteUrl: o.absolute_url ? `https://www.courtlistener.com${o.absolute_url}` : null,
        snippet: o.snippet,
        citation: o.citation,
        precedentialStatus: o.status,
        docketNumber: o.docketNumber,
        judges: o.judge,
        author: o.author,
        // meta.score.bm25 is present on scored results regardless of mode;
        // meta.score.semantic is added by CourtListener only when semantic
        // search was requested. Read defensively (optional chaining) — an
        // older/unscored result shape degrades to null, never fabricated.
        bm25Score: o.meta?.score?.bm25 ?? null,
        semanticScore: o.meta?.score?.semantic ?? null,
      }));
      return {
        ok: true,
        result: {
          query,
          semantic,
          results, count: results.length,
          totalHits: data.count,
          authenticatedWithToken: !!token,
          source: "courtlistener",
        },
      };
    } catch (e) {
      return courtlistenerFailure(e);
    }
  };
  registerLensAction("law", "courtlistener-search", courtlistenerSearchHandler);

  /**
   * research-status — which research sources are configured on this server.
   * Lets the screen say plainly what works instead of claiming a live feed.
   */
  registerLensAction("law", "research-status", () => ({
    ok: true,
    result: {
      caseLaw: Boolean(process.env.COURTLISTENER_API_TOKEN),
      dockets: Boolean(process.env.COURTLISTENER_API_TOKEN),
      patents: Boolean(process.env.PATENTSVIEW_API_KEY),
    },
  }));

  /**
   * recap-docket-search — Real federal court DOCKET search via
   * CourtListener's RECAP Archive (Free Law Project). RECAP hosts millions
   * of PACER docket entries + documents that have been "bought once, freed
   * for everyone" by the RECAP browser-extension community — searchable
   * and readable with NO PACER login required. This is docket/filing
   * search, separately scoped from `courtlistener-search` (case-law
   * opinions) per docs/WAVE4_INVENTORY.md's "law: No RECAP/PACER docket
   * search" gap.
   *
   * Same free-unauthenticated / COURTLISTENER_API_TOKEN-for-higher-limits
   * tiering as `courtlistener-search`, and hits the SAME `/search/`
   * endpoint with `type=r` (RECAP) instead of `type=o` (opinions) — the
   * v4 REST API documents `type` as the search-kind selector over a
   * shared query surface (q / court / filed_after / filed_before /
   * page_size). Verified via CourtListener's own Django source
   * (github.com/freelawproject/courtlistener: cl/search/filters.py
   * DocketFilter + RECAPDocumentFilter, cl/search/models.py Docket +
   * RECAPDocument) — network access to courtlistener.com itself was
   * blocked in this environment, so field names below are read
   * defensively (multiple fallback keys) rather than assumed exact; an
   * unrecognized field degrades to `null`, never a fabricated value.
   *
   * A RECAP hit is a DOCKET (a case); each hit nests up to 3
   * `recap_documents` (the search API's own cap — `moreDocsAvailable`
   * flags when there are more; page the rest with
   * `recap-docket-documents`).
   *
   * HONESTY: not every docket entry has a document freely readable here.
   * RECAPDocument's `is_available` field ("True if the item is available
   * in RECAP" — i.e. already purchased-and-freed) is surfaced per
   * document as `freelyAvailable: true|false`; when the API response
   * omits the field we report `freelyAvailable: null` ("unknown — verify
   * on CourtListener") rather than guessing either way. Concord performs
   * NO PACER purchase — a `freelyAvailable: false` document is disclosed,
   * never silently rendered as if it were fetched.
   *
   * params: { query?: string, docketNumber?: string, court?: string,
   *           dateAfter?: "YYYY-MM-DD", dateBefore?: "YYYY-MM-DD", limit?: 1-50 }
   * requires query OR docketNumber.
   */
  // Named for the same reason as courtlistenerSearchHandler above —
  // `search-alert-check` calls this SAME handler directly for docket-type
  // alerts, in-process, no macro-dispatch round trip.
  const recapDocketSearchHandler = async (_ctx, _artifact, params = {}) => {
    const query = String(params.query || "").trim();
    const docketNumber = String(params.docketNumber || "").trim();
    if (!query && !docketNumber) return { ok: false, error: "query or docketNumber required" };
    const limit = Math.max(1, Math.min(50, Number(params.limit) || 10));
    const token = process.env.COURTLISTENER_API_TOKEN;
    const qs = new URLSearchParams({ type: "r" });
    qs.set("q", query || `docketNumber:"${docketNumber}"`);
    if (params.court) qs.set("court", String(params.court));
    if (params.dateAfter) qs.set("filed_after", String(params.dateAfter));
    if (params.dateBefore) qs.set("filed_before", String(params.dateBefore));
    qs.set("page_size", String(limit));
    try {
      const data = await courtlistenerGet(`/search/?${qs.toString()}`);
      const results = (data.results || []).map((d) => {
        const docs = Array.isArray(d.recap_documents) ? d.recap_documents : [];
        const absoluteUrl = d.docket_absolute_url || d.absolute_url || null;
        return {
          docketId: d.id ?? d.docket_id ?? null,
          caseName: d.caseName || d.case_name || null,
          court: d.court || null,
          courtId: d.court_id || null,
          docketNumber: d.docketNumber || d.docket_number || null,
          dateFiled: d.dateFiled || d.date_filed || null,
          dateTerminated: d.dateTerminated || d.date_terminated || null,
          assignedTo: d.assignedTo || d.assigned_to || null,
          suitNature: d.suitNature || d.nature_of_suit || null,
          absoluteUrl: absoluteUrl ? `https://www.courtlistener.com${absoluteUrl}` : null,
          documentCount: docs.length,
          moreDocsAvailable: !!d.more_docs,
          documents: docs.map((doc) => {
            const docUrl = doc.filepath_local || doc.absolute_url || null;
            return {
              id: doc.id ?? null,
              description: doc.description || doc.short_description || null,
              documentNumber: doc.document_number ?? null,
              attachmentNumber: doc.attachment_number ?? null,
              freelyAvailable: typeof doc.is_available === "boolean" ? doc.is_available : null,
              documentUrl: docUrl ? `https://www.courtlistener.com${docUrl}` : null,
            };
          }),
        };
      });
      return {
        ok: true,
        result: {
          query: query || docketNumber,
          results, count: results.length,
          totalHits: data.count,
          authenticatedWithToken: !!token,
          source: "courtlistener-recap",
          disclosure: "RECAP results are federal dockets already purchased-once and freed by the RECAP community. Per-document `freelyAvailable` (true/false/unknown) tells you whether THAT filing is free to read here — Concord performs no PACER purchase, so a false/unknown document is disclosed, never faked as fetched.",
        },
      };
    } catch (e) {
      return courtlistenerFailure(e);
    }
  };
  registerLensAction("law", "recap-docket-search", recapDocketSearchHandler);

  /**
   * recap-docket-documents — page a single docket's full RECAP document
   * list (a `recap-docket-search` hit caps at 3 nested docs +
   * `moreDocsAvailable`). Real network call to CourtListener's
   * `/recap-documents/` list endpoint, filtered to one docket via the
   * RECAPDocumentFilter's `docket_entry` -> DocketEntryFilter -> `docket`
   * related-filter chain (verified against CourtListener's own
   * cl/search/filters.py source — RECAPDocumentFilter.docket_entry,
   * DocketEntryFilter.docket).
   *
   * Same honest `freelyAvailable` disclosure as recap-docket-search.
   * `onlyAvailable: true` restricts to documents CourtListener itself
   * marks free (`is_available=true` server-side filter); default is
   * unfiltered so paid-only filings are disclosed, not hidden.
   *
   * params: { docketId: number, limit?: 1-100, onlyAvailable?: boolean }
   */
  registerLensAction("law", "recap-docket-documents", async (_ctx, _artifact, params = {}) => {
    const docketId = Number(params.docketId);
    if (!docketId || !Number.isFinite(docketId)) return { ok: false, error: "docketId required" };
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 25));
    const token = process.env.COURTLISTENER_API_TOKEN;
    const qs = new URLSearchParams({ docket_entry__docket: String(docketId), page_size: String(limit) });
    if (params.onlyAvailable) qs.set("is_available", "true");
    try {
      const data = await courtlistenerGet(`/recap-documents/?${qs.toString()}`);
      const documents = (data.results || []).map((doc) => {
        const docUrl = doc.filepath_local || doc.absolute_url || null;
        return {
          id: doc.id ?? null,
          description: doc.description || doc.short_description || null,
          documentNumber: doc.document_number ?? null,
          attachmentNumber: doc.attachment_number ?? null,
          pageCount: doc.page_count ?? null,
          dateUpload: doc.date_upload || null,
          freelyAvailable: typeof doc.is_available === "boolean" ? doc.is_available : null,
          documentUrl: docUrl ? `https://www.courtlistener.com${docUrl}` : null,
        };
      });
      return {
        ok: true,
        result: {
          docketId, documents, count: documents.length,
          totalHits: data.count,
          authenticatedWithToken: !!token,
          source: "courtlistener-recap",
        },
      };
    } catch (e) {
      return courtlistenerFailure(e);
    }
  });

  /**
   * citation-graph — real "who cites this opinion" (and, optionally, "what
   * this opinion cites") via CourtListener's `opinions-cited` viewset. This
   * closes docs/lens-specs/law-capability-map.md's "Citation graph" gap:
   * `LegalCaseSearch.tsx`'s own header comment already disclosed that the
   * Good-Law/Caution/Negative-Treatment signal-flag proxy needs
   * CourtListener's `cited_by` data "via a separate call" that the original
   * `courtlistener-search` response doesn't carry — this macro IS that
   * separate call.
   *
   * Network to courtlistener.com is policy-blocked in this sandbox (the
   * same constraint documented on `recapDocketSearchHandler` above), so the
   * field shape below was verified against the Free Law Project's own
   * open-source Django repo (github.com/freelawproject/courtlistener)
   * rather than a live request:
   *   - `cl/search/filters.py`'s `OpinionsCitedFilter` exposes exactly
   *     three filters on the `opinions-cited` viewset: `id` (integer
   *     lookups), `citing_opinion` (RelatedFilter → Opinion), and
   *     `cited_opinion` (RelatedFilter → Opinion) — confirmed by fetching
   *     the file's raw source directly.
   *   - The underlying `OpinionsCited` model (`cl/search/models.py`,
   *     table `search_opinionscited`) is a citation EDGE: `citing_opinion`
   *     is the opinion doing the citing, `cited_opinion` is the opinion
   *     being cited, and `depth` counts how many times the citing opinion
   *     references the cited one. So "who cites opinion X" is the rows
   *     where `cited_opinion == X` (the API's own worked example: "to see
   *     what cites Obergefell [id 2812209], use ... `?cited_opinion=2812209`"),
   *     and "what X cites" is the rows where `citing_opinion == X`.
   *   - The v4 REST response for each row is `{ resource_uri, id,
   *     citing_opinion, cited_opinion, depth }`, where `citing_opinion`/
   *     `cited_opinion` are themselves resource URLs (e.g.
   *     "https://www.courtlistener.com/api/rest/v4/opinions/2812209/"),
   *     NOT nested case-name objects — CourtListener's own docs note case
   *     names live on the separate `/clusters/` resource, not `/opinions/`.
   *   - These two facts (model source + REST docs text) were independently
   *     confirmed via web search against courtlistener.com's own "Legal
   *     Citation APIs" help page, whose direct fetch is also blocked here,
   *     so the two sources triangulate rather than substitute for each
   *     other.
   *
   * Because the API only returns opinion IDs + resource URLs (never case
   * names) at this endpoint, this macro does NOT invent a case name for
   * the citing/cited opinions — the UI renders the honest id + a real
   * CourtListener link, never a fabricated title. A future follow-up could
   * add a second bounded batch of `/opinions/{id}/` calls to resolve
   * `absolute_url`/case metadata; out of scope here (would be its own
   * "opinion full fetch" macro per the header comment this closes).
   *
   * params: { opinionId: number, direction?: "citedBy" (default, who
   *           cites this opinion) | "cites" (what this opinion cites),
   *           limit?: 1-50 }
   */
  registerLensAction("law", "citation-graph", async (_ctx, _artifact, params = {}) => {
    const opinionId = Number(params.opinionId);
    if (!opinionId || !Number.isFinite(opinionId)) return { ok: false, error: "opinionId required" };
    const direction = params.direction === "cites" ? "cites" : "citedBy";
    const limit = Math.max(1, Math.min(50, Number(params.limit) || 20));
    const token = process.env.COURTLISTENER_API_TOKEN;
    const qs = new URLSearchParams({ page_size: String(limit) });
    // citedBy ("who cites this opinion"): rows where THIS opinion is the
    // one being cited, i.e. filter on cited_opinion.
    // cites ("what this opinion cites"): rows where THIS opinion is doing
    // the citing, i.e. filter on citing_opinion.
    if (direction === "citedBy") qs.set("cited_opinion", String(opinionId));
    else qs.set("citing_opinion", String(opinionId));
    try {
      const data = await courtlistenerGet(`/opinions-cited/?${qs.toString()}`);
      const extractOpinionId = (v) => {
        if (v == null) return null;
        if (typeof v === "number") return v;
        if (typeof v === "object") return extractOpinionId(v.id ?? v.resource_uri ?? v.url ?? null);
        const m = String(v).match(/\/opinions\/(\d+)\/?/);
        return m ? Number(m[1]) : null;
      };
      const citations = (data.results || []).map((c) => {
        const citingOpinionId = extractOpinionId(c.citing_opinion);
        const citedOpinionId = extractOpinionId(c.cited_opinion);
        return {
          id: c.id ?? null,
          citingOpinionId,
          citingOpinionUrl: typeof c.citing_opinion === "string" ? c.citing_opinion : null,
          citedOpinionId,
          citedOpinionUrl: typeof c.cited_opinion === "string" ? c.cited_opinion : null,
          // The "other" opinion relative to the queried id + direction —
          // convenience field so the UI doesn't need to know the edge
          // semantics to render a flat citing-opinions list.
          otherOpinionId: direction === "citedBy" ? citingOpinionId : citedOpinionId,
          depth: typeof c.depth === "number" ? c.depth : null,
        };
      });
      return {
        ok: true,
        result: {
          opinionId, direction,
          citations, count: citations.length,
          totalHits: data.count ?? citations.length,
          authenticatedWithToken: !!token,
          source: "courtlistener",
        },
      };
    } catch (e) {
      return courtlistenerFailure(e);
    }
  });

  // ─── Contract lifecycle management (Ironclad / LegalZoom 2026 parity) ───
  // Per-user STATE-backed contract repository: draft, compose from a
  // clause library, review for risk, sign, and track to expiry.

  function getLawState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.lawLens) STATE.lawLens = {};
    if (!(STATE.lawLens.contracts instanceof Map)) STATE.lawLens.contracts = new Map();
    if (!(STATE.lawLens.searchAlerts instanceof Map)) STATE.lawLens.searchAlerts = new Map();
    return STATE.lawLens;
  }
  function saveLaw() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const lwId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const lwNow = () => new Date().toISOString();
  const lwActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  // Public-facing actor label for version/esign payloads — never the raw
  // account uuid (Kingdoms F1 identity class). Prefer display name, else
  // username, else the non-identifying role label "member".
  const lwPublicActor = (ctx) => {
    const name = ctx?.actor?.displayName || ctx?.actor?.username;
    if (typeof name === "string" && name.trim()) return String(name).trim().slice(0, 80);
    return "member";
  };
  const LW_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const lwLooksLikeUserId = (v) => typeof v === "string" && (LW_UUID_RE.test(v) || /^user[_-]/i.test(v));
  /** Scrub raw user ids from a stored label; keep honest display names. */
  const lwPublicLabel = (stored, ctx) => {
    if (stored == null || stored === "" || lwLooksLikeUserId(stored) || stored === lwActor(ctx)) {
      return lwPublicActor(ctx);
    }
    return String(stored);
  };
  const lwClean = (v, max = 280) => String(v == null ? "" : v).trim().slice(0, max);
  const lwList = (s, userId) => { if (!s.contracts.has(userId)) s.contracts.set(userId, []); return s.contracts.get(userId); };
  const lwAlerts = (s, userId) => { if (!s.searchAlerts.has(userId)) s.searchAlerts.set(userId, []); return s.searchAlerts.get(userId); };
  /** Present a contract for API responses — strip raw uuids from version/esign fields. */
  function lwPresentContract(c, ctx) {
    if (!c) return c;
    const versions = (c.versions || []).map((v) => ({
      ...v,
      savedBy: lwPublicLabel(v.savedBy, ctx),
    }));
    const signatures = (c.signatures || []).map((sig) => {
      const next = { ...sig };
      if (Object.prototype.hasOwnProperty.call(sig, "signerUserId")) {
        next.signerUserId = lwPublicLabel(sig.signerUserId, ctx);
      }
      if (sig.certificate && typeof sig.certificate === "object") {
        next.certificate = {
          ...sig.certificate,
          signerUserId: lwPublicLabel(sig.certificate.signerUserId, ctx),
        };
      }
      return next;
    });
    return { ...c, versions, signatures };
  }

  const CONTRACT_TYPES = ["nda", "services", "employment", "license", "lease", "sale", "partnership", "other"];
  const CONTRACT_STATUSES = ["draft", "in_review", "sent", "signed", "active", "expired", "terminated"];

  const CLAUSE_LIBRARY = {
    "data-protection": [
      { title: "Data Processing Agreement", text: "Each party shall process personal data only on documented instructions from the other party and in compliance with applicable data-protection law." },
      { title: "Sub-Processor Notification", text: "The Processor shall notify the Controller of any intended addition or replacement of Sub-Processors, giving the Controller the opportunity to object." },
      { title: "Data Breach Response", text: "The Processor shall notify the Controller without undue delay, and in any event within 72 hours, after becoming aware of a personal-data breach." },
    ],
    "intellectual-property": [
      { title: "IP Assignment", text: "All intellectual property created under this Agreement shall be the sole and exclusive property of the Client upon creation." },
      { title: "License Grant", text: "The Licensor grants the Licensee a non-exclusive, non-transferable license to use the Licensed Materials for the stated purpose." },
      { title: "Non-Compete Restriction", text: "During the term and for twelve (12) months thereafter, the Party shall not engage in any directly competing business within the defined territory." },
    ],
    "liability": [
      { title: "Limitation of Liability", text: "Neither party's aggregate liability shall exceed the total fees paid under this Agreement in the twelve (12) months preceding the claim." },
      { title: "Indemnification", text: "Each party shall indemnify and hold harmless the other against third-party claims arising from its breach of this Agreement." },
      { title: "Force Majeure", text: "Neither party shall be liable for any failure or delay in performance caused by events beyond its reasonable control." },
    ],
    "termination": [
      { title: "Termination for Convenience", text: "Either party may terminate this Agreement upon thirty (30) days' prior written notice to the other party." },
      { title: "Termination for Cause", text: "Either party may terminate immediately if the other materially breaches this Agreement and fails to cure within fifteen (15) days of notice." },
      { title: "Survival", text: "Provisions which by their nature should survive termination — including confidentiality, indemnification, and limitation of liability — shall survive." },
    ],
    "general": [
      { title: "Confidentiality", text: "Each party shall keep confidential all non-public information disclosed by the other party and use it only for the purposes of this Agreement." },
      { title: "Governing Law", text: "This Agreement shall be governed by and construed in accordance with the laws of the stated jurisdiction." },
      { title: "Dispute Resolution", text: "Any dispute shall first be submitted to good-faith negotiation and, failing resolution, to binding arbitration." },
      { title: "Entire Agreement", text: "This Agreement constitutes the entire agreement between the parties and supersedes all prior understandings." },
    ],
  };
  // Clauses a well-formed contract should carry — drives contract-review.
  const RECOMMENDED_CLAUSES = ["Confidentiality", "Limitation of Liability", "Governing Law", "Dispute Resolution", "Termination for Convenience"];

  // "the stated jurisdiction" is a blank until the contract says which one.
  const fillJurisdiction = (text, jurisdiction) =>
    jurisdiction ? String(text).replace(/the stated jurisdiction/gi, jurisdiction) : String(text);

  registerLensAction("law", "clause-library", (ctx, _a, params = {}) => {
    // With a contractId, each clause says whether the contract already carries it.
    const s0 = params.contractId ? getLawState() : null;
    const owned = s0 ? lwList(s0, lwActor(ctx)).find((x) => x.id === params.contractId) : null;
    const have = new Set((owned?.clauses || []).map((cl) => String(cl.title).toLowerCase()));
    const mark = (list) => list.map((c) => ({ ...c, alreadyInContract: have.has(c.title.toLowerCase()) }));
    const cat = lwClean(params.category, 40).toLowerCase();
    if (cat && CLAUSE_LIBRARY[cat]) return { ok: true, result: { category: cat, clauses: mark(CLAUSE_LIBRARY[cat]) } };
    return {
      ok: true,
      result: {
        categories: Object.keys(CLAUSE_LIBRARY).map((c) => ({ category: c, count: CLAUSE_LIBRARY[c].length })),
        library: Object.fromEntries(Object.entries(CLAUSE_LIBRARY).map(([k, v]) => [k, mark(v)])),
      },
    };
  });

  registerLensAction("law", "contract-create", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = lwClean(params.title, 160);
    if (!title) return { ok: false, error: "contract title required" };
    const type = CONTRACT_TYPES.includes(params.type) ? params.type : "other";
    if (moneyOrNull(params.value, 0) === null) return badNumber("value", "must be a finite amount >= 0");
    const contract = {
      id: lwId("ctr"),
      title,
      type,
      counterparty: lwClean(params.counterparty, 160) || "Unspecified",
      value: Math.max(0, Number(params.value) || 0),
      status: "draft",
      effectiveDate: lwClean(params.effectiveDate, 30) || null,
      expiryDate: lwClean(params.expiryDate, 30) || null,
      renewalDate: lwClean(params.renewalDate, 30) || null,
      jurisdiction: lwClean(params.jurisdiction, 80) || null,
      clauses: [],
      signatures: [],
      createdAt: lwNow(),
      updatedAt: lwNow(),
    };
    lwList(s, lwActor(ctx)).push(contract);
    saveLaw();
    return { ok: true, result: { contract } };
  });

  registerLensAction("law", "contract-list", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let cs = [...lwList(s, lwActor(ctx))];
    if (params.status && CONTRACT_STATUSES.includes(params.status)) cs = cs.filter((c) => c.status === params.status);
    cs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const contracts = cs.map((c) => ({
      id: c.id, title: c.title, type: c.type, counterparty: c.counterparty,
      value: c.value, status: c.status, clauseCount: c.clauses.length,
      signatureCount: c.signatures.length, expiryDate: c.expiryDate, updatedAt: c.updatedAt,
    }));
    return { ok: true, result: { contracts, count: contracts.length } };
  });

  registerLensAction("law", "contract-detail", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    return { ok: true, result: { contract: lwPresentContract(c, ctx) } };
  });

  registerLensAction("law", "contract-update", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    if (params.title != null) c.title = lwClean(params.title, 160) || c.title;
    if (params.counterparty != null) c.counterparty = lwClean(params.counterparty, 160);
    if (params.value != null) c.value = Math.max(0, Number(params.value) || 0);
    if (params.effectiveDate != null) c.effectiveDate = lwClean(params.effectiveDate, 30) || null;
    if (params.expiryDate != null) c.expiryDate = lwClean(params.expiryDate, 30) || null;
    if (params.renewalDate != null) c.renewalDate = lwClean(params.renewalDate, 30) || null;
    if (params.jurisdiction != null) {
      c.jurisdiction = lwClean(params.jurisdiction, 80) || null;
      // Clauses still carrying the blank take the jurisdiction now.
      for (const cl of c.clauses) if (/the stated jurisdiction/i.test(cl.text)) cl.text = fillJurisdiction(cl.text, c.jurisdiction);
    }
    if (params.status != null && CONTRACT_STATUSES.includes(params.status)) c.status = params.status;
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { contract: c } };
  });

  registerLensAction("law", "contract-delete", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = lwList(s, lwActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "contract not found" };
    arr.splice(i, 1);
    saveLaw();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("law", "clause-add", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.contractId);
    if (!c) return { ok: false, error: "contract not found" };
    const title = lwClean(params.title, 120);
    if (!title) return { ok: false, error: "clause title required" };
    if (c.clauses.some((cl) => String(cl.title).toLowerCase() === title.toLowerCase())) {
      return { ok: false, error: "already_in_contract", message: `This contract already has a "${title}" clause.` };
    }
    const clause = {
      id: lwId("cl"),
      category: lwClean(params.category, 40).toLowerCase() || "general",
      title,
      text: fillJurisdiction(lwClean(params.text, 4000) || "(no text)", c.jurisdiction),
      addedAt: lwNow(),
    };
    c.clauses.push(clause);
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { clause, clauseCount: c.clauses.length } };
  });

  registerLensAction("law", "clause-remove", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.contractId);
    if (!c) return { ok: false, error: "contract not found" };
    const i = c.clauses.findIndex((x) => x.id === params.clauseId);
    if (i < 0) return { ok: false, error: "clause not found" };
    c.clauses.splice(i, 1);
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { removed: params.clauseId, clauseCount: c.clauses.length } };
  });

  registerLensAction("law", "contract-review", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const titles = c.clauses.map((cl) => cl.title.toLowerCase());
    const missing = RECOMMENDED_CLAUSES.filter((rc) => !titles.some((t) => t.includes(rc.toLowerCase().split(" ")[0])));
    const findings = [];
    for (const m of missing) findings.push({ severity: "warning", message: `Missing recommended clause: ${m}` });
    if (c.clauses.length === 0) findings.push({ severity: "high", message: "Contract has no clauses." });
    if (!c.expiryDate) findings.push({ severity: "info", message: "No expiry date set — contract is open-ended." });
    if (!c.jurisdiction) findings.push({ severity: "info", message: "No governing jurisdiction set." });
    if (c.value === 0) findings.push({ severity: "info", message: "Contract value is zero or unset." });
    if (c.status === "active" && c.signatures.length < 2) {
      findings.push({ severity: "high", message: "Contract is marked active but has fewer than two signatures." });
    }
    const riskScore = Math.min(100, findings.reduce((n, f) => n + (f.severity === "high" ? 30 : f.severity === "warning" ? 12 : 4), 0));
    const grade = riskScore >= 60 ? "high-risk" : riskScore >= 25 ? "needs-attention" : "sound";
    return { ok: true, result: { contractId: c.id, riskScore, grade, findings, clauseCount: c.clauses.length } };
  });

  registerLensAction("law", "contract-sign", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const party = lwClean(params.party, 120);
    if (!party) return { ok: false, error: "party name required" };
    // You sign once, for your own side. The counterparty signs from the link
    // sent by contract-request-signature — never by you typing their name.
    if (c.signatures.some((sig) => sig.side !== "counterparty")) return { ok: false, error: "you have already signed this contract" };
    c.signatures.push({ party, side: "owner", signerUserId: lwPublicActor(ctx), signedAt: lwNow() });
    if (c.signatures.length >= 2 && c.status !== "active") c.status = "signed";
    c.updatedAt = lwNow();
    saveLaw();
    const presented = lwPresentContract(c, ctx);
    return { ok: true, result: { contractId: c.id, signatures: presented.signatures, status: c.status } };
  });

  registerLensAction("law", "contract-dashboard", (ctx, _a, _params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cs = lwList(s, lwActor(ctx));
    const byStatus = {};
    for (const st of CONTRACT_STATUSES) byStatus[st] = 0;
    let totalValue = 0;
    let expiringSoon = 0;
    const soon = Date.now() + 30 * 86400000;
    for (const c of cs) {
      byStatus[c.status] = (byStatus[c.status] || 0) + 1;
      totalValue += c.value;
      if (c.expiryDate) {
        const t = new Date(c.expiryDate).getTime();
        if (!Number.isNaN(t) && t > Date.now() && t < soon) expiringSoon += 1;
      }
    }
    return {
      ok: true,
      result: {
        total: cs.length,
        byStatus,
        totalValue,
        expiringSoon,
        unsigned: cs.filter((c) => c.signatures.length === 0).length,
      },
    };
  });

  // ─── Deeper trend analytics (closes law-capability-map.md's Ironclad gap:
  // cycle-time-to-signature / renewal-rate-over-time / spend-by-counterparty
  // trend lines) ───
  // A SEPARATE macro from contract-dashboard (rather than additive fields on
  // it) — the dashboard is a cheap point-in-time tally called on every
  // refresh; trend computation walks every contract's signatures +
  // obligations and is naturally heavier, so it's a distinct opt-in call the
  // UI fires once per panel-open instead of on every dashboard poll.
  // Every number below is derived from real contract/obligation fields
  // (createdAt, signatures[].signedAt, value, counterparty, obligations
  // kind='renewal' done/dueDate) — nothing here is fabricated or estimated.
  // Each bucket carries its own `hasData` (real data exists) and, where a
  // "trend" implies change over time, `hasTrend` (>=2 distinct periods) so
  // the caller can render an honest "not enough data yet" state instead of
  // a misleading single-point line — the same discipline as
  // `dx-platform.issueTrend`'s 0/1-snapshot honesty.
  function _lwMonthKey(iso) {
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return null;
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  const _lwRound2 = (n) => Math.round(n * 100) / 100;

  registerLensAction("law", "contract-trends", (ctx, _a, _params = {}) => {
  try {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cs = lwList(s, lwActor(ctx));

    // ---- Cycle-time-to-signature: createdAt → first signatures[].signedAt,
    // only for contracts that actually have >=1 signature. ----
    const cycleSamples = [];
    for (const c of cs) {
      if (!Array.isArray(c.signatures) || c.signatures.length === 0) continue;
      const created = new Date(c.createdAt).getTime();
      if (Number.isNaN(created)) continue;
      let firstSigned = null;
      for (const sig of c.signatures) {
        const t = new Date(sig.signedAt).getTime();
        if (!Number.isNaN(t) && (firstSigned === null || t < firstSigned)) firstSigned = t;
      }
      if (firstSigned === null) continue;
      const days = (firstSigned - created) / 86400000;
      if (days >= 0) cycleSamples.push({ contractId: c.id, contractTitle: c.title, days: _lwRound2(days) });
    }
    let cycleTime = { hasData: false, count: 0, avgDays: null, medianDays: null, minDays: null, maxDays: null, samples: [] };
    if (cycleSamples.length > 0) {
      const sorted = [...cycleSamples].sort((a, b) => a.days - b.days);
      const nums = sorted.map((x) => x.days);
      const sum = nums.reduce((a, b) => a + b, 0);
      const mid = Math.floor(nums.length / 2);
      const median = nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
      cycleTime = {
        hasData: true,
        count: nums.length,
        avgDays: _lwRound2(sum / nums.length),
        medianDays: _lwRound2(median),
        minDays: nums[0],
        maxDays: nums[nums.length - 1],
        samples: sorted,
      };
    }

    // ---- Spend-by-counterparty-by-month: group value by counterparty x
    // month-of-createdAt. ----
    const spendByMonth = new Map(); // month -> (counterparty -> value)
    const counterpartyTotals = new Map();
    for (const c of cs) {
      const m = _lwMonthKey(c.createdAt);
      if (!m) continue;
      const cp = c.counterparty || "Unspecified";
      if (!spendByMonth.has(m)) spendByMonth.set(m, new Map());
      const byCp = spendByMonth.get(m);
      byCp.set(cp, (byCp.get(cp) || 0) + c.value);
      counterpartyTotals.set(cp, (counterpartyTotals.get(cp) || 0) + c.value);
    }
    const spendMonths = [...spendByMonth.keys()].sort();
    // Cap series count so the chart stays readable; rank by total spend.
    const MAX_COUNTERPARTY_SERIES = 8;
    const spendCounterparties = [...counterpartyTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_COUNTERPARTY_SERIES)
      .map(([name]) => name);
    let spendTrend = { hasData: false, hasTrend: false, months: [], counterparties: [], series: [] };
    if (spendMonths.length > 0 && spendCounterparties.length > 0) {
      const series = spendMonths.map((m) => {
        const row = { month: m };
        const byCp = spendByMonth.get(m) || new Map();
        for (const cp of spendCounterparties) row[cp] = byCp.get(cp) || 0;
        return row;
      });
      spendTrend = {
        hasData: true,
        hasTrend: spendMonths.length >= 2,
        months: spendMonths,
        counterparties: spendCounterparties,
        series,
      };
    }

    // ---- Renewal-rate-by-month: kind='renewal' obligations, completed vs
    // total bucketed by due month. ----
    const renewalByMonth = new Map(); // month -> { total, completed }
    for (const c of cs) {
      for (const ob of c.obligations || []) {
        if (ob.kind !== "renewal") continue;
        const m = _lwMonthKey(ob.dueDate);
        if (!m) continue;
        if (!renewalByMonth.has(m)) renewalByMonth.set(m, { total: 0, completed: 0 });
        const bucket = renewalByMonth.get(m);
        bucket.total += 1;
        if (ob.done) bucket.completed += 1;
      }
    }
    const renewalMonths = [...renewalByMonth.keys()].sort();
    let renewalTrend = { hasData: false, hasTrend: false, series: [] };
    if (renewalMonths.length > 0) {
      renewalTrend = {
        hasData: true,
        hasTrend: renewalMonths.length >= 2,
        series: renewalMonths.map((m) => {
          const b = renewalByMonth.get(m);
          return {
            month: m,
            total: b.total,
            completed: b.completed,
            renewalRate: _lwRound2((b.completed / b.total) * 100),
          };
        }),
      };
    }

    return { ok: true, result: { cycleTime, spendTrend, renewalTrend } };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Backlog item 1: Visual contract editor with redline / version diff ───
  // Each contract carries a versions[] array — a snapshot of the full
  // clause text at the moment of save. contract-version-save snapshots,
  // contract-version-list lists, contract-diff produces a line-level
  // redline between any two versions (or a version vs. current).
  // `clauseTextBlock`/`lineDiff` are the module-scope exports above —
  // same implementation, just hoisted so they're independently importable.

  registerLensAction("law", "contract-version-save", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    if (!Array.isArray(c.versions)) c.versions = [];
    const snapshot = {
      version: c.versions.length + 1,
      label: lwClean(params.label, 120) || `Version ${c.versions.length + 1}`,
      body: clauseTextBlock(c),
      clauseCount: c.clauses.length,
      savedBy: lwPublicActor(ctx),
      savedAt: lwNow(),
    };
    c.versions.push(snapshot);
    c.updatedAt = lwNow();
    saveLaw();
    return {
      ok: true,
      result: {
        version: { ...snapshot, savedBy: lwPublicActor(ctx) },
        versionCount: c.versions.length,
      },
    };
  });

  registerLensAction("law", "contract-version-list", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const versions = (c.versions || []).map((v) => ({
      version: v.version, label: v.label, clauseCount: v.clauseCount,
      savedBy: lwPublicLabel(v.savedBy, ctx), savedAt: v.savedAt, charCount: v.body.length,
    }));
    return { ok: true, result: { versions, count: versions.length } };
  });


  // Contract export (Legal dossier step 10): PDF or Word, clean or with tracked changes since a saved version.
  registerLensAction("law", "contract-export", async (ctx, _a, params = {}) => {
    try {
      const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
      if (!c) return { ok: false, error: "contract not found" };
      const format = params.format === "docx" ? "docx" : params.format === "pdf" ? "pdf" : null;
      if (!format) return { ok: false, error: "format must be pdf or docx" };
      let ops = null;
      if (params.fromVersion != null && params.fromVersion !== "") {
        const v = (c.versions || []).find((x) => x.version === Number(params.fromVersion));
        if (!v) return { ok: false, error: "fromVersion not found" };
        ops = lineDiff(v.body, clauseTextBlock(c));
      }
      const safe = String(c.title || "contract").replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "contract";
      const buf = format === "pdf" ? await buildContractPdf(c, ops) : buildContractDocx(c, ops, lwPublicActor(ctx));
      return { ok: true, result: { encoding: "base64", body: buf.toString("base64"), mime: format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document", fileName: `${safe}${ops ? "-tracked" : ""}.${format}`, trackedChanges: !!ops } };
    } catch (e) { return handlerFailure(e); }
  });

  registerLensAction("law", "contract-diff", (ctx, _a, params = {}) => {
  try {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const versions = c.versions || [];
    const findV = (n) => versions.find((v) => v.version === Number(n));
    const fromV = params.fromVersion != null ? findV(params.fromVersion) : null;
    if (params.fromVersion != null && !fromV) return { ok: false, error: "fromVersion not found" };
    const oldBody = fromV ? fromV.body : "";
    const newBody = params.toVersion != null
      ? (findV(params.toVersion)?.body ?? null)
      : clauseTextBlock(c);
    if (newBody === null) return { ok: false, error: "toVersion not found" };
    const ops = lineDiff(oldBody, newBody);
    const added = ops.filter((o) => o.op === "add").length;
    const removed = ops.filter((o) => o.op === "remove").length;
    return {
      ok: true,
      result: {
        contractId: c.id,
        from: fromV ? `v${fromV.version}` : "empty",
        to: params.toVersion != null ? `v${params.toVersion}` : "current",
        ops, added, removed, unchanged: ops.length - added - removed,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─── WAVE4: real-time multi-party collaborative redlining ───
  // Reuses the generic scope-parameterized Yjs CRDT layer
  // (server/lib/yjs-realtime.js — the same one `code:liveshare` and
  // `collab:doc` already use, whose own docstring invites reuse "by any
  // future realtime editor") under a new scope, `KNOWN_SCOPES.LAW_CONTRACT`
  // ('law:contract'), keyed by contract id. No parallel realtime transport
  // is built here — `contract-redline-init` only hands the client the seed
  // text + scope name; the client binds `getDoc('law:contract', contractId)`
  // via the existing `useYjsDoc` hook exactly like the Collab lens does.
  //
  // Presence/cursors and threaded redline-suggestion discussion reuse the
  // `collab` domain's already-real primitives (cursorUpdate/presenceState,
  // addComment/listComments/resolveThread) rather than duplicating them —
  // those require a `collab.docCreate`-minted "shadow" doc id, which the
  // frontend creates once and links back here via `contract-redline-link`
  // so re-opening the contract reuses the same comment thread + presence
  // roster instead of losing it. `collabDocId` is metadata on the law
  // contract; it is never treated as authoritative contract content.
  registerLensAction("law", "contract-redline-init", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const body = clauseTextBlock(c);
    // Seed the shared Y.Text with the current contract body the FIRST time
    // anyone opens the redline tab for this contract, so the initial peer
    // doesn't have to type a character before the CRDT doc has real
    // content (see useYjsDoc/CollabDocWorkspace's lazy-seed-on-first-edit
    // pattern — seeding it here instead avoids that race entirely, since
    // this handler runs synchronously to completion with no `await`
    // between the length check and the insert). Idempotent: once the
    // Y.Text has ANY content (from this seed or real edits), later
    // contract-redline-init calls never touch it again — the CRDT draft
    // is the live source of truth for an in-progress redlining session,
    // decoupled from further out-of-band clause edits.
    try {
      const yText = getDoc(KNOWN_SCOPES.LAW_CONTRACT, c.id).getText("content");
      if (yText.length === 0 && body.length > 0) yText.insert(0, body);
    } catch (_e) { /* CRDT seed is best-effort; the client still gets `body` below */ }
    return {
      ok: true,
      result: {
        contractId: c.id,
        scope: KNOWN_SCOPES.LAW_CONTRACT,
        body,
        collabDocId: c.collabDocId || null,
      },
    };
  });

  // Persist the collab "shadow" doc id (minted client-side via
  // `collab.docCreate`) onto the contract so presence + comment threads
  // survive re-opening the redline tab. Idempotent — re-linking to the
  // same id is a no-op write; re-linking to a DIFFERENT id (e.g. the
  // client lost track and created a fresh shadow doc) overwrites, which
  // is the honest behavior — we never fabricate a link that wasn't real.
  registerLensAction("law", "contract-redline-link", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const collabDocId = lwClean(params.collabDocId, 80);
    if (!collabDocId) return { ok: false, error: "collabDocId required" };
    c.collabDocId = collabDocId;
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { collabDocId } };
  });

  // ─── Backlog item 2: AI clause extraction from an uploaded contract ───
  // Parses raw pasted/uploaded contract text into structured clauses,
  // detected dates, monetary amounts and obligation sentences. No LLM —
  // deterministic heading + sentence segmentation so it is reproducible.

  registerLensAction("law", "clause-extract", (_ctx, _a, params = {}) => {
  try {
    const text = String(params.text || "").trim();
    if (!text) return { ok: false, error: "contract text required" };
    if (text.length > 200000) return { ok: false, error: "text exceeds 200k chars" };

    // Split into clauses on numbered/lettered/CAPS headings.
    const lines = text.split(/\r?\n/);
    const clauses = [];
    let current = null;
    const headingRe = /^\s*((?:\d+(?:\.\d+)*\.?)|(?:[A-Z]\.)|(?:ARTICLE\s+[IVX0-9]+)|(?:SECTION\s+\d+))\s*[.:)-]?\s*(.*?)\s*$/;
    const capsHeadingRe = /^\s*([A-Z][A-Z \-&]{4,60})\s*$/;
    // FIX-law-003: contracts whose section headings are plain Title Case
    // ("Confidentiality", "Term and Termination", "Governing Law:") matched
    // no heading rule, so the whole document landed in one 'Preamble'
    // clause. A short line that follows a blank line, carries no sentence
    // punctuation, and is mostly capitalised words is a heading too.
    const titleCaseHeading = (line, prevBlank) => {
      if (!prevBlank || line.length > 80) return null;
      const words = line.replace(/:$/, "").split(/\s+/).filter(Boolean);
      if (words.length === 0 || words.length > 9) return null;
      if (/[.!?;]$/.test(line)) return null;
      const capped = words.filter((w) => /^[A-Z0-9]/.test(w)).length;
      return capped / words.length >= 0.6 ? words.join(" ") : null;
    };
    let prevBlank = true; // the start of the document counts as a break
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { prevBlank = true; continue; }
      let h = line.match(headingRe);
      if (h) {
        // A long numbered line with no sentence stop anywhere is body
        // prose in a numbered list, not a heading: demote it so it folds
        // into the current clause (the pre-fix behaviour) instead of
        // opening an empty clause the drop-empties filter would erase.
        const rest = (h[2] || "").trim();
        if (rest.length > 90 && !/^([^.!?]{1,60}?)[.:]\s+(.+)$/.test(rest) && !/^(.+?[.!?])\s+(.+)$/.test(rest)) h = null;
      }
      const ch = !h && line.length < 70 ? line.match(capsHeadingRe) : null;
      const tc = !h && !ch ? titleCaseHeading(line, prevBlank) : null;
      prevBlank = false;
      if (h || ch || tc) {
        if (current) clauses.push(current);
        let heading = h ? (h[2] || h[1]).trim() : ch ? ch[1].trim() : tc;
        let seedText = "";
        if (h && heading) {
          // Inline body (FIX-law-003 residue): the commonest paste shape
          // puts the heading and its first sentence on ONE line —
          // "1. Term. This agreement lasts one year." The heading rule
          // swallows the whole line as the title, leaving the clause's
          // text empty, and the drop-empties filter below then returns
          // ZERO clauses for the whole document. Split the heading
          // proper (up to the first sentence stop) from the remainder
          // and seed the clause text with the remainder.
          const inline = heading.match(/^([^.!?]{1,60}?)[.:]\s+(.+)$/);
          if (inline) { heading = inline[1].trim(); seedText = inline[2].trim(); }
          else if (heading.length > 90) {
            // FIX-law-003 (re-walk residue): a numbered heading line whose
            // heading + first sentence runs past the old 90-char capture
            // matched no heading rule at all and folded into the previous
            // clause, losing the clause. Split at the first sentence stop
            // wherever it falls; a stop-free long line stays whole as the
            // heading (capped below) rather than being lost.
            const stop = heading.match(/^(.+?[.!?])\s+(.+)$/);
            if (stop) { heading = stop[1].trim(); seedText = stop[2].trim(); }
          }
        }
        current = { title: heading.slice(0, 120) || "Untitled clause", text: seedText };
      } else if (current) {
        current.text += (current.text ? " " : "") + line;
      } else {
        current = { title: "Preamble", text: line };
      }
    }
    if (current) clauses.push(current);
    // Drop empties, cap.
    const extracted = clauses
      .filter((c) => c.text.length > 0)
      .slice(0, 200)
      .map((c) => ({ title: c.title, text: c.text.slice(0, 4000), wordCount: c.text.split(/\s+/).length }));

    // Date detection.
    const dateRe = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/gi;
    const dates = [...new Set((text.match(dateRe) || []).map((d) => d.trim()))].slice(0, 50);

    // Monetary amount detection.
    const moneyRe = /(?:USD?\s*)?\$\s?[\d,]+(?:\.\d{2})?|\b[\d,]+(?:\.\d{2})?\s+(?:dollars|USD|EUR|GBP)\b/gi;
    const amounts = [...new Set((text.match(moneyRe) || []).map((m) => m.trim()))].slice(0, 50);

    // Obligation sentences — contain modal duty verbs.
    const sentences = text.replace(/\n+/g, " ").split(/(?<=[.;])\s+/);
    const dutyRe = /\b(shall|must|will|agrees? to|is required to|undertakes? to|is obligated to)\b/i;
    const obligations = sentences
      .map((s) => s.trim())
      .filter((s) => s.length > 20 && s.length < 400 && dutyRe.test(s))
      .slice(0, 60);

    return {
      ok: true,
      result: {
        clauses: extracted,
        clauseCount: extracted.length,
        detectedDates: dates,
        detectedAmounts: amounts,
        obligations,
        stats: { lines: lines.length, sentences: sentences.length, chars: text.length },
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // clause-extract-apply — push extracted clauses straight onto a contract.
  registerLensAction("law", "clause-extract-apply", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.contractId);
    if (!c) return { ok: false, error: "contract not found" };
    const incoming = Array.isArray(params.clauses) ? params.clauses : [];
    if (incoming.length === 0) return { ok: false, error: "clauses array required" };
    let added = 0;
    for (const cl of incoming.slice(0, 200)) {
      const title = lwClean(cl.title, 120);
      if (!title) continue;
      c.clauses.push({
        id: lwId("cl"),
        category: lwClean(cl.category, 40).toLowerCase() || "extracted",
        title,
        text: lwClean(cl.text, 4000) || "(no text)",
        addedAt: lwNow(),
        source: "extraction",
      });
      added++;
    }
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { added, clauseCount: c.clauses.length } };
  });

  // ─── Backlog item 3: Approval workflow ───
  // A contract carries an approvals[] ledger of named reviewers, each
  // with a state (pending/approved/rejected). The contract status moves
  // to in_review when a workflow starts; signature gating (approvalGateBlocker)
  // blocks contract-request-signature, contract-esign, and the link sign()
  // provider until every approval is cleared — a contract with no approval
  // workflow has no gate.

  registerLensAction("law", "approval-route", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const reviewers = Array.isArray(params.reviewers) ? params.reviewers : [];
    const cleaned = reviewers
      .map((r) => lwClean(typeof r === "string" ? r : r?.name, 120))
      .filter(Boolean);
    if (cleaned.length === 0) return { ok: false, error: "at least one reviewer required" };
    c.approvals = cleaned.map((name, i) => ({
      id: lwId("ap"),
      reviewer: name,
      order: i + 1,
      state: "pending",
      note: "",
      decidedAt: null,
    }));
    c.status = "in_review";
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { contractId: c.id, approvals: c.approvals, status: c.status } };
  });

  registerLensAction("law", "approval-decide", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const ap = (c.approvals || []).find((a) => a.id === params.approvalId);
    if (!ap) return { ok: false, error: "approval step not found" };
    const decision = ["approved", "rejected"].includes(params.decision) ? params.decision : null;
    if (!decision) return { ok: false, error: "decision must be approved or rejected" };
    ap.state = decision;
    ap.note = lwClean(params.note, 280);
    ap.decidedAt = lwNow();
    const all = c.approvals;
    const anyRejected = all.some((a) => a.state === "rejected");
    const allApproved = all.length > 0 && all.every((a) => a.state === "approved");
    if (anyRejected) c.status = "draft";
    else if (allApproved) c.status = "sent";
    c.updatedAt = lwNow();
    saveLaw();
    return {
      ok: true,
      result: {
        contractId: c.id,
        approvals: all,
        status: c.status,
        cleared: allApproved,
        blocked: anyRejected,
      },
    };
  });

  registerLensAction("law", "approval-status", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const all = c.approvals || [];
    return {
      ok: true,
      result: {
        contractId: c.id,
        approvals: all,
        pending: all.filter((a) => a.state === "pending").length,
        approved: all.filter((a) => a.state === "approved").length,
        rejected: all.filter((a) => a.state === "rejected").length,
        cleared: all.length > 0 && all.every((a) => a.state === "approved"),
      },
    };
  });

  // ─── Backlog item 4: Obligation tracking ───
  // Surfaces renewal / expiry / payment dates across all of a user's
  // contracts as a single actionable task list, sorted by urgency.

  registerLensAction("law", "obligation-add", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.contractId);
    if (!c) return { ok: false, error: "contract not found" };
    const label = lwClean(params.label, 160);
    if (!label) return { ok: false, error: "obligation label required" };
    const kind = ["renewal", "expiry", "payment", "delivery", "review", "other"].includes(params.kind)
      ? params.kind : "other";
    const dueDate = lwClean(params.dueDate, 30);
    if (!dueDate || Number.isNaN(new Date(dueDate).getTime())) return { ok: false, error: "valid dueDate required" };
    if (!Array.isArray(c.obligations)) c.obligations = [];
    const obligation = {
      id: lwId("ob"),
      label,
      kind,
      dueDate,
      amount: Math.max(0, Number(params.amount) || 0),
      done: false,
      createdAt: lwNow(),
    };
    c.obligations.push(obligation);
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { obligation } };
  });

  registerLensAction("law", "obligation-complete", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.contractId);
    if (!c) return { ok: false, error: "contract not found" };
    const ob = (c.obligations || []).find((o) => o.id === params.obligationId);
    if (!ob) return { ok: false, error: "obligation not found" };
    if (ob.done && params.reopen !== true) return { ok: true, unchanged: true, result: { obligation: ob } };
    ob.done = params.reopen === true ? false : true;
    ob.completedAt = ob.done ? lwNow() : null;
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { obligation: ob } };
  });

  registerLensAction("law", "obligation-tracker", (ctx, _a, params = {}) => {
  try {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cs = lwList(s, lwActor(ctx));
    const now = Date.now();
    const urgentDays = Math.max(1, Number(params.urgentDays) || 14);
    const tasks = [];
    for (const c of cs) {
      // Explicit obligations.
      for (const ob of c.obligations || []) {
        const due = new Date(ob.dueDate).getTime();
        const daysRemaining = Math.ceil((due - now) / 86400000);
        tasks.push({
          id: ob.id, contractId: c.id, contractTitle: c.title,
          label: ob.label, kind: ob.kind, dueDate: ob.dueDate, amount: ob.amount,
          done: !!ob.done, daysRemaining,
          priority: ob.done ? "completed" : daysRemaining < 0 ? "overdue"
            : daysRemaining <= urgentDays ? "urgent" : "upcoming",
        });
      }
      // Implicit expiry from contract.expiryDate.
      if (c.expiryDate && !Number.isNaN(new Date(c.expiryDate).getTime())) {
        const due = new Date(c.expiryDate).getTime();
        const daysRemaining = Math.ceil((due - now) / 86400000);
        tasks.push({
          id: `exp_${c.id}`, contractId: c.id, contractTitle: c.title,
          label: `Contract expires`, kind: "expiry", dueDate: c.expiryDate, amount: 0,
          done: c.status === "expired" || c.status === "terminated", daysRemaining,
          priority: (c.status === "expired" || c.status === "terminated") ? "completed"
            : daysRemaining < 0 ? "overdue"
            : daysRemaining <= urgentDays ? "urgent" : "upcoming",
          implicit: true,
        });
      }
    }
    tasks.sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return a.daysRemaining - b.daysRemaining;
    });
    return {
      ok: true,
      result: {
        tasks,
        summary: {
          total: tasks.length,
          overdue: tasks.filter((t) => t.priority === "overdue").length,
          urgent: tasks.filter((t) => t.priority === "urgent").length,
          upcoming: tasks.filter((t) => t.priority === "upcoming").length,
          completed: tasks.filter((t) => t.done).length,
        },
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Backlog item 5: Cryptographic e-signature with audit certificate ───
  // Replaces the named-party ledger with a signature carrying a SHA-256
  // hash of (contract body + party + timestamp + intent), producing a
  // verifiable certificate. contract-verify recomputes hashes to detect
  // tampering.

  function contractDigest(c) {
    return createHash("sha256")
      .update(`${c.id}|${c.title}|${clauseTextBlock(c)}`)
      .digest("hex");
  }

  function certifiedSignature(c, { party, intent, side, signerUserId = null, via = "app", ip = "", userAgent = "" }) {
    const signedAt = lwNow();
    const docHash = contractDigest(c);
    const signatureHash = createHash("sha256").update(`${docHash}|${party}|${signedAt}|${intent}`).digest("hex");
    const certificate = {
      certificateId: lwId("cert"),
      party, intent, signedAt,
      documentHash: docHash,
      signatureHash,
      signerUserId,
      side, via,
      ...(ip ? { ip } : {}),
      ...(userAgent ? { userAgent } : {}),
      algorithm: "sha256",
    };
    c.signatures.push({ party, side, signedAt, certificate });
    if (c.signatures.length >= 2 && c.status !== "active") c.status = "signed";
    c.updatedAt = lwNow();
    return certificate;
  }

  // Approval gate (Chambers single-source e-sign): a contract cannot be
  // signed — or have a signature requested — while its approval workflow
  // is open. Returns the blocking reason, or null when signing may
  // proceed. A contract with no approval workflow (no approvals ledger)
  // has no gate.
  function approvalGateBlocker(c) {
    const approvals = c.approvals || [];
    if (approvals.length === 0) return null;
    const rejected = approvals.find((a) => a.state === "rejected");
    if (rejected) return `approval rejected by ${rejected.reviewer}`;
    const pending = approvals.find((a) => a.state === "pending");
    if (pending) return `approval pending: ${pending.reviewer}`;
    return null;
  }

  // Ask the counterparty to sign: a link emailed from your Gmail when
  // connected, otherwise returned for you to share.
  registerLensAction("law", "contract-request-signature", async (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = lwActor(ctx);
    const c = lwList(s, userId).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    if (c.signatures.some((sig) => sig.side === "counterparty")) return { ok: false, error: "the counterparty has already signed" };
    const gate = approvalGateBlocker(c);
    if (gate) return { ok: false, error: `cannot request a signature: ${gate}` };
    const name = lwClean(params.name, 120) || c.counterparty;
    const email = lwClean(params.email, 200);
    c.signatureRequest = { name, email, requestedAt: lwNow() };
    const links = issueSigningLinks("law", userId, c.id, [{ id: "counterparty", name, email }]);
    const [d] = await deliverSigningLinks(ctx?.db, userId, links, { title: c.title, senderName: ctx?.actor?.displayName || "A Concord user" });
    c.signatureRequest.delivery = { method: d.delivered, reason: d.reason || null };
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { contractId: c.id, url: d.url, delivered: d.delivered, reason: d.reason || null } };
  });

  // Cancel an outstanding signature request: revoke the link so it can
  // never be signed, and clear the request from the record. The law path
  // had no equivalent of legal.esign-envelope-void — a requested link
  // lived the full 30-day TTL. Refuses once the counterparty has signed
  // or the contract is signed/active.
  registerLensAction("law", "contract-signature-cancel", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = lwActor(ctx);
    const c = lwList(s, userId).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    if (c.signatures.some((sig) => sig.side === "counterparty")) return { ok: false, error: "the counterparty has already signed" };
    if (c.status === "signed" || c.status === "active") return { ok: false, error: "contract is already signed" };
    if (!c.signatureRequest) return { ok: false, error: "no signature request to cancel" };
    const revoked = revokeSigningLinks("law", userId, c.id);
    delete c.signatureRequest;
    c.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { contractId: c.id, revoked, status: c.status, signatureRequest: null } };
  });

  registerEsignProvider("law", {
    view(entry) {
      const s = getLawState();
      const c = s && lwList(s, entry.ownerId).find((x) => x.id === entry.envelopeId);
      if (!c) return { ok: false, error: "link_not_found" };
      const signed = c.signatures.find((sig) => sig.side === "counterparty");
      return { ok: true, result: {
        document: { title: c.title, text: clauseTextBlock(c), hash: contractDigest(c) },
        signer: { name: entry.name || c.counterparty, email: entry.email, role: "counterparty", status: signed ? "signed" : "pending", signedAt: signed?.signedAt || null },
        envelopeStatus: c.status,
        parties: c.signatures.map((sig) => ({ name: sig.party, role: sig.side || "owner", status: "signed" })),
        disclosure: "Signatures recorded under E-SIGN Act (15 USC § 7001) and UETA § 7.",
      } };
    },
    sign(entry, sig) {
      const s = getLawState();
      const c = s && lwList(s, entry.ownerId).find((x) => x.id === entry.envelopeId);
      if (!c) return { ok: false, error: "link_not_found" };
      if (c.signatures.some((x) => x.side === "counterparty")) return { ok: false, error: "already signed" };
      const gate = approvalGateBlocker(c);
      if (gate) return { ok: false, error: `cannot sign: ${gate}` };
      certifiedSignature(c, { party: sig.typedName, intent: "I agree to be bound by this contract.", side: "counterparty", via: "link", ip: sig.ip, userAgent: sig.userAgent });
      saveLaw();
      return { ok: true, result: { signed: true, envelopeStatus: c.status, completed: c.status === "signed" || c.status === "active" } };
    },
  });

  registerLensAction("law", "contract-esign", (ctx, _a, params = {}) => {
  try {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const party = lwClean(params.party, 120);
    if (!party) return { ok: false, error: "party name required" };
    const intent = lwClean(params.intent, 200) || "I agree to be bound by this contract.";
    const gate = approvalGateBlocker(c);
    if (gate) return { ok: false, error: `cannot sign: ${gate}` };
    if (c.signatures.some((sig) => sig.side !== "counterparty")) return { ok: false, error: "you have already signed this contract" };
    const certificate = certifiedSignature(c, { party, intent, side: "owner", signerUserId: lwPublicActor(ctx) });
    saveLaw();
    const presentedCert = {
      ...certificate,
      signerUserId: lwPublicLabel(certificate.signerUserId, ctx),
    };
    return { ok: true, result: { contractId: c.id, certificate: presentedCert, status: c.status, signatureCount: c.signatures.length } };
  } catch (e) { return handlerFailure(e); }
});

  registerLensAction("law", "contract-verify", (ctx, _a, params = {}) => {
  try {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = lwList(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!c) return { ok: false, error: "contract not found" };
    const currentHash = contractDigest(c);
    const certified = (c.signatures || []).filter((sig) => sig.certificate);
    const checks = certified.map((sig) => {
      const cert = sig.certificate;
      const docIntact = cert.documentHash === currentHash;
      const expectedSig = createHash("sha256")
        .update(`${cert.documentHash}|${cert.party}|${cert.signedAt}|${cert.intent}`)
        .digest("hex");
      const sigIntact = expectedSig === cert.signatureHash;
      return {
        party: cert.party,
        certificateId: cert.certificateId,
        signedAt: cert.signedAt,
        documentUnchangedSinceSigning: docIntact,
        signatureValid: sigIntact,
        valid: docIntact && sigIntact,
      };
    });
    return {
      ok: true,
      result: {
        contractId: c.id,
        currentDocumentHash: currentHash,
        certifiedSignatures: checks.length,
        allValid: checks.length > 0 && checks.every((x) => x.valid),
        tampered: checks.some((x) => !x.documentUnchangedSinceSigning),
        checks,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Backlog item 6: Contract templates / playbooks ───
  // Pre-approved language sets that, applied to a contract, drop in a
  // curated bundle of clauses for a given contract type.

  const CONTRACT_PLAYBOOKS = {
    nda: {
      name: "Mutual NDA",
      description: "Two-way confidentiality with standard term and survival.",
      contractType: "nda",
      clauses: ["data-protection:0", "general:0", "general:1", "general:2", "termination:2"],
    },
    services: {
      name: "Services Agreement",
      description: "Vendor services with IP assignment, liability cap and termination rights.",
      contractType: "services",
      clauses: ["intellectual-property:0", "liability:0", "liability:1", "termination:0", "termination:1", "general:1"],
    },
    employment: {
      name: "Employment Offer",
      description: "Standard employment with IP, non-compete and confidentiality.",
      contractType: "employment",
      clauses: ["intellectual-property:0", "intellectual-property:2", "general:0", "termination:1"],
    },
    license: {
      name: "Software License",
      description: "License grant with liability limits and governing law.",
      contractType: "license",
      clauses: ["intellectual-property:1", "liability:0", "liability:2", "general:1"],
    },
    dpa: {
      name: "Data Processing Addendum",
      description: "GDPR-shaped processor obligations and breach response.",
      contractType: "other",
      clauses: ["data-protection:0", "data-protection:1", "data-protection:2", "liability:1"],
    },
  };

  function resolveClauseRef(ref) {
    const [cat, idx] = String(ref).split(":");
    const list = CLAUSE_LIBRARY[cat];
    if (!list) return null;
    const clause = list[Number(idx)];
    return clause ? { category: cat, title: clause.title, text: clause.text } : null;
  }

  registerLensAction("law", "playbook-list", (_ctx, _a, _params = {}) => {
    return {
      ok: true,
      result: {
        playbooks: Object.entries(CONTRACT_PLAYBOOKS).map(([id, p]) => ({
          id, name: p.name, description: p.description,
          contractType: p.contractType, clauseCount: p.clauses.length,
        })),
      },
    };
  });

  registerLensAction("law", "playbook-detail", (_ctx, _a, params = {}) => {
    const p = CONTRACT_PLAYBOOKS[String(params.id || "").toLowerCase()];
    if (!p) return { ok: false, error: "playbook not found" };
    const clauses = p.clauses.map(resolveClauseRef).filter(Boolean);
    return {
      ok: true,
      result: {
        id: String(params.id).toLowerCase(),
        name: p.name, description: p.description,
        contractType: p.contractType, clauses,
      },
    };
  });

  registerLensAction("law", "playbook-apply", (ctx, _a, params = {}) => {
  try {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = CONTRACT_PLAYBOOKS[String(params.playbookId || "").toLowerCase()];
    if (!p) return { ok: false, error: "playbook not found" };
    const clauses = p.clauses.map(resolveClauseRef).filter(Boolean);

    let contract;
    if (params.contractId) {
      contract = lwList(s, lwActor(ctx)).find((x) => x.id === params.contractId);
      if (!contract) return { ok: false, error: "contract not found" };
    } else {
      const title = lwClean(params.title, 160) || p.name;
      contract = {
        id: lwId("ctr"),
        title,
        type: p.contractType,
        counterparty: lwClean(params.counterparty, 160) || "Unspecified",
        value: Math.max(0, Number(params.value) || 0),
        status: "draft",
        effectiveDate: null,
        expiryDate: null,
        clauses: [],
        signatures: [],
        createdAt: lwNow(),
        updatedAt: lwNow(),
        fromPlaybook: String(params.playbookId).toLowerCase(),
      };
      lwList(s, lwActor(ctx)).push(contract);
    }
    let added = 0;
    for (const cl of clauses) {
      contract.clauses.push({
        id: lwId("cl"),
        category: cl.category,
        title: cl.title,
        text: cl.text,
        addedAt: lwNow(),
        source: "playbook",
      });
      added++;
    }
    contract.updatedAt = lwNow();
    saveLaw();
    return { ok: true, result: { contract, clausesAdded: added } };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Backlog item 7: Full-text contract repository search ───
  // Searches across every contract a user owns — title, counterparty,
  // and the full text of every clause — with a snippet per match.

  registerLensAction("law", "repository-search", (ctx, _a, params = {}) => {
  try {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const query = lwClean(params.query, 200).toLowerCase();
    if (!query || query.length < 2) return { ok: false, error: "query of at least 2 chars required" };
    const cs = lwList(s, lwActor(ctx));
    const keywords = query.split(/\s+/).filter(Boolean);
    const results = [];
    for (const c of cs) {
      const hits = [];
      const titleLc = (c.title || "").toLowerCase();
      const cpLc = (c.counterparty || "").toLowerCase();
      if (keywords.some((k) => titleLc.includes(k))) hits.push({ field: "title", snippet: c.title });
      if (keywords.some((k) => cpLc.includes(k))) hits.push({ field: "counterparty", snippet: c.counterparty });
      for (const cl of c.clauses || []) {
        const clauseText = (cl.text || "").toLowerCase();
        const clauseTitle = (cl.title || "").toLowerCase();
        if (keywords.some((k) => clauseText.includes(k) || clauseTitle.includes(k))) {
          hits.push({
            field: "clause",
            clauseTitle: cl.title,
            snippet: extractSnippet(clauseText, keywords, 160),
          });
        }
      }
      if (hits.length > 0) {
        results.push({
          contractId: c.id,
          contractTitle: c.title,
          status: c.status,
          type: c.type,
          matchCount: hits.length,
          hits: hits.slice(0, 10),
        });
      }
    }
    results.sort((a, b) => b.matchCount - a.matchCount);
    return {
      ok: true,
      result: {
        query,
        keywords,
        contractsSearched: cs.length,
        matchingContracts: results.length,
        results,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // feed — ingest recent federal/state court opinions (CourtListener) as DTUs.
  registerLensAction("law", "feed", async (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 10)));
    const token = process.env.COURTLISTENER_API_TOKEN;
    try {
      const data = await courtlistenerGet(`/search/?type=o&order_by=${encodeURIComponent("dateFiled desc")}&page_size=${limit}`);
      const results = data.results || [];
      let ingested = 0, skipped = 0;
      const dtuIds = [];
      for (const o of results) {
        if (s.feedSeen.has(String(o.id))) { skipped++; continue; }
        const title = `Opinion: ${o.caseName || "Untitled case"}`;
        const url = o.absolute_url ? `https://www.courtlistener.com${o.absolute_url}` : null;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nCourt: ${o.court || "?"}\nFiled: ${o.dateFiled || "?"}\nCitation: ${o.citation || "—"}\n${o.snippet || ""}${url ? `\n\n${url}` : ""}`,
          tags: ["law", "feed", "court-opinion"],
          source: "courtlistener-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { opinionId: o.id, caseName: o.caseName, court: o.court, dateFiled: o.dateFiled, url },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(String(o.id)); }
      }
      saveLaw();
      return { ok: true, result: { ingested, skipped, source: "courtlistener", dtuIds } };
    } catch (e) {
      return courtlistenerFailure(e);
    }
  });

  // ─── Backlog item: Saved search alerts (search / docket alerts) ───
  // Closes docs/WAVE4_INVENTORY.md row 219 / law-capability-map.md's
  // "GENUINELY MISSING — no persistence/notification substrate for saved
  // searches" gap. Triaged ENGINEERING (per CLAUDE.md's gap-closure
  // triage classes): the real external data source already exists
  // (CourtListener, wired above as courtlistener-search / recap-docket-
  // search) — what was missing is Concord-side persistence + a "what's
  // new since I last looked" diff. No new external dependency needed.
  //
  // READ BEFORE EXTENDING — what this family honestly does and does not do:
  //
  //   1. NO background delivery. This domain's contracts/alerts substrate
  //      is a per-user IN-MEMORY STATE.lawLens map (same shape as the
  //      `contracts` map above) — not a DB table on the heartbeat-registry
  //      dispatch this project's CLAUDE.md documents for per-world/global
  //      cron work. A heartbeat COULD technically iterate every user's
  //      alerts on a timer, but there is no notification channel (no
  //      push/email/toast wired for this lens) to actually tell a user
  //      "new results landed" once such a sweep ran — it would just
  //      silently consume the "new" flag before anyone saw it, which is
  //      WORSE than no automation: the user's next manual "Check now"
  //      would then dishonestly report nothing new. So this is
  //      deliberately left MANUAL-CHECK-ONLY: `search-alert-check` runs
  //      only when explicitly called (the frontend's "Check now" button
  //      today; a future scheduled job could call the exact same macro
  //      once a real delivery channel exists, without changing this
  //      contract one bit).
  //   2. `search-alert-check` calls the REAL underlying handler in-process
  //      — literally the same function `law.courtlistener-search` /
  //      `law.recap-docket-search` run (courtlistenerSearchHandler /
  //      recapDocketSearchHandler, captured above). A network/API failure
  //      surfaces as `{ ok:false, error }` and is NEVER papered over as a
  //      fabricated "0 new results" — on failure, `lastSeenResultIds` /
  //      `lastCheckedAt` are left untouched so a transient CourtListener
  //      outage can't silently eat real novelty from the next successful
  //      check's diff.
  //   3. Only two alert types exist: `case_law` (re-runs
  //      courtlistener-search) and `docket` (re-runs recap-docket-search).
  //      A third "citation" type was considered (the WAVE4_INVENTORY row's
  //      own phrasing says "search/docket/citation alerts") but there is
  //      no DISTINCT real "citation search" macro in this file to re-run —
  //      CourtListener citation lookups ARE case-law opinion search (the
  //      same `/search/?type=o` endpoint, just with a citation string as
  //      the query text). Rather than fabricate a third type that secretly
  //      aliases the first, this family exposes only the two genuinely
  //      distinct underlying searches. Watching a citation is achievable
  //      today as a `case_law` alert whose `query` IS the citation string.
  const SEARCH_ALERT_TYPES = ["case_law", "docket"];

  // Pull the stable per-item id a search handler's result carries, keyed by
  // alert type — courtlistener-search results key on `id` (opinion id),
  // recap-docket-search results key on `docketId`.
  function alertResultId(alertType, item) {
    if (alertType === "docket") return item?.docketId != null ? String(item.docketId) : null;
    return item?.id != null ? String(item.id) : null;
  }

  registerLensAction("law", "search-alert-add", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const query = lwClean(params.query, 300);
    if (!query) return { ok: false, error: "query required" };
    // Unknown alertType silently falls back to "case_law" — same convention
    // this file already uses for contract `type` (unknown → "other").
    const alertType = SEARCH_ALERT_TYPES.includes(params.alertType) ? params.alertType : "case_law";
    const alert = {
      id: lwId("alt"),
      query,
      alertType,
      label: lwClean(params.label, 160) || query,
      // Optional passthrough filters — only fields the two real handlers
      // (courtlistenerSearchHandler / recapDocketSearchHandler) read.
      court: lwClean(params.court, 40) || null,
      dateAfter: lwClean(params.dateAfter, 30) || null,
      dateBefore: lwClean(params.dateBefore, 30) || null,
      docketNumber: alertType === "docket" ? (lwClean(params.docketNumber, 60) || null) : null,
      // Informational only (see the honesty note above the alert family) —
      // nothing reads this field to schedule anything. Stored purely so the
      // UI can echo the user's stated cadence preference back to them.
      checkInterval: lwClean(params.checkInterval || params.frequency, 40) || "manual",
      lastSeenResultIds: [],
      lastCheckedAt: null,
      lastCheckTotalResults: null,
      checkCount: 0,
      createdAt: lwNow(),
      updatedAt: lwNow(),
    };
    lwAlerts(s, lwActor(ctx)).push(alert);
    saveLaw();
    return { ok: true, result: { alert } };
  });

  registerLensAction("law", "search-alert-list", (ctx, _a, _params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const alerts = [...lwAlerts(s, lwActor(ctx))].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const now = Date.now();
    const shaped = alerts.map((a) => ({
      id: a.id, query: a.query, alertType: a.alertType, label: a.label,
      court: a.court, dateAfter: a.dateAfter, dateBefore: a.dateBefore, docketNumber: a.docketNumber,
      checkInterval: a.checkInterval,
      lastCheckedAt: a.lastCheckedAt,
      neverChecked: !a.lastCheckedAt,
      hoursSinceLastCheck: a.lastCheckedAt ? Math.round((now - new Date(a.lastCheckedAt).getTime()) / 3600000) : null,
      lastCheckTotalResults: a.lastCheckTotalResults,
      seenResultCount: (a.lastSeenResultIds || []).length,
      checkCount: a.checkCount || 0,
      createdAt: a.createdAt,
    }));
    return { ok: true, result: { alerts: shaped, count: shaped.length } };
  });

  registerLensAction("law", "search-alert-remove", (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = lwAlerts(s, lwActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "alert not found" };
    arr.splice(i, 1);
    saveLaw();
    return { ok: true, result: { removed: params.id } };
  });

  // search-alert-check — THE core piece. Re-runs the alert's saved query
  // against the REAL underlying CourtListener handler (in-process, same
  // function the standalone macro runs — see the family header comment for
  // why this is a direct call, not a fabricated re-implementation), diffs
  // the fresh result-id set against `lastSeenResultIds` from the previous
  // successful check, and reports what's genuinely new. Manual/on-demand
  // only — see point 1 in the family header comment.
  registerLensAction("law", "search-alert-check", async (ctx, _a, params = {}) => {
    const s = getLawState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const alert = lwAlerts(s, lwActor(ctx)).find((x) => x.id === params.id);
    if (!alert) return { ok: false, error: "alert not found" };

    const searchParams = { query: alert.query, limit: 20 };
    if (alert.court) searchParams.court = alert.court;
    if (alert.dateAfter) searchParams.dateAfter = alert.dateAfter;
    if (alert.dateBefore) searchParams.dateBefore = alert.dateBefore;
    if (alert.alertType === "docket" && alert.docketNumber) searchParams.docketNumber = alert.docketNumber;

    const virtualArtifact = { id: null, data: {}, meta: {} };
    let searchResult;
    try {
      searchResult = alert.alertType === "docket"
        ? await recapDocketSearchHandler(ctx, virtualArtifact, searchParams)
        : await courtlistenerSearchHandler(ctx, virtualArtifact, searchParams);
    } catch (e) {
      // The two real handlers already catch their own fetch errors and
      // return {ok:false,...} rather than throwing — this catch is defense
      // in depth only. Either path is an honest failure, never a
      // fabricated "0 new results".
      return { ok: false, error: `search failed: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (!searchResult || searchResult.ok !== true) {
      // The real search genuinely failed (network down, CourtListener rate
      // limit, etc). Do NOT touch lastSeenResultIds/lastCheckedAt — a
      // failed check must never read as "checked, nothing new" to the
      // caller, and the next successful check must still diff against the
      // last KNOWN-GOOD baseline, not an emptied one.
      return { ok: false, error: searchResult?.error || "underlying search failed" };
    }

    const wasFirstCheck = (alert.checkCount || 0) === 0;
    const items = Array.isArray(searchResult.result?.results) ? searchResult.result.results : [];
    const previouslySeen = new Set(alert.lastSeenResultIds || []);
    const newResults = [];
    const currentIds = [];
    for (const item of items) {
      const rid = alertResultId(alert.alertType, item);
      if (rid == null) continue;
      currentIds.push(rid);
      if (!previouslySeen.has(rid)) newResults.push(item);
    }

    const checkedAt = lwNow();
    alert.lastSeenResultIds = currentIds;
    alert.lastCheckedAt = checkedAt;
    alert.lastCheckTotalResults = searchResult.result?.totalHits ?? items.length;
    alert.checkCount = (alert.checkCount || 0) + 1;
    alert.updatedAt = checkedAt;
    saveLaw();

    return {
      ok: true,
      result: {
        alertId: alert.id,
        alertType: alert.alertType,
        query: alert.query,
        newResults,
        newCount: newResults.length,
        totalResults: items.length,
        totalHits: searchResult.result?.totalHits ?? null,
        checkedAt,
        // First-ever check has no prior baseline, so every fetched result
        // is reported as "new" by construction — surfaced explicitly so
        // the UI doesn't read a big first-check count as suspicious.
        firstCheck: wasFirstCheck,
      },
    };
  });
}

/**
 * Extract a text snippet around the first keyword match.
 */
function extractSnippet(text, keywords, maxLen) {
  const words = text.split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    for (const kw of keywords) {
      if (words[i].includes(kw)) {
        const start = Math.max(0, i - 5);
        const end = Math.min(words.length, i + 15);
        let snippet = words.slice(start, end).join(" ");
        if (start > 0) snippet = "..." + snippet;
        if (end < words.length) snippet = snippet + "...";
        if (snippet.length > maxLen) snippet = snippet.substring(0, maxLen) + "...";
        return snippet;
      }
    }
  }
  return text.substring(0, maxLen) + (text.length > maxLen ? "..." : "");
}
