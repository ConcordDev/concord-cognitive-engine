// GB-1727 (writer-memory fix 1 of 5) — the boot state loader must not
// full-parse the ~113 MB concord_state.json just to read its savedAt,
// and must never read the losing snapshot into memory at all.
//
// _loadStateFromDiskOnce used to readFileSync the whole state file and
// JSON.parse it into a throwaway "peek" object for the timestamp, then
// parse the winner a second time — and it held BOTH candidates' raw
// bytes (the SQLite blob and the file) in memory while it decided.
// The fix: _peekStateSavedAt reads the timestamp from a bounded prefix
// (the serializer writes savedAt as the snapshot's second key), and
// each candidate's bytes are materialized lazily, in savedAt order,
// only when that candidate is actually tried.
//
// server.js is a monolith and not importable, so the peek is extracted
// verbatim and executed (the ask-genera-a3 idiom), and the loader's
// shape is pinned at the source.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fs from "node:fs";

const SRC = readFileSync(new URL("../server.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = SRC.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} present`);
  let parens = 0; let i = SRC.indexOf("(", start);
  for (; i < SRC.length; i++) {
    if (SRC[i] === "(") parens++;
    else if (SRC[i] === ")") { parens--; if (parens === 0) { i++; break; } }
  }
  i = SRC.indexOf("{", i);
  let depth = 0;
  for (; i < SRC.length; i++) {
    if (SRC[i] === "{") depth++;
    else if (SRC[i] === "}") { depth--; if (depth === 0) break; }
  }
  return SRC.slice(start, i + 1);
}

function loaderBody() {
  const start = SRC.indexOf("function _loadStateFromDiskOnce(");
  assert.ok(start >= 0, "_loadStateFromDiskOnce present");
  const end = SRC.indexOf("\nfunction loadStateFromDisk(", start);
  assert.ok(end > start, "loader body bounded");
  return SRC.slice(start, end);
}

describe("GB-1727 — _peekStateSavedAt (extracted verbatim)", () => {
  // eslint-disable-next-line no-new-func -- executing a function sliced out of the server.js monolith is the point
  const peek = new Function("fs", `${extractFn("_peekStateSavedAt")}; return _peekStateSavedAt;`)(fs);

  it("reads savedAt from the head of a large state file without parsing it", () => {
    const dir = mkdtempSync(join(tmpdir(), "gb1727-peek-"));
    try {
      const file = join(dir, "concord_state.json");
      const big = "x".repeat(2 * 1024 * 1024);
      writeFileSync(file, JSON.stringify({ version: "1", savedAt: "2026-12-03T21:17:00.000Z", saveSeq: 42, payload: big }));
      assert.equal(peek(file), "2026-12-03T21:17:00.000Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns empty when the head carries no savedAt (caller falls back to mtime)", () => {
    const dir = mkdtempSync(join(tmpdir(), "gb1727-peek-"));
    try {
      const file = join(dir, "concord_state.json");
      writeFileSync(file, JSON.stringify({ version: "1", payload: "no timestamp here" }));
      assert.equal(peek(file), "");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns empty for a missing file instead of throwing", () => {
    assert.equal(peek(join(tmpdir(), "gb1727-no-such-file.json")), "");
  });
});

describe("GB-1727 — the loader's shape", () => {
  it("never full-parses the state file for its timestamp", () => {
    const body = loaderBody();
    assert.ok(!body.includes("const peek = JSON.parse"), "the throwaway full-parse peek is gone");
    assert.ok(body.includes("_peekStateSavedAt(STATE_PATH)"), "the JSON candidate peeks its savedAt");
  });

  it("candidates are built without their raw bytes; the bytes materialize in the load loop", () => {
    const body = loaderBody();
    assert.ok(!body.includes("raw: row.data"), "the SQLite candidate no longer preloads its blob");
    assert.ok(!body.includes("candidates.push({ source: \"json\", savedAt, raw"), "the JSON candidate no longer preloads the file");
    assert.ok(body.includes("if (c.raw == null)"), "the load loop materializes a candidate only when it is tried");
  });
});
