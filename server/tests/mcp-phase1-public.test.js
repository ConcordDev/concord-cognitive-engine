import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { listExposedTools, mcpCallGuard } from "../lib/mcp-server-host.js";
import {
  LENS_ACTION_ALLOWLIST,
  discoverLensActions,
  isAllowlistedLensAction,
  shapeMcpResult,
} from "../lib/mcp-public-tools.js";
import { searchDtus } from "../lib/cross-lens-discovery.js";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("public catalogue", () => {
  it("has lens.discover/lens.run/receipt.verify and no dead or internal tools", () => {
    const names = listExposedTools().map((t) => t.name);
    for (const n of ["concord.lens.discover", "concord.lens.run", "concord.receipt.verify"]) {
      assert.ok(names.includes(n), n);
    }
    for (const n of names) {
      assert.ok(!/lens\.list|web_search|pentester|security|sentinel/.test(n), n);
    }
    assert.equal(names.length, 22, String(names.length));
  });
  it("descriptions stay within 200 chars", () => {
    for (const t of listExposedTools()) assert.ok(t.description.length <= 200, t.name);
  });
  it("recipes are free, dtu.create stays token-gated write", () => {
    const byName = new Map(listExposedTools().map((t) => [t.name, t]));
    assert.equal(byName.get("concord.recipes.list").requiresAuth, false);
    assert.equal(byName.get("concord.recipes.run").requiresAuth, false);
    assert.equal(byName.get("concord.dtu.create").requiresAuth, true);
    assert.equal(byName.get("concord.dtu.create").write, true);
    const cap = { tryConsume: () => true };
    assert.equal(mcpCallGuard({ requiresAuth: false }, { ip: "203.0.113.9" }, cap).allow, true);
    assert.equal(mcpCallGuard({ requiresAuth: true, write: true }, { ip: "203.0.113.9" }, cap).allow, false);
    assert.equal(
      mcpCallGuard({ requiresAuth: true, write: true }, { authInfo: { actor: { userId: "u1", scopes: ["concord:read"] } } }, cap).allow,
      false,
    );
  });
});

describe("lens allowlist", () => {
  it("discover lists only allowlisted deterministic actions", () => {
    const all = discoverLensActions();
    assert.equal(all.ok, true);
    assert.ok(all.domains.length >= 3);
    for (const d of all.domains) {
      assert.deepEqual(d.actions, [...LENS_ACTION_ALLOWLIST[d.domain]]);
    }
    const one = discoverLensActions("math");
    assert.equal(one.domains.length, 1);
    assert.equal(discoverLensActions("pentester").ok, false);
    assert.equal(discoverLensActions("security").ok, false);
  });
  it("run gate refuses off-allowlist and write-shaped actions", () => {
    assert.equal(isAllowlistedLensAction("math", "symbolicCompute"), true);
    assert.equal(isAllowlistedLensAction("math", "delete"), false);
    assert.equal(isAllowlistedLensAction("pentester", "execute"), false);
    assert.equal(isAllowlistedLensAction("finance", "transfer"), false);
    assert.equal(isAllowlistedLensAction("", ""), false);
  });
});

describe("result shaping", () => {
  it("unauth + authed non-owner strip creator_id; owner keeps it", () => {
    const r = { ok: true, results: [{ id: "d1", creator_id: "u-secret", title: "t" }] };
    const anon = shapeMcpResult("concord.dtu.search", r, null);
    assert.equal("creator_id" in anon.results[0], false);
    const authed = shapeMcpResult("concord.dtu.search", r, { userId: "u2" });
    assert.equal("creator_id" in authed.results[0], false);
    const owner = shapeMcpResult("concord.dtu.search", r, { userId: "u-secret" });
    assert.equal(owner.results[0].creator_id, "u-secret");
    assert.equal(r.results[0].creator_id, "u-secret"); // no mutation
  });
  it("value-checked valid/reason/count/observerLocation survive shaping", () => {
    // receipt.verify verdict shape: boolean valid, code/null reason.
    assert.deepEqual(
      shapeMcpResult("concord.receipt.verify",
        { ok: true, valid: true, reason: null, count: 3, actorId: "victim123" }, null),
      { ok: true, valid: true, reason: null, count: 3 },
    );
    assert.deepEqual(
      shapeMcpResult("concord.receipt.verify",
        { ok: false, valid: false, reason: "bad_signature" }, null),
      { ok: false, valid: false, reason: "bad_signature" },
    );
    // event_timeline: count + per-event fields, identity still stripped.
    assert.deepEqual(
      shapeMcpResult("concord.event_timeline.recent",
        { ok: true, count: 1, events: [{ valid: true, reason: "auth_required", observerLocation: "lab", actorId: "victim123" }] },
        { userId: "u1" }),
      { ok: true, count: 1, events: [{ valid: true, reason: "auth_required", observerLocation: "lab" }] },
    );
    // dtu.search: count/reason + row fields incl. coordinate pair.
    assert.deepEqual(
      shapeMcpResult("concord.dtu.search",
        { ok: true, count: 1, reason: "no_db", results: [{ title: "T", valid: false, observerLocation: { lat: 41.7, lon: -73.9 } }] },
        null),
      { ok: true, count: 1, reason: "no_db", results: [{ title: "T", valid: false, observerLocation: { lat: 41.7, lon: -73.9 } }] },
    );
    // Same keys with identity-shaped values redact in place.
    assert.deepEqual(
      shapeMcpResult("concord.dtu.search",
        { ok: true, valid: "victim123", reason: "victim123", count: "victim123", observerLocation: "victim123" },
        null),
      { ok: true, valid: "[redacted]", reason: "[redacted]", count: "[redacted]", observerLocation: "[redacted]" },
    );
    assert.deepEqual(
      shapeMcpResult("concord.dtu.search",
        { ok: true, valid: 1, count: -2, observerLocation: { lat: 41.7, lon: -73.9, actorId: "victim123" } },
        null),
      { ok: true, valid: "[redacted]", count: "[redacted]", observerLocation: "[redacted]" },
    );
    // Text pairs keep the same value-checked shapes.
    assert.equal(
      shapeMcpResult("concord.dtu.search",
        { ok: true, text: "valid: true reason: bad_signature count: 3 observerLocation: lab actorId: victim123" },
        null).text,
      "valid: true reason: bad_signature count: 3 observerLocation: lab [redacted]",
    );
  });
  it("reason gate: identity strings redact, known codes survive", () => {
    // Code shape alone is not a code: a bare identity string
    // (victim, john_smith, john-smith, owner) redacts structured,
    // in text, and in embedded JSON alike.
    for (const v of ["victim", "john_smith", "john-smith", "owner"]) {
      assert.deepEqual(
        shapeMcpResult("concord.dtu.search",
          { reason: v, text: `reason: ${v}`, embedded: JSON.stringify({ reason: v }) },
          null),
        { reason: "[redacted]", text: "reason: [redacted]", embedded: "{\"reason\":\"[redacted]\"}" },
        v,
      );
    }
    // Codes the shaped surfaces actually emit survive every form.
    // The vocabulary is closed: a compound of code-sounding words
    // that is not a listed code redacts like any identity string.
    for (const v of ["bad_signature", "no_db", "digest_mismatch",
      "unsigned", "unknown_key", "auth_required", "malformed",
      "missing_signature", "unsupported_schema", "no_signing_key",
      "query_too_short", "not_found"]) {
      assert.deepEqual(
        shapeMcpResult("concord.dtu.search",
          { reason: v, text: `reason: ${v}`, embedded: JSON.stringify({ reason: v }) },
          null),
        { reason: v, text: `reason: ${v}`, embedded: JSON.stringify({ reason: v }) },
        v,
      );
    }
  });
  it("cure3: identity before legit pair, dictionary reasons, pair cost", () => {
    // Identity value before a legit pair: the identity redacts
    // and the legit pair survives, in either order.
    for (const [text, expected] of [
      ["reason: john_smith, count: 3", "reason: [redacted], count: 3"],
      ["count: 3, reason: john_smith", "count: 3, reason: [redacted]"],
      ["reason: john_smith smith", "reason: [redacted]"],
      ["reason: john_smith today", "reason: [redacted] today"],
    ]) {
      assert.equal(
        shapeMcpResult("concord.dtu.search", { text }, null).text,
        expected, text);
    }
    // Unicode/punctuated identity values and surname tails
    // redact whole; tab/& adjacency and identity heads before
    // a legit pair neither leak nor destroy the pair.
    for (const [text, expected] of [
      ["reason: josé_garcía count: 3", "reason: [redacted] count: 3"],
      ["reason: john.smith count: 3", "reason: [redacted] count: 3"],
      ["reason: john/smith count: 3", "reason: [redacted] count: 3"],
      ["reason: john_smith O'Brien", "reason: [redacted]"],
      ["reason: john_smith smith-jones", "reason: [redacted]"],
      ["reason: john_smith smith jones", "reason: [redacted]"],
      ["reason: john_smith, smith count: 3", "reason: [redacted] count: 3"],
      ["count: 3\treason: bad_signature", "count: 3\treason: bad_signature"],
      ["?reason=john_smith&count=3", "?reason=[redacted]&count=3"],
    ]) {
      assert.equal(
        shapeMcpResult("concord.dtu.search", { text }, null).text,
        expected, text);
    }
    for (const text of ["owner: john_smith count: 3",
      "reason: 'john_smith' count: 3"]) {
      const out = shapeMcpResult("concord.dtu.search", { text }, null).text;
      assert.ok(!out.includes("john_smith"), out);
      assert.ok(out.includes("count: 3"), out);
    }
    for (const [text, expected] of [
      ["count: 3 by john smith", "count: 3 by [redacted]"],
      ["count: 3 john_smith", "count: 3 [redacted]"],
      ["owner: john_smith smith count: 3", "owner:[redacted] count: 3"],
      ["reason: john_smith smith jones brown lee", "reason: [redacted]"],
      ["reason: john!smith count: 3", "reason: [redacted] count: 3"],
      ["reason: bad_signature:", "reason: bad_signature:"],
      ["reason:bad_signature/count:3", "reason:bad_signature/count:3"],
      ["count: 3,000", "count: 3,000"],
    ]) {
      assert.equal(
        shapeMcpResult("concord.dtu.search", { text }, null).text,
        expected, text);
    }
    for (const [text, expected] of [
      ["owner: john_smith, surnamex count: 3", "owner:[redacted] count: 3"],
      ["reason: john..smith count: 3", "reason: [redacted] count: 3"],
      ["count: 3 john smith", "count: 3 [redacted]"],
      ["count: 3 café", "count: 3 café"],
      ["valid:truecount:3", "valid:truecount:3"],
    ]) {
      assert.equal(
        shapeMcpResult("concord.dtu.search", { text }, null).text,
        expected, text);
    }
    const tabStarted = Date.now();
    shapeMcpResult("concord.dtu.search",
      { text: `count: 3${"\t".repeat(100)}:` }, null);
    assert.ok(Date.now() - tabStarted < 2000,
      `tab tail took ${Date.now() - tabStarted}ms`);
    const manyStarted = Date.now();
    shapeMcpResult("concord.dtu.search",
      { text: "count: 3 ".repeat(1000) }, null);
    assert.ok(Date.now() - manyStarted < 2000,
      `many pairs took ${Date.now() - manyStarted}ms`);
    // Dictionary usernames wearing code shape redact structured,
    // in text, and in embedded JSON; unlisted compounds too.
    for (const v of ["may_june", "falcon", "may_failed", "token_expired"]) {
      assert.deepEqual(
        shapeMcpResult("concord.dtu.search",
          { reason: v, text: `reason: ${v}`, embedded: JSON.stringify({ reason: v }) },
          null),
        { reason: "[redacted]", text: "reason: [redacted]", embedded: "{\"reason\":\"[redacted]\"}" },
        v,
      );
    }
    // Pair splitting is linear: a long decoy run with no legit
    // pair, and the same run with one, both finish fast and
    // keep the legit pair.
    const decoy = "title: hello status: ok title: general "
      + "status: ready title: welcome " + "hello ".repeat(16000);
    const started = Date.now();
    shapeMcpResult("concord.dtu.search", { text: decoy }, null);
    const withPair = shapeMcpResult("concord.dtu.search",
      { text: `${decoy} count: 3` }, null).text;
    assert.ok(withPair.endsWith("count: 3"), withPair.slice(-40));
    assert.ok(Date.now() - started < 2000,
      `pair split took ${Date.now() - started}ms`);
    // Distinct segments (no cache hits) stay bounded too.
    const distinct = Array.from({ length: 1000 },
      (_, i) => `count: 3 owner: user${i}x `).join("");
    const distinctStarted = Date.now();
    const distinctOut = shapeMcpResult("concord.dtu.search",
      { text: distinct }, null).text;
    assert.ok(!distinctOut.includes("user999x"), distinctOut.slice(-60));
    assert.ok(Date.now() - distinctStarted < 4000,
      `distinct segments took ${Date.now() - distinctStarted}ms`);
    // observerLocation string form never carries a person name.
    for (const v of ["John Smith", "Victim"]) {
      assert.equal(shapeMcpResult("concord.dtu.search",
        { observerLocation: v }, null).observerLocation, "[redacted]", v);
    }
    assert.ok(!shapeMcpResult("concord.dtu.search",
      { text: "observerLocation: John Smith" }, null).text.includes("John"));
    for (const t of ["observerLocation: May June",
      "observerLocation: may june", "observerLocation: May June count: 3",
      "observerLocation: May June Smith", "observerLocation: May hill",
      "count: 3 may june"]) {
      const out = shapeMcpResult("concord.dtu.search", { text: t }, null).text;
      assert.ok(!/May June|may june|June Smith|May hill/.test(out), out);
    }
  });
  it("cure4: prose/query adjacency survives, single tail identity redacts", () => {
    const keep = [
      "count: 3 items today",
      "count: 3 results were found today",
      "reason: bad_signature. Please retry later.",
      "valid: true. The record is complete.",
      "Found count: 3 matching records today",
      "count=3&title=hello",
      "valid=true&title=hello",
      "reason=bad_signature&title=hello",
      "observerLocation=lab&title=hello",
      "count: 3/title: hello",
    ];
    for (const t of keep) {
      assert.equal(shapeMcpResult("concord.dtu.search",
        { text: t }, null).text, t, t);
    }
    const redact = [
      ["count: 3 @victim", "count: 3 @[redacted]"],
      ["valid: true @victim", "valid: true @[redacted]"],
      ["count: 3 victim123", "count: 3 [redacted]"],
      ["count: 3 Smith", "count: 3 [redacted]"],
      ["valid: true O'Brien", "valid: true [redacted]"],
      ["count: 3 (victim)", "count: 3 ([redacted])"],
      ["count: 3 john smith", "count: 3 [redacted]"],
    ];
    for (const [t, want] of redact) {
      assert.equal(shapeMcpResult("concord.dtu.search",
        { text: t }, null).text, want, t);
    }
    assert.deepEqual(shapeMcpResult("concord.dtu.search",
      { count: null, observerLocation: null }, null),
      { count: null, observerLocation: null });
    const sym = Symbol("x");
    assert.equal(shapeMcpResult("concord.dtu.search",
      { observerLocation: { lat: 1, lon: 2, [sym]: "victim123" } },
      null).observerLocation, "[redacted]");
    const started = Date.now();
    const out = shapeMcpResult("concord.dtu.search",
      { text: `owner:${" ".repeat(40000)}victim smith count: 3` },
      null).text;
    assert.ok(out.endsWith("count: 3"), out.slice(-40));
    assert.ok(Date.now() - started < 4000,
      `whitespace run took ${Date.now() - started}ms`);
  });
  it("cure5: tail windows keep prose, shield no identity", () => {
    const keep = [
      "count: 3 items in 2024",
      "count: 3 page 2 of 5",
      "valid: true version 2 released",
      "count: 3 may be ready",
      "count: 3 grace period ended",
      "count: 3 Paris hotels",
      "observerLocation: lab items today",
      "count: 3 john smith went home today",
      "count: null",
      "count: 1e3",
    ];
    for (const t of keep) {
      const want = t.startsWith("count: 3 john")
        ? "count: 3 [redacted] went home today" : t;
      assert.equal(shapeMcpResult("concord.dtu.search",
        { text: t }, null).text, want, t);
    }
    const redact = [
      "count: 3 alice_bob", "count: 3 @victim_smith",
      "count: 3 /u/victim", "count: 3 www.example.com/victim",
      "count: 3 smith", "count: 3 o'brien",
      "count: 3 victim-smith", 'count: 3 "victim"',
    ];
    for (const t of redact) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/alice|victim|smith|brien/.test(out), `${t} => ${out}`);
    }
    assert.equal(shapeMcpResult("concord.dtu.search",
      { text: "count=3&owner=victim&title=hello" }, null).text,
      "count=3&owner:[redacted]&title=hello");
    assert.equal(shapeMcpResult("concord.dtu.search",
      { text: "count: 3 owner: victim title: hello" }, null).text,
      "count: 3 owner:[redacted] title: hello");
    let calls = 0;
    const getter = { get lat() { return calls++ ? "victim123" : 1; },
      lon: 2 };
    assert.deepEqual(shapeMcpResult("concord.dtu.search",
      { observerLocation: getter }, null).observerLocation,
      { lat: 1, lon: 2 });
  });
  it("cure6: unlisted names redact, month prose survives", () => {
    for (const t of ["count: 3 alice bob", "count: 3 Alice Bob",
      "count: 3 items smith today", "count: 3 /users/victim",
      "count: 3 _victim", "count: 3 j. smith",
      "count: 3 victim: smith"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/alice|smith|victim/i.test(out), `${t} => ${out}`);
    }
    for (const t of ["count: 3 may flowers bloom",
      "count: 3 brown bears sleep", "count: 3 king crab legs",
      "count: 3 next-page: 2", "count: .5 items",
      "reason: bad_signature;alice"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(!out.includes("bad_signature;alice")
        && (t.includes("bad_signature")
          ? out.startsWith("reason: bad_signature;")
          : out === t), `${t} => ${out}`);
    }
  });
  it("cure7: headed/url/dotted tail identities redact", () => {
    for (const t of ["count: 3 owner zoe", "count: 3 by zoe quinn",
      "count: 3 /profile/zoe", "count: 3 users/zoe",
      "count: 3 zoe.quinn", "count: 3 priya nair"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/zoe|quinn|priya|nair/.test(out), `${t} => ${out}`);
    }
    for (const t of ["count: 3 month: may", "count: 3 baker street",
      "count: 3 items in may", "count: 3;items today"]) {
      assert.equal(shapeMcpResult("concord.dtu.search",
        { text: t }, null).text, t, t);
    }
  });
  it("cure8: prose prefix and glued identities redact", () => {
    for (const t of ["count: 3 items priya nair",
      "count: 3 host.example/zoe", "count: 3;zoe",
      "count: 3 title: nair", "count: 3 zoe-quinn",
      "count: 3 taylor swift", "count: 3 written zoe"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair|zoe|quinn|taylor|swift/.test(out),
        `${t} => ${out}`);
    }
    for (const t of ["count: 3 items today",
      "count: 3 results were found", "count: 3 month: may"]) {
      assert.equal(shapeMcpResult("concord.dtu.search",
        { text: t }, null).text, t, t);
    }
  });
  it("cure9: third token and invalid tails redact", () => {
    for (const t of ["count: 3 priya nair patel",
      "valid: yes priya nair", "count: 3 title: zoe quinn",
      "count: 3 host.example/zoe/quinn", "count: 3 items priya",
      "count: 3 <zoe>"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair|patel|zoe|quinn/.test(out), `${t} => ${out}`);
    }
  });
  it("cure10: single and field tails redact", () => {
    for (const t of ["count: 3 priya", "valid: yes zoe.quinn",
      "count: 3 my_title: zoe", "count: 3 title: zoe_quinn",
      "count: 3 profile/zoe?tab=quinn"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|zoe|quinn/.test(out), `${t} => ${out}`);
    }
    for (const t of ["count: 3 Paris hotels",
      "count: 3 brown bears sleep", "count: 3 grace period ended"]) {
      assert.equal(shapeMcpResult("concord.dtu.search",
        { text: t }, null).text, t, t);
    }
  });
  it("cure11: signed pairs and quoted field tails redact", () => {
    for (const t of ["count: -3 priya nair", "count:=3 priya",
      "count: xyz profile/zoe?tab=quinn",
      "count: 3 title: \"zoe\"", "count: 3 page: priya nair"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair|zoe|quinn/.test(out), `${t} => ${out}`);
    }
  });
  it("cure12: separator and encoding tails redact", () => {
    for (const t of ["count: +.5 priya", "count::3 priya nair",
      "count => 3 priya nair", "count: xyz &tab=zoe",
      "valid: yes title: zoe",
      "count: 3 title: zoe quinn patel sharma verma"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair|zoe|verma/.test(out), `${t} => ${out}`);
    }
  });
  it("cure13: legit-field shield and scheme tails redact", () => {
    for (const t of ["count: 3 title: hello priya nair",
      "count: xyz title:=zoe", "count: 3 title: <zoe>",
      "count: 3 priya items",
      "count: 3 https://example.com/priya",
      "count: [3] priya nair"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair|zoe/.test(out), `${t} => ${out}`);
    }
    assert.equal(shapeMcpResult("concord.dtu.search",
      { text: "count: +3 items" }, null).text, "count: +3 items");
  });
  it("cure14: punctuated shield and malformed pairs redact", () => {
    for (const t of ["count: 3 title: hello, priya nair",
      "count: xyz title: hello priya nair", "count: ++3 priya",
      "count: {3} priya", "count: 3 file:///home/priya"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
    assert.equal(shapeMcpResult("concord.dtu.search",
      { text: "count: 3 title: hello, world" }, null).text,
      "count: 3 title: hello, world");
  });
  it("cure15: legit-word shield and malformed pairs redact", () => {
    for (const t of ["count: 3 title: hello world priya nair",
      "count: +++3 priya nair", "valid: ++true priya nair",
      "count: }3{ priya nair"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
  });
  it("cure16: shield depth and bracket pairs redact", () => {
    for (const t of [
      "count: 3 title: hello world today priya nair",
      "count: 3 title: hello world priya",
      "count: }[3]{ priya nair"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
  });
  it("cure17: shield tokens and bracket wrappers redact", () => {
    for (const t of [
      "count: 3 title: hello world today mary-jane watson",
      "count: 3 title: hello world today note: priya nair",
      "valid: |true| priya nair"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/mary|jane|watson|priya|nair/.test(out),
        `${t} => ${out}`);
    }
  });
  it("cure18: wrapper and interleaved fields redact", () => {
    for (const t of ["valid: ~true~ priya nair",
      "count: 3 a: hello b: world c: today priya nair",
      "count: 3 title: hello world today \"priya\" \"nair\""]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
  });
  it("cure19: dot wrappers and interleaved fields redact", () => {
    for (const t of ["valid: .true. priya nair",
      "count: 3 owner: priya a: hello nair",
      "count: 3 foo: hello bar: world baz: today priya nair",
      "count: 3 title: hello world today priya, nair"]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
    assert.equal(shapeMcpResult("concord.dtu.search",
      { text: "count: .5 items" }, null).text, "count: .5 items");
  });
  it("cure20: prose shields, interleavings, query values redact", () => {
    for (const t of [
      "count: 3 title: ready priya nair",
      "count: 3 items: ready priya nair",
      "count: 3 status: ready hello priya nair",
      "valid: true title: ready priya nair",
      "reason: bad_signature title: ready priya nair",
      "observerLocation: lab title: ready priya nair",
      "count: 3 a: hello b: priya c: nair",
      "owner: priya a: hello nair",
      "count: 3 a: hello b: world c: priya d: nair",
      "count: 3 a: hello b: world c: today d: ready e: priya f: nair",
      "count: 3 foo=hello&bar=priya",
      "count: 3 title=hello&x=priya",
      "foo=hello&bar=priya",
      "a: hello b: priya c: nair",
    ]) {
      const out = shapeMcpResult("concord.dtu.search",
        { text: t }, null).text;
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
    // Query keys keep; only the identity value redacts.
    assert.equal(shapeMcpResult("concord.dtu.search",
      { text: "count: 3 foo=hello&bar=priya" }, null).text,
      "count: 3 foo=hello&bar=[redacted]");
    // No over-redaction: legit pair after an unknown field and
    // legit prose value words survive whole.
    for (const t of [
      "count: 3 foo: hello valid: true",
      "count: 3 title: hello world today items",
      "count: 3 title: ready hello world today items",
      "valid:true foo=hello",
    ]) {
      assert.equal(shapeMcpResult("concord.dtu.search",
        { text: t }, null).text, t, t);
    }
  });
  it("cure21: decorated keys, identity keys, prose, numeric, encoded, huge", () => {
    const shape = (text) =>
      shapeMcpResult("concord.dtu.search", { text }, null).text;
    // Quoted/bracket/backtick unknown-field keys do not shield
    // an interleaved identity value.
    for (const t of [
      "count: 3 'a':'hello' 'b':'priya'",
      'count: 3 "a":"hello" "b":"priya"',
      "count: 3 [a]:hello [b]:priya",
      "count: 3 `a`:hello `b`:priya",
      "count: 3 [owner]:priya",
      "'a':'hello' 'b':'priya'",
      "[a]:hello [b]:priya",
    ]) {
      const out = shape(t);
      assert.ok(out.includes("[redacted]") && !out.includes("priya"),
        `${t} => ${out}`);
      if (!t.includes("owner")) {
        assert.ok(out.includes("hello"), `${t} => ${out}`);
      }
    }
    // Identity as a field key redacts the key; legit and
    // structured keys keep.
    for (const t of ["count: 3 priya:nair", "count: 3 priya=nair",
      "count: 3 priya:hello", "priya:hello"]) {
      const out = shape(t);
      assert.ok(!/priya|nair/.test(out), `${t} => ${out}`);
    }
    assert.equal(shape("count: 3 title: hello"), "count: 3 title: hello");
    // Bare and prose-shielded name sequences redact; legit
    // prose phrases keep whole.
    for (const t of ["priya nair", "hello priya nair", "hello priya"]) {
      const out = shape(t);
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
    for (const t of [
      "count: 3 quick brown fox", "count: 3 ready steady go",
      "count: 3 chapter verse", "count: 3 Paris hotels",
      "count: 3 may flowers",
      "quick brown fox jumps over the lazy dog",
      "ready steady go", "chapter verse",
      "Paris hotels are nice", "may flowers bloom",
    ]) {
      assert.equal(shape(t), t, t);
    }
    // Numeric identity shapes redact; a bare timestamp and a
    // legit count keep.
    for (const t of [
      "count: 3 555-123-4567", "count: 3 123-45-6789",
      "owner: 5551234567", "phone: 5551234567",
      "(555) 123-4567", "+44 20 7946 0958", "123 45 6789",
      "5551234567",
    ]) {
      const out = shape(t);
      assert.ok(out.includes("[redacted]")
        && !/555|123-45|7946/.test(out), `${t} => ${out}`);
    }
    assert.equal(shape("count: 1234567890"), "count: 1234567890");
    assert.equal(shape("at 1700000000 today"), "at 1700000000 today");
    // Percent-encoded separators do not shield a surname.
    for (const t of ["priya%2Fnair", "hello priya%2Fnair",
      "%2Fnair", "owner%3Apriya", "count: 3 priya%2Fnair"]) {
      const out = shape(t);
      assert.ok(!/priya|nair/.test(out), `${t} => ${out}`);
    }
    assert.equal(shape("hello%2Fworld"), "hello/world");
    // Huge strings process whole: no silent unprocessed tail.
    const big = "hello world today items ".repeat(12000)
      + " priya nair";
    assert.ok(big.length > 262144);
    const bigOut = shape(big);
    assert.ok(bigOut.endsWith("[redacted]")
      && !bigOut.includes("priya"), bigOut.slice(-60));
    const bigOwner = shape(
      "hello world today items ".repeat(12000) + " owner: priya");
    assert.ok(!bigOwner.includes("priya"), bigOwner.slice(-60));
    // Quoted/bracket pair sequences keep structure and legit
    // values at scale, and distinct pairs stay linear.
    for (const n of [200, 1000, 5000]) {
      const quoted = Array.from({ length: n },
        (_, i) => `'k${i}':'hello'`).join(" ");
      assert.equal(shape(quoted), quoted, `quoted ${n}`);
      const bracket = Array.from({ length: n },
        (_, i) => `[k${i}]:hello`).join(" ");
      assert.equal(shape(bracket), bracket, `bracket ${n}`);
    }
    const distinct = "count: 3 " + Array.from(
      { length: 20000 }, (_, i) => `k${i}: hello `).join("");
    const started = Date.now();
    assert.equal(shape(distinct), distinct);
    assert.ok(Date.now() - started < 4000,
      `distinct pairs took ${Date.now() - started}ms`);
  });
  it("cure22: typed shaping, legit prose, decorated/encoded/numeric", () => {
    const shape = (input) =>
      shapeMcpResult("concord.dtu.search",
        typeof input === "string" ? { text: input } : input,
        null);
    const text = (t) => shape(t).text;
    // Unknown structured field: bare unknown value redacts
    // wholesale, known legit value keeps, in object and in
    // embedded JSON alike.
    assert.deepEqual(shape({ a: "hello", b: "priya" }),
      { a: "hello", b: "[redacted]" });
    assert.equal(text('{"a":"hello","b":"priya"}'),
      '{"a":"hello","b":"[redacted]"}');
    assert.deepEqual(shape({ b: "priya nair" }),
      { b: "[redacted]" });
    assert.deepEqual(shape({ b: "hello" }), { b: "hello" });
    // Decorated unknown keys are fields, not shields.
    for (const t of ["{b}:priya", "{{b}}:priya", "[[b]]:priya",
      "{b} priya", "{a}:hello {b}:priya"]) {
      const out = text(t);
      assert.ok(out.includes("[redacted]")
        && !out.includes("priya"), `${t} => ${out}`);
    }
    assert.equal(text("{a}:hello"), "{a}:hello");
    // Identity as a structured key redacts the key in every
    // separator/camel/digit spelling; legit keys keep.
    for (const k of ["priya", "priya-nair", "priya_nair",
      "priya.nair", "priyaNair", "priya1"]) {
      assert.deepEqual(shape({ [k]: "hello" }),
        { "[redacted]": "hello" }, k);
    }
    assert.deepEqual(shape({ colour: "red", size: "large",
      flavor: "vanilla" }),
      { colour: "red", size: "large", flavor: "vanilla" });
    // Bare punctuated name token redacts whole, first token
    // included; legit compounds keep.
    for (const t of ["priya;nair", "priya-nair", "priya_nair",
      "priya@nair", "priya.nair"]) {
      assert.equal(text(t), "[redacted]", t);
    }
    assert.equal(text("getting-started guide"),
      "getting-started guide");
    // Phone country prefixes redact; legit count keeps.
    for (const t of ["call 1-555-123-4567 now",
      "call 001-555-123-4567 now",
      "call +1-555-123-4567 now"]) {
      const out = text(t);
      assert.ok(out.includes("[redacted]")
        && !out.includes("555"), `${t} => ${out}`);
    }
    // Encoded field separators decode and decide by key:
    // legit encoded pairs keep, identity values redact.
    assert.equal(text("count%3A3"), "count:3");
    assert.equal(text("hello%3Dworld"), "hello=world");
    for (const t of ["owner%3Dpriya", "a%3Dpriya",
      "a%3Dpriya%26b%3Dhello", "x%26owner%3Dpriya"]) {
      const out = text(t);
      assert.ok(out.includes("[redacted]")
        && !out.includes("priya"), `${t} => ${out}`);
    }
    // Legit English survives in title/text contexts and as
    // bare prose; a bare unknown name sequence still
    // redacts in unknown/identity-bearing contexts.
    for (const t of ["machine learning", "climate change",
      "thank you", "new york"]) {
      assert.deepEqual(shape({ title: t }), { title: t }, t);
      assert.deepEqual(shape({ text: t }), { text: t }, t);
    }
    assert.equal(
      text("machine learning and climate change, "
        + "thank you from new york"),
      "machine learning and climate change, "
        + "thank you from new york");
    assert.equal(text("climate change matters"),
      "climate change matters");
    assert.deepEqual(
      shape({ title: "the quick brown fox jumps" }),
      { title: "the quick brown fox jumps" });
    assert.equal(text("title: the quick brown fox"),
      "title: the quick brown fox");
    assert.equal(text("priya nair"), "[redacted]");
    assert.deepEqual(shape({ b: "priya nair" }),
      { b: "[redacted]" });
    // reason: ok is a status, structured and text.
    assert.deepEqual(shape({ reason: "ok" }), { reason: "ok" });
    assert.equal(text("reason: ok"), "reason: ok");
    assert.equal(text("reason:ok"), "reason:ok");
    // Legit attribute fields in text keep typed values;
    // identity values under them redact structured.
    assert.equal(text("colour: red"), "colour: red");
    assert.equal(text("size: large"), "size: large");
    assert.equal(text("flavor: vanilla"), "flavor: vanilla");
    assert.deepEqual(shape({ colour: "priya" }),
      { colour: "[redacted]" });
    assert.deepEqual(shape({ size: "priya" }),
      { size: "[redacted]" });
    assert.deepEqual(shape({ flavor: "priya" }),
      { flavor: "[redacted]" });
    // URL path: legit segments keep, identity segment
    // redacts, structured and bare.
    assert.deepEqual(
      shape({ url: "https://example.com/docs/getting-started" }),
      { url: "https://example.com/docs/getting-started" });
    assert.equal(
      text("https://example.com/docs/getting-started"),
      "https://example.com/docs/getting-started");
    assert.deepEqual(
      shape({ url: "https://example.com/users/priya" }),
      { url: "https://example.com/users/[redacted]" });
    // Long single token is linear (token bound), in unknown
    // context wholesale and in title context verbatim.
    const long = "a".repeat(131072);
    const started = Date.now();
    assert.deepEqual(shape({ b: long }), { b: "[redacted]" });
    assert.equal(shape({ title: long }).title, long);
    assert.ok(Date.now() - started < 2000,
      `long token took ${Date.now() - started}ms`);
    // Real result shapes keep: discovery domains/actions,
    // enum fields, search rows.
    assert.deepEqual(
      shape({ domains: [{ domain: "math",
        actions: ["symbolicCompute"] }], total: 1 }),
      { domains: [{ domain: "math",
        actions: ["symbolicCompute"] }], total: 1 });
    assert.deepEqual(
      shape({ type: "recipe", status: "ready",
        unit: "meters", operation: "simplify" }),
      { type: "recipe", status: "ready",
        unit: "meters", operation: "simplify" });
  });
  it("cure23: common prose bigrams keep, name pairs redact", () => {
    const shape = (input) =>
      shapeMcpResult("concord.dtu.search",
        typeof input === "string" ? { text: input } : input,
        null);
    const text = (t) => shape(t).text;
    // Ordinary English bigrams keep in text, title and
    // unknown-field positions, capitalised and hyphenated.
    for (const t of ["best practices", "operating systems",
      "computer vision", "software testing",
      "Best Practices", "Operating Systems",
      "Computer Vision", "Software Testing",
      "best-practices", "operating-systems",
      "computer-vision", "software-testing",
      "data analysis", "project management",
      "customer service", "social media", "supply chain",
      "quality assurance", "search engine",
      "speech recognition", "problem solving",
      "statistical analysis", "software architecture",
      "information systems", "distributed systems",
      "virtual reality", "machine vision",
      "image processing"]) {
      assert.equal(text(t), t, t);
      assert.deepEqual(shape({ title: t }), { title: t }, t);
      assert.deepEqual(shape({ b: t }), { b: t }, t);
    }
    assert.equal(
      text("best practices for operating systems, "
        + "computer vision and software testing"),
      "best practices for operating systems, "
        + "computer vision and software testing");
    assert.equal(text("title: best practices"),
      "title: best practices");
    // A name pair still redacts in text and unknown-field
    // positions, including beside a legit prose word.
    for (const t of ["priya nair", "hello priya nair",
      "priya nair today", "owner: priya nair"]) {
      const out = text(t);
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
    assert.deepEqual(shape({ b: "priya nair" }),
      { b: "[redacted]" });
    for (const t of ["best priya", "operating priya",
      "computer nair", "software nair", "vision nair",
      "testing nair"]) {
      const out = text(t);
      assert.ok(out.includes("[redacted]")
        && !/priya|nair/.test(out), `${t} => ${out}`);
    }
  });
  it("placeholder exhaustion never disables pair protection", () => {
    // Every fixed placeholder present as decoy text: the legit
    // value-checked pairs still protect and restore, and the
    // identity pair still redacts.
    const decoys = ["title: hello", "status: ok", "title: general",
      "status: ready", "title: welcome"];
    const pairs = "reason: bad_signature count: 3 valid: true observerLocation: lab";
    const out = shapeMcpResult("concord.dtu.search",
      { text: `${decoys.join(" ")} ${pairs} actorId: victim123` }, null).text;
    assert.ok(out.includes(pairs), out);
    assert.ok(!out.includes("victim123"), out);
    // Deeper exhaustion: every two-word generated placeholder is
    // also present, so generation must move to three words.
    const words = ["hello", "welcome", "general", "lab"];
    for (const a of words) {
      for (const b of words) decoys.push(`title: ${a} ${b}`);
    }
    const deep = shapeMcpResult("concord.dtu.search",
      { text: `${decoys.join(" ")} ${pairs} actorId: victim123` }, null).text;
    assert.ok(deep.includes(pairs), deep);
    assert.ok(!deep.includes("victim123"), deep);
  });
  it("unauth expert_mode.answer failure strips sources, success keeps them", () => {
    const fail = { ok: false, error: "brain_failed", sources: [{ id: "s1", creator_id: "u1" }] };
    assert.equal("sources" in shapeMcpResult("concord.expert_mode.answer", fail, null), false);
    const ok = { ok: true, answer: "a", sources: [{ id: "s1" }] };
    assert.equal(shapeMcpResult("concord.expert_mode.answer", ok, null).sources.length, 1);
  });
});

describe("discovery search resolves in-memory DTUs", () => {
  function fixture() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, creator_id TEXT, data TEXT, lens_id TEXT, created_at TEXT)");
    const stateDtus = new Map([
      ["d-mine", { id: "d-mine", title: "Zephyr ledger notes", scope: "personal", ownerId: "u1", human: { summary: "zephyr" }, createdAt: "2026-01-01" }],
      ["d-theirs", { id: "d-theirs", title: "Zephyr private other", scope: "personal", ownerId: "u2", human: { summary: "zephyr" }, createdAt: "2026-01-02" }],
      ["d-global", { id: "d-global", title: "Zephyr public guide", scope: "global", ownerId: "u2", human: { summary: "zephyr" }, createdAt: "2026-01-03" }],
      ["d-local", { id: "d-local", title: "Zephyr local draft", scope: "local", ownerId: "u1", human: { summary: "zephyr" }, createdAt: "2026-01-04" }],
    ]);
    return { db, stateDtus };
  }
  it("owner finds own personal/local newly minted DTU immediately", () => {
    const { db, stateDtus } = fixture();
    const r = searchDtus(db, "zephyr", { requesterId: "u1", stateDtus });
    const ids = r.results.map((x) => x.id);
    assert.ok(ids.includes("d-mine") && ids.includes("d-local") && ids.includes("d-global"));
    assert.ok(!ids.includes("d-theirs"), "cross-tenant personal must not leak");
  });
  it("anonymous sees only global scope", () => {
    const { db, stateDtus } = fixture();
    const r = searchDtus(db, "zephyr", { requesterId: null, stateDtus });
    assert.deepEqual(r.results.map((x) => x.id), ["d-global"]);
  });
});

describe("oauth discovery middleware allowlist", () => {
  it("both discovery paths are public exact paths", () => {
    const src = fs.readFileSync(path.join(here, "../../concord-frontend/middleware.ts"), "utf8");
    assert.ok(src.includes("'/.well-known/oauth-protected-resource'"));
    assert.ok(src.includes("'/.well-known/oauth-authorization-server'"));
  });
});
