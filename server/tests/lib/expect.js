/**
 * Minimal vitest-style `expect` over node:assert, for server tests that
 * run under `node --test` (vitest is a frontend-only dependency, so a
 * server file importing it fails to load and its assertions never run).
 * Only the matchers the server tests use; each delegates to assert so a
 * failure reports the real actual/expected values.
 */
import assert from "node:assert/strict";

function matchesSubset(actual, expected) {
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected);
  if (actual === null || typeof actual !== "object") return false;
  return Object.keys(expected).every((k) => matchesSubset(actual[k], expected[k]));
}

export function expect(actual) {
  return {
    toBe: (expected) => assert.ok(Object.is(actual, expected), `expected ${JSON.stringify(actual)} to be ${JSON.stringify(expected)}`),
    toBeNull: () => assert.equal(actual, null),
    toBeTruthy: () => assert.ok(actual, `expected ${JSON.stringify(actual)} to be truthy`),
    toBeLessThan: (n) => assert.ok(actual < n, `expected ${actual} to be less than ${n}`),
    toHaveLength: (n) => assert.equal(actual?.length, n),
    toMatch: (re) => assert.match(actual, re instanceof RegExp ? re : new RegExp(re)),
    toMatchObject: (expected) => assert.ok(matchesSubset(actual, expected), `expected ${JSON.stringify(actual)} to match ${JSON.stringify(expected)}`),
  };
}
