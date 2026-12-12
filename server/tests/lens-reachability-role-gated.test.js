// Pins scripts/audit/gates/lens-reachability.mjs#classifyLensReachability in
// both directions: a role-gated (sovereign) lens is reachable when the palette
// shows it to admins, but an orphan, a stranded lens, or a role-gated lens
// hidden even from admins still fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyLensReachability } from "../../scripts/audit/gates/lens-reachability.mjs";

const base = (over = {}) => ({
  palette: ["notes"], sidebar: ["chat"], absorbed: [], all: ["notes", "chat", "admin", "hidden"],
  paths: [], adminPalette: ["notes", "admin"], roleGated: ["admin"], ...over,
});

test("role-gated lens shown to admins is reachable", () => {
  const { violations, roleGatedReachable } = classifyLensReachability(["notes", "chat", "admin"], base(), new Set());
  assert.deepEqual(violations, []);
  assert.deepEqual(roleGatedReachable, ["admin"]);
});

test("role-gated lens hidden even from admins is stranded", () => {
  const { violations } = classifyLensReachability(["admin"], base({ adminPalette: ["notes"] }), new Set());
  assert.deepEqual(violations.map((v) => [v.kind, v.lens]), [["stranded", "admin"]]);
});

test("admin palette does not rescue a lens that is not role-gated", () => {
  const { violations } = classifyLensReachability(["hidden"], base({ adminPalette: ["hidden"] }), new Set());
  assert.deepEqual(violations.map((v) => [v.kind, v.lens]), [["stranded", "hidden"]]);
});

test("a dir with no registry entry is an orphan", () => {
  const { violations } = classifyLensReachability(["ghost"], base(), new Set());
  assert.deepEqual(violations.map((v) => [v.kind, v.lens]), [["orphan", "ghost"]]);
});

test("without roleGated data the old behaviour holds (admin stranded)", () => {
  const { violations } = classifyLensReachability(["admin"], base({ roleGated: undefined, adminPalette: undefined }), new Set());
  assert.deepEqual(violations.map((v) => v.lens), ["admin"]);
});
