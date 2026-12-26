// The older XP-bounty board is retired in favor of the commission board.
// Its routes answer 410 with where to go, and none of its old handlers or
// its STATE.bounties store remain to be reached some other way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";

const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");

test("server.js keeps only the 410 answer for /api/bounties", () => {
  assert.match(src, /for \(const method of \["get", "post", "put", "patch", "delete"\]\) \{\n {2}app\[method\]\(\["\/api\/bounties", "\/api\/bounties\/\{\*rest\}"\], \(_req, res\) => \{\n {4}res\.status\(410\)\.json\(\{ ok: false, error: "retired"[^\n]*use: "\/lenses\/bounties" \}\);/);
  for (const gone of ['app.get("/api/bounties"', 'app.post("/api/bounties"', "function createBounty", "function claimBounty", "function submitBounty", "function completeBounty", "STATE.bounties = ["]) {
    assert.ok(!src.includes(gone), `${gone} is gone`);
  }
});

test("that path list catches the list and every old action under Express 5, and nothing else", async () => {
  const app = express();
  for (const method of ["get", "post", "put", "patch", "delete"]) app[method](["/api/bounties", "/api/bounties/{*rest}"], (_req, res) => res.status(410).json({ ok: false, error: "retired" }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const [method, path] of [["GET", "/api/bounties"], ["POST", "/api/bounties"], ["POST", "/api/bounties/b1/claim"], ["POST", "/api/bounties/b1/submit"], ["POST", "/api/bounties/b1/complete"]]) {
      assert.equal((await fetch(base + path, { method })).status, 410, `${method} ${path}`);
    }
    assert.equal((await fetch(base + "/api/bountiesx")).status, 404);
  } finally { server.close(); }
});
