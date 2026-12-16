// FIX-integrations-001 (Delete leg) — the webhook row's Delete control was
// inert: it POSTed deactivate (row stays listed, nothing renders the change),
// the toggle read `enabled` off records that carry `active` and wrote to a
// second webhook store, and DELETE /api/webhooks/:id ran a macro against
// that second store while the panel lists from STATE._webhooks. The cure
// wires Delete + toggle to the listed store, owner-checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../emergent/public-api.js";

function freshState() { return {}; }
function register(state, ownerId) {
  const r = api.registerWebhook(state, { url: "https://example.com/hook", events: ["dtu:created"], name: "Probe", ownerId });
  assert.equal(r.ok, true);
  return r.webhook.id;
}

test("deleteWebhook removes the record from the listed store", () => {
  const state = freshState();
  const id = register(state, "user-a");
  const r = api.deleteWebhook(state, id, "user-a");
  assert.equal(r.ok, true);
  assert.equal(api.listWebhooks(state, "user-a").total, 0);
});

test("deleteWebhook refuses another owner's webhook and leaves it intact", () => {
  const state = freshState();
  const id = register(state, "user-a");
  const r = api.deleteWebhook(state, id, "user-b");
  assert.equal(r.ok, false);
  assert.equal(api.listWebhooks(state, "user-a").total, 1);
});

test("toggleWebhook flips active both ways", () => {
  assert.equal(typeof api.toggleWebhook, "function");
  const state = freshState();
  const id = register(state, "user-a");
  const off = api.toggleWebhook(state, id, "user-a");
  assert.equal(off.ok, true);
  assert.equal(off.active, false);
  const on = api.toggleWebhook(state, id, "user-a");
  assert.equal(on.active, true);
  assert.equal(api.listWebhooks(state, "user-a").webhooks[0].active, true);
});

test("toggleWebhook refuses another owner's webhook", () => {
  const state = freshState();
  const id = register(state, "user-a");
  const r = api.toggleWebhook(state, id, "user-b");
  assert.equal(r.ok, false);
  assert.equal(api.listWebhooks(state, "user-a").webhooks[0].active, true);
});

test("deleteWebhook refuses a missing owner (fail closed)", () => {
  const state = freshState();
  const id = register(state, "user-a");
  const r = api.deleteWebhook(state, id, null);
  assert.equal(r.ok, false);
  assert.equal(api.listWebhooks(state, "user-a").total, 1);
});

test("toggleWebhook refuses a missing owner (fail closed)", () => {
  const state = freshState();
  const id = register(state, "user-a");
  const r = api.toggleWebhook(state, id, undefined);
  assert.equal(r.ok, false);
  assert.equal(api.listWebhooks(state, "user-a").webhooks[0].active, true);
});
