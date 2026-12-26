// server/domains/mentorship.js
//
// Mentorship domain — pure-compute analytics (matchScore, progressTrack,
// feedbackSummary, developmentPlan) plus a full mentoring-platform surface:
// mentor directory/discovery, request→accept matching, session scheduling,
// session notes & action items, shared goal workspace, mentor reviews,
// program admin/cohort reporting, and mentor↔mentee messaging.
//
// Persistent per-user data lives in globalThis._concordSTATE Maps.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { lookupUserIdentity } from "../lib/user-identity.js";
import { presentOwnedId } from "../lib/public-actor.js";
import { isHarnessFixtureName } from "../lib/harness-fixture.js";

export default function registerMentorshipActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // ─── Pure-compute analytics ──────────────────────────────────────────
  //
  // These four calculators are driven from BOTH frontend surfaces:
  //   1. MentorshipActionPanel (callMacro → /api/lens/run): the user pastes the
  //      EXPLICIT object shape — mentor:{skills,availability,experience},
  //      mentee:{goals,preferredSchedule}, feedback:[{rating,tags}],
  //      currentSkills/targetRole/skillGaps. The dispatch peels the redundant
  //      { artifact:{ data } } wrapper so artifact.data IS that object.
  //   2. The inline page panel (useRunArtifact → /api/lens/:domain/:id/run):
  //      runs against a STORED relation artifact whose data shape is
  //      { mentorName, menteeName, skills[], goals:string[], sessionsCompleted,
  //        rating, ... }. The explicit object keys are absent there.
  //
  // To keep BOTH surfaces honest (the inline panel previously rendered a dead
  // "undefined ↔ undefined · 0%" card because the calculators only read the
  // explicit shape), each calculator ALSO honors the stored-relation aliases.
  // Component path inputs are byte-identical — the alias fallbacks only fire
  // when the explicit field is absent.
  //
  // POISON HARDENING: numeric parsing is fail-CLOSED via finNum — a poisoned
  // "Infinity"/"1e999"/"NaN" collapses to a finite default so no computed
  // total (totalHours, avgRating) can emit Infinity/NaN.
  const finNum = (v, d = 0) => { const n = typeof v === "number" ? v : parseFloat(v); return Number.isFinite(n) ? n : d; };
  const lc = (v) => String(v == null ? "" : v).toLowerCase();

  registerLensAction("mentorship", "matchScore", (ctx, artifact, _params) => {
    const data = artifact?.data || {};
    // explicit shape (component) OR relation aliases (inline panel)
    const mentor = data.mentor && typeof data.mentor === "object"
      ? data.mentor
      : { name: data.mentorName, skills: data.skills, availability: data.meetingFrequency, experience: (data.sessionsCompleted || 0) > 0 };
    const mentee = data.mentee && typeof data.mentee === "object"
      ? data.mentee
      : { name: data.menteeName, goals: data.goals, preferredSchedule: data.meetingFrequency };
    const mSkills = Array.isArray(mentor.skills) ? mentor.skills : [];
    const eGoals = Array.isArray(mentee.goals) ? mentee.goals : [];
    const skillOverlap = mSkills.filter((s) => eGoals.some((g) => lc(g).includes(lc(s)))).length;
    const availMatch = mentor.availability != null && mentor.availability === mentee.preferredSchedule ? 1 : 0.5;
    const score = Math.round((Math.min(skillOverlap / 3, 1) * 50 + availMatch * 30 + (mentor.experience ? 20 : 0)));
    return { ok: true, result: { mentor: mentor.name, mentee: mentee.name, matchScore: score, skillOverlap, compatibility: score >= 70 ? "excellent" : score >= 50 ? "good" : "fair" } };
  });

  registerLensAction("mentorship", "progressTrack", (ctx, artifact, _params) => {
    const data = artifact?.data || {};
    const goals = Array.isArray(data.goals) ? data.goals : [];
    // explicit sessions[] (component) OR a sessionsCompleted count (relation)
    const sessionsArr = Array.isArray(data.sessions) ? data.sessions : null;
    const completed = goals.filter((g) => g && typeof g === "object" && (g.completed || g.status === "done")).length;
    const sessionsCompleted = sessionsArr ? sessionsArr.length : Math.max(0, Math.round(finNum(data.sessionsCompleted)));
    const totalHours = sessionsArr
      ? sessionsArr.reduce((s, ses) => s + (finNum(ses && ses.duration, 1) || 1), 0)
      : sessionsCompleted; // 1h per recorded session when only a count is known
    return {
      ok: true,
      result: {
        totalGoals: goals.length,
        completed,
        inProgress: goals.length - completed,
        completionRate: goals.length > 0 ? Math.round((completed / goals.length) * 100) : 0,
        sessionsCompleted,
        totalHours,
        momentum: sessionsCompleted >= 4 ? "strong" : sessionsCompleted >= 2 ? "building" : "early-stage",
      },
    };
  });

  registerLensAction("mentorship", "feedbackSummary", (ctx, artifact, _params) => {
    const data = artifact?.data || {};
    const feedback = Array.isArray(data.feedback) ? data.feedback : [];
    if (feedback.length === 0) return { ok: true, result: { message: "Add session feedback to generate summary." } };
    const avgRaw = feedback.reduce((s, f) => s + finNum(f && f.rating, 3), 0) / feedback.length;
    const avg = Number.isFinite(avgRaw) ? avgRaw : 3;
    const themes = {};
    for (const f of feedback) { for (const t of ((f && f.tags) || [])) { const key = String(t); themes[key] = (themes[key] || 0) + 1; } }
    return {
      ok: true,
      result: {
        sessions: feedback.length,
        avgRating: Math.round(avg * 10) / 10,
        topThemes: Object.entries(themes).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, c]) => ({ theme: t, count: c })),
        satisfaction: avg >= 4 ? "high" : avg >= 3 ? "moderate" : "needs-attention",
      },
    };
  });

  registerLensAction("mentorship", "developmentPlan", (ctx, artifact, _params) => {
    const data = artifact?.data || {};
    // FIX-mentorship-007: the panel declares all three inputs required, but
    // the action defaulted its way past empty or junk input and emitted a
    // full 26-week plan from nothing (the walker's repro: '{bad' in every
    // field). The server now enforces the panel's own contract — usable
    // current skills, a target role, and usable skill gaps. A token that is
    // empty or opens with a JSON brace/bracket is not usable text here.
    // FIX-mentorship-007 (extended): the same gate also waved through
    // plain keyboard mash ("asdf" in every field produced a full plan on
    // the CB-1451 live walk). A token that is a keyboard-row walk
    // (asdf/qwer/zxcv or their reverses), a digit run, or one repeated
    // character is not usable text either. Real short skills ("Go",
    // "C++", "Rust") are untouched: the mash test needs 4+ characters
    // and only fires when NO token in the field is usable.
    const MASH_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890"];
    const isMash = (t) => {
      const s = String(t).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (s.length < 4) return false;
      if (/^(.)\1+$/.test(s)) return true;
      return MASH_ROWS.some((row) => row.includes(s) || row.split("").reverse().join("").includes(s));
    };
    const usable = (v) => {
      const s = String(v ?? "").trim();
      if (s.length === 0 || /^[{[]/.test(s)) return false;
      return s.split(/[\s,]+/).filter(Boolean).some((t) => !isMash(t));
    };
    // explicit currentSkills (component) OR relation skills[]
    const currentSkills = (Array.isArray(data.currentSkills) ? data.currentSkills : (Array.isArray(data.skills) ? data.skills : [])).filter(usable).map(String);
    const gaps = (Array.isArray(data.skillGaps) ? data.skillGaps : []).filter(usable).map(String);
    if (currentSkills.length === 0 || gaps.length === 0 || !usable(data.targetRole)) {
      return { ok: false, error: "not enough info: add your current skills, a target role, and your skill gaps to generate a development plan" };
    }
    const targetRole = String(data.targetRole);
    return {
      ok: true,
      result: {
        currentSkillCount: currentSkills.length,
        targetRole,
        gaps: gaps.length > 0 ? gaps : ["Identify specific skill gaps to create plan"],
        milestones: [
          { phase: "Foundation", weeks: "1-4", focus: "Assessment and goal setting" },
          { phase: "Development", weeks: "5-12", focus: "Skill building and practice" },
          { phase: "Application", weeks: "13-20", focus: "Real-world projects" },
          { phase: "Mastery", weeks: "21-26", focus: "Teaching others and refinement" },
        ],
        timelineWeeks: 26,
      },
    };
  });

  // ─── Shared state helpers ─────────────────────────────────────────────
  function saveState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const mId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const mNow = () => new Date().toISOString();
  const mAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  function presentMentorReview(ctx, viewer, review) {
    const label = review?.authorName && review.authorName !== review.authorId ? review.authorName : "Mentee";
    const presented = presentOwnedId(ctx, viewer, review, "authorId", { label });
    if (presented.mentorId && String(presented.mentorId) !== String(viewer || "")) delete presented.mentorId;
    if (presented.authorName && review?.authorId && presented.authorName === review.authorId) delete presented.authorName;
    return presented;
  }
  const mClean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const mNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const mList = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const mArr = (v) => Array.isArray(v) ? v : (v == null ? [] : [v]);
  // A mentor profile registered by a QA harness account carries the
  // harness's own self-labelling ("QA mentor …", "QA bio …"). Such a
  // profile is a sample, not an active mentor: surfaces label it
  // instead of presenting it as a real listing. The stored record is
  // never rewritten — the flag is computed at presentation.
  // Also the probe shapes the Dec 25 walk found in the public directory:
  // "PR2MENTOR-PROBE-1101", "Mentor smtmv820475 · Edited headline smtmv820475".
  const PROBE_TOKEN = /\bPROBE\b|\bsmtmv\d{4,}\b|\bPR\d+[A-Z]*-?(?:PROBE|TEST)\b/i;
  const isSampleMentor = (m) => !!m && (
    isHarnessFixtureName(m.name) || isHarnessFixtureName(m.headline) || /^QA\s/i.test(String(m.name || ""))
    || PROBE_TOKEN.test(String(m.name || "")) || PROBE_TOKEN.test(String(m.headline || ""))
  );

  const REQUEST_STATUS = ["pending", "accepted", "declined", "withdrawn"];
  const SESSION_STATUS = ["scheduled", "completed", "cancelled"];
  const GOAL_STATUS = ["active", "done", "paused"];

  // 1:1 sessions used to be Map<userId, session[]> with a mirrored copy per
  // party. Completes/notes/ratings then diverged. Migrate in place to a single
  // Map<sessionId, session> both parties read/write (same shape as groupSessions).
  function migrateSessionsToShared(s) {
    if (!(s.sessions instanceof Map) || s.sessions.size === 0) return;
    const first = s.sessions.values().next().value;
    if (!Array.isArray(first)) return; // already sessionId-keyed
    const byId = new Map();
    for (const list of s.sessions.values()) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        if (!raw || !raw.id) continue;
        const prev = byId.get(raw.id);
        if (!prev) {
          byId.set(raw.id, {
            ...raw,
            bookerId: raw.bookerId || raw.ownerId,
            actionItems: Array.isArray(raw.actionItems) ? raw.actionItems.slice() : [],
          });
          continue;
        }
        // Merge diverged mirrors — prefer completed, richer notes, higher rating.
        if (raw.status === "completed") prev.status = "completed";
        else if (prev.status !== "completed" && raw.status && SESSION_STATUS.includes(raw.status)) {
          prev.status = raw.status;
        }
        if (typeof raw.notes === "string" && raw.notes && (!prev.notes || raw.notes.length >= prev.notes.length)) {
          prev.notes = raw.notes;
        }
        if (mNum(raw.rating) > mNum(prev.rating)) prev.rating = raw.rating;
        if (Array.isArray(raw.actionItems) && raw.actionItems.length > (prev.actionItems?.length || 0)) {
          prev.actionItems = raw.actionItems.slice();
        }
        if (raw.agenda && !prev.agenda) prev.agenda = raw.agenda;
        if (raw.updatedAt && (!prev.updatedAt || raw.updatedAt > prev.updatedAt)) prev.updatedAt = raw.updatedAt;
        if (!prev.bookerId) prev.bookerId = raw.bookerId || raw.ownerId;
        if (!prev.bookerName && raw.bookerName) prev.bookerName = raw.bookerName;
      }
    }
    s.sessions = byId;
  }
  function getMentorshipState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.mentorshipLens) STATE.mentorshipLens = {};
    const s = STATE.mentorshipLens;
    for (const k of ["mentors", "requests", "sessions", "goals", "reviews", "messages", "groupSessions", "publicIds", "userPublicIds"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    migrateSessionsToShared(s);
    return s;
  }
  function sessionPartyIds(ses) {
    const a = ses.bookerId || ses.ownerId;
    const b = ses.partnerId;
    return [a, b].filter(Boolean);
  }
  function sessionVisibleTo(ses, userId) {
    return sessionPartyIds(ses).includes(userId);
  }
  function presentSession(ses, viewerId, s, ctx) {
    const bookerId = ses.bookerId || ses.ownerId;
    const otherId = bookerId === viewerId ? ses.partnerId : bookerId;
    const otherName = bookerId === viewerId
      ? (ses.partnerName || mDisplayName(ctx, otherId, "Partner") || "Partner")
      : (ses.bookerName || mDisplayName(ctx, otherId, "Partner") || "Partner");
    return {
      id: ses.id,
      bookerId: mPublicId(s, bookerId),
      ownerId: mPublicId(s, viewerId),
      partnerId: mPublicId(s, otherId),
      partnerName: otherName,
      title: ses.title,
      startAt: ses.startAt,
      durationMin: ses.durationMin,
      videoLink: ses.videoLink,
      agenda: ses.agenda,
      status: ses.status,
      notes: ses.notes,
      actionItems: ses.actionItems || [],
      rating: ses.rating,
      createdAt: ses.createdAt,
      updatedAt: ses.updatedAt,
    };
  }
  function findSharedSession(s, sesId, userId) {
    const ses = s.sessions.get(sesId);
    if (!ses || !sessionVisibleTo(ses, userId)) return null;
    return ses;
  }

  // Opaque public ids + display names (INC-77 / parenting house pattern).
  // Internal Maps still key by real userId; responses never echo raw ids.
  function mEnsurePublicIds(s) {
    if (!(s.publicIds instanceof Map)) s.publicIds = new Map(); // opaque -> userId
    if (!(s.userPublicIds instanceof Map)) s.userPublicIds = new Map(); // userId -> opaque
  }
  function mPublicId(s, userId) {
    if (!userId) return null;
    mEnsurePublicIds(s);
    if (s.userPublicIds.has(userId)) return s.userPublicIds.get(userId);
    const id = mId("u");
    s.publicIds.set(id, userId);
    s.userPublicIds.set(userId, id);
    return id;
  }
  function mResolveUserRef(s, ref, callerId) {
    if (!ref) return null;
    mEnsurePublicIds(s);
    if (s.publicIds.has(ref)) return s.publicIds.get(ref);
    // Allow caller to address a known raw id as input (new-thread form);
    // responses still use opaque ids only.
    return ref;
  }
  function mDb(ctx) {
    return ctx?.db || globalThis._concordSTATE?.db || null;
  }
  function mDisplayName(ctx, userId, fallback = null) {
    if (!userId) return fallback;
    const actor = ctx?.actor;
    if (actor && (actor.userId === userId || actor.id === userId)) {
      const fromActor = mClean(actor.displayName || actor.username, 80);
      if (fromActor && fromActor !== userId) return fromActor;
    }
    try {
      const idn = lookupUserIdentity(mDb(ctx), userId);
      const fromDb = mClean(idn.displayName || idn.username, 80);
      if (fromDb && fromDb !== userId) return fromDb;
    } catch { /* no users table */ }
    return fallback && fallback !== userId ? fallback : null;
  }
  function presentMessage(msg, viewerId, s, ctx) {
    return {
      id: msg.id,
      fromName: msg.fromName || mDisplayName(ctx, msg.fromId, "User") || "User",
      fromMe: msg.fromId === viewerId,
      body: msg.body,
      at: msg.at,
    };
  }
  function presentAttendee(s, ctx, userId) {
    return {
      id: mPublicId(s, userId),
      displayName: mDisplayName(ctx, userId, null),
    };
  }
  function presentGroupSession(ses, viewerId, s, ctx) {
    return {
      ...ses,
      hostId: mPublicId(s, ses.hostId),
      hostName: ses.hostName || mDisplayName(ctx, ses.hostId, "Mentor") || "Mentor",
      hostSample: isSampleMentor(s.mentors.get(ses.hostId)),
      attendees: (ses.attendees || []).map((uid) => presentAttendee(s, ctx, uid)),
      isHost: ses.hostId === viewerId,
      isAttending: (ses.attendees || []).includes(viewerId),
    };
  }

  // ── 1. Mentor directory / discovery ───────────────────────────────────
  // Register a mentor profile (any user can list themselves as a mentor).
  registerLensAction("mentorship", "mentor-register", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const name = mClean(params.name, 80);
      if (!name) return { ok: false, error: "mentor name required" };
      const skills = mArr(params.skills).map((x) => mClean(x, 40)).filter(Boolean).slice(0, 20);
      const existing = s.mentors.get(userId) || null;
      // Patch semantics: omitted numeric/optional fields keep stored values so a
      // headline-only re-publish does not reset experienceYears to the form default.
      const yearsProvided = params.experienceYears != null && params.experienceYears !== "";
      const capacityProvided = params.capacity != null && params.capacity !== "";
      const mentor = {
        id: userId,
        name,
        headline: params.headline !== undefined ? mClean(params.headline, 140) : (existing?.headline || ""),
        bio: params.bio !== undefined ? mClean(params.bio, 800) : (existing?.bio || ""),
        skills: params.skills !== undefined ? skills : (existing?.skills || skills),
        experienceYears: yearsProvided
          ? Math.max(0, Math.round(mNum(params.experienceYears)))
          : Math.max(0, Math.round(mNum(existing?.experienceYears, 0))),
        availability: params.availability !== undefined
          ? (mClean(params.availability, 40) || existing?.availability || "flexible")
          : (existing?.availability || "flexible"),
        capacity: capacityProvided
          ? Math.max(1, Math.round(mNum(params.capacity, 3)))
          : Math.max(1, Math.round(mNum(existing?.capacity, 3))),
        hourlyFocus: params.hourlyFocus !== undefined
          ? (mClean(params.hourlyFocus, 40) || existing?.hourlyFocus || "career")
          : (existing?.hourlyFocus || "career"),
        rating: existing?.rating || 0,
        reviewCount: existing?.reviewCount || 0,
        menteeCount: existing?.menteeCount || 0,
        listed: params.listed !== undefined ? params.listed !== false : (existing ? existing.listed : true),
        createdAt: existing?.createdAt || mNow(),
        updatedAt: mNow(),
      };
      s.mentors.set(userId, mentor);
      saveState();
      return { ok: true, result: { mentor } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Browse / search the mentor directory.
  registerLensAction("mentorship", "mentor-directory", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const q = mClean(params.query, 60).toLowerCase();
      const skillFilter = mClean(params.skill, 40).toLowerCase();
      const minRating = mNum(params.minRating, 0);
      const sort = ["rating", "experience", "availability"].includes(params.sort) ? params.sort : "rating";
      // QA and harness profiles stay out of the public directory (a member
      // still sees their own). Pass includeSamples to see them labelled.
      const viewer = mAid(ctx);
      const includeSamples = params.includeSamples === true;
      let mentors = [...s.mentors.values()]
        .filter((m) => m.listed && (includeSamples || m.id === viewer || !isSampleMentor(m))).map((m) => ({
        ...m,
        // A listed profile whose id is not a user row is a dataset row.
        // A member who published a profile resolves here.
        hasAccount: Boolean(lookupUserIdentity(mDb(ctx), m.id).username),
        // A profile a QA harness registered is labelled a sample.
        sample: isSampleMentor(m),
      }));
      if (q) {mentors = mentors.filter((m) =>
        m.name.toLowerCase().includes(q) || m.headline.toLowerCase().includes(q) ||
        m.skills.some((sk) => sk.toLowerCase().includes(q)));}
      if (skillFilter) mentors = mentors.filter((m) => m.skills.some((sk) => sk.toLowerCase().includes(skillFilter)));
      if (minRating > 0) mentors = mentors.filter((m) => m.rating >= minRating);
      mentors.sort((a, b) => {
        if (sort === "experience") return b.experienceYears - a.experienceYears;
        if (sort === "availability") return (a.menteeCount / a.capacity) - (b.menteeCount / b.capacity);
        return b.rating - a.rating || b.reviewCount - a.reviewCount;
      });
      // FIX-mentorship-008 residual: the aggregate skills list feeds the
      // public filter dropdown, where a fixture skill cannot be labelled —
      // sample (QA harness) profiles' skills stay out of it. The profiles
      // themselves remain listed and labelled above.
      const allSkills = [...new Set([...s.mentors.values()].filter((m) => !isSampleMentor(m)).flatMap((m) => m.skills))].sort();
      return { ok: true, result: { mentors, count: mentors.length, skills: allSkills, sort } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Single mentor profile with reviews + open-slot count.
  registerLensAction("mentorship", "mentor-profile", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const id = mClean(params.mentorId, 64);
      const mentor = s.mentors.get(id);
      if (!mentor) return { ok: false, error: "mentor not found" };
      const reviews = mList(s.reviews, id);
      return {
        ok: true,
        result: {
          mentor: {
            ...mentor,
            hasAccount: Boolean(lookupUserIdentity(mDb(ctx), mentor.id).username),
            sample: isSampleMentor(mentor),
          },
          reviews: reviews.slice(-20).reverse(),
          openSlots: Math.max(0, mentor.capacity - mentor.menteeCount),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Withdraw the caller's own mentor profile — the profile's exit. Removes
  // ONLY the caller's directory record; reviews and session history are
  // other parties' records too and are not deleted.
  registerLensAction("mentorship", "mentor-withdraw", (ctx, _a, _params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      if (!s.mentors.has(userId)) return { ok: false, error: "no mentor profile to withdraw" };
      s.mentors.delete(userId);
      saveState();
      return { ok: true, result: { withdrawn: true } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 2. Request → accept matching flow ─────────────────────────────────
  // Mentee sends a connection request to a mentor.
  // Topic + message are required user fields — never invent defaults for them
  // (a blank "General mentorship" row used to block a later real request).
  registerLensAction("mentorship", "request-send", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const menteeId = mAid(ctx);
      const mentorId = mClean(params.mentorId, 64);
      if (!mentorId) return { ok: false, error: "mentorId required" };
      const mentor = s.mentors.get(mentorId);
      if (!mentor) return { ok: false, error: "mentor not found" };
      if (mentorId === menteeId) return { ok: false, error: "cannot mentor yourself" };
      const topic = mClean(params.topic, 120);
      const message = mClean(params.message, 600);
      const menteeName = mClean(params.menteeName, 80);
      if (!topic) return { ok: false, error: "topic required", status: 400 };
      if (!message) return { ok: false, error: "message required", status: 400 };
      if (!menteeName) return { ok: false, error: "menteeName required", status: 400 };
      const incoming = mList(s.requests, mentorId);
      if (incoming.some((r) => r.menteeId === menteeId && r.status === "pending"))
        {return { ok: false, error: "you already have a pending request to this mentor", status: 400 };}
      const request = {
        id: mId("req"),
        mentorId,
        mentorName: mentor.name,
        menteeId,
        menteeName,
        topic,
        message,
        goals: mArr(params.goals).map((x) => mClean(x, 80)).filter(Boolean).slice(0, 8),
        status: "pending",
        createdAt: mNow(),
        respondedAt: null,
      };
      incoming.push(request);
      mList(s.requests, `out:${menteeId}`).push(request);
      saveState();
      return { ok: true, result: { request } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List requests — incoming (mentor view) and outgoing (mentee view).
  registerLensAction("mentorship", "request-list", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const incoming = mList(s.requests, userId);
      const outgoing = mList(s.requests, `out:${userId}`);
      const filt = (arr) => params.status && REQUEST_STATUS.includes(params.status)
        ? arr.filter((r) => r.status === params.status) : arr;
      return {
        ok: true,
        result: {
          incoming: filt(incoming).slice().reverse(),
          outgoing: filt(outgoing).slice().reverse(),
          pendingIncoming: incoming.filter((r) => r.status === "pending").length,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Mentor responds to a request: accept / decline.
  registerLensAction("mentorship", "request-respond", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const mentorId = mAid(ctx);
      const reqId = mClean(params.requestId, 64);
      const decision = params.decision === "accept" ? "accepted" : params.decision === "decline" ? "declined" : null;
      if (!decision) return { ok: false, error: "decision must be accept or decline" };
      const incoming = mList(s.requests, mentorId);
      const request = incoming.find((r) => r.id === reqId);
      if (!request) return { ok: false, error: "request not found" };
      if (request.status !== "pending") return { ok: false, error: `request already ${request.status}` };
      request.status = decision;
      request.respondedAt = mNow();
      if (decision === "accepted") {
        const mentor = s.mentors.get(mentorId);
        if (mentor) { mentor.menteeCount += 1; mentor.updatedAt = mNow(); }
      }
      saveState();
      return { ok: true, result: { request } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Mentee withdraws an outstanding request.
  registerLensAction("mentorship", "request-withdraw", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const menteeId = mAid(ctx);
      const reqId = mClean(params.requestId, 64);
      const outgoing = mList(s.requests, `out:${menteeId}`);
      const request = outgoing.find((r) => r.id === reqId);
      if (!request) return { ok: false, error: "request not found" };
      if (request.status !== "pending") return { ok: false, error: `cannot withdraw a ${request.status} request` };
      request.status = "withdrawn";
      request.respondedAt = mNow();
      saveState();
      return { ok: true, result: { request } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 3. Session scheduling ─────────────────────────────────────────────
  // Single shared record keyed by sessionId — both parties read/write the
  // same object (no per-account mirror that can diverge on complete/notes).
  // FIX-mentorship-002: sessions live in a Map keyed by SESSION id, so
  // the shared export's state leg — which looks up the caller's own key
  // in each state map — never reaches them (goals, keyed by user, ride
  // it; sessions did not). A member whose only mentorship records were
  // sessions was told "nothing to export" over standing records.
  // Register the caller-scoped provider the export module prescribes:
  // sessions ride scoped by the record's own owner stamp, the same
  // ownership rule every other export leg applies.
  registerLensExportProvider("mentorship", (ctx) => {
    const s = getMentorshipState();
    if (!s || !(s.sessions instanceof Map)) return [];
    const userId = mAid(ctx);
    if (!userId || userId === "anon") return [];
    return [...s.sessions.values()]
      .filter((x) => x && String(x.ownerId || x.bookerId || "") === String(userId))
      .map((x) => ({
        id: x.id,
        type: "session",
        title: x.title || "Mentoring session",
        createdAt: x.createdAt ?? null,
        updatedAt: x.updatedAt || x.createdAt || null,
        data: x,
      }));
  });

  registerLensAction("mentorship", "session-book", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const partnerId = mClean(params.partnerId, 64);
      const startAt = mClean(params.startAt, 40);
      if (!partnerId) return { ok: false, error: "partnerId required" };
      if (!startAt) return { ok: false, error: "startAt required" };
      const session = {
        id: mId("ses"),
        bookerId: userId,
        bookerName: mClean(params.bookerName, 80) || mClean(params.fromName, 80) || "Mentor",
        ownerId: userId,
        partnerId,
        partnerName: mClean(params.partnerName, 80) || "Partner",
        title: mClean(params.title, 120) || "Mentoring session",
        startAt,
        durationMin: Math.max(15, Math.round(mNum(params.durationMin, 45))),
        videoLink: mClean(params.videoLink, 300),
        agenda: mClean(params.agenda, 600),
        status: "scheduled",
        notes: "",
        actionItems: [],
        rating: 0,
        createdAt: mNow(),
      };
      s.sessions.set(session.id, session);
      saveState();
      return { ok: true, result: { session: presentSession(session, userId, s, ctx) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List sessions for the caller, with optional upcoming/past filter + reminders.
  registerLensAction("mentorship", "session-list", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      let sessions = [...s.sessions.values()]
        .filter((x) => sessionVisibleTo(x, userId))
        .map((x) => presentSession(x, userId, s, ctx));
      const now = Date.now();
      if (params.filter === "upcoming") sessions = sessions.filter((x) => x.status === "scheduled" && new Date(x.startAt).getTime() >= now);
      else if (params.filter === "past") sessions = sessions.filter((x) => x.status !== "scheduled" || new Date(x.startAt).getTime() < now);
      sessions.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
      const reminders = sessions.filter((x) => {
        const t = new Date(x.startAt).getTime() - now;
        return x.status === "scheduled" && t >= 0 && t <= 86400000;
      });
      return {
        ok: true,
        result: {
          sessions,
          count: sessions.length,
          upcoming: sessions.filter((x) => x.status === "scheduled" && new Date(x.startAt).getTime() >= now).length,
          completed: sessions.filter((x) => x.status === "completed").length,
          reminders,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Update a session's status (complete / cancel) and optional rating.
  registerLensAction("mentorship", "session-update", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const sesId = mClean(params.sessionId, 64);
      const session = findSharedSession(s, sesId, userId);
      if (!session) return { ok: false, error: "session not found" };
      if (params.status && SESSION_STATUS.includes(params.status)) session.status = params.status;
      if (params.rating != null) session.rating = Math.min(5, Math.max(0, Math.round(mNum(params.rating))));
      if (params.startAt) session.startAt = mClean(params.startAt, 40);
      if (params.videoLink != null) session.videoLink = mClean(params.videoLink, 300);
      session.updatedAt = mNow();
      saveState();
      return { ok: true, result: { session: presentSession(session, userId, s, ctx) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 4. Session notes & action items ───────────────────────────────────
  registerLensAction("mentorship", "session-note-save", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const sesId = mClean(params.sessionId, 64);
      const session = findSharedSession(s, sesId, userId);
      if (!session) return { ok: false, error: "session not found" };
      if (!Array.isArray(session.actionItems)) session.actionItems = [];
      if (params.notes != null) session.notes = mClean(params.notes, 4000);
      const newItem = mClean(params.actionItem, 240);
      if (newItem) {
        session.actionItems.push({ id: mId("ai"), text: newItem, done: false, createdAt: mNow() });
      }
      const toggleId = mClean(params.toggleItemId, 64);
      if (toggleId) {
        const item = session.actionItems.find((i) => i.id === toggleId);
        if (item) item.done = !item.done;
      }
      session.updatedAt = mNow();
      saveState();
      return {
        ok: true,
        result: {
          session: presentSession(session, userId, s, ctx),
          openActionItems: session.actionItems.filter((i) => !i.done).length,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 3b. Group sessions (many mentees, one mentor) ─────────────────────
  // `session-book` above is strictly 1:1: it mirrors a second copy of the
  // session onto the partner's OWN per-user `s.sessions` bucket, so both
  // sides see it via their own userId key. That trick does not scale to a
  // group session with N dynamically joining/leaving attendees — you'd need
  // to mirror/un-mirror N copies on every membership change, and there is
  // no single source of truth for "who is actually in this session right
  // now." Group sessions are therefore a SEPARATE entity, stored in its own
  // `s.groupSessions` Map — but keyed DIRECTLY BY sessionId (a genuine
  // Map<sessionId, session>), NOT per-user like `sessions`/`goals`
  // (Map<userId, Array>). A group session must be discoverable both by its
  // host AND by any current attendee, which the per-user-keyed pattern
  // can't do without the same N-copies problem the 1:1 mirror has. List/
  // discovery macros below do an O(n) scan over `s.groupSessions.values()`,
  // filtering by `hostId === userId || attendees.includes(userId)` — the
  // same full-map-scan shape `message-inbox` already uses (line ~639) to
  // discover the caller's threads; fine for this codebase's in-memory
  // STATE model.
  registerLensAction("mentorship", "group-session-create", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const title = mClean(params.title, 120);
      const startAt = mClean(params.startAt, 40);
      if (!title) return { ok: false, error: "title required" };
      if (!startAt) return { ok: false, error: "startAt required" };
      const capacity = Math.round(mNum(params.capacity, 0));
      // "Group" implies room for more than the 1:1 session type already
      // covers — a mentor hosting a session for a capacity of 1 isn't a
      // group session, so we reject honestly rather than silently clamping.
      if (!Number.isFinite(capacity) || capacity < 2) return { ok: false, error: "capacity must be a whole number of at least 2" };
      const session = {
        id: mId("gses"),
        hostId: userId,
        hostName: mClean(params.hostName, 80) || "Mentor",
        title,
        topic: mClean(params.topic, 120),
        description: mClean(params.description, 800),
        startAt,
        durationMin: Math.max(15, Math.round(mNum(params.durationMin, 45))),
        capacity,
        videoLink: mClean(params.videoLink, 300),
        agenda: mClean(params.agenda, 600),
        // Design choice: the host is NOT auto-added to `attendees`. The
        // host is the mentor RUNNING the session, not one of the "many
        // mentees" filling capacity — mirrored below by group-session-join
        // rejecting a host who tries to join their own session.
        attendees: [],
        status: "scheduled",
        notes: "",
        createdAt: mNow(),
        updatedAt: mNow(),
      };
      s.groupSessions.set(session.id, session);
      saveState();
      return { ok: true, result: { session: presentGroupSession(session, userId, s, ctx) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List group sessions the caller is involved with (as host or attendee),
  // with an optional narrowing filter and a real hosting/attending rollup.
  registerLensAction("mentorship", "group-session-list", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const now = Date.now();
      let raw = [...s.groupSessions.values()].filter((x) => x.hostId === userId || x.attendees.includes(userId));
      if (params.filter === "hosting") raw = raw.filter((x) => x.hostId === userId);
      else if (params.filter === "attending") raw = raw.filter((x) => x.attendees.includes(userId));
      else if (params.filter === "upcoming") {
        raw = raw.filter((x) => x.status === "scheduled" && new Date(x.startAt).getTime() >= now);
      }
      raw.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
      const sessions = raw.map((x) => presentGroupSession(x, userId, s, ctx));
      return {
        ok: true,
        result: {
          sessions,
          count: sessions.length,
          hostingCount: raw.filter((x) => x.hostId === userId).length,
          attendingCount: raw.filter((x) => x.attendees.includes(userId)).length,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Join an open group session. Enforces real capacity + idempotency + the
  // host-can't-double-as-attendee design choice from group-session-create.
  registerLensAction("mentorship", "group-session-join", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const sesId = mClean(params.sessionId, 64);
      const session = s.groupSessions.get(sesId);
      if (!session) return { ok: false, error: "session not found" };
      if (userId === session.hostId) return { ok: false, error: "cannot join your own session as an attendee" };
      if (session.attendees.includes(userId)) return { ok: false, error: "already joined" };
      if (session.attendees.length >= session.capacity) return { ok: false, error: "session is full" };
      session.attendees.push(userId);
      session.updatedAt = mNow();
      saveState();
      return {
        ok: true,
        result: {
          session: presentGroupSession(session, userId, s, ctx),
          spotsRemaining: Math.max(0, session.capacity - session.attendees.length),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Leave a group session previously joined. Honest rejection (not a silent
  // no-op) when the caller was never in the attendee list.
  registerLensAction("mentorship", "group-session-leave", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const sesId = mClean(params.sessionId, 64);
      const session = s.groupSessions.get(sesId);
      if (!session) return { ok: false, error: "session not found" };
      const idx = session.attendees.indexOf(userId);
      if (idx === -1) return { ok: false, error: "not attending this session" };
      session.attendees.splice(idx, 1);
      session.updatedAt = mNow();
      saveState();
      return { ok: true, result: { session: presentGroupSession(session, userId, s, ctx) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Host-only partial update (status / schedule / links / notes). Reuses
  // the same SESSION_STATUS validation as the 1:1 session-update above.
  registerLensAction("mentorship", "group-session-update", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const sesId = mClean(params.sessionId, 64);
      const session = s.groupSessions.get(sesId);
      if (!session) return { ok: false, error: "session not found" };
      if (session.hostId !== userId) return { ok: false, error: "only the host can update this session" };
      if (params.status && SESSION_STATUS.includes(params.status)) session.status = params.status;
      if (params.startAt) session.startAt = mClean(params.startAt, 40);
      if (params.videoLink != null) session.videoLink = mClean(params.videoLink, 300);
      if (params.agenda != null) session.agenda = mClean(params.agenda, 600);
      if (params.notes != null) session.notes = mClean(params.notes, 4000);
      session.updatedAt = mNow();
      saveState();
      return { ok: true, result: { session: presentGroupSession(session, userId, s, ctx) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 5. Goal tracking workspace ────────────────────────────────────────
  registerLensAction("mentorship", "goal-create", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const title = mClean(params.title, 160);
      if (!title) return { ok: false, error: "goal title required" };
      const goal = {
        id: mId("goal"),
        ownerId: userId,
        partnerId: mClean(params.partnerId, 64),
        title,
        detail: mClean(params.detail, 800),
        targetDate: mClean(params.targetDate, 20),
        progress: Math.min(100, Math.max(0, Math.round(mNum(params.progress)))),
        // Born coherent: a goal created at full progress is done (the same
        // contract goal-checkin enforces on every later write).
        status: Math.min(100, Math.max(0, Math.round(mNum(params.progress)))) >= 100 ? "done" : "active",
        checkIns: [],
        createdAt: mNow(),
        updatedAt: mNow(),
      };
      mList(s.goals, userId).push(goal);
      saveState();
      return { ok: true, result: { goal } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Add a progress check-in or update goal progress/status.
  registerLensAction("mentorship", "goal-checkin", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const goalId = mClean(params.goalId, 64);
      const goal = mList(s.goals, userId).find((g) => g.id === goalId);
      if (!goal) return { ok: false, error: "goal not found" };
      if (params.progress != null) goal.progress = Math.min(100, Math.max(0, Math.round(mNum(params.progress))));
      if (params.status && GOAL_STATUS.includes(params.status)) goal.status = params.status;
      // Goal coherence contract (the lens's one write path carries it):
      // status and progress can never contradict — reaching 100 completes
      // the goal, and marking a goal done SETS its progress to 100, so the
      // header's achieved count and the goal's own progress always agree.
      if (goal.progress >= 100 && goal.status === "active") goal.status = "done";
      if (goal.status === "done") goal.progress = 100;
      const note = mClean(params.note, 600);
      if (note) {
        goal.checkIns.push({ id: mId("ci"), note, progress: goal.progress, at: mNow() });
      }
      goal.updatedAt = mNow();
      saveState();
      return { ok: true, result: { goal } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List goals for the caller with a rollup.
  registerLensAction("mentorship", "goal-list", (ctx, _a, _params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const goals = mList(s.goals, userId).slice().reverse();
      const active = goals.filter((g) => g.status === "active");
      const avgProgress = goals.length
        ? Math.round(goals.reduce((acc, g) => acc + g.progress, 0) / goals.length) : 0;
      return {
        ok: true,
        result: {
          goals,
          count: goals.length,
          active: active.length,
          done: goals.filter((g) => g.status === "done").length,
          avgProgress,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("mentorship", "goal-delete", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const arr = mList(s.goals, userId);
      const i = arr.findIndex((g) => g.id === mClean(params.id || params.goalId, 64));
      if (i < 0) return { ok: false, error: "goal not found" };
      const [removed] = arr.splice(i, 1);
      saveState();
      return { ok: true, result: { deleted: removed.id } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 6. Mentor reviews & ratings ───────────────────────────────────────
  registerLensAction("mentorship", "review-add", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const authorId = mAid(ctx);
      const mentorId = mClean(params.mentorId, 64);
      const rating = Math.min(5, Math.max(1, Math.round(mNum(params.rating))));
      if (!mentorId) return { ok: false, error: "mentorId required" };
      if (!params.rating) return { ok: false, error: "rating (1-5) required" };
      const mentor = s.mentors.get(mentorId);
      if (!mentor) return { ok: false, error: "mentor not found" };
      const review = {
        id: mId("rev"),
        mentorId,
        authorId,
        authorName: mClean(params.authorName, 80) || "Mentee",
        rating,
        comment: mClean(params.comment, 800),
        tags: mArr(params.tags).map((x) => mClean(x, 30)).filter(Boolean).slice(0, 6),
        createdAt: mNow(),
      };
      const reviews = mList(s.reviews, mentorId);
      reviews.push(review);
      mentor.reviewCount = reviews.length;
      mentor.rating = Math.round((reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length) * 10) / 10;
      mentor.updatedAt = mNow();
      saveState();
      return { ok: true, result: { review: presentMentorReview(ctx, authorId, review), mentorRating: mentor.rating, reviewCount: mentor.reviewCount } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List reviews for a mentor with a rating histogram.
  registerLensAction("mentorship", "review-list", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const mentorId = mClean(params.mentorId, 64);
      if (!mentorId) return { ok: false, error: "mentorId required" };
      const reviews = mList(s.reviews, mentorId).slice().reverse();
      const histogram = [1, 2, 3, 4, 5].map((star) => ({
        star, count: reviews.filter((r) => r.rating === star).length,
      }));
      const avg = reviews.length
        ? Math.round((reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length) * 10) / 10 : 0;
      const viewer = mAid(ctx);
      return { ok: true, result: { reviews: reviews.map((r) => presentMentorReview(ctx, viewer, r)), count: reviews.length, avgRating: avg, histogram } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 7. Program admin / cohort reporting ───────────────────────────────
  // Per-user aggregates (goals / sessions / requests) are scoped to the
  // caller — never other accounts' private rows. Directory mentors + cohort
  // stay public (listed directory).
  registerLensAction("mentorship", "program-report", (ctx, _a, _params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      // Program figures (mentors listed, average rating, cohort) leave out
      // QA and harness profiles, or "4 listed · 3.7★" describes probes.
      const mentors = [...s.mentors.values()].filter((m) => !isSampleMentor(m));
      const mineIncoming = mList(s.requests, userId);
      const mineOutgoing = mList(s.requests, `out:${userId}`);
      // Dedupe by id (a request appears in both mentor inbox + mentee outbox).
      const mineById = new Map();
      for (const r of [...mineIncoming, ...mineOutgoing]) {
        if (r && r.id) mineById.set(r.id, r);
      }
      const allRequests = [...mineById.values()];
      const accepted = allRequests.filter((r) => r.status === "accepted").length;
      const declined = allRequests.filter((r) => r.status === "declined").length;
      const pending = allRequests.filter((r) => r.status === "pending").length;
      const resolved = accepted + declined;
      let totalSessions = 0, completedSessions = 0;
      const ratings = [];
      for (const x of s.sessions.values()) {
        if (!x || typeof x !== "object" || Array.isArray(x)) continue;
        if (!sessionVisibleTo(x, userId)) continue;
        totalSessions += 1;
        if (x.status === "completed") completedSessions += 1;
        if (x.rating > 0) ratings.push(x.rating);
      }
      const myGoals = mList(s.goals, userId);
      const totalGoals = myGoals.length;
      const doneGoals = myGoals.filter((g) => g.status === "done").length;
      const ratedMentors = mentors.filter((m) => m.reviewCount > 0);
      const cohort = mentors.map((m) => ({
        mentorId: m.id, name: m.name, skills: m.skills.slice(0, 4),
        menteeCount: m.menteeCount, capacity: m.capacity,
        rating: m.rating, reviewCount: m.reviewCount,
        utilization: m.capacity > 0 ? Math.round((m.menteeCount / m.capacity) * 100) : 0,
      })).sort((a, b) => b.menteeCount - a.menteeCount);
      return {
        ok: true,
        result: {
          mentors: mentors.filter((m) => m.listed).length,
          activeMatches: accepted,
          requests: { total: allRequests.length, accepted, declined, pending },
          matchAcceptanceRate: resolved > 0 ? Math.round((accepted / resolved) * 100) : 0,
          sessions: { total: totalSessions, completed: completedSessions },
          sessionCompletionRate: totalSessions > 0 ? Math.round((completedSessions / totalSessions) * 100) : 0,
          goals: { total: totalGoals, done: doneGoals },
          goalCompletionRate: totalGoals > 0 ? Math.round((doneGoals / totalGoals) * 100) : 0,
          avgSessionRating: ratings.length
            ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : 0,
          avgMentorRating: ratedMentors.length
            ? Math.round((ratedMentors.reduce((a, m) => a + m.rating, 0) / ratedMentors.length) * 10) / 10 : 0,
          ratedMentorCount: ratedMentors.length,
          cohort,
          scope: "caller",
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── 8. Messaging between mentor & mentee ──────────────────────────────
  // Thread key is a sorted pair so both sides converge on the same thread.
  // Responses never expose the raw pair — present an opaque threadKey instead.
  function threadKey(a, b) { return [a, b].sort().join("::"); }
  function presentThreadKey(s, rawKey) {
    if (!rawKey) return null;
    if (!(s.threadPublicKeys instanceof Map)) s.threadPublicKeys = new Map();
    if (!(s.threadKeyByPublic instanceof Map)) s.threadKeyByPublic = new Map();
    if (s.threadPublicKeys.has(rawKey)) return s.threadPublicKeys.get(rawKey);
    const opaque = mId("th");
    s.threadPublicKeys.set(rawKey, opaque);
    s.threadKeyByPublic.set(opaque, rawKey);
    return opaque;
  }

  registerLensAction("mentorship", "message-send", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const fromId = mAid(ctx);
      const toRef = mClean(params.toId, 64);
      const toId = mResolveUserRef(s, toRef, fromId);
      const body = mClean(params.body, 2000);
      if (!toId) return { ok: false, error: "toId required" };
      if (!body) return { ok: false, error: "message body required" };
      const key = threadKey(fromId, toId);
      const thread = mList(s.messages, key);
      const fromName = mClean(params.fromName, 80) || mDisplayName(ctx, fromId, "User") || "User";
      const message = {
        id: mId("msg"), fromId, toId,
        fromName, body, at: mNow(),
      };
      thread.push(message);
      // Ensure opaque ids exist for both parties before presenting.
      mPublicId(s, fromId);
      mPublicId(s, toId);
      saveState();
      return {
        ok: true,
        result: {
          message: presentMessage(message, fromId, s, ctx),
          threadKey: presentThreadKey(s, key),
          partnerId: mPublicId(s, toId),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Fetch a conversation thread between caller and a partner.
  registerLensAction("mentorship", "message-thread", (ctx, _a, params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const partnerRef = mClean(params.partnerId, 64);
      if (!partnerRef) return { ok: false, error: "partnerId required" };
      const partnerId = mResolveUserRef(s, partnerRef, userId);
      const key = threadKey(userId, partnerId);
      const messages = mList(s.messages, key).slice().map((m) => presentMessage(m, userId, s, ctx));
      return {
        ok: true,
        result: {
          messages,
          count: messages.length,
          threadKey: presentThreadKey(s, key),
          partnerId: mPublicId(s, partnerId),
          partnerName: mDisplayName(ctx, partnerId, null),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List all conversation threads the caller participates in.
  registerLensAction("mentorship", "message-inbox", (ctx, _a, _params = {}) => {
    try {
      const s = getMentorshipState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = mAid(ctx);
      const threads = [];
      for (const [key, msgs] of s.messages.entries()) {
        const parts = key.split("::");
        if (!parts.includes(userId) || msgs.length === 0) continue;
        const partnerRaw = parts.find((p) => p !== userId) || parts[0];
        const last = msgs[msgs.length - 1];
        threads.push({
          partnerId: mPublicId(s, partnerRaw),
          partnerName: mDisplayName(ctx, partnerRaw, null) || "Partner",
          threadKey: presentThreadKey(s, key),
          lastMessage: last.body,
          lastFrom: last.fromName,
          lastAt: last.at,
          messageCount: msgs.length,
        });
      }
      threads.sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime());
      saveState();
      return { ok: true, result: { threads, count: threads.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });
}
