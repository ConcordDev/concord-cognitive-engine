// A cook shares their shopping list with other Concord accounts: members read
// the owner's list, tick it for everyone, and can leave; nobody else can read it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

function addUser(ctx, username) {
  const id = ctx.actor.userId;
  const cols = ctx.db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
  const row = { id, username, email: `${username}@example.test`, password_hash: "x", role: "member", created_at: new Date().toISOString(), is_active: 1 };
  const use = Object.keys(row).filter((k) => cols.includes(k));
  ctx.db.prepare(`INSERT OR IGNORE INTO users (${use.join(",")}) VALUES (${use.map(() => "?").join(",")})`).run(...use.map((k) => row[k]));
}
const soup = { title: "TEST Share Soup", servings: 2, slot: "Dinner", ingredients: [{ item: "carrot", qty: 3, unit: "" }, { item: "onion", qty: 1, unit: "" }], steps: ["Boil."] };
const run = (ctx, action, params = {}) => lensRun("food", action, { params }, ctx);

async function household(tag) {
  const owner = await depthCtx(`share-owner-${tag}`); const mate = await depthCtx(`share-mate-${tag}`); const other = await depthCtx(`share-other-${tag}`);
  const names = [`own${tag}`, `mate${tag}`, `oth${tag}`];
  addUser(owner, names[0]); addUser(mate, names[1]); addUser(other, names[2]);
  const r = (await run(owner, "recipe-add", soup)).result.recipe;
  await run(owner, "meal-plan-set", { date: "2027-02-01", slot: "Dinner", recipeId: r.id, servings: 2 });
  return { owner, mate, other, names };
}
const range = { startDate: "2027-02-01", days: 1 };

test("a member reads the owner's list and ticks it for both; a stranger can't read or tick it", async () => {
  const { owner, mate, other, names } = await household("a");
  const add = await run(owner, "shopping-share-add", { username: names[1].toUpperCase() });
  assert.equal(add.ok, true);
  assert.deepEqual(add.result.members.map((m) => m.username), [names[1]]);
  const st = await run(mate, "shopping-share-status");
  assert.deepEqual(st.result.sharedWithMe, [{ ownerId: owner.actor.userId, ownerName: names[0] }]);
  const theirs = await run(mate, "shopping-list-grouped", { ...range, ownerId: owner.actor.userId });
  assert.equal(theirs.ok, true);
  assert.equal(theirs.result.ownerName, names[0]);
  assert.equal(theirs.result.totalItems, 2);
  const carrot = theirs.result.byAisle.flatMap((a) => a.items).find((i) => i.name === "carrot");
  assert.equal((await run(mate, "shopping-tick", { ownerId: owner.actor.userId, key: carrot.key })).ok, true);
  const mine = await run(owner, "shopping-list-grouped", range);
  assert.equal(mine.result.byAisle.flatMap((a) => a.items).find((i) => i.name === "carrot").got, true);
  // a stranger
  const no = await run(other, "shopping-list-grouped", { ...range, ownerId: owner.actor.userId });
  assert.equal(no.ok, false); assert.equal(no.error, "not_shared_with_you");
  assert.equal((await run(other, "shopping-tick", { ownerId: owner.actor.userId, key: carrot.key })).error, "not_shared_with_you");
  // the member's own list is still their own (empty)
  assert.equal((await run(mate, "shopping-list-grouped", range)).result.totalItems, 0);
});

test("refusals: unknown name, yourself, a member removing someone else; leaving ends access", async () => {
  const { owner, mate, other, names } = await household("b");
  assert.equal((await run(owner, "shopping-share-add", { username: "nobody-here-xyz" })).error, "user_not_found");
  assert.equal((await run(owner, "shopping-share-add", { username: names[0] })).error, "cannot_share_with_self");
  assert.equal((await run(owner, "shopping-share-add", {})).error, "username_required");
  await run(owner, "shopping-share-add", { username: names[1] });
  await run(owner, "shopping-share-add", { username: names[2] });
  const again = await run(owner, "shopping-share-add", { username: names[1] });
  assert.equal(again.result.already, true);
  assert.equal(again.result.members.length, 2);
  assert.equal((await run(mate, "shopping-share-remove", { ownerId: owner.actor.userId, userId: other.actor.userId })).error, "forbidden");
  const left = await run(mate, "shopping-share-remove", { ownerId: owner.actor.userId });
  assert.equal(left.ok, true); assert.equal(left.result.left, true);
  assert.equal((await run(mate, "shopping-list-grouped", { ...range, ownerId: owner.actor.userId })).error, "not_shared_with_you");
  const kicked = await run(owner, "shopping-share-remove", { userId: other.actor.userId });
  assert.deepEqual(kicked.result.members, []);
});
