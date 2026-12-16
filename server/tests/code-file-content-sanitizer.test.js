// tests/code-file-content-sanitizer.test.js
//
// The request sanitizer must not change source code saved through the code
// lens. Before: it collapsed every run of 10+ whitespace characters to 10
// spaces (a newline plus 12 spaces of indentation became 10 spaces on one
// line, so nested Python/JS saved mangled and failed with a fake SyntaxError),
// and it cut strings at 10,000 chars (a 16,690-char file saved as 10,000 with
// ok:true). Accepting a proposal writes through the same files-write.
//
// This drives the real server over HTTP as a signed-in member, the way the
// Proof workbench calls it: POST /api/lens/run {domain:"code", action, input}.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/code-file-content-sanitizer.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

process.env.AUTH_MODE = "hybrid";
const { load } = await import("./depth/_harness.js");
const { isCodeFileContentRequest } = await import("../lib/code-file-content.js");

let server, base, auth;
async function post(path, body, headers = auth) {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const code = (action, input) => post("/api/lens/run", { domain: "code", action, input });
const PID = "sanitizer-proj";

// Three levels of 4-space indentation: lines start with "\n" + 12 spaces.
const NESTED_PY = [
  "def outer(rows):",
  "    total = 0",
  "    for row in rows:",
  "        for cell in row:",
  "            if cell > 0:",
  "                total += cell",
  "            else:",
  "                total -= 1",
  "    return total",
  "",
  "print(outer([[1, -2], [3, 4]]))",
  "",
].join("\n");

before(async () => {
  const { app } = await load();
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const uniq = `sanitizer${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const reg = await post("/api/auth/register", { username: uniq, email: `${uniq}@example.com`, password: "CorrectHorseBattery9!", dateOfBirth: "1990-01-01", _t: Date.now() - 5000 }, {});
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  auth = { Authorization: `Bearer ${reg.body.token}` };
});
after(() => new Promise((r) => server.close(r)));

describe("code files keep their bytes through the request sanitizer", () => {
  it("nested Python with 12-space indentation round-trips byte-identical", async () => {
    const w = await code("files-write", { projectId: PID, path: "nested.py", content: NESTED_PY });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    assert.equal(w.body.ok, true, JSON.stringify(w.body));
    const r = await code("files-read", { projectId: PID, path: "nested.py" });
    assert.equal(r.body.result.content, NESTED_PY);
  });

  it("a 16,690-char file is saved in full", async () => {
    const line = "    value = compute(alpha, beta, gamma)  # keep\n";
    let big = "";
    while (big.length < 16_690) big += line;
    big = big.slice(0, 16_690);
    const w = await code("files-write", { projectId: PID, path: "big.py", content: big });
    assert.equal(w.body.ok, true, JSON.stringify(w.body));
    assert.equal(w.body.result.bytes, 16_690);
    const r = await code("files-read", { projectId: PID, path: "big.py" });
    assert.equal(r.body.result.content.length, 16_690);
    assert.equal(r.body.result.content, big);
  });

  it("a 600,000-char file (under 1 MB, over the generic 500,000 'content' limit) is saved in full", async () => {
    const mid = "x = 1\n".repeat(100_000);
    const w = await code("files-write", { projectId: PID, path: "mid.py", content: mid });
    assert.equal(w.body.ok, true, JSON.stringify(w.body).slice(0, 300));
    assert.equal(w.body.result.bytes, 600_000);
  });

  it("a file over 1 MB is refused with a clear error and nothing is saved", async () => {
    const huge = "a".repeat(1_000_001);
    const w = await code("files-write", { projectId: PID, path: "huge.txt", content: huge });
    assert.equal(w.status, 413);
    assert.equal(w.body.ok, false);
    assert.equal(w.body.error, "file_too_large");
    assert.match(w.body.message, /1,000,001 characters; the limit is 1,000,000 \(1 MB\)\. Nothing was saved\./);
    const r = await code("files-read", { projectId: PID, path: "huge.txt" });
    assert.equal(r.body.ok, false, "the file was not written, not even truncated");
  });

  it("everything else is sanitized as before: a non-content code action still has whitespace collapsed", async () => {
    await code("files-write", { projectId: PID, path: "a.py", content: "x = 1\n" });
    const r = await code("files-rename", { projectId: PID, from: "a.py", to: `b${" ".repeat(12)}.py` });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(r.body.result.to, `b${" ".repeat(10)}.py`);
  });
});

describe("which requests are code file content", () => {
  it("only POST /api/lens/run for code.files-write, code.multi-file-apply and code.concord-code-apply-batch", () => {
    const req = (path, body) => ({ path, body });
    for (const a of ["files-write", "multi-file-apply", "concord-code-apply-batch"]) {
      assert.equal(isCodeFileContentRequest(req("/api/lens/run", { domain: "code", action: a })), true, a);
      assert.equal(isCodeFileContentRequest(req("/api/lens/run", { domain: "code", name: a })), true, `${a} as name`);
    }
    assert.equal(isCodeFileContentRequest(req("/api/lens/run", { domain: "code", action: "files-read" })), false);
    assert.equal(isCodeFileContentRequest(req("/api/lens/run", { domain: "notes", action: "files-write" })), false);
    assert.equal(isCodeFileContentRequest(req("/api/other", { domain: "code", action: "files-write" })), false);
  });
});
