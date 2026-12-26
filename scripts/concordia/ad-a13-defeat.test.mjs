import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createDefeatState, claimDefeat, serverConfirmDefeat, respawn,
  validateAnchor } from "../../server/lib/concordia-defeat.js";
describe("AD-A13 defeat (server-confirmed)", () => {
  it("client claim never defeats; server hp confirms or refutes", () => {
    const s = createDefeatState();
    assert.equal(claimDefeat(s, { cause: "TEST-fall" }).phase, "defeat-pending");
    assert.equal(respawn(s).reason, "not-defeated");
    assert.equal(serverConfirmDefeat(s, {}).reason, "no-server-confirmation");
    assert.equal(s.phase, "defeat-pending");
    const refuted = serverConfirmDefeat(s, { serverHp: 12 });
    assert.deepEqual([refuted.phase, refuted.refuted], ["alive", true]);
    claimDefeat(s, {});
    const conf = serverConfirmDefeat(s, { serverHp: 0, confirmId: "TEST-c1" });
    assert.deepEqual([conf.phase, conf.confirmedBy], ["defeated", "server-hp"]);
    assert.equal(serverConfirmDefeat(s, { confirmId: "TEST-c1" }).already, true);
  });
  it("respawn anchor P0-23 shape; missing/corrupt = canon_spawn named", () => {
    assert.match(read("server/lib/concordia-player-state.js"), /canon_spawn/);
    const s = createDefeatState();
    claimDefeat(s, {}); serverConfirmDefeat(s, { confirmId: "TEST-c2" });
    const r = respawn(s, { anchor: { world_id: "fantasy", x: 10, y: 5, z: -3, yaw: 1 } });
    assert.deepEqual([r.ok, r.anchor.x, r.fallback], [true, 10, null]);
    claimDefeat(s, {}); serverConfirmDefeat(s, { serverHp: -1 });
    const r2 = respawn(s, { anchor: null });
    assert.deepEqual([r2.anchor, r2.fallback, r2.anchorReason],
      [null, "canon_spawn", "no_saved_state"]);
    assert.equal(validateAnchor({ world_id: "fantasy", x: 1e9, y: 0, z: 0 }).reason,
      "corrupt_state");
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestDefeat, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.defeat': false/);
  });
});
