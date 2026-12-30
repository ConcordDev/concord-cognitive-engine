// Answers someone could be hurt by trusting. Each of these was wrong, or
// silent, when the live site was used as a real person on 2026-12-25.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const A = new Map();
const reg = (d, n, h) => A.set(`${d}.${n}`, h);
const ctx = { actor: { userId: "safe_u1" }, userId: "safe_u1" };
const call = (name, data = {}) => A.get(name)(ctx, { data, meta: {} }, data);

before(async () => {
  for (const d of ["electrical", "hvac", "aviation", "astronomy", "daily", "reflection", "mentalhealth", "healthcare", "pharmacy"]) {
    (await import(`../domains/${d}.js`)).default(reg);
  }
});
beforeEach(() => { globalThis._concordSTATE = {}; });

describe("electrical: wire and breaker belong together (NEC 240.4(D))", () => {
  it("16 A continuous gets 12 AWG on a 20 A breaker, not 14 AWG", () => {
    const r = call("electrical.wireSize", { loadAmps: 16, continuous: true, distanceFeet: 10, voltage: 120 }).result;
    assert.equal(r.minBreaker, "20A");
    assert.equal(r.ampacityRequiredWire, "12 AWG");
    assert.equal(r.ampacityOfRequiredWire, 20);
    assert.match(r.basis, /240\.4\(D\)/);
  });
  it("across every load, small wire never sits behind a breaker above 15/20/30 A", () => {
    const cap = { 14: 15, 12: 20, 10: 30 };
    for (let amps = 1; amps <= 184; amps++) {
      const r = call("electrical.wireSize", { loadAmps: amps, continuous: true, distanceFeet: 1, voltage: 480 }).result;
      const awg = r.recommendedWire.replace(" AWG", "");
      const breaker = parseInt(r.minBreaker, 10);
      assert.ok(breaker >= r.designAmps - 0.05, `${amps} A: breaker ${breaker}`);
      if (cap[awg]) assert.ok(breaker <= cap[awg], `${amps} A: ${awg} AWG on ${breaker} A`);
    }
  });
  it("a breaker chosen by hand sets the wire", () => {
    const p = call("electrical.panelCreate", { name: "Main" }).result;
    const c = call("electrical.panelAddCircuit", { panelId: p.id, watts: 600, voltage: 120, breaker: 30 }).result.circuit;
    assert.equal(c.breaker, 30);
    assert.equal(c.wireGauge, "10 AWG");
  });
  it("a load past the biggest wire is refused, not given 4/0 AWG", () => {
    const r = call("electrical.wireSize", { loadAmps: 400, distanceFeet: 10, voltage: 480 }).result;
    assert.equal(r.recommendedWire, undefined);
    assert.match(r.message, /electrician or engineer/);
  });
  it("the ConKay code check can't pass a wire for a load past the table", async () => {
    const { DOMAIN_RULES } = await import("../lib/conkay/standards/index.js");
    const rule = DOMAIN_RULES["nfpa70.310.16.ampacity"];
    assert.equal(rule.evaluate({ loadAmps: 400, continuous: true, conductorAwg: "4/0" }).status, "FAIL");
    assert.equal(rule.evaluate({ loadAmps: 16, continuous: true, conductorAwg: "14" }).status, "FAIL");
    assert.equal(rule.evaluate({ loadAmps: 16, continuous: true, conductorAwg: "12" }).status, "PASS");
  });
});

describe("hvac: a cold place needs less air conditioning, not more", () => {
  const house = { squareFootage: 1800, stories: 2, insulation: "average" };
  it("1,800 sq ft in upstate New York comes out near 2.5 to 3 tons", () => {
    const r = call("hvac.loadCalculation", { ...house, climate: "cold" }).result;
    assert.ok(r.tonnage >= 2.5 && r.tonnage <= 3, `${r.tonnage} ton`);
    assert.equal(r.equipmentSize, "about 2.5 ton");
    assert.match(r.equipmentNote, /Manual J before buying/);
    assert.ok(r.heatingBTU > r.coolingBTU);
  });
  it("colder means less cooling and more heating, all the way down", () => {
    const [warm, cold, veryCold] = ["temperate", "cold", "very-cold"].map((climate) => call("hvac.loadCalculation", { ...house, climate }).result);
    assert.ok(warm.coolingBTU > cold.coolingBTU && cold.coolingBTU > veryCold.coolingBTU);
    assert.ok(warm.heatingBTU < cold.heatingBTU && cold.heatingBTU < veryCold.heatingBTU);
  });
  it("an estimate saved with the old rule is worked out again when opened", () => {
    call("hvac.loadCalculation", { ...house, climate: "cold", save: true });
    globalThis._concordSTATE.hvacLens.loads.get("safe_u1")[0].result = { coolingBTU: 59400, equipmentSize: "5 ton system" };
    assert.equal(call("hvac.load-list").result.loads[0].result.equipmentSize, "about 2.5 ton");
  });
});

describe("aviation: the category comes from the weather, and missing is unknown", () => {
  const cat = (data) => call("aviation.weatherCheck", data).result.flightCategory;
  it("KPOU at 1 SM and 400 ft is LIFR even when saved as VFR", () => {
    assert.equal(cat({ visibility: 1, ceiling: 400, flightCategory: "VFR" }), "LIFR");
  });
  it("no numbers is unknown, never VFR, and always says it isn't a briefing", () => {
    const r = call("aviation.weatherCheck", {}).result;
    assert.equal(r.flightCategory, "UNK");
    assert.match(r.notice, /visibility and ceiling not reported/);
    assert.match(r.notice, /Not an official weather briefing/);
    assert.equal(cat({ visibility: 10 }), "UNK");
    assert.equal(cat({ visibility: 10, cloudLayers: "FEW250" }), "VFR");
  });
  it("reads fractions and vertical visibility from a pasted METAR", () => {
    assert.equal(cat({ rawMetar: "KSFO 221456Z 00000KT 1/4SM FG VV002 12/12 A3001" }), "LIFR");
    assert.equal(cat({ visibility: "1/2", ceiling: 5000 }), "LIFR");
    assert.equal(cat({ rawMetar: "KJFK 221456Z 27015G25KT 10SM FEW250 08/M04 A3012 RMK AO2" }), "VFR");
  });
});

describe("astronomy: never send a telescope at the Sun", () => {
  // The Sun's own place today, found by asking until the guard's distance is about zero.
  const sun = () => {
    let best = { sep: 999 };
    for (let ra = 0; ra < 360; ra += 2) {
      const dec = 23.44 * Math.sin((ra * Math.PI) / 180);
      const r = call("astronomy.goto-command", { targetName: "probe", ra, dec });
      if (r.error === "too_close_to_sun" && r.sunSeparationDeg < best.sep) best = { sep: r.sunSeparationDeg, ra, dec };
    }
    return best;
  };
  it("refuses within 15 degrees, says why, and queues nothing", () => {
    const s = sun();
    assert.ok(s.sep < 5, "the guard found the Sun");
    globalThis._concordSTATE = {};
    const r = call("astronomy.goto-command", { targetName: "Mercury", ra: s.ra, dec: s.dec });
    assert.equal(r.ok, false);
    assert.match(r.message, /Mercury is .*° from the Sun/);
    assert.equal(call("astronomy.goto-queue").result.queue.length, 0);
    assert.equal(call("astronomy.goto-command", { targetName: "Opposite", ra: (s.ra + 180) % 360, dec: -s.dec }).ok, true);
  });
  it("checks again when a queued target starts moving", () => {
    const s = sun();
    globalThis._concordSTATE = {};
    const c = call("astronomy.goto-command", { targetName: "Safe", ra: (s.ra + 180) % 360, dec: -s.dec }).result.command;
    // Move the stored command onto the Sun (queue reads are reconciled
    // clones since AUDIT-19, so mutate stored state, not the read).
    const q = globalThis._concordSTATE.astronomyLens.gotoQueue.get("safe_u1")[0];
    if (q.ra !== s.ra) { q.ra = s.ra; q.dec = s.dec; }
    assert.equal(call("astronomy.goto-command-update", { id: c.id, status: "slewing" }).error, "too_close_to_sun");
    assert.equal(call("astronomy.goto-command-update", { id: c.id, status: "cancelled" }).ok, true);
  });
});

describe("private writing is checked for signs someone needs help", () => {
  const TEXT = "everything feels hopeless lately";
  it("daily and reflection flag it on save and edit, and stay quiet otherwise", () => {
    for (const [app, field] of [["daily", "body"], ["reflection", "text"]]) {
      const bad = call(`${app}.entry-create`, { [field]: TEXT }).result;
      assert.equal(bad.riskFlag, true, app);
      const fine = call(`${app}.entry-create`, { [field]: "Walked the dog." }).result;
      assert.equal(fine.riskFlag, false, app);
      assert.equal(call(`${app}.entry-update`, { id: fine.entry.id, [field]: "they'd be better off without me" }).result.riskFlag, true, app);
    }
  });
  it("other apps can ask without anything being kept", () => {
    assert.equal(call("mental-health.support-check", { text: ["ok day", TEXT] }).result.riskFlag, true);
    assert.equal(call("mental-health.support-check", {}).result.riskFlag, false);
  });
  it("a daily mood that was never picked stays empty, and can be cleared", () => {
    const e = call("daily.entry-create", { body: "x", mood: 4 }).result.entry;
    assert.equal(call("daily.entry-update", { id: e.id, mood: null }).result.entry.mood, null);
    assert.equal(call("daily.entry-create", { body: "y" }).result.entry.mood, null);
  });
});

describe("health: a child's age changes the answer", () => {
  const today = "2026-12-25";
  const person = (dob) => call("healthcare.people-add", { kind: "dependent", name: "Ada", dob }).result.person;
  const due = (dob) => new Map(call("healthcare.vaccines-due", { patientId: person(dob).id, today }).result.items.map((i) => [i.id, i]));
  it("a 7-year-old isn't told baby vaccines are due", () => {
    const v = due("2019-06-01");
    for (const id of ["rota", "hib", "pcv", "dtap"]) assert.equal(v.get(id).status, "past_age", id);
    assert.match(v.get("rota").note, /isn't started after 15 weeks/);
    assert.equal(v.get("mmr").status, "due");
  });
  it("a 2-month-old still sees all of them, and rotavirus can't be started at 5 months", () => {
    const v = due("2026-10-20");
    for (const id of ["rota", "hib", "pcv", "dtap"]) assert.equal(v.get(id).status, "due", id);
    assert.equal(due("2026-07-20").get("rota").status, "past_age");
  });
  it("aspirin for a child shows the Reye's syndrome warning; other cases don't", () => {
    const kid = person("2019-06-01"), adult = person("1980-01-01");
    const add = (name, personId) => call("pharmacy.med-add", { name, personId }).result;
    assert.match(add("Aspirin 81 mg", kid.id).childWarning.sentence, /Reye's syndrome/);
    assert.match(add("Pepto-Bismol", kid.id).childWarning.sentence, /Reye's syndrome/);
    assert.equal(add("Ibuprofen", kid.id).childWarning, null);
    assert.equal(add("Aspirin 81 mg", adult.id).childWarning, null);
    const list = call("pharmacy.med-list", { personId: kid.id }).result.medications;
    assert.equal(list.filter((m) => m.childWarning).length, 2);
  });
});
