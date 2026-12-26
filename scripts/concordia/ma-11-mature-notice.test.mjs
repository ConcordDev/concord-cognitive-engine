import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createNoticeState, shouldShowNotice, recordNoticeDecision, NOTICE_VERSION }
  from "../../server/lib/concordia-mature-notice.js";
describe("MA-11 first-launch mature notice", () => {
  it("shown once to eligible+flag-on; decline sticks, mature stays off", () => {
    const s = createNoticeState();
    const first = shouldShowNotice(s, { eligible: true, flagOn: true });
    assert.equal(first.show, true);
    assert.equal(first.notice.equalProminence, true);
    assert.deepEqual(first.notice.choices, ["accept", "decline"]);
    const dec = recordNoticeDecision(s, { decision: "declined" });
    assert.equal(dec.matureEnabled, false);
    const again = shouldShowNotice(s, { eligible: true, flagOn: true });
    assert.equal(again.show, false); assert.equal(again.reason, "already-decided");
    // persisted state rehydrates the decision (no re-prompt next launch)
    const restored = createNoticeState({ version: NOTICE_VERSION, decision: "declined", shownCount: 1 });
    assert.equal(shouldShowNotice(restored,{eligible:true,flagOn:true}).show,false);
  });
  it("ineligible / flag-off never see it; version bump re-shows once; bad decision refused", () => {
    const s = createNoticeState();
    assert.equal(shouldShowNotice(s,{eligible:false,flagOn:true}).reason,"not-eligible");
    assert.equal(shouldShowNotice(s,{eligible:true,flagOn:false}).reason,"cf.mature-off");
    recordNoticeDecision(s, { decision: "accepted" });
    assert.equal(shouldShowNotice(s,{eligible:true,flagOn:true,version:NOTICE_VERSION+1}).show,true);
    assert.equal(recordNoticeDecision(s,{decision:"maybe"}).ok,false);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureNotice, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.mature\.notice': false/);
  });
});
