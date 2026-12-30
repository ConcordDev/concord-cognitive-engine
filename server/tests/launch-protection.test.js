import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import express from "express";
import createMediaRouter from "../routes/media.js";
import { createMediaDTU, updateMediaDTU } from "../lib/media-dtu.js";
import {
  PUBLIC_AUDIO_CACHE_CONTROL,
  capacityGateEnabled,
  founderStats,
  joinWaitlist,
  purgePreviewCache,
} from "../lib/launch-protection.js";
import createLaunchProtectionRouter from "../routes/launch-protection.js";
import { up as waitlistUp } from "../migrations/563_launch_waitlist.js";
import { submitReport, resolveReport } from "../lib/content-moderation.js";
import { checkAutoHide } from "../lib/content-guard.js";

// Live purge sink: a real local HTTP server named by the env var the
// production call sites read, so a pin proves the void call fired.
async function withPurgeSink(fn) {
  const bodies = [];
  const sink = express();
  sink.use(express.json());
  sink.post("/purge", (req, res) => { bodies.push(req.body); res.json({ ok: true }); });
  const previous = process.env.CONCORD_PREVIEW_CACHE_PURGE_URL;
  try {
    return await withServer(sink, async (base) => {
      process.env.CONCORD_PREVIEW_CACHE_PURGE_URL = `${base}/purge`;
      const waitForPurges = async (count) => {
        const deadline = Date.now() + 3000;
        while (bodies.length < count && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.equal(bodies.length, count, `expected ${count} purge call(s), got ${bodies.length}`);
      };
      return await fn(bodies, waitForPurges);
    });
  } finally {
    if (previous === undefined) delete process.env.CONCORD_PREVIEW_CACHE_PURGE_URL;
    else process.env.CONCORD_PREVIEW_CACHE_PURGE_URL = previous;
  }
}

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
      const url = `${base}/api/media/${mediaDTU.id}/preview`;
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
      assert.equal((await signedIn.arrayBuffer()).byteLength, bytes.length, "signed-in main route serves the full file, never the preview cut");
      // Anonymous main route: preview bytes, but private — only /preview is shared-cacheable.
      const anonMain = await fetch(`${base}/api/media/${pub.mediaDTU.id}/stream`);
      assert.equal(anonMain.headers.get("cache-control"), "private, no-store");
      assert.ok((await anonMain.arrayBuffer()).byteLength < bytes.length);
      // Preview route never serves more than the cut, even signed in.
      const signedPreview = await fetch(`${base}/api/media/${pub.mediaDTU.id}/preview`, {
        headers: { "x-test-user": "owner-1" },
      });
      assert.ok((await signedPreview.arrayBuffer()).byteLength < bytes.length);
      assert.equal(signedPreview.headers.get("cache-control"), "private, no-store");
      // Privatizing after the fact closes the preview route.
      pub.mediaDTU.privacy = "private";
      const afterPrivate = await fetch(`${base}/api/media/${pub.mediaDTU.id}/preview`);
      assert.equal(afterPrivate.status, 404);
      assert.equal(afterPrivate.headers.get("cache-control"), "private, no-store");
      await afterPrivate.arrayBuffer();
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
      const pricedPreview = await fetch(`${base}/api/media/${priced.mediaDTU.id}/preview`);
      assert.equal(pricedPreview.headers.get("cache-control"), "private, no-store");
      assert.ok((await pricedPreview.arrayBuffer()).byteLength < bytes.length);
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
        const anon = await fetch(`${base}/api/media/${c.mediaDTU.id}/preview`);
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
  it("public preview cache lifetime is short and exact", () => {
    assert.equal(
      PUBLIC_AUDIO_CACHE_CONTROL,
      "public, max-age=300, s-maxage=3600, stale-while-revalidate=300",
    );
  });

  it("privatizing through the update path closes the preview at once", async () => {
    const { app, mediaDTU, STATE } = appFor();
    await withServer(app, async (base) => {
      const url = `${base}/api/media/${mediaDTU.id}/preview`;
      const before = await fetch(url);
      assert.equal(before.status, 200);
      assert.equal(before.headers.get("cache-control"), PUBLIC_AUDIO_CACHE_CONTROL);
      await before.arrayBuffer();
      const updated = updateMediaDTU(STATE, mediaDTU.id, "owner-1", { privacy: "private" });
      assert.equal(updated.ok, true);
      const after = await fetch(url);
      assert.equal(after.status, 404);
      assert.equal(after.headers.get("cache-control"), "private, no-store");
      await after.arrayBuffer();
    });
  });

  it("preview purge is a no-op unless configured, and never throws", async () => {
    assert.deepEqual(await purgePreviewCache("media-1", { env: {} }), { ok: true, skipped: true });
    const calls = [];
    const result = await purgePreviewCache("media 1", {
      env: { CONCORD_PREVIEW_CACHE_PURGE_URL: "https://cache.example.test/purge" },
      fetchImpl: async (url, init) => { calls.push([url, init]); return { ok: true, status: 200 }; },
    });
    assert.deepEqual(result, { ok: true, skipped: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "https://cache.example.test/purge");
    assert.deepEqual(JSON.parse(calls[0][1].body), { paths: ["/api/media/media%201/preview"] });
    const failed = await purgePreviewCache("media-1", {
      env: { CONCORD_PREVIEW_CACHE_PURGE_URL: "https://cache.example.test/purge" },
      fetchImpl: async () => { throw new Error("down"); },
      logger: { warn() {} },
    });
    assert.equal(failed.ok, false);
    // A throwing logger must not turn the best-effort purge into a rejection.
    const throwingLogger = { warn() { throw new Error("logger down"); } };
    const loggerFailed = await purgePreviewCache("media-1", {
      env: { CONCORD_PREVIEW_CACHE_PURGE_URL: "https://cache.example.test/purge" },
      fetchImpl: async () => { throw new Error("down"); },
      logger: throwingLogger,
    });
    assert.equal(loggerFailed.ok, false);
    const invalidEndpoint = await purgePreviewCache("media-1", {
      env: { CONCORD_PREVIEW_CACHE_PURGE_URL: "not a url" },
      logger: throwingLogger,
    });
    assert.deepEqual(invalidEndpoint, { ok: false, skipped: false, error: "invalid purge endpoint" });
  });

  it("moderator removal purges the preview cache", async () => {
    const { mediaDTU, STATE } = appFor();
    await withPurgeSink(async (bodies, waitForPurges) => {
      const { report } = submitReport(STATE, {
        reporterId: "reporter-1", contentId: mediaDTU.id, contentType: "media",
        category: "copyright", reason: "takedown",
      });
      assert.equal(resolveReport(STATE, report.id, "moderator-1", { action: "remove" }).ok, true);
      await waitForPurges(1);
      assert.deepEqual(bodies, [{ paths: [`/api/media/${mediaDTU.id}/preview`] }]);
      assert.equal(mediaDTU.privacy, "removed");
    });
  });

  it("moderator restriction purges the preview cache", async () => {
    const { mediaDTU, STATE } = appFor();
    await withPurgeSink(async (bodies, waitForPurges) => {
      const { report } = submitReport(STATE, {
        reporterId: "reporter-1", contentId: mediaDTU.id, contentType: "media",
        category: "copyright", reason: "takedown",
      });
      assert.equal(resolveReport(STATE, report.id, "moderator-1", { action: "restrict" }).ok, true);
      await waitForPurges(1);
      assert.deepEqual(bodies, [{ paths: [`/api/media/${mediaDTU.id}/preview`] }]);
      assert.equal(mediaDTU.privacy, "private");
    });
  });

  it("auto-hide purges the preview cache", async () => {
    const { mediaDTU, STATE } = appFor();
    await withPurgeSink(async (bodies, waitForPurges) => {
      for (const reporterId of ["reporter-1", "reporter-2", "reporter-3"]) {
        submitReport(STATE, {
          reporterId, contentId: mediaDTU.id, contentType: "media",
          category: "spam", reason: "reports",
        });
      }
      assert.deepEqual(checkAutoHide(STATE, mediaDTU.id), { hidden: true, reportCount: 3 });
      await waitForPurges(1);
      assert.deepEqual(bodies, [{ paths: [`/api/media/${mediaDTU.id}/preview`] }]);
      assert.equal(mediaDTU.privacy, "private");
    });
  });

  it("preview window changes purge the preview cache", async () => {
    const { mediaDTU, STATE } = appFor();
    await withPurgeSink(async (bodies, waitForPurges) => {
      assert.equal(updateMediaDTU(STATE, mediaDTU.id, "owner-1", { previewSeconds: 12 }).ok, true);
      await waitForPurges(1);
      assert.equal(updateMediaDTU(STATE, mediaDTU.id, "owner-1", { previewStartMs: 4000 }).ok, true);
      await waitForPurges(2);
      assert.deepEqual(bodies, [
        { paths: [`/api/media/${mediaDTU.id}/preview`] },
        { paths: [`/api/media/${mediaDTU.id}/preview`] },
      ]);
    });
  });

  it("short WAV with extra chunks is never public-cacheable", async () => {
    // 2 s of PCM (16 kB/s) plus an 8 kB JUNK chunk: the rebuilt preview
    // header makes it byte-shorter while keeping every sample.
    const data = Buffer.alloc(32000, 3);
    const junk = Buffer.alloc(8000, 0);
    const fmt = Buffer.alloc(24);
    fmt.write("fmt ", 0); fmt.writeUInt32LE(16, 4); fmt.writeUInt16LE(1, 8);
    fmt.writeUInt16LE(1, 10); fmt.writeUInt32LE(8000, 12); fmt.writeUInt32LE(16000, 16);
    fmt.writeUInt16LE(2, 20); fmt.writeUInt16LE(16, 22);
    const junkHead = Buffer.alloc(8); junkHead.write("JUNK", 0); junkHead.writeUInt32LE(junk.length, 4);
    const dataHead = Buffer.alloc(8); dataHead.write("data", 0); dataHead.writeUInt32LE(data.length, 4);
    const body = Buffer.concat([Buffer.from("WAVE"), fmt, junkHead, junk, dataHead, data]);
    const riff = Buffer.alloc(8); riff.write("RIFF", 0); riff.writeUInt32LE(body.length, 4);
    fs.writeFileSync(audioPath, Buffer.concat([riff, body]));
    const { app, mediaDTU } = appFor({ mimeType: "audio/wav", duration: 2 });
    await withServer(app, async (base) => {
      const r = await fetch(`${base}/api/media/${mediaDTU.id}/preview`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("cache-control"), "private, no-store");
      await r.arrayBuffer();
      const bad = await fetch(`${base}/api/media/${mediaDTU.id}/preview`, { headers: { Range: "bytes=999999-" } });
      assert.equal(bad.status, 416);
      assert.equal(bad.headers.get("cache-control"), "private, no-store");
      await bad.arrayBuffer();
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
