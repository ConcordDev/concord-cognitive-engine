// Contract tests for server/domains/tools.js — web research (live API),
// compile/transpile, and the multi-party e-signature workflow.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerToolsActions from "../domains/tools.js";
import { viewSigningLink, signViaLink } from "../lib/esign-links.js";
import { useFeedFetchStub } from "./lib/feed-fetch-stub.js";

useFeedFetchStub();

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`tools.${name}`);
  if (!fn) throw new Error(`tools.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
}

before(() => { registerToolsActions(register); });

beforeEach(() => {
  // Fresh in-memory STATE per test so per-user buckets don't leak.
  globalThis._concordSTATE = {};
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

describe("tools.research (web research)", () => {
  it("rejects an empty query", async () => {
    const r = await call("research", ctxA, { query: "" });
    assert.equal(r.ok, false);
  });

  it("shapes DuckDuckGo RelatedTopics into a readable result list", async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes("duckduckgo.com")) {
        return {
          ok: true,
          json: async () => ({
            AbstractText: "TypeScript is a strongly typed language.",
            AbstractSource: "Wikipedia",
            AbstractURL: "https://en.wikipedia.org/wiki/TypeScript",
            RelatedTopics: [
              { Text: "TypeScript - a language", FirstURL: "https://duckduckgo.com/TypeScript" },
              { Topics: [{ Text: "TSC - the compiler", FirstURL: "https://duckduckgo.com/TSC" }] },
            ],
          }),
        };
      }
      throw new Error("unexpected url");
    };
    const r = await call("research", ctxA, { query: "typescript" });
    assert.equal(r.ok, true);
    assert.equal(r.result.abstract.source, "Wikipedia");
    assert.ok(r.result.results.length >= 2);
    assert.equal(r.result.results[0].source, "DuckDuckGo");
    assert.ok(r.result.results[0].url);
  });

  it("falls back to Wikipedia OpenSearch when DDG is sparse", async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes("duckduckgo.com")) {
        return { ok: true, json: async () => ({ RelatedTopics: [] }) };
      }
      if (String(url).includes("wikipedia.org")) {
        return {
          ok: true,
          json: async () => ([
            "rust",
            ["Rust (programming language)"],
            ["A systems programming language"],
            ["https://en.wikipedia.org/wiki/Rust"],
          ]),
        };
      }
      throw new Error("unexpected url");
    };
    const r = await call("research", ctxA, { query: "rust" });
    assert.equal(r.ok, true);
    assert.equal(r.result.results[0].source, "Wikipedia");
    assert.equal(r.result.results[0].title, "Rust (programming language)");
  });

  it("records each search into per-user history", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ RelatedTopics: [{ Text: "x - y", FirstURL: "https://e/x" }] }),
    });
    await call("research", ctxA, { query: "alpha" });
    const h = call("research-history", ctxA, {});
    assert.equal(h.ok, true);
    assert.equal(h.result.total, 1);
    assert.equal(h.result.history[0].query, "alpha");
  });

  it("clears history", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ RelatedTopics: [{ Text: "a - b", FirstURL: "https://e/a" }] }) });
    await call("research", ctxA, { query: "beta" });
    const cleared = call("research-clear", ctxA, {});
    assert.equal(cleared.ok, true);
    assert.equal(call("research-history", ctxA, {}).result.total, 0);
  });
});

describe("tools.compile (transpile)", () => {
  it("rejects empty source", async () => {
    const r = await call("compile", ctxA, { source: "" });
    assert.equal(r.ok, false);
  });

  it("transpiles TypeScript and records compile history", async () => {
    const r = await call("compile", ctxA, {
      source: "const greet = (name: string): string => `hi ${name}`;\nexport default greet;",
      target: "es2022",
    });
    assert.equal(r.ok, true);
    assert.ok(typeof r.result.code === "string" && r.result.code.length > 0);
    assert.ok(["esbuild", "strip-types-fallback"].includes(r.result.engine));
    assert.equal(r.result.target, "es2022");
    assert.ok(r.result.outputBytes > 0);
    const hist = call("compile-history", ctxA, {});
    assert.equal(hist.ok, true);
    assert.equal(hist.result.total, 1);
    assert.equal(hist.result.history[0].target, "es2022");
  });

  it("supports a minify toggle", async () => {
    const r = await call("compile", ctxA, {
      source: "const longVariableName = 1 + 2 + 3;\nconsole.log(longVariableName);",
      minify: true,
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.minify, true);
  });
});

describe("tools e-signature workflow", () => {
  it("rejects an envelope with no parties", () => {
    const r = call("esign-create", ctxA, { title: "NDA", document: "terms here", parties: [] });
    assert.equal(r.ok, false);
  });

  it("creates a multi-party envelope with an audit trail", () => {
    const r = call("esign-create", ctxA, {
      title: "Mutual NDA",
      document: "This Non-Disclosure Agreement is entered into by the parties below.",
      parties: [{ name: "Alice", role: "discloser" }, { name: "Bob", role: "recipient" }],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.envelope.parties.length, 2);
    assert.equal(r.result.envelope.status, "out_for_signature");
    assert.equal(r.result.envelope.audit[0].event, "created");
    assert.ok(r.result.envelope.documentHash);
  });

  it("runs a full multi-party signing flow: sender signs in-app, the other party signs from their link", async () => {
    const env = call("esign-create", ctxA, {
      title: "Agreement",
      document: "Binding terms.",
      parties: [{ name: "Alice", isSender: true }, { name: "Bob", email: "bob@example.com" }],
    }).result.envelope;
    // The sender can't sign on Bob's behalf.
    assert.equal(call("esign-sign", ctxA, { envelopeId: env.id, partyId: env.parties[1].id }).ok, false);
    const first = call("esign-sign", ctxA, { envelopeId: env.id, partyId: env.parties[0].id });
    assert.equal(first.ok, true);
    assert.equal(first.result.completed, false);
    const sent = await call("esign-send", ctxA, { envelopeId: env.id });
    assert.equal(sent.ok, true);
    assert.equal(sent.result.links.length, 1);
    assert.equal(sent.result.links[0].delivered, "link_only"); // no Gmail in this test — never claims an email went out
    const token = sent.result.links[0].url.split("/sign/")[1];
    const view = await viewSigningLink(token);
    assert.equal(view.result.signer.name, "Bob");
    assert.equal((await signViaLink(token, { typedName: "Bob Smith", consent: false })).ok, false);
    const second = await signViaLink(token, { typedName: "Bob Smith", consent: true, ip: "203.0.113.5" });
    assert.equal(second.ok, true);
    assert.equal(second.result.completed, true);
    const detail = call("esign-detail", ctxA, { envelopeId: env.id }).result.envelope;
    assert.equal(detail.status, "completed");
    assert.equal(detail.parties[1].signedVia, "link");
    assert.equal(detail.parties[1].typedName, "Bob Smith");
    // A used link can't sign twice.
    assert.equal((await signViaLink(token, { typedName: "Bob", consent: true })).ok, false);
  });

  it("verifies signatures and detects document tampering", () => {
    const env = call("esign-create", ctxA, {
      title: "Contract",
      document: "Original document body.",
      parties: [{ name: "Alice", isSender: true }],
    }).result.envelope;
    call("esign-sign", ctxA, { envelopeId: env.id, partyId: env.parties[0].id });
    const verify = call("esign-verify", ctxA, { envelopeId: env.id });
    assert.equal(verify.ok, true);
    assert.equal(verify.result.documentIntact, true);
    assert.equal(verify.result.allValid, true);

    // Tamper with the stored document, then re-verify.
    const s = globalThis._concordSTATE.toolsLens;
    s.envelopes.get("user_a")[0].document = "Tampered body.";
    const reverify = call("esign-verify", ctxA, { envelopeId: env.id });
    assert.equal(reverify.result.documentIntact, false);
    assert.equal(reverify.result.allValid, false);
  });

  it("verifies a standalone signature token", () => {
    const env = call("esign-create", ctxA, {
      title: "Doc", document: "body", parties: [{ name: "Alice", isSender: true }],
    }).result.envelope;
    const signed = call("esign-sign", ctxA, { envelopeId: env.id, partyId: env.parties[0].id });
    const sig = signed.result.envelope.parties[0].signature;
    const good = call("esign-verify-token", ctxA, { token: sig.token, payload: sig.payload });
    assert.equal(good.ok, true);
    assert.equal(good.result.valid, true);
    const bad = call("esign-verify-token", ctxA, { token: "wrong", payload: sig.payload });
    assert.equal(bad.result.valid, false);
  });

  it("lists and voids envelopes", () => {
    const env = call("esign-create", ctxA, {
      title: "Voidable", document: "body", parties: [{ name: "Alice" }],
    }).result.envelope;
    const list = call("esign-list", ctxA, {});
    assert.equal(list.ok, true);
    assert.equal(list.result.total, 1);
    const voided = call("esign-void", ctxA, { envelopeId: env.id, reason: "no longer needed" });
    assert.equal(voided.ok, true);
    assert.equal(voided.result.envelope.status, "voided");
    // Cannot sign a voided envelope.
    const blocked = call("esign-sign", ctxA, { envelopeId: env.id, partyId: env.parties[0].id });
    assert.equal(blocked.ok, false);
  });

  it("fetches envelope detail", () => {
    const env = call("esign-create", ctxA, {
      title: "Detail", document: "body", parties: [{ name: "Alice" }],
    }).result.envelope;
    const d = call("esign-detail", ctxA, { envelopeId: env.id });
    assert.equal(d.ok, true);
    assert.equal(d.result.envelope.title, "Detail");
  });

  it("two-account isolation: acct2 cannot list/detail/send/void/sign/verify acct1 envelopes; public view hides owner id", async () => {
    const created = call("esign-create", ctxA, {
      title: "Private NDA",
      document: "Acct1-only body — do not leak.",
      parties: [{ name: "Alice", isSender: true }, { name: "Bob", email: "bob@example.com" }],
    });
    assert.equal(created.ok, true);
    const env = created.result.envelope;
    const sent = await call("esign-send", ctxA, { envelopeId: env.id });
    assert.equal(sent.ok, true);
    const token = sent.result.links[0].url.split("/sign/")[1];

    const listB = call("esign-list", ctxB, {});
    assert.equal(listB.ok, true);
    assert.equal(listB.result.total, 0);
    assert.equal(JSON.stringify(listB).includes(env.id), false);
    assert.equal(JSON.stringify(listB).includes(ctxA.userId), false);

    for (const [name, params] of [
      ["esign-detail", { envelopeId: env.id }],
      ["esign-verify", { envelopeId: env.id }],
      ["esign-void", { envelopeId: env.id, reason: "nope" }],
      ["esign-sign", { envelopeId: env.id, partyId: env.parties[0].id }],
    ]) {
      const r = call(name, ctxB, params);
      assert.equal(r.ok, false, name);
      assert.match(String(r.error || ""), /not found/);
      const dump = JSON.stringify(r);
      assert.equal(dump.includes(ctxA.userId), false, `${name} must not leak acct1 user id`);
      assert.equal(dump.includes(env.documentHash), false, `${name} must not leak document hash`);
      assert.equal(dump.includes("Acct1-only body"), false, `${name} must not leak document body`);
    }

    const sendB = await call("esign-send", ctxB, { envelopeId: env.id });
    assert.equal(sendB.ok, false);
    assert.match(String(sendB.error || ""), /not found/);
    assert.equal(JSON.stringify(sendB).includes(ctxA.userId), false);
    assert.equal(JSON.stringify(sendB).includes(token), false);

    const view = await viewSigningLink(token);
    assert.equal(view.ok, true);
    const viewDump = JSON.stringify(view);
    assert.equal(viewDump.includes(ctxA.userId), false, "public view must not leak owner user id");
    assert.equal(viewDump.includes("ownerId"), false);
    assert.equal(view.result.signer.name, "Bob");
  });
});
