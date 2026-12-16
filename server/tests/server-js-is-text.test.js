// server.js must stay a text file. A raw NUL byte in it (it once held one
// inside a string literal) makes grep, git grep and every tool that sniffs
// for binary skip the whole file. That silently under-counted CLAUDE.md's
// reproduction commands (the heartbeat count read 128, not 154). Write
// such characters as escapes ("\u0000"), which yield the identical string.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

it("server.js contains no NUL byte", () => {
  const buf = fs.readFileSync(path.join(here, "..", "server.js"));
  const at = buf.indexOf(0);
  const line = at < 0 ? 0 : buf.subarray(0, at).toString("utf8").split("\n").length;
  assert.equal(at, -1, `raw NUL byte at line ${line}; write it as \\u0000`);
});

it("the escape is the same string the raw byte was", () => {
  assert.equal("\u0000anon", String.fromCharCode(0) + "anon");
});
