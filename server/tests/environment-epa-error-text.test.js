// Pin for key-sweep phase 2 (B8, 2026-12-01): environment.epa-superfund-search
// must surface EPA Envirofacts' own error text on a refusal instead of
// mislabelling it "unreachable". Live replay of record: data.epa.gov's
// parser refuses the built URL grammar with HTTP 500 {"error":"The query
// could not be parsed. ..."}. A transport throw keeps "unreachable".

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEnvironmentActions from "../domains/environment.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`environment.${name}`);
  if (!fn) throw new Error(`environment.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerEnvironmentActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const PARSE_500 = JSON.stringify({ error: "The query could not be parsed. Unexpected token Token('SLASH', '/') at line 1, column 28. Expected one of: OPERATOR" });

describe("environment.epa-superfund-search error surfacing (key-sweep phase 2)", () => {
  it("a 500 refusal carries the service's parse error, not 'unreachable'", async () => {
    globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => PARSE_500, json: async () => JSON.parse(PARSE_500) });
    const r = await call("epa-superfund-search", ctxA, { state: "NY" });
    assert.equal(r.ok, false);
    assert.match(r.error, /refused \(HTTP 500\)/);
    assert.match(r.error, /could not be parsed/);
    assert.doesNotMatch(r.error, /unreachable/);
  });

  it("a transport throw still reports unreachable", async () => {
    globalThis.fetch = async () => { throw new Error("socket hang up"); };
    const r = await call("epa-superfund-search", ctxA, { state: "NY" });
    assert.equal(r.ok, false);
    assert.match(r.error, /unreachable/);
  });

  it("a 200 still maps sites (control)", async () => {
    globalThis.fetch = async () => ({
      ok: true, status: 200,
      text: async () => "[]",
      json: async () => ([{ site_id: "NYD000000001", name: "EXAMPLE", city_name: "ALBANY", fk_ref_state_code: "NY", zip_code: "12201", county_name: "ALBANY", npl_status_name: "Final NPL", primary_latitude_decimal_val: "42.65", primary_longitude_decimal_val: "-73.75", federal_facility_ind: "N", fk_ref_region_code: "02" }]),
    });
    const r = await call("epa-superfund-search", ctxA, { state: "NY" });
    assert.equal(r.ok, true);
    assert.equal(r.result.sites[0].siteName, "EXAMPLE");
  });
});
