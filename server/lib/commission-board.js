/**
 * The Commission Board: someone pins up work they need, someone else picks it up,
 * hands it in and gets an answer.
 *
 * Rewards are not open. Nothing here holds, promises or moves money, and any amount
 * sent to these actions is dropped. Work, files, private notes and disagreements are
 * for the two people involved. Everyone else sees the notice and the questions.
 */
import { createNotification, isBlocked } from "../emergent/social-layer.js";
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { submitReport, REPORT_CATEGORIES } from "./content-moderation.js";
import { documentRow, dropFiles, isRealDate, webAddress } from "./insurance-folder.js";
import { rows } from "./handoff/read.js";
import { actorId, refuseAnonWrite } from "./lens-authz.js";
import { getMediaDTU } from "./media-dtu.js";
import { lookupUserIdentity, resolveUserByHandle } from "./user-identity.js";

export const KINDS = { code: "Code", bug: "Bug fix", security: "Security", design: "Design and art", writing: "Writing", translation: "Translation", music: "Music and sound", video: "Photo and video", research: "Research", hands: "Hands-on", other: "Something else" };
export const LEVELS = { anyone: "No experience needed", some: "Some experience", expert: "A specialist" };
export const SIZES = { hour: "An hour or two", day: "About a day", week: "About a week", longer: "Longer than a week" };
/** What an agreement can lead to. */
export const OUTCOMES = { carry_on: "Carry on with the work", finish: "Call it finished", reopen: "Put it back on the board", close: "Take it down" };
const LIVE = ["open", "claimed", "in_review"];
const MOST_POSTED = 25, MOST_CLAIMED = 5, QUIET_DAYS = 7, DAY = 86_400_000;

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const at = () => new Date().toISOString();
const newId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const done = (result) => ({ ok: true, result });
const fail = (error, more) => ({ ok: false, error, ...more });
const state = () => globalThis._concordSTATE;
const save = () => { try { globalThis._concordSaveStateDebounced?.(); } catch { /* the next change saves */ } };
const zoneOf = (v) => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: String(v) }).resolvedOptions().timeZone; } catch { return "UTC"; } };
/** Today where the poster is, so a date runs to the end of their day. */
const todayIn = (tz, ms = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
const dayName = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

function commissions() {
  const S = state(); if (!S) return null;
  if (!S.bountiesLens) S.bountiesLens = {};
  if (!(S.bountiesLens.commissions instanceof Map)) S.bountiesLens.commissions = new Map();
  return S.bountiesLens.commissions;
}
/** Each person's unposted notices: private to them, never on the board. */
function drafts() {
  const S = state(); if (!S) return null;
  if (!S.bountiesLens) S.bountiesLens = {};
  if (!(S.bountiesLens.drafts instanceof Map)) S.bountiesLens.drafts = new Map();
  return S.bountiesLens.drafts;
}
export const MOST_DRAFTS = 20;
const DRAFT_TEXT = { title: 120, brief: 6000, kind: 20, level: 20, size: 20, due: 10, links: 2000, steps: 2000, seenBy: 10, invite: 600, pick: 10 };
export const late = (c, ms) => Boolean(c.due) && LIVE.includes(c.status) && c.due < todayIn(c.tz, ms);
const openDispute = (c) => c.disputes.find((d) => d.status === "open") || null;
const isParty = (c, u) => c.posterId === u || c.workerId === u;
const otherOf = (c, u) => (c.posterId === u ? c.workerId : c.posterId);

/** Off the board: a moderator took it down, or three different people reported it and nobody has looked yet. */
function heldBack(c) {
  if (c.held) return true;
  const who = new Set();
  for (const r of state()?._moderation?.reports?.values?.() || []) if (r.contentId === c.id && ["pending", "escalated"].includes(r.status) && r.reporterId !== "system") who.add(r.reporterId);
  return who.size >= 3;
}
function canSee(c, u) {
  if (isParty(c, u)) return true;
  if (c.status === "cancelled" || heldBack(c) || isBlocked(state(), c.posterId, u)) return false;
  if (c.seenBy === "everyone") return true;
  // "members": anyone signed in to Concord, never a visitor without an account
  if (c.seenBy === "members") return Boolean(u) && !["anon", "anonymous", "guest"].includes(String(u).toLowerCase());
  return c.invited.includes(u);
}

/** Reads the parts of a commission a person can write. Only what was sent is returned. */
function readForm(p, was) {
  const out = {};
  if (p.title !== undefined || !was) { out.title = text(p.title, 120); if (out.title.length < 4) return { error: "Say what you need in a few words." }; }
  if (p.brief !== undefined || !was) { out.brief = text(p.brief, 6000); if (out.brief.length < 12) return { error: "Describe the work, so someone can tell if they can do it." }; }
  for (const [key, list, fallback] of [["kind", KINDS, "other"], ["level", LEVELS, "anyone"], ["size", SIZES, null]]) {
    if (p[key] === undefined && was) continue;
    const v = text(p[key], 20);
    if (v && !Object.hasOwn(list, v)) return { error: `Choose one of: ${Object.keys(list).join(", ")}.` };
    out[key] = v || fallback;
  }
  if (p.tz !== undefined || !was) out.tz = zoneOf(p.tz || "UTC");
  if (p.due !== undefined || !was) {
    out.due = text(p.due, 10) || null;
    if (out.due && !isRealDate(out.due)) return { error: "That is not a real date." };
    if (out.due && out.due !== was?.due && out.due < todayIn(out.tz || was?.tz || "UTC")) return { error: "The date has already passed. Pick today or later." };
  }
  if (p.links !== undefined || !was) {
    out.links = [];
    for (const raw of (Array.isArray(p.links) ? p.links : []).slice(0, 6)) {
      const web = webAddress(typeof raw === "string" ? raw : raw?.url);
      if (web.error) return { error: web.error };
      if (web.url) out.links.push(web.url);
    }
  }
  if (p.pick !== undefined || !was) out.pick = p.pick === "ask" ? "ask" : "first";
  // A new notice is seen by signed-in members unless the poster chooses the open web or an invite list.
  if (p.seenBy !== undefined || !was) out.seenBy = p.seenBy === "invited" || p.seenBy === "everyone" ? p.seenBy : "members";
  return { out };
}
const step = (raw) => ({ id: newId("step"), title: text(typeof raw === "string" ? raw : raw?.title, 160), status: "open", at: null });

function readAdvisory(raw) {
  if (!raw) return { advisory: null };
  const id = text(raw.id || raw.ghsaId, 40), url = text(raw.url, 400), published = text(raw.publishedAt, 40);
  if (!/^GHSA(-[a-z0-9]{4}){3}$/i.test(id) || !/^https:\/\/github\.com\/advisories\//.test(url) || Number.isNaN(Date.parse(published))) return { error: "That is not a published GitHub advisory." };
  return { advisory: { id, url, publishedAt: published } };
}

/** Names for one reading of the board, looked up once each. */
function namer(ctx) {
  const db = ctx?.db || state()?.db || null, known = new Map();
  return (u) => { if (!u) return null; if (!known.has(u)) known.set(u, lookupUserIdentity(db, u).displayName || "Someone who left"); return known.get(u); };
}
const finishedBy = (all, u) => all.filter((c) => c.status === "finished" && c.workerId === u && c.seenBy !== "invited").length;
const fileView = (f) => ({ id: f.id, name: f.file.name, mime: f.file.mime, size: f.file.size, url: `/api/media/${encodeURIComponent(f.file.mediaId)}/stream` });

function view(c, u, name, all) {
  const party = isParty(c, u), fight = party ? openDispute(c) : null, role = c.posterId === u ? "poster" : c.workerId === u ? "worker" : null;
  const words = (m) => ({ id: m.id, name: name(m.userId), mine: m.userId === u, fromPoster: m.userId === c.posterId, body: m.body, at: m.at });
  return {
    id: c.id, title: c.title, brief: c.brief, kind: c.kind, kindName: KINDS[c.kind], level: c.level, levelName: LEVELS[c.level], size: c.size, sizeName: SIZES[c.size] || null,
    status: c.status, late: late(c), due: c.due, tz: c.tz, links: c.links, pick: c.pick, seenBy: c.seenBy, advisory: c.advisory, role,
    poster: name(c.posterId), worker: name(c.workerId), workerFinished: c.workerId ? finishedBy(all, c.workerId) : 0, claimedAt: c.claimedAt, finishedAt: c.finishedAt, thanks: c.thanks, createdAt: c.createdAt, updatedAt: c.updatedAt,
    steps: c.steps.map((s) => ({ id: s.id, title: s.title, status: s.status })), questions: c.said.filter((m) => !m.private).map(words), versions: c.work.length,
    asks: role === "poster" ? c.asks.map((a) => ({ id: a.id, name: name(a.userId), note: a.note, finished: finishedBy(all, a.userId), at: a.at })) : [], asked: c.asks.some((a) => a.userId === u),
    invited: role === "poster" ? c.invited.map((x) => name(x)) : [], hidden: role === "poster" && heldBack(c),
    ...(party ? {
      claimNote: c.claimNote, files: c.files.map(fileView), notes: c.said.filter((m) => m.private).map(words),
      work: c.work.map((w) => ({ id: w.id, version: w.version, name: name(w.userId), summary: w.summary, link: w.link, commit: w.commit, files: w.files.map(fileView), status: w.status, answer: w.answer, late: w.late, at: w.at })),
      disputes: c.disputes.map((d) => ({ id: d.id, status: d.status, mine: d.userId === u, by: name(d.userId), said: d.said.map(words), offer: d.offer ? { mine: d.offer.userId === u, by: name(d.offer.userId), words: d.offer.words, then: d.offer.then, thenName: OUTCOMES[d.offer.then] } : null, agreed: d.agreed, at: d.at, endedAt: d.endedAt })),
      disputed: Boolean(fight), history: c.history.map((h) => ({ text: h.text, name: name(h.userId), at: h.at })),
      task: c.made.projects?.[u] || null, inCalendar: Boolean(c.made.calendar?.[u]),
    } : { files: [], notes: [], work: [], disputes: [], disputed: false, history: [], claimNote: null, task: null, inCalendar: false }),
  };
}

/** The one thing on this person's own work that is waiting for them, most urgent first. */
function nextFor(rows) {
  const of = (fn) => rows.find(fn);
  const pick = (c, label) => (c ? { id: c.id, label: `${label}: ${c.title}` } : null);
  const waiting = (c) => c.status === "in_review" && c.role === "poster" && !c.disputed;
  return pick(of((c) => c.disputes.some((d) => d.status === "open" && d.offer && !d.offer.mine)), "Answer the offer to settle") || pick(of(waiting), "Look at the work handed in")
    || pick(of((c) => c.role === "poster" && c.status === "open" && c.asks.length), "Choose who does it") || pick(of((c) => c.role === "worker" && c.status === "claimed" && c.work.at(-1)?.status === "changes"), "Changes were asked for")
    || pick(of((c) => c.role === "poster" && c.status === "claimed" && c.steps.some((s) => s.status === "ready")), "Check a milestone") || pick(of((c) => c.role === "poster" && c.status === "open" && c.late), "Give it a new date")
    || pick(of((c) => c.role === "worker" && c.status === "claimed" && c.late), "Past its date");
}

/** Rings someone's bell. The name of whoever did it is shown in front of the words, and pressing it opens the commission. */
const tell = (c, userId, from, content) => { if (!userId || userId === from) return; try { createNotification(state(), { userId, type: "commission", fromUserId: from, postId: c.id, content }); } catch { /* the board still shows it */ } };
const log = (c, u, words) => { c.updatedAt = at(); c.history.push({ userId: u, text: words, at: c.updatedAt }); if (c.history.length > 200) c.history.shift(); };

/** Lets the other person open a file its owner attached. The file stays private to everyone else. */
function shareFiles(files, userId, on = true) {
  for (const f of files) {
    const got = getMediaDTU(state(), f.file.mediaId); if (!got.ok) continue;
    const list = new Set(got.mediaDTU.licensedUserIds || []);
    if (on) list.add(userId); else list.delete(userId);
    got.mediaDTU.licensedUserIds = [...list];
  }
}
function readFiles(ids, u) {
  const files = [];
  for (const mediaId of [...new Set(Array.isArray(ids) ? ids.map(String) : [])].slice(0, 8)) {
    const row = documentRow({ title: "File", mediaId }, u, "commission", newId("file"));
    if (row.error) return { error: row.error };
    files.push(row.doc);
  }
  return { files };
}

const callAs = async (ctx, userId, domain, action, input) => {
  const fn = (ctx?.lensActions || globalThis.__concordLensActions)?.get?.(`${domain}.${action}`);
  if (typeof fn !== "function") return { ok: false };
  try { return await fn({ ...ctx, actor: { userId }, userId }, { id: null, domain, title: "", data: {}, meta: {} }, input); } catch { return { ok: false }; }
};
const TASK_STATUS = { open: "todo", claimed: "in_progress", in_review: "in_review", finished: "done", cancelled: "todo" };
const taskFields = (c) => ({ title: c.title, dueDate: c.due || "", status: TASK_STATUS[c.status], description: `${c.brief}\n\nFrom the Commission Board.${c.status === "cancelled" ? " It was taken down there." : ""}`.slice(0, 4000) });
const eventFields = (c) => ({ title: `Due: ${c.title}`, start: `${c.due}T00:00:00.000Z`, end: `${c.due}T00:00:00.000Z`, allDay: true, description: c.brief.slice(0, 1500) });
/** Tasks and calendar days someone made from this commission keep up with it. */
async function follow(ctx, c) {
  for (const [u, t] of Object.entries(c.made.projects || {})) {
    const r = await callAs(ctx, u, "projects", "task-update", { id: t.id, ...taskFields(c) });
    if (!r?.ok && /not found/.test(String(r?.error))) delete c.made.projects[u];
  }
  for (const [u, id] of Object.entries(c.made.calendar || {})) {
    if (!c.due || !LIVE.includes(c.status) || !isParty(c, u)) { await callAs(ctx, u, "calendar", "events-delete", { id }); delete c.made.calendar[u]; }
    else if (!(await callAs(ctx, u, "calendar", "events-update", { id, ...eventFields(c) }))?.ok) delete c.made.calendar[u];
  }
}

function letGo(c) {
  shareFiles(c.files, c.workerId, false);
  Object.assign(c, { workerId: null, claimedAt: null, claimNote: null, status: "open", nudged: null });
  for (const s of c.steps) if (s.status === "ready") s.status = "open";
}
function take(c, u, note) {
  Object.assign(c, { workerId: u, claimedAt: at(), claimNote: note || null, status: "claimed", asks: [], nudged: null });
  shareFiles(c.files, u);
}

export function registerCommissionActions(register) {
  /** Opens a commission the person may see. `who` limits it to the poster, the worker or either. */
  const on = (who, fn) => async (ctx, _a, params = {}) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    const map = commissions(); if (!map) return fail("The board could not be opened. Try again.");
    const u = ctx?.actor?.userId || ctx?.userId, c = map.get(text(params.id || params.commissionId, 64));
    if (!c || !canSee(c, u)) return fail("That commission is not on the board.");
    const role = c.posterId === u ? "poster" : c.workerId === u ? "worker" : null;
    if (who === "poster" && role !== "poster") return fail("Only the person who posted this can do that.");
    if (who === "worker" && role !== "worker") return fail("Only the person doing this work can do that.");
    if (who === "party" && !role) return fail("Only the two people on this commission can do that.");
    const name = namer(ctx);
    const r = await fn(c, u, params, { ctx, role, name, map });
    if (r?.ok === false) return r;
    await follow(ctx, c); save();
    return done({ ...(r || {}), commission: map.has(c.id) ? view(c, u, name, [...map.values()]) : null });
  };
  const signedIn = (fn) => async (ctx, _a, params = {}) => { const no = refuseAnonWrite(ctx); if (no) return no; const map = commissions(); return map ? fn(map, ctx?.actor?.userId || ctx?.userId, params, ctx) : fail("The board could not be opened. Try again."); };
  const quarrel = (c) => (openDispute(c) ? fail("Settle the disagreement first.") : null);

  // A visitor without an account may look: only commissions whose poster chose "Everyone" (docs/audits/GUEST_READ_AUDIT.md).
  register("bounties", "board-state", (ctx) => {
    const map = commissions(); if (!map) return fail("The board could not be opened. Try again.");
    const u = actorId(ctx) || "anon", name = namer(ctx), all = [...map.values()];
    const seen = all.filter((c) => canSee(c, u) && (isParty(c, u) || c.status !== "open" || !late(c))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const old = seen.filter((c) => c.status === "finished" && !isParty(c, u)).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)).slice(60);
    const rows = seen.filter((c) => !old.includes(c)).slice(0, 400).map((c) => view(c, u, name, all));
    return done({ commissions: rows, next: nextFor(rows.filter((c) => c.role)), signedIn: u !== "anon", kinds: KINDS, levels: LEVELS, sizes: SIZES, outcomes: OUTCOMES, rewardsOpen: false });
  }, { guestRead: true });

  /** A short list for finding work, by words, kind and level. */
  register("bounties", "board-find", (ctx, _a, p = {}) => {
    const map = commissions(); if (!map) return fail("The board could not be opened. Try again.");
    const u = actorId(ctx) || "anon", name = namer(ctx), words = text(p.query, 100).toLowerCase().split(/\s+/).filter(Boolean);
    const rows = [...map.values()].filter((c) => c.status === "open" && !late(c) && canSee(c, u) && (!p.kind || c.kind === p.kind) && (!p.level || c.level === p.level) && words.every((w) => `${c.title} ${c.brief} ${KINDS[c.kind]}`.toLowerCase().includes(w)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return done({ total: rows.length, commissions: rows.slice(0, 25).map((c) => ({ id: c.id, title: c.title, brief: c.brief.slice(0, 400), kind: KINDS[c.kind], level: LEVELS[c.level], size: SIZES[c.size] || null, due: c.due, poster: name(c.posterId), mine: c.posterId === u, choosesWho: c.pick === "ask" })) });
  });
  register("bounties", "board-get", (ctx, _a, p = {}) => {
    const map = commissions(), u = actorId(ctx) || "anon", c = map?.get(text(p.id || p.commissionId, 64));
    return c && canSee(c, u) ? done({ commission: view(c, u, namer(ctx), [...map.values()]) }) : fail("That commission is not on the board.");
  });

  register("bounties", "board-create", signedIn(async (map, u, p, ctx) => {
    const form = readForm(p, null); if (form.error) return fail(form.error);
    const adv = readAdvisory(p.advisory); if (adv.error) return fail(adv.error);
    const mine = [...map.values()].filter((c) => c.posterId === u && LIVE.includes(c.status));
    if (mine.length >= MOST_POSTED) return fail(`You have ${MOST_POSTED} commissions up, which is the most at once. Finish or take one down first.`);
    const twin = mine.find((c) => c.title.toLowerCase() === form.out.title.toLowerCase());
    if (twin && p.confirmDuplicate !== true) return fail(`You already have “${twin.title}” on the board.`, { code: "duplicate", id: twin.id });
    const invited = invite(ctx, u, [], p.invite); if (invited.error) return fail(invited.error);
    if (form.out.seenBy === "invited" && !invited.list.length) return fail("Say who can see this, or let everyone see it.");
    const files = readFiles(p.mediaIds, u); if (files.error) return fail(files.error);
    const c = { id: newId("com"), posterId: u, workerId: null, status: "open", ...form.out, advisory: adv.advisory, invited: invited.list, files: files.files, steps: (Array.isArray(p.steps) ? p.steps : []).slice(0, 12).map(step).filter((s) => s.title), asks: [], said: [], work: [], disputes: [], history: [], made: {}, claimedAt: null, claimNote: null, finishedAt: null, thanks: null, createdAt: at() };
    log(c, u, "posted this"); map.set(c.id, c); save();
    const name = namer(ctx); for (const x of c.invited) tell(c, x, u, `invited you to a commission: “${c.title}”. Open Bounties to read it.`);
    return done({ commission: view(c, u, name, [...map.values()]) });
  }));

  // Drafts: a notice saved before deciding who sees it. Kept as the person typed it, private to them,
  // and checked by the same rules as any notice only when it is posted with board-create.
  register("bounties", "board-draft-save", signedIn(async (_map, u, p) => {
    const all = drafts(); if (!all) return fail("The board could not be opened. Try again.");
    const mine = all.get(u) || [];
    const form = Object.fromEntries(Object.entries(DRAFT_TEXT).map(([k, n]) => [k, text(p[k], n)]));
    if (!form.title && !form.brief) return fail("Write a title or a description first, so there is something to keep.");
    const id = text(p.draftId, 64), at_ = at();
    const was = id ? mine.find((d) => d.id === id) : null;
    if (id && !was) return fail("That draft is not yours or was deleted.");
    if (!was && mine.length >= MOST_DRAFTS) return fail(`You have ${MOST_DRAFTS} drafts, which is the most. Post or delete one first.`);
    const d = was ? Object.assign(was, { form, savedAt: at_ }) : { id: newId("drf"), form, savedAt: at_ };
    if (!was) mine.unshift(d);
    all.set(u, mine); save();
    return done({ draft: d });
  }));
  register("bounties", "board-drafts", signedIn(async (_map, u) => done({ drafts: drafts()?.get(u) || [] })));
  register("bounties", "board-draft-delete", signedIn(async (_map, u, p) => {
    const all = drafts(); const mine = all?.get(u) || [];
    const id = text(p.draftId, 64), left = mine.filter((d) => d.id !== id);
    if (left.length === mine.length) return fail("That draft is not yours or was deleted.");
    all.set(u, left); save();
    return done({ deleted: id });
  }));

  /** Turns usernames into people. Someone who blocked the poster reads the same as nobody. */
  function invite(ctx, u, have, names) {
    const list = [...have], added = [];
    for (const raw of (Array.isArray(names) ? names : String(names ?? "").split(",")).map((x) => text(x, 60).replace(/^@/, "")).filter(Boolean).slice(0, 20)) {
      const who = resolveUserByHandle(ctx?.db || state()?.db, raw);
      if (!who?.userId || isBlocked(state(), u, who.userId)) return { error: `Nobody on Concord goes by ${raw}.` };
      if (who.userId !== u && !list.includes(who.userId)) { list.push(who.userId); added.push(who.userId); }
    }
    return list.length > 50 ? { error: "Fifty people is the most you can invite." } : { list, added };
  }
  register("bounties", "board-invite", on("poster", (c, u, p, { ctx }) => {
    const r = invite(ctx, u, c.invited, p.invite); if (r.error) return fail(r.error);
    if (!r.added.length) return fail("Type the username of someone who is not on the list yet.");
    c.invited = r.list; for (const x of r.added) tell(c, x, u, `invited you to a commission: “${c.title}”. Open Bounties to read it.`);
    log(c, u, "invited someone");
  }));
  register("bounties", "board-uninvite", on("poster", (c, u, p, { name }) => {
    const who = c.invited.find((x) => name(x) === text(p.name, 80));
    if (!who) return fail("That person is not on the list.");
    if (who === c.workerId) return fail("They are doing this work. Take it back first.");
    c.invited = c.invited.filter((x) => x !== who); c.asks = c.asks.filter((a) => a.userId !== who); log(c, u, "took someone off the list");
  }));

  register("bounties", "board-update", on("poster", (c, u, p) => {
    if (!LIVE.includes(c.status)) return fail("This commission is over. Post it again to change it.");
    // Once someone has picked it up, only the date can move: they agreed to the rest.
    const sent = c.workerId ? { due: p.due, tz: p.tz } : p;
    if (c.workerId && ["title", "brief", "kind", "level", "size", "links", "seenBy", "pick"].some((k) => p[k] !== undefined && JSON.stringify(p[k]) !== JSON.stringify(c[k]))) return fail("Someone is doing this work. You can still move the date.");
    const form = readForm(sent, c); if (form.error) return fail(form.error);
    if (form.out.seenBy === "invited" && !c.invited.length) return fail("Invite someone first, or nobody could see it.");
    const moved = form.out.due !== undefined && form.out.due !== c.due;
    Object.assign(c, form.out); if (c.pick === "first") c.asks = [];
    if (moved) { c.nudged = null; tell(c, c.workerId, u, c.due ? `moved “${c.title}” to ${dayName(c.due)}.` : `took the date off “${c.title}”.`); }
    log(c, u, moved ? (c.due ? `moved the date to ${dayName(c.due)}` : "took the date off") : "changed the notice");
  }));
  register("bounties", "board-files", on("poster", (c, u, p) => {
    if (p.removeId) {
      const f = c.files.find((x) => x.id === p.removeId); if (!f) return fail("That file is not here.");
      dropFiles([f], u); c.files = c.files.filter((x) => x !== f); return log(c, u, `removed ${f.file.name}`);
    }
    const r = readFiles(p.mediaIds, u); if (r.error) return fail(r.error);
    if (!r.files.length) return fail("Choose a file.");
    if (c.files.length + r.files.length > 12) return fail("Twelve files is the most one commission holds.");
    c.files.push(...r.files); if (c.workerId) { shareFiles(r.files, c.workerId); tell(c, c.workerId, u, `added a file to “${c.title}”.`); }
    log(c, u, "added a file");
  }));
  register("bounties", "board-cancel", on("poster", (c, u) => {
    if (!LIVE.includes(c.status)) return fail("This commission is already over.");
    const no = quarrel(c); if (no) return no;
    for (const x of [c.workerId, ...c.asks.map((a) => a.userId)]) tell(c, x, u, `took down “${c.title}”.`);
    c.status = "cancelled"; c.asks = []; log(c, u, "took this down");
  }));
  register("bounties", "board-delete", on("poster", (c, u, _p, { map }) => {
    if (c.status !== "cancelled" && !(c.status === "open" && !c.work.length && !c.asks.length)) return fail("Take it down first.");
    if (c.work.length) return fail("Someone handed in work here, so the record stays for both of you.");
    dropFiles(c.files, u); c.files = []; map.delete(c.id);
    c.status = "cancelled";
  }));

  register("bounties", "board-claim", on(null, (c, u, p, { role, map }) => {
    if (role === "poster") return fail("You posted this one. Someone else has to pick it up.");
    if (role === "worker") return fail("You already picked this one up.");
    if (c.status !== "open") return fail(c.workerId ? "Someone else picked this up first." : "This one is not open any more.", { code: "already_claimed" });
    if (late(c)) return fail("The date for this one has passed.");
    if ([...map.values()].filter((x) => x.workerId === u && ["claimed", "in_review"].includes(x.status)).length >= MOST_CLAIMED) return fail(`You have ${MOST_CLAIMED} commissions going, which is the most at once. Hand one in or give one back first.`);
    const note = text(p.note, 800);
    if (c.pick === "ask") {
      if (c.asks.some((a) => a.userId === u)) return fail("You already asked. The poster has not chosen yet.");
      if (note.length < 8) return fail("Say how you would do it, so the poster can choose.");
      if (c.asks.length >= 50) return fail("Fifty people have asked already. Try another one.");
      c.asks.push({ id: newId("ask"), userId: u, note, at: at() }); tell(c, c.posterId, u, `asked to do “${c.title}”.`); log(c, u, "asked to do this");
      return { asked: true };
    }
    take(c, u, note); tell(c, c.posterId, u, `picked up “${c.title}”.`); log(c, u, "picked this up");
  }));
  register("bounties", "board-unask", on(null, (c, u) => { if (!c.asks.some((a) => a.userId === u)) return fail("You have not asked for this one."); c.asks = c.asks.filter((a) => a.userId !== u); log(c, u, "took back their offer"); }));
  register("bounties", "board-choose", on("poster", (c, u, p, { name }) => {
    const ask = c.asks.find((a) => a.id === p.askId); if (!ask || c.status !== "open") return fail("They are not waiting any more.");
    const rest = c.asks.filter((a) => a !== ask);
    take(c, ask.userId, ask.note); tell(c, ask.userId, u, `chose you for “${c.title}”. Open Bounties to start.`); for (const a of rest) tell(c, a.userId, u, `chose someone else for “${c.title}”.`);
    log(c, u, `chose ${name(ask.userId)}`);
  }));
  register("bounties", "board-release", on("party", (c, u, p, { role }) => {
    if (!["claimed", "in_review"].includes(c.status)) return fail("Nobody is doing this one now.");
    const no = quarrel(c); if (no) return no;
    const why = text(p.reason, 600); if (role === "poster" && why.length < 4) return fail("Tell them why you are taking it back.");
    if (role === "poster" && c.status === "in_review") return fail("Answer the work they handed in first.");
    const other = otherOf(c, u); for (const w of c.work) if (w.status === "waiting") w.status = "withdrawn";
    letGo(c); tell(c, other, u, role === "poster" ? `took back “${c.title}”: ${why}` : `gave back “${c.title}”. It is open again.${why ? ` ${why}` : ""}`);
    log(c, u, role === "poster" ? `took it back: ${why}` : `gave it back${why ? `: ${why}` : ""}`);
  }));

  register("bounties", "board-milestone-add", on("poster", (c, u, p) => {
    if (!LIVE.includes(c.status)) return fail("This commission is over.");
    const s = step(p); if (s.title.length < 2) return fail("Name the milestone.");
    if (c.steps.length >= 12) return fail("Twelve milestones is the most.");
    c.steps.push(s); tell(c, c.workerId, u, `added a milestone to “${c.title}”: ${s.title}`); log(c, u, `added the milestone “${s.title}”`);
  }));
  register("bounties", "board-milestone-set", on("party", (c, u, p, { role }) => {
    const s = c.steps.find((x) => x.id === p.milestoneId); if (!s) return fail("That milestone is not here.");
    if (!["claimed", "in_review"].includes(c.status)) return fail("Milestones move while someone is doing the work.");
    const to = text(p.status, 12);
    if (role === "worker" ? !["ready", "open"].includes(to) || s.status === "confirmed" : !["confirmed", "open"].includes(to)) return fail(role === "worker" ? "You can say it is ready. The poster confirms it." : "Choose confirmed or not yet.");
    if (s.status === to) return;
    s.status = to; s.at = at();
    const words = { ready: "is ready to check", confirmed: "is confirmed", open: "is not done yet" }[to];
    tell(c, otherOf(c, u), u, `said “${s.title}” ${words}, on “${c.title}”.`); log(c, u, `said “${s.title}” ${words}`);
  }));
  register("bounties", "board-milestone-delete", on("poster", (c, u, p) => {
    const s = c.steps.find((x) => x.id === p.milestoneId); if (!s) return fail("That milestone is not here.");
    if (s.status === "confirmed") return fail("You confirmed this one, so it stays on the record.");
    c.steps = c.steps.filter((x) => x !== s); log(c, u, `removed the milestone “${s.title}”`);
  }));

  register("bounties", "board-submit", on("worker", (c, u, p) => {
    if (!["claimed", "in_review"].includes(c.status)) return fail("This commission is over.");
    const no = quarrel(c); if (no) return no;
    const summary = text(p.summary, 2000); if (summary.length < 8) return fail("Say what you did, in a sentence or more.");
    const web = webAddress(p.link); if (web.error) return fail(web.error);
    const commit = text(p.commit, 64); if (commit && !/^[a-f0-9]{7,64}$/i.test(commit)) return fail("A commit is 7 to 64 letters a to f and numbers.");
    const files = readFiles(p.mediaIds, u); if (files.error) return fail(files.error);
    if (c.work.length >= 40) return fail("Forty versions is the most one commission holds.");
    for (const w of c.work) if (w.status === "waiting") w.status = "replaced";
    c.work.push({ id: newId("work"), userId: u, version: c.work.length + 1, summary, link: web.url, commit: commit || null, files: files.files, status: "waiting", answer: null, late: late(c), at: at() });
    shareFiles(files.files, c.posterId); c.status = "in_review";
    tell(c, c.posterId, u, `handed in “${c.title}”. Open Bounties to look at it.`); log(c, u, `handed in version ${c.work.length}`);
  }));
  register("bounties", "board-review", on("poster", (c, u, p) => {
    const w = c.work.find((x) => x.id === p.workId); if (!w || w.status !== "waiting" || c.status !== "in_review") return fail("There is nothing waiting for an answer there.");
    const no = quarrel(c); if (no) return no;
    const words = text(p.words, 2000);
    if (p.decision === "accept") {
      w.status = "accepted"; Object.assign(c, { status: "finished", finishedAt: at(), thanks: words || null });
      tell(c, c.workerId, u, `accepted your work on “${c.title}”.${words ? ` ${words}` : ""}`); return log(c, u, "accepted the work");
    }
    if (p.decision !== "changes") return fail("Choose accept or changes.");
    if (words.length < 4) return fail("Say what needs to change.");
    w.status = "changes"; w.answer = words; c.status = "claimed"; c.nudged = null;
    tell(c, c.workerId, u, `asked for changes on “${c.title}”: ${words}`); log(c, u, "asked for changes");
  }));

  register("bounties", "board-say", on(null, (c, u, p, { role }) => {
    const body = text(p.body, 1500); if (body.length < 2) return fail("Write something first.");
    const priv = p.private === true;
    if (priv && (!role || !c.workerId)) return fail("Private notes are between the poster and the person doing the work.");
    if (!priv && c.status === "cancelled") return fail("This commission is over.");
    if (c.said.length >= 400) return fail("This conversation is full.");
    if (c.said.filter((m) => m.userId === u && Date.now() - Date.parse(m.at) < 60_000).length >= 6) return fail("Give people a minute to read, then write again.");
    const to = priv ? [otherOf(c, u)] : role === "poster" ? [...new Set([c.workerId, ...c.said.filter((m) => !m.private).map((m) => m.userId)])].slice(0, 20) : [c.posterId];
    c.said.push({ id: newId("say"), userId: u, body, private: priv, at: at() }); c.updatedAt = at();
    for (const x of to) tell(c, x, u, `${priv ? "wrote to you" : role === "poster" ? "answered" : "asked"} about “${c.title}”: ${body.slice(0, 160)}`);
  }));
  register("bounties", "board-unsay", on(null, (c, u, p) => { const m = c.said.find((x) => x.id === p.messageId && (x.userId === u || (c.posterId === u && !x.private))); if (!m) return fail("You can only remove your own words."); c.said = c.said.filter((x) => x !== m); }));

  register("bounties", "board-dispute-open", on("party", (c, u, p) => {
    if (!c.workerId) return fail("There is nobody on the other side yet.");
    if (openDispute(c)) return fail("There is already a disagreement open here.");
    const body = text(p.reason, 2000); if (body.length < 10) return fail("Say what happened, in a sentence or more.");
    c.disputes.push({ id: newId("dis"), userId: u, status: "open", said: [{ id: newId("say"), userId: u, body, at: at() }], offer: null, agreed: null, at: at(), endedAt: null });
    tell(c, otherOf(c, u), u, `opened a disagreement on “${c.title}”. Open Bounties to answer.`); log(c, u, "opened a disagreement");
  }));
  const dispute = (fn) => on("party", (c, u, p, more) => { const d = openDispute(c); return d ? fn(c, d, u, p, more) : fail("There is no open disagreement here."); });
  register("bounties", "board-dispute-say", dispute((c, d, u, p) => { const body = text(p.body, 2000); if (body.length < 2) return fail("Write something first."); if (d.said.length >= 200) return fail("This conversation is full."); d.said.push({ id: newId("say"), userId: u, body, at: at() }); tell(c, otherOf(c, u), u, `answered in the disagreement on “${c.title}”.`); }));
  register("bounties", "board-dispute-offer", dispute((c, d, u, p) => {
    const words = text(p.words, 1000), then = text(p.then, 20);
    if (words.length < 6) return fail("Write down what you would both agree to.");
    if (!Object.hasOwn(OUTCOMES, then)) return fail("Choose what happens next.");
    d.offer = { userId: u, words, then, at: at() }; tell(c, otherOf(c, u), u, `offered a way to settle “${c.title}”. It counts only if you agree.`); log(c, u, "offered a way to settle");
  }));
  register("bounties", "board-dispute-agree", dispute((c, d, u) => {
    if (!d.offer) return fail("Nobody has offered a way to settle yet.");
    if (d.offer.userId === u) return fail("The other person has to agree to your offer.");
    const { words, then } = d.offer, other = otherOf(c, u);
    Object.assign(d, { status: "settled", agreed: { words, then, thenName: OUTCOMES[then] }, endedAt: at() });
    if (then === "finish") { for (const w of c.work) if (w.status === "waiting") w.status = "accepted"; Object.assign(c, { status: "finished", finishedAt: at() }); }
    if (then === "reopen") { for (const w of c.work) if (w.status === "waiting") w.status = "withdrawn"; }
    if (then === "close") c.status = "cancelled";
    log(c, u, `agreed: ${words} (${OUTCOMES[then].toLowerCase()})`); tell(c, other, u, `agreed to settle “${c.title}”.`);
    if (then === "reopen") letGo(c);
  }));
  register("bounties", "board-dispute-withdraw", dispute((c, d, u) => { if (d.userId !== u) return fail("Only the person who opened it can drop it."); Object.assign(d, { status: "dropped", endedAt: at() }); tell(c, otherOf(c, u), u, `dropped the disagreement on “${c.title}”.`); log(c, u, "dropped the disagreement"); }));

  register("bounties", "board-report", on(null, (c, u, p, { role }) => {
    if (role === "poster") return fail("This is your own notice.");
    if (!REPORT_CATEGORIES.includes(p.category)) return fail("Choose what is wrong with it.");
    const reason = text(p.reason, 1000); if (reason.length < 5) return fail("Say what is wrong in a few words.");
    const r = submitReport(state(), { reporterId: u, contentId: c.id, contentType: "commission", category: p.category, reason });
    return r.ok ? { reported: true } : fail(r.error);
  }));

  register("bounties", "board-send-to-projects", on("party", async (c, u, p, { ctx }) => {
    c.made.projects ||= {};
    if (p.remove === true) { if (c.made.projects[u]) await callAs(ctx, u, "projects", "task-delete", { id: c.made.projects[u].id }); delete c.made.projects[u]; return; }
    // Deleted over there, so it can be sent again.
    const tasks = state().projectsLens?.tasks;
    if (c.made.projects[u] && tasks instanceof Map && !(tasks.get(u) || []).some?.((t) => t.id === c.made.projects[u].id)) delete c.made.projects[u];
    if (c.made.projects[u]) return { task: c.made.projects[u], again: true };
    const list = await callAs(ctx, u, "projects", "project-list", {});
    let project = (list?.result?.projects || []).find((x) => x.name === "Commissions" && !x.archived);
    if (!project) { const made = await callAs(ctx, u, "projects", "project-create", { name: "Commissions", description: "Work from the Commission Board." }); project = made?.result?.project; }
    const r = project && await callAs(ctx, u, "projects", "task-create", { projectId: project.id, ...taskFields(c), ...(c.due && c.due >= todayIn("UTC") ? {} : { dueDate: "" }), labels: ["commission", KINDS[c.kind]] });
    if (!r?.ok) return fail(r?.error || "Projects did not take it. Try again.");
    const t = r.result.task; c.made.projects[u] = { id: t.id, ref: t.ref, project: project.name };
    return { task: c.made.projects[u], again: false };
  }));
  register("bounties", "board-to-calendar", on("party", async (c, u, p, { ctx }) => {
    c.made.calendar ||= {};
    if (p.remove === true) { if (c.made.calendar[u]) await callAs(ctx, u, "calendar", "events-delete", { id: c.made.calendar[u] }); delete c.made.calendar[u]; return; }
    if (!c.due || !LIVE.includes(c.status)) return fail("There is no date to add.");
    if (c.made.calendar[u] && rows("calendarLens", "events", u).some((e) => e.id === c.made.calendar[u] && e.deletedAt)) delete c.made.calendar[u];
    if (c.made.calendar[u]) return;
    const r = await callAs(ctx, u, "calendar", "events-create", eventFields(c)), id = r?.result?.event?.id;
    if (!id) return fail("Calendar did not take it. Try again.");
    c.made.calendar[u] = id;
  }));

  register("bounties", "record-line", (ctx, _a, p = {}) => {
    const map = commissions(), u = ctx?.actor?.userId || ctx?.userId, i = p.input || {}, c = map?.get(text(i.id || i.commissionId, 64));
    if (!c || !canSee(c, u)) return done({ text: [i.title, i.brief].filter(Boolean).join(": ").slice(0, 300) });
    const said = i.summary || i.words || i.body || i.reason || i.note;
    return done({ text: `${c.title}, posted by ${namer(ctx)(c.posterId)}${c.due ? `, due ${dayName(c.due)}` : ""}${said ? `: ${text(said, 200)}` : ""}` });
  });
}

/** One reminder the day before, one when it is late, and one to each side when a pickup has gone quiet for a week, then two. */
export function sweepCommissions(ms = Date.now()) {
  let sent = 0;
  for (const c of commissions()?.values() || []) {
    if (!LIVE.includes(c.status) || openDispute(c)) continue;
    c.nudged ||= {};
    const once = (key, who, words) => { if (c.nudged[key]) return; c.nudged[key] = new Date(ms).toISOString(); tell(c, who, null, words); sent++; };
    if (c.status === "claimed") {
      if (c.due && c.due === todayIn(c.tz, ms + DAY)) once("soon", c.workerId, `“${c.title}” is due tomorrow.`);
      if (late(c, ms)) { once("late", c.workerId, `“${c.title}” is past its date. Hand it in, or tell the poster when it will be ready.`); once("latePoster", c.posterId, `“${c.title}” is past its date. You can move the date or take it back.`); }
      const quiet = (ms - Date.parse(c.updatedAt)) / DAY;
      if (quiet >= QUIET_DAYS) once("quiet", c.workerId, `How is “${c.title}” going? A short note tells the poster you are still on it.`);
      if (quiet >= 2 * QUIET_DAYS) once("quietPoster", c.posterId, `“${c.title}” has been quiet for two weeks. You can ask, or take it back.`);
    } else if (c.status === "open" && late(c, ms)) once("late", c.posterId, `Nobody finished “${c.title}” before its date, so it came off the board. Give it a new date to put it back.`);
    else if (c.status === "in_review" && ms - Date.parse(c.updatedAt) >= 3 * DAY) once("answer", c.posterId, `Work on “${c.title}” is still waiting for your answer.`);
  }
  if (sent) save();
  return sent;
}
registerHeartbeat("commission-nudges", {
  frequency: 240, // every hour
  scope: "global",
  handler: async () => {
    if (process.env.CONCORD_COMMISSION_NUDGES === "0") return { ok: true, skipped: true };
    try { return { ok: true, sent: sweepCommissions() }; } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },
});

/** The commissions a person posted or worked on, for their own data export. */
export function commissionExportRows(u) {
  const all = [...(commissions()?.values() || [])], name = namer(null);
  return [...all.filter((c) => isParty(c, u)).map((c) => ({ id: c.id, title: c.title, type: "commission", createdAt: c.createdAt, updatedAt: c.updatedAt, data: view(c, u, name, all) })),
    ...(drafts()?.get(u) || []).map((d) => ({ id: d.id, title: d.form.title || "Untitled draft", type: "commission-draft", createdAt: d.savedAt, updatedAt: d.savedAt, data: d.form }))];
}
