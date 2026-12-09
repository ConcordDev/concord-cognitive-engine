// POST /api/blueprints/from-dtu — full DTU spec, not title alone
// (generation audit item 4)
//
// The route used to generate a recipe from the source DTU's title alone.
// Now it resolves the full spec — from an explicit `spec` in the body, or
// by decrypting the source DTU with the user's locker key — and hands it
// to the AI prompt. When neither is available it still generates from the
// title, but the response says so (specSource: "title-only").
//
// This test drives the real Express route against an in-memory
// better-sqlite3 DB, with a fake brain injected through the factory's
// selectBrain seam (no live AI calls) and a test locker key. It needs
// express + better-sqlite3 installed; on a bare VM run it with the
// server/node_modules of an existing install (see the PR body).

import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import Database from "better-sqlite3";
import createBlueprintsRouter from "../routes/blueprints.js";
import { encryptBlob } from "../lib/personal-locker/crypto.js";

const TEST_KEY = crypto.randomBytes(32);

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function makeApp({ brain, getLockerKey }) {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE personal_dtus (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT,
      lens_domain TEXT,
      content_type TEXT,
      title TEXT,
      encrypted_content BLOB,
      iv BLOB,
      auth_tag BLOB
    );
  `);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: "user_a" }; next(); });
  app.use("/api/blueprints", createBlueprintsRouter({
    db,
    requireAuth: (_req, _res, next) => next(),
    getLockerKey,
    // The injected selectBrain must match the real router's shape: async,
    // returning { handle, fallbacksUsed }, where the handle's call is
    // .generate(prompt) -> model text. (The old fake returned a brain with
    // a non-existent .complete(), matching the broken call rather than the
    // real handle — so the test passed while the production call could not.)
    selectBrain: async () => ({ handle: brain }),
  }));
  return { app, db };
}

function insertDtu(db, { id, title, payload }) {
  const { iv, ciphertext, authTag } = encryptBlob(Buffer.from(JSON.stringify(payload), "utf-8"), TEST_KEY);
  db.prepare(`
    INSERT INTO personal_dtus (id, user_id, created_at, lens_domain, content_type, title, encrypted_content, iv, auth_tag)
    VALUES (?, ?, datetime('now'), 'crafting', 'application/json', ?, ?, ?, ?)
  `).run(id, "user_a", title, ciphertext, iv, authTag);
}

function fakeBrain(canned) {
  let lastPrompt = null;
  return {
    get lastPrompt() { return lastPrompt; },
    generate: async (prompt) => {
      lastPrompt = typeof prompt === "string" ? prompt : "";
      return JSON.stringify(canned);
    },
  };
}

const CANNED_RECIPE = {
  requiredMaterials: [{ id: "iron_ore", quantity: 5 }],
  requiredToolTier: 2,
  complexityScore: 40,
  craftingSteps: ["Smelt the ore", "Forge the blade"],
};

async function post(port, body) {
  const res = await fetch(`http://127.0.0.1:${port}/api/blueprints/from-dtu`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test("from-dtu generates from the source DTU's spec, not its title alone", async () => {
  const brain = fakeBrain(CANNED_RECIPE);
  const { app, db } = makeApp({ brain, getLockerKey: () => TEST_KEY });
  insertDtu(db, {
    id: "dtu-sword",
    title: "Iron Sword",
    payload: {
      title: "Iron Sword",
      spec: {
        name: "Iron Sword",
        output_subtype: "sword",
        materials: [{ id: "iron_ore", quantity: 5 }],
        constraints: ["must be one-handed"],
      },
    },
  });
  const server = await listen(app);
  const port = server.address().port;
  try {
    const { status, body } = await post(port, { dtuId: "dtu-sword" });
    assert.equal(status, 201);
    assert.equal(body.ok, true);
    assert.equal(body.specSource, "dtu");
    assert.equal(body.spec.output_subtype, "sword");
    assert.deepEqual(body.spec.constraints, ["must be one-handed"]);
    // The AI was handed the spec, not just the title.
    assert.ok(brain.lastPrompt.includes("Design spec"));
    assert.ok(brain.lastPrompt.includes("iron_ore"));
    assert.ok(brain.lastPrompt.includes("must be one-handed"));
  } finally {
    server.close();
  }
});

test("from-dtu accepts an explicit spec in the body", async () => {
  const brain = fakeBrain(CANNED_RECIPE);
  const { app, db } = makeApp({ brain, getLockerKey: () => TEST_KEY });
  insertDtu(db, { id: "dtu-table", title: "Oak Table", payload: { title: "Oak Table" } });
  const server = await listen(app);
  const port = server.address().port;
  try {
    const { status, body } = await post(port, {
      dtuId: "dtu-table",
      spec: { name: "Oak Table", materials: [{ id: "wood", quantity: 6 }], constraints: ["seats four"] },
    });
    assert.equal(status, 201);
    assert.equal(body.specSource, "request");
    assert.ok(brain.lastPrompt.includes("Design spec"));
    assert.ok(brain.lastPrompt.includes("seats four"));
  } finally {
    server.close();
  }
});

test("from-dtu falls back to title-only when the locker is locked, and says so", async () => {
  const brain = fakeBrain(CANNED_RECIPE);
  const { app, db } = makeApp({ brain, getLockerKey: () => null });
  insertDtu(db, {
    id: "dtu-locked",
    title: "Iron Sword",
    payload: { title: "Iron Sword", spec: { output_subtype: "sword" } },
  });
  const server = await listen(app);
  const port = server.address().port;
  try {
    const { status, body } = await post(port, { dtuId: "dtu-locked" });
    assert.equal(status, 201);
    assert.equal(body.specSource, "title-only");
    assert.equal(body.spec, null);
    assert.ok(!brain.lastPrompt.includes("Design spec"));
  } finally {
    server.close();
  }
});
