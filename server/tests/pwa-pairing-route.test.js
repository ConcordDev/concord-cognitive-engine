import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { createCsrfMiddleware, isPwaPairClaimRequest } from "../middleware/csrf.js";
import {
  _resetPwaPairingForTests,
  issuePwaPairing,
} from "../lib/pwa-pairing.js";
import { createPwaPairingRouter } from "../routes/pwa-pairing.js";

let server;
let baseUrl;
let lookedUp;

before(async () => {
  _resetPwaPairingForTests();
  lookedUp = [];
  const app = express();
  app.use(express.json());
  app.use("/api/pwa/pair", (req, _res, next) => {
    if (req.path === "/start") req.user = { id: "user-1" };
    next();
  });
  app.use("/api/pwa/pair", createPwaPairingRouter({
    AuthDB: {
      getUser(id) {
        lookedUp.push(id);
        return id === "user-1" ? { id } : null;
      },
    },
    requireAuth: () => (_req, _res, next) => next(),
    createToken: () => "access-token",
    createRefreshToken: () => "refresh-token",
    setAuthCookie: (res, token) => res.cookie("concord_auth", token, {
      httpOnly: true, sameSite: "lax", secure: false, path: "/",
    }),
    setRefreshCookie: (res, token) => res.cookie("concord_refresh", token, {
      httpOnly: true, sameSite: "lax", secure: false, path: "/",
    }),
    jwt: {
      decode: () => ({ family: "family-1", jti: "refresh-jti" }),
    },
    refreshFamilies: new Map(),
  }));
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

beforeEach(() => {
  _resetPwaPairingForTests();
  lookedUp.length = 0;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe("PWA phone session pairing routes", () => {
  it("issues a QR URL that pre-fills pair and validated next", async () => {
    const response = await fetch(`${baseUrl}/api/pwa/pair/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ next: "/lenses/services?tab=active" }),
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.match(body.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const pairUrl = new URL(body.pairUrl);
    assert.equal(pairUrl.pathname, "/download");
    assert.equal(pairUrl.searchParams.get("pair"), body.code);
    assert.equal(pairUrl.searchParams.get("next"), "/lenses/services?tab=active");
    assert.match(body.pairQr, /^data:image\/svg\+xml;base64,/);
  });

  it("falls back to /hub for an unsafe next target in the pair QR", async () => {
    const response = await fetch(`${baseUrl}/api/pwa/pair/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ next: "https://evil.example/hub" }),
    });
    const body = await response.json();
    assert.equal(new URL(body.pairUrl).searchParams.get("next"), "/hub");
  });

  it("looks up the claimed user and sets normal auth + refresh cookies once", async () => {
    const issued = issuePwaPairing({ userId: "user-1", now: Date.now() });
    const response = await fetch(`${baseUrl}/api/pwa/pair/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: issued.code }),
    });
    const cookies = response.headers.getSetCookie();
    assert.equal(response.status, 200);
    assert.deepEqual(lookedUp, ["user-1"]);
    assert.ok(cookies.some((cookie) => cookie.startsWith("concord_auth=access-token")));
    assert.ok(cookies.some((cookie) => cookie.startsWith("concord_refresh=refresh-token")));
    assert.ok(cookies.every((cookie) => cookie.includes("HttpOnly")));

    const replay = await fetch(`${baseUrl}/api/pwa/pair/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: issued.code }),
    });
    assert.equal(replay.status, 401);
    assert.equal(replay.headers.getSetCookie().length, 0);
  });

  it("only exempts the exact public claim method and path", () => {
    assert.equal(isPwaPairClaimRequest("POST", "/api/pwa/pair/claim"), true);
    assert.equal(isPwaPairClaimRequest("GET", "/api/pwa/pair/claim"), false);
    assert.equal(isPwaPairClaimRequest("POST", "/api/pwa/pair/start"), false);
    assert.equal(isPwaPairClaimRequest("POST", "/api/pwa/pair/claim/extra"), false);
  });

  it("CSRF-exempts only the exact claim route", () => {
    const previous = process.env.CONCORD_ENFORCE_CSRF;
    process.env.CONCORD_ENFORCE_CSRF = "true";
    try {
      const { csrfMiddleware: csrf } = createCsrfMiddleware({
        nodeEnv: "production",
        authMode: "jwt",
        jwtSecret: "pwa-test-secret",
        auditLog: () => {},
      });
      const claimRes = { status: () => { throw new Error("claim was blocked"); } };
      let reached = false;
      csrf(
        { method: "POST", path: "/api/pwa/pair/claim", headers: {}, cookies: {} },
        claimRes,
        () => { reached = true; },
      );
      assert.equal(reached, true);

      const startRes = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json() { return this; },
      };
      csrf(
        { method: "POST", path: "/api/pwa/pair/start", headers: {}, cookies: {} },
        startRes,
        () => { throw new Error("start must retain normal CSRF protection"); },
      );
      assert.equal(startRes.statusCode, 403);
    } finally {
      if (previous === undefined) delete process.env.CONCORD_ENFORCE_CSRF;
      else process.env.CONCORD_ENFORCE_CSRF = previous;
    }
  });

  it("uses the exact-path claim exemption in auth and production write gates", () => {
    const serverSource = readFileSync(
      new URL("../server.js", import.meta.url),
      "utf8",
    );
    assert.match(
      serverSource,
      /if \(isPwaPairClaimRequest\(req\.method, req\.path\)\) return next\(\)/,
    );
    assert.match(
      serverSource,
      /if \(isPwaPairClaimRequest\(method, req\.path\)\) return next\(\)/,
    );
  });
});
