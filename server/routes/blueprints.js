// server/routes/blueprints.js
// Convert any lens DTU into a Concordia blueprint recipe.
// Mounted at /api/blueprints.

import { Router } from "express";
import crypto from "crypto";
import { TASK_PROMPTS } from "../lib/prompt-registry.js";
import { extractDtuSpec } from "../lib/blueprint-spec.js";
import { decryptBlob, SAFE_REVIVER } from "../lib/personal-locker/crypto.js";

const MATERIAL_IDS = [
  "stone", "clay", "wood", "sand", "iron_ore", "coal", "glass",
  "copper_wire", "rubber", "steel", "lens_crystal", "mythril_ore", "dragon_stone",
];

// getLockerKey is injected by server.js (the same key source the personal
// locker router uses). When it is absent — or the locker is locked — the
// route falls back to the title-only prompt rather than failing.
// selectBrain is an optional test seam: a function (role, opts) => the
// inference router's selectBrain, which is async and returns
// { handle, fallbacksUsed } — the handle is the brain, with .generate()
// and .chat(). When absent, the route dynamically imports the real
// inference router, as before.
export default function createBlueprintsRouter({ requireAuth, db, getLockerKey, selectBrain: injectedSelectBrain }) {
  const router = Router();
  const auth = requireAuth;
  const _userId = (req) => req.user?.id || req.headers["x-user-id"] || null;

  async function resolveSelectBrain() {
    if (typeof injectedSelectBrain === "function") return injectedSelectBrain;
    const mod = await import("../lib/inference/router.js");
    return mod.selectBrain;
  }

  /**
   * POST /api/blueprints/from-dtu
   * Takes a personal locker DTU id, calls AI to generate a crafting recipe from the design,
   * then saves it back to the personal locker as a blueprint DTU.
   *
   * Generation audit item 4 — the recipe is generated from the design's
   * FULL spec, not its title alone. The spec comes from, in order:
   *   1. an explicit `spec` in the request body (a caller that has it sends it);
   *   2. the source DTU itself, decrypted with the user's locker key and
   *      read through extractDtuSpec;
   *   3. nothing — the title-only prompt, as before, but the response
   *      says so (specSource: "title-only") instead of pretending the
   *      recipe came from a design it never read.
   */
  router.post("/from-dtu", auth, async (req, res) => {
    try {
      const userId = _userId(req);
      const { dtuId, spec: bodySpec } = req.body || {};
      if (!dtuId) return res.status(400).json({ ok: false, error: "dtuId required" });

      // Load the source DTU from personal locker
      const row = db.prepare(`SELECT * FROM personal_dtus WHERE id = ? AND user_id = ?`).get(dtuId, userId);
      if (!row) return res.status(404).json({ ok: false, error: "DTU not found in your locker" });

      // Build prompt context from the DTU's title
      const designTitle = row.title || "design";

      // Resolve the full design spec: explicit body spec first, then the
      // source DTU's own content (decrypted), then title-only.
      let spec = null;
      let specSource = "title-only";
      if (bodySpec && typeof bodySpec === "object" && !Array.isArray(bodySpec)) {
        spec = bodySpec;
        specSource = "request";
      } else {
        try {
          const key = typeof getLockerKey === "function" ? getLockerKey(userId) : null;
          if (key && row.encrypted_content) {
            const plaintext = decryptBlob(
              { iv: row.iv, ciphertext: row.encrypted_content, authTag: row.auth_tag },
              key,
            );
            const payload = JSON.parse(plaintext.toString("utf-8"), SAFE_REVIVER);
            const fromDtu = extractDtuSpec(payload);
            if (fromDtu) {
              spec = fromDtu;
              specSource = "dtu";
            }
          }
        } catch {
          // Decrypt/parse failure is not a request failure: the recipe
          // still generates from the title, and specSource says so.
          spec = null;
          specSource = "title-only";
        }
      }

      const selectBrain = await resolveSelectBrain();
      // selectBrain is async and returns { handle, fallbacksUsed } — the
      // handle is the brain. (Correcting the main-route call, which awaited
      // neither and called a non-existent .complete() on the result, so
      // from-dtu could never reach the AI. The handle's call is
      // .generate(prompt), returning model text or null.)
      const { handle: brain } = await selectBrain("subconscious", { callerId: "concordia:blueprint-gen" });

      const prompt = TASK_PROMPTS.blueprintCraftingRecipe({ designTitle, materialIds: MATERIAL_IDS, spec });

      const raw = (await brain.generate(prompt)) ?? "";
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return res.status(500).json({ ok: false, error: "AI did not return valid JSON" });

      let recipe;
      try {
        recipe = JSON.parse(jsonMatch[0]);
      } catch {
        return res.status(500).json({ ok: false, error: "Failed to parse AI recipe" });
      }

      // Validate shape
      if (!Array.isArray(recipe.requiredMaterials) || typeof recipe.requiredToolTier !== "number") {
        return res.status(500).json({ ok: false, error: "Invalid recipe shape from AI" });
      }

      // Save blueprint to personal locker
      const blueprintId = crypto.randomUUID();
      const blueprintContent = JSON.stringify({
        type: "concordia_blueprint",
        sourceDtuId: dtuId,
        designTitle,
        sourceSpec: spec,
        specSource,
        requiredMaterials: recipe.requiredMaterials,
        requiredToolTier: recipe.requiredToolTier,
        complexityScore: recipe.complexityScore ?? 50,
        craftingSteps: recipe.craftingSteps ?? [],
        generatedAt: new Date().toISOString(),
      });

      // Store as plaintext blueprint (no encryption needed for recipes — they're game data)
      db.prepare(`
        INSERT INTO personal_dtus (id, user_id, created_at, lens_domain, content_type, title, encrypted_content, iv, auth_tag)
        VALUES (?, ?, datetime('now'), 'blueprint', 'application/json', ?, ?, ?, ?)
      `).run(
        blueprintId,
        userId,
        `Blueprint: ${designTitle}`,
        Buffer.from(blueprintContent),
        Buffer.alloc(12),
        Buffer.alloc(16),
      );

      res.status(201).json({
        ok: true,
        blueprintId,
        designTitle,
        specSource,
        spec: spec ?? null,
        recipe: {
          requiredMaterials: recipe.requiredMaterials,
          requiredToolTier: recipe.requiredToolTier,
          complexityScore: recipe.complexityScore ?? 50,
          craftingSteps: recipe.craftingSteps ?? [],
        },
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'An unexpected error occurred' });
    }
  });

  /**
   * GET /api/blueprints — list all blueprints in player's locker
   */
  router.get("/", auth, (req, res) => {
    try {
      const userId = _userId(req);
      const blueprints = db.prepare(`
        SELECT id, title, created_at FROM personal_dtus
        WHERE user_id = ? AND lens_domain = 'blueprint'
        ORDER BY created_at DESC
      `).all(userId);
      res.json({ ok: true, blueprints });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'An unexpected error occurred' });
    }
  });

  /**
   * GET /api/blueprints/:id — load a specific blueprint's recipe
   */
  router.get("/:id", auth, (req, res) => {
    try {
      const userId = _userId(req);
      const row = db.prepare(`SELECT * FROM personal_dtus WHERE id = ? AND user_id = ? AND lens_domain = 'blueprint'`).get(req.params.id, userId);
      if (!row) return res.status(404).json({ ok: false, error: "blueprint_not_found" });

      let recipe = {};
      try {
        recipe = JSON.parse(row.encrypted_content.toString());
      } catch { /* corrupt — return empty */ }

      res.json({ ok: true, blueprint: { id: row.id, title: row.title, createdAt: row.created_at, ...recipe } });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'An unexpected error occurred' });
    }
  });

  return router;
}
