import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSite, siteSections, slugify } from "../lib/local-business-site.js";
import registerLocalBusiness from "../domains/local-business.js";

function handlers() {
  const map = new Map();
  registerLocalBusiness((d, n, h) => map.set(`${d}.${n}`, h));
  return map;
}
const ctx = (userId) => ({ actor: { userId } });

test("normalize: kinds, slug, unsafe urls dropped, empties stay empty", () => {
  const r = normalizeSite({ name: "Sharp Cuts!", kind: "barber",
    bookingUrl: "javascript:alert(1)", phone: "555-0100" });
  assert.equal(r.ok, true);
  assert.equal(r.site.slug, "sharp-cuts");
  assert.equal(r.site.bookingUrl, "");
  assert.deepEqual(siteSections(r.site),
    { services: false, faqs: false, about: false, contact: true, booking: true });
  assert.equal(normalizeSite({}).ok, false);
  assert.equal(slugify("  A  B--C "), "a-b-c");
});

test("domain: owner-scoped save/get/remove, slug cannot be stolen", () => {
  globalThis._concordSTATE = {};
  const h = handlers();
  const save = h.get("local_business.save");
  assert.equal(save(ctx("anon"), null, { site: { name: "X" } }).ok, false);
  assert.equal(save(ctx("u1"), null, { site: { name: "Sharp Cuts", kind: "barber" } }).ok, true);
  assert.equal(save(ctx("u2"), null, { site: { name: "Sharp Cuts" } }).reason, "slug_taken");
  assert.equal(h.get("local_business.get")(ctx("u2"), null, { slug: "sharp-cuts" }).mine, false);
  assert.equal(h.get("local_business.remove")(ctx("u2"), null, { slug: "sharp-cuts" }).reason, "forbidden");
  assert.equal(h.get("local_business.mine")(ctx("u1"), null, {}).sites.length, 1);
  assert.equal(h.get("local_business.remove")(ctx("u1"), null, { slug: "sharp-cuts" }).ok, true);
});
