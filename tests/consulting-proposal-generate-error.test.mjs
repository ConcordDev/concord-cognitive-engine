// FIX-consulting-013 pin: Generate must name its failure, never fail silently.
//
// The Generate control exists (per-proposal button calling
// consulting.proposal-generate), but live on Dec 8 two clicks on a listed
// proposal did nothing — no document, no toast, no message, no refusal —
// because generate() returned bare on any server refusal or missing
// document. The cure surfaces the server's error as a visible alert; the
// re-walk then sees whether the document downloads or which refusal
// persists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const builder = readFileSync(
  path.join(REPO, "concord-frontend/components/consulting/ProposalBuilder.tsx"),
  "utf8",
);

test("Generate names the server refusal instead of returning silently", () => {
  assert.doesNotMatch(builder, /if \(!r\.data\?\.ok \|\| !doc\) return;/);
  assert.match(builder, /setGenerateError\(r\.data\?\.error \|\| 'Could not generate this proposal\.'\);/);
});

test("the refusal renders as a visible alert", () => {
  assert.match(builder, /const \[generateError, setGenerateError\] = useState<string \| null>\(null\);/);
  assert.match(builder, /\{generateError && \(\s*<div role="alert"/);
  assert.match(builder, /\{generateError\}/);
});

test("the success path still downloads the document", () => {
  assert.match(builder, /const doc = \(r\.data\?\.result as \{ document\?: string; filename\?: string \} \| null\)\?\.document;/);
  assert.match(builder, /new Blob\(\[doc\], \{ type: 'text\/markdown;charset=utf-8' \}\);/);
  assert.match(builder, /a\.download = filename;/);
  assert.match(builder, /a\.click\(\);/);
});
