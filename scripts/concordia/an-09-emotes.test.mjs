import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createEmoteService, EMOTE_CLIPS, EMOTE_GAPS }
  from "../../server/lib/concordia-emotes.js";
import { createSocialSafetyStore }
  from "../../server/lib/concordia-social-safety.js";
const clips = JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"));
describe("AN-09 social/emotes", () => {
  it("every mapped clip is a real row of the 110-clip manifest; gaps have none", () => {
    assert.equal(clips.count, 110);
    const names = new Set(clips.rows.map((r) => r.name));
    for (const [emote, clip] of Object.entries(EMOTE_CLIPS))
      assert.ok(names.has(clip), `${emote} -> ${clip} not in manifest`);
    for (const gap of EMOTE_GAPS) assert.ok(!(gap in EMOTE_CLIPS));
    const svc = createEmoteService();
    assert.equal(svc.perform({ userId: "u", emote: "hug" }).reason,
      "emote-gap-no-clip");
    assert.equal(svc.perform({ userId: "u", emote: "wave", nowMs: 0 }).clip,
      "Waving_Gesture.fbx");
  });
  it("cooldown enforced; MA-08 block/mute filters recipients", () => {
    const svc = createEmoteService();
    assert.equal(svc.perform({ userId: "u", emote: "clap", nowMs: 1000 }).ok, true);
    const again = svc.perform({ userId: "u", emote: "clap", nowMs: 1500 });
    assert.equal(again.reason, "emote-cooldown");
    assert.equal(again.retryAfterMs, 1500);
    assert.equal(svc.perform({ userId: "u", emote: "clap", nowMs: 3000 }).ok, true);
    const safety = createSocialSafetyStore();
    safety.block({ userId: "bob", targetId: "u" });
    safety.mute({ userId: "cat", targetId: "u" });
    const out = svc.deliverTo({ senderId: "u",
      recipientIds: ["bob", "cat", "dan"], safetyStore: safety });
    assert.deepEqual(out.delivered, ["dan"]);
    assert.deepEqual(out.filtered.sort(), ["bob", "cat"]);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimEmotes, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.anim\.emotes': false/);
  });
});
