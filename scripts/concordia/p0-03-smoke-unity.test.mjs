// P0-03 pin: smoke-unity-client --dir/--base, SMOKE OK data=<bytes>,
// exit 1 on missing/non-200/byte mismatch. TEST fixtures only.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = path.join(ROOT, "scripts/smoke-unity-client.mjs");
const run = (args) => new Promise((res) => execFile("node", [SCRIPT, ...args], (e, stdout, stderr) =>
  res({ code: e ? e.code : 0, out: stdout + stderr })));
let tmp, build, server, base;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p003-TEST-")); build = path.join(tmp, "b");
  fs.mkdirSync(path.join(build, "Build"), { recursive: true });
  fs.writeFileSync(path.join(build, "export-index.html"), "<html>TEST</html>");
  fs.writeFileSync(path.join(build, "Build/concordia.loader.js"), "//TEST");
  fs.writeFileSync(path.join(build, "Build/concordia.data.unityweb"), Buffer.alloc(1234, 7));
  fs.writeFileSync(path.join(build, "Build/concordia.wasm.unityweb"), Buffer.alloc(99, 3));
  server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.replace(/^\/unity-client\//, ""));
    const f = path.join(build, rel === "index.html" ? "export-index.html" : rel);
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200); res.end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/unity-client`;
});
after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
describe("P0-03 smoke-unity-client", () => {
  it("--dir prints SMOKE OK data=<bytes>", async () => {
    const r = await run(["--dir", build]); assert.equal(r.code, 0, r.out); assert.match(r.out, /SMOKE OK data=1234/);
  });
  it("--expect-data mismatch exits 1", async () => {
    const r = await run(["--dir", build, "--expect-data", "5"]); assert.equal(r.code, 1); assert.match(r.out, /SMOKE FAIL/);
  });
  it("--base fetches index+loader+data+wasm, all 200", async () => {
    const r = await run(["--base", base, "--expect-data", "1234"]); assert.equal(r.code, 0, r.out); assert.match(r.out, /SMOKE OK data=1234/);
  });
  it("--base non-200 exits 1; missing dir exits 1", async () => {
    assert.equal((await run(["--base", base + "/nope"])).code, 1);
    assert.equal((await run(["--dir", path.join(tmp, "absent")])).code, 1);
  });
});
