// FIX-bridge-008 pin: Export bridge.dtu was a silent no-op (Review 3
// FAILING, dossier 5975, live 708345fb0c, run 2026-12-05 17:52–17:55
// ET). Live exercise on the current build (Tester, 2026-12-08 00:03
// ET) confirmed the gap: the button downloads nothing and answers
// 'Nothing to export yet — this lens has no saved data', while the
// lens shows 9 Emergent Roles. Cause: the button's data prop is the
// realtime feed snapshot (empty for bridge), so it falls back to the
// lens-export endpoint, which returns 0 artifacts — the bridge has no
// domain module or export provider, and its real data lives in the
// four public member catalogs the export path never reads. The cure
// passes a prepare that returns the page's own loaded catalogs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(
  path.join(root, "concord-frontend/app/lenses/bridge/page.tsx"),
  "utf8",
);

test("the export button gets a prepare for the bridge catalogs", () => {
  assert.match(page, /<DTUExportButton domain="bridge" data=\{realtimeData \|\| \{\}\} prepare=\{prepareBridgeExport\} compact \/>/);
});

test("the prepare returns the four public member catalogs", () => {
  assert.match(page, /const prepareBridgeExport = async \(\) => \{/);
  assert.match(page, /organisms,/);
  assert.match(page, /debates,/);
  assert.match(page, /births,/);
  assert.match(page, /emergents,/);
  assert.match(page, /source: 'bridge-catalogs',/);
});

test("an empty bridge still refuses honestly instead of an empty .dtu", () => {
  assert.match(page, /if \(organisms\.length === 0 && debates\.length === 0 && births\.length === 0 && emergents\.length === 0\) \{/);
  assert.match(page, /return null;/);
});

test("the operator-only log is never exported", () => {
  const start = page.indexOf("const prepareBridgeExport");
  assert.notEqual(start, -1);
  const end = page.indexOf("};", start);
  const body = page.slice(start, end);
  // 'catalogs' contains 'log' as a substring, so match the word alone.
  assert.doesNotMatch(body, /\blog\b/);
});
