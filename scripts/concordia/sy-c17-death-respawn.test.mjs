import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createDeathFlow, claimDeath, confirmDeath, respawnPlayer,
  deathPresentation } from "../../server/lib/concordia-death-respawn.js";
const player = { id: "p1", worldId: "tunya", x: 1, y: 2, z: 3, xp: 1000,
  faction: "watch", factionRep: { watch: 50 } };
describe("SY-C17 death & respawn", () => {
  it("claim alone does not kill or penalize; respawn refused pre-confirm", () => {
    const f = createDeathFlow();
    claimDeath(f, { cause: "combat" });
    assert.equal(f.penalty, null);
    assert.equal(respawnPlayer(f).ok, false);
  });
  it("server confirmation applies existing penalty once (10% XP, rep)", () => {
    const f = createDeathFlow(); claimDeath(f, {});
    const r = confirmDeath(f, { player, killer: { id: "k1" }, serverHp: 0 });
    assert.equal(r.ok, true);
    assert.equal(r.penalty.xpLost, 100); // death-respawn-flow 10%
    assert.equal(r.penalty.repLost, 5);
    assert.equal(r.penalty.sparksCharged, 0);
    assert.equal(r.penalty.ccCharged, 0);
    const replay = confirmDeath(f, { player, killer: { id: "k1" },
      serverHp: 0 });
    assert.equal(replay.duplicate, true);
    assert.equal(replay.penalty.xpLost, 100); // not double-applied
  });
  it("hub death refused by existing rule", () => {
    const f = createDeathFlow();
    const r = confirmDeath(f, { player: { ...player,
      worldId: "concordia-hub" }, serverHp: 0 });
    assert.equal(r.ok, false); assert.match(r.reason, /hub-refusal/);
    assert.equal(f.penalty, null);
  });
  it("mature presentation gated, no-gore default, court suppressed", () => {
    const f = createDeathFlow();
    assert.equal(deathPresentation(f, {}).presentation, "fade");
    assert.equal(deathPresentation(f, { zone: "court",
      account: { adult_attested: true }, stored: { gore: "full" },
      matureFlagOn: true, corpsesFlagOn: true }).presentation, "fade");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureDeathRespawn, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature\.deathRespawn': false/);
  });
});
