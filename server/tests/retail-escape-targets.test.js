// FIX-retail-010 / FIX-retail-011 — source pins.
// 010: CustomersPanel had no keydown handling at all; Escape left the
// New customer form open from every focus context. The fix closes it on
// Escape via an onKeyDown on the form container (and refocuses the opener).
// 011: the retail section rail buttons (~37px), sub-view tabs and the
// Save storefront button (28px) sat below the 44px tap floor; the fix
// gives them min-h-11 (personas-010 form).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const customers = readFileSync(join(root, "concord-frontend/components/retail/CustomersPanel.tsx"), "utf8");
const app = readFileSync(join(root, "concord-frontend/components/retail/app/RetailApp.tsx"), "utf8");
const storefront = readFileSync(join(root, "concord-frontend/components/retail/StorefrontManager.tsx"), "utf8");

test("FIX-retail-010: an Escape handler closes the New customer form", () => {
  // 66dbcfa6e0 replaced the document-level keydown effect with an onKeyDown on
  // the form container itself (Escape only fires while focus is inside the
  // form), and returns focus to the "New customer" button when it closes.
  assert.match(customers, /\{creating && \(\s*<div[^>]*\s+onKeyDown=\{\(e\) => \{ if \(e\.key === 'Escape'\) \{ setCreating\(false\); newCustomerRef\.current\?\.focus\(\); \} \}\}>/);
  assert.match(customers, /<button ref=\{newCustomerRef\} onClick=\{\(\) => setCreating\(v => !v\)\} aria-label="New customer"/);
});

test("FIX-retail-011: section rail buttons meet the 44px floor", () => {
  assert.match(app, /group flex min-h-11 flex-shrink-0 items-center gap-2\.5 rounded-md px-2\.5 py-1/);
});

test("FIX-retail-011: sub-view tabs meet the 44px floor", () => {
  assert.match(app, /-mb-px min-h-11 whitespace-nowrap border-b-2 px-2\.5 py-2/);
});

test("FIX-retail-011: Save storefront meets the 44px floor", () => {
  assert.match(storefront, /inline-flex min-h-11 items-center justify-center px-3 py-1\.5 text-xs rounded bg-emerald-500[^"]*">Save storefront/);
});
