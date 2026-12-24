// server/domains/bounties.js
//
// Gitcoin / HackerOne 2026-parity bounty platform backend.
//
// The legacy `bounty` domain (autofix staking) lives in server.js and is
// untouched. This `bounties` domain adds the defining bounty-platform loop
// that autofix staking never covered: anyone posts a bounty, claimants
// submit work, reviewers accept, payout (with milestones), plus categories,
// search/filter, a leaderboard, and dispute / arbitration.
//
// Per-user STATE model (consistent with answers / music / message lens
// domains) — bounties, submissions, disputes and earnings are scoped to
// the acting user but a global index makes the open board cross-user.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { badNumber, readingOrNull } from "../lib/finite-input.js";
import { lookupUserIdentity } from "../lib/user-identity.js";
import { isAdmin, requireActor } from "../lib/lens-authz.js";

export default function registerBountiesActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  function getState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.bountiesLens) STATE.bountiesLens = {};
    const s = STATE.bountiesLens;
    if (!(s.bounties instanceof Map)) s.bounties = new Map();       // bountyId -> bounty
    if (!(s.byOwner instanceof Map)) s.byOwner = new Map();         // userId -> Set(bountyId)
    if (!(s.earnings instanceof Map)) s.earnings = new Map();       // userId -> number (CC earned)
    if (!(s.resolved instanceof Map)) s.resolved = new Map();       // userId -> count of bounties resolved
    return s;
  }
  // FIX-bounty-board-002: the shared export carried 0 of the caller's
  // posted bounties. This store is index-organised — records live in a
  // Map keyed by bounty id, reached through byOwner (userId -> id Set) —
  // and the export's generic state leg only understands per-user buckets
  // of records, so it read straight past the bounties (stateRecords 0
  // while the board showed the caller's 4 posted bounties). The export
  // module's own adoption point is a provider: caller-scoped rows for
  // the bounties this caller posted, owner re-checked against the index
  // so a drifted index can never leak another poster's row.
  function bountyExportRows(ctx) {
    const s = getState(); if (!s) return [];
    const userId = ctx?.actor?.userId || ctx?.userId || null;
    if (!userId) return [];
    const ids = s.byOwner.get(userId);
    if (!ids) return [];
    const rows = [];
    for (const bountyId of ids) {
      const b = s.bounties.get(bountyId);
      if (!b || b.ownerId !== userId) continue;
      rows.push({
        id: b.id,
        title: b.title || "Bounty",
        type: "bounty",
        createdAt: b.createdAt ?? null,
        updatedAt: b.updatedAt ?? null,
        data: { ...b },
      });
    }
    return rows;
  }
  registerLensExportProvider("bounties", bountyExportRows);

  function save() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const id = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const now = () => new Date().toISOString();
  const actor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const clean = (v, max = 280) => String(v == null ? "" : v).trim().slice(0, max);
  const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

  // Fail-CLOSED numeric guard for money fields. A caller that PASSES a numeric
  // field at all must pass a finite, non-negative value within a sane bound; an
  // absent field is fine (the macro uses its default). Returns the offending key
  // or null. This stops a poisoned reward (NaN/Infinity/-1/1e308) from minting a
  // fabricated pool — `num()` clamps NaN/Infinity/negative but lets a finite but
  // absurd 1e308 through, which would inflate poolCc + leaderboard earnings.
  const REWARD_MAX = 1e6;
  function badNumericField(input, keys) {
    for (const k of keys) {
      if (input == null || input[k] === undefined || input[k] === null) continue;
      const n = Number(input[k]);
      if (!Number.isFinite(n) || n < 0 || n > REWARD_MAX) return k;
    }
    return null;
  }

  const CATEGORIES = ["security", "feature", "bug", "design", "docs", "research", "infra", "other"];
  const DIFFICULTIES = ["beginner", "intermediate", "advanced", "expert"];

  function parseTags(raw) {
    let arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (typeof raw === "string") arr = raw.split(/[,]+/);
    return [...new Set(arr.map((t) => clean(t, 30).toLowerCase().replace(/[^a-z0-9.+#-]/g, "")).filter(Boolean))].slice(0, 6);
  }

  function ownerSet(s, userId) {
    if (!s.byOwner.has(userId)) s.byOwner.set(userId, new Set());
    return s.byOwner.get(userId);
  }
  function earn(s, userId, delta) {
    s.earnings.set(userId, Math.max(0, (s.earnings.get(userId) || 0) + delta));
  }
  function bumpResolved(s, userId) {
    s.resolved.set(userId, (s.resolved.get(userId) || 0) + 1);
  }

  // Recompute a bounty's denormalized rollups (pool, status hints).
  // POOL DEFINITION (founder-ruled 2026-11-05, superseding the §8 Q2
  // semantics): the pool counts the UNPAID REMAINDER ONLY — a milestone
  // bounty pools the sum of its UNPAID milestone rewards; a plain bounty
  // pools its reward while live and 0 once paid/resolved/cancelled. A
  // disputed bounty's unpaid remainder stays in the pool: the held CC is
  // the unpaid CC. (review's whole-accept reads poolFor BEFORE its status
  // flip, so a whole-accept still pays the full pool — pinned by test.)
  function poolFor(b) {
    if (b.status === "cancelled") return 0;
    if (Array.isArray(b.milestones) && b.milestones.length) {
      return b.milestones.reduce((sum, m) => sum + (m.status === "paid" ? 0 : num(m.rewardCc, 0)), 0);
    }
    return b.status === "paid" || b.status === "resolved" ? 0 : num(b.rewardCc, 0);
  }
  function paidFor(b) {
    if (Array.isArray(b.milestones) && b.milestones.length) {
      return b.milestones.reduce((sum, m) => sum + (m.status === "paid" ? num(m.rewardCc, 0) : 0), 0);
    }
    return b.status === "paid" || b.status === "resolved" ? num(b.rewardCc, 0) : 0;
  }
  function ownerNameFor(ctx, ownerId) {
    // Close-out A7 (identity-display): resolve the poster's name at the
    // read through the platform resolver; null when unresolved — the
    // raw ownerId is never the display.
    try {
      const db = ctx?.db || globalThis._concordSTATE?.db || null;
      return lookupUserIdentity(db, ownerId).displayName;
    } catch { return null; }
  }
  function publicView(b, ctx) {
    return {
      id: b.id,
      title: b.title,
      description: b.description,
      ownerId: b.ownerId,
      ownerName: ownerNameFor(ctx, b.ownerId),
      category: b.category,
      tags: b.tags,
      difficulty: b.difficulty,
      rewardCc: b.rewardCc,
      poolCc: poolFor(b),
      paidCc: paidFor(b),
      status: b.status,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      deadline: b.deadline,
      milestones: (b.milestones || []).map((m) => ({ ...m })),
      submissions: (b.submissions || []).map((sub) => ({ ...sub, claimantName: ownerNameFor(ctx, sub.claimantId) })),
      submissionCount: (b.submissions || []).length,
      acceptedSubmissionId: b.acceptedSubmissionId || null,
      dispute: b.dispute
        ? {
            ...b.dispute,
            openedByName: ownerNameFor(ctx, b.dispute.openedBy),
            arbiterName: b.dispute.arbiterId ? ownerNameFor(ctx, b.dispute.arbiterId) : null,
          }
        : null,
    };
  }

  // ── Create a custom bounty ─────────────────────────────────────────
  registerLensAction("bounties", "create", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      // Fail-CLOSED on poisoned money inputs before any state write.
      const badTop = badNumericField(params, ["rewardCc"]);
      // FIX-bounties-003: the refusal named the internal field
      // ('invalid numeric field: rewardCc'). It now states the bound
      // that governs in this domain (REWARD_MAX) in words.
      // `field` is the machine key the form attaches the message to (the message itself stays in words).
      if (badTop) return { ok: false, error: "Reward must be a whole number between 1 and 1,000,000 CC", field: "rewardCc" };
      const title = clean(params.title, 160);
      if (title.length < 6) return { ok: false, error: "title must be at least 6 characters" };
      const description = clean(params.description, 6000);
      if (description.length < 12) return { ok: false, error: "description must be at least 12 characters" };
      const category = CATEGORIES.includes(params.category) ? params.category : "other";
      const difficulty = DIFFICULTIES.includes(params.difficulty) ? params.difficulty : "intermediate";
      const tags = parseTags(params.tags);
      // FIX-bounties-004: the deadline was free text stored verbatim, so a
      // past date (2020-01-01) was accepted silently. It is a date now:
      // strict ISO YYYY-MM-DD (round-trip checked) and not in the past.
      let deadline = null;
      if (params.deadline !== undefined && params.deadline !== null && String(params.deadline).trim() !== "") {
        const d = String(params.deadline).trim();
        const parsed = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`) : null;
        if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== d) {
          return { ok: false, error: "deadline must be a date (YYYY-MM-DD)" };
        }
        if (d < new Date().toISOString().slice(0, 10)) {
          return { ok: false, error: "deadline must be today or later" };
        }
        deadline = d;
      }
      const rawMilestones = Array.isArray(params.milestones) ? params.milestones : [];
      const badMilestone = rawMilestones.findIndex((m) => badNumericField(m, ["rewardCc"]));
      if (badMilestone !== -1) return { ok: false, error: `Milestone ${badMilestone + 1}'s reward must be a whole number between 1 and 1,000,000 CC` };
      const wholeReward = (v) => {
        if (v === undefined || v === null || v === "") return null;
        const n = readingOrNull(v, { min: 1, max: 1e12, fallback: null });
        if (n === null || n !== Math.floor(n)) return null;
        return n;
      };
      const milestones = [];
      for (const m of rawMilestones.slice(0, 12)) {
        const reward = wholeReward(m && m.rewardCc);
        if (reward === null) return { ok: false, error: `milestone ${milestones.length + 1} reward must be at least 1 CC` };
        milestones.push({
          id: id("ms"),
          index: milestones.length,
          title: clean(m && m.title, 120) || `Milestone ${milestones.length + 1}`,
          rewardCc: reward,
          status: "open",
        });
      }
      const rewardCc = milestones.length
        ? milestones.reduce((sum, m) => sum + m.rewardCc, 0)
        : wholeReward(params.rewardCc);
      if (rewardCc === null) return { ok: false, error: "rewardCc must be at least 1 (or supply milestones)" };
      const bounty = {
        id: id("bty"),
        title,
        description,
        ownerId: userId,
        category,
        tags,
        difficulty,
        rewardCc,
        milestones,
        status: "open", // open -> claimed -> in_review -> paid | disputed
        submissions: [],
        acceptedSubmissionId: null,
        dispute: null,
        deadline,
        createdAt: now(),
        updatedAt: now(),
      };
      s.bounties.set(bounty.id, bounty);
      ownerSet(s, userId).add(bounty.id);
      save();
      return { ok: true, result: { bounty: publicView(bounty, ctx) } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Browse / search / filter the open board ────────────────────────
  registerLensAction("bounties", "list", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      // Board-wide totals (F7, ported from the lens build): computed over
      // EVERY bounty, never the filtered page, so the header figures keep
      // one meaning under any filter. Cancelled bounties leave the board
      // entire; a disputed bounty is unpaid, so its pool stays counted.
      const allRows = [...s.bounties.values()];
      const totals = {
        openPoolCc: allRows
          .filter((x) => x.status !== "paid" && x.status !== "cancelled")
          .reduce((sum, x) => sum + poolFor(x), 0),
        paidOutCc: allRows.reduce((sum, x) => sum + paidFor(x), 0),
        bountyCount: allRows.filter((x) => x.status !== "cancelled").length,
      };
      const q = clean(params.query, 80).toLowerCase();
      const category = CATEGORIES.includes(params.category) ? params.category : null;
      const difficulty = DIFFICULTIES.includes(params.difficulty) ? params.difficulty : null;
      const status = clean(params.status, 24) || null;
      const tag = clean(params.tag, 30).toLowerCase() || null;
      const sortBy = clean(params.sortBy, 16) || "recent"; // recent | reward | submissions
      let rows = [...s.bounties.values()];
      if (category) rows = rows.filter((b) => b.category === category);
      if (difficulty) rows = rows.filter((b) => b.difficulty === difficulty);
      if (status) rows = rows.filter((b) => b.status === status);
      if (tag) rows = rows.filter((b) => (b.tags || []).includes(tag));
      if (q) {
        rows = rows.filter((b) =>
          b.title.toLowerCase().includes(q) ||
          b.description.toLowerCase().includes(q) ||
          (b.tags || []).some((t) => t.includes(q)));
      }
      if (sortBy === "reward") rows.sort((a, b) => poolFor(b) - poolFor(a));
      else if (sortBy === "submissions") rows.sort((a, b) => (b.submissions || []).length - (a.submissions || []).length);
      else rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const limit = Math.min(100, Math.max(1, num(params.limit, 50)));
      return {
        ok: true,
        result: {
          bounties: rows.slice(0, limit).map((b) => publicView(b, ctx)),
          total: rows.length,
          totals,
          categories: CATEGORIES,
          difficulties: DIFFICULTIES,
        },
      };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Read a single bounty ───────────────────────────────────────────
  registerLensAction("bounties", "get", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      return { ok: true, result: { bounty: publicView(b, ctx) } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Submission flow — a claimant submits work ──────────────────────
  registerLensAction("bounties", "submit", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (b.status === "paid") return { ok: false, error: "bounty already paid out" };
      if (b.status === "cancelled") return { ok: false, error: "bounty is cancelled" };
      if (b.ownerId === userId) return { ok: false, error: "owner cannot submit to own bounty" };
      const summary = clean(params.summary, 240);
      if (summary.length < 8) return { ok: false, error: "summary must be at least 8 characters" };
      const milestoneId = params.milestoneId ? clean(params.milestoneId, 64) : null;
      if (milestoneId && !(b.milestones || []).some((m) => m.id === milestoneId)) {
        return { ok: false, error: "milestone not found on this bounty" };
      }
      const submission = {
        id: id("sub"),
        bountyId: b.id,
        claimantId: userId,
        summary,
        link: clean(params.link, 400),
        notes: clean(params.notes, 2000),
        milestoneId,
        status: "pending", // pending -> accepted | rejected
        reviewNote: null,
        createdAt: now(),
      };
      b.submissions = b.submissions || [];
      b.submissions.push(submission);
      if (b.status === "open") b.status = "claimed";
      b.updatedAt = now();
      save();
      return { ok: true, result: { submission, bounty: publicView(b, ctx) } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Review / acceptance workflow before payout ─────────────────────
  registerLensAction("bounties", "review", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (b.ownerId !== userId) return { ok: false, error: "only the bounty owner can review submissions" };
      const sub = (b.submissions || []).find((x) => x.id === clean(params.submissionId, 64));
      if (!sub) return { ok: false, error: "submission not found" };
      if (sub.status !== "pending") return { ok: false, error: `submission already ${sub.status}` };
      const decision = params.decision === "accept" ? "accept" : params.decision === "reject" ? "reject" : null;
      if (!decision) return { ok: false, error: "decision must be 'accept' or 'reject'" };
      sub.reviewNote = clean(params.reviewNote, 1000) || null;

      if (decision === "reject") {
        sub.status = "rejected";
        // A bounty whose last live submission is rejected is open again —
        // "claimed" describes a bounty with work in hand, and none remains.
        if (b.status === "claimed" && !(b.submissions || []).some((x) => x.status === "pending" || x.status === "accepted")) {
          b.status = "open";
        }
        b.updatedAt = now();
        save();
        return { ok: true, result: { submission: sub, bounty: publicView(b, ctx) } };
      }

      // Accept → payout (milestone-scoped or whole bounty).
      sub.status = "accepted";
      let paid = 0;
      if (sub.milestoneId) {
        const ms = (b.milestones || []).find((m) => m.id === sub.milestoneId);
        if (ms && ms.status !== "paid") {
          ms.status = "paid";
          ms.paidTo = sub.claimantId;
          ms.paidAt = now();
          paid = num(ms.rewardCc, 0);
        }
        const allPaid = (b.milestones || []).every((m) => m.status === "paid");
        b.status = allPaid ? "paid" : "in_review";
      } else {
        paid = poolFor(b);
        (b.milestones || []).forEach((m) => {
          if (m.status !== "paid") { m.status = "paid"; m.paidTo = sub.claimantId; m.paidAt = now(); }
        });
        b.status = "paid";
        b.acceptedSubmissionId = sub.id;
      }
      if (paid > 0) {
        earn(s, sub.claimantId, paid);
        bumpResolved(s, userId);
      }
      b.updatedAt = now();
      save();
      return { ok: true, result: { submission: sub, bounty: publicView(b, ctx), paidCc: paid, currency: "CC" } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Milestone-based bounties — release a milestone partial payout ──
  registerLensAction("bounties", "release-milestone", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (b.ownerId !== userId) return { ok: false, error: "only the bounty owner can release milestones" };
      const ms = (b.milestones || []).find((m) => m.id === clean(params.milestoneId, 64));
      if (!ms) return { ok: false, error: "milestone not found" };
      if (ms.status === "paid") return { ok: false, error: "milestone already paid" };
      const claimantId = clean(params.claimantId, 64);
      if (!claimantId) return { ok: false, error: "claimantId required" };
      ms.status = "paid";
      ms.paidTo = claimantId;
      ms.paidAt = now();
      earn(s, claimantId, num(ms.rewardCc, 0));
      const allPaid = (b.milestones || []).every((m) => m.status === "paid");
      b.status = allPaid ? "paid" : "in_review";
      if (allPaid) bumpResolved(s, userId);
      b.updatedAt = now();
      save();
      return { ok: true, result: { milestone: { ...ms }, bounty: publicView(b, ctx), paidCc: num(ms.rewardCc, 0), currency: "CC" } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Dispute / arbitration on a contested resolution ────────────────
  registerLensAction("bounties", "dispute-open", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (b.status === "cancelled") return { ok: false, error: "bounty is cancelled" };
      const involved = b.ownerId === userId || (b.submissions || []).some((x) => x.claimantId === userId);
      if (!involved) return { ok: false, error: "only the owner or a claimant can open a dispute" };
      if (b.dispute && b.dispute.status === "open") return { ok: false, error: "a dispute is already open" };
      const reason = clean(params.reason, 1500);
      if (reason.length < 10) return { ok: false, error: "reason must be at least 10 characters" };
      b.dispute = {
        id: id("dsp"),
        openedBy: userId,
        reason,
        status: "open", // open -> resolved
        ruling: null,
        rulingNote: null,
        resolvedAt: null,
        openedAt: now(),
      };
      b.status = "disputed";
      b.updatedAt = now();
      save();
      return { ok: true, result: { dispute: { ...b.dispute }, bounty: publicView(b, ctx) } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  registerLensAction("bounties", "dispute-resolve", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (!b.dispute || b.dispute.status !== "open") return { ok: false, error: "no open dispute on this bounty" };

      // Authorization: only admins/moderators (or an explicitly assigned
      // neutral arbiter) may resolve disputes; parties to the dispute are
      // barred from arbitrating their own case.
      const auth = requireActor(ctx);
      if (!auth.ok) return { ok: false, error: auth.reason };
      const role = String(ctx?.actor?.role || "").toLowerCase();
      const canArbitrate = isAdmin(ctx) || role === "moderator";
      if (!canArbitrate) {
        // Refusals carry their reason in words (S1): the authorisation is
        // unchanged — the surface must be able to say WHY, not guess.
        return { ok: false, error: "only a platform admin or moderator who is not a party to this dispute can rule on it" };
      }
      const userId = auth.actorId;
      const isParty = b.ownerId === userId || (b.submissions || []).some((x) => x.claimantId === userId);
      if (isParty) return { ok: false, error: "parties to a dispute cannot arbitrate" };

      // ruling: 'uphold' keeps the prior outcome; 'overturn' reopens the bounty;
      // 'split' marks a partial settlement.
      const ruling = ["uphold", "overturn", "split"].includes(params.ruling) ? params.ruling : null;
      if (!ruling) return { ok: false, error: "ruling must be 'uphold', 'overturn' or 'split'" };
      b.dispute.status = "resolved";
      b.dispute.ruling = ruling;
      b.dispute.rulingNote = clean(params.rulingNote, 1500) || null;
      b.dispute.arbiterId = userId;
      b.dispute.resolvedAt = now();
      if (ruling === "overturn") {
        // "claimed" only while a live (pending/accepted) submission stands —
        // a rejected submission on record does not hold the bounty claimed.
        const hasLive = (b.submissions || []).some((x) => x.status === "pending" || x.status === "accepted");
        b.status = hasLive ? "claimed" : "open";
        b.acceptedSubmissionId = null;
      } else {
        const allPaid = (b.milestones || []).length
          ? (b.milestones || []).every((m) => m.status === "paid")
          : !!b.acceptedSubmissionId;
        b.status = allPaid ? "paid" : "in_review";
      }
      b.updatedAt = now();
      save();
      return { ok: true, result: { dispute: { ...b.dispute }, bounty: publicView(b, ctx) } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Owner lifecycle: edit / cancel / delete (FIX-bounties-001) ──────
  // No CC is debited when a bounty is posted (create never escrows —
  // earnings are credited only at review/release), so cancelling moves
  // no money and there is no refund to fabricate: these verbs change
  // record state only. The reward and milestone structure are the
  // bounty's posted terms and are NOT editable — cancel and repost to
  // change them.
  registerLensAction("bounties", "update", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (b.ownerId !== userId) return { ok: false, error: "only the bounty owner can edit it" };
      if (b.status !== "open" || (b.submissions || []).length > 0) {
        return { ok: false, error: "a bounty can only be edited before the first submission" };
      }
      if (params.title !== undefined) {
        const title = clean(params.title, 160);
        if (title.length < 6) return { ok: false, error: "title must be at least 6 characters" };
        b.title = title;
      }
      if (params.description !== undefined) {
        const description = clean(params.description, 6000);
        if (description.length < 12) return { ok: false, error: "description must be at least 12 characters" };
        b.description = description;
      }
      if (params.category !== undefined && CATEGORIES.includes(params.category)) b.category = params.category;
      if (params.difficulty !== undefined && DIFFICULTIES.includes(params.difficulty)) b.difficulty = params.difficulty;
      if (params.tags !== undefined) b.tags = parseTags(params.tags);
      if (params.deadline !== undefined) {
        if (params.deadline === null || String(params.deadline).trim() === "") {
          b.deadline = null;
        } else {
          const d = String(params.deadline).trim();
          const parsed = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`) : null;
          if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== d) {
            return { ok: false, error: "deadline must be a date (YYYY-MM-DD)" };
          }
          if (d < new Date().toISOString().slice(0, 10)) {
            return { ok: false, error: "deadline must be today or later" };
          }
          b.deadline = d;
        }
      }
      b.updatedAt = now();
      save();
      return { ok: true, result: { bounty: publicView(b, ctx) } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  registerLensAction("bounties", "cancel", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (b.ownerId !== userId) return { ok: false, error: "only the bounty owner can cancel it" };
      if (b.status === "cancelled") return { ok: false, error: "bounty is already cancelled" };
      if (b.status === "paid") return { ok: false, error: "bounty already paid out" };
      if (b.status === "disputed") return { ok: false, error: "bounty has an open dispute — resolve the dispute first" };
      if ((b.milestones || []).some((m) => m.status === "paid")) {
        return { ok: false, error: "part of this bounty is already paid out" };
      }
      if (b.acceptedSubmissionId) return { ok: false, error: "bounty has an accepted submission" };
      b.status = "cancelled";
      b.cancelledAt = now();
      b.updatedAt = now();
      save();
      return { ok: true, result: { bounty: publicView(b, ctx) } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  registerLensAction("bounties", "delete", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const b = s.bounties.get(clean(params.bountyId, 64));
      if (!b) return { ok: false, error: "bounty not found" };
      if (b.ownerId !== userId) return { ok: false, error: "only the bounty owner can delete it" };
      if (b.status !== "cancelled") return { ok: false, error: "cancel the bounty before deleting it" };
      s.bounties.delete(b.id);
      ownerSet(s, userId).delete(b.id);
      save();
      return { ok: true, result: { deleted: true, bountyId: b.id } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Leaderboard of top earners / resolvers ─────────────────────────
  registerLensAction("bounties", "leaderboard", (ctx, _a, params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const limit = Math.min(50, Math.max(1, num(params.limit, 10)));
      const earners = [...s.earnings.entries()]
        .map(([userId, earnedCc]) => ({ userId, name: ownerNameFor(ctx, userId), earnedCc, resolved: s.resolved.get(userId) || 0 }))
        .filter((r) => r.earnedCc > 0)
        .sort((a, b) => b.earnedCc - a.earnedCc)
        .slice(0, limit)
        .map((r, i) => ({ rank: i + 1, ...r }));
      const resolvers = [...s.resolved.entries()]
        .map(([userId, resolved]) => ({ userId, name: ownerNameFor(ctx, userId), resolved, earnedCc: s.earnings.get(userId) || 0 }))
        .filter((r) => r.resolved > 0)
        .sort((a, b) => b.resolved - a.resolved)
        .slice(0, limit)
        .map((r, i) => ({ rank: i + 1, ...r }));
      return { ok: true, result: { topEarners: earners, topResolvers: resolvers } };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // ── Per-user dashboard — bounties I posted + submissions I made ────
  registerLensAction("bounties", "my-activity", (ctx, _a, _params = {}) => {
    try {
      const s = getState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actor(ctx);
      const posted = [...ownerSet(s, userId)]
        .map((bid) => s.bounties.get(bid))
        .filter(Boolean)
        .map((b) => publicView(b, ctx))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const submitted = [];
      for (const b of s.bounties.values()) {
        for (const sub of b.submissions || []) {
          if (sub.claimantId === userId) {
            submitted.push({ ...sub, bountyTitle: b.title, bountyStatus: b.status });
          }
        }
      }
      submitted.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return {
        ok: true,
        result: {
          posted,
          submitted,
          earnedCc: s.earnings.get(userId) || 0,
          resolvedCount: s.resolved.get(userId) || 0,
        },
      };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });
  // ── Commission Board layer (Tier 2 redesign, money OFF) ─────────────
  // Rewards are not open: this layer records commissions, claims,
  // milestones, submissions, reviews and disputes only. Amount-like
  // fields are stripped server-side and never stored. Legacy reward/
  // payout actions above remain registered for their own tests but are
  // unsurfaced by the Commission Board UI.
  const AMOUNT_KEYS = ["rewardCc","reward","amount","payout","payoutCc","stake","stakeCc","escrow","fee","price","budget","compensation","prize"];
  function boardState() {
    const s = getState(); if (!s) return null;
    if (!(s.commissions instanceof Map)) s.commissions = new Map();
    return s;
  }
  const stripAmounts = (obj) => { if (!obj || typeof obj !== "object") return obj; const o = { ...obj }; for (const k of AMOUNT_KEYS) delete o[k]; return o; };
  function displayStatus(c) {
    if ((c.status === "open" || c.status === "claimed") && c.deadline && c.deadline < new Date().toISOString().slice(0,10)) return "expired";
    return c.status;
  }
  function canSee(c, userId) { return c.visibility !== "private" || c.posterId === userId || c.claimantId === userId; }
  function boardView(c, ctx) {
    const subs = c.submissions || [];
    return {
      ...c, milestones: (c.milestones||[]).map(m=>({...m})), submissions: subs.map(x=>({...x, claimantName: ownerNameFor(ctx,x.claimantId)})),
      disputes: (c.disputes||[]).map(d=>({...d, messages:(d.messages||[]).map(m=>({...m}))})),
      posterName: ownerNameFor(ctx,c.posterId), claimantName: c.claimantId ? ownerNameFor(ctx,c.claimantId) : null,
      displayStatus: displayStatus(c),
      counts: { submissions: subs.length, waiting: subs.filter(x=>x.status==="pending").length,
        changesRequested: subs.filter(x=>x.status==="changes_requested").length,
        accepted: subs.filter(x=>x.status==="accepted").length,
        milestonesConfirmed: (c.milestones||[]).filter(m=>m.status==="confirmed").length,
        milestonesTotal: (c.milestones||[]).length,
        openDisputes: (c.disputes||[]).filter(d=>d.status==="open").length },
      rewardsOpen: false,
    };
  }
  function getCommission(s, params, userId) {
    const c = s.commissions.get(clean(params.commissionId || params.id, 64));
    if (!c || !canSee(c, userId)) return null;
    return c;
  }
  function validDeadline(v) {
    if (v === undefined || v === null || String(v).trim() === "") return { value: null };
    const d = String(v).trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10) !== d) return { error: "deadline must be a date (YYYY-MM-DD)" };
    if (d < new Date().toISOString().slice(0,10)) return { error: "deadline must be today or later" };
    return { value: d };
  }
  function validAdvisory(raw) {
    if (!raw) return { value: null };
    const ghsaId = clean(raw.ghsaId || raw.ghsa_id, 40).toUpperCase();
    const url = clean(raw.url || raw.html_url, 400);
    const publishedAt = clean(raw.publishedAt || raw.published_at, 40);
    if (!/^GHSA-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(ghsaId)) return { error: "advisory needs a real GHSA id (GHSA-xxxx-xxxx-xxxx) — advisories are never invented here" };
    if (!/^https:\/\/github\.com\/advisories\//.test(url)) return { error: "advisory link must be a github.com/advisories URL" };
    if (!publishedAt || Number.isNaN(new Date(publishedAt).getTime())) return { error: "advisory needs its published date from the source" };
    return { value: { ghsaId, url, publishedAt, source: "GitHub Advisory Database" } };
  }

  registerLensAction("bounties", "board-create", (ctx, _a, rawParams = {}) => {
    try {
      const s = boardState(); if (!s) return { ok:false, error:"STATE unavailable" };
      const params = stripAmounts(rawParams);
      const userId = actor(ctx);
      const title = clean(params.title, 160);
      if (title.length < 6) return { ok:false, error:"title must be at least 6 characters" };
      const description = clean(params.description, 6000);
      if (description.length < 12) return { ok:false, error:"description must be at least 12 characters" };
      const dl = validDeadline(params.deadline); if (dl.error) return { ok:false, error:dl.error };
      const adv = validAdvisory(params.advisory); if (adv.error) return { ok:false, error:adv.error };
      const dup = [...s.commissions.values()].find(c => c.posterId===userId && c.status!=="cancelled" && c.title.toLowerCase()===title.toLowerCase());
      if (dup && params.confirmDuplicate !== true) return { ok:false, code:"duplicate_warning", duplicateId:dup.id,
        error:`You already have an active commission titled "${dup.title}" — post another with the same title only if that is really what you want.` };
      const milestones = (Array.isArray(params.milestones)?params.milestones:[]).slice(0,12).map((m,i)=>({
        id:id("ms"), title: clean(stripAmounts(m||{}).title,120) || `Milestone ${i+1}`,
        detail: clean((m||{}).detail,600), status:"open", confirmedBy:null, confirmedAt:null, createdAt:now(),
      })).filter(m=>m.title);
      const c = { id:id("com"), title, description, posterId:userId,
        category: CATEGORIES.includes(params.category)?params.category:"other",
        difficulty: DIFFICULTIES.includes(params.difficulty)?params.difficulty:"intermediate",
        tags: parseTags(params.tags), visibility: params.visibility==="private"?"private":"public",
        status:"open", claimantId:null, claimedAt:null, deadline:dl.value,
        timezone: clean(params.timezone,64) || "UTC", milestones, submissions:[], disputes:[],
        advisory: adv.value, projectLink:null, history:[{event:"posted",by:userId,at:now()}],
        createdAt:now(), updatedAt:now() };
      s.commissions.set(c.id,c); save();
      return { ok:true, result:{ commission:boardView(c,ctx), rewardsOpen:false,
        note:"Rewards are not open yet — this commission is a record here. No amount was stored." } };
    } catch(err){ return { ok:false, error:String(err&&err.message||err) }; }
  });

  registerLensAction("bounties", "board-list", (ctx, _a, params = {}) => {
    try {
      const s = boardState(); if (!s) return { ok:false, error:"STATE unavailable" };
      const userId = actor(ctx);
      const visible = [...s.commissions.values()].filter(c=>canSee(c,userId) && c.status!=="cancelled");
      const agg = (key, allowed) => Object.fromEntries(allowed.map(k=>[k, visible.filter(c=>c[key]===k).length]));
      const byStatus = {}; for (const c of visible) { const d=displayStatus(c); byStatus[d]=(byStatus[d]||0)+1; }
      const q = clean(params.query,80).toLowerCase();
      let rows = visible.slice();
      if (CATEGORIES.includes(params.category)) rows = rows.filter(c=>c.category===params.category);
      if (DIFFICULTIES.includes(params.difficulty)) rows = rows.filter(c=>c.difficulty===params.difficulty);
      if (params.status) rows = rows.filter(c=>displayStatus(c)===clean(params.status,24));
      if (params.room==="open") rows = rows.filter(c=>displayStatus(c)==="open");
      if (params.room==="claimed") rows = rows.filter(c=>displayStatus(c)==="claimed");
      if (params.room==="in_review") rows = rows.filter(c=>displayStatus(c)==="in_review" || (c.submissions||[]).some(x=>x.status==="pending"));
      if (params.room==="disputes") rows = rows.filter(c=>(c.disputes||[]).some(d=>d.status==="open"));
      if (params.room==="milestones") rows = rows.filter(c=>(c.milestones||[]).length>0);
      if (params.room==="mine") rows = rows.filter(c=>c.posterId===userId || c.claimantId===userId);
      if (q) rows = rows.filter(c=>c.title.toLowerCase().includes(q)||c.description.toLowerCase().includes(q)||(c.tags||[]).some(t=>t.includes(q)));
      const sortBy = clean(params.sortBy,16)||"recent";
      if (sortBy==="deadline") rows.sort((a,b)=>(a.deadline||"9999").localeCompare(b.deadline||"9999"));
      else if (sortBy==="submissions") rows.sort((a,b)=>(b.submissions||[]).length-(a.submissions||[]).length);
      else rows.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
      const limit = Math.min(100, Math.max(1, num(params.limit,50)));
      return { ok:true, result:{ commissions: rows.slice(0,limit).map(c=>boardView(c,ctx)),
        total: rows.length, showing: Math.min(limit,rows.length), boardTotal: visible.length,
        aggregates:{ byCategory:agg("category",CATEGORIES), byDifficulty:agg("difficulty",DIFFICULTIES), byStatus },
        categories:CATEGORIES, difficulties:DIFFICULTIES, rewardsOpen:false } };
    } catch(err){ return { ok:false, error:String(err&&err.message||err) }; }
  });

  registerLensAction("bounties", "board-get", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const c=getCommission(s,params,actor(ctx)); if(!c) return {ok:false,error:"commission not found"};
    return {ok:true,result:{commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-update", (ctx,_a,rawParams={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const params=stripAmounts(rawParams); const userId=actor(ctx);
    const c=getCommission(s,params,userId); if(!c) return {ok:false,error:"commission not found"};
    if (c.posterId!==userId) return {ok:false,error:"only the poster can edit this commission"};
    if (c.claimantId || (c.submissions||[]).length) return {ok:false,error:"a commission can only be edited before it is claimed"};
    if (params.title!==undefined){ const t=clean(params.title,160); if(t.length<6) return {ok:false,error:"title must be at least 6 characters"}; c.title=t; }
    if (params.description!==undefined){ const d=clean(params.description,6000); if(d.length<12) return {ok:false,error:"description must be at least 12 characters"}; c.description=d; }
    if (CATEGORIES.includes(params.category)) c.category=params.category;
    if (DIFFICULTIES.includes(params.difficulty)) c.difficulty=params.difficulty;
    if (params.tags!==undefined) c.tags=parseTags(params.tags);
    if (params.visibility!==undefined) c.visibility=params.visibility==="private"?"private":"public";
    if (params.deadline!==undefined){ const dl=validDeadline(params.deadline); if(dl.error) return {ok:false,error:dl.error}; c.deadline=dl.value; }
    if (params.timezone!==undefined) c.timezone=clean(params.timezone,64)||"UTC";
    c.updatedAt=now(); c.history.push({event:"edited",by:userId,at:now()}); save();
    return {ok:true,result:{commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-cancel", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId!==userId) return {ok:false,error:"only the poster can cancel this commission"};
    if(c.status==="accepted") return {ok:false,error:"an accepted commission record cannot be cancelled"};
    if((c.disputes||[]).some(d=>d.status==="open")) return {ok:false,error:"resolve the open dispute record first"};
    c.status="cancelled"; c.updatedAt=now(); c.history.push({event:"cancelled",by:userId,at:now()}); save();
    return {ok:true,result:{commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-claim", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId===userId) return {ok:false,error:"the poster cannot claim their own commission"};
    if(displayStatus(c)==="expired") return {ok:false,error:"this commission's deadline has passed — it is no longer open to claim"};
    if(c.claimantId && c.claimantId!==userId) return {ok:false,code:"already_claimed",error:"another claimant confirmed first — this commission is already claimed"};
    if(c.claimantId===userId) return {ok:true,result:{commission:boardView(c,ctx),alreadyYours:true}};
    if(c.status!=="open") return {ok:false,error:`this commission is ${displayStatus(c)}, not open to claim`};
    c.claimantId=userId; c.claimedAt=now(); c.status="claimed"; c.updatedAt=now();
    c.history.push({event:"claimed",by:userId,at:now()}); save();
    return {ok:true,result:{commission:boardView(c,ctx),note:"Claim recorded. Rewards are not open yet — nothing is owed or paid here."}};
  });

  registerLensAction("bounties", "board-release", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.claimantId!==userId && c.posterId!==userId) return {ok:false,error:"only the claimant or poster can release this claim"};
    if((c.submissions||[]).some(x=>x.status==="accepted")) return {ok:false,error:"an accepted submission stands — the claim cannot be released"};
    c.claimantId=null; c.claimedAt=null; if(c.status==="claimed"||c.status==="in_review") c.status="open";
    c.updatedAt=now(); c.history.push({event:"claim_released",by:userId,at:now()}); save();
    return {ok:true,result:{commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-milestone-add", (ctx,_a,rawParams={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const params=stripAmounts(rawParams); const userId=actor(ctx);
    const c=getCommission(s,params,userId); if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId!==userId) return {ok:false,error:"only the poster can add milestones"};
    const title=clean(params.title,120); if(title.length<3) return {ok:false,error:"milestone title required"};
    const m={id:id("ms"),title,detail:clean(params.detail,600),status:"open",confirmedBy:null,confirmedAt:null,createdAt:now()};
    c.milestones.push(m); c.updatedAt=now(); save();
    return {ok:true,result:{milestone:m,commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-milestone-confirm", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.claimantId===userId) return {ok:false,error:"the claimant cannot confirm their own milestone"};
    if(c.posterId!==userId) return {ok:false,error:"only the poster can confirm a milestone"};
    const m=(c.milestones||[]).find(x=>x.id===clean(params.milestoneId,64));
    if(!m) return {ok:false,error:"milestone not found"};
    if(m.status==="confirmed") return {ok:true,result:{milestone:m,commission:boardView(c,ctx),alreadyConfirmed:true}};
    m.status="confirmed"; m.confirmedBy=userId; m.confirmedAt=now(); c.updatedAt=now();
    c.history.push({event:"milestone_confirmed",by:userId,at:now(),milestoneId:m.id}); save();
    return {ok:true,result:{milestone:m,commission:boardView(c,ctx),note:"Milestone confirmed as a record. No reward is released — rewards are not open yet."}};
  });

  registerLensAction("bounties", "board-milestone-delete", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId!==userId) return {ok:false,error:"only the poster can remove milestones"};
    const m=(c.milestones||[]).find(x=>x.id===clean(params.milestoneId,64));
    if(!m) return {ok:false,error:"milestone not found"};
    if(m.status==="confirmed") return {ok:false,error:"a confirmed milestone stays on the record"};
    c.milestones=c.milestones.filter(x=>x.id!==m.id); c.updatedAt=now(); save();
    return {ok:true,result:{commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-submit", (ctx,_a,rawParams={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const params=stripAmounts(rawParams); const userId=actor(ctx);
    const c=getCommission(s,params,userId); if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId===userId) return {ok:false,error:"the poster cannot submit to their own commission"};
    if(c.claimantId!==userId) return {ok:false,error:"claim this commission first — submissions come from the recorded claimant"};
    if(displayStatus(c)==="expired") return {ok:false,error:"this commission's deadline has passed"};
    if(c.status==="accepted"||c.status==="cancelled") return {ok:false,error:`this commission is ${c.status}`};
    const summary=clean(params.summary,400);
    if(summary.length<8) return {ok:false,error:"summary must be at least 8 characters"};
    const link=clean(params.link,400);
    if(link && !/^https:\/\//.test(link)) return {ok:false,error:"submission link must be an https URL"};
    const hash=clean(params.hash,80);
    if(hash && !/^[a-fA-F0-9]{7,64}$/.test(hash)) return {ok:false,error:"hash must be 7–64 hex characters (a commit or content hash), or left empty"};
    const files=(Array.isArray(params.files)?params.files:[]).slice(0,8).map(f=>({name:clean((f||{}).name,160),url:clean((f||{}).url,400)}))
      .filter(f=>f.name && /^https:\/\//.test(f.url));
    const mine=(c.submissions||[]).filter(x=>x.claimantId===userId);
    const prev=mine[mine.length-1]||null;
    const sub={id:id("sub"),claimantId:userId,summary,link,hash:hash||null,files,
      notes:clean(params.notes,2000),milestoneId:params.milestoneId?clean(params.milestoneId,64):null,
      version:mine.length+1,supersedesId:prev?prev.id:null,status:"pending",
      reviewNote:null,reviewedBy:null,reviewedAt:null,createdAt:now(),
      provenance:"Recorded by the claimant; link/hash are as supplied and not verified here."};
    if(sub.milestoneId && !(c.milestones||[]).some(m=>m.id===sub.milestoneId)) return {ok:false,error:"milestone not found on this commission"};
    c.submissions.push(sub); c.status="in_review"; c.updatedAt=now();
    c.history.push({event:"submitted",by:userId,at:now(),submissionId:sub.id,version:sub.version}); save();
    return {ok:true,result:{submission:sub,commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-review", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    const sub=(c.submissions||[]).find(x=>x.id===clean(params.submissionId,64));
    if(!sub) return {ok:false,error:"submission not found"};
    if(sub.claimantId===userId) return {ok:false,error:"you cannot review your own submission"};
    if(c.posterId!==userId) return {ok:false,error:"only the poster reviews submissions on this commission (poster review, recorded as such)"};
    if(sub.status!=="pending") return {ok:false,error:`this submission is already ${sub.status.replace(/_/g," ")}`};
    const decision=params.decision==="accept"?"accept":params.decision==="request_changes"?"request_changes":null;
    if(!decision) return {ok:false,error:"decision must be 'accept' or 'request_changes'"};
    const note=clean(params.reviewNote,1000);
    if(decision==="request_changes" && note.length<4) return {ok:false,error:"say what needs to change — a review note is required when requesting changes"};
    sub.reviewNote=note||null; sub.reviewedBy=userId; sub.reviewedAt=now();
    sub.reviewKind="poster review";
    if(decision==="accept"){
      sub.status="accepted"; c.status="accepted";
      for(const x of c.submissions) if(x.id!==sub.id && x.status==="pending") x.status="not_selected";
    } else {
      sub.status="changes_requested"; c.status="claimed";
    }
    c.updatedAt=now(); c.history.push({event:decision==="accept"?"submission_accepted":"changes_requested",by:userId,at:now(),submissionId:sub.id}); save();
    return {ok:true,result:{submission:sub,commission:boardView(c,ctx),
      note:decision==="accept"?"Acceptance recorded. Rewards are not open yet — nothing is paid here.":"Changes requested — the claimant can resubmit as a new version; this version stays on record."}};
  });

  registerLensAction("bounties", "board-dispute-open", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId!==userId && c.claimantId!==userId) return {ok:false,error:"only the poster or claimant can open a dispute record"};
    if((c.disputes||[]).some(d=>d.status==="open")) return {ok:false,error:"a dispute record is already open"};
    const reason=clean(params.reason,1500);
    if(reason.length<10) return {ok:false,error:"say what happened — reason must be at least 10 characters"};
    const d={id:id("dsp"),openedBy:userId,reason,status:"open",priorStatus:c.status,
      messages:[{by:userId,body:reason,at:now()}],resolution:null,resolvedBy:null,resolvedAt:null,openedAt:now()};
    c.disputes.push(d); c.status="disputed"; c.updatedAt=now();
    c.history.push({event:"dispute_opened",by:userId,at:now(),disputeId:d.id}); save();
    return {ok:true,result:{dispute:d,commission:boardView(c,ctx),
      note:"Dispute recorded calmly. This board does not adjudicate or enforce — it keeps the record both sides can point to."}};
  });

  registerLensAction("bounties", "board-dispute-message", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId!==userId && c.claimantId!==userId) return {ok:false,error:"only the poster or claimant can add to this dispute record"};
    const d=(c.disputes||[]).find(x=>x.id===clean(params.disputeId,64) && x.status==="open");
    if(!d) return {ok:false,error:"open dispute not found"};
    const body=clean(params.body,1500); if(body.length<2) return {ok:false,error:"message required"};
    d.messages.push({by:userId,body,at:now()}); c.updatedAt=now(); save();
    return {ok:true,result:{dispute:d,commission:boardView(c,ctx)}};
  });

  registerLensAction("bounties", "board-dispute-resolve", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx); const c=getCommission(s,params,userId);
    if(!c) return {ok:false,error:"commission not found"};
    if(c.posterId!==userId && c.claimantId!==userId) return {ok:false,error:"only the poster or claimant can record a resolution"};
    const d=(c.disputes||[]).find(x=>x.id===clean(params.disputeId,64) && x.status==="open");
    if(!d) return {ok:false,error:"open dispute not found"};
    const resolution=clean(params.resolution,1500);
    if(resolution.length<10) return {ok:false,error:"record what was agreed — resolution must be at least 10 characters"};
    d.status="resolved"; d.resolution=resolution; d.resolvedBy=userId; d.resolvedAt=now();
    d.resolutionKind="recorded agreement, not a ruling";
    c.status=d.priorStatus && d.priorStatus!=="disputed" ? d.priorStatus : "claimed";
    c.updatedAt=now(); c.history.push({event:"dispute_resolved_recorded",by:userId,at:now(),disputeId:d.id}); save();
    return {ok:true,result:{dispute:d,commission:boardView(c,ctx),
      note:"Resolution recorded as an agreement between the parties — not a ruling, and nothing is enforced or paid here."}};
  });

  registerLensAction("bounties", "board-my", (ctx,_a,_params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx);
    const all=[...s.commissions.values()];
    return {ok:true,result:{
      posted: all.filter(c=>c.posterId===userId).map(c=>boardView(c,ctx)),
      claimed: all.filter(c=>c.claimantId===userId).map(c=>boardView(c,ctx)),
      rewardsOpen:false }};
  });

  registerLensAction("bounties", "board-send-to-projects", (ctx,_a,params={}) => {
    try {
      const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
      const userId=actor(ctx); const c=getCommission(s,params,userId);
      if(!c) return {ok:false,error:"commission not found"};
      if(c.posterId!==userId && c.claimantId!==userId) return {ok:false,error:"only the poster or claimant can send this commission to Projects"};
      const STATE=globalThis._concordSTATE;
      if(!STATE.projectsLens) STATE.projectsLens={};
      const pj=STATE.projectsLens;
      for(const k of ["projects","tasks","sprints","members","milestones","comments","labels","customFields","attachments","activity","views","rules","templates","risks","goals","relations","wip"])
        if(!(pj[k] instanceof Map)) pj[k]=new Map();
      const listB=(map,k)=>{ if(!map.has(k)) map.set(k,[]); return map.get(k); };
      const projects=listB(pj.projects,userId);
      let project=params.projectId?projects.find(p=>p.id===clean(params.projectId,64)):projects.find(p=>p.name==="Commissions" && !p.archived);
      if(params.projectId && !project) return {ok:false,error:"project not found in your Projects"};
      if(!project){
        project={id:id("prj"),name:"Commissions",key:"COM",description:"Commissions sent from the Bounties Commission Board. Rewards are not open yet — records only.",
          color:"teal",status:"started",health:"on_track",leadId:null,startDate:null,targetDate:null,archived:false,seq:0,createdAt:now(),updatedAt:now()};
        let n=2; const baseKey="COM";
        while(projects.some(p=>String(p.key||"").toUpperCase()===project.key)){ project.key=baseKey+(n++); }
        projects.push(project);
      }
      const tasks=listB(pj.tasks,userId);
      const sourceLink={product:"bounties",id:c.id,version:c.updatedAt};
      const statusMap={open:"backlog",claimed:"in_progress",in_review:"in_review",accepted:"done",disputed:"in_progress",cancelled:"backlog",expired:"backlog"};
      const existing=tasks.find(t=>t.sourceLink&&t.sourceLink.product==="bounties"&&t.sourceLink.id===c.id);
      const desc=`${c.description}\n\nCommission record ${c.id} · status ${displayStatus(c)} · category ${c.category} · difficulty ${c.difficulty}`+
        (c.deadline?` · deadline ${c.deadline} (${c.timezone})`:"")+
        `\nRewards are not open yet — commissions and submissions are a record here.`;
      if(existing){
        existing.title=c.title; existing.description=desc; existing.status=statusMap[displayStatus(c)]||"backlog";
        existing.dueDate=c.deadline||null; existing.sourceLink=sourceLink; existing.updatedAt=now();
        if(existing.status==="done"&&!existing.completedAt) existing.completedAt=now();
        c.projectLink={projectId:project.id,taskId:existing.id,ref:existing.ref,sentAt:now(),deduped:true};
        c.updatedAt=now(); save();
        return {ok:true,result:{project:{id:project.id,name:project.name},task:existing,deduped:true,commission:boardView(c,ctx),
          note:"Already in Projects — the same task was updated, no duplicate created."}};
      }
      project.seq=(project.seq||0)+1;
      const task={id:id("tsk"),projectId:project.id,ref:`${project.key}-${project.seq}`,title:c.title,description:desc,
        type:"task",status:statusMap[displayStatus(c)]||"backlog",priority:"none",assigneeId:null,sprintId:null,milestoneId:null,parentId:null,
        labels:["commission",c.category,...(c.tags||[])].slice(0,12),customFields:{},points:0,startDate:null,dueDate:c.deadline||null,
        rank:tasks.filter(t=>t.projectId===project.id).length,sourceLink,createdAt:now(),updatedAt:now(),
        completedAt:displayStatus(c)==="accepted"?now():null};
      tasks.push(task);
      listB(pj.activity,userId).push({id:id("act"),taskId:task.id,action:"created",detail:`${task.ref} from Bounties commission ${c.id}`,at:now()});
      c.projectLink={projectId:project.id,taskId:task.id,ref:task.ref,sentAt:now(),deduped:false};
      c.history.push({event:"sent_to_projects",by:userId,at:now(),taskId:task.id}); c.updatedAt=now(); save();
      return {ok:true,result:{project:{id:project.id,name:project.name},task,deduped:false,commission:boardView(c,ctx)}};
    } catch(err){ return {ok:false,error:String(err&&err.message||err)}; }
  });

  registerLensAction("bounties", "board-export", (ctx,_a,params={}) => {
    const s=boardState(); if(!s) return {ok:false,error:"STATE unavailable"};
    const userId=actor(ctx);
    const rows=[...s.commissions.values()].filter(c=>c.posterId===userId||c.claimantId===userId)
      .map(c=>({id:c.id,title:c.title,category:c.category,difficulty:c.difficulty,status:displayStatus(c),
        visibility:c.visibility,deadline:c.deadline,timezone:c.timezone,
        role:c.posterId===userId?"poster":"claimant",
        milestonesConfirmed:(c.milestones||[]).filter(m=>m.status==="confirmed").length,
        milestonesTotal:(c.milestones||[]).length,submissions:(c.submissions||[]).length,
        openDisputes:(c.disputes||[]).filter(d=>d.status==="open").length,
        advisory:c.advisory?c.advisory.ghsaId:null,projectRef:c.projectLink?c.projectLink.ref:null,
        createdAt:c.createdAt,updatedAt:c.updatedAt,provenance:"Commission Board record; rewards not open, no amounts stored."}));
    const format=params.format==="csv"?"csv":"json";
    let content;
    if(format==="csv"){
      const cols=Object.keys(rows[0]||{id:"",title:"",status:""});
      const esc=v=>`"${String(v==null?"":v).replace(/"/g,'""')}"`;
      content=[cols.join(","),...rows.map(r=>cols.map(k=>esc(r[k])).join(","))].join("\n");
    } else content=JSON.stringify({exportedAt:now(),rewardsOpen:false,rows},null,2);
    return {ok:true,result:{format,filename:`commissions-export.${format}`,content,count:rows.length}};
  });

}
