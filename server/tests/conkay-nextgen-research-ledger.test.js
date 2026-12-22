// NEXT-GEN-AUDIT item 3 pins: research-runner wiring + signed turn
// ledger. The runner had no production caller and no gate kept an
// unsourced number out of solver input; turns left no verifiable
// record. All seams are mocked: no network, no model. DB is a real
// in-memory better-sqlite3 with migration 541 applied.

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { up } from "../migrations/541_conkay_nextgen_blockers.js";
import {
  requireSourcedInput, researchSourcedValue, tierForSource, makeConnectorRetrieve,
} from "../lib/conkay/nextgen/research-wiring.js";
import { recordTurn, verifyTurn, listTurns, promptHashOf } from "../lib/conkay/nextgen/turn-ledger.js";
import { openstaxEvidenceDoc } from "../lib/conkay/knowledge/connectors/openstax.js";
import { digestOnlyReceipt, resetSigningKeyCache } from "../lib/receipts/attest.js";

const SHA = "a".repeat(64);
const SOURCED = {
  subject: "aluminum", property: "youngs_modulus", value: 69, unit: "GPa",
  locator: "University Physics Volume 1, 12.3", tier: "A", evidence_sha: SHA,
  status: "sourced", sourceId: "openstax",
};

function freshDb() {
  const db = new Database(":memory:");
  up(db);
  return db;
}

const DOC = openstaxEvidenceDoc({
  book: "University Physics Volume 1", section: "12.3 Stress, Strain, and Elastic Modulus",
  url: "https://openstax.org/x",
  passage: "Young's modulus for aluminum is about 69 GPa, varying little with composition.",
}, "2026-12-20");

describe("requireSourcedInput gate", () => {
  it("a sourced claim with locator+tier+evidence_sha passes", () => {
    const gate = requireSourcedInput(SOURCED);
    assert.equal(gate.ok, true);
    assert.deepEqual(gate.input, {
      value: 69, unit: "GPa", locator: SOURCED.locator, tier: "A",
      evidence_sha: SHA, sourceId: "openstax",
    });
  });

  it("missing locator / tier / evidence_sha are each refused and named", () => {
    for (const field of ["locator", "tier", "evidence_sha"]) {
      const gate = requireSourcedInput({ ...SOURCED, [field]: null });
      assert.equal(gate.ok, false, field);
      assert.equal(gate.reason, "unsourced_input");
      assert.ok(gate.missing.includes(field), `${field} named in missing: ${gate.missing}`);
      assert.match(gate.refusal, new RegExp(field), "refusal sentence names the missing piece");
    }
    const bare = requireSourcedInput({ value: 69, unit: "GPa", status: "sourced" });
    assert.deepEqual(bare.missing, ["locator", "tier", "evidence_sha"]);
  });

  it("a malformed evidence_sha and an unknown tier do not pass", () => {
    assert.ok(requireSourcedInput({ ...SOURCED, evidence_sha: "not-a-hash" }).missing.includes("evidence_sha"));
    assert.ok(requireSourcedInput({ ...SOURCED, tier: "Z" }).missing.includes("tier"));
    assert.equal(requireSourcedInput({ ...SOURCED, tier: "tier_a" }).ok, true, "tier spelling normalised");
  });

  it("unverified and conflict claims are refused however complete they look", () => {
    for (const status of ["unverified_single_source", "conflict", "rejected"]) {
      const gate = requireSourcedInput({ ...SOURCED, status });
      assert.equal(gate.ok, false, status);
      assert.ok(gate.missing.some((m) => m.startsWith("status:sourced")), gate.missing.join(","));
      assert.match(gate.refusal, new RegExp(status));
    }
  });

  it("tierForSource: tier-A list and registered sources only", () => {
    assert.equal(tierForSource("openstax"), "A");
    assert.equal(tierForSource("nist_webbook"), "A");
    assert.equal(tierForSource("web"), "B");
    assert.equal(tierForSource("some_blog_i_made_up"), null);
    assert.equal(tierForSource(null), null);
  });
});

describe("researchSourcedValue production caller (mock seams, no network)", () => {
  it("end to end: hallucinated proposal dies at literal refind, printed value is sourced, gated, persisted", async () => {
    const db = freshDb();
    const { claim, gate, persistedId, stepsRun } = await researchSourcedValue({
      db, userId: "u1", subject: "aluminum", property: "youngs_modulus",
      unit: "GPa", materialClass: "metal",
      retrieve: async () => [DOC],
      propose: async () => [
        { value: 71, unit: "GPa", locator: DOC.locator }, // not printed: hallucinated
        { value: 69, unit: "GPa", locator: DOC.locator }, // literally printed
      ],
    });
    assert.equal(claim.status, "sourced");
    assert.equal(claim.value, 69);
    assert.equal(claim.unit, "GPa");
    assert.equal(claim.locator, DOC.locator);
    assert.equal(claim.tier, "A");
    assert.equal(claim.evidence_sha, DOC.sha256);
    assert.equal(gate.ok, true);
    assert.equal(gate.input.value, 69);
    assert.deepEqual(stepsRun.map((s) => s.key), ["retrieve", "extract", "refind", "crosscheck", "sanity"]);
    const row = db.prepare("SELECT * FROM conkay_research_claims WHERE id = ?").get(persistedId);
    assert.equal(row.user_id, "u1");
    assert.equal(row.subject, "aluminum");
    assert.equal(row.value, 69);
    assert.equal(row.tier, "A");
    assert.equal(row.evidence_sha, DOC.sha256);
    assert.equal(row.status, "sourced");
    assert.equal(JSON.parse(row.detail_json).sourceId, "openstax");
    db.close();
  });

  it("a lone web source stays unverified, the gate refuses it, and the claim still persists under its true status", async () => {
    const db = freshDb();
    const webDoc = { ...DOC, sourceId: "web", locator: "Some Blog" };
    const { claim, gate, persistedId } = await researchSourcedValue({
      db, userId: "u1", subject: "aluminum", property: "youngs_modulus",
      unit: "GPa", materialClass: "metal",
      retrieve: async () => [webDoc],
      propose: async () => [{ value: 69, unit: "GPa", locator: "Some Blog" }],
    });
    assert.equal(claim.status, "unverified_single_source");
    assert.equal(claim.tier, "B");
    assert.equal(gate.ok, false);
    assert.match(gate.refusal, /unverified_single_source/);
    const row = db.prepare("SELECT * FROM conkay_research_claims WHERE id = ?").get(persistedId);
    assert.equal(row.status, "unverified_single_source");
    db.close();
  });

  it("disagreeing sources produce a conflict claim with no single value, refused by the gate", async () => {
    const db = freshDb();
    const docB = { ...DOC, sourceId: "pubchem", locator: "PubChem entry", excerpt: "Young's modulus for aluminum is 75 GPa in this table.", sha256: "b".repeat(64) };
    const docA = { ...DOC, sourceId: "web", locator: "Some Blog" };
    const { claim, gate, persistedId } = await researchSourcedValue({
      db, userId: "u1", subject: "aluminum", property: "youngs_modulus",
      unit: "GPa", materialClass: "metal",
      retrieve: async () => [docA, docB],
      propose: async () => [
        { value: 69, unit: "GPa", locator: "Some Blog" },
        { value: 75, unit: "GPa", locator: "PubChem entry" },
      ],
    });
    assert.equal(claim.status, "conflict");
    assert.equal(claim.value, null, "no single number is dressed as the answer");
    assert.equal(gate.ok, false);
    assert.match(gate.refusal, /conflict/);
    const row = db.prepare("SELECT * FROM conkay_research_claims WHERE id = ?").get(persistedId);
    assert.equal(row.status, "conflict");
    assert.equal(row.value, null);
    assert.deepEqual(JSON.parse(row.detail_json).interval, { min: 69, max: 75 });
    db.close();
  });

  it("default seams are offline-safe and honest: no evidence, unverified, gate refuses", async () => {
    const { claim, gate, persistedId } = await researchSourcedValue({
      subject: "aluminum", property: "youngs_modulus", unit: "GPa", materialClass: "metal",
    });
    assert.equal(claim.status, "unverified_single_source");
    assert.equal(claim.value, null);
    assert.equal(gate.ok, false);
    assert.equal(persistedId, null, "no db, no persistence claimed");
  });

  it("db without userId fails loud instead of dropping the record", async () => {
    const db = freshDb();
    await assert.rejects(
      researchSourcedValue({ db, subject: "aluminum", property: "youngs_modulus" }),
      /userId is required/,
    );
    db.close();
  });

  it("makeConnectorRetrieve wires supplied transports and isolates a failing connector", async () => {
    const retrieve = makeConnectorRetrieve({
      query: "aluminum youngs modulus",
      lookup: async () => ({
        ok: true,
        results: [{ book: "University Physics Volume 1", section: "12.3", url: "https://openstax.org/x", passage: DOC.excerpt }],
      }),
      get: async () => { throw new Error("network down"); },
    });
    const docs = await retrieve({ subject: "aluminum", property: "youngs_modulus" });
    assert.equal(docs.length, 1);
    assert.equal(docs[0].sourceId, "openstax");
    assert.deepEqual(retrieve.failures.map((f) => f.connector).sort(), ["crossref", "openalex"]);
    // and with no transports at all it retrieves nothing, offline:
    assert.deepEqual(await makeConnectorRetrieve({})({ subject: "a", property: "b" }), []);
  });
});

describe("turn ledger", () => {
  const savedKey = process.env.CONCORD_RECEIPT_SIGNING_KEY;
  const savedPath = process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
  beforeEach(() => {
    delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    delete process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
    resetSigningKeyCache();
  });
  afterEach(() => {
    if (savedKey === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    else process.env.CONCORD_RECEIPT_SIGNING_KEY = savedKey;
    if (savedPath === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
    else process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH = savedPath;
    resetSigningKeyCache();
  });

  const PROMPT = "build me a bracket, secret prompt text 12345";

  it("records a turn: prompt hashed, never stored (not even inside tool calls), honest unsigned, digest verifies", () => {
    const db = freshDb();
    const turn = recordTurn(db, {
      userId: "u1", designId: "d1", prompt: PROMPT, brain: "conkay", model: "test-model",
      toolCalls: [{ name: "solve", args: { note: `user said: ${PROMPT}` } }],
      plugTrace: [{ from: "a.mass", to: "b.load", value: 1.2 }],
      evidenceSha: SHA, receiptIds: ["r1", "r2"],
    });
    assert.equal(turn.promptHash, promptHashOf(PROMPT));
    assert.equal(turn.signed, false, "no signing key configured");
    assert.equal(turn.signatureReason, "no_signing_key");
    assert.equal(turn.signature.signature, null);
    assert.match(turn.digest, /^[0-9a-f]{64}$/);

    const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(turn.id);
    assert.ok(!JSON.stringify(row).includes(PROMPT), "prompt text appears nowhere in the stored row");
    assert.ok(!JSON.stringify(row).includes("secret prompt text"), "no prompt fragment leaks via tool calls");
    assert.equal(row.prompt_hash, promptHashOf(PROMPT));

    const verdict = verifyTurn(row);
    assert.equal(verdict.digestValid, true, "digest still verifiable unsigned");
    assert.equal(verdict.signed, false);
    assert.equal(verdict.signatureValid, null);
    assert.equal(verdict.signatureReason, "no_signing_key", "reason preserved, not hidden");
    assert.equal(verdict.attestation.valid, false);
    assert.equal(verdict.attestation.reason, "no_signing_key");
    assert.equal(verdict.valid, true, "valid as a digest record; signed must be checked separately");
    db.close();
  });

  it("tampering with a stored column is detected by digest mismatch", () => {
    const db = freshDb();
    const turn = recordTurn(db, {
      userId: "u1", prompt: PROMPT, brain: "conkay", model: "m",
      toolCalls: [{ name: "solve", verdict: "FAIL" }], receiptIds: ["r1"],
    });
    db.prepare("UPDATE conkay_turn_ledger SET tool_calls_json = ? WHERE id = ?")
      .run(JSON.stringify([{ name: "solve", verdict: "PASS" }]), turn.id);
    const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(turn.id);
    const verdict = verifyTurn(row);
    assert.equal(verdict.valid, false);
    assert.equal(verdict.digestValid, false);
    assert.equal(verdict.reason, "digest_mismatch");
    db.close();
  });

  it("with a signing key the turn is Ed25519-signed and verifyAttestation passes; tamper then fails", () => {
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ format: "pem", type: "pkcs8" });
    resetSigningKeyCache();
    const db = freshDb();
    const turn = recordTurn(db, {
      userId: "u1", designId: "d1", prompt: PROMPT, brain: "conkay", model: "m",
      toolCalls: [{ name: "solve" }], plugTrace: [], evidenceSha: SHA, receiptIds: ["r1"],
    });
    assert.equal(turn.signed, true);
    assert.equal(turn.signatureReason, null);
    assert.ok(turn.signature.signature);
    assert.ok(turn.signature.keyId);
    // The same key never signs a sweep or solver summary: no reference was checked.
    const digestOnly = digestOnlyReceipt({ kind: "conkay.optimize.uq", pFail: 0.1 });
    assert.equal(digestOnly.signature.signature, null);
    assert.equal(digestOnly.signature.reason, "missing_declaration");
    assert.match(digestOnly.signature.digest, /^[0-9a-f]{64}$/);

    const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(turn.id);
    const verdict = verifyTurn(row);
    assert.equal(verdict.valid, true);
    assert.equal(verdict.digestValid, true);
    assert.equal(verdict.signed, true);
    assert.equal(verdict.signatureValid, true);
    assert.equal(verdict.attestation.valid, true);

    db.prepare("UPDATE conkay_turn_ledger SET receipt_ids_json = ? WHERE id = ?")
      .run(JSON.stringify(["forged"]), turn.id);
    const forged = verifyTurn(db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(turn.id));
    assert.equal(forged.valid, false);
    assert.equal(forged.reason, "digest_mismatch");
    db.close();
  });

  it("listTurns filters by user/design, newest first; promptHash-only recording works", () => {
    const db = freshDb();
    let tick = 0;
    const now = () => `2026-12-20T00:00:0${tick++}.000Z`;
    recordTurn(db, { userId: "u1", designId: "d1", promptHash: promptHashOf("one"), now });
    recordTurn(db, { userId: "u1", designId: "d2", prompt: "two", now });
    recordTurn(db, { userId: "u2", designId: "d1", prompt: "three", now });
    assert.deepEqual(listTurns(db, { userId: "u1" }).map((t) => t.designId), ["d2", "d1"]);
    assert.equal(listTurns(db, { designId: "d1" }).length, 2);
    assert.equal(listTurns(db, { userId: "u1", designId: "d1" }).length, 1);
    assert.throws(() => listTurns(db, {}), /userId or designId/);
    assert.throws(() => recordTurn(db, { userId: "u1" }), /prompt or promptHash/);
    assert.throws(
      () => recordTurn(db, { userId: "u1", prompt: "x", promptHash: SHA }),
      /does not match/,
    );
    db.close();
  });
});
