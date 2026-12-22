// Legal dossier step 10 — contract export: PDF and Word, clean and with tracked changes.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import AdmZip from "adm-zip";
import registerLawActions from "../domains/law.js";

const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
const call = (name, ctx, params = {}) => ACTIONS.get(`law.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
const ctx = { actor: { userId: "u_export" }, userId: "u_export" };

before(() => registerLawActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

function makeContract() {
  const c = call("contract-create", ctx, { title: "POS services", type: "services", counterparty: "Tillwise", value: 12000 }).result.contract;
  call("clause-add", ctx, { contractId: c.id, title: "Alpha", text: "First clause text", category: "general" });
  call("clause-add", ctx, { contractId: c.id, title: "Bravo", text: "Second clause text", category: "general" });
  call("clause-add", ctx, { contractId: c.id, title: "Charlie", text: "Third clause text", category: "general" });
  return c.id;
}
const docText = (b64) => {
  const xml = new AdmZip(Buffer.from(b64, "base64")).readAsText("word/document.xml");
  return { xml, texts: [...xml.matchAll(/<w:(?:t|delText)[^>]*>([^<]*)<\/w:(?:t|delText)>/g)].map((m) => m[1]) };
};

describe("law.contract-export", () => {
  it("DOCX keeps clause order", async () => {
    const id = makeContract();
    const r = await call("contract-export", ctx, { id, format: "docx" });
    assert.ok(r.ok, JSON.stringify(r));
    const { texts } = docText(r.result.body);
    const order = ["Alpha", "Bravo", "Charlie"].map((t) => texts.indexOf(t));
    assert.ok(order.every((i) => i >= 0));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.match(r.result.fileName, /\.docx$/);
  });

  it("PDF starts with the PDF signature", async () => {
    const id = makeContract();
    const r = await call("contract-export", ctx, { id, format: "pdf" });
    assert.ok(r.ok);
    assert.equal(Buffer.from(r.result.body, "base64").subarray(0, 5).toString(), "%PDF-");
  });

  it("with fromVersion the DOCX carries real insert and delete marks", async () => {
    const id = makeContract();
    call("contract-version-save", ctx, { id, label: "before" });
    const detail = call("contract-detail", ctx, { id }).result.contract;
    call("clause-remove", ctx, { contractId: id, clauseId: detail.clauses[0].id });
    call("clause-add", ctx, { contractId: id, title: "Delta", text: "Added later", category: "general" });
    const r = await call("contract-export", ctx, { id, format: "docx", fromVersion: 1 });
    assert.ok(r.ok && r.result.trackedChanges);
    const { xml } = docText(r.result.body);
    assert.match(xml, /<w:ins /);
    assert.match(xml, /<w:del /);
    assert.match(xml, /<w:delText[^>]*>\[Alpha\]/);
  });

  it("refuses an unknown format and an unknown version", async () => {
    const id = makeContract();
    assert.equal((await call("contract-export", ctx, { id, format: "rtf" })).ok, false);
    assert.equal((await call("contract-export", ctx, { id, format: "pdf", fromVersion: 9 })).ok, false);
  });
});
