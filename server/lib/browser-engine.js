/* global window, document */
/**
 * Browser Engine — Playwright-Based Browser Automation for Concord
 *
 * Provides JS-rendered page fetching, screenshots, data extraction, form filling,
 * and infinite-scroll capture via a shared headless Chromium instance.
 *
 * Singleton pattern: one browser instance shared across all requests.
 * Auto-cleanup on process exit (SIGINT, SIGTERM, beforeExit).
 *
 * All public methods return structured results with provenance metadata
 * (source URL, timestamps, engine version) suitable for DTU creation.
 *
 * Air-gap (audit M2): Chromium is a separate process the fetch guard
 * never sees. Under CONCORD_AIRGAP=1 every method refuses non-local
 * URLs structured `airgap_offline` BEFORE launch, and the browser
 * context route-intercepts every subresource/redirect/websocket
 * request so a local page cannot dial out either. An explicit
 * loopback target (localhost / 127.0.0.0/8 / ::1) still renders
 * locally; without air-gap that same target is SSRF-blocked.
 */

import http from "node:http";
import net from "node:net";
import { randomBytes, timingSafeEqual } from "node:crypto";
import logger from "../logger.js";
import { fetchPublicUrl } from "./public-fetch.js";
import {
  isAirgapEnabled, airgapBrowserRefusal, airgapBrowserRequestAllowed,
} from "./airgap.js";
import { validateSafeFetchUrl, fetchWithPinnedIp, isPrivateIpAddress, explicitLoopbackHost } from "./ssrf-guard.js";

// ── Constants ────────────────────────────────────────────────────────────────

const ENGINE_VERSION = "1.0.0";
const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_VIEWPORT = { width: 1280, height: 720 };
const MAX_SCROLL_ITERATIONS = 50;
const SCROLL_PAUSE_MS = 1500;
const MAX_PAGE_CONTENT_BYTES = 10 * 1024 * 1024; // 10 MB safety cap
const FETCH_FALLBACK_TIMEOUT_MS = 10_000;
const FETCH_FALLBACK_MAX_BYTES = 1_500_000;
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 ConcordOS/2.0";

// ── Singleton State ──────────────────────────────────────────────────────────

/** @type {import('playwright').Browser | null} */
let _browser = null;

/** @type {Promise<import('playwright').Browser> | null} */
let _browserLaunchPromise = null;

/** @type {boolean} */
let _cleanupRegistered = false;

/** @type {(() => Promise<import('playwright').Browser>) | null} */
let _ensureBrowserOverride = null;

/**
 * TEST-ONLY: force fetchRenderedPage's browser launch to succeed or throw
 * without starting Chromium. Pass null to restore the real launcher.
 * @param {(() => Promise<import('playwright').Browser>) | null} fn
 */
export function __setEnsureBrowserForTests(fn) {
  _ensureBrowserOverride = typeof fn === "function" ? fn : null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Lazily import playwright. Allows the server to start even when
 * playwright browsers are not installed — errors surface only when
 * BrowserEngine methods are actually called.
 */
async function getPlaywright() {
  try {
    const pw = await import("playwright");
    return pw.default || pw;
  } catch (err) {
    throw new Error(
      `Playwright is not available: ${err.message}. Install with: npm install playwright && npx playwright install chromium`
    );
  }
}

/**
 * Get or launch the shared browser instance.
 * Uses a launch-promise guard to avoid concurrent launches.
 */
async function ensureBrowser() {
  if (_browser?.isConnected()) return _browser;

  // If a launch is already in flight, wait for it
  if (_browserLaunchPromise) {
    _browser = await _browserLaunchPromise;
    if (_browser?.isConnected()) return _browser;
  }

  _browserLaunchPromise = (async () => {
    const pw = await getPlaywright();
    logger.info?.("[browser-engine] Launching headless Chromium");
    const browser = await pw.chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
    });
    registerCleanup(browser);
    return browser;
  })();

  try {
    _browser = await _browserLaunchPromise;
  } finally {
    _browserLaunchPromise = null;
  }

  return _browser;
}

/**
 * Register process-exit cleanup handlers (once).
 */
function registerCleanup(browser) {
  if (_cleanupRegistered) return;
  _cleanupRegistered = true;

  const cleanup = async () => {
    try {
      if (browser?.isConnected()) {
        logger.info?.("[browser-engine] Closing browser on process exit");
        await browser.close();
      }
    } catch (_e) {
      /* best-effort */
    }
    _browser = null;
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
  process.on("beforeExit", cleanup);
}


// ── Browser URL guard ────────────────────────────────────────────────────────
//
// Every request a page makes — the first navigation, each redirect hop,
// sub-resources, frame and popup loads — is checked before any connection
// and then fetched through the pinned transport, so the connection lands
// on the exact address that was checked (no second, unchecked resolution
// by the browser). The handler is registered on the context, so pages,
// frames, and popups created later inherit it. WebSockets cannot be
// pinned this way, so they are refused; service workers are blocked at
// context creation so they cannot fetch outside this handler.

const GUARD_MAX_BYTES = 16 * 1024 * 1024;
const GUARD_TIMEOUT_MS = 30_000;
// Schemes that never leave the page; everything else non-http(s) is refused.
const IN_PAGE_SCHEMES = new Set(["data:", "blob:", "about:"]);

/**
 * Check one browser target URL. Returns the validator's check object;
 * `ok:false` means the target must not be connected to.
 */
export async function checkBrowserUrl(url, deps = {}) {
  let parsed;
  try { parsed = new URL(String(url)); } catch { return { ok: false, error: "Invalid URL" }; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `Disallowed URL scheme: ${parsed.protocol}` };
  }
  const validate = deps.validate || validateSafeFetchUrl;
  // Explicit loopback may render locally under air-gap (the validator
  // enforces both conditions); every other private target stays blocked.
  return validate(parsed.toString(), { allowExplicitLoopbackInAirgap: true });
}


const BLOCKED_FIRST_HOSTS = new Set(["localhost", "metadata.google.internal", "metadata.goog"]);

/**
 * Synchronous first-address screen run before navigating: scheme, literal
 * non-public addresses, and well-known local/metadata names. Hostnames are
 * resolved and checked per-request by the context guard (which also pins
 * the connection), so no DNS happens here.
 */
export function checkFirstBrowserUrl(url) {
  let parsed;
  try { parsed = new URL(String(url)); } catch { return { ok: false, error: "Invalid URL" }; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `Disallowed URL scheme: ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs with embedded credentials are not allowed" };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  // Air-gap local render: an explicit loopback target is the one
  // private address allowed through; without air-gap it is blocked
  // below exactly like any other non-public target.
  if (isAirgapEnabled() && explicitLoopbackHost(host)) return { ok: true };
  if (!host || BLOCKED_FIRST_HOSTS.has(host) || host.endsWith(".localhost")) {
    return { ok: false, error: "Blocked host" };
  }
  if (/^[0-9.]+$/.test(host) || host.includes(":")) {
    if (isPrivateIpAddress(host)) return { ok: false, error: "Blocked address" };
  }
  return { ok: true };
}

export async function installBrowserUrlGuard(context, deps = {}) {
  const fetchPinned = deps.fetchPinned || fetchWithPinnedIp;
  await context.route("**/*", async (route, request) => {
    const url = request.url();
    let parsed;
    try { parsed = new URL(url); } catch { await route.abort("blockedbyclient").catch(() => {}); return; }
    if (IN_PAGE_SCHEMES.has(parsed.protocol)) {
      await route.continue().catch(() => {});
      return;
    }
    try {
      const check = await checkBrowserUrl(url, deps);
      if (!check.ok) { await route.abort("blockedbyclient"); return; }
      const headers = { ...(request.headers?.() || {}) };
      for (const h of ["host", "content-length", "accept-encoding", "connection"]) delete headers[h];
      let body;
      try { body = request.postDataBuffer?.() || undefined; } catch { body = undefined; }
      // Redirect hops are re-checked and re-pinned inside the transport;
      // a hop to a refused address throws and the request is aborted.
      const res = await fetchPinned(check, {
        method: request.method?.() || "GET",
        headers,
        body,
        maxBytes: GUARD_MAX_BYTES,
        timeoutMs: GUARD_TIMEOUT_MS,
        // Redirect hops revalidate under the same air-gap loopback rule.
        validateOpts: { allowExplicitLoopbackInAirgap: true },
      });
      const outHeaders = {};
      res.headers?.forEach?.((value, key) => { outHeaders[key] = value; });
      // Speculation-Rules is dropped here: a header-delivered ruleset
      // would start speculative loads the route guard never sees. The
      // guard proxy below is the backstop for every other spelling.
      for (const h of ["content-encoding", "content-length", "transfer-encoding", "connection", "speculation-rules"]) delete outHeaders[h];
      const buf = res.status === 204 || res.status === 304
        ? Buffer.alloc(0)
        : Buffer.from(await res.arrayBuffer());
      await route.fulfill({ status: res.status, headers: outHeaders, body: buf });
    } catch {
      await route.abort("failed").catch(() => {});
    }
  });
  // Fail closed: without websocket interception a page could open a
  // socket straight to a non-public address, bypassing the route guard.
  if (typeof context.routeWebSocket !== "function") {
    throw new Error("browser context cannot intercept websockets; refusing to navigate unguarded");
  }
  await context.routeWebSocket("**/*", async (ws) => {
    try { await ws.close({ code: 1008, reason: "blocked" }); } catch { /* already closed */ }
  });
}

// ── Guard proxy (speculation backstop) ───────────────────────────────────────
//
// Context routing does not see speculative loads: a speculation-rules
// prefetch/prerender (static script, dynamically injected script, or
// Speculation-Rules response header) connects straight from the browser
// to the target, bypassing the route guard entirely — verified live
// against a loopback target. The context therefore also runs behind a
// loopback proxy that applies the same check to anything the browser
// tries to connect to directly: plain-HTTP requests are validated and
// fetched through the pinned transport, CONNECT tunnels are opened only
// to the validated address on port 443, and upgrades (websockets) are
// refused. Normal page traffic is fulfilled by the route guard and
// never reaches the proxy; only bypass traffic does. The proxy requires
// a per-instance credential so other local processes cannot use it as
// an open relay.

export async function createGuardProxy(deps = {}) {
  const fetchPinned = deps.fetchPinned || fetchWithPinnedIp;
  const username = "concord-guard";
  const password = randomBytes(24).toString("hex");
  const expectedAuth = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const authorized = (req) => {
    const got = String(req.headers?.["proxy-authorization"] || "");
    const a = Buffer.from(got);
    const b = Buffer.from(expectedAuth);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const server = http.createServer(async (req, res) => {
    if (!authorized(req)) {
      res.writeHead(407, { "proxy-authenticate": 'Basic realm="concord-guard"' });
      res.end();
      return;
    }
    try {
      const check = await checkBrowserUrl(req.url, deps);
      if (!check.ok) { res.writeHead(403); res.end(); return; }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > GUARD_MAX_BYTES) { res.writeHead(413); res.end(); req.destroy(); return; }
        chunks.push(chunk);
      }
      const headers = { ...(req.headers || {}) };
      for (const h of ["host", "content-length", "accept-encoding", "connection", "proxy-authorization", "proxy-connection"]) delete headers[h];
      const upstream = await fetchPinned(check, {
        method: req.method || "GET",
        headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
        maxBytes: GUARD_MAX_BYTES,
        timeoutMs: GUARD_TIMEOUT_MS,
        // Redirect hops revalidate under the same air-gap loopback rule.
        validateOpts: { allowExplicitLoopbackInAirgap: true },
      });
      const outHeaders = {};
      upstream.headers?.forEach?.((value, key) => { outHeaders[key] = value; });
      for (const h of ["content-encoding", "content-length", "transfer-encoding", "connection", "speculation-rules"]) delete outHeaders[h];
      const buf = upstream.status === 204 || upstream.status === 304
        ? Buffer.alloc(0)
        : Buffer.from(await upstream.arrayBuffer());
      outHeaders["content-length"] = String(buf.length);
      res.writeHead(upstream.status, outHeaders);
      res.end(buf);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });

  server.on("connect", async (req, clientSocket, head) => {
    const refuse = (status) => {
      clientSocket.write(`HTTP/1.1 ${status} Forbidden\r\nConnection: close\r\n\r\n`);
      clientSocket.destroy();
    };
    if (!authorized(req)) { refuse(407); return; }
    // req.url is the authority (host:port). Only TLS to a validated
    // public address on the standard port is tunnelled; anything else
    // the route guard would have handled is not speculative traffic.
    let authority;
    try { authority = new URL(`https://${req.url}`); } catch { refuse(403); return; }
    if (authority.port && authority.port !== "443") { refuse(403); return; }
    let check;
    try {
      check = await checkBrowserUrl(authority.toString(), deps);
    } catch { refuse(403); return; }
    if (!check.ok || !check.resolvedIp) { refuse(403); return; }
    const upstream = net.connect(443, check.resolvedIp, () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.setTimeout(GUARD_TIMEOUT_MS, () => upstream.destroy());
    upstream.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => upstream.destroy());
  });

  // WebSocket (and any other) upgrades are refused, matching the
  // route-level websocket block.
  server.on("upgrade", (req, socket) => {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const { port } = server.address();
  return {
    proxy: { server: `http://127.0.0.1:${port}`, username, password },
    close: () => new Promise((resolve) => { server.close(() => resolve()); }),
  };
}

let _guardProxyPromise = null;
function ensureGuardProxy() {
  if (!_guardProxyPromise) {
    _guardProxyPromise = createGuardProxy().catch((err) => {
      _guardProxyPromise = null;
      throw err;
    });
  }
  return _guardProxyPromise;
}

async function launchBrowser() {
  const launch = _ensureBrowserOverride || ensureBrowser;
  return launch();
}

/**
 * Create a fresh page with standard settings.
 * @param {import('playwright').Browser} browser
 * @param {object} opts
 * @returns {Promise<import('playwright').Page>}
 */
async function createPage(browser, opts = {}) {
  // The guard proxy is part of the URL guard: without it speculative
  // loads connect unchecked, so a proxy that cannot start means no
  // navigation at all (fail closed, same as the websocket check).
  const guardProxy = await ensureGuardProxy();
  const context = await browser.newContext({
    viewport: opts.viewport || DEFAULT_VIEWPORT,
    userAgent: opts.userAgent || USER_AGENT,
    javaScriptEnabled: opts.javaScriptEnabled !== false,
    serviceWorkers: "block",
    proxy: guardProxy.proxy,
  });

  // URL guard first: later-registered routes run first, so the optional
  // media block below still short-circuits before any fetch happens.
  // If the guard cannot be installed the context is closed, never used.
  try {
    await installBrowserUrlGuard(context);
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }

  // Block heavy resources when we only need text content
  if (opts.blockMedia) {
    await context.route(
      /\.(png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|eot|mp4|webm|ogg|mp3)$/i,
      (route) => route.abort()
    );
  }

  // Air-gap: intercept EVERY request (document, subresource, redirect,
  // websocket) and abort anything non-local. Registered last so it runs
  // before the blockMedia handler; allowed requests fall through to it.
  if (isAirgapEnabled() && typeof context.route === "function") {
    await context.route("**/*", async (route) => {
      const reqUrl = typeof route.request === "function" ? route.request().url() : "";
      if (airgapBrowserRequestAllowed(reqUrl)) {
        if (typeof route.fallback === "function") return route.fallback();
        return route.continue();
      }
      return route.abort("blockedbyclient");
    });
  }

  const page = await context.newPage();
  page.setDefaultTimeout(opts.timeout || DEFAULT_TIMEOUT);
  return page;
}

/**
 * Build provenance metadata for every result.
 */
function provenance(url, extra = {}) {
  return {
    sourceUrl: url,
    fetchedAt: new Date().toISOString(),
    via: "browser-engine",
    engineVersion: ENGINE_VERSION,
    rendered: true,
    ...extra,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// BrowserEngine Class
// ══════════════════════════════════════════════════════════════════════════════

export class BrowserEngine {
  /**
   * @param {object} [config]
   * @param {number} [config.timeout] - Default navigation timeout in ms
   * @param {{width: number, height: number}} [config.viewport] - Default viewport
   */
  constructor(config = {}) {
    this.timeout = config.timeout || DEFAULT_TIMEOUT;
    this.viewport = config.viewport || DEFAULT_VIEWPORT;
  }

  /**
   * Fetch a fully JS-rendered page. Returns the final HTML and extracted
   * text content after all scripts have executed.
   *
   * @param {string} url - URL to fetch
   * @param {object} [options]
   * @param {number} [options.timeout] - Navigation timeout
   * @param {string} [options.waitFor] - CSS selector to wait for before capturing
   * @returns {Promise<{ok: boolean, html: string, text: string, title: string, provenance: object}>}
   */
  async fetchRenderedPage(url, options = {}) {
    if (!url) throw new Error("url is required");
    const refusal = airgapBrowserRefusal(url, "browser");
    if (refusal) return { ...refusal, url, provenance: provenance(url, { error: "airgap_offline", rendered: false }) };
    const firstCheck = checkFirstBrowserUrl(url);
    if (!firstCheck.ok) {
      return { ok: false, error: "target blocked (private or invalid address)", url, provenance: provenance(url, { error: "blocked", rendered: false }) };
    }
    let browser;
    try {
      browser = await launchBrowser();
    } catch (err) {
      if (isChromiumUnavailable(err)) {
        logger.warn?.(`[browser-engine] Chromium unavailable; using fetch fallback for ${url}: ${err?.message}`);
        return fetchHtmlFallback(url, options);
      }
      return {
        ok: false,
        error: err?.message || String(err),
        url,
        provenance: provenance(url, { error: err?.message, rendered: false }),
      };
    }
    const page = await createPage(browser, {
      timeout: options.timeout || this.timeout,
      viewport: this.viewport,
      blockMedia: true,
    });

    try {
      await page.goto(url, {
        waitUntil: "networkidle",
        timeout: options.timeout || this.timeout,
      });

      if (options.waitFor) {
        await page.waitForSelector(options.waitFor, {
          timeout: Math.min(options.timeout || this.timeout, 15_000),
        });
      }

      const html = await page.content();
      const title = await page.title();
      const text = await page.evaluate(() => {
        // Remove script/style tags before extracting text
         
        const clone = document.body.cloneNode(true);
        for (const el of clone.querySelectorAll("script, style, noscript")) {
          el.remove();
        }
        return clone.innerText || clone.textContent || "";
      });

      // Safety cap
      const cappedHtml =
        html.length > MAX_PAGE_CONTENT_BYTES
          ? html.slice(0, MAX_PAGE_CONTENT_BYTES)
          : html;
      const cappedText =
        text.length > MAX_PAGE_CONTENT_BYTES
          ? text.slice(0, MAX_PAGE_CONTENT_BYTES)
          : text;

      return {
        ok: true,
        html: cappedHtml,
        text: cappedText,
        title,
        url,
        provenance: provenance(url, { contentLength: cappedHtml.length }),
      };
    } catch (err) {
      logger.warn?.("[browser-engine] fetchRenderedPage failed", {
        url,
        error: err.message,
      });
      return {
        ok: false,
        error: err.message,
        url,
        provenance: provenance(url, { error: err.message }),
      };
    } finally {
      await page.context().close().catch(() => {});
    }
  }

  /**
   * Capture a screenshot of a URL.
   *
   * @param {string} url
   * @param {object} [options]
   * @param {boolean} [options.fullPage] - Capture full page (default: false)
   * @param {number} [options.timeout]
   * @param {{width: number, height: number}} [options.viewport]
   * @param {string} [options.waitFor] - CSS selector to wait for
   * @returns {Promise<{ok: boolean, buffer: Buffer, mimeType: string, provenance: object}>}
   */
  async screenshot(url, options = {}) {
    if (!url) throw new Error("url is required");
    const refusal = airgapBrowserRefusal(url, "browser");
    if (refusal) return { ...refusal, url, provenance: provenance(url, { error: "airgap_offline" }) };
    const firstCheck = checkFirstBrowserUrl(url);
    if (!firstCheck.ok) return { ok: false, error: "target blocked (private or invalid address)", url, provenance: provenance(url, { error: "blocked" }) };
    const browser = await (_ensureBrowserOverride || launchBrowser)();
    const page = await createPage(browser, {
      timeout: options.timeout || this.timeout,
      viewport: options.viewport || this.viewport,
    });

    try {
      await page.goto(url, {
        waitUntil: "networkidle",
        timeout: options.timeout || this.timeout,
      });

      if (options.waitFor) {
        await page.waitForSelector(options.waitFor, {
          timeout: Math.min(options.timeout || this.timeout, 15_000),
        });
      }

      const buffer = await page.screenshot({
        fullPage: options.fullPage || false,
        type: "png",
      });

      return {
        ok: true,
        buffer,
        mimeType: "image/png",
        provenance: provenance(url, { bytes: buffer.length }),
      };
    } catch (err) {
      logger.warn?.("[browser-engine] screenshot failed", {
        url,
        error: err.message,
      });
      return {
        ok: false,
        error: err.message,
        url,
        provenance: provenance(url, { error: err.message }),
      };
    } finally {
      await page.context().close().catch(() => {});
    }
  }

  /**
   * Extract specific data from a page using CSS selectors.
   *
   * @param {string} url
   * @param {Object<string, string>} selectors - Map of name → CSS selector
   * @param {object} [options]
   * @param {number} [options.timeout]
   * @param {string} [options.waitFor] - CSS selector to wait for before extracting
   * @returns {Promise<{ok: boolean, data: Object<string, string[]>, provenance: object}>}
   */
  async extractData(url, selectors, options = {}) {
    if (!url) throw new Error("url is required");
    if (!selectors || typeof selectors !== "object") {
      throw new Error("selectors must be an object mapping names to CSS selectors");
    }
    const refusal = airgapBrowserRefusal(url, "browser");
    if (refusal) return { ...refusal, url, provenance: provenance(url, { error: "airgap_offline" }) };
    const firstCheck = checkFirstBrowserUrl(url);
    if (!firstCheck.ok) return { ok: false, error: "target blocked (private or invalid address)", url, provenance: provenance(url, { error: "blocked" }) };
    const browser = await (_ensureBrowserOverride || launchBrowser)();
    const page = await createPage(browser, {
      timeout: options.timeout || this.timeout,
      viewport: this.viewport,
      blockMedia: true,
    });

    try {
      await page.goto(url, {
        waitUntil: "networkidle",
        timeout: options.timeout || this.timeout,
      });

      if (options.waitFor) {
        await page.waitForSelector(options.waitFor, {
          timeout: Math.min(options.timeout || this.timeout, 15_000),
        });
      }

      const data = {};
      for (const [name, selector] of Object.entries(selectors)) {
        try {
          data[name] = await page.$$eval(selector, (els) =>
            els.map((el) => ({
              text: (el.innerText || el.textContent || "").trim(),
              href: el.href || null,
              src: el.src || null,
              html: el.innerHTML?.slice(0, 2000) || "",
            }))
          );
        } catch (_e) {
          data[name] = [];
        }
      }

      return {
        ok: true,
        data,
        url,
        provenance: provenance(url, {
          selectorCount: Object.keys(selectors).length,
        }),
      };
    } catch (err) {
      logger.warn?.("[browser-engine] extractData failed", {
        url,
        error: err.message,
      });
      return {
        ok: false,
        error: err.message,
        url,
        provenance: provenance(url, { error: err.message }),
      };
    } finally {
      await page.context().close().catch(() => {});
    }
  }

  /**
   * Fill and submit a form on a page.
   *
   * @param {string} url
   * @param {Array<{selector: string, value: string, type?: string}>} fields
   * @param {object} [options]
   * @param {string} [options.submitSelector] - Selector for submit button (default: auto-detect)
   * @param {number} [options.timeout]
   * @returns {Promise<{ok: boolean, finalUrl: string, title: string, text: string, provenance: object}>}
   */
  async fillForm(url, fields, options = {}) {
    if (!url) throw new Error("url is required");
    if (!Array.isArray(fields) || fields.length === 0) {
      throw new Error("fields must be a non-empty array of {selector, value}");
    }
    const refusal = airgapBrowserRefusal(url, "browser");
    if (refusal) return { ...refusal, url, provenance: provenance(url, { error: "airgap_offline" }) };
    const firstCheck = checkFirstBrowserUrl(url);
    if (!firstCheck.ok) return { ok: false, error: "target blocked (private or invalid address)", url, provenance: provenance(url, { error: "blocked" }) };
    const browser = await (_ensureBrowserOverride || launchBrowser)();
    const page = await createPage(browser, {
      timeout: options.timeout || this.timeout,
      viewport: this.viewport,
    });

    try {
      await page.goto(url, {
        waitUntil: "networkidle",
        timeout: options.timeout || this.timeout,
      });

      // Fill each field
      for (const field of fields) {
        const { selector, value, type } = field;
        if (!selector || value === undefined) continue;

        if (type === "select") {
          await page.selectOption(selector, value);
        } else if (type === "checkbox") {
          const checked = await page.$eval(selector, (el) => el.checked);
          if ((value === "true" || value === true) !== checked) {
            await page.click(selector);
          }
        } else if (type === "file") {
          await page.setInputFiles(selector, value);
        } else {
          await page.fill(selector, String(value));
        }
      }

      // Submit
      const submitSelector =
        options.submitSelector ||
        'button[type="submit"], input[type="submit"], form button:last-of-type';

      await page.click(submitSelector);

      // Wait for navigation or network idle after submit
      await page
        .waitForLoadState("networkidle", { timeout: 15_000 })
        .catch(() => {});

      const finalUrl = page.url();
      const title = await page.title();
      const text = await page.evaluate(() => {
         
        const clone = document.body.cloneNode(true);
        for (const el of clone.querySelectorAll("script, style, noscript")) {
          el.remove();
        }
        return (clone.innerText || clone.textContent || "").slice(0, 50_000);
      });

      return {
        ok: true,
        finalUrl,
        title,
        text,
        provenance: provenance(url, { finalUrl, formFields: fields.length }),
      };
    } catch (err) {
      logger.warn?.("[browser-engine] fillForm failed", {
        url,
        error: err.message,
      });
      return {
        ok: false,
        error: err.message,
        url,
        provenance: provenance(url, { error: err.message }),
      };
    } finally {
      await page.context().close().catch(() => {});
    }
  }

  /**
   * Scroll a page incrementally (infinite-scroll capture), collecting content
   * as new elements load. Returns accumulated text and page snapshots.
   *
   * @param {string} url
   * @param {object} [options]
   * @param {number} [options.maxScrolls] - Max scroll iterations (default: 50)
   * @param {number} [options.scrollPauseMs] - Pause between scrolls (default: 1500)
   * @param {number} [options.timeout]
   * @param {string} [options.itemSelector] - CSS selector for individual items to collect
   * @returns {Promise<{ok: boolean, items: string[], totalHeight: number, scrolls: number, provenance: object}>}
   */
  async scrollAndCapture(url, options = {}) {
    if (!url) throw new Error("url is required");
    const refusal = airgapBrowserRefusal(url, "browser");
    if (refusal) return { ...refusal, url, provenance: provenance(url, { error: "airgap_offline" }) };
    const firstCheck = checkFirstBrowserUrl(url);
    if (!firstCheck.ok) return { ok: false, error: "target blocked (private or invalid address)", url, provenance: provenance(url, { error: "blocked" }) };
    const browser = await (_ensureBrowserOverride || launchBrowser)();
    const page = await createPage(browser, {
      timeout: options.timeout || this.timeout,
      viewport: this.viewport,
    });

    const maxScrolls = Math.min(
      options.maxScrolls || MAX_SCROLL_ITERATIONS,
      MAX_SCROLL_ITERATIONS
    );
    const pauseMs = options.scrollPauseMs || SCROLL_PAUSE_MS;

    try {
      await page.goto(url, {
        waitUntil: "networkidle",
        timeout: options.timeout || this.timeout,
      });

      let previousHeight = 0;
      let scrollCount = 0;
      const items = [];
      const seenTexts = new Set();

      for (let i = 0; i < maxScrolls; i++) {
        // Collect items if selector provided
        if (options.itemSelector) {
          const newItems = await page.$$eval(
            options.itemSelector,
            (els) => els.map((el) => (el.innerText || el.textContent || "").trim())
          );
          for (const item of newItems) {
            if (item && !seenTexts.has(item)) {
              seenTexts.add(item);
              items.push(item);
            }
          }
        }

        // Scroll to bottom
        const currentHeight = await page.evaluate(() => {
           
          window.scrollTo(0, document.body.scrollHeight);
           
          return document.body.scrollHeight;
        });

        scrollCount++;

        // If height hasn't changed, content is fully loaded
        if (currentHeight === previousHeight) break;
        previousHeight = currentHeight;

        // Wait for new content to load
        await page.waitForTimeout(pauseMs);
      }

      // Final collection pass
      if (options.itemSelector) {
        const finalItems = await page.$$eval(
          options.itemSelector,
          (els) => els.map((el) => (el.innerText || el.textContent || "").trim())
        );
        for (const item of finalItems) {
          if (item && !seenTexts.has(item)) {
            seenTexts.add(item);
            items.push(item);
          }
        }
      }

      // If no item selector, grab full page text
      if (!options.itemSelector) {
        const fullText = await page.evaluate(() => {
           
          const clone = document.body.cloneNode(true);
          for (const el of clone.querySelectorAll("script, style, noscript")) {
            el.remove();
          }
          return (clone.innerText || clone.textContent || "").trim();
        });
        items.push(fullText.slice(0, MAX_PAGE_CONTENT_BYTES));
      }

      return {
        ok: true,
        items,
        totalHeight: previousHeight,
        scrolls: scrollCount,
        url,
        provenance: provenance(url, {
          scrolls: scrollCount,
          itemCount: items.length,
          totalHeight: previousHeight,
        }),
      };
    } catch (err) {
      logger.warn?.("[browser-engine] scrollAndCapture failed", {
        url,
        error: err.message,
      });
      return {
        ok: false,
        error: err.message,
        url,
        provenance: provenance(url, { error: err.message }),
      };
    } finally {
      await page.context().close().catch(() => {});
    }
  }

  /**
   * Gracefully close the shared browser instance.
   * Call this during server shutdown for clean cleanup.
   */
  async close() {
    if (_browser?.isConnected()) {
      logger.info?.("[browser-engine] Closing browser instance");
      await _browser.close().catch(() => {});
      _browser = null;
    }
  }

  /**
   * Check if the browser instance is currently active.
   */
  isActive() {
    return _browser?.isConnected() || false;
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// Module-Level Singleton Export
// ══════════════════════════════════════════════════════════════════════════════

/** Shared singleton instance with default config */
export const browserEngine = new BrowserEngine();

/**
 * The engine instance callers (browse_url) already expect. Chromium may
 * still be absent; fetchRenderedPage falls back to a plain HTTP fetch then.
 */
export function getBrowserEngine() {
  return browserEngine;
}

function isChromiumUnavailable(err) {
  const msg = String(err?.message || err || "");
  return /playwright is not available|executable doesn't exist|failed to launch|browsertype\.launch/i.test(msg);
}

function decodeHtmlEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&sol;/gi, "/")
    .replace(/&colon;/gi, ":")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&amp;/gi, "&");
}

function safeCodePoint(n) {
  if (!Number.isFinite(n) || n <= 0 || n > 0x10FFFF) return "";
  try { return String.fromCodePoint(n); } catch { return ""; }
}

// script/style/noscript are raw text, textarea is RCDATA, template
// content is inert, head is chrome: none of their text is readable
// page text, and markup spelled inside them is not markup.
const _SKIP_HTML = new Set(["script", "style", "noscript", "head", "textarea", "template"]);
const _BLOCK_HTML = new Set(["br", "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "blockquote", "section", "article"]);

function isHtmlSpace(c) {
  return c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f";
}

/**
 * One tag starting at `src[start] === "<"`, parsed the way a
 * tokenizer reads it. Tag names run to ASCII whitespace, "/", or
 * ">" — NBSP/VT are name characters in HTML, so
 * <script\u00a0type=...> is an unknown element, not a script. A
 * start/end tag needs an ASCII letter after "<"/"</"; anything else
 * is literal text or a bogus comment. Attributes are parsed
 * properly (quoted values may contain ">" and "/>", duplicate names
 * keep the first value, an unquoted value swallows a trailing "/"
 * so <foo a=b/> is NOT self-closing, and a stray "/" before an
 * attribute name or before ">" with space after it is reconsumed,
 * not self-closing) because foreign-content tracking depends on
 * them: annotation-xml encoding and font color/face/size decide
 * integration points and breakouts. Returns null when `<` is not a
 * tag so the caller keeps that character. An unclosed `<...` with
 * no `>` is literal text through EOF (still one pass).
 */
function readHtmlTag(src, start) {
  const n = src.length;
  let i = start + 1;
  if (i >= n) return null;
  const lead = src[i];
  if (lead === "!" || lead === "?") {
    const end = src.indexOf(">", i);
    if (end < 0) return { literal: true, end: n };
    return { decl: true, end: end + 1 };
  }
  let closing = false;
  if (lead === "/") {
    closing = true;
    i += 1;
  }
  if (!/[a-z]/i.test(src[i] || "")) return null;
  const nameStart = i;
  while (i < n && !isHtmlSpace(src[i]) && src[i] !== "/" && src[i] !== ">") i += 1;
  const name = src.slice(nameStart, i);
  const attrs = new Map();
  while (i < n) {
    while (i < n && isHtmlSpace(src[i])) i += 1;
    if (i >= n) break;
    if (src[i] === ">") return { name, closing, attrs, selfClosing: false, end: i + 1 };
    if (src[i] === "/") {
      if (src[i + 1] === ">") return { name, closing, attrs, selfClosing: true, end: i + 2 };
      i += 1; // stray slash: reconsumed as before-attribute-name
      continue;
    }
    const attrStart = i;
    while (i < n && !isHtmlSpace(src[i]) && src[i] !== "=" && src[i] !== "/" && src[i] !== ">") i += 1;
    const attrName = src.slice(attrStart, i).toLowerCase();
    while (i < n && isHtmlSpace(src[i])) i += 1;
    let value = "";
    if (src[i] === "=") {
      i += 1;
      while (i < n && isHtmlSpace(src[i])) i += 1;
      const quote = src[i];
      if (quote === '"' || quote === "'") {
        const valueStart = i + 1;
        const valueEnd = src.indexOf(quote, valueStart);
        if (valueEnd < 0) return { literal: true, end: n };
        value = src.slice(valueStart, valueEnd);
        i = valueEnd + 1;
      } else {
        const valueStart = i;
        while (i < n && !isHtmlSpace(src[i]) && src[i] !== ">") i += 1;
        value = src.slice(valueStart, i);
      }
    }
    if (attrName && !attrs.has(attrName)) attrs.set(attrName, decodeHtmlEntities(value));
  }
  return { literal: true, end: n };
}

const _VOID_HTML = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
// Start tags that break out of foreign content (svg/math) back into
// HTML parsing. <font> only breaks out with color/face/size present.
const _FOREIGN_BREAKOUT = new Set([
  "b", "big", "blockquote", "body", "br", "center", "code", "dd", "div",
  "dl", "dt", "em", "embed", "h1", "h2", "h3", "h4", "h5", "h6", "head",
  "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol", "p",
  "pre", "ruby", "s", "small", "span", "strong", "strike", "sub", "sup",
  "table", "tt", "u", "ul", "var",
]);
const _MATH_TEXT_INTEGRATION = new Set(["mi", "mo", "mn", "ms", "mtext"]);
const _SVG_INTEGRATION = new Set(["foreignobject", "desc", "title"]);

function _attrValue(attrs, name) {
  if (!attrs) return null;
  const v = typeof attrs.get === "function" ? attrs.get(name) : attrs[name];
  return v == null ? null : String(v);
}

/**
 * Foreign-content (svg/math) context tracker for the HTML scanners.
 * Inside foreign content, <![CDATA[...]]> is a real CDATA section
 * running to "]]>", self-closing tags close, and script is an SVG/
 * MathML script, not an HTML data block. HTML integration points
 * (svg foreignObject/desc/title, math annotation-xml with an HTML
 * encoding, MathML text elements) switch children back to HTML, and
 * breakout start tags pop out of foreign content entirely.
 */
export function createHtmlForeignTracker() {
  const stack = []; // { name, foreign, integration, root }
  const top = () => stack[stack.length - 1] || null;
  const inForeign = () => {
    const t = top();
    return !!(t && t.foreign && !t.integration);
  };
  return {
    inForeign,
    /** Record a start tag. Returns true when it was foreign content. */
    start(rawName, attrs = null, selfClosing = false) {
      const name = String(rawName || "").toLowerCase();
      if (inForeign()
        && (_FOREIGN_BREAKOUT.has(name)
          || (name === "font" && ["color", "face", "size"].some((a) => _attrValue(attrs, a) != null)))) {
        while (inForeign()) stack.pop();
      }
      if (name === "svg" || name === "math") {
        if (!selfClosing) stack.push({ name, foreign: true, integration: false, root: name });
        return true;
      }
      if (inForeign()) {
        const root = top().root;
        const encoding = (_attrValue(attrs, "encoding") || "")
          .replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, "").toLowerCase();
        const integration = (root === "svg" && _SVG_INTEGRATION.has(name))
          || (root === "math" && _MATH_TEXT_INTEGRATION.has(name))
          || (root === "math" && name === "annotation-xml"
            && (encoding === "text/html" || encoding === "application/xhtml+xml"));
        if (!selfClosing) stack.push({ name, foreign: true, integration, root });
        return true;
      }
      if (stack.length && !_VOID_HTML.has(name)) {
        // HTML content inside an integration point; the self-closing
        // slash is ignored on non-void HTML elements.
        stack.push({ name, foreign: false, integration: false, root: top().root });
      }
      return false;
    },
    /** Record an end tag; returns the matched entry or null. */
    close(rawName) {
      const name = String(rawName || "").toLowerCase();
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].name === name) {
          const [matched] = stack.splice(k);
          return matched;
        }
      }
      return null;
    },
  };
}

/**
 * Readable text from a raw HTML document. Drops script/style/head chrome
 * and decodes the common entities. Single left-to-right pass — tag names
 * are case-insensitive, only ASCII whitespace separates a tag name from
 * its attributes, and CDATA sections in svg/math foreign content are
 * text running to "]]>", never markup.
 */
export function extractReadableText(html) {
  const src = String(html || "");
  const n = src.length;
  const textParts = [];
  const titleParts = [];
  let skip = "";
  let skipDepth = 0; // nested <template> inside a skipped template
  let skipRaw = ""; // raw-text element nested inside a skipped template
  let skipForeign = false; // the skipped script/style is foreign (CDATA still applies)
  let inTitle = false;
  let i = 0;
  const foreign = createHtmlForeignTracker();
  // Raw-text/RCDATA skips: markup spelled inside is text, so the
  // foreign tracker and CDATA handling stay out of them. Template and
  // head skips are structural: their contents are still parsed.
  const rawSkip = () => skip === "script" || skip === "style"
    || skip === "textarea" || skip === "noscript" || skip === "plaintext";

  const pushText = (s) => {
    if (s && !skip) textParts.push(s);
  };
  const pushTitle = (s) => {
    if (s && inTitle) titleParts.push(s);
  };

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      const rest = src.slice(i);
      pushText(rest);
      pushTitle(rest);
      break;
    }
    if (lt > i) {
      const chunk = src.slice(i, lt);
      pushText(chunk);
      pushTitle(chunk);
    }
    if (src.startsWith("<![CDATA[", lt) && foreign.inForeign() && (!rawSkip() || skipForeign)) {
      // Foreign-content CDATA: literal text to "]]>". A "</svg>" or
      // "<script>" spelled inside closes/opens nothing.
      const end = src.indexOf("]]>", lt + 9);
      pushText(end < 0 ? src.slice(lt + 9) : src.slice(lt + 9, end));
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith("<!--", lt)) {
      // <!--> and <!---> are complete (abruptly closed) comments;
      // --!> also ends one. Otherwise the first --> does.
      let end;
      if (src.startsWith("<!-->", lt)) end = lt + 5;
      else if (src.startsWith("<!--->", lt)) end = lt + 6;
      else {
        const plain = src.indexOf("-->", lt + 4);
        const bang = src.indexOf("--!>", lt + 4);
        end = bang >= 0 && (plain < 0 || bang < plain) ? bang + 4
          : plain >= 0 ? plain + 3 : n;
      }
      i = end;
      pushText(" ");
      continue;
    }
    const tag = readHtmlTag(src, lt);
    if (!tag) {
      pushText("<");
      pushTitle("<");
      i = lt + 1;
      continue;
    }
    if (tag.literal) {
      const rest = src.slice(lt);
      pushText(rest);
      pushTitle(rest);
      break;
    }
    i = tag.end;
    if (tag.decl) {
      pushText(" ");
      continue;
    }
    const name = tag.name.toLowerCase();
    const foreignBefore = foreign.inForeign();
    const headStructure = skip === "head" && (name === "title" || name === "head");
    if (skip && !headStructure) {
      if (skip === "template") {
        if (skipRaw) {
          if (tag.closing && name === skipRaw) { skipRaw = ""; skipForeign = false; }
          continue;
        }
        if (!tag.closing && !(foreignBefore && tag.selfClosing)
          && (name === "script" || name === "style"
            || (!foreignBefore && (name === "textarea" || name === "noscript")))) {
          skipRaw = name;
          skipForeign = foreignBefore;
          continue;
        }
        if (!tag.closing && name === "template" && !foreignBefore) {
          skipDepth += 1;
        } else if (tag.closing && name === "template") {
          const matched = foreign.close(name);
          if (!matched?.foreign) {
            if (skipDepth > 0) skipDepth -= 1;
            else { skip = ""; pushText(" "); }
          }
          continue;
        }
        if (tag.closing) foreign.close(name);
        else foreign.start(name, tag.attrs, tag.selfClosing);
        continue;
      }
      if (tag.closing && name === skip && skip !== "plaintext") {
        skip = "";
        skipForeign = false;
        pushText(" ");
      }
      continue;
    }
    if (tag.closing) {
      foreign.close(name);
      if (!foreignBefore && name === "title") inTitle = false;
      if (name === "head") skip = "";
      pushText(_BLOCK_HTML.has(name) ? "\n" : " ");
      continue;
    }
    if (foreignBefore) {
      // Foreign script/style bodies are not readable text; other
      // foreign elements (text, desc, integration points) are tracked
      // so their text and CDATA land in the right context. A breakout
      // start tag pops back to HTML inside the tracker.
      if ((name === "script" || name === "style") && !tag.selfClosing) {
        skip = name; skipDepth = 0; skipForeign = true; continue;
      }
      foreign.start(name, tag.attrs, tag.selfClosing);
      pushText(" ");
      continue;
    }
    if (name === "title") {
      inTitle = true;
      continue;
    }
    if (name === "plaintext") {
      skip = "plaintext"; // rest of the document is text, never readable markup
      continue;
    }
    // The self-closing slash is ignored on non-void HTML elements:
    // <script/> and <style/> still open a raw-text block that runs to
    // the matching close tag, so the body is dropped either way.
    if (_SKIP_HTML.has(name)) {
      skip = name;
      skipDepth = 0;
      skipRaw = "";
      continue;
    }
    foreign.start(name, tag.attrs, tag.selfClosing);
    pushText(name === "br" ? "\n" : " ");
  }

  const title = decodeHtmlEntities(titleParts.join("")).replace(/\s+/g, " ").trim();
  const text = decodeHtmlEntities(textParts.join(""))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}

async function readBodyCapped(res, maxBytes) {
  const reader = res?.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    const capped = buf.subarray(0, maxBytes);
    return { html: capped.toString("utf8"), truncated: buf.length > maxBytes, bytes: capped.length };
  }
  const chunks = [];
  let received = 0;
  let truncated = false;
  while (received < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    const bytes = Buffer.from(value);
    const room = maxBytes - received;
    if (bytes.length > room) {
      chunks.push(bytes.subarray(0, room));
      received += room;
      truncated = true;
      break;
    }
    chunks.push(bytes);
    received += bytes.length;
  }
  try { await reader.cancel(); } catch { /* producer may already be done */ }
  return { html: Buffer.concat(chunks).toString("utf8"), truncated, bytes: received };
}

/**
 * Plain HTTP fetch + tag strip, used when Playwright Chromium is not installed.
 * The result is labeled as a fetch fallback (not a JS-rendered page).
 */
export async function fetchHtmlFallback(url, options = {}) {
  const refusal = airgapBrowserRefusal(url, "browser");
  if (refusal) {
    return {
      ...refusal,
      url,
      fallback: "fetch",
      label: "fetch fallback",
      provenance: provenance(url, { via: "fetch-fallback", rendered: false, label: "fetch fallback", error: "airgap_offline" }),
    };
  }
  // options.timeout / options.maxBytes are caller-controlled. An unbounded
  // timer delay or read limit is resource exhaustion — both sit under the
  // module ceilings (10s, 1.5MB).
  let timeoutMs = Number(options.timeout);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = FETCH_FALLBACK_TIMEOUT_MS;
  let maxBytes = Math.floor(Number(options.maxBytes));
  if (!Number.isFinite(maxBytes) || maxBytes <= 0 || maxBytes > FETCH_FALLBACK_MAX_BYTES) {
    maxBytes = FETCH_FALLBACK_MAX_BYTES;
  }
  const ctrl = new AbortController();
  // The timer delay is a resource-exhaustion sink. The call that receives a
  // caller-supplied number sits in the true branch of `< ceiling`; the other
  // branch passes the constant. An assignment after `>` is not enough — the
  // use has to be in the checked branch.
  let timer;
  if (timeoutMs < FETCH_FALLBACK_TIMEOUT_MS) {
    timer = setTimeout(() => ctrl.abort(), timeoutMs);
  } else {
    timeoutMs = FETCH_FALLBACK_TIMEOUT_MS;
    timer = setTimeout(() => ctrl.abort(), FETCH_FALLBACK_TIMEOUT_MS);
  }
  try {
    const res = await fetchPublicUrl(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent": typeof options.userAgent === "string" && options.userAgent ? options.userAgent.slice(0, 300) : USER_AGENT,
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }, typeof options.fetchImpl === "function" ? { fetchImpl: options.fetchImpl } : {});
    if (!res?.ok) {
      const status = res?.status ?? "error";
      return {
        ok: false,
        error: `fetch fallback HTTP ${status}`,
        url,
        fallback: "fetch",
        label: "fetch fallback",
        provenance: provenance(url, { via: "fetch-fallback", rendered: false, label: "fetch fallback", error: `HTTP ${status}` }),
      };
    }
    const { html, truncated, bytes } = await readBodyCapped(res, maxBytes);
    const { title, text } = extractReadableText(html);
    return {
      ok: true,
      html,
      text,
      title,
      url,
      truncated,
      fallback: "fetch",
      label: "fetch fallback",
      provenance: provenance(url, {
        via: "fetch-fallback",
        rendered: false,
        label: "fetch fallback",
        contentLength: bytes,
        truncated,
      }),
    };
  } catch (err) {
    const aborted = err?.name === "AbortError" || ctrl.signal.aborted;
    const message = aborted
      ? `fetch fallback timeout after ${timeoutMs}ms`
      : `fetch fallback failed: ${err?.message || err}`;
    return {
      ok: false,
      error: message,
      url,
      fallback: "fetch",
      label: "fetch fallback",
      provenance: provenance(url, { via: "fetch-fallback", rendered: false, label: "fetch fallback", error: message }),
    };
  } finally {
    clearTimeout(timer);
  }
}

export default BrowserEngine;
