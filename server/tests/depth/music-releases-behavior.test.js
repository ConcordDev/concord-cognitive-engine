// tests/depth/music-releases-behavior.test.js — Liner Notes backend: an artist
// uploads tracks, makes a release, prices it in CC and publishes; a fan finds
// the artist page, streams, buys through the real royalty path and then owns
// the full stream. Behavioural (exact values, hand-worked) and adversarial
// (other people's uploads, garbage numbers, double actions, drafts hidden,
// refused calls write nothing).
import { setLedgerBalance } from "../lib/ledger-fund.js";
import { executePurchase } from "../../economy/transfer.js";
import { getBalance } from "../../economy/balances.js";
import { describe, it, before } from "node:test";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { lensRun, depthCtx, load } from "./_harness.js";
import { createMediaDTU, deleteMediaDTU, getMediaDTU, getMediaDTUForViewer, getMediaByAuthor, getMediaFeed, getPublicMediaCatalog } from "../../lib/media-dtu.js";
import { reviewOffer, retentionReport } from "../../lib/dtu-product.js";
import { exportUserCorpus, importEnvelope } from "../../lib/dtu-portability.js";
import { grantLicense, revokeLicense, ensureLicenseTables } from "../../economy/rights-enforcement.js";
const media = (id) => getMediaDTU(STATE, id).mediaDTU;
import { viewerMayStreamFull, pricedCreateOrCommercial } from "../../lib/media-preview-window.js";
import { artistKeyFor } from "../../domains/music-releases.js";
import { POLICY_VERSION } from "../../economy/policy-registry.js";

// Settlement subject: paid purchases must settle here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";


let STATE;
function upload(authorId, title, { mediaType = "audio", duration = 180 } = {}) {
  const r = createMediaDTU(STATE, { authorId, title, mediaType, mimeType: mediaType === "audio" ? "audio/wav" : "video/mp4", duration, privacy: "private" });
  assert.equal(r.ok, true, r.error);
  return r.mediaDTU.id;
}
const wallet = (id) => getBalance(STATE.db, id).balance;
// Money arrives on the ledger, the balance the purchase path checks (tests/lib/ledger-fund.js).
const fund = (id, balance) => setLedgerBalance(STATE.db, id, balance);

it("reviewed Music: immutable terms, atomic access, withdrawal and restart", async t => {
  ({ STATE } = await load());
  const old = process.env.CONCORD_DTU_MUSIC_PILOT;
  t.after(() => {
    if (old === undefined) delete process.env.CONCORD_DTU_MUSIC_PILOT;
    else process.env.CONCORD_DTU_MUSIC_PILOT = old;
  });
  process.env.CONCORD_DTU_MUSIC_PILOT = "1";
  STATE.db.prepare(`INSERT INTO users (id, username, email, password_hash, created_at)
    VALUES (?, ?, ?, 'x', datetime('now'))`).run("review-artist", "June", "june@example.test");
  const artist = await depthCtx("review-artist");
  const fan = await depthCtx("review-fan");
  const run = async (name, params, ctx = artist) => (await lensRun("music", name, { params }, ctx)).result;
  const { id } = (await run("release-create", { title: "Reviewed EP", priceCC: 10, streaming: "preview",
    credits: [{ role: "Artist", name: "June" }] })).release;
  const mediaId = upload("review-artist", "One");
  const folder = mkdtempSync(join(tmpdir(), "music-pilot-"));
  const diskPath = join(folder, "track.wav");
  const bytes = Buffer.alloc(16044);
  bytes.write("RIFF"); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34); bytes.write("data", 36); bytes.writeUInt32LE(16000, 40);
  writeFileSync(diskPath, bytes);
  t.after(() => { unlinkSync(diskPath); rmdirSync(folder); });
  media(mediaId).storageRef.artifactRef = { type: "audio/wav", hash: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    diskPath, sizeBytes: bytes.length };
  const { review } = (await run("release-add-track", { id, mediaId })).release;
  assert.equal(review.status, "unsigned");
  assert.match((await run("release-publish", { id })).error, /sign/);
  const submission = { id, version: review.version, policy: review.policy, evidence: "case-1", attest: true };
  assert.equal((await run("release-submit", submission, fan)).ok, false);
  assert.equal((await run("release-submit", submission)).release.review.status, "review");
  assert.match((await run("release-publish", { id })).error, /review/);
  const row = STATE.db.prepare("SELECT id FROM dtu_product_reviews WHERE work_id=?").get(id);
  const approval = { id: row.id, decision: "allow", reviewer: "independent", reason: "Permission checked",
    identityChecked: true, rightsChecked: true, expiresAt: Date.now() + 60000 };
  assert.throws(() => reviewOffer(STATE.db, { ...approval, rightsChecked: false }));
  assert.throws(() => reviewOffer(STATE.db, { ...approval, reviewer: "review-artist" }));
  reviewOffer(STATE.db, approval);
  await run("release-update", { id, priceCC: 12 });
  assert.match((await run("release-publish", { id })).error, /sign/);
  await run("release-update", { id, priceCC: 10 });
  const published = await run("release-publish", { id });
  assert.ok(published.release, JSON.stringify(published));
  const { offerVersion: version } = published.release;
  assert.equal(version, review.version);
  assert.doesNotMatch(JSON.stringify(await run("release-get", { id }, fan)), /case-1|independent/);
  fund("review-fan", 40);
  writeFileSync(diskPath, bytes.subarray(0, 100));
  assert.match((await run("release-buy", { id, version }, fan)).error, /files_unavailable/);
  writeFileSync(diskPath, Buffer.alloc(bytes.length));
  assert.match((await run("release-buy", { id, version }, fan)).error, /files_unavailable/);
  assert.equal(wallet("review-fan"), 40);
  writeFileSync(diskPath, bytes);
  assert.match((await run("release-buy", { id, version: "stale" }, fan)).error, /changed/);
  STATE.db.exec("CREATE TEMP TRIGGER fail_payment BEFORE INSERT ON economy_ledger WHEN NEW.type='FEE' BEGIN SELECT RAISE(ABORT,'fee unavailable'); END");
  try {
    assert.equal((await run("release-buy", { id, version }, fan)).ok, false);
    assert.equal(wallet("review-fan"), 40);
    assert.equal(viewerMayStreamFull(STATE, media(mediaId), "review-fan"), false);
  } finally { STATE.db.exec("DROP TRIGGER fail_payment"); }
  const paid = await run("release-buy", { id, version }, fan);
  assert.equal(paid.release?.receipt?.price, 10, JSON.stringify(paid));
  assert.equal(wallet("review-fan"), 30);
  assert.equal(wallet("review-artist"), 9.6);
  const statement = await run("release-list-mine", {});
  assert.equal(statement.settledCC, 9.6);
  assert.equal(statement.settlements[0].releaseId, id);
  const listing = { dtuId: published.release.dtuId };
  assert.match(deleteMediaDTU(STATE, mediaId, "review-artist").error, /Withdraw/);
  assert.ok(getPublicMediaCatalog(STATE).items.some(item => item.id === mediaId));
  const { runMacro } = await load();
  assert.equal((await runMacro("marketplace", "unlist", listing, artist)).ok, true);
  assert.equal(getPublicMediaCatalog(STATE).items.some(item => item.id === mediaId), false);
  assert.equal(getMediaByAuthor(STATE, "review-artist").total, 0);
  // The feed is shared with whatever other files left in this database, so check
  // that nothing by this artist is in it rather than that it is empty.
  assert.deepEqual(getMediaFeed(STATE, "review-fan", { limit: 10_000 }).feed.filter(item => item.id === mediaId || item.author === "review-artist"), []);
  assert.equal((await run("release-get", { id }, fan)).release.available, false);
  assert.equal((await run("release-buy", { id, version }, await depthCtx("late-fan"))).ok, false);
  assert.equal(getMediaDTUForViewer(STATE, mediaId, "review-fan").ok, true);
  assert.equal(getMediaDTUForViewer(STATE, mediaId, "late-fan").ok, false);
  assert.equal((await runMacro("marketplace", "relist", listing, artist)).ok, true);
  assert.equal((await run("release-get", { id }, fan)).release.available, true);
  assert.equal((await run("release-position", { id, mediaId, seconds: 50 }, fan)).saved, true);
  assert.equal((await run("release-position", { id, mediaId: "wrong", seconds: 70 }, fan)).ok, false);
  assert.equal((await run("release-get", { id }, fan)).release.receipt.seconds, 50);
  const play = { id, mediaId, played: 31 };
  assert.equal((await run("qualified-listen", play, fan)).counted, false);
  await run("listening-consent", { enabled: true }, fan);
  assert.equal((await run("qualified-listen", { ...play, played: 30 }, fan)).ok, false);
  assert.equal((await run("qualified-listen", play, fan)).counted, true);
  assert.equal((await run("qualified-listen", play, fan)).counted, false);
  const day = 86400000;
  assert.deepEqual(retentionReport(STATE.db, Date.now() + 7 * day), []);
  assert.deepEqual(retentionReport(STATE.db, Date.now() + 8 * day), [{ days: 7, segment: "paid", eligible: 1, returned: 0 }]);
  await run("listening-consent", { enabled: false }, fan);
  assert.deepEqual(retentionReport(STATE.db, Date.now() + 31 * day), []);
  const pack = exportUserCorpus(STATE.db, "review-fan", { includeAttachments: true });
  assert.equal(pack.envelope.listening_receipts[0].version, version);
  assert.equal(pack.envelope.attachments.length, 0);
  const imported = await importEnvelope(STATE.db, pack.envelope, { importerId: "other" });
  assert.equal(imported.imported.pendingIssuerConfirmation, 1);
  assert.equal(viewerMayStreamFull(STATE, media(mediaId), "other"), false);
  ensureLicenseTables(STATE.db);
  const remix = { title: "Separate permission", remixOf: [id] };
  assert.match((await run("release-create", remix, fan)).error, /separate grant/);
  const grant = { dtuId: published.release.dtuId, userId: "review-fan", contentType: "music", licenseTier: "remix" };
  grantLicense(STATE.db, grant);
  const remixId = (await run("release-create", remix, fan)).release.id;
  assert.ok(remixId);
  const mix = upload("review-fan", "Remix");
  media(mix).storageRef.artifactRef = { ...media(mediaId).storageRef.artifactRef };
  await run("release-update", { id: remixId, credits: [{ role: "Remixer", name: "May" }], priceCC: 10.1 }, fan);
  const mixReview = (await run("release-add-track", { id: remixId, mediaId: mix }, fan)).release.review;
  await run("release-submit", { ...submission, id: remixId, version: mixReview.version }, fan);
  const mixRow = STATE.db.prepare("SELECT id FROM dtu_product_reviews WHERE work_id=?").get(remixId);
  reviewOffer(STATE.db, { ...approval, id: mixRow.id });
  const buyer = await depthCtx("mix-buyer");
  fund("mix-buyer", 20);
  assert.ok((await run("release-publish", { id: remixId }, fan)).release);
  revokeLicense(STATE.db, grant);
  const checkout = { id: remixId, version: mixReview.version };
  assert.equal((await run("release-buy", checkout, buyer)).ok, false);
  assert.equal(wallet("mix-buyer"), 20);
  assert.match((await run("release-create", remix, fan)).error, /separate grant/);
  grantLicense(STATE.db, grant);
  const purchase = await run("release-buy", checkout, buyer);
  assert.ok(purchase.release?.receipt, JSON.stringify(purchase));
  assert.equal(wallet("mix-buyer"), 9.9);
  assert.equal(wallet("review-artist"), 11.59); // sale share plus a 2.03 royalty less its 0.04 fee
  assert.equal(wallet("review-fan"), 37.67);
  assert.match((await run("release-buy", { id, version }, fan)).error, /already/);
  reviewOffer(STATE.db, { ...approval, decision: "hold" });
  const held = (await run("release-get", { id })).release.review;
  const appeal = { id, version, decision: held.appealDecision, evidence: "appeal-2" };
  assert.equal((await run("release-appeal", appeal, fan)).ok, false);
  assert.equal((await run("release-appeal", { ...appeal, version: "old" })).ok, false);
  assert.match((await run("release-appeal", appeal)).release.review.error, /Appeal submitted/);
  assert.equal((await run("release-appeal", appeal)).ok, false);
  assert.equal((await run("release-get", { id }, fan)).release.review, undefined);
  assert.equal((await runMacro("marketplace", "relist", listing, artist)).ok, false);
  assert.equal((await run("release-get", { id: remixId }, artist)).ok, false);
  assert.equal((await run("release-get", { id: remixId }, buyer)).release.available, false);
  reviewOffer(STATE.db, approval);
  assert.equal((await run("release-get", { id: remixId }, buyer)).release.available, true);
  STATE.db.prepare("UPDATE dtu_product_decisions SET expires_at=? WHERE review_id=? AND decision='allow'").run(Date.now() - 1, row.id);
  assert.equal(getMediaDTUForViewer(STATE, mediaId, "other").ok, false);
  assert.equal(getMediaDTUForViewer(STATE, mediaId, "review-fan").ok, true);
  STATE.musicLens.releases.delete(id);
  const cold = { db: STATE.db, dtus: new Map() };
  const recalled = getMediaDTUForViewer(cold, mediaId, "review-fan");
  assert.equal(viewerMayStreamFull(cold, recalled.mediaDTU, "review-fan"), true);
  assert.equal(getMediaDTUForViewer(cold, mediaId, "other").ok, false);
  assert.equal((await run("release-get", { id }, fan)).release.tracks[0].fullStream, true);
  assert.equal((await run("release-get", { id }, artist)).ok, false);
  assert.equal((await run("library-purchases", {}, fan)).releases[0].receipt.version, version);
  const backup = join(folder, "restart.db");
  await STATE.db.backup(backup);
  try {
    execFileSync(process.execPath, ["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import Database from "better-sqlite3";
      import register from "./domains/music-releases.js";
      import { getMediaDTUForViewer } from "./lib/media-dtu.js";
      import { viewerMayStreamFull } from "./lib/media-preview-window.js";
      const db = new Database(process.argv[1], { fileMustExist: true });
      db.pragma("journal_mode = DELETE");
      const state = globalThis._concordSTATE = { db, dtus: new Map(), musicLens: {} };
      const actions = {};
      register((_, name, fn) => actions[name] = fn, { getMusicState: () => state.musicLens, actorOf: c => c.user });
      const user = "review-fan";
      const [release] = actions["library-purchases"]({ user }).result.releases;
      assert.equal(release.receipt.version, process.argv[2]);
      const track = getMediaDTUForViewer(state, release.tracks[0].mediaId, user);
      assert.ok(viewerMayStreamFull(state, track.mediaDTU, user));
      db.close();
    `, backup, version], { cwd: fileURLToPath(new URL("../../", import.meta.url)) });
  } finally { unlinkSync(backup); }
  assert.equal(wallet("review-fan"), 37.67);
});

describe("music releases — artist side", () => {
  let artist, other;
  before(async () => {
    ({ STATE } = await load());
    artist = await depthCtx("ln-artist-a");
    other = await depthCtx("ln-artist-b");
  });

  it("creates a draft, adds the artist's own audio, and validates every field before writing", async () => {
    const t1 = upload("ln-artist-a", "Night Bus", { duration: 201.4 });
    const r = await lensRun("music", "release-create", { params: { title: "  Night\u0000 Bus  ", type: "ep", genre: "lo-fi", note: "Recorded in one night.\nFor the 3am crowd.", priceCC: 4.999 } }, artist);
    assert.equal(r.ok, true);
    const rel = r.result.release;
    assert.deepEqual([rel.title, rel.type, rel.genre, rel.priceCC, rel.status, rel.streaming], ["Night Bus", "ep", "lo-fi", 5, "draft", "full"]);
    assert.equal(rel.note, "Recorded in one night.\nFor the 3am crowd.");
    assert.equal(rel.artist.isMe, true);
    assert.equal(rel.artist.key, artistKeyFor("ln-artist-a"));
    const added = await lensRun("music", "release-add-track", { params: { id: rel.id, mediaId: t1, bpm: 87.26, key: "A minor", lufs: -13.94 } }, artist);
    assert.equal(added.ok, true);
    assert.deepEqual(
      [added.result.release.tracks[0].title, added.result.release.tracks[0].durationSec, added.result.release.tracks[0].bpm, added.result.release.tracks[0].key, added.result.release.tracks[0].lufs],
      ["Night Bus", 201, 87.3, "A minor", -13.9],
    );
  });

  it("stores unknown analysis as null, never a made-up number", async () => {
    const t = upload("ln-artist-a", "Unanalysed");
    const r = await lensRun("music", "release-create", { params: { title: "Raw" } }, artist);
    const a = await lensRun("music", "release-add-track", { params: { id: r.result.release.id, mediaId: t, bpm: 999, key: "Am", lufs: 3 } }, artist);
    const track = a.result.release.tracks[0];
    assert.deepEqual([track.bpm, track.key, track.lufs], [null, null, null]);
  });

  it("refuses someone else's upload, video, duplicates, and bad fields — and writes nothing", async () => {
    const r = await lensRun("music", "release-create", { params: { title: "Guarded" } }, artist);
    const id = r.result.release.id;
    const theirs = upload("ln-artist-b", "Not yours");
    const video = upload("ln-artist-a", "Clip", { mediaType: "video" });
    const mine = upload("ln-artist-a", "Mine");
    assert.match((await lensRun("music", "release-add-track", { params: { id, mediaId: theirs } }, artist)).result.error, /upload not found/);
    assert.match((await lensRun("music", "release-add-track", { params: { id, mediaId: video } }, artist)).result.error, /only audio/);
    await lensRun("music", "release-add-track", { params: { id, mediaId: mine } }, artist);
    assert.match((await lensRun("music", "release-add-track", { params: { id, mediaId: mine } }, artist)).result.error, /already on this release/);
    for (const [k, v, re] of [["priceCC", -1, /priceCC/], ["priceCC", 1001, /priceCC/], ["priceCC", true, /priceCC/], ["type", "mixtape", /type/], ["streaming", "half", /streaming/], ["previewSec", 5, /previewSec/], ["releaseDate", "tomorrow", /releaseDate/], ["title", "\u0000  ", /title/], ["coverDtuId", "nope_dtu_1", /cover image not found/]]) {
      const bad = await lensRun("music", "release-update", { params: { id, [k]: v, genre: "should-not-stick" } }, artist);
      assert.equal(bad.result.ok, false, `${k}=${String(v)}`);
      assert.match(bad.result.error, re);
    }
    const after = await lensRun("music", "release-get", { params: { id } }, artist);
    assert.equal(after.result.release.genre, null);
    assert.equal(after.result.release.tracks.length, 1);
    // Another artist cannot see or touch the draft.
    assert.match((await lensRun("music", "release-get", { params: { id } }, other)).result.error, /release not found/);
    assert.match((await lensRun("music", "release-update", { params: { id, title: "Hijack" } }, other)).result.error, /release not found/);
    assert.match((await lensRun("music", "release-publish", { params: { id } }, other)).result.error, /release not found/);
  });

  it("reorders only with an exact permutation", async () => {
    const r = await lensRun("music", "release-create", { params: { title: "Order", type: "album" } }, artist);
    const id = r.result.release.id;
    const a = upload("ln-artist-a", "A"); const b = upload("ln-artist-a", "B"); const c = upload("ln-artist-a", "C");
    for (const m of [a, b, c]) await lensRun("music", "release-add-track", { params: { id, mediaId: m } }, artist);
    assert.match((await lensRun("music", "release-reorder", { params: { id, order: [c, a] } }, artist)).result.error, /exactly once/);
    assert.match((await lensRun("music", "release-reorder", { params: { id, order: [c, a, a] } }, artist)).result.error, /exactly once/);
    const ok = await lensRun("music", "release-reorder", { params: { id, order: [c, a, b] } }, artist);
    assert.deepEqual(ok.result.release.tracks.map((t) => t.title), ["C", "A", "B"]);
  });

  it("publishing needs tracks; a single caps at 3 tracks", async () => {
    const empty = await lensRun("music", "release-create", { params: { title: "Empty" } }, artist);
    assert.match((await lensRun("music", "release-publish", { params: { id: empty.result.release.id } }, artist)).result.error, /at least one track/);
    const big = await lensRun("music", "release-create", { params: { title: "Big single", type: "single" } }, artist);
    for (let i = 0; i < 4; i++) await lensRun("music", "release-add-track", { params: { id: big.result.release.id, mediaId: upload("ln-artist-a", `S${i}`) } }, artist);
    assert.match((await lensRun("music", "release-publish", { params: { id: big.result.release.id } }, artist)).result.error, /up to 3 tracks/);
  });
});

describe("music releases — publish, storefront, buy, own", () => {
  let artist, fan, broke, releaseId, dtuId, tracks;
  before(async () => {
    ({ STATE } = await load());
    artist = await depthCtx("ln-seller");
    fan = await depthCtx("ln-fan");
    broke = await depthCtx("ln-broke");
    tracks = [upload("ln-seller", "Side A", { duration: 120 }), upload("ln-seller", "Side B", { duration: 95 })];
    const r = await lensRun("music", "release-create", { params: { title: "Paper Moons", type: "ep", genre: "indie", priceCC: 10, streaming: "preview", previewSec: 30, note: "Thanks for listening.", credits: [{ role: "Producer", name: "June" }, { role: "", name: "dropped" }] } }, artist);
    releaseId = r.result.release.id;
    for (const m of tracks) await lensRun("music", "release-add-track", { params: { id: releaseId, mediaId: m } }, artist);
  });

  it("publish mints and lists a release DTU at the CC price and gates the tracks to a preview", async () => {
    const p = await lensRun("music", "release-publish", { params: { id: releaseId } }, artist);
    assert.equal(p.ok, true, JSON.stringify(p.result));
    const rel = p.result.release;
    assert.equal(rel.status, "published");
    assert.deepEqual(rel.credits, [{ role: "Producer", name: "June" }]);
    dtuId = rel.dtuId;
    const dtu = STATE.dtus.get(dtuId);
    assert.equal(dtu.marketplace.listed, true);
    assert.equal(dtu.marketplace.price, 10);
    assert.equal(dtu.marketplace.contentType, "music_release");
    for (const m of tracks) {
      const md = media(m);
      assert.equal(md.privacy, "public");
      assert.equal(pricedCreateOrCommercial(md), true);
      assert.equal(md.previewDuration, 30);
      assert.equal(viewerMayStreamFull(STATE, md, "ln-fan"), false);
      assert.equal(viewerMayStreamFull(STATE, md, "ln-seller"), true);
    }
    assert.match((await lensRun("music", "release-publish", { params: { id: releaseId } }, artist)).result.error, /already released/);
    assert.match((await lensRun("music", "release-add-track", { params: { id: releaseId, mediaId: upload("ln-seller", "Late") } }, artist)).result.error, /fixed once/);
    assert.match((await lensRun("music", "release-delete", { params: { id: releaseId } }, artist)).result.error, /stays up/);
  });

  it("the artist page is public by key, lists the release, and hides the raw account id", async () => {
    const page = await lensRun("music", "artist-page", { params: { artistKey: artistKeyFor("ln-seller") } }, fan);
    assert.equal(page.ok, true);
    assert.deepEqual(page.result.releases.map((r) => r.title), ["Paper Moons"]);
    assert.equal(page.result.artist.isMe, false);
    assert.ok(!JSON.stringify(page.result).includes("ln-seller"), "raw artist id leaked");
    assert.deepEqual(page.result.releases[0].tracks.map((t) => t.fullStream), [false, false]);
    assert.equal(page.result.releases[0].sales, undefined);
    assert.match((await lensRun("music", "artist-page", { params: { artistKey: "a_0000000000000000" } }, fan)).result.error, /artist not found/);
    assert.match((await lensRun("music", "artist-page", { params: { handle: "../../etc" } }, fan)).result.error, /artist not found/);
  });

  it("new releases and search find it; drafts never appear", async () => {
    const nw = await lensRun("music", "releases-new", { params: { limit: 50 } }, fan);
    const titles = nw.result.releases.map((r) => r.title);
    assert.ok(titles.includes("Paper Moons"));
    assert.ok(!titles.includes("Guarded") && !titles.includes("Order"));
    assert.ok(nw.result.genres.includes("indie"));
    const found = await lensRun("music", "catalog-search", { params: { q: "side b" } }, fan);
    assert.deepEqual(found.result.tracks.map((t) => t.title), ["Side B"]);
    assert.equal((await lensRun("music", "catalog-search", { params: { q: "order" } }, fan)).result.releases.length, 0);
  });

  it("follow toggles and counts; you cannot follow yourself", async () => {
    const key = artistKeyFor("ln-seller");
    const f = await lensRun("music", "artist-follow-toggle", { params: { artistKey: key } }, fan);
    assert.deepEqual([f.result.following, f.result.followers], [true, 1]);
    const again = await lensRun("music", "artist-follow-toggle", { params: { artistKey: key, follow: true } }, fan);
    assert.equal(again.result.followers, 1);
    assert.match((await lensRun("music", "artist-follow-toggle", { params: { artistKey: key } }, artist)).result.error, /yourself/);
    const nw = await lensRun("music", "releases-new", {}, fan);
    assert.deepEqual(nw.result.fromFollowed.map((r) => r.title), ["Paper Moons"]);
  });

  it("a fan without enough CC is refused with the real balance, and nothing moves", async () => {
    fund("ln-broke", 3);
    const sellerBefore = wallet("ln-seller");
    const r = await lensRun("music", "release-buy", { params: { id: releaseId } }, broke);
    assert.equal(r.result.ok, false);
    assert.equal(r.result.reason, "insufficient_balance");
    assert.match(r.result.error, /costs 10 CC and you have 3 CC/);
    assert.equal(wallet("ln-broke"), 3);
    assert.equal(wallet("ln-seller"), sellerBefore);
    assert.equal(viewerMayStreamFull(STATE, media(tracks[0]), "ln-broke"), false);
  });

  it("buying pays 9.60 to the artist and 0.40 platform, and unlocks every track's full stream", async () => {
    fund("ln-fan", 25);
    const sellerBefore = wallet("ln-seller");
    const r = await lensRun("music", "release-buy", { params: { id: releaseId } }, fan);
    assert.equal(r.ok, true, JSON.stringify(r.result));
    // 10 CC: ruled platform 4% = 0.40; creator pool 96% = 9.60; no remix parents → all to the artist.
    assert.equal(r.result.price, 10);
    assert.equal(r.result.breakdown.platformFee, 0.4);
    assert.equal(r.result.breakdown.sellerReceived, 9.6);
    assert.equal(r.result.breakdown.royaltyQuote.policyVersion, POLICY_VERSION);
    assert.equal(wallet("ln-fan"), 15);
    assert.equal(wallet("ln-seller") - sellerBefore, 9.6);
    assert.deepEqual(r.result.release.tracks.map((t) => t.fullStream), [true, true]);
    assert.equal(r.result.release.owned, true);
    for (const m of tracks) assert.equal(viewerMayStreamFull(STATE, media(m), "ln-fan"), true);
    // The sale is on the durable ledger too: the artist's 9.60 credit and the fan's 10 debit.
    const db = STATE.db;
    assert.ok(db, "the harness boots a real database");
    const saleRef = `purchase:${r.result.purchasedDtuId}`;
    const credit = db.prepare("SELECT amount, metadata_json FROM economy_ledger WHERE to_user_id = ? AND ref_id = ? AND json_extract(metadata_json, '$.role') = 'credit'").get("ln-seller", saleRef);
    const debit = db.prepare("SELECT amount, metadata_json FROM economy_ledger WHERE from_user_id = ? AND ref_id = ? AND json_extract(metadata_json, '$.role') = 'debit'").get("ln-fan", saleRef);
    assert.equal(credit?.amount, 9.6);
    assert.equal(debit?.amount, 10);
    assert.equal(JSON.parse(credit.metadata_json).policyVersion, POLICY_VERSION);
    assert.equal(JSON.parse(debit.metadata_json).policyVersion, POLICY_VERSION);
    const lib = await lensRun("music", "library-purchases", {}, fan);
    assert.deepEqual(lib.result.releases.map((x) => x.title), ["Paper Moons"]);
    const mine = await lensRun("music", "release-list-mine", {}, artist);
    const sold = mine.result.releases.find((x) => x.id === releaseId);
    assert.equal(sold.sales, 1);
  });

  it("buying twice, buying your own, and buying a free or unknown release are refused without charging", async () => {
    fund("ln-fan", 15);
    assert.match((await lensRun("music", "release-buy", { params: { id: releaseId } }, fan)).result.error, /already in your library/);
    assert.equal(wallet("ln-fan"), 15);
    assert.match((await lensRun("music", "release-buy", { params: { id: releaseId } }, artist)).result.error, /your own release/);
    assert.match((await lensRun("music", "release-buy", { params: { id: "rel_nope" } }, fan)).result.error, /release not found/);
    const free = await lensRun("music", "release-create", { params: { title: "Free Single" } }, artist);
    await lensRun("music", "release-add-track", { params: { id: free.result.release.id, mediaId: upload("ln-seller", "Gift") } }, artist);
    await lensRun("music", "release-publish", { params: { id: free.result.release.id } }, artist);
    assert.match((await lensRun("music", "release-buy", { params: { id: free.result.release.id } }, fan)).result.error, /free/);
    const freeTrack = (await lensRun("music", "release-get", { params: { id: free.result.release.id } }, fan)).result.release.tracks[0];
    assert.equal(freeTrack.fullStream, true);
  });

  it("a remix release pays its source artist through the cascade", async () => {
    const remixer = await depthCtx("ln-remixer");
    const buyer = await depthCtx("ln-remix-fan");
    fund("ln-remix-fan", 100);
    fund("ln-seller", wallet("ln-seller"));
    const r = await lensRun("music", "release-create", { params: { title: "Paper Moons (Dusk Mix)", priceCC: 20, remixOf: [releaseId] } }, remixer);
    assert.equal(r.ok, true, JSON.stringify(r.result));
    await lensRun("music", "release-add-track", { params: { id: r.result.release.id, mediaId: upload("ln-remixer", "Dusk Mix") } }, remixer);
    const pub = await lensRun("music", "release-publish", { params: { id: r.result.release.id } }, remixer);
    assert.deepEqual(pub.result.release.remixOf.map((x) => x.title), ["Paper Moons"]);
    const sourceBefore = wallet("ln-seller");
    const remixerBefore = wallet("ln-remixer");
    const bought = await lensRun("music", "release-buy", { params: { id: r.result.release.id } }, buyer);
    assert.equal(bought.ok, true, JSON.stringify(bought.result));
    const bd = bought.result.breakdown;
    // net = 20 × 0.96 = 19.20 (ruled 4% fee = 0.80); the source artist is
    // generation 0 at 21% of net: 19.20 × 0.21 = 4.032 → 4.03 (floored to cents), and the
    // remixer keeps the remainder of net.
    assert.equal(bd.platformFee, 0.8);
    assert.equal(bd.royaltiesPaid.length, 1);
    assert.equal(bd.royaltiesPaid[0].generation, 0);
    const royalty = bd.royaltiesPaid[0].amount;
    assert.equal(royalty, 3.95); // 4.03 less the 0.08 coin fee
    assert.equal(bd.sellerReceived, 15.17);
    assert.equal(bd.royaltyQuote.policyVersion, POLICY_VERSION);
    assert.equal(Math.round((royalty + 0.08 + bd.sellerReceived) * 100) / 100, 19.2);
    assert.equal(Math.round((wallet("ln-seller") - sourceBefore) * 100) / 100, royalty);
    assert.equal(Math.round((wallet("ln-remixer") - remixerBefore) * 100) / 100, bd.sellerReceived);
    // The source artist's royalty is stamped as earnings, so it can be cashed out.
    const paid = STATE.db.prepare(`SELECT json_extract(metadata_json, '$.role') AS role, net FROM economy_ledger
      WHERE type = 'ROYALTY_PAYOUT' AND to_user_id = 'ln-seller' ORDER BY rowid DESC LIMIT 1`).get();
    assert.deepEqual(paid, { role: "royalty", net: 3.95 });
    // A remix cannot cite an unreleased draft or itself.
    const draft = await lensRun("music", "release-create", { params: { title: "Draft src" } }, remixer);
    assert.match((await lensRun("music", "release-create", { params: { title: "Bad remix", remixOf: [draft.result.release.id] } }, remixer)).result.error, /published release/);
  });

  it("plays count once per listener per 30 s, only for tracks on the release", async () => {
    const a = await lensRun("music", "release-play", { params: { id: releaseId, mediaId: tracks[0] } }, fan);
    const b = await lensRun("music", "release-play", { params: { id: releaseId, mediaId: tracks[0] } }, fan);
    const c = await lensRun("music", "release-play", { params: { id: releaseId, mediaId: tracks[0] } }, broke);
    assert.deepEqual([a.result.counted, b.result.counted, c.result.counted, c.result.plays], [true, false, true, 2]);
    assert.match((await lensRun("music", "release-play", { params: { id: releaseId, mediaId: "media_other" } }, fan)).result.error, /not on this release/);
    const page = await lensRun("music", "artist-page", { params: { artistKey: artistKeyFor("ln-seller") } }, fan);
    assert.equal(page.result.topTracks[0].title, "Side A");
    assert.equal(page.result.topTracks[0].plays, 2);
  });

  it("price changes after release reach the listing; tracks and lineage stay fixed", async () => {
    const u = await lensRun("music", "release-update", { params: { id: releaseId, priceCC: 12 } }, artist);
    assert.equal(u.result.release.priceCC, 12);
    assert.equal(STATE.dtus.get(dtuId).marketplace.price, 12);
    assert.equal(media(tracks[0]).tiers.find((t) => t.tier === "commercial").price, 12);
    assert.match((await lensRun("music", "release-update", { params: { id: releaseId, type: "album" } }, artist)).result.error, /cannot change after release/);
  });

  it("saving a release track builds the library entry from the release; likes, plays and playlists then work on it", async () => {
    const add = await lensRun("music", "library-add-release-track", { params: { id: releaseId, mediaId: tracks[1], like: true } }, fan);
    assert.equal(add.ok, true);
    const t = add.result.track;
    assert.deepEqual([t.title, t.album, t.liked, t.releaseId, t.mediaId, t.genre], ["Side B", "Paper Moons", true, releaseId, tracks[1], "indie"]);
    assert.ok(!JSON.stringify(t).includes("ln-seller"), "raw artist id leaked into the library");
    const again = await lensRun("music", "library-add-release-track", { params: { id: releaseId, mediaId: tracks[1] } }, fan);
    assert.deepEqual([again.result.added, again.result.track.id], [false, t.id]);
    const liked = await lensRun("music", "liked-songs", {}, fan);
    assert.ok(liked.result.tracks.some((x) => x.id === t.id));
    const pl = await lensRun("music", "playlist-create", { params: { name: "Late" } }, fan);
    const put = await lensRun("music", "playlist-add-track", { params: { playlistId: pl.result.playlist.id, trackId: t.id } }, fan);
    assert.equal(put.result.trackCount, 1);
    const play = await lensRun("music", "release-play", { params: { id: releaseId, mediaId: tracks[1] } }, fan);
    assert.equal(play.result.counted, true);
    const recent = await lensRun("music", "recently-played", {}, fan);
    assert.equal(recent.result.tracks[0].id, t.id);
    assert.match((await lensRun("music", "library-add-release-track", { params: { id: releaseId, mediaId: "media_nope" } }, fan)).result.error, /not on this release/);
    const page = await lensRun("music", "release-get", { params: { id: releaseId } }, fan);
    assert.deepEqual(page.result.release.remixes.map((x) => x.title), ["Paper Moons (Dusk Mix)"]);
  });

  it("a fan who bought CC through the real coin purchase can spend it (the ledger is the balance)", async () => {
    // Regression: purchaseWithRoyalties used to check only an in-memory wallet map
    // that coin purchases never touch, refusing a funded fan with balance 0.
    const coinFan = await depthCtx("ln-coin-fan");
    STATE.economic?.wallets?.delete("ln-coin-fan");
    const bought = executePurchase(STATE.db, { userId: "ln-coin-fan", amount: 20, metadata: { source: "test" }, refId: `coin:${Date.now()}` });
    assert.equal(bought.ok, true);
    const funded = wallet("ln-coin-fan");
    assert.ok(funded > 19 && funded <= 20, `funded ${funded}`);
    const free = await lensRun("music", "release-create", { params: { title: "Coin Test", priceCC: 4 } }, artist);
    await lensRun("music", "release-add-track", { params: { id: free.result.release.id, mediaId: upload("ln-seller", "Coin") } }, artist);
    await lensRun("music", "release-publish", { params: { id: free.result.release.id } }, artist);
    const sellerBefore = wallet("ln-seller");
    const r = await lensRun("music", "release-buy", { params: { id: free.result.release.id } }, coinFan);
    assert.equal(r.ok, true, JSON.stringify(r.result));
    assert.equal(Math.round((funded - wallet("ln-coin-fan")) * 100) / 100, 4);
    assert.equal(Math.round((wallet("ln-seller") - sellerBefore) * 100) / 100, 3.84); // 96% of 4
  });

  it("publishes for a real signed-in artist too (an HTTP-shaped, non-internal context)", async () => {
    // Over HTTP, dtu.create returns a presentation copy; publish must license and list
    // the STORED release DTU or marketplace.list refuses with license_scope_denied.
    const { runMacro } = await load();
    const base = await depthCtx("ln-http-artist");
    const http = { ...base, internal: false, actor: { ...base.actor, internal: false, role: "member", scopes: [] } };
    http.macro = { ...base.macro, run: (d, n, i) => runMacro(d, n, i, http) };
    const created = await lensRun("music", "release-create", { params: { title: "Over The Wire", priceCC: 2 } }, http);
    assert.equal(created.ok, true, JSON.stringify(created.result));
    await lensRun("music", "release-add-track", { params: { id: created.result.release.id, mediaId: upload("ln-http-artist", "Wire") } }, http);
    const pub = await lensRun("music", "release-publish", { params: { id: created.result.release.id } }, http);
    assert.equal(pub.ok, true, JSON.stringify(pub.result));
    const dtu = STATE.dtus.get(pub.result.release.dtuId);
    assert.equal(dtu.marketplace.listed, true);
    assert.equal(dtu.marketplace.price, 2);
  });

  it("publishing persists: the stored cover turns public and the stored release DTU keeps its listing", async () => {
    // Regression: these were in-memory mutations only, so after a restart fans got
    // 404 no_artifact for covers and the release lost its licence.
    const owner = "ln-persist-artist";
    const ctx = await depthCtx(owner);
    const coverId = `artifact_persist_${Date.now().toString(36)}`;
    const cover = { id: coverId, title: "Cover — Persist", tier: "regular", scope: "local", visibility: "private", ownerId: owner, createdBy: owner, meta: {}, human: { summary: "cover" }, artifact: { type: "image/png", sizeBytes: 2048, filename: "c.png" } };
    STATE.dtus.set(coverId, cover);
    globalThis._concordUpsertDTU(cover);
    const r = await lensRun("music", "release-create", { params: { title: "Persisted", priceCC: 3, coverDtuId: coverId } }, ctx);
    assert.equal(r.ok, true, JSON.stringify(r.result));
    await lensRun("music", "release-add-track", { params: { id: r.result.release.id, mediaId: upload(owner, "Keep") } }, ctx);
    const pub = await lensRun("music", "release-publish", { params: { id: r.result.release.id } }, ctx);
    assert.equal(pub.ok, true, JSON.stringify(pub.result));
    const coverRow = STATE.db.prepare("SELECT visibility FROM dtu_store WHERE id = ?").get(coverId);
    assert.equal(coverRow?.visibility, "public");
    const relRow = STATE.db.prepare("SELECT data FROM dtu_store WHERE id = ?").get(pub.result.release.dtuId);
    const stored = JSON.parse(relRow.data);
    assert.equal(stored.marketplace?.listed, true);
    assert.equal(stored.marketplace?.price, 3);
    assert.ok((stored.license?.scopes || []).includes("marketplace_sale"));
  });
});

describe("music releases — QA accounts stay out of public discovery", () => {
  let qa, fan;
  before(async () => {
    ({ STATE } = await load());
    // "Tester" is listed in server/config/qa-accounts.json; its probe releases are test data.
    STATE.db.prepare(
      `INSERT OR IGNORE INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'x', datetime('now'))`,
    ).run("ln-qa-tester", "Tester", "ln-qa-tester@example.test");
    qa = await depthCtx("ln-qa-tester");
    fan = await depthCtx("ln-qa-fan");
    const t = upload("ln-qa-tester", "Probe Walk");
    const r = await lensRun("music", "release-create", { params: { title: "Probe Walk Release", genre: "qa-probe" } }, qa);
    await lensRun("music", "release-add-track", { params: { id: r.result.release.id, mediaId: t } }, qa);
    const p = await lensRun("music", "release-publish", { params: { id: r.result.release.id } }, qa);
    assert.equal(p.result.release.status, "published");
  });

  it("other listeners never see a QA account's release in New releases or search", async () => {
    const nw = await lensRun("music", "releases-new", { params: { limit: 50 } }, fan);
    const titles = nw.result.releases.map((r) => r.title);
    assert.ok(!titles.includes("Probe Walk Release"));
    assert.ok(!nw.result.genres.includes("qa-probe"));
    const found = await lensRun("music", "catalog-search", { params: { q: "probe walk" } }, fan);
    assert.deepEqual([found.result.releases.length, found.result.tracks.length], [0, 0]);
  });

  it("the QA account still sees its own release, so nothing is lost", async () => {
    const nw = await lensRun("music", "releases-new", { params: { limit: 50 } }, qa);
    assert.ok(nw.result.releases.map((r) => r.title).includes("Probe Walk Release"));
    const found = await lensRun("music", "catalog-search", { params: { q: "probe walk" } }, qa);
    assert.deepEqual(found.result.releases.map((r) => r.title), ["Probe Walk Release"]);
  });
});
