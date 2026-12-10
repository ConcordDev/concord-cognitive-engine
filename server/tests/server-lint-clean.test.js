// tests/server-lint-clean.test.js
//
// server.js carried one ESLint error and one warning on main:
//  - no-promise-executor-return: the queued-chat abort race returned
//    signal.addEventListener(...)'s value from a Promise executor;
//  - curly: gracefulShutdown's state flush was a bare `else try { … }`.
// Both are fixed; this lints server.js with the server's own eslint.config.js
// so an error (of any rule) or either of these two findings can't come back.
//
// Run:
//   NODE_ENV=test node --test tests/server-lint-clean.test.js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("server.js lints clean", () => {
  it("has no ESLint errors, and no promise-executor-return or curly findings", async () => {
    const eslint = new ESLint({ cwd: SERVER_DIR });
    const [result] = await eslint.lintFiles(["server.js"]);
    const show = (m) => `${m.line}:${m.column} ${m.ruleId} ${m.message}`;
    assert.equal(result.errorCount, 0, result.messages.filter((m) => m.severity === 2).map(show).join("\n"));
    const named = result.messages.filter((m) => m.ruleId === "no-promise-executor-return" || m.ruleId === "curly");
    assert.deepEqual(named.map(show), []);
  });
});
