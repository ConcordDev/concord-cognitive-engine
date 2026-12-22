// Step 14: occupation x area wage lookup from BLS OEWS, with series id and year; honest "no data".
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";
import { buildOewsSeries, latestAnnual } from "../lib/hr-bls-wages.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

describe("OEWS series ids", () => {
  it("builds the 25-character id for national, state and metro", () => {
    // "OEU" + type + area(7) + industry(6) + SOC(6) + datatype(2)
    const id = (type, area, soc, dt) => `OEU${type}${area}000000${soc}${dt}`;
    assert.equal(buildOewsSeries({ occupation: "35-2014" }).seriesId, id("N", "0000000", "352014", "13"));
    assert.equal(buildOewsSeries({ occupation: "35-2014", areaType: "state", area: "OH" }).seriesId, id("S", "3900000", "352014", "13"));
    const m = buildOewsSeries({ occupation: "352014", areaType: "metro", area: "18140", measure: "mean" });
    assert.equal(m.seriesId, id("M", "0018140", "352014", "04"));
    assert.equal(m.seriesId.length, 25);
    assert.equal(m.areaLabel, "Columbus, OH");
    assert.equal(m.occupation.title, "Cooks, Restaurant");
  });
  it("rejects bad input with the field named", () => {
    assert.equal(buildOewsSeries({ occupation: "cook" }).field, "occupation");
    assert.equal(buildOewsSeries({ occupation: "35-2014", areaType: "state", area: "ZZ" }).field, "area");
    assert.equal(buildOewsSeries({ occupation: "35-2014", areaType: "metro", area: "12" }).field, "area");
    assert.equal(buildOewsSeries({ occupation: "35-2014", measure: "best" }).field, "measure");
  });
  it("takes the latest year and ignores BLS dash placeholders", () => {
    const p = latestAnnual({ data: [{ year: "2023", periodName: "Annual", value: "31000" }, { year: "2024", periodName: "Annual", value: "32500", footnotes: [{ code: "P", text: "Preliminary" }] }, { year: "2025", periodName: "Annual", value: "-" }] });
    assert.deepEqual(p, { year: "2024", periodName: "Annual", value: 32500, footnotes: ["Preliminary"] });
    assert.equal(latestAnnual({ data: [] }), null);
  });
});

describe("hr.bls-wage-lookup", () => {
  let ctx; const realFetch = globalThis.fetch;
  before(async () => { ctx = await depthCtx("hr-bls-wage"); __setPublicFetchTestTransport((u, i) => globalThis.fetch(u, i)); });
  after(() => { globalThis.fetch = realFetch; __setPublicFetchTestTransport(null); });

  it("returns the median with its series id and year", async () => {
    let sent;
    globalThis.fetch = async (_u, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ status: "REQUEST_SUCCEEDED", Results: { series: [{ seriesID: sent.seriesid[0], data: [{ year: "2024", period: "A01", periodName: "Annual", value: "35860", footnotes: [{}] }] }] } }) }; };
    const r = await lensRun("hr", "bls-wage-lookup", { params: { occupation: "35-2014", areaType: "metro", area: "18140" } }, ctx);
    assert.equal(r.ok, true);
    assert.equal(sent.seriesid[0], `OEUM0018140${"000000"}352014${"13"}`);
    assert.equal(r.result.found, true);
    assert.equal(r.result.value, 35860);
    assert.equal(r.result.year, "2024");
    assert.equal(r.result.seriesId, `OEUM0018140${"000000"}352014${"13"}`);
    assert.equal(r.result.area, "Columbus, OH");
  });
  it("says there is no data instead of estimating", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ status: "REQUEST_SUCCEEDED", message: ["Series does not exist"], Results: { series: [{ seriesID: "x", data: [] }] } }) });
    const r = await lensRun("hr", "bls-wage-lookup", { params: { occupation: "35-2014", areaType: "state", area: "OH" } }, ctx);
    assert.equal(r.ok, true);
    assert.equal(r.result.found, false);
    assert.equal(r.result.message, "No BLS data for this job and area.");
    assert.equal(r.result.value, undefined);
  });
  it("fails honestly when BLS is unreachable and when input is bad", async () => {
    globalThis.fetch = async () => { throw new Error("no egress"); };
    const down = await lensRun("hr", "bls-wage-lookup", { params: { occupation: "35-2014" } }, ctx);
    assert.equal(down.ok, false);
    assert.match(down.error, /bls unreachable/);
    const bad = await lensRun("hr", "bls-wage-lookup", { params: { occupation: "oops" } }, ctx);
    assert.equal(bad.ok, false);
    assert.equal(bad.field, "occupation");
  });
  it("serves the picklists", async () => {
    const o = await lensRun("hr", "bls-wage-options", {}, ctx);
    assert.ok(o.result.occupations.some((x) => x.code === "35-2014"));
    assert.equal(o.result.states.length, 51);
  });
});
