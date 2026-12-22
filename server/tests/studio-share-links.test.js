// Public share links for Studio library sounds (lib/studio-share-links.js):
// only the owner can make or stop a link, only free audio can be shared, and a
// link stops working the moment the sound is revoked, sold, moved or deleted.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createMemoryShareStore, createShareLink, revokeShareLink, listShareLinks, resolveShareLink,
  publicShareView, parseByteRange, contentDisposition, shareBlocker, newShareToken, SHARE_TOKEN_RE,
  MAX_LINKS_PER_OWNER,
} from "../lib/studio-share-links.js";

const sound = (over = {}) => ({
  id: "dtu_beat",
  title: "Night Drive (mix)",
  ownerId: "user_a",
  tags: ["music", "studio", "mix", "92bpm"],
  data: { bpm: 92, key: "A", scale: "minor" },
  artifact: { type: "audio/mpeg", filename: "night_drive.mp3", sizeBytes: 4_200_000, diskPath: "/srv/artifacts/dtu_beat/night_drive.mp3" },
  ...over,
});

let n = 0;
const token = () => `tok_${String(++n).padStart(4, "0")}_abcdefghijklmnop`;
const fixedNow = () => new Date("2026-12-11T12:00:00Z");

describe("making a link", () => {
  it("tokens are long and URL-safe", () => {
    const t = newShareToken();
    assert.match(t, SHARE_TOKEN_RE);
    assert.equal(t.length, 24);
    assert.notEqual(t, newShareToken());
  });

  it("the owner gets one link per sound, and asking again returns the same one", () => {
    const store = createMemoryShareStore();
    const a = createShareLink(store, { dtu: sound(), userId: "user_a", makeToken: token, now: fixedNow });
    assert.equal(a.ok, true);
    assert.equal(a.status, 201);
    assert.equal(a.createdAt, "2026-12-11T12:00:00.000Z");
    const again = createShareLink(store, { dtu: sound(), userId: "user_a", makeToken: token });
    assert.equal(again.token, a.token);
    assert.equal(again.existing, true);
    assert.equal(store.rows.size, 1);
  });

  it("someone else's sound answers like a missing one", () => {
    const store = createMemoryShareStore();
    assert.deepEqual(createShareLink(store, { dtu: sound(), userId: "user_b" }), { ok: false, status: 404, error: "not_found" });
    assert.deepEqual(createShareLink(store, { dtu: null, userId: "user_b" }), { ok: false, status: 404, error: "not_found" });
    assert.equal(createShareLink(store, { dtu: sound(), userId: null }).status, 401);
    assert.equal(store.rows.size, 0);
  });

  it("only free audio or MIDI with a file can be shared", () => {
    assert.equal(shareBlocker(sound()), null);
    assert.equal(shareBlocker(sound({ artifact: { type: "application/octet-stream", filename: "take.WAV", diskPath: "/x" } })), null);
    assert.equal(shareBlocker(sound({ artifact: null })), "no_file");
    assert.equal(shareBlocker(sound({ artifact: { type: "image/png", filename: "cover.png" } })), "not_audio");
    assert.equal(shareBlocker(sound({ marketplace: { price: 15 } })), "for_sale");
    const store = createMemoryShareStore();
    const r = createShareLink(store, { dtu: sound({ meta: { price: 4.99 } }), userId: "user_a" });
    assert.equal(r.status, 409);
    assert.equal(r.error, "for_sale");
    assert.match(r.message, /store page/);
  });

  it("caps how many live links one account can hold", () => {
    const store = createMemoryShareStore();
    for (let i = 0; i < MAX_LINKS_PER_OWNER; i++) store.insert({ token: `t${i}_xxxxxxxxxxxxxxxxxxxx`, dtu_id: `d${i}`, owner_id: "user_a", created_at: "x" });
    const r = createShareLink(store, { dtu: sound(), userId: "user_a" });
    assert.equal(r.status, 429);
  });
});

describe("stopping and listing links", () => {
  it("only the owner can stop a link", () => {
    const store = createMemoryShareStore();
    const { token: t } = createShareLink(store, { dtu: sound(), userId: "user_a", makeToken: token });
    assert.equal(revokeShareLink(store, { token: t, userId: "user_b" }).status, 404);
    assert.equal(revokeShareLink(store, { token: "short", userId: "user_a" }).status, 404);
    assert.deepEqual(revokeShareLink(store, { token: t, userId: "user_a" }), { ok: true, status: 200 });
    assert.equal(revokeShareLink(store, { token: t, userId: "user_a" }).status, 404);
  });

  it("lists only the caller's live links", () => {
    const store = createMemoryShareStore();
    const a = createShareLink(store, { dtu: sound(), userId: "user_a", makeToken: token, now: fixedNow });
    const b = createShareLink(store, { dtu: sound({ id: "dtu_two" }), userId: "user_a", makeToken: token, now: fixedNow });
    createShareLink(store, { dtu: sound({ id: "dtu_c", ownerId: "user_c" }), userId: "user_c", makeToken: token });
    revokeShareLink(store, { token: a.token, userId: "user_a" });
    assert.deepEqual(listShareLinks(store, { userId: "user_a" }).links, [{ token: b.token, dtuId: "dtu_two", createdAt: "2026-12-11T12:00:00.000Z" }]);
    assert.equal(listShareLinks(store, { userId: null }).status, 401);
  });

  it("a stopped link can be made again with a new token", () => {
    const store = createMemoryShareStore();
    const first = createShareLink(store, { dtu: sound(), userId: "user_a", makeToken: token });
    revokeShareLink(store, { token: first.token, userId: "user_a" });
    const second = createShareLink(store, { dtu: sound(), userId: "user_a", makeToken: token });
    assert.notEqual(second.token, first.token);
    assert.equal(second.status, 201);
  });
});

describe("opening a link", () => {
  function setup(dtu = sound()) {
    const store = createMemoryShareStore();
    const dtus = new Map([[dtu.id, dtu]]);
    const { token: t } = createShareLink(store, { dtu, userId: "user_a", makeToken: token, now: fixedNow });
    return { store, dtus, t, getDtu: (id) => dtus.get(id) || null };
  }

  it("resolves a live link to the sound", () => {
    const { store, t, getDtu } = setup();
    const r = resolveShareLink(store, t, { getDtu });
    assert.equal(r.ok, true);
    assert.equal(r.dtu.id, "dtu_beat");
  });

  it("a wrong or malformed token is not found, a stopped one is gone", () => {
    const { store, t, getDtu } = setup();
    assert.equal(resolveShareLink(store, "nope", { getDtu }).status, 404);
    assert.equal(resolveShareLink(store, "x".repeat(30), { getDtu }).status, 404);
    revokeShareLink(store, { token: t, userId: "user_a" });
    assert.deepEqual(resolveShareLink(store, t, { getDtu }), { ok: false, status: 410, error: "link_revoked" });
  });

  it("stops working when the sound is deleted, hidden, sold, moved or loses its file", () => {
    const cases = [
      (d, m) => m.delete(d.id),
      (d) => { d.ownerId = "user_b"; },
      (d) => { d.marketplace = { price: 9 }; },
      (d) => { d.artifact = null; },
    ];
    for (const change of cases) {
      const { store, dtus, t, getDtu } = setup(sound());
      change(dtus.get("dtu_beat"), dtus);
      assert.equal(resolveShareLink(store, t, { getDtu }).error, "sound_unavailable");
    }
    const { store, t, getDtu } = setup();
    assert.equal(resolveShareLink(store, t, { getDtu, isShadow: () => true }).status, 410);
  });

  it("the public view shows the music, never the owner or server paths", () => {
    const { store, t, getDtu } = setup();
    const r = resolveShareLink(store, t, { getDtu });
    const v = publicShareView(r.dtu, r.row);
    assert.deepEqual(v, {
      title: "Night Drive (mix)",
      mimeType: "audio/mpeg",
      sizeBytes: 4200000,
      durationSec: null,
      bpm: 92,
      key: "A minor",
      tags: ["music", "studio", "mix", "92bpm"],
      sharedAt: "2026-12-11T12:00:00.000Z",
      audioUrl: `/api/studio/shared/${t}/audio`,
      downloadUrl: `/api/studio/shared/${t}/audio?download=1`,
    });
    assert.ok(!JSON.stringify(v).includes("user_a"));
    assert.ok(!JSON.stringify(v).includes("/srv/"));
  });
});

describe("serving the file", () => {
  it("parses byte ranges for seeking", () => {
    assert.deepEqual(parseByteRange("bytes=0-99", 1000), { start: 0, end: 99 });
    assert.deepEqual(parseByteRange("bytes=900-", 1000), { start: 900, end: 999 });
    assert.deepEqual(parseByteRange("bytes=-100", 1000), { start: 900, end: 999 });
    assert.deepEqual(parseByteRange("bytes=0-5000", 1000), { start: 0, end: 999 });
    assert.equal(parseByteRange("bytes=1000-", 1000), "unsatisfiable");
    assert.equal(parseByteRange("bytes=0-1,5-9", 1000), null);
    assert.equal(parseByteRange(undefined, 1000), null);
  });

  it("names the file safely for any title", () => {
    assert.equal(contentDisposition("attachment", "night_drive.mp3"), `attachment; filename="night_drive.mp3"; filename*=UTF-8''night_drive.mp3`);
    assert.equal(contentDisposition("inline", 'Café "Mix"\r\n.wav'), `inline; filename="Caf_ _Mix___.wav"; filename*=UTF-8''Caf%C3%A9%20_Mix___.wav`);
  });
});
