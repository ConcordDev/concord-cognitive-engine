// server/lib/conkay/inhabit/spawn.js
//
// World spawn insert/emit for a solved ConKay artifact — the wiring
// manifest.js always described: overlap check (same bounding-box +
// PAD logic as gamedesign building-publish / POST
// /api/world/buildings/spawn), blueprint DTU mint (real dtus row, so
// every DB consumer can resolve it), world_buildings insert/update,
// and the world:building-spawned realtime emit. Idempotent per
// (artifactId, revision, worldId): re-spawning the same revision
// returns the existing building; a new revision updates the same
// building row's dimensions/state and re-emits, so conversational
// edits reshape the inhabited artifact in place.
//
// Honesty: an unverified artifact (no manifest) refuses; a FAIL
// artifact spawns damaged, labelled, exactly as the manifest says.
// The blueprint meta carries the engineering verdict status, GLB
// ref/url and manifest hash verbatim — the world never invents a
// verdict. Money: none moves; the blueprint is price-0/private-scope
// (no marketplace_sale scope is granted here).

import crypto from "node:crypto";
import { verifyManifestHash } from "./manifest.js";

const PAD = 6; // mirrors gamedesign building-publish overlap PAD

const hasTable = (db, name) => {
  try {
    return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
  } catch { return false; }
};
const columnsOf = (db, table) => {
  try { return new Set(db.prepare("SELECT name FROM pragma_table_info(?)").all(table).map((c) => c.name)); }
  catch { return new Set(); }
};

/**
 * spawnArtifact(db, { artifact, ownerId, worldId?, position?,
 *                     emit?, now? })
 * artifact: createArtifact()/roundTripEdit() artifact with a manifest.
 * emit(room, event, payload): realtime seam; defaults to the global
 * realtime handle when present, labelled in the result either way.
 */
export function spawnArtifact(db, { artifact, ownerId, worldId = null, position = null, emit = null, now = null } = {}) {
  if (!db || typeof db.prepare !== "function") {
    return { ok: false, error: "no_database", message: "spawn needs the world database (world_buildings/dtus)" };
  }
  if (!ownerId || ownerId === "anon") return { ok: false, error: "auth_required", message: "sign in to spawn into a world" };
  if (!artifact?.artifactId || !Number.isInteger(artifact.revision)) {
    return { ok: false, error: "invalid_artifact", message: "artifact from createArtifact/roundTripEdit is required" };
  }
  const manifest = artifact.manifest;
  if (!manifest) {
    return {
      ok: false, error: "design_unverified",
      label: "REFUSED: no spawn manifest — unverified designs do not spawn",
      message: "this artifact revision has no manifest (unverified/withdrawn verdict); re-solve before spawning",
    };
  }
  if (!verifyManifestHash(manifest)) {
    return { ok: false, error: "manifest_tampered", message: "manifest hash does not recompute — refusing to spawn a tampered verdict/envelope" };
  }
  const wb = manifest.worldBuilding || {};
  const world = worldId || wb.world_id || artifact.worldId || null;
  if (!world) return { ok: false, error: "world_id_required", message: "worldId is required to spawn" };
  const pos = position || (wb.x != null ? { x: wb.x, y: wb.y, z: wb.z } : artifact.position) || null;
  if (!pos || ![pos.x, pos.y, pos.z].every(Number.isFinite)) {
    return { ok: false, error: "position_required", message: "position {x,y,z} in world metres is required — never invented" };
  }
  if (![pos.x, pos.y, pos.z].every((v) => Math.abs(v) <= 100000)) {
    return { ok: false, error: "position_out_of_bounds",
      message: "position coordinates must be within 100000 m of the world origin" };
  }
  if (artifact.ownerId && artifact.ownerId !== ownerId) {
    return { ok: false, error: "not_found", message: "not_found" };
  }
  if (!hasTable(db, "world_buildings") || !hasTable(db, "dtus")) {
    return { ok: false, error: "world_tables_missing", message: "world_buildings/dtus tables are not present on this database" };
  }
  const ts = now || new Date().toISOString();
  const width = wb.width, height = wb.height, depth = wb.depth;
  if (![width, height, depth].every((n) => Number.isFinite(n) && n > 0)) {
    return { ok: false, error: "invalid_envelope", message: "manifest worldBuilding dimensions are not positive" };
  }

  // Existing spawn for this artifact in this world? Blueprint meta is
  // the binding (designId+revision); building row is the placement.
  const wbCols = columnsOf(db, "world_buildings");
  const ownerCols = ["owner_id", "spawned_by_user_id"].filter((c) => wbCols.has(c));
  const existing = db.prepare(
    `SELECT wb.id AS building_id, wb.blueprint_dtu_id, wb.x, wb.y, wb.z,
            ${ownerCols.length ? ownerCols.map((c) => `wb.${c} AS wb_${c}`).join(", ") + "," : ""}
            d.body_json, d.owner_user_id AS dtu_owner
     FROM world_buildings wb
     LEFT JOIN dtus d ON d.id = wb.blueprint_dtu_id WHERE wb.world_id = ?`,
  ).all(world).find((row) => {
    try {
      const meta = JSON.parse(row.body_json || "{}")?.meta;
      if (meta?.kind !== "conkay-design" || meta?.designId !== artifact.designId) return false;
      // Owner+design binding: another owner's building is never
      // updated or returned as this owner's placement (audit 1 #1).
      const owners = [meta.ownerId, row.dtu_owner,
        ...ownerCols.map((c) => row[`wb_${c}`])].filter(Boolean);
      return owners.length > 0 && owners.every((o) => o === ownerId);
    } catch { return false; }
  });

  if (existing) {
    let meta = {};
    try { meta = JSON.parse(existing.body_json || "{}")?.meta || {}; } catch { /* replaced below */ }
    if (meta.revision === artifact.revision && meta.manifestHash === manifest.manifestHash) {
      const sameSpot = existing.x === pos.x && existing.y === pos.y && existing.z === pos.z;
      if (!sameSpot) {
        const clash = overlapAt(db, world, pos, width, depth, existing.building_id);
        if (clash) return clash;
        db.prepare("UPDATE world_buildings SET x = ?, y = ?, z = ? WHERE id = ?")
          .run(pos.x, pos.y, pos.z, existing.building_id);
      }
      return {
        ok: true, spawned: true, idempotent: true, moved: !sameSpot, position: pos,
        buildingId: existing.building_id, blueprintDtuId: existing.blueprint_dtu_id,
        worldId: world, revision: artifact.revision,
        verdictStatus: manifest.engineeringVerdictStatus,
        label: manifest.verdictLabel,
        note: sameSpot
          ? "same artifact revision already spawned in this world at this position — existing building returned, nothing duplicated"
          : "same artifact revision already spawned in this world — building moved to the new position",
      };
    }
    // New revision of the same artifact: update placement in place.
    const clash = overlapAt(db, world, pos, width, depth, existing.building_id);
    if (clash) return clash;
    const cols = columnsOf(db, "world_buildings");
    const sets = ["width = ?", "height = ?", "depth = ?", "x = ?", "y = ?", "z = ?"];
    const vals = [width, height, depth, pos.x, pos.y, pos.z];
    if (cols.has("state")) { sets.push("state = ?"); vals.push(wb.state || "standing"); }
    if (cols.has("rotation_y")) { sets.push("rotation_y = ?"); vals.push(wb.rotation_y || 0); }
    if (cols.has("updated_at")) { sets.push("updated_at = ?"); vals.push(ts); }
    db.prepare(`UPDATE world_buildings SET ${sets.join(", ")} WHERE id = ?`).run(...vals, existing.building_id);
    const body = blueprintBody(artifact, manifest, ownerId);
    db.prepare("UPDATE dtus SET title = ?, body_json = ?, updated_at = ? WHERE id = ?")
      .run(manifest.name, JSON.stringify(body), ts, existing.blueprint_dtu_id);
    const emitted = emitSpawn(emit, world, {
      id: existing.building_id, worldId: world, blueprintDtuId: existing.blueprint_dtu_id,
      position: pos, rotationY: wb.rotation_y || 0, archetype: null, feature: null,
      conkay: spawnPayload(artifact, manifest),
    });
    return {
      ok: true, spawned: true, updated: true, emitted, position: pos,
      moved: !(existing.x === pos.x && existing.y === pos.y && existing.z === pos.z),
      buildingId: existing.building_id, blueprintDtuId: existing.blueprint_dtu_id,
      worldId: world, revision: artifact.revision,
      verdictStatus: manifest.engineeringVerdictStatus, label: manifest.verdictLabel,
      note: "artifact revision updated in place — same building, new dimensions/verdict",
    };
  }

  // Overlap check BEFORE any insert (gamedesign discipline): a refused
  // spawn leaves zero rows behind.
  const clash = overlapAt(db, world, pos, width, depth, null);
  if (clash) return clash;

  const dtuId = `dtu_${crypto.randomUUID()}`;
  const buildingId = `wb_${crypto.randomUUID()}`;
  const body = blueprintBody(artifact, manifest, ownerId);
  const insert = db.transaction(() => {
    db.prepare(
      "INSERT INTO dtus (id, owner_user_id, title, body_json, tags_json, visibility, tier, created_at, updated_at) "
      + "VALUES (?, ?, ?, ?, ?, 'private', 'regular', ?, ?)",
    ).run(dtuId, ownerId, manifest.name, JSON.stringify(body),
      JSON.stringify(["building", "blueprint", "conkay-design"]), ts, ts);
    const cols = columnsOf(db, "world_buildings");
    const fields = {
      id: buildingId, world_id: world, building_type: "conkay-design", archetype: null,
      feature: null, name: manifest.name, x: pos.x, y: pos.y, z: pos.z,
      rotation: wb.rotation_y || 0, rotation_y: wb.rotation_y || 0,
      width, height, depth, blueprint_dtu_id: dtuId,
      spawned_by_user_id: ownerId, owner_type: "player", owner_id: ownerId,
      state: wb.state || "standing", is_seed: 0,
    };
    const use = Object.entries(fields).filter(([k]) => cols.has(k));
    db.prepare(
      `INSERT INTO world_buildings (${use.map(([k]) => k).join(", ")}) VALUES (${use.map(() => "?").join(", ")})`,
    ).run(...use.map(([, v]) => v));
  });
  insert();
  const emitted = emitSpawn(emit, world, {
    id: buildingId, worldId: world, blueprintDtuId: dtuId,
    position: pos, rotationY: wb.rotation_y || 0, archetype: null, feature: null,
    conkay: spawnPayload(artifact, manifest),
  });
  return {
    ok: true, spawned: true, emitted, position: pos, moved: false,
    buildingId, blueprintDtuId: dtuId, worldId: world, revision: artifact.revision,
    verdictStatus: manifest.engineeringVerdictStatus, label: manifest.verdictLabel,
    glb: manifest.glb ? { ref: manifest.glb.ref, url: manifest.glb.url || null } : null,
    note: manifest.glb
      ? "spawned at true scale with per-design GLB; renderer loads manifest.glb.url, envelope fallback if it fails"
      : "spawned at true scale with NO GLB for this revision — renderer falls back to the envelope; no stale mesh carried",
  };
}

function spawnPayload(artifact, manifest) {
  return {
    designId: artifact.designId, artifactId: artifact.artifactId, revision: artifact.revision,
    manifestHash: manifest.manifestHash,
    engineeringVerdictStatus: manifest.engineeringVerdictStatus,
    verdictLabel: manifest.verdictLabel,
    envelopeM: manifest.envelopeM, massKg: manifest.massKg,
    glbRef: manifest.glb?.ref ?? null, glbUrl: manifest.glb?.url ?? null,
    glbMetersPerUnit: manifest.glb?.metersPerUnit ?? null,
    labels: manifest.labels,
  };
}

function overlapAt(db, world, pos, width, depth, excludeId) {
  const row = db.prepare(
    `SELECT id FROM world_buildings WHERE world_id = ? AND ABS(x - ?) < ? AND ABS(z - ?) < ?
     AND (? IS NULL OR id <> ?) LIMIT 1`,
  ).get(world, pos.x, Math.abs(width) / 2 + PAD, pos.z, Math.abs(depth) / 2 + PAD, excludeId, excludeId);
  return row ? { ok: false, error: "overlap", existingId: row.id,
    message: `spawn position overlaps building ${row.id} (bounding box + ${PAD} m pad) — move it and retry` } : null;
}

function blueprintBody(artifact, manifest, ownerId = null) {
  return {
    title: manifest.name,
    meta: {
      type: "blueprint", kind: "conkay-design",
      designId: artifact.designId, artifactId: artifact.artifactId, revision: artifact.revision,
      ownerId: ownerId || artifact.ownerId || null,
      manifestHash: manifest.manifestHash,
      dimensions: { x: manifest.worldBuilding.width, z: manifest.worldBuilding.depth, height: manifest.worldBuilding.height },
      trueScale: manifest.scale?.trueScale ?? null, displayScale: manifest.scale?.displayScale ?? null,
      engineeringVerdictStatus: manifest.engineeringVerdictStatus,
      verdictLabel: manifest.verdictLabel,
      glbRef: manifest.glb?.ref ?? null, glbUrl: manifest.glb?.url ?? null,
      glbMetersPerUnit: manifest.glb?.metersPerUnit ?? null,
      // Private scope only: spawning grants no marketplace sale right.
      license: { scopes: ["private"] },
    },
    human: { summary: `${manifest.name} — a ConKay design at true scale. ${manifest.verdictLabel}.` },
  };
}

function emitSpawn(emit, world, payload) {
  try {
    if (typeof emit === "function") { emit(`world:${world}`, "world:building-spawned", payload); return true; }
    const rt = globalThis._concordREALTIME;
    if (rt?.io?.to) { rt.io.to(`world:${world}`).emit("world:building-spawned", payload); return true; }
  } catch { /* realtime best-effort, labelled by emitted:false */ }
  return false;
}
