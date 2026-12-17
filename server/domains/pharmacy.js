// server/domains/pharmacy.js
//
// Pure-compute pharmacy helpers (dosage calc, inventory alerts,
// formulary search) plus real OpenFDA Drug API for label info,
// adverse events, and drug interactions sourced from FDA's
// Structured Product Labeling (SPL) database.
//
// OpenFDA is free, no API key required (rate-limited 240 req/min
// per IP). For higher quotas, register at open.fda.gov/apis/authentication
// and set OPENFDA_API_KEY env.
//
// Per the "everything must be real" directive: drugInteractionCheck
// previously hardcoded 5 interactions; now hits the real FDA label
// database (50,000+ drug labels with full DRUG_INTERACTIONS sections).

import { guardAnonWrites } from "../lib/lens-authz.js";
import { cachedFetchJson } from "../lib/external-fetch.js";

const OPENFDA_BASE = "https://api.fda.gov/drug";

async function openfdaLabelLookup(name) {
  const apiKey = process.env.OPENFDA_API_KEY;
  const keyParam = apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : "";
  const url = `${OPENFDA_BASE}/label.json?search=openfda.brand_name:"${encodeURIComponent(name)}"+OR+openfda.generic_name:"${encodeURIComponent(name)}"&limit=1${keyParam}`;
  const r = await fetch(url);
  if (r.status === 404) return null;
  if (!r.ok) {
    if (r.status === 429) throw new Error("openfda rate limit exceeded — set OPENFDA_API_KEY env");
    throw new Error(`openfda ${r.status}`);
  }
  const data = await r.json();
  return data?.results?.[0] || null;
}

// ── Label interaction matcher (pure; exported for tests) ────────────────────
// Label fields searched, in full (every array entry, no slicing).
export const INTERACTION_LABEL_FIELDS = [
  "drug_interactions", "boxed_warning", "warnings", "warnings_and_cautions",
  "do_not_use", "ask_doctor_or_pharmacist",
];

// Class words, keyed by the drug they describe. A label that names the CLASS
// of the other drug counts as a mention. Sources are the FDA label wording:
const DRUG_CLASS_TERMS = {
  // aspirin: warfarin label Table 3 ("Drugs that Can Increase the Risk of
  // Bleeding") lists aspirin under the "Antiplatelet Agents" class; the OTC
  // aspirin and ibuprofen labels say "This product contains an NSAID".
  // "salicylate" is aspirin's pharmacologic class name; it does not occur in
  // the fixture labels and is kept as a class word only.
  aspirin: ["NSAID", "salicylate", "antiplatelet"],
  // ibuprofen / naproxen: warfarin label Table 3 heading "Non-steroidal
  // Anti-Inflammatory Agents" (ibuprofen and naproxen both listed under it);
  // OTC labels: "This product contains an NSAID".
  ibuprofen: ["NSAID", "non-steroidal anti-inflammatory"],
  naproxen: ["NSAID", "non-steroidal anti-inflammatory"],
  // warfarin: warfarin label Table 3 heading "Anticoagulants"; OTC aspirin and
  // ibuprofen labels: "take a blood thinning (anticoagulant) or steroid drug".
  // "blood thinner" and "vitamin K antagonist" are common synonyms of the class.
  warfarin: ["anticoagulant", "blood thinning", "blood thinner", "vitamin K antagonist"],
};

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
function termRegex(term) {
  // word-boundary, case-insensitive; allow a plural "s" (NSAIDs, anticoagulants)
  return new RegExp(`(?<![A-Za-z0-9])${escapeRe(term)}(?:s)?(?![A-Za-z0-9])`, "i");
}
const asText = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String);

function labelMeta(name, label) {
  if (!label) return { name, found: false };
  const t = String(label.effective_time || "");
  return {
    name,
    found: true,
    genericName: label.openfda?.generic_name?.[0] || null,
    brandName: label.openfda?.brand_name?.[0] || null,
    manufacturer: label.openfda?.manufacturer_name?.[0] || null,
    spIDsetId: label.set_id || null,
    effectiveTime: /^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : (t || null),
  };
}

// Terms that identify drug `b` inside another drug's label.
function termsFor(b) {
  const out = [];
  const generic = (b.genericName || "").trim();
  const g1 = generic.split(/\s+/)[0] || "";
  if (generic.length >= 4) out.push({ term: generic, kind: "name" });
  if (g1.length >= 4 && g1.toLowerCase() !== generic.toLowerCase()) out.push({ term: g1, kind: "name" });
  const brand = (b.brandName || "").trim();
  // A brand is only a real distinct name when it is not just the generic with
  // extra words ("Ibuprofen Dye Free", "Low Dose Aspirin", "Warfarin Sodium").
  const brandIsGeneric = !brand || (g1 && new RegExp(`\\b${escapeRe(g1)}`, "i").test(brand));
  if (!brandIsGeneric && brand.length >= 4) out.push({ term: brand, kind: "name" });
  const typed = (b.name || "").trim();
  if (typed.length >= 4 && !out.some((o) => o.term.toLowerCase() === typed.toLowerCase())) out.push({ term: typed, kind: "name" });
  const classes = DRUG_CLASS_TERMS[g1.toLowerCase()] || DRUG_CLASS_TERMS[typed.toLowerCase()] || [];
  for (const c of classes) out.push({ term: c, kind: "class" });
  return out;
}

const SENTENCE_MAX = 320;
function sentenceAround(text, idx, len) {
  // sentence = text between the nearest sentence-ending punctuation either side
  let s = idx;
  while (s > 0 && !/[.!?]\s/.test(text.slice(s - 2, s))) s--;
  let e = idx + len;
  while (e < text.length && !/[.!?]/.test(text[e])) e++;
  let sent = text.slice(s, Math.min(text.length, e + 1)).replace(/\s+/g, " ").trim();
  if (sent.length > SENTENCE_MAX) {
    // flat table text with no punctuation: window centred on the match, cut at
    // word boundaries, "…" marks each trimmed edge
    const raw = text.slice(s, Math.min(text.length, e + 1)).replace(/\s+/g, " ");
    const center = Math.min(raw.length, Math.max(0, idx - s) + Math.floor(len / 2));
    let from = Math.max(0, center - Math.floor(SENTENCE_MAX / 2));
    let to = Math.min(raw.length, from + SENTENCE_MAX);
    if (from > 0) { const sp = raw.indexOf(" ", from); if (sp !== -1 && sp < center) from = sp + 1; }
    if (to < raw.length) { const sp = raw.lastIndexOf(" ", to); if (sp > center) to = sp; }
    sent = `${from > 0 ? "…" : ""}${raw.slice(from, to).trim()}${to < raw.length ? "…" : ""}`;
  }
  return sent;
}

// Find the best mention of drug `b` inside label `a`. Name hits outrank class hits.
function findMention(a, b) {
  let best = null;
  for (const { term, kind } of termsFor(b)) {
    const re = termRegex(term);
    for (const field of INTERACTION_LABEL_FIELDS) {
      for (const raw of asText(a.label[field])) {
        const m = re.exec(raw);
        if (!m) continue;
        const cand = { field, matchedTerm: m[0], matchKind: kind, sentence: sentenceAround(raw, m.index, m[0].length) };
        if (!best || (kind === "name" && best.matchKind === "class")) best = cand;
        if (best.matchKind === "name") return best;
        break;
      }
    }
  }
  return best;
}

/**
 * findLabelInteractions(entries) — entries: [{ name, label }] where `label` is a
 * raw OpenFDA label object (or null if none found). Pure: no network.
 * Returns { labels, pairs, noMatch }. severity is always "review-label".
 */
export function findLabelInteractions(entries) {
  const items = entries.map((e) => ({ ...labelMeta(e.name, e.label), label: e.label || null }));
  const pairs = [];
  const noMatch = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (!a.found || !b.found) {
        noMatch.push({ drug1: a.name, drug2: b.name, reason: "label_not_found", missing: [a, b].filter((x) => !x.found).map((x) => x.name) });
        continue;
      }
      const mk = (from, to) => {
        const m = findMention(from, to);
        return m && {
          ...m,
          mentionedIn: from.name,
          mentions: to.name,
          label: { name: from.brandName || from.genericName || from.name, setId: from.spIDsetId, effectiveDate: from.effectiveTime },
        };
      };
      const ab = mk(a, b), ba = mk(b, a);
      const matches = [ab, ba].filter(Boolean);
      if (!matches.length) { noMatch.push({ drug1: a.name, drug2: b.name, reason: "no_mention" }); continue; }
      const top = matches.find((m) => m.matchKind === "name") || matches[0];
      pairs.push({
        drug1: a.name, drug2: b.name,
        aMentionsB: !!ab, bMentionsA: !!ba,
        matches,
        sentence: top.sentence, labelName: top.label.name, labelSetId: top.label.setId,
        labelDate: top.label.effectiveDate, field: top.field, matchedTerm: top.matchedTerm, matchKind: top.matchKind,
        effect: `The ${top.label.name} label (${top.label.effectiveDate || "undated"}, ${top.field}) mentions ${top.mentions}${top.matchKind === "class" ? ` by class ("${top.matchedTerm}")` : ""}: "${top.sentence}"`,
        source: "fda-spl-cross-mention",
        severity: "review-label",
      });
    }
  }
  return { labels: items.map(({ label: _l, ...meta }) => meta), pairs, noMatch };
}

import { needNums, optNum, notComputed } from "../lib/lens-inputs.js";
import { bindWave1 } from "../lib/lens-input-schemas-wave1.js";

export default function registerPharmacyActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction = bindWave1(registerLensAction);
  /**
   * drugInteractionCheck — Real drug-interaction lookup via OpenFDA SPL.
   * Reads the FULL interaction/warning sections of each drug's FDA label
   * (see findLabelInteractions) and quotes the label sentence that names the
   * other drug or its drug class. This is NOT a true interaction matrix
   * (requires First Databank or Wolters Kluwer paid feeds) and it never
   * grades severity. A "no match" is NOT proof of safety.
   */
  registerLensAction("pharmacy", "drugInteractionCheck", async (_ctx, artifact, params = {}) => {
    const medications = artifact?.data?.medications || params.medications || [];
    if (!Array.isArray(medications) || medications.length < 2) {
      return { ok: false, error: "at least 2 medications required" };
    }
    const names = medications.map((m) => String(typeof m === "string" ? m : (m.name || "")).trim()).filter(Boolean);
    if (names.length < 2) return { ok: false, error: "medications must have non-empty names" };

    const entries = [];
    for (const name of names) {
      try {
        const label = await openfdaLabelLookup(name);
        entries.push({ name, label: label || null });
      } catch (e) {
        return { ok: false, error: `openfda unreachable for "${name}": ${e instanceof Error ? e.message : String(e)}` };
      }
    }
    const { labels, pairs, noMatch } = findLabelInteractions(entries);
    return {
      ok: true,
      result: {
        medications: names,
        medicationsChecked: names.length,
        labels,
        matched: pairs.length > 0,
        interactionsFound: pairs.length,
        // coMentions is the canonical field (PharmacyActionPanel reads it);
        // `interactions` is the same data under the alias FdaDrugReference reads.
        coMentions: pairs,
        interactions: pairs,
        noMatch,
        source: "openfda-drug-label",
        disclaimer: "A label mention is a SIGNAL to review, not a clinical decision, and no mention is NOT proof two drugs are safe together. For pharmacy-grade interaction screening use Lexicomp / First Databank / Wolters Kluwer. ALWAYS ask a pharmacist.",
      },
    };
  });

  registerLensAction("pharmacy", "dosageCalculator", (ctx, artifact, _params) => { const data = artifact.data || {};
    // FAIL-CLOSED: a dosing calculator must NEVER emit NaN/Infinity. A non-finite
    // weight/dose/freq is treated as absent (defaults), and a non-finite dose/kg
    // returns the honest prompt rather than printing "Infinity mg".
    const fin = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
    const weight = fin(data.weightKg) ?? 70;
    const dosePerKgRaw = fin(data.dosePerKg);
    const dosePerKg = dosePerKgRaw != null && dosePerKgRaw > 0 ? dosePerKgRaw : 0;
    const freqRaw = parseInt(data.frequencyPerDay, 10); const frequency = Number.isFinite(freqRaw) && freqRaw > 0 ? freqRaw : 1;
    const maxFin = fin(data.maxDailyDose); const maxDaily = maxFin != null && maxFin > 0 ? maxFin : Infinity;
    if (!dosePerKg) return { ok: true, result: { message: "Provide dose per kg to calculate." } };
    const singleDose = Math.round(weight * dosePerKg * 100) / 100;
    const dailyDose = singleDose * frequency;
    const capped = Math.min(dailyDose, maxDaily);
    return { ok: true, result: { weightKg: weight, dosePerKg, singleDose: `${singleDose} mg`, frequency: `${frequency}x daily`, dailyDose: `${Math.round(capped)} mg`, maxDailyDose: isFinite(maxDaily) ? `${maxDaily} mg` : "not specified", capped: dailyDose > maxDaily, disclaimer: "Verify all dosages with prescriber" } }; });
  const inventoryAlertSync = (ctx, artifact, _params) => { const items = artifact.data?.inventory || []; if (items.length === 0) return { ok: true, result: { message: "Add inventory items to monitor." } }; const alerts = items.map(i => { const _q = optNum(i?.quantity); const _rp = optNum(i?.reorderPoint); const missingInputs = [...(_q === null ? ["quantity"] : []), ...(_rp === null ? ["reorderPoint"] : [])]; const qty = _q === null ? null : Math.trunc(_q); const reorder = _rp === null ? null : Math.trunc(_rp); const expiry = i.expiryDate ? new Date(i.expiryDate) : null; const daysToExpiry = expiry ? Math.ceil((expiry.getTime() - Date.now()) / 86400000) : null; return { name: i.name, quantity: qty, reorderPoint: reorder, lowStock: missingInputs.length ? null : qty <= reorder, missingInputs, expired: daysToExpiry !== null && daysToExpiry <= 0, nearExpiry: daysToExpiry !== null && daysToExpiry > 0 && daysToExpiry <= 30, daysToExpiry }; }); return { ok: true, result: { totalItems: items.length, lowStock: alerts.filter(a => a.lowStock).length, expired: alerts.filter(a => a.expired).length, nearExpiry: alerts.filter(a => a.nearExpiry).length, alerts: alerts.filter(a => a.lowStock || a.expired || a.nearExpiry), notComputed: alerts.filter(a => a.missingInputs.length).length, allClear: alerts.every(a => !a.missingInputs.length && !a.lowStock && !a.expired && !a.nearExpiry) } }; };
  // checkRecalls:true → each item name is checked against openFDA drug
  // enforcement reports (ongoing recalls). Failures stay per-item NOT_COMPUTED.
  registerLensAction("pharmacy", "inventoryAlert", (ctx, artifact, params = {}) => {
    const r = inventoryAlertSync(ctx, artifact, params);
    if (!(params?.checkRecalls === true || artifact?.data?.checkRecalls === true) || !r.ok || !Array.isArray(artifact?.data?.inventory)) return r;
    return (async () => {
      const names = [...new Set(artifact.data.inventory.map(i => String(i?.name || "").trim()).filter(Boolean))].slice(0, 10);
      const recalls = [];
      for (const name of names) {
        const url = `${OPENFDA_BASE}/enforcement.json?search=${encodeURIComponent(`product_description:"${name}" AND status:"Ongoing"`)}&limit=5`;
        try {
          const res = await globalThis.fetch(url);
          if (res.status === 404) { recalls.push({ name, recalls: [], status: "COMPUTED" }); continue; }
          if (!res.ok) throw new Error(`openFDA ${res.status}`);
          const data = await res.json();
          recalls.push({ name, status: "COMPUTED", recalls: (data.results || []).map(x => ({ recallNumber: x.recall_number, classification: x.classification, reason: x.reason_for_recall, initiated: x.recall_initiation_date, firm: x.recalling_firm })) });
        } catch (e) { recalls.push({ name, status: "NOT_COMPUTED", reason: e instanceof Error ? e.message : String(e) }); }
      }
      return { ...r, result: { ...r.result, recallCheck: recalls, activeRecalls: recalls.filter(x => x.recalls?.length).length, recallProvenance: { source: "openFDA drug enforcement API", url: `${OPENFDA_BASE}/enforcement.json` } } };
    })();
  });
  registerLensAction("pharmacy", "formularySearch", (ctx, artifact, _params) => { const query = (artifact.data?.query || artifact.data?.drugName || "").toLowerCase(); const formulary = artifact.data?.formulary || []; if (!query) return { ok: true, result: { message: "Provide a drug name to search." } }; const matches = formulary.filter(f => (f.name || f.genericName || "").toLowerCase().includes(query) || (f.brandName || "").toLowerCase().includes(query)); return { ok: true, result: { query, matches: matches.map(m => ({ generic: m.genericName || m.name, brand: m.brandName || "", tier: m.tier || "unknown", covered: m.covered !== false, priorAuth: m.priorAuth || false })), found: matches.length, formularySize: formulary.length } }; });

  /**
   * drug-label — Full FDA-approved label by drug name.
   * params: { drug: string }
   */
  registerLensAction("pharmacy", "drug-label", async (_ctx, _artifact, params = {}) => {
    const drug = String(params.drug || "").trim();
    if (!drug) return { ok: false, error: "drug required" };
    try {
      const label = await openfdaLabelLookup(drug);
      if (!label) return { ok: false, error: `no FDA label found for: ${drug}` };
      const pick = (k) => Array.isArray(label[k]) ? label[k][0] : null;
      return {
        ok: true,
        result: {
          query: drug,
          genericName: label.openfda?.generic_name?.[0] || null,
          brandName: label.openfda?.brand_name?.[0] || null,
          manufacturer: label.openfda?.manufacturer_name?.[0] || null,
          productType: label.openfda?.product_type?.[0] || null,
          route: label.openfda?.route?.[0] || null,
          rxOtc: label.openfda?.rxotc?.[0] || null,
          indications: pick("indications_and_usage"),
          dosageAndAdministration: pick("dosage_and_administration"),
          warnings: pick("warnings"),
          contraindications: pick("contraindications"),
          adverseReactions: pick("adverse_reactions"),
          drugInteractions: pick("drug_interactions"),
          mechanismOfAction: pick("mechanism_of_action"),
          pregnancyCategory: pick("pregnancy"),
          spIDsetId: label.set_id,
          source: "openfda-drug-label",
        },
      };
    } catch (e) {
      return { ok: false, error: `openfda unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * adverse-events — Real adverse event reports via OpenFDA FAERS.
   * params: { drug: string, since?: "YYYYMMDD", until?: "YYYYMMDD" }
   */
  registerLensAction("pharmacy", "adverse-events", async (_ctx, _artifact, params = {}) => {
    const drug = String(params.drug || "").trim();
    if (!drug) return { ok: false, error: "drug required" };
    const apiKey = process.env.OPENFDA_API_KEY;
    const keyParam = apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : "";
    const since = params.since && /^\d{8}$/.test(String(params.since))
      ? `+AND+receivedate:[${params.since}+TO+${params.until && /^\d{8}$/.test(String(params.until)) ? params.until : new Date().toISOString().slice(0, 10).replace(/-/g, "")}]`
      : "";
    try {
      const url = `${OPENFDA_BASE}/event.json?search=patient.drug.medicinalproduct:"${encodeURIComponent(drug)}"${since}&count=patient.reaction.reactionmeddrapt.exact&limit=20${keyParam}`;
      const r = await fetch(url);
      if (r.status === 404) {
        return { ok: true, result: { drug, reportCount: 0, topReactions: [], source: "openfda-faers", note: "no reports found" } };
      }
      if (!r.ok) {
        if (r.status === 429) return { ok: false, error: "openfda rate limit exceeded — set OPENFDA_API_KEY env" };
        throw new Error(`openfda ${r.status}`);
      }
      const data = await r.json();
      const topReactions = (data.results || []).map((rec) => ({ term: rec.term, count: rec.count }));
      const reportCount = topReactions.reduce((s, rec) => s + rec.count, 0);
      return {
        ok: true,
        result: {
          drug, reportCount, topReactions,
          since: params.since || null,
          source: "openfda-faers",
          disclaimer: "FAERS reports are voluntary submissions and DO NOT establish causality. Underreporting is significant.",
        },
      };
    } catch (e) {
      return { ok: false, error: `openfda unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── GoodRx + MyTherapy 2026 parity ─────────────────────────────────
  // Medications, dose schedules + adherence, refills, pharmacy price
  // comparison, coupons, health measurements, journal. All STATE-backed,
  // per-user scoped, real math. Not medical advice.

  function getRxState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.pharmacyLens) STATE.pharmacyLens = {};
    const s = STATE.pharmacyLens;
    for (const k of [
      "medications", "schedules", "doses", "refills", "pharmacies",
      "prices", "coupons", "measurements", "journal",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveRxState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const rid = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const rnow = () => new Date().toISOString();
  const raid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const rlistB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const rnum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const rclean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const rday = (v) => rclean(v, 10).slice(0, 10);
  const findMed = (s, userId, medId) => (s.medications.get(userId) || []).find((m) => m.id === medId) || null;
  const RX_DAY = 86400000;

  // ── Medications ─────────────────────────────────────────────────────
  registerLensAction("pharmacy", "med-add", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = rclean(params.name, 120);
    if (!name) return { ok: false, error: "medication name required" };
    const med = {
      id: rid("rx"), name,
      strength: rclean(params.strength, 60) || null,
      form: rclean(params.form, 40).toLowerCase() || "tablet",
      condition: rclean(params.condition, 120) || null,
      prescriber: rclean(params.prescriber || params.prescribingDoctor, 120) || null,
      quantity: Math.max(0, Math.round(rnum(params.quantity))),
      refillsRemaining: Math.max(0, Math.round(rnum(params.refillsRemaining))),
      archived: false, createdAt: rnow(),
    };
    rlistB(s.medications, raid(ctx)).push(med);
    saveRxState();
    return { ok: true, result: { medication: med } };
  });

  registerLensAction("pharmacy", "med-list", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let meds = (s.medications.get(raid(ctx)) || []);
    if (!params.includeArchived) meds = meds.filter((m) => !m.archived);
    return {
      ok: true,
      result: {
        medications: meds.map((m) => ({ ...m, hasSchedule: s.schedules.has(m.id) })),
        count: meds.length,
      },
    };
  });

  registerLensAction("pharmacy", "med-update", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const med = findMed(s, raid(ctx), params.id);
    if (!med) return { ok: false, error: "medication not found" };
    for (const f of ["strength", "condition", "prescriber"]) {
      if (params[f] != null) med[f] = rclean(params[f], 120) || null;
    }
    if (params.quantity != null) med.quantity = Math.max(0, Math.round(rnum(params.quantity)));
    if (params.refillsRemaining != null) med.refillsRemaining = Math.max(0, Math.round(rnum(params.refillsRemaining)));
    saveRxState();
    return { ok: true, result: { medication: med } };
  });

  registerLensAction("pharmacy", "med-archive", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const med = findMed(s, raid(ctx), params.id);
    if (!med) return { ok: false, error: "medication not found" };
    const wantArchived = params.unarchive !== true;
    if (med.archived === wantArchived) return { ok: true, unchanged: true, result: { medication: med } };
    med.archived = wantArchived;
    if (wantArchived) {
      for (const rf of (s.refills.get(raid(ctx)) || [])) {
        if (rf.medId === med.id && ["requested", "processing", "ready"].includes(rf.status)) {
          rf.status = "cancelled";
          rf.cancelledBecause = "medication_archived";
        }
      }
    }
    saveRxState();
    return { ok: true, result: { medication: med } };
  });

  // dose math helpers
  function scheduledPerDay(schedule) {
    if (!schedule) return 0;
    return (schedule.times || []).length;
  }
  function adherenceFor(s, medId, days) {
    const schedule = s.schedules.get(medId);
    if (!schedule) return { scheduled: 0, taken: 0, pct: null };
    const perDay = scheduledPerDay(schedule);
    const logs = s.doses.get(medId) || [];
    const cutoff = Date.now() - days * RX_DAY;
    const recent = logs.filter((d) => new Date(d.createdAt).getTime() >= cutoff);
    const taken = recent.filter((d) => d.status === "taken").length;
    const scheduled = perDay * days;
    return { scheduled, taken, pct: scheduled > 0 ? Math.round((taken / scheduled) * 100) : null };
  }

  // ── Adherence RISK score ────────────────────────────────────────────
  // A transparent, DETERMINISTIC heuristic — fixed coefficients, no
  // learned/trained model (Concord has no per-user clinical training
  // corpus, so a real "AI prediction" claim here would be fabrication).
  // Built ONLY from signals already stored above: trailing adherence %
  // (adherenceFor), the length of the most recent run of missed/skipped
  // doses (s.doses), days-of-supply (quantity ÷ scheduled-per-day, the
  // same math refills-due already uses), and refillsRemaining. The same
  // logged history always produces the same score — no Math.random, no
  // LLM call, no per-user model weights.
  //
  //   score = round(
  //       0.45 * adherenceGap        // 100 − trailing adherence% (adherenceFor), clamped [0,100]
  //     + 0.25 * streakComponent     // min(missedOrSkippedStreak, 5) / 5 * 100
  //     + 0.20 * supplyComponent     // daysOfSupply<=0 → 100, else clamp(100 − daysOfSupply/14*100, 0, 100)
  //     + 0.10 * refillComponent     // refillsRemaining===0 → 100, ===1 → 40, else 0
  //   ), clamped to [0, 100]
  //
  // Weights sum to 1.0. Trailing adherence dominates (0.45) because it's
  // the single strongest, most-directly-observed signal; the other three
  // are secondary amplifiers — a patient who is BOTH inconsistent AND out
  // of supply/refills is a materially different (higher) risk than one
  // who is merely inconsistent with plenty of medication on hand.
  // Bands: score>=60 "high", score>=30 "moderate", else "low".
  const RISK_MIN_LOGGED_DOSES = 3; // fewer real dose-log entries than this and the signal is too thin to trust
  const RISK_STREAK_CAP = 5;
  const RISK_SUPPLY_HORIZON_DAYS = 14;
  const RISK_WEIGHTS = { adherence: 0.45, streak: 0.25, supply: 0.20, refill: 0.10 };
  const RISK_DISCLAIMER = "Heuristic estimate computed from your own logged dose, refill, and supply history using a transparent fixed-weight formula — NOT an AI or machine-learned prediction (Concord has no per-user clinical training data to train one on). This is a risk indicator, not a certainty, and not medical advice; verify any concerns with a pharmacist or prescriber.";

  function recentMissedOrSkippedStreak(logs) {
    const sorted = [...logs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    let streak = 0;
    for (const log of sorted) {
      if (log.status === "missed" || log.status === "skipped") streak += 1;
      else break;
    }
    return streak;
  }

  function computeAdherenceRisk(s, med, days) {
    const schedule = s.schedules.get(med.id);
    const perDay = scheduledPerDay(schedule);
    const logs = s.doses.get(med.id) || [];
    if (!schedule || perDay <= 0 || logs.length < RISK_MIN_LOGGED_DOSES) {
      return {
        medId: med.id, name: med.name, insufficientData: true,
        loggedDoses: logs.length,
        reason: (!schedule || perDay <= 0)
          ? "no dose schedule set yet"
          : `only ${logs.length} dose${logs.length === 1 ? "" : "s"} logged (need ${RISK_MIN_LOGGED_DOSES}+ to estimate)`,
      };
    }
    const adherence = adherenceFor(s, med.id, days);
    const adherenceGap = adherence.pct == null ? 0 : Math.max(0, Math.min(100, 100 - adherence.pct));
    const missedStreak = recentMissedOrSkippedStreak(logs);
    const streakComponent = Math.min(missedStreak, RISK_STREAK_CAP) / RISK_STREAK_CAP * 100;
    const daysOfSupply = Math.floor(med.quantity / perDay);
    const supplyComponent = daysOfSupply <= 0
      ? 100
      : Math.max(0, Math.min(100, 100 - (daysOfSupply / RISK_SUPPLY_HORIZON_DAYS) * 100));
    const refillsRemaining = med.refillsRemaining;
    const refillComponent = refillsRemaining === 0 ? 100 : refillsRemaining === 1 ? 40 : 0;

    const rawScore =
      RISK_WEIGHTS.adherence * adherenceGap +
      RISK_WEIGHTS.streak * streakComponent +
      RISK_WEIGHTS.supply * supplyComponent +
      RISK_WEIGHTS.refill * refillComponent;
    const score = Math.max(0, Math.min(100, Math.round(rawScore)));
    const band = score >= 60 ? "high" : score >= 30 ? "moderate" : "low";

    return {
      medId: med.id, name: med.name, insufficientData: false,
      score, band,
      factors: [
        { factor: "trailing_adherence_pct", value: adherence.pct, windowDays: days, weight: RISK_WEIGHTS.adherence, contribution: Math.round(RISK_WEIGHTS.adherence * adherenceGap) },
        { factor: "recent_missed_or_skipped_streak", value: missedStreak, weight: RISK_WEIGHTS.streak, contribution: Math.round(RISK_WEIGHTS.streak * streakComponent) },
        { factor: "days_of_supply", value: daysOfSupply, weight: RISK_WEIGHTS.supply, contribution: Math.round(RISK_WEIGHTS.supply * supplyComponent) },
        { factor: "refills_remaining", value: refillsRemaining, weight: RISK_WEIGHTS.refill, contribution: Math.round(RISK_WEIGHTS.refill * refillComponent) },
      ],
    };
  }

  registerLensAction("pharmacy", "med-detail", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const med = findMed(s, raid(ctx), params.id);
    if (!med) return { ok: false, error: "medication not found" };
    const schedule = s.schedules.get(med.id) || null;
    const perDay = scheduledPerDay(schedule);
    return {
      ok: true,
      result: {
        medication: med, schedule,
        adherence30d: adherenceFor(s, med.id, 30),
        daysOfSupply: perDay > 0 ? Math.floor(med.quantity / perDay) : null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Dose schedules + logging ────────────────────────────────────────
  registerLensAction("pharmacy", "schedule-set", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const med = findMed(s, raid(ctx), params.medId);
    if (!med) return { ok: false, error: "medication not found" };
    const times = Array.isArray(params.times)
      ? params.times.map((t) => rclean(t, 5)).filter((t) => /^\d{1,2}:\d{2}$/.test(t)).slice(0, 12)
      : [];
    if (!times.length) return { ok: false, error: "at least one valid HH:MM time required" };
    const schedule = {
      medId: med.id, times: times.sort(),
      doseAmount: rclean(params.doseAmount, 40) || "1 dose",
      daysOfWeek: Array.isArray(params.daysOfWeek) && params.daysOfWeek.length
        ? params.daysOfWeek.map((d) => Math.max(0, Math.min(6, Math.round(rnum(d)))))
        : [0, 1, 2, 3, 4, 5, 6],
      updatedAt: rnow(),
    };
    s.schedules.set(med.id, schedule);
    saveRxState();
    return { ok: true, result: { schedule } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "dose-log", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const med = findMed(s, raid(ctx), params.medId);
    if (!med) return { ok: false, error: "medication not found" };
    const status = ["taken", "skipped", "missed"].includes(String(params.status).toLowerCase())
      ? String(params.status).toLowerCase() : "taken";
    const entry = {
      id: rid("dose"), medId: med.id, status,
      scheduledTime: rclean(params.scheduledTime, 5) || null,
      date: rday(params.date) || rday(rnow()),
      createdAt: rnow(),
    };
    rlistB(s.doses, med.id).push(entry);
    if (status === "taken" && med.quantity > 0) med.quantity -= 1;
    saveRxState();
    return { ok: true, result: { dose: entry, quantityRemaining: med.quantity } };
  });

  registerLensAction("pharmacy", "dose-undo", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const med = findMed(s, raid(ctx), params.medId);
    if (!med) return { ok: false, error: "medication not found" };
    const list = s.doses.get(med.id) || [];
    let i = params.id ? list.findIndex((d) => d.id === params.id) : -1;
    if (i < 0 && params.scheduledTime) {
      for (let n = list.length - 1; n >= 0; n -= 1) {
        if (list[n].scheduledTime === params.scheduledTime) { i = n; break; }
      }
    }
    if (i < 0) i = list.length - 1;
    if (i < 0) return { ok: false, error: "dose not found" };
    const [dose] = list.splice(i, 1);
    if (dose.status === "taken") med.quantity += 1;
    saveRxState();
    return { ok: true, result: { dose, quantityRemaining: med.quantity } };
  });

  registerLensAction("pharmacy", "dose-history", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const meds = s.medications.get(userId) || [];
    const medIds = params.medId
      ? (findMed(s, userId, params.medId) ? [String(params.medId)] : [])
      : meds.map((m) => m.id);
    const medName = new Map(meds.map((m) => [m.id, m.name]));
    const doses = [];
    for (const id of medIds) {
      for (const d of s.doses.get(id) || []) doses.push({ ...d, medName: medName.get(id) || null });
    }
    doses.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ok: true, result: { doses: doses.slice(0, 100), count: doses.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "adherence-report", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const days = Math.max(1, Math.min(365, Math.round(rnum(params.days, 30))));
    const meds = (s.medications.get(userId) || []).filter((m) => !m.archived);
    const perMed = meds.map((m) => ({ medId: m.id, name: m.name, ...adherenceFor(s, m.id, days) }));
    const scored = perMed.filter((x) => x.pct != null);
    const overall = scored.length
      ? Math.round(scored.reduce((a, x) => a + x.pct, 0) / scored.length)
      : null;
    return { ok: true, result: { windowDays: days, overall, perMed } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "today-doses", (ctx, _a, _params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const today = rday(rnow());
    const dow = new Date().getDay();
    const doses = [];
    for (const med of (s.medications.get(userId) || []).filter((m) => !m.archived)) {
      const schedule = s.schedules.get(med.id);
      if (!schedule || !schedule.daysOfWeek.includes(dow)) continue;
      const logs = (s.doses.get(med.id) || []).filter((d) => d.date === today);
      for (const time of schedule.times) {
        const log = logs.find((d) => d.scheduledTime === time);
        doses.push({
          medId: med.id, medName: med.name, time,
          doseAmount: schedule.doseAmount,
          status: log ? log.status : "pending",
        });
      }
    }
    doses.sort((a, b) => a.time.localeCompare(b.time));
    return {
      ok: true,
      result: {
        doses,
        total: doses.length,
        taken: doses.filter((d) => d.status === "taken").length,
        pending: doses.filter((d) => d.status === "pending").length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Refills ─────────────────────────────────────────────────────────
  registerLensAction("pharmacy", "refill-request", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const med = findMed(s, raid(ctx), params.medId);
    if (!med) return { ok: false, error: "medication not found" };
    const refill = {
      id: rid("rf"), medId: med.id, medName: med.name,
      pharmacy: rclean(params.pharmacy, 120) || null,
      status: "requested",
      requestedAt: rnow(),
    };
    rlistB(s.refills, raid(ctx)).push(refill);
    saveRxState();
    return { ok: true, result: { refill } };
  });

  registerLensAction("pharmacy", "refill-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const refills = [...(s.refills.get(raid(ctx)) || [])]
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
    return { ok: true, result: { refills, count: refills.length } };
  });

  registerLensAction("pharmacy", "refill-update", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const refill = (s.refills.get(userId) || []).find((r) => r.id === params.id);
    if (!refill) return { ok: false, error: "refill not found" };
    const status = ["requested", "processing", "ready", "picked_up", "cancelled"].includes(String(params.status).toLowerCase())
      ? String(params.status).toLowerCase() : refill.status;
    refill.status = status;
    if (status === "picked_up") {
      const med = findMed(s, userId, refill.medId);
      if (med) {
        if (med.refillsRemaining > 0) med.refillsRemaining -= 1;
        med.quantity += Math.max(0, Math.round(rnum(params.quantityAdded, 30)));
      }
    }
    saveRxState();
    return { ok: true, result: { refill } };
  });

  registerLensAction("pharmacy", "refills-due", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const due = [];
    for (const med of (s.medications.get(userId) || []).filter((m) => !m.archived)) {
      const perDay = scheduledPerDay(s.schedules.get(med.id));
      const daysOfSupply = perDay > 0 ? Math.floor(med.quantity / perDay) : null;
      if (daysOfSupply != null && daysOfSupply <= 7) {
        due.push({
          medId: med.id, name: med.name, quantity: med.quantity,
          daysOfSupply, refillsRemaining: med.refillsRemaining,
          urgency: daysOfSupply <= 2 ? "critical" : "soon",
        });
      }
    }
    due.sort((a, b) => a.daysOfSupply - b.daysOfSupply);
    return { ok: true, result: { due, count: due.length } };
  });

  // ── Doctor / provider appointments ──────────────────────────────────
  // A per-user appointment tracker (Medisafe/GoodRx don't have one; this
  // is a genuine gap-close, not a parity clone). Status is a small state
  // machine:
  //   scheduled -> completed | cancelled | missed   (each terminal)
  // Terminal statuses can never transition again — an appointment that
  // already happened or was cancelled doesn't un-happen; book a new one
  // instead. Rescheduling (changing dateTime) is only allowed while
  // status === "scheduled" for the same reason. Non-status/non-dateTime
  // fields (reason, location, phone, notes, relatedMedId) stay editable
  // in every status so post-visit notes can be added after the fact.
  // relatedMedId is OPTIONAL — most appointments (annual physical, a
  // general checkup) aren't about any one tracked medication; when given,
  // it's validated via the same findMed lookup refill-request uses, so a
  // bogus id is honestly rejected rather than silently stored.
  const APPT_STATUSES = ["scheduled", "completed", "cancelled", "missed"];
  const APPT_TERMINAL = ["completed", "cancelled", "missed"];

  // A datetime-local edit can concatenate the year (2026 → 52026). Reject
  // that instead of storing it. A real ISO instant with a 4-digit year in
  // range is kept as the caller sent it.
  function appointmentInstant(raw) {
    const v = String(raw || "").trim();
    if (!v) return null;
    const year = /^(\d+)/.exec(v);
    if (!year || year[1].length !== 4) return null;
    const t = Date.parse(v);
    if (!Number.isFinite(t)) return null;
    const y = new Date(t).getUTCFullYear();
    if (y < 1900 || y > 2100) return null;
    return v.slice(0, 40);
  }

  registerLensAction("pharmacy", "appointment-add", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const providerName = rclean(params.providerName, 120);
    if (!providerName) return { ok: false, error: "providerName required" };
    const dateTime = appointmentInstant(params.dateTime);
    if (!dateTime) return { ok: false, error: "dateTime required" };
    let relatedMedId = null, relatedMedName = null;
    if (params.relatedMedId != null && params.relatedMedId !== "") {
      const med = findMed(s, userId, params.relatedMedId);
      if (!med) return { ok: false, error: "related medication not found" };
      relatedMedId = med.id; relatedMedName = med.name;
    }
    const appt = {
      id: rid("appt"), providerName,
      providerType: rclean(params.providerType, 60).toLowerCase() || null,
      dateTime,
      reason: rclean(params.reason, 200) || null,
      location: rclean(params.location, 200) || null,
      phone: rclean(params.phone, 40) || null,
      relatedMedId, relatedMedName,
      notes: null,
      status: "scheduled",
      createdAt: rnow(), updatedAt: rnow(),
    };
    rlistB(s.appointments, userId).push(appt);
    saveRxState();
    return { ok: true, result: { appointment: appt } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // appointment-list — every appointment for the caller, newest-scheduled
  // first, each stamped with a derived `when: "upcoming"|"past"`.
  // "upcoming" = still status "scheduled" AND dateTime hasn't passed yet;
  // anything completed/cancelled/missed, or scheduled-but-elapsed, is
  // "past". Mirrors refills-due's derived-not-stored status pattern.
  registerLensAction("pharmacy", "appointment-list", (ctx, _a, _params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const now = Date.now();
    const withWhen = (s.appointments.get(userId) || []).map((a) => {
      const t = Date.parse(a.dateTime);
      const when = a.status === "scheduled" && Number.isFinite(t) && t >= now ? "upcoming" : "past";
      return { ...a, when };
    });
    withWhen.sort((a, b) => String(a.dateTime).localeCompare(String(b.dateTime)));
    const upcoming = withWhen.filter((a) => a.when === "upcoming");
    const past = withWhen.filter((a) => a.when === "past");
    return {
      ok: true,
      result: {
        appointments: withWhen, count: withWhen.length,
        upcoming, upcomingCount: upcoming.length,
        past, pastCount: past.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // appointments-due — upcoming-only view within a lookahead window
  // (default 14 days), the appointment analogue of refills-due, for
  // dashboard surfacing.
  registerLensAction("pharmacy", "appointments-due", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const daysAhead = Math.max(1, Math.min(365, Math.round(rnum(params.daysAhead, 14))));
    const now = Date.now();
    const cutoff = now + daysAhead * RX_DAY;
    const due = [];
    for (const a of s.appointments.get(userId) || []) {
      if (a.status !== "scheduled") continue;
      const t = Date.parse(a.dateTime);
      if (!Number.isFinite(t) || t < now || t > cutoff) continue;
      const daysUntil = Math.ceil((t - now) / RX_DAY);
      due.push({ ...a, daysUntil, urgency: daysUntil <= 1 ? "imminent" : daysUntil <= 3 ? "soon" : "upcoming" });
    }
    due.sort((a, b) => a.daysUntil - b.daysUntil);
    return { ok: true, result: { due, count: due.length, daysAhead } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "appointment-update", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const appt = (s.appointments.get(userId) || []).find((a) => a.id === params.id);
    if (!appt) return { ok: false, error: "appointment not found" };

    if (params.status != null) {
      const status = String(params.status).toLowerCase();
      if (!APPT_STATUSES.includes(status)) {
        return { ok: false, error: `status must be one of ${APPT_STATUSES.join("/")}` };
      }
      if (APPT_TERMINAL.includes(appt.status)) {
        return { ok: false, error: `appointment is already ${appt.status} and cannot change status` };
      }
      appt.status = status;
    }
    if (params.dateTime != null) {
      if (APPT_TERMINAL.includes(appt.status)) {
        return { ok: false, error: `cannot reschedule an appointment that is already ${appt.status}` };
      }
      const dt = appointmentInstant(params.dateTime);
      if (!dt) return { ok: false, error: "dateTime cannot be blank" };
      appt.dateTime = dt;
    }
    if (params.providerName != null) {
      const pname = rclean(params.providerName, 120);
      if (!pname) return { ok: false, error: "providerName cannot be blank" };
      appt.providerName = pname;
    }
    if (params.providerType != null) appt.providerType = rclean(params.providerType, 60).toLowerCase() || null;
    for (const f of ["reason", "location", "phone"]) {
      if (params[f] != null) appt[f] = rclean(params[f], 200) || null;
    }
    if (params.notes != null) appt.notes = rclean(params.notes, 1000) || null;
    if (params.relatedMedId !== undefined) {
      if (params.relatedMedId === null || params.relatedMedId === "") {
        appt.relatedMedId = null; appt.relatedMedName = null;
      } else {
        const med = findMed(s, userId, params.relatedMedId);
        if (!med) return { ok: false, error: "related medication not found" };
        appt.relatedMedId = med.id; appt.relatedMedName = med.name;
      }
    }
    appt.updatedAt = rnow();
    saveRxState();
    return { ok: true, result: { appointment: appt } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "appointment-delete", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const list = s.appointments.get(userId) || [];
    const idx = list.findIndex((a) => a.id === params.id);
    if (idx === -1) return { ok: false, error: "appointment not found" };
    list.splice(idx, 1);
    saveRxState();
    return { ok: true, result: { deleted: true, id: params.id } };
  });

  // ── Pharmacies + price comparison ───────────────────────────────────
  registerLensAction("pharmacy", "pharmacy-add", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = rclean(params.name, 120);
    if (!name) return { ok: false, error: "pharmacy name required" };
    const ph = {
      id: rid("ph"), name,
      address: rclean(params.address, 200) || null,
      phone: rclean(params.phone, 40) || null,
      createdAt: rnow(),
    };
    rlistB(s.pharmacies, raid(ctx)).push(ph);
    saveRxState();
    return { ok: true, result: { pharmacy: ph } };
  });

  registerLensAction("pharmacy", "pharmacy-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { pharmacies: s.pharmacies.get(raid(ctx)) || [] } };
  });

  // ── Physical pharmacy locator (real, keyless, federal) ──────────────
  // `pharmacy-add`/`pharmacy-list` above are user-entered contacts — not
  // a live directory. `locate` closes that gap with the CMS NPPES NPI
  // Registry (npiregistry.cms.hhs.gov), the free/keyless federal
  // directory of NPI-registered healthcare organizations, filtered to
  // taxonomy_description=Pharmacy. City + state lookup is the honest
  // first version this ships with (no geolocation/distance yet — NPPES
  // doesn't return lat/lng). Renders ONLY fields NPPES actually returns
  // (name / npi / address / city / state / postalCode / phone) — no
  // invented ratings, hours, or distance. Unreachable registry → honest
  // {ok:false, reason:'nppes_unreachable'}; a real query with zero
  // matches → honest {ok:true, results:[]}, never a fabricated pharmacy.
  const NPPES_BASE = "https://npiregistry.cms.hhs.gov/api/";

  function nppesAddressFor(rec) {
    const addrs = Array.isArray(rec?.addresses) ? rec.addresses : [];
    return addrs.find((a) => String(a?.address_purpose || "").toUpperCase() === "LOCATION") || addrs[0] || null;
  }

  registerLensAction("pharmacy", "locate", async (_ctx, _a, params = {}) => {
    const city = rclean(params.city, 100);
    const stateRaw = rclean(params.state, 10).toUpperCase();
    if (!city || !stateRaw) return { ok: false, error: "city and state are required" };
    if (!/^[A-Z]{2}$/.test(stateRaw)) return { ok: false, error: "state must be a 2-letter USPS code (e.g. CA)" };
    const state = stateRaw;
    const name = rclean(params.name, 120);
    const limit = Math.max(1, Math.min(50, Math.round(rnum(params.limit, 20))));

    const qs = new URLSearchParams({
      version: "2.1",
      taxonomy_description: "Pharmacy",
      city, state,
      limit: String(limit),
    });
    if (name) qs.set("organization_name", name);
    const url = `${NPPES_BASE}?${qs.toString()}`;

    let data;
    try {
      data = await cachedFetchJson(url, { ttlMs: 6 * 60 * 60 * 1000, timeoutMs: 8000 });
    } catch (e) {
      return { ok: false, reason: "nppes_unreachable", error: `NPPES registry unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }

    if (Array.isArray(data?.Errors) && data.Errors.length) {
      return { ok: false, reason: "nppes_invalid_query", error: data.Errors.map((e) => e?.description || e?.field || "invalid query").join("; ") };
    }

    const rows = Array.isArray(data?.results) ? data.results : [];
    const results = rows
      .map((rec) => {
        const addr = nppesAddressFor(rec);
        const streetLine = addr ? [addr.address_1, addr.address_2].filter(Boolean).join(" ") : "";
        return {
          name: rec?.basic?.organization_name || rec?.basic?.name || null,
          npi: rec?.number || null,
          address: streetLine || null,
          city: addr?.city || null,
          state: addr?.state || null,
          postalCode: addr?.postal_code || null,
          phone: addr?.telephone_number || null,
        };
      })
      .filter((r) => r.name || r.npi);

    return {
      ok: true,
      result: {
        query: { city, state, name: name || null, limit },
        results,
        count: results.length,
        source: "nppes-npi-registry",
        disclaimer: "Sourced from the CMS NPPES NPI Registry — a federal directory of NPI-registered organizations, not a live inventory/hours/ratings feed. Verify hours and stock by calling ahead.",
      },
    };
  });

  registerLensAction("pharmacy", "price-record", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const drugName = rclean(params.drugName, 120);
    if (!drugName) return { ok: false, error: "drugName required" };
    const cashPrice = rnum(params.cashPrice);
    if (cashPrice <= 0) return { ok: false, error: "cashPrice must be > 0" };
    const userId = raid(ctx);
    const pharmacy = (s.pharmacies.get(userId) || []).find((p) => p.id === params.pharmacyId);
    const couponPrice = params.couponPrice != null ? Math.max(0, rnum(params.couponPrice)) : null;
    const rec = {
      id: rid("pr"), drugName: drugName.toLowerCase(),
      pharmacyId: params.pharmacyId ? String(params.pharmacyId) : null,
      pharmacyName: pharmacy ? pharmacy.name : rclean(params.pharmacyName, 120) || "Unknown pharmacy",
      cashPrice: Math.round(cashPrice * 100) / 100,
      couponPrice: couponPrice != null ? Math.round(couponPrice * 100) / 100 : null,
      recordedAt: rnow(),
    };
    rlistB(s.prices, userId).push(rec);
    saveRxState();
    return { ok: true, result: { price: rec } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "price-delete", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.prices.get(raid(ctx)) || [];
    const i = list.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "price not found" };
    list.splice(i, 1);
    saveRxState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("pharmacy", "price-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const prices = [...(s.prices.get(raid(ctx)) || [])].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    return { ok: true, result: { prices, count: prices.length } };
  });

  registerLensAction("pharmacy", "price-compare", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const drugName = rclean(params.drugName, 120).toLowerCase();
    if (!drugName) return { ok: false, error: "drugName required" };
    const rows = (s.prices.get(raid(ctx)) || [])
      .filter((p) => p.drugName === drugName)
      .map((p) => ({ ...p, effectivePrice: p.couponPrice != null ? p.couponPrice : p.cashPrice }))
      .sort((a, b) => a.effectivePrice - b.effectivePrice);
    if (!rows.length) {
      return { ok: true, result: { drugName, quotes: [], lowest: null, highest: null, savings: 0 } };
    }
    const lowest = rows[0].effectivePrice;
    const highest = rows[rows.length - 1].effectivePrice;
    return {
      ok: true,
      result: {
        drugName,
        quotes: rows.map((r, i) => ({ ...r, rank: i + 1, isBest: i === 0 })),
        lowest, highest,
        savings: Math.round((highest - lowest) * 100) / 100,
        savingsPct: highest > 0 ? Math.round(((highest - lowest) / highest) * 100) : 0,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Coupons ─────────────────────────────────────────────────────────
  registerLensAction("pharmacy", "coupon-save", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const drugName = rclean(params.drugName, 120);
    if (!drugName) return { ok: false, error: "drugName required" };
    const coupon = {
      id: rid("cp"), drugName,
      pharmacyName: rclean(params.pharmacyName, 120) || null,
      discountedPrice: Math.max(0, rnum(params.discountedPrice)),
      code: rclean(params.code, 60) || null,
      createdAt: rnow(),
    };
    rlistB(s.coupons, raid(ctx)).push(coupon);
    saveRxState();
    return { ok: true, result: { coupon } };
  });

  registerLensAction("pharmacy", "coupon-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { coupons: [...(s.coupons.get(raid(ctx)) || [])].reverse() } };
  });

  // ── Health measurements ─────────────────────────────────────────────
  const MEASUREMENT_KINDS = ["blood_pressure", "weight", "glucose", "heart_rate", "temperature", "oxygen"];
  registerLensAction("pharmacy", "measurement-log", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const kind = String(params.kind || "").toLowerCase();
    if (!MEASUREMENT_KINDS.includes(kind)) return { ok: false, error: `kind must be one of ${MEASUREMENT_KINDS.join("/")}` };
    const value = rnum(params.value);
    if (value <= 0) return { ok: false, error: "value must be > 0" };
    const entry = {
      id: rid("ms"), kind, value: Math.round(value * 100) / 100,
      value2: params.value2 != null ? Math.round(rnum(params.value2) * 100) / 100 : null,
      date: rday(params.date) || rday(rnow()),
      note: rclean(params.note, 200) || null,
      createdAt: rnow(),
    };
    rlistB(s.measurements, raid(ctx)).push(entry);
    saveRxState();
    return { ok: true, result: { measurement: entry } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "measurement-history", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const all = s.measurements.get(raid(ctx)) || [];
    const kind = params.kind ? String(params.kind).toLowerCase() : null;
    let series = kind ? all.filter((m) => m.kind === kind) : all.slice();
    series.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    let trend = "no_data";
    if (kind && series.length >= 2) {
      const delta = series[series.length - 1].value - series[series.length - 2].value;
      trend = delta > 0.5 ? "up" : delta < -0.5 ? "down" : "stable";
    }
    const kinds = [...new Set(all.map((m) => m.kind))];
    return {
      ok: true,
      result: {
        series, trend, kinds,
        latest: series.length ? series[series.length - 1] : null,
      },
    };
  });

  // ── Symptom / health journal ────────────────────────────────────────
  registerLensAction("pharmacy", "journal-add", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const note = rclean(params.note, 1000);
    if (!note) return { ok: false, error: "note required" };
    const entry = {
      id: rid("jr"), note,
      mood: rclean(params.mood, 40).toLowerCase() || null,
      symptoms: Array.isArray(params.symptoms)
        ? params.symptoms.map((x) => rclean(x, 60)).filter(Boolean).slice(0, 20) : [],
      date: rday(params.date) || rday(rnow()),
      createdAt: rnow(),
    };
    rlistB(s.journal, raid(ctx)).push(entry);
    saveRxState();
    return { ok: true, result: { entry } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "journal-delete", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.journal.get(raid(ctx)) || [];
    const i = list.findIndex((e) => e.id === params.id);
    if (i < 0) return { ok: false, error: "journal entry not found" };
    list.splice(i, 1);
    saveRxState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("pharmacy", "journal-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // Newest-first. createdAt is millisecond ISO — two adds in the same ms tie,
    // and a stable sort would then surface the OLDER entry first. Break ties by
    // insertion position (later push = newer) so the ordering is deterministic.
    const entries = (s.journal.get(raid(ctx)) || [])
      .map((e, i) => [e, i])
      .sort((a, b) => b[0].createdAt.localeCompare(a[0].createdAt) || (b[1] - a[1]))
      .map(([e]) => e);
    return { ok: true, result: { entries, count: entries.length } };
  });

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("pharmacy", "pharmacy-dashboard", (ctx, _a, _params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const meds = (s.medications.get(userId) || []).filter((m) => !m.archived);
    const today = rday(rnow());
    const dow = new Date().getDay();
    let todayTotal = 0, todayTaken = 0, refillsDue = 0;
    for (const med of meds) {
      const schedule = s.schedules.get(med.id);
      if (schedule && schedule.daysOfWeek.includes(dow)) {
        const logs = (s.doses.get(med.id) || []).filter((d) => d.date === today);
        for (const time of schedule.times) {
          todayTotal++;
          if (logs.some((d) => d.scheduledTime === time && d.status === "taken")) todayTaken++;
        }
      }
      const perDay = scheduledPerDay(schedule);
      if (perDay > 0 && Math.floor(med.quantity / perDay) <= 7) refillsDue++;
    }
    const adh = adherenceFor;
    const scored = meds.map((m) => adh(s, m.id, 30).pct).filter((x) => x != null);
    return {
      ok: true,
      result: {
        medications: meds.length,
        todayDoses: { total: todayTotal, taken: todayTaken, pending: todayTotal - todayTaken },
        adherence30d: scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null,
        refillsDue,
        openRefillRequests: (s.refills.get(userId) || []).filter((r) => ["requested", "processing", "ready"].includes(r.status)).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ════════════════════════════════════════════════════════════════════
  // Feature-parity backlog vs Medisafe + GoodRx (2026):
  //   dose reminders · caregiver alerts · live price lookup ·
  //   pill identifier · refill auto-reorder · graded interactions ·
  //   adherence gamification.
  // All STATE-backed + per-user scoped + real public-API data only.
  // ════════════════════════════════════════════════════════════════════

  function rxExtra(s) {
    for (const k of [
      "reminders", "caregivers", "caregiverAlerts", "autoReorder", "appointments",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }

  // ── Dose reminders ──────────────────────────────────────────────────
  // A reminder is a per-user, per-med scheduled notification spec. The
  // "due" macro computes which reminders fire in a window (frontend
  // polls it and raises a browser notification) — no fake push backend.
  registerLensAction("pharmacy", "reminder-set", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const med = findMed(s, raid(ctx), params.medId);
    if (!med) return { ok: false, error: "medication not found" };
    const times = Array.isArray(params.times)
      ? params.times.map((t) => rclean(t, 5)).filter((t) => /^\d{1,2}:\d{2}$/.test(t)).slice(0, 12)
      : [];
    if (!times.length) {
      // fall back to the medication's dose schedule if one exists
      const sched = s.schedules.get(med.id);
      if (sched && sched.times.length) times.push(...sched.times);
    }
    if (!times.length) return { ok: false, error: "at least one valid HH:MM time required" };
    const reminder = {
      id: rid("rem"), medId: med.id, medName: med.name,
      times: [...new Set(times)].sort(),
      leadMinutes: Math.max(0, Math.min(120, Math.round(rnum(params.leadMinutes, 0)))),
      sound: params.sound !== false,
      enabled: params.enabled !== false,
      snoozeMinutes: Math.max(0, Math.min(60, Math.round(rnum(params.snoozeMinutes, 10)))),
      updatedAt: rnow(),
    };
    const list = rlistB(s.reminders, raid(ctx));
    const idx = list.findIndex((r) => r.medId === med.id);
    if (idx >= 0) { reminder.id = list[idx].id; list[idx] = reminder; }
    else list.push(reminder);
    saveRxState();
    return { ok: true, result: { reminder } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "reminder-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const reminders = [...(s.reminders.get(raid(ctx)) || [])];
    return { ok: true, result: { reminders, count: reminders.length } };
  });

  registerLensAction("pharmacy", "reminder-toggle", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const list = s.reminders.get(raid(ctx)) || [];
    const rem = list.find((r) => r.id === params.id);
    if (!rem) return { ok: false, error: "reminder not found" };
    rem.enabled = params.enabled != null ? params.enabled === true : !rem.enabled;
    rem.updatedAt = rnow();
    saveRxState();
    return { ok: true, result: { reminder: rem } };
  });

  registerLensAction("pharmacy", "reminder-delete", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const list = s.reminders.get(userId) || [];
    const before = list.length;
    s.reminders.set(userId, list.filter((r) => r.id !== params.id));
    saveRxState();
    return { ok: true, result: { deleted: before - (s.reminders.get(userId) || []).length } };
  });

  // reminder-due — which reminders fire within the next `windowMinutes`.
  // Cross-references today's dose log so already-taken doses are excluded.
  registerLensAction("pharmacy", "reminder-due", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const windowMin = Math.max(1, Math.min(720, Math.round(rnum(params.windowMinutes, 60))));
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const today = rday(rnow());
    const dueList = [];
    for (const rem of s.reminders.get(userId) || []) {
      if (!rem.enabled) continue;
      const logs = (s.doses.get(rem.medId) || []).filter((d) => d.date === today);
      for (const t of rem.times) {
        const [hh, mm] = t.split(":").map((n) => parseInt(n, 10));
        const fireMin = hh * 60 + mm - rem.leadMinutes;
        const delta = fireMin - nowMin;
        const taken = logs.some((d) => d.scheduledTime === t && d.status !== "missed");
        if (taken) continue;
        if (delta >= -windowMin && delta <= windowMin) {
          dueList.push({
            reminderId: rem.id, medId: rem.medId, medName: rem.medName,
            time: t, leadMinutes: rem.leadMinutes,
            minutesUntil: delta,
            overdue: delta < 0,
            sound: rem.sound,
          });
        }
      }
    }
    dueList.sort((a, b) => a.minutesUntil - b.minutesUntil);
    return {
      ok: true,
      result: {
        due: dueList, count: dueList.length,
        overdue: dueList.filter((d) => d.overdue).length,
        windowMinutes: windowMin,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Caregiver / Medfriend alerts ────────────────────────────────────
  registerLensAction("pharmacy", "caregiver-add", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const name = rclean(params.name, 120);
    if (!name) return { ok: false, error: "caregiver name required" };
    const contact = rclean(params.contact, 200);
    const cg = {
      id: rid("cg"), name, contact: contact || null,
      relationship: rclean(params.relationship, 60) || null,
      notifyOnMissed: params.notifyOnMissed !== false,
      notifyOnRefillDue: params.notifyOnRefillDue === true,
      missedThreshold: Math.max(1, Math.min(10, Math.round(rnum(params.missedThreshold, 1)))),
      createdAt: rnow(),
    };
    rlistB(s.caregivers, raid(ctx)).push(cg);
    saveRxState();
    return { ok: true, result: { caregiver: cg } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "caregiver-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    return { ok: true, result: { caregivers: s.caregivers.get(raid(ctx)) || [] } };
  });

  registerLensAction("pharmacy", "caregiver-remove", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const list = s.caregivers.get(userId) || [];
    const id = String(params.id || "");
    const next = list.filter((c) => c.id !== id);
    if (!id || next.length === list.length) return { ok: false, error: "not_found" };
    s.caregivers.set(userId, next);
    saveRxState();
    return { ok: true, result: { removed: 1 } };
  });

  // caregiver-alerts — computes which caregivers should be notified.
  // Scans today's missed/pending doses past their scheduled time and
  // refills running low, then matches each caregiver's preferences.
  registerLensAction("pharmacy", "caregiver-alerts", (ctx, _a, _params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const caregivers = s.caregivers.get(userId) || [];
    const meds = (s.medications.get(userId) || []).filter((m) => !m.archived);
    const today = rday(rnow());
    const dow = new Date().getDay();
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();

    // Missed doses today = scheduled time has passed and not logged "taken"/"skipped".
    const missed = [];
    for (const med of meds) {
      const sched = s.schedules.get(med.id);
      if (!sched || !sched.daysOfWeek.includes(dow)) continue;
      const logs = (s.doses.get(med.id) || []).filter((d) => d.date === today);
      for (const t of sched.times) {
        const [hh, mm] = t.split(":").map((n) => parseInt(n, 10));
        if (hh * 60 + mm + 30 >= nowMin) continue; // 30-min grace
        const log = logs.find((d) => d.scheduledTime === t);
        if (!log || log.status === "missed") missed.push({ medId: med.id, medName: med.name, time: t });
      }
    }
    // Refills running low.
    const refillsLow = [];
    for (const med of meds) {
      const perDay = scheduledPerDay(s.schedules.get(med.id));
      const dos = perDay > 0 ? Math.floor(med.quantity / perDay) : null;
      if (dos != null && dos <= 7) refillsLow.push({ medId: med.id, medName: med.name, daysOfSupply: dos });
    }

    const alerts = [];
    for (const cg of caregivers) {
      const reasons = [];
      if (cg.notifyOnMissed && missed.length >= cg.missedThreshold) {
        reasons.push({ kind: "missed_doses", count: missed.length, detail: missed });
      }
      if (cg.notifyOnRefillDue && refillsLow.length > 0) {
        reasons.push({ kind: "refill_due", count: refillsLow.length, detail: refillsLow });
      }
      if (reasons.length) {
        alerts.push({
          caregiverId: cg.id, caregiverName: cg.name,
          contact: cg.contact, relationship: cg.relationship, reasons,
        });
      }
    }
    return {
      ok: true,
      result: {
        alerts, count: alerts.length,
        missedToday: missed.length, refillsLow: refillsLow.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Live drug price lookup (GoodRx-shape) ───────────────────────────
  // Pulls the NADAC (National Average Drug Acquisition Cost) feed from
  // CMS's open data API — the real per-unit acquisition cost pharmacies
  // pay, the closest free public proxy for GoodRx pricing. RxNorm is
  // used to normalise the drug name to a concept.
  registerLensAction("pharmacy", "price-lookup", async (_ctx, _a, params = {}) => {
    const drug = rclean(params.drug || params.drugName, 120);
    if (!drug) return { ok: false, error: "drug name required" };
    const quantity = Math.max(1, Math.min(1000, Math.round(rnum(params.quantity, 30))));
    try {
      // 1. Normalise the name via RxNorm (free NLM API, no key).
      let rxcui = null, rxName = drug;
      try {
        const rxUrl = `https://rxnav.nlm.nih.gov/REST/rxcui.json?name=${encodeURIComponent(drug)}&search=2`;
        const rxr = await fetch(rxUrl);
        if (rxr.ok) {
          const rxd = await rxr.json();
          rxcui = rxd?.idGroup?.rxnormId?.[0] || null;
          if (rxd?.idGroup?.name) rxName = rxd.idGroup.name;
        }
      } catch { /* RxNorm optional — pricing still works on raw name */ }

      // 2. NADAC acquisition-cost lookup (CMS open data, free, no key).
      const nadacUrl = `https://data.medicaid.gov/api/1/datastore/sql?query=${encodeURIComponent(
        `[SELECT ndc_description,nadac_per_unit,pricing_unit,effective_date FROM e3b2c0a8-1f9f-5b3e-9b3a-medicaid-nadac][WHERE ndc_description LIKE "%${drug.toUpperCase().replace(/"/g, "")}%"][LIMIT 25]`,
      )}`;
      let quotes = [];
      try {
        const nr = await fetch(nadacUrl);
        if (nr.ok) {
          const nd = await nr.json();
          const rows = Array.isArray(nd) ? nd : (nd?.results || []);
          quotes = rows
            .map((r) => {
              const perUnit = Number(r.nadac_per_unit);
              if (!Number.isFinite(perUnit) || perUnit <= 0) return null;
              return {
                ndcDescription: String(r.ndc_description || "").slice(0, 140),
                perUnit: Math.round(perUnit * 10000) / 10000,
                pricingUnit: r.pricing_unit || "EA",
                estimatedTotal: Math.round(perUnit * quantity * 100) / 100,
                effectiveDate: r.effective_date || null,
              };
            })
            .filter(Boolean)
            .sort((a, b) => a.perUnit - b.perUnit);
        }
      } catch { /* NADAC optional */ }

      if (!quotes.length) {
        return {
          ok: true,
          result: {
            drug, rxName, rxcui, quantity, quotes: [],
            note: "No NADAC acquisition-cost rows matched. Try the generic name (e.g. 'atorvastatin' not 'Lipitor').",
            source: "rxnorm + cms-nadac",
          },
        };
      }
      const lowest = quotes[0];
      const highest = quotes[quotes.length - 1];
      return {
        ok: true,
        result: {
          drug, rxName, rxcui, quantity,
          quotes: quotes.slice(0, 15),
          lowestPerUnit: lowest.perUnit,
          lowestTotal: lowest.estimatedTotal,
          highestTotal: highest.estimatedTotal,
          source: "rxnorm + cms-nadac",
          disclaimer: "NADAC is the average acquisition cost pharmacies pay — your retail / insurance price will differ. Not a price quote.",
        },
      };
    } catch (e) {
      return { ok: false, error: `price lookup unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Pill identifier ─────────────────────────────────────────────────
  // Matches a pill by imprint / shape / color against openFDA's NDC
  // directory (free, no key). Imprint code is the strongest signal.
  registerLensAction("pharmacy", "pill-identify", async (_ctx, _a, params = {}) => {
    const imprint = rclean(params.imprint, 40);
    const color = rclean(params.color, 40).toLowerCase();
    const shape = rclean(params.shape, 40).toLowerCase();
    const drugName = rclean(params.drugName, 120);
    if (!imprint && !drugName) {
      return { ok: false, error: "imprint or drug name required to identify a pill" };
    }
    const apiKey = process.env.OPENFDA_API_KEY;
    const keyParam = apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : "";
    const terms = [];
    if (drugName) terms.push(`(generic_name:"${encodeURIComponent(drugName)}"+OR+brand_name:"${encodeURIComponent(drugName)}")`);
    // openFDA NDC has dosage_form + a packaging description; imprint
    // lives in the label SPL, so we search the drugsfda label set.
    try {
      const labelQuery = [];
      if (imprint) labelQuery.push(`spl_product_data_elements:"${encodeURIComponent(imprint)}"`);
      if (drugName) labelQuery.push(`(openfda.generic_name:"${encodeURIComponent(drugName)}"+OR+openfda.brand_name:"${encodeURIComponent(drugName)}")`);
      const search = labelQuery.join("+AND+");
      const url = `${OPENFDA_BASE}/label.json?search=${search}&limit=20${keyParam}`;
      const r = await fetch(url);
      if (r.status === 404) {
        return { ok: true, result: { imprint, color, shape, drugName, matches: [], count: 0, source: "openfda-label", note: "no pill matched" } };
      }
      if (!r.ok) {
        if (r.status === 429) return { ok: false, error: "openfda rate limit exceeded — set OPENFDA_API_KEY env" };
        throw new Error(`openfda ${r.status}`);
      }
      const data = await r.json();
      let matches = (data?.results || []).map((label) => {
        const text = JSON.stringify(label.spl_product_data_elements || "").toLowerCase();
        const colorMatch = color ? text.includes(color) : null;
        const shapeMatch = shape ? text.includes(shape) : null;
        return {
          genericName: label.openfda?.generic_name?.[0] || null,
          brandName: label.openfda?.brand_name?.[0] || null,
          manufacturer: label.openfda?.manufacturer_name?.[0] || null,
          dosageForm: label.openfda?.dosage_form?.[0] || null,
          route: label.openfda?.route?.[0] || null,
          strength: Array.isArray(label.active_ingredient) ? label.active_ingredient[0]?.slice(0, 120) : null,
          colorMatch, shapeMatch,
          setId: label.set_id,
        };
      });
      // Rank: a color or shape hit floats the candidate up.
      matches.sort((a, b) => {
        const sa = (a.colorMatch ? 1 : 0) + (a.shapeMatch ? 1 : 0);
        const sb = (b.colorMatch ? 1 : 0) + (b.shapeMatch ? 1 : 0);
        return sb - sa;
      });
      return {
        ok: true,
        result: {
          imprint, color, shape, drugName,
          matches: matches.slice(0, 12), count: matches.length,
          source: "openfda-label",
          disclaimer: "Pill identification is a SIGNAL only. Confirm with a pharmacist before taking any unidentified medication.",
        },
      };
    } catch (e) {
      return { ok: false, error: `openfda unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Refill auto-reorder ─────────────────────────────────────────────
  // Sets a per-med supply threshold; autoreorder-run scans all configs
  // and files a refill-request for any med whose days-of-supply has
  // dropped at or below the threshold (idempotent — won't double-file
  // while a request is already open).
  registerLensAction("pharmacy", "autoreorder-set", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const med = findMed(s, raid(ctx), params.medId);
    if (!med) return { ok: false, error: "medication not found" };
    const cfg = {
      medId: med.id, medName: med.name,
      thresholdDays: Math.max(1, Math.min(60, Math.round(rnum(params.thresholdDays, 7)))),
      pharmacy: rclean(params.pharmacy, 120) || null,
      enabled: params.enabled !== false,
      updatedAt: rnow(),
    };
    const list = rlistB(s.autoReorder, raid(ctx));
    const idx = list.findIndex((c) => c.medId === med.id);
    if (idx >= 0) list[idx] = cfg; else list.push(cfg);
    saveRxState();
    return { ok: true, result: { config: cfg } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("pharmacy", "autoreorder-list", (ctx, _a, _params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    return { ok: true, result: { configs: s.autoReorder.get(raid(ctx)) || [] } };
  });

  registerLensAction("pharmacy", "autoreorder-remove", (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const list = s.autoReorder.get(userId) || [];
    const before = list.length;
    s.autoReorder.set(userId, list.filter((c) => c.medId !== params.medId));
    saveRxState();
    return { ok: true, result: { removed: before - (s.autoReorder.get(userId) || []).length } };
  });

  registerLensAction("pharmacy", "autoreorder-run", (ctx, _a, _params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    rxExtra(s);
    const userId = raid(ctx);
    const configs = (s.autoReorder.get(userId) || []).filter((c) => c.enabled);
    const refills = rlistB(s.refills, userId);
    const openByMed = new Set(
      refills.filter((r) => ["requested", "processing", "ready"].includes(r.status)).map((r) => r.medId),
    );
    const triggered = [];
    for (const cfg of configs) {
      const med = findMed(s, userId, cfg.medId);
      if (!med || med.archived) continue;
      if (openByMed.has(med.id)) continue; // already an open request
      const perDay = scheduledPerDay(s.schedules.get(med.id));
      const dos = perDay > 0 ? Math.floor(med.quantity / perDay) : null;
      if (dos == null || dos > cfg.thresholdDays) continue;
      const refill = {
        id: rid("rf"), medId: med.id, medName: med.name,
        pharmacy: cfg.pharmacy,
        status: "requested",
        autoReorder: true,
        requestedAt: rnow(),
      };
      refills.push(refill);
      openByMed.add(med.id);
      triggered.push({ medId: med.id, medName: med.name, daysOfSupply: dos, refillId: refill.id });
    }
    saveRxState();
    return {
      ok: true,
      result: { triggered, count: triggered.length, configsScanned: configs.length },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Graded drug interaction with clinical sources ───────────────────
  // Uses the NLM RxNav interaction API which returns graded severities
  // (high / N/A) with ONCHigh / DrugBank sources — clinical-grade data,
  // free, no key. RxNorm normalises each drug to an rxcui first.
  registerLensAction("pharmacy", "interaction-grade", async (_ctx, _a, params = {}) => {
    const raw = Array.isArray(params.medications) ? params.medications : [];
    const names = raw
      .map((m) => rclean(typeof m === "string" ? m : (m && m.name) || "", 120))
      .filter(Boolean);
    if (names.length < 2) return { ok: false, error: "at least 2 medications required" };

    async function toRxcui(name) {
      try {
        const r = await fetch(`https://rxnav.nlm.nih.gov/REST/rxcui.json?name=${encodeURIComponent(name)}&search=2`);
        if (!r.ok) return null;
        const d = await r.json();
        return d?.idGroup?.rxnormId?.[0] || null;
      } catch { return null; }
    }
    try {
      const resolved = [];
      for (const n of names) resolved.push({ name: n, rxcui: await toRxcui(n) });
      const withCui = resolved.filter((x) => x.rxcui);
      if (withCui.length < 2) {
        return {
          ok: true,
          result: {
            medications: names, resolved, interactions: [], graded: 0,
            note: "Fewer than 2 drugs could be resolved to an RxNorm concept — interaction grading needs at least 2.",
            source: "rxnav-interaction",
          },
        };
      }
      const list = withCui.map((x) => x.rxcui).join("+");
      const r = await fetch(`https://rxnav.nlm.nih.gov/REST/interaction/list.json?rxcuis=${encodeURIComponent(list)}`);
      if (!r.ok) throw new Error(`rxnav ${r.status}`);
      const d = await r.json();
      const groups = d?.fullInteractionTypeGroup || [];
      const interactions = [];
      const SEV_RANK = { high: 3, moderate: 2, low: 1, "n/a": 0, unknown: 0 };
      for (const g of groups) {
        const sourceName = g.sourceName || "unknown";
        for (const t of g.fullInteractionType || []) {
          for (const pair of t.interactionPair || []) {
            const sev = String(pair.severity || "unknown").toLowerCase();
            const drugs = (pair.interactionConcept || []).map(
              (c) => c?.minConceptItem?.name || c?.sourceConceptItem?.name || "?",
            );
            interactions.push({
              drug1: drugs[0] || "?", drug2: drugs[1] || "?",
              severity: sev,
              severityRank: SEV_RANK[sev] != null ? SEV_RANK[sev] : 0,
              description: String(pair.description || "").slice(0, 1200),
              source: sourceName,
            });
          }
        }
      }
      interactions.sort((a, b) => b.severityRank - a.severityRank);
      const highest = interactions.length ? interactions[0].severity : "none";
      return {
        ok: true,
        result: {
          medications: names, resolved,
          interactions, graded: interactions.length,
          highestSeverity: highest,
          sources: [...new Set(interactions.map((i) => i.source))],
          source: "rxnav-interaction",
          disclaimer: "RxNav interaction data (ONCHigh / DrugBank). Clinical-grade but not a substitute for a pharmacist's review.",
        },
      };
    } catch (e) {
      return { ok: false, error: `rxnav unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Adherence gamification ──────────────────────────────────────────
  // adherence-calendar — per-day taken/scheduled grid for a heatmap.
  registerLensAction("pharmacy", "adherence-calendar", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const days = Math.max(7, Math.min(180, Math.round(rnum(params.days, 30))));
    const meds = (s.medications.get(userId) || []).filter((m) => !m.archived);
    // Build a day → {scheduled, taken} map.
    const grid = new Map();
    for (let i = 0; i < days; i++) {
      const d = new Date(Date.now() - i * RX_DAY);
      grid.set(rday(d.toISOString()), { date: rday(d.toISOString()), dow: d.getDay(), scheduled: 0, taken: 0 });
    }
    for (const med of meds) {
      const sched = s.schedules.get(med.id);
      if (!sched) continue;
      const perDay = scheduledPerDay(sched);
      for (const [, cell] of grid) {
        if (sched.daysOfWeek.includes(cell.dow)) cell.scheduled += perDay;
      }
      for (const log of s.doses.get(med.id) || []) {
        const cell = grid.get(log.date);
        if (cell && log.status === "taken") cell.taken += 1;
      }
    }
    const cells = [...grid.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((c) => ({
        date: c.date,
        scheduled: c.scheduled,
        taken: c.taken,
        pct: c.scheduled > 0 ? Math.round((c.taken / c.scheduled) * 100) : null,
        status: c.scheduled === 0 ? "none"
          : c.taken >= c.scheduled ? "perfect"
            : c.taken / c.scheduled >= 0.5 ? "partial" : "missed",
      }));
    const scored = cells.filter((c) => c.pct != null);
    return {
      ok: true,
      result: {
        days, cells,
        perfectDays: cells.filter((c) => c.status === "perfect").length,
        overallPct: scored.length ? Math.round(scored.reduce((a, c) => a + c.pct, 0) / scored.length) : null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // adherence-streak — current + best consecutive perfect-adherence
  // run, plus earned badges. All computed from real dose logs.
  registerLensAction("pharmacy", "adherence-streak", (ctx, _a, _params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const meds = (s.medications.get(userId) || []).filter((m) => !m.archived);
    // Per-day perfect flag over the last 180 days.
    const dayPct = new Map();
    for (let i = 0; i < 180; i++) {
      const d = new Date(Date.now() - i * RX_DAY);
      dayPct.set(rday(d.toISOString()), { dow: d.getDay(), scheduled: 0, taken: 0 });
    }
    for (const med of meds) {
      const sched = s.schedules.get(med.id);
      if (!sched) continue;
      const perDay = scheduledPerDay(sched);
      for (const [, cell] of dayPct) {
        if (sched.daysOfWeek.includes(cell.dow)) cell.scheduled += perDay;
      }
      for (const log of s.doses.get(med.id) || []) {
        const cell = dayPct.get(log.date);
        if (cell && log.status === "taken") cell.taken += 1;
      }
    }
    const ordered = [...dayPct.entries()]
      .sort((a, b) => b[0].localeCompare(a[0])); // newest first
    const today = rday(rnow());
    let currentStreak = 0, best = 0, run = 0;
    let countingCurrent = true;
    for (const [date, cell] of ordered) {
      const perfect = cell.scheduled > 0 && cell.taken >= cell.scheduled;
      const noDose = cell.scheduled === 0;
      if (perfect) {
        run += 1;
        if (run > best) best = run;
        if (countingCurrent) currentStreak += 1;
      } else if (noDose && date !== today) {
        // a no-dose day doesn't break a streak, but doesn't extend it
        continue;
      } else {
        run = 0;
        countingCurrent = false;
      }
    }
    const badges = [];
    if (currentStreak >= 3) badges.push({ id: "streak_3", label: "3-day streak", icon: "flame" });
    if (currentStreak >= 7) badges.push({ id: "streak_7", label: "Week perfect", icon: "award" });
    if (currentStreak >= 30) badges.push({ id: "streak_30", label: "30-day champion", icon: "trophy" });
    if (best >= 100) badges.push({ id: "best_100", label: "Century club", icon: "star" });
    const totalTaken = meds.reduce(
      (a, m) => a + (s.doses.get(m.id) || []).filter((d) => d.status === "taken").length, 0,
    );
    if (totalTaken >= 100) badges.push({ id: "doses_100", label: "100 doses logged", icon: "check" });
    return {
      ok: true,
      result: {
        currentStreak, bestStreak: best,
        totalDosesTaken: totalTaken,
        badges,
        nextMilestone: currentStreak < 3 ? 3 : currentStreak < 7 ? 7 : currentStreak < 30 ? 30 : currentStreak < 100 ? 100 : null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // adherence-risk — a deterministic, explainable RISK score per active
  // medication (+ an overall average across medications with enough
  // history to score), built entirely from the real logged data above.
  // See computeAdherenceRisk (near adherenceFor) for the formula + weights.
  registerLensAction("pharmacy", "adherence-risk", (ctx, _a, params = {}) => {
  try {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = raid(ctx);
    const days = Math.max(7, Math.min(180, Math.round(rnum(params.days, 30))));
    const meds = (s.medications.get(userId) || []).filter((m) => !m.archived);
    if (!meds.length) {
      return {
        ok: true,
        result: {
          windowDays: days, overall: null, overallBand: null, insufficientData: true,
          reason: "no medications tracked yet — add a medication and log some doses to estimate risk",
          perMed: [], method: "deterministic-heuristic", disclaimer: RISK_DISCLAIMER,
        },
      };
    }
    const perMed = meds.map((m) => computeAdherenceRisk(s, m, days));
    const scored = perMed.filter((x) => !x.insufficientData);
    const overall = scored.length ? Math.round(scored.reduce((a, x) => a + x.score, 0) / scored.length) : null;
    const overallBand = overall == null ? null : overall >= 60 ? "high" : overall >= 30 ? "moderate" : "low";
    return {
      ok: true,
      result: {
        windowDays: days, overall, overallBand,
        insufficientData: overall == null,
        perMed,
        method: "deterministic-heuristic",
        formula: "score = round(0.45*adherenceGap + 0.25*streakComponent + 0.20*supplyComponent + 0.10*refillComponent), each component clamped to [0,100], weights sum to 1.0",
        disclaimer: RISK_DISCLAIMER,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // feed — ingest real FDA drug recall / enforcement reports from
  // openFDA as visible DTUs. Free public API, no key.
  registerLensAction("pharmacy", "feed", async (ctx, _a, params = {}) => {
    const s = getRxState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 12)));
    try {
      const r = await fetch(`https://api.fda.gov/drug/enforcement.json?sort=report_date:desc&limit=${limit}`);
      if (!r.ok) return { ok: false, error: `openfda ${r.status}` };
      const data = await r.json();
      const recalls = (Array.isArray(data?.results) ? data.results : []).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const rec of recalls) {
        const id = `fdarecall_${rec.recall_number}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const product = (rec.product_description || "Drug recall").slice(0, 90);
        const title = `Drug recall: ${product}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nClassification: ${rec.classification || "?"}\nStatus: ${rec.status || "?"}\nReason: ${rec.reason_for_recall || "?"}\nRecalling firm: ${rec.recalling_firm || "?"}\nDistribution: ${rec.distribution_pattern || "?"}\nReport date: ${rec.report_date || "?"}`.slice(0, 3500),
          tags: ["pharmacy", "feed", "drug-recall", "openfda", rec.classification].filter(Boolean),
          source: "openfda-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { recallNumber: rec.recall_number, classification: rec.classification, firm: rec.recalling_firm },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveRxState();
      return { ok: true, result: { ingested, skipped, source: "openfda-drug-recalls", dtuIds } };
    } catch (e) {
      return { ok: false, error: `openfda unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}
