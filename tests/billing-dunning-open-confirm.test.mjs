// FIX-billing-010 (SPLIT leg) pin: dunning Open case must require a
// subscription link and arm a confirmation before creating the case.
// Review 3's proof (live 47484886bd) found Open case executing
// immediately with no confirmation, unlinked and linked alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(
  path.join(REPO, "concord-frontend/components/billing/SubscriptionBillingSuite.tsx"),
  "utf8",
);
const panel = src.slice(src.indexOf("function DunningPanel"), src.indexOf("// ──", src.indexOf("function DunningPanel") + 10));

test("open case refuses without a subscription link", () => {
  assert.match(panel, /if \(!openSubId\)/);
  assert.match(panel, /needs its subscription link/);
  assert.match(panel, /\{openErr && <p role="alert"/);
  assert.doesNotMatch(panel, /— unlinked —/);
});

test("open case arms a confirmation before creating", () => {
  assert.match(panel, /if \(!confirmOpen\) \{ setOpenErr\(null\); setConfirmOpen\(true\); return; \}/);
  assert.match(panel, /Confirm open case/);
  assert.match(panel, /starts the retry schedule/);
  assert.match(panel, /subscriptionId: openSubId/);
  assert.doesNotMatch(panel, /\.\.\.\(openSubId \? \{ subscriptionId: openSubId \} : \{\}\)/);
});
