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
    // Codes the shaped surfaces actually emit survive every form,
    // including a compound of known code vocabulary.
    for (const v of ["bad_signature", "no_db", "digest_mismatch",
      "unsigned", "unknown_key", "auth_required", "malformed",
      "missing_signature", "unsupported_schema", "no_signing_key",
      "query_too_short", "not_found", "token_expired"]) {
      assert.deepEqual(
        shapeMcpResult("concord.dtu.search",
          { reason: v, text: `reason: ${v}`, embedded: JSON.stringify({ reason: v }) },
          null),
        { reason: v, text: `reason: ${v}`, embedded: JSON.stringify({ reason: v }) },
        v,
      );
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
