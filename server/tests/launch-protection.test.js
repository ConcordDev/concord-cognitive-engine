import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import express from "express";
import createMediaRouter from "../routes/media.js";
import { createMediaDTU } from "../lib/media-dtu.js";
import {
  PUBLIC_AUDIO_CACHE_CONTROL,
  capacityGateEnabled,
  founderStats,
  joinWaitlist,
} from "../lib/launch-protection.js";
import createLaunchProtectionRouter from "../routes/launch-protection.js";
import { up as waitlistUp } from "../migrations/563_launch_waitlist.js";

async function withServer(app, fn) {
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("launch protection: public audio caching", () => {
  let dir;
  let audioPath;
  const bytes = Buffer.alloc(4096, 7);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "launch-audio-"));
    audioPath = path.join(dir, "song.mp3");
    fs.writeFileSync(audioPath, bytes);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  function appFor(overrides = {}) {
    const STATE = {};
    const { mediaDTU } = createMediaDTU(STATE, {
      authorId: "owner-1",
      title: "Public song",
      mediaType: "audio",
      mimeType: "audio/mpeg",
      privacy: "public",
      duration: 600,
      artifactRef: { type: overrides.mimeType || "audio/mpeg", diskPath: audioPath },
      ...overrides,
    });
    Object.assign(mediaDTU, overrides);
    const app = express();
    app.use((req, _res, next) => {
      if (req.headers["x-test-user"]) req.user = { id: req.headers["x-test-user"] };
      next();
    });
    app.use("/api/media", createMediaRouter({ STATE }));
    return { app, mediaDTU, STATE };
  }

  it("serves anonymous public audio cacheable with ETag, range and 304", async () => {
    const { app, mediaDTU } = appFor();
    await withServer(app, async (base) => {
      const url = `${base}/api/media/${mediaDTU.id}/stream`;
      const first = await fetch(url);
      assert.equal(first.status, 200);
      assert.equal(first.headers.get("cache-control"), PUBLIC_AUDIO_CACHE_CONTROL);
      const etag = first.headers.get("etag");
      assert.match(etag, /^"[a-f0-9]{64}"$/);
      const preview = Buffer.from(await first.arrayBuffer());
      assert.ok(preview.length < bytes.length, "anonymous serve is the preview cut, not the whole track");
      assert.deepEqual(preview, bytes.subarray(0, preview.length));

      const ranged = await fetch(url, { headers: { Range: "bytes=10-19", "If-Range": etag } });
      assert.equal(ranged.status, 206);
      assert.equal(ranged.headers.get("cache-control"), PUBLIC_AUDIO_CACHE_CONTROL);
      assert.equal(ranged.headers.get("etag"), etag);
      assert.equal((await ranged.arrayBuffer()).byteLength, 10);

      const staleIfRange = await fetch(url, { headers: { Range: "bytes=10-19", "If-Range": '"old"' } });
      assert.equal(staleIfRange.status, 200);
      assert.equal((await staleIfRange.arrayBuffer()).byteLength, preview.length);

      const conditional = await fetch(url, { headers: { "If-None-Match": etag } });
      assert.equal(conditional.status, 304);
      assert.equal(conditional.headers.get("cache-control"), PUBLIC_AUDIO_CACHE_CONTROL);
      assert.equal(conditional.headers.get("etag"), etag);
    });
  });

  it("keeps authenticated, private, priced and share-token audio private/no-store", async () => {
    const pub = appFor();
    await withServer(pub.app, async (base) => {
      const signedIn = await fetch(`${base}/api/media/${pub.mediaDTU.id}/stream`, {
        headers: { "x-test-user": "viewer-1" },
      });
      assert.equal(signedIn.status, 200);
      assert.equal(signedIn.headers.get("cache-control"), "private, no-store");
      await signedIn.arrayBuffer();
    });

    const priv = appFor({ privacy: "private" });
    await withServer(priv.app, async (base) => {
      const anon = await fetch(`${base}/api/media/${priv.mediaDTU.id}/stream`);
      assert.equal(anon.status, 401);
      const owner = await fetch(`${base}/api/media/${priv.mediaDTU.id}/stream`, {
        headers: { "x-test-user": "owner-1" },
      });
      assert.equal(owner.headers.get("cache-control"), "private, no-store");
      await owner.arrayBuffer();
    });

    const priced = appFor({
      tiers: [{ tier: "create", enabled: true, price: 5, currency: "USD" }],
      previewStart: 0,
      previewDuration: 5,
    });
    await withServer(priced.app, async (base) => {
      const anon = await fetch(`${base}/api/media/${priced.mediaDTU.id}/stream`);
      assert.equal(anon.headers.get("cache-control"), "private, no-store");
      await anon.arrayBuffer();
    });

    // Audit D1/D4: type mismatch, listen-tier/priceCc pricing, reviewed
    // releases and whole-short-track serves never get the public cache.
    for (const overrides of [
      { mediaType: "video", mimeType: "audio/mpeg" },
      { mediaType: "audio", mimeType: "video/mp4" },
      { tiers: [{ tier: "listen", enabled: true, price: 3, currency: "USD" }] },
      { priceCc: 10 },
      { reviewedRelease: true },
      { duration: 10 },
    ]) {
      const c = appFor(overrides);
      await withServer(c.app, async (base) => {
        const anon = await fetch(`${base}/api/media/${c.mediaDTU.id}/stream`);
        assert.notEqual(anon.headers.get("cache-control"), PUBLIC_AUDIO_CACHE_CONTROL, JSON.stringify(overrides));
        await anon.arrayBuffer();
      });
    }

    const shared = appFor({ privacy: "private" });
    shared.mediaDTU.shareTokens = ["share_token_1234567890"];
    await withServer(shared.app, async (base) => {
      const anon = await fetch(`${base}/api/media/${shared.mediaDTU.id}/stream?share=share_token_1234567890`);
      assert.equal(anon.status, 200);
      assert.equal(anon.headers.get("cache-control"), "private, no-store");
      await anon.arrayBuffer();
    });
  });
});

describe("launch protection: waitlist and capacity gate", () => {
  let db;
  beforeEach(() => {
    db = new Database(":memory:");
    waitlistUp(db);
  });
  afterEach(() => db.close());

  it("gate is off unless env is exactly 1", () => {
    assert.equal(capacityGateEnabled({}), false);
    assert.equal(capacityGateEnabled({ CONCORD_CAPACITY_GATE: "true" }), false);
    assert.equal(capacityGateEnabled({ CONCORD_CAPACITY_GATE: "1" }), true);
  });

  it("captures email/handle idempotently, validates and rate-limits by hashed IP", () => {
    const now = new Date("2026-12-26T12:00:00Z");
    assert.deepEqual(
      joinWaitlist(db, { contact: " Person@Example.com ", ip: "203.0.113.9", now }),
      { ok: true, status: 201, already: false },
    );
    assert.deepEqual(
      joinWaitlist(db, { contact: "person@example.com", ip: "203.0.113.9", now }),
      { ok: true, status: 200, already: true },
    );
    assert.equal(joinWaitlist(db, { contact: "@maker_1", ip: "203.0.113.9", now }).ok, true);
    assert.equal(joinWaitlist(db, { contact: "not a contact", ip: "203.0.113.9", now }).status, 400);
    const rows = db.prepare("SELECT contact, contact_kind, ip_hash FROM launch_waitlist ORDER BY id").all();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].contact_kind, "email");
    assert.equal(rows[1].contact_kind, "handle");
    assert.ok(rows.every((r) => r.ip_hash && !r.ip_hash.includes("203.0.113.9")));

    for (let i = 0; i < 8; i++) {
      assert.equal(joinWaitlist(db, { contact: `@maker_${i + 2}`, ip: "203.0.113.9", now }).ok, true);
    }
    assert.equal(joinWaitlist(db, { contact: "@one_too_many", ip: "203.0.113.9", now }).status, 429);
    // Audit D2: at the limit, existing and absent contacts answer alike.
    assert.equal(joinWaitlist(db, { contact: "person@example.com", ip: "203.0.113.9", now }).status, 429);
    // Audit D3: stored IP hash is salted, not bare sha256(ip).
    const bare = createHash("sha256").update("203.0.113.9").digest("hex");
    assert.ok(rows.every((r) => r.ip_hash !== bare));
  });

  it("router exposes packed status and waitlist without exposing entries", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", createLaunchProtectionRouter({
      db,
      requireRole: () => (_req, res) => res.status(403).json({ ok: false }),
      env: { CONCORD_CAPACITY_GATE: "1" },
    }));
    await withServer(app, async (base) => {
      const status = await (await fetch(`${base}/api/capacity-status`)).json();
      assert.deepEqual(status, { ok: true, packed: true, waitlistPath: "/packed" });
      const joined = await fetch(`${base}/api/waitlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact: "a@example.com" }),
      });
      assert.equal(joined.status, 200);
      assert.deepEqual(await joined.json(), { ok: true });
      const repeat = await fetch(`${base}/api/waitlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact: "a@example.com" }),
      });
      assert.equal(repeat.status, 200);
      assert.deepEqual(await repeat.json(), { ok: true });
    });
  });
});

describe("launch protection: founder stats", () => {
  it("counts signups and second-calendar-day returns on a UTC basis", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, created_at TEXT, last_login_at TEXT);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT, created_at TEXT);
    `);
    const user = db.prepare("INSERT INTO users VALUES (?, ?, ?)");
    const session = db.prepare("INSERT INTO sessions VALUES (?, ?, ?)");
    user.run("today-return", "2026-12-25T10:00:00Z", "2026-12-26T09:00:00Z");
    user.run("today-new", "2026-12-26T08:00:00Z", null);
    user.run("week", "2026-12-21T08:00:00Z", null);
    user.run("old-return", "2026-12-01T08:00:00Z", null);
    user.run("same-day-only", "2026-12-20T08:00:00Z", "2026-12-20T20:00:00Z");
    session.run("s1", "old-return", "2026-12-03T08:00:00Z");
    session.run("s2", "same-day-only", "2026-12-20T09:00:00Z");
    user.run("future", "2027-01-01T08:00:00Z", null);
    user.run("null-date", null, null);
    user.run("bad-date", "not-a-date", null);
    const stats = founderStats(db, new Date("2026-12-26T12:00:00Z"));
    assert.equal(stats.basis, "UTC calendar days; activity from sessions.created_at and users.last_login_at");
    assert.deepEqual(stats.signups, { today: 1, last7Days: 4, allTime: 5 });
    assert.equal(stats.returningUsers, 2);
    db.close();
  });

  it("admin endpoint is role-gated by the injected requireRole", async () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id TEXT, created_at TEXT, last_login_at TEXT); CREATE TABLE sessions (id TEXT, user_id TEXT, created_at TEXT);");
    const app = express();
    app.use((req, _res, next) => {
      req.user = req.headers["x-role"] ? { id: "u1", role: req.headers["x-role"] } : null;
      next();
    });
    app.use("/api", createLaunchProtectionRouter({
      db,
      requireRole: (...roles) => (req, res, next) => (
        roles.includes(req.user?.role) ? next() : res.status(403).json({ ok: false, error: "admin only" })
      ),
      env: {},
    }));
    await withServer(app, async (base) => {
      assert.equal((await fetch(`${base}/api/admin/founder-stats`)).status, 403);
      assert.equal((await fetch(`${base}/api/admin/founder-stats`, { headers: { "x-role": "member" } })).status, 403);
      const ok = await fetch(`${base}/api/admin/founder-stats`, { headers: { "x-role": "owner" } });
      assert.equal(ok.status, 200);
      assert.equal((await ok.json()).stats.signups.allTime, 0);
    });
    db.close();
  });
});
