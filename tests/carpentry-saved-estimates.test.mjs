// FIX-carpentry-001 pin: Build estimate must leave a saved estimate
// that is listed and reopenable after reload. Review 3's proof (live
// 5650762c28d3) computed totals in both methods but the probe name and
// lines did not survive a hard reload and no saved estimate was listed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const jobops = readFileSync(
  path.join(REPO, "concord-frontend/components/carpentry/JobOps.tsx"),
  "utf8",
);

test("saved estimates are listed from estimate-list", () => {
  assert.match(jobops, /const \[savedEstimates, setSavedEstimates\] = useState<TakeoffResult\[\]>\(\[\]\)/);
  assert.match(jobops, /const refreshSavedEstimates = useCallback\(async \(\) => \{[\s\S]*run<\{ estimates\?: TakeoffResult\[\] \}>\('estimate-list', \{\}\)[\s\S]*setSavedEstimates\(list\)/);
  assert.match(jobops, /Saved estimates/);
  assert.match(jobops, /savedEstimates\.map\(\(e\) => \(/);
});

test("reopening a saved estimate restores the form and result", () => {
  assert.match(jobops, /const hydrateEstimate = useCallback\(\(e: TakeoffResult\) => \{[\s\S]*setProjectName\(e\.projectName \|\| ''\)[\s\S]*setItems\(/);
  assert.match(jobops, /setLaborHours\(e\.laborHours != null \? String\(e\.laborHours\) : ''\)/);
  assert.match(jobops, /onClick=\{\(\) => hydrateEstimate\(e\)\}/);
  assert.match(jobops, /if \(!cancelled && latest\) hydrateEstimate\(latest\)/);
});

test("building an estimate refreshes the saved list", () => {
  assert.match(jobops, /if \(r\.ok\) \{ setResult\(r\.result\); if \(r\.result\) onEstimate\(r\.result\); await refreshSavedEstimates\(\); \}/);
});
