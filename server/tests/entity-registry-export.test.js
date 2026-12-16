// Pin: FIX-entity-013 (Pair 7 completion) — the Entity lens's header
// export must carry the caller's own WORLDMODEL REGISTRY entities, not
// only entity-workbench nodes. The lens lists the registry
// (worldmodel.list_entities) while the export provider read only the
// workbench, so a populated registry exported as "Nothing to export
// yet" (reproduced live 2026-12-02). The provider now also emits
// registry entities whose provenance stamp (source.createdBy, set from
// the actor at create) matches either of the caller's id forms — and
// excludes other creators' and system entities.
import { test } from "node:test";
import assert from "node:assert/strict";

const { collectLensExport, _clearLensExportProvidersForTests } = await import(
  "../lib/lens-export.js"
);
const { default: registerEntityActions } = await import(
  "../domains/entity.js"
);

function seedState() {
  const entities = new Map();
  entities.set("entity_mine", {
    id: "entity_mine", name: "Caller Registry Probe", type: "concept",
    description: "spawned through the lens", createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z", relationCount: 2,
    state: { salience: 0.5, confidence: 0.5 },
    source: { createdBy: "builder04" },
  });
  entities.set("entity_mine_uuid", {
    id: "entity_mine_uuid", name: "Caller UUID-stamped Probe", type: "concept",
    description: "", createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z", relationCount: 0,
    state: { salience: 0.5, confidence: 0.5 },
    source: { createdBy: "uuid-04" },
  });
  entities.set("entity_other", {
    id: "entity_other", name: "Someone Elses Entity", type: "concept",
    description: "", createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z", relationCount: 0,
    state: { salience: 0.5, confidence: 0.5 },
    source: { createdBy: "builder07" },
  });
  entities.set("entity_system", {
    id: "entity_system", name: "System Entity", type: "concept",
    description: "", createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z", relationCount: 0,
    state: { salience: 0.5, confidence: 0.5 },
    source: { createdBy: "system" },
  });
  return { dtus: new Map(), worldModel: { entities } };
}

const runMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: false, error: "unexpected_macro" };
};

test("the caller's registry entities ride the entity export; others do not", async () => {
  _clearLensExportProvidersForTests();
  registerEntityActions(() => {});
  globalThis._concordSTATE = seedState();
  try {
    const out = await collectLensExport({
      runMacro,
      domain: "entity",
      ctx: { actor: { userId: "builder04", id: "uuid-04" } },
    });
    assert.equal(out.ok, true);
    const ids = out.artifacts.map((r) => r.id);
    assert.ok(ids.includes("entity_mine"), "username-stamped entity rides");
    assert.ok(ids.includes("entity_mine_uuid"), "uuid-stamped entity rides");
    assert.ok(!ids.includes("entity_other"), "another creator's entity excluded");
    assert.ok(!ids.includes("entity_system"), "system entity excluded");
    const row = out.artifacts.find((r) => r.id === "entity_mine");
    assert.equal(row.type, "entity-registry");
    assert.equal(row.title, "Caller Registry Probe");
  } finally {
    delete globalThis._concordSTATE;
    _clearLensExportProvidersForTests();
  }
});
