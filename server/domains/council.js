// server/domains/council.js
//
// Deterministic per-voice scoring heuristic: counts how many of the voice's
// "lens" keywords (split on whitespace, lowered, len ≥ 4) appear as
// case-insensitive substrings in the proposal text. The keyword-hit ratio
// maps to a delta of ±20 around a neutral 50 anchor. Same proposal +
// same voices → same score (no flakiness). Real LLM-scored deliberation
// is the council brain's job (see lib/council-world-bridge.js); this
// macro is the lightweight analytical lens that doesn't pay LLM cost.
import { guardAnonWrites } from "../lib/lens-authz.js";
import { isAdmin } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
function _voiceScoreFromLens(proposalText, lens) {
  const text = String(proposalText || "").toLowerCase();
  const tokens = String(lens || "general governance").toLowerCase().split(/\s+/).filter(t => t.length >= 4);
  if (tokens.length === 0 || text.length === 0) return 50;
  const hits = tokens.filter(t => text.includes(t)).length;
  const ratio = hits / tokens.length; // 0..1
  return Math.round(50 + (ratio * 40 - 20)); // 30..70 range
}

export default function registerCouncilActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("council", "deliberate", (ctx, artifact, _params) => {
    // String()-coerce at the read site: a poisoned non-string proposal (number,
    // Infinity-ish) must not reach proposal.slice(...) and throw uncaught.
    const proposal = String(artifact.data?.proposal ?? artifact.data?.description ?? "");
    const voices = Array.isArray(artifact.data?.voices) ? artifact.data.voices : [];
    if (!proposal) return { ok: true, result: { message: "Submit a proposal for council deliberation." } };
    const perspectives = [
      { voice: "Pragmatist", weight: 0.3, lens: "feasibility and resource cost" },
      { voice: "Ethicist", weight: 0.25, lens: "moral implications and fairness" },
      { voice: "Innovator", weight: 0.2, lens: "novelty and growth potential" },
      { voice: "Guardian", weight: 0.25, lens: "risk and stability" },
    ];
    const evaluations = (voices.length > 0 ? voices : perspectives).map(v => {
      const lens = v.lens || "general governance";
      const score = _voiceScoreFromLens(proposal, lens);
      return { voice: v.voice || v.name, weight: v.weight || 0.25, score, position: score >= 60 ? "support" : score >= 40 ? "neutral" : "oppose", reasoning: `Evaluated through the lens of ${lens}` };
    });
    const weightedScore = Math.round(evaluations.reduce((s, e) => s + e.score * (e.weight || 0.25), 0));
    return { ok: true, result: { proposal: proposal.slice(0, 200), evaluations, weightedScore, recommendation: weightedScore >= 60 ? "Proceed" : weightedScore >= 40 ? "Revise and resubmit" : "Reject", consensus: evaluations.every(e => e.position === "support") ? "unanimous" : evaluations.filter(e => e.position === "support").length > evaluations.length / 2 ? "majority" : "no-consensus" } };
  });
  // Real Proposal artifacts (concord-frontend/app/lenses/council/page.tsx's
  // `Proposal` interface) store votes as `Record<stakeholderId, VoteChoice>` —
  // a KEYED OBJECT, never an array — and never set `agenda`/`attendees`/
  // `decisions`/`actionItems`/`parties` at all (they carry `discussion` /
  // `amendments` / `coSponsors` / `sponsor` / `votingMethod` instead). The
  // CouncilActionPanel virtual-artifact convention, by contrast, calls these
  // same macros with a synthetic artifact whose `data` IS the caller's raw
  // params (`{ votes: [...] }`, `{ agenda, attendees, decisions, actionItems }`,
  // `{ issue, parties }`). Both shapes are handled below — real fields are
  // read/mapped where a genuine analog exists, and never fabricated as a
  // faux-empty success where no analog exists (see conflictResolution).
  function _looksLikeRealProposal(data) {
    return Array.isArray(data.discussion) || Array.isArray(data.amendments) ||
      Array.isArray(data.coSponsors) || typeof data.sponsor === "string" ||
      typeof data.votingMethod === "string" ||
      (data.votes && typeof data.votes === "object" && !Array.isArray(data.votes));
  }

  registerLensAction("council", "voteCount", (ctx, artifact, _params) => {
    const rawVotes = artifact.data?.votes;
    let votes;
    if (Array.isArray(rawVotes)) {
      // CouncilActionPanel shape: an array of ballot rows [{ vote|position }].
      votes = rawVotes;
    } else if (rawVotes && typeof rawVotes === "object") {
      // Real Proposal shape: Record<stakeholderId, VoteChoice>. Object.values
      // gives us the VoteChoice string per stakeholder; wrap each as a
      // pseudo-ballot row so the tally loop below is unchanged.
      votes = Object.values(rawVotes).map(choice => ({ vote: choice }));
    } else {
      votes = [];
    }
    const tally = { for: 0, against: 0, abstain: 0 };
    // VoteChoice enum values (strongly_support/support/abstain/oppose/
    // strongly_oppose/block) map onto the for/against/abstain tally alongside
    // the legacy for/yes/support/against/no/oppose strings the panel sends.
    const FOR_CHOICES = new Set(["for", "yes", "support", "strongly_support"]);
    const AGAINST_CHOICES = new Set(["against", "no", "oppose", "strongly_oppose", "block"]);
    // String()-coerce the vote value: a poisoned non-string vote (number) must
    // not reach .toLowerCase() and throw uncaught.
    for (const v of votes) {
      const pos = String((v && (v.vote ?? v.position)) ?? "abstain").toLowerCase();
      if (FOR_CHOICES.has(pos)) tally.for++;
      else if (AGAINST_CHOICES.has(pos)) tally.against++;
      else tally.abstain++;
    }
    const total = votes.length;
    const forPercent = total > 0 ? Math.round((tally.for / total) * 100) : 0;
    // quorumRequired is the real Proposal field name; `quorum` is kept for the
    // generic/virtual-artifact caller convention.
    const quorum = parseInt(artifact.data?.quorumRequired ?? artifact.data?.quorum) || 3;
    return { ok: true, result: { tally, total, forPercent, passed: forPercent >= 67, passThreshold: "67% supermajority", quorumMet: total >= quorum } };
  });
  registerLensAction("council", "generateMinutes", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    // Array-guard list inputs (a poisoned non-array string must not reach .map()
    // and throw uncaught) and String()-coerce title/date so the RETURN shape is
    // stable regardless of input poisoning.
    const hasExplicitMeetingShape = Array.isArray(data.agenda) || Array.isArray(data.attendees) ||
      Array.isArray(data.decisions) || Array.isArray(data.actionItems);
    const asProposal = !hasExplicitMeetingShape && _looksLikeRealProposal(data);

    let agenda, attendees, decisions;
    if (asProposal) {
      // Agenda ← the proposal's real discussion thread (each comment is a
      // topic that was actually raised and discussed).
      agenda = Array.isArray(data.discussion)
        ? data.discussion.map(c => ({ topic: (c && c.content) || "discussion", status: "discussed" }))
        : [];
      // Attendees ← sponsor + co-sponsors, the real participant list a
      // Proposal tracks (there is no meeting-attendance concept on Proposal).
      attendees = [
        ...(typeof data.sponsor === "string" && data.sponsor ? [data.sponsor] : []),
        ...(Array.isArray(data.coSponsors) ? data.coSponsors : []),
      ];
      // Decisions ← amendments: an amendment's accepted/rejected status IS a
      // real decision the council made on that proposal.
      decisions = Array.isArray(data.amendments)
        ? data.amendments.map(a => ({ text: (a && a.title) || "amendment", votedBy: (a && a.author) || "council", passed: !!a && a.status === "accepted" }))
        : [];
      // actionItems: Proposal has no action-item field at all — leaving this
      // empty is the honest answer (nothing invented), not a bug.
    } else {
      agenda = Array.isArray(data.agenda) ? data.agenda : [];
      attendees = Array.isArray(data.attendees) ? data.attendees : [];
      decisions = Array.isArray(data.decisions) ? data.decisions : [];
    }
    const actionItems = Array.isArray(data.actionItems) ? data.actionItems : [];
    return {
      ok: true,
      result: {
        title: String(data.title || "Council Meeting Minutes"),
        date: String(data.date || new Date().toISOString().split("T")[0]),
        attendees: attendees.length,
        agendaItems: agenda.map((a, i) => ({ item: i + 1, topic: (a && a.topic) || a, status: (a && a.status) || "discussed" })),
        decisions: decisions.map(d => ({ decision: (d && d.text) || d, votedBy: (d && d.votedBy) || "council", passed: !d || d.passed !== false })),
        actionItems: actionItems.map(a => ({ task: (a && a.task) || a, assignee: (a && a.assignee) || "unassigned", dueDate: (a && a.dueDate) || "TBD" })),
        ...(asProposal ? { derivedFrom: "proposal", note: "Agenda/attendees/decisions derived from this proposal's discussion, sponsors, and amendments — proposals don't track a formal meeting agenda or action items." } : {}),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("council", "conflictResolution", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    // Array-guard parties + String()-coerce issue so poisoned input degrades
    // instead of throwing on parties.map() / issue.slice().
    const partiesGiven = Array.isArray(data.parties) ? data.parties : null;
    // A real Proposal has no "opposing parties with positions/priorities"
    // concept at all — discussion authors aren't structured that way, and
    // inventing priority/position fields for them would be fabrication, not
    // derivation. When parties genuinely weren't supplied AND this is a real
    // Proposal artifact, say so honestly instead of returning an empty-but-
    // successful conflict analysis that looks like "no conflict found."
    if (partiesGiven === null && _looksLikeRealProposal(data)) {
      return {
        ok: false,
        error: "not_applicable",
        reason: "not_applicable",
        message: "Proposals don't track structured conflict parties (names/positions/priorities) — conflict resolution needs that data supplied explicitly, or use Deliberate instead.",
      };
    }
    const parties = partiesGiven || [];
    const issue = String(data.issue ?? data.description ?? "");
    const positions = parties.map(p => ({ party: (p && p.name) || p, position: (p && p.position) || "unstated", priority: (p && p.priority) || "medium" }));
    const commonGround = positions.filter(p => p.priority === "high").length > positions.length / 2 ? "shared-urgency" : "divergent-priorities";
    return { ok: true, result: { issue: issue.slice(0, 200), parties: positions, commonGround, suggestedApproach: commonGround === "shared-urgency" ? "Mediated negotiation — both sides want resolution" : "Structured dialogue — find common interests first", steps: ["Identify shared interests", "Map each party's needs vs wants", "Generate options that satisfy core needs", "Evaluate options against criteria", "Build agreement incrementally"] } };
  });

  // ─────────────────────────────────────────────────────────────────────────
  // 2026 feature-parity backlog — meeting scheduling, agenda builder,
  // action-item tracking, quorum enforcement, document packet, ranked-choice
  // tabulation, decision archive. Parity targets: Loomio + Convene.
  //
  // One shared council. Meetings, actions, decisions, proposals, votes,
  // members, and the audit log live under the "_shared" key. Older per-user
  // buckets are folded in (authorId kept) and left in place — the fold is
  // idempotent and does not delete the source arrays.
  // ─────────────────────────────────────────────────────────────────────────

  const C_SHARED = "_shared";
  const C_VOTE_CHOICES = ["strongly_support", "support", "abstain", "oppose", "strongly_oppose", "block"];
  const C_VOTE_FOR = new Set(["strongly_support", "support", "for", "yes", "approve"]);
  const C_VOTE_AGAINST = new Set(["oppose", "strongly_oppose", "block", "against", "no"]);
  const C_PROPOSAL_TYPES = ["policy", "budget", "amendment", "resolution", "motion"];
  const C_PROPOSAL_STATUSES = ["draft", "discussion", "voting", "decided", "implemented", "rejected"];
  const C_VOTING_METHODS = ["simple_majority", "supermajority", "ranked_choice", "approval", "consent"];
  const C_AUDIT_CATEGORIES = ["vote", "proposal", "amendment", "budget", "stakeholder", "debate"];

  function getCouncilState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.councilLens) STATE.councilLens = {};
    const s = STATE.councilLens;
    for (const k of ["meetings", "actions", "decisions", "proposals", "audit", "members"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    if (!Array.isArray(s.foldedIds)) s.foldedIds = [];
    migrateCouncilShared(s);
    return s;
  }
  function cUid(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  // Signed-in actors only. "anon" is the missing-user fallback, not a member.
  function cUser(ctx) {
    const id = ctx?.actor?.userId || ctx?.userId || "";
    if (!id || id === "anon") return null;
    return String(id);
  }
  function cShared(map) {
    if (!map.has(C_SHARED)) map.set(C_SHARED, []);
    return map.get(C_SHARED);
  }
  // Every read/write goes to the shared list. The userId argument remains so
  // existing call sites stay stable; it is not a partition key.
  function cList(map, _userId) {
    return cShared(map);
  }
  // Strict write validation: no coercion. A number where words belong,
  // an unknown enum, or a junk date refuses the whole write.
  function cBad(message) { return { ok: false, error: "invalid_input", message }; }
  function cStr(v, max = 2000) { return typeof v === "string" && v.length <= max ? v : null; }
  function cDate(v) {
    if (typeof v !== "string" || !v.trim()) return null;
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  function cOneOf(value, allowed, fallback) {
    const v = String(value || "");
    return allowed.includes(v) ? v : fallback;
  }
  // The name on an audit row comes from the signed-in account, never from the
  // request: a body field used to win here, so anyone could sign as someone else.
  function cActorName(ctx, _params) {
    const raw = ctx?.actor?.displayName || ctx?.actor?.username || "";
    const name = String(raw).trim().slice(0, 80);
    if (name && name.toLowerCase() !== "council chair") return name;
    return cUser(ctx) || cUid(ctx);
  }
  function cCopyItem(item, authorId) {
    const copy = { ...item, authorId: item.authorId || authorId };
    for (const k of ["agenda", "attendees", "packet", "tags", "discussion", "amendments", "coSponsors", "linkedBudgetItems"]) {
      if (Array.isArray(item[k])) copy[k] = item[k].map((x) => (x && typeof x === "object" ? { ...x } : x));
    }
    if (item.voters && typeof item.voters === "object" && !Array.isArray(item.voters)) {
      copy.voters = { ...item.voters };
    }
    if (item.votes && typeof item.votes === "object" && !Array.isArray(item.votes)) {
      copy.votes = { ...item.votes };
      if (!copy.voters) copy.voters = { ...item.votes };
    }
    return copy;
  }
  // Fold per-user buckets into "_shared". Source arrays are not removed.
  // foldedIds remembers every id already considered so a later delete from
  // the shared list is not resurrected on the next read.
  function migrateCouncilShared(s) {
    const folded = new Set(s.foldedIds);
    const remember = (mark) => {
      if (folded.has(mark)) return;
      folded.add(mark);
      s.foldedIds.push(mark);
    };
    const fold = (map, bucket) => {
      const shared = cShared(map);
      const seen = new Set(shared.map((x) => x && x.id).filter(Boolean));
      for (const [key, arr] of map.entries()) {
        if (key === C_SHARED || !Array.isArray(arr)) continue;
        for (const item of arr) {
          if (!item || typeof item !== "object" || !item.id) continue;
          const mark = `${bucket}:${item.id}`;
          if (seen.has(item.id) || folded.has(mark)) {
            remember(mark);
            continue;
          }
          shared.push(cCopyItem(item, key));
          seen.add(item.id);
          remember(mark);
        }
      }
    };
    fold(s.meetings, "meetings");
    fold(s.actions, "actions");
    fold(s.decisions, "decisions");
    fold(s.proposals, "proposals");
    fold(s.audit, "audit");
    fold(s.members, "members");
  }
  function cIsMember(s, userId) {
    return cShared(s.members).some((m) => m && (m.userId === userId || m.id === userId));
  }
  function cEnsureMember(s, userId, name) {
    const list = cShared(s.members);
    let member = list.find((m) => m && (m.userId === userId || m.id === userId));
    if (!member) {
      member = { id: userId, userId, name: name || userId, role: "member", joinedAt: cNow() };
      list.push(member);
    } else if (name && name !== userId) {
      member.name = name;
      member.userId = member.userId || userId;
    }
    return member;
  }
  function cProposalQuorum(s, proposal) {
    const eligible = cShared(s.members).length;
    const required = eligible > 0 ? Math.floor(eligible / 2) + 1 : 0;
    const voters = proposal?.voters && typeof proposal.voters === "object" && !Array.isArray(proposal.voters)
      ? proposal.voters : {};
    const votesCast = Object.keys(voters).length;
    const tally = { for: 0, against: 0, abstain: 0 };
    for (const choice of Object.values(voters)) {
      const c = String(choice);
      if (C_VOTE_FOR.has(c)) tally.for += 1;
      else if (C_VOTE_AGAINST.has(c)) tally.against += 1;
      else tally.abstain += 1;
    }
    // Zero eligible members, a zero threshold, or zero ballots is never "met".
    const quorumMet = eligible > 0 && required > 0 && votesCast > 0 && votesCast >= required;
    return { eligible, votesCast, required, quorumMet, tally };
  }
  // Ballots are secret: the caller gets their own choice and the counts, never
  // who voted what. `viewerId` is the signed-in user, taken from the session.
  function cPublicProposal(s, proposal, viewerId = null) {
    const q = cProposalQuorum(s, proposal);
    const mine = viewerId && proposal.voters && Object.prototype.hasOwnProperty.call(proposal.voters, viewerId)
      ? { [viewerId]: proposal.voters[viewerId] } : {};
    const votes = { ...mine };
    return {
      ...proposal,
      votes,
      voters: votes,
      myVote: viewerId ? (mine[viewerId] ?? null) : null,
      quorumRequired: q.required,
      eligible: q.eligible,
      votesCast: q.votesCast,
      quorumMet: q.quorumMet,
      // Secret ballot: stacks exist only after close. While a poll is
      // open every projection carries counts/quorum, never a running tally.
      tally: ["decided", "rejected", "implemented"].includes(proposal.status) ? q.tally : null,
      discussion: Array.isArray(proposal.discussion) ? proposal.discussion : [],
      amendments: Array.isArray(proposal.amendments) ? proposal.amendments : [],
      tags: Array.isArray(proposal.tags) ? proposal.tags : [],
      coSponsors: Array.isArray(proposal.coSponsors) ? proposal.coSponsors : [],
      linkedBudgetItems: Array.isArray(proposal.linkedBudgetItems) ? proposal.linkedBudgetItems : [],
    };
  }
  function cAppendAudit(s, ctx, fields) {
    const entry = {
      id: cNextId("aud"),
      timestamp: cNow(),
      authorId: cUser(ctx),
      actor: cActorName(ctx, fields),
      action: String(fields.action || "Noted").trim().slice(0, 160) || "Noted",
      target: String(fields.target || "").slice(0, 200),
      details: String(fields.details || "").slice(0, 500),
      category: cOneOf(fields.category, C_AUDIT_CATEGORIES, "proposal"),
    };
    cShared(s.audit).push(entry);
    return entry;
  }
  // The audit trail as other people see it. Votes are secret, but every
  // ballot row carried the voter's name, and rows written before the ballot
  // was made secret also carry the choice ("Voted" / "support"). Both are
  // reduced to "a member cast a ballot". Rows about someone else's private
  // draft keep the act and lose the title. Account ids stay on the server.
  function cPublicAudit(s, entries, viewerId) {
    const draftIds = new Set(cShared(s.proposals)
      .filter((p) => p.status === "draft" && p.authorId !== viewerId).map((p) => p.id));
    return entries.map((entry) => {
      const { authorId: _authorId, ...row } = entry || {};
      if (row.category === "vote" || /\b(voted|vote cast|ballot)\b/i.test(row.action || "")) {
        return { ...row, action: "Ballot cast", actor: "A member", details: "A ballot was cast" };
      }
      if (draftIds.has(row.target)) return { ...row, target: "", details: "Draft proposal" };
      return row;
    });
  }
  function cNeedUser(ctx) {
    if (!cUser(ctx)) return { ok: false, error: "sign in required" };
    return null;
  }
  // Council records are shared for reading, but only the record's author (or
  // an admin) may change it. Legacy records without an authorId stay editable
  // by any signed-in member.
  function cManageGate(ctx, item) {
    const uid = cUser(ctx);
    if (!uid) return { ok: false, error: "sign in required" };
    if (item && item.authorId && item.authorId !== uid && !isAdmin(ctx)) {
      return { ok: false, error: "forbidden" };
    }
    return null;
  }
  const C_CLOSED_STATUSES = ["decided", "rejected", "implemented"];
  // Account ids never leave through list projections (AUDIT-21).
  function cStripIds(value) {
    if (Array.isArray(value)) return value.map(cStripIds);
    if (value && typeof value === "object") {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (["authorId", "userId", "organizerId"].includes(k)) continue;
        out[k] = cStripIds(v);
      }
      return out;
    }
    return value;
  }
  function cBallotCount(proposal) {
    return proposal?.voters && typeof proposal.voters === "object" && !Array.isArray(proposal.voters)
      ? Object.keys(proposal.voters).length : 0;
  }
  // An attendee binds to a member account, never to a display name
  // (AUDIT-21): a stored userId wins; a legacy name-only attendee
  // binds only when exactly one member carries that name. Ambiguous
  // or guest attendees stay unbound and are organiser-recorded.
  function cAttendeeUserId(s, attendee) {
    if (attendee && typeof attendee.userId === "string" && attendee.userId) return attendee.userId;
    const name = String(attendee?.name || "").trim().toLowerCase();
    if (!name) return null;
    const matches = cShared(s.members).filter((m) => m
      && String(m.name || "").trim().toLowerCase() === name);
    if (matches.length !== 1) return null;
    return matches[0].userId || matches[0].id || null;
  }
  function cNextId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function cNow() { return new Date().toISOString(); }
  function cSave() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  // NT-council-export_nothing-147: council records live in
  // STATE.councilLens under the "_shared" key — one shared council — so
  // the generic state leg, which reads per-user-keyed bags, never sees
  // them: the lens showed a 48-entry Audit Trail while Export reported
  // nothing to export in both formats. Register a caller-scoped
  // provider returning the caller's own records only (authorId ===
  // caller): the shared council's other members' records stay out, as
  // the export contract requires. Timestamps are already ISO strings.
  registerLensExportProvider("council", (ctx) => {
    const userId = cUser(ctx);
    if (!userId) return [];
    const s = getCouncilState();
    if (!s) return [];
    const own = (arr) => (Array.isArray(arr) ? arr : []).filter((r) => r && r.authorId === userId);
    const rows = [];
    for (const e of own(cShared(s.audit))) {
      rows.push({
        id: e.id,
        type: "audit-entry",
        title: `${e.action || "Noted"}${e.target ? ` — ${e.target}` : ""}`,
        createdAt: e.timestamp || null,
        updatedAt: e.timestamp || null,
        data: { action: e.action, target: e.target, details: e.details, category: e.category, actor: e.actor },
      });
    }
    for (const p of own(cShared(s.proposals))) {
      rows.push({
        id: p.id,
        type: "proposal",
        title: p.title || "Untitled proposal",
        createdAt: p.createdAt || null,
        updatedAt: p.updatedAt || p.createdAt || null,
        data: { status: p.status, type: p.type, description: p.description },
      });
    }
    for (const m of own(cShared(s.meetings))) {
      rows.push({
        id: m.id,
        type: "meeting",
        title: m.title || "Untitled meeting",
        createdAt: m.createdAt || null,
        updatedAt: m.updatedAt || m.createdAt || null,
        data: { scheduledAt: m.scheduledAt, status: m.status },
      });
    }
    for (const a of own(cShared(s.actions))) {
      rows.push({
        id: a.id,
        type: "action",
        title: a.description || "Untitled action",
        createdAt: a.createdAt || null,
        updatedAt: a.updatedAt || a.createdAt || null,
        data: { status: a.status, owner: a.owner, dueDate: a.dueDate, meetingId: a.meetingId },
      });
    }
    for (const d of own(cShared(s.decisions))) {
      rows.push({
        id: d.id,
        type: "decision",
        title: d.title || "Untitled decision",
        createdAt: d.createdAt || null,
        updatedAt: d.createdAt || null,
        data: { outcome: d.outcome, summary: d.summary, decidedAt: d.decidedAt },
      });
    }
    return rows;
  }, { excludeStateLeg: true });

  // ── Meetings: agenda builder + scheduling + attendance/RSVP ──

  registerLensAction("council", "meeting-list", (ctx, _a, _p = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    // Signed-out viewers get no council records (AUDIT-21).
    if (!cUser(ctx)) return { ok: true, result: { meetings: [], total: 0, signedIn: false } };
    const list = cStripIds(cList(s.meetings, cUid(ctx)).slice()
      .sort((a, b) => String(b.scheduledAt || "").localeCompare(String(a.scheduledAt || ""))));
    return { ok: true, result: { meetings: list, total: list.length, signedIn: true } };
  });

  registerLensAction("council", "meeting-create", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx); if (gate) return gate;
    if (!cIsMember(s, cUser(ctx))) return { ok: false, error: "not_eligible", message: "Join the council to schedule a meeting — membership is explicit." };
    const title = cStr(params.title, 200)?.trim();
    if (!title) return cBad("Give the meeting a title (words, not a number).");
    const scheduledAt = cDate(params.scheduledAt);
    if (!scheduledAt) return cBad("Give the meeting a readable date and time.");
    const location = params.location === undefined ? "" : cStr(params.location, 200)?.trim();
    if (location === null || location === undefined) return cBad("Location must be words.");
    const description = params.description === undefined ? "" : cStr(params.description, 2000)?.trim();
    if (description === null || description === undefined) return cBad("Description must be words.");
    let quorumThreshold = 1;
    if (params.quorumThreshold !== undefined) {
      if (!Number.isInteger(params.quorumThreshold) || params.quorumThreshold < 1 || params.quorumThreshold > 100000) {
        return cBad("Quorum threshold is a whole number of at least 1 — zero is never quorum.");
      }
      quorumThreshold = params.quorumThreshold;
    }
    const existing = cShared(s.meetings).find((m) => m && m.authorId === cUser(ctx)
      && m.title === title && cDate(m.scheduledAt) === scheduledAt);
    if (existing) return { ok: true, result: { meeting: existing, deduped: true } };
    const meeting = {
      id: cNextId("mtg"), title, authorId: cUser(ctx), scheduledAt, location, description,
      status: "scheduled", quorumThreshold, agenda: [], attendees: [], packet: [],
      createdAt: cNow(), updatedAt: cNow(),
    };
    cList(s.meetings, cUid(ctx)).push(meeting);
    cSave();
    return { ok: true, result: { meeting } };
  });

  function findMeeting(s, userId, meetingId) {
    return cList(s.meetings, userId).find(m => m.id === meetingId) || null;
  }

  registerLensAction("council", "meeting-update", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.id);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    // Strict + atomic: validate all, then apply (lens 21).
    const next = {};
    if (params.title !== undefined) { const t = cStr(params.title, 200)?.trim(); if (!t) return cBad("Give the meeting a title."); next.title = t; }
    if (params.scheduledAt !== undefined) { const d = cDate(params.scheduledAt); if (!d) return cBad("Give the meeting a readable date and time."); next.scheduledAt = d; }
    for (const k of ["location", "description"]) {
      if (params[k] !== undefined) { if (cStr(params[k], 2000) === null) return cBad(`${k} must be words.`); next[k] = params[k]; }
    }
    if (params.status !== undefined) {
      if (!["scheduled", "in_progress", "concluded", "cancelled"].includes(params.status)) return cBad("Choose a meeting status from the list.");
      next.status = params.status;
    }
    if (params.quorumThreshold !== undefined) {
      if (!Number.isInteger(params.quorumThreshold) || params.quorumThreshold < 1) return cBad("Quorum threshold is a whole number of at least 1.");
      next.quorumThreshold = params.quorumThreshold;
    }
    Object.assign(m, next);
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m } };
  });

  registerLensAction("council", "meeting-delete", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = cUid(ctx);
    const list = cList(s.meetings, userId);
    const idx = list.findIndex(m => m.id === params.id);
    if (idx < 0) return { ok: false, error: "meeting not found" };
    if (list[idx].authorId && list[idx].authorId !== userId) {
      return { ok: false, error: "only the author can delete" };
    }
    list.splice(idx, 1);
    cSave();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Agenda items (timed) ──

  registerLensAction("council", "agenda-add", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const topic = String(params.topic || "").trim();
    if (!topic) return { ok: false, error: "topic required" };
    const item = {
      id: cNextId("agi"),
      topic,
      presenter: String(params.presenter || "").trim(),
      durationMin: Math.max(1, parseInt(params.durationMin) || 10),
      order: m.agenda.length,
      status: "pending", // pending | discussed | deferred
      notes: "",
    };
    m.agenda.push(item);
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m, item } };
  });

  registerLensAction("council", "agenda-update", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const item = m.agenda.find(a => a.id === params.itemId);
    if (!item) return { ok: false, error: "agenda item not found" };
    if (params.topic !== undefined) item.topic = String(params.topic);
    if (params.presenter !== undefined) item.presenter = String(params.presenter);
    if (params.durationMin !== undefined) item.durationMin = Math.max(1, parseInt(params.durationMin) || item.durationMin);
    if (params.status !== undefined && ["pending", "discussed", "deferred"].includes(params.status)) item.status = params.status;
    if (params.notes !== undefined) item.notes = String(params.notes);
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m, item } };
  });

  registerLensAction("council", "agenda-remove", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const idx = m.agenda.findIndex(a => a.id === params.itemId);
    if (idx < 0) return { ok: false, error: "agenda item not found" };
    m.agenda.splice(idx, 1);
    m.agenda.forEach((a, i) => { a.order = i; });
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m } };
  });

  registerLensAction("council", "agenda-reorder", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const order = Array.isArray(params.order) ? params.order : [];
    if (order.length !== m.agenda.length) return { ok: false, error: "order length mismatch" };
    const byId = new Map(m.agenda.map(a => [a.id, a]));
    const reordered = [];
    for (const id of order) {
      const a = byId.get(id);
      if (!a) return { ok: false, error: `unknown agenda item ${id}` };
      reordered.push(a);
    }
    reordered.forEach((a, i) => { a.order = i; });
    m.agenda = reordered;
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m } };
  });

  // ── Attendance + RSVP ──

  registerLensAction("council", "attendee-add", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    if (m.attendees.some(at => at.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: "attendee already added" };
    }
    const boundUserId = cAttendeeUserId(s, { name });
    const attendee = {
      id: cNextId("att"),
      name,
      ...(boundUserId ? { userId: boundUserId } : {}),
      role: String(params.role || "member").trim(),
      rsvp: "no_response", // yes | no | maybe | no_response
      present: false,
    };
    m.attendees.push(attendee);
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: cStripIds(m), attendee: cStripIds(attendee) } };
  });

  registerLensAction("council", "attendee-rsvp", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    const gate = cNeedUser(ctx); if (gate) return gate;
    const at = m.attendees.find(a => a.id === params.attendeeId);
    if (!at) return { ok: false, error: "attendee not found" };
    // RSVP is bound to the attendee's member account (AUDIT-21) —
    // a matching display name on another account is not identity.
    // Unbound guests are organiser-recorded only.
    const boundUserId = cAttendeeUserId(s, at);
    if (m.authorId !== cUser(ctx) && boundUserId !== cUser(ctx) && !isAdmin(ctx)) {
      return { ok: false, error: "forbidden", message: "You can only RSVP for yourself — the organiser can record RSVPs for the meeting." };
    }
    const rsvp = String(params.rsvp || "");
    if (!["yes", "no", "maybe", "no_response"].includes(rsvp)) {
      return { ok: false, error: "rsvp invalid" };
    }
    if (boundUserId && !at.userId) at.userId = boundUserId;
    at.rsvp = rsvp;
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: cStripIds(m), attendee: cStripIds(at) } };
  });

  registerLensAction("council", "attendee-check-in", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const at = m.attendees.find(a => a.id === params.attendeeId);
    if (!at) return { ok: false, error: "attendee not found" };
    at.present = params.present === undefined ? !at.present : !!params.present;
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m, attendee: at } };
  });

  registerLensAction("council", "attendee-remove", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const idx = m.attendees.findIndex(a => a.id === params.attendeeId);
    if (idx < 0) return { ok: false, error: "attendee not found" };
    m.attendees.splice(idx, 1);
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m } };
  });

  // ── Quorum enforcement ──

  registerLensAction("council", "quorum-check", (ctx, _a, params = {}) => {
  try {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    const present = m.attendees.filter(a => a.present).length;
    const required = m.quorumThreshold;
    // A threshold of 0, or nobody present, is never "met" — including the
    // old `required <= 0 && attendees.length > 0` path that reported Met
    // with zero voters.
    const met = required > 0 && present > 0 && present >= required;
    return {
      ok: true,
      result: {
        meetingId: m.id,
        present,
        invited: m.attendees.length,
        required,
        quorumMet: met,
        canTally: met,
        message: met
          ? "Quorum met — voting and tally permitted."
          : `Quorum not met — ${present}/${required} present. Tally blocked.`,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Document packet / board book ──

  registerLensAction("council", "packet-add", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const url = String(params.url || "").trim();
    const doc = {
      id: cNextId("doc"),
      name,
      url,
      kind: String(params.kind || "document").trim(), // document | link | proposal | report
      addedAt: cNow(),
    };
    m.packet.push(doc);
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m, document: doc } };
  });

  registerLensAction("council", "packet-remove", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMeeting(s, cUid(ctx), params.meetingId);
    if (!m) return { ok: false, error: "meeting not found" };
    { const g = cManageGate(ctx, m); if (g) return g; }
    const idx = m.packet.findIndex(d => d.id === params.documentId);
    if (idx < 0) return { ok: false, error: "document not found" };
    m.packet.splice(idx, 1);
    m.updatedAt = cNow();
    cSave();
    return { ok: true, result: { meeting: m } };
  });

  // ── Action-item tracking (from minutes) ──

  registerLensAction("council", "action-list", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    if (!cUser(ctx)) return { ok: true, result: { actions: [], total: 0, open: 0, overdue: 0, signedIn: false } };
    let list = cList(s.actions, cUid(ctx)).slice();
    if (params.meetingId) list = list.filter(a => a.meetingId === params.meetingId);
    if (params.status && params.status !== "all") list = list.filter(a => a.status === params.status);
    list.sort((a, b) => String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")));
    const open = list.filter(a => a.status === "open").length;
    const overdue = list.filter(a => a.status === "open" && a.dueDate && a.dueDate < cNow().slice(0, 10)).length;
    return { ok: true, result: { actions: cStripIds(list), total: list.length, open, overdue, signedIn: true } };
  });

  registerLensAction("council", "action-create", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const description = String(params.description || "").trim();
    if (!description) return { ok: false, error: "description required" };
    if (params.meetingId) {
      const mtg = findMeeting(s, cUid(ctx), String(params.meetingId));
      if (!mtg) return { ok: false, error: "meeting not found" };
      const g = cManageGate(ctx, mtg); if (g) return g;
    }
    const action = {
      id: cNextId("act"),
      authorId: cUid(ctx),
      description,
      owner: String(params.owner || "").trim(),
      dueDate: String(params.dueDate || "").trim(),
      meetingId: params.meetingId ? String(params.meetingId) : null,
      status: "open", // open | done | carried_forward
      carriedFromMeetingId: null,
      createdAt: cNow(),
      updatedAt: cNow(),
    };
    cList(s.actions, cUid(ctx)).push(action);
    cSave();
    return { ok: true, result: { action } };
  });

  registerLensAction("council", "action-update", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const a = cList(s.actions, cUid(ctx)).find(x => x.id === params.id);
    if (!a) return { ok: false, error: "action not found" };
    { const g = cManageGate(ctx, a); if (g) return g; }
    if (params.description !== undefined) a.description = String(params.description);
    if (params.owner !== undefined) a.owner = String(params.owner);
    if (params.dueDate !== undefined) a.dueDate = String(params.dueDate);
    if (params.status !== undefined && ["open", "done", "carried_forward"].includes(params.status)) {
      a.status = params.status;
    }
    a.updatedAt = cNow();
    cSave();
    return { ok: true, result: { action: a } };
  });

  registerLensAction("council", "action-delete", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = cUid(ctx);
    const list = cList(s.actions, userId);
    const idx = list.findIndex(x => x.id === params.id);
    if (idx < 0) return { ok: false, error: "action not found" };
    if (list[idx].authorId && list[idx].authorId !== userId) {
      return { ok: false, error: "only the author can delete" };
    }
    list.splice(idx, 1);
    cSave();
    return { ok: true, result: { deleted: params.id } };
  });

  // Carry an open action into a new meeting — marks the source carried_forward
  // and creates a fresh open action linked to the target meeting.
  registerLensAction("council", "action-carry-forward", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = cUid(ctx);
    const a = cList(s.actions, userId).find(x => x.id === params.id);
    if (!a) return { ok: false, error: "action not found" };
    { const g = cManageGate(ctx, a); if (g) return g; }
    if (a.status !== "open") return { ok: false, error: "only open actions can be carried forward" };
    const targetMeetingId = params.targetMeetingId ? String(params.targetMeetingId) : null;
    if (targetMeetingId) {
      const target = findMeeting(s, userId, targetMeetingId);
      if (!target) return { ok: false, error: "target meeting not found" };
      const tg = cManageGate(ctx, target); if (tg) return tg;
    }
    a.status = "carried_forward";
    a.updatedAt = cNow();
    const carried = {
      id: cNextId("act"),
      authorId: userId,
      description: a.description,
      owner: String(params.owner ?? a.owner),
      dueDate: String(params.dueDate ?? a.dueDate),
      meetingId: targetMeetingId,
      status: "open",
      carriedFromMeetingId: a.meetingId,
      createdAt: cNow(),
      updatedAt: cNow(),
    };
    cList(s.actions, userId).push(carried);
    cSave();
    return { ok: true, result: { source: a, carried } };
  });

  // ── Ranked-choice tabulation (instant-runoff voting) ──
  //
  // params.ballots: [{ voter, ranking: [candidateId, ...] }]
  // params.candidates: [{ id, label }]  (optional — derived from ballots if absent)
  // Runs IRV rounds: eliminate lowest each round, redistribute, until majority.

  registerLensAction("council", "ranked-choice-tabulate", (_ctx, artifact, params = {}) => {
  try {
    const ballots = Array.isArray(params.ballots) ? params.ballots
      : Array.isArray(artifact?.data?.ballots) ? artifact.data.ballots : [];
    if (ballots.length === 0) return { ok: false, error: "no ballots provided" };
    const candidateSet = new Set();
    for (const b of ballots) {
      for (const c of (b.ranking || [])) candidateSet.add(String(c));
    }
    const declared = Array.isArray(params.candidates) ? params.candidates : [];
    for (const c of declared) candidateSet.add(String(c.id ?? c));
    const labels = {};
    for (const c of declared) labels[String(c.id ?? c)] = String(c.label ?? c.id ?? c);
    let active = Array.from(candidateSet);
    if (active.length === 0) return { ok: false, error: "no candidates found in ballots" };
    const totalBallots = ballots.length;
    const majority = Math.floor(totalBallots / 2) + 1;
    const rounds = [];
    const eliminated = [];
    let winner = null;
    let guard = 0;
    while (active.length > 0 && guard < 100) {
      guard++;
      const counts = {};
      for (const c of active) counts[c] = 0;
      let exhausted = 0;
      for (const b of ballots) {
        const top = (b.ranking || []).map(String).find(c => active.includes(c));
        if (top) counts[top]++;
        else exhausted++;
      }
      const tallies = active
        .map(c => ({ candidate: c, label: labels[c] || c, votes: counts[c] }))
        .sort((a, b) => b.votes - a.votes);
      rounds.push({ round: rounds.length + 1, tallies, exhausted, majority });
      const leader = tallies[0];
      if (leader && leader.votes >= majority) { winner = leader; break; }
      if (active.length <= 1) { winner = leader || null; break; }
      const minVotes = Math.min(...tallies.map(t => t.votes));
      const losers = tallies.filter(t => t.votes === minVotes).map(t => t.candidate);
      // Tie-break deterministically: drop the lexicographically-last loser.
      const drop = losers.slice().sort()[losers.length - 1];
      eliminated.push(drop);
      active = active.filter(c => c !== drop);
    }
    return {
      ok: true,
      result: {
        method: "instant_runoff",
        totalBallots,
        majority,
        rounds,
        eliminated,
        winner: winner ? { candidate: winner.candidate, label: winner.label, votes: winner.votes } : null,
        decided: !!winner && winner.votes >= majority,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Decision archive + full-text search ──

  registerLensAction("council", "decision-archive", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx); if (gate) return gate;
    // The archive is written from a closed poll, never typed counts:
    // outcome and stacks come from the server's own tally.
    const proposalId = typeof params.proposalId === "string" ? params.proposalId : "";
    const p = proposalId ? findProposal(s, proposalId) : null;
    if (!p) return cBad("Archive a decision from its closed poll — typed counts and outcomes are not archived.");
    if (!["decided", "rejected", "implemented"].includes(p.status)) {
      return cBad("This poll has not closed, so there is no decision to archive yet.");
    }
    const existing = cShared(s.decisions).find((d) => d && d.proposalId === p.id);
    if (existing) return { ok: true, result: { decision: existing, deduped: true } };
    const q = cProposalQuorum(s, p);
    const record = {
      id: cNextId("dec"), authorId: cUser(ctx), title: p.title,
      summary: `Closed poll: ${q.tally.for} for, ${q.tally.against} against, ${q.tally.abstain} abstain of ${q.eligible} eligible.`,
      outcome: p.status === "rejected" ? "rejected" : "passed",
      proposalId: p.id, meetingId: null,
      votesFor: q.tally.for, votesAgainst: q.tally.against,
      tags: Array.isArray(p.tags) ? p.tags.filter((t) => typeof t === "string") : [],
      decidedAt: p.updatedAt || cNow(), createdAt: cNow(),
    };
    cList(s.decisions, cUid(ctx)).push(record);
    cSave();
    return { ok: true, result: { decision: record } };
  });

  registerLensAction("council", "decision-search", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const q = String(params.query || "").trim().toLowerCase();
    if (!cUser(ctx)) return { ok: true, result: { decisions: [], total: 0, query: q, signedIn: false } };
    let list = cList(s.decisions, cUid(ctx)).slice();
    if (q) {
      list = list.filter(d => {
        const hay = `${d.title} ${d.summary} ${d.outcome} ${(d.tags || []).join(" ")}`.toLowerCase();
        return hay.includes(q);
      });
    }
    if (params.outcome && params.outcome !== "all") {
      list = list.filter(d => d.outcome === params.outcome);
    }
    list.sort((a, b) => String(b.decidedAt || "").localeCompare(String(a.decidedAt || "")));
    return { ok: true, result: { decisions: cStripIds(list), total: list.length, query: q, signedIn: true } };
  });

  registerLensAction("council", "decision-delete", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = cUid(ctx);
    const list = cList(s.decisions, userId);
    const idx = list.findIndex(d => d.id === params.id);
    if (idx < 0) return { ok: false, error: "decision not found" };
    if (list[idx].authorId && list[idx].authorId !== userId) {
      return { ok: false, error: "only the author can delete" };
    }
    list.splice(idx, 1);
    cSave();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Shared proposals, members, votes, audit ──
  // Eligible voters are council members (real accounts), not a fabricated
  // stakeholder weight. Quorum is a majority of current members and is never
  // met when nobody has voted.

  registerLensAction("council", "member-list", (ctx, _a, _params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return { ok: true, result: { members: [], total: 0, signedIn: false } };
    const members = cShared(s.members).map((m) => ({
      name: m?.name || "Member", role: m?.role || "member", joinedAt: m?.joinedAt || null,
      isMe: Boolean(m && (m.userId === cUser(ctx) || m.id === cUser(ctx))),
    }));
    return { ok: true, result: { members, total: members.length, signedIn: true } };
  });

  registerLensAction("council", "member-join", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    const userId = cUser(ctx);
    const member = cEnsureMember(s, userId, cActorName(ctx, params));
    cSave();
    return { ok: true, result: { member, total: cShared(s.members).length } };
  });

  // FIX-council-008 — membership is explicit (founder ruling A,
  // 2026-11-13): opening the lens never joins anyone, and leaving is
  // the caller's own opt-out. Removes ONLY the caller's member record;
  // idempotent — leaving while not a member is a no-op success.
  registerLensAction("council", "member-leave", (ctx, _a, _params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    const userId = cUser(ctx);
    const list = cShared(s.members);
    const idx = list.findIndex((m) => m && (m.userId === userId || m.id === userId));
    if (idx < 0) return { ok: true, result: { member: null, total: list.length, alreadyLeft: true } };
    list.splice(idx, 1);
    cSave();
    return { ok: true, result: { member: null, total: list.length } };
  });

  registerLensAction("council", "proposal-create", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    const title = cStr(params.title, 200)?.trim();
    if (!title) return cBad("Give the proposal a title (words, not a number).");
    if (params.description !== undefined && cStr(params.description, 5000) === null) return cBad("Description must be words.");
    if (params.impactAssessment !== undefined && cStr(params.impactAssessment, 2000) === null) return cBad("Impact note must be words.");
    if (params.type !== undefined && !C_PROPOSAL_TYPES.includes(params.type)) return cBad("Choose a proposal type from the list.");
    if (params.votingMethod !== undefined && !C_VOTING_METHODS.includes(params.votingMethod)) return cBad("Choose a voting method from the list.");
    const deadline = params.votingDeadline === undefined || params.votingDeadline === null ? null : cDate(params.votingDeadline);
    if (params.votingDeadline !== undefined && params.votingDeadline !== null && !deadline) return cBad("Voting deadline must be a readable date and time.");
    if (params.tags !== undefined && !Array.isArray(params.tags) && typeof params.tags !== "string") return cBad("Tags must be words.");
    if (Array.isArray(params.tags) && params.tags.some((t) => typeof t !== "string")) return cBad("Tags must be words.");
    const authorId = cUser(ctx);
    const authorName = cActorName(ctx, params);
    // FIX-council-008 rider (founder ruling, 2026-11-13): proposal
    // authoring requires membership. This action used to ensure the
    // author's membership implicitly (cEnsureMember) — but authoring
    // is not a join: membership is explicit (FIX-council-008), so a
    // non-member author is refused by name and joins through
    // member-join first, exactly as voting already requires.
    if (!cIsMember(s, authorId)) {
      return { ok: false, error: "Join the council to author a proposal — authoring is for council members." };
    }
    const tags = Array.isArray(params.tags)
      ? params.tags.map((t) => String(t).trim()).filter(Boolean)
      : String(params.tags || "").split(",").map((t) => t.trim()).filter(Boolean);
    const proposal = {
      id: cNextId("prop"),
      title,
      description: String(params.description || "").trim(),
      type: cOneOf(params.type, C_PROPOSAL_TYPES, "policy"),
      status: "draft",
      authorId,
      authorName,
      sponsor: authorName,
      coSponsors: [],
      createdAt: cNow(),
      updatedAt: cNow(),
      discussion: [],
      amendments: [],
      impactAssessment: String(params.impactAssessment || "").trim(),
      linkedBudgetItems: [],
      votingMethod: cOneOf(params.votingMethod, C_VOTING_METHODS, "simple_majority"),
      votingDeadline: deadline,
      voters: {},
      tags,
    };
    const identical = cShared(s.proposals).find((x) => x && x.authorId === authorId
      && x.status === "draft" && x.title === proposal.title
      && (x.description || "") === proposal.description
      && x.type === proposal.type && x.votingMethod === proposal.votingMethod);
    if (identical) return { ok: true, result: { proposal: cPublicProposal(s, identical, authorId), deduped: true } };
    cShared(s.proposals).push(proposal);
    cAppendAudit(s, ctx, {
      authorName,
      action: "Created proposal",
      target: proposal.id,
      // FIX-council-001 — a fresh proposal is a draft, and a draft is
      // the author's alone: the shared audit trail records the act,
      // never the draft's title.
      details: "Draft proposal",
      category: "proposal",
    });
    cSave();
    return { ok: true, result: { proposal: cPublicProposal(s, proposal, cUser(ctx)) } };
  });

  registerLensAction("council", "proposal-list", (ctx, _a, _params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    if (!cUser(ctx)) return { ok: true, result: { proposals: [], total: 0, signedIn: false } };
    const viewerId = cUser(ctx);
    const proposals = cShared(s.proposals).slice()
      .filter((p) => cCanSeeProposal(p, viewerId))
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
      .map((p) => cPublicProposal(s, p, viewerId));
    return { ok: true, result: { proposals, total: proposals.length, signedIn: true } };
  });

  // FIX-council-001 — drafts are author-only. Every other status is
  // the council's shared business; a draft is visible to its author
  // alone until the author moves it on.
  function cCanSeeProposal(p, userId) {
    return !!p && (p.status !== "draft" || p.authorId === userId);
  }

  function findProposal(s, id) {
    if (!id) return null;
    return cShared(s.proposals).find((p) => p.id === id) || null;
  }

  registerLensAction("council", "proposal-update", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    const p = findProposal(s, params.id);
    if (!p) return { ok: false, error: "proposal not found" };
    { const g = cManageGate(ctx, p); if (g) return g; }
    // Validate everything before mutating anything (atomic), strictly
    // (no coercion), and never the outcome: decided/rejected/
    // implemented are set by hall-close from the server tally alone.
    for (const k of ["discussion", "amendments", "coSponsors", "linkedBudgetItems", "budget", "voters", "votes", "authorId"]) {
      if (params[k] !== undefined) return cBad(`"${k}" is part of the council record and cannot be replaced wholesale.`);
    }
    const ballots = cBallotCount(p);
    // Closed statuses are terminal (AUDIT-21): a decided/rejected/
    // implemented poll cannot reopen or be rewritten, so a second
    // close can never write a duplicate decision.
    const EDITABLE = ["title", "description", "type", "status", "impactAssessment", "votingMethod", "votingDeadline", "tags"];
    if (C_CLOSED_STATUSES.includes(p.status) && EDITABLE.some((k) => params[k] !== undefined)) {
      return cBad("This poll has closed — its status and content are the settled record and cannot be changed. File a new proposal instead.");
    }
    // Once ballots are cast the question cannot move (AUDIT-21).
    const CONTENT = ["title", "description", "type", "impactAssessment", "votingMethod", "votingDeadline", "tags"];
    if (ballots > 0 && CONTENT.some((k) => params[k] !== undefined)) {
      return cBad("Ballots are already cast — the proposal's content, method and deadline are locked.");
    }
    const next = {};
    if (params.title !== undefined) {
      const title = cStr(params.title, 200)?.trim();
      if (!title) return cBad("Give the proposal a title (words, not a number).");
      next.title = title;
    }
    if (params.description !== undefined) {
      if (cStr(params.description, 5000) === null) return cBad("Description must be words.");
      next.description = params.description;
    }
    if (params.type !== undefined) {
      if (!C_PROPOSAL_TYPES.includes(params.type)) return cBad("Choose a proposal type from the list.");
      next.type = params.type;
    }
    if (params.status !== undefined) {
      if (!["draft", "discussion", "voting"].includes(params.status)) {
        return cBad("A proposal's outcome is set by closing its poll, never typed. Move it to discussion or voting instead.");
      }
      if (ballots > 0 && params.status !== "voting") return cBad("Ballots are already cast — this poll cannot move back.");
      next.status = params.status;
    }
    if (params.impactAssessment !== undefined) {
      if (cStr(params.impactAssessment, 2000) === null) return cBad("Impact note must be words.");
      next.impactAssessment = params.impactAssessment;
    }
    if (params.votingMethod !== undefined) {
      if (!C_VOTING_METHODS.includes(params.votingMethod)) return cBad("Choose a voting method from the list.");
      if (ballots > 0 && params.votingMethod !== p.votingMethod) return cBad("Ballots are already cast — the voting method cannot change now.");
      next.votingMethod = params.votingMethod;
    }
    if (params.votingDeadline !== undefined) {
      if (params.votingDeadline === null) next.votingDeadline = null;
      else {
        const d = cDate(params.votingDeadline);
        if (!d) return cBad("Voting deadline must be a readable date and time.");
        next.votingDeadline = d;
      }
    }
    if (params.tags !== undefined) {
      if (!Array.isArray(params.tags) || params.tags.some((t) => typeof t !== "string")) return cBad("Tags must be a list of words.");
      next.tags = params.tags.map((t) => t.trim()).filter(Boolean).slice(0, 20);
    }
    Object.assign(p, next);
    p.updatedAt = cNow();
    cSave();
    return { ok: true, result: { proposal: cPublicProposal(s, p, cUser(ctx)) } };
  });

  registerLensAction("council", "proposal-vote", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    const userId = cUser(ctx);
    const p = findProposal(s, params.id);
    if (!p || !cCanSeeProposal(p, userId)) return { ok: false, error: "proposal not found" };
    if (!cIsMember(s, userId)) return { ok: false, error: "not eligible" };
    if (p.status !== "voting") return { ok: false, error: "poll_not_open", message: `This poll is ${p.status}, not open for ballots.` };
    if (p.votingDeadline && Date.parse(p.votingDeadline) < Date.now()) {
      return { ok: false, error: "poll_closed", message: "The voting deadline has passed — ballot not recorded." };
    }
    if (["ranked_choice", "approval"].includes(p.votingMethod)) {
      return { ok: false, error: "method_not_in_hall", message: `A ${p.votingMethod.replace(/_/g, " ")} poll is not balloted on the hall's support/oppose scale — it needs its own tabulator, which is not surfaced here.` };
    }
    const choice = String(params.choice || params.vote || "").trim();
    if (!C_VOTE_CHOICES.includes(choice)) return { ok: false, error: "vote invalid" };
    if (!p.voters || typeof p.voters !== "object" || Array.isArray(p.voters)) p.voters = {};
    if (Object.prototype.hasOwnProperty.call(p.voters, userId)) {
      return { ok: false, error: "already_voted", message: "Ballot already recorded — one ballot per member, and it cannot be recast." };
    }
    p.voters[userId] = choice;
    p.updatedAt = cNow();
    const quorum = cProposalQuorum(s, p);
    cAppendAudit(s, ctx, {
      action: "Ballot cast",
      target: p.id,
      details: "A ballot was cast",
      category: "vote",
    });
    cSave();
    const { tally: _tally, ...quorumPublic } = quorum;
    return { ok: true, result: { proposal: cPublicProposal(s, p, userId), quorum: { ...quorumPublic, tally: null } } };
  });

  registerLensAction("council", "proposal-delete", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    const userId = cUser(ctx);
    const list = cShared(s.proposals);
    const idx = list.findIndex((p) => p.id === params.id);
    if (idx < 0) return { ok: false, error: "proposal not found" };
    if (list[idx].authorId !== userId) return { ok: false, error: "only the author can delete" };
    if (C_CLOSED_STATUSES.includes(list[idx].status) || cBallotCount(list[idx]) > 0) {
      return { ok: false, error: "proposal_locked", message: "A proposal with ballots cast, or a closed poll, is part of the council record and cannot be deleted." };
    }
    list.splice(idx, 1);
    cSave();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("council", "audit-append", (ctx) => {
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    return { ok: false, error: "audit_is_append_only", message: "Audit rows are written by council actions themselves — they cannot be typed in." };
  });

  registerLensAction("council", "audit-list", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    if (!cUser(ctx)) return { ok: true, result: { entries: [], total: 0, signedIn: false } };
    let entries = cShared(s.audit).slice();
    if (params.category && params.category !== "all") {
      entries = entries.filter((e) => e.category === params.category);
    }
    entries.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
    entries = cPublicAudit(s, entries, cUser(ctx));
    return { ok: true, result: { entries, total: entries.length, signedIn: true } };
  });

  // The audit trail is append-only: nobody edits or deletes a row, the author included.
  for (const name of ["audit-update", "audit-delete"]) {
    registerLensAction("council", name, (ctx) => {
      const gate = cNeedUser(ctx);
      if (gate) return gate;
      return { ok: false, error: "audit_is_append_only", message: "The audit trail can't be edited or deleted." };
    });
  }

  registerLensAction("council", "budget-simulate", (ctx, _a, params = {}) => {
    const s = getCouncilState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx);
    if (gate) return gate;
    const p = findProposal(s, params.id);
    if (!p || !cCanSeeProposal(p, cUser(ctx))) return { ok: false, error: "proposal not found" };
    { const g = cManageGate(ctx, p); if (g) return { ...g, message: "Only the proposal author (or an admin) can run its budget simulation." }; }
    // Strict numeric input (AUDIT-21): amounts and totals are finite
    // numbers >= 0, variance a finite number in [0, 1]. Strings are
    // never coerced; a refused simulation stores nothing.
    const badField = (field, message) => ({ ok: false, error: "invalid_input", field, message });
    if (params.budget !== undefined
      && (!params.budget || typeof params.budget !== "object" || Array.isArray(params.budget))) {
      return badField("budget", "Budget must be an object with line items.");
    }
    const budget = params.budget !== undefined ? params.budget : (p.budget || { total: 0, items: [] });
    if (!budget || typeof budget !== "object" || Array.isArray(budget)) {
      return badField("budget", "Budget must be an object with line items.");
    }
    if (budget.total !== undefined
      && (typeof budget.total !== "number" || !Number.isFinite(budget.total) || budget.total < 0)) {
      return badField("total", "Budget total is a number of at least 0 — words are not coerced.");
    }
    if (budget.items !== undefined && !Array.isArray(budget.items)) {
      return { ok: false, error: "invalid_input", field: "items", reason: "expected_array" };
    }
    const items = Array.isArray(budget.items) ? budget.items : [];
    if (items.length === 0) {
      return {
        ok: false,
        error: "unavailable",
        reason: "no_line_items",
        message: "No budget line items to simulate. No projection was invented.",
      };
    }
    const lines = [];
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return badField("items", "Each budget line is an object with a name and an amount.");
      }
      const name = item.name !== undefined ? item.name : item.label;
      if (name !== undefined && typeof name !== "string") {
        return badField("name", "Budget line names are words.");
      }
      const amount = item.amount !== undefined ? item.amount : item.cost;
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
        return badField("amount", "Budget amounts are numbers of at least 0 — words are not coerced.");
      }
      const givenVariance = item.variance !== undefined ? item.variance : item.uncertainty;
      if (givenVariance !== undefined
        && (typeof givenVariance !== "number" || !Number.isFinite(givenVariance)
          || givenVariance < 0 || givenVariance > 1)) {
        return badField("variance", "Variance is a number between 0 and 1.");
      }
      lines.push({ name, amount, variance: givenVariance === undefined ? 0.15 : givenVariance, varianceAssumed: givenVariance === undefined });
    }
    const itemBreakdown = lines.map((line) => ({
      name: line.name,
      budgeted: line.amount,
      low: Math.round(line.amount * (1 - line.variance)),
      high: Math.round(line.amount * (1 + line.variance)),
      expected: Math.round(line.amount * (1 + line.variance * 0.1)),
      variance: line.variance,
      varianceAssumed: line.varianceAssumed,
    }));
    const totalBudgeted = lines.reduce((sum, i) => sum + i.amount, 0) || budget.total || 0;
    const totalExpected = itemBreakdown.reduce((sum, i) => sum + i.expected, 0) || totalBudgeted;
    const totalLow = itemBreakdown.reduce((sum, i) => sum + i.low, 0) || Math.round(totalBudgeted * 0.85);
    const totalHigh = itemBreakdown.reduce((sum, i) => sum + i.high, 0) || Math.round(totalBudgeted * 1.15);
    const overBudgetRisk = totalBudgeted > 0 ? Math.round(((totalHigh - totalBudgeted) / totalBudgeted) * 100) / 100 : 0;
    const risks = [];
    if (overBudgetRisk > 0.2) risks.push("high_cost_overrun_risk");
    if (lines.some((i) => i.variance > 0.3)) risks.push("high_variance_items_present");
    const voters = p.voters && typeof p.voters === "object" ? p.voters : {};
    const voteValues = Object.values(voters);
    const approvalRate = C_CLOSED_STATUSES.includes(p.status) && voteValues.length > 0
      ? voteValues.filter((v) => C_VOTE_FOR.has(String(v))).length / voteValues.length
      : null;
    const confidence = Math.round(Math.max(0.3, 1 - lines.reduce((sum, i) => sum + i.variance, 0) / lines.length) * 100) / 100;
    const simulation = {
      projected: totalExpected,
      totalBudgeted,
      range: { low: totalLow, high: totalHigh },
      confidence,
      overBudgetRisk,
      risks,
      approvalRate,
      itemBreakdown,
      simulatedAt: cNow(),
    };
    p.budget = budget;
    p.budgetSimulation = simulation;
    p.updatedAt = cNow();
    cAppendAudit(s, ctx, {
      action: "Simulated budget",
      target: p.id,
      details: `Projected ${totalExpected}`,
      category: "budget",
    });
    cSave();
    return { ok: true, result: { simulation, proposal: cPublicProposal(s, p, cUser(ctx)) } };
  });
  // ─── The Meeting Hall (v2 approved look 2026-12-22 09:03 ET) ───
  // Secret ballot surface over the shared council: no running tally
  // while a poll is open, choice never leaves the server, one
  // ballot per member, close reveals stacks + decision record.
  const HALL_CLOSED = ["decided", "rejected", "implemented"];
  const HALL_SUPPORTED_METHODS = ["simple_majority", "supermajority", "consent"];
  // Account ids never leave through the hall board/export; names and
  // record ids carry provenance without exposing user identifiers.
  function hallStrip(value) {
    if (Array.isArray(value)) return value.map(hallStrip);
    if (value && typeof value === "object") {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (["authorId", "userId", "organizerId"].includes(k)) continue;
        out[k] = hallStrip(v);
      }
      return out;
    }
    return value;
  }
  function hallProposal(s, proposal, viewerId) {
    const pub = cPublicProposal(s, proposal, viewerId);
    const { voters, votes, myVote, tally, ...rest } = pub;
    const revealed = HALL_CLOSED.includes(proposal.status);
    return {
      ...hallStrip(rest),
      isAuthor: Boolean(viewerId && proposal.authorId === viewerId),
      hasVoted: Boolean(viewerId && proposal.voters
        && Object.prototype.hasOwnProperty.call(proposal.voters, viewerId)),
      tally: revealed ? tally : null,
      resultsRevealed: revealed,
    };
  }
  function hallBoard(ctx) {
    const s = getCouncilState(); if (!s) return null;
    const viewerId = cUser(ctx);
    const proposals = viewerId
      ? cShared(s.proposals).filter((p) => cCanSeeProposal(p, viewerId))
        .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
        .map((p) => hallProposal(s, p, viewerId))
      : [];
    const audit = viewerId ? cPublicAudit(s, cShared(s.audit).slice()
      .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")))
      .slice(0, 80), viewerId)
      : [];
    // Signed-out viewers get the hall's shape, never its records.
    const meetings = viewerId ? hallStrip(cShared(s.meetings).slice()
      .sort((a, b) => String(b.scheduledAt || "").localeCompare(String(a.scheduledAt || "")))
      .map((m) => (m && typeof m === "object" ? {
        ...m,
        agenda: Array.isArray(m.agenda) ? m.agenda.filter((x) => x && typeof x === "object") : [],
        attendees: Array.isArray(m.attendees) ? m.attendees.filter((x) => x && typeof x === "object") : [],
        packet: Array.isArray(m.packet) ? m.packet.filter((x) => x && typeof x === "object") : [],
      } : m))) : [];
    const actions = viewerId ? hallStrip(cShared(s.actions).slice()
      .sort((a, b) => String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")))) : [];
    const decisions = viewerId ? hallStrip(cShared(s.decisions).slice()
      .sort((a, b) => String(b.decidedAt || "").localeCompare(String(a.decidedAt || "")))) : [];
    const members = viewerId ? cShared(s.members).map((m) => ({
      name: m.name || "Member", role: m.role || "member", joinedAt: m.joinedAt || null,
      isMe: Boolean(viewerId && (m.userId === viewerId || m.id === viewerId)),
    })) : [];
    return {
      viewer: { signedIn: Boolean(viewerId), isMember: Boolean(viewerId && cIsMember(s, viewerId)) },
      members, proposals, meetings, actions, decisions, audit,
      counts: {
        members: members.length,
        proposals: proposals.length,
        openPolls: proposals.filter((p) => p.status === "voting").length,
        closedPolls: proposals.filter((p) => HALL_CLOSED.includes(p.status)).length,
        meetings: meetings.length,
        openActions: actions.filter((a) => a.status === "open").length,
        decisions: decisions.length,
      },
      rules: [
        "Membership is explicit: opening the hall never joins anyone.",
        "Draft proposals are the author's alone until moved to discussion.",
        "Ballots are secret: ballot count and quorum show while a poll is open, never a running tally or anyone's choice.",
        "One ballot per member per poll; a cast ballot cannot be recast from the hall.",
        "Quorum is a majority of current members; zero ballots is never quorum.",
        "Closing a poll reveals the stacks and writes a decision record.",
        "The audit trail is append-only; ballot entries record that a ballot was cast, never the choice.",
      ],
      note: "Aggregates only: presence and turnout are counts, never a seat-per-person map or a district claim — member records carry no district field.",
    };
  }
  registerLensAction("council", "hall-board", (ctx, _a, _params = {}) => {
    const board = hallBoard(ctx);
    if (!board) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: board };
  });

  registerLensAction("council", "hall-vote", (ctx, _a, params = {}) => {
    const s = getCouncilState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx); if (gate) return gate;
    const userId = cUser(ctx);
    const p = findProposal(s, params.id);
    if (!p || !cCanSeeProposal(p, userId)) return { ok: false, error: "proposal not found" };
    if (!cIsMember(s, userId)) return { ok: false, error: "not_eligible", message: "Join the council to cast a ballot — membership is explicit." };
    if (p.status !== "voting") return { ok: false, error: "poll_not_open", message: `This poll is ${p.status}, not open for ballots.` };
    if (p.votingDeadline && Date.parse(p.votingDeadline) < Date.now()) {
      return { ok: false, error: "poll_closed", message: "The voting deadline has passed — ballot not recorded." };
    }
    if (!HALL_SUPPORTED_METHODS.includes(p.votingMethod)) {
      return { ok: false, error: "method_not_in_hall", message: `A ${String(p.votingMethod).replace(/_/g, " ")} poll is not balloted on the hall's support/oppose scale — it needs its own tabulator, which is not surfaced here. No ballot was recorded.` };
    }
    const choice = String(params.choice || "").trim();
    if (!C_VOTE_CHOICES.includes(choice)) return { ok: false, error: "vote invalid", message: "Choose a ballot option." };
    if (!p.voters || typeof p.voters !== "object" || Array.isArray(p.voters)) p.voters = {};
    if (Object.prototype.hasOwnProperty.call(p.voters, userId)) {
      return { ok: false, error: "already_voted", message: "Ballot already recorded — one ballot per member, and it cannot be recast from the hall." };
    }
    p.voters[userId] = choice;
    p.updatedAt = cNow();
    cAppendAudit(s, ctx, { action: "Ballot cast", target: p.id, details: "A ballot was cast", category: "vote" });
    cSave();
    const q = cProposalQuorum(s, p);
    return { ok: true, result: {
      receipt: { proposalId: p.id, ballotsCast: q.votesCast, eligible: q.eligible,
        quorumRequired: q.required, quorumMet: q.quorumMet, recordedAt: cNow() },
      board: hallBoard(ctx),
      note: "Ballot recorded — your choice is never shown. Results revealed when the poll closes; no running tally while it is open.",
    } };
  });

  registerLensAction("council", "hall-close", (ctx, _a, params = {}) => {
    const s = getCouncilState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx); if (gate) return gate;
    const p = findProposal(s, params.id);
    if (!p || !cCanSeeProposal(p, cUser(ctx))) return { ok: false, error: "proposal not found" };
    { const g = cManageGate(ctx, p); if (g) return { ...g, message: "Only the proposal author (or an admin) can close this poll." }; }
    if (p.status !== "voting") return { ok: false, error: "poll_not_open", message: `Only an open poll can close; this proposal is ${p.status}.` };
    if (cShared(s.decisions).some((d) => d && d.proposalId === p.id)) {
      return { ok: false, error: "poll_already_decided", message: "A decision record already exists for this poll — it cannot be closed again." };
    }
    if (!HALL_SUPPORTED_METHODS.includes(p.votingMethod)) {
      return { ok: false, error: "method_not_in_hall", message: `A ${String(p.votingMethod).replace(/_/g, " ")} poll cannot be closed as a simple-majority result — its tabulator is not surfaced in the hall, so the poll stays open and no decision was written.` };
    }
    const q = cProposalQuorum(s, p);
    const decidedVotes = q.tally.for + q.tally.against;
    let passed = false;
    if (q.quorumMet) {
      if (p.votingMethod === "supermajority") passed = decidedVotes > 0 && q.tally.for / decidedVotes >= 2 / 3;
      else if (p.votingMethod === "consent") passed = q.tally.for > 0 && q.tally.against === 0;
      else passed = q.tally.for > q.tally.against;
    }
    p.status = passed ? "decided" : "rejected";
    p.updatedAt = cNow();
    const decision = {
      id: cNextId("dec"), authorId: cUser(ctx), title: p.title,
      summary: q.quorumMet
        ? `Closed ${p.votingMethod.replace(/_/g, " ")} poll: ${q.tally.for} for, ${q.tally.against} against, ${q.tally.abstain} abstain of ${q.eligible} eligible.`
        : `Closed without quorum: ${q.votesCast} of ${q.required} required ballots (${q.eligible} eligible); stacks revealed, proposal not carried.`,
      outcome: passed ? "passed" : "rejected",
      proposalId: p.id, meetingId: null,
      votesFor: q.tally.for, votesAgainst: q.tally.against,
      tags: Array.isArray(p.tags) ? p.tags : [],
      decidedAt: cNow(), createdAt: cNow(),
    };
    cShared(s.decisions).push(decision);
    cAppendAudit(s, ctx, {
      action: passed ? "Poll closed — passed" : "Poll closed — not carried",
      target: p.id,
      details: `${q.tally.for} for, ${q.tally.against} against, ${q.tally.abstain} abstain; quorum ${q.quorumMet ? "met" : "not met"}`,
      category: "vote",
    });
    cSave();
    return { ok: true, result: { decision: hallStrip(decision), board: hallBoard(ctx),
      note: passed
        ? `Poll closed and carried ${q.tally.for}–${q.tally.against}. Stacks revealed; decision recorded.`
        : `Poll closed, not carried (${q.tally.for}–${q.tally.against}${q.quorumMet ? "" : ", quorum not met"}). Stacks revealed; decision recorded.` } };
  });

  registerLensAction("council", "hall-discuss", (ctx, _a, params = {}) => {
    const s = getCouncilState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx); if (gate) return gate;
    const userId = cUser(ctx);
    if (!cIsMember(s, userId)) return { ok: false, error: "not_eligible", message: "Join the council to join the discussion." };
    const p = findProposal(s, params.id);
    if (!p || !cCanSeeProposal(p, userId)) return { ok: false, error: "proposal not found" };
    const text = String(params.text || "").trim().slice(0, 1000);
    if (!text) return { ok: false, error: "text required", message: "Write a comment first." };
    if (!Array.isArray(p.discussion)) p.discussion = [];
    p.discussion.push({ id: cNextId("cmt"), authorId: userId, authorName: cActorName(ctx, params), text, at: cNow() });
    p.updatedAt = cNow();
    cAppendAudit(s, ctx, { action: "Commented", target: p.id, details: "Discussion comment", category: "debate" });
    cSave();
    return { ok: true, result: { board: hallBoard(ctx), note: "Comment added to the discussion." } };
  });

  registerLensAction("council", "hall-calendar", async (ctx, _a, params = {}) => {
    const s = getCouncilState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = cNeedUser(ctx); if (gate) return gate;
    if (!(s.hallReceipts instanceof Map)) s.hallReceipts = new Map();
    if (!cIsMember(s, cUser(ctx))) return { ok: false, error: "not_eligible", message: "Join the council to put its meetings in your Calendar." };
    const meeting = cShared(s.meetings).find((m) => m.id === params.meetingId);
    if (!meeting) return { ok: false, error: "meeting not found" };
    const startMs = Date.parse(meeting.scheduledAt);
    if (!Number.isFinite(startMs)) return { ok: false, error: "invalid_date", message: "This meeting has no readable scheduled time." };
    const userId = cUser(ctx);
    const key = `calendar:${userId}:${meeting.id}`;
    if (s.hallReceipts.has(key)) return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for this meeting — no duplicate made." } };
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No event was created anywhere else." } };
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title: meeting.title, start: new Date(startMs).toISOString(),
        end: new Date(startMs + 3600000).toISOString(), allDay: false,
        description: `Council Meeting Hall${meeting.location ? ` · ${meeting.location}` : ""}. Agenda and minutes stay in Council.`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
    } catch {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No event was created." } };
    }
    s.hallReceipts.set(key, { at: cNow() });
    cSave();
    return { ok: true, result: { confirmed: true, deduped: false, note: `Meeting in Calendar for ${new Date(startMs).toISOString()}.` } };
  });

  registerLensAction("council", "hall-export", (ctx, _a, _params = {}) => {
    const gate = cNeedUser(ctx); if (gate) return gate;
    const board = hallBoard(ctx);
    if (!board) return { ok: false, error: "STATE unavailable" };
    const payload = {
      kind: "concord-meetinghall-export", version: 1, exportedAt: cNow(),
      provenance: "Exported from Council The Meeting Hall. Visible proposals (stacks only where a poll has closed), meetings, actions, decisions, audit and member names. Ballot choices are never exported; open polls export ballot counts only.",
      proposals: board.proposals, meetings: board.meetings, actions: board.actions,
      decisions: board.decisions, audit: board.audit, members: board.members, rules: board.rules,
    };
    return { ok: true, result: { filename: "meetinghall-export.json",
      content: JSON.stringify(payload, null, 2),
      note: "Meeting Hall records exported — ballot choices never travel." } };
  });


}
