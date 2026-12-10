// FIX-concord-link-frontier-009 pin: Ask under this lens said it could
// not confirm the cross-world feed contents and that no royalty fields
// were returned, while both panels visibly show contents (Review 3 SPLIT
// via B3, live 708345fb0c, run 2026-12-05 17:33–17:37 ET). The chat
// builds its grounded facts from a per-domain provider map in
// lensAccountFacts.ts, and that map had NO concord-link-frontier
// provider — Ask got an empty facts block. The cure adds the provider,
// reading the SAME endpoints the CrossWorldFeed surface renders, verbatim.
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

function providerBody() {
  const start = facts.indexOf("FIX-concord-link-frontier-009");
  assert.notEqual(start, -1, "no FIX-concord-link-frontier-009 block");
  const end = facts.indexOf("const PROVIDERS", start);
  assert.notEqual(end, -1);
  return facts.slice(start, end);
}

test("the frontier lens has a facts provider in the map", () => {
  assert.match(facts, /'concord-link-frontier': fetchConcordLinkFrontierFacts/);
  assert.match(facts, /async function fetchConcordLinkFrontierFacts\(\): Promise<LensFactsResult>/);
});

test("the feed read mirrors the surface's own call verbatim", () => {
  const body = providerBody();
  assert.match(body, /fetch\('\/api\/cross-world\/feed\?limit=30&sinceMs=86400000', \{ credentials: 'omit' \}\)/);
  assert.match(body, /const events = Array\.isArray\(body\.events\) \? body\.events : \[\];/);
  assert.match(body, /const worlds = body\.worlds \|\| 0;/);
});

test("the royalty read mirrors the surface's own call verbatim", () => {
  const body = providerBody();
  assert.match(body, /fetch\('\/api\/cross-world\/royalty-flow\?limit=20&sinceMs=86400000', \{ credentials: 'include' \}\)/);
  assert.match(body, /const flows = Array\.isArray\(body\.flows\) \? body\.flows : \[\];/);
  assert.match(body, /const total = body\.totalRoyaltyCC \|\| 0;/);
});

test("the facts carry the feed contents and the royalty flows", () => {
  const body = providerBody();
  assert.match(body, /label: 'Cross-world feed'/);
  assert.match(body, /e\.summary/);
  assert.match(body, /label: 'Royalty flow'/);
  assert.match(body, /cites/);
  assert.match(body, /amountCC/);
});

test("a present zero stays a fact, never a decline", () => {
  const body = providerBody();
  // The empty-window value is built from the live 0 (total + count),
  // not from an unreadable entry — the feed fact is pushed on a
  // successful fetch even when events.length is 0.
  assert.match(body, /events\.length === 0/);
  assert.match(body, /No cross-world events in the last 24 hours/);
  assert.match(body, /CC across \$\{formatNumber\(flows\.length\)\}/);
});

test("a signed-out royalty read is named, not zero-filled", () => {
  const body = providerBody();
  assert.match(body, /if \(res\.status === 401\) \{/);
  assert.match(body, /unreadable\.push\('Royalty flow — signed out \(GET \/api\/cross-world\/royalty-flow\)'\)/);
});

test("the rule binds answers to these facts only", () => {
  const body = providerBody();
  assert.match(body, /lensLabel: 'Concord Link Frontier'/);
  assert.match(body, /answer questions about the Concord Link Frontier lens ONLY from the facts above/);
});
