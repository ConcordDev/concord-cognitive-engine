// FIX-lattice-004 pin: both Ask answers called Lattice "Concord's
// coherence monitor — a system-health dashboard" rather than this brain
// self-training lens (Review 3 FAILING, dossier 7199, live 95687a6b, run
// 2026-12-06 05:41–05:43 ET; defect class: vocabulary-misleading). The
// cause: buildLensFactsBlock('lattice') found no provider in
// lensAccountFacts.ts, returned an empty block, and the model answered
// from the bare label plus the lens's system-category/drift-monitor
// vocabulary. The cure adds a 'lattice' provider mirroring the surface's
// own calls — corpus stats, the viewer's own consent, per-brain stats,
// active models, drift alerts — with the rule that Lattice is Concord's
// brain self-training lens and must never be described as a coherence
// monitor or a system-health dashboard.
// Assembly ordering: this stage file is cut from the frontier-009-fixed
// copy of lensAccountFacts.ts and contains BOTH providers. Apply it
// AFTER the frontier-009 stage copy for this file; do NOT apply the
// frontier stage copy after it or the lattice provider is lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const facts = readFileSync(
  path.join(root, "concord-frontend/components/chat/lensAccountFacts.ts"),
  "utf8",
);

test("a lattice provider exists and reads the surface's own calls", () => {
  assert.match(facts, /async function fetchLatticeFacts\(\): Promise<LensFactsResult> \{/);
  assert.match(facts, /api\.get\('\/api\/lattice\/corpus\/stats'\)/);
  assert.match(facts, /api\.get\('\/api\/lattice\/corpus\/mine'\)/);
  assert.match(facts, /api\.get\('\/api\/brains\/stats'\)/);
  assert.match(facts, /api\.get\('\/api\/brains\/active'\)/);
  assert.match(facts, /api\.get\('\/api\/lattice\/drift-alerts\?limit=60'\)/);
});

test("the provider is registered for the lattice domain", () => {
  assert.match(facts, /lattice: fetchLatticeFacts,/);
});

test("the rule names Lattice as the brain self-training lens", () => {
  const start = facts.indexOf("async function fetchLatticeFacts");
  assert.notEqual(start, -1);
  const body = facts.slice(start, facts.indexOf("const PROVIDERS", start));
  assert.match(body, /Lattice is Concord\\'s brain self-training lens/);
  assert.match(body, /Never describe it as a coherence monitor, a system-health dashboard/);
});

test("the corpus totals are named platform-wide, never the viewer's own", () => {
  const start = facts.indexOf("async function fetchLatticeFacts");
  assert.notEqual(start, -1);
  const body = facts.slice(start, facts.indexOf("const PROVIDERS", start));
  assert.match(body, /platform-wide across every creator on this instance, not just your DTUs/);
  assert.match(body, /Your own consent state/);
});

test("present zeroes stay facts and failures are named unreadable", () => {
  const start = facts.indexOf("async function fetchLatticeFacts");
  assert.notEqual(start, -1);
  const body = facts.slice(start, facts.indexOf("const PROVIDERS", start));
  assert.match(body, /no brains report corpus stats right now/);
  assert.match(body, /no active model right now/);
  assert.match(body, /no drift-monitor alerts right now/);
  assert.match(body, /unreadable\.push\('the consent corpus totals/);
  assert.match(body, /unreadable\.push\('your own consent state/);
});

test("the frontier provider survives in the same file", () => {
  assert.match(facts, /async function fetchConcordLinkFrontierFacts\(\): Promise<LensFactsResult> \{/);
  assert.match(facts, /'concord-link-frontier': fetchConcordLinkFrontierFacts,/);
});
