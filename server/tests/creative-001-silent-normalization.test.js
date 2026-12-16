// Pin: FIX-creative-001 — silent normalization legs.
// (1) Board titles: the FE contract says "200 characters or fewer", but the
//     server cleaned titles to 120 — a 150-char title was silently stored
//     at 120. Fixed: board-create / board-rename / board-from-template
//     clean to 200.
// (2) Call sheets: dayNumber 0 passed the input schema (num>=0) and the
//     handler silently coerced it to 1 via Math.max. Fixed: the schema
//     rule is int>=1 (refused by name upstream) and the handler stores
//     the day it was given.
// Lives in server/tests/; against base bytes legs 1 and 2 fail.
import { test } from "node:test";
import assert from "node:assert/strict";

const { default: registerCreativeActions } = await import("../domains/creative.js");
const { lensInputSpec } = await import("../lib/lens-input-schemas.js");

const actions = new Map();
registerCreativeActions((domain, action, fn) => actions.set(`${domain}:${action}`, fn));
globalThis._concordSTATE = {};
const ctx = { actor: { userId: "pin-user" } };
const run = (action, params) => actions.get(`creative:${action}`)(ctx, null, params);

test("board-create keeps a 150-char title whole", async () => {
  const r = await run("board-create", { title: "C".repeat(150) });
  assert.equal(r.ok, true);
  assert.equal(r.result.board.title.length, 150);
});

test("board-create caps a 250-char title at the stated 200", async () => {
  const r = await run("board-create", { title: "D".repeat(250) });
  assert.equal(r.ok, true);
  assert.equal(r.result.board.title.length, 200);
});

test("board-rename keeps a 150-char title whole", async () => {
  const c = await run("board-create", { title: "short" });
  const r = await run("board-rename", { id: c.result.board.id, title: "E".repeat(150) });
  assert.equal(r.ok, true);
  assert.equal(r.result.board.title.length, 150);
});

test("callsheet-create stores the day it was given", async () => {
  const r = await run("callsheet-create", { project: "Pin Project", dayNumber: 3 });
  assert.equal(r.ok, true);
  assert.equal(r.result.sheet.dayNumber, 3);
});

test("callsheet-create input spec refuses dayNumber below 1 by rule", () => {
  const spec = lensInputSpec("creative", "callsheet-create");
  assert.ok(spec, "spec exists");
  const rule = spec.paramSchema?.dayNumber || spec.dayNumber || spec.fields?.dayNumber;
  assert.ok(rule, `dayNumber rule present in ${JSON.stringify(spec).slice(0, 200)}`);
  assert.equal(rule.min, 1);
  assert.equal(rule.type, "int");
});
