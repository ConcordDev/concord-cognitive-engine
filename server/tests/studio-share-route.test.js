// HTTP surface of Studio share links (routes/studio-share.js) on a real
// express app and an in-memory SQLite table: the owner makes and stops a
// link, an anonymous visitor reads the page data and streams or downloads the
// file with byte ranges, and a stopped link answers 410.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import express from "express";
import Database from "better-sqlite3";
import createStudioShareRouter from "../routes/studio-share.js";

const BYTES = Buffer.from("ID3" + "x".repeat(997));
let dir;
let server;
let base;
const dtus = new Map();

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-share-"));
  const disk = path.join(dir, "beat.mp3");
  fs.writeFileSync(disk, BYTES);
  dtus.set("dtu_disk", { id: "dtu_disk", title: "Disk Beat", ownerId: "user_a", data: { bpm: 90 }, artifact: { type: "audio/mpeg", filename: "beat.mp3", sizeBytes: BYTES.length, diskPath: disk } });
  dtus.set("dtu_packed", { id: "dtu_packed", title: "Packed Beat", ownerId: "user_a", artifact: { type: "audio/wav", filename: "packed.wav", diskPath: "/nowhere/packed.wav", compressedPath: "/nowhere/packed.wav.gz" } });
  dtus.set("dtu_other", { id: "dtu_other", title: "Not Yours", ownerId: "user_b", artifact: { type: "audio/wav", filename: "o.wav", diskPath: disk } });

  const app = express();
  app.use("/api/studio", createStudioShareRouter({
    db: new Database(":memory:"),
    requireAuth: () => (req, res, next) => {
      const id = req.headers["x-user-id"];
      if (!id) return res.status(401).json({ ok: false, error: "unauthorized" });
      req.user = { id: String(id) };
      next();
    },
    getDtu: (id) => dtus.get(id) || null,
    readArtifact: (id) => (id === "dtu_packed" ? Buffer.from("RIFFpackedWAVE") : null),
    rateLimit: false,
  }));
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/studio`;
});

after(() => {
  server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const post = (body, user = "user_a") => fetch(`${base}/shares`, { method: "POST", headers: { "content-type": "application/json", ...(user ? { "x-user-id": user } : {}) }, body: JSON.stringify(body) });

describe("studio share routes", () => {
  let token;

  it("the owner makes a link; asking again returns the same one", async () => {
    const r = await post({ dtuId: "dtu_disk" });
    assert.equal(r.status, 201);
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.match(j.token, /^[A-Za-z0-9_-]{24}$/);
    assert.equal(j.path, `/share/sound/${j.token}`);
    token = j.token;
    const again = await (await post({ dtuId: "dtu_disk" })).json();
    assert.equal(again.token, token);
  });

  it("refuses someone else's sound, a missing one and a signed-out caller", async () => {
    assert.equal((await post({ dtuId: "dtu_other" })).status, 404);
    assert.equal((await post({ dtuId: "nope" })).status, 404);
    assert.equal((await post({ dtuId: "dtu_disk" }, null)).status, 401);
  });

  it("lists the caller's links", async () => {
    const j = await (await fetch(`${base}/shares`, { headers: { "x-user-id": "user_a" } })).json();
    assert.deepEqual(j.links.map((l) => l.dtuId), ["dtu_disk"]);
    const other = await (await fetch(`${base}/shares`, { headers: { "x-user-id": "user_b" } })).json();
    assert.deepEqual(other.links, []);
  });

  it("anyone with the link sees the title and bpm, without signing in", async () => {
    const r = await fetch(`${base}/shared/${token}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const j = await r.json();
    assert.equal(j.sound.title, "Disk Beat");
    assert.equal(j.sound.bpm, 90);
    assert.ok(!JSON.stringify(j).includes("user_a"));
  });

  it("streams the whole file, a byte range, and a download", async () => {
    const full = await fetch(`${base}/shared/${token}/audio`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("content-type"), "audio/mpeg");
    assert.equal(full.headers.get("accept-ranges"), "bytes");
    assert.match(full.headers.get("content-disposition"), /^inline;/);
    assert.equal(Buffer.from(await full.arrayBuffer()).length, BYTES.length);

    const part = await fetch(`${base}/shared/${token}/audio`, { headers: { range: "bytes=0-2" } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes 0-2/${BYTES.length}`);
    assert.equal(Buffer.from(await part.arrayBuffer()).toString(), "ID3");

    const bad = await fetch(`${base}/shared/${token}/audio`, { headers: { range: `bytes=${BYTES.length}-` } });
    assert.equal(bad.status, 416);

    const dl = await fetch(`${base}/shared/${token}/audio?download=1`);
    assert.match(dl.headers.get("content-disposition"), /^attachment; filename="beat\.mp3"/);
  });

  it("serves a compressed file through the artifact reader", async () => {
    const { token: t } = await (await post({ dtuId: "dtu_packed" })).json();
    const r = await fetch(`${base}/shared/${t}/audio`, { headers: { range: "bytes=4-9" } });
    assert.equal(r.status, 206);
    assert.equal(Buffer.from(await r.arrayBuffer()).toString(), "packed");
  });

  it("only the owner can stop a link, and a stopped link is gone", async () => {
    const wrong = await fetch(`${base}/shares/${token}`, { method: "DELETE", headers: { "x-user-id": "user_b" } });
    assert.equal(wrong.status, 404);
    const ok = await fetch(`${base}/shares/${token}`, { method: "DELETE", headers: { "x-user-id": "user_a" } });
    assert.equal(ok.status, 200);
    const page = await fetch(`${base}/shared/${token}`);
    assert.equal(page.status, 410);
    assert.equal((await page.json()).error, "link_revoked");
    assert.equal((await fetch(`${base}/shared/${token}/audio`)).status, 410);
    assert.equal((await fetch(`${base}/shared/not-a-real-token-at-all-000`)).status, 404);
  });
});
