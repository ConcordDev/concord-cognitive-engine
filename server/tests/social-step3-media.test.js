// Dossier step 3 (B1, B2): real media with alt text and a content warning,
// as private as the post that carries it.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createPost, upsertProfile, followUser, getPost } from "../emergent/social-layer.js";
import { storeArtifact } from "../lib/artifact-store.js";
import { resolveAttachments, sendPostMedia } from "../lib/social-media.js";

let STATE;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f645400000000049454e44ae426082", "hex");

async function seedMedia(id, author, mediaType, mimeType) {
  const ref = await storeArtifact(id, PNG, "image/png", "x.png");
  STATE._media.mediaDTUs.set(id, { id, author, mediaType, mimeType, engagement: {}, storageRef: { artifactRef: ref } });
}

function fakeRes() {
  const r = { code: 200, headers: {}, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.set = (k, v) => { r.headers[k] = v; return r; };
  r.setHeader = r.set;
  r.send = (b) => { r.body = b; return r; };
  r.end = (b) => { if (b) r.body = b; return r; };
  r.type = () => r;
  r.get = () => undefined;
  return r;
}

beforeEach(() => {
  STATE = { dtus: new Map(), socialLens: {}, _media: { mediaDTUs: new Map(), mediaBlobs: new Map(), views: new Map(), likes: new Map(), comments: new Map(), transcodeJobs: new Map() } };
  globalThis._concordSTATE = STATE;
  globalThis._concordSaveStateDebounced = () => {};
  for (const id of ["alice", "bob", "cy"]) upsertProfile(STATE, id, { displayName: id });
});

describe("resolveAttachments", () => {
  it("accepts up to 4 own images with alt text and refuses the rest", async () => {
    for (let i = 0; i < 5; i++) await seedMedia(`m${i}`, "alice", "image", "image/png");
    await seedMedia("v1", "alice", "video", "video/mp4");
    await seedMedia("theirs", "bob", "image", "image/png");
    const four = resolveAttachments(STATE, "alice", [0, 1, 2, 3].map((i) => ({ id: `m${i}`, alt: `pic ${i}` })));
    assert.equal(four.attachments.length, 4);
    assert.equal(four.attachments[0].alt, "pic 0");
    assert.ok(resolveAttachments(STATE, "alice", [0, 1, 2, 3, 4].map((i) => ({ id: `m${i}` }))).error);
    assert.ok(resolveAttachments(STATE, "alice", [{ id: "m0" }, { id: "v1" }]).error);
    assert.ok(resolveAttachments(STATE, "alice", [{ id: "theirs" }]).error);
    assert.ok(resolveAttachments(STATE, "alice", [{ id: "nope" }]).error);
  });
});

describe("a post with an image", () => {
  it("shows the image with alt text and the warning; only people who can see the post can fetch the file", async () => {
    await seedMedia("m1", "alice", "image", "image/png");
    const { attachments } = resolveAttachments(STATE, "alice", [{ id: "m1", alt: "a red door" }]);
    const made = createPost(STATE, { userId: "alice", content: "look", visibility: "followers", attachments, contentWarning: "flashing" });
    assert.equal(made.ok, true, JSON.stringify(made));
    const id = made.post.id;
    followUser(STATE, "bob", "alice");

    const seen = getPost(STATE, id, "bob").post;
    assert.equal(seen.media[0].kind, "image");
    assert.equal(seen.media[0].alt, "a red door");
    assert.equal(seen.contentWarning, "flashing");
    assert.equal(seen.sensitive, true);
    assert.equal(seen.mediaType, "image");

    const ok = fakeRes();
    sendPostMedia(STATE, ok, { postId: id, mediaId: "m1", viewerId: "bob" });
    assert.notEqual(ok.code, 404);
    const nope = fakeRes();
    sendPostMedia(STATE, nope, { postId: id, mediaId: "m1", viewerId: "cy" });
    assert.equal(nope.code, 404);
    const anon = fakeRes();
    sendPostMedia(STATE, anon, { postId: id, mediaId: "m1", viewerId: null });
    assert.equal(anon.code, 404);
  });

  it("can be media only", async () => {
    await seedMedia("m1", "alice", "image", "image/png");
    const { attachments } = resolveAttachments(STATE, "alice", [{ id: "m1" }]);
    assert.equal(createPost(STATE, { userId: "alice", content: "", attachments }).ok, true);
  });
});
