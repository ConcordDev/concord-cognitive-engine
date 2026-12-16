// FIX-home-improvement-008 pin: merely opening the home-improvement lens
// must not record activity rows. The domain had no entry in
// LENS_ACTIVITY, so none of its reads were quiet — every panel load
// (project-list, dashboard, gallery-list, ...) wrote a feed row and the
// Activity Timeline filled with view-opens (B4: 7 entries, all view
// loads). The domain's reads and stateless calculators are now quiet;
// its writes still record, with objects where the call carries one.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { isQuietLensAction, lensActivityMessage } from "../lib/lens-activity-labels.js";

const D = "home-improvement";
const PAGE_LOAD_READS = [
  "project-list", "home-improvement-dashboard", "gallery-list", "board-list",
  "pro-list", "shopping-list", "inventory-list", "maintenance-list",
  "maintenance-seasonal", "feed", "gantt",
];
const CALCULATORS = ["projectEstimate", "roiCalculator", "permitCheck", "colorPalette"];

describe("home-improvement-008: view-opens record nothing", () => {
  test("every page-load read dispatch is quiet", () => {
    for (const a of PAGE_LOAD_READS) {
      assert.equal(isQuietLensAction(D, a, {}), true, `${a} must be quiet`);
    }
  });

  test("the stateless calculators are quiet (science-entry precedent)", () => {
    for (const a of CALCULATORS) {
      assert.equal(isQuietLensAction(D, a, {}), true, `${a} must be quiet`);
    }
  });

  test("writes still record, and a create names its object", () => {
    assert.equal(isQuietLensAction(D, "project-add", {}), false);
    assert.equal(isQuietLensAction(D, "project-delete", {}), false);
    const msg = lensActivityMessage(D, "project-add", { name: "Kitchen remodel" }, { project: { name: "Kitchen remodel" } }, null);
    assert.equal(msg, "project add: Kitchen remodel");
  });

  test("other domains' behaviour is unchanged", () => {
    assert.equal(isQuietLensAction("hvac", "load-list", {}), true);
    assert.equal(isQuietLensAction("hvac", "tech-add", {}), false);
    assert.equal(isQuietLensAction("science", "dataset-list", {}), true);
  });
});
