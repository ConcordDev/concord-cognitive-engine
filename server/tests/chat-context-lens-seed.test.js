// chat.context lens seed — F9 badge-arm RE-CURE (Commonsense, Pair 2
// Batch 1 remainder). The badge's N is the lens.list total over the
// LENS ARTIFACT store; the first cure seeded chat.context from the DTU
// registry (a different store) and the re-walk found the destination
// still reading 0. Pins: (1) the visibility rule lives in ONE shared
// helper; (2) lens.list actually calls it (the extraction is real,
// the inline copy is gone); (3) chat.context seeds from the artifact
// population through that helper; (4) the helper's behaviour, eval'd
// from the shipped source with its two predicates stubbed, matches
// the standing rule lens.list has always applied.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const serverSrc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "server.js"),
  "utf8",
);

function sliceBetween(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `start marker missing: ${startMarker.slice(0, 60)}`);
  const b = src.indexOf(endMarker, a);
  assert.ok(b > a, `end marker missing after start: ${endMarker.slice(0, 60)}`);
  return src.slice(a, b);
}

test("the visibility rule lives in one shared helper", () => {
  assert.match(serverSrc, /function _lensVisibilityFilter\(ctx, domain, artifacts\)/);
});

test("lens.list calls the helper; its inline copy is gone", () => {
  const listBody = sliceBetween(serverSrc, 'register("lens", "list"', 'register("lens", "get"');
  assert.match(listBody, /artifacts = _lensVisibilityFilter\(ctx, domain, artifacts\);/);
  assert.ok(!listBody.includes("const isActivityMint"), "inline filter copy still inside lens.list");
});

test("chat.context seeds from the artifact population through the helper", () => {
  const ctxBody = sliceBetween(serverSrc, 'register("chat", "context"', 'register("chat", "summary"');
  assert.match(ctxBody, /_lensVisibilityFilter\(ctx, lensName, _lensDomainArtifacts\(lensName\)\)/);
  assert.ok(!ctxBody.includes("userVisibleDTUs(viewerId)"), "the registry seed (the refuted cure) is still present");
  assert.match(ctxBody, /if \(lensName && lensName !== "chat"\)/);
});

function loadHelper() {
  const start = serverSrc.indexOf("function _lensVisibilityFilter");
  const end = serverSrc.indexOf("\n}\n", start);
  const fnSrc = serverSrc.slice(start, end + 3);
  // eslint-disable-next-line no-new-func -- compiles a slice of server.js to test one helper in isolation
  const factory = new Function(
    "_lensActorIsAnon",
    "_lensAnonVisible",
    "_lensPrivateHiddenFrom",
    `${fnSrc}; return _lensVisibilityFilter;`,
  );
  return factory(
    (ctx) => !ctx?.actor?.userId || ctx.actor.userId === "anon",
    (a) => a?.meta?.visibility === "public" || a?.meta?.visibility === "published",
    // explicitly private rows are owner/admin-only, in every domain
    (ctx, a) => a?.meta?.visibility === "private" && a?.meta?.visibilitySetByOwner === true
      && a?.ownerId !== ctx?.actor?.userId && ctx?.actor?.role !== "admin",
  );
}

const art = (id, extra = {}) => ({ id, title: id, domain: "commonsense", meta: {}, ...extra });

test("helper behaviour: signed-in viewer, non-social domain", () => {
  const filter = loadHelper();
  const ctx = { actor: { userId: "u1" } };
  const rows = [
    art("ownerless"),
    art("own", { ownerId: "u1" }),
    art("other-private", { ownerId: "u2" }),
    art("other-public", { ownerId: "u2", meta: { visibility: "public" } }),
    art("own-mint", { ownerId: "u1", meta: { createdFrom: "dtu-auto-sync" } }),
    art("system-mint", { ownerId: "system", meta: { createdFrom: "dtu-auto-sync" } }),
  ];
  const kept = filter(ctx, "commonsense", rows).map((a) => a.id);
  assert.deepEqual(kept, ["ownerless", "own", "other-public", "own-mint"]);
});

test("helper behaviour: social domain carries no ownership filter; anon sees guest-visible non-mints only", () => {
  const filter = loadHelper();
  const rows = [art("a", { ownerId: "u2" }), art("b", { ownerId: "u3", meta: { visibility: "public" } })];
  assert.deepEqual(filter({ actor: { userId: "u1" } }, "forum", rows).map((a) => a.id), ["a", "b"]);
  assert.deepEqual(filter({ actor: { userId: "anon" } }, "commonsense", rows).map((a) => a.id), ["b"]);
});

test("helper behaviour: an owner-chosen private row stays its owner's, social domain included", () => {
  const filter = loadHelper();
  const rows = [
    // lens.create's stamped default ("private", not chosen) stays open in a social domain
    art("open", { ownerId: "u2", meta: { visibility: "private" } }),
    art("mine-private", { ownerId: "u2", meta: { visibility: "private", visibilitySetByOwner: true } }),
  ];
  assert.deepEqual(filter({ actor: { userId: "u1" } }, "forum", rows).map((a) => a.id), ["open"]);
  assert.deepEqual(filter({ actor: { userId: "u2" } }, "forum", rows).map((a) => a.id), ["open", "mine-private"]);
  assert.deepEqual(filter({ actor: { userId: "u9", role: "admin" } }, "forum", rows).map((a) => a.id), ["open", "mine-private"]);
});
