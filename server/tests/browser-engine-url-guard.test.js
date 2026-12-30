/**
 * Browser URL handling: every navigation, redirect hop, and sub-request
 * must be checked before any connection is made, and the connection must
 * land on the address that was checked. Network and DNS are mocked —
 * IP-literal URLs need no DNS, and the pinned transport is stubbed or
 * driven through a stubbed global fetch.
 */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  __setEnsureBrowserForTests,
  BrowserEngine,
  installBrowserUrlGuard,
} from "../lib/browser-engine.js";
import { __setPinnedDispatcherFactory } from "../lib/ssrf-guard.js";

function fakeContext() {
  const ctx = {
    routes: [],
    wsRoutes: [],
    async route(pattern, handler) { ctx.routes.push({ pattern, handler }); },
    async routeWebSocket(pattern, handler) { ctx.wsRoutes.push({ pattern, handler }); },
  };
  return ctx;
}

function fakeRouteRequest(url, { method = "GET", headers = {}, postData = null } = {}) {
  const calls = { abort: [], fulfill: [], continue: 0 };
  const route = {
    abort: async (code) => { calls.abort.push(code); },
    fulfill: async (opts) => { calls.fulfill.push(opts); },
    continue: async () => { calls.continue += 1; },
  };
  const request = {
    url: () => url,
    method: () => method,
    headers: () => headers,
    postDataBuffer: () => postData,
  };
  return { route, request, calls };
}

async function handlerFor(deps) {
  const ctx = fakeContext();
  await installBrowserUrlGuard(ctx, deps);
  assert.equal(ctx.routes.length, 1);
  return { ctx, handler: ctx.routes[0].handler };
}

const okPinned = (body = "<html>ok</html>") => async () =>
  new Response(body, { status: 200, headers: { "content-type": "text/html" } });

afterEach(() => { __setEnsureBrowserForTests(null); __setPinnedDispatcherFactory(null); });

describe("installBrowserUrlGuard", () => {
  it("registers one context-level route (covers popups and frames) and blocks websockets", async () => {
    const { ctx } = await handlerFor({ fetchPinned: okPinned() });
    assert.equal(ctx.routes[0].pattern, "**/*");
    assert.equal(ctx.wsRoutes.length, 1);
    let closed = null;
    await ctx.wsRoutes[0].handler({ close: async (opts) => { closed = opts; } });
    assert.ok(closed, "websocket must be closed, never connected");
  });

  it("blocks private, loopback, link-local, metadata, and IPv6 non-public targets", async () => {
    let fetched = 0;
    const { handler } = await handlerFor({
      fetchPinned: async () => { fetched += 1; return new Response("x"); },
    });
    const blocked = [
      "http://127.0.0.1/admin",
      "http://10.0.0.5/",
      "http://172.16.0.9/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://[fd00:ec2::254]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://metadata.google.internal/",
      "http://metadata.google.internal./",
      "http://0.0.0.0/",
      "http://[::ffff:0:7f00:1]/",       // IPv4-translated loopback
      "http://[::ffff:0:a9fe:a9fe]/",    // IPv4-translated metadata
      "http://[2002:7f00:1::]/",         // 6to4 embedding loopback
      "http://[2001:0:7f00:1::]/",        // Teredo embedding loopback server IPv4 (bits 32-64)
      "http://[64:ff9b::a9fe:a9fe]/",    // NAT64 embedding metadata
      "http://2130706433/",              // decimal loopback
      "http://0x7f000001/",              // hex loopback
    ];
    for (const url of blocked) {
      const { route, request, calls } = fakeRouteRequest(url);
      await handler(route, request);
      assert.equal(calls.fulfill.length, 0, url);
      assert.equal(calls.continue, 0, url);
      assert.equal(calls.abort.length, 1, url);
    }
    assert.equal(fetched, 0, "no connection may be attempted to a blocked target");
  });

  it("fails closed when the context cannot intercept websockets", async () => {
    const ctx = { route: async () => {} }; // no routeWebSocket
    await assert.rejects(() => installBrowserUrlGuard(ctx, { fetchPinned: okPinned() }), /websockets/);
  });

  it("allows a public IPv6 target through the pinned transport", async () => {
    const { handler } = await handlerFor({ fetchPinned: okPinned("v6") });
    const { route, request, calls } = fakeRouteRequest("https://[2001:4860:4860::8888]/");
    await handler(route, request);
    assert.equal(calls.abort.length, 0);
    assert.equal(calls.fulfill.length, 1);
  });

  it("allows Teredo with a public embedded server IPv4 (ssrf-guard blocks only private embedded)", async () => {
    // 2001:0000::/32 embeds the server IPv4 in bits 32-64; here
    // 4136:e378 = 65.54.227.120 (public), so the Teredo rule in
    // ssrf-guard.js does not classify it private — unlike the
    // loopback-embedding Teredo address in the blocked list above.
    const { handler } = await handlerFor({ fetchPinned: okPinned("teredo") });
    const { route, request, calls } = fakeRouteRequest("https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/");
    await handler(route, request);
    assert.equal(calls.abort.length, 0);
    assert.equal(calls.continue, 0);
    assert.equal(calls.fulfill.length, 1);
  });

  it("blocks non-http(s) schemes", async () => {
    const { handler } = await handlerFor({ fetchPinned: okPinned() });
    for (const url of ["file:///etc/passwd", "ftp://93.184.216.34/x", "gopher://93.184.216.34/"]) {
      const { route, request, calls } = fakeRouteRequest(url);
      await handler(route, request);
      assert.equal(calls.abort.length, 1, url);
      assert.equal(calls.fulfill.length, 0, url);
    }
  });

  it("allows a public target only through the pinned transport, never route.continue", async () => {
    let seenCheck = null;
    const { handler } = await handlerFor({
      fetchPinned: async (check) => { seenCheck = check; return new Response("hello", { status: 200 }); },
    });
    const { route, request, calls } = fakeRouteRequest("https://93.184.216.34/page");
    await handler(route, request);
    assert.equal(calls.continue, 0);
    assert.equal(calls.abort.length, 0);
    assert.equal(calls.fulfill.length, 1);
    assert.equal(calls.fulfill[0].status, 200);
    assert.equal(String(calls.fulfill[0].body), "hello");
    // The connection is pinned to the exact address that was validated.
    assert.equal(seenCheck.resolvedIp, "93.184.216.34");
  });

  it("passes the validated check object through unchanged (no second resolution)", async () => {
    const check = { ok: true, url: "https://rebind.example/", hostname: "rebind.example", resolvedIp: "93.184.216.34", family: 4 };
    let seen = null;
    const { handler } = await handlerFor({
      validate: async () => check,
      fetchPinned: async (c) => { seen = c; return new Response("ok"); },
    });
    const { route, request, calls } = fakeRouteRequest("https://rebind.example/");
    await handler(route, request);
    assert.equal(seen, check);
    assert.equal(calls.fulfill.length, 1);
  });

  it("blocks a sub-request to a private address from an allowed page", async () => {
    const { handler } = await handlerFor({ fetchPinned: okPinned() });
    const main = fakeRouteRequest("https://93.184.216.34/");
    await handler(main.route, main.request);
    assert.equal(main.calls.fulfill.length, 1);
    const sub = fakeRouteRequest("http://169.254.169.254/latest/meta-data/");
    await handler(sub.route, sub.request);
    assert.equal(sub.calls.abort.length, 1);
    assert.equal(sub.calls.fulfill.length, 0);
  });

  it("blocks a redirect hop to a private address (real pinned transport, stubbed network)", async () => {
    const realFetch = globalThis.fetch;
    let hops = 0;
    __setPinnedDispatcherFactory(() => ({}));
    globalThis.fetch = async () => {
      hops += 1;
      return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } });
    };
    try {
      const { handler } = await handlerFor({}); // real validator + real pinned transport
      const { route, request, calls } = fakeRouteRequest("https://93.184.216.34/start");
      await handler(route, request);
      assert.equal(hops, 1, "only the first hop may be fetched");
      assert.equal(calls.fulfill.length, 0);
      assert.equal(calls.abort.length, 1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("follows a redirect hop to another public address", async () => {
    const realFetch = globalThis.fetch;
    const seen = [];
    __setPinnedDispatcherFactory(() => ({}));
    globalThis.fetch = async (url) => {
      seen.push(String(url));
      if (seen.length === 1) {
        return new Response(null, { status: 302, headers: { location: "https://93.184.216.35/final" } });
      }
      return new Response("landed", { status: 200, headers: { "content-type": "text/html" } });
    };
    try {
      const { handler } = await handlerFor({});
      const { route, request, calls } = fakeRouteRequest("https://93.184.216.34/start");
      await handler(route, request);
      assert.equal(seen.length, 2);
      assert.equal(calls.fulfill.length, 1);
      assert.equal(String(calls.fulfill[0].body), "landed");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("speculation rules cannot bypass the guard", () => {
  it("strips the Speculation-Rules response header from fulfilled pages", async () => {
    const { handler } = await handlerFor({
      fetchPinned: async () => new Response("<html>ok</html>", {
        status: 200,
        headers: {
          "content-type": "text/html",
          "speculation-rules": '"https://93.184.216.34/rules.json"',
        },
      }),
    });
    const { route, request, calls } = fakeRouteRequest("https://93.184.216.34/");
    await handler(route, request);
    assert.equal(calls.fulfill.length, 1);
    assert.equal(calls.fulfill[0].headers["speculation-rules"], undefined);
  });

  it("live Chromium: static, dynamic, and header speculation rules never reach loopback", async (t) => {
    const { createGuardProxy } = await import("../lib/browser-engine.js");
    assert.equal(typeof createGuardProxy, "function", "guard proxy export exists");
    let chromium;
    try {
      ({ chromium } = await import("playwright"));
    } catch (err) {
      t.skip(`Chromium unavailable: playwright import failed: ${err.message}`);
      return;
    }
    const http = await import("node:http");
    const hits = [];
    const target = http.createServer((req, res) => {
      hits.push(req.url);
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><body>loopback</body></html>");
    });
    await new Promise((r) => target.listen(0, "127.0.0.1", r));
    const targetUrl = `http://127.0.0.1:${target.address().port}/spec-target`;
    const rules = JSON.stringify({
      prefetch: [{ urls: [targetUrl] }],
      prerender: [{ urls: [targetUrl] }],
    });
    const deps = {
      validate: async (url) => (String(url).includes("127.0.0.1")
        ? { ok: false, error: "blocked" }
        : { ok: true, url, hostname: "93.184.216.34", resolvedIp: "93.184.216.34", family: 4 }),
      fetchPinned: async () => new Response(
        `<html><head><title>main</title><script type="speculationrules">${rules}</script></head><body>main page</body></html>`,
        {
          status: 200,
          headers: {
            "content-type": "text/html",
            "speculation-rules": `"data:application/speculationrules+json,${encodeURIComponent(rules)}"`,
          },
        },
      ),
    };
    const guardProxy = await createGuardProxy(deps);
    let browser;
    try {
      browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      });
    } catch (err) {
      await guardProxy.close();
      target.close();
      t.skip(`Chromium unavailable: launch failed: ${err.message}`);
      return;
    }
    try {
      const context = await browser.newContext({ serviceWorkers: "block", proxy: guardProxy.proxy });
      await installBrowserUrlGuard(context, deps);
      const page = await context.newPage();
      await page.goto("https://93.184.216.34/", { waitUntil: "load" });
      assert.equal(await page.title(), "main", "main page actually loaded (pin is not vacuous)");
      // Dynamically injected rules, the path static stripping cannot see.
      await page.evaluate((r) => {
        const s = globalThis.document.createElement("script");
        s.type = "speculationrules";
        s.textContent = r;
        globalThis.document.head.appendChild(s);
      }, rules);
      await page.waitForTimeout(3000);
      assert.deepEqual(hits, [], "no speculative load may reach the loopback target");
    } finally {
      await browser.close().catch(() => {});
      await guardProxy.close();
      target.close();
    }
  });
});

describe("engine entry points check the first address before navigating", () => {
  function fakeBrowser() {
    const seen = { contextOpts: null, gotos: [], routes: [] };
    const page = {
      setDefaultTimeout() {},
      goto: async (url) => { seen.gotos.push(url); },
      content: async () => "<html><body>hi</body></html>",
      title: async () => "hi",
      evaluate: async () => "hi",
      screenshot: async () => Buffer.from("png"),
      $$eval: async () => [],
      context: () => ({ close: async () => {} }),
      url: () => "https://93.184.216.34/",
      waitForLoadState: async () => {},
      click: async () => {},
      fill: async () => {},
      waitForTimeout: async () => {},
    };
    const browser = {
      isConnected: () => true,
      newContext: async (opts) => {
        seen.contextOpts = opts;
        return {
          route: async (pattern, handler) => { seen.routes.push({ pattern, handler }); },
          routeWebSocket: async () => {},
          newPage: async () => page,
          close: async () => {},
        };
      },
    };
    return { browser, seen };
  }

  it("refuses private/metadata/non-http first URLs in every method without navigating", async () => {
    const { browser, seen } = fakeBrowser();
    __setEnsureBrowserForTests(async () => browser);
    const eng = new BrowserEngine();
    const attempts = [
      () => eng.fetchRenderedPage("http://169.254.169.254/latest/meta-data/"),
      () => eng.screenshot("http://127.0.0.1/"),
      () => eng.extractData("http://[::1]/", { a: "h1" }),
      () => eng.fillForm("file:///etc/passwd", [{ selector: "#x", value: "y" }]),
      () => eng.scrollAndCapture("http://192.168.0.1/"),
    ];
    for (const attempt of attempts) {
      const r = await attempt();
      assert.equal(r.ok, false);
    }
    assert.deepEqual(seen.gotos, []);
  });

  it("creates contexts with service workers blocked and the guard installed", async () => {
    const { browser, seen } = fakeBrowser();
    __setEnsureBrowserForTests(async () => browser);
    const eng = new BrowserEngine();
    const r = await eng.fetchRenderedPage("https://93.184.216.34/");
    assert.equal(r.ok, true);
    assert.equal(seen.contextOpts.serviceWorkers, "block");
    assert.match(seen.contextOpts.proxy?.server || "", /^http:\/\/127\.0\.0\.1:\d+$/,
      "context runs behind the guard proxy (speculation backstop)");
    assert.ok(seen.routes.some((x) => x.pattern === "**/*"));
    assert.deepEqual(seen.gotos, ["https://93.184.216.34/"]);
  });
});
