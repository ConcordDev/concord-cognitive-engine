// ACL SURFACING (ACL-1) — the DTU kind adopts the platform ACL model.
//
// Drives the REAL dtus domain + the REAL artifact-acl manager over an
// in-memory db, and the two central DTU gates with the grant hooks
// the wiring installs:
//  - the owner grants view / edit through dtu-grant; non-owners,
//    self-grants and bad levels are refused with sentences;
//  - a view grantee can READ a private DTU (ctxMayReadDtu) but cannot
//    update it (dtuMutationDenial); an edit grantee can update but
//    never delete; a stranger gets neither;
//  - revoke ends read and edit immediately;
//  - the media byte gate (canAccessMediaDTU — the /stream gate, not
//    the read gate) admits a grantee and closes again on revoke;
//  - internal-visibility DTUs stay hidden even from a grantee;
//  - the resolver reads the canonical dtus table (creator_id, then
//    owner_user_id), falling back to the substrate record;
//  - dtu-access carries the visible grants list; dtu-shared-with-me
//    lists the DTU with its title and the owner's username;
//  - the grantee search finds real accounts and excludes the caller.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";

let Database;
try {
  ({ default: Database } = await import("better-sqlite3"));
} catch {
  ({ DatabaseSync: Database } = await import("node:sqlite"));
}
const db = new Database(":memory:");
db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, is_active INTEGER DEFAULT 1)");
db.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, creator_id TEXT, owner_user_id TEXT)");
const insUser = db.prepare("INSERT INTO users (id, username) VALUES (?, ?)");
insUser.run("u-owner", "olga");
insUser.run("u-editor", "eddie");
insUser.run("u-viewer", "vera");
insUser.run("u-stranger", "sam");
db.prepare("INSERT INTO dtus (id, title, creator_id) VALUES (?, ?, ?)").run("dtu_table_owned", "Table-owned note", "u-owner");
db.prepare("INSERT INTO dtus (id, title, creator_id, owner_user_id) VALUES (?, ?, NULL, ?)").run("dtu_fallback_owned", "Fallback-owned note", "u-owner");

const { initArtifactAclTable } = await import("../lib/artifact-acl.js");
assert.equal(initArtifactAclTable(db), true);

const substratePrivate = {
  id: "dtu_substrate_private",
  title: "Substrate private note",
  author: "u-owner",
  visibility: "private",
  privacy: "private",
  scope: "user",
};
const substrateInternal = {
  id: "dtu_internal",
  title: "Internal row",
  author: "u-owner",
  visibility: "internal",
};
globalThis._concordSTATE = {
  dtus: new Map([[substratePrivate.id, substratePrivate], [substrateInternal.id, substrateInternal]]),
  db,
};
globalThis._concordDB = db;
globalThis._concordSaveStateDebounced = () => {};

const { default: registerDtusActions } = await import("../domains/dtus.js");
const actions = new Map();
registerDtusActions((domain, name, fn) => actions.set(name, fn));
const { ctxMayReadDtu } = await import("../lib/dtu-read-access.js");
const { dtuMutationDenial } = await import("../lib/dtu-ownership.js");
const { canAccessMediaDTU } = await import("../lib/media-dtu.js");
const { resolveDtuOwnerId } = await import("../lib/dtu-acl.js");

const ctxFor = (userId) => ({ actor: { userId }, userId, db });
const call = (userId, name, params = {}) => actions.get(name)(ctxFor(userId), null, params);
const OWNER = "u-owner", EDITOR = "u-editor", VIEWER = "u-viewer", STRANGER = "u-stranger";
const DTU = "dtu_substrate_private";

describe("ACL-1: the DTU owner resolver", () => {
  it("resolves the canonical table first, creator_id then owner_user_id", () => {
    assert.equal(resolveDtuOwnerId("dtu_table_owned", db), OWNER);
    assert.equal(resolveDtuOwnerId("dtu_fallback_owned", db), OWNER);
  });
  it("falls back to the substrate record's owner fields", () => {
    assert.equal(resolveDtuOwnerId(DTU, db), OWNER);
  });
  it("an unresolvable id is not found — nothing can be granted on it", async () => {
    assert.equal(resolveDtuOwnerId("dtu_nope", db), null);
    const r = await call(OWNER, "dtu-grant", { dtuId: "dtu_nope", granteeId: VIEWER, level: "view" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "DTU not found.");
  });
});

describe("ACL-1: the grant verbs (whiteboard register, DTU wording)", () => {
  it("the owner grants view; the access list shows it with a username", async () => {
    const r = await call(OWNER, "dtu-grant", { dtuId: DTU, granteeId: VIEWER, level: "view" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.grant.username, "vera");
    const access = await call(OWNER, "dtu-access", { dtuId: DTU });
    assert.equal(access.result.level, "owner");
    assert.deepEqual(access.result.grants.map((g) => [g.granteeId, g.level]), [[VIEWER, "view"]]);
  });

  it("only the owner can grant; self-grants and bad levels are refused with sentences", async () => {
    assert.equal((await call(STRANGER, "dtu-grant", { dtuId: DTU, granteeId: STRANGER, level: "view" })).error, "Only the DTU's owner can change who has access.");
    assert.equal((await call(OWNER, "dtu-grant", { dtuId: DTU, granteeId: OWNER, level: "view" })).error, "You already own this DTU.");
    assert.equal((await call(OWNER, "dtu-grant", { dtuId: DTU, granteeId: EDITOR, level: "admin" })).error, "Access level must be 'view' or 'edit'.");
  });

  it("the owner grants edit to the second account", async () => {
    const r = await call(OWNER, "dtu-grant", { dtuId: DTU, granteeId: EDITOR, level: "edit" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await call(EDITOR, "dtu-access", { dtuId: DTU })).result.level, "edit");
    assert.equal((await call(STRANGER, "dtu-access", { dtuId: DTU })).error, "DTU not found.");
  });

  it("shared-with-me lists the DTU with title and owner username", async () => {
    const mine = await call(VIEWER, "dtu-shared-with-me", {});
    assert.equal(mine.result.dtus.length, 1);
    assert.equal(mine.result.dtus[0].title, "Substrate private note");
    assert.equal(mine.result.dtus[0].ownerName, "olga");
    assert.equal(mine.result.dtus[0].level, "view");
  });

  it("the grantee search finds real accounts, excludes the caller, needs 2+ chars", async () => {
    const found = await call(OWNER, "dtu-grantee-search", { q: "ed" });
    assert.deepEqual(found.result.users, [{ id: EDITOR, username: "eddie" }]);
    const selfSearch = await call(OWNER, "dtu-grantee-search", { q: "olga" });
    assert.deepEqual(selfSearch.result.users, []);
    const short = await call(OWNER, "dtu-grantee-search", { q: "e" });
    assert.deepEqual(short.result.users, []);
  });

  it("GB-1678: the grantee search refuses anonymous callers — no enumeration", async () => {
    const anon = await call("anon", "dtu-grantee-search", { q: "ed" });
    assert.equal(anon.ok, false);
    assert.equal(anon.error, "Sign in to share.");
    assert.equal(anon.result, undefined);
    const noUser = await actions.get("dtu-grantee-search")({ db }, null, { q: "ed" });
    assert.equal(noUser.ok, false);
    assert.equal(noUser.error, "Sign in to share.");
  });

  it("GB-1678: grant and revoke classify as writes; the search and the list stay reads", async () => {
    const { isWriteActionName } = await import("../lib/lens-authz.js");
    assert.equal(isWriteActionName("dtu-grant"), true);
    assert.equal(isWriteActionName("dtu-revoke"), true);
    assert.equal(isWriteActionName("dtu-grantee-search"), false);
    assert.equal(isWriteActionName("dtu-grants-list"), false);
  });
});

describe("ACL-1: grants are effective at the central gates", () => {
  it("before any grant, a private DTU is owner-only at the read gate", () => {
    assert.equal(ctxMayReadDtu(ctxFor(OWNER), substratePrivate), true);
    assert.equal(ctxMayReadDtu(ctxFor(STRANGER), substratePrivate), false);
  });

  it("a view grantee can read but not update; an edit grantee can update but not delete", () => {
    assert.equal(ctxMayReadDtu(ctxFor(VIEWER), substratePrivate), true);
    assert.equal(ctxMayReadDtu(ctxFor(EDITOR), substratePrivate), true);
    assert.notEqual(dtuMutationDenial(substratePrivate, ctxFor(VIEWER), { verb: "update" }), null);
    assert.equal(dtuMutationDenial(substratePrivate, ctxFor(EDITOR), { verb: "update" }), null);
    assert.notEqual(dtuMutationDenial(substratePrivate, ctxFor(EDITOR), { verb: "delete" }), null);
    assert.notEqual(dtuMutationDenial(substratePrivate, ctxFor(STRANGER), { verb: "update" }), null);
  });

  it("a grant never resurrects an internal-visibility DTU", async () => {
    const r = await call(OWNER, "dtu-grant", { dtuId: "dtu_internal", granteeId: VIEWER, level: "view" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(ctxMayReadDtu(ctxFor(VIEWER), substrateInternal), false);
  });

  it("revoke ends read and edit immediately; a second revoke is a sentence", async () => {
    const r = await call(OWNER, "dtu-revoke", { dtuId: DTU, granteeId: EDITOR });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(ctxMayReadDtu(ctxFor(EDITOR), substratePrivate), false);
    assert.notEqual(dtuMutationDenial(substratePrivate, ctxFor(EDITOR), { verb: "update" }), null);
    const again = await call(OWNER, "dtu-revoke", { dtuId: DTU, granteeId: EDITOR });
    assert.equal(again.error, "That person has no access to revoke.");
    // The viewer's grant is untouched by the editor's revoke.
    assert.equal(ctxMayReadDtu(ctxFor(VIEWER), substratePrivate), true);
  });

  it("the media byte gate admits a grantee — the stream URL is a grant surface", () => {
    const media = { id: DTU, privacy: "private", author: OWNER };
    const state = globalThis._concordSTATE;
    assert.equal(canAccessMediaDTU(state, media, OWNER).allowed, true);
    assert.equal(canAccessMediaDTU(state, media, VIEWER).allowed, true);
    // The editor's grant was revoked above; the stranger never had one.
    assert.equal(canAccessMediaDTU(state, media, EDITOR).allowed, false);
    assert.equal(canAccessMediaDTU(state, media, STRANGER).allowed, false);
    assert.equal(canAccessMediaDTU(state, media, null).allowed, false);
  });

  it("revoking the viewer closes the media byte gate again (Board §8)", async () => {
    const media = { id: DTU, privacy: "private", author: OWNER };
    const state = globalThis._concordSTATE;
    const r = await call(OWNER, "dtu-revoke", { dtuId: DTU, granteeId: VIEWER });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(canAccessMediaDTU(state, media, VIEWER).allowed, false);
    assert.equal(ctxMayReadDtu(ctxFor(VIEWER), substratePrivate), false);
  });
});
