// FIX-world-002 pin: the ledger lens's in-panel Export JSON (and CSV)
// clicked and produced total silence live (Review 2 re-walk, dossier
// 8470, 2026-12-08) — no spinner, no notification, no error, no file.
// The cause is in the shared `download()` helper: it revoked the blob
// URL synchronously in the click's own task, before the browser had
// begun fetching the blob, which cancels the download silently. The
// codebase's own downloadFile (lib/utils.ts) carries the rule: revoke
// on a later task, never in the click's own task. The cure defers the
// revoke by 1000ms. The ordering was also exercised behaviourally in
// the DOM-shim harness (harness.mjs, run with bun): the click fires
// while the URL is valid and the revoke lands only after the timeout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shared = readFileSync(
  path.join(root, "concord-frontend/components/ledger/ledger-shared.ts"),
  "utf8",
);

function downloadBody() {
  const start = shared.indexOf("export function download(");
  assert.notEqual(start, -1, "no download helper");
  const end = shared.indexOf("\n}\n", start);
  assert.notEqual(end, -1);
  return shared.slice(start, end);
}

test("a download helper is exported", () => {
  assert.match(shared, /export function download\(filename: string, text: string, mime: string\) \{/);
});

test("the blob URL revoke is deferred past the click's own task", () => {
  const body = downloadBody();
  assert.match(body, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\);/);
});

test("no synchronous revoke survives in the download helper", () => {
  const body = downloadBody();
  const revokes = body.match(/URL\.revokeObjectURL\(url\)/g) || [];
  assert.equal(revokes.length, 1, "expected exactly one revoke call");
  // The single revoke must sit inside the setTimeout, not on its own line.
  assert.doesNotMatch(body, /^\s*URL\.revokeObjectURL\(url\);$/m);
});

test("the comment records why the revoke is deferred", () => {
  const body = downloadBody();
  assert.match(body, /later task/);
  assert.match(body, /cancelled silently/);
});

test("the rest of the download path is untouched", () => {
  const body = downloadBody();
  assert.match(body, /const blob = new Blob\(\[text\], \{ type: mime \}\);/);
  assert.match(body, /const url = URL\.createObjectURL\(blob\);/);
  assert.match(body, /a\.download = filename;/);
  assert.match(body, /document\.body\.appendChild\(a\);/);
  assert.match(body, /a\.click\(\);/);
  assert.match(body, /a\.remove\(\);/);
});
