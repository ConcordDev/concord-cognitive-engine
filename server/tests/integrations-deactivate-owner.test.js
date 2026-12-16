// Follow-on to FIX-integrations-001 (Delete leg, PR #2864): POST
// /api/webhooks/:id/deactivate carried no owner check — any authed caller
// could deactivate any webhook by id. The cure adds the same owner guard
// the delete/toggle routes carry.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../emergent/public-api.js";

function register(state, ownerId) {
  const r = api.registerWebhook(state, { url: "https://example.com/hook", events: ["dtu:created"], name: "Probe", ownerId });
  assert.equal(r.ok, true);
  return r.webhook.id;
}

test("deactivateWebhook refuses another owner's webhook and leaves it active", () => {
  const state = {};
  const id = register(state, "user-a");
  const r = api.deactivateWebhook(state, id, "user-b");
  assert.equal(r.ok, false);
  assert.equal(api.listWebhooks(state, "user-a").webhooks[0].active, true);
});

test("deactivateWebhook still deactivates the owner's webhook", () => {
  const state = {};
  const id = register(state, "user-a");
  const r = api.deactivateWebhook(state, id, "user-a");
  assert.equal(r.ok, true);
  assert.equal(api.listWebhooks(state, "user-a").webhooks[0].active, false);
});

test("deactivateWebhook refuses a missing owner (fail closed)", () => {
  const state = {};
  const id = register(state, "user-a");
  const r = api.deactivateWebhook(state, id, null);
  assert.equal(r.ok, false);
  assert.equal(api.listWebhooks(state, "user-a").webhooks[0].active, true);
});
