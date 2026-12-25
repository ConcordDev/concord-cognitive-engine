// Pictures without a watermark when the gen server is down, and one picture a
// day of Concord's own (lib/workers-ai-image.js, emergent/art-cycle.js).
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { runMigrations } from "../migrate.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-art-"));
process.env.ARTIFACT_DIR = process.env.DATA_DIR = dir;
process.env.CONCORD_AI_INTENSITY = "low";
process.env.CONCORD_GEN_URL = "http://127.0.0.1:9";
const { generatePollinationsImage } = await import("../lib/pollinations-image.js");
const { __setPublicFetchTestTransport } = await import("../lib/public-fetch.js");
const { runArt } = await import("../emergent/art-cycle.js").catch(() => ({ runArt: async () => assert.fail("no art job") }));

const TOKEN = "cf-test-token-not-real";
const realFetch = globalThis.fetch;
let asked, cloud, db, STATE;
const noise = (seed, size = 1024) => {
  const raw = Buffer.alloc(16 * 16 * 3); let x = seed;
  for (let i = 0; i < raw.length; i++) raw[i] = (x = (x * 48271) % 2147483647) % 256;
  return sharp(raw, { raw: { width: 16, height: 16, channels: 3 } }).resize(size, size).jpeg().toBuffer();
};
const flat = () => sharp({ create: { width: 1024, height: 1024, channels: 3, background: "#888" } }).jpeg().toBuffer();
const answer = (buf) => () => Response.json({ success: true, result: { image: buf.toString("base64") } });

after(() => { __setPublicFetchTestTransport(null); globalThis.fetch = realFetch; fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(async () => {
  process.env.CONCORD_AI_INTENSITY = "low";
  process.env.CLOUDFLARE_ACCOUNT_ID = "acct"; process.env.CLOUDFLARE_API_TOKEN = TOKEN;
  asked = [];
  cloud = answer(await noise(7));
  __setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));
  globalThis.fetch = async (url, init = {}) => {
    const host = new URL(url).hostname;
    asked.push({ host, url: String(url), init });
    if (host === "api.cloudflare.com") return cloud();
    if (host === "image.pollinations.ai") return new Response("");
    throw new TypeError("fetch failed");
  };
  db = new Database(":memory:");
  await runMigrations(db);
  STATE = { db, dtus: new Map() };
  const add = db.prepare("INSERT INTO dtu_store (id, title, tier, scope, visibility, created_at, updated_at, data) VALUES (?, ?, 'regular', ?, ?, 'now', 'now', ?)");
  const body = (s) => JSON.stringify({ human: { summary: s } });
  add.run("d_public", "How tides shape a harbor", "global", "public", body("Twice a day the harbor empties and fills, and the boats rest on the mud between."));
  add.run("d_private", "My secret diary entry", "local", "private", body("Something nobody else should ever read, and it must never leave the server."));
});
const hosts = () => asked.map((a) => a.host);

const IDEA = { subject: 1, title: "Low water", prompt: "Wooden boats leaning on wet mud at dawn, long shadows, a thin bright channel curling between them, seen from the harbor wall, oil on canvas, cold blue and rust." };
const make = (over = {}) => runArt({ db, STATE, think: async (p) => { over.see?.(p); return { finalText: JSON.stringify(over.idea || IDEA), modelUsed: "test-model" }; }, ...over.opts });
const kept = () => ({ media: db.prepare("SELECT * FROM media_index").all(), art: db.prepare("SELECT * FROM creative_artifacts").all() });

test("gen server down, Workers AI set up: it is used and Pollinations is not called", async () => {
  const r = await generatePollinationsImage({ prompt: "a red cube", seed: 42 });
  assert.deepEqual([r.ok, r.provider, r.watermark, r.width, r.mimeType], [true, "workers_ai_flux", false, 1024, "image/jpeg"]);
  assert.match(r.url, /^data:image\/jpeg;base64,/);
  assert.ok(!hosts().includes("image.pollinations.ai"));
  const call = asked.find((a) => a.host === "api.cloudflare.com");
  assert.match(call.url, /\/accounts\/acct\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell$/);
  assert.equal(JSON.parse(call.init.body).seed, 42);
  assert.equal(call.init.timeoutMs, 60_000);
  assert.ok(!JSON.stringify(r).includes(TOKEN));
});

test("without both settings it is skipped, and the old fallback still answers", async () => {
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  assert.equal((await generatePollinationsImage({ prompt: "a red cube" })).provider, "pollinations");
  assert.ok(!hosts().includes("api.cloudflare.com"));
});

test("when it fails, the next one answers and the token appears nowhere", async () => {
  for (const bad of [() => new Response(`bad ${TOKEN}`, { status: 429 }), () => { throw new Error(TOKEN); }, answer(Buffer.from("not an image"))]) {
    cloud = bad;
    const r = await generatePollinationsImage({ prompt: "a red cube" });
    assert.equal(r.provider, "pollinations");
    assert.match(r.cloud_miss_reason, /^workers_ai_/);
    assert.ok(!JSON.stringify(r).includes(TOKEN));
  }
});

test("Concord keeps one picture, public, with where it came from, and not for sale", async () => {
  const r = await make({ see: (p) => assert.ok(!p.includes("secret diary"), "a private note reached the brain") });
  assert.equal(r.status, "done", JSON.stringify(r));
  const { media, art } = kept();
  assert.deepEqual([media.length, art.length], [1, 1]);
  assert.deepEqual([media[0].id, media[0].privacy, media[0].mime_type], [r.mediaId, "public", "image/jpeg"]);
  assert.ok(fs.statSync(media[0].disk_path).size > 1000);
  assert.deepEqual([art[0].type, art[0].dtu_id, art[0].marketplace_status, art[0].price, art[0].width], ["image", r.mediaId, "draft", null, 1024]);
  const p = JSON.parse(media[0].row_json).provenance;
  assert.deepEqual([p.ideaModel, p.imageProvider, p.startedFrom.id, p.prompt], ["test-model", "workers_ai_flux", "d_public", IDEA.prompt]);
  assert.deepEqual(JSON.parse(art[0].license_json).provenance, p);
});

test("nothing is saved when the picture fails the check", async () => {
  const cases = [[await flat(), "blank"], [await noise(3, 200), "too_small"]];
  for (const [buf, reason] of cases) {
    cloud = answer(buf);
    const r = await make({ opts: { triggered: true } });
    assert.deepEqual([r.status, r.reason], ["not_kept", reason]);
  }
  delete process.env.CLOUDFLARE_API_TOKEN;
  assert.equal((await make({ opts: { triggered: true } })).reason, "only_a_watermarked_service_answered");
  assert.deepEqual(kept(), { media: [], art: [] });
});

test("the same idea and the same look are not made twice", async () => {
  await make();
  assert.equal((await make({ opts: { triggered: true } })).reason, "idea_not_new");
  const other = { ...IDEA, title: "Glass", prompt: "A greenhouse full of folded paper planets hanging above seedlings, afternoon sun through dusty panes, gouache, pale green and gold, viewed from below." };
  assert.equal((await make({ idea: other, opts: { triggered: true } })).reason, "looks_like_an_earlier_one");
  cloud = answer(await noise(991));
  assert.equal((await make({ idea: other, opts: { triggered: true } })).status, "done");
  assert.equal(kept().media.length, 2);
});

test("another artist's style is refused", async () => {
  assert.equal((await make({ idea: { ...IDEA, prompt: `${IDEA.prompt} In the style of a famous painter.` } })).reason, "unusable_idea");
});

test("once a day by itself, nothing at idle without a trigger, never at off", async () => {
  await make();
  assert.equal((await make()).skipped, "daily_cap");
  db.exec("DELETE FROM autonomy_runs");
  asked = [];
  process.env.CONCORD_AI_INTENSITY = "idle";
  assert.equal((await make()).skipped, "idle");
  process.env.CONCORD_AI_INTENSITY = "off";
  assert.equal((await make({ opts: { triggered: true } })).skipped, "off");
  assert.equal(asked.length, 0);
});
