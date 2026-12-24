// The Policy Folder's record keeping: who to call, renewals with their premium
// history, belongings, files, reminders that arrive, and the Calendar handoff.
// Records only. Nothing here buys, prices, files a claim or decides cover.

import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { createNotification } from "../emergent/social-layer.js";
import { refuseAnonWrite } from "./lens-authz.js";
import { getMediaDTU, deleteMediaDTU } from "./media-dtu.js";

export const PREMIUM_EVERY = Object.freeze({ monthly: 12, quarterly: 4, semiannual: 2, annual: 1 });
export const DOCUMENT_SOURCES = Object.freeze(["recorded_here", "on_your_computer", "linked", "uploaded_record"]);
const LIST_CAP = 500;
const has = (o, k) => o[k] !== undefined;
const blank = (v) => v == null || v === "";
const today = () => new Date().toISOString().slice(0, 10);

export function isRealDate(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
/** The same day a number of months later; the 31st becomes the last day of a shorter month. */
export function addMonths(date, months) {
  const d = new Date(`${date}T00:00:00Z`);
  const wanted = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(wanted, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString().slice(0, 10);
}
const money = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 1e9 ? Math.round(n * 100) / 100 : null; };

/** A web address, or an error. Anything else (javascript:, data:, a bare word) is refused. */
export function webAddress(v) {
  if (blank(v)) return { url: null };
  try {
    const u = new URL(String(v).trim());
    if ((u.protocol === "https:" || u.protocol === "http:") && u.href.length <= 500) return { url: u.href };
  } catch { /* not an address */ }
  return { error: "The link must be a web address starting with https://" };
}

const TEXT = { claimsPhone: 40, agentName: 120, agentPhone: 40, agentEmail: 120, notes: 2000 };

/** The parts of a policy a person needs when something happens. Returns the changes or an error; writes nothing. */
export function policyExtras(params) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) {
    if (!has(params, k)) continue;
    const v = String(params[k] ?? "").trim();
    if (v.length > max) return { error: `${k} must be ${max} characters or fewer` };
    out[k] = v || null;
  }
  if (has(params, "website")) {
    const w = webAddress(params.website);
    if (w.error) return { error: w.error };
    out.website = w.url;
  }
  if (has(params, "premiumEvery")) {
    if (!blank(params.premiumEvery) && !Object.hasOwn(PREMIUM_EVERY, params.premiumEvery)) return { error: "premiumEvery must be monthly, quarterly, semiannual or annual" };
    out.premiumEvery = params.premiumEvery || null;
  }
  if (has(params, "covers")) {
    if (params.covers != null && !Array.isArray(params.covers)) return { error: "covers must be a list" };
    if ((params.covers || []).length > 40) return { error: "A policy can list up to 40 covers" };
    out.covers = [];
    for (const c of params.covers || []) {
      const label = String(c?.label ?? "").trim();
      if (!label || label.length > 120) return { error: "Each cover needs a name of 120 characters or fewer" };
      const row = { label };
      for (const k of ["limit", "deductible"]) {
        row[k] = blank(c[k]) ? null : money(c[k]);
        if (!blank(c[k]) && row[k] === null) return { error: `The ${k} for ${label} must be an amount` };
      }
      out.covers.push(row);
    }
  }
  return { changes: out };
}

/** What was lost or damaged in a claim, with the amounts the person gives. */
export function claimItems(raw, assets) {
  if (!Array.isArray(raw)) return { error: "items must be a list" };
  if (raw.length > 200) return { error: "A claim can list up to 200 items" };
  const items = [];
  for (const it of raw) {
    const asset = it?.assetId ? assets.find((a) => a.id === it.assetId) : null;
    if (it?.assetId && !asset) return { error: "That belonging is not in your folder" };
    const name = String(it?.name ?? asset?.name ?? "").trim();
    if (!name || name.length > 120) return { error: "Each item needs a name of 120 characters or fewer" };
    const amount = blank(it.amount) ? null : money(it.amount);
    if (!blank(it.amount) && amount === null) return { error: `The amount for ${name} must be a number` };
    items.push({ name, amount, assetId: asset?.id || null });
  }
  return { items };
}

/** Builds a document record. A stored file must belong to the caller and be private. */
export function documentRow(params, userId, fallbackKind, id) {
  const title = String(params.title ?? "").trim().slice(0, 120);
  if (!title) return { error: "title required" };
  const web = webAddress(params.url);
  if (web.error) return { error: web.error };
  let file = null;
  if (params.mediaId) {
    const got = getMediaDTU(globalThis._concordSTATE, String(params.mediaId));
    const m = got.ok ? got.mediaDTU : null;
    if (!m || m.author !== userId) return { error: "That file was not found in your uploads" };
    if (m.privacy !== "private") return { error: "Only a private file can be kept in this folder" };
    file = { mediaId: m.id, name: String(m.originalFilename || title).slice(0, 200), mime: m.mimeType || null, size: Number(m.fileSize) || null };
  }
  const source = file ? "uploaded_record" : params.source || (web.url ? "linked" : "recorded_here");
  if (!DOCUMENT_SOURCES.includes(source)) return { error: "invalid source" };
  return { doc: { id, title, kind: String(params.kind ?? "").trim().slice(0, 40).toLowerCase() || fallbackKind, url: web.url, file, source, createdAt: new Date().toISOString() } };
}

/** Removes the stored file behind each document. The record goes even if the file was already deleted. */
export function dropFiles(docs, userId) {
  let removed = 0;
  for (const d of docs || []) {
    if (d.file?.mediaId && deleteMediaDTU(globalThis._concordSTATE, d.file.mediaId, userId).ok) removed++;
  }
  return removed;
}

/** Rings the bell for every reminder whose day has come. Each rings once for the date it is set to. */
export function sweepReminders(now = today()) {
  const STATE = globalThis._concordSTATE;
  const reminders = STATE?.insLens?.reminders;
  if (!(reminders instanceof Map)) return 0;
  let rang = 0;
  for (const [userId, list] of reminders) {
    for (const r of list) {
      if (r.done || !r.dueDate || r.dueDate > now || r.rangFor === r.dueDate) continue;
      r.rangFor = r.dueDate;
      createNotification(STATE, { userId, type: "reminder", content: `Insurance: ${r.title}` });
      rang++;
    }
  }
  if (rang) globalThis._concordSaveStateDebounced?.();
  return rang;
}

registerHeartbeat("insurance-reminders", {
  frequency: 40, // every ten minutes; reminders are set by the day
  scope: "global",
  handler: () => { try { return { ok: true, rang: sweepReminders() }; } catch (e) { return { ok: false, error: String(e?.message || e) }; } },
});

export function registerFolderActions(register, h) {
  const { getState, save, uid, newId, list, withStatus } = h;
  const open = (name, fn) => register("insurance", name, (ctx, _a, params = {}) => {
    const no = refuseAnonWrite(ctx);
    if (no) return no;
    const s = getState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    return fn(s, uid(ctx), params, ctx);
  });
  const policyOf = (s, userId, id) => (s.policies.get(userId) || []).find((p) => p.id === id) || null;
  const assetOf = (s, userId, id) => (s.assets.get(userId) || []).find((a) => a.id === id) || null;
  const removeFrom = (rows, id) => { const i = (rows || []).findIndex((r) => r.id === id); return i < 0 ? null : rows.splice(i, 1)[0]; };

  // ── Renew: the term that ends is kept, with what it cost ──────────────
  open("policy-renew", (s, userId, params) => {
    const p = policyOf(s, userId, params.id);
    if (!p) return { ok: false, error: "policy not found" };
    const start = params.effectiveDate || p.renewalDate;
    if (!isRealDate(start)) return { ok: false, error: "Add the day the new term starts" };
    if (!isRealDate(params.renewalDate)) return { ok: false, error: "Add the day the new term ends" };
    if (params.renewalDate <= start) return { ok: false, error: "The new term must end after it starts" };
    if (p.effectiveDate && start <= p.effectiveDate) return { ok: false, error: "The new term must start after the current one" };
    const premium = blank(params.annualPremium) ? null : money(params.annualPremium);
    if (!blank(params.annualPremium) && premium === null) return { ok: false, error: "The premium must be an amount" };
    const number = String(params.policyNumber ?? "").trim() || p.policyNumber;
    if (number.length > 64) return { ok: false, error: "policyNumber must be 64 characters or fewer" };
    const was = p.annualPremium ?? null;
    const ended = p.renewalDate;
    p.terms = [...(p.terms || []), { effectiveDate: p.effectiveDate ?? null, renewalDate: ended ?? null, annualPremium: was, policyNumber: p.policyNumber }].slice(-60);
    Object.assign(p, { effectiveDate: start, renewalDate: params.renewalDate, annualPremium: premium, policyNumber: number, userStatus: null, updatedAt: new Date().toISOString() });
    let remindersDone = 0;
    for (const r of s.reminders.get(userId) || []) {
      if (r.policyId === p.id && r.kind === "renewal" && !r.done && (!ended || !r.dueDate || r.dueDate <= start)) { r.done = true; remindersDone++; }
    }
    save();
    const premiumChange = was === null || premium === null ? null : Math.round((premium - was) * 100) / 100;
    return { ok: true, result: { policy: withStatus(p), premiumChange, premiumChangePct: premiumChange === null || !was ? null : Math.round((premiumChange / was) * 1000) / 10, remindersDone } };
  });

  // ── Take back something written by mistake ────────────────────────────
  for (const [name, store, what] of [["payment-delete", "payments", "payment"], ["beneficiary-delete", "beneficiaries", "beneficiary"]]) {
    open(name, (s, userId, params) => {
      if (!policyOf(s, userId, params.policyId)) return { ok: false, error: "policy not found" };
      if (!removeFrom(s[store].get(params.policyId), params.id)) return { ok: false, error: `${what} not found` };
      save();
      return { ok: true, result: { deleted: params.id } };
    });
  }

  // ── Belongings ────────────────────────────────────────────────────────
  open("asset-update", (s, userId, params) => {
    const a = assetOf(s, userId, params.id);
    if (!a) return { ok: false, error: "belonging not found" };
    const next = {};
    if (has(params, "name")) { next.name = String(params.name ?? "").trim(); if (!next.name || next.name.length > 120) return { ok: false, error: "The name must be 1 to 120 characters" }; }
    if (has(params, "value")) { next.value = blank(params.value) ? null : money(params.value); if (!blank(params.value) && next.value === null) return { ok: false, error: "The value must be an amount" }; }
    if (has(params, "policyId")) { next.policyId = params.policyId || null; if (next.policyId && !policyOf(s, userId, next.policyId)) return { ok: false, error: "policy not found" }; }
    if (has(params, "boughtOn")) { if (!blank(params.boughtOn) && !isRealDate(params.boughtOn)) return { ok: false, error: "boughtOn must be a real date" }; next.boughtOn = params.boughtOn || null; }
    for (const [k, max] of [["serialNumber", 60], ["room", 60]]) if (has(params, k)) next[k] = String(params[k] ?? "").trim().slice(0, max) || null;
    Object.assign(a, next);
    save();
    return { ok: true, result: { asset: a } };
  });
  open("asset-delete", (s, userId, params) => {
    const a = removeFrom(s.assets.get(userId), params.id);
    if (!a) return { ok: false, error: "belonging not found" };
    const filesRemoved = dropFiles(s.documents.get(a.id), userId);
    s.documents.delete(a.id);
    save();
    return { ok: true, result: { deleted: a.id, filesRemoved } };
  });
  open("asset-document-add", (s, userId, params) => {
    const a = assetOf(s, userId, params.assetId);
    if (!a) return { ok: false, error: "belonging not found" };
    const made = documentRow(params, userId, "photo", newId("doc"));
    if (made.error) return { ok: false, error: made.error };
    list(s.documents, a.id).push(made.doc);
    save();
    return { ok: true, result: { document: made.doc } };
  });
  open("asset-document-delete", (s, userId, params) => {
    if (!assetOf(s, userId, params.assetId)) return { ok: false, error: "belonging not found" };
    const d = removeFrom(s.documents.get(params.assetId), params.id);
    if (!d) return { ok: false, error: "document not found" };
    dropFiles([d], userId);
    save();
    return { ok: true, result: { deleted: d.id } };
  });

  open("folder-settings-update", (s, userId, params) => {
    const currency = String(params.currency ?? "").trim().toUpperCase();
    if (currency) {
      if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "Use a three-letter currency code, such as USD" };
      if (!Intl.supportedValuesOf("currency").includes(currency)) return { ok: false, error: `${currency} is not a currency code` };
    }
    s.settings.set(userId, { ...(s.settings.get(userId) || {}), currency: currency || null });
    save();
    return { ok: true, result: { currency: currency || null } };
  });

  // ── Connections ───────────────────────────────────────────────────────
  const other = async (name, ctx, params) => {
    const fn = globalThis.__concordLensActions?.get?.(name);
    if (!fn) return { ok: false, error: "not_available" };
    return (await fn(ctx, { data: {} }, params)) || { ok: false, error: "no_answer" };
  };

  /** Puts the renewal day in Calendar, or moves the entry already made for this policy. */
  open("renewal-to-calendar", async (s, userId, params, ctx) => {
    const p = policyOf(s, userId, params.id);
    if (!p) return { ok: false, error: "policy not found" };
    if (!isRealDate(p.renewalDate)) return { ok: false, error: "Add the renewal date first" };
    const notice = blank(params.daysBefore) ? 14 : Number(params.daysBefore);
    if (!Number.isInteger(notice) || notice < 0 || notice > 30) return { ok: false, error: "daysBefore must be 0 to 30" };
    const event = {
      title: `${p.carrier} policy renews`, description: `Policy ${p.policyNumber}. From your Insurance folder.`,
      start: `${p.renewalDate}T00:00:00.000Z`, end: `${p.renewalDate}T23:59:00.000Z`, allDay: true, reminders: [notice * 1440],
    };
    const known = p.calendar?.eventId;
    let r = known ? await other("calendar.events-update", ctx, { id: known, ...event }) : null;
    const moved = Boolean(r?.ok);
    if (!moved) r = await other("calendar.events-create", ctx, { ...event, source: { product: "insurance", kind: "policy", id: p.id, on: p.renewalDate } });
    if (!r.ok) return { ok: false, error: r.error === "not_available" ? "Calendar did not answer. Try again." : r.error };
    p.calendar = { eventId: r.result?.event?.id || known, date: p.renewalDate };
    save();
    return { ok: true, result: { calendar: p.calendar, already: moved, daysBefore: notice } };
  });

  /** Vehicles kept in Automotive that are not in this folder yet; pass bring:true to add them. */
  open("belongings-from-automotive", async (s, userId, params, ctx) => {
    const r = await other("automotive.vehicles-list", ctx, {});
    if (!r.ok) return { ok: true, result: { waiting: 0, added: 0 } };
    const mine = list(s.assets, userId);
    const waiting = (r.result?.vehicles || []).filter((v) => !mine.some((a) => a.from?.id === v.id));
    if (!params.bring) return { ok: true, result: { waiting: waiting.length, added: 0 } };
    let added = 0;
    for (const v of waiting) {
      if (mine.length >= LIST_CAP) break;
      mine.push({
        id: newId("ast"), name: String(v.name || [v.year, v.make, v.model].filter(Boolean).join(" ") || "Vehicle").slice(0, 120), kind: "vehicle", value: null, policyId: null,
        serialNumber: String(v.vin || "").slice(0, 60) || null, room: null, boughtOn: null, from: { product: "automotive", id: v.id }, createdAt: new Date().toISOString(),
      });
      added++;
    }
    if (added) save();
    return { ok: true, result: { waiting: waiting.length - added, added } };
  });
}
