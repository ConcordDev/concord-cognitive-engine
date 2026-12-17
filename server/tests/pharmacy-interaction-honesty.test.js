// Safety regression: the drug interaction checker must NOT call warfarin +
// aspirin or warfarin + ibuprofen "no interaction". Runs the matcher on REAL
// FDA label fixtures (fetched from api.fda.gov 2026-12-17, text unchanged).
// Hermetic: no network (fetch is stubbed from the fixtures for the macro test).

import { describe, it, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import registerPharmacyActions, { findLabelInteractions, INTERACTION_LABEL_FIELDS } from "../domains/pharmacy.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "fda-labels");
const load = (n) => JSON.parse(readFileSync(path.join(dir, `${n}.json`), "utf8")).results[0];
const warfarin = load("warfarin");
const aspirin = load("aspirin");
const ibuprofen = load("ibuprofen");

const flat = (s) => String(s).replace(/\s+/g, " ");
// all text of one field of a label, whitespace-normalised
const fieldText = (label, field) => flat((Array.isArray(label[field]) ? label[field] : [label[field]]).join(" "));
const labelFor = { warfarin, aspirin, ibuprofen };
// a quoted sentence may be trimmed with "…" at the edges
const core = (sentence) => sentence.replace(/^…/, "").replace(/…$/, "");

function check(a, b) {
  return findLabelInteractions([
    { name: a, label: labelFor[a] },
    { name: b, label: labelFor[b] },
  ]);
}

describe("findLabelInteractions on real FDA labels", () => {
  it("warfarin + aspirin → a review row quoting real label text", () => {
    const r = check("warfarin", "aspirin");
    assert.equal(r.pairs.length, 1);
    assert.equal(r.noMatch.length, 0);
    const p = r.pairs[0];
    assert.equal(p.severity, "review-label");
    assert.equal(p.aMentionsB, true); // warfarin Table 3 names aspirin
    const m = p.matches.find((x) => x.mentionedIn === "warfarin");
    assert.equal(m.field, "drug_interactions");
    assert.equal(m.matchKind, "name");
    assert.match(m.sentence, /aspirin/i);
    assert.ok(fieldText(warfarin, m.field).includes(core(m.sentence)), "sentence must be real label text");
    assert.equal(m.label.setId, warfarin.set_id);
    assert.equal(m.label.effectiveDate, "2025-06-17");
    assert.equal(m.label.name, "Warfarin Sodium");
  });

  it("warfarin + aspirin: the OTC aspirin label's 'blood thinning (anticoagulant)' warning is found by class word", () => {
    const m = check("warfarin", "aspirin").pairs[0].matches.find((x) => x.mentionedIn === "aspirin");
    assert.equal(m.matchKind, "class");
    assert.equal(m.field, "warnings");
    assert.match(m.sentence, /blood thinning \(anticoagulant\)/i);
    assert.ok(fieldText(aspirin, "warnings").includes(core(m.sentence)));
    assert.equal(m.label.name, "Low Dose Aspirin");
  });

  it("warfarin + ibuprofen → a review row (name in warfarin Table 3, class in the OTC label)", () => {
    const r = check("warfarin", "ibuprofen");
    assert.equal(r.pairs.length, 1);
    const p = r.pairs[0];
    const w = p.matches.find((x) => x.mentionedIn === "warfarin");
    assert.match(w.sentence, /ibuprofen/i);
    assert.ok(fieldText(warfarin, "drug_interactions").includes(core(w.sentence)));
    const i = p.matches.find((x) => x.mentionedIn === "ibuprofen");
    assert.match(i.sentence, /blood thinning/i);
    assert.ok(fieldText(ibuprofen, "warnings").includes(core(i.sentence)));
    // the top-level convenience fields come from the name match
    assert.equal(p.matchKind, "name");
    assert.equal(p.labelName, "Warfarin Sodium");
    assert.equal(p.labelDate, "2025-06-17");
    assert.ok(p.sentence && p.field);
  });

  it("reads past the old 2,000-char slice (Table 3 sits at ~4,000)", () => {
    const text = warfarin.drug_interactions.join(" ");
    assert.ok(text.indexOf("Table 3: Drugs that Can Increase the Risk of Bleeding") > 3000);
    const m = check("warfarin", "aspirin").pairs[0].matches[0];
    assert.equal(m.mentionedIn, "warfarin");
    assert.ok(flat(text).indexOf(core(m.sentence).slice(0, 40)) > 2000);
  });

  it("brand 'Ibuprofen Dye Free' / 'Low Dose Aspirin' is not treated as a distinct name; generic still matches", () => {
    const r = check("aspirin", "ibuprofen");
    assert.equal(r.pairs.length, 1);
    for (const m of r.pairs[0].matches) assert.equal(m.matchKind, "name");
    assert.deepEqual(r.pairs[0].matches.map((m) => m.matchedTerm.toLowerCase()).sort(), ["aspirin", "ibuprofen"]);
  });

  it("searches every configured label field", () => {
    assert.deepEqual(INTERACTION_LABEL_FIELDS, [
      "drug_interactions", "boxed_warning", "warnings", "warnings_and_cautions", "do_not_use", "ask_doctor_or_pharmacist",
    ]);
  });
});

// SYNTHETIC label objects below are NOT fixtures: invented minimal shapes used
// only to exercise matcher edge cases.
const synth = (generic, fields = {}, brand = generic) => ({
  set_id: `synthetic-${generic}`, effective_time: "20200101",
  openfda: { generic_name: [generic], brand_name: [brand] }, ...fields,
});

describe("findLabelInteractions edge cases (synthetic labels)", () => {
  it("no relevant text → matched:false, listed in noMatch", () => {
    const r = findLabelInteractions([
      { name: "aspirin", label: aspirin },
      { name: "synthium", label: synth("synthium", { warnings: ["Keep out of reach of children. Store at room temperature."] }) },
    ]);
    // aspirin's real label does not name "synthium" and synthium is in no class map
    assert.equal(r.pairs.length, 0);
    assert.deepEqual(r.noMatch, [{ drug1: "aspirin", drug2: "synthium", reason: "no_mention" }]);
  });

  it("does not match a substring of a longer word", () => {
    const r = findLabelInteractions([
      { name: "aspirin", label: synth("aspirin") },
      { name: "other", label: synth("othium", { warnings: ["Do not combine with aspirinate or nonsteroidal-ish things; ibuprofenic acid is unrelated."] }) },
    ]);
    assert.equal(r.pairs.length, 0);
  });

  it("matches case-insensitively with plural class words, on a word boundary", () => {
    const r = findLabelInteractions([
      { name: "aspirin", label: synth("aspirin") },
      { name: "other", label: synth("othium", { do_not_use: ["Do not use with ASPIRIN. Ask a doctor first."] }) },
    ]);
    assert.equal(r.pairs.length, 1);
    assert.equal(r.pairs[0].matches[0].field, "do_not_use");
    const r2 = findLabelInteractions([
      { name: "warfarin", label: synth("warfarin") },
      { name: "other", label: synth("othium", { ask_doctor_or_pharmacist: ["Ask first if you take Anticoagulants."] }) },
    ]);
    assert.equal(r2.pairs[0].matches[0].matchKind, "class");
  });

  it("reads every array entry, including text far past 2,000 chars", () => {
    const filler = "x ".repeat(3000);
    const r = findLabelInteractions([
      { name: "aspirin", label: synth("aspirin") },
      { name: "other", label: synth("othium", { drug_interactions: [filler, `${filler} Avoid aspirin.`], boxed_warning: ["unrelated"] }) },
    ]);
    assert.equal(r.pairs.length, 1);
    assert.match(r.pairs[0].matches[0].sentence, /aspirin/);
    assert.ok(r.pairs[0].matches[0].sentence.length <= 330);
  });

  it("a drug with no FDA label is reported as label_not_found, never as 'no interaction'", () => {
    const r = findLabelInteractions([{ name: "warfarin", label: warfarin }, { name: "zzzz", label: null }]);
    assert.equal(r.pairs.length, 0);
    assert.equal(r.noMatch[0].reason, "label_not_found");
    assert.deepEqual(r.noMatch[0].missing, ["zzzz"]);
  });
});

describe("pharmacy.drugInteractionCheck macro (fetch stubbed from fixtures)", () => {
  const ACTIONS = new Map();
  const realFetch = global.fetch;
  before(() => registerPharmacyActions((d, n, fn) => ACTIONS.set(n, fn)));
  afterEach(() => { global.fetch = realFetch; });

  it("warfarin + aspirin end to end keeps legacy fields and adds matched/noMatch", async () => {
    global.fetch = async (url) => {
      const u = decodeURIComponent(String(url));
      const l = /warfarin/i.test(u) ? warfarin : /aspirin/i.test(u) ? aspirin : null;
      return l ? { ok: true, status: 200, json: async () => ({ results: [l] }) } : { ok: false, status: 404, json: async () => ({}) };
    };
    const input = { medications: ["warfarin", "aspirin"] };
    const r = await ACTIONS.get("drugInteractionCheck")({}, { data: input }, input);
    assert.equal(r.ok, true);
    assert.equal(r.result.matched, true);
    assert.equal(r.result.interactionsFound, 1);
    assert.deepEqual(r.result.coMentions, r.result.interactions);
    assert.deepEqual(r.result.noMatch, []);
    assert.equal(r.result.medicationsChecked, 2);
    assert.equal(r.result.labels[0].spIDsetId, warfarin.set_id);
    assert.equal(r.result.coMentions[0].severity, "review-label");
    assert.match(r.result.disclaimer, /not proof/i);
  });
});
