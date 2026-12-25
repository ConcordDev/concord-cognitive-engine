// The peer probe used to fetch whatever address a signed-in person sent and
// hand back the reply, so it could read services on the server's own network.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { probePeer } from "../lib/federation-probe.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test("a service on the server's own machine is never contacted", async () => {
  let hits = 0;
  const inside = http.createServer((_req, res) => { hits++; res.setHeader("content-type", "application/json"); res.end('{"secret":1}'); });
  await new Promise((r) => inside.listen(0, "127.0.0.1", r));
  const { port } = inside.address();
  try {
    for (const url of [`http://127.0.0.1:${port}`, `http://127.0.0.1:${port}/private?x=`, `http://localhost:${port}/#`, `http://[::1]:${port}`]) {
      const r = await probePeer(url);
      assert.equal(r.ok, false, url);
      assert.equal(r.peer, undefined, url);
    }
  } finally { await new Promise((r) => inside.close(r)); }
  assert.equal(hits, 0);
});

test("private networks, cloud metadata and odd schemes are refused before any request", async () => {
  let asked = 0;
  globalThis.fetch = async () => { asked++; return Response.json({}); };
  for (const url of ["http://10.0.0.5", "http://192.168.1.20:3000", "http://169.254.169.254/latest", "file:///etc/passwd", "not a url", ""]) {
    assert.equal((await probePeer(url)).ok, false, url);
  }
  assert.equal(asked, 0);
});

test("a public peer is still probed, only ever at its status path", async () => {
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return Response.json({ instanceId: "peer-1" }); };
  assert.deepEqual(await probePeer("https://93.184.216.34/concord/?a=b#c"), { ok: true, peer: { instanceId: "peer-1" } });
  assert.deepEqual(seen, ["https://93.184.216.34/concord/api/federation/status"]);
});

test("the route uses the guarded probe", () => {
  const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const at = src.indexOf('app.post("/api/federation/probe"');
  const route = src.slice(at, src.indexOf("}));", at));
  assert.match(route, /probePeer\(url\)/);
  assert.doesNotMatch(route, /\bfetch\(/);
});
