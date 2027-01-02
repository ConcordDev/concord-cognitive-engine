import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Database from "better-sqlite3";
import express from "express";
import { mountCockpitRoutes } from "../routes/cockpit.js";
import { registerUndo } from "../lib/tool-actions/undo-journal.js";
import { keyIdForRawPublic, resetSigningKeyCache } from "../lib/receipts/attest.js";
import { verifyConfirmationToken } from "../lib/tool-actions/confirmation.js";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), "utf8");
}

function registryCount(relative, marker) {
  const source = read(relative);
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${relative} is missing ${marker}`);
  const end = source.indexOf("\n];", start);
  return (source.slice(start, end).match(/^ {4}id: ['"][^'"]+['"],/gm) || []).length;
}

function routeServer(db, { user = "u1" } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: user, role: "member" };
    req.authMethod = "cookie";
    req._concordSessionId = req.get("x-concord-session") || null;
    next();
  });
  mountCockpitRoutes({ app, db });
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      resolve({
        base: `http://127.0.0.1:${server.address().port}`,
        close: () => server.close(),
      });
    });
  });
}

test("first-run wiring remains signup -> brain mode -> /hub", () => {
  const register = read("concord-frontend/app/register/page.tsx");
  const destination = read("concord-frontend/lib/signup-destination.ts");
  const brainMode = read("concord-frontend/app/onboarding/brain-mode/page.tsx");
  assert.match(register, /\/onboarding\/brain-mode\?from=/);
  assert.match(register, /signupDestination\(searchParams\.get\('from'\)\)/);
  assert.match(destination, /SIGNUP_LANDING = '\/hub'/);
  assert.match(brainMode, /window\.location\.href = returnTo/);
});

test("user-facing product counts are derived from the live registries", () => {
  const appFiles = [
    "concord-frontend/components/chat/AgentModePanel.tsx",
    "concord-frontend/components/lens/LensAgentPanel.tsx",
  ];
  const lensFile = "concord-frontend/components/onboarding/ChooseYourUniverse.tsx";
  const joined = [...appFiles, lensFile].map(read).join("\n");
  assert.doesNotMatch(joined, /200\+ apps|177 lenses/);
  for (const file of appFiles) assert.match(read(file), /SHELF\.length/);
  assert.match(read(lensFile), /LENS_REGISTRY\.length/);
  assert.equal(
    (read("concord-frontend/lib/shell/shelf.ts").match(/^\s*\{ n: \d+, id:/gm) || []).length,
    83,
  );
  assert.ok(registryCount("concord-frontend/lib/lens-registry.ts", "export const LENS_REGISTRY") > 177);
});

test("undo list returns the action session without losing ownership", async () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE tool_undo_journal (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      label TEXT,
      reversal_json TEXT,
      status TEXT NOT NULL DEFAULT 'available',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      expires_at INTEGER NOT NULL,
      undone_at INTEGER
    )
  `);
  registerUndo(db, {
    actorId: "u1",
    tool: "run_lens_action:conkay_design.explode",
    sessionId: "conkay-session-7",
    approval: {
      actorId: "u1",
      approvedAt: 1_783_123_200,
      tool: "run_lens_action:conkay_design.explode",
      arguments: { sessionId: "conkay-session-7", designId: "d1" },
      argsHash: "hash_1",
      signedToken: "cct1.claimed",
      source: "signed_session_token",
    },
    reversal: { domain: "conkay_design", action: "undo", params: { sessionId: "conkay-session-7" } },
  });
  const http = await routeServer(db);
  try {
    const response = await fetch(`${http.base}/api/cockpit/undo`, {
      headers: { "x-concord-session": "conkay-session-7" },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.sessionId, "conkay-session-7");
    assert.equal(body.entries[0].sessionId, "conkay-session-7");
    assert.equal(body.entries[0].actorId, "u1");
    const approval = await fetch(`${http.base}/api/cockpit/undo/${body.entries[0].id}/approval`, {
      headers: { "x-concord-session": "conkay-session-7" },
    });
    assert.equal(approval.status, 200);
    assert.equal((await approval.json()).approval.arguments.designId, "d1");
    const stranger = routeServer(db, { user: "u2" });
    const other = await stranger;
    const denied = await fetch(`${other.base}/api/cockpit/undo/${body.entries[0].id}/approval`);
    assert.equal(denied.status, 404);
    other.close();
  } finally {
    http.close();
    db.close();
  }
});

test("irreversible actions receive a signed approval record from a person session", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  const raw = Buffer.from(der.subarray(der.length - 32));
  const keyId = keyIdForRawPublic(raw);
  const old = process.env.CONCORD_RECEIPT_SIGNING_KEY;
  process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ format: "pem", type: "pkcs8" });
  resetSigningKeyCache();
  const db = new Database(":memory:");
  const http = await routeServer(db);
  try {
    const response = await fetch(`${http.base}/api/cockpit/approvals`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-concord-session": "conkay-session-7" },
      body: JSON.stringify({
        domain: "conkay_design",
        action: "delete",
        params: { sessionId: "conkay-session-7", designId: "d1" },
      }),
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.record.signed, true);
    assert.equal(body.record.sessionId, "conkay-session-7");
    assert.equal(body.record.payload.keyId, keyId);
    assert.equal(verifyConfirmationToken(body.record.token, {
      expect: {
        actorId: "u1",
        tool: "run_lens_action:conkay_design.delete",
        args: { sessionId: "conkay-session-7", designId: "d1" },
        sessionId: "conkay-session-7",
      },
      publicKeys: { [keyId]: raw.toString("base64") },
    }).valid, true);
  } finally {
    http.close();
    db.close();
    if (old === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    else process.env.CONCORD_RECEIPT_SIGNING_KEY = old;
    resetSigningKeyCache();
  }
});

test("ConKay does not claim journal undo until the server returns an undo id", () => {
  const source = read("concord-frontend/components/conkay/ConKayOverlay.tsx");
  assert.doesNotMatch(source, /EXPLODE LIVE:[^\n]*undoable/);
  assert.match(source, /out\.undoId/);
});
