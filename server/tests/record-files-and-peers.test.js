// A record's files stay in the record's own folder, and a purchase only ever
// contacts a peer this server has registered.
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "record-files-"));
process.env.ARTIFACT_DIR = path.join(TMP, "artifacts");
fs.mkdirSync(process.env.ARTIFACT_DIR);
const { storeArtifact, storeMultipartArtifact, deleteArtifact } = await import("../lib/artifact-store.js");
const { remotePurchase } = await import("../lib/federation.js");
const { __setPublicFetchTestTransport } = await import("../lib/public-fetch.js");

describe("record files", () => {
  it("an id that points elsewhere is refused and nothing is written or removed", async () => {
    fs.writeFileSync(path.join(TMP, "keep.txt"), "keep");
    for (const id of ["../out", "..", ".", "", "a/../../out", path.join(TMP, "out"), "a/b"]) {
      await assert.rejects(storeArtifact(id, Buffer.from("x"), "text/plain", "x.txt"), /Invalid record id/, id);
      await assert.rejects(storeMultipartArtifact(id, []), /Invalid record id/, id);
      assert.throws(() => deleteArtifact(id), /Invalid record id/, id);
    }
    assert.deepEqual(fs.readdirSync(TMP).sort(), ["artifacts", "keep.txt"]);
    assert.deepEqual(fs.readdirSync(process.env.ARTIFACT_DIR), []);
  });
  it("ordinary ids work, colons included", async () => {
    for (const id of ["dtu_1", "music:track:9"]) {
      await storeArtifact(id, Buffer.from("hello"), "text/plain", "x.txt");
      assert.ok(fs.existsSync(path.join(process.env.ARTIFACT_DIR, id, "x.txt")));
      deleteArtifact(id);
      assert.ok(!fs.existsSync(path.join(process.env.ARTIFACT_DIR, id)));
    }
  });
});

describe("buying from a peer", () => {
  const sent = [];
  const dbWith = (baseUrl) => ({ prepare: () => ({ get: (id) => (id === "peer-1" && baseUrl ? { capabilities: JSON.stringify({ baseUrl }) } : undefined) }) });
  const buy = (db, peerId) => remotePurchase(db, { peerId, dtuId: "d", buyerId: "u", priceCents: 100 });
  afterEach(() => { __setPublicFetchTestTransport(null); sent.length = 0; });

  it("an address in place of a registered peer is never contacted", async () => {
    __setPublicFetchTestTransport(async (url) => { sent.push(url); return { ok: false, status: 404 }; });
    assert.equal((await buy(dbWith(null), "https://example.org")).reason, "peer_unreachable");
    assert.deepEqual(sent, []);
  });
  it("a registered peer is asked, at its own address", async () => {
    __setPublicFetchTestTransport(async (url) => { sent.push(url); return { ok: false, status: 404 }; });
    assert.equal((await buy(dbWith("https://peer.example.org/x"), "peer-1")).reason, "peer_rejected");
    assert.deepEqual(sent, ["https://peer.example.org/api/marketplace/purchaseWithRoyalties"]);
  });
  it("a registered peer on a private address is refused", async () => {
    for (const u of ["http://127.0.0.1:5050", "http://10.0.0.4", "http://[::1]/"]) {
      assert.equal((await buy(dbWith(u), "peer-1")).reason, "peer_url_private_host_disallowed", u);
    }
  });
});
