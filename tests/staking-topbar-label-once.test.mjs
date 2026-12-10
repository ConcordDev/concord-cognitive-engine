// FIX-staking-001 (SPLIT leg) pin: the top bar must list Staking once.
// Review 3's proof (live 47484886bd) found a standalone current-lens
// "Staking" label plus the highlighted Staking item in the Finance
// workspace pill. The Finance destination absorbs staking, so the
// workspace pill already names it; the standalone label must yield.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layout = readFileSync(
  path.join(REPO, "concord-frontend/app/lenses/layout.tsx"),
  "utf8",
);
const destinations = readFileSync(
  path.join(REPO, "concord-frontend/lib/destinations.ts"),
  "utf8",
);

test("staking rides the Finance workspace pill", () => {
  assert.match(destinations, /id: 'finance'[\s\S]*absorbs: \[[^\]]*'staking'/);
});

test("standalone lens label yields when a workspace pill renders", () => {
  assert.match(layout, /const hasWorkspaceNav =/);
  assert.match(layout, /getDestinationForLens\(slug\) != null/);
  assert.match(layout, /\{!hasWorkspaceNav && <span className="hidden flex-shrink-0 text-\[13px\] text-zinc-500 sm:inline">\{label\}<\/span>\}/);
});
