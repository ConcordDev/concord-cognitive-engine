// FIX-integrations-001 pin: webhook create must be possible as the form stands.
// B4's filing: the Create Webhook form prefilled the event "dtu.created" (dot
// form), which the server rejects ("Invalid event type: dtu.created") — the
// canonical events are colon-form (WEBHOOK_EVENTS in emergent/public-api.js) —
// and no valid event types were listed anywhere in the form.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerWebhook, WEBHOOK_EVENTS } from "../emergent/public-api.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PANEL = path.join(here, "..", "..", "concord-frontend", "components", "integrations", "WebhooksPanel.tsx");
const panel = fs.readFileSync(PANEL, "utf8");
const VALID = Object.values(WEBHOOK_EVENTS);
const create = (events) => registerWebhook({}, { url: "https://example.com/hook", events, ownerId: "u1" });

describe("integrations-001: webhook create as the form stands", () => {
  test("the server's canonical set is colon-form and rejects the old dotted default", () => {
    assert.ok(VALID.includes("dtu:created"));
    assert.equal(create(["dtu.created"]).ok, false);
    assert.equal(create(["dtu:created"]).ok, true);
  });

  test("the form's prefilled default event is one the server accepts", () => {
    const m = panel.match(/useState\(\{\s*name:\s*'',\s*url:\s*'',\s*events:\s*'([^']+)'/);
    assert.ok(m, "the create form's events default must be readable from the panel source");
    const r = create([m[1]]);
    assert.equal(r.ok, true, `the form's own default (${m[1]}) must register, got ${JSON.stringify(r)}`);
  });

  test("every valid event type is listed in the form and registers", () => {
    for (const ev of VALID) {
      assert.ok(panel.includes(ev), `the form must list the valid event type ${ev}`);
      assert.equal(create([ev]).ok, true, `${ev} must register`);
    }
  });
});
