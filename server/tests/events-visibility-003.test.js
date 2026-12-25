// FIX-events-003 — events record an intended visibility, and a private
// event's public page cannot be published. Before: event-create stored
// no visibility at all, so the planner offered no public/private
// control and nothing recorded the owner's intent; the only public
// surface (the published page) is now gated on that recorded intent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const domain = readFileSync(join(root, "server", "domains", "events.js"), "utf8");

test("event-create stores a validated visibility, defaulting to private", () => {
  const i = domain.indexOf('registerLensAction("events", "event-create"');
  const block = domain.slice(i, i + 1500);
  assert.match(block, /\["public", "private"\]\.includes\(params\.visibility\) \? params\.visibility : "private"/);
});

test("event-update can change visibility; publish-page refuses a private event", () => {
  assert.match(domain, /params\.visibility != null && \["public", "private"\]\.includes\(params\.visibility\)\) event\.visibility = params\.visibility/);
  const i = domain.indexOf('registerLensAction("events", "publish-page"');
  const block = domain.slice(i, i + 1200);
  assert.match(block, /set its visibility to Public before publishing/);
});

test("the screen keeps an event private until its page is published", async () => {
  const { default: register } = await import("../domains/events.js"), acts = new Map(), was = globalThis._concordSTATE;
  globalThis._concordSTATE = {}; register((_d, n, f) => acts.set(n, f));
  const run = async (n, p) => (await acts.get(n)({ actor: { userId: "ana" } }, { data: {} }, p)).result, seen = async (id) => (await run("event-list", {})).events.find((e) => e.id === id).visibility;
  try {
    const { event } = await run("box-event-save", { name: "Tea", day: "2099-01-01" }); assert.equal(await seen(event.id), "private");
    await run("box-publish", { eventId: event.id }); assert.equal(await seen(event.id), "public");
    await run("box-publish", { eventId: event.id, off: true }); assert.equal(await seen(event.id), "private");
  } finally { globalThis._concordSTATE = was; }
});
