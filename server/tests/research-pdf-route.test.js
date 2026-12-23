// The in-app PDF reader's download route.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createPdfRoute, PDF_MAX_BYTES, PDF_MAX_OPEN } from "../lib/research/pdf-route.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

afterEach(() => __setPublicFetchTestTransport(null));

async function serve(resolve, run) {
  const app = express();
  app.get("/r/:id/pdf", (req, _res, next) => { req.user = { id: "ann" }; next(); }, createPdfRoute(resolve));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try { await run((id = "ref_1") => fetch(`http://127.0.0.1:${server.address().port}/r/${id}/pdf`, { redirect: "manual" })); } finally {
    server.closeAllConnections(); await new Promise((r) => server.close(r));
  }
}
const at = (pdfUrl, extra) => async () => ({ ok: true, result: { pdfUrl, ...extra } });

describe("research PDF route", () => {
  it("sends the PDF from Concord's own address, unable to run anything", async () => {
    let asked;
    __setPublicFetchTestTransport(async (url) => { asked = url; return new Response("%PDF-1.7 hello", { headers: { "content-type": "text/html", "set-cookie": "x=1" } }); });
    await serve(at("https://arxiv.org/pdf/1706.03762.pdf"), async (get) => {
      const r = await get();
      assert.equal(r.status, 200); assert.equal(await r.text(), "%PDF-1.7 hello");
      assert.equal(asked, "https://arxiv.org/pdf/1706.03762.pdf");
      assert.equal(r.headers.get("content-type"), "application/pdf");
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.match(r.headers.get("content-security-policy"), /sandbox/);
      assert.equal(r.headers.get("set-cookie"), null);
    });
  });

  it("refuses a web page dressed as a PDF, and says so", async () => {
    __setPublicFetchTestTransport(async () => new Response("<script>alert(1)</script>", { headers: { "content-type": "application/pdf" } }));
    await serve(at("https://x.example/a.pdf"), async (get) => {
      const r = await get(); assert.equal(r.status, 415);
      assert.deepEqual(await r.json(), { ok: false, reason: "not_a_pdf", error: "The link for this paper opened a web page, not a PDF. Upload the PDF to read it here." });
    });
  });

  it("never reaches an address inside the network", async () => {
    for (const url of ["http://127.0.0.1:5050/x.pdf", "http://169.254.169.254/latest", "http://[::1]/x", "file:///etc/passwd"]) {
      await serve(at(url), async (get) => { const r = await get(); assert.equal(r.status, 400, url); assert.equal((await r.json()).reason, "blocked"); });
    }
  });

  it("names a source that is down, too big, or missing", async () => {
    const cases = [
      [async () => new Response("no", { status: 503 }), 502, "source_down"],
      [async () => { throw new Error("socket hang up"); }, 502, "source_down"],
      [async () => { throw Object.assign(new Error("big"), { code: "SSRF_BODY_TOO_LARGE" }); }, 413, "too_big"],
    ];
    for (const [transport, status, reason] of cases) {
      __setPublicFetchTestTransport(transport);
      await serve(at("https://x.example/a.pdf"), async (get) => { const r = await get(); assert.equal(r.status, status); assert.equal((await r.json()).reason, reason); });
    }
    assert.equal(PDF_MAX_BYTES, 41_943_040);
    await serve(async () => ({ ok: false, error: "reference not found" }), async (get) => assert.equal((await get()).status, 404));
    await serve(at(null, { reason: "no_open_access_pdf", message: "None found." }), async (get) => { const r = await get(); assert.equal(r.status, 404); assert.equal((await r.json()).error, "None found."); });
  });

  it("sends an upload to its own address, and never to another site", async () => {
    await serve(at("/api/artifact/art_1/stream"), async (get) => { const r = await get(); assert.equal(r.status, 307); assert.equal(r.headers.get("location"), "/api/artifact/art_1/stream"); });
    for (const url of ["//evil.example/x.pdf", "/api/artifact/../../evil", "/login"]) {
      await serve(at(url), async (get) => assert.equal((await get()).status, 400, url));
    }
  });

  it("only looks in the caller's own library", async () => {
    const seen = [];
    await serve(async (user, id) => { seen.push([user, id]); return { ok: false }; }, async (get) => { await get("ref_9"); });
    assert.deepEqual(seen, [["ann", "ref_9"]]);
  });

  it("caps how many papers download at once, then recovers", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    __setPublicFetchTestTransport(async () => { await gate; return new Response("%PDF-1"); });
    await serve(at("https://x.example/a.pdf"), async (get) => {
      const waiting = Array.from({ length: PDF_MAX_OPEN }, () => get());
      await new Promise((r) => setTimeout(r, 100));
      assert.equal((await get()).status, 503); release();
      for (const r of await Promise.all(waiting)) { assert.equal(r.status, 200); await r.arrayBuffer(); }
      assert.equal((await get()).status, 200);
    });
  });
});
