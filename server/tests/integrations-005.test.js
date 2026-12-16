// FIX-integrations-005 pin (narrowed leg): the Create Webhook dialog — the
// integrations lens's only modal — must close on Escape. B4's filing: the
// focus trap holds, but Escape does not close the dialog; the modal had no
// key handling at all (Cancel was the only exit).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PANEL = path.join(here, "..", "..", "concord-frontend", "components", "integrations", "WebhooksPanel.tsx");
const panel = fs.readFileSync(PANEL, "utf8");
const modal = panel.slice(panel.indexOf("function CreateWebhookModal"), panel.indexOf("export default function WebhooksPanel"));

describe("integrations-005: Escape closes the Create Webhook dialog", () => {
  test("the modal registers a keydown listener while it is open", () => {
    assert.ok(modal.includes("CreateWebhookModal"), "the modal source must be readable");
    assert.ok(/addEventListener\(\s*['"]keydown['"]/.test(modal), "the modal must listen for keydown");
    assert.ok(/removeEventListener\(\s*['"]keydown['"]/.test(modal), "the listener must be removed on unmount");
  });

  test("the Escape key calls the modal's close handler", () => {
    assert.ok(/['"]Escape['"]/.test(modal), "the handler must name the Escape key");
    assert.ok(/Escape[\s\S]{0,120}onClose\(\)/.test(modal) || /onClose\(\)[\s\S]{0,120}Escape/.test(modal),
      "Escape must reach onClose");
  });

  test("the existing exits still stand (Cancel button)", () => {
    assert.ok(modal.includes("onClick={onClose}"), "the Cancel exit must remain");
  });
});
