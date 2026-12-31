// server/domains/nonprofit.js
//
// Nonprofit lens — The Giving Tree. Donor/grant/volunteer/campaign
// records plus organisation lookup via a public filings explorer.
// Money is off: every amount is a record of giving received
// elsewhere; no payment is taken, charged or confirmed here.
// Campaign, donor, giving-page and event totals are separate bases
// that may overlap and are never summed into one raised figure.
//
// Hardening (lens 26 refinement): placeholder identities never reach
// a per-user bucket, strict inputs refuse instead of coercing,
// refused writes are atomic, board/list/export project typed
// allowlists of legacy rows, totals derive from records, import
// validates whole and reconciles, calendar/thank-you dedupe under
// parallel calls, external failures are plain and sanitised.

import { types as utilTypes } from "node:util";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { writeGmailMessage } from "../lib/connector-client.js";

const PROPUBLICA_BASE = "https://projects.propublica.org/nonprofits/api/v2";

// Test-only mail transport seam (never set in production).
let testMailer = null;
export function _setNonprofitMailerForTest(fn) { testMailer = typeof fn === "function" ? fn : null; }

const GMAIL_UNLINKED = new Set(["no_token", "connector_not_configured", "no_gmail_linked", "reauth_required", "auth_expired"]);
function mailFailureReason(sent) {
  const r = String(sent?.reason || "send_failed");
  return GMAIL_UNLINKED.has(r) ? "no_gmail_linked" : "send_failed";
}

// Plain-data discipline (AUDIT-26 pass3): stored state is plain
// JSON-shaped data. A Proxy row/bucket can report a stored bucket
// to every proof read and a different one afterwards, and a lying
// push/includes can claim a filing that never stored — verification
// must never trust the object it is verifying. Proxies are detected
// outright (node:util), reads snapshot plain buckets through own
// data descriptors (never the bucket's own map/includes/push), and
// writes use intrinsic array operations verified against an
// independent descriptor scan of the stored bucket.
const isProxy = (v) => {
  try { return v != null && typeof v === "object" && utilTypes.isProxy(v); }
  catch { return true; }
};
const isPlainObject = (v) => {
  if (v == null || typeof v !== "object" || Array.isArray(v) || isProxy(v)) return false;
  try {
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
};
// A plain bucket: a real Array (not a proxy, not a subclass) whose
// length and every present index are own data properties. Extra own
// properties (a shadowed push/includes) are never consulted.
const isPlainBucket = (v) => {
  try {
    if (!Array.isArray(v) || isProxy(v)) return false;
    if (Object.getPrototypeOf(v) !== Array.prototype) return false;
    const len = Object.getOwnPropertyDescriptor(v, "length");
    if (!len || !("value" in len) || !Number.isInteger(len.value) || len.value < 0) return false;
    for (let i = 0; i < len.value; i += 1) {
      const d = Object.getOwnPropertyDescriptor(v, i);
      if (d && !("value" in d)) return false;
    }
    return true;
  } catch { return false; }
};
// Independent stored-state snapshot: element values read through
// descriptors, so a bucket cannot lie about its contents. A
// non-plain bucket snapshots as absent, never as its own claim.
// Stored entries carry their STORED index: a sparse bucket's
// snapshot compacts holes, so a compacted index spliced into the
// stored bucket removes the wrong row (AUDIT-26 pass4). Deletes
// resolve identity to the stored index through this scan.
const storedEntries = (v) => {
  if (!isPlainBucket(v)) return [];
  const out = [];
  const len = Object.getOwnPropertyDescriptor(v, "length").value;
  for (let i = 0; i < len; i += 1) {
    const d = Object.getOwnPropertyDescriptor(v, i);
    if (d && "value" in d) out.push({ index: i, value: d.value });
  }
  return out;
};
const snapshotBucket = (v) => storedEntries(v).map((e) => e.value);
const arrayPush = Array.prototype.push;
const arraySplice = Array.prototype.splice;

export default function registerNonprofitActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction);
  const rawRegister = registerLensAction;
  // Normalise params/artifact and turn plain refusals into results.
  const register = (domain, action, fn) => rawRegister(domain, action, (ctx, artifact, params) => {
    const p = params == null ? {} : params;
    if (typeof p !== "object" || Array.isArray(p)) return { ok: false, error: "params must be an object" };
    const a = artifact && typeof artifact === "object" ? artifact : {};
    const toResult = (e) => (e && e.__npRefuse
      ? { ok: false, error: e.message, ...(e.field ? { field: e.field } : {}) }
      : { ok: false, error: "That record could not be read or saved. Nothing was changed." });
    try {
      const out = fn(ctx, a, p);
      return out && typeof out.then === "function" ? out.catch(toResult) : out;
    } catch (e) { return toResult(e); }
  });
  const refuse = (msg, field) => { const e = new Error(msg); e.__npRefuse = true; if (field) e.field = field; throw e; };
  // A field refusal names the input it is about: the last word of its
  // label ("donor name" -> "name", "amount" -> "amount").
  const fieldKey = (label) => String(label).trim().split(/\s+/).pop();

  // ── Identity ──────────────────────────────────────────────────────
  const PLACEHOLDERS = new Set(["anon", "anonymous", "guest"]);
  const npActor = (ctx) => {
    const id = ctx?.actor?.userId ?? ctx?.userId ?? null;
    if (typeof id !== "string" || !id) return null;
    // A session id is exact: surrounding/internal whitespace, control
    // or format characters (zero-width spellings included) never alias
    // onto a real bucket, and placeholder spellings in any spacing or
    // case are signed out, never a per-user identity.
    if (id !== id.trim() || /[\s\p{Cc}\p{Cf}]/u.test(id)) return null;
    const squashed = id.normalize("NFKC").replace(/[\s\p{Cc}\p{Cf}]/gu, "").toLowerCase();
    if (!squashed || PLACEHOLDERS.has(squashed)) return null;
    return id;
  };
  const requireActor = (ctx) => {
    const u = npActor(ctx);
    if (!u) refuse("Sign in to make changes.");
    return u;
  };

  // ── Strict field validators (refuse, never coerce/truncate) ──────
  const isObj = (v) => isPlainObject(v);
  function fText(v, field, max, { required = false, allowEmpty = false } = {}) {
    if (v == null) {
      if (required) refuse(`${field} required`, fieldKey(field));
      return allowEmpty ? "" : null;
    }
    if (typeof v !== "string") refuse(`${field} must be text`, fieldKey(field));
    if (/[\r\n]/.test(v) && max <= 240) refuse(`${field} must be one line`, fieldKey(field));
    const t = v.trim();
    if (required && !t) refuse(`${field} required`, fieldKey(field));
    if (t.length > max) refuse(`${field} must be at most ${max} characters`, fieldKey(field));
    return t;
  }
  function fNum(v, field, { min = null, max = null, integer = false } = {}) {
    if (typeof v !== "number" || !Number.isFinite(v)) refuse(`${field} must be a number`, fieldKey(field));
    if (integer && !Number.isInteger(v)) refuse(`${field} must be a whole number`, fieldKey(field));
    if (min != null && v < min) refuse(`${field} must be at least ${min}`, fieldKey(field));
    if (max != null && v > max) refuse(`${field} must be at most ${max}`, fieldKey(field));
    return v;
  }
  function fMoney(v, field, { positive = false } = {}) {
    if (positive && typeof v === "number" && v <= 0) refuse(`${field} must be positive`, fieldKey(field));
    fNum(v, field, { min: positive ? 0.01 : 0, max: 1_000_000_000 });
    if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) refuse(`${field} must be to the cent`, fieldKey(field));
    return Math.round(v * 100) / 100;
  }
  function fBool(v, field) {
    if (typeof v !== "boolean") refuse(`${field} must be true or false`, fieldKey(field));
    return v;
  }
  function fEnum(v, field, allowed) {
    if (typeof v !== "string" || !allowed.includes(v)) refuse(`${field} must be one of: ${allowed.join(", ")}`, fieldKey(field));
    return v;
  }
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function validDateStr(v) {
    if (typeof v !== "string" || !DATE_RE.test(v)) return false;
    const [y, m, d] = v.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  function fDate(v, field) {
    if (typeof v !== "string" || !validDateStr(v.trim())) refuse(`${field} must be a real date (YYYY-MM-DD)`, fieldKey(field));
    return v.trim();
  }
  function fDateTime(v, field) {
    if (typeof v !== "string") refuse(`${field} must be a date`, fieldKey(field));
    const t = v.trim();
    if (validDateStr(t)) return t;
    const m = t.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/);
    if (!m || !validDateStr(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4] || 0) > 59
      || Number.isNaN(new Date(t).getTime())) refuse(`${field} must be a real date`, fieldKey(field));
    return t;
  }
  function fTime(v, field) {
    if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim())) refuse(`${field} must be a time (HH:MM)`);
    return v.trim();
  }
  function fEmail(v, field = "email") {
    const t = fText(v, field, 160, { required: true });
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(t)) refuse(`${field} must be an email address`);
    return t;
  }
  function fUrl(v, field) {
    const t = fText(v, field, 500, { required: true });
    let u;
    try { u = new URL(t); } catch { refuse(`${field} must be a web address`); }
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) {
      refuse(`${field} must be an http(s) address without embedded credentials`);
    }
    return t;
  }
  function fId(v, field = "id") { return fText(v, field, 200, { required: true }); }
  function fArray(v, field, max) {
    if (!isPlainBucket(v)) refuse(`${field} must be a list`);
    if (v.length > max) refuse(`${field} has too many entries (at most ${max})`);
    return v;
  }

  // ── Legacy-safe typed reads (projection only, never throw) ───────
  const arr = (v) => snapshotBucket(v);
  // The descriptor governing row[key], own or inherited. An accessor
  // anywhere in the chain means the value is computed per read — an
  // ephemeral getter can hand back a throwaway array, so a record
  // pushed into it is silently lost under a success claim. A proxy
  // row's descriptors are its own claims and prove nothing.
  function descriptorOf(row, key) {
    if (isProxy(row)) return { desc: null, own: false, error: true };
    try {
      let o = row;
      while (o && (typeof o === "object" || typeof o === "function")) {
        const desc = Object.getOwnPropertyDescriptor(o, key);
        if (desc) return { desc, own: o === row };
        o = Object.getPrototypeOf(o);
      }
      return null;
    } catch { return { desc: null, own: false, error: true }; }
  }
  // Stored nested bucket snapshot through the descriptor: accessor
  // buckets snapshot as absent, never as the getter's claim.
  const storedNestedSnapshot = (row, key) => {
    const found = descriptorOf(row, key);
    if (!found || !("value" in found.desc)) return [];
    return snapshotBucket(found.desc.value);
  };
  // The row's current own stored bucket for key, or null when it
  // cannot be proven (accessor/inherited/proxy/non-plain).
  function currentNestedBucket(row, key) {
    const found = descriptorOf(row, key);
    if (!found?.own || !("value" in found.desc)) return null;
    return isPlainBucket(found.desc.value) ? found.desc.value : null;
  }
  // Scalar plain-data discipline (AUDIT-26 pass4): a row's fields
  // are read through own data descriptors only. An accessor field
  // is a per-read claim (a switching email getter mails an address
  // the board never showed; accessor giftIds hide thank-you
  // coverage), so projections snapshot it as absent and actions
  // that act on identity/contact/coverage refuse or block named
  // before any mail.
  function dataSnapshot(row) {
    if (!isObj(row)) return row;
    const out = {};
    try {
      for (const k of Object.getOwnPropertyNames(row)) {
        const d = Object.getOwnPropertyDescriptor(row, k);
        if (d && "value" in d) out[k] = d.value;
      }
    } catch { /* snapshot what proved plain */ }
    return out;
  }
  // "data": own stored value. "accessor": present but not own data
  // (getter/setter, inherited, proxy claim). "absent": not present.
  function fieldKind(row, key) {
    const found = descriptorOf(row, key);
    if (!found) return "absent";
    if (found.error || !found.own || !("value" in found.desc)) return "accessor";
    return "data";
  }
  const hasAccessorField = (row, keys) => keys.some((k) => fieldKind(row, k) === "accessor");
  const rowId = (row) => (fieldKind(row, "id") === "data" ? descriptorOf(row, "id").desc.value : null);
  // Thank-you coverage ids, snapshotted intrinsically: length and
  // indices through descriptors, never the bucket's own filter —
  // a proxy giftIds with a lying filter still carries its ids.
  // Accessor/non-list giftIds are malformed coverage (unprovable),
  // never silently absent where a resend decision depends on it.
  function giftIdsSnapshot(comm) {
    const found = descriptorOf(comm, "giftIds");
    if (!found) return { present: false, malformed: false, ids: [] };
    if (found.error || !found.own || !("value" in found.desc)) {
      return { present: true, malformed: true, ids: [] };
    }
    const v = found.desc.value;
    if (!Array.isArray(v)) return { present: true, malformed: true, ids: [] };
    try {
      const lenDesc = Object.getOwnPropertyDescriptor(v, "length");
      if (!lenDesc || !("value" in lenDesc) || !Number.isInteger(lenDesc.value)
        || lenDesc.value < 0 || lenDesc.value > 20000) {
        return { present: true, malformed: true, ids: [] };
      }
      const ids = [];
      const seen = new Set();
      for (let i = 0; i < lenDesc.value; i += 1) {
        const d = Object.getOwnPropertyDescriptor(v, i);
        if (!d) continue;
        if (!("value" in d)) return { present: true, malformed: true, ids: [] };
        if (typeof d.value === "string" && !seen.has(d.value)) {
          seen.add(d.value); ids.push(d.value);
        }
      }
      return { present: true, malformed: false, ids };
    } catch { return { present: true, malformed: true, ids: [] }; }
  }
  const sText = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const sNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const sMoney = (v) => { const n = sNum(v); return n != null && n >= 0 && n <= 1e9 ? Math.round(n * 100) / 100 : null; };
  const sDate = (v) => (typeof v === "string" && (validDateStr(v.trim()) || !Number.isNaN(new Date(v).getTime()) && /^\d{4}-\d{2}-\d{2}T/.test(v)) ? v.trim() : null);
  const gtMoney = (n) => Math.round((Number(n) || 0) * 100) / 100;
  // Legacy-safe URL projection: http(s) only, never embedded
  // credentials, never whitespace/control smuggling. A legacy cover
  // image carrying user:pass projects as null on board, export and
  // the anonymous public page alike.
  const sUrl = (v, { httpsOnly = false } = {}) => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    if (!t || t.length > 500 || /[\s\p{Cc}\p{Cf}]/u.test(t)) return null;
    let u;
    try { u = new URL(t); } catch { return null; }
    if (!(httpsOnly ? u.protocol === "https:" : ["http:", "https:"].includes(u.protocol))) return null;
    if (u.username || u.password) return null;
    return t;
  };

  // ── State ─────────────────────────────────────────────────────────
  function getNonprofitState() {
    const STATE = globalThis._concordSTATE; if (!STATE) return null;
    if (!STATE.nonprofitLens || typeof STATE.nonprofitLens !== "object") STATE.nonprofitLens = {};
    // A PRESENT campaigns section is never read or normalised here
    // (AUDIT-26 pass9): rewriting a present non-Map section to an
    // empty Map before donor-delete's raw-section proof wiped the
    // campaign basis under a success delete, and reading it ran an
    // accessor section's getter before any refusal. Only a wholly
    // absent section (no descriptor anywhere in the chain) is
    // materialised, preserving the fresh-state shape; campaign
    // paths otherwise normalise at point of use via
    // campaignsOf/npMap, exactly like every other section, and
    // donor-delete proves the raw stored section (own data
    // descriptor, plain Map or absent/null) before any
    // normalisation or getter read can touch it.
    const s = STATE.nonprofitLens;
    if (!descriptorOf(s, "campaigns")) s.campaigns = new Map();
    return s;
  }
  function stateOrRefuse() {
    const s = getNonprofitState();
    if (!s) refuse("STATE unavailable");
    return s;
  }
  function saveNonprofit() { if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch { /* */ } } }
  const npId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const npIso = () => new Date().toISOString();
  function npMap(s, key) {
    if (!(s[key] instanceof Map)) s[key] = new Map();
    return s[key];
  }
  const npList = (m, u) => {
    if (!u) return [];
    if (!m.has(u) || !Array.isArray(m.get(u))) m.set(u, Array.isArray(m.get(u)) ? m.get(u) : []);
    return m.get(u);
  };
  const bucket = (s, key, u) => npList(npMap(s, key), u);
  const campaignsOf = (s, u) => bucket(s, "campaigns", u);
  const donorsOf = (s, u) => bucket(s, "donors", u);
  const pagesOf = (s, u) => bucket(s, "donationPages", u);
  const volunteersOf = (s, u) => bucket(s, "volunteers", u);
  const eventsOf = (s, u) => bucket(s, "events", u);
  const grantsOf = (s, u) => bucket(s, "grants", u);

  const CAMPAIGN_STATUS = ["active", "paused", "complete"];
  const GRANT_STATUS = ["prospect", "applied", "awarded", "reporting", "closed"];
  const PLEDGE_FREQ = ["weekly", "monthly", "quarterly", "annual"];
  const OFFLINE_METHODS = ["check", "cash", "wire", "money_order", "other"];
  const RECORDED_METHODS = [...OFFLINE_METHODS, "card", "ach", "online", "unknown"];
  const COMM_KINDS = ["thank_you", "appeal", "receipt", "custom"];

  // ── Projections (allowlist; totals derive from records) ──────────
  function projDonation(d) {
    if (!isObj(d)) return null;
    d = dataSnapshot(d);
    const amount = sMoney(d.amount);
    if (amount == null || amount <= 0) return null;
    return {
      id: sText(d.id, 200) || null, amount,
      donor: sText(d.donor, 120) || "Anonymous",
      donorId: typeof d.donorId === "string" ? d.donorId : null,
      recurring: d.recurring === true,
      at: sDate(d.at),
      ...(typeof d.message === "string" ? { message: sText(d.message, 500) } : {}),
    };
  }
  function projCampaign(c) {
    if (!isObj(c)) return null;
    c = dataSnapshot(c);
    if (!sText(c.name, 160)) return null;
    const donations = storedNestedSnapshot(c, "donations").map(projDonation).filter(Boolean);
    const raised = gtMoney(donations.reduce((n, d) => n + d.amount, 0));
    const goal = sMoney(c.goal) ?? 0;
    return {
      id: sText(c.id, 200) || null, name: sText(c.name, 160), goal,
      deadline: typeof c.deadline === "string" && validDateStr(c.deadline) ? c.deadline : null,
      status: CAMPAIGN_STATUS.includes(c.status) ? c.status : "active",
      donations, createdAt: sDate(c.createdAt),
      raised, donorCount: donations.length,
      progressPct: goal > 0 ? Math.round((raised / goal) * 100) : 0,
    };
  }
  function projGift(g) {
    if (!isObj(g)) return null;
    g = dataSnapshot(g);
    const amount = sMoney(g.amount);
    if (amount == null || amount <= 0) return null;
    return {
      id: sText(g.id, 200) || null, amount, at: sDate(g.at),
      fund: sText(g.fund, 80) || "General",
      campaign: sText(g.campaign, 160),
      method: RECORDED_METHODS.includes(g.method) ? g.method : "other",
      receiptIssued: g.receiptIssued === true,
      receiptIssuedAt: sDate(g.receiptIssuedAt),
      ackSent: g.ackSent === true,
      ...(typeof g.pledgeId === "string" ? { pledgeId: g.pledgeId } : {}),
      ...(g.recordedManually === true ? { recordedManually: true, paymentLabel: "recorded manually" } : {}),
    };
  }
  function projPledge(p) {
    if (!isObj(p)) return null;
    p = dataSnapshot(p);
    const amount = sMoney(p.amount);
    if (amount == null || amount <= 0) return null;
    return {
      id: sText(p.id, 200) || null, amount,
      frequency: PLEDGE_FREQ.includes(p.frequency) ? p.frequency : "monthly",
      recurring: p.status === "active",
      status: ["active", "paused", "cancelled"].includes(p.status) ? p.status : "paused",
      paid: sMoney(p.paid) ?? 0,
      payments: Number.isInteger(p.payments) && p.payments >= 0 ? p.payments : 0,
      startedAt: sDate(p.startedAt), nextDue: sDate(p.nextDue),
      fund: sText(p.fund, 80) || "General",
      cancelledAt: sDate(p.cancelledAt),
    };
  }
  function projComm(c) {
    if (!isObj(c)) return null;
    const coverage = giftIdsSnapshot(c);
    // An accessor status is unprovable outcome: project honestly
    // as sending/unconfirmed, never as a not-sent claim.
    const statusAccessor = fieldKind(c, "status") === "accessor";
    c = dataSnapshot(c);
    if (statusAccessor) c = { ...c, status: "sending", reason: "delivery_unconfirmed" };
    return {
      id: sText(c.id, 200) || null,
      kind: COMM_KINDS.includes(c.kind) ? c.kind : "custom",
      channel: sText(c.channel, 20) || "email",
      subject: sText(c.subject, 200), body: typeof c.body === "string" ? c.body.slice(0, 4000) : "",
      // "sending" is the reserved-before-delivery state: the log
      // entry exists before mail is attempted, and only flips to
      // sent/not_sent when delivery acceptance is known. A record
      // frozen mid-delivery stays honestly "sending" (outcome
      // unconfirmed), never a false sent or not-sent claim.
      status: c.status === "sent" ? "sent" : c.status === "sending" ? "sending" : "not_sent",
      reason: c.status === "sent" ? null
        : c.status === "sending" ? (sText(c.reason, 60) || "delivery_unconfirmed")
        : (sText(c.reason, 60) || "send_failed"),
      sentAt: sDate(c.sentAt), attemptedAt: sDate(c.attemptedAt),
      ...(c.auto === true ? { auto: true } : {}),
      // Coverage carried whole (deduped, never truncated): a
      // 501-gift sending thank-you still covers the 501st gift.
      ...(coverage.present && !coverage.malformed ? { giftIds: coverage.ids } : {}),
    };
  }
  function donorStatsFrom(gifts, pledges) {
    const totalGiven = gtMoney(gifts.reduce((n, g) => n + g.amount, 0));
    const dated = gifts.filter((g) => g.at).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return {
      totalGiven, giftCount: gifts.length,
      avgGift: gifts.length ? Math.round(totalGiven / gifts.length) : 0,
      firstGiftAt: dated[0]?.at ?? null,
      lastGiftAt: dated[dated.length - 1]?.at ?? null,
      pledgeBalance: gtMoney(pledges.reduce((n, p) => n + Math.max(0, p.amount - p.paid), 0)),
    };
  }
  function projDonor(d) {
    if (!isObj(d)) return null;
    d = dataSnapshot(d);
    if (!sText(d.name, 160)) return null;
    const gifts = storedNestedSnapshot(d, "gifts").map(projGift).filter(Boolean);
    const pledges = storedNestedSnapshot(d, "pledges").map(projPledge).filter(Boolean);
    const comms = storedNestedSnapshot(d, "comms").map(projComm).filter(Boolean);
    const stats = donorStatsFrom(gifts, pledges);
    return {
      id: sText(d.id, 200) || null, name: sText(d.name, 160),
      email: sText(d.email, 160), phone: sText(d.phone, 40),
      address: sText(d.address, 240), type: sText(d.type, 40) || "Individual",
      notes: typeof d.notes === "string" ? d.notes.slice(0, 1000) : "",
      gifts, comms, pledges, createdAt: sDate(d.createdAt),
      ...stats, commCount: comms.length,
    };
  }
  function projPage(p) {
    if (!isObj(p)) return null;
    p = dataSnapshot(p);
    if (!sText(p.title, 160) || !sText(p.slug, 60)) return null;
    const donations = storedNestedSnapshot(p, "donations").map(projDonation).filter(Boolean);
    const raised = gtMoney(donations.reduce((n, d) => n + d.amount, 0));
    const goal = sMoney(p.goal) ?? 0;
    return {
      id: sText(p.id, 200) || null, slug: sText(p.slug, 60), title: sText(p.title, 160),
      story: typeof p.story === "string" ? p.story.slice(0, 4000) : "",
      goal,
      suggestedAmounts: storedNestedSnapshot(p, "suggestedAmounts").map(sMoney).filter((n) => n != null && n > 0).slice(0, 12),
      accentColor: typeof p.accentColor === "string" && /^#[0-9a-fA-F]{6}$/.test(p.accentColor) ? p.accentColor : null,
      coverImage: sUrl(p.coverImage),
      published: p.published === true, raised, donations,
      createdAt: sDate(p.createdAt),
      donorCount: donations.length,
      progressPct: goal > 0 ? Math.round((raised / goal) * 100) : 0,
      publicUrl: `/give/${sText(p.slug, 60)}`,
    };
  }
  function projShift(sh) {
    if (!isObj(sh)) return null;
    sh = dataSnapshot(sh);
    if (!sText(sh.role, 120)) return null;
    const logged = sNum(sh.loggedHours);
    const scheduled = sNum(sh.scheduledHours);
    return {
      id: sText(sh.id, 200) || null, role: sText(sh.role, 120),
      date: typeof sh.date === "string" && validDateStr(sh.date) ? sh.date : null,
      startTime: typeof sh.startTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(sh.startTime) ? sh.startTime : "",
      endTime: typeof sh.endTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(sh.endTime) ? sh.endTime : "",
      scheduledHours: scheduled != null && scheduled >= 0 && scheduled <= 24 ? scheduled : 0,
      loggedHours: logged != null && logged >= 0 && logged <= 10000 ? logged : 0,
      status: sh.status === "completed" ? "completed" : "scheduled",
      notes: typeof sh.notes === "string" ? sh.notes.slice(0, 500) : "",
    };
  }
  function projVolunteer(v) {
    if (!isObj(v)) return null;
    v = dataSnapshot(v);
    if (!sText(v.name, 160)) return null;
    const shifts = storedNestedSnapshot(v, "shifts").map(projShift).filter(Boolean);
    return {
      id: sText(v.id, 200) || null, name: sText(v.name, 160),
      email: sText(v.email, 160), phone: sText(v.phone, 40),
      skills: storedNestedSnapshot(v, "skills").filter((x) => typeof x === "string").map((x) => x.trim().slice(0, 40)).filter(Boolean).slice(0, 50),
      availability: sText(v.availability, 120),
      shifts,
      totalHours: gtMoney(shifts.reduce((n, sh) => n + sh.loggedHours, 0)),
      status: v.status === "inactive" ? "inactive" : "active",
      signedUpAt: sDate(v.signedUpAt),
    };
  }
  function projTeam(t) {
    if (!isObj(t)) return null;
    t = dataSnapshot(t);
    if (!sText(t.captain, 120)) return null;
    const donations = storedNestedSnapshot(t, "donations").map(projDonation).filter(Boolean);
    const raised = gtMoney(donations.reduce((n, d) => n + d.amount, 0));
    const personalGoal = sMoney(t.personalGoal) ?? 0;
    return {
      id: sText(t.id, 200) || null, captain: sText(t.captain, 120),
      teamName: sText(t.teamName, 120) || `${sText(t.captain, 120)}'s Team`,
      personalGoal,
      message: typeof t.message === "string" ? t.message.slice(0, 2000) : "",
      raised, donations, createdAt: sDate(t.createdAt),
      donorCount: donations.length,
      progressPct: personalGoal > 0 ? Math.round((raised / personalGoal) * 100) : 0,
    };
  }
  function projEvent(e) {
    if (!isObj(e)) return null;
    e = dataSnapshot(e);
    if (!sText(e.name, 160)) return null;
    const teams = storedNestedSnapshot(e, "teams").map(projTeam).filter(Boolean);
    const raised = gtMoney(teams.reduce((n, t) => n + t.raised, 0));
    const goal = sMoney(e.goal) ?? 0;
    return {
      id: sText(e.id, 200) || null, name: sText(e.name, 160),
      description: typeof e.description === "string" ? e.description.slice(0, 4000) : "",
      date: typeof e.date === "string" && validDateStr(e.date) ? e.date : null,
      goal, ticketPrice: 0,
      type: sText(e.type, 40) || "fundraiser",
      teams, status: e.status === "closed" ? "closed" : "active",
      createdAt: sDate(e.createdAt),
      raised,
      donorCount: teams.reduce((n, t) => n + t.donations.length, 0),
      teamCount: teams.length,
      progressPct: goal > 0 ? Math.round((raised / goal) * 100) : 0,
    };
  }
  function projDeliverables(v) {
    return arr(v).map((d) => {
      if (!isObj(d)) return null;
      d = dataSnapshot(d);
      const label = sText(d.label ?? d.name, 160);
      if (!label) return null;
      return { label, status: ["pending", "in_progress", "completed"].includes(d.status) ? d.status : "pending" };
    }).filter(Boolean).slice(0, 50);
  }
  function projMetrics(v) {
    return arr(v).map((m) => {
      if (!isObj(m)) return null;
      m = dataSnapshot(m);
      if (!sText(m.name, 120)) return null;
      const target = sNum(m.target); const actual = sNum(m.actual);
      if (target == null || actual == null) return null;
      return { name: sText(m.name, 120), target, actual };
    }).filter(Boolean).slice(0, 50);
  }
  function grantView(g) {
    if (!isObj(g)) return null;
    g = dataSnapshot(g);
    if (!sText(g.name, 160)) return null;
    const deliverables = projDeliverables(g.deliverables);
    const completed = deliverables.filter((d) => d.status === "completed").length;
    const reportDue = typeof g.reportDue === "string" && validDateStr(g.reportDue) ? g.reportDue : null;
    const status = GRANT_STATUS.includes(g.status) ? g.status : "prospect";
    let daysRemaining = null, dueState = "no_date";
    if (reportDue) {
      daysRemaining = Math.ceil((new Date(`${reportDue}T12:00:00Z`).getTime() - Date.now()) / 86400000);
      dueState = status === "closed" ? "closed"
        : daysRemaining < 0 ? "overdue"
        : daysRemaining <= 7 ? "due_soon"
        : daysRemaining <= 30 ? "upcoming" : "on_track";
    }
    return {
      id: sText(g.id, 200) || null, name: sText(g.name, 160),
      funder: sText(g.funder, 160), amount: sMoney(g.amount) ?? 0,
      status, reportDue, deliverables, metrics: projMetrics(g.metrics),
      notes: typeof g.notes === "string" ? g.notes.slice(0, 2000) : "",
      createdAt: sDate(g.createdAt),
      daysRemaining, dueState,
      deliverableProgress: deliverables.length ? Math.round((completed / deliverables.length) * 100) : 0,
      completedDeliverables: completed, totalDeliverables: deliverables.length,
    };
  }
  const findRaw = (list, id) => arr(list).find((x) => isObj(x) && rowId(x) === id) || null;
  // A malformed legacy row (throwing getter, proxy) projects as
  // absent; it never takes the whole board/list down with it.
  const safeProj = (fn) => (row) => { try { return fn(row); } catch { return null; } };
  // Frozen/sealed/non-writable records refuse plainly BEFORE any
  // mutation or delivery, so no path can partially file, credit,
  // charge or send. Accessor properties are not safely settable.
  const MALFORMED = "That record is malformed and cannot be changed here. Nothing was changed.";
  function canSet(row, key) {
    try {
      if (!isObj(row)) return false;
      const found = descriptorOf(row, key);
      if (found?.error) return false;
      if (found) {
        if (!("value" in found.desc) || found.desc.writable !== true) return false;
        return found.own || Object.isExtensible(row);
      }
      return Object.isExtensible(row);
    } catch { return false; }
  }
  const canSetAll = (row, keys) => keys.every((k) => canSet(row, k));
  function canPush(list) {
    try {
      if (!isPlainBucket(list) || !Object.isExtensible(list)) return false;
      const desc = Object.getOwnPropertyDescriptor(list, "length");
      return !desc || desc.writable === true;
    } catch { return false; }
  }
  // Prove the nested bucket is the row's STORED bucket before any
  // record is filed into it: accessor properties refuse outright
  // (even a stable getter — storage cannot be proven), an inherited
  // array is not this row's bucket, and the stored array must
  // re-read as the identical object. A missing/non-array value is
  // replaced only when the replacement provably sticks.
  function ensureNested(row, key) {
    if (!isObj(row)) refuse(MALFORMED);
    const found = descriptorOf(row, key);
    if (found?.error) refuse(MALFORMED);
    if (found && !("value" in found.desc)) refuse(MALFORMED);
    let current = found ? found.desc.value : undefined;
    if (Array.isArray(current) && !isPlainBucket(current)) refuse(MALFORMED);
    if (Array.isArray(current)) {
      if (!found.own) refuse(MALFORMED);
      try {
        if (row[key] !== current || row[key] !== current) refuse(MALFORMED);
      } catch (e) {
        if (e?.__npRefuse) throw e;
        refuse(MALFORMED);
      }
    } else {
      if (!canSet(row, key)) refuse(MALFORMED);
      const fresh = [];
      try { row[key] = fresh; } catch { refuse(MALFORMED); }
      const after = descriptorOf(row, key);
      let reread;
      try { reread = row[key]; } catch { refuse(MALFORMED); }
      if (!after?.own || !("value" in after.desc) || after.desc.value !== fresh || reread !== fresh) {
        refuse(MALFORMED);
      }
      current = fresh;
    }
    if (!canPush(current)) refuse(MALFORMED);
    return current;
  }
  // Stored-state proof by descriptor scan — never the bucket's own
  // includes/indexOf, which a lying bucket can fake.
  const storedIn = (list, record) => snapshotBucket(list).some((x) => x === record);
  const storedCount = (list, record) =>
    snapshotBucket(list).reduce((n, x) => n + (x === record ? 1 : 0), 0);
  // Push into a bucket with the intrinsic operation, refusing
  // plainly if the bucket cannot take it — including a push that
  // silently stores nothing.
  function pushRecord(list, record) {
    if (!canPush(list)) refuse(MALFORMED);
    const before = storedCount(list, record);
    try { arrayPush.call(list, record); } catch { refuse(MALFORMED); }
    if (storedCount(list, record) !== before + 1) refuse(MALFORMED);
    return record;
  }
  // A splice shifts every later index and deletes the tail index:
  // a present index that is not writable+configurable makes the
  // splice fail PART-WAY (the target overwritten by its neighbour)
  // under a nothing-changed refusal. Prove the whole bucket
  // spliceable before any splice — or any cascade that precedes it.
  function canSplice(list) {
    if (!canPush(list)) return false;
    try {
      const len = Object.getOwnPropertyDescriptor(list, "length").value;
      for (let idx = 0; idx < len; idx += 1) {
        const d = Object.getOwnPropertyDescriptor(list, idx);
        if (d && (!("value" in d) || d.writable !== true || d.configurable !== true)) {
          return false;
        }
      }
      return true;
    } catch { return false; }
  }
  function removeRecord(list, record) {
    try {
      if (!canSplice(list)) return false;
      // Identity resolves to the STORED index: splicing a compacted
      // snapshot index into a sparse bucket deletes the wrong row.
      const entry = storedEntries(list).find((e) => e.value === record);
      if (!entry) return false;
      const before = storedCount(list, record);
      arraySplice.call(list, entry.index, 1);
      return storedCount(list, record) === before - 1;
    } catch { return false; }
  }
  function removeAt(list, index) {
    if (!canSplice(list)) refuse(MALFORMED);
    // index is a snapshot (compacted) index; map it to the stored
    // index of that exact record before splicing.
    const entry = storedEntries(list)[index];
    if (!entry) refuse(MALFORMED);
    const before = storedCount(list, entry.value);
    try { arraySplice.call(list, entry.index, 1); } catch { refuse(MALFORMED); }
    if (storedCount(list, entry.value) !== before - 1) refuse(MALFORMED);
  }
  // Assign a validated patch only when every field can be set, so a
  // frozen field never leaves a half-applied update behind.
  function assignPatch(row, patch) {
    if (!canSetAll(row, Object.keys(patch))) refuse(MALFORMED);
    const prior = {};
    for (const k of Object.keys(patch)) {
      const found = descriptorOf(row, k);
      prior[k] = found && "value" in found.desc
        ? { had: true, value: found.desc.value } : { had: false, value: undefined };
    }
    const rollback = () => {
      for (const k of Object.keys(patch)) {
        try {
          if (prior[k].had) row[k] = prior[k].value;
          else delete row[k];
        } catch { /* guarded */ }
      }
    };
    try { Object.assign(row, patch); } catch { rollback(); refuse(MALFORMED); }
    // Verify by independent stored state: every patched field must
    // now be the row's own stored data value, not merely a set that
    // reported success (proxy/accessor no-op sets refuse above, and
    // this catches any remaining silent no-op).
    for (const k of Object.keys(patch)) {
      const found = descriptorOf(row, k);
      if (!found?.own || !("value" in found.desc) || found.desc.value !== patch[k]) {
        rollback();
        refuse(MALFORMED);
      }
    }
  }

  // ── Benches (stated inputs only; malformed refuses) ───────────────
  const benchInput = (artifact, params) => ({ ...(isObj(artifact?.data) ? artifact.data : {}), ...params });

  register("nonprofit", "donorRetention", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const history = input.givingHistory == null ? [] : fArray(input.givingHistory, "givingHistory", 10000);
    const year = input.year == null ? new Date().getUTCFullYear()
      : fNum(input.year, "year", { integer: true, min: 1900, max: 2100 });
    const current = new Set(), prior = new Set();
    for (const g of history) {
      if (!isObj(g)) refuse("givingHistory entries must be records");
      const donorKey = g.donorId ?? g.name;
      if (typeof donorKey !== "string" || !donorKey.trim()) refuse("givingHistory entries need a donorId or name");
      const date = fDateTime(g.date, "givingHistory date");
      const y = new Date(date.length === 10 ? `${date}T00:00:00Z` : date).getUTCFullYear();
      if (y === year) current.add(donorKey.trim());
      if (y === year - 1) prior.add(donorKey.trim());
    }
    const retained = [...prior].filter((d) => current.has(d)).length;
    return { ok: true, result: {
      retentionRate: prior.size ? Math.round((retained / prior.size) * 100) : null,
      retained, priorTotal: prior.size, currentTotal: current.size,
      period: `${year - 1}-${year}`,
    } };
  });

  register("nonprofit", "grantReporting", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const deliverables = input.deliverables == null ? [] : fArray(input.deliverables, "deliverables", 500);
    const metrics = input.impactMetrics == null ? [] : fArray(input.impactMetrics, "impactMetrics", 500);
    for (const d of deliverables) {
      if (!isObj(d) || typeof (d.name ?? d.label) !== "string" || !(d.name ?? d.label).trim()) refuse("deliverables need a name");
      if (d.status != null) fEnum(d.status, "deliverable status", ["pending", "in_progress", "completed"]);
    }
    for (const m of metrics) {
      if (!isObj(m) || typeof m.name !== "string" || !m.name.trim()) refuse("impactMetrics need a name");
      fNum(m.target, "metric target"); fNum(m.actual, "metric actual");
    }
    const completed = deliverables.filter((d) => d.status === "completed").length;
    return { ok: true, result: {
      grantId: typeof artifact?.id === "string" ? artifact.id : null,
      grantName: typeof artifact?.title === "string" ? artifact.title : (sText(input.name, 160) || null),
      funder: input.funder == null || input.funder === "" ? null
        : fText(input.funder, "funder", 160, { required: true }),
      amount: input.amount == null ? 0 : fMoney(input.amount, "amount"),
      deliverableProgress: deliverables.length ? Math.round((completed / deliverables.length) * 100) : 0,
      completedDeliverables: completed, totalDeliverables: deliverables.length,
      impactSummary: metrics.map((m) => ({ name: m.name.trim(), target: m.target, actual: m.actual, achieved: m.actual >= m.target })),
      generatedAt: npIso(),
    } };
  });

  register("nonprofit", "volunteerMatch", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const skills = input.skills == null ? [] : fArray(input.skills, "skills", 200);
    const availability = input.availability == null ? [] : fArray(input.availability, "availability", 200);
    const needs = input.programNeeds == null ? [] : fArray(input.programNeeds, "programNeeds", 200);
    for (const s of skills) if (typeof s !== "string") refuse("skills must be text");
    for (const a of availability) if (typeof a !== "string") refuse("availability must be text");
    const matches = needs.map((need) => {
      if (!isObj(need)) refuse("programNeeds entries must be records");
      const program = fText(need.program, "program", 160, { required: true });
      const skill = fText(need.skill, "skill", 120, { required: true });
      const schedule = need.schedule == null ? null : fText(need.schedule, "schedule", 120, { required: true });
      return {
        program, requiredSkill: skill,
        matched: skills.some((s) => s.toLowerCase().includes(skill.toLowerCase())),
        availabilityMatch: !schedule || availability.some((a) => a === schedule),
      };
    });
    return { ok: true, result: {
      volunteer: typeof artifact?.title === "string" ? artifact.title : (sText(input.name, 160) || null),
      matches,
      matchScore: matches.length ? Math.round((matches.filter((m) => m.matched && m.availabilityMatch).length / matches.length) * 100) : null,
    } };
  });

  register("nonprofit", "campaignProgress", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const goal = input.goalAmount == null ? 0 : fMoney(input.goalAmount, "goalAmount");
    const raised = input.raisedAmount == null ? 0 : fMoney(input.raisedAmount, "raisedAmount");
    const donorCount = input.donorCount == null ? 0
      : fNum(input.donorCount, "donorCount", { integer: true, min: 0, max: 1e9 });
    const start = input.startDate == null ? new Date() : new Date(fDateTime(input.startDate, "startDate"));
    const end = input.endDate == null ? new Date() : new Date(fDateTime(input.endDate, "endDate"));
    const totalDays = Math.max(1, (end - start) / 86400000);
    const elapsedDays = Math.max(0, (Date.now() - start) / 86400000);
    const dailyRate = elapsedDays > 0 ? raised / elapsedDays : 0;
    const projected = Math.round(dailyRate * totalDays);
    return { ok: true, result: {
      campaign: typeof artifact?.title === "string" ? artifact.title : (sText(input.name, 160) || null),
      goal, raised,
      percentComplete: goal > 0 ? Math.round((raised / goal) * 100) : 0,
      donorCount, dailyRate: Math.round(dailyRate), projected,
      onTrack: goal > 0 && projected >= goal,
    } };
  });

  // ── Public filings lookup (sourced or plainly unavailable) ───────
  async function fetchJson(url) {
    let r;
    try {
      r = await fetch(url, typeof AbortSignal !== "undefined" && AbortSignal.timeout
        ? { signal: AbortSignal.timeout(8000) } : undefined);
    } catch { refuse("propublica unreachable"); }
    return r;
  }
  register("nonprofit", "lookup-org-by-ein", async (ctx, artifact, params) => {
    if (typeof params.ein !== "string" || !params.ein.trim()) refuse("ein required (9-digit IRS EIN)");
    const ein = params.ein.replace(/[\s-]/g, "");
    if (!/^\d{9}$/.test(ein)) refuse(`ein must be 9 digits (got ${ein.replace(/\D/g, "").length})`);
    const r = await fetchJson(`${PROPUBLICA_BASE}/organizations/${ein}.json`);
    if (r.status === 404) refuse(`EIN not found in ProPublica Nonprofit Explorer: ${ein}`);
    if (!r.ok) refuse("propublica unreachable");
    let data;
    try { data = await r.json(); } catch { refuse("propublica unreachable"); }
    const org = isObj(data?.organization) ? data.organization : {};
    const filings = arr(data?.filings_with_data).slice(0, 50).map((f) => {
      const rev = sNum(f?.totrevenue); const exp = sNum(f?.totfuncexpns);
      return {
        taxPeriod: sNum(f?.tax_prd), year: sNum(f?.tax_prd_yr),
        totalRevenue: rev, totalExpenses: exp, totalAssets: sNum(f?.totassetsend),
        netIncome: rev != null && exp != null ? rev - exp : null,
        pdfUrl: sUrl(f?.pdf_url, { httpsOnly: true }),
      };
    });
    return { ok: true, result: {
      ein: typeof org.ein === "string" && /^\d+$/.test(org.ein) ? org.ein : (sNum(org.ein) ?? ein),
      name: sText(org.name, 300) || null,
      dbaName: sText(org.sub_name, 300) || null,
      address: {
        line1: sText(org.address, 300) || null, city: sText(org.city, 120) || null,
        state: sText(org.state, 40) || null, zip: sText(org.zipcode, 20) || null,
      },
      nteeCode: sText(org.ntee_code, 20) || null,
      nteeClassification: sText(org.ntee_classification, 120) || null,
      rulingYear: typeof org.ruling_date === "string" && /^\d{4}/.test(org.ruling_date)
        ? Number(org.ruling_date.slice(0, 4)) : null,
      taxExemptStatus: Number.isInteger(org.subsection_code) ? `501(c)(${org.subsection_code})` : null,
      deductible: org.deductibility === 1,
      assetAmount: sNum(org.asset_amount), incomeAmount: sNum(org.income_amount),
      revenueAmount: sNum(org.revenue_amount),
      filings, source: "propublica-nonprofit-explorer",
    } };
  });

  register("nonprofit", "search-orgs", async (ctx, artifact, params) => {
    const query = fText(params.query, "query", 120, { required: true });
    if (query.length < 3) refuse("query must be at least 3 characters");
    const state = params.state == null || params.state === "" ? null
      : fText(params.state, "state", 2, { required: true }).toUpperCase();
    if (state && !/^[A-Z]{2}$/.test(state)) refuse("state must be a 2-letter code");
    const ntee = params.ntee == null || params.ntee === "" ? null
      : fText(params.ntee, "ntee", 10, { required: true });
    if (ntee && !/^[A-Za-z0-9]+$/.test(ntee)) refuse("ntee must be a code");
    const page = params.page == null ? 0 : fNum(params.page, "page", { integer: true, min: 0, max: 100 });
    const stateQs = state ? `&state%5Bid%5D=${encodeURIComponent(state)}` : "";
    const nteeQs = ntee ? `&ntee%5Bid%5D=${encodeURIComponent(ntee)}` : "";
    const r = await fetchJson(`${PROPUBLICA_BASE}/search.json?q=${encodeURIComponent(query)}&page=${page}${stateQs}${nteeQs}`);
    if (r.status === 404) {
      return { ok: true, result: { orgs: [], totalResults: 0, numPages: 0, curPage: page,
        query, state, ntee, source: "propublica-nonprofit-explorer" } };
    }
    if (!r.ok) refuse("propublica unreachable");
    let data;
    try { data = await r.json(); } catch { refuse("propublica unreachable"); }
    const orgs = arr(data?.organizations).slice(0, 100).map((o) => ({
      ein: typeof o?.ein === "string" && /^\d+$/.test(o.ein) ? o.ein : sNum(o?.ein), name: sText(o?.name, 300) || null,
      city: sText(o?.city, 120) || null, state: sText(o?.state, 40) || null,
      nteeCode: sText(o?.ntee_code, 20) || null, score: sNum(o?.score),
      rulingYear: typeof o?.ruling_date === "string" && /^\d{4}/.test(o.ruling_date)
        ? Number(o.ruling_date.slice(0, 4)) : null,
    }));
    return { ok: true, result: {
      orgs,
      totalResults: sNum(data?.total_results) ?? orgs.length,
      numPages: sNum(data?.num_pages) ?? 0,
      curPage: sNum(data?.cur_page) ?? page,
      query, state, ntee, source: "propublica-nonprofit-explorer",
    } };
  });

  // ── Campaigns + donation records ─────────────────────────────────
  register("nonprofit", "campaign-create", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const campaign = {
      id: npId("cmp"),
      name: fText(params.name, "campaign name", 160, { required: true }),
      goal: params.goal == null ? 0 : fMoney(params.goal, "goal"),
      deadline: params.deadline == null || params.deadline === "" ? null : fDate(params.deadline, "deadline"),
      status: params.status == null ? "active" : fEnum(params.status, "status", CAMPAIGN_STATUS),
      donations: [], createdAt: npIso(),
    };
    pushRecord(campaignsOf(s, u), campaign); saveNonprofit();
    return { ok: true, result: { campaign: projCampaign(campaign) } };
  });
  register("nonprofit", "campaign-list", (ctx) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    const campaigns = u ? arr(campaignsOf(s, u)).map(safeProj(projCampaign)).filter(Boolean) : [];
    return { ok: true, result: { campaigns, count: campaigns.length } };
  });
  register("nonprofit", "campaign-update", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const c = findRaw(campaignsOf(s, u), fId(params.id, "campaign id"));
    if (!c) refuse("campaign not found");
    const patch = {};
    if (params.name !== undefined) patch.name = fText(params.name, "campaign name", 160, { required: true });
    if (params.goal !== undefined) patch.goal = fMoney(params.goal, "goal");
    if (params.status !== undefined) patch.status = fEnum(params.status, "status", CAMPAIGN_STATUS);
    if (params.deadline !== undefined) {
      patch.deadline = params.deadline === null || params.deadline === "" ? null : fDate(params.deadline, "deadline");
    }
    assignPatch(c, patch); saveNonprofit();
    return { ok: true, result: { campaign: projCampaign(c) } };
  });
  register("nonprofit", "campaign-delete", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const list = campaignsOf(s, u);
    const i = arr(list).findIndex((x) => isObj(x) && rowId(x) === fId(params.id, "campaign id"));
    if (i < 0) refuse("campaign not found");
    removeAt(list, i); saveNonprofit();
    return { ok: true, result: { deleted: params.id } };
  });
  register("nonprofit", "donation-log", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const c = findRaw(campaignsOf(s, u), fId(params.campaignId, "campaignId"));
    if (!c) refuse("campaign not found");
    if (hasAccessorField(c, ["status"])) refuse(MALFORMED);
    if (dataSnapshot(c).status === "complete") refuse("campaign is complete — reopen it before recording another donation");
    const donation = {
      id: npId("don"),
      amount: fMoney(params.amount, "amount", { positive: true }),
      donor: params.donor == null || params.donor === "" ? "Anonymous"
        : fText(params.donor, "donor", 120, { required: true }),
      recurring: params.recurring == null ? false : fBool(params.recurring, "recurring"),
      at: npIso(),
    };
    pushRecord(ensureNested(c, "donations"), donation); saveNonprofit();
    return { ok: true, result: { donation: projDonation(donation) } };
  });
  register("nonprofit", "nonprofit-dashboard", (ctx) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    if (!u) {
      return { ok: true, result: { campaigns: 0, active: 0, totalRaised: 0, donations: 0, recurringDonors: 0 } };
    }
    const campaigns = arr(campaignsOf(s, u)).map(safeProj(projCampaign)).filter(Boolean);
    const allDonations = campaigns.flatMap((c) => c.donations);
    const recurringKeys = new Set();
    allDonations.forEach((gift, i) => {
      if (!gift.recurring) return;
      recurringKeys.add(gift.donorId ? `donor:${gift.donorId}`
        : gift.donor.toLowerCase() === "anonymous" ? `anon-gift:${gift.id ?? `row-${i}`}`
        : `name:${gift.donor.toLowerCase()}`);
    });
    arr(donorsOf(s, u)).map(safeProj(projDonor)).filter(Boolean).forEach((donor, i) => {
      if (donor.pledges.some((p) => p.status === "active")) {
        recurringKeys.add(`donor:${donor.id ?? `row-${i}`}`);
      }
    });
    return { ok: true, result: {
      campaigns: campaigns.length,
      active: campaigns.filter((c) => c.status === "active").length,
      totalRaised: gtMoney(allDonations.reduce((n, d) => n + d.amount, 0)),
      donations: allDonations.length,
      recurringDonors: recurringKeys.size,
      recurringBasis: "Distinct recurring campaign-gift names/ids plus donors with an active pledge record; the two bases may overlap.",
    } };
  });

  // ── Donor CRM ─────────────────────────────────────────────────────
  register("nonprofit", "donor-create", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const donor = {
      id: npId("dnr"),
      name: fText(params.name, "donor name", 160, { required: true }),
      email: params.email == null || params.email === "" ? "" : fEmail(params.email),
      phone: params.phone == null ? "" : fText(params.phone, "phone", 40, { allowEmpty: true }),
      address: params.address == null ? "" : fText(params.address, "address", 240, { allowEmpty: true }),
      type: params.type == null || params.type === "" ? "Individual" : fText(params.type, "type", 40, { required: true }),
      notes: params.notes == null ? "" : fText(params.notes, "notes", 1000, { allowEmpty: true }),
      gifts: [], comms: [], pledges: [], createdAt: npIso(),
    };
    pushRecord(donorsOf(s, u), donor); saveNonprofit();
    return { ok: true, result: { donor: projDonor(donor) } };
  });
  register("nonprofit", "donor-list", (ctx) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    const donors = u ? arr(donorsOf(s, u)).map(safeProj(projDonor)).filter(Boolean) : [];
    return { ok: true, result: { donors, count: donors.length } };
  });
  register("nonprofit", "donor-update", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const d = findRaw(donorsOf(s, u), fId(params.id, "donor id"));
    if (!d) refuse("donor not found");
    const patch = {};
    if (params.name !== undefined) patch.name = fText(params.name, "donor name", 160, { required: true });
    if (params.email !== undefined) patch.email = params.email === "" ? "" : fEmail(params.email);
    if (params.phone !== undefined) patch.phone = fText(params.phone, "phone", 40, { allowEmpty: true });
    if (params.address !== undefined) patch.address = fText(params.address, "address", 240, { allowEmpty: true });
    if (params.type !== undefined) patch.type = fText(params.type, "type", 40, { required: true });
    if (params.notes !== undefined) patch.notes = fText(params.notes, "notes", 1000, { allowEmpty: true });
    assignPatch(d, patch); saveNonprofit();
    return { ok: true, result: { donor: projDonor(d) } };
  });
  register("nonprofit", "donor-delete", (ctx, artifact, params) => {
    const u = requireActor(ctx);
    const id = fId(params.id, "donor id");
    // Raw state container + donors section/entry proven before any
    // normalisation or getter read (AUDIT-26 pass10): donorsOf
    // (npMap/npList) wiped a present non-Map donors section or
    // non-array donors entry under a donor-not-found refusal, and
    // an accessor donors getter ran before the campaigns proof —
    // a stateful getter swapped the campaigns basis away and the
    // donor deleted ok=true leaving a counted orphan. So this
    // action never calls getNonprofitState/donorsOf: the container
    // is read through its own data descriptor (accessor/inherited
    // container refuses with the getter uncalled, an absent/null
    // container is an absent basis refusing donor-not-found with
    // nothing materialised), and every top-level section it walks
    // — donors first, then campaigns/pages/events — is proven the
    // same way: absent/null section or entry is an absent basis,
    // a present section must be a plain Map read intrinsically
    // (never through shadowed has/get, proxy traps uncalled)
    // holding a plain bucket, anything else refuses MALFORMED
    // with the stored section/entry intact same-object.
    const STATE = globalThis._concordSTATE;
    if (!STATE || typeof STATE !== "object") refuse("STATE unavailable");
    const containerFound = descriptorOf(STATE, "nonprofitLens");
    if (containerFound?.error) refuse(MALFORMED);
    if (!containerFound) refuse("donor not found");
    if (!containerFound.own || !("value" in containerFound.desc)) refuse(MALFORMED);
    const s = containerFound.desc.value;
    if (s == null) refuse("donor not found");
    if (typeof s !== "object" || isProxy(s) || Array.isArray(s)) refuse(MALFORMED);
    const proveTopBucket = (key) => {
      const found = descriptorOf(s, key);
      if (found?.error) refuse(MALFORMED);
      if (!found) return [];
      if (!found.own || !("value" in found.desc)) refuse(MALFORMED);
      const map = found.desc.value;
      if (map == null) return [];
      if (isProxy(map) || !(map instanceof Map)
        || Object.getPrototypeOf(map) !== Map.prototype) refuse(MALFORMED);
      if (!Map.prototype.has.call(map, u)) return [];
      const bucketValue = Map.prototype.get.call(map, u);
      if (bucketValue == null) return [];
      if (!isPlainBucket(bucketValue)) refuse(MALFORMED);
      return bucketValue;
    };
    const list = proveTopBucket("donors");
    const rows = arr(list);
    const i = rows.findIndex((x) => isObj(x) && rowId(x) === id);
    if (i < 0) refuse("donor not found");
    if (!canSplice(list)) refuse(MALFORMED);
    // Removal is verified by record identity and counts, never by
    // "no row carries this id afterwards": legacy duplicate-id
    // twins share the id, so an id-absence check trips on the
    // surviving twin after a real delete (AUDIT-26 pass5).
    const target = rows[i];
    const entry = storedEntries(list).find((e) => e.value === target);
    if (!entry) refuse(MALFORMED);
    const idCount = (rs) => rs.filter((x) => isObj(x) && rowId(x) === id).length;
    const idCountBefore = idCount(rows);
    const recordCountBefore = storedCount(list, target);
    const storedTotalBefore = rows.length;
    // Cascade plan first, across EVERY basis that can carry this
    // donor's credit: import remaps source donor ids onto campaign,
    // giving-page AND event-team donations alike (AUDIT-26 pass7),
    // so a plan that walks campaigns only deletes the donor and
    // leaves a counted page/team orphan under success. Every owner
    // row that would change must be settable before any of them
    // (or the donor) is touched.
    const cascade = [];
    const planDonations = (owner, reconcileRaised) => {
      // An owner whose donations cannot be proven plain might hold
      // this donor's credit: refuse rather than delete the donor
      // and leave the credit behind.
      if (!isObj(owner)) refuse(MALFORMED);
      const found = descriptorOf(owner, "donations");
      if (found?.error || (found && !("value" in found.desc))) refuse(MALFORMED);
      const donations = found ? found.desc.value : null;
      if (donations == null) return;
      if (!isPlainBucket(donations)) refuse(MALFORMED);
      const stored = snapshotBucket(donations);
      // Credit identity is read through the own data descriptor
      // only (AUDIT-26 pass6): an accessor donorId — throwing, or
      // returning another (or even the target) id — is a per-read
      // claim, so the row might be this donor's credit and cannot
      // be proven kept or cascaded. Refuse before any mutation
      // rather than delete the donor and leave a counted orphan
      // under success. Absent donorId is an anonymous credit, kept.
      for (const d of stored) {
        if (d && (typeof d === "object" || typeof d === "function")
          && fieldKind(d, "donorId") === "accessor") {
          refuse(MALFORMED);
        }
      }
      // A non-plain credit row (class instance, Date, array, …)
      // carrying data target donorId cascades like a plain row
      // (AUDIT-26 pass8): kept by an isObj gate it survives the
      // delete, and restoring its proto in place reveals a counted
      // orphan naming the deleted donor. Identity is the own data
      // descriptor for every object credit, plain or not; absent
      // (anonymous) and unrelated data donorId rows are kept.
      const kept = stored.filter((d) => {
        if (!d || (typeof d !== "object" && typeof d !== "function")) return true;
        const donorId = fieldKind(d, "donorId") === "data"
          ? descriptorOf(d, "donorId").desc.value : null;
        return donorId !== id;
      });
      if (kept.length === stored.length) return;
      if (!canSet(owner, "donations")) refuse(MALFORMED);
      // Pages/teams carry a stored `raised` beside the derived
      // total: reconcile it to the kept credits in the same plan,
      // proven settable before any mutation, restored on rollback.
      let priorRaised = null;
      let nextRaised = null;
      if (reconcileRaised) {
        if (!canSet(owner, "raised")) refuse(MALFORMED);
        const raisedFound = descriptorOf(owner, "raised");
        priorRaised = raisedFound?.own && "value" in raisedFound.desc
          ? { own: true, value: raisedFound.desc.value } : { own: false, value: null };
        nextRaised = gtMoney(kept.map(projDonation).filter(Boolean)
          .reduce((n, d) => n + d.amount, 0));
      }
      cascade.push({ owner, prior: donations, kept, priorRaised, nextRaised });
    };
    // Cascade bases proven plain before planning (AUDIT-26
    // pass8/9, proveTopBucket above): a non-plain
    // campaigns/pages/events bucket (subclass, accessor-index,
    // proxy) snapshots as absent, so the plan walks nothing and
    // the donor deletes ok=true while the credit still sits in
    // state — repairing the bucket shape in place reveals a
    // counted orphan naming the deleted donor. A present non-Map
    // section refuses intact instead of being wiped, and an
    // accessor section refuses through its descriptor with the
    // getter uncalled; campaigns is proven only after the donor
    // lookup, so a donor-not-found refusal never touches it.
    const campaignBucket = proveTopBucket("campaigns");
    const pageBucket = proveTopBucket("donationPages");
    const eventBucket = proveTopBucket("events");
    for (const campaign of arr(campaignBucket)) planDonations(campaign, false);
    for (const page of arr(pageBucket)) planDonations(page, true);
    for (const event of arr(eventBucket)) {
      if (!isObj(event)) refuse(MALFORMED);
      const found = descriptorOf(event, "teams");
      if (found?.error || (found && !("value" in found.desc))) refuse(MALFORMED);
      const teams = found ? found.desc.value : null;
      if (teams == null) continue;
      if (!isPlainBucket(teams)) refuse(MALFORMED);
      for (const team of snapshotBucket(teams)) planDonations(team, true);
    }
    try {
      for (const step of cascade) {
        step.owner.donations = step.kept;
        const storedDonations = descriptorOf(step.owner, "donations");
        if (!storedDonations?.own || !("value" in storedDonations.desc)
          || storedDonations.desc.value !== step.kept) {
          throw new Error("cascade not stored");
        }
        if (step.nextRaised != null) {
          step.owner.raised = step.nextRaised;
          const storedRaised = descriptorOf(step.owner, "raised");
          if (!storedRaised?.own || !("value" in storedRaised.desc)
            || storedRaised.desc.value !== step.nextRaised) {
            throw new Error("cascade raised not stored");
          }
        }
      }
      removeAt(list, i);
      if (storedCount(list, target) !== recordCountBefore - 1
        || idCount(arr(list)) !== idCountBefore - 1) {
        throw new Error("donor removal not verified");
      }
    } catch {
      // Roll back BOTH halves: a cleanly removed donor row is
      // re-inserted at its stored index (sparse holes restore
      // exactly) and every cascaded credit (and stored raised) on
      // every basis is restored, so the refusal's "nothing was
      // changed" is true.
      try {
        if (storedCount(list, target) === recordCountBefore - 1
          && arr(list).length === storedTotalBefore - 1) {
          arraySplice.call(list, Math.min(entry.index, list.length), 0, target);
        }
      } catch { /* guarded */ }
      for (const step of cascade) {
        try { step.owner.donations = step.prior; } catch { /* guarded */ }
        if (step.priorRaised) {
          try {
            if (step.priorRaised.own) step.owner.raised = step.priorRaised.value;
            else delete step.owner.raised;
          } catch { /* guarded */ }
        }
      }
      refuse(MALFORMED);
    }
    saveNonprofit();
    return { ok: true, result: { deleted: id } };
  });
  register("nonprofit", "donor-gift-log", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const d = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
    if (!d) refuse("donor not found");
    const amount = fMoney(params.amount, "amount", { positive: true });
    const method = params.method == null ? "check" : fEnum(params.method, "method", OFFLINE_METHODS);
    const campaignLabel = params.campaign == null ? "" : fText(params.campaign, "campaign", 160, { allowEmpty: true });
    const gift = {
      id: npId("gft"), amount,
      at: params.date == null || params.date === "" ? npIso() : fDateTime(params.date, "date"),
      fund: params.fund == null || params.fund === "" ? "General" : fText(params.fund, "fund", 80, { required: true }),
      campaign: campaignLabel, method,
      receiptIssued: false, ackSent: false,
    };
    let campaign = null;
    if (campaignLabel) {
      // A malformed (proxy/accessor-identity) campaign row might be
      // the named link target: refuse rather than file the donor
      // gift alone under a success claim.
      for (const row of arr(campaignsOf(s, u))) {
        if (!isObj(row)) refuse(MALFORMED);
        for (const k of ["id", "name", "status"]) {
          const found = descriptorOf(row, k);
          if (found?.error || (found && !("value" in found.desc))) refuse(MALFORMED);
        }
      }
      const byId = findRaw(campaignsOf(s, u), campaignLabel);
      const byName = arr(campaignsOf(s, u)).filter((c) =>
        isObj(c) && dataSnapshot(c).name === campaignLabel);
      campaign = byId || (byName.length === 1 ? byName[0] : null);
    }
    // Same complete-campaign rule as donation-log, on both the id
    // and unique-name link shapes — never a silent bypass credit.
    if (campaign && dataSnapshot(campaign).status === "complete") {
      refuse("campaign is complete — reopen it before recording another donation");
    }
    // Both nested buckets are proven writable before either push,
    // so a frozen donor/campaign row cannot partially credit.
    const gifts = ensureNested(d, "gifts");
    const donations = campaign ? ensureNested(campaign, "donations") : null;
    const credit = campaign ? {
      id: gift.id, amount, at: gift.at,
      donor: sText(dataSnapshot(d).name, 120) || "Anonymous",
      donorId: rowId(d), recurring: false,
    } : null;
    try {
      if (donations) pushRecord(donations, credit);
      pushRecord(gifts, gift);
      if ((donations && !storedIn(donations, credit)) || !storedIn(gifts, gift)) {
        throw new Error("gift not stored");
      }
    } catch {
      if (donations) removeRecord(donations, credit);
      removeRecord(gifts, gift);
      refuse(MALFORMED);
    }
    saveNonprofit();
    const campaignLinked = Boolean(campaign);
    return { ok: true, result: { gift: projGift(gift), donor: projDonor(d), campaignLinked } };
  });
  register("nonprofit", "donor-segment", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    const majorThreshold = params.majorThreshold == null ? 1000 : fMoney(params.majorThreshold, "majorThreshold");
    const lapsedDays = params.lapsedDays == null ? 365
      : fNum(params.lapsedDays, "lapsedDays", { integer: true, min: 0, max: 36500 });
    const donors = u ? arr(donorsOf(s, u)).map(safeProj(projDonor)).filter(Boolean) : [];
    const seg = { major: [], midLevel: [], firstTime: [], lapsed: [], recurring: [], prospect: [] };
    for (const d of donors) {
      if (d.totalGiven >= majorThreshold && d.giftCount > 0) seg.major.push(d);
      else if (d.totalGiven > 0) seg.midLevel.push(d);
      if (d.giftCount === 1) seg.firstTime.push(d);
      if (d.giftCount === 0) seg.prospect.push(d);
      if (d.lastGiftAt && (Date.now() - new Date(d.lastGiftAt).getTime()) / 86400000 > lapsedDays) seg.lapsed.push(d);
      if (d.pledges.some((p) => p.status === "active")) seg.recurring.push(d);
    }
    return { ok: true, result: {
      segments: seg,
      summary: Object.fromEntries(Object.entries(seg).map(([k, v]) => [k, v.length])),
      totalDonors: donors.length, majorThreshold, lapsedDays,
    } };
  });

  // ── Donor messages (sent only on delivery acceptance) ────────────
  // The recipient is snapshotted from stored data fields before
  // reserve/delivery: mail goes only to the address the record
  // shows, never to a per-read accessor claim.
  function mailRecipient(d) {
    if (hasAccessorField(d, ["id", "name", "email"])) return null;
    const view = safeProj(projDonor)(d);
    if (!view) return null;
    return { view, name: view.name, email: view.email };
  }
  // A comm log row whose identity/coverage fields are accessor-
  // backed (or a proxy row) cannot prove what was already sent:
  // mail paths refuse/block named rather than act around it.
  const commLogMalformed = (d) => storedNestedSnapshot(d, "comms").some((c) =>
    isProxy(c) || (isObj(c) && (hasAccessorField(c,
      ["id", "kind", "status", "subject", "body", "auto"])
      || giftIdsSnapshot(c).malformed)));
  async function deliverDonorMail(ctx, recipient, mail) {
    const email = sText(recipient?.email, 160);
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return { ok: false, reason: "no_email" };
    const display = sText(recipient?.name, 160).replace(/[<>"\r\n]/g, "").trim();
    const payload = { to: display ? `${display} <${email}>` : email, subject: mail.subject, body: mail.body };
    try {
      const sent = testMailer
        ? await testMailer(payload)
        : (ctx?.db ? await writeGmailMessage(ctx.db, npActor(ctx), payload) : { ok: false, reason: "no_gmail_linked" });
      if (sent?.ok) return { ok: true };
      return { ok: false, reason: mailFailureReason(sent) };
    } catch {
      return { ok: false, reason: "send_failed" };
    }
  }
  function composeMessage(kind, donor, params) {
    const name = sText(donor?.name, 160).split(" ")[0] || "Friend";
    if (kind === "thank_you") {
      return { subject: `Thank you, ${name}`,
        body: `Dear ${name},\n\nThank you for your generous gift. Your support directly powers our mission. We are deeply grateful to have you as part of our community.\n\nWith gratitude,\nThe Team` };
    }
    if (kind === "appeal") {
      const cause = params.cause == null || params.cause === "" ? "our work"
        : fText(params.cause, "cause", 120, { required: true });
      return { subject: `Help us continue ${cause}`,
        body: `Dear ${name},\n\nWe are reaching out because your past support has made a real difference. Today we invite you to give again so we can continue ${cause}.\n\nEvery gift counts.\n\nWarmly,\nThe Team` };
    }
    if (kind === "receipt") {
      const gifts = arr(donor?.gifts).map(projGift).filter(Boolean);
      if (!gifts.length) refuse("no recorded gift to receipt for this donor");
      let gift = gifts[gifts.length - 1];
      if (params.giftId != null) {
        gift = gifts.find((g) => g.id === fId(params.giftId, "giftId")) || null;
        if (!gift) refuse("gift not found for this donor");
      } else if (params.amount != null) {
        const amount = fMoney(params.amount, "amount", { positive: true });
        gift = gifts.find((g) => g.amount === amount) || null;
        if (!gift) refuse("receipt amount does not match a recorded gift for this donor");
      }
      return { subject: "Your contribution receipt",
        body: `Dear ${name},\n\nThis confirms your contribution of $${gift.amount.toLocaleString()}, recorded in our donor records. Please retain this receipt for your records.\n\nThank you,\nThe Team` };
    }
    if (typeof params.subject !== "string" || !params.subject.trim()
      || typeof params.body !== "string" || !params.body.trim()) {
      refuse("Subject and body are required for a custom message");
    }
    return {
      subject: fText(params.subject, "subject", 160, { required: true }),
      body: fText(params.body, "body", 4000, { required: true }),
    };
  }
  // Reserve-before-delivery: the comm log entry is filed as
  // "sending" BEFORE mail is attempted and flipped in place once
  // delivery acceptance is known. Freezing the comms bucket during
  // delivery therefore cannot lose the log; freezing the record
  // itself leaves it honestly "sending" (outcome unconfirmed),
  // and a retry never duplicates an unconfirmed send. The outcome
  // registry only remembers, for this process, a delivery whose
  // flip was blocked — a known not-sent may be retried, a known
  // or unknown sent may not. The reserve is re-verified against
  // the CURRENT stored bucket after delivery (AUDIT-26 pass3):
  // if the bucket was swapped or the reservation deleted while
  // the mailer ran, the entry is re-filed honestly as "sending"
  // into the current bucket, and a disturbed-reserve registry is
  // consulted on every retry whether or not the log survived.
  const commOutcomes = new Map();
  // Disturbed-reserve registry keyed by stable user+donor id, not
  // row object identity (AUDIT-26 pass4): a donor row replaced
  // during delivery is a new object with the same id, and the
  // retry must still find the disturbed outcome. Id-less legacy
  // rows fall back to object identity (no stable key exists).
  const commDisturbedById = new Map();
  const commDisturbedWeak = new WeakMap();
  function disturbedMap(u, donorId, row, create = false) {
    if (typeof donorId === "string" && donorId) {
      const key = `${u}\u0000${donorId}`;
      let m = commDisturbedById.get(key);
      if (!m && create) { m = new Map(); commDisturbedById.set(key, m); }
      return m || null;
    }
    if (row && typeof row === "object") {
      let m = commDisturbedWeak.get(row);
      if (!m && create) { m = new Map(); commDisturbedWeak.set(row, m); }
      return m || null;
    }
    return null;
  }
  function reserveComm(d, fields) {
    const comms = ensureNested(d, "comms");
    const comm = {
      id: npId("cmm"), ...fields,
      status: "sending", reason: "delivery_unconfirmed",
      sentAt: null, attemptedAt: npIso(),
    };
    pushRecord(comms, comm);
    if (!storedIn(currentNestedBucket(d, "comms"), comm)) {
      removeRecord(comms, comm);
      refuse(MALFORMED);
    }
    saveNonprofit();
    return comm;
  }
  function flipComm(comm, delivered) {
    const want = {
      reason: delivered.ok ? null : delivered.reason,
      sentAt: delivered.ok ? npIso() : null,
      status: delivered.ok ? "sent" : "not_sent",
    };
    try {
      comm.reason = want.reason;
      comm.sentAt = want.sentAt;
      comm.status = want.status;
      for (const k of Object.keys(want)) {
        const found = descriptorOf(comm, k);
        if (!found?.own || !("value" in found.desc) || found.desc.value !== want[k]) {
          throw new Error("flip not stored");
        }
      }
      commOutcomes.delete(comm.id);
      return true;
    } catch {
      commOutcomes.set(comm.id, delivered.ok ? "sent" : "not_sent");
      // Restore the honest sending shape where the record allows.
      try { comm.reason = "delivery_unconfirmed"; } catch { /* frozen */ }
      try { comm.sentAt = null; } catch { /* frozen */ }
      try { comm.status = "sending"; } catch { /* frozen */ }
      return false;
    }
  }
  // Settle a reserved comm after async delivery: flip, then
  // re-verify against the CURRENT donor row re-read by stable id
  // from fresh state (AUDIT-26 pass4) — the row or the whole
  // donors bucket may have been swapped while the mailer ran,
  // leaving the flip on an orphan. The entry is re-filed honestly
  // as "sending" into the current row's bucket (retry then blocks
  // on the unconfirmed log) and the disturbed outcome is recorded
  // under the stable user+donor id so a retry is blocked even if
  // re-filing was impossible or the log is later removed. A known
  // not-sent may be retried.
  function settleComm(d, comm, delivered, registryKey, locate) {
    const donorId = locate?.donorId ?? rowId(d);
    let currentRow = d;
    if (locate?.u && typeof donorId === "string" && donorId) {
      try {
        const sNow = getNonprofitState();
        currentRow = sNow ? findRaw(donorsOf(sNow, locate.u), donorId) : null;
      } catch { currentRow = null; }
    }
    const flipped = flipComm(comm, delivered);
    const current = currentRow ? currentNestedBucket(currentRow, "comms") : null;
    if (current && storedIn(current, comm)) {
      if (registryKey) disturbedMap(locate?.u, donorId, currentRow)?.delete(registryKey);
      return { flipped, logged: true, disturbed: false, currentRow };
    }
    commOutcomes.set(comm.id, delivered.ok ? "sent" : "not_sent");
    try { comm.status = "sending"; } catch { /* frozen record */ }
    try { comm.reason = "delivery_unconfirmed"; } catch { /* frozen */ }
    try { comm.sentAt = null; } catch { /* frozen */ }
    let logged = false;
    if (currentRow) {
      try {
        const bucketNow = ensureNested(currentRow, "comms");
        if (!storedIn(bucketNow, comm)) pushRecord(bucketNow, comm);
        logged = storedIn(currentNestedBucket(currentRow, "comms"), comm);
      } catch { logged = false; }
    }
    if (registryKey) {
      disturbedMap(locate?.u, donorId, currentRow || d, true)?.set(registryKey, {
        outcome: delivered.ok ? "sent" : "not_sent",
        commId: comm.id,
        giftIds: giftIdsSnapshot(comm).ids,
      });
    }
    saveNonprofit();
    return { flipped: false, logged, disturbed: true, currentRow };
  }
  const unresolvedComm = (d, match) => storedNestedSnapshot(d, "comms").find((c) => {
    if (!isObj(c)) return false;
    const snap = dataSnapshot(c);
    return snap.status === "sending"
      && commOutcomes.get(snap.id) !== "not_sent" && match(snap);
  }) || null;
  const commClaims = new Map();
  register("nonprofit", "comm-send", async (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const d = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
    if (!d) refuse("donor not found");
    const kind = params.kind == null ? "custom" : fEnum(params.kind, "kind", COMM_KINDS);
    const channel = params.channel == null ? "email" : fEnum(params.channel, "channel", ["email"]);
    // Accessor identity/contact/coverage fields refuse before any
    // mail: the address acted on must be the stored address shown.
    const recipient = mailRecipient(d);
    if (!recipient || commLogMalformed(d)) refuse(MALFORMED);
    const donorId = rowId(d);
    const msg = composeMessage(kind, recipient.view, params);
    const claimKey = `${u}:${donorId}:${kind}:${msg.subject}:${msg.body}`;
    if (commClaims.has(claimKey)) return commClaims.get(claimKey);
    // An earlier identical send whose log could not be confirmed
    // blocks a blind resend: the mail may already have gone.
    const pending = unresolvedComm(d, (c) => c.kind === kind
      && c.subject === msg.subject && c.body === msg.body);
    if (pending) {
      return { ok: true, result: {
        comm: projComm(pending), donor: recipient.name,
        status: "sending", reason: "delivery_unconfirmed",
        sent: 0, notSent: 0, deduped: true,
        note: "An identical message is already logged as sending with its outcome unconfirmed — it was not sent again. Check the donor's inbox/Gmail before composing a new message.",
      } };
    }
    // Disturbed-reserve registry, consulted whether or not the
    // earlier log entry survived: a known sent whose log was
    // swapped/deleted mid-delivery blocks an identical resend
    // until a stored sent log for it exists.
    const registryKey = `${kind}\u0000${msg.subject}\u0000${msg.body}`;
    const disturbed = disturbedMap(u, donorId, d)?.get(registryKey);
    if (disturbed && disturbed.outcome === "sent") {
      const storedSent = storedNestedSnapshot(d, "comms")
        .some((c) => isObj(c) && dataSnapshot(c).id === disturbed.commId
          && dataSnapshot(c).status === "sent");
      if (!storedSent) {
        return { ok: true, result: {
          comm: null, donor: recipient.name,
          status: "sending", reason: "delivery_unconfirmed",
          sent: 0, notSent: 0, deduped: true,
          note: "An identical message was already sent but its log record was disturbed during delivery, so its outcome is unconfirmed in the record — it was not sent again. Check the donor's inbox/Gmail before composing a new message.",
        } };
      }
      disturbedMap(u, donorId, d)?.delete(registryKey);
    }
    const work = (async () => {
      // The log bucket is proven stored and the entry reserved
      // before any mail is delivered: a frozen/accessor comms row
      // refuses plainly and nothing is sent unlogged.
      const comm = reserveComm(d, {
        kind, channel, subject: msg.subject, body: msg.body,
      });
      const delivered = await deliverDonorMail(ctx, recipient, msg);
      const settled = settleComm(d, comm, delivered, registryKey, { u, donorId });
      saveNonprofit();
      if (!settled.flipped) {
        return { ok: true, result: {
          comm: projComm(comm), donor: recipient.name,
          status: "sending", reason: "delivery_unconfirmed",
          sent: delivered.ok ? 1 : 0, notSent: delivered.ok ? 0 : 1,
          note: settled.logged
            ? "The message attempt is logged as sending because its record could not be updated to confirm the outcome — do not resend it blind."
            : "The message attempt could not be logged because its record was disturbed during delivery — do not resend it blind; an identical resend is blocked in this process.",
        } };
      }
      return { ok: true, result: {
        comm: projComm(comm), donor: recipient.name,
        status: comm.status, reason: comm.reason,
        sent: delivered.ok ? 1 : 0, notSent: delivered.ok ? 0 : 1,
      } };
    })();
    commClaims.set(claimKey, work);
    try { return await work; } finally { commClaims.delete(claimKey); }
  });
  register("nonprofit", "comm-compose", (ctx, artifact, params) => {
    const s = stateOrRefuse();
    const kind = params.kind == null ? "thank_you" : fEnum(params.kind, "kind", COMM_KINDS);
    let donor;
    if (params.donorId != null) {
      const u = requireActor(ctx);
      const raw = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
      if (!raw) refuse("donor not found");
      if (hasAccessorField(raw, ["id", "name", "email"])) refuse(MALFORMED);
      donor = projDonor(raw);
      if (!donor) refuse(MALFORMED);
    } else {
      donor = { name: params.donorName == null ? "Friend"
        : fText(params.donorName, "donorName", 160, { required: true }), gifts: [] };
    }
    const msg = composeMessage(kind, donor, params);
    return { ok: true, result: { kind, ...msg, donor: donor.name } };
  });
  register("nonprofit", "comm-log", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const d = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
    if (!d) refuse("donor not found");
    const comms = storedNestedSnapshot(d, "comms").map(projComm).filter(Boolean);
    return { ok: true, result: { comms, count: comms.length, donor: sText(dataSnapshot(d).name, 160) } };
  });
  const thankyouClaims = new Map();
  register("nonprofit", "thankyou-run", async (ctx) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    if (thankyouClaims.has(u)) return thankyouClaims.get(u);
    const work = (async () => {
      let sent = 0, notSent = 0, pendingCount = 0;
      const reasons = [];
      for (const d of arr(donorsOf(s, u))) {
        if (!isObj(d)) continue;
        const donorId = rowId(d);
        const donorName = sText(dataSnapshot(d).name, 160);
        // Pending gifts from stored data fields only: an accessor
        // ack/id is unprovable acknowledgement/coverage identity.
        const giftRows = storedNestedSnapshot(d, "gifts").filter((g) => isObj(g) && projGift(g));
        const pending = giftRows.filter((g) => dataSnapshot(g).ackSent !== true);
        if (!pending.length) continue;
        const blockNamed = (gifts) => {
          pendingCount += 1;
          reasons.push({ donor: donorName, donorId: donorId ?? null, gifts,
            status: "sending", reason: "delivery_unconfirmed" });
        };
        // Accessor coverage/identity fields block this donor named
        // before any mail — never resend around an unprovable log.
        if (commLogMalformed(d)
          || pending.some((g) => hasAccessorField(g, ["id", "ackSent"]))) {
          blockNamed(pending.length);
          continue;
        }
        // Gifts already covered by a sent (or unconfirmed sending)
        // thank-you log are never resent, even when the ack flip
        // was blocked mid-delivery. Legacy id-less gifts get an id
        // when the row allows it so coverage can be proven; an
        // id-less gift beside a sent log is treated as covered —
        // no duplicate beats a stuck ack, and the reason is named.
        for (const g of pending) {
          if (typeof rowId(g) !== "string" && canSet(g, "id")) {
            try {
              const freshId = npId("gft");
              g.id = freshId;
              if (descriptorOf(g, "id")?.desc?.value !== freshId) delete g.id;
            } catch { /* coverage falls back below */ }
          }
        }
        const cover = storedNestedSnapshot(d, "comms").filter((c) => {
          if (!isObj(c)) return false;
          const snap = dataSnapshot(c);
          return snap.kind === "thank_you" && snap.auto === true
            && (snap.status === "sent"
              || (snap.status === "sending" && commOutcomes.get(snap.id) !== "not_sent"));
        });
        const coveredIds = new Set(cover.flatMap((c) => giftIdsSnapshot(c).ids));
        // Only a log proven sent reconciles the ack; an unconfirmed
        // sending log blocks resend but never claims acknowledgement.
        const provenIds = new Set(cover
          .filter((c) => dataSnapshot(c).status === "sent"
            || commOutcomes.get(dataSnapshot(c).id) === "sent")
          .flatMap((c) => giftIdsSnapshot(c).ids));
        // Disturbed-reserve registry (stable user+donor id): a
        // thank-you known sent in this process whose log was
        // swapped/deleted mid-delivery still covers its gifts,
        // whether or not the log or the original row survived.
        for (const entry of disturbedMap(u, donorId, d)?.values() ?? []) {
          if (entry.outcome !== "sent") continue;
          for (const gid of entry.giftIds) { coveredIds.add(gid); provenIds.add(gid); }
        }
        const uncovered = pending.filter((g) => (typeof rowId(g) === "string"
          ? !coveredIds.has(rowId(g))
          : cover.length === 0));
        if (uncovered.length < pending.length) {
          // Reconcile acks the log already proves, where writable.
          for (const g of pending) {
            if (typeof rowId(g) === "string" && provenIds.has(rowId(g)) && canSet(g, "ackSent")) {
              try { g.ackSent = true; } catch { /* stays pending, named below */ }
            }
          }
          const stillPending = pending.filter((g) => dataSnapshot(g).ackSent !== true
            && !uncovered.includes(g));
          if (stillPending.length) blockNamed(stillPending.length);
        }
        if (!uncovered.length) continue;
        // Recipient snapshotted from stored fields; an accessor
        // email/name/id counts not-sent named, no mail attempted.
        const recipient = mailRecipient(d);
        if (!recipient) {
          notSent += 1;
          reasons.push({ donor: donorName, donorId: donorId ?? null,
            gifts: uncovered.length, status: "not_sent", reason: "record_malformed" });
          continue;
        }
        // Log bucket + ack fields proven writable before delivery,
        // so a frozen row is counted not-sent and no mail goes
        // unlogged; the entry itself is reserved before delivery.
        let comm;
        const msg = composeMessage("thank_you", recipient.view, {});
        try {
          if (!uncovered.every((g) => canSet(g, "ackSent"))) refuse(MALFORMED);
          comm = reserveComm(d, {
            kind: "thank_you", channel: "email",
            subject: msg.subject, body: msg.body, auto: true,
            giftIds: uncovered.map((g) => rowId(g)).filter((x) => typeof x === "string"),
          });
        } catch {
          notSent += 1;
          reasons.push({ donor: donorName, donorId: donorId ?? null, gifts: uncovered.length,
            status: "not_sent", reason: "record_malformed" });
          continue;
        }
        const delivered = await deliverDonorMail(ctx, recipient, msg);
        const settled = settleComm(d, comm, delivered,
          `thank_you:auto:${giftIdsSnapshot(comm).ids.join(",")}`, { u, donorId });
        const flipped = settled.flipped;
        if (delivered.ok) {
          sent += 1;
          let ackBlocked = 0;
          const ackGift = (g) => {
            try {
              g.ackSent = true;
              if (descriptorOf(g, "ackSent")?.desc?.value !== true) ackBlocked += 1;
            } catch { ackBlocked += 1; }
          };
          for (const g of uncovered) ackGift(g);
          // The current row (possibly swapped in during delivery)
          // carries the live gift records: reconcile their acks by
          // covered gift id too, so the board does not stay pending
          // on an orphan flip.
          if (settled.currentRow && settled.currentRow !== d) {
            const ids = new Set(giftIdsSnapshot(comm).ids);
            for (const g of storedNestedSnapshot(settled.currentRow, "gifts")) {
              if (isObj(g) && ids.has(rowId(g)) && dataSnapshot(g).ackSent !== true) ackGift(g);
            }
          }
          if (!flipped || ackBlocked) {
            pendingCount += 1;
            reasons.push({ donor: donorName, donorId: donorId ?? null,
              gifts: uncovered.length, status: flipped ? "sent" : "sending",
              reason: "delivery_unconfirmed" });
          }
        } else {
          notSent += 1;
          reasons.push({ donor: donorName, donorId, gifts: uncovered.length,
            status: flipped ? "not_sent" : "sending",
            reason: flipped ? delivered.reason : "delivery_unconfirmed" });
        }
      }
      saveNonprofit();
      return { ok: true, result: { sent, notSent, pending: pendingCount, reasons } };
    })();
    thankyouClaims.set(u, work);
    try { return await work; } finally { thankyouClaims.delete(u); }
  });

  // ── Receipts (record the contribution; no tax representation) ────
  register("nonprofit", "receipt-generate", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const d = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
    if (!d) refuse("donor not found");
    const gift = findRaw(storedNestedSnapshot(d, "gifts"), fId(params.giftId, "giftId"));
    const projected = gift && projGift(gift);
    if (!projected) refuse("gift not found");
    if (gift.receiptIssued !== true) {
      assignPatch(gift, { receiptIssued: true, receiptIssuedAt: npIso() });
      saveNonprofit();
    }
    const year = projected.at ? new Date(projected.at).getUTCFullYear() : new Date().getUTCFullYear();
    return { ok: true, result: { receipt: {
      receiptNo: `R-${year}-${String(gift.id).slice(-6).toUpperCase()}`,
      donorName: sText(d.name, 160), donorAddress: sText(d.address, 240),
      amount: projected.amount, giftDate: projected.at,
      fund: projected.fund, method: projected.method,
      statement: "This receipt records the contribution shown above. It makes no representation about the gift's tax treatment.",
      issuedAt: sDate(gift.receiptIssuedAt),
    } } };
  });
  register("nonprofit", "receipt-annual", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const d = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
    if (!d) refuse("donor not found");
    const year = params.year == null ? new Date().getUTCFullYear()
      : fNum(params.year, "year", { integer: true, min: 1900, max: 2100 });
    const gifts = storedNestedSnapshot(d, "gifts").map(projGift).filter(Boolean)
      .filter((g) => g.at && new Date(g.at).getUTCFullYear() === year);
    return { ok: true, result: { statement: {
      donorName: sText(d.name, 160), donorAddress: sText(d.address, 240), year,
      gifts: gifts.map((g) => ({ date: g.at, amount: g.amount, fund: g.fund })),
      totalRecorded: gtMoney(gifts.reduce((n, g) => n + g.amount, 0)),
      giftCount: gifts.length,
      statement: "This annual statement summarizes all contributions recorded for the calendar year.",
    } } };
  });

  // ── Pledges (records; installments are offline receipts) ─────────
  function nextDue(frequency, fromIso) {
    const base = fromIso ? new Date(fromIso) : new Date();
    const days = { weekly: 7, monthly: 30, quarterly: 91, annual: 365 }[frequency] || 30;
    return new Date(base.getTime() + days * 86400000).toISOString();
  }
  register("nonprofit", "pledge-create", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const d = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
    if (!d) refuse("donor not found");
    const frequency = params.frequency == null ? "monthly" : fEnum(params.frequency, "frequency", PLEDGE_FREQ);
    const pledge = {
      id: npId("plg"),
      amount: fMoney(params.amount, "pledge amount", { positive: true }),
      frequency, recurring: true, status: "active", paid: 0, payments: 0,
      startedAt: npIso(), nextDue: nextDue(frequency, null),
      fund: params.fund == null || params.fund === "" ? "General" : fText(params.fund, "fund", 80, { required: true }),
    };
    pushRecord(ensureNested(d, "pledges"), pledge); saveNonprofit();
    return { ok: true, result: { pledge: projPledge(pledge), donor: sText(d.name, 160) } };
  });
  register("nonprofit", "pledge-list", (ctx) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    const pledges = u ? arr(donorsOf(s, u)).map(safeProj(projDonor)).filter(Boolean)
      .flatMap((d) => d.pledges.map((p) => ({ ...p, donorId: d.id, donorName: d.name }))) : [];
    const active = pledges.filter((p) => p.status === "active");
    return { ok: true, result: {
      pledges, count: pledges.length, active: active.length,
      monthlyValue: gtMoney(active.reduce((n, p) => n + p.amount
        * ({ weekly: 4.33, monthly: 1, quarterly: 1 / 3, annual: 1 / 12 }[p.frequency] || 1), 0)),
      monthlyBasis: "Record arithmetic from pledge amount and frequency; nothing is billed or charged.",
    } };
  });
  function findPledge(s, u, params) {
    const d = findRaw(donorsOf(s, u), fId(params.donorId, "donorId"));
    if (!d) refuse("donor not found");
    const p = findRaw(storedNestedSnapshot(d, "pledges"), fId(params.pledgeId, "pledgeId"));
    if (!p || !projPledge(p)) refuse("pledge not found");
    return { d, p };
  }
  register("nonprofit", "pledge-update", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const { p } = findPledge(s, u, params);
    if (p.status === "cancelled") refuse("pledge is cancelled — it cannot be changed or reactivated");
    const patch = {};
    if (params.amount !== undefined) patch.amount = fMoney(params.amount, "amount", { positive: true });
    if (params.frequency !== undefined) {
      patch.frequency = fEnum(params.frequency, "frequency", PLEDGE_FREQ);
      if (patch.frequency !== p.frequency) patch.nextDue = nextDue(patch.frequency, null);
    }
    if (params.status !== undefined) {
      patch.status = fEnum(params.status, "status", ["active", "paused"]);
      patch.recurring = patch.status === "active";
    }
    assignPatch(p, patch); saveNonprofit();
    return { ok: true, result: { pledge: projPledge(p) } };
  });
  register("nonprofit", "pledge-cancel", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const { p } = findPledge(s, u, params);
    if (p.status !== "cancelled") {
      assignPatch(p, { status: "cancelled", recurring: false, cancelledAt: npIso() });
      saveNonprofit();
    }
    return { ok: true, result: { pledge: projPledge(p) } };
  });
  const PROCESSOR_METHODS = new Set([
    "card", "credit", "credit_card", "debit", "debit_card", "stripe", "processor",
    "recurring", "ach", "visa", "mastercard", "amex", "paypal", "online",
  ]);
  register("nonprofit", "pledge-charge", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const { d, p } = findPledge(s, u, params);
    if (p.status !== "active") refuse("pledge is not active");
    if (params.paymentIntentId || params.stripePaymentIntentId) {
      refuse("a Stripe PaymentIntent is not verified here; record the offline payment you already received");
    }
    if (typeof params.method !== "string") refuse("method must be an offline method you already received (check, cash, wire, money_order, other)");
    const requested = params.method.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (PROCESSOR_METHODS.has(requested)) {
      refuse("card and processor charges are not taken here; record a payment you already received (check, cash, wire, money_order, or other)");
    }
    if (!OFFLINE_METHODS.includes(requested)) {
      refuse("method must be an offline method you already received (check, cash, wire, money_order, other)");
    }
    const amount = projPledge(p).amount;
    const gift = {
      id: npId("gft"), amount, at: npIso(), fund: sText(p.fund, 80) || "General",
      campaign: "", method: requested, pledgeId: p.id,
      recordedManually: true, paymentLabel: "recorded manually",
      receiptIssued: false, ackSent: false,
    };
    // Gift bucket + pledge fields proven writable before either
    // moves, so a frozen row cannot advance paid without the gift.
    const gifts = ensureNested(d, "gifts");
    if (!canSetAll(p, ["paid", "payments", "nextDue"])) refuse(MALFORMED);
    const prior = { paid: p.paid, payments: p.payments, nextDue: p.nextDue };
    try {
      pushRecord(gifts, gift);
      p.paid = gtMoney((sMoney(prior.paid) ?? 0) + amount);
      p.payments = (Number.isInteger(prior.payments) ? prior.payments : 0) + 1;
      p.nextDue = nextDue(p.frequency, null);
      if (descriptorOf(p, "paid")?.desc?.value !== p.paid
        || descriptorOf(p, "payments")?.desc?.value !== p.payments
        || descriptorOf(p, "nextDue")?.desc?.value !== p.nextDue) {
        throw new Error("pledge advance not stored");
      }
    } catch {
      removeRecord(gifts, gift);
      for (const k of Object.keys(prior)) { try { p[k] = prior[k]; } catch { /* guarded */ } }
      refuse(MALFORMED);
    }
    saveNonprofit();
    return { ok: true, result: {
      pledge: projPledge(p), gift: projGift(gift),
      recordedManually: true, paymentLabel: "recorded manually",
    } };
  });

  // ── Giving pages (draft/publish; public page takes no payments) ──
  function slugify(v) {
    return v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  }
  const storedSlug = (p) => {
    try { return isObj(p) && typeof p.slug === "string" ? slugify(p.slug) : ""; }
    catch { return ""; }
  };
  function slugTaken(s, slug, exceptId = null) {
    for (const list of npMap(s, "donationPages").values()) {
      if (!isPlainBucket(list)) return true;
      for (const p of arr(list)) {
        // A malformed row might hold this address: block rather
        // than file an ambiguous public slug.
        if (!isObj(p)) return true;
        const found = descriptorOf(p, "slug");
        if (found?.error || (found && !("value" in found.desc))) return true;
        try {
          if (storedSlug(p) === slug && p.id !== exceptId) return true;
        } catch { return true; }
      }
    }
    return false;
  }
  function fSuggested(v) {
    if (v == null) return [];
    return fArray(v, "suggestedAmounts", 12).map((n) => fMoney(n, "suggested amount", { positive: true }));
  }
  function fAccent(v) {
    if (v == null || v === "") return null;
    const t = fText(v, "accentColor", 20, { required: true });
    if (!/^#[0-9a-fA-F]{6}$/.test(t)) refuse("accentColor must be a hex colour like #2f5d33");
    return t;
  }
  register("nonprofit", "donation-page-create", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const title = fText(params.title, "donation page title", 160, { required: true });
    const slugInput = params.slug == null || params.slug === "" ? title
      : fText(params.slug, "slug", 60, { required: true });
    const slug = slugify(slugInput);
    if (!slug) refuse("donation page needs a title or slug with letters or numbers");
    if (slugTaken(s, slug)) refuse("that giving page address is already in use — choose a different title or slug");
    const page = {
      id: npId("pag"), slug, title,
      story: params.story == null ? "" : fText(params.story, "story", 4000, { allowEmpty: true }),
      goal: params.goal == null ? 0 : fMoney(params.goal, "goal"),
      suggestedAmounts: fSuggested(params.suggestedAmounts),
      accentColor: fAccent(params.accentColor),
      coverImage: params.coverImage == null || params.coverImage === "" ? null : fUrl(params.coverImage, "coverImage"),
      published: false, raised: 0, donations: [], createdAt: npIso(),
    };
    pushRecord(pagesOf(s, u), page); saveNonprofit();
    return { ok: true, result: { page: projPage(page) } };
  });
  register("nonprofit", "donation-page-public", (ctx, artifact, params) => {
    const s = stateOrRefuse();
    const slug = slugify(fText(params.slug, "slug", 60, { required: true }));
    if (!slug) refuse("page not found or not published");
    // Skip malformed published twins and keep looking: a legacy row
    // that cannot project never false-empties another owner's page.
    for (const list of npMap(s, "donationPages").values()) {
      for (const raw of arr(list)) {
        let published = false;
        try { published = isObj(raw) && raw.published === true; } catch { published = false; }
        if (!published || storedSlug(raw) !== slug) continue;
        const p = safeProj(projPage)(raw);
        if (!p) continue;
        return { ok: true, result: {
          page: {
            slug: p.slug, title: p.title, story: p.story, goal: p.goal,
            raised: p.raised, donorCount: p.donorCount, progressPct: p.progressPct,
            suggestedAmounts: p.suggestedAmounts, accentColor: p.accentColor,
            coverImage: p.coverImage,
          },
          acceptsOnlinePayments: false,
        } };
      }
    }
    refuse("page not found or not published");
  });
  register("nonprofit", "donation-page-list", (ctx) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    const pages = u ? arr(pagesOf(s, u)).map(safeProj(projPage)).filter(Boolean) : [];
    return { ok: true, result: { pages, count: pages.length } };
  });
  register("nonprofit", "donation-page-update", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const p = findRaw(pagesOf(s, u), fId(params.id, "page id"));
    if (!p) refuse("donation page not found");
    const patch = {};
    if (params.title !== undefined) patch.title = fText(params.title, "title", 160, { required: true });
    if (params.story !== undefined) patch.story = fText(params.story, "story", 4000, { allowEmpty: true });
    if (params.goal !== undefined) patch.goal = fMoney(params.goal, "goal");
    if (params.accentColor !== undefined) patch.accentColor = fAccent(params.accentColor);
    if (params.coverImage !== undefined) {
      patch.coverImage = params.coverImage === null || params.coverImage === "" ? null : fUrl(params.coverImage, "coverImage");
    }
    if (params.published !== undefined) patch.published = fBool(params.published, "published");
    if (params.suggestedAmounts !== undefined) patch.suggestedAmounts = fSuggested(params.suggestedAmounts);
    if (params.slug !== undefined) {
      const slug = slugify(fText(params.slug, "slug", 60, { required: true }));
      if (!slug) refuse("slug needs letters or numbers");
      if (slugTaken(s, slug, p.id)) refuse("that giving page address is already in use");
      patch.slug = slug;
    }
    assignPatch(p, patch); saveNonprofit();
    return { ok: true, result: { page: projPage(p) } };
  });
  register("nonprofit", "donation-page-delete", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const list = pagesOf(s, u);
    const i = arr(list).findIndex((x) => isObj(x) && rowId(x) === fId(params.id, "page id"));
    if (i < 0) refuse("donation page not found");
    removeAt(list, i); saveNonprofit();
    return { ok: true, result: { deleted: params.id } };
  });
  register("nonprofit", "donation-page-give", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const p = findRaw(pagesOf(s, u), fId(params.pageId, "pageId"));
    if (!p) refuse("donation page not found");
    if (p.published !== true) refuse("donation page is not published");
    const donation = {
      id: npId("don"),
      amount: fMoney(params.amount, "amount", { positive: true }),
      donor: params.donor == null || params.donor === "" ? "Anonymous"
        : fText(params.donor, "donor", 120, { required: true }),
      recurring: params.recurring == null ? false : fBool(params.recurring, "recurring"),
      at: npIso(),
    };
    const donations = ensureNested(p, "donations");
    if (!canSet(p, "raised")) refuse(MALFORMED);
    try {
      pushRecord(donations, donation);
      p.raised = projPage(p).raised;
      if (descriptorOf(p, "raised")?.desc?.value !== p.raised) throw new Error("raised not stored");
    } catch {
      removeRecord(donations, donation);
      refuse(MALFORMED);
    }
    saveNonprofit();
    const view = projPage(p);
    return { ok: true, result: { donation: projDonation(donation), raised: view.raised, progressPct: view.progressPct } };
  });

  // ── Volunteers ────────────────────────────────────────────────────
  const VOLUNTEER_HOURLY_RATE = 31.8;
  register("nonprofit", "volunteer-signup", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    let skills;
    if (params.skills == null) skills = [];
    else if (Array.isArray(params.skills)) {
      skills = fArray(params.skills, "skills", 50).map((x) => fText(x, "skill", 40, { required: true }));
    } else if (typeof params.skills === "string") {
      skills = params.skills.split(",").map((x) => x.trim()).filter(Boolean);
      if (skills.length > 50 || skills.some((x) => x.length > 40)) refuse("skills must be at most 50 short entries");
    } else refuse("skills must be a list or comma-separated text");
    const vol = {
      id: npId("vol"),
      name: fText(params.name, "volunteer name", 160, { required: true }),
      email: params.email == null || params.email === "" ? "" : fEmail(params.email),
      phone: params.phone == null ? "" : fText(params.phone, "phone", 40, { allowEmpty: true }),
      skills,
      availability: params.availability == null ? "" : fText(params.availability, "availability", 120, { allowEmpty: true }),
      shifts: [], totalHours: 0, status: "active", signedUpAt: npIso(),
    };
    pushRecord(volunteersOf(s, u), vol); saveNonprofit();
    return { ok: true, result: { volunteer: projVolunteer(vol) } };
  });
  register("nonprofit", "volunteer-list", (ctx) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    const volunteers = u ? arr(volunteersOf(s, u)).map(safeProj(projVolunteer)).filter(Boolean) : [];
    const totalHours = gtMoney(volunteers.reduce((n, v) => n + v.totalHours, 0));
    return { ok: true, result: {
      volunteers, count: volunteers.length, totalHours,
      hourlyRate: VOLUNTEER_HOURLY_RATE,
      estValue: Math.round(totalHours * VOLUNTEER_HOURLY_RATE),
      estValueBasis: `Assumed rate $${VOLUNTEER_HOURLY_RATE}/hour applied to logged hours; an estimate, not cash raised.`,
    } };
  });
  register("nonprofit", "volunteer-delete", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const list = volunteersOf(s, u);
    const i = arr(list).findIndex((x) => isObj(x) && rowId(x) === fId(params.id, "volunteer id"));
    if (i < 0) refuse("volunteer not found");
    removeAt(list, i); saveNonprofit();
    return { ok: true, result: { deleted: params.id } };
  });
  register("nonprofit", "shift-schedule", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const v = findRaw(volunteersOf(s, u), fId(params.volunteerId, "volunteerId"));
    if (!v) refuse("volunteer not found");
    const shift = {
      id: npId("shf"),
      role: fText(params.role, "shift role", 120, { required: true }),
      date: params.date == null || params.date === "" ? npIso().slice(0, 10) : fDate(params.date, "date"),
      startTime: params.startTime == null || params.startTime === "" ? "" : fTime(params.startTime, "startTime"),
      endTime: params.endTime == null || params.endTime === "" ? "" : fTime(params.endTime, "endTime"),
      scheduledHours: params.hours == null ? 0 : fNum(params.hours, "hours", { min: 0, max: 24 }),
      loggedHours: 0, status: "scheduled",
      notes: params.notes == null ? "" : fText(params.notes, "notes", 500, { allowEmpty: true }),
    };
    if (shift.startTime && shift.endTime && shift.endTime <= shift.startTime) {
      refuse("shift end time must be after the start time");
    }
    pushRecord(ensureNested(v, "shifts"), shift); saveNonprofit();
    return { ok: true, result: { shift: projShift(shift), volunteer: sText(v.name, 160) } };
  });
  register("nonprofit", "shift-log-hours", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const v = findRaw(volunteersOf(s, u), fId(params.volunteerId, "volunteerId"));
    if (!v) refuse("volunteer not found");
    if (typeof params.hours === "number" && params.hours <= 0) refuse("hours must be positive");
    const hours = fNum(params.hours, "hours", { min: 0.01, max: 24 });
    let shift = null;
    let shifts = null;
    if (params.shiftId != null) {
      shift = findRaw(storedNestedSnapshot(v, "shifts"), fId(params.shiftId, "shiftId"));
      if (!shift) refuse("shift not found");
    } else {
      shift = {
        id: npId("shf"),
        role: params.role == null || params.role === "" ? "General" : fText(params.role, "role", 120, { required: true }),
        date: npIso().slice(0, 10), startTime: "", endTime: "",
        scheduledHours: 0, loggedHours: 0, status: "completed", notes: "",
      };
      shifts = ensureNested(v, "shifts");
    }
    if (!canSetAll(shift, ["loggedHours", "status"]) || !canSet(v, "totalHours")) refuse(MALFORMED);
    const prior = { loggedHours: shift.loggedHours, status: shift.status, totalHours: v.totalHours };
    let view;
    try {
      if (shifts) pushRecord(shifts, shift);
      shift.loggedHours = gtMoney((sNum(prior.loggedHours) ?? 0) + hours);
      shift.status = "completed";
      view = projVolunteer(v);
      v.totalHours = view.totalHours;
      if (descriptorOf(shift, "loggedHours")?.desc?.value !== shift.loggedHours
        || descriptorOf(shift, "status")?.desc?.value !== "completed"
        || descriptorOf(v, "totalHours")?.desc?.value !== v.totalHours) {
        throw new Error("shift log not stored");
      }
    } catch {
      if (shifts) removeRecord(shifts, shift);
      try { shift.loggedHours = prior.loggedHours; shift.status = prior.status; v.totalHours = prior.totalHours; } catch { /* guarded */ }
      refuse(MALFORMED);
    }
    saveNonprofit();
    return { ok: true, result: {
      shift: projShift(shift), totalHours: view.totalHours,
      hourlyRate: VOLUNTEER_HOURLY_RATE,
      estValue: Math.round(view.totalHours * VOLUNTEER_HOURLY_RATE),
      estValueBasis: `Assumed rate $${VOLUNTEER_HOURLY_RATE}/hour; an estimate, not cash raised.`,
    } };
  });

  // ── Events / peer-to-peer (aggregate; leaderboard unsurfaced) ────
  register("nonprofit", "event-create", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    if (params.ticketPrice != null && params.ticketPrice !== 0) {
      refuse("tickets are not sold here while payments are closed");
    }
    const event = {
      id: npId("evt"),
      name: fText(params.name, "event name", 160, { required: true }),
      description: params.description == null ? "" : fText(params.description, "description", 4000, { allowEmpty: true }),
      date: params.date == null || params.date === "" ? null : fDate(params.date, "date"),
      goal: params.goal == null ? 0 : fMoney(params.goal, "goal"),
      ticketPrice: 0,
      type: params.type == null || params.type === "" ? "fundraiser" : fText(params.type, "type", 40, { required: true }),
      teams: [], status: "active", createdAt: npIso(),
    };
    pushRecord(eventsOf(s, u), event); saveNonprofit();
    return { ok: true, result: { event: projEvent(event) } };
  });
  register("nonprofit", "event-list", (ctx) => {
    const s = stateOrRefuse(); const u = npActor(ctx);
    const events = u ? arr(eventsOf(s, u)).map(safeProj(projEvent)).filter(Boolean) : [];
    return { ok: true, result: { events, count: events.length } };
  });
  register("nonprofit", "event-delete", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const list = eventsOf(s, u);
    const i = arr(list).findIndex((x) => isObj(x) && rowId(x) === fId(params.id, "event id"));
    if (i < 0) refuse("event not found");
    removeAt(list, i); saveNonprofit();
    return { ok: true, result: { deleted: params.id } };
  });
  register("nonprofit", "p2p-team-create", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const e = findRaw(eventsOf(s, u), fId(params.eventId, "eventId"));
    if (!e) refuse("event not found");
    const captain = fText(params.captain, "team captain name", 120, { required: true });
    const team = {
      id: npId("tm"), captain,
      teamName: params.teamName == null || params.teamName === "" ? `${captain}'s Team`
        : fText(params.teamName, "teamName", 120, { required: true }),
      personalGoal: params.personalGoal == null ? 0 : fMoney(params.personalGoal, "personalGoal"),
      message: params.message == null ? "" : fText(params.message, "message", 2000, { allowEmpty: true }),
      raised: 0, donations: [], createdAt: npIso(),
    };
    pushRecord(ensureNested(e, "teams"), team); saveNonprofit();
    return { ok: true, result: { team: projTeam(team), event: sText(e.name, 160) } };
  });
  register("nonprofit", "p2p-donate", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const e = findRaw(eventsOf(s, u), fId(params.eventId, "eventId"));
    if (!e) refuse("event not found");
    const team = findRaw(storedNestedSnapshot(e, "teams"), fId(params.teamId, "teamId"));
    if (!team) refuse("team not found");
    const donation = {
      id: npId("don"),
      amount: fMoney(params.amount, "amount", { positive: true }),
      donor: params.donor == null || params.donor === "" ? "Anonymous"
        : fText(params.donor, "donor", 120, { required: true }),
      message: params.message == null ? "" : fText(params.message, "message", 500, { allowEmpty: true }),
      at: npIso(),
    };
    const donations = ensureNested(team, "donations");
    if (!canSet(team, "raised")) refuse(MALFORMED);
    try {
      pushRecord(donations, donation);
      team.raised = projTeam(team).raised;
      if (descriptorOf(team, "raised")?.desc?.value !== team.raised) throw new Error("raised not stored");
    } catch {
      removeRecord(donations, donation);
      refuse(MALFORMED);
    }
    saveNonprofit();
    return { ok: true, result: {
      donation: projDonation(donation),
      teamRaised: projTeam(team).raised,
      eventRaised: projEvent(e).raised,
    } };
  });
  register("nonprofit", "p2p-leaderboard", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const e = findRaw(eventsOf(s, u), fId(params.eventId, "eventId"));
    if (!e) refuse("event not found");
    const view = projEvent(e);
    const board = [...view.teams]
      .map((t) => ({ id: t.id, teamName: t.teamName, captain: t.captain,
        raised: t.raised, personalGoal: t.personalGoal, donorCount: t.donorCount,
        progressPct: t.progressPct }))
      .sort((a, b) => b.raised - a.raised)
      .map((t, i) => ({ rank: i + 1, ...t }));
    return { ok: true, result: { event: view.name, leaderboard: board, totalRaised: view.raised } };
  });

  // ── Artifact benches ──────────────────────────────────────────────
  register("nonprofit", "view-giving-history", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const raw = input.gifts ?? input.donations ?? input.giftHistory ?? [];
    const list = fArray(raw, "gifts", 10000);
    const gifts = list.map((g) => {
      if (!isObj(g)) refuse("gifts entries must be records");
      const amount = fMoney(g.amount, "gift amount");
      const date = g.date == null ? null : fDateTime(g.date, "gift date");
      return { amount, date };
    });
    const totalGiven = gtMoney(gifts.reduce((n, g) => n + g.amount, 0));
    const sorted = gifts.filter((g) => g.date).sort((a, b) => a.date.localeCompare(b.date));
    return { ok: true, result: {
      donor: typeof artifact?.title === "string" ? artifact.title : (sText(input.name, 160) || "donor"),
      giftCount: gifts.length, totalGiven,
      averageGift: gifts.length ? Math.round((totalGiven / gifts.length) * 100) / 100 : 0,
      firstGift: sorted[0]?.date ?? null,
      lastGift: sorted[sorted.length - 1]?.date ?? null,
      gifts: gifts.slice(0, 20),
    } };
  });
  register("nonprofit", "grant-deadline-check", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const raw = input.deadline ?? input.dueDate ?? input.reportDue ?? null;
    const deadline = raw == null ? null : fDateTime(raw, "deadline");
    let daysRemaining = null, status = "no_deadline";
    if (deadline) {
      const when = deadline.length === 10 ? new Date(`${deadline}T12:00:00Z`) : new Date(deadline);
      daysRemaining = Math.ceil((when.getTime() - Date.now()) / 86400000);
      status = daysRemaining < 0 ? "overdue" : daysRemaining <= 7 ? "due_soon"
        : daysRemaining <= 30 ? "upcoming" : "on_track";
    }
    return { ok: true, result: {
      grant: typeof artifact?.title === "string" ? artifact.title : (sText(input.name, 160) || "grant"),
      deadline, daysRemaining, status,
      funder: input.funder ?? input.grantor ?? null,
    } };
  });
  register("nonprofit", "impact-report", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const raw = input.impactMetrics ?? input.outcomes ?? input.kpis ?? {};
    let entries;
    if (Array.isArray(raw)) {
      entries = fArray(raw, "metrics", 500).map((m) => {
        if (!isObj(m)) refuse("metrics entries must be records");
        const name = fText(m.name ?? m.metric, "metric name", 120, { required: true });
        return [name, fNum(m.value ?? m.actual, "metric value")];
      });
    } else if (isObj(raw)) {
      entries = Object.entries(raw).slice(0, 500).map(([name, value]) => {
        if (typeof value !== "number" || !Number.isFinite(value)) refuse("metric values must be numbers");
        return [name.slice(0, 120), value];
      });
    } else refuse("metrics must be a list or record");
    const beneficiaries = input.beneficiaries ?? input.peopleServed ?? 0;
    fNum(beneficiaries, "beneficiaries", { min: 0 });
    const title = typeof artifact?.title === "string" ? artifact.title : (sText(input.name, 160) || "Program");
    return { ok: true, result: {
      program: title, beneficiaries,
      metricCount: entries.length,
      metrics: Object.fromEntries(entries.slice(0, 20)),
      summary: `${title} — ${beneficiaries ? `${beneficiaries} served, ` : ""}${entries.length} tracked outcome(s).`,
    } };
  });
  register("nonprofit", "send-acknowledgment", (ctx, artifact, params) => {
    const input = benchInput(artifact, params);
    const donor = typeof artifact?.title === "string" ? artifact.title
      : (sText(input.name, 160) || sText(params.donor, 160) || "donor");
    const amountRaw = input.lastGiftAmount ?? input.amount ?? params.amount ?? 0;
    const amount = fMoney(amountRaw, "amount");
    const channel = params.channel == null
      ? (typeof input.email === "string" && input.email.includes("@") ? "email" : "letter")
      : fEnum(params.channel, "channel", ["email", "letter"]);
    return { ok: true, result: {
      acknowledged: false, queued: false, sent: false,
      donor, amount, channel,
      message: `Nothing was sent or queued for ${donor}. Use the donor message or thank-you sweep, which log sent only on delivery acceptance.`,
      queuedAt: null,
    } };
  });

  // ── Giving Tree board ─────────────────────────────────────────────
  function primarySegment(d) {
    if (d.giftCount === 0) return "prospect";
    if (d.totalGiven >= 1000) return "major";
    if (d.lastGiftAt && (Date.now() - new Date(d.lastGiftAt).getTime()) / 86400000 > 365) return "lapsed";
    if (d.pledges.some((p) => p.status === "active")) return "recurring";
    if (d.giftCount === 1) return "firstTime";
    return "midLevel";
  }
  function donorTags(d) {
    const tags = [];
    if (d.totalGiven >= 1000 && d.giftCount > 0) tags.push("major");
    if (d.giftCount === 1) tags.push("first-time");
    if (d.giftCount === 0) tags.push("prospect");
    if (d.lastGiftAt && (Date.now() - new Date(d.lastGiftAt).getTime()) / 86400000 > 365) tags.push("lapsed");
    if (d.pledges.some((p) => p.status === "active")) tags.push("recurring");
    if (d.totalGiven > 0 && d.totalGiven < 1000) tags.push("mid-level");
    return tags;
  }
  function givingBoard(s, ctx) {
    const actor = npActor(ctx);
    const emptySegments = { major: 0, recurring: 0, firstTime: 0, lapsed: 0, midLevel: 0, prospect: 0 };
    const basisNote = "Campaign, donor, giving-page and event totals are separate record bases that may overlap; they are never summed into one raised figure. Payments are not open here — amounts record giving received elsewhere.";
    const empty = {
      viewer: { signedIn: false }, basisNote,
      counts: {
        campaigns: 0, campaignsActive: 0, campaignRaised: 0, campaignDonations: 0,
        anonymousCampaignGifts: 0, donors: 0, primarySegments: emptySegments,
        donorGiftTotal: 0, donorGifts: 0, pages: 0, pagesDraft: 0, pagesPublished: 0,
        pageRaised: 0, pledges: 0, pledgesActive: 0, pledgeMonthlyValue: 0,
        volunteers: 0, volunteerHours: 0, shiftsScheduled: 0, shiftsCompleted: 0,
        grants: 0, grantsOverdue: 0, grantsDueSoon: 0, events: 0, eventRaised: 0,
        teams: 0, receiptsReady: 0, receiptsIssued: 0, thankyouPending: 0,
        thankyouAcknowledged: 0, commsSent: 0, commsNotSent: 0, commsSending: 0,
      },
      retention: { rate: null, retained: 0, priorTotal: 0, currentTotal: 0, period: null },
      campaigns: [], donors: [], pages: [], pledges: [], volunteers: [],
      volunteerRoles: [], grants: [], events: [], receiptQueue: [],
    };
    if (!actor) return empty;
    const campaigns = arr(campaignsOf(s, actor)).map(safeProj(projCampaign)).filter(Boolean);
    const donors = arr(donorsOf(s, actor)).map(safeProj(projDonor)).filter(Boolean)
      .map((d) => ({ ...d, primarySegment: primarySegment(d), tags: donorTags(d) }));
    const primarySegments = { ...emptySegments };
    for (const d of donors) primarySegments[d.primarySegment] += 1;
    const year = new Date().getUTCFullYear();
    const currentDonors = new Set(), priorDonors = new Set();
    // Per-row identity: null-id (or duplicate-id) legacy donors are
    // distinct records and never collapse into one retention count.
    donors.forEach((d, i) => {
      for (const g of d.gifts) {
        if (!g.at) continue;
        const y = new Date(g.at).getUTCFullYear();
        if (y === year) currentDonors.add(i);
        if (y === year - 1) priorDonors.add(i);
      }
    });
    const retained = [...priorDonors].filter((id) => currentDonors.has(id)).length;
    const pages = arr(pagesOf(s, actor)).map(safeProj(projPage)).filter(Boolean)
      .map((p) => ({ ...p, acceptsOnlinePayments: false }));
    const pledges = donors.flatMap((d) => d.pledges.map((p) => ({ ...p, donorId: d.id, donorName: d.name })));
    const volunteers = arr(volunteersOf(s, actor)).map(safeProj(projVolunteer)).filter(Boolean);
    const roleMap = new Map();
    volunteers.forEach((v, i) => {
      for (const sh of v.shifts) {
        if (!roleMap.has(sh.role)) roleMap.set(sh.role, { role: sh.role, volunteers: new Set(), shifts: 0, loggedHours: 0 });
        const r = roleMap.get(sh.role);
        r.volunteers.add(i); r.shifts += 1; r.loggedHours += sh.loggedHours;
      }
    });
    const volunteerRoles = [...roleMap.values()].map((r) => ({
      role: r.role, signups: r.volunteers.size, shifts: r.shifts,
      loggedHours: gtMoney(r.loggedHours),
    })).sort((a, b) => b.loggedHours - a.loggedHours);
    const grants = arr(grantsOf(s, actor)).map(safeProj(grantView)).filter(Boolean);
    const events = arr(eventsOf(s, actor)).map(safeProj(projEvent)).filter(Boolean);
    const receiptQueue = donors.flatMap((d) => d.gifts.map((g) => ({
      giftId: g.id, donorId: d.id, donorName: d.name, amount: g.amount, at: g.at,
      fund: g.fund, method: g.method,
      receiptIssued: g.receiptIssued, ackSent: g.ackSent,
    }))).sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))).slice(0, 100);
    const allDonorGifts = donors.flatMap((d) => d.gifts);
    const allComms = donors.flatMap((d) => d.comms);
    const campaignDonations = campaigns.flatMap((c) => c.donations);
    return {
      viewer: { signedIn: true }, basisNote,
      retention: {
        rate: priorDonors.size ? Math.round((retained / priorDonors.size) * 100) : null,
        retained, priorTotal: priorDonors.size, currentTotal: currentDonors.size,
        period: `${year - 1}-${year}`,
      },
      counts: {
        campaigns: campaigns.length,
        campaignsActive: campaigns.filter((c) => c.status === "active").length,
        campaignRaised: gtMoney(campaigns.reduce((n, c) => n + c.raised, 0)),
        campaignDonations: campaignDonations.length,
        anonymousCampaignGifts: campaignDonations.filter((d) => !d.donorId
          && d.donor.toLowerCase() === "anonymous").length,
        donors: donors.length, primarySegments,
        donorGiftTotal: gtMoney(allDonorGifts.reduce((n, g) => n + g.amount, 0)),
        donorGifts: allDonorGifts.length,
        pages: pages.length,
        pagesDraft: pages.filter((p) => !p.published).length,
        pagesPublished: pages.filter((p) => p.published).length,
        pageRaised: gtMoney(pages.reduce((n, p) => n + p.raised, 0)),
        pledges: pledges.length,
        pledgesActive: pledges.filter((p) => p.status === "active").length,
        pledgeMonthlyValue: gtMoney(pledges.filter((p) => p.status === "active")
          .reduce((n, p) => n + p.amount * ({ weekly: 4.33, monthly: 1, quarterly: 1 / 3, annual: 1 / 12 }[p.frequency] || 1), 0)),
        volunteers: volunteers.length,
        volunteerHours: gtMoney(volunteers.reduce((n, v) => n + v.totalHours, 0)),
        shiftsScheduled: volunteers.flatMap((v) => v.shifts).filter((sh) => sh.status === "scheduled").length,
        shiftsCompleted: volunteers.flatMap((v) => v.shifts).filter((sh) => sh.status === "completed").length,
        grants: grants.length,
        grantsOverdue: grants.filter((g) => g.dueState === "overdue").length,
        grantsDueSoon: grants.filter((g) => g.dueState === "due_soon").length,
        events: events.length,
        eventRaised: gtMoney(events.reduce((n, e) => n + e.raised, 0)),
        teams: events.reduce((n, e) => n + e.teamCount, 0),
        receiptsReady: allDonorGifts.filter((g) => !g.receiptIssued).length,
        receiptsIssued: allDonorGifts.filter((g) => g.receiptIssued).length,
        thankyouPending: allDonorGifts.filter((g) => !g.ackSent).length,
        thankyouAcknowledged: allDonorGifts.filter((g) => g.ackSent).length,
        commsSent: allComms.filter((c) => c.status === "sent").length,
        commsNotSent: allComms.filter((c) => c.status === "not_sent").length,
        commsSending: allComms.filter((c) => c.status === "sending").length,
      },
      campaigns, donors, pages, pledges, volunteers, volunteerRoles,
      grants, events, receiptQueue,
    };
  }
  register("nonprofit", "givingtree-board", (ctx) => {
    const s = stateOrRefuse();
    return { ok: true, result: givingBoard(s, ctx) };
  });

  // ── Grants ────────────────────────────────────────────────────────
  function fDeliverables(v) {
    if (v == null) return [];
    return fArray(v, "deliverables", 50).map((d) => {
      if (!isObj(d)) refuse("deliverables entries must be records");
      return {
        label: fText(d.label ?? d.name, "deliverable label", 160, { required: true }),
        status: d.status == null ? "pending"
          : fEnum(d.status, "deliverable status", ["pending", "in_progress", "completed"]),
      };
    });
  }
  function fMetrics(v) {
    if (v == null) return [];
    return fArray(v, "metrics", 50).map((m) => {
      if (!isObj(m)) refuse("metrics entries must be records");
      return {
        name: fText(m.name, "metric name", 120, { required: true }),
        target: fNum(m.target, "metric target"),
        actual: fNum(m.actual, "metric actual"),
      };
    });
  }
  register("nonprofit", "givingtree-grant-create", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const grant = {
      id: npId("grt"),
      name: fText(params.name, "grant name", 160, { required: true }),
      funder: params.funder == null ? "" : fText(params.funder, "funder", 160, { allowEmpty: true }),
      amount: params.amount == null ? 0 : fMoney(params.amount, "amount"),
      status: params.status == null ? "prospect" : fEnum(params.status, "status", GRANT_STATUS),
      reportDue: params.reportDue == null || params.reportDue === "" ? null : fDate(params.reportDue, "reportDue"),
      deliverables: fDeliverables(params.deliverables),
      metrics: fMetrics(params.metrics),
      notes: params.notes == null ? "" : fText(params.notes, "notes", 2000, { allowEmpty: true }),
      createdAt: npIso(),
    };
    pushRecord(grantsOf(s, u), grant); saveNonprofit();
    return { ok: true, result: { grant: grantView(grant),
      note: "Grant record filed. Amount is the recorded grant figure — no money moves here." } };
  });
  register("nonprofit", "givingtree-grant-update", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const g = findRaw(grantsOf(s, u), fId(params.id, "grant id"));
    if (!g) refuse("grant not found");
    const patch = {};
    if (params.name !== undefined) patch.name = fText(params.name, "grant name", 160, { required: true });
    if (params.funder !== undefined) patch.funder = fText(params.funder, "funder", 160, { allowEmpty: true });
    if (params.amount !== undefined) patch.amount = fMoney(params.amount, "amount");
    if (params.status !== undefined) patch.status = fEnum(params.status, "status", GRANT_STATUS);
    if (params.reportDue !== undefined) {
      patch.reportDue = params.reportDue === null || params.reportDue === "" ? null : fDate(params.reportDue, "reportDue");
    }
    if (params.deliverables !== undefined) patch.deliverables = fDeliverables(params.deliverables);
    if (params.metrics !== undefined) patch.metrics = fMetrics(params.metrics);
    if (params.notes !== undefined) patch.notes = fText(params.notes, "notes", 2000, { allowEmpty: true });
    assignPatch(g, patch); saveNonprofit();
    return { ok: true, result: { grant: grantView(g) } };
  });
  register("nonprofit", "givingtree-grant-delete", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const list = grantsOf(s, u);
    const i = arr(list).findIndex((x) => isObj(x) && rowId(x) === fId(params.id, "grant id"));
    if (i < 0) refuse("grant not found");
    removeAt(list, i); saveNonprofit();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Export / import ───────────────────────────────────────────────
  register("nonprofit", "givingtree-export", (ctx) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const payload = {
      kind: "concord-givingtree", version: 1, exportedAt: npIso(),
      provenance: "Giving Tree export from Concord Nonprofit: campaigns, donors (including contact details and communication log), giving pages, volunteers, events and grants as recorded. Donor contact data travels with the file — keep it private. Amounts record giving received elsewhere; no payment credentials are included.",
      campaigns: arr(campaignsOf(s, u)).map(safeProj(projCampaign)).filter(Boolean),
      donors: arr(donorsOf(s, u)).map(safeProj(projDonor)).filter(Boolean),
      pages: arr(pagesOf(s, u)).map(safeProj(projPage)).filter(Boolean),
      volunteers: arr(volunteersOf(s, u)).map(safeProj(projVolunteer)).filter(Boolean),
      events: arr(eventsOf(s, u)).map(safeProj(projEvent)).filter(Boolean),
      grants: arr(grantsOf(s, u)).map(safeProj(grantView)).filter(Boolean),
    };
    return { ok: true, result: {
      filename: "givingtree.json", content: JSON.stringify(payload),
      note: "Giving tree exported. Donor contact details are in the file — keep it private.",
    } };
  });

  // Every donation in the file is validated in the projection phase,
  // campaign donations included; the source donor id is carried as a
  // temp marker and remapped only after the donor plan is known, so
  // no validation happens during filing.
  function importDonation(d) {
    if (!isObj(d)) refuse("import donations must be records — nothing was imported");
    if (d.donorId != null && typeof d.donorId !== "string") {
      refuse("import donation donorId must be text — nothing was imported");
    }
    return {
      id: npId("don"),
      amount: fMoney(d.amount, "import donation amount", { positive: true }),
      donor: d.donor == null || d.donor === "" ? "Anonymous" : fText(d.donor, "import donor", 120, { required: true }),
      donorId: null,
      __srcDonorId: typeof d.donorId === "string" ? d.donorId : null,
      recurring: d.recurring == null ? false : fBool(d.recurring, "import recurring"),
      at: d.at == null ? null : fDateTime(d.at, "import donation date"),
      ...(d.message != null ? { message: fText(d.message, "import message", 500, { allowEmpty: true }) } : {}),
    };
  }
  // Import identity is the whole projected record minus ids and
  // derived figures: distinct amounts/dates/content are distinct
  // records, and an exact re-import matches one-for-one (multiset).
  const IMPORT_DERIVED = new Set([
    "id", "raised", "donorCount", "progressPct", "totalGiven", "giftCount",
    "avgGift", "firstGiftAt", "lastGiftAt", "pledgeBalance", "commCount",
    "totalHours", "teamCount", "publicUrl", "daysRemaining", "dueState",
    "deliverableProgress", "completedDeliverables", "totalDeliverables",
    "giftIds", "auto", "pledgeId", "recordedManually", "paymentLabel",
    "primarySegment", "tags", "acceptsOnlinePayments",
  ]);
  function canonicalRecord(view) {
    if (!view) return null;
    const strip = (v) => {
      if (Array.isArray(v)) return v.map(strip);
      if (v && typeof v === "object") {
        const out = {};
        for (const k of Object.keys(v).sort()) {
          if (!IMPORT_DERIVED.has(k)) out[k] = strip(v[k]);
        }
        return out;
      }
      return v;
    };
    return JSON.stringify(strip(view));
  }
  register("nonprofit", "givingtree-import", (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    if (typeof params.content !== "string" || !params.content.trim()) refuse("import content is required");
    if (params.content.length > 5_000_000) refuse("import file is too large — nothing was imported");
    let payload;
    try { payload = JSON.parse(params.content); }
    catch { refuse("import file is not valid JSON — nothing was imported"); }
    if (!isObj(payload) || payload.kind !== "concord-givingtree") refuse("not a Concord givingtree file — nothing was imported");
    if (payload.version != null && payload.version !== 1) refuse("unsupported givingtree file version — nothing was imported");
    const sections = {
      donors: payload.donors == null ? [] : fArray(payload.donors, "import donors", 1000),
      campaigns: payload.campaigns == null ? [] : fArray(payload.campaigns, "import campaigns", 500),
      pages: payload.pages == null ? [] : fArray(payload.pages, "import pages", 200),
      volunteers: payload.volunteers == null ? [] : fArray(payload.volunteers, "import volunteers", 1000),
      events: payload.events == null ? [] : fArray(payload.events, "import events", 200),
      grants: payload.grants == null ? [] : fArray(payload.grants, "import grants", 500),
    };
    // Every section bucket the file touches must be provably plain
    // stored state before planning: a proxy/no-op bucket can claim
    // filings (false added counts, partial import) or fake a
    // dedupe twin (false skipped). Refuse whole, file nothing.
    const sectionBuckets = [
      ["donors", sections.donors, donorsOf(s, u)],
      ["campaigns", sections.campaigns, campaignsOf(s, u)],
      ["pages", sections.pages, pagesOf(s, u)],
      ["volunteers", sections.volunteers, volunteersOf(s, u)],
      ["events", sections.events, eventsOf(s, u)],
      ["grants", sections.grants, grantsOf(s, u)],
    ];
    for (const [, incoming, list] of sectionBuckets) {
      if (incoming.length && !isPlainBucket(list)) {
        refuse("import could not be filed — nothing was imported");
      }
    }
    if (sections.pages.length) {
      for (const list of npMap(s, "donationPages").values()) {
        if (!isPlainBucket(list)) refuse("import could not be filed — nothing was imported");
      }
    }
    // Validate and project the whole file before filing anything.
    const donorIdMap = new Map();
    const newDonors = sections.donors.map((pd) => {
      if (!isObj(pd)) refuse("import donors must be records — nothing was imported");
      const donor = {
        id: npId("dnr"),
        name: fText(pd.name, "import donor name", 160, { required: true }),
        email: pd.email == null || pd.email === "" ? "" : fEmail(pd.email, "import donor email"),
        phone: pd.phone == null ? "" : fText(pd.phone, "import phone", 40, { allowEmpty: true }),
        address: pd.address == null ? "" : fText(pd.address, "import address", 240, { allowEmpty: true }),
        type: pd.type == null || pd.type === "" ? "Individual" : fText(pd.type, "import type", 40, { required: true }),
        notes: pd.notes == null ? "" : fText(pd.notes, "import notes", 1000, { allowEmpty: true }),
        gifts: fArray(pd.gifts ?? [], "import gifts", 1000).map((g) => {
          if (!isObj(g)) refuse("import gifts must be records — nothing was imported");
          return {
            id: npId("gft"),
            amount: fMoney(g.amount, "import gift amount", { positive: true }),
            at: g.at == null ? null : fDateTime(g.at, "import gift date"),
            fund: g.fund == null || g.fund === "" ? "General" : fText(g.fund, "import fund", 80, { required: true }),
            campaign: g.campaign == null ? "" : fText(g.campaign, "import campaign", 160, { allowEmpty: true }),
            method: g.method == null ? "other" : fEnum(g.method, "import gift method", RECORDED_METHODS),
            receiptIssued: g.receiptIssued == null ? false : fBool(g.receiptIssued, "import receiptIssued"),
            receiptIssuedAt: g.receiptIssuedAt == null ? null : fDateTime(g.receiptIssuedAt, "import receiptIssuedAt"),
            ackSent: g.ackSent == null ? false : fBool(g.ackSent, "import ackSent"),
          };
        }),
        comms: fArray(pd.comms ?? [], "import comms", 500).map((c) => {
          if (!isObj(c)) refuse("import comms must be records — nothing was imported");
          return {
            id: npId("cmm"),
            kind: c.kind == null ? "custom" : fEnum(c.kind, "import comm kind", COMM_KINDS),
            channel: "email",
            subject: fText(c.subject ?? "", "import comm subject", 200, { allowEmpty: true }),
            body: fText(c.body ?? "", "import comm body", 4000, { allowEmpty: true }),
            status: c.status == null ? "not_sent" : fEnum(c.status, "import comm status", ["sent", "not_sent", "sending"]),
            reason: c.status === "sent" ? null
              : c.status === "sending" ? (sText(c.reason, 60) || "delivery_unconfirmed")
              : (sText(c.reason, 60) || "send_failed"),
            sentAt: c.sentAt == null ? null : fDateTime(c.sentAt, "import sentAt"),
            attemptedAt: c.attemptedAt == null ? null : fDateTime(c.attemptedAt, "import attemptedAt"),
            ...(c.auto === true ? { auto: true } : {}),
            // Coverage carried whole (deduped, capped only by a
            // plain refusal): truncating at 500 resends the rest.
            ...(c.giftIds == null ? {}
              : { giftIds: [...new Set(fArray(c.giftIds, "import comm giftIds", 10000)
                  .filter((x) => typeof x === "string"))] }),
          };
        }),
        pledges: fArray(pd.pledges ?? [], "import pledges", 200).map((p) => {
          if (!isObj(p)) refuse("import pledges must be records — nothing was imported");
          const status = p.status == null ? "active" : fEnum(p.status, "import pledge status", ["active", "paused", "cancelled"]);
          return {
            id: npId("plg"),
            amount: fMoney(p.amount, "import pledge amount", { positive: true }),
            frequency: p.frequency == null ? "monthly" : fEnum(p.frequency, "import pledge frequency", PLEDGE_FREQ),
            recurring: status === "active", status,
            paid: p.paid == null ? 0 : fMoney(p.paid, "import pledge paid"),
            payments: p.payments == null ? 0 : fNum(p.payments, "import pledge payments", { integer: true, min: 0, max: 100000 }),
            startedAt: p.startedAt == null ? null : fDateTime(p.startedAt, "import pledge startedAt"),
            nextDue: p.nextDue == null ? null : fDateTime(p.nextDue, "import pledge nextDue"),
            fund: p.fund == null || p.fund === "" ? "General" : fText(p.fund, "import pledge fund", 80, { required: true }),
            cancelledAt: p.cancelledAt == null ? null : fDateTime(p.cancelledAt, "import cancelledAt"),
          };
        }),
        createdAt: pd.createdAt == null ? null : fDateTime(pd.createdAt, "import donor createdAt"),
        __srcId: typeof pd.id === "string" ? pd.id : null,
      };
      // Thank-you coverage travels with the gifts: gift ids
      // regenerate on import, so comm giftIds remap through the
      // source->new gift id map (duplicate source ids expand to
      // every regenerated twin; ids naming no gift in the file
      // drop rather than cover an unrelated gift by collision).
      const giftIdMap = new Map();
      const srcGifts = Array.isArray(pd.gifts) ? pd.gifts : [];
      srcGifts.forEach((g, i) => {
        if (isObj(g) && typeof g.id === "string" && donor.gifts[i]) {
          if (!giftIdMap.has(g.id)) giftIdMap.set(g.id, []);
          giftIdMap.get(g.id).push(donor.gifts[i].id);
        }
      });
      for (const comm of donor.comms) {
        if (!Array.isArray(comm.giftIds)) continue;
        comm.giftIds = [...new Set(comm.giftIds
          .flatMap((gid) => giftIdMap.get(gid) ?? []))];
      }
      return donor;
    });
    const newCampaigns = sections.campaigns.map((pc) => {
      if (!isObj(pc)) refuse("import campaigns must be records — nothing was imported");
      return {
        id: npId("cmp"),
        name: fText(pc.name, "import campaign name", 160, { required: true }),
        goal: pc.goal == null ? 0 : fMoney(pc.goal, "import campaign goal"),
        deadline: pc.deadline == null || pc.deadline === "" ? null : fDate(pc.deadline, "import campaign deadline"),
        status: pc.status == null ? "active" : fEnum(pc.status, "import campaign status", CAMPAIGN_STATUS),
        donations: fArray(pc.donations ?? [], "import campaign donations", 2000)
          .map((d) => importDonation(d)),
        createdAt: pc.createdAt == null ? null : fDateTime(pc.createdAt, "import campaign createdAt"),
      };
    });
    const newPages = sections.pages.map((pp) => {
      if (!isObj(pp)) refuse("import pages must be records — nothing was imported");
      const title = fText(pp.title, "import page title", 160, { required: true });
      const slug = slugify(fText(pp.slug ?? title, "import page slug", 60, { required: true }));
      if (!slug) refuse("import page slug needs letters or numbers — nothing was imported");
      return {
        id: npId("pag"), slug, title,
        story: pp.story == null ? "" : fText(pp.story, "import page story", 4000, { allowEmpty: true }),
        goal: pp.goal == null ? 0 : fMoney(pp.goal, "import page goal"),
        suggestedAmounts: fSuggested(pp.suggestedAmounts),
        accentColor: fAccent(pp.accentColor),
        coverImage: pp.coverImage == null || pp.coverImage === "" ? null : fUrl(pp.coverImage, "import coverImage"),
        published: pp.published == null ? false : fBool(pp.published, "import published"),
        raised: 0,
        donations: fArray(pp.donations ?? [], "import page donations", 2000).map((d) => importDonation(d)),
        createdAt: pp.createdAt == null ? null : fDateTime(pp.createdAt, "import page createdAt"),
      };
    });
    for (const p of newPages) p.raised = projPage(p).raised;
    const newVolunteers = sections.volunteers.map((pv) => {
      if (!isObj(pv)) refuse("import volunteers must be records — nothing was imported");
      const vol = {
        id: npId("vol"),
        name: fText(pv.name, "import volunteer name", 160, { required: true }),
        email: pv.email == null || pv.email === "" ? "" : fEmail(pv.email, "import volunteer email"),
        phone: pv.phone == null ? "" : fText(pv.phone, "import phone", 40, { allowEmpty: true }),
        skills: fArray(pv.skills ?? [], "import skills", 50).map((x) => fText(x, "import skill", 40, { required: true })),
        availability: pv.availability == null ? "" : fText(pv.availability, "import availability", 120, { allowEmpty: true }),
        shifts: fArray(pv.shifts ?? [], "import shifts", 500).map((sh) => {
          if (!isObj(sh)) refuse("import shifts must be records — nothing was imported");
          return {
            id: npId("shf"),
            role: fText(sh.role, "import shift role", 120, { required: true }),
            date: sh.date == null ? null : fDate(sh.date, "import shift date"),
            startTime: sh.startTime == null || sh.startTime === "" ? "" : fTime(sh.startTime, "import startTime"),
            endTime: sh.endTime == null || sh.endTime === "" ? "" : fTime(sh.endTime, "import endTime"),
            scheduledHours: sh.scheduledHours == null ? 0 : fNum(sh.scheduledHours, "import scheduledHours", { min: 0, max: 24 }),
            loggedHours: sh.loggedHours == null ? 0 : fNum(sh.loggedHours, "import loggedHours", { min: 0, max: 10000 }),
            status: sh.status == null ? "scheduled" : fEnum(sh.status, "import shift status", ["scheduled", "completed"]),
            notes: sh.notes == null ? "" : fText(sh.notes, "import shift notes", 500, { allowEmpty: true }),
          };
        }),
        totalHours: 0,
        status: pv.status == null ? "active" : fEnum(pv.status, "import volunteer status", ["active", "inactive"]),
        signedUpAt: pv.signedUpAt == null ? null : fDateTime(pv.signedUpAt, "import signedUpAt"),
      };
      vol.totalHours = projVolunteer(vol).totalHours;
      return vol;
    });
    const newEvents = sections.events.map((pe) => {
      if (!isObj(pe)) refuse("import events must be records — nothing was imported");
      return {
        id: npId("evt"),
        name: fText(pe.name, "import event name", 160, { required: true }),
        description: pe.description == null ? "" : fText(pe.description, "import event description", 4000, { allowEmpty: true }),
        date: pe.date == null || pe.date === "" ? null : fDate(pe.date, "import event date"),
        goal: pe.goal == null ? 0 : fMoney(pe.goal, "import event goal"),
        ticketPrice: 0,
        type: pe.type == null || pe.type === "" ? "fundraiser" : fText(pe.type, "import event type", 40, { required: true }),
        teams: fArray(pe.teams ?? [], "import teams", 200).map((t) => {
          if (!isObj(t)) refuse("import teams must be records — nothing was imported");
          const captain = fText(t.captain, "import team captain", 120, { required: true });
          const team = {
            id: npId("tm"), captain,
            teamName: t.teamName == null || t.teamName === "" ? `${captain}'s Team`
              : fText(t.teamName, "import teamName", 120, { required: true }),
            personalGoal: t.personalGoal == null ? 0 : fMoney(t.personalGoal, "import personalGoal"),
            message: t.message == null ? "" : fText(t.message, "import team message", 2000, { allowEmpty: true }),
            raised: 0,
            donations: fArray(t.donations ?? [], "import team donations", 2000).map((d) => importDonation(d)),
            createdAt: t.createdAt == null ? null : fDateTime(t.createdAt, "import team createdAt"),
          };
          team.raised = projTeam(team).raised;
          return team;
        }),
        status: pe.status == null ? "active" : fEnum(pe.status, "import event status", ["active", "closed"]),
        createdAt: pe.createdAt == null ? null : fDateTime(pe.createdAt, "import event createdAt"),
      };
    });
    const newGrants = sections.grants.map((pg) => {
      if (!isObj(pg)) refuse("import grants must be records — nothing was imported");
      return {
        id: npId("grt"),
        name: fText(pg.name, "import grant name", 160, { required: true }),
        funder: pg.funder == null ? "" : fText(pg.funder, "import funder", 160, { allowEmpty: true }),
        amount: pg.amount == null ? 0 : fMoney(pg.amount, "import grant amount"),
        status: pg.status == null ? "prospect" : fEnum(pg.status, "import grant status", GRANT_STATUS),
        reportDue: pg.reportDue == null || pg.reportDue === "" ? null : fDate(pg.reportDue, "import reportDue"),
        deliverables: fDeliverables(pg.deliverables),
        metrics: fMetrics(pg.metrics),
        notes: pg.notes == null ? "" : fText(pg.notes, "import grant notes", 2000, { allowEmpty: true }),
        createdAt: pg.createdAt == null ? null : fDateTime(pg.createdAt, "import grant createdAt"),
      };
    });
    // ── Plan the whole filing before touching any bucket ──────────
    // Dedupe is a multiset match against records that existed before
    // this import: each incoming record consumes at most one exact
    // existing twin, so distinct same-signature rows inside the file
    // all file, and re-importing the same file adds nothing.
    const planSection = (incoming, existingRows, projFn) => {
      const pool = new Map();
      for (const raw of existingRows) {
        const view = safeProj(projFn)(raw);
        if (!view) continue;
        const key = canonicalRecord(view);
        if (!key) continue;
        if (!pool.has(key)) pool.set(key, []);
        pool.get(key).push({ raw, view });
      }
      const add = [], matched = new Map();
      let skippedCount = 0;
      for (const record of incoming) {
        const key = canonicalRecord(safeProj(projFn)(record));
        const queue = key ? pool.get(key) : null;
        if (queue && queue.length) {
          matched.set(record, queue.shift());
          skippedCount += 1;
        } else add.push(record);
      }
      return { add, matched, skipped: skippedCount };
    };
    const donorPlan = planSection(newDonors,
      arr(donorsOf(s, u)), projDonor);
    for (const donor of newDonors) {
      if (!donor.__srcId) continue;
      const existing = donorPlan.matched.get(donor);
      donorIdMap.set(donor.__srcId, existing ? existing.view.id : donor.id);
    }
    // Remap source donor ids on every imported donation now that the
    // donor plan is known; strip the temp marker before filing.
    const remapDonations = (donations) => {
      for (const d of donations) {
        d.donorId = d.__srcDonorId && donorIdMap.has(d.__srcDonorId)
          ? donorIdMap.get(d.__srcDonorId) : null;
        delete d.__srcDonorId;
      }
    };
    for (const c of newCampaigns) remapDonations(c.donations);
    for (const p of newPages) remapDonations(p.donations);
    for (const e of newEvents) for (const t of e.teams) remapDonations(t.donations);
    const campaignPlan = planSection(newCampaigns,
      arr(campaignsOf(s, u)), projCampaign);
    const volunteerPlan = planSection(newVolunteers,
      arr(volunteersOf(s, u)), projVolunteer);
    const eventPlan = planSection(newEvents,
      arr(eventsOf(s, u)), projEvent);
    const grantPlan = planSection(newGrants,
      arr(grantsOf(s, u)), grantView);
    // Page slugs are public addresses: a page whose slug is owned by
    // someone else (or already filed/planned here) is skipped and
    // reconciled, never filed ambiguous.
    const slugBlocked = new Set();
    for (const p of newPages) {
      for (const [owner, list] of npMap(s, "donationPages").entries()) {
        if (owner !== u && arr(list).some((x) => !isObj(x) || storedSlug(x) === p.slug)) {
          slugBlocked.add(p.slug);
        }
      }
      if (arr(pagesOf(s, u)).some((x) => !isObj(x))) slugBlocked.add(p.slug);
    }
    const ownSlugs = new Set(arr(pagesOf(s, u)).map(storedSlug).filter(Boolean));
    const pageAdd = [];
    let pageSkipped = 0;
    for (const page of newPages) {
      if (slugBlocked.has(page.slug) || ownSlugs.has(page.slug)) { pageSkipped += 1; continue; }
      ownSlugs.add(page.slug);
      pageAdd.push(page);
    }
    // Deduped-twin coverage repair (AUDIT-26 pass4): canonical
    // identity excludes giftIds/auto, so a stored twin whose
    // thank-you coverage was lost (legacy) would dedupe against a
    // file carrying it and the coverage would never come back —
    // a resend under a "nothing duplicated" claim. Pair gifts and
    // comms by canonical multiset, translate coverage ids onto the
    // twin's gift ids, and plan the merge; a repair that cannot
    // provably stick refuses the whole import instead.
    const coverageRepairs = [];
    const repairedDonors = new Set();
    for (const donor of newDonors) {
      const twin = donorPlan.matched.get(donor);
      if (!twin) continue;
      const existing = twin.raw;
      const giftPool = new Map();
      for (const g of storedNestedSnapshot(existing, "gifts")) {
        if (!isObj(g)) continue;
        const key = canonicalRecord(safeProj(projGift)(g));
        if (!key) continue;
        if (!giftPool.has(key)) giftPool.set(key, []);
        giftPool.get(key).push(g);
      }
      const giftTwin = new Map();
      for (const g of donor.gifts) {
        const key = canonicalRecord(safeProj(projGift)(g));
        const queue = key ? giftPool.get(key) : null;
        if (queue && queue.length) giftTwin.set(g.id, queue.shift());
      }
      const commPool = new Map();
      for (const c of storedNestedSnapshot(existing, "comms")) {
        if (!isObj(c)) continue;
        const key = canonicalRecord(safeProj(projComm)(c));
        if (!key) continue;
        if (!commPool.has(key)) commPool.set(key, []);
        commPool.get(key).push(c);
      }
      for (const comm of donor.comms) {
        const key = canonicalRecord(safeProj(projComm)(comm));
        const queue = key ? commPool.get(key) : null;
        const existingComm = queue && queue.length ? queue.shift() : null;
        const wantsCoverage = Array.isArray(comm.giftIds) && comm.giftIds.length > 0;
        if (!existingComm) {
          if (wantsCoverage || comm.auto === true) {
            refuse("import could not be filed — nothing was imported");
          }
          continue;
        }
        if (!wantsCoverage && comm.auto !== true) continue;
        const desired = [];
        for (const gid of comm.giftIds ?? []) {
          const twinGift = giftTwin.get(gid);
          if (!twinGift) refuse("import could not be filed — nothing was imported");
          let twinId = rowId(twinGift);
          if (typeof twinId !== "string" || !twinId) {
            // Id-less legacy gift: coverage needs an identity —
            // plan the incoming id onto the twin gift itself.
            if (!canSet(twinGift, "id")) {
              refuse("import could not be filed — nothing was imported");
            }
            twinId = gid;
            coverageRepairs.push({ row: twinGift, key: "id", next: gid, donor });
            repairedDonors.add(existing);
          }
          if (!desired.includes(twinId)) desired.push(twinId);
        }
        const current = giftIdsSnapshot(existingComm);
        if (current.malformed) refuse("import could not be filed — nothing was imported");
        const merged = [...current.ids];
        for (const gid of desired) if (!merged.includes(gid)) merged.push(gid);
        if (merged.length !== current.ids.length) {
          if (!canSet(existingComm, "giftIds")) {
            refuse("import could not be filed — nothing was imported");
          }
          coverageRepairs.push({ row: existingComm, key: "giftIds", next: merged, donor });
          repairedDonors.add(existing);
        }
        if (comm.auto === true && dataSnapshot(existingComm).auto !== true) {
          if (!canSet(existingComm, "auto")) {
            refuse("import could not be filed — nothing was imported");
          }
          coverageRepairs.push({ row: existingComm, key: "auto", next: true, donor });
          repairedDonors.add(existing);
        }
      }
    }
    const donorAdd = donorPlan.add.map((donor) => {
      const { __srcId, ...record } = donor;
      return record;
    });
    const filing = [
      ["donors", "donors", donorsOf(s, u), donorAdd],
      ["campaigns", "campaigns", campaignsOf(s, u), campaignPlan.add],
      ["pages", "donationPages", pagesOf(s, u), pageAdd],
      ["volunteers", "volunteers", volunteersOf(s, u), volunteerPlan.add],
      ["events", "events", eventsOf(s, u), eventPlan.add],
      ["grants", "grants", grantsOf(s, u), grantPlan.add],
    ];
    // Frozen/non-plain filing buckets refuse whole before anything
    // is filed; any mid-filing failure rolls back every section.
    for (const [, , list, records] of filing) {
      if (records.length && !canPush(list)) {
        refuse("import could not be filed — nothing was imported");
      }
    }
    const filed = [];
    const appliedRepairs = [];
    try {
      for (const repair of coverageRepairs) {
        const found = descriptorOf(repair.row, repair.key);
        repair.prior = found && "value" in found.desc
          ? { had: true, value: found.desc.value } : { had: false, value: undefined };
        repair.row[repair.key] = repair.next;
        const after = descriptorOf(repair.row, repair.key);
        if (!after?.own || !("value" in after.desc) || after.desc.value !== repair.next) {
          throw new Error("coverage repair not stored");
        }
        appliedRepairs.push(repair);
      }
      for (const [, , list, records] of filing) {
        for (const record of records) {
          pushRecord(list, record);
          filed.push([list, record]);
        }
      }
      // Independent stored-state verification before any added
      // count is claimed: re-read each section bucket from state
      // and prove every filed record is stored in it.
      for (const [, stateKey, list, records] of filing) {
        if (!records.length) continue;
        const current = bucket(s, stateKey, u);
        if (current !== list || !records.every((record) => storedIn(current, record))) {
          throw new Error("import filing not stored");
        }
      }
    } catch {
      for (const [list, record] of filed) removeRecord(list, record);
      for (const repair of appliedRepairs) {
        try {
          if (repair.prior.had) repair.row[repair.key] = repair.prior.value;
          else delete repair.row[repair.key];
        } catch { /* guarded */ }
      }
      refuse("import could not be filed — nothing was imported");
    }
    const added = {
      campaigns: campaignPlan.add.length, donors: donorAdd.length,
      pages: pageAdd.length, volunteers: volunteerPlan.add.length,
      events: eventPlan.add.length, grants: grantPlan.add.length,
    };
    const skipped = {
      campaigns: campaignPlan.skipped, donors: donorPlan.skipped,
      pages: pageSkipped, volunteers: volunteerPlan.skipped,
      events: eventPlan.skipped, grants: grantPlan.skipped,
    };
    saveNonprofit();
    const total = Object.values(added).reduce((n, x) => n + x, 0);
    return { ok: true, result: {
      added, skipped, rejected: { campaigns: 0, donors: 0, pages: 0, volunteers: 0, events: 0, grants: 0 },
      deduped: total === 0, board: givingBoard(s, ctx),
      repaired: { donors: repairedDonors.size },
      note: total === 0
        ? (repairedDonors.size
          ? `Same giving tree already filed — nothing duplicated; thank-you coverage repaired on ${repairedDonors.size} donor record(s).`
          : "Same giving tree already filed — nothing duplicated.")
        : `Filed ${added.campaigns} campaign(s), ${added.donors} donor(s), ${added.pages} page(s), ${added.volunteers} volunteer(s), ${added.events} event(s), ${added.grants} grant(s).`,
    } };
  });

  // ── Calendar reminders (confirmed + deduped, parallel-safe) ──────
  // Reserve-before-dispatch: a ":pending" receipt is filed BEFORE
  // Calendar is called and finalised to the plain receipt key on
  // confirmation (cleared on refusal). Freezing the receipts
  // bucket during dispatch therefore cannot lose the dedupe
  // record; a receipt that could not be finalised/cleared stays
  // honestly pending, claims no confirmation it does not have,
  // and blocks a blind re-dispatch. The outcome registry only
  // remembers, for this process, a dispatch whose receipt flip
  // was blocked — and is consulted on every retry whether or not
  // the pending key survived (AUDIT-26 pass3). The receipts
  // bucket is re-read from state after dispatch: a bucket swapped
  // mid-dispatch gets the receipt re-filed into the current one.
  const calendarClaims = new Map();
  const calendarOutcomes = new Map();
  register("nonprofit", "givingtree-calendar", async (ctx, artifact, params) => {
    const s = stateOrRefuse(); const u = requireActor(ctx);
    const kind = fEnum(params.kind, "kind", ["grant", "shift"]);
    const id = fId(params.id, "id");
    let title, description, start;
    if (kind === "grant") {
      const g = findRaw(grantsOf(s, u), id);
      if (!g) refuse("grant not found");
      const view = grantView(g);
      if (!view?.reportDue) refuse("grant has no report due date to remind about");
      title = `Grant report due: ${view.name}`;
      description = `Giving Tree grant${view.funder ? ` from ${view.funder}` : ""} — report due ${view.reportDue}. Record only; nothing is submitted from Concord. /lenses/nonprofit`;
      start = new Date(`${view.reportDue}T14:00:00Z`);
    } else {
      let found = null;
      for (const v of arr(volunteersOf(s, u))) {
        const sh = isObj(v) ? findRaw(storedNestedSnapshot(v, "shifts"), id) : null;
        if (sh) { found = { v, sh: projShift(sh) }; break; }
      }
      if (!found?.sh?.date) refuse("shift not found");
      title = `Volunteer shift: ${found.sh.role} (${sText(found.v.name, 160)})`;
      description = `Giving Tree volunteer shift on ${found.sh.date}${found.sh.startTime ? ` at ${found.sh.startTime}` : ""}. Log hours in Concord Nonprofit after the shift. /lenses/nonprofit`;
      start = new Date(`${found.sh.date}T${found.sh.startTime || "09:00"}:00`);
    }
    if (Number.isNaN(start.getTime())) refuse("record date is not a valid calendar date");
    // The receipts bucket is re-read from state at every proof:
    // a bucket swapped during async dispatch must not orphan the
    // receipt, and a proxy bucket proves nothing.
    const currentReceipts = () => bucket(s, "givingCalendarReceipts", u);
    if (!isPlainBucket(currentReceipts())) refuse(MALFORMED);
    // The receipt key carries the reminder date: same date dedupes,
    // a moved grant/shift date files a new reminder and names the
    // earlier one (which stays in Calendar; nothing deletes it here).
    const startIso = start.toISOString();
    const key = `${kind}:${id}:${startIso}`;
    const pendingKey = `${key}:pending`;
    const claimKey = `${u}:${key}`;
    const hasReceipt = (k) => storedIn(currentReceipts(), k);
    const clearPending = () => {
      const cur = currentReceipts();
      if (!isPlainBucket(cur)) return false;
      if (storedIn(cur, pendingKey)) removeRecord(cur, pendingKey);
      return !storedIn(currentReceipts(), pendingKey);
    };
    const finaliseReceipt = () => {
      try {
        const cur = currentReceipts();
        if (!isPlainBucket(cur)) return false;
        if (!storedIn(cur, key)) pushRecord(cur, key);
        if (!storedIn(currentReceipts(), key)) return false;
        clearPending();
        return storedIn(currentReceipts(), key);
      } catch { return false; }
    };
    if (hasReceipt(key)) {
      calendarOutcomes.delete(pendingKey);
      return { ok: true, result: { confirmed: true, deduped: true, start: startIso,
        note: "Already in Calendar for this date — one reminder per record date." } };
    }
    if (calendarClaims.has(claimKey)) return calendarClaims.get(claimKey);
    // Outcome registry first, whether or not the pending key
    // survived: a known-confirmed dispatch whose reservation was
    // deleted mid-dispatch still blocks re-dispatch (and finalises
    // into the current bucket when it allows); a known-failed one
    // may retry once its reservation is gone or clearable.
    const outcome = calendarOutcomes.get(pendingKey);
    if (outcome === "confirmed") {
      const finalised = finaliseReceipt();
      if (finalised) calendarOutcomes.delete(pendingKey);
      saveNonprofit();
      return { ok: true, result: { confirmed: true, deduped: true, start: startIso,
        ...(finalised ? {} : { receiptPending: true }),
        note: "Reminder is in Calendar for this date; it was not dispatched again." } };
    }
    if (outcome === "failed") {
      if (clearPending()) {
        calendarOutcomes.delete(pendingKey);
      } else {
        return { ok: true, result: { confirmed: false, deduped: true, start: startIso,
          receiptPending: true,
          note: "Calendar did not confirm the earlier attempt and its pending receipt could not be cleared from the malformed record — not dispatched again until the record can be changed." } };
      }
    } else if (hasReceipt(pendingKey)) {
      return { ok: true, result: { confirmed: false, deduped: true, start: startIso,
        receiptPending: true,
        note: "A reminder for this date was already dispatched and its receipt is still pending confirmation — it was not dispatched again. Check Calendar before adding another." } };
    }
    const priorKeys = snapshotBucket(currentReceipts()).filter((r) => typeof r === "string"
      && !r.endsWith(":pending")
      && (r === `${kind}:${id}` || r.startsWith(`${kind}:${id}:`)));
    const priorDates = priorKeys
      .map((r) => r.slice(`${kind}:${id}:`.length))
      .filter((d) => d && !Number.isNaN(new Date(d).getTime()));
    const receipts = currentReceipts();
    if (!canPush(receipts)) refuse(MALFORMED);
    // Reserve the pending receipt before any dispatch: a frozen
    // receipts bucket refuses here, before Calendar is touched.
    pushRecord(receipts, pendingKey);
    if (!hasReceipt(pendingKey)) {
      removeRecord(receipts, pendingKey);
      refuse(MALFORMED);
    }
    saveNonprofit();
    const work = (async () => {
      const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
      if (typeof dispatch !== "function") {
        if (clearPending()) {
          calendarOutcomes.delete(pendingKey);
          saveNonprofit();
          return { ok: true, result: { confirmed: false, recordOnly: true,
            note: "Calendar dispatch unavailable — reminder stays a desk record only, none claimed." } };
        }
        calendarOutcomes.set(pendingKey, "failed");
        saveNonprofit();
        return { ok: true, result: { confirmed: false, recordOnly: true, receiptPending: true,
          note: "Calendar dispatch unavailable and the pending receipt could not be cleared from the malformed record — no reminder is claimed, and a repeat will not dispatch blind." } };
      }
      let dispatched = false;
      try {
        const calParams = { title, description, start: start.toISOString(),
          end: new Date(start.getTime() + 3600000).toISOString(),
          source: { product: "nonprofit", kind, id } };
        const r = await dispatch(ctx, { id: null, data: calParams, meta: {} }, calParams);
        dispatched = r?.ok === true;
      } catch { dispatched = false; }
      if (!dispatched) {
        if (clearPending()) {
          calendarOutcomes.delete(pendingKey);
          saveNonprofit();
          return { ok: true, result: { confirmed: false, recordOnly: true,
            note: "Calendar did not confirm — no reminder claimed." } };
        }
        calendarOutcomes.set(pendingKey, "failed");
        saveNonprofit();
        return { ok: true, result: { confirmed: false, recordOnly: true, receiptPending: true,
          note: "Calendar did not confirm and the pending receipt could not be cleared from the malformed record — no reminder is claimed, and a repeat will not dispatch blind." } };
      }
      // Re-verify against the CURRENT receipts bucket: a swap
      // during dispatch re-files the receipt there; a deleted
      // pending key or frozen bucket leaves the known-confirmed
      // outcome registered for every later retry.
      const finalised = finaliseReceipt();
      if (finalised) {
        calendarOutcomes.delete(pendingKey);
      } else {
        calendarOutcomes.set(pendingKey, "confirmed");
      }
      saveNonprofit();
      const moved = priorKeys.length > 0;
      const baseNote = moved
        ? `Reminder moved — new Calendar reminder filed for ${startIso.slice(0, 10)}; the earlier reminder${priorDates.length ? ` (${priorDates.map((d) => d.slice(0, 10)).join(", ")})` : ""} was not removed.`
        : "Reminder in Calendar — confirmed once, deduped on repeat for this date.";
      return { ok: true, result: { confirmed: true, deduped: false, start: startIso,
        moved, previousReminderDates: priorDates,
        ...(finalised ? {} : { receiptPending: true }),
        note: finalised ? baseNote
          : `${baseNote} Its receipt could not be finalised on the malformed record, so a repeat will not dispatch it again.` } };
    })();
    calendarClaims.set(claimKey, work);
    try { return await work; } finally { calendarClaims.delete(claimKey); }
  });
};
