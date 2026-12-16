// FIX-integrations-001 (re-walk legs) pin: a created webhook's row
// mis-rendered ("undefined" heading, "undefined triggers") and the
// lens stat read 0. At source: registerWebhook dropped the name the
// form sends and the record carried no triggerCount, while the panel
// renders wh.name / wh.triggerCount; and the page's stat + tab badge
// read webhooks.count, a field the list envelope does not carry (it
// carries total). The registration itself persists (live probe: a UI
// create returns on a fresh GET with total 1 and renders after a cold
// reload) — these legs are the record shape and the count field.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerWebhook, listWebhooks, dispatchWebhookEvent } from "../emergent/public-api.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PANEL = fs.readFileSync(path.join(here, "..", "..", "concord-frontend", "components", "integrations", "WebhooksPanel.tsx"), "utf8");
const PAGE = fs.readFileSync(path.join(here, "..", "..", "concord-frontend", "app", "lenses", "integrations", "page.tsx"), "utf8");

describe("integrations-001 re-walk legs: record shape + count field", () => {
  test("a registered webhook keeps the name the form sends", () => {
    const STATE = {};
    const r = registerWebhook(STATE, { url: "https://example.com/hook", events: ["dtu:created"], name: "My Hook", ownerId: "u1" });
    assert.equal(r.ok, true);
    assert.equal(r.webhook.name, "My Hook");
    const list = listWebhooks(STATE, "u1");
    assert.equal(list.total, 1);
    assert.equal(list.webhooks[0].name, "My Hook");
  });

  test("the record carries a trigger count that dispatch increments", () => {
    const STATE = {};
    registerWebhook(STATE, { url: "https://example.com/hook", events: ["dtu:created"], name: "My Hook", ownerId: "u1" });
    assert.equal(listWebhooks(STATE, "u1").webhooks[0].triggerCount, 0);
    dispatchWebhookEvent(STATE, "dtu:created", { id: "d1" });
    assert.equal(listWebhooks(STATE, "u1").webhooks[0].triggerCount, 1);
  });

  test("the panel heading falls back to the URL when no name exists", () => {
    assert.ok(/wh\.name\s*\|\|\s*wh\.url/.test(PANEL), "heading must fall back to the URL");
  });

  test("the page reads the envelope's real count field", () => {
    assert.ok(!PAGE.includes("webhooks?.count"), "the envelope has no count field");
    assert.ok(PAGE.includes("webhooks?.total"), "the stat must read total");
  });
});
