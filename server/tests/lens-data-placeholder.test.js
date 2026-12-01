// FIX-aviation-012 — typing in the aviation Flights search switched
// tabs. The hotkey form-field guard was working; the actual trap was
// one layer down: useLensData puts `search` in the react-query
// queryKey with no placeholderData, so every keystroke made the query
// pending, isLoading flipped true, and panels that gate on isLoading
// (aviation's ArtifactBench) unmounted the search input mid-typing.
// Focus fell to the page, where the tab hotkeys legitimately fire.
// The fix keeps previous data in place across key changes.
//
// Harness: source-level, the atlas-theme-tokens.test.js pattern —
// reads the hook from the repo tree and asserts (a) keepPreviousData
// is wired as placeholderData, and (b) server-side search is NOT
// dropped to get there (search stays in the queryKey and the params).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const hook = readFileSync(
  join(here, "..", "..", "concord-frontend", "lib", "hooks", "use-lens-data.ts"),
  "utf8"
);

test("the list query keeps previous data across query-key changes", () => {
  assert.match(hook, /keepPreviousData/);
  assert.match(hook, /placeholderData:\s*keepPreviousData/);
  assert.match(hook, /from '@tanstack\/react-query'/);
});

test("server-side search stays wired (queryKey + request params)", () => {
  assert.match(hook, /queryKey: \['lens', domain, 'list', \{ type, search, tags, status, limit \}\]/);
  assert.match(hook, /if \(search\) params\.set\('search', search\)/);
});
