// CC-SBX-02 pins: a job token works once, for its owner, before expiry; a blob
// whose bytes changed is refused; no credential can ride in a job payload.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createBlobStore, createDeviceJobStore, findCredential, JOB_PAYLOAD_LIMIT } from "../../lib/concord-code/device-job.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc-blob-"));
const H = (s) => crypto.createHash("sha256").update(s).digest("hex");

describe("blob store", () => {
  test("content-addressed, idempotent, re-hashed on read", async () => {
    const dir = tmp();
    try {
      const s = createBlobStore(dir);
      const a = await s.put("export const x = 1;\n");
      assert.equal(a.hash, H("export const x = 1;\n"));
      assert.deepEqual(await s.put(Buffer.from("export const x = 1;\n")), a);
      assert.equal((await s.get(a.hash)).bytes.toString(), "export const x = 1;\n");
      fs.writeFileSync(path.join(dir, a.hash.slice(0, 2), a.hash), "export const x = 2;\n");
      assert.deepEqual(await s.get(a.hash), { ok: false, reason: "blob_hash_mismatch" });
      assert.deepEqual(await s.get(H("nothing")), { ok: false, reason: "blob_missing" });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  test("addresses are validated: no traversal, no short or upper-case hashes", async () => {
    const dir = tmp();
    try {
      const s = createBlobStore(dir);
      for (const bad of ["../../etc/passwd", "ab", H("x").toUpperCase(), `${H("x")}/..`, ""]) {
        await assert.rejects(() => s.get(bad), (e) => e.code === "bad_hash", bad);
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("credential guard", () => {
  const cases = [
    { payload: { env: { GH: "ghp_" + "a".repeat(36) } } },
    { payload: { note: "use github_pat_" + "b".repeat(40) } },
    { payload: { remote: "https://x-access-token:abc@github.com/o/r.git" } },
    { payload: { headers: { Authorization: "Bearer abcdefghijkl" } } },
    { payload: { token: "anything" } },
    { payload: { githubToken: "x" } },
    { payload: { files: [{ path: "a.js", content: "const k = 'sk-ant-" + "c".repeat(30) + "';" }] } },
    { payload: { key: "-----BEGIN OPENSSH PRIVATE KEY-----" } },
    { payload: { cookie: "concord_auth=..." } },
  ];
  test("every credential shape is refused with the path where it was found", () => {
    const store = createDeviceJobStore();
    for (const c of cases) {
      const r = store.create({ userId: "u1", ticketId: "T", blobHash: H("x"), language: "javascript", ...c });
      assert.equal(r.ok, false, JSON.stringify(c));
      assert.equal(r.reason, "credential_in_payload");
      assert.match(r.at, /^\$\.payload/);
    }
    assert.equal(store.size(), 0, "nothing was created");
  });
  test("ordinary payloads pass, including words like 'tokenizer' and 'keyboard'", () => {
    assert.equal(findCredential({ tokenizer: "bpe", keyboard: "us", files: ["a.js"], tokens: 4 }), null);
  });
});

describe("job tokens", () => {
  let t = 1000;
  const store = createDeviceJobStore({ now: () => t, ttlSec: 60 });
  test("works once, for its owner, before expiry", () => {
    const { ok, job, token } = store.create({ userId: "u1", ticketId: "FIX-1", blobHash: H("x"), pinPath: "a.pin.test.js", language: "javascript" });
    assert.equal(ok, true);
    assert.match(job.id, /^ccjob_/);
    assert.equal(job.expiresAt, 1060);
    assert.equal(JSON.stringify(job).includes(token), false, "the job record does not carry the token");
    assert.equal(store.redeem(job.id, token, "u2").reason, "not_owner");
    assert.equal(store.redeem(job.id, token + "x", "u1").reason, "bad_token");
    assert.equal(store.redeem(job.id, "", "u1").reason, "bad_token");
    const r = store.redeem(job.id, token, "u1");
    assert.equal(r.ok, true);
    assert.equal(r.job.blobHash, H("x"));
    assert.equal("tokenHash" in r.job, false);
    assert.equal(store.redeem(job.id, token, "u1").reason, "token_used");
  });
  test("expires", () => {
    const { job, token } = store.create({ userId: "u1", blobHash: H("y"), language: "python" });
    t += 60;
    assert.equal(store.redeem(job.id, token, "u1").reason, "expired");
    assert.ok(store.sweep() >= 1);
    assert.equal(store.redeem(job.id, token, "u1").reason, "no_job");
  });
  test("bad blob hash, missing user and oversize payloads are refused", () => {
    assert.equal(store.create({ userId: "u1", blobHash: "nope" }).reason, "bad_hash");
    assert.equal(store.create({ blobHash: H("x") }).reason, "no_user");
    const big = store.create({ userId: "u1", blobHash: H("x"), payload: { files: ["x".repeat(JOB_PAYLOAD_LIMIT)] } });
    assert.equal(big.reason, "payload_too_large");
  });
});

test("nothing in this module executes code or shells out", () => {
  const src = fs.readFileSync(new URL("../../lib/concord-code/device-job.js", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /child_process|node:vm|worker_threads|\beval\(|new Function|import\(/);
});
