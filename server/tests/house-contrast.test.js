// FIX-market-008 — the Auction House's faint text token measured 2.68:1 on
// the house card (WCAG AA needs 4.5:1 for small text). The token now
// measures >= 4.5:1 on both house surfaces it renders on.
//
// Run: node --test server/tests/house-contrast.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const cssPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "concord-frontend", "components", "market", "house", "house.css");
const css = readFileSync(cssPath, "utf8");

function token(name) {
  const m = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(m, `token ${name} is defined`);
  return m[1];
}
function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(fg, bg) {
  const a = lum(fg), b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test("--ah-faint meets WCAG AA on the house card and paper", () => {
  const faint = token("--ah-faint");
  assert.ok(ratio(faint, token("--ah-card")) >= 4.5, `faint on card = ${ratio(faint, token("--ah-card")).toFixed(2)}`);
  assert.ok(ratio(faint, token("--ah-paper")) >= 4.5, `faint on paper = ${ratio(faint, token("--ah-paper")).toFixed(2)}`);
});

test("--ah-muted still meets WCAG AA on the house card (regression)", () => {
  assert.ok(ratio(token("--ah-muted"), token("--ah-card")) >= 4.5);
});

test("--ah-ink body text still meets WCAG AA on the house card (regression)", () => {
  assert.ok(ratio(token("--ah-ink"), token("--ah-card")) >= 4.5);
});
