// GET /api/conkay/demo/vessel: textbook wall stresses + a signed calc receipt.
//
// The route keeps its UN R134 burst screen unchanged and adds the closed
// cylinder's hoop and axial stress at p = NWP from the registered solver
// (vessel.hoop-stress: thin wall p·r_m/t for t/r ≤ 0.1, Lamé otherwise; axial
// from the end-cap force balance), compared with Lamé's exact bore hoop stress
// (Shigley 10th ed. §3-13) within Hibbeler §8.1's 4 % thin-wall band. The
// receipt is signed through the declaration gate with the same key as the
// beam/chem receipts and must pass POST /api/receipts/verify.
//
// Expected numbers, by hand, a = 100 mm, t = 5 mm, p = 10 MPa, S = 250 MPa:
//   hoop  = 10·102.5/5                         = 205.000 MPa
//   Lamé  = 10·100²/(105² − 100²)·(1 + 105²/100²) = 97.5610·2.1025 = 205.122 MPa
//   axial = 10·100²/(105² − 100²)              = 97.561 MPa
//   burst = 250·(105² − 100²)/(105² + 100²)    = 12.188 MPa, ratio 1.219
//   wall for 2×NWP: q = 0.08, 100·(√(1.08/0.92) − 1) = 8.347 mm
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";
import { up as up514 } from "../migrations/514_receipt_store.js";
import { resetSigningKeyCache } from "../lib/receipts/attest.js";
import createConkayDemoRouter from "../routes/conkay-demo.js";
import createReceiptRouter from "../routes/receipts.js";

const ENV_KEYS = ["CONCORD_RECEIPT_SIGNING_KEY", "CONCORD_RECEIPT_SIGNING_KEY_PATH", "CONCORD_RECEIPT_EXTRA_PUBLIC_KEYS"];
let db;
beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.CONCORD_RECEIPT_SIGNING_KEY = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
  db = new Database(":memory:"); up514(db);
});
afterEach(() => { for (const k of ENV_KEYS) delete process.env[k]; resetSigningKeyCache(); db.close(); });

const pass = (_req, _res, next) => next();
async function withApp(fn) {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/conkay/demo", createConkayDemoRouter({ rateLimit: pass, db }));
  app.use(createReceiptRouter({ readLimit: pass, verifyLimit: pass, db }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { return await fn(base); } finally { await new Promise((r) => server.close(r)); }
}
const getVessel = (base, q) => fetch(`${base}/api/conkay/demo/vessel?${new URLSearchParams(q)}`).then((r) => r.json());
const ACCEPT = { strengthMPa: "250", innerRadiusMm: "100", thicknessMm: "5", nwpMPa: "10" };

describe("conkay demo vessel: stresses + signed receipt", () => {
  it("returns the textbook thin-wall stresses, axial from the end caps, and Lamé at the bore", async () => {
    await withApp(async (base) => {
      const { ok, result } = await getVessel(base, ACCEPT);
      assert.equal(ok, true);
      const s = result.stresses;
      assert.equal(s.hoopMPa, 205);
      assert.equal(s.lameHoopMPa, 205.122);
      assert.equal(s.axialMPa, 97.561);
      assert.equal(s.percentDiff, 0.059);
      assert.match(s.method, /^thin wall \(t\/r ≤ 0\.1\)/);
      assert.match(s.citation, /Shigley's Mechanical Engineering Design, 10th ed\..*§3-13/);
      assert.deepEqual(s.tolerance, { percent: 4, source: "Hibbeler, Mechanics of Materials, §8.1 (thin-wall band)" });
      assert.deepEqual(s.provenance, { hoopMPa: "computed", axialMPa: "computed", lameHoopMPa: "computed", percentDiff: "computed" });
    });
  });

  it("t/r > 0.1 uses Lamé: hoop equals the exact bore value", async () => {
    await withApp(async (base) => {
      const { result } = await getVessel(base, { ...ACCEPT, thicknessMm: "25" });
      const b = 125, a = 100, k = (10 * a * a) / (b * b - a * a);
      assert.equal(result.stresses.hoopMPa, Math.round(k * (1 + (b * b) / (a * a)) * 1000) / 1000);
      assert.equal(result.stresses.hoopMPa, result.stresses.lameHoopMPa);
      assert.equal(result.stresses.axialMPa, Math.round(k * 1000) / 1000);
      assert.equal(result.stresses.percentDiff, 0);
      assert.match(result.stresses.method, /^Lamé thick wall \(t\/r > 0\.1\)/);
      assert.equal(result.signed, true, result.signingReason);
    });
  });

  it("carries a signed calc receipt that passes POST /api/receipts/verify, and an edit fails it", async () => {
    await withApp(async (base) => {
      const body = await getVessel(base, ACCEPT);
      const r = body.result.calcReceipt;
      assert.equal(body.result.signed, true, body.result.signingReason);
      assert.equal(body.saved, true);
      assert.equal(r.receiptId, body.receiptId);
      assert.equal(body.result.receiptDigest, r.signature.digest);
      assert.deepEqual(r.solver, { id: "vessel.hoop-stress", version: "1.0.0" });
      assert.deepEqual(r.inputs, { strength: { value: 250, unit: "MPa" }, innerRadius: { value: 100, unit: "mm" }, thickness: { value: 5, unit: "mm" }, nwp: { value: 10, unit: "MPa" } });
      assert.deepEqual([r.results.hoopStress.value, r.results.axialStress.value, r.results.lameHoopStressAtBore.value], [205, 97.561, 205.122]);
      assert.equal(r.results.tolerance.value, 4);
      assert.match(r.results.citation, /Shigley/);
      assert.equal(r.reference.source.isbn, "9780073398204");
      assert.equal(r.verdict.status, "PASS");
      assert.match(r.verdict.text, /no safety or code claim/);
      assert.ok(Date.parse(r.issuedAt), "timestamped");
      assert.match(r.verification.verifyUrl, /\/api\/receipts\/verify$/);
      const verify = (receipt) => fetch(`${base}/api/receipts/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(receipt) }).then((x) => x.json());
      assert.equal((await verify(r)).valid, true);
      const edited = structuredClone(r);
      edited.results.hoopStress.value = 150;
      assert.equal((await verify(edited)).valid, false);
    });
  });

  it("leaves the burst screen exactly as it was", async () => {
    await withApp(async (base) => {
      const { result } = await getVessel(base, ACCEPT);
      assert.equal(result.burstPressureMPa, 12.188);
      assert.equal(result.burstRatio, 1.219);
      assert.equal(result.requiredRatio, 2);
      assert.equal(result.meetsRequirement, false);
      assert.deepEqual(result.wallForRequirement, { reachable: true, thicknessMm: 8.347 });
      assert.match(result.requirement.source, /^UN Regulation No\. 134/);
      assert.deepEqual(result.provenance, { burstPressure: "computed", burstRatio: "computed", requirement: "sourced" });
      assert.equal(result.note, "screening only — burst is qualified by test, not by this check");
    });
  });
});
