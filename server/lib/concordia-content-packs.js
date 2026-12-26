
// SY-01 GameplayCore content packs. Registry + loader validation
// over what actually exists in tree: GameplayCore module dirs
// (Combat, Containers, Fabrication, GoldenSlice, Gunsmithing,
// Movement, Persistence, Presentation, Spellcrafting, Vehicles,
// WorldFabric, WorldField, WorldSimulation, WorldSystems) and
// content/world/<world> data dirs. A pack manifest declares
// {id, version, files[]}; validation checks shape, duplicate ids,
// and — via an injected exists() so this stays pure/testable —
// that every declared file exists. Missing files/packs are named
// honest gaps; the loader never fabricates a pack for a missing
// directory and never loads an invalid manifest.
// Behind cf.core.contentPacks (default OFF).
export const GAMEPLAY_CORE_MODULES = Object.freeze(["Combat",
  "Containers", "Fabrication", "GoldenSlice", "Gunsmithing",
  "Movement", "Persistence", "Presentation", "Spellcrafting",
  "Vehicles", "WorldFabric", "WorldField", "WorldSimulation",
  "WorldSystems"]);
export function validatePackManifest(manifest, { exists = () => false } = {}) {
  const errors = [];
  if (!manifest || typeof manifest !== "object")
    {return { ok: false, errors: ["manifest-not-object"] };}
  if (typeof manifest.id !== "string" || !/^[a-z0-9][a-z0-9/_-]*$/i
      .test(manifest.id)) errors.push("invalid-pack-id");
  if (!Number.isInteger(manifest.version) || manifest.version < 1)
    {errors.push("invalid-pack-version");}
  if (!Array.isArray(manifest.files) || manifest.files.length === 0)
    {errors.push("pack-declares-no-files");}
  else {for (const f of manifest.files) {
    if (typeof f !== "string" || !f || f.includes(".."))
      {errors.push("invalid-file-path:" + String(f));}
    else if (!exists(f)) errors.push("missing-file:" + f);
  }}
  return { ok: errors.length === 0, errors };
}
export function createPackRegistry({ exists = () => false } = {}) {
  const packs = new Map();
  return {
    register(manifest) {
      const v = validatePackManifest(manifest, { exists });
      if (!v.ok) return { ok: false, reason: v.errors[0], errors: v.errors };
      if (packs.has(manifest.id))
        {return { ok: false, reason: "duplicate-pack-id:" + manifest.id };}
      const pack = Object.freeze({ id: manifest.id,
        version: manifest.version, files: [...manifest.files],
        kind: manifest.kind ?? null });
      packs.set(manifest.id, pack);
      return { ok: true, pack };
    },
    load(id) {
      const pack = packs.get(id);
      if (!pack) {return { ok: false, reason: "pack-not-registered:" + id,
        honestMissing: true };}
      return { ok: true, pack };
    },
    list: () => [...packs.values()],
    size: () => packs.size,
  };
}
/** Descriptors for the real GameplayCore modules present in a listing. */
export function modulePacksFromListing(dirNames = []) {
  const present = new Set(dirNames);
  return GAMEPLAY_CORE_MODULES.map((m) => ({
    id: "gameplaycore/" + m.toLowerCase(), module: m,
    present: present.has(m),
    missingReason: present.has(m) ? null
      : "module-dir-absent-in-tree-honest-missing" }));
}
