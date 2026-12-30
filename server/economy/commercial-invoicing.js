// economy/commercial-invoicing.js
// Phase 4-1 — org/workspace accounts + Concord Box invoicing.
// Governing: doc 16 §2.2 (Box contract cash) + §I (business OS, two
// modes, no recurring Concord subscription) + §E (compensating
// entries) + §K (records export, tax IDs never held here).
//
// Invariants:
//  - Individuals are free always: no individual billing account.
//  - No Concord subscription line can be quoted, for anyone. Box
//    maintenance is an optional scoped service agreement.
//  - Hardware is customer-owned: named on the quote as an excluded
//    pass-through line at 0, never inside Concord's total (§G: Box
//    $1,500 is gross contract revenue, not profit).
//  - Money OFF: a real payment record refuses money_off; only an
//    explicit Stripe test-fixture shape records (test mode, no keys,
//    no live charge). Corrections are compensating reversal rows;
//    originals are never deleted or rewritten.
//  - Merchant-of-record / direct-vs-destination / funds control are
//    explicit per billing mode on every org, quote, invoice, export.
//  - Integer cents everywhere; tax is never computed here (explicit
//    caller-stated taxCents with basis only, Phase 4-2 register);
//    milestone invoices carry their share of stated tax + basis.
//  - Audit 1: maintenance rollover is period-bound (one sequential
//    period at a time, inside a recorded term/end — total minutes
//    ever granted <= term x monthly inclusion, bank cap holds);
//    manual quote lines are kind-allow-listed and subscription /
//    hardware-sale relabels refuse by description too; tax-ID
//    shaped values refuse in free text; warranty claims require a
//    real calendar date inside install..install+90d.

import { randomUUID } from "crypto";
import { ECONOMIC_POLICY, POLICY_VERSION } from "./policy-registry.js";
import { moneyLive } from "./money-gate.js";

const uid = (p) => `${p}_` + randomUUID().replace(/-/g, "").slice(0, 16);
const nowISO = () => new Date().toISOString().replace("T", " ").replace("Z", "");
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
const isCents = (n) => Number.isInteger(n) && n >= 0;

// Tax-ID shaped values never belong in commercial free text or the
// tax register (§K: certificate references only, tax IDs stay in the
// isolated encrypted store). Audit 2 Q2 + Audit 3 R2 + Audit 4 S2 +
// Audit 5 T2: text is normalized first (every Unicode decimal digit
// \p{Nd} — Arabic-Indic, Devanagari, fullwidth, mathematical, … —
// folded to ASCII, fullwidth letters folded, en/em/unicode dashes
// -> '-', zero-width removed), then a group-boundary-aware exactly-9
// subgroup is tax-ID-shaped and refuses named: a bare 9-digit token
// or a grouped sequence summing to 9 (however grouped, with ANY
// non-alphanumeric separator run between digit groups — dash, space,
// tab, newline, colon, semicolon, pipe, plus, backslash, tilde,
// equals, hash, asterisk, brackets, regrouped 123.456.789 /
// 1234 56789, spaced single digits — or glued to a label/letter,
// cert123456789 / x123456789 / 123456789x), including inside a
// longer digit context where a plain adjacent number would
// otherwise merge past 9 ("123-45-6789, 42", "123456789 42",
// "42 123-45-6789", "cert: 123-45-6789 (2027)", two IDs together,
// ID + phone). Subgroup detection is bounded by stronger
// separators/tokens: canonical shapes (bare 9, 3-2-4, 2-7) flag at
// any group boundary; a regrouped subgroup flags only when its
// boundaries are at least as strong as its internal separators and
// it does not merely overlap a legit structured span (phone
// 3-3-4/+1, date, time, version). Legit shapes pass by
// construction: prefixed/segmented refs (cert_ref_2027_001,
// INV-2027-001234, cert-2027-001, each also beside a plain adjacent
// number), 10-digit order numbers, dates/times, phone numbers,
// comma-thousands/money amounts (123,456,789 / $1,234,567.89, also
// beside an adjacent number), CSV cent amounts as numeric fields,
// our own generated ids, Stripe test-fixture ids, and UUIDs. A
// grouped 9-digit reference (incl. ZIP+4 shape) is
// indistinguishable from a regrouped tax ID and refuses as
// ambiguous; split encodings across separate fields/letters remain
// a named residual. The same matcher refuses on write and scrubs
// legacy rows on read/export/Stripe shape/recon/meter, replacing
// only the ID span (an adjacent plain number/phone survives).
// Start code point of every Unicode \p{Nd} block (each block is a
// run of 10s in digit order 0-9, so the digit is the offset mod
// 10). A future block not listed still folds to "0" — detection
// counts digits, so the count is preserved either way.
const ND_BLOCK_STARTS = [
  0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66,
  0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040,
  0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50,
  0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0,
  0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30, 0x10d40, 0x11066,
  0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650,
  0x116c0, 0x116d0, 0x11730, 0x118e0, 0x11950, 0x11bf0, 0x11c50,
  0x11d50, 0x11da0, 0x11de0, 0x11f50, 0x16130, 0x16a60, 0x16ac0,
  0x16b50, 0x16d70, 0x1ccf0, 0x1d7ce, 0x1e140, 0x1e2f0, 0x1e4f0,
  0x1e5f1, 0x1e950, 0x1fbf0,
];
function foldDecimalDigit(ch) {
  const cp = ch.codePointAt(0);
  let start = null;
  for (const s of ND_BLOCK_STARTS) {
    if (s > cp) break;
    start = s;
  }
  return start === null ? "0" : String((cp - start) % 10);
}
function normalizeTaxIdText(value) {
  let text = "";
  const origStart = [], origEnd = [];
  let index = 0;
  for (const ch of value) {
    let mapped = ch.normalize("NFKC")
      .replace(/\p{Nd}/gu, foldDecimalDigit)
      .replace(/[\u2010-\u2015\u2212\ufe58\ufe63]/g, "-")
      .replace(/[\u200b-\u200d\ufeff\u00ad]/g, "")
      .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ");
    for (let i = 0; i < mapped.length; i++) {
      origStart.push(index);
      origEnd.push(index + ch.length);
    }
    text += mapped;
    index += ch.length;
  }
  return { text, origStart, origEnd };
}

function findTaxIdMatches(value) {
  const { text, origStart, origEnd } = normalizeTaxIdText(value);
  const exemptSpans = [];
  for (const re of [
    /\b(?:org|quo|inv|pay|agr|req|cie|exm|ext)_[0-9a-f]{8,}\b/gi,
    /\b(?:pi|ch|cs|cus|sub|in|price|prod)_test_[A-Za-z0-9]+\b/g,
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  ]) {
    for (const m of text.matchAll(re)) exemptSpans.push([m.index, m.index + m[0].length]);
  }
  // ZIP+4 (5-4) in explicit postal context is an address, not a tax
  // ID: a ZIP/postal label beside it, or ", ST " before it. A bare
  // 5-4 stays ambiguous and refuses; a canonical ID beside a ZIP
  // still flags (only the ZIP span is exempt).
  for (const m of text.matchAll(/\b\d{5}-\d{4}\b/g)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 20);
    if (/\b(?:zip|postal)(?:\s*code)?\b[^0-9]{0,12}$/i.test(before)
        || /,\s*[A-Za-z]{2}\s+$/.test(before)
        || /^\s*\(?\s*(?:zip|postal)\b/i.test(after)) {
      exemptSpans.push([m.index, m.index + m[0].length]);
    }
  }
  // Letter-split digit groups (123a45b6789, 1a2b3...9): single letters
  // between digit groups summing to exactly 9 are a split tax ID.
  // Longer alphanumeric refs (INV2027001234: 4+6=10) do not sum to 9.
  const letterSplitSpans = [];
  for (const m of text.matchAll(/\d+(?:[A-Za-z]\d+)+/g)) {
    const groups = m[0].split(/[A-Za-z]/);
    if (groups.reduce((a, g) => a + g.length, 0) !== 9) continue;
    if (exemptSpans.some(([a, b]) => m.index < b && m.index + m[0].length > a)) continue;
    letterSplitSpans.push([origStart[m.index], origEnd[m.index + m[0].length - 1]]);
  }
  // Separator strength (Audit 5 T2): a regrouped exactly-9 subgroup
  // inside a longer digit context flags only when bounded by
  // separators at least as strong as the ones inside it, so a ref
  // or phone tail plus an adjacent plain number ("cert_ref_2027_001
  // 42", "555-123-4567 42") is not mistaken for an ID, while
  // "123 45 6789 0" and "42 1234 56789" are. Canonical tax-ID
  // shapes (bare 9, 3-2-4, 2-7) flag at any group boundary
  // ("42-123-45-6789", "123-45-6789, 42", two IDs, ID + phone).
  const sepStrength = (sep) => {
    if (sep === null) return 4;
    if (/[()[\]{}<>"'`]/.test(sep)) return 3;
    if (/\s/.test(sep) && /[^\s]/.test(sep)) return 3;
    if (/^\s+$/.test(sep)) return 2;
    return 1;
  };
  const charStrength = (ch) => {
    if (ch === undefined || /\p{L}/u.test(ch)) return 4;
    if (/[()[\]{}<>"'`]/.test(ch)) return 3;
    if (/\s/.test(ch)) return 2;
    return 1;
  };
  const spans = [];
  // Contiguous digit groups joined by ANY non-alphanumeric
  // separator run (Audit 4 S2: colon/tab/newline/semicolon/pipe/
  // plus/backslash/tilde/equals/hash/asterisk/brackets, incl.
  // "(123) 45-6789" and "[123] 45 6789"). A letter breaks the
  // sequence, so letter-split encodings stay the named residual
  // and legit text with numbers in separate words passes.
  for (const m of text.matchAll(/\d+(?:[^\p{L}\p{N}]+\d+)*/gu)) {
    const groups = [...m[0].matchAll(/\d+/g)].map((g) => ({
      text: g[0], start: m.index + g.index,
      end: m.index + g.index + g[0].length,
    }));
    const seps = groups.slice(1).map((g, i) =>
      text.slice(groups[i].end, g.start));
    // Legit structured spans (group-index ranges) a regrouped
    // subgroup may not merely overlap: phone 3-3-4 / +1 3-3-4,
    // calendar date, clock time, dotted version. A canonical ID
    // beside one is disjoint from it and still flags; the
    // cross-boundary regrouped candidate overlapping it does not.
    const legitRanges = [];
    const lens = groups.map((g) => g.text.length);
    const vals = groups.map((g) => Number(g.text));
    for (let i = 0; i < groups.length; i++) {
      const L = (k) => lens[i + k], V = (k) => vals[i + k];
      if (L(0) === 3 && L(1) === 3 && L(2) === 4) legitRanges.push([i, i + 2]);
      if (L(0) === 1 && V(0) === 1 && L(1) === 3 && L(2) === 3 && L(3) === 4) {
        legitRanges.push([i, i + 3]);
      }
      if (L(0) === 4 && V(0) >= 1900 && V(0) <= 2099
          && L(1) >= 1 && L(1) <= 2 && V(1) >= 1 && V(1) <= 12
          && L(2) >= 1 && L(2) <= 2 && V(2) >= 1 && V(2) <= 31) {
        legitRanges.push([i, i + 2]);
      }
      if (L(0) >= 1 && L(0) <= 2 && L(1) >= 1 && L(1) <= 2
          && L(2) === 4 && V(2) >= 1900 && V(2) <= 2099
          && V(0) >= 1 && V(0) <= 31 && V(1) >= 1 && V(1) <= 31
          && (V(0) <= 12 || V(1) <= 12)) legitRanges.push([i, i + 2]);
      if (seps[i] === ":" && L(0) >= 1 && L(0) <= 2 && V(0) <= 23
          && L(1) === 2 && V(1) <= 59) {
        legitRanges.push(seps[i + 1] === ":" && L(2) === 2 && V(2) <= 59
          ? [i, i + 2] : [i, i + 1]);
      }
      if (seps[i] === "." && seps[i + 1] === "."
          && L(0) <= 3 && L(1) <= 3 && L(2) <= 3
          && V(0) <= 255 && V(1) <= 255 && V(2) <= 255) {
        let j = i + 2;
        while (seps[j] === "." && lens[j + 1] <= 3 && vals[j + 1] <= 255) j++;
        legitRanges.push([i, j]);
      }
      // Comma-thousands amount ("1,234,567", "123,456"): a
      // candidate merely overlapping it beside an adjacent number
      // is the amount, not an ID; a disjoint ID still flags.
      if (seps[i] === "," && L(0) <= 3 && L(1) === 3) {
        let j = i + 1;
        while (seps[j] === "," && lens[j + 1] === 3) j++;
        legitRanges.push([i, j]);
      }
      // $-money amount ("$1,234.56"): same overlap rule, so the
      // accidental canonical cross-shape in "$1,234.56 2027-01-10"
      // (234.56 2027) is money + date, not an ID.
      if (seps[i] === "." && L(1) === 2) {
        for (let a = i; a >= 0; a--) {
          if (!/\$\s*$/.test(text.slice(0, groups[a].start))) continue;
          const intLens = lens.slice(a, i + 1);
          const intSeps = seps.slice(a, i);
          if (intLens.length === 1
              || (intSeps.every((x) => x === ",") && intLens[0] <= 3
                && intLens.slice(1).every((l) => l === 3))) {
            legitRanges.push([a, i + 1]);
          }
        }
      }
    }
    const candidates = [];
    for (let i = 0; i < groups.length; i++) {
      let sum = 0;
      for (let j = i; j < groups.length; j++) {
        sum += lens[j];
        if (sum > 9) break;
        if (sum !== 9) continue;
        const candLens = lens.slice(i, j + 1);
        const candSeps = seps.slice(i, j);
        // Comma-thousands (123,456,789) and $-money
        // ($1,234,567.89) are amounts, not regrouped tax IDs,
        // alone or beside an adjacent number (123,45,6789 and
        // $123-45-6789 still refuse).
        const isThousands = candLens.length > 1
          && candSeps.every((s) => s === ",")
          && candLens[0] <= 3
          && candLens.slice(1).every((l) => l === 3);
        const isMoney = /\$\s*$/.test(text.slice(0, groups[i].start))
          && candSeps[candSeps.length - 1] === "."
          && candLens[candLens.length - 1] === 2;
        if (isThousands || isMoney) continue;
        const start = groups[i].start, end = groups[j].end;
        if (exemptSpans.some(([a, b]) => start < b && end > a)) continue;
        const canonical = candLens.join("-") === "9"
          || candLens.join("-") === "3-2-4"
          || candLens.join("-") === "2-7";
        // A candidate merely overlapping a legit structured span
        // (phone/date/time/version/money/thousands) is that span
        // plus an adjacent number, even when the cross-boundary
        // grouping accidentally reads canonical ("$1,234.56
        // 2027-01-10"); a real ID beside the span is disjoint from
        // it, or shares only its tail group ("42,123-45-6789"),
        // and still flags.
        if (legitRanges.some(([a, b]) => i <= b && j >= a
            && (!canonical
              || Math.min(j, b) - Math.max(i, a) + 1 >= 2))) continue;
        if (!canonical) {
          // Crossing a stronger separator (comma-space, brackets)
          // is a list of separate amounts/tokens, not one grouped
          // ID ("100, 2000, 30000"); canonical grouping with that
          // separator ("123, 45, 6789") still flags above.
          if (candSeps.some((s) => sepStrength(s) >= 3)) continue;
          const maxInternal = candSeps.reduce(
            (mx, s) => Math.max(mx, sepStrength(s)), 0);
          const left = i > 0 ? sepStrength(seps[i - 1])
            : charStrength(text[start - 1]);
          const right = j < groups.length - 1 ? sepStrength(seps[j])
            : charStrength(text[end]);
          if (Math.min(left, right) < maxInternal) continue;
        }
        candidates.push({ i, j, start, end, canonical });
      }
    }
    // Canonical shapes first, then earliest: ID + phone selects the
    // ID, not the cross-boundary regrouped candidate; two IDs
    // select both, in order, non-overlapping.
    candidates.sort((a, b) => Number(b.canonical) - Number(a.canonical)
      || a.start - b.start || a.end - b.end);
    const taken = [];
    for (const cand of candidates) {
      if (taken.some(([a, b]) => cand.i <= b && cand.j >= a)) continue;
      taken.push([cand.i, cand.j]);
      let { start, end } = cand;
      // Label/letter-glued: expand over glued letters on either
      // side (cert123456789, 123456789x) so scrub removes the
      // whole token; an adjacent plain number/phone is untouched.
      while (start > 0 && /\p{L}/u.test(text[start - 1])) start--;
      while (end < text.length && /\p{L}/u.test(text[end])) end++;
      if (exemptSpans.some(([a, b]) => start < b && end > a)) continue;
      spans.push([origStart[start], origEnd[end - 1]]);
    }
  }
  spans.push(...letterSplitSpans);
  spans.sort((a, b) => a[0] - b[0]);
  return spans.filter((span, i) => i === 0 || span[0] >= spans[i - 1][1]);
}

// Split across adjacent fields: consecutive pure-digit string values
// whose lengths sum to exactly 9 ({"a":"123","b":"45","c":"6789"}).
// ZIP-keyed fields are an address; numeric (non-string) values are
// amounts/counts, never digit groups.
function splitFieldIndexes(entries) {
  const flagged = new Set();
  const digitLen = ([k, v]) => (typeof v === "string" && /^\d{1,9}$/.test(v.trim())
    && !/zip|postal|plus4/i.test(String(k)) ? v.trim().length : 0);
  for (let i = 0; i < entries.length; i++) {
    let sum = 0;
    for (let j = i; j < entries.length; j++) {
      const len = digitLen(entries[j]);
      if (!len) break;
      sum += len;
      if (sum > 9) break;
      if (sum === 9 && j > i) for (let k = i; k <= j; k++) flagged.add(k);
    }
  }
  return flagged;
}
export function containsTaxIdValue(value) {
  if (typeof value === "string") return findTaxIdMatches(value).length > 0;
  if (Array.isArray(value)) {
    return splitFieldIndexes(value.map((v, i) => [String(i), v])).size > 0
      || value.some(containsTaxIdValue);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    return splitFieldIndexes(entries).size > 0
      || entries.some(([k, v]) => containsTaxIdValue(k) || containsTaxIdValue(v));
  }
  return false;
}
export function scrubTaxIdValue(value) {
  if (typeof value !== "string") return value;
  const spans = findTaxIdMatches(value);
  if (spans.length === 0) return value;
  let out = "", cursor = 0;
  for (const [start, end] of spans) {
    out += value.slice(cursor, start) + "[redacted_tax_id]";
    cursor = end;
  }
  return out + value.slice(cursor);
}
/** Deep-scrub legacy strings anywhere in a shaped record/export. */
export function scrubTaxIdDeep(value) {
  if (typeof value === "string") return scrubTaxIdValue(value);
  if (Array.isArray(value)) {
    const flagged = splitFieldIndexes(value.map((v, i) => [String(i), v]));
    return value.map((v, i) => (flagged.has(i) ? "[redacted_tax_id]" : scrubTaxIdDeep(v)));
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    const flagged = splitFieldIndexes(entries);
    return Object.fromEntries(entries.map(([k, v], i) =>
      [scrubTaxIdValue(k), flagged.has(i) ? "[redacted_tax_id]" : scrubTaxIdDeep(v)]));
  }
  return value;
}

// Strict YYYY-MM-DD real calendar date (2026-02-30 is invalid, never
// rolled over); returns the string or null.
export function validDateString(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return null;
  return value;
}

// Maintenance periods are YYYY-MM labels; arithmetic is on the label,
// one sequential period per rollover, inside the recorded term.
export function validPeriod(value) {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;
}
function periodIndex(period) {
  const [y, m] = period.split("-").map(Number);
  return y * 12 + (m - 1);
}
function periodAt(index) {
  const y = Math.floor(index / 12), m = (index % 12) + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}
const currentPeriodLabel = () => new Date().toISOString().slice(0, 7);

export const BOX_CATALOG = ECONOMIC_POLICY.commercial.box;

export const BILLING_MODES = Object.freeze({
  // Concord invoices the customer on Concord's own Stripe (Box /
  // enterprise contract cash). Concord is merchant of record.
  concord_direct: Object.freeze({
    merchantOfRecord: "concord", chargeType: "direct",
    fundsControl: "concord", customerRelationshipOwner: "concord",
    stripeRelationshipOwner: "concord",
  }),
  // Business OS mode 2 (§I): business's own Stripe, direct charges,
  // business retains relationship + funds; Concord never owns either.
  independent_stripe: Object.freeze({
    merchantOfRecord: "business", chargeType: "direct",
    fundsControl: "business", customerRelationshipOwner: "business",
    stripeRelationshipOwner: "business",
  }),
  // Business OS mode 1: discovered through the marketplace, Connect
  // destination charges, 6% marketplace fee is the only Concord take.
  marketplace_connect: Object.freeze({
    merchantOfRecord: "concord_platform", chargeType: "destination",
    fundsControl: "business_via_connect", customerRelationshipOwner: "business",
    stripeRelationshipOwner: "concord_platform",
  }),
});

const ORG_KINDS = ["business", "org", "workspace", "department", "enterprise", "school"];
const WRITE_ROLES = ["owner", "admin", "billing"];

export function ensureCommercialTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS commercial_orgs (
      id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, name TEXT NOT NULL,
      kind TEXT NOT NULL, billing_mode TEXT NOT NULL,
      merchant_of_record TEXT NOT NULL, charge_type TEXT NOT NULL,
      funds_control TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS commercial_org_members (
      org_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (org_id, user_id));
    CREATE TABLE IF NOT EXISTS commercial_quotes (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('draft','sent','accepted','declined','expired')),
      lines_json TEXT NOT NULL DEFAULT '[]', total_cents INTEGER NOT NULL,
      tax_cents INTEGER NOT NULL DEFAULT 0, tax_basis TEXT,
      milestones_json TEXT NOT NULL DEFAULT '[]',
      terms_json TEXT NOT NULL DEFAULT '{}',
      billing_mode TEXT NOT NULL, merchant_of_record TEXT NOT NULL,
      charge_type TEXT NOT NULL, created_by TEXT NOT NULL,
      accepted_at TEXT, install_date TEXT, warranty_until TEXT,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS commercial_invoices (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, quote_id TEXT,
      milestone INTEGER, kind TEXT NOT NULL,
      base_status TEXT NOT NULL DEFAULT 'open'
        CHECK(base_status IN ('draft','open','void')),
      lines_json TEXT NOT NULL DEFAULT '[]',
      subtotal_cents INTEGER NOT NULL, tax_cents INTEGER NOT NULL DEFAULT 0,
      tax_basis TEXT,
      total_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
      billing_mode TEXT NOT NULL, merchant_of_record TEXT NOT NULL,
      charge_type TEXT NOT NULL, funds_control TEXT NOT NULL,
      stripe_shape_json TEXT, due_at TEXT, created_by TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_commercial_invoice_milestone
      ON commercial_invoices(quote_id, milestone) WHERE quote_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS commercial_payments (
      id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, org_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('payment','reversal')),
      amount_cents INTEGER NOT NULL, method TEXT NOT NULL,
      external_ref TEXT, reversal_of TEXT, reason TEXT,
      test_mode INTEGER NOT NULL DEFAULT 0, recorded_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_commercial_payment_ref
      ON commercial_payments(external_ref) WHERE external_ref IS NOT NULL;
    CREATE TABLE IF NOT EXISTS commercial_invoice_events (
      id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, action TEXT NOT NULL,
      actor TEXT, details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TRIGGER IF NOT EXISTS trg_commercial_events_immutable_update
      BEFORE UPDATE ON commercial_invoice_events
      BEGIN SELECT RAISE(ABORT, 'commercial_invoice_events is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_commercial_events_immutable_delete
      BEFORE DELETE ON commercial_invoice_events
      BEGIN SELECT RAISE(ABORT, 'commercial_invoice_events is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_commercial_payments_immutable_update
      BEFORE UPDATE ON commercial_payments
      BEGIN SELECT RAISE(ABORT, 'commercial_payments is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_commercial_payments_immutable_delete
      BEFORE DELETE ON commercial_payments
      BEGIN SELECT RAISE(ABORT, 'commercial_payments is immutable'); END;
    CREATE TABLE IF NOT EXISTS commercial_service_agreements (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, quote_id TEXT,
      kind TEXT NOT NULL DEFAULT 'maintenance',
      monthly_cents INTEGER NOT NULL,
      included_minutes_per_month INTEGER NOT NULL,
      bank_cap_minutes INTEGER NOT NULL,
      max_active_requests INTEGER NOT NULL,
      available_minutes INTEGER NOT NULL,
      term_months INTEGER, start_period TEXT, current_period TEXT,
      end_period TEXT, paid_months INTEGER, source_invoice_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      is_concord_subscription INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS commercial_maintenance_cursor (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      cursor_period TEXT, cursor_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS commercial_service_requests (
      id TEXT PRIMARY KEY, agreement_id TEXT NOT NULL, org_id TEXT NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active'
        CHECK(status IN ('active','completed','cancelled')),
      minutes_used INTEGER, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT);
  `);
  // Audit-1 columns on pre-existing tables (migration 576 mirrors).
  const addColumn = (table, column, type) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  };
  addColumn("commercial_invoices", "tax_basis", "TEXT");
  addColumn("commercial_service_agreements", "term_months", "INTEGER");
  addColumn("commercial_service_agreements", "start_period", "TEXT");
  addColumn("commercial_service_agreements", "current_period", "TEXT");
  addColumn("commercial_service_agreements", "end_period", "TEXT");
  addColumn("commercial_service_agreements", "paid_months", "INTEGER");
  addColumn("commercial_service_agreements", "source_invoice_id", "TEXT");
}

function shapeOrg(row) {
  if (!row) return null;
  const mode = BILLING_MODES[row.billing_mode] || {};
  return {
    id: row.id, ownerUserId: row.owner_user_id, name: scrubTaxIdValue(row.name), kind: row.kind,
    billingMode: row.billing_mode, merchantOfRecord: row.merchant_of_record,
    chargeType: row.charge_type, fundsControl: row.funds_control,
    customerRelationshipOwner: mode.customerRelationshipOwner,
    stripeRelationshipOwner: mode.stripeRelationshipOwner,
    status: row.status, policyVersion: row.policy_version, createdAt: row.created_at,
  };
}

export function createOrgAccount(db, { ownerUserId, name, kind, billingMode } = {}) {
  ensureCommercialTables(db);
  if (!ownerUserId || !name) return fail("missing_required_fields");
  if (containsTaxIdValue(name)) return fail("tax_id_not_accepted_here");
  if (kind === "individual") {
    return fail("individual_free_no_billing_account", {
      message: "Individuals use Concord free always; billing accounts are for orgs/businesses.",
    });
  }
  if (!ORG_KINDS.includes(kind)) return fail("invalid_org_kind", { kinds: ORG_KINDS });
  const mode = BILLING_MODES[billingMode];
  if (!mode) return fail("invalid_billing_mode", { modes: Object.keys(BILLING_MODES) });
  const id = uid("org");
  db.transaction(() => {
    db.prepare(`INSERT INTO commercial_orgs
      (id, owner_user_id, name, kind, billing_mode, merchant_of_record,
       charge_type, funds_control, policy_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, ownerUserId, name, kind, billingMode, mode.merchantOfRecord,
        mode.chargeType, mode.fundsControl, POLICY_VERSION, nowISO());
    db.prepare(`INSERT INTO commercial_org_members (org_id, user_id, role, created_at)
      VALUES (?, ?, 'owner', ?)`).run(id, ownerUserId, nowISO());
  })();
  return { ok: true, org: shapeOrg(db.prepare("SELECT * FROM commercial_orgs WHERE id = ?").get(id)) };
}

function orgRow(db, orgId) {
  ensureCommercialTables(db);
  return db.prepare("SELECT * FROM commercial_orgs WHERE id = ?").get(orgId) || null;
}

function memberRole(db, orgId, userId) {
  if (!userId) return null;
  const row = db.prepare(
    "SELECT role FROM commercial_org_members WHERE org_id = ? AND user_id = ?").get(orgId, userId);
  return row?.role || null;
}

/** Membership gate shared by Phase 4 modules. Returns {org, role} or {error}. */
export function requireOrgAccess(db, orgId, actorId, { write = false } = {}) {
  const org = orgRow(db, orgId);
  if (!org) return { error: fail("org_not_found") };
  const role = memberRole(db, orgId, actorId);
  if (!role) return { error: fail("org_access_denied") };
  if (write && !WRITE_ROLES.includes(role)) return { error: fail("org_write_access_denied", { role }) };
  return { org: shapeOrg(org), orgRow: org, role };
}

export function addOrgMember(db, { orgId, actorId, userId, role } = {}) {
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (!["owner", "admin"].includes(access.role)) return fail("org_admin_required");
  if (containsTaxIdValue(userId)) return fail("tax_id_not_accepted_here");
  if (!userId || !["admin", "billing", "viewer"].includes(role)) return fail("invalid_member");
  db.prepare(`INSERT INTO commercial_org_members (org_id, user_id, role, created_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role`)
    .run(orgId, userId, role, nowISO());
  return { ok: true, orgId, userId, role };
}

// Manual-quote line kinds are allow-listed: Box/enterprise/compute
// kinds are built by their own flows, never relabelled by hand.
// Audit 2 Q1 + Audit 3 R1/R4: descriptions are normalized before the
// scan (case, unicode, hyphen/underscore/punctuation -> spaces,
// plurals singularized) so plain plural/hyphen forms cannot evade.
// The classifier is head-noun based, not keyword based: a line is a
// quotable service only when it has genuine service structure — a
// service verb leading the phrase ("install customer-owned
// hardware"), a service head noun with modifiers ("membership
// migration consulting", "laptop training", "desktop support
// visit"), a scoped maintenance agreement/visit, or an appointment.
// Subscription/hardware words as modifiers of a service head pass
// (R4); the same words as the thing sold refuse. Audit 5 T1/T3:
// container heads (bundle/pack/edition/option/package/program),
// pricing heads (cost/bill/dues/total/amount/credits/metered/
// per-month), provisioning/activation nouns and verbs, access
// artifacts (accounts/credentials/entitlements/rights/count) and
// plain component/peripheral hardware refuse at amount > 0 in any
// manual kind when modified by access/seat/user/team/premium/pro/
// platform/school/recurring/usage — or bare with no modifier. A
// genuine service token (training/consulting/audit/migration/
// labor/maintenance/appointment) directly modifying the container/
// pricing head is the thing sold, so a leading team/business/
// platform/user/annual modifier passes ("Team training package",
// "Annual audit fee"). Appending a service
// word to a hardware sale with a bundle marker ("hardware +
// maintenance", "laptop with training", "server maintenance
// included", "hardware, customer-owned" at amount > 0) is not
// service structure and refuses.
//
// Audit 6 U1: the classifier is INVERTED to a positive allowlist.
// An amount > 0 manual line passes ONLY with genuine service
// structure — a service-head noun (consulting/training/audit/
// migration/labor/maintenance/appointment/visit/repair/installation
// labor/design/writing/development/engineering/scoped support
// work/creative and professional service heads) as head or directly
// modifying a container/pricing head, verb-led labor whose object
// is not a sale/access/account/seat/person-count, a scoped
// maintenance agreement, a deliverable plan, or travel/project/
// work pricing with a service/project modifier. Box install/
// personalization/appointment/maintenance and enterprise cluster/
// maintenance lines are built by their own ruled flows, never
// relabelled by hand. Default-deny: an unknown head noun or bare
// noun phrase with no service structure refuses named
// (manual_line_service_structure_required; known subscription/
// hardware shapes keep their relabel codes), so plain synonyms —
// employee/student bundles, pass/voucher/token/key/code/card/slot
// heads, per-employee pricing, consumption/rent/lease/retainer/
// minimum/spend/expense/outlay pricing, register/invite/authorize
// account provisioning, display/TV/whiteboard hardware, and novel
// synonyms in no list at all ("learner pass", "monthly levy") —
// refuse by structure, not by enumeration. Zero-amount
// pass-through lines still pass. Tradeoff (named residual): a
// legit exotic service description may need service-head wording
// ("support work", "design fee") to quote at amount > 0.
//
// Audit 7 V1+V2: the adjunct/conjunction-tail/verb-object guards
// share one plain sale-artifact set (cloud/software/premium/pro/
// usage/compute/login/renewal/bandwidth/egress/overage/true-up/
// seat + prior access/account/container/pricing artifacts), so a
// sale noun appended to a service ("design fee for cloud",
// "design and software", "create premium", "build seats") refuses
// in every manual kind, while the same word as the subject of the
// work passes ("design/build software", "manage/support cloud",
// "hosting/seat consulting package", "ship laptops"). Plain
// in-scope professional services are positive structure too:
// maintenance/support/services with an in-scope modifier and
// management/administration/documentation/assurance/processing/
// preparation/analysis/architecture/response/success (plus
// creation/strategy/automation/improvement/study/entry) heads
// with a subject modifier pass; sale shapes wearing those heads
// ("managed access", "support plan", "management fee for seats",
// "cloud services", "premium support") still refuse.
//
// Audit 8 W1+W2: upgrade/add-on/top-up/quota/allowance/capacity
// join the same shared sale-artifact set (adjunct, conjunction
// incl. "+" tails — period words included — and verb-object), so
// an appended upgrade/quota/etc. refuses in every manual kind
// while the subject readings pass ("upgrade consulting", "quota
// analysis", "capacity planning"). A trailing "services" token
// no longer evades the sale-modifier guard of the head before it:
// "premium/monthly/cloud/usage support services" and "premium
// management/maintenance services" refuse exactly as the bare
// heads do, while "technical/managed/support/advisory services"
// and subject-modifier services pass.
//
// Audit 9 X1–X4 + small: the adjunct/conjunction artifact guard
// applies through every genuine/provisioning head consistently —
// the onboarding scoped fallback, deliverable-plan and travel
// fallbacks, and verb-led for/to/with tails no longer rescue an
// appended artifact ("onboarding package for quota", "training
// plan for quota", "travel and quota", "design logo for quota")
// while subject adjuncts pass ("onboarding for new hires",
// "onboarding for capacity planning"). A container/pricing head
// before trailing "services" carries its sale-modifier guard
// exactly as support/management/maintenance do, through repeated
// services/work tails ("starter/seat/cloud/monthly plan
// services", "credit/token pack services", "premium package
// services", "enterprise tier/access services", "premium
// support services services", "premium services support",
// "premium support work services" refuse; "business/floor/
// marketing plan services", "training/consulting/onboarding
// package services", "technical/managed/support/advisory
// services" pass). Period tails weekly/daily/hourly, period
// nouns, and per-<period> forms join monthly/annual/recurring
// in adjunct/conjunction/"+"/verb-object tails ("design +
// weekly", "design and daily", "design fee for hourly", "design
// + per month" refuse; "design + weekly training", "weekly
// design services", "hourly consulting services", per-period
// pricing of the service itself pass). Plain sale synonyms
// expansion/extension/boost/refill/recharge join the shared
// sale-artifact set (adjunct/conjunction/verb-object), subject
// readings passing ("expansion planning", "extension design",
// "refill audit", "refill station maintenance"). Backup/recovery
// are genuine service heads, so "backup and recovery
// (services)" passes while an appended artifact still refuses.
//
// Audit 10 Y1-Y4 + small: tier/audience modifiers (gold/silver/
// platinum/elite/ultimate/unlimited/family/individual/personal/
// corporate) on a container/access head before trailing
// "services" carry the same sale-modifier guard through repeated
// tails ("gold plan services", "unlimited access services"
// refuse; a genuine or plain subject between modifier and
// container passes — "family planning services", "personal
// training package services", "platinum wedding package
// services", "corporate event package services"). Period
// cadences annually/biweekly/fortnightly/bimonthly/semiannual(ly)
// and per-quarter/annum/fortnight tails join the period-tail
// guard ("design + annually", "design and biweekly", "design
// fee for annually", "design annually", "onboarding for
// annually", "design + per quarter" refuse; "biweekly cleaning
// services", "design + biweekly training", "annual review
// services" and per-quarter/annum pricing of the service itself
// pass). Plain more/capacity synonyms increase/increment/uplift/
// extra(s)/more/allotment/headroom/throughput/concurrency/
// instance(s)/workspace(s) join the shared sale-artifact set
// (adjunct/conjunction/verb-object; subject readings —
// "workspace design services", "throughput analysis",
// "concurrency testing services", "extra cleaning services" —
// pass). Zero-width/format characters are stripped in
// tokenization, so a sale word split by one scans as itself.
// Repair is a genuine container subject ("repair package/
// bundle/plan services" passes; design/support package services
// remain the named residual).
//
// Audit 11 Z1-Z4 + small: default-deny generalized instead of
// synonym lists. A container/access/weak head before trailing
// "services" passes only when its modifier chain carries
// genuine service/subject structure (genuine/provisioning/
// professional-with-subject token, a known subject noun, or a
// service-activity form), so any unknown tier/audience/plain
// modifier refuses through repeated and support/management/
// maintenance tails. An appended adjunct/conjunction/"+"/verb-
// object noun must likewise carry service structure (or be a
// beneficiary adjunct / deliverable object), so cadence tails
// in any cadence morphology and plain more/capacity/unit nouns
// in no list refuse, while subject readings ("tenant
// onboarding", "node maintenance", "nightly cleaning",
// "semimonthly payroll services"), scoped cadence after a
// non-verb service noun ("consulting semimonthly"), and
// per-period pricing of the service itself (per night/
// semester/quarter/annum) pass. Invisible non-Cf characters
// are stripped and Cyrillic/Greek homoglyphs fold to Latin
// only inside a word that also contains a Latin letter, so
// purely non-Latin words are never folded.
//
// Audit 12 AA1+AA2: a known sale-artifact noun itself as head
// before trailing "services" (through repeated tails and
// support/management/maintenance/renewal intermediates)
// refuses whatever modifier precedes it — a modifier swap
// gold->bronze/emerald/student/veteran must not re-admit the
// prohibited product — unless a genuine service head
// intervenes ("workspace design services", "membership
// onboarding/consulting services") or the artifact stands
// alone as that head's subject ("membership/subscription/
// license/seat/quota management services", "managed cloud
// services"). Per-<noun> pricing of the service itself
// passes generically for any plain unit noun ("cleaning fee
// per lesson/trip/room", "tutoring services per lesson"),
// while an appended per-<noun> tail ("design + per lesson",
// "design fee for per lesson") still refuses, as does a
// sale-artifact unit ("cleaning fee per quota").
const MANUAL_LINE_KINDS = ["service", "labor", "consulting", "training", "travel", "materials", "support"];

function singularizeToken(token) {
  // "services" stays plural: "support services"/"managed services"
  // are positive service structure (Audit 7 V2) while bare singular
  // "support service" keeps refusing (Audit 6 U1 tradeoff).
  if (["saas", "access", "business", "plus", "this", "analysis", "ups", "dues", "services"].includes(token)) return token;
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (/(?:sses|ches|shes|xes|zes)$/.test(token)) return token.slice(0, -2);
  if (token.length > 2 && token.endsWith("s") && !/(?:ss|us|is)$/.test(token)) {
    return token.slice(0, -1);
  }
  return token;
}

// Normalize a description/kind to singular lowercase tokens:
// unicode folded, camelCase split, every hyphen/underscore/
// punctuation mark becomes a token boundary ("monthly-access-fee",
// "monthly_access_fee" and "monthly access fees" scan identically).
// Cyrillic/Greek letters that are visual homoglyphs of Latin
// letters (Audit 11 Z4). Folded only inside a word containing
// at least one Latin letter ("quot\u0430", "g\u043eld"), so a
// purely Cyrillic/Greek word in a legit line is untouched.
const HOMOGLYPH_FOLD = new Map(Object.entries({
  "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p",
  "\u0441": "c", "\u0443": "y", "\u0445": "x", "\u0456": "i",
  "\u0458": "j", "\u0455": "s", "\u04bb": "h", "\u043a": "k",
  "\u043c": "m", "\u043d": "h", "\u0442": "t", "\u0432": "b",
  "\u0410": "A", "\u0412": "B", "\u0415": "E", "\u041a": "K",
  "\u041c": "M", "\u041d": "H", "\u041e": "O", "\u0420": "P",
  "\u0421": "C", "\u0422": "T", "\u0425": "X", "\u0406": "I",
  "\u0408": "J", "\u0405": "S",
  "\u03b1": "a", "\u03b5": "e", "\u03b9": "i", "\u03ba": "k",
  "\u03bd": "v", "\u03bf": "o", "\u03c1": "p", "\u03c4": "t",
  "\u03c5": "u", "\u03c7": "x", "\u03c9": "w",
  "\u0391": "A", "\u0392": "B", "\u0395": "E", "\u0397": "H",
  "\u0399": "I", "\u039a": "K", "\u039c": "M", "\u039d": "N",
  "\u039f": "O", "\u03a1": "P", "\u03a4": "T", "\u03a7": "X",
  "\u0396": "Z", "\u03a5": "Y",
}));
function foldMixedHomoglyphs(text) {
  return text.replace(/\p{L}+/gu, (word) => {
    if (!/[A-Za-z]/.test(word)) return word;
    return [...word].map((ch) => HOMOGLYPH_FOLD.get(ch) || ch).join("");
  });
}
function descriptionTokens(value) {
  // Audit 10 Y4 + Audit 11 Z4: strip zero-width/format characters
  // (Unicode Cf) and invisible non-Cf characters (Khmer inherent
  // U+17B4/U+17B5, Hangul fillers U+115F/U+1160/U+3164/U+FFA0,
  // braille blank U+2800, variation selectors U+FE00-FE0F and
  // supplement U+E0100-E01EF) BEFORE the homoglyph fold, so a sale
  // word split by one scans as the word a human reads; legit lines
  // unchanged. Code-point filters, not character classes of
  // combining marks (misleading to read).
  const invisible = new Set([0x17b4, 0x17b5, 0x115f, 0x1160, 0x3164, 0xffa0, 0x2800]);
  const stripped = [...String(value || "").replace(/\p{Cf}/gu, "")]
    .filter((ch) => {
      const cp = ch.codePointAt(0);
      if (invisible.has(cp)) return false;
      if (cp >= 0xfe00 && cp <= 0xfe0f) return false;
      return !(cp >= 0xe0100 && cp <= 0xe01ef);
    })
    .join("");
  const folded = foldMixedHomoglyphs(stripped).normalize("NFKD");
  const text = [...folded]
    .filter((ch) => { const cp = ch.codePointAt(0); return cp < 0x300 || cp > 0x36f; })
    .join("")
    .replace(/\b([A-Z]{2,})s\b/g, "$1")
    .replace(/([a-z0-9])([A-Z][a-z])/g, "$1 $2")
    .replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ");
  const raw = text.split(/[^a-z0-9]+/).filter(Boolean).map(singularizeToken);
  const tokens = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "set" && raw[i + 1] === "up") { tokens.push("setup"); i++; }
    else if (raw[i] === "saa" && raw[i + 1] === "s") { tokens.push("saas"); i++; }
    else if (raw[i] === "i" && raw[i + 1] === "pad") { tokens.push("ipad"); i++; }
    else if (raw[i] === "think" && raw[i + 1] === "pad") { tokens.push("thinkpad"); i++; }
    else if (raw[i] === "help" && raw[i + 1] === "desk") { tokens.push("helpdesk"); i++; }
    // Add-on/top-up are single sale artifacts (Audit 8 W1), however
    // hyphenated/spaced/pluralized ("add-on", "add ons", "top-ups").
    else if (raw[i] === "add" && raw[i + 1] === "on") { tokens.push("addon"); i++; }
    else if (raw[i] === "top" && (raw[i + 1] === "up" || raw[i + 1] === "ups")) { tokens.push("topup"); i++; }
    else if (raw[i] === "licence") tokens.push("license");
    else tokens.push(raw[i]);
  }
  // "(not a Concord platform subscription)" is the honest maintenance
  // label, not a subscription line; strip negated mentions first.
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === "not") {
      let j = i + 1;
      if (tokens[j] === "a") j++;
      if (tokens[j] === "concord") j++;
      if (tokens[j] === "platform") j++;
      if (tokens[j] === "subscription") { i = j; continue; }
    }
    out.push(tokens[i]);
  }
  return out;
}

const HARDWARE_TOKENS = new Set([
  "hardware", "server", "workstation", "laptop", "computer", "equipment",
  "gpu", "node", "mac", "imac", "macbook", "ipad", "iphone", "phone",
  "smartphone", "desktop", "pc", "raspberry", "tablet", "printer",
  "monitor", "workstation", "thinkpad", "chromebook", "notebook",
  "router", "modem", "nas", "cpu", "motherboard", "keyboard", "device",
  // Plain component nouns (Audit 4 S1): SSD/RAM/cables/adapters and
  // the named parts inside the phrases below are customer-owned
  // hardware, excluded from Concord's total at amount > 0.
  "ssd", "hdd", "nvme", "ram", "cable", "adapter", "surface", "drive",
  "memory", "switch", "mouse", "battery", "charger", "dock", "webcam",
  "headset", "speaker", "processor", "antenna", "enclosure",
  "peripheral", "disk",
  // Plain component/peripheral nouns (Audit 5 T1): fan/heatsink/
  // chassis/cords/firewall/scanner/projector/camera/microphone/UPS
  // are customer-owned hardware, excluded at amount > 0; labor or
  // training naming them still passes as service structure.
  "fan", "heatsink", "chassis", "cord", "firewall", "scanner",
  "projector", "camera", "microphone", "ups", "headphone", "tripod",
  // Plain display/peripheral nouns (Audit 6 U1): named here only
  // so the refusal carries the hardware code; an unlisted hardware
  // noun ("gadget", "furniture") refuses by default-deny structure
  // regardless. Labor/training naming them still passes.
  "display", "television", "tv", "soundbar", "earbud", "whiteboard",
  "trackpad", "touchscreen", "console", "controller", "smartwatch",
  "stylus", "cartridge", "screen",
]);
// Component phrases whose parts are ordinary words alone ("power
// supply", "memory module", "Surface Pro", "access point", "sound
// card", "USB hub", "surge protector", "docking station"): the
// phrase is hardware.
const HARDWARE_PHRASES = [
  ["graphic", "card"], ["video", "card"], ["network", "card"],
  ["sound", "card"], ["capture", "card"], ["expansion", "card"],
  ["wifi", "card"], ["wireless", "card"], ["ethernet", "card"],
  ["hard", "drive"], ["memory", "module"], ["power", "supply"],
  ["network", "switch"], ["surface", "pro"], ["sd", "card"],
  ["access", "point"], ["usb", "hub"], ["ethernet", "hub"],
  ["usb", "stick"], ["storage", "array"], ["surge", "protector"],
  ["docking", "station"], ["power", "strip"],
  ["smart", "board"], ["power", "bank"], ["patch", "panel"],
  ["wall", "mount"],
];
function hardwarePhraseIndexes(tokens) {
  const indexes = new Set();
  for (const [a, b] of HARDWARE_PHRASES) {
    tokens.forEach((t, i) => {
      if (t === a && tokens[i + 1] === b) { indexes.add(i); indexes.add(i + 1); }
    });
  }
  return indexes;
}
function hasHardware(tokens) {
  return tokens.some((t) => HARDWARE_TOKENS.has(t))
    || hardwarePhraseIndexes(tokens).size > 0;
}
// Access as a sale noun, except the access-control compound
// ("access-control consulting/installation labor" is genuine work).
function hasSaleAccess(tokens) {
  return tokens.some((t, i) => t === "access" && tokens[i + 1] !== "control");
}
// Service head nouns: the thing sold is the service; preceding
// tokens are modifiers (hardware/subscription/access included).
const SERVICE_HEAD_TOKENS = new Set([
  "consulting", "consultation", "training", "audit", "migration",
  "installation", "configuration", "repair", "labor", "labour",
  "visit", "appointment", "onboarding", "implementation",
  "deployment", "integration", "assessment", "workshop", "coaching",
  "troubleshooting",
  // Creative/professional service heads (Audit 6 U1 allowlist):
  // the thing sold is the work, whatever subject it names
  // ("logo design", "technical writing", "product photography",
  // "software development", "legal consulting" via consulting).
  "design", "development", "engineering", "writing", "editing",
  "proofreading", "photography", "videography", "illustration",
  "animation", "production", "recording", "translation", "tutoring",
  "teaching", "instruction", "mentoring", "catering", "delivery",
  "printing", "shipping", "calibration", "coding", "programming",
  "research", "planning", "copywriting", "legal", "accounting",
  "marketing", "branding", "redesign", "bookkeeping",
  "recruiting", "cleaning", "seminar", "webinar", "lecture",
  "speaking", "facilitation", "moderation", "helpdesk", "testing",
  // Backup/recovery are genuine service work (Audit 9 small):
  // "backup and recovery (services)", "disaster recovery".
  "backup", "recovery",
  // Inspection/counseling/therapy are genuine service heads
  // (Audit 11 Z1 subject readings: "biennial inspection
  // services", "group therapy package services", "couple
  // counseling package services").
  "inspection", "counseling", "therapy",
]);
// Heads that tolerate any modifier, including subscription/fee words
// ("access fee audit consulting", "subscription model training").
const ADVISORY_HEAD_TOKENS = new Set([
  "consulting", "consultation", "training", "audit", "migration",
  "assessment", "workshop", "coaching",
  "design", "writing", "editing", "proofreading", "photography",
  "videography", "illustration", "animation", "translation",
  "tutoring", "teaching", "instruction", "mentoring", "copywriting",
  "legal", "accounting", "research", "marketing", "branding",
  "redesign", "bookkeeping", "recruiting", "seminar", "webinar",
  "lecture", "speaking", "facilitation", "moderation", "testing", "inspection", "counseling", "therapy",
]);
const SERVICE_VERB_TOKENS = new Set([
  "install", "configure", "repair", "migrate", "train", "audit",
  "consult", "implement", "deploy", "integrate", "troubleshoot",
  "onboard", "setup", "assess", "maintain",
  // Verb-led creative/professional labor (Audit 6 U1): "design the
  // logo", "build the website", "write the documentation",
  // "support the team". Provisioning verbs (register/invite/
  // authorize/provide/give/supply/sign up) are deliberately absent:
  // their object is an account/seat/person, not work performed.
  "design", "build", "write", "develop", "edit", "produce",
  "record", "film", "photograph", "translate", "tutor", "teach",
  "coach", "cater", "deliver", "print", "ship", "calibrate",
  "support", "review", "analyze", "analyse", "manage",
  "create", "draw", "illustrate", "compose", "code",
  // Professional-service verbs (Audit 7 V2): "administer systems",
  // "document the process", "process payroll", "prepare tax
  // returns", "respond to incidents", "coordinate vendors".
  "administer", "document", "process", "prepare", "respond",
  "coordinate", "facilitate",
]);
// "bundle" is a container head noun ("access bundle" refuses,
// "training bundle" is a service bundle), not a bundle marker;
// inclusion language is with/plus/included/bundled.
const BUNDLE_MARKERS = new Set(["with", "plus", "included", "including", "includes", "bundled"]);
const SALE_TOKENS = new Set([
  "subscription", "membership", "access", "plan", "fee", "charge",
  "license", "licensing", "hosting", "saas", "platform", "concord",
  "seat", "billing", "renewal", "agreement", "cloud", "login",
  "member", "user", "support", "service", "pricing", "rate", "price",
  "payment", "premium", "pro", "software",
  // Container/pricing/provisioning heads (Audit 5 T1) beside an
  // inclusion marker are a sale bundled with a service word.
  "bundle", "pack", "edition", "option", "package", "program",
  "account", "credential", "entitlement", "provisioning",
  "activation", "metered", "credit", "cost", "bill", "dues",
  "total", "amount",
  // Access/pricing artifacts beside an inclusion marker are a sale
  // appended to a service word ("consulting package with learner
  // pass"); bare, they refuse by default-deny structure anyway.
  "pass", "voucher", "token", "key", "code", "card", "slot",
  "levy", "rent", "lease", "rental", "retainer", "minimum",
  "spend", "expense", "outlay", "consumption", "tariff",
  // Plain sale artifacts beside an inclusion marker (Audit 7 V1):
  // "training with usage", "design plus premium" bundle a sale.
  "usage", "compute", "bandwidth", "egress", "overage", "storage",
  "trueup",
  // Plain sale artifacts beside an inclusion marker (Audit 8 W1):
  // "design + upgrade", "consulting package with quota" bundle a
  // sale; the subject readings ("upgrade consulting", "capacity
  // planning") carry no inclusion marker and pass below.
  "upgrade", "addon", "topup", "quota", "allowance", "capacity",
  // Plain sale synonyms beside an inclusion marker (Audit 9 X4):
  // "design + refill", "consulting package with expansion"
  // bundle a sale; subject readings carry no marker and pass.
  "expansion", "extension", "boost", "refill", "recharge",
]);
// Genuine service tokens: when one directly modifies a container/
// pricing head, the service is the thing sold and a leading
// team/business/platform/user/annual token is only a modifier
// (Audit 5 T3: "Team training package", "Annual audit fee").
// Provisioning heads (installation/configuration/deployment/
// onboarding/setup) are deliberately absent: "seat onboarding
// package" provisions a sale, it does not become a service bundle.
const GENUINE_SERVICE_TOKENS = new Set([
  "training", "consulting", "consultation", "audit", "migration",
  "labor", "labour", "maintenance", "appointment", "workshop",
  "coaching", "assessment", "troubleshooting", "repair", "visit",
  // Creative/professional + work/travel pricing modifiers
  // (Audit 6 U1): "design fee", "development package", "legal fee",
  // "accounting fee", "catering package", "printing cost",
  // "travel cost", "project total", "hourly rate".
  "design", "development", "engineering", "writing", "editing",
  "proofreading", "photography", "videography", "illustration",
  "animation", "production", "recording", "translation", "tutoring",
  "teaching", "instruction", "mentoring", "catering", "delivery",
  "printing", "shipping", "calibration", "coding", "programming",
  "research", "planning", "copywriting", "legal", "accounting",
  "marketing", "branding", "redesign", "bookkeeping",
  "recruiting", "cleaning", "seminar", "webinar", "lecture",
  "speaking", "facilitation", "moderation", "helpdesk", "testing",
  "backup", "recovery", "inspection", "counseling", "therapy",
  "travel", "project", "work", "job", "materials", "material",
  "hourly", "daily", "weekly", "day",
]);
// Weak genuine modifiers: work/travel/project pricing passes only
// when no sale/access/seat/platform modifier precedes it ("travel
// cost", "employee travel package", "team project total" pass;
// "access work bundle", "platform project fee" are a sale wearing
// a work word and refuse by structure).
const WEAK_GENUINE_TOKENS = new Set([
  "travel", "project", "work", "job", "materials", "material", "material",
  "hourly", "daily", "weekly",
]);
const WEAK_GENUINE_GUARD = new Set([
  "seat", "subscription", "membership", "license", "licensing",
  "hosting", "saas", "platform", "concord", "cloud", "software",
  "premium", "pro", "tier", "login", "credential", "entitlement",
  "account", "pass", "voucher", "token", "key", "code", "card",
  "slot", "levy", "bundle", "pack", "edition", "package", "program",
]);
// Provisioning heads modifying a container/pricing head are scoped
// labor pricing ("installation fee", "onboarding package",
// "deployment fee") only with no sale modifier before them ("seat
// onboarding package", "platform installation fee" provision a
// sale). Onboarding/setup tolerate platform/user/team scoping;
// installation-class heads do not tolerate platform/cloud/software.
const PROVISIONING_PRICING_TOKENS = new Set([
  "installation", "configuration", "deployment", "integration",
  "implementation", "onboarding", "setup",
]);
const PROVISIONING_PRICING_GUARD = new Set([
  "seat", "subscription", "membership", "license", "licensing",
  "hosting", "saas", "premium", "pro", "tier", "login",
  "credential", "entitlement", "account",
]);
const INSTALLATION_CLASS_TOKENS = new Set([
  "installation", "configuration", "deployment", "integration",
  "implementation",
]);
const CONTAINER_HEAD_TOKENS = new Set([
  "bundle", "pack", "edition", "option", "package", "program",
  "agreement", "contract", "tier", "level", "offering", "product",
  "account", "kit",
]);
const PRICING_HEAD_TOKENS = new Set([
  "rate", "price", "payment", "billing", "fee", "charge", "pricing",
  "tariff", "cost", "bill", "dues", "total", "amount", "credit",
]);
// Sale/recurring/usage modifiers of a container/pricing head: the
// container/price is the thing sold ("access bundle", "monthly
// cost", "compute credits", "school package"). A genuine service
// modifier (above) or a work/travel modifier ("travel cost",
// "project total") keeps it quotable.
const SALE_MODIFIER_TOKENS = new Set([
  "access", "seat", "user", "member", "team", "platform", "concord",
  "cloud", "software", "saas", "premium", "pro", "school", "district",
  "company", "business", "enterprise", "starter", "growth", "scale",
  "login", "subscription", "membership", "recurring", "monthly",
  "annual", "yearly", "quarterly", "usage", "compute", "based", "per",
  "billing", "hosting", "license", "licensing", "renewal", "metered",
  "provisioning", "activation", "entitlement", "credential",
  "account", "support", "service", "services",
]);

// Audit 7 V1: one plain sale-artifact set for every appendage
// guard — a for/to/with adjunct after a service head, a bare
// conjunction tail, and a verb-led object head. Cloud/software
// are adjunct/tail artifacts ("design fee for software", "design
// and cloud" refuse) but verb subjects ("design software",
// "manage cloud" pass), so the verb-object set omits them.
const ADJUNCT_SALE_TOKENS = new Set([
  "access", "seat", "subscription", "membership", "license",
  "licensing", "hosting", "saas", "pass", "voucher", "token",
  "key", "code", "card", "slot", "levy", "account", "credential",
  "entitlement", "bundle", "pack", "edition", "package",
  "program", "tier", "plan", "fee", "charge", "cost", "bill",
  "dues", "total", "amount", "credit", "rent", "lease", "rental",
  "retainer", "minimum", "spend", "expense", "outlay",
  "consumption", "tariff", "provisioning", "activation",
  "platform", "concord", "cloud", "software", "premium", "pro",
  "usage", "compute", "login", "renewal", "bandwidth", "egress",
  "overage", "storage", "trueup", "recurring", "monthly",
  "annual", "yearly", "quarterly",
  // Audit 8 W1: "design fee for upgrade/top-up/quota/allowance/
  // capacity", "training package for add-on" append the sale; the
  // same word modifying a genuine service in the adjunct is its
  // subject ("design fee for upgrade consulting", "training for
  // capacity planning") and passes via the subject-modifier rule.
  "upgrade", "addon", "topup", "quota", "allowance", "capacity",
  // Audit 9 X4: "design fee for expansion/extension/boost/
  // refill/recharge" appends the sale; the same word modifying a
  // genuine service is its subject ("design fee for expansion
  // planning", "training for refill station maintenance" via the
  // maintenance head) and passes via the subject-modifier rule.
  "expansion", "extension", "boost", "refill", "recharge",
  // Audit 9 X3: period tails in every cadence — weekly/daily/
  // hourly and the period nouns join monthly/annual/recurring
  // ("design + weekly", "design and daily", "design fee for
  // hourly", "design + month" refuse); modifying a genuine
  // service they are its cadence ("design + weekly training",
  // "design fee for weekly design sessions") and pass. Per-
  // <period> adjunct forms are handled in adjunctHasSaleArtifact;
  // per-period pricing of the service itself ("consulting fee
  // per month") never reaches the adjunct guard.
  "weekly", "daily", "hourly", "month", "year", "week", "day",
  "hour",
  // Audit 10 Y2: remaining cadences + period nouns ("design +
  // annually/biweekly/fortnightly/bimonthly/semiannual", "design
  // fee for quarter/annum/fortnight" refuse; modifying a genuine
  // service they are its cadence and pass).
  "annually", "biweekly", "fortnightly", "bimonthly",
  "semiannual", "semiannually",
  "quarter", "annum", "fortnight",
  // Audit 10 Y3: more/capacity synonyms ("design fee for
  // extras/more/increase/uplift/allotment/headroom/throughput/
  // concurrency/instance/workspace" appends the sale; modifying
  // a genuine service it is its subject and passes).
  "increase", "increment", "uplift", "extra", "more",
  "allotment", "headroom", "throughput", "concurrency",
  "instance", "workspace",
]);
const VERB_OBJECT_ARTIFACT_TOKENS = new Set([
  "premium", "pro", "usage", "compute", "login", "renewal",
  "bandwidth", "egress", "overage", "seat", "trueup",
  // Audit 8 W1: "create add-on", "build quota", "manage
  // allowance", "design upgrade" sell the artifact; the artifact
  // as modifier of a work noun passes ("manage capacity
  // planning", "build quota analysis"), as do examination verbs
  // ("analyze quota", "audit capacity").
  "upgrade", "addon", "topup", "quota", "allowance", "capacity",
  // Audit 9 X4: "create expansion", "build extension", "manage
  // boost", "create refill", "design recharge" sell the
  // artifact; as a modifier of a work noun it passes ("build
  // extension design", "manage refill station"), as do
  // examination verbs ("analyze expansion").
  "expansion", "extension", "boost", "refill", "recharge",
  // Audit 9 X3: a bare period object head is a period tail
  // appended to the verb ("design weekly", "create monthly",
  // "manage daily" refuse); the cadence modifying a work noun
  // passes ("design weekly sessions" via the session head).
  "weekly", "daily", "hourly", "monthly", "annual", "yearly",
  "quarterly", "recurring", "month", "year", "week",
  // Day/hour stay labor quantities as verb objects ("support
  // hours"); as adjunct/conjunction tails they refuse above.
  // Audit 10 Y2/Y3: "design annually", "create biweekly",
  // "manage fortnightly", "create workspace/more/increase",
  // "build instance", "manage throughput" sell the tail; as a
  // modifier of a work noun it passes, as do examination verbs.
  "annually", "biweekly", "fortnightly", "bimonthly",
  "semiannual", "semiannually",
  "quarter", "annum", "fortnight",
  "increase", "increment", "uplift", "extra", "more",
  "allotment", "headroom", "throughput", "concurrency",
  "instance", "workspace",
]);
// Audit 9 X2 + Audit 11 Z1: container/pricing/access heads
// before a trailing "services" qualify only with genuine
// service/subject structure in the modifier chain (see
// intermediateServicesQualifies); weak work/session/visit/job
// heads before "services" are the same shape. Bare
// container/weak + services has no subject and refuses.
const CONTAINER_SERVICES_HEADS = new Set([
  ...CONTAINER_HEAD_TOKENS, ...PRICING_HEAD_TOKENS, "access",
  "plan", "token", "voucher", "pass",
]);
const WEAK_SERVICES_HEADS = new Set(["work", "session", "visit", "job"]);
// Audit 12 AA1: known sale-artifact nouns as the head before
// trailing "services" — the Audit 12 sixteen (membership/
// subscription/license/licence/seat/user/cloud/quota/storage/
// workspace/instance/upgrade/expansion/key/entitlement/addon)
// plus the kin already in the shared sale sets whose bare
// "+ services" form refuses (credential/usage/compute/
// bandwidth/login/hosting/saas/platform/software/premium/pro/
// capacity/allowance/extension/boost/refill/recharge/topup/
// egress/overage/renewal/access/account/token/pass/voucher/
// credit/code/card/slot/provisioning/activation/concord).
// Subject nouns whose bare form passes (data/tenant/node/
// member/rent/lease/surplus/overflow/scaling/class/suite/
// club/collection/supplement family) stay residual subject
// readings and are deliberately absent.
const SALE_ARTIFACT_SERVICES_HEADS = new Set([
  "membership", "subscription", "license", "licence", "seat",
  "user", "cloud", "quota", "storage", "workspace", "instance",
  "upgrade", "expansion", "key", "entitlement", "addon",
  "credential", "usage", "compute", "bandwidth", "login",
  "hosting", "saas", "platform", "software", "premium", "pro",
  "capacity", "allowance", "extension", "boost", "refill",
  "recharge", "topup", "egress", "overage", "renewal",
  "access", "account", "token", "pass", "voucher", "credit",
  "code", "card", "slot", "provisioning", "activation",
  "concord",
]);
// Hard sale modifiers for the weak-qualifier guard (Audit 9 X2):
// a support/maintenance/professional/services head qualified
// ONLY by a container/pricing/professional/weak token beside a
// hard sale modifier is the sale wearing the head ("premium
// plan support/management/maintenance services", "credit pack
// management services", "premium management support services"
// refuse), while a subject modifier beside it still qualifies
// ("premium technical support", "project management support")
// and a lone artifact subject of a professional/maintenance
// head stays subject work ("seat/cloud/usage management",
// "cloud architecture", "cloud maintenance", "quota analysis";
// software support is the pinned subject exception).
const HARD_SALE_MODIFIERS = new Set([
  "monthly", "annual", "yearly", "quarterly", "recurring",
  "weekly", "daily", "hourly", "premium", "pro", "concord",
  "tier", "level", "starter", "growth", "scale", "seat",
  "access", "subscription", "membership", "hosting", "saas",
  "license", "licensing", "billing", "cloud", "platform",
  "usage", "compute", "login", "renewal", "bandwidth",
  "egress", "overage", "storage", "trueup", "credit", "token",
  "voucher", "pass", "key", "code", "card", "slot", "levy",
  "account", "credential", "entitlement", "provisioning",
  "activation", "metered", "upgrade", "addon", "topup",
  "quota", "allowance", "capacity", "expansion", "extension",
  "boost", "refill", "recharge",
  // Audit 10 Y1/Y2/Y3 ("gold plan support services", "annually
  // plan management services", "workspace plan support
  // services" refuse; a subject modifier beside them qualifies).
  "gold", "silver", "platinum", "elite", "ultimate",
  "unlimited", "family", "individual", "personal", "corporate",
  "annually", "biweekly", "fortnightly", "bimonthly",
  "semiannual", "semiannually",
  "increase", "increment", "uplift", "extra", "more",
  "allotment", "headroom", "throughput", "concurrency",
  "instance", "workspace",
]);
const ARTIFACT_SUBJECT_QUALIFIERS = new Set([
  "seat", "access", "subscription", "membership", "license",
  "licensing", "login", "credential", "entitlement", "account",
  "hosting", "saas", "billing", "cloud", "software", "platform",
  "usage",
  "compute", "login", "renewal", "bandwidth", "egress",
  "overage", "storage", "trueup", "quota", "allowance",
  "capacity", "upgrade", "addon", "topup", "expansion",
  "extension", "boost", "refill", "recharge", "credit",
  "token",
  // Audit 10: audience subjects of support/management work
  // ("family support services", "corporate management
  // services") and managed Concord units ("instance/workspace
  // management services") are lone subjects, not tiers; tier
  // words (gold/unlimited support) stay weak and refuse.
  "family", "individual", "personal", "corporate",
  "instance", "workspace",
]);
// Audit 7 V2: professional service heads that are positive
// structure with a subject modifier ("project management",
// "systems administration", "technical documentation", "quality
// assurance", "payroll processing", "tax preparation", "data
// analysis", "cloud architecture", "incident response",
// "customer success", "content creation", "workflow automation").
// Support/services/maintenance are handled with their own
// in-scope modifier rules below (sale-adjacent heads).
const PROFESSIONAL_HEAD_TOKENS = new Set([
  "management", "administration", "documentation", "assurance",
  "processing", "preparation", "analysis", "architecture",
  "response", "success", "creation", "strategy", "automation",
  "improvement", "study", "entry", "advice", "monitoring", "admin",
]);
// Modifiers that never qualify a professional/support/services
// head on their own: recurring periods and tier words are the
// sale wearing the head ("monthly management", "premium
// support", "pro services"); a subject modifier beside them
// still qualifies ("monthly project management", "premium
// technical support").
const NON_QUALIFYING_MODIFIERS = new Set([
  "monthly", "annual", "yearly", "quarterly", "recurring",
  "premium", "pro", "concord", "tier", "level", "starter",
  "growth", "scale", "the", "a", "an",
  // Audit 10 Y2 cadences never qualify a head alone ("biweekly
  // services" refuses; "biweekly cleaning services" qualifies
  // on cleaning, scoped maintenance on its own path).
  "annually", "biweekly", "fortnightly", "bimonthly",
  "semiannual", "semiannually",
]);
// Artifact subjects that do not qualify these heads: creating/
// assuring/preparing/responding to a seat/access/subscription
// artifact provisions the sale ("account creation", "seat
// success"); the same words are subjects of management/
// administration/documentation/analysis/architecture work
// ("seat management", "subscription management", "access
// administration", "usage analysis", "cloud architecture").
const ARTIFACT_SUBJECT_HEADS = new Set([
  "assurance", "preparation", "response", "success", "creation",
  "entry", "advice",
]);
const ARTIFACT_SUBJECT_TOKENS = new Set([
  "seat", "access", "subscription", "membership", "license",
  "licensing", "login", "credential", "entitlement", "account",
  "hosting", "saas", "billing",
]);


// Audit 11 Z2: cadence morphology, not a cadence list — any
// period-derived adverb (semi/bi/tri/quadri + annual/month/
// week/night/hour/quarter + ly, biennial/triennial forms, and
// the plain monthly/weekly/daily/hourly/yearly/quarterly/
// annual/recurring) is a cadence token wherever it stands.
function isCadenceToken(token) {
  return ["monthly", "annual", "annually", "yearly", "quarterly",
    "recurring", "weekly", "daily", "hourly", "semiannual"]
    .includes(token)
    || /^(?:semi|bi|tri|quadri|quad)(?:annual|month|week|night|hour|quarter)ly$/.test(token)
    || /^(?:biennial|triennial|quadrennial)(?:ly)?$/.test(token)
    || token === "nightly" || token === "fortnightly";
}
const PERIOD_NOUN_TOKENS = new Set([
  "month", "year", "week", "day", "hour", "quarter", "annum",
  "fortnight", "semester", "decade", "night", "diem",
]);
// Service-activity forms: an -ing/-tion/-sion activity noun is
// service structure ("gardening/roofing/staffing/detailing
// package services", "restoration services") unless it is a
// known sale activity (scaling/hosting/billing/licensing/
// provisioning/recurring/expanding, subscription/activation/
// expansion/extension/addition/allocation/consumption).
const SALE_ACTIVITY_TOKENS = new Set([
  "scaling", "hosting", "billing", "licensing", "provisioning",
  "recurring", "expanding", "upselling", "metering", "onboarding",
  "subscription", "activation", "expansion", "extension",
  "addition", "allocation", "augmentation", "consumption",
  "provision", "registration", "environment", "ceiling",
  "morning", "evening",
]);
function isServiceActivityToken(token) {
  if (SALE_ACTIVITY_TOKENS.has(token) || isCadenceToken(token)) {
    return false;
  }
  return /^[a-z]{4,}ing$/.test(token)
    || /^[a-z]{5,}(?:tion|sion)$/.test(token);
}
// Known subject nouns that carry a container/services phrase
// ("wedding/event/retreat/website/logo/meal/floor/estate/
// retirement/mining package/plan services"); a tier/audience/
// plain unknown modifier is not a subject and refuses by
// default. "business" is a subject only of a plan ("business
// plan services" passes, "business package services" refuses).
const CONTAINER_SUBJECT_TOKENS = new Set([
  "wedding", "event", "retreat", "website", "logo", "meal",
  "floor", "estate", "retirement", "mining", "sculpture",
  "party", "care", "inventory", "parking", "payroll",
  "janitorial", "electrical", "hvac", "snow", "pest",
  "appliance", "roof", "chimney", "gutter", "septic", "solar",
  "generator", "forklift", "childcare", "eldercare", "funeral",
  "pet", "dog", "bicycle", "boat", "trailer", "vehicle",
  "fleet", "building", "grounds", "window", "carpet", "duct",
  "tree", "lawn", "travel", "project", "appraisal", "chef",
  "athlete", "practitioner", "art", "music", "food", "health",
  "safety", "security", "quality", "risk", "vendor", "change",
  "content", "brand", "market", "customer", "desktop",
  "network", "system", "database", "software", "data",
]);
// Genuine service/subject structure in a modifier chain: a
// genuine/provisioning/service-head token, a professional head
// with a subject before it, a known subject noun, or a
// service-activity form. Data/cloud/software alone are not
// container subjects ("bronze data plan services", "cloud
// package services" refuse; "cloud training package
// services" passes on training), so they are excluded here
// despite naming subjects of other heads.
function hasSubjectStructure(prefix, head = null) {
  if (prefix.some((t) =>
    (GENUINE_SERVICE_TOKENS.has(t)
      && !["hourly", "daily", "weekly", "day", "work", "job",
        "materials", "material"].includes(t))
    || PROVISIONING_PRICING_TOKENS.has(t)
    || SERVICE_HEAD_TOKENS.has(t))) return true;
  // Scoped support is a container subject ("technical/
  // customer/managed support package services" pass;
  // "bronze/premium/monthly support package services" and
  // bare "support package services" refuse).
  if (prefix.includes("support")
      && prefix.some((t) => ["technical", "managed",
        "professional", "customer", "general", "remote",
        "onsite", "scoped", "dedicated", "field",
        "application", "product", "desktop", "network",
        "user", "helpdesk"].includes(t))) return true;
  const professionalAt = prefix.findIndex((t) =>
    PROFESSIONAL_HEAD_TOKENS.has(t));
  if (professionalAt > 0
      && prefix.slice(0, professionalAt).some((t) =>
        !NON_QUALIFYING_MODIFIERS.has(t)
        && !isCadenceToken(t)
        && !CONTAINER_SERVICES_HEADS.has(t))) return true;
  return prefix.some((t) =>
    (CONTAINER_SUBJECT_TOKENS.has(t)
      && !["data", "software"].includes(t)
      && !(t === "business" && head !== "plan"))
    || (t === "business" && head === "plan")
    || isServiceActivityToken(t));
}
// Service structure anywhere in an appended phrase (adjunct/
// conjunction tail, verb object): a genuine/professional/
// service token, a weak work/session/visit/hour quantity, a
// travel head, or a service-activity form.
function phraseHasServiceStructure(phrase) {
  return phrase.some((t) =>
    GENUINE_SERVICE_TOKENS.has(t)
    || SERVICE_HEAD_TOKENS.has(t)
    || PROFESSIONAL_HEAD_TOKENS.has(t)
    || PROVISIONING_PRICING_TOKENS.has(t)
    || ["support", "maintenance", "services", "service",
      "session", "work", "visit", "hour", "labor", "labour",
      "travel", "lodging", "mileage", "airfare",
      "accommodation", "diem", "onboarding", "setup"]
      .includes(t)
    || isServiceActivityToken(t));
}
// Audit 12 AA1 veto: a sale-artifact head with any modifier
// before it in its segment, followed only by weak
// intermediates (support/management/maintenance/renewal and
// the artifact-subject professional heads, with their
// qualifiers) and a services/container/pricing tail, is the
// tiered sale wearing a services word, whatever the modifier
// ("emerald/bronze/student/veteran membership services",
// "emerald membership support/management/renewal services",
// "emerald data membership services"). A genuine service
// head between artifact and tail intervenes and passes
// ("workspace design services", "membership onboarding/
// consulting services", "quota analysis services"); the
// artifact alone as subject passes ("membership management
// services"); managed/advisory/professional/scoped service
// qualifiers alone before it pass ("managed cloud
// services"); market/home expansion is the pinned subject
// reading. Articles/counts alone before a weak intermediate
// are its subject quantity ("10 seat management services").
function hasSaleArtifactServicesShape(tokens) {
  const weakIntermediate = new Set([
    "support", "management", "maintenance", "renewal",
    "creation", "success", "processing", "administration",
    "admin", "automation", "monitoring", "advice", "response",
    "assurance", "preparation", "entry",
    // Qualifiers of those heads ride with them ("emerald
    // membership technical/customer/managed support services"
    // is still the tiered artifact's support).
    "technical", "managed", "professional", "scoped",
    "general", "remote", "onsite", "dedicated", "field",
    "customer", "application", "desktop", "network",
    "helpdesk",
  ]);
  const tailToken = (t) => weakIntermediate.has(t)
    || t === "services" || t === "service"
    || CONTAINER_HEAD_TOKENS.has(t) || PRICING_HEAD_TOKENS.has(t)
    || ["plan", "work", "session", "visit", "job"].includes(t);
  for (let i = 0; i < tokens.length; i++) {
    if (!SALE_ARTIFACT_SERVICES_HEADS.has(tokens[i])) continue;
    // Access-control is the genuine compound, not the artifact.
    if (tokens[i] === "access" && tokens[i + 1] === "control") {
      continue;
    }
    let segmentStart = i;
    while (segmentStart > 0
        && !["and", "plus", "with", "for", "to"]
          .includes(tokens[segmentStart - 1])) segmentStart--;
    const prefix = tokens.slice(segmentStart, i);
    if (prefix.length === 0) continue;
    if (prefix.every((t) => ["managed", "advisory",
        "professional", "scoped"].includes(t))) continue;
    if (tokens[i] === "expansion"
        && prefix.every((t) => ["market", "home"].includes(t))) {
      continue;
    }
    const after = tokens.slice(i + 1);
    let j = 0;
    let sawWeakOrServices = false;
    while (j < after.length && tailToken(after[j])) {
      if (weakIntermediate.has(after[j])
          || after[j] === "services" || after[j] === "service") {
        sawWeakOrServices = true;
      }
      j++;
    }
    if (!sawWeakOrServices) continue;
    // The shape must run to the segment end, an adjunct, a
    // conjunction, or pricing — a genuine head after the
    // tail ("emerald membership services design") is judged
    // by the ordinary paths, not this veto.
    const rest = after.slice(j);
    if (rest.length > 0
        && !["and", "plus", "with", "for", "to", "per"]
          .includes(rest[0])
        && !isCadenceToken(rest[0])
        && !/^x?\d+$/.test(rest[0])) continue;
    // Articles/counts alone qualify a weak intermediate as
    // its subject quantity, never a bare services tail.
    const stripped = prefix.filter((t) =>
      !["the", "a", "an"].includes(t) && !/^x?\d+$/.test(t));
    if (stripped.length === 0
        && after.some((t) => weakIntermediate.has(t))) continue;
    return true;
  }
  return false;
}
// Beneficiary adjuncts name who the service is for, not a sale
// appended to it ("training package for team", "onboarding
// for new hires", "consulting fee for customer systems",
// "maintenance for customer-owned server"); known sale tokens
// in the phrase are judged before this exception.
const BENEFICIARY_TOKENS = new Set([
  "the", "a", "an", "and", "new", "customer", "owned",
  "client", "team", "staff", "employee", "student", "user",
  "member", "hire", "system", "office", "department",
  "organization", "org", "company", "business", "school",
  "district", "group", "class", "classroom", "vendor",
  "partner", "remote", "online", "onsite", "site", "crew",
  "half", "full",
]);
function isBeneficiaryPhrase(phrase) {
  return phrase.length > 0 && phrase.every((t) =>
    BENEFICIARY_TOKENS.has(t) || /^x?\d+$/.test(t)
    || (HARDWARE_TOKENS.has(t) && t !== "node"
      && phrase.some((x) => ["customer", "owned"].includes(x))));
}

function hasBundleStructure(tokens) {
  const phraseIndexes = hardwarePhraseIndexes(tokens);
  const isSaleOrHardware = (t, i) => HARDWARE_TOKENS.has(t) || SALE_TOKENS.has(t)
    || phraseIndexes.has(i);
  const isService = (t) => SERVICE_HEAD_TOKENS.has(t) || SERVICE_VERB_TOKENS.has(t)
    || PROFESSIONAL_HEAD_TOKENS.has(t)
    || t === "maintenance" || t === "support" || t === "services";
  for (let i = 0; i < tokens.length; i++) {
    if (!BUNDLE_MARKERS.has(tokens[i])) continue;
    const before = tokens.slice(0, i), after = tokens.slice(i + 1);
    // "training with laptop included" / "server maintenance included":
    // inclusion language beside a sale/hardware noun is a bundle.
    if (["included", "including", "includes", "bundled"].includes(tokens[i])
        && tokens.some(isSaleOrHardware)) return true;
    // Sale/hardware noun before the marker, service appended after
    // ("laptop with training", "hardware + maintenance").
    if ((before.some(isSaleOrHardware) || hasHardware(before))
        && after.some(isService)) return true;
    // Sale/hardware noun delivered with the service ("training with
    // laptop"). Adjuncts like "with the customer" carry neither.
    if (after.some((t) => HARDWARE_TOKENS.has(t) || SALE_TOKENS.has(t))
        || hasHardware(after)) return true;
  }
  return false;
}

// Genuine service structure (see header). Returns true only for
// verb-led labor, service-head compounds, scoped maintenance, and
// deliverable plans — never for a sale noun with a service word
// appended through a bundle marker or conjunction.
function hasServiceStructure(tokens) {
  if (tokens.length === 0 || hasBundleStructure(tokens)) return false;
  // Audit 12 AA1: the tiered sale-artifact services shape
  // never carries the line, in any segment or adjunct.
  if (hasSaleArtifactServicesShape(tokens)) return false;
  // Audit 12 AA2: a per-<noun> phrase alone (or as a
  // conjoined segment, "design and per project") is an
  // appended pricing tail, not service structure.
  if (tokens[0] === "per" && tokens[1] !== "diem") return false;
  const has = (t) => tokens.includes(t);
  const beforeHasConjunction = (i) => tokens.slice(0, i)
    .some((t) => ["and", "with", "plus"].includes(t));
  // Conjoined services: every segment must carry its own service
  // structure ("design and development", "project plan and
  // training plan"); a sale/hardware segment appended to a service
  // ("training and access bundle", "hardware and maintenance")
  // is not service structure.
  if (has("and")) {
    const segments = [[]];
    for (const t of tokens) {
      if (t === "and") segments.push([]);
      else segments[segments.length - 1].push(t);
    }
    if (segments.every((s) => s.length > 0 && hasServiceStructure(s))) {
      return true;
    }
    // Fall through: a single genuine head may still carry the line
    // ("training for staff and students" shapes are judged below).
  }

  // Service-head container/pricing (Audit 5 T3): a genuine service
  // token directly modifying a container/pricing head is the thing
  // sold, whatever leading modifier precedes it ("Team training
  // package", "Business consulting fee", "Annual audit fee",
  // "Access-control training package", "consulting service fee").
  // The same head modified by access/seat/team/platform/recurring/
  // usage instead refuses in isSubscriptionSale. Access artifacts
  // (account/credential/entitlement) never become a service this
  // way. Trailing adjuncts are a for/to phrase, a per-unit period
  // ("consulting fee per month", "training per seat"), a recurring
  // period, or a quantifier — never another sale noun appended.
  // Adjunct phrases may name the customer/team/subject, never a
  // sale artifact appended to the service ("training package for
  // team" passes; "consulting package with learner pass" and
  // "training fee for access" do not). A with-phrase naming
  // hardware is a bundle, judged in hasBundleStructure too.
  const adjunctSaleTokens = ADJUNCT_SALE_TOKENS;
  // An adjunct/tail phrase appends a sale artifact when a sale
  // token stands as its own noun ("for cloud", "for premium",
  // "and software", "for true-up"); the same token modifying a
  // genuine service head is the subject of that service ("for
  // cloud training", "for usage analysis", "for monthly
  // maintenance", "access-control" compound) and passes.
  // Audit 11 Z2/Z3: an appended adjunct/conjunction/"+"
  // phrase is a sale artifact unless it carries service
  // structure or names a beneficiary. Known sale tokens stand
  // as their own noun ("for cloud/premium/quota") unless a
  // genuine/professional service follows them in the phrase,
  // making them its subject ("for cloud training", "for quota
  // analysis", "for annually scheduled cleaning"); a cadence
  // adverb, period noun, per-<noun> tail, or any plain noun
  // with no service structure ("for semimonthly/nightly/
  // semester/surplus/tenant/buffer") refuses generically.
  // Per-period pricing of the service itself ("consulting fee
  // per night") is judged by afterHeadOk and never reaches
  // this guard.
  const adjunctHasSaleArtifact = (phrase) => {
    if (phrase.length === 0) return true;
    // Audit 12 AA2: an appended per-<noun> tail is never the
    // service's own pricing, whatever the unit ("design +
    // per lesson/project", "design fee for per season"
    // refuse; "cleaning fee per lesson" is judged by
    // afterHeadOk and never reaches this guard).
    if (phrase[0] === "per") return true;
    const knownSale = phrase.some((t, i) => {
      const next = phrase[i + 1];
      if (t === "true" && next === "up") {
        return !phraseHasServiceStructure(phrase.slice(i + 2));
      }
      if (t === "per" && (PERIOD_NOUN_TOKENS.has(next)
          || ["seat", "user", "member", "employee", "student",
            "staff"].includes(next))) return true;
      if (!adjunctSaleTokens.has(t)) return false;
      if (t === "access" && next === "control") return false;
      const later = phrase.slice(i + 1);
      return !later.some((x) =>
        GENUINE_SERVICE_TOKENS.has(x)
        || PROFESSIONAL_HEAD_TOKENS.has(x)
        || SERVICE_HEAD_TOKENS.has(x)
        || ["session", "work", "visit", "hour"].includes(x));
    });
    if (knownSale) return true;
    if (phraseHasServiceStructure(phrase)) return false;
    if (isBeneficiaryPhrase(phrase)) return false;
    return true;
  };
  // Audit 9 X1: an appended adjunct/conjunction/"+"/per tail
  // anywhere in the line, for the fallback heads (onboarding
  // scoped, deliverable plan, travel) that otherwise rescue a
  // line by their head alone. Subject tails pass through the
  // same subject-modifier rule ("onboarding for capacity
  // planning", "training plan and cloud training").
  const appendedSaleTail = (phrase) => phrase.some((t, i) => i > 0
    && ["for", "to", "with", "and", "plus"].includes(t)
    && adjunctHasSaleArtifact(phrase.slice(i + 1)));
  // A bare artifact tail after a fallback head ("onboarding
  // quota", "training plan quota", "travel quota"), scoped
  // container/services/training tails stripped first
  // ("onboarding package services", "training plan services"
  // pass; "onboarding package quota" refuses).
  const bareArtifactTail = (after) => {
    let rest = after.slice();
    while (rest.length > 0 && ["package", "fee", "work",
        "session", "services", "service", "training", "plan",
        "for", "to", "with", "and", "plus"]
        .includes(rest[0])) rest = rest.slice(1);
    return rest.length > 0 && adjunctHasSaleArtifact(rest);
  };
  const bareArtifactTailAfter = (head) => {
    const at = tokens.lastIndexOf(head);
    return at >= 0 && bareArtifactTail(tokens.slice(at + 1));
  };
  // Audit 12 AA2: a per-<noun> unit of the service itself is
  // any plain noun ("per lesson/trip/mile/load/shift/season/
  // term/project/job/room/acre/pound/item/unit/person/guest/
  // vehicle/property/site/event/appointment/delivery", novel
  // nouns alike), never a sale-artifact unit ("per quota/
  // membership/cloud"), a service head ("per training"), a
  // cadence, or a function word. Audience/period units and
  // visit/session/consultation/inspection/hourly keep passing.
  const isPerUnitNoun = (t) => typeof t === "string"
    && /^[a-z][a-z]*$/.test(t)
    && (PERIOD_NOUN_TOKENS.has(t)
      || ["seat", "user", "member", "visit", "session",
        "employee", "student", "staff", "hourly",
        "consultation", "inspection", "project", "job",
        "appointment", "delivery", "repair", "install"]
        .includes(t)
      || (!SALE_ARTIFACT_SERVICES_HEADS.has(t)
        && !ADJUNCT_SALE_TOKENS.has(t)
        && !GENUINE_SERVICE_TOKENS.has(t)
        && !SERVICE_HEAD_TOKENS.has(t)
        && !PROFESSIONAL_HEAD_TOKENS.has(t)
        && !PROVISIONING_PRICING_TOKENS.has(t)
        && !CONTAINER_HEAD_TOKENS.has(t)
        && !PRICING_HEAD_TOKENS.has(t)
        && !isCadenceToken(t)
        && !["support", "services", "service", "maintenance",
          "management", "per", "for", "to", "on", "with",
          "and", "plus", "the", "a", "an", "x", "count", "s"]
          .includes(t)));
  const afterHeadOk = (after) => after.length === 0
    || (["for", "to", "on", "with"].includes(after[0])
      && !adjunctHasSaleArtifact(after.slice(1))
      && !(after[0] === "with" && hasHardware(after.slice(1))))
    || (after[0] === "per" && isPerUnitNoun(after[1])
      && (afterHeadOk(after.slice(2))
        // Two-noun units ("per square foot").
        || (isPerUnitNoun(after[2])
          && afterHeadOk(after.slice(3)))))
    // A pricing/container tail before the unit ("consulting
    // package fee per term", "project management fee per
    // project" via the professional head).
    || (["fee", "charge", "cost", "rate", "price", "total",
        "amount", "bill", "dues", "pricing", "tariff",
        "bundle", "pack", "edition", "option", "package",
        "program"].includes(after[0])
      && afterHeadOk(after.slice(1)))
    || ((isCadenceToken(after[0])
        || ["month", "year", "x", "count", "s"].includes(after[0]))
      && afterHeadOk(after.slice(1)))
    || (/^x?\d+$/.test(after[0]) && afterHeadOk(after.slice(1)));
  for (let i = 0; i < tokens.length; i++) {
    // Audit 12 AA2: a service-activity noun prices like a
    // genuine service ("landscaping/hauling/grooming fee per
    // season/load/pet"); sale activities (scaling/hosting/
    // billing/licensing) are excluded by isServiceActivityToken.
    const genuine = GENUINE_SERVICE_TOKENS.has(tokens[i])
      || (isServiceActivityToken(tokens[i])
        && /^[a-z]{4,}ing$/.test(tokens[i]));
    const provisioningPricing = PROVISIONING_PRICING_TOKENS.has(tokens[i]);
    if (!genuine && !provisioningPricing) continue;
    if (beforeHasConjunction(i)) continue;
    const before = tokens.slice(0, i);
    if (before.some((t) => ["levy", "register", "invite",
        "authorize", "enroll"].includes(t))) continue;
    // Weak work/travel/project modifiers and provisioning heads
    // carry the line only with no sale modifier before them.
    if (WEAK_GENUINE_TOKENS.has(tokens[i])
        && (hasSaleAccess(before)
          || before.some((t) => WEAK_GENUINE_GUARD.has(t)))) continue;
    if (provisioningPricing && !genuine
        && (hasSaleAccess(before)
          || before.some((t) => PROVISIONING_PRICING_GUARD.has(t))
          || (INSTALLATION_CLASS_TOKENS.has(tokens[i])
            && before.some((t) => ["platform", "concord", "cloud",
              "software", "user", "member"].includes(t)))
          || (tokens[i] === "setup"
            && before.some((t) => ["user", "member", "employee",
              "student", "staff", "learner"].includes(t))))) continue;
    // "training per seat" / "maintenance per month": per-unit
    // pricing of the service itself.
    if (genuine && tokens[i + 1] === "per"
        && afterHeadOk(tokens.slice(i + 1))) return true;
    // "training monthly": scoped recurring service, like monthly
    // maintenance; a sale noun after the period is not this shape.
    if (genuine && ["monthly", "annual", "yearly", "quarterly"].includes(tokens[i + 1])
        && afterHeadOk(tokens.slice(i + 2))) return true;
    // Audit 10 Y2 + Audit 11 Z2: a cadence adverb after a
    // non-verb genuine service noun is scoped recurring
    // service in any cadence morphology ("consulting
    // annually/semimonthly", "training biweekly/nightly");
    // after a verb-led genuine token it is the appended period
    // tail judged below ("design semimonthly" refuses as a
    // verb-object tail).
    if (genuine && !SERVICE_VERB_TOKENS.has(tokens[i])
        && isCadenceToken(tokens[i + 1])
        && afterHeadOk(tokens.slice(i + 2))) return true;
    // Audit 8 W2: maintenance is the sale-adjacent genuine
    // token — a tier/sale modifier before it with no subject
    // modifier does not become quotable by appending a services/
    // fee/package tail ("premium maintenance services fee"
    // refuses as "premium maintenance" does; "monthly/annual
    // maintenance fee" still passes as scoped maintenance below,
    // "HVAC maintenance fee" carries its subject modifier).
    if (tokens[i] === "maintenance") {
      const badModifier = (t) => NON_QUALIFYING_MODIFIERS.has(t)
        || ["seat", "access", "subscription", "membership",
          "hosting", "saas", "license", "licensing", "billing"]
          .includes(t);
      if (before.some(badModifier)
          && !before.some((t) => !badModifier(t)
            && !["the", "a", "an"].includes(t)
            && !/^x?\d+$/.test(t))) continue;
    }
    let headAt = i + 1;
    if (["service", "services", "support", "activation", "provisioning"].includes(tokens[headAt])) headAt++;
    const head = tokens[headAt];
    if (head && head !== "account"
        && (CONTAINER_HEAD_TOKENS.has(head) || PRICING_HEAD_TOKENS.has(head)
          || ["session", "work"].includes(head))
        && afterHeadOk(tokens.slice(headAt + 1))) return true;
  }

  // Verb-led labor: "install customer-owned hardware", "appointment:
  // configure the node with the customer", "on-site install ...".
  // Audit 4 S1: a provisioning verb (install/configure/setup/
  // deploy/implement/integrate) whose object is access/SaaS/seats/
  // a plan/tier/pricing is provisioning a sale, not labor ("install
  // access", "deploy SaaS", "implement platform access"); it passes
  // only for a customer-owned/physical object or a genuine service
  // object ("install access-control hardware", "implement platform
  // training"). Advisory verbs (audit/train/consult/assess/migrate)
  // take sale words as their subject legitimately ("audit platform
  // access", "train users"); only a plan/fee/license object refuses.
  const leadTokens = new Set(["appointment", "on", "site", "onsite",
    "customer", "owned", "scoped", "remote"]);
  const provisioningVerbs = new Set(["install", "configure", "setup",
    "deploy", "implement", "integrate"]);
  // Advisory/creative verbs take sale words as their subject
  // ("audit platform access", "design access-control layout",
  // "train employees"); provisioning/create/support/build verbs
  // with an access/account/seat/person-count object provision a
  // sale ("create accounts", "support access", "install users").
  const advisoryVerbs = new Set(["audit", "train", "consult",
    "assess", "migrate", "design", "write", "edit", "review",
    "analyze", "analyse", "coach", "tutor", "teach",
    "translate", "photograph", "film", "record", "produce",
    "draw", "illustrate", "compose", "troubleshoot", "maintain"]);
  // Examination/subject verbs take a sale word as the thing
  // examined or taught about ("analyze usage", "audit seats",
  // "review renewal", "troubleshoot login", "write renewal");
  // creation/provisioning/management/delivery/support/design
  // verbs with a bare artifact object head sell the artifact
  // ("create premium", "design pro", "manage overage", "build
  // seats"). The artifact as a modifier of a work noun passes
  // ("design premium logo", "create login page", "support login
  // issues"), as do cloud/software subject objects ("design
  // software", "manage cloud").
  const subjectVerbs = new Set(["audit", "assess", "analyze",
    "analyse", "review", "train", "consult", "teach", "tutor",
    "coach", "troubleshoot", "write", "edit", "document",
    "translate", "photograph", "film", "record", "draw",
    "illustrate", "compose", "migrate"]);
  for (let i = 0; i < tokens.length; i++) {
    if (!SERVICE_VERB_TOKENS.has(tokens[i])) continue;
    if (!tokens.slice(0, i).every((t) => leadTokens.has(t))) break;
    const object = tokens.slice(i + 1);
    if (object.length === 0) break;
    // "support services package/fee" is the services noun phrase
    // (Audit 7 V2), not verb-led labor; judged by the V2 head
    // path below. Bare "support package/plan/fee" still refuses.
    if (tokens[i] === "support" && object[0] === "services"
        && object.length > 1) break;
    // Audit 10 small: "repair package/bundle/plan services" is
    // the repair service in a container, judged by the services
    // path below (genuine repair subject), not verb-led labor
    // selling a package; design/support package services keep
    // refusing by the container-object rule below.
    if (tokens[i] === "repair"
        && ["package", "bundle", "plan"].includes(object[0])
        && object.slice(1).every((t) => t === "services")) break;
    if (object.some((t) => ["plan", "agreement", "contract", "fee", "charge", "license", "licensing",
      "billing", "hosting", "subscription", "membership", "pricing",
      "rate", "price", "payment", "bundle", "pack", "edition",
      "option", "package", "program", "cost", "bill", "dues",
      "total", "amount", "credit", "metered", "provisioning",
      "activation", "account", "credential", "entitlement",
      "pass", "voucher", "token", "key", "code", "card", "slot",
      "levy", "rent", "lease", "rental", "retainer", "minimum",
      "spend", "expense", "outlay", "consumption", "tariff",
    ].includes(t))) return false;
    if (!advisoryVerbs.has(tokens[i]) && hasSaleAccess(object)) {
      return false;
    }
    if (object.length === 1
        && ["service", "services", "support"].includes(object[0])) break;
    if (!subjectVerbs.has(tokens[i])) {
      let core = object.slice();
      if (["to", "for", "on"].includes(core[0])) core = core.slice(1);
      const cutAt = core.findIndex((t, j) => j > 0
        && ["and", "for", "to", "with"].includes(t));
      if (cutAt > 0) core = core.slice(0, cutAt);
      while (core.length > 1 && (isCadenceToken(core[core.length - 1])
        || ["month", "year", "x", "count"]
          .includes(core[core.length - 1])
        || /^x?\d+$/.test(core[core.length - 1]))) {
        core = core.slice(0, -1);
      }
      const objectHead = core[core.length - 1];
      if (VERB_OBJECT_ARTIFACT_TOKENS.has(objectHead)
          || objectHead === "tier"
          || (objectHead === "access" && hasSaleAccess(core))
          || (objectHead === "up" && core[core.length - 2] === "true")) {
        return false;
      }
      // Audit 11 Z2/Z3: a creation/management/design/support/
      // install verb object must carry service structure or be
      // a deliverable/subject/audience/hardware object; a bare
      // cadence, period noun, or plain noun in no list
      // ("create semimonthly/surplus/tenant/buffer", "design
      // nightly/environment", "install node") refuses
      // generically. Subject readings carry the structure
      // ("create tenant onboarding", "manage node
      // maintenance", "design environment design" via design,
      // "build website", "design logo", "support the team",
      // "install customer-owned hardware"); a bare node is a
      // Concord sale unit, qualified node labor ("configure
      // the node with the customer") still passes.
      const objectVerbs = ["create", "build", "manage", "deliver",
        "install", "support", "design", "setup", "deploy",
        "implement", "integrate", "onboard", "configure",
        "develop", "process", "prepare", "respond", "coordinate",
        "facilitate", "administer"];
      if (objectVerbs.includes(tokens[i]) && core.length > 0) {
        const deliverableHeads = ["website", "logo", "layout",
          "page", "station", "report", "board", "issue", "team",
          "platform", "cloud", "software", "storage", "system",
          "network", "database", "application", "app", "site",
          "store", "shop", "brand", "content", "property",
          "client", "customer", "employee", "student", "staff",
          "vendor", "partner", "payroll", "tax", "return",
          "incident", "document", "program", "product",
          // Concrete deliverable/subject objects ("build
          // fence", "install fence", "design kitchen",
          // "deliver furniture"); an abstract/plain noun in
          // no list still refuses by default.
          "fence", "deck", "kitchen", "garden", "furniture",
          "bathroom", "bedroom", "home", "house", "concrete",
          "drywall", "tile", "gutter", "chimney", "septic",
          "well", "signage", "poster", "brochure", "flyer",
          "menu", "invoice", "cabinet", "countertop",
          ...CONTAINER_SUBJECT_TOKENS];
        const qualifiedNode = objectHead === "node"
          && (core.includes("the") || core.includes("customer")
            || core.includes("owned")
            || object.some((t) => ["customer", "owned"]
              .includes(t)));
        const objectOk = phraseHasServiceStructure(core)
          || deliverableHeads.includes(objectHead)
          || (HARDWARE_TOKENS.has(objectHead)
            && (objectHead !== "node" || qualifiedNode))
          || hardwarePhraseIndexes(core).size > 0
          || isBeneficiaryPhrase(core);
        if (!objectOk) return false;
      }
    }
    if (object.includes("and")) {
      const tail = object.slice(object.indexOf("and") + 1);
      if (tail.length === 0 || hasSaleAccess(tail)
          || adjunctHasSaleArtifact(tail)) return false;
    }
    // Audit 8 W1: a "+" tail appends the same sale artifacts as a
    // conjunction tail, period words included ("design + monthly/
    // annual/recurring" refuse; "design + monthly training" is a
    // subject reading and passes). Bundle structure already
    // refuses sale nouns after "+"; period words are not bundle
    // sale nouns, so the tail guard names them here.
    if (object.includes("plus")) {
      const tail = object.slice(object.indexOf("plus") + 1);
      if (tail.length === 0 || hasSaleAccess(tail)
          || adjunctHasSaleArtifact(tail)) return false;
    }
    // Audit 9 X1/X3/X4 + Audit 11 Z2/Z3: a verb-led for/to/
    // with tail appends the same sale artifacts as the adjunct
    // guard — a known appended artifact, a cadence/per tail,
    // or any plain noun with no service structure ("design
    // logo for quota/surplus/nightly/per night" refuse);
    // audience/subject adjuncts pass ("deliver training for
    // seats", "design logo for software", "design logo for
    // capacity planning", "design fee for tenant onboarding"
    // via the adjunct guard).
    for (let j = 0; j < object.length; j++) {
      if (!["for", "to", "with"].includes(object[j])) continue;
      // A leading preposition is the verb's object marker
      // ("respond to incidents"), judged by the object guard.
      if (j === 0) continue;
      const tail = object.slice(j + 1);
      const audienceTail = tail.length > 0 && tail.every((t) =>
        ["software", "seat", "user", "member", "the", "a", "an",
          "new"].includes(t) || BENEFICIARY_TOKENS.has(t));
      if (!audienceTail && adjunctHasSaleArtifact(tail)) {
        return false;
      }
    }
    if ((provisioningVerbs.has(tokens[i]) || tokens[i] === "create")
        && object.some((t) => ["seat", "user", "member", "employee",
          "student", "staff", "learner", "pupil", "team", "group",
          "classroom", "department", "organization", "org",
        ].includes(t))
        && !object.some((t) => GENUINE_SERVICE_TOKENS.has(t)
          || SERVICE_HEAD_TOKENS.has(t))) return false;
    if (tokens[i] === "onboard" && (hasSaleAccess(object)
        || object.some((t) => ["seat", "saas", "premium", "pro",
          "usage", "compute", "login", "renewal", "bandwidth",
          "egress", "overage", "trueup"].includes(t)))) {
      return false;
    }
    if (provisioningVerbs.has(tokens[i])) {
      const serviceObject = object.some((t) => ADVISORY_HEAD_TOKENS.has(t)
        || ["labor", "visit", "appointment"].includes(t));
      if (!serviceObject && (hasSaleAccess(object) || object.some((t) => [
        "saas", "seat", "user", "member", "premium", "pro", "renewal",
        "login",
      ].includes(t)))) return false;
      // Platform/Concord/cloud/software alone as the object is the
      // thing sold; on customer-owned/physical hardware (or the Box)
      // it is install labor.
      const physicalObject = (object.includes("customer")
          && object.includes("owned")) || hasHardware(object)
        || object.includes("box");
      if (!serviceObject && !physicalObject && object.some((t) => [
        "platform", "concord", "cloud", "software",
      ].includes(t))) return false;
    }
    return true;
  }

  // Audit 7 V2: professional/support/services/maintenance heads
  // with a qualifying subject modifier are positive structure
  // ("preventive/HVAC/network maintenance", "technical/IT/
  // desktop/network/customer/user/help-desk/on-call support",
  // "managed/support/advisory services", "project/program/
  // change/vendor/risk management", "systems/database
  // administration", "technical documentation", "quality
  // assurance", "payroll processing", "tax preparation", "data/
  // business analysis", "cloud/solution architecture", "incident
  // response", "customer success", "license/subscription/seat
  // management"). The head alone, a tier/recurring modifier
  // alone, or a sale shape wearing the head ("managed access",
  // "support plan", "management fee for seats", "cloud
  // services", "premium support", "account creation") is not.
  // Trailing container/pricing/session/work/visit/hours/plan
  // (deliverable plan for professional heads; never a support/
  // services plan or agreement) keeps the adjunct artifact
  // guard, so "project management fee for seats" refuses.
  // Audit 8 W2: a support/management/maintenance/professional
  // head immediately before "services" qualifies it only when
  // that head itself qualifies with the modifiers before it —
  // the trailing "services" token does not evade the head's
  // sale-modifier guard ("premium support services", "premium
  // management/maintenance services", "account creation
  // services" refuse as the bare heads do), and those modifiers
  // modify that head, not "services" directly, so they cannot
  // qualify "services" around the guard. A bare intermediate
  // head still qualifies ("support services", "management
  // services"), and a subject modifier beside a tier/period
  // word still qualifies the head ("premium technical support
  // services", "seat management services", "cloud architecture
  // services", "content creation services").
  // Audit 9 X2: the same guard through a container/pricing/
  // access or weak work/session/visit/job intermediate head and
  // through repeated "services" tails — "starter plan
  // services", "credit pack services", "premium package
  // services", "enterprise tier/access services", "premium
  // support/management services services", "premium support
  // work services" refuse as the bare heads do, while a
  // genuine/provisioning subject ("training/consulting/
  // onboarding package services") or a plain subject modifier
  // ("business/floor/marketing plan services", "website
  // package services", "technical support work services")
  // qualifies. A trailing "services"/"service" token never
  // qualifies the head after it ("premium services support"
  // refuses, "technical services support" passes on technical).
  // Audit 11 Z1/Z3: a container/access/weak head before
  // trailing "services" qualifies only when its modifier
  // chain carries genuine service/subject structure; an
  // unknown tier/audience/plain modifier, a cadence, or a
  // plain more/capacity/unit noun refuses by default through
  // repeated tails ("bronze/sapphire plan services",
  // "student/household package services", "vip access
  // services", "surplus/tenant/node package services",
  // "semimonthly plan services" refuse; "training/consulting
  // package services", "business/meal/estate plan services",
  // "luxury wedding package services", "deluxe detailing
  // package services", "technical/support work services"
  // pass).
  function intermediateServicesQualifies(head, prefix) {
    if (prefix.length === 0) return false;
    if (WEAK_SERVICES_HEADS.has(head)) {
      const containerAt = prefix.findIndex((t) =>
        CONTAINER_SERVICES_HEADS.has(t));
      if (containerAt >= 0) {
        return hasSubjectStructure(
          prefix.slice(0, containerAt), prefix[containerAt]);
      }
      if (hasSubjectStructure(prefix, head)) return true;
      return prefix.every((t) => ["support", "technical",
        "managed", "professional", "scoped", "general",
        "remote", "onsite", "customer", "owned", "the", "a",
        "an"].includes(t));
    }
    return hasSubjectStructure(prefix, head);
  }
  function servicesIntermediateQualifies(head, prefix) {
    if (prefix.length === 0) return true;
    if (!qualifyingModifier(head, prefix)) return false;
    if (head !== "support") return true;
    // Support is the sale-adjacent head: a services-sale
    // modifier before it ("cloud/usage/renewal/platform/login/
    // compute support services") is the sale wearing both heads,
    // refused unless a genuine subject modifier also qualifies
    // the support work ("cloud technical support services").
    // Software is the pinned subject exception ("software
    // support services", Audit 7 V2).
    const servicesSale = ["seat", "access", "subscription",
      "membership", "hosting", "saas", "license", "licensing",
      "billing", "cloud", "platform", "usage", "compute",
      "login", "renewal", "bandwidth", "egress", "overage",
      "storage", "trueup"];
    const hasServicesSale = prefix.some((p, j) =>
      servicesSale.includes(p)
      || (p === "true" && prefix[j + 1] === "up"));
    if (!hasServicesSale) return true;
    return prefix.some((p) => !servicesSale.includes(p)
      && !NON_QUALIFYING_MODIFIERS.has(p)
      && !["true", "up", "the", "a", "an"].includes(p)
      && !/^x?\d+$/.test(p));
  }
  function qualifyingModifier(head, before) {
    if (head === "services" && before.length > 0) {
      const last = before[before.length - 1];
      if (last === "support" || last === "maintenance"
          || PROFESSIONAL_HEAD_TOKENS.has(last)) {
        return servicesIntermediateQualifies(last, before.slice(0, -1));
      }
      // Repeated tail: the inner "services" must itself qualify
      // ("premium support services services" refuses, "technical
      // support services services" passes).
      if (last === "services") {
        return qualifyingModifier("services", before.slice(0, -1));
      }
      if (CONTAINER_SERVICES_HEADS.has(last)
          || WEAK_SERVICES_HEADS.has(last)) {
        return intermediateServicesQualifies(last, before.slice(0, -1));
      }
      // A container/pricing head earlier in the prefix makes the
      // services phrase that container's adjunct noun ("premium
      // package consulting services" refuses as the single-tail
      // form does, repeated tail included via the recursion).
      if (before.slice(0, -1).some((t) => ["fee", "charge",
          "pricing", "payment", "billing", "bundle", "pack",
          "edition", "package", "agreement", "contract"]
          .includes(t))) return false;
    }
    // Audit 11 Z1: a container/access head in the modifier
    // chain of a support/maintenance/professional/services
    // head carries the same subject-structure requirement as
    // the trailing-services form ("bronze/vip plan support/
    // management/maintenance services" refuse; "training/
    // business/meal plan support services" pass).
    // Examination heads take a container phrase as subject
    // ("seat plan analysis", "credit pack documentation").
    if (!["analysis", "architecture", "documentation",
        "strategy", "study"].includes(head)) {
      const containerAt = before.findIndex((t) =>
        CONTAINER_SERVICES_HEADS.has(t));
      if (containerAt > 0
          && !hasSubjectStructure(
            before.slice(0, containerAt), before[containerAt])) {
        return false;
      }
    }
    const qualifiers = before.filter((t) => {
      // A trailing services/service token is a tail, never a
      // subject modifier ("premium services support" refuses).
      if (["service", "services"].includes(t)) return false;
      // A cadence alone never qualifies a services/professional
      // head ("semimonthly services/management services"
      // refuse); a cadence subject of support/maintenance
      // work passes unless it is a known sale cadence
      // ("nightly support services" passes, "monthly support
      // services" refuses).
      if (isCadenceToken(t)
          && head !== "maintenance"
          && !(head === "support"
            && !NON_QUALIFYING_MODIFIERS.has(t)
            && !["weekly", "daily", "hourly"].includes(t))) {
        return false;
      }
      if (NON_QUALIFYING_MODIFIERS.has(t) || /^x?\d+$/.test(t)
          || ["provide", "give", "supply", "register", "invite",
            "authorize", "enroll", "add", "open", "grant", "issue",
            "assign", "activate", "provision", "sell", "buy",
            "purchase"].includes(t)) return false;
      if (head === "service") {
        return ["managed", "advisory", "business", "data"].includes(t);
      }
      if (head === "support" || head === "maintenance") {
        return !["seat", "access", "subscription", "membership",
          "hosting", "saas", "license", "licensing", "billing"]
          .includes(t);
      }
      if (head === "services") {
        return !["seat", "access", "subscription", "membership",
          "hosting", "saas", "license", "licensing", "billing",
          "cloud", "software", "platform", "usage", "compute",
          "login", "renewal", "bandwidth", "egress", "overage",
          "storage", "trueup"].includes(t);
      }
      if (ARTIFACT_SUBJECT_HEADS.has(head)) {
        if (ARTIFACT_SUBJECT_TOKENS.has(t)) return false;
        // Creating/entering users/members provisions accounts;
        // user/customer success/response/advice stays subject work.
        if (["creation", "entry"].includes(head)
            && ["user", "member", "employee", "student", "staff",
              "team", "group"].includes(t)) return false;
        return true;
      }
      if (head === "processing") {
        return !["seat", "subscription", "membership"].includes(t);
      }
      return true;
    });
    if (qualifiers.length === 0) return false;
    // Weak-qualifier guard (Audit 9 X2, see HARD_SALE_MODIFIERS):
    // only container/pricing/professional/weak/artifact tokens
    // qualifying the head beside a hard sale modifier is the
    // sale wearing the head; a subject modifier, or a lone
    // artifact subject of a professional/maintenance head (and
    // the pinned software-support subject), still qualifies.
    const weakQualifier = (t) => CONTAINER_SERVICES_HEADS.has(t)
      || PROFESSIONAL_HEAD_TOKENS.has(t)
      || HARD_SALE_MODIFIERS.has(t)
      || ["support", "maintenance", "work", "session", "visit",
        "job", "enterprise", "business", "team", "school",
        "district", "company", "basic", "standard", "advanced",
        "plus", "user", "member",
        // Audit 10: tier words (not audience words — "family/
        // corporate support services" stay subject work),
        // cadences, and more/capacity synonyms qualify nothing
        // alone beside a hard sale modifier.
        "gold", "silver", "platinum", "elite", "ultimate",
        "unlimited", "annually", "biweekly", "fortnightly",
        "bimonthly", "semiannual", "semiannually", "increase",
        "increment", "uplift", "extra", "more", "allotment",
        "headroom", "throughput", "concurrency", "instance",
        "workspace"].includes(t);
    // Examination/deliverable professional heads take a
    // container phrase as their subject ("seat plan analysis",
    // "credit pack analysis", "premium package documentation").
    if (before.some((t) => HARD_SALE_MODIFIERS.has(t))
        && !["analysis", "architecture", "documentation",
          "strategy", "study"].includes(head)
        && qualifiers.every(weakQualifier)
        && !(qualifiers.length === 1
          // The lone-subject exception is lone in fact: another
          // hard sale token beside it ("corporate access
          // support") is the sale wearing the head.
          && before.every((t) => t === qualifiers[0]
            || !HARD_SALE_MODIFIERS.has(t))
          && ((PROFESSIONAL_HEAD_TOKENS.has(head)
              || head === "maintenance")
            && ARTIFACT_SUBJECT_QUALIFIERS.has(qualifiers[0])
            // Cadence maintenance is scoped work ("weekly/daily/
            // hourly maintenance", like monthly maintenance).
            || (head === "maintenance"
              && ["weekly", "daily", "hourly"].includes(qualifiers[0]))
            // Bare support head takes an artifact subject
            // ("cloud/platform/software support"); the services
            // tail form still refuses via the intermediate
            // services-sale guard ("cloud support services").
            || (head === "support"
              && ARTIFACT_SUBJECT_QUALIFIERS.has(qualifiers[0]))))) {
      return false;
    }
    return true;
  }
  const professionalAfterOk = (head, after) => {
    if (after.length === 0 || afterHeadOk(after)) return true;
    let rest = after;
    if (["service", "services", "support"].includes(rest[0])
        && head !== "support" && head !== "services"
        && head !== "service") {
      rest = rest.slice(1);
      if (rest.length === 0 || afterHeadOk(rest)) return true;
    }
    const tailHead = rest[0];
    if (tailHead === "account") return false;
    if (["agreement", "contract"].includes(tailHead)) {
      return head === "maintenance" && afterHeadOk(rest.slice(1));
    }
    if (tailHead === "plan"
        && ["support", "services", "service"].includes(head)) {
      return false;
    }
    if (CONTAINER_HEAD_TOKENS.has(tailHead)
        || PRICING_HEAD_TOKENS.has(tailHead)
        || ["session", "work", "visit", "hour", "plan"]
          .includes(tailHead)) {
      return afterHeadOk(rest.slice(1));
    }
    return false;
  };
  for (let i = 0; i < tokens.length; i++) {
    const head = tokens[i];
    if (!PROFESSIONAL_HEAD_TOKENS.has(head)
        && !["support", "services", "service", "maintenance"]
          .includes(head)) continue;
    if (beforeHasConjunction(i)) continue;
    const before = tokens.slice(0, i);
    if (before.some((t) => ["levy", "register", "invite",
        "authorize", "enroll"].includes(t))) continue;
    // A head inside a for/to adjunct or after a pricing head is
    // the adjunct's noun, not the line's service structure
    // ("consulting fee for premium support" refuses by the
    // adjunct guard; the support head there must not rescue it).
    if (before.some((t) => ["for", "to"].includes(t))) continue;
    // A repeated "services" tail is judged by the recursion in
    // qualifyingModifier, which applies this same guard to the
    // inner services phrase ("training package services
    // services" passes, "premium package consulting services
    // services" refuses).
    if (before.slice(0, -1).some((t) => ["fee", "charge",
        "pricing", "payment", "billing", "bundle", "pack",
        "edition", "package", "agreement", "contract"]
        .includes(t))
        && !(head === "services" && tokens[i - 1] === "services")) {
      continue;
    }
    if (!qualifyingModifier(head, before)) continue;
    if (professionalAfterOk(head, tokens.slice(i + 1))) return true;
  }

  // Scoped maintenance: "monthly maintenance agreement/plan/fee",
  // "maintenance visit", "server maintenance" (compound modifier).
  // Other sale words ("subscription maintenance agreement") refuse.
  const maintenanceContainerAt = tokens.findIndex((t) =>
    CONTAINER_SERVICES_HEADS.has(t));
  if (has("maintenance")
      && !beforeHasConjunction(tokens.indexOf("maintenance") + 1)
      // Audit 11 Z1: scoped maintenance never rescues a
      // container form with no subject structure ("student
      // plan maintenance services" refuses; "maintenance
      // package services", "monthly maintenance package" pass
      // on maintenance itself).
      && !(maintenanceContainerAt >= 0
        && !hasSubjectStructure(
          tokens.slice(0, maintenanceContainerAt),
          tokens[maintenanceContainerAt]))) {
    const phraseIndexes = hardwarePhraseIndexes(tokens);
    const others = tokens.filter((t, i) => ![
      "maintenance", "monthly", "annual", "yearly", "quarterly",
      "annually", "biweekly", "fortnightly", "bimonthly",
      "semiannual", "semiannually",
      "agreement", "plan", "visit", "service", "services", "fee", "scoped",
      "package", "bundle", "pack", "edition", "option", "program",
      "cost", "bill", "total", "amount", "contract",
      "customer", "owned", "on", "site", "onsite", "platform",
      "concord", "support", "for", "the", "a", "an", "system",
      "team", "staff", "user", "member", "remote", "technical", "general",
      "employee", "student", "classroom", "department", "organization",
      "org", "client", "business", "enterprise", "school", "district",
      "company", "group", "vendor", "partner",
    ].includes(t) && !HARDWARE_TOKENS.has(t) && !phraseIndexes.has(i)
      && !/^x?\d+$/.test(t) && t !== "month" && t !== "s");
    if (others.length === 0) return true;
  }

  // Deliverable plans: "migration plan", "project plan and training
  // plan" — every plan modifier is a work product, no sale modifier.
  // Audit 9 X1: the adjunct/conjunction artifact guard applies
  // through the plan head too ("training plan for quota",
  // "project plan and quota", "training plan quota" refuse;
  // "training plan for team", "training plan services" pass).
  if (has("plan") && !appendedSaleTail(tokens)
      && !bareArtifactTailAfter("plan")) {
    const deliverable = new Set(["migration", "project", "training",
      "implementation", "deployment", "integration", "configuration",
      "installation", "audit", "consulting", "floor", "design",
      "rollout", "transition", "onboarding", "maintenance",
      "development", "engineering", "writing", "marketing",
      "branding", "travel", "work", "lesson", "curriculum"]);
    const planIndexes = tokens.map((t, i) => (t === "plan" ? i : -1)).filter((i) => i >= 0);
    if (planIndexes.every((i) => deliverable.has(tokens[i - 1]))
        && !tokens.some((t) => ["monthly", "annual", "recurring",
          "annually", "biweekly", "fortnightly", "bimonthly",
          "semiannual", "semiannually", "fee",
          "subscription", "membership", "access", "hosting", "saas",
          "seat", "user", "member", "premium", "pro", "platform",
          "concord", "pricing", "payment"].includes(t))) {
      return true;
    }
  }

  // Service-head compound: head noun with a modifier chain before it
  // and only adjuncts after it ("training for new staff").
  const adjunctTokens = new Set(["for", "on", "with", "the", "a", "an",
    "new", "customer", "owned", "staff", "team", "system", "data",
    "scoped", "service", "month", "site", "onsite", "box",
    "employee", "student", "classroom", "group", "client", "vendor",
    "partner", "department", "organization", "org", "business",
    "company", "school", "district", "user", "member", "remote",
    "online", "half", "day", "hour", "session", "work", "visit",
    "support", "technical", "general", "professional",
    "platform", "concord", "crew"]);
  const provisioningHeads = new Set(["installation", "configuration",
    "deployment", "implementation", "integration", "setup"]);
  for (let i = 0; i < tokens.length; i++) {
    const head = tokens[i];
    const isSetupHead = head === "setup"
      && tokens.slice(0, i).some((t) => ["appointment", "onboarding"].includes(t)
        || (t === "owned" && tokens.includes("customer")));
    if (!SERVICE_HEAD_TOKENS.has(head) && !isSetupHead) continue;
    if (beforeHasConjunction(i)) continue;
    const after = tokens.slice(i + 1);
    if (!after.every((t) => adjunctTokens.has(t) || SERVICE_HEAD_TOKENS.has(t)
        || HARDWARE_TOKENS.has(t) || /^x?\d+$/.test(t))) continue;
    const before = tokens.slice(0, i);
    if (before.some((t) => ["levy", "register", "invite",
        "authorize", "enroll"].includes(t))) continue;
    // Audit 11 Z3: a service head never rescues an appended
    // adjunct noun with no service structure ("onboarding
    // for node/surplus" refuse; "onboarding for new hires/
    // capacity planning/software", "training for new staff"
    // pass), and a bare node after the head is the sale unit
    // ("onboarding node" refuses).
    if (["for", "to", "on", "with"].includes(after[0])) {
      const tail = after.slice(1);
      const audienceTail = tail.length > 0 && tail.every((t) =>
        ["software", "seat", "user", "member"].includes(t)
        || BENEFICIARY_TOKENS.has(t));
      if (!audienceTail && adjunctHasSaleArtifact(tail)) continue;
    }
    if (after.includes("node")
        && !after.some((t) => ["customer", "owned"].includes(t))) {
      continue;
    }
    if (ADVISORY_HEAD_TOKENS.has(head)) return true;
    // Labor/visit/appointment heads: hardware/platform/access-control
    // modifiers pass; subscription/plan/fee/hosting modifiers are a
    // sale wearing a labor word.
    if (before.some((t) => ["subscription", "membership", "saas",
      "hosting", "plan", "fee", "charge", "license", "licensing",
      "billing", "renewal", "pricing", "rate", "price", "payment",
    ].includes(t))) continue;
    // Onboarding a tier/seat/access sale is provisioning, not a
    // scoped service ("premium onboarding", "seat onboarding");
    // user/team/platform onboarding stays scoped.
    if (head === "onboarding" && (hasSaleAccess(before)
        || before.some((t) => ["seat", "premium", "pro", "account",
          "credential", "entitlement"].includes(t)))) continue;
    // Provisioning heads (Audit 4 S1): "platform access
    // installation" / "SaaS deployment" provision a sale; the same
    // head on customer-owned/physical hardware or access-control
    // is genuine labor. A later advisory head still passes
    // ("platform implementation consulting").
    if (provisioningHeads.has(head) && !isSetupHead) {
      const physical = (tokens.includes("customer") && tokens.includes("owned"))
        || hasHardware(tokens) || tokens.includes("box");
      if (hasSaleAccess(before) || before.some((t) => [
        "seat", "user", "member", "premium", "pro", "login",
      ].includes(t))) continue;
      if (!physical && before.some((t) => [
        "platform", "concord", "cloud", "software",
      ].includes(t))) continue;
    }
    return true;
  }
  // Weak work heads (Audit 6 U1): work/job/project/session and
  // scoped support work are quotable labor only with no sale/
  // access/seat/platform/recurring modifier ("support work",
  // "technical support session", "project work", bare "job" pass;
  // "access work", "monthly support", "platform session" refuse).
  // A genuine service modifier before session/work already passed
  // above ("photography session", "design work").
  const weakHeadGuard = new Set([
    "seat", "subscription", "membership", "license", "licensing",
    "hosting", "saas", "platform", "concord", "cloud", "software",
    "premium", "pro", "tier", "login", "credential", "entitlement",
    "account", "pass", "voucher", "token", "key", "code", "card",
    "slot", "levy", "bundle", "pack", "edition", "package",
    "program", "plan", "fee", "charge", "pricing", "rate", "price",
    "payment", "billing", "renewal", "monthly", "annual", "yearly",
    "quarterly", "recurring", "annually", "biweekly",
    "fortnightly", "bimonthly", "semiannual", "semiannually",
    "usage", "consumption", "rent",
    "lease", "retainer", "minimum", "spend", "expense", "outlay",
  ]);
  for (let i = 0; i < tokens.length; i++) {
    const head = tokens[i];
    const isWorkHead = ["work", "job", "project", "session"].includes(head)
      || /^job\d+$/.test(head);
    const isSupportWork = head === "support"
      && ["work", "visit", "session", "labor", "labour"].includes(tokens[i + 1]);
    if (!isWorkHead && !isSupportWork) continue;
    if (beforeHasConjunction(i)) continue;
    const before = tokens.slice(0, i);
    if (hasSaleAccess(before)
        || before.some((t) => weakHeadGuard.has(t))) continue;
    const after = tokens.slice(isSupportWork ? i + 2 : i + 1);
    if (!after.every((t) => adjunctTokens.has(t)
        || SERVICE_HEAD_TOKENS.has(t) || HARDWARE_TOKENS.has(t)
        || /^x?\d+$/.test(t))) continue;
    return true;
  }
  // Travel expense heads and bare scoped/professional service:
  // "travel", "mileage", "lodging", "airfare", "professional
  // services", "scoped service" pass; a sale/recurring modifier
  // ("monthly service", "platform travel") does not.
  // Audit 9 X1: the adjunct/conjunction artifact guard applies
  // through the travel head too ("travel for/and quota",
  // "mileage for upgrade", "travel quota" refuse; "travel for
  // team" passes).
  if (tokens.some((t) => ["travel", "mileage", "lodging",
      "airfare", "accommodation", "diem"].includes(t))
      && !hasSaleAccess(tokens)
      && !appendedSaleTail(tokens)
      && !["travel", "mileage", "lodging", "airfare",
        "accommodation", "diem"].some(bareArtifactTailAfter)
      && !tokens.some((t) => weakHeadGuard.has(t)
        || ["bundle", "pack", "edition", "option", "program",
          "account", "credential", "entitlement"].includes(t))) {
    return true;
  }
  if ((has("service") || has("services"))
      // A repeated services tail is not scoped structure
      // ("services services" refuses; the recursion in
      // qualifyingModifier judges genuine repeated tails).
      && tokens.filter((t) => ["service", "services"]
        .includes(t)).length === 1
      && tokens.every((t) => ["service", "services",
      "professional", "scoped", "general", "technical", "support",
      "customer", "owned", "remote", "onsite", "on", "site",
    ].includes(t))
      && !(has("support") && tokens.length > 1
        && !has("scoped") && !has("professional"))) {
    return true;
  }
  // Onboarding is a scoped service ("free onboarding", "user/team/
  // platform onboarding"); seat/tier/plan onboarding is a sale.
  // Audit 9 X1: the adjunct/conjunction artifact guard applies
  // through the onboarding head exactly as through training/
  // design/consulting — this fallback never rescues an appended
  // artifact ("onboarding package for quota", "onboarding for/
  // and upgrade", "onboarding quota" refuse), while subject
  // adjuncts pass ("onboarding for new hires", "onboarding for
  // capacity planning", "onboarding and upgrade consulting").
  if (has("onboarding") && !hasSaleAccess(tokens)
      && !appendedSaleTail(tokens)
      && !bareArtifactTailAfter("onboarding")
      && !tokens.some((t) => ["subscription", "membership", "plan",
        "fee", "charge", "license", "licensing", "billing", "hosting",
        "saas", "seat", "premium", "pro", "pricing", "payment",
        "account", "credential", "entitlement", "pass", "voucher",
        "token", "key", "code", "card", "slot", "levy", "rent",
        "lease", "rental", "retainer", "minimum", "spend", "expense",
        "outlay", "consumption", "tariff",
      ].includes(t))) return true;
  return false;
}

// Subscription/access/hosting sale shapes on normalized tokens.
// Only consulted when the line has no genuine service structure.
function isSubscriptionSale(tokens) {
  const has = (t) => tokens.includes(t);
  const adjacent = (a, b) => tokens.some((t, i) => t === a && tokens[i + 1] === b);
  const anyAdjacent = (as, bs) => as.some((a) => bs.some((b) => adjacent(a, b)));
  const recurring = ["monthly", "annual", "yearly", "quarterly", "recurring",
    "annually", "biweekly", "fortnightly", "bimonthly",
    "semiannual", "semiannually"];

  if (["subscription", "subscribe", "subscribed", "subscriber",
    "membership", "saas", "hosting", "licensing", "license", "renewal"]
    .some(has)) return true;
  if (adjacent("auto", "renew") || has("renewing")) return true;
  // Hardware naming is not a subscription sale ("Surface Pro",
  // "MacBook Pro" carry a tier word): the hardware check refuses
  // it at amount > 0 and a zero pass-through passes. Recurring/
  // pricing/plan words beside hardware stay a sale.
  if (hasHardware(tokens) && !recurring.some(has)
      && !tokens.some((t) => ["pricing", "rate", "price", "payment",
        "billing", "fee", "charge", "plan", "agreement", "bundle",
        "pack", "edition", "option", "package", "program", "cost",
        "bill", "dues", "total", "amount", "credit", "metered",
        "provisioning", "activation"].includes(t))) {
    return false;
  }
  // Head-noun analysis (Audit 4 S1): strip adjunct prepositional
  // phrases ("access for the team", "access to Concord"), leading/
  // trailing quantifiers ("10 seats", "seats x10") and trailing
  // recurring periods ("software monthly", "users monthly"); the
  // remaining head is the thing sold. Access/seat/user/member/plan/
  // premium/pro/platform/software/pricing/payment as that head
  // refuses — a service-head compound already passed above, so
  // these tokens here are not modifiers of a genuine service.
  let core = tokens.slice();
  const adjunctAt = core.findIndex((t, i) => i > 0
    && ["for", "to"].includes(t));
  if (adjunctAt > 0) core = core.slice(0, adjunctAt);
  // Quantifiers in every plain form: "10 seats", "seats x10",
  // "seats x 10", "10 x seats", "seat count 10", "seat count".
  const isQuantifier = (t) => /^x?\d+$/.test(t) || /^\d+x$/.test(t)
    || t === "x" || t === "count";
  while (core.length > 1 && isQuantifier(core[0])) core = core.slice(1);
  while (core.length > 1 && (isQuantifier(core[core.length - 1])
      || [...recurring, "month", "year"].includes(core[core.length - 1])
      || (core[core.length - 1] === "per"))) {
    core = core.slice(0, -1);
  }
  const head = core[core.length - 1];
  const saleHeads = ["access", "seat", "user", "member", "plan",
    "premium", "pro", "platform", "concord", "cloud", "software",
    "pricing", "login", "tier"];
  if (saleHeads.includes(head)
      && !(head === "access" && adjacent("access", "control"))) return true;
  // Container/pricing heads (Audit 5 T1/T3): refuse with a sale/
  // recurring/usage modifier anywhere before the head ("access
  // bundle", "seat pack", "team edition", "school package",
  // "monthly cost", "platform bill", "compute credits", "usage
  // billing") or bare with no modifier at all ("bundle", "cost",
  // "credits" — refuse named, never a quotable line). A genuine
  // service modifier already passed as service structure above
  // ("Team training package", "Annual audit fee"); a work/travel
  // modifier is the price of that work ("travel cost", "project
  // total", "hourly rate").
  const bareHeads = new Set(["bundle", "pack", "edition", "option",
    "package", "program", "kit", ...PRICING_HEAD_TOKENS]);
  if ((CONTAINER_HEAD_TOKENS.has(head) || PRICING_HEAD_TOKENS.has(head))
      && ((core.length === 1 && bareHeads.has(head))
        || core.slice(0, -1).some((t) => SALE_MODIFIER_TOKENS.has(t)))) {
    return true;
  }
  // Access artifacts as the thing sold, bare or sale-modified
  // ("accounts", "credentials for team", "entitlements", "team
  // accounts", "access rights", "seat count" via quantifier
  // stripping above). A service word does not turn an artifact
  // into a service.
  if (["account", "credential", "entitlement"].includes(head)
      && (core.length === 1
        || core.slice(0, -1).some((t) => SALE_MODIFIER_TOKENS.has(t)))) {
    return true;
  }
  if (["right", "count"].includes(head)
      && core.slice(0, -1).some((t) => SALE_MODIFIER_TOKENS.has(t))) {
    return true;
  }
  // Provisioning/activation nouns (Audit 5 T1): "access/seat/user/
  // platform/account/login provisioning", "seat activation", bare
  // "provisioning"/"activation" refuse; a genuine service directly
  // before the noun ("maintenance activation") is scoped work.
  // Creation/opening/enrollment of a sale artifact is the same
  // class ("account creation"); bare creation is content work.
  if (["provisioning", "activation"].includes(head)
      && !GENUINE_SERVICE_TOKENS.has(core[core.length - 2])) return true;
  if (["creation", "opening", "enrollment"].includes(head)
      && core.slice(0, -1).some((t) => SALE_MODIFIER_TOKENS.has(t))
      && !GENUINE_SERVICE_TOKENS.has(core[core.length - 2])) return true;
  // Metered/per-period/pay-recurring pricing (Audit 5 T1):
  // "metered billing/usage", "cost per month", "per month", "pay
  // monthly" refuse; per-unit pricing of a genuine service
  // ("consulting fee per month", "training per seat") already
  // passed as service structure.
  if (has("metered")) return true;
  if (anyAdjacent(["per"], ["month", "year", "quarter", "annum",
    "fortnight", "seat", "user",
    "member", "usage", "access", "compute", "platform"])) return true;
  if (anyAdjacent(["pay"], recurring) || anyAdjacent(recurring, ["pay"])) {
    return true;
  }
  // Provisioning verbs with a sale-artifact object (Audit 5 T1):
  // "provision/activate/add/create/open accounts/seats/users/
  // access", "enable/grant access", "issue credentials", "assign
  // seats". A genuine service object ("create training package",
  // "add team training") already passed or passes by its head.
  const provisioningVerbAt = tokens.findIndex((t) => [
    "provision", "activate", "add", "create", "open", "enable",
    "grant", "issue", "assign", "enroll", "install", "configure",
    "setup", "deploy", "implement", "integrate",
  ].includes(t));
  if (provisioningVerbAt >= 0) {
    const object = tokens.slice(provisioningVerbAt + 1);
    if (!object.some((t) => GENUINE_SERVICE_TOKENS.has(t))
        && object.some((t) => ["account", "seat", "user", "member",
          "team", "access", "login", "credential", "entitlement",
          "right", "platform", "premium", "pro", "school", "district",
          "company", "bundle", "pack", "edition", "option", "package",
          "program", "tier", "plan", "subscription", "membership",
        ].includes(t))) return true;
  }
  // Setup/onboarding of a sale noun ("access setup", "seat
  // onboarding"); platform/Box/user onboarding already passed as
  // service structure or stays a scoped setup service.
  if (["setup", "onboarding"].includes(head)
      && (hasSaleAccess(core) || core.some((t) => [
        "seat", "premium", "pro",
      ].includes(t)))) return true;
  // Provisioning head with a sale modifier that service structure
  // already refused ("access configuration", "platform
  // installation"): provisioning the sale, not labor on hardware.
  if (["installation", "configuration", "deployment",
      "implementation", "integration"].includes(head)
      && (hasSaleAccess(core) || core.slice(0, -1).some((t) => [
        "seat", "user", "member", "premium", "pro", "platform",
        "concord", "cloud", "software", "login",
      ].includes(t)))) return true;
  // Usage sold by the platform ("platform usage", "compute usage");
  // usage as a modifier of a deliverable ("usage report") passes.
  if (head === "usage" && core.some((t) => ["platform", "concord",
      "cloud", "software", "compute", "api"].includes(t))) return true;
  // Storage sold as hosting ("cloud storage", "platform storage");
  // a storage array is hardware above, storage labor/training
  // already passed as service structure.
  if (head === "storage" && core.slice(0, -1).some((t) =>
    SALE_MODIFIER_TOKENS.has(t))) return true;
  if (adjacent("software", "service") || adjacent("software", "services")
      || adjacent("platform", "services")
      || (adjacent("platform", "service") && has("as"))) return true;
  // Access as the thing sold (access-control / accessibility pass:
  // "control" after access, or the distinct accessibility token).
  // Adjunct forms are the same sale with punctuation between the
  // tokens ("access: team", "access (team)", "access / team",
  // "access team"); access modifying a genuine service head
  // ("access training", "access audit consulting") already passed.
  if (hasSaleAccess(tokens)) {
    const i = tokens.findIndex((t, j) => t === "access"
      && tokens[j + 1] !== "control");
    const before = tokens[i - 1], after = tokens[i + 1];
    if (["cloud", "hosted", "login", "platform", "concord", "member",
        "only", "remote", "user", "team", "premium", "pro", "seat",
        "service", "services", "support", "customer", "school", "district",
        "company", "business", "enterprise", "staff", "employee",
        "compute", "usage", "metered", ...recurring].includes(before)
      || ["fee", "plan", "charge", "license", "agreement", "service", "services",
        "subscription", "package", "account", "tier", "setup",
        "team", "user", "seat", "member", "school", "district",
        "company", "business", "enterprise", "staff", "employee",
        "premium", "pro", "platform", "concord", "cloud", "software",
        "login", "right", "entitlement", "credential", "count",
        "bundle", "pack", "edition", "option", "program", "cost",
        "bill", "dues", "total", "amount", "credit", "provisioning",
        "activation", "creation", ...recurring].includes(after)
      || after === undefined) return true;
  }
  if (adjacent("member", "only")) return true;
  // Plan/fee/charge/agreement/billing sold with a sale modifier.
  if (anyAdjacent(["support", "premium", "team", "pro", "hosting",
    "platform", "concord", "service", "services", "access", "seat", "user",
    "member", "membership", "subscription", "saas", "cloud",
    "billing", "enterprise", "business", "starter", "growth",
    "scale", "plus", "standard", "advanced", ...recurring], ["plan"])) return true;
  if (adjacent("plan", "for") && has("concord")) return true;
  if (anyAdjacent(["access", "platform", "concord", "licensing",
    "license", "renewal", "membership", "subscription", "seat",
    "user", "hosting", "support", "service", "services", "cloud", "saas",
    "member", "usage", "software", "premium", "pro", ...recurring],
    ["fee", "charge", "pricing", "rate", "price", "payment"])) return true;
  if (tokens.length === 1 && ["fee", "charge"].includes(tokens[0])) return true;
  if (anyAdjacent(["support", "access", "platform", "subscription",
    "membership", "hosting", "licensing", "seat", "user", "cloud",
    "saas"], ["agreement"])) return true;
  if ((adjacent("service", "agreement") || adjacent("services", "agreement"))
      && recurring.some(has)) return true;
  if (anyAdjacent([...recurring, "platform", "concord", "subscription",
    "access", "usage", "software", "seat", "user", "member"],
    ["billing"]) || adjacent("billing", "plan")
    || adjacent("billing", "fee")) return true;
  // Recurring period + sale noun ("users monthly", "Concord Pro
  // monthly", "service agreement monthly", "monthly support").
  // Monthly maintenance/training/consulting already passed as
  // service structure above.
  if (recurring.some(has) && tokens.some((t) => [
    "fee", "charge", "plan", "access", "license", "membership",
    "subscription", "platform", "concord", "billing", "hosting",
    "support", "service", "services", "seat", "user", "member", "pro",
    "premium", "team", "agreement", "saas", "software", "pricing",
    "rate", "price", "payment", "usage", "cloud", "login",
    "bundle", "pack", "edition", "option", "package", "program",
    "cost", "bill", "dues", "total", "amount", "credit", "metered",
    "provisioning", "activation", "account", "credential",
    "entitlement", "school", "district", "company", "compute",
  ].includes(t))) return true;
  // Seat/user/member licensing/pricing/container shapes.
  if (["seat", "user", "member"].some(has) && tokens.some((t) => [
    "license", "fee", "plan", "access", "charge", "subscription",
    "pricing", "rate", "price", "payment", "billing", "based",
    "bundle", "pack", "edition", "option", "package", "program",
    "cost", "bill", "dues", "total", "amount", "credit", "metered",
    "provisioning", "activation", "account", "credential",
    "entitlement", ...recurring,
  ].includes(t))) return true;
  // Platform/Concord/tier/cloud sold as access/service/hosting or
  // a container/pricing head.
  if (anyAdjacent(["platform", "concord"], ["fee", "access", "plan",
    "license", "membership", "subscription", "pro", "premium",
    "hosting", "service", "services", "charge", "billing", "bundle", "pack",
    "edition", "option", "package", "program", "cost", "bill",
    "dues", "total", "amount", "credit", "provisioning",
    "activation", ...recurring])) return true;
  if (anyAdjacent(["pro", "premium", "team", "enterprise", "business",
    "starter", "school", "district", "company"], ["plan", "access",
    "fee", "subscription", "membership", "bundle", "pack", "edition",
    "option", "package", "program", "cost", "bill", "dues", "total",
    "amount", "credit", "provisioning", "activation",
    ...recurring])) return true;
  if (anyAdjacent(["cloud", "hosted", "login"], ["access", "plan",
    "hosting", "service", "services", "fee", "platform", "bundle", "pack",
    "edition", "option", "package", "program", "cost", "bill",
    "credit", "provisioning", "activation", ...recurring])) return true;
  if (anyAdjacent(["support"], ["plan", "agreement", "fee", "charge",
    "subscription", "access", "bundle", "pack", "edition", "option",
    "package", "program", "cost", "bill", "dues", "total", "amount",
    "credit", ...recurring])) return true;
  if (anyAdjacent(["service", "services"], ["plan", "fee", "charge", "access",
    "subscription", "hosting", "billing", "bundle", "pack",
    "edition", "option", "package", "program", "cost", "bill",
    "dues", "total", "amount", "credit", ...recurring])) return true;
  return false;
}

function validateLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return fail("lines_required");
  for (const line of lines) {
    if (!line || typeof line.description !== "string" || !line.description.trim()) {
      return fail("line_description_required");
    }
    if (containsTaxIdValue(line.description)) return fail("tax_id_not_accepted_here");
    const kind = typeof line.kind === "string" ? line.kind.toLowerCase() : "";
    const kindTokens = descriptionTokens(kind);
    if (kindTokens.some((t) => ["subscription", "membership", "platform",
      "access", "seat", "user", "member", "premium", "pro", "license",
      "licensing", "saas", "recurring", "hosting", "billing", "plan",
      "fee", "pricing", "rate", "payment", "software"].includes(t))) {
      return fail("concord_subscription_not_offered", {
        message: "No recurring Concord subscription for individuals or the business OS (§I).",
      });
    }
    if (hasHardware(kindTokens)) {
      return fail("hardware_customer_owned_excluded", {
        message: "Hardware is customer-owned and excluded from Concord's total; name it as a zero pass-through via a Box quote.",
      });
    }
    if (!MANUAL_LINE_KINDS.includes(kind)) {
      return fail("invalid_line_kind", { kinds: MANUAL_LINE_KINDS });
    }
    if (!isCents(line.amountCents)) return fail("line_amount_must_be_integer_cents");
    const tokens = descriptionTokens(line.description);
    if (!hasServiceStructure(tokens)) {
      if (isSubscriptionSale(tokens)) {
        return fail("concord_subscription_not_offered", {
          message: "No recurring Concord subscription for individuals or the business OS (§I); maintenance is a scoped service agreement.",
        });
      }
      // Hardware nouns in ANY manual kind at amount > 0 refuse
      // without genuine labor structure; zero pass-through passes.
      if (line.amountCents > 0 && hasHardware(tokens)) {
        return fail("hardware_customer_owned_excluded", {
          message: "Hardware is customer-owned and excluded from Concord's total; labor to install it is quotable.",
        });
      }
      // Audit 6 U1 default-deny: an amount > 0 manual line with no
      // genuine service structure refuses named, whatever noun it
      // uses — plain synonyms and novel euphemisms alike. Zero-
      // amount pass-through lines still pass.
      if (line.amountCents > 0) {
        return fail("manual_line_service_structure_required", {
          message: "A paid manual line must name genuine service work (a service head such as consulting/training/design/labor/maintenance/appointment, verb-led labor, or travel/project pricing); access, seats, bundles, per-person or recurring pricing, account provisioning, and hardware are not quotable in Concord's total.",
        });
      }
    }
    if (line.excludedFromTotal && line.amountCents !== 0) {
      return fail("excluded_line_must_be_zero_in_total");
    }
  }
  return { ok: true };
}

function milestonesFor(totalCents) {
  const [a] = BOX_CATALOG.milestoneSplit;
  const first = Math.round(totalCents * a);
  return [
    { milestone: 1, label: "on_acceptance", amountCents: first },
    { milestone: 2, label: "on_completion", amountCents: totalCents - first },
  ];
}

function shapeQuote(row) {
  if (!row) return null;
  return {
    id: row.id, orgId: row.org_id, kind: row.kind, status: row.status,
    lines: scrubTaxIdDeep(parse(row.lines_json, [])), totalCents: row.total_cents,
    taxCents: row.tax_cents, taxBasis: scrubTaxIdValue(row.tax_basis),
    milestones: parse(row.milestones_json, []), terms: scrubTaxIdDeep(parse(row.terms_json, {})),
    billingMode: row.billing_mode, merchantOfRecord: row.merchant_of_record,
    chargeType: row.charge_type, createdBy: row.created_by,
    acceptedAt: row.accepted_at, installDate: row.install_date,
    warrantyUntil: row.warranty_until, policyVersion: row.policy_version,
    createdAt: row.created_at,
  };
}

function insertQuote(db, { org, actorId, kind, lines, terms, taxCents = 0, taxBasis = null }) {
  const totalCents = lines.reduce((s, l) => s + (l.excludedFromTotal ? 0 : l.amountCents), 0) + taxCents;
  const id = uid("quo");
  db.prepare(`INSERT INTO commercial_quotes
    (id, org_id, kind, status, lines_json, total_cents, tax_cents, tax_basis,
     milestones_json, terms_json, billing_mode, merchant_of_record, charge_type,
     created_by, policy_version, created_at)
    VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, org.id, kind, JSON.stringify(lines), totalCents, taxCents, taxBasis,
      JSON.stringify(milestonesFor(totalCents)), JSON.stringify(terms),
      org.billingMode, org.merchantOfRecord, org.chargeType, actorId,
      POLICY_VERSION, nowISO());
  return shapeQuote(db.prepare("SELECT * FROM commercial_quotes WHERE id = ?").get(id));
}

export function createQuote(db, { orgId, actorId, kind = "manual", lines, terms = {}, taxCents = 0, taxBasis = null } = {}) {
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (!["manual", "service", "custom"].includes(kind)) {
    return fail("invalid_quote_kind", { kinds: ["manual", "service", "custom"] });
  }
  if (containsTaxIdValue(terms) || containsTaxIdValue(taxBasis)
      || containsTaxIdValue(lines)) {
    return fail("tax_id_not_accepted_here");
  }
  const valid = validateLines(lines);
  if (!valid.ok) return valid;
  if (!isCents(taxCents)) return fail("tax_must_be_integer_cents");
  if (taxCents > 0 && !taxBasis) {
    return fail("tax_basis_required", {
      message: "Tax is never computed here; state the basis (jurisdiction/exemption register, Phase 4-2).",
    });
  }
  const quote = insertQuote(db, { org: access.org, actorId, kind, lines, terms, taxCents, taxBasis });
  return { ok: true, quote };
}

export function createBoxQuote(db, {
  orgId, actorId, includeInstall = false, includeNode = false,
  appointments = [], maintenanceMonths = 0,
} = {}) {
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  const lines = [];
  if (includeInstall) {
    lines.push({ kind: "box_install", description: "Concord Box install", amountCents: BOX_CATALOG.installCents });
  }
  if (includeNode) {
    lines.push({ kind: "box_personalized_node", description: "Personalized node setup", amountCents: BOX_CATALOG.personalizedNodeCents });
  }
  if (includeInstall || includeNode) {
    lines.push({
      kind: "hardware_pass_through",
      description: "Hardware: customer-owned, purchased by customer, excluded from Concord total (pass-through named, not billed)",
      amountCents: 0, excludedFromTotal: true, owner: "customer",
    });
  }
  for (const appt of appointments || []) {
    if (!appt?.scope || typeof appt.scope !== "string" || !appt.scope.trim()) {
      return fail("appointment_scope_required");
    }
    if (containsTaxIdValue(appt)) return fail("tax_id_not_accepted_here");
    if (!Number.isInteger(appt.minutes) || appt.minutes <= 0) return fail("appointment_minutes_required");
    if (appt.minutes > BOX_CATALOG.appointmentMaxMinutes) {
      return fail("appointment_over_scope_quote_separately", {
        maxMinutes: BOX_CATALOG.appointmentMaxMinutes,
        message: "Appointments are scoped to <=4h; larger/custom work is quoted separately.",
      });
    }
    lines.push({
      kind: "box_appointment", description: `Appointment (<=4h scoped): ${appt.scope}`,
      amountCents: BOX_CATALOG.appointmentCents, scope: appt.scope, minutes: appt.minutes,
    });
  }
  if (maintenanceMonths) {
    // Audit 3 R3: maintenance scope is capped at 36 months; an
    // uncapped 1,200-month quote is not a scoped service agreement.
    if (!Number.isInteger(maintenanceMonths) || maintenanceMonths < 0
        || maintenanceMonths > MAX_MAINTENANCE_MONTHS) {
      return fail("invalid_maintenance_months", { maxMaintenanceMonths: MAX_MAINTENANCE_MONTHS });
    }
    lines.push({
      kind: "box_maintenance", description: `Optional maintenance service agreement x${maintenanceMonths} month(s) (not a Concord platform subscription)`,
      amountCents: BOX_CATALOG.maintenanceMonthlyCents * maintenanceMonths,
      months: maintenanceMonths,
    });
  }
  if (lines.length === 0) return fail("box_quote_empty");
  const terms = {
    warrantyDays: BOX_CATALOG.warrantyDays, warrantyScope: BOX_CATALOG.warrantyScope,
    hardwareOwner: "customer", dataOwner: "customer",
    maintenance: {
      monthlyCents: BOX_CATALOG.maintenanceMonthlyCents,
      includedMinutesPerMonth: BOX_CATALOG.maintenanceIncludedMinutesPerMonth,
      bankCapMinutes: BOX_CATALOG.maintenanceBankCapMinutes,
      maxActiveRequests: BOX_CATALOG.maintenanceMaxActiveRequests,
      queueOrTemplateOnly: true, customDevelopmentQuotedSeparately: true,
    },
    concordSubscription: false,
    grossContractRevenueNote: "Box total is gross contract revenue consuming labor/support/warranty, not net profit (§G).",
  };
  const quote = insertQuote(db, { org: access.org, actorId, kind: "box", lines, terms });
  return { ok: true, quote };
}

function quoteRow(db, quoteId) {
  ensureCommercialTables(db);
  return db.prepare("SELECT * FROM commercial_quotes WHERE id = ?").get(quoteId) || null;
}

export function acceptQuote(db, { quoteId, actorId, installDate = null } = {}) {
  const row = quoteRow(db, quoteId);
  if (!row) return fail("quote_not_found");
  const access = requireOrgAccess(db, row.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (row.status === "accepted") return { ok: true, idempotent: true, quote: shapeQuote(row) };
  if (row.status !== "draft" && row.status !== "sent") return fail("quote_not_acceptable", { status: row.status });
  let warrantyUntil = null;
  if (installDate) {
    if (!validDateString(installDate)) return fail("invalid_install_date");
    const d = new Date(`${installDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + BOX_CATALOG.warrantyDays);
    warrantyUntil = d.toISOString().slice(0, 10);
  }
  let maintenanceAgreement = null;
  db.transaction(() => {
    db.prepare(`UPDATE commercial_quotes SET status = 'accepted', accepted_at = ?,
      install_date = ?, warranty_until = ? WHERE id = ?`)
      .run(nowISO(), installDate, warrantyUntil, quoteId);
    const lines = parse(row.lines_json, []);
    const maint = lines.find((l) => l.kind === "box_maintenance");
    if (maint) {
      const months = Math.min(MAX_MAINTENANCE_MONTHS,
        Number.isInteger(maint.months) && maint.months > 0 ? maint.months : 1);
      // Audit 3 R3: accepted is not paid — paidMonths starts at 0
      // and the agreement is not spendable until payment evidence
      // (net of reversals) covers the period. A backdated
      // self-reported install date cannot start the term before
      // agreement creation, so same-day catch-up is bounded by
      // elapsed time since creation; a future install date still
      // starts in its (future) period.
      const installPeriod = installDate ? installDate.slice(0, 7) : null;
      const creationPeriod = currentPeriodLabel();
      maintenanceAgreement = insertMaintenanceAgreement(db, row.org_id, quoteId, {
        termMonths: months, paidMonths: 0,
        startPeriod: installPeriod && installPeriod > creationPeriod
          ? installPeriod : creationPeriod,
      });
    }
  })();
  return {
    ok: true, quote: shapeQuote(quoteRow(db, quoteId)),
    maintenanceAgreement: maintenanceAgreement ? shapeAgreement(db, maintenanceAgreement) : null,
  };
}

function invoiceEvent(db, invoiceId, action, actor, details = {}) {
  db.prepare(`INSERT INTO commercial_invoice_events
    (id, invoice_id, action, actor, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(uid("cie"), invoiceId, action, actor, JSON.stringify(details), nowISO());
}

function paidCents(db, invoiceId) {
  const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'payment'
    THEN amount_cents ELSE -amount_cents END), 0) AS paid
    FROM commercial_payments WHERE invoice_id = ?`).get(invoiceId);
  return row.paid;
}

function shapeInvoice(db, row) {
  if (!row) return null;
  const paid = paidCents(db, row.id);
  const status = row.base_status === "void" ? "void"
    : paid >= row.total_cents ? "paid"
    : paid > 0 ? "partially_paid" : row.base_status;
  return {
    id: row.id, orgId: row.org_id, quoteId: row.quote_id, milestone: row.milestone,
    kind: row.kind, status, lines: scrubTaxIdDeep(parse(row.lines_json, [])),
    subtotalCents: row.subtotal_cents, taxCents: row.tax_cents,
    taxBasis: scrubTaxIdValue(row.tax_basis ?? null),
    totalCents: row.total_cents, amountPaidCents: paid,
    amountDueCents: row.total_cents - paid, currency: row.currency,
    billingMode: row.billing_mode, merchantOfRecord: row.merchant_of_record,
    chargeType: row.charge_type, fundsControl: row.funds_control,
    stripeShape: scrubTaxIdDeep(parse(row.stripe_shape_json, null)), dueAt: row.due_at,
    policyVersion: row.policy_version, createdAt: row.created_at,
  };
}

/** Generic invoice insert shared with enterprise/compute slices. */
export function insertInvoice(db, { org, actorId, kind, lines, taxCents = 0, taxBasis = null, quoteId = null, milestone = null, stripeShape = null, dueAt = null }) {
  const subtotalCents = lines.reduce((s, l) => s + (l.excludedFromTotal ? 0 : l.amountCents), 0);
  const id = uid("inv");
  db.prepare(`INSERT INTO commercial_invoices
    (id, org_id, quote_id, milestone, kind, base_status, lines_json,
     subtotal_cents, tax_cents, tax_basis, total_cents, billing_mode, merchant_of_record,
     charge_type, funds_control, stripe_shape_json, due_at, created_by,
     policy_version, created_at)
    VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, org.id, quoteId, milestone, kind, JSON.stringify(lines),
      subtotalCents, taxCents, taxBasis, subtotalCents + taxCents, org.billingMode,
      org.merchantOfRecord, org.chargeType, org.fundsControl,
      stripeShape ? JSON.stringify(stripeShape) : null, dueAt, actorId,
      POLICY_VERSION, nowISO());
  invoiceEvent(db, id, "created", actorId, { kind, quoteId, milestone });
  return shapeInvoice(db, db.prepare("SELECT * FROM commercial_invoices WHERE id = ?").get(id));
}

export function createInvoiceFromQuote(db, { quoteId, actorId, milestone = 1 } = {}) {
  const row = quoteRow(db, quoteId);
  if (!row) return fail("quote_not_found");
  const access = requireOrgAccess(db, row.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (row.status !== "accepted") return fail("quote_not_accepted", { status: row.status });
  const ms = parse(row.milestones_json, []).find((m) => m.milestone === milestone);
  if (!ms) return fail("invalid_milestone");
  const existing = db.prepare(
    "SELECT id FROM commercial_invoices WHERE quote_id = ? AND milestone = ?").get(quoteId, milestone);
  if (existing) return fail("milestone_already_invoiced", { invoiceId: existing.id });
  // Stated tax splits across milestones by largest remainder (sums
  // exactly to quote tax, whichever milestone is invoiced first);
  // basis carries onto the invoice so tax reporting is honest.
  const milestones = parse(row.milestones_json, []);
  const taxShares = new Map();
  if (row.tax_cents > 0 && row.total_cents > 0) {
    const exact = milestones.map((m) => ({
      milestone: m.milestone, raw: (row.tax_cents * m.amountCents) / row.total_cents,
    }));
    let allocated = 0;
    for (const e of exact) { e.share = Math.floor(e.raw); allocated += e.share; }
    const byRemainder = [...exact].sort((a, b) =>
      (b.raw - b.share) - (a.raw - a.share) || a.milestone - b.milestone);
    for (let i = 0; allocated < row.tax_cents && i < byRemainder.length; i++, allocated++) {
      byRemainder[i].share += 1;
    }
    for (const e of exact) taxShares.set(e.milestone, e.share);
  }
  const taxCents = taxShares.get(milestone) || 0;
  const lines = [{
    kind: "milestone", description: `Milestone ${milestone} (${ms.label}) of quote ${quoteId}`,
    amountCents: ms.amountCents - taxCents,
  }];
  const invoice = insertInvoice(db, {
    org: access.org, actorId, kind: row.kind, lines, taxCents,
    taxBasis: row.tax_basis, quoteId, milestone,
  });
  return { ok: true, invoice };
}

function invoiceRow(db, invoiceId) {
  ensureCommercialTables(db);
  return db.prepare("SELECT * FROM commercial_invoices WHERE id = ?").get(invoiceId) || null;
}

export function getInvoice(db, { invoiceId, actorId } = {}) {
  const row = invoiceRow(db, invoiceId);
  if (!row) return fail("invoice_not_found");
  const access = requireOrgAccess(db, row.org_id, actorId);
  if (access.error) return access.error;
  return { ok: true, invoice: shapeInvoice(db, row) };
}

export function recordInvoicePayment(db, {
  invoiceId, actorId, amountCents, method, externalRef = null, testFixture = false,
} = {}, env = process.env) {
  const row = invoiceRow(db, invoiceId);
  if (!row) return fail("invoice_not_found");
  const access = requireOrgAccess(db, row.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (containsTaxIdValue(externalRef) || containsTaxIdValue(method)) {
    return fail("tax_id_not_accepted_here");
  }
  if (!isCents(amountCents) || amountCents === 0) return fail("payment_must_be_positive_integer_cents");
  if (externalRef) {
    const dup = db.prepare("SELECT * FROM commercial_payments WHERE external_ref = ?").get(externalRef);
    if (dup) {
      if (dup.invoice_id !== invoiceId || dup.amount_cents !== amountCents) {
        return fail("external_ref_conflict", { paymentId: dup.id });
      }
      return { ok: true, idempotent: true, payment: shapePayment(dup), invoice: shapeInvoice(db, row) };
    }
  }
  // Money OFF: only an explicit test-fixture shape records. A live
  // payment is refused before any write, whatever the method label.
  const isTestShape = testFixture === true && method === "stripe_test_fixture"
    && typeof externalRef === "string" && externalRef.startsWith("pi_test_");
  if (!isTestShape) {
    // Phase 4 wires no live payment path at all: money-off refuses as
    // money_off; even with the gate on, a non-fixture payment refuses
    // until a verified live rail is built and activated (Gate 5).
    return fail(moneyLive(env) ? "live_payment_not_wired_phase4" : "money_off", {
      message: "Commercial payments are not live; only Stripe test-fixture shapes record in Phase 4.",
    });
  }
  if (testFixture && !isTestShape) return fail("invalid_test_fixture_shape");
  const paid = paidCents(db, invoiceId);
  if (paid + amountCents > row.total_cents) {
    return fail("payment_exceeds_invoice_total", { totalCents: row.total_cents, amountPaidCents: paid });
  }
  const id = uid("pay");
  db.transaction(() => {
    db.prepare(`INSERT INTO commercial_payments
      (id, invoice_id, org_id, kind, amount_cents, method, external_ref,
       test_mode, recorded_by, created_at) VALUES (?, ?, ?, 'payment', ?, ?, ?, ?, ?, ?)`)
      .run(id, invoiceId, row.org_id, amountCents, method, externalRef,
        isTestShape ? 1 : 0, actorId, nowISO());
    invoiceEvent(db, invoiceId, "payment_recorded", actorId,
      { paymentId: id, amountCents, method, testMode: isTestShape });
  })();
  const payment = db.prepare("SELECT * FROM commercial_payments WHERE id = ?").get(id);
  return { ok: true, payment: shapePayment(payment), invoice: shapeInvoice(db, invoiceRow(db, invoiceId)) };
}

function shapePayment(row) {
  return {
    id: row.id, invoiceId: row.invoice_id, orgId: row.org_id, kind: row.kind,
    amountCents: row.amount_cents, method: scrubTaxIdValue(row.method),
    externalRef: scrubTaxIdValue(row.external_ref),
    reversalOf: row.reversal_of, reason: scrubTaxIdValue(row.reason), testMode: row.test_mode === 1,
    recordedBy: row.recorded_by, createdAt: row.created_at,
  };
}

export function reverseInvoicePayment(db, { paymentId, actorId, reason } = {}) {
  ensureCommercialTables(db);
  const orig = db.prepare("SELECT * FROM commercial_payments WHERE id = ?").get(paymentId);
  if (!orig) return fail("payment_not_found");
  const access = requireOrgAccess(db, orig.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (orig.kind !== "payment") return fail("only_payment_reversible");
  if (!reason) return fail("reversal_reason_required");
  if (containsTaxIdValue(reason)) return fail("tax_id_not_accepted_here");
  const already = db.prepare(
    "SELECT id FROM commercial_payments WHERE reversal_of = ?").get(paymentId);
  if (already) return fail("payment_already_reversed", { reversalId: already.id });
  const id = uid("pay");
  db.transaction(() => {
    db.prepare(`INSERT INTO commercial_payments
      (id, invoice_id, org_id, kind, amount_cents, method, external_ref,
       reversal_of, reason, test_mode, recorded_by, created_at)
      VALUES (?, ?, ?, 'reversal', ?, ?, NULL, ?, ?, ?, ?, ?)`)
      .run(id, orig.invoice_id, orig.org_id, orig.amount_cents, orig.method,
        paymentId, reason, orig.test_mode, actorId, nowISO());
    invoiceEvent(db, orig.invoice_id, "payment_reversed", actorId,
      { paymentId, reversalId: id, reason });
  })();
  return {
    ok: true,
    payment: shapePayment(db.prepare("SELECT * FROM commercial_payments WHERE id = ?").get(id)),
    invoice: shapeInvoice(db, invoiceRow(db, orig.invoice_id)),
  };
}

export function reconcileInvoice(db, { invoiceId, actorId } = {}) {
  const row = invoiceRow(db, invoiceId);
  if (!row) return fail("invoice_not_found");
  const access = requireOrgAccess(db, row.org_id, actorId);
  if (access.error) return access.error;
  const invoice = shapeInvoice(db, row);
  const payments = db.prepare(
    "SELECT * FROM commercial_payments WHERE invoice_id = ? ORDER BY created_at, rowid")
    .all(invoiceId).map(shapePayment);
  const diffCents = invoice.totalCents - invoice.amountPaidCents;
  return {
    ok: true,
    reconciliation: {
      invoiceId, status: diffCents === 0 ? "reconciled" : "open_diff",
      totalCents: invoice.totalCents, amountPaidCents: invoice.amountPaidCents,
      diffCents, payments,
      testModeOnly: payments.every((p) => p.testMode),
      merchantOfRecord: invoice.merchantOfRecord, chargeType: invoice.chargeType,
    },
  };
}

export function exportOrgRecords(db, { orgId, actorId } = {}) {
  const access = requireOrgAccess(db, orgId, actorId);
  if (access.error) return access.error;
  const org = access.org;
  const quotes = db.prepare("SELECT * FROM commercial_quotes WHERE org_id = ? ORDER BY created_at, rowid")
    .all(orgId).map(shapeQuote);
  const invoices = db.prepare("SELECT * FROM commercial_invoices WHERE org_id = ? ORDER BY created_at, rowid")
    .all(orgId).map((r) => shapeInvoice(db, r));
  const payments = db.prepare("SELECT * FROM commercial_payments WHERE org_id = ? ORDER BY created_at, rowid")
    .all(orgId).map(shapePayment);
  const agreements = db.prepare("SELECT * FROM commercial_service_agreements WHERE org_id = ?")
    .all(orgId).map((r) => shapeAgreement(db, r));
  // CSV string fields are scrubbed individually; the joined CSV is
  // not deep-scrubbed as one string, or comma-joined cent amounts
  // totalling 9 digits would read as a regrouped tax ID.
  const csvRows = ["invoice_id,kind,status,subtotal_cents,tax_cents,total_cents,amount_paid_cents,merchant_of_record,charge_type"];
  for (const inv of invoices) {
    csvRows.push([scrubTaxIdValue(inv.id), scrubTaxIdValue(inv.kind),
      scrubTaxIdValue(inv.status), inv.subtotalCents, inv.taxCents,
      inv.totalCents, inv.amountPaidCents,
      scrubTaxIdValue(inv.merchantOfRecord), scrubTaxIdValue(inv.chargeType)].join(","));
  }
  const exported = scrubTaxIdDeep({
    org, billingMode: org.billingMode, merchantOfRecord: org.merchantOfRecord,
    chargeType: org.chargeType, fundsControl: org.fundsControl,
    customerRelationshipOwner: org.customerRelationshipOwner,
    concordOwnsCustomerRelationship: org.customerRelationshipOwner === "concord",
    quotes, invoices, payments, serviceAgreements: agreements,
    exitPrinciple: "Complete records export; business can leave with its records, never trapped (§K).",
    policyVersion: POLICY_VERSION,
  });
  exported.csv = csvRows.join("\n");
  return { ok: true, export: exported };
}

// Audit 2 Q3 + Audit 3 R3: maintenance minutes are paid scope, never
// caller-chosen free term. A standalone agreement binds to a manual
// maintenance quote/invoice with payment evidence, term derived
// from paid months at the ruled $200/mo (a smaller caller term
// cannot lose a paid month; later payment extends the term). A Box
// agreement is created on acceptance with paidMonths 0 and is not
// spendable until payment evidence covers the period. Net paid
// scope (payments minus reversals) is rechecked at spend and
// rollover, so a chargeback stops further consumption. Spend/
// rollover are clock-bound and creation-anchored: rollover cannot
// unlock a future period, spend cannot consume a period that has
// not started, and elapsed catch-up is sequential inside the paid
// term. `now` is an internal test clock only — routes never pass
// caller time.
const MAX_MAINTENANCE_MONTHS = 36;
function nowPeriod(now) {
  if (now instanceof Date && !Number.isNaN(now.getTime())) return now.toISOString().slice(0, 7);
  if (typeof now === "string") {
    if (validPeriod(now)) return now;
    if (validDateString(now.slice(0, 10))) return now.slice(0, 7);
  }
  return currentPeriodLabel();
}

function insertMaintenanceAgreement(db, orgId, quoteId = null,
  { termMonths = 1, startPeriod = null, paidMonths = null, sourceInvoiceId = null } = {}) {
  ensureCommercialTables(db);
  const start = validPeriod(startPeriod) || currentPeriodLabel();
  const end = periodAt(periodIndex(start) + termMonths - 1);
  const id = uid("agr");
  db.prepare(`INSERT INTO commercial_service_agreements
    (id, org_id, quote_id, kind, monthly_cents, included_minutes_per_month,
     bank_cap_minutes, max_active_requests, available_minutes,
     term_months, start_period, current_period, end_period,
     paid_months, source_invoice_id,
     is_concord_subscription, created_at)
    VALUES (?, ?, ?, 'maintenance', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
    .run(id, orgId, quoteId, BOX_CATALOG.maintenanceMonthlyCents,
      BOX_CATALOG.maintenanceIncludedMinutesPerMonth,
      BOX_CATALOG.maintenanceBankCapMinutes,
      BOX_CATALOG.maintenanceMaxActiveRequests,
      BOX_CATALOG.maintenanceIncludedMinutesPerMonth,
      termMonths, start, start, end, paidMonths, sourceInvoiceId, nowISO());
  return db.prepare("SELECT * FROM commercial_service_agreements WHERE id = ?").get(id);
}

function shapeAgreement(db, row) {
  if (!row) return null;
  // Legacy rows (pre-Audit-1) have no recorded term: they read as a
  // one-month term in their creation period, never open-ended.
  const startPeriod = row.start_period || String(row.created_at || "").slice(0, 7) || null;
  const termMonths = Math.min(MAX_MAINTENANCE_MONTHS, row.term_months || 1);
  const currentPeriod = row.current_period || startPeriod;
  const endPeriod = startPeriod
    ? periodAt(periodIndex(startPeriod) + termMonths - 1)
    : row.end_period;
  // paidMonths is recomputed from net payment evidence whenever a
  // source quote/invoice exists — the stored column never claims
  // paid scope that was not paid or was reversed. Legacy rows with
  // no source keep their recorded value (null = unknown).
  const paidScope = db ? paidScopeForAgreement(db, row) : null;
  const exhausted = row.status === "exhausted"
    || (currentPeriod != null && endPeriod != null
      && currentPeriod >= endPeriod && row.available_minutes <= 0);
  return {
    id: row.id, orgId: row.org_id, quoteId: row.quote_id, kind: row.kind,
    monthlyCents: row.monthly_cents,
    includedMinutesPerMonth: row.included_minutes_per_month,
    bankCapMinutes: row.bank_cap_minutes,
    maxActiveRequests: row.max_active_requests,
    availableMinutes: row.available_minutes, status: row.status,
    termMonths, startPeriod, currentPeriod, endPeriod,
    paidMonths: paidScope ? paidScope.paidMonths : (row.paid_months ?? null),
    sourceInvoiceId: row.source_invoice_id ?? null,
    exhausted,
    termExhausted: currentPeriod != null && endPeriod != null && currentPeriod >= endPeriod,
    isConcordSubscription: row.is_concord_subscription === 1,
    createdAt: row.created_at,
  };
}

// Maintenance scope inside a quote: Box maintenance line, or a manual
// maintenance-agreement line priced at the ruled monthly rate.
function maintenanceScope(lines) {
  let months = 0, amountCents = 0, otherCents = 0, isBox = false;
  for (const line of lines || []) {
    const isMaint = line?.kind === "box_maintenance"
      || (["service", "support", "labor"].includes(line?.kind)
        && /\bmaintenance\b/i.test(line?.description || ""));
    if (!isMaint) { otherCents += line?.excludedFromTotal ? 0 : (line?.amountCents || 0); continue; }
    if (line.kind === "box_maintenance") isBox = true;
    const lineMonths = Number.isInteger(line.months) && line.months > 0
      ? line.months
      : (line.amountCents % BOX_CATALOG.maintenanceMonthlyCents === 0
        ? line.amountCents / BOX_CATALOG.maintenanceMonthlyCents : 0);
    if (!lineMonths || line.amountCents !== lineMonths * BOX_CATALOG.maintenanceMonthlyCents) {
      return null;
    }
    months += lineMonths; amountCents += line.amountCents;
  }
  return months > 0 ? { months, amountCents, otherCents, isBox } : null;
}

// Net paid scope for a quote: payments minus reversals across its
// milestone invoices. Maintenance-only quotes unlock whole paid
// months; mixed quotes (Box install/node + maintenance, or manual
// work + maintenance) allocate ambiguously until the whole quote is
// paid, so paidMonths stays 0 until then. Contracted scope caps at
// MAX_MAINTENANCE_MONTHS however the quote was written.
function paidScopeForQuote(db, quote) {
  const scope = maintenanceScope(parse(quote.lines_json, []));
  if (!scope) return null;
  const contractedMonths = Math.min(MAX_MAINTENANCE_MONTHS, scope.months);
  const invoices = db.prepare(
    "SELECT id FROM commercial_invoices WHERE quote_id = ?").all(quote.id);
  const paidCentsTotal = invoices.reduce((sum, inv) => sum + paidCents(db, inv.id), 0);
  const paidMonths = scope.otherCents > 0
    ? (paidCentsTotal >= quote.total_cents ? contractedMonths : 0)
    : Math.min(contractedMonths,
      Math.floor(Math.max(0, paidCentsTotal) / BOX_CATALOG.maintenanceMonthlyCents));
  return { scope, contractedMonths, paidMonths, paidCentsTotal };
}

function paidScopeForInvoice(db, invoice) {
  const scope = maintenanceScope(parse(invoice.lines_json, []).map((l) =>
    l.kind === "enterprise_maintenance" ? { ...l, kind: "service", description: "maintenance" } : l));
  if (!scope) return null;
  const contractedMonths = Math.min(MAX_MAINTENANCE_MONTHS, scope.months);
  const paidCentsTotal = paidCents(db, invoice.id);
  const paidMonths = Math.min(contractedMonths,
    Math.floor(Math.max(0, paidCentsTotal) / BOX_CATALOG.maintenanceMonthlyCents));
  return { scope, contractedMonths, paidMonths, paidCentsTotal };
}

function paidScopeForAgreement(db, row) {
  if (row.quote_id) {
    const quote = quoteRow(db, row.quote_id);
    if (quote) return paidScopeForQuote(db, quote);
  }
  if (row.source_invoice_id) {
    const invoice = invoiceRow(db, row.source_invoice_id);
    if (invoice) return paidScopeForInvoice(db, invoice);
  }
  return null;
}

// Sync stored paid_months/term/status with current net payment
// evidence: later payment extends a manual term to the paid months
// (a paid month is never lost to an earlier smaller term or an
// exhausted flip), Box term is the contracted scope, and the term
// caps at MAX_MAINTENANCE_MONTHS even for legacy rows.
function syncAgreementPaidScope(db, row) {
  const paid = paidScopeForAgreement(db, row);
  if (!paid) return row;
  const startPeriod = row.start_period || String(row.created_at || "").slice(0, 7) || null;
  const currentTerm = row.term_months || 1;
  const desiredTerm = Math.min(MAX_MAINTENANCE_MONTHS, Math.max(currentTerm,
    paid.scope.isBox ? paid.contractedMonths : paid.paidMonths));
  const endPeriod = startPeriod
    ? periodAt(periodIndex(startPeriod) + desiredTerm - 1) : row.end_period;
  let status = row.status;
  if (status === "exhausted" && desiredTerm > currentTerm
      && row.current_period && endPeriod && row.current_period < endPeriod) {
    status = "active";
  }
  db.prepare(`UPDATE commercial_service_agreements
    SET paid_months = ?, term_months = ?, end_period = ?, status = ?
    WHERE id = ?`).run(paid.paidMonths, desiredTerm, endPeriod, status, row.id);
  return agreementRow(db, row.id);
}

export function createMaintenanceAgreement(db, {
  orgId, actorId, quoteId = null, invoiceId = null,
  termMonths = null, startPeriod = null, now = null,
} = {}) {
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (containsTaxIdValue(quoteId) || containsTaxIdValue(invoiceId)) {
    return fail("tax_id_not_accepted_here");
  }
  if (startPeriod != null && !validPeriod(startPeriod)) return fail("invalid_start_period");
  if (termMonths != null && (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 36)) {
    return fail("invalid_maintenance_term_months", { maxTermMonths: 36 });
  }
  if (!quoteId && !invoiceId) {
    return fail("maintenance_paid_scope_required", {
      message: "Standalone maintenance binds to a paid maintenance quote/invoice (or accepted Box quote); term/start are not caller-chosen free.",
    });
  }
  let sourceInvoice = null;
  if (invoiceId) {
    sourceInvoice = invoiceRow(db, invoiceId);
    if (!sourceInvoice || sourceInvoice.org_id !== orgId) return fail("invoice_not_found");
    quoteId = quoteId || sourceInvoice.quote_id;
  }
  let scope = null, paidMonths = 0, paidCentsTotal = 0, contractedMonths = 0;
  if (quoteId) {
    const quote = quoteRow(db, quoteId);
    if (!quote || quote.org_id !== orgId) return fail("quote_not_found");
    if (quote.status !== "accepted") {
      return fail("maintenance_quote_not_accepted", { status: quote.status });
    }
    const existingForQuote = db.prepare(
      "SELECT * FROM commercial_service_agreements WHERE org_id = ? AND quote_id = ?")
      .get(orgId, quoteId);
    if (existingForQuote) {
      // Idempotent return reports current net paid scope and the
      // full derived term, never a smaller caller term.
      return { ok: true, idempotent: true,
        agreement: shapeAgreement(db, syncAgreementPaidScope(db, existingForQuote)) };
    }
    const paidScope = paidScopeForQuote(db, quote);
    if (!paidScope) return fail("maintenance_scope_not_in_quote");
    ({ scope, paidMonths, paidCentsTotal } = paidScope);
    contractedMonths = paidScope.contractedMonths;
  } else {
    // Invoice-only scope (e.g. enterprise maintenance invoice paid).
    const paidScope = paidScopeForInvoice(db, sourceInvoice);
    if (!paidScope) return fail("maintenance_scope_not_in_invoice");
    ({ scope, paidMonths, paidCentsTotal } = paidScope);
    contractedMonths = paidScope.contractedMonths;
  }
  // Box agreements exist from acceptance, unpaid and unspendable;
  // manual/invoice scope requires at least one paid month to create.
  if (!scope.isBox && paidMonths < 1) {
    return fail("maintenance_payment_required", {
      paidCents: paidCentsTotal, paidMonths,
      monthlyCents: BOX_CATALOG.maintenanceMonthlyCents,
      message: "Maintenance minutes unlock only for paid periods.",
    });
  }
  // Term is derived, never caller-chosen: Box term is contracted
  // scope, manual/invoice term is paid months. A smaller caller
  // term cannot lose a paid month; a larger one refuses.
  const term = scope.isBox ? contractedMonths : paidMonths;
  if (termMonths != null && termMonths > term) {
    return fail("maintenance_term_exceeds_paid_scope", { paidMonths, contractedMonths });
  }
  const nowP = nowPeriod(now);
  const start = startPeriod || nowP;
  if (start < nowP) {
    return fail("maintenance_start_period_in_past", { startPeriod: start, currentPeriod: nowP });
  }
  // One active bank per org; exhausted/ended agreements never block
  // renewal. Flip their status so renewal is explicit, not forever
  // refused as already-active.
  const actives = db.prepare(`SELECT * FROM commercial_service_agreements
    WHERE org_id = ? AND status = 'active'`).all(orgId);
  for (const row of actives) {
    const shaped = shapeAgreement(db, syncAgreementPaidScope(db, row));
    if (shaped.exhausted || (shaped.endPeriod && shaped.endPeriod < start)) {
      db.prepare("UPDATE commercial_service_agreements SET status = 'exhausted' WHERE id = ?")
        .run(row.id);
    } else {
      return fail("maintenance_agreement_already_active", { agreementId: row.id });
    }
  }
  return { ok: true, agreement: shapeAgreement(db, insertMaintenanceAgreement(
    db, orgId, quoteId, {
      termMonths: term, startPeriod: start, paidMonths,
      sourceInvoiceId: invoiceId || null,
    })) };
}

function agreementRow(db, agreementId) {
  ensureCommercialTables(db);
  return db.prepare("SELECT * FROM commercial_service_agreements WHERE id = ?").get(agreementId) || null;
}

// Clock + paid-scope gate shared by open/complete: syncs net paid
// evidence first (later payment extends, reversal contracts), a
// period that has not started cannot be consumed today, a term
// that has ended is exhausted, and minutes for a period are
// spendable only while net paid months cover every period granted
// so far — a full/partial reversal blocks further spend.
function maintenanceClockGate(db, agr, now) {
  Object.assign(agr, syncAgreementPaidScope(db, agr));
  const shaped = shapeAgreement(db, agr);
  if (agr.status === "exhausted" || shaped.exhausted) {
    return fail("maintenance_term_exhausted", {
      currentPeriod: shaped.currentPeriod, endPeriod: shaped.endPeriod,
      message: "Agreement exhausted; renewal is a new paid agreement.",
    });
  }
  if (agr.status !== "active") return fail("agreement_not_active", { status: agr.status });
  const nowP = nowPeriod(now);
  if (shaped.currentPeriod && nowP < shaped.currentPeriod) {
    return fail("maintenance_period_not_started", {
      currentPeriod: shaped.currentPeriod, nowPeriod: nowP,
    });
  }
  if (shaped.endPeriod && nowP > shaped.endPeriod) {
    db.prepare("UPDATE commercial_service_agreements SET status = 'exhausted' WHERE id = ?")
      .run(agr.id);
    return fail("maintenance_term_ended", {
      currentPeriod: shaped.currentPeriod, endPeriod: shaped.endPeriod, nowPeriod: nowP,
    });
  }
  const paidScope = paidScopeForAgreement(db, agr);
  if (paidScope && shaped.startPeriod && shaped.currentPeriod) {
    const periodsGranted = periodIndex(shaped.currentPeriod)
      - periodIndex(shaped.startPeriod) + 1;
    if (paidScope.paidMonths < periodsGranted) {
      return fail("maintenance_payment_required", {
        paidMonths: paidScope.paidMonths,
        requiredPaidMonths: periodsGranted,
        paidCents: paidScope.paidCentsTotal,
        monthlyCents: BOX_CATALOG.maintenanceMonthlyCents,
        message: "Maintenance minutes unlock only for paid periods; net paid scope is rechecked at spend.",
      });
    }
  }
  return null;
}

export function openServiceRequest(db, { agreementId, actorId, title, now = null } = {}) {
  const agr = agreementRow(db, agreementId);
  if (!agr) return fail("agreement_not_found");
  const access = requireOrgAccess(db, agr.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (!title) return fail("request_title_required");
  if (containsTaxIdValue(title)) return fail("tax_id_not_accepted_here");
  const gate = maintenanceClockGate(db, agr, now);
  if (gate) return gate;
  const active = db.prepare(`SELECT COUNT(*) AS c FROM commercial_service_requests
    WHERE agreement_id = ? AND status = 'active'`).get(agreementId).c;
  if (active >= agr.max_active_requests) {
    return fail("maintenance_active_request_cap", { maxActiveRequests: agr.max_active_requests, active });
  }
  const id = uid("req");
  db.prepare(`INSERT INTO commercial_service_requests
    (id, agreement_id, org_id, title, status, created_by, created_at)
    VALUES (?, ?, ?, ?, 'active', ?, ?)`)
    .run(id, agreementId, agr.org_id, title, actorId, nowISO());
  const row = db.prepare("SELECT * FROM commercial_service_requests WHERE id = ?").get(id);
  return { ok: true, request: shapeRequest(row) };
}

function shapeRequest(row) {
  return {
    id: row.id, agreementId: row.agreement_id, orgId: row.org_id, title: scrubTaxIdValue(row.title),
    status: row.status, minutesUsed: row.minutes_used, createdBy: row.created_by,
    createdAt: row.created_at, completedAt: row.completed_at,
  };
}

export function completeServiceRequest(db, { requestId, actorId, minutesUsed, now = null } = {}) {
  ensureCommercialTables(db);
  const req = db.prepare("SELECT * FROM commercial_service_requests WHERE id = ?").get(requestId);
  if (!req) return fail("request_not_found");
  const access = requireOrgAccess(db, req.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (req.status !== "active") return fail("request_not_active", { status: req.status });
  if (!Number.isInteger(minutesUsed) || minutesUsed < 0) return fail("invalid_minutes_used");
  const agr = agreementRow(db, req.agreement_id);
  const gate = maintenanceClockGate(db, agr, now);
  if (gate) return gate;
  if (minutesUsed > agr.available_minutes) {
    return fail("maintenance_minutes_exceeded", {
      availableMinutes: agr.available_minutes,
      message: "Beyond banked maintenance time: quote separately, never silently billed.",
    });
  }
  const shaped = shapeAgreement(db, agr);
  const remaining = agr.available_minutes - minutesUsed;
  const nowExhausted = remaining <= 0 && shaped.currentPeriod >= shaped.endPeriod;
  db.transaction(() => {
    db.prepare(`UPDATE commercial_service_agreements
      SET available_minutes = ?, status = ? WHERE id = ?`)
      .run(remaining, nowExhausted ? "exhausted" : agr.status, agr.id);
    db.prepare(`UPDATE commercial_service_requests
      SET status = 'completed', minutes_used = ?, completed_at = ? WHERE id = ?`)
      .run(minutesUsed, nowISO(), requestId);
  })();
  return {
    ok: true,
    request: shapeRequest(db.prepare("SELECT * FROM commercial_service_requests WHERE id = ?").get(requestId)),
    agreement: shapeAgreement(db, agreementRow(db, agr.id)),
  };
}

export function rolloverMaintenanceMonth(db, { agreementId, actorId, periodLabel, now = null } = {}) {
  const agr = agreementRow(db, agreementId);
  if (!agr) return fail("agreement_not_found");
  const access = requireOrgAccess(db, agr.org_id, actorId, { write: true });
  if (access.error) return access.error;
  Object.assign(agr, syncAgreementPaidScope(db, agr));
  const shaped = shapeAgreement(db, agr);
  if (agr.status === "exhausted" || shaped.exhausted) {
    return fail("maintenance_term_exhausted", {
      currentPeriod: shaped.currentPeriod, endPeriod: shaped.endPeriod,
      termMonths: shaped.termMonths,
      message: "Agreement term ended; further maintenance is a new paid agreement, never a refill.",
    });
  }
  if (agr.status !== "active") return fail("agreement_not_active", { status: agr.status });
  if (!validPeriod(periodLabel)) {
    return fail("rollover_period_required", {
      currentPeriod: shaped.currentPeriod, endPeriod: shaped.endPeriod,
      message: "Rollover is bound to a named period: one sequential month at a time, inside the agreement term.",
    });
  }
  const expected = periodAt(periodIndex(shaped.currentPeriod) + 1);
  if (periodLabel !== expected) {
    return fail(periodLabel <= shaped.currentPeriod
      ? "rollover_period_already_applied" : "rollover_period_out_of_sequence", {
      currentPeriod: shaped.currentPeriod, expectedPeriod: expected, endPeriod: shaped.endPeriod,
    });
  }
  const nowP = nowPeriod(now);
  if (periodLabel > shaped.endPeriod) {
    if (nowP > shaped.endPeriod || agr.available_minutes <= 0) {
      db.prepare("UPDATE commercial_service_agreements SET status = 'exhausted' WHERE id = ?")
        .run(agreementId);
    }
    return fail("maintenance_term_exhausted", {
      currentPeriod: shaped.currentPeriod, endPeriod: shaped.endPeriod,
      termMonths: shaped.termMonths,
      message: "Agreement term ended; further maintenance is a new paid agreement, never a refill.",
    });
  }
  // Pre-roll into a future period cannot unlock minutes today;
  // sequential catch-up is allowed only for elapsed periods.
  if (periodLabel > nowP) {
    return fail("rollover_period_in_future", {
      currentPeriod: shaped.currentPeriod, periodLabel, nowPeriod: nowP,
      endPeriod: shaped.endPeriod,
    });
  }
  // Net paid scope rechecked at rollover: the target period unlocks
  // only while paid months cover it (reversal blocks rollover).
  const paidScope = paidScopeForAgreement(db, agr);
  if (paidScope && shaped.startPeriod) {
    const requiredPaidMonths = periodIndex(periodLabel)
      - periodIndex(shaped.startPeriod) + 1;
    if (paidScope.paidMonths < requiredPaidMonths) {
      return fail("maintenance_payment_required", {
        paidMonths: paidScope.paidMonths, requiredPaidMonths,
        paidCents: paidScope.paidCentsTotal,
        monthlyCents: BOX_CATALOG.maintenanceMonthlyCents,
        message: "Maintenance minutes unlock only for paid periods; net paid scope is rechecked at rollover.",
      });
    }
  }
  const next = Math.min(agr.bank_cap_minutes, agr.available_minutes + agr.included_minutes_per_month);
  db.prepare(`UPDATE commercial_service_agreements
    SET available_minutes = ?, current_period = ?,
      term_months = COALESCE(term_months, ?), start_period = COALESCE(start_period, ?),
      end_period = COALESCE(end_period, ?)
    WHERE id = ?`)
    .run(next, periodLabel, shaped.termMonths, shaped.startPeriod, shaped.endPeriod, agreementId);
  return { ok: true, agreement: shapeAgreement(db, agreementRow(db, agreementId)) };
}

export function checkWarranty(db, { quoteId, actorId, claimDate, defect } = {}) {
  const row = quoteRow(db, quoteId);
  if (!row) return fail("quote_not_found");
  const access = requireOrgAccess(db, row.org_id, actorId);
  if (access.error) return access.error;
  if (!row.warranty_until || !row.install_date) {
    return { ok: true, covered: false, reason: "no_install_date_recorded", warrantyUntil: null };
  }
  if (!validDateString(claimDate)) return fail("invalid_claim_date");
  if (!validDateString(row.install_date) || !validDateString(row.warranty_until)) {
    return { ok: true, covered: false, reason: "invalid_warranty_dates_recorded", warrantyUntil: row.warranty_until };
  }
  if (defect !== true) {
    return { ok: true, covered: false, reason: "warranty_defects_only", warrantyUntil: row.warranty_until };
  }
  const covered = claimDate >= row.install_date && claimDate <= row.warranty_until;
  return {
    ok: true, covered, warrantyUntil: row.warranty_until, installDate: row.install_date,
    reason: covered ? "within_90_day_defect_warranty"
      : claimDate < row.install_date ? "claim_before_install"
      : "outside_warranty_quote_separately",
  };
}

/**
 * Maintenance scheduler: roll every active agreement through its
 * elapsed periods, one sequential period at a time, reusing the
 * manual rollover gate (term end, paid scope, bank cap all bind).
 * Idempotent: a period already applied never rolls again. Never
 * throws (heartbeat contract); per-agreement refusals are tallied.
 *
 * Fairness past refused agreements: they sort oldest-first and never
 * advance, so paging must not restart from the head every cycle —
 * with more refused than the per-cycle scan cap, everything behind
 * them starved forever. The scan therefore walks a KEYSET cursor
 * (current_period, id) persisted in commercial_maintenance_cursor:
 * a scan-capped cycle resumes after the last agreement it examined,
 * reaching rollable agreements behind any number of refused ones on
 * later cycles. Reaching the end of the queue wraps (same cycle,
 * budget permitting, bounded to keys before the starting cursor so
 * nothing is examined twice) and resets the cursor, so refused
 * agreements are retried once per full pass. Keyset, never OFFSET:
 * a rolled agreement leaves/reorders in the result set, and OFFSET
 * then silently skips the agreement after it. Ended agreements
 * (current_period >= end_period) are excluded in SQL outright.
 * `limit` bounds agreements that actually roll per cycle.
 */
export function runMaintenanceRolloverCycle(db, { now = null, limit = 100 } = {}) {
  const out = { ok: true, rolled: 0, agreements: 0, skipped: {}, scanned: 0, cursor: null };
  try {
    if (!db) return { ...out, ok: false, error: "no_db" };
    ensureCommercialTables(db);
    const nowP = nowPeriod(now);
    const cap = Math.max(1, Math.min(1000, Number(limit) || 100));
    const SCAN_CAP = 1000;
    const saved = db.prepare(
      "SELECT cursor_period, cursor_id FROM commercial_maintenance_cursor WHERE id = 1").get();
    const startCursor = saved?.cursor_period && saved?.cursor_id
      ? { period: saved.cursor_period, id: saved.cursor_id } : null;
    let cursor = startCursor; // keyset lower bound (exclusive)
    let upper = null; // after wrapping: exclusive upper bound = startCursor
    let wrapped = false;
    let exhausted = false;
    // One extra row per fetch tells "queue ended" apart from "budget
    // ended exactly at a page boundary" without a second query.
    const page = db.prepare(`SELECT a.id, a.current_period, a.end_period, o.owner_user_id
      FROM commercial_service_agreements a
      JOIN commercial_orgs o ON o.id = a.org_id
      WHERE a.status = 'active' AND a.current_period IS NOT NULL
        AND a.current_period < ?
        AND (a.end_period IS NULL OR a.current_period < a.end_period)
        AND (? IS NULL OR a.current_period > ?
             OR (a.current_period = ? AND a.id > ?))
        AND (? IS NULL OR a.current_period < ?
             OR (a.current_period = ? AND a.id < ?))
      ORDER BY a.current_period ASC, a.id ASC LIMIT ?`);
    while (out.agreements < cap && out.scanned < SCAN_CAP) {
      const pageSize = Math.min(256, SCAN_CAP - out.scanned);
      const rows = page.all(nowP,
        cursor?.period ?? null, cursor?.period ?? null,
        cursor?.period ?? null, cursor?.id ?? null,
        upper?.period ?? null, upper?.period ?? null,
        upper?.period ?? null, upper?.id ?? null,
        pageSize + 1);
      const hasMore = rows.length > pageSize;
      let processed = 0;
      for (const row of rows.slice(0, pageSize)) {
        if (out.agreements >= cap) break;
        processed += 1;
        out.scanned += 1;
        let rolledAny = false;
        for (let step = 0; step < 36; step++) {
          const cur = agreementRow(db, row.id);
          if (!cur || cur.status !== "active" || !cur.current_period) break;
          if (cur.current_period >= nowP) break;
          if (cur.end_period && cur.current_period >= cur.end_period) break;
          const next = periodAt(periodIndex(cur.current_period) + 1);
          const r = rolloverMaintenanceMonth(db, {
            agreementId: row.id, actorId: row.owner_user_id, periodLabel: next, now,
          });
          if (!r.ok) {
            out.skipped[r.error || "refused"] = (out.skipped[r.error || "refused"] || 0) + 1;
            break;
          }
          rolledAny = true;
          out.rolled += 1;
        }
        // Only an agreement that rolled consumes the cycle limit; a
        // refused one must not starve the queue behind it. The cursor
        // records the key as FETCHED: a partially-rolled agreement
        // (36-step cap / refusal after some rolls) keeps a key ahead
        // of the cursor and is revisited in order, never skipped.
        if (rolledAny) out.agreements += 1;
        cursor = { period: row.current_period, id: row.id };
      }
      const drainedPage = processed === Math.min(rows.length, pageSize);
      if (drainedPage && !hasMore) {
        // End of the (bounded) queue reached.
        if (!wrapped && startCursor
            && out.agreements < cap && out.scanned < SCAN_CAP) {
          // Wrap once within the cycle to pick up agreements behind
          // the starting cursor, bounded above by it.
          wrapped = true;
          upper = startCursor;
          cursor = null;
          continue;
        }
        exhausted = true;
        break;
      }
      if (!drainedPage) break; // roll cap reached mid-page; cursor holds
      // else: scan budget or more pages remain — loop re-checks budget
    }
    // Persist: exhausted (full pass done) resets to the head for the
    // next cycle; otherwise resume after the last examined agreement.
    const persist = exhausted ? null : cursor;
    db.prepare(`INSERT INTO commercial_maintenance_cursor
        (id, cursor_period, cursor_id, updated_at)
      VALUES (1, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET cursor_period = excluded.cursor_period,
        cursor_id = excluded.cursor_id, updated_at = excluded.updated_at`)
      .run(persist?.period ?? null, persist?.id ?? null);
    out.cursor = persist;
    return out;
  } catch (e) {
    return { ...out, ok: false, error: String(e?.message || e) };
  }
}
