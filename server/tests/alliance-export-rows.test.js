// FIX-alliance-005 — the alliance lens export must carry the caller's
// alliances. Before the fix the domain registered no export provider
// and its records live in a structural STATE Map the generic state
// reader skips, so the bulk export reported total 0 ("Nothing to
// export") while the caller belonged to alliances.
//
// Harness: the REAL domain module + the REAL lib/lens-export.js.
// globalThis._concordSTATE.allianceLens is seeded with three
// alliances — the caller owns one, is a plain member of one, and is
// not a member of the third. collectLensExport runs with a stub
// runMacro (empty artifact list, empty DTU list) so every exported
// row can only have come from the provider.
import test from "node:test";
import assert from "node:assert/strict";

import registerAllianceActions from "../domains/alliance.js";
import {
  collectLensExport,
  hasLensExportProvider,
  _clearLensExportProvidersForTests,
} from "../lib/lens-export.js";

const CALLER = "user_caller";
const OTHER = "user_other";

function seedState() {
  const alliances = new Map();
  alliances.set("alc_own", {
    id: "alc_own", name: "Caller Own Alliance", description: "mine",
    type: "research", status: "active", createdBy: CALLER,
    createdAt: "2026-11-29T00:00:00.000Z",
    members: [{ userId: CALLER, role: "owner", joinedAt: "2026-11-29T00:00:00.000Z" }],
  });
  alliances.set("alc_joined", {
    id: "alc_joined", name: "Joined Alliance", description: "member of",
    type: "security", status: "active", createdBy: OTHER,
    createdAt: "2026-11-28T00:00:00.000Z",
    members: [
      { userId: OTHER, role: "owner", joinedAt: "2026-11-28T00:00:00.000Z" },
      { userId: CALLER, role: "member", joinedAt: "2026-11-28T01:00:00.000Z" },
    ],
  });
  alliances.set("alc_foreign", {
    id: "alc_foreign", name: "Foreign Alliance", description: "not mine",
    type: "governance", status: "active", createdBy: OTHER,
    createdAt: "2026-11-27T00:00:00.000Z",
    members: [{ userId: OTHER, role: "owner", joinedAt: "2026-11-27T00:00:00.000Z" }],
  });
  globalThis._concordSTATE = {
    allianceLens: {
      alliances,
      channels: new Map(), messages: new Map(), invites: new Map(),
      proposals: new Map(), reads: new Map(), directMessages: new Map(),
      seq: 99,
    },
  };
}

const runMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: true };
};

function setup() {
  _clearLensExportProvidersForTests();
  seedState();
  registerAllianceActions(() => {});
}

test("the alliance domain registers an export provider", () => {
  setup();
  assert.equal(hasLensExportProvider("alliance"), true);
});

test("the export carries exactly the caller's alliances (owned + joined)", async () => {
  setup();
  const out = await collectLensExport({
    runMacro, domain: "alliance",
    ctx: { actor: { userId: CALLER } }, limit: 1000,
  });
  assert.equal(out.ok, true);
  assert.equal(out.total, 2);
  const byId = Object.fromEntries(out.artifacts.map((r) => [r.id, r]));
  assert.equal(byId.alc_own.title, "Caller Own Alliance");
  assert.equal(byId.alc_own.data.myRole, "owner");
  assert.equal(byId.alc_joined.title, "Joined Alliance");
  assert.equal(byId.alc_joined.data.myRole, "member");
  assert.equal(byId.alc_joined.data.memberCount, 2);
  assert.equal(byId.alc_foreign, undefined);
  assert.equal(out.sources.stateRecords, 2);
});

test("an anonymous caller exports no alliances", async () => {
  setup();
  const out = await collectLensExport({
    runMacro, domain: "alliance",
    ctx: { actor: { userId: "anon" } }, limit: 1000,
  });
  assert.equal(out.ok, true);
  assert.equal(out.total, 0);
});
