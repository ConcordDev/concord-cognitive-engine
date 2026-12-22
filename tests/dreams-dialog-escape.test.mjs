// FIX-dreams-003 pin: Escape did not close the Dream dialog (Review 3
// FAILING, live 708345fb0c, run 2026-12-05 16:17–16:19 ET). The DreamReader
// overlay had a Close button and no key handling at all. The cure adds a
// window keydown listener that closes it on Escape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reader = readFileSync(
  path.join(root, "concord-frontend/components/dreams/DreamReader.tsx"),
  "utf8",
);

test("Escape closes the Dream dialog", () => {
  assert.match(reader, /window\.addEventListener\('keydown', onKey\)/);
  const start = reader.indexOf("FIX-dreams-003");
  assert.notEqual(start, -1);
  const body = reader.slice(start, reader.indexOf("const interpret", start));
  assert.match(body, /if \(e\.key === 'Escape'\) onClose\(\)/);
});

test("the listener is removed when the dialog unmounts", () => {
  const start = reader.indexOf("FIX-dreams-003");
  const body = reader.slice(start, reader.indexOf("const interpret", start));
  assert.match(body, /return \(\) => window\.removeEventListener\('keydown', onKey\)/);
});

test("the listener tracks the current onClose", () => {
  const start = reader.indexOf("FIX-dreams-003");
  const body = reader.slice(start, reader.indexOf("const interpret", start));
  assert.match(body, /useEffect\(\(\) => \{[\s\S]*?\}, \[onClose\]\)/);
});

test("the Close button still closes the dialog", () => {
  assert.match(reader, /<button[^>]*onClick=\{onClose\}[^>]*>\s*Close\s*<\/button>/);
});
