import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createSocialSafetyStore, SAFETY_TUNING } from "../../server/lib/concordia-social-safety.js";
import { REPORT_CATEGORIES } from "../../server/lib/content-moderation.js";
// In-memory TEST store (labelled); persistence adapter is caller's DB.
describe("MA-08 in-world report/block/mute", () => {
  it("report recorded pending with real categories; no outcome claimed; rate-limited", () => {
    const s = createSocialSafetyStore();
    const r = s.report({ reporterId: "u1", targetId: "u2",
      category: "harassment", detail: "TEST detail", nowMs: 0 });
    assert.equal(r.ok, true); assert.equal(r.report.status, "pending");
    assert.ok(REPORT_CATEGORIES.includes(r.report.category));
    assert.equal(s.report({reporterId:"u1",targetId:"u2",category:"bogus",nowMs:0}).reason,"unknown-category");
    assert.equal(s.report({reporterId:"u1",targetId:"u1",category:"spam",nowMs:0}).reason,"self-report");
    for (let i = 1; i < SAFETY_TUNING.maxReportsPerHour; i++)
      s.report({ reporterId: "u1", targetId: "u2", category: "spam", nowMs: i });
    assert.equal(s.report({reporterId:"u1",targetId:"u2",category:"spam",nowMs:999}).reason,"report-rate-limited");
    // window slides: an hour later reporting works again
    assert.equal(s.report({reporterId:"u1",targetId:"u2",category:"spam",nowMs:3600_001}).ok,true);
  });
  it("block enforces chat+presence; mute (local+server) silences chat only; unblock/unmute", () => {
    const s = createSocialSafetyStore();
    s.block({ userId: "u1", targetId: "b1" });
    s.mute({ userId: "u1", targetId: "m1", scope: "local" });
    s.mute({ userId: "u1", targetId: "m2", scope: "server" });
    const chat = [{senderId:"b1",text:"x"},{senderId:"m1",text:"x"},
      {senderId:"m2",text:"x"},{senderId:"ok",text:"hi"}];
    assert.deepEqual(s.filterChat("u1", chat).map((m)=>m.senderId), ["ok"]);
    const presence = [{userId:"b1"},{userId:"m1"},{userId:"ok"}];
    assert.deepEqual(s.filterPresence("u1", presence).map((p)=>p.userId), ["m1","ok"]);
    assert.deepEqual(s.mutedFor("u1").map((m)=>m.scope).sort(), ["local","server"]);
    // other users unaffected
    assert.equal(s.filterChat("u9", chat).length, 4);
    s.unblock({ userId: "u1", targetId: "b1" });
    s.unmute({ userId: "u1", targetId: "m1", scope: "local" });
    assert.deepEqual(s.filterChat("u1", chat).map((m)=>m.senderId), ["b1","m1","ok"]);
    assert.equal(s.block({userId:"u1",targetId:"u1"}).reason,"self-block");
    assert.equal(SAFETY_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ SocialReportBlockMute, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.social\.reportBlockMute': false/);
  });
});
