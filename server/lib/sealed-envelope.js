/**
 * The Sealed Envelope (Death Insurance): what the people you leave behind will need,
 * and letters that stay locked until then.
 *
 * Concord can't know that somebody has died, so people say so. The owner asks one or
 * more keepers, who must accept. When enough keepers say it, a wait of at least two
 * weeks starts. The owner is told at once and one press stops it. If the owner's
 * account is used during the wait, nothing opens until a keeper has explained that and
 * another week has passed. Only then do keepers see the plan, and each person their letter.
 *
 * Nothing here is sold, priced or advised, and none of it is a will.
 */
import { createNotification, isBlocked } from "../emergent/social-layer.js";
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { documentRow, dropFiles, isRealDate } from "./insurance-folder.js";
import { refuseAnonWrite } from "./lens-authz.js";
import { getMediaDTU } from "./media-dtu.js";
import { decryptWishes, encryptWishes, envelopeEncryptionConfigured } from "./sealed-envelope-crypto.js";
import { emailConfigured, sendEmail } from "./email-service.js";
import { lookupUserIdentity, resolveUserByHandle } from "./user-identity.js";

export const WAITS = Object.freeze([14, 30, 60, 90]);
const DAY = 86_400_000, EXPLAINED_WAIT = 7, KEEP_VERSIONS = 5, MOST = { people: 60, documents: 80, letters: 40, keepers: 5 };

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const newId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const done = (result) => ({ ok: true, result });
const fail = (error, more) => ({ ok: false, error, ...more });
const state = () => globalThis._concordSTATE;
const save = () => { try { globalThis._concordSaveStateDebounced?.(); } catch { /* the next change saves */ } };
const dayName = (when) => new Date(when.length === 10 ? `${when}T00:00:00Z` : when).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Kept inside the Insurance store, which is saved to disk and comes back after a restart. */
function envelopes() {
  const S = state(); if (!S) return null;
  if (!S.insLens) S.insLens = {};
  if (!(S.insLens.envelopes instanceof Map)) S.insLens.envelopes = new Map();
  return S.insLens.envelopes;
}
const blank = (userId) => ({ id: newId("env"), userId, people: [], documents: [], letters: [], keepers: [], need: "all", waitDays: 30, claim: null, past: [], review: null, calendarId: null, history: [], createdAt: iso(), updatedAt: iso() });

const log = (e, u, words) => { e.updatedAt = iso(); e.history.push({ by: u, text: words, at: e.updatedAt }); if (e.history.length > 200) e.history.shift(); };
/** Rings a bell. The sender's name goes in front of the words, so with a sender they start with a verb. */
const tell = (e, userId, from, content) => { if (!userId || userId === from) return; try { createNotification(state(), { userId, type: "envelope", fromUserId: from, postId: e.id, content }); } catch { /* the page shows it too */ } };
/** The owner must not miss this one, so it goes to their email as well as their bell when this server sends email. */
let mail = sendEmail, mailOn = emailConfigured;
export function _setMailForTests(fn) { mail = fn || sendEmail; mailOn = fn ? () => true : emailConfigured; }
function alarm(e, from, content) {
  tell(e, e.userId, from, content);
  if (!mailOn()) return;
  try {
    const db = globalThis._concordDB, to = db?.prepare("SELECT email FROM users WHERE id = ?").get(e.userId)?.email;
    if (to) Promise.resolve(mail({ to, subject: "About your envelope on Concord", text: `${from ? `${lookupUserIdentity(db, from).displayName || "Your keeper"} ` : ""}${content}\n\nSign in to Concord and open Death Insurance to answer.` })).catch(() => {});
  } catch { /* the bell already rang */ }
}
const accepted = (e) => e.keepers.filter((k) => k.status === "accepted");
const needed = (e) => (e.need === "one" ? 1 : accepted(e).length);
const claimLive = (e) => Boolean(e.claim) && ["asking", "waiting", "checking"].includes(e.claim.status);
const opened = (e) => e.claim?.status === "opened";
const byId = (id) => [...(envelopes()?.values() || [])].find((e) => e.id === text(id, 64));
const lock = (e, letterId) => `${e.id}:${letterId}`;

/** Files kept with the plan open for keepers when it does, and close again if it closes. */
function shareWithKeepers(e, on, docs = e.documents) {
  for (const d of docs) {
    const got = d.file ? getMediaDTU(state(), d.file.mediaId) : null; if (!got?.ok) continue;
    const list = new Set(got.mediaDTU.licensedUserIds || []);
    for (const k of e.keepers) if (on && k.status === "accepted") list.add(k.userId); else list.delete(k.userId);
    got.mediaDTU.licensedUserIds = [...list];
  }
}

// ── Saying someone has died ────────────────────────────────────────────

/** People whose keepers have spoken. Their own visits are noted, so the check on each request stays one lookup. */
const watched = new Set();
let watching = false;
function watch(e) { if (claimLive(e)) watched.add(e.userId); else watched.delete(e.userId); }
/** Called when a signed-in person uses the site from a browser or the app. */
export function noteOwnerSeen(userId, ms = Date.now()) {
  if (!watching) { const all = envelopes(); if (!all) return; for (const e of all.values()) watch(e); watching = true; }
  if (!watched.has(userId)) return;
  const e = envelopes()?.get(userId);
  if (!e || !claimLive(e) || ms - Date.parse(e.claim.seenAt || 0) < 3_600_000) return;
  e.claim.seenAt = iso(ms); save();
}
export function _forgetWatchForTests() { watched.clear(); watching = false; }

function startWait(e, ms) {
  Object.assign(e.claim, { status: "waiting", waitFrom: iso(ms), opensAt: iso(ms + e.waitDays * DAY), rang: [] });
  alarm(e, null, `Your envelope will open on ${dayName(e.claim.opensAt)} because your keepers said you have died. Press “I am here” in Death Insurance to stop it.`);
  for (const k of accepted(e)) tell(e, k.userId, null, `An envelope you keep will open on ${dayName(e.claim.opensAt)}, unless its owner answers first.`);
}
/** Moves one envelope along as days pass. Opening happens here and nowhere else. */
function settle(e, ms) {
  const c = e.claim;
  if (c?.status !== "waiting") return false;
  const left = Date.parse(c.opensAt) - ms;
  if (left > 0) {
    // Rings halfway, three days before and on the last day.
    const half = (Date.parse(c.opensAt) - Date.parse(c.waitFrom)) / 2;
    const mark = left <= DAY ? "last" : left <= 3 * DAY ? "three" : left <= half ? "half" : null;
    if (!mark || c.rang.includes(mark)) return false;
    c.rang.push(mark); alarm(e, null, `Your envelope opens on ${dayName(c.opensAt)}. If you are reading this, press “I am here” in Death Insurance.`);
    return true;
  }
  if (c.seenAt && c.seenAt > (c.explainedAt || c.at)) {
    c.status = "checking"; log(e, null, "did not open, because the account had been used");
    alarm(e, null, "Your envelope did not open, because your account has been used. Press “I am here” in Death Insurance to close this.");
    for (const k of accepted(e)) tell(e, k.userId, null, "An envelope you keep did not open: its owner’s account was used during the wait. Open Death Insurance to answer.");
    return true;
  }
  c.status = "opened"; c.openedAt = iso(ms); shareWithKeepers(e, true); watch(e); log(e, null, "opened");
  for (const k of accepted(e)) tell(e, k.userId, null, "An envelope you keep is open. Open Death Insurance to see what to do next.");
  for (const who of new Set(e.letters.flatMap((l) => l.to.map((id) => e.people.find((p) => p.id === id)?.userId)).filter(Boolean))) if (!accepted(e).some((k) => k.userId === who)) tell(e, who, e.userId, "left a letter for you. Open Death Insurance to read it.");
  return true;
}
export function sweepEnvelopes(ms = Date.now()) {
  let moved = 0;
  for (const e of envelopes()?.values() || []) {
    if (settle(e, ms)) moved++;
    if (e.review && !e.review.rang && e.review.date <= iso(ms).slice(0, 10)) { e.review.rang = true; tell(e, e.userId, null, "It is the day you chose to look over your envelope."); moved++; }
  }
  if (moved) save();
  return moved;
}
registerHeartbeat("envelope-days", {
  frequency: 240, // every hour
  scope: "global",
  handler: async () => {
    if (process.env.CONCORD_ENVELOPE_DAYS === "0") return { ok: true, skipped: true };
    try { return { ok: true, moved: sweepEnvelopes() }; } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  },
});

/** Takes a closed account's envelope with it, and steps that person down as anyone's keeper. */
export function forgetEnvelopes(userId) {
  const all = envelopes(); if (!all) return 0;
  const e = all.get(userId); let n = 0;
  if (e) { dropFiles(e.documents, userId); all.delete(userId); watched.delete(userId); n++; }
  for (const o of all.values()) {
    const k = o.keepers.find((x) => x.userId === userId);
    if (k) { stepDown(o, k); n++; }
    for (const p of o.people) if (p.userId === userId) { p.userId = null; n++; }
  }
  if (n) save();
  return n;
}
function stepDown(e, k) {
  shareWithKeepers({ ...e, keepers: [k] }, false);
  e.keepers = e.keepers.filter((x) => x !== k);
  if (e.claim) e.claim.agreed = e.claim.agreed.filter((id) => id !== k.userId);
  if (e.claim?.status === "asking" && e.claim.agreed.length && e.claim.agreed.length >= needed(e)) startWait(e, Date.now());
  if (claimLive(e) && !e.claim.agreed.length) { e.past.push({ at: e.claim.at, how: "The keeper stepped down" }); e.claim = null; watch(e); }
  log(e, k.userId, "is no longer a keeper");
}

// ── What each person sees ──────────────────────────────────────────────

const nameIn = (ctx) => { const seen = new Map(); return (id) => { if (!id) return "Concord"; if (!seen.has(id)) seen.set(id, lookupUserIdentity(ctx?.db, id)?.displayName || "Someone who left Concord"); return seen.get(id); }; };
const personRow = (p) => ({ id: p.id, name: p.name, group: p.group, contact: p.contact, checked: p.checked, onConcord: Boolean(p.userId), username: p.username || null });
const docRow = (d) => ({ id: d.id, title: d.title, where: d.where, url: d.url, gathered: d.gathered, from: d.from?.product || null, file: d.file ? { name: d.file.name, mime: d.file.mime, size: d.file.size, url: `/api/media/${encodeURIComponent(d.file.mediaId)}/stream` } : null });
const claimRow = (e, name) => (e.claim ? { status: e.claim.status, at: e.claim.at, by: name(e.claim.by), note: e.claim.note, agreed: e.claim.agreed.map(name), needed: needed(e), opensAt: e.claim.opensAt || null, openedAt: e.claim.openedAt || null, accountUsedAt: e.claim.status === "checking" ? e.claim.seenAt : null } : null);

function nextStep(e) {
  if (e.claim && e.claim.status !== "opened") return { room: "review", text: "Your keepers said you have died. Say you are here" };
  if (!e.people.length) return { room: "people", text: "Add the people this is for" };
  if (!e.keepers.length) return { room: "review", text: "Ask someone to be your keeper" };
  if (!accepted(e).length) return { room: "review", text: "Waiting for your keeper to say yes" };
  const lost = e.letters.find((l) => !l.to.length); if (lost) return { room: "wishes", text: `Choose who gets “${lost.title}”` };
  if (!e.letters.length && envelopeEncryptionConfigured()) return { room: "wishes", text: "Write a first letter" };
  const missing = e.documents.filter((d) => !d.gathered);
  if (!e.documents.length) return { room: "documents", text: "List the papers people will need" };
  if (missing.length) return { room: "documents", text: `Find ${missing[0].title.toLowerCase() === missing[0].title ? missing[0].title : `“${missing[0].title}”`}${missing.length > 1 ? ` and ${missing.length - 1} more` : ""}` };
  const check = e.people.find((p) => !p.checked); if (check) return { room: "people", text: `Check ${check.name}’s details` };
  return e.review ? null : { room: "review", text: "Choose a day to look this over again" };
}
function ownView(e, name) {
  return {
    id: e.id, people: e.people.map(personRow), documents: e.documents.map(docRow),
    letters: e.letters.map((l) => ({ id: l.id, title: l.title, to: l.to, sealedAt: l.versions.at(-1).at, versions: l.versions.length, length: l.versions.at(-1).length })),
    keepers: e.keepers.map((k) => ({ id: k.id, name: name(k.userId), relationship: k.relationship, status: k.status, askedAt: k.askedAt, answeredAt: k.answeredAt || null })),
    need: e.need, waitDays: e.waitDays, claim: claimRow(e, name), review: e.review?.date || null, inCalendar: Boolean(e.calendarId),
    next: nextStep(e), history: e.history.slice(-40).map((h) => ({ text: h.text, name: h.by === e.userId ? "You" : h.by ? name(h.by) : "The envelope", at: h.at })), updatedAt: e.updatedAt,
  };
}
/** A letter its reader may open now: people it is addressed to, and keepers for anyone who has no account. */
function lettersFor(e, u) {
  if (!opened(e)) return [];
  const keeper = accepted(e).some((k) => k.userId === u);
  return e.letters.flatMap((l) => {
    const to = l.to.map((id) => e.people.find((p) => p.id === id)).filter(Boolean);
    const mine = to.some((p) => p.userId === u), away = to.filter((p) => !p.userId).map((p) => p.name);
    if (!mine && !(keeper && (away.length || !to.length))) return [];
    return [{ letter: l, row: { id: l.id, title: l.title, forYou: mine, passTo: mine ? [] : away, read: Boolean(l.readBy?.includes(u)) } }];
  });
}
/** What someone else's envelope looks like to its keeper, or to a person it holds a letter for. */
function otherView(e, u, name) {
  const k = e.keepers.find((x) => x.userId === u), letters = lettersFor(e, u).map((x) => x.row);
  if (!k && !letters.length) return null;
  const open = opened(e) && k?.status === "accepted";
  return {
    envelopeId: e.id, owner: name(e.userId), keeper: k ? { status: k.status, relationship: k.relationship } : null, waitDays: e.waitDays, claim: k?.status === "accepted" ? claimRow(e, name) : null, youSaidSo: Boolean(e.claim?.agreed.includes(u)),
    opened: opened(e), letters, people: open ? e.people.map(personRow) : [], documents: open ? e.documents.map(docRow) : [],
  };
}

// ── Actions ────────────────────────────────────────────────────────────

export function registerEnvelopeActions(register) {
  const everything = (ctx, u) => {
    const all = envelopes(), name = nameIn(ctx), mine = all.get(u);
    const others = [...all.values()].filter((e) => e.userId !== u).map((e) => otherView(e, u, name)).filter(Boolean);
    return { envelope: ownView(mine || blank(u), name), others, lettersReady: envelopeEncryptionConfigured(), email: mailOn(), waits: WAITS };
  };
  /** Runs a change to the caller's own envelope. */
  const own = (fn, { during = false } = {}) => async (ctx, _a, params = {}) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    const all = envelopes(); if (!all) return fail("Your envelope could not be opened. Try again.");
    const u = ctx?.actor?.userId || ctx?.userId, e = all.get(u) || blank(u);
    if (!during && (claimLive(e) || opened(e))) return fail("Your keepers said you have died. Press “I am here” first.", { code: "claim_open" });
    const r = await fn(e, params || {}, ctx, u); if (r?.ok === false) return r;
    if (!all.has(u)) all.set(u, e);
    watch(e); save();
    return done({ ...everything(ctx, u), ...(r || {}) });
  };
  /** Runs something on an envelope the caller keeps. */
  const kept = (fn, statuses = ["accepted"]) => async (ctx, _a, params = {}) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    const u = ctx?.actor?.userId || ctx?.userId, e = byId(params?.envelopeId), k = e?.keepers.find((x) => x.userId === u && statuses.includes(x.status));
    if (!k) return fail("You are not a keeper of that envelope.");
    settle(e, Date.now());
    const r = await fn(e, k, params, ctx, u); if (r?.ok === false) return r;
    watch(e); save();
    return done({ ...everything(ctx, u), ...(r || {}) });
  };

  register("insurance", "envelope-get", (ctx) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    if (!envelopes()) return fail("Your envelope could not be opened. Try again.");
    const u = ctx?.actor?.userId || ctx?.userId; let moved = false;
    for (const e of envelopes().values()) if (e.claim && (e.userId === u || otherView(e, u, () => ""))) moved = settle(e, Date.now()) || moved;
    if (moved) save();
    return done(everything(ctx, u));
  });

  register("insurance", "envelope-plan-update", own((e, p, _ctx, u) => {
    if (has(p, "waitDays")) { if (!WAITS.includes(Number(p.waitDays))) return fail(`The wait can be ${WAITS.join(", ")} days.`); e.waitDays = Number(p.waitDays); }
    if (has(p, "need")) { if (!["one", "all"].includes(p.need)) return fail("Choose one keeper or all of them."); e.need = p.need; }
    log(e, u, "changed how it opens");
  }));

  // People
  const person = (e, p, ctx, was = {}) => {
    const name = has(p, "name") ? text(p.name, 120) : was.name;
    if (!name) return { error: "A name is needed." };
    const row = { ...was, name, group: has(p, "group") ? text(p.group, 60) || "Family" : was.group || "Family", contact: has(p, "contact") ? text(p.contact, 200) || null : was.contact || null, checked: has(p, "checked") ? p.checked === true : was.checked || false };
    if (has(p, "username")) {
      if (!text(p.username, 80)) Object.assign(row, { userId: null, username: null });
      else {
        const who = resolveUserByHandle(ctx?.db, p.username); if (!who.userId) return { error: `Nobody on Concord goes by ${text(p.username, 80)}.` };
        if (who.userId === e.userId) return { error: "That is you." };
        if (e.people.some((x) => x.userId === who.userId && x.id !== was.id)) return { error: "That person is already on your list." };
        Object.assign(row, { userId: who.userId, username: who.username });
      }
    }
    return { row };
  };
  register("insurance", "envelope-person-add", own((e, p, ctx, u) => {
    if (e.people.length >= MOST.people) return fail(`An envelope holds up to ${MOST.people} people.`);
    const r = person(e, p, ctx); if (r.error) return fail(r.error);
    e.people.push({ id: newId("per"), userId: null, username: null, ...r.row }); log(e, u, `added ${r.row.name}`);
  }));
  register("insurance", "envelope-person-update", own((e, p, ctx, u) => {
    const i = e.people.findIndex((x) => x.id === p.id); if (i < 0) return fail("That person is not on your list.");
    const r = person(e, p, ctx, e.people[i]); if (r.error) return fail(r.error);
    e.people[i] = r.row; log(e, u, `changed ${r.row.name}`);
  }));
  register("insurance", "envelope-person-remove", own((e, p, _ctx, u) => {
    const who = e.people.find((x) => x.id === p.id); if (!who) return fail("That person is not on your list.");
    e.people = e.people.filter((x) => x !== who); for (const l of e.letters) l.to = l.to.filter((id) => id !== who.id);
    log(e, u, `took ${who.name} off the list`);
  }));

  // Papers
  register("insurance", "envelope-document-add", own((e, p, _ctx, u) => {
    if (e.documents.length >= MOST.documents) return fail(`An envelope holds up to ${MOST.documents} papers.`);
    const r = documentRow({ title: p.title, url: p.url, mediaId: p.mediaId }, u, "envelope", newId("doc")); if (r.error) return fail(r.error === "title required" ? "Name the paper." : r.error);
    if (e.documents.some((d) => d.title.toLowerCase() === r.doc.title.toLowerCase())) return fail(`“${r.doc.title}” is already on your list.`);
    e.documents.push({ id: r.doc.id, title: r.doc.title, url: r.doc.url || null, file: r.doc.file, where: text(p.where, 300) || null, gathered: Boolean(p.gathered || r.doc.file), from: null }); log(e, u, `listed “${r.doc.title}”`);
  }));
  register("insurance", "envelope-document-update", own((e, p, _ctx, u) => {
    const d = e.documents.find((x) => x.id === p.id); if (!d) return fail("That paper is not on your list.");
    const r = documentRow({ title: has(p, "title") ? p.title : d.title, url: has(p, "url") ? p.url : d.url, mediaId: p.mediaId }, u, "envelope", d.id); if (r.error) return fail(r.error === "title required" ? "Name the paper." : r.error);
    if (p.mediaId || p.removeFile) { dropFiles([d], u); d.file = r.doc.file; }
    Object.assign(d, { title: r.doc.title, url: r.doc.url || null }, has(p, "where") ? { where: text(p.where, 300) || null } : {}, has(p, "gathered") ? { gathered: p.gathered === true } : p.mediaId ? { gathered: true } : {}); log(e, u, `changed “${d.title}”`);
  }));
  register("insurance", "envelope-document-remove", own((e, p, _ctx, u) => {
    const d = e.documents.find((x) => x.id === p.id); if (!d) return fail("That paper is not on your list.");
    dropFiles([d], u); e.documents = e.documents.filter((x) => x !== d); log(e, u, `took “${d.title}” off the list`);
  }));
  /** Lists the person's own policies from Insurance and their current will from Inheritance. Running it again adds only what is new. */
  register("insurance", "envelope-bring-in", own((e, _p, _ctx, u) => {
    const S = state(), rows = [];
    for (const p of S.insLens?.policies?.get?.(u) || []) if (p.userStatus !== "cancelled") rows.push({ key: p.id, product: "Insurance", title: `${p.carrier} policy`, where: `Policy number ${p.policyNumber}. The details are in Insurance on Concord.` });
    for (const w of S.inheritanceEstates?.get?.(u)?.wills || []) if (w.status === "active") rows.push({ key: `will:${w.kind}`, product: "Inheritance", title: w.title, where: "Written in Inheritance on Concord. Only a signed copy counts, so say where that is." });
    let added = 0;
    for (const r of rows) {
      if (e.documents.length >= MOST.documents || e.documents.some((d) => d.from?.key === r.key)) continue;
      e.documents.push({ id: newId("doc"), title: text(r.title, 120), url: null, file: null, where: r.where, gathered: r.product === "Insurance", from: { product: r.product, key: r.key } }); added++;
    }
    if (added) log(e, u, `brought in ${added} from Insurance and Inheritance`);
    return { added, found: rows.length };
  }));

  // Letters
  register("insurance", "envelope-letter-save", own((e, p, _ctx, u) => {
    const l = p.id ? e.letters.find((x) => x.id === p.id) : null; if (p.id && !l) return fail("That letter is not in your envelope.");
    if (!l && e.letters.length >= MOST.letters) return fail(`An envelope holds up to ${MOST.letters} letters.`);
    const title = has(p, "title") || !l ? text(p.title, 120) : l.title; if (!title) return fail("Give the letter a name, such as “For Rosa”.");
    const to = has(p, "to") || !l ? [...new Set(Array.isArray(p.to) ? p.to.map(String) : [])] : l.to;
    if (to.some((id) => !e.people.some((x) => x.id === id))) return fail("Choose people from your list.");
    const id = l?.id || newId("let"); let version = null;
    if (has(p, "text") || !l) {
      const words = String(p.text ?? ""); if (!words.trim()) return fail("Write something first.");
      if (words.length > 20_000) return fail("A letter can be up to 20,000 characters long.");
      const locked = encryptWishes(words, lock(e, id)); if (!locked) return fail("Letters are not switched on yet, so nothing was saved. Everything else here works.", { code: "letters_off" });
      version = { locked, at: iso(), length: words.length };
    }
    if (l) { Object.assign(l, { title, to }); if (version) l.versions = [...l.versions, version].slice(-KEEP_VERSIONS); } else e.letters.push({ id, title, to, versions: [version] });
    log(e, u, `sealed “${title}”`);
    return { letterId: id };
  }));
  register("insurance", "envelope-letter-open", own((e, p, _ctx, u) => {
    const l = e.letters.find((x) => x.id === p.id); if (!l) return fail("That letter is not in your envelope.");
    const v = p.version ? l.versions[Number(p.version) - 1] : l.versions.at(-1); if (!v) return fail("That version is not kept any more.");
    const words = decryptWishes(v.locked, lock(e, l.id)); if (words === null) return fail("This letter could not be unlocked. Nothing in it was changed or lost. Try again later.", { code: "locked" });
    log(e, u, `read “${l.title}”`);
    return { letter: { id: l.id, title: l.title, text: words, at: v.at } };
  }, { during: true }));
  register("insurance", "envelope-letter-delete", own((e, p, _ctx, u) => {
    const l = e.letters.find((x) => x.id === p.id); if (!l) return fail("That letter is not in your envelope.");
    e.letters = e.letters.filter((x) => x !== l); log(e, u, `threw away “${l.title}”`);
  }));

  // Keepers
  register("insurance", "envelope-keeper-ask", own((e, p, ctx, u) => {
    const who = resolveUserByHandle(ctx?.db, p.username); if (!who.userId) return fail(`Nobody on Concord goes by ${text(p.username, 80) || "that name"}.`);
    if (who.userId === u) return fail("Your keeper has to be someone else.");
    if (isBlocked(state(), who.userId, u) || isBlocked(state(), u, who.userId)) return fail("You can’t ask that person.");
    const was = e.keepers.find((k) => k.userId === who.userId); if (was && was.status !== "declined") return fail(was.status === "asked" ? "You already asked them." : "They are already your keeper.");
    if (e.keepers.filter((k) => k !== was).length >= MOST.keepers) return fail(`You can have up to ${MOST.keepers} keepers.`);
    if (was && Date.now() - Date.parse(was.answeredAt) < 7 * DAY) return fail("They said no this week. Give them a little time.");
    e.keepers = e.keepers.filter((k) => k !== was); e.keepers.push({ id: newId("kee"), userId: who.userId, relationship: text(p.relationship, 60) || null, status: "asked", askedAt: iso() });
    tell(e, who.userId, u, "asked you to be a keeper of their envelope. Open Death Insurance to answer."); log(e, u, `asked ${who.displayName} to be a keeper`);
  }));
  register("insurance", "envelope-keeper-remove", own((e, p, ctx, u) => {
    const k = e.keepers.find((x) => x.id === p.id); if (!k) return fail("That person is not one of your keepers.");
    e.keepers = e.keepers.filter((x) => x !== k); if (k.status === "accepted") tell(e, k.userId, u, "no longer needs you as a keeper."); log(e, u, `took ${nameIn(ctx)(k.userId)} off as a keeper`);
  }));
  register("insurance", "envelope-keeping-answer", kept((e, k, p, _ctx, u) => {
    if (typeof p.accept !== "boolean") return fail("Say yes or no.");
    k.status = p.accept ? "accepted" : "declined"; k.answeredAt = iso(); log(e, u, p.accept ? "said yes to being a keeper" : "said no to being a keeper");
    tell(e, e.userId, u, p.accept ? "said yes to being your keeper." : "said no to being your keeper.");
  }, ["asked"]));
  register("insurance", "envelope-keeping-leave", kept((e, k, _p, _ctx, u) => { stepDown(e, k); tell(e, e.userId, u, "stepped down as your keeper."); }));

  register("insurance", "envelope-claim", kept((e, _k, p, _ctx, u) => {
    if (p.confirm !== true) return fail("Confirm that they have died.");
    if (opened(e)) return fail("This envelope is already open.");
    if (e.claim?.agreed.includes(u)) return fail("You already said so.");
    if (e.claim && e.claim.status !== "asking") return fail("The wait has already started.");
    if (e.stoppedAt && Date.now() - Date.parse(e.stoppedAt) < 7 * DAY) return fail("They answered “I am here” within the last week.");
    if (!e.claim) { e.claim = { by: u, at: iso(), note: text(p.note, 600) || null, agreed: [u], status: "asking", seenAt: null }; log(e, u, "said the owner has died"); } else { e.claim.agreed.push(u); log(e, u, "said so too"); }
    alarm(e, u, "told Concord that you have died. If you are reading this, press “I am here” in Death Insurance.");
    if (e.claim.agreed.length >= needed(e)) startWait(e, Date.now());
    else for (const o of accepted(e)) if (!e.claim.agreed.includes(o.userId)) tell(e, o.userId, u, "said that someone whose envelope you both keep has died. Open Death Insurance to agree, or leave it.");
  }));
  register("insurance", "envelope-claim-withdraw", kept((e, _k, _p, _ctx, u) => {
    if (!claimLive(e) || !e.claim.agreed.includes(u)) return fail("There is nothing to take back.");
    e.claim.agreed = e.claim.agreed.filter((id) => id !== u); log(e, u, "took it back"); tell(e, e.userId, u, "took back saying that you have died.");
    if (!e.claim.agreed.length) { e.past.push({ at: e.claim.at, how: "Taken back" }); e.claim = null; } else if (e.claim.agreed.length < needed(e)) Object.assign(e.claim, { status: "asking", opensAt: null });
  }));
  register("insurance", "envelope-claim-explain", kept((e, _k, p, _ctx, u) => {
    if (e.claim?.status !== "checking") return fail("There is nothing to explain.");
    const why = text(p.words, 400); if (why.length < 4) return fail("Say who was using the account.");
    const ms = Date.now(); Object.assign(e.claim, { status: "waiting", explainedAt: iso(ms), waitFrom: iso(ms), opensAt: iso(ms + EXPLAINED_WAIT * DAY), rang: [] }); log(e, u, `explained the visit: ${why}`);
    alarm(e, u, `said someone else was using your account: “${why}” Your envelope opens on ${dayName(e.claim.opensAt)} unless you press “I am here”.`);
  }));
  register("insurance", "envelope-im-here", own((e, _p, _ctx, u) => {
    if (!e.claim) return fail("Nobody has said otherwise.");
    const was = opened(e); if (was) { shareWithKeepers(e, false); for (const l of e.letters) delete l.readBy; }
    for (const k of accepted(e)) tell(e, k.userId, u, was ? "is here, and closed their envelope again." : "is here. Their envelope stays sealed.");
    e.past.push({ at: e.claim.at, how: "You said you are here" }); e.past = e.past.slice(-10); e.claim = null; e.stoppedAt = iso(); log(e, u, "said “I am here”");
  }, { during: true }));

  /** A letter in somebody else's open envelope. */
  register("insurance", "envelope-letter-read", async (ctx, _a, p = {}) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    const u = ctx?.actor?.userId || ctx?.userId, e = byId(p.envelopeId), found = e && e.userId !== u ? lettersFor(e, u).find((x) => x.letter.id === p.id) : null;
    if (!found) return fail("That letter is not open to you.");
    const v = found.letter.versions.at(-1), words = decryptWishes(v.locked, lock(e, found.letter.id)); if (words === null) return fail("This letter could not be unlocked. Try again later.", { code: "locked" });
    if (!found.row.read) (found.letter.readBy ||= []).push(u);
    log(e, u, `read “${found.letter.title}”`); save();
    return done({ letter: { ...found.row, text: words, at: v.at, from: nameIn(ctx)(e.userId) } });
  });

  // Looking it over again
  const calendar = async (ctx, u, action, input) => {
    const fn = (ctx?.lensActions || globalThis.__concordLensActions)?.get?.(`calendar.${action}`); if (typeof fn !== "function") return { ok: false };
    try { return await fn({ ...ctx, actor: { userId: u }, userId: u }, { id: null, domain: "calendar", title: "", data: {}, meta: {} }, input); } catch { return { ok: false }; }
  };
  const dayFields = (date) => ({ title: "Look over my envelope", start: `${date}T00:00:00.000Z`, end: `${date}T00:00:00.000Z`, allDay: true, description: "Check the people, papers and letters in Death Insurance." });
  register("insurance", "envelope-review-set", own(async (e, p, ctx, u) => {
    const date = text(p.date, 10); if (date && !isRealDate(date)) return fail("Choose a real day.");
    if (date && date < iso().slice(0, 10)) return fail("Choose a day that has not passed.");
    e.review = date ? { date, rang: false } : null; log(e, u, date ? `will look it over on ${dayName(date)}` : "took the review day off");
    if (e.calendarId && !(await calendar(ctx, u, date ? "events-update" : "events-delete", { id: e.calendarId, ...(date ? dayFields(date) : {}) }))?.ok) e.calendarId = null;
    if (!date) e.calendarId = null;
  }));
  register("insurance", "envelope-review-reminder", own(async (e, p, ctx, u) => {
    if (p.remove === true) { if (e.calendarId) await calendar(ctx, u, "events-delete", { id: e.calendarId }); e.calendarId = null; return null; }
    if (!e.review) return fail("Choose a day first.");
    if (e.calendarId && (await calendar(ctx, u, "events-update", { id: e.calendarId, ...dayFields(e.review.date) }))?.ok) return null;
    const r = await calendar(ctx, u, "events-create", dayFields(e.review.date)), id = r?.result?.event?.id;
    if (!r?.ok || !id) return fail("Calendar did not take it. Try again.");
    e.calendarId = id; return null;
  }));

  /** Everything except the letters, as a page to print or keep. Letters are added only when the person asks for them. */
  register("insurance", "envelope-export", own((e, p, ctx, u) => {
    const name = nameIn(ctx), out = [`${name(u)}: for the people I leave behind`, `Saved from Concord on ${dayName(iso())}. This is not a will.`, ""];
    const part = (title, rows) => { if (rows.length) out.push(title.toUpperCase(), ...rows, ""); };
    part("Keepers", e.keepers.filter((k) => k.status === "accepted").map((k) => `${name(k.userId)}${k.relationship ? `, ${k.relationship}` : ""}`));
    part("People", e.people.map((x) => `${x.name} (${x.group})${x.contact ? `: ${x.contact}` : ""}`));
    part("Papers", e.documents.map((d) => `[${d.gathered ? "x" : " "}] ${d.title}${d.where ? `: ${d.where}` : ""}${d.url ? ` ${d.url}` : ""}`));
    part("Letters", e.letters.map((l) => `${l.title}, sealed ${dayName(l.versions.at(-1).at)}`));
    if (p.letters === true) {
      for (const l of e.letters) { const words = decryptWishes(l.versions.at(-1).locked, lock(e, l.id)); if (words === null) return fail("The letters could not be unlocked. Save it without them, or try again later.", { code: "locked" }); out.push(`--- ${l.title} ---`, words, ""); }
    }
    log(e, u, p.letters === true ? "saved a copy with the letters" : "saved a copy");
    return { filename: "my-envelope.txt", content: out.join("\n") };
  }, { during: true }));
}

/** One line for an agent's approval card. Never a letter's words. */
export function envelopeLine(ctx, action, input = {}) {
  const u = ctx?.actor?.userId || ctx?.userId, name = nameIn(ctx), e = input.envelopeId ? byId(input.envelopeId) : envelopes()?.get(u);
  if (["envelope-claim", "envelope-claim-explain", "envelope-claim-withdraw", "envelope-keeping-answer", "envelope-keeping-leave"].includes(action)) return e?.keepers.some((k) => k.userId === u) ? `${name(e.userId)}’s envelope` : "";
  if (action === "envelope-keeper-ask") return text(input.username, 80);
  if (/letter/.test(action)) return (action === "envelope-letter-read" ? lettersFor(e || blank(u), u).find((x) => x.letter.id === input.id)?.letter.title : e?.userId === u ? e.letters.find((l) => l.id === input.id)?.title : "") || text(input.title, 120);
  return "";
}
