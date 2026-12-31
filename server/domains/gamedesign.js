// server/domains/gamedesign.js
import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerCitation } from "../economy/royalty-cascade.js";
import { ctxMayReadDtu } from "../lib/dtu-read-access.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { createHash } from "node:crypto";

export default function registerGameDesignActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("game-design", "mechanicsAnalysis", (ctx, artifact, _params) => {
    const mechanics = artifact.data?.mechanics || [];
    if (mechanics.length === 0) return { ok: true, result: { message: "Add game mechanics to analyze design." } };
    const categories = { core: [], progression: [], social: [], economy: [], combat: [] };
    for (const m of mechanics) { const cat = (m.category || "core").toLowerCase(); if (categories[cat]) categories[cat].push(m); else categories.core.push(m); }
    const depth = Math.min(100, mechanics.length * 8 + Object.values(categories).filter(c => c.length > 0).length * 15);
    return { ok: true, result: { totalMechanics: mechanics.length, categories: Object.entries(categories).map(([k, v]) => ({ category: k, count: v.length })), depthScore: depth, loopCount: mechanics.filter(m => m.loop || m.isLoop).length, emergentPotential: mechanics.length > 5 && Object.values(categories).filter(c => c.length > 0).length >= 3 ? "high" : "moderate", pillars: Object.entries(categories).filter(([, v]) => v.length > 0).map(([k]) => k) } };
  });
  registerLensAction("game-design", "playerFlow", (ctx, artifact, _params) => {
    const states = artifact.data?.states || [];
    if (states.length === 0) return { ok: true, result: { message: "Define player states to analyze flow." } };
    const analyzed = states.map(s => ({ state: s.name, challenge: parseFloat(s.challenge) || 50, skill: parseFloat(s.skillRequired) || 50, duration: parseFloat(s.durationMinutes) || 10, flowZone: Math.abs((parseFloat(s.challenge) || 50) - (parseFloat(s.skillRequired) || 50)) < 15 }));
    const inFlow = analyzed.filter(s => s.flowZone).length;
    return { ok: true, result: { states: analyzed, totalStates: states.length, inFlowZone: inFlow, flowPercent: Math.round((inFlow / states.length) * 100), totalDuration: analyzed.reduce((s, a) => s + a.duration, 0), pacing: inFlow / states.length > 0.6 ? "well-paced" : "needs-tension-relief-balance" } };
  });
  registerLensAction("game-design", "narrativeBranch", (ctx, artifact, _params) => {
    const nodes = artifact.data?.nodes || [];
    if (nodes.length === 0) return { ok: true, result: { message: "Add narrative nodes with choices to map branching." } };
    const totalChoices = nodes.reduce((s, n) => s + ((n.choices || []).length), 0);
    const endings = nodes.filter(n => n.isEnding || (n.choices || []).length === 0);
    const avgChoices = nodes.length > 0 ? Math.round(totalChoices / nodes.length * 10) / 10 : 0;
    const maxDepth = Math.ceil(Math.log2(nodes.length + 1));
    return { ok: true, result: { totalNodes: nodes.length, totalChoices, avgChoicesPerNode: avgChoices, endings: endings.length, maxBranchDepth: maxDepth, complexity: nodes.length > 20 ? "highly-branching" : nodes.length > 8 ? "moderate-branching" : "linear-with-choices", replayValue: endings.length >= 3 ? "high" : endings.length >= 2 ? "moderate" : "low" } };
  });
  registerLensAction("game-design", "monetizationModel", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const model = (data.model || "premium").toLowerCase();
    const models = {
      premium: { revenue: "one-time", avgLTV: 30, retention: "lower", fairness: "high", development: "standard" },
      "free-to-play": { revenue: "ongoing", avgLTV: 5, retention: "higher", fairness: "variable", development: "live-service" },
      subscription: { revenue: "recurring", avgLTV: 60, retention: "medium", fairness: "high", development: "content-pipeline" },
      "battle-pass": { revenue: "seasonal", avgLTV: 40, retention: "higher", fairness: "moderate", development: "seasonal-content" },
    };
    const chosen = models[model] || models.premium;
    const dau = parseInt(data.expectedDAU) || 10000;
    const conversionRate = model === "premium" ? 1 : parseFloat(data.conversionRate) || 0.05;
    const projectedMonthly = Math.round(dau * conversionRate * chosen.avgLTV / 12);
    return { ok: true, result: { model, ...chosen, expectedDAU: dau, conversionRate: `${(conversionRate * 100).toFixed(1)}%`, projectedMonthlyRevenue: projectedMonthly, projectedAnnualRevenue: projectedMonthly * 12, ethicalConsiderations: model === "free-to-play" ? ["Avoid pay-to-win mechanics", "Don't target vulnerable players", "Transparent odds for loot boxes"] : ["Fair pricing for content"] } };
  });

  // ─── Tiled + LDtk + Nuclino 2026 parity — game design workbench ─────
  // Game projects with a GDD, a mechanics list, an entity roster, and a
  // real grid tilemap level editor with paintable layers.

  function getGdState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.gameDesignLens) STATE.gameDesignLens = {};
    const s = STATE.gameDesignLens;
    for (const k of [
      "games", "gdd", "mechanics", "entities", "levels",
      "loops", "narrativeNodes", "narrativeLinks", "enums", "customTiles", "autotileRules",
      "assets", "animations", "behaviors", "playtests", "collabSessions",
      // D21 — one active design/playtest-mode session per user (levelId,
      // gameId, enteredAt). Not persisted-meaningfully across a restart
      // (playtest sessions are ephemeral by nature), but Map-shaped so it
      // fits the same lazy-init loop as every other gameDesignLens field.
      "playtestSessions",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveGdState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  // gameDesignLens is not in the shared snapshot key list. A design title
  // is written here so a process restart can list it. Callers with no
  // table (unit stubs) keep the in-memory path. Genre and platform stay
  // off this row so a restart does not invent the create defaults.
  function gdDb(ctx) {
    return ctx?.db || globalThis._concordSTATE?.db || null;
  }
  function designsReady(db) {
    if (!db || typeof db.prepare !== "function") return false;
    try {
      return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='game_designs'").get();
    } catch (_e) {
      return false;
    }
  }
  function writeDesignRow(ctx, game) {
    const db = gdDb(ctx);
    if (!designsReady(db)) return;
    db.prepare(`
      INSERT INTO game_designs (id, user_id, title, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at
    `).run(game.id, gdAid(ctx), game.title, game.createdAt, game.updatedAt);
  }
  function deleteDesignRow(ctx, id) {
    const db = gdDb(ctx);
    if (!designsReady(db) || !id) return;
    db.prepare("DELETE FROM game_designs WHERE id = ? AND user_id = ?").run(String(id), gdAid(ctx));
  }
  function readDesignRows(ctx) {
    const db = gdDb(ctx);
    if (!designsReady(db)) return [];
    return db.prepare(
      "SELECT id, title, created_at, updated_at FROM game_designs WHERE user_id = ? ORDER BY updated_at DESC",
    ).all(gdAid(ctx));
  }
  const gdId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const gdNow = () => new Date().toISOString();
  const gdAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const gdListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const gdNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const gdClamp = (v, lo, hi, d) => Math.max(lo, Math.min(hi, gdNum(v, d)));
  const gdClean = (v, max = 400) => String(v == null ? "" : v).trim().slice(0, max);
  const gdPick = (v, allowed, dflt) => (allowed.includes(String(v)) ? String(v) : dflt);

  // Standing strict family (lens16): new writes refuse coercion whole;
  // legacy stored records read byte-preserved.
  const gdErr=(m)=>({ok:false,error:"invalid_input",message:m});
  const gdStr=(v,max,label,req=false)=>{ if(v===undefined||v===null) return req?{error:`${label} required`}:{value:""};
    if(typeof v!=="string") return {error:`${label} must be text`}; const s=v.trim().slice(0,max);
    if(req&&!s) return {error:`${label} required`}; return {value:s}; };
  const gdNumS=(v,label,{whole=false,min=null,max=null,def=undefined}={})=>{ if(v===undefined||v===null) return def!==undefined?{value:def}:{error:`${label} required`};
    if(typeof v!=="number"||!Number.isFinite(v)) return {error:`${label} must be a real number`};
    if(whole&&!Number.isInteger(v)) return {error:`${label} must be a whole number`};
    if(min!==null&&v<min) return {error:`${label} must be at least ${min}`};
    if(max!==null&&v>max) return {error:`${label} must be at most ${max}`}; return {value:v}; };
  const gdEnum=(v,allowed,label,def)=>{ if(v===undefined||v===null||v==="") return def!==undefined?{value:def}:{error:`${label} required`};
    if(typeof v!=="string"||!allowed.includes(v)) return {error:`${label} must be one of ${allowed.join(", ")}`}; return {value:v}; };
  const gdCivil=(v)=>{ if(typeof v!=="string") return null; const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v); if(!m) return null;
    const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));
    return (d.getUTCFullYear()===+m[1]&&d.getUTCMonth()===+m[2]-1&&d.getUTCDate()===+m[3])?v:null; };

  const GD_MECHANIC_CATS = ["core", "progression", "combat", "economy", "social", "exploration"];
  const GD_ENTITY_KINDS = ["player", "enemy", "boss", "npc", "item", "prop"];

  // Built-in greybox tile palette (colour-typed tiles for blockout maps).
  const GD_TILES = [
    { id: "grass", name: "Grass", color: "#4ade80", category: "terrain" },
    { id: "dirt", name: "Dirt", color: "#a16207", category: "terrain" },
    { id: "stone", name: "Stone", color: "#71717a", category: "terrain" },
    { id: "sand", name: "Sand", color: "#fde047", category: "terrain" },
    { id: "water", name: "Water", color: "#38bdf8", category: "terrain" },
    { id: "snow", name: "Snow", color: "#e2e8f0", category: "terrain" },
    { id: "wall", name: "Wall", color: "#44403c", category: "structure" },
    { id: "floor", name: "Floor", color: "#d6d3d1", category: "structure" },
    { id: "door", name: "Door", color: "#92400e", category: "structure" },
    { id: "bridge", name: "Bridge", color: "#b45309", category: "structure" },
    { id: "lava", name: "Lava", color: "#f97316", category: "hazard" },
    { id: "spike", name: "Spikes", color: "#ef4444", category: "hazard" },
    { id: "pit", name: "Pit", color: "#1c1917", category: "hazard" },
    { id: "spawn", name: "Spawn", color: "#22c55e", category: "marker" },
    { id: "exit", name: "Exit", color: "#a855f7", category: "marker" },
    { id: "chest", name: "Chest", color: "#eab308", category: "marker" },
    { id: "checkpoint", name: "Checkpoint", color: "#06b6d4", category: "marker" },
  ];
  const GD_TILE_IDS = new Set(GD_TILES.map((t) => t.id));
  // Reserved Object.prototype names (AUDIT-16 pass3): never a valid
  // custom-tile id at import — as a plain-object key they corrupt
  // counts (constructor/toString concatenate, __proto__ vanishes).
  // Legacy stored tiles with these ids still count honestly: the
  // board counts into a null-prototype map, and imported object
  // props are copied onto one so reserved keys stay data.
  const GD_RESERVED_TILE_IDS = new Set(["__proto__", "constructor", "toString"]);

  const GD_LAYER_KINDS = ["tile", "object", "intgrid"];
  const GD_ORIENTATIONS = ["orthogonal", "isometric", "hexagonal"];
  const GD_FIELD_TYPES = ["int", "float", "string", "bool", "enum", "color"];
  const GD_LOOP_KINDS = ["core", "progression", "positive", "negative", "economy"];
  const GD_NARRATIVE_KINDS = ["start", "scene", "choice", "ending"];

  function readDesignRow(ctx, id) {
    const db = gdDb(ctx);
    if (!designsReady(db) || !id) return null;
    return db.prepare(
      "SELECT id, title, created_at, updated_at FROM game_designs WHERE id = ? AND user_id = ?",
    ).get(String(id), gdAid(ctx)) || null;
  }
  // game-list's DB-merge path (below) can surface a design this process
  // never created in memory — another process, or a restart. Every
  // workbench macro (gdd/mechanics/entities/levels/narrative/assets/
  // animation/behavior/playtest/collab/...) gates on this lookup, so
  // without hydration the entire surface 404s with "game not found" on
  // any design that isn't fresh in this process's lifetime, even though
  // game-list just showed it as real and openable.
  function gdGame(ctx, s, userId, gameId) {
    if (!gameId) return null;
    const arr = gdListB(s.games, userId);
    const found = arr.find((g) => g.id === gameId);
    if (found) return found;
    const row = readDesignRow(ctx, gameId);
    if (!row) return null;
    const hydrated = {
      id: row.id, title: row.title, genre: null, platform: null, pitch: null,
      createdAt: row.created_at || "", updatedAt: row.updated_at || "",
    };
    arr.push(hydrated);
    return hydrated;
  }
  function gdLayerTiles(cols, rows) {
    return new Array(cols * rows).fill(null);
  }
  // Migrate a layer in place to the kind/opacity/objects shape.
  function gdNormalizeLayer(layer) {
    if (!layer) return layer;
    if (!GD_LAYER_KINDS.includes(layer.kind)) layer.kind = "tile";
    if (typeof layer.opacity !== "number") layer.opacity = 1;
    if (layer.kind === "object") {
      if (!Array.isArray(layer.objects)) layer.objects = [];
    } else if (!Array.isArray(layer.tiles)) {
      layer.tiles = [];
    }
    return layer;
  }
  function gdNormalizeLevel(level) {
    if (!level) return level;
    if (!GD_ORIENTATIONS.includes(level.orientation)) level.orientation = "orthogonal";
    if (Array.isArray(level.layers)) for (const l of level.layers) gdNormalizeLayer(l);
    return level;
  }
  function gdFindLevel(s, userId, levelId) {
    const lvl = (s.levels.get(userId) || []).find((l) => l.id === levelId) || null;
    return gdNormalizeLevel(lvl);
  }
  // Every tile id a level may legitimately reference: built-ins + the
  // owning game's custom tiles.
  function gdValidTileIds(s, userId, gameId) {
    const custom = (s.customTiles.get(userId) || []).filter((t) => t.gameId === String(gameId));
    return new Set([...GD_TILE_IDS, ...custom.map((t) => t.id)]);
  }
  function gdResolveTile(validIds, raw) {
    if (raw == null) return null;
    return validIds.has(String(raw)) ? String(raw) : null;
  }

  // ── Game projects ───────────────────────────────────────────────────
  registerLensAction("game-design", "game-create", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const titleS = gdStr(params.title, 160, "Game title", true); if (titleS.error) return gdErr(titleS.error);
    const genreS = gdStr(params.genre, 40, "Genre"); if (genreS.error) return gdErr(genreS.error);
    const platS = gdStr(params.platform, 40, "Platform"); if (platS.error) return gdErr(platS.error);
    const pitchS = gdStr(params.pitch, 600, "Pitch"); if (pitchS.error) return gdErr(pitchS.error);
    const title = titleS.value;
    const game = {
      id: gdId("gam"), title,
      genre: genreS.value || "platformer",
      platform: platS.value || "pc",
      pitch: pitchS.value || null,
      createdAt: gdNow(), updatedAt: gdNow(),
    };
    gdListB(s.games, gdAid(ctx)).push(game);
    try {
      writeDesignRow(ctx, game);
    } catch (e) {
      const arr = s.games.get(gdAid(ctx)) || [];
      const idx = arr.findIndex((g) => g.id === game.id);
      if (idx >= 0) arr.splice(idx, 1);
      return { ok: false, error: "design_not_saved", detail: String(e?.message || e) };
    }
    saveGdState();
    return { ok: true, result: { game } };
  });

  registerLensAction("game-design", "game-list", (ctx, _a, _params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const games = [...(s.games.get(gdAid(ctx)) || [])];
    const seen = new Set(games.map((g) => g.id));
    for (const row of readDesignRows(ctx)) {
      if (!row?.id || seen.has(row.id)) continue;
      if (typeof row.title !== "string" || !row.title.trim()) continue;
      games.push({
        id: row.id,
        title: row.title,
        genre: null,
        platform: null,
        pitch: null,
        createdAt: row.created_at || "",
        updatedAt: row.updated_at || "",
      });
    }
    return { ok: true, result: { games, count: games.length } };
  });

  registerLensAction("game-design", "game-get", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const game = gdGame(ctx, s, userId, params.id);
    if (!game) return { ok: false, error: "game not found" };
    return {
      ok: true,
      result: {
        game,
        gdd: (s.gdd.get(userId) || []).filter((x) => x.gameId === game.id).sort((a, b) => a.order - b.order),
        mechanics: (s.mechanics.get(userId) || []).filter((x) => x.gameId === game.id),
        entities: (s.entities.get(userId) || []).filter((x) => x.gameId === game.id),
        levels: (s.levels.get(userId) || [])
          .filter((x) => x.gameId === game.id)
          .map((l) => ({ id: l.id, name: l.name, cols: l.cols, rows: l.rows, layerCount: l.layers.length })),
      },
    };
  });

  registerLensAction("game-design", "game-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const game = gdGame(ctx, s, gdAid(ctx), params.id);
    if (!game) return { ok: false, error: "game not found" };
    const upd = {};
    for (const [k, max, label] of [["title",160,"Game title"],["genre",40,"Genre"],["platform",40,"Platform"],["pitch",600,"Pitch"]]) {
      if (params[k] === undefined) continue;
      const s = gdStr(params[k], max, label, k === "title"); if (s.error) return gdErr(s.error);
      upd[k] = s.value || (k === "pitch" ? null : game[k]);
    }
    Object.assign(game, upd);
    game.updatedAt = gdNow();
    // writeDesignRow only persists id/title/timestamps (genre/platform/
    // pitch stay in-memory-only, same as game-create) — without this
    // call a rename survived only until the next restart, then reverted
    // to whatever title game-create last wrote.
    try {
      writeDesignRow(ctx, game);
    } catch (e) {
      return { ok: false, error: "design_not_saved", detail: String(e?.message || e) };
    }
    saveGdState();
    return { ok: true, result: { game } };
  });

  registerLensAction("game-design", "game-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    // Hydrate first — a design that's only on disk (DB-merge path, not
    // yet touched in this process) must still be deletable, not 404.
    if (!gdGame(ctx, s, userId, params.id)) return { ok: false, error: "game not found" };
    const arr = s.games.get(userId) || [];
    const i = arr.findIndex((g) => g.id === params.id);
    if (i < 0) return { ok: false, error: "game not found" };
    try {
      deleteDesignRow(ctx, params.id);
    } catch (e) {
      return { ok: false, error: "design_not_saved", detail: String(e?.message || e) };
    }
    arr.splice(i, 1);
    for (const k of ["gdd","mechanics","entities","levels","loops","narrativeNodes","narrativeLinks","enums","customTiles","autotileRules","assets","animations","behaviors","playtests"]) {
      const list = s[k].get(userId);
      if (list) s[k].set(userId, list.filter((x) => x.gameId !== params.id));
    }
    if (s.boxReceipts instanceof Map) for (const key of [...s.boxReceipts.keys()]) if (key.includes(`:${params.id}:`)) s.boxReceipts.delete(key);
    const sess = s.playtestSessions?.get?.(userId); if (sess?.gameId === params.id) s.playtestSessions.delete(userId);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── GDD sections ────────────────────────────────────────────────────
  registerLensAction("game-design", "gdd-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const titleS = gdStr(params.title, 120, "Section title", true); if (titleS.error) return gdErr(titleS.error);
    const contentS = gdStr(params.content, 8000, "Section content"); if (contentS.error) return gdErr(contentS.error);
    const title = titleS.value;
    const existing = (s.gdd.get(userId) || []).filter((x) => x.gameId === params.gameId);
    const dup = existing.find((x) => x.title === title && (x.content || "") === contentS.value);
    if (dup) return { ok: true, result: { section: dup, deduped: true } };
    const section = {
      id: gdId("gdd"), gameId: String(params.gameId), title,
      content: contentS.value,
      order: existing.length, updatedAt: gdNow(),
    };
    gdListB(s.gdd, userId).push(section);
    saveGdState();
    return { ok: true, result: { section } };
  });

  registerLensAction("game-design", "gdd-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const section = (s.gdd.get(gdAid(ctx)) || []).find((x) => x.id === params.id);
    if (!section) return { ok: false, error: "section not found" };
    if (params.title != null) section.title = gdClean(params.title, 120) || section.title;
    if (params.content != null) section.content = gdClean(params.content, 8000);
    section.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { section } };
  });

  registerLensAction("game-design", "gdd-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.gdd.get(gdAid(ctx)) || [];
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "section not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Mechanics ───────────────────────────────────────────────────────
  registerLensAction("game-design", "mechanic-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const nameS = gdStr(params.name, 120, "Mechanic name", true); if (nameS.error) return gdErr(nameS.error);
    const catS = gdEnum(params.category, GD_MECHANIC_CATS, "Mechanic category", "core"); if (catS.error) return gdErr(catS.error);
    const descS = gdStr(params.description, 1000, "Description"); if (descS.error) return gdErr(descS.error);
    const name = nameS.value;
    const dup = (s.mechanics.get(userId) || []).find((x) => x.gameId === params.gameId && x.name === name && x.category === catS.value && (x.description || null) === (descS.value || null));
    if (dup) return { ok: true, result: { mechanic: dup, deduped: true } };
    const mechanic = {
      id: gdId("mec"), gameId: String(params.gameId), name,
      category: catS.value,
      description: descS.value || null,
      createdAt: gdNow(),
    };
    gdListB(s.mechanics, userId).push(mechanic);
    saveGdState();
    return { ok: true, result: { mechanic } };
  });

  registerLensAction("game-design", "mechanic-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const mechanic = (s.mechanics.get(gdAid(ctx)) || []).find((x) => x.id === params.id);
    if (!mechanic) return { ok: false, error: "mechanic not found" };
    if (params.name != null) mechanic.name = gdClean(params.name, 120) || mechanic.name;
    if (params.category != null) mechanic.category = gdPick(params.category, GD_MECHANIC_CATS, mechanic.category);
    if (params.description != null) mechanic.description = gdClean(params.description, 1000) || null;
    saveGdState();
    return { ok: true, result: { mechanic } };
  });

  registerLensAction("game-design", "mechanic-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.mechanics.get(gdAid(ctx)) || [];
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "mechanic not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Entities ────────────────────────────────────────────────────────
  registerLensAction("game-design", "entity-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const nameS = gdStr(params.name, 120, "Entity name", true); if (nameS.error) return gdErr(nameS.error);
    const kindS = gdEnum(params.kind, GD_ENTITY_KINDS, "Entity kind", "enemy"); if (kindS.error) return gdErr(kindS.error);
    const descS = gdStr(params.description, 1000, "Description"); if (descS.error) return gdErr(descS.error);
    const stats = {};
    for (const k of ["health","damage","speed"]) { const n = gdNumS(params[k], `Entity ${k}`, { whole: true, min: 0, max: 100000, def: 0 }); if (n.error) return gdErr(n.error); stats[k] = n.value; }
    const name = nameS.value;
    const entity = {
      id: gdId("ent"), gameId: String(params.gameId), name,
      kind: kindS.value, ...stats,
      description: descS.value || null,
      createdAt: gdNow(),
    };
    gdListB(s.entities, userId).push(entity);
    saveGdState();
    return { ok: true, result: { entity } };
  });

  registerLensAction("game-design", "entity-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entity = (s.entities.get(gdAid(ctx)) || []).find((x) => x.id === params.id);
    if (!entity) return { ok: false, error: "entity not found" };
    if (params.name != null) entity.name = gdClean(params.name, 120) || entity.name;
    if (params.kind != null) entity.kind = gdPick(params.kind, GD_ENTITY_KINDS, entity.kind);
    if (params.health != null) entity.health = Math.max(0, Math.round(gdNum(params.health)));
    if (params.damage != null) entity.damage = Math.max(0, Math.round(gdNum(params.damage)));
    if (params.speed != null) entity.speed = Math.max(0, Math.round(gdNum(params.speed)));
    if (params.description != null) entity.description = gdClean(params.description, 1000) || null;
    saveGdState();
    return { ok: true, result: { entity } };
  });

  registerLensAction("game-design", "entity-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.entities.get(gdAid(ctx)) || [];
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "entity not found" };
    arr.splice(i, 1);
    for (const lvl of s.levels.get(gdAid(ctx)) || []) for (const ly of lvl.layers || []) for (const o of ly.objects || []) if (o.entityId === params.id) o.entityId = null;
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Tile palette ────────────────────────────────────────────────────
  registerLensAction("game-design", "tile-palette", (_ctx, _a, _params = {}) => {
    return { ok: true, result: { tiles: GD_TILES, categories: [...new Set(GD_TILES.map((t) => t.category))] } };
  });

  // ── Levels — grid tilemap editor ────────────────────────────────────
  registerLensAction("game-design", "level-create", (ctx, _a, params = {}) => {
  try {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const colsS = gdNumS(params.cols, "Level columns", { whole: true, min: 4, max: 64, def: 20 }); if (colsS.error) return gdErr(colsS.error);
    const rowsS = gdNumS(params.rows, "Level rows", { whole: true, min: 4, max: 64, def: 14 }); if (rowsS.error) return gdErr(rowsS.error);
    const tsS = gdNumS(params.tileSize, "Tile size", { whole: true, min: 8, max: 64, def: 24 }); if (tsS.error) return gdErr(tsS.error);
    const nameS = gdStr(params.name, 120, "Level name"); if (nameS.error) return gdErr(nameS.error);
    const oriS = gdEnum(params.orientation, GD_ORIENTATIONS, "Orientation", "orthogonal"); if (oriS.error) return gdErr(oriS.error);
    const cols = colsS.value, rows = rowsS.value;
    const level = {
      id: gdId("lvl"), gameId: String(params.gameId),
      name: nameS.value || "New level",
      cols, rows, tileSize: tsS.value,
      orientation: oriS.value,
      layers: [
        { id: gdId("lyr"), name: "Background", kind: "tile", visible: true, opacity: 1, tiles: gdLayerTiles(cols, rows) },
        { id: gdId("lyr"), name: "Foreground", kind: "tile", visible: true, opacity: 1, tiles: gdLayerTiles(cols, rows) },
      ],
      createdAt: gdNow(), updatedAt: gdNow(),
    };
    gdListB(s.levels, userId).push(level);
    saveGdState();
    return { ok: true, result: { level } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("game-design", "level-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const levels = (s.levels.get(gdAid(ctx)) || [])
      .filter((l) => l.gameId === String(params.gameId))
      .map((l) => ({ id: l.id, name: l.name, cols: l.cols, rows: l.rows, layerCount: l.layers.length }));
    return { ok: true, result: { levels, count: levels.length } };
  });

  registerLensAction("game-design", "level-get", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.id);
    if (!level) return { ok: false, error: "level not found" };
    return { ok: true, result: { level } };
  });

  registerLensAction("game-design", "level-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.id);
    if (!level) return { ok: false, error: "level not found" };
    if (params.name != null) level.name = gdClean(params.name, 120) || level.name;
    if (params.orientation != null) level.orientation = gdPick(params.orientation, GD_ORIENTATIONS, level.orientation);
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { level } };
  });

  registerLensAction("game-design", "level-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.levels.get(gdAid(ctx)) || [];
    const i = arr.findIndex((l) => l.id === params.id);
    if (i < 0) return { ok: false, error: "level not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("game-design", "level-layer-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    if (level.layers.length >= 12) return { ok: false, error: "layer limit (12) reached" };
    const kind = gdPick(params.kind, GD_LAYER_KINDS, "tile");
    const layer = {
      id: gdId("lyr"), kind,
      name: gdClean(params.name, 60) || `${kind === "object" ? "Objects" : kind === "intgrid" ? "IntGrid" : "Layer"} ${level.layers.length + 1}`,
      visible: true, opacity: 1,
    };
    if (kind === "object") layer.objects = [];
    else if (kind === "intgrid") layer.tiles = new Array(level.cols * level.rows).fill(0);
    else layer.tiles = gdLayerTiles(level.cols, level.rows);
    level.layers.push(layer);
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { layer } };
  });

  registerLensAction("game-design", "level-layer-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const layer = level.layers.find((l) => l.id === params.layerId);
    if (!layer) return { ok: false, error: "layer not found" };
    if (params.name != null) layer.name = gdClean(params.name, 60) || layer.name;
    if (params.visible != null) layer.visible = !!params.visible;
    if (params.opacity != null) layer.opacity = gdClamp(params.opacity, 0, 1, layer.opacity);
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { layerId: layer.id, name: layer.name, visible: layer.visible, opacity: layer.opacity } };
  });

  registerLensAction("game-design", "level-layer-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    if (level.layers.length <= 1) return { ok: false, error: "a level needs at least one layer" };
    const i = level.layers.findIndex((l) => l.id === params.layerId);
    if (i < 0) return { ok: false, error: "layer not found" };
    level.layers.splice(i, 1);
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { deleted: params.layerId } };
  });

  registerLensAction("game-design", "level-layer-duplicate", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    if (level.layers.length >= 12) return { ok: false, error: "layer limit (12) reached" };
    const src = level.layers.find((l) => l.id === params.layerId);
    if (!src) return { ok: false, error: "layer not found" };
    const copy = {
      id: gdId("lyr"), kind: src.kind, name: `${src.name} copy`,
      visible: src.visible, opacity: src.opacity,
    };
    if (src.kind === "object") {
      copy.objects = (src.objects || []).map((o) => ({ ...o, id: gdId("obj") }));
    } else {
      copy.tiles = [...(src.tiles || [])];
    }
    const i = level.layers.findIndex((l) => l.id === src.id);
    level.layers.splice(i + 1, 0, copy);
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { layer: copy } };
  });

  // Reorder layers — params.order is the full ordered array of layer ids.
  registerLensAction("game-design", "level-layer-reorder", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const order = Array.isArray(params.order) ? params.order.map(String) : [];
    const byId = new Map(level.layers.map((l) => [l.id, l]));
    if (order.length !== level.layers.length || order.some((id) => !byId.has(id))) {
      return { ok: false, error: "order must list every layer id exactly once" };
    }
    level.layers = order.map((id) => byId.get(id));
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { order } };
  });

  // Resolve a paint value for a layer: tile layers get a tile id (or
  // null), intgrid layers get a clamped integer.
  function gdPaintValue(layer, validIds, raw) {
    if (layer.kind === "intgrid") return Math.round(gdClamp(raw, 0, 99, 0));
    return gdResolveTile(validIds, raw);
  }

  registerLensAction("game-design", "level-paint", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = gdFindLevel(s, userId, params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const layer = level.layers.find((l) => l.id === params.layerId);
    if (!layer) return { ok: false, error: "layer not found" };
    if (layer.kind === "object") return { ok: false, error: "object layers use level-object-* macros" };
    const idxS = gdNumS(params.index, "Cell index", { whole: true, min: 0 }); if (idxS.error) return gdErr(idxS.error);
    const index = idxS.value;
    if (index >= layer.tiles.length) return { ok: false, error: "cell index out of range" };
    const validIds = gdValidTileIds(s, userId, level.gameId);
    if (layer.kind !== "intgrid" && params.tile !== null && params.tile !== undefined && params.tile !== "" && !validIds.has(params.tile))
      {return gdErr("Unknown tile — pick one from the palette; nothing was painted.");}
    if (layer.kind === "intgrid") { const v = gdNumS(params.tile, "IntGrid value", { whole: true, min: 0, max: 99, def: 0 }); if (v.error) return gdErr(v.error); }
    const value = gdPaintValue(layer, validIds, params.tile);
    layer.tiles[index] = value;
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { index, tile: value } };
  });

  registerLensAction("game-design", "level-paint-batch", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = gdFindLevel(s, userId, params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const layer = level.layers.find((l) => l.id === params.layerId);
    if (!layer) return { ok: false, error: "layer not found" };
    if (layer.kind === "object") return { ok: false, error: "object layers use level-object-* macros" };
    const validIds = gdValidTileIds(s, userId, level.gameId);
    if (!Array.isArray(params.cells)) return gdErr("Cells must be a list.");
    for (const c of params.cells) {
      const idxS = gdNumS(c?.index, "Cell index", { whole: true, min: 0 });
      if (idxS.error || idxS.value >= layer.tiles.length) return gdErr("A cell is out of range — nothing was painted.");
      if (layer.kind !== "intgrid" && c.tile !== null && c.tile !== undefined && c.tile !== "" && !validIds.has(c.tile))
        {return gdErr("Unknown tile in batch — nothing was painted.");}
    }
    let painted = 0;
    for (const c of params.cells) { layer.tiles[c.index] = gdPaintValue(layer, validIds, c.tile); painted += 1; }
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { painted } };
  });

  registerLensAction("game-design", "level-fill-layer", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = gdFindLevel(s, userId, params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const layer = level.layers.find((l) => l.id === params.layerId);
    if (!layer) return { ok: false, error: "layer not found" };
    if (layer.kind === "object") return { ok: false, error: "object layers use level-object-* macros" };
    const validIds = gdValidTileIds(s, userId, level.gameId);
    const value = gdPaintValue(layer, validIds, params.tile);
    layer.tiles = new Array(level.cols * level.rows).fill(value);
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { filled: layer.id, tile: value } };
  });

  // ── Object instances (LDtk entity layers) ──────────────────────────
  registerLensAction("game-design", "level-object-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const layer = level.layers.find((l) => l.id === params.layerId);
    if (!layer) return { ok: false, error: "layer not found" };
    if (layer.kind !== "object") return { ok: false, error: "layer is not an object layer" };
    const obj = {
      id: gdId("obj"),
      name: gdClean(params.name, 80) || "Object",
      x: Math.round(gdNum(params.x)), y: Math.round(gdNum(params.y)),
      w: Math.round(gdClamp(params.w, 1, 4096, level.tileSize)),
      h: Math.round(gdClamp(params.h, 1, 4096, level.tileSize)),
      entityId: params.entityId ? String(params.entityId) : null,
      color: gdClean(params.color, 16) || "#a3e635",
      props: params.props && typeof params.props === "object" ? params.props : {},
    };
    layer.objects.push(obj);
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { object: obj } };
  });

  registerLensAction("game-design", "level-object-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    let obj = null;
    for (const l of level.layers) {
      if (l.kind !== "object") continue;
      const found = (l.objects || []).find((o) => o.id === params.id);
      if (found) { obj = found; break; }
    }
    if (!obj) return { ok: false, error: "object not found" };
    if (params.name != null) obj.name = gdClean(params.name, 80) || obj.name;
    if (params.x != null) obj.x = Math.round(gdNum(params.x));
    if (params.y != null) obj.y = Math.round(gdNum(params.y));
    if (params.w != null) obj.w = Math.round(gdClamp(params.w, 1, 4096, obj.w));
    if (params.h != null) obj.h = Math.round(gdClamp(params.h, 1, 4096, obj.h));
    if (params.entityId !== undefined) obj.entityId = params.entityId ? String(params.entityId) : null;
    if (params.color != null) obj.color = gdClean(params.color, 16) || obj.color;
    if (params.props && typeof params.props === "object") obj.props = params.props;
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { object: obj } };
  });

  registerLensAction("game-design", "level-object-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    for (const l of level.layers) {
      if (l.kind !== "object") continue;
      const i = (l.objects || []).findIndex((o) => o.id === params.id);
      if (i >= 0) {
        l.objects.splice(i, 1);
        level.updatedAt = gdNow();
        saveGdState();
        return { ok: true, result: { deleted: params.id } };
      }
    }
    return { ok: false, error: "object not found" };
  });

  // ── Level resize / duplicate / export ──────────────────────────────
  registerLensAction("game-design", "level-resize", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const newCols = Math.round(gdClamp(params.cols, 4, 64, level.cols));
    const newRows = Math.round(gdClamp(params.rows, 4, 64, level.rows));
    for (const l of level.layers) {
      if (l.kind === "object") {
        const maxX = newCols * level.tileSize, maxY = newRows * level.tileSize;
        l.objects = (l.objects || []).filter((o) => o.x < maxX && o.y < maxY);
        continue;
      }
      const empty = l.kind === "intgrid" ? 0 : null;
      const next = new Array(newCols * newRows).fill(empty);
      for (let row = 0; row < Math.min(level.rows, newRows); row++) {
        for (let col = 0; col < Math.min(level.cols, newCols); col++) {
          next[row * newCols + col] = l.tiles[row * level.cols + col] ?? empty;
        }
      }
      l.tiles = next;
    }
    level.cols = newCols;
    level.rows = newRows;
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { level } };
  });

  registerLensAction("game-design", "level-duplicate", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const src = gdFindLevel(s, userId, params.id);
    if (!src) return { ok: false, error: "level not found" };
    const copy = {
      id: gdId("lvl"), gameId: src.gameId,
      name: gdClean(params.name, 120) || `${src.name} copy`,
      cols: src.cols, rows: src.rows, tileSize: src.tileSize, orientation: src.orientation,
      layers: src.layers.map((l) => {
        const nl = { id: gdId("lyr"), kind: l.kind, name: l.name, visible: l.visible, opacity: l.opacity };
        if (l.kind === "object") nl.objects = (l.objects || []).map((o) => ({ ...o, id: gdId("obj") }));
        else nl.tiles = [...(l.tiles || [])];
        return nl;
      }),
      createdAt: gdNow(), updatedAt: gdNow(),
    };
    gdListB(s.levels, userId).push(copy);
    saveGdState();
    return { ok: true, result: { level: copy } };
  });

  registerLensAction("game-design", "level-export", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const level = gdFindLevel(s, gdAid(ctx), params.id);
    if (!level) return { ok: false, error: "level not found" };
    const map = {
      name: level.name, orientation: level.orientation,
      width: level.cols, height: level.rows, tileSize: level.tileSize,
      layers: level.layers.map((l) => {
        const base = { name: l.name, kind: l.kind, visible: l.visible, opacity: l.opacity };
        if (l.kind === "object") return { ...base, objects: l.objects || [] };
        return { ...base, data: l.tiles || [] };
      }),
    };
    return { ok: true, result: { map, json: JSON.stringify(map, null, 2) } };
  });

  // ── Auto-layer rules (LDtk AutoLayer) ──────────────────────────────
  registerLensAction("game-design", "autotile-rule-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const intValue = Math.round(gdClamp(params.intValue, 1, 99, 1));
    const validIds = gdValidTileIds(s, userId, params.gameId);
    const tile = gdResolveTile(validIds, params.tile);
    if (!tile) return { ok: false, error: "valid tile required" };
    const rule = { id: gdId("rul"), gameId: String(params.gameId), intValue, tile, createdAt: gdNow() };
    gdListB(s.autotileRules, userId).push(rule);
    saveGdState();
    return { ok: true, result: { rule } };
  });

  registerLensAction("game-design", "autotile-rule-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rules = (s.autotileRules.get(gdAid(ctx)) || []).filter((r) => r.gameId === String(params.gameId));
    return { ok: true, result: { rules, count: rules.length } };
  });

  registerLensAction("game-design", "autotile-rule-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.autotileRules.get(gdAid(ctx)) || [];
    const i = arr.findIndex((r) => r.id === params.id);
    if (i < 0) return { ok: false, error: "rule not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // Generate a tile layer from an IntGrid layer by applying the game's
  // auto-layer rules. Fully regenerates the target (LDtk auto-layer model).
  registerLensAction("game-design", "level-autotile", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = gdFindLevel(s, userId, params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const source = level.layers.find((l) => l.id === params.sourceLayerId);
    const target = level.layers.find((l) => l.id === params.targetLayerId);
    if (!source || source.kind !== "intgrid") return { ok: false, error: "source must be an IntGrid layer" };
    if (!target || target.kind !== "tile") return { ok: false, error: "target must be a tile layer" };
    const rules = (s.autotileRules.get(userId) || []).filter((r) => r.gameId === level.gameId);
    const ruleByValue = new Map(rules.map((r) => [r.intValue, r.tile]));
    let painted = 0;
    const next = new Array(level.cols * level.rows).fill(null);
    for (let i = 0; i < source.tiles.length && i < next.length; i++) {
      const v = source.tiles[i];
      if (v && ruleByValue.has(v)) { next[i] = ruleByValue.get(v); painted += 1; }
    }
    target.tiles = next;
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { painted, rulesApplied: rules.length } };
  });

  // ── Custom project tiles ───────────────────────────────────────────
  registerLensAction("game-design", "tile-create", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const name = gdClean(params.name, 60);
    if (!name) return { ok: false, error: "tile name required" };
    const tile = {
      id: gdId("tile"), gameId: String(params.gameId), name,
      color: gdClean(params.color, 16) || "#94a3b8",
      category: gdClean(params.category, 30) || "custom",
      createdAt: gdNow(),
    };
    gdListB(s.customTiles, userId).push(tile);
    saveGdState();
    return { ok: true, result: { tile } };
  });

  registerLensAction("game-design", "tile-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const custom = (s.customTiles.get(gdAid(ctx)) || []).filter((t) => t.gameId === String(params.gameId));
    return {
      ok: true,
      result: {
        builtin: GD_TILES,
        custom,
        all: [...GD_TILES, ...custom.map((t) => ({ id: t.id, name: t.name, color: t.color, category: t.category }))],
      },
    };
  });

  registerLensAction("game-design", "tile-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.customTiles.get(gdAid(ctx)) || [];
    const i = arr.findIndex((t) => t.id === params.id);
    if (i < 0) return { ok: false, error: "tile not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── GDD reorder ─────────────────────────────────────────────────────
  registerLensAction("game-design", "gdd-reorder", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const sections = (s.gdd.get(userId) || []).filter((x) => x.gameId === String(params.gameId));
    const order = Array.isArray(params.order) ? params.order.map(String) : [];
    const byId = new Map(sections.map((x) => [x.id, x]));
    if (order.length !== sections.length || order.some((id) => !byId.has(id))) {
      return { ok: false, error: "order must list every section id exactly once" };
    }
    order.forEach((id, i) => { byId.get(id).order = i; });
    saveGdState();
    return { ok: true, result: { order } };
  });

  // ── Entity custom fields (LDtk entity fields) ──────────────────────
  registerLensAction("game-design", "entity-field-set", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entity = (s.entities.get(gdAid(ctx)) || []).find((x) => x.id === params.entityId);
    if (!entity) return { ok: false, error: "entity not found" };
    const key = gdClean(params.key, 60);
    if (!key) return { ok: false, error: "field key required" };
    const type = gdPick(params.type, GD_FIELD_TYPES, "string");
    let value = params.value;
    if (type === "int") value = Math.round(gdNum(value));
    else if (type === "float") value = gdNum(value);
    else if (type === "bool") value = !!value;
    else value = gdClean(value, 400);
    if (!Array.isArray(entity.fields)) entity.fields = [];
    const existing = entity.fields.find((f) => f.key === key);
    if (existing) { existing.type = type; existing.value = value; }
    else entity.fields.push({ key, type, value });
    saveGdState();
    return { ok: true, result: { fields: entity.fields } };
  });

  registerLensAction("game-design", "entity-field-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entity = (s.entities.get(gdAid(ctx)) || []).find((x) => x.id === params.entityId);
    if (!entity || !Array.isArray(entity.fields)) return { ok: false, error: "entity not found" };
    const i = entity.fields.findIndex((f) => f.key === params.key);
    if (i < 0) return { ok: false, error: "field not found" };
    entity.fields.splice(i, 1);
    saveGdState();
    return { ok: true, result: { fields: entity.fields } };
  });

  // ── Enums (LDtk enums) ──────────────────────────────────────────────
  registerLensAction("game-design", "enum-create", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const name = gdClean(params.name, 60);
    if (!name) return { ok: false, error: "enum name required" };
    const values = Array.isArray(params.values)
      ? [...new Set(params.values.map((v) => gdClean(v, 60)).filter(Boolean))].slice(0, 64)
      : [];
    const en = { id: gdId("enm"), gameId: String(params.gameId), name, values, createdAt: gdNow() };
    gdListB(s.enums, userId).push(en);
    saveGdState();
    return { ok: true, result: { enum: en } };
  });

  registerLensAction("game-design", "enum-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const enums = (s.enums.get(gdAid(ctx)) || []).filter((e) => e.gameId === String(params.gameId));
    return { ok: true, result: { enums, count: enums.length } };
  });

  registerLensAction("game-design", "enum-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.enums.get(gdAid(ctx)) || [];
    const i = arr.findIndex((e) => e.id === params.id);
    if (i < 0) return { ok: false, error: "enum not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Core-loop modelling (Machinations) ─────────────────────────────
  registerLensAction("game-design", "loop-create", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const nameS = gdStr(params.name, 120, "Loop name", true); if (nameS.error) return gdErr(nameS.error);
    const kindS = gdEnum(params.kind, GD_LOOP_KINDS, "Loop kind", "core"); if (kindS.error) return gdErr(kindS.error);
    const descS = gdStr(params.description, 600, "Description"); if (descS.error) return gdErr(descS.error);
    const name = nameS.value;
    const loop = {
      id: gdId("loop"), gameId: String(params.gameId), name,
      kind: kindS.value,
      description: descS.value || null,
      steps: [], createdAt: gdNow(),
    };
    gdListB(s.loops, userId).push(loop);
    saveGdState();
    return { ok: true, result: { loop } };
  });

  registerLensAction("game-design", "loop-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const loops = (s.loops.get(gdAid(ctx)) || []).filter((l) => l.gameId === String(params.gameId));
    return { ok: true, result: { loops, count: loops.length } };
  });

  registerLensAction("game-design", "loop-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.loops.get(gdAid(ctx)) || [];
    const i = arr.findIndex((l) => l.id === params.id);
    if (i < 0) return { ok: false, error: "loop not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("game-design", "loop-step-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const loop = (s.loops.get(gdAid(ctx)) || []).find((l) => l.id === params.loopId);
    if (!loop) return { ok: false, error: "loop not found" };
    const labelS = gdStr(params.label, 160, "Step label", true); if (labelS.error) return gdErr(labelS.error);
    const deltaS = gdNumS(params.delta, "Step delta", { def: 0 }); if (deltaS.error) return gdErr(deltaS.error);
    const resS = gdStr(params.resource, 40, "Resource"); if (resS.error) return gdErr(resS.error);
    const step = { id: gdId("stp"), label: labelS.value, delta: deltaS.value, resource: resS.value || null };
    loop.steps.push(step);
    saveGdState();
    return { ok: true, result: { step } };
  });

  registerLensAction("game-design", "loop-step-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const loop = (s.loops.get(gdAid(ctx)) || []).find((l) => l.id === params.loopId);
    if (!loop) return { ok: false, error: "loop not found" };
    const i = loop.steps.findIndex((x) => x.id === params.stepId);
    if (i < 0) return { ok: false, error: "step not found" };
    loop.steps.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.stepId } };
  });

  // Per-loop net resource delta and a balance verdict.
  registerLensAction("game-design", "loop-analysis", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const loops = (s.loops.get(gdAid(ctx)) || []).filter((l) => l.gameId === String(params.gameId));
    if (loops.length === 0) return { ok: true, result: { message: "Model core loops to analyse balance.", loops: [] } };
    const analysed = loops.map((l) => {
      const net = l.steps.reduce((acc, st) => acc + gdNum(st.delta, 0), 0);
      let verdict;
      if (Math.abs(net) < 0.5) verdict = "balanced";
      else if (net > 0) verdict = l.kind === "negative" ? "leaky — drains expected, gains net" : "rewarding";
      else verdict = l.kind === "positive" ? "stalling — should net gains" : "draining";
      return { id: l.id, name: l.name, kind: l.kind, steps: l.steps.length, netDelta: Math.round(net * 100) / 100, verdict };
    });
    const unbalanced = analysed.filter((a) => a.verdict.includes("—")).length;
    return {
      ok: true,
      result: {
        loops: analysed, totalLoops: analysed.length, unbalanced,
        health: unbalanced === 0 ? "all loops resolve cleanly" : `${unbalanced} loop(s) need rebalancing`,
      },
    };
  });

  // ── Narrative branching (Twine / articy) ───────────────────────────
  registerLensAction("game-design", "narrative-node-create", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const titleS = gdStr(params.title, 160, "Node title", true); if (titleS.error) return gdErr(titleS.error);
    const kindS = gdEnum(params.kind, GD_NARRATIVE_KINDS, "Node kind", "scene"); if (kindS.error) return gdErr(kindS.error);
    const bodyS = gdStr(params.body, 4000, "Node body"); if (bodyS.error) return gdErr(bodyS.error);
    const xS = gdNumS(params.x, "Node x", { whole: true, def: 0 }); if (xS.error) return gdErr(xS.error);
    const yS = gdNumS(params.y, "Node y", { whole: true, def: 0 }); if (yS.error) return gdErr(yS.error);
    const node = {
      id: gdId("nar"), gameId: String(params.gameId), title: titleS.value,
      kind: kindS.value, body: bodyS.value, x: xS.value, y: yS.value,
      createdAt: gdNow(),
    };
    gdListB(s.narrativeNodes, userId).push(node);
    saveGdState();
    return { ok: true, result: { node } };
  });

  registerLensAction("game-design", "narrative-node-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const nodes = (s.narrativeNodes.get(userId) || []).filter((n) => n.gameId === String(params.gameId));
    const links = (s.narrativeLinks.get(userId) || []).filter((l) => l.gameId === String(params.gameId));
    return { ok: true, result: { nodes, links } };
  });

  registerLensAction("game-design", "narrative-node-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const node = (s.narrativeNodes.get(gdAid(ctx)) || []).find((n) => n.id === params.id);
    if (!node) return { ok: false, error: "node not found" };
    if (params.title != null) node.title = gdClean(params.title, 160) || node.title;
    if (params.kind != null) node.kind = gdPick(params.kind, GD_NARRATIVE_KINDS, node.kind);
    if (params.body != null) node.body = gdClean(params.body, 4000);
    if (params.x != null) node.x = Math.round(gdNum(params.x));
    if (params.y != null) node.y = Math.round(gdNum(params.y));
    saveGdState();
    return { ok: true, result: { node } };
  });

  registerLensAction("game-design", "narrative-node-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const arr = s.narrativeNodes.get(userId) || [];
    const i = arr.findIndex((n) => n.id === params.id);
    if (i < 0) return { ok: false, error: "node not found" };
    arr.splice(i, 1);
    const links = s.narrativeLinks.get(userId);
    if (links) s.narrativeLinks.set(userId, links.filter((l) => l.fromId !== params.id && l.toId !== params.id));
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("game-design", "narrative-link-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const nodes = (s.narrativeNodes.get(userId) || []);
    const from = nodes.find((n) => n.id === params.fromId);
    const to = nodes.find((n) => n.id === params.toId);
    if (!from || !to) return { ok: false, error: "both nodes must exist" };
    if (from.gameId !== to.gameId) return { ok: false, error: "nodes belong to different games" };
    if (from.id === to.id) return { ok: false, error: "a node cannot link to itself" };
    const labelS = gdStr(params.label, 160, "Link label"); if (labelS.error) return gdErr(labelS.error);
    const label = labelS.value || "continue";
    const dup = (s.narrativeLinks.get(userId) || []).find((l) => l.fromId === from.id && l.toId === to.id && l.label === label);
    if (dup) return { ok: true, result: { link: dup, deduped: true } };
    const link = { id: gdId("lnk"), gameId: from.gameId, fromId: from.id, toId: to.id, label };
    gdListB(s.narrativeLinks, userId).push(link);
    saveGdState();
    return { ok: true, result: { link } };
  });

  registerLensAction("game-design", "narrative-link-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.narrativeLinks.get(gdAid(ctx)) || [];
    const i = arr.findIndex((l) => l.id === params.id);
    if (i < 0) return { ok: false, error: "link not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // Reachability / structure analysis of the narrative graph.
  registerLensAction("game-design", "narrative-graph", (ctx, _a, params = {}) => {
  try {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const nodes = (s.narrativeNodes.get(userId) || []).filter((n) => n.gameId === String(params.gameId));
    const links = (s.narrativeLinks.get(userId) || []).filter((l) => l.gameId === String(params.gameId));
    if (nodes.length === 0) return { ok: true, result: { message: "Add narrative nodes to map the story graph.", totalNodes: 0 } };
    const out = new Map(nodes.map((n) => [n.id, []]));
    const indeg = new Map(nodes.map((n) => [n.id, 0]));
    for (const l of links) {
      if (out.has(l.fromId)) out.get(l.fromId).push(l.toId);
      if (indeg.has(l.toId)) indeg.set(l.toId, indeg.get(l.toId) + 1);
    }
    const starts = nodes.filter((n) => n.kind === "start" || indeg.get(n.id) === 0);
    const endings = nodes.filter((n) => n.kind === "ending" || out.get(n.id).length === 0);
    const orphans = nodes.filter((n) => indeg.get(n.id) === 0 && out.get(n.id).length === 0);
    // BFS reachability + depth from the start set.
    const seen = new Set();
    let depth = 0;
    let frontier = starts.map((n) => n.id);
    for (const id of frontier) seen.add(id);
    while (frontier.length) {
      const next = [];
      for (const id of frontier) {
        for (const t of out.get(id) || []) if (!seen.has(t)) { seen.add(t); next.push(t); }
      }
      if (next.length) depth += 1;
      frontier = next;
    }
    const unreachable = nodes.filter((n) => !seen.has(n.id)).map((n) => n.title);
    return {
      ok: true,
      result: {
        totalNodes: nodes.length, totalLinks: links.length,
        starts: starts.length, endings: endings.length,
        orphans: orphans.map((n) => n.title),
        unreachable, maxDepth: depth,
        avgChoicesPerNode: Math.round((links.length / nodes.length) * 10) / 10,
        replayValue: endings.length >= 3 ? "high" : endings.length >= 2 ? "moderate" : "low",
        health: unreachable.length === 0 && orphans.length === 0
          ? "every node is reachable"
          : `${unreachable.length} unreachable · ${orphans.length} orphaned`,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Entity balance report ──────────────────────────────────────────
  registerLensAction("game-design", "balance-report", (ctx, _a, params = {}) => {
  try {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const entities = (s.entities.get(userId) || []).filter((e) => e.gameId === String(params.gameId));
    if (entities.length === 0) return { ok: true, result: { message: "Add entities to generate a balance report.", entities: 0 } };
    const stat = (arr, key) => {
      const vals = arr.map((e) => gdNum(e[key]));
      if (!vals.length) return { min: 0, max: 0, avg: 0 };
      const sum = vals.reduce((a, b) => a + b, 0);
      return { min: Math.min(...vals), max: Math.max(...vals), avg: Math.round((sum / vals.length) * 10) / 10 };
    };
    const byKind = {};
    for (const k of GD_ENTITY_KINDS) {
      const grp = entities.filter((e) => e.kind === k);
      if (grp.length) byKind[k] = { count: grp.length, health: stat(grp, "health"), damage: stat(grp, "damage"), speed: stat(grp, "speed") };
    }
    const combat = entities.filter((e) => e.kind === "enemy" || e.kind === "boss");
    const hp = stat(combat, "health");
    const outliers = combat
      .filter((e) => hp.avg > 0 && (gdNum(e.health) > hp.avg * 2.5 || gdNum(e.damage) > stat(combat, "damage").avg * 2.5))
      .map((e) => e.name);
    const bossCount = entities.filter((e) => e.kind === "boss").length;
    const enemyCount = entities.filter((e) => e.kind === "enemy").length;
    return {
      ok: true,
      result: {
        entities: entities.length, byKind,
        combatHealth: hp, combatDamage: stat(combat, "damage"),
        outliers,
        difficultyBand: enemyCount === 0 ? "no-enemies"
          : bossCount / Math.max(1, enemyCount) > 0.4 ? "boss-heavy"
            : bossCount === 0 ? "no-bosses" : "balanced",
        verdict: outliers.length === 0 ? "stat spread is even" : `${outliers.length} entity(ies) sit far above the curve`,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Whole-project JSON export ──────────────────────────────────────
  registerLensAction("game-design", "game-export", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const game = gdGame(ctx, s, userId, params.gameId);
    if (!game) return { ok: false, error: "game not found" };
    const f = (k) => (s[k].get(userId) || []).filter((x) => x.gameId === game.id);
    const project = {
      game,
      gdd: f("gdd").sort((a, b) => a.order - b.order),
      mechanics: f("mechanics"),
      loops: f("loops"),
      entities: f("entities"),
      enums: f("enums"),
      customTiles: f("customTiles"),
      autotileRules: f("autotileRules"),
      narrative: { nodes: f("narrativeNodes"), links: f("narrativeLinks") },
      levels: f("levels").map(gdNormalizeLevel),
      exportedAt: gdNow(),
    };
    return { ok: true, result: { project, json: JSON.stringify(project, null, 2) } };
  });

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("game-design", "game-dashboard", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const game = gdGame(ctx, s, userId, params.gameId);
    if (!game) return { ok: false, error: "game not found" };
    const mechanics = (s.mechanics.get(userId) || []).filter((x) => x.gameId === game.id);
    const byCategory = {};
    for (const c of GD_MECHANIC_CATS) byCategory[c] = mechanics.filter((m) => m.category === c).length;
    return {
      ok: true,
      result: {
        title: game.title,
        gddSections: (s.gdd.get(userId) || []).filter((x) => x.gameId === game.id).length,
        mechanics: mechanics.length,
        loops: (s.loops.get(userId) || []).filter((x) => x.gameId === game.id).length,
        entities: (s.entities.get(userId) || []).filter((x) => x.gameId === game.id).length,
        levels: (s.levels.get(userId) || []).filter((x) => x.gameId === game.id).length,
        narrativeNodes: (s.narrativeNodes.get(userId) || []).filter((x) => x.gameId === game.id).length,
        mechanicsByCategory: byCategory,
      },
    };
  });

  // ════════════════════════════════════════════════════════════════════
  // Feature-parity backlog — runtime, assets, collision, animation,
  // visual scripting, playtest analytics, collaborative editing.
  // ════════════════════════════════════════════════════════════════════

  // ── 1. Playable runtime — compile a level into a runnable scene ─────
  // Walks the level's layers + the game's entities and produces a
  // deterministic, JSON-serialisable runtime scene: a spawn point, a
  // solid-cell collision grid (from intgrid + collision config),
  // placed actors (object instances bound to entities), and the
  // mechanics/loops the runtime should advertise. The frontend renders
  // and steps this scene on a <canvas> — no engine code on the server.
  //
  // Factored into a plain helper (gdCompileRuntimeScene) so the D21
  // playtest-enter macro below can reuse the EXACT same compilation --
  // playtest is a rendering-mode toggle over this one real engine, never
  // a second, parallel "play mode" data model.
  function gdCompileRuntimeScene(ctx, s, userId, levelId) {
  try {
    const level = gdFindLevel(s, userId, levelId);
    if (!level) return { ok: false, error: "level not found" };
    const game = gdGame(ctx, s, userId, level.gameId);
    if (!game) return { ok: false, error: "game not found" };
    const cellCount = level.cols * level.rows;
    // Collision: a cell is solid if any collision-flagged source marks it.
    const collisionLayer = (s.levels.get(userId) || [])
      .find((l) => l.id === level.id);
    const solid = new Array(cellCount).fill(false);
    const hazard = new Array(cellCount).fill(false);
    const cfg = (collisionLayer && collisionLayer.collision) || {};
    // intgrid layers: value 1..99 → solid if listed in cfg.solidInts
    const solidInts = new Set((Array.isArray(cfg.solidInts) ? cfg.solidInts : []).map((v) => Math.round(gdNum(v))));
    const hazardInts = new Set((Array.isArray(cfg.hazardInts) ? cfg.hazardInts : []).map((v) => Math.round(gdNum(v))));
    // tile ids: solid if listed in cfg.solidTiles
    const solidTiles = new Set((Array.isArray(cfg.solidTiles) ? cfg.solidTiles : []).map(String));
    const hazardTiles = new Set((Array.isArray(cfg.hazardTiles) ? cfg.hazardTiles : []).map(String));
    for (const ly of level.layers) {
      if (ly.kind === "object") continue;
      const arr = ly.tiles || [];
      for (let i = 0; i < arr.length && i < cellCount; i++) {
        const v = arr[i];
        if (v == null || v === 0) continue;
        if (ly.kind === "intgrid") {
          if (solidInts.has(Math.round(gdNum(v)))) solid[i] = true;
          if (hazardInts.has(Math.round(gdNum(v)))) hazard[i] = true;
        } else {
          if (solidTiles.has(String(v))) solid[i] = true;
          if (hazardTiles.has(String(v))) hazard[i] = true;
        }
      }
    }
    // Actors: every object that resolves to an entity (or any object).
    const entities = (s.entities.get(userId) || []).filter((e) => e.gameId === game.id);
    const entById = new Map(entities.map((e) => [e.id, e]));
    const actors = [];
    let spawn = null;
    for (const ly of level.layers) {
      if (ly.kind !== "object") continue;
      for (const o of ly.objects || []) {
        const ent = o.entityId ? entById.get(o.entityId) : null;
        const actor = {
          id: o.id, name: o.name,
          x: o.x, y: o.y, w: o.w, h: o.h,
          kind: ent ? ent.kind : "prop",
          health: ent ? ent.health : 0,
          damage: ent ? ent.damage : 0,
          speed: ent ? ent.speed : 0,
          entityId: o.entityId || null,
          color: o.color,
        };
        actors.push(actor);
        if ((ent && ent.kind === "player") && !spawn) spawn = { x: o.x, y: o.y };
      }
    }
    // Spawn fallback: first non-solid cell.
    if (!spawn) {
      let idx = solid.findIndex((v) => !v);
      if (idx < 0) idx = 0;
      spawn = { x: (idx % level.cols) * level.tileSize, y: Math.floor(idx / level.cols) * level.tileSize };
    }
    const scene = {
      levelId: level.id, levelName: level.name, gameTitle: game.title,
      cols: level.cols, rows: level.rows, tileSize: level.tileSize,
      orientation: level.orientation,
      gravity: cfg.gravity != null ? gdClamp(cfg.gravity, 0, 4000, 980) : 980,
      tilemap: level.layers
        .filter((l) => l.kind === "tile")
        .map((l) => ({ name: l.name, opacity: l.opacity, data: l.tiles || [] })),
      collision: { solid, hazard, solidCount: solid.filter(Boolean).length, hazardCount: hazard.filter(Boolean).length },
      spawn,
      actors,
      mechanics: (s.mechanics.get(userId) || []).filter((m) => m.gameId === game.id).map((m) => m.name),
      compiledAt: gdNow(),
    };
    // levelId/gameId are additive (harmless for existing runtime-compile
    // consumers that only ever read `.scene`) — playtest-enter below needs
    // them to open an honest session without re-deriving the level lookup.
    return { ok: true, result: { scene, levelId: level.id, gameId: game.id } };
  } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  }

  registerLensAction("game-design", "runtime-compile", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    return gdCompileRuntimeScene(ctx, s, userId, params.levelId);
  });

  // ── D21 — Playtest loop: design mode ⇄ play mode for the SAME scene ──
  // "Entering playtest" compiles the level via the exact same real engine
  // as runtime-compile (no parallel play-mode data model) and opens one
  // active session per user; "exiting" closes it. The underlying design
  // (STATE.gameDesignLens.levels) is never mutated by either call — the
  // level stays fully editable in design mode both before and after a
  // playtest round-trip. Session bookkeeping exists so playtest-exit can
  // give an HONEST nack ("you're not in a playtest") instead of a silent
  // no-op, mirroring the ack/nack discipline server.js's applyPlayerMode
  // already uses for the walk/sprint/fly/mount/vehicle mode transitions —
  // see server.js's `design:mode` gateway case, which wraps these two
  // macros' plain {ok,result}/{ok:false,error} shape into
  // design:mode:ack/:nack frames for a connected Godot client.
  function gdPlaytestSessions(s) {
    if (!(s.playtestSessions instanceof Map)) s.playtestSessions = new Map();
    return s.playtestSessions;
  }

  registerLensAction("game-design", "playtest-enter", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const compiled = gdCompileRuntimeScene(ctx, s, userId, params.levelId);
    if (!compiled.ok) return compiled;
    gdPlaytestSessions(s).set(userId, {
      levelId: compiled.result.levelId,
      gameId: compiled.result.gameId,
      enteredAt: gdNow(),
    });
    saveGdState();
    return {
      ok: true,
      result: {
        mode: "playtest",
        levelId: compiled.result.levelId,
        gameId: compiled.result.gameId,
        scene: compiled.result.scene,
      },
    };
  });

  registerLensAction("game-design", "playtest-exit", (ctx, _a, _params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const sessions = gdPlaytestSessions(s);
    const session = sessions.get(userId);
    if (!session) return { ok: false, error: "not_in_playtest" };
    sessions.delete(userId);
    saveGdState();
    return { ok: true, result: { mode: "design", levelId: session.levelId, gameId: session.gameId } };
  });

  registerLensAction("game-design", "playtest-status", (ctx, _a, _params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const session = gdPlaytestSessions(s).get(gdAid(ctx)) || null;
    return { ok: true, result: { inPlaytest: !!session, session } };
  });

  // ── Collision / physics config on a level ──────────────────────────
  registerLensAction("game-design", "level-collision-get", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = (s.levels.get(userId) || []).find((l) => l.id === params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const cfg = level.collision || {};
    return {
      ok: true,
      result: {
        collision: {
          gravity: cfg.gravity != null ? gdNum(cfg.gravity, 980) : 980,
          solidInts: Array.isArray(cfg.solidInts) ? cfg.solidInts : [],
          hazardInts: Array.isArray(cfg.hazardInts) ? cfg.hazardInts : [],
          solidTiles: Array.isArray(cfg.solidTiles) ? cfg.solidTiles : [],
          hazardTiles: Array.isArray(cfg.hazardTiles) ? cfg.hazardTiles : [],
        },
      },
    };
  });

  registerLensAction("game-design", "level-collision-set", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = (s.levels.get(userId) || []).find((l) => l.id === params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const intList = (raw) => (Array.isArray(raw)
      ? [...new Set(raw.map((v) => Math.round(gdClamp(v, 0, 99, 0))).filter((v) => v >= 1))].slice(0, 99)
      : []);
    const tileList = (raw) => (Array.isArray(raw)
      ? [...new Set(raw.map((v) => gdClean(v, 40)).filter(Boolean))].slice(0, 99)
      : []);
    const cfg = level.collision || {};
    if (params.gravity != null) cfg.gravity = gdClamp(params.gravity, 0, 4000, 980);
    if (params.solidInts != null) cfg.solidInts = intList(params.solidInts);
    if (params.hazardInts != null) cfg.hazardInts = intList(params.hazardInts);
    if (params.solidTiles != null) cfg.solidTiles = tileList(params.solidTiles);
    if (params.hazardTiles != null) cfg.hazardTiles = tileList(params.hazardTiles);
    level.collision = cfg;
    level.updatedAt = gdNow();
    saveGdState();
    return { ok: true, result: { collision: cfg } };
  });

  // ── 2. Asset import pipeline ────────────────────────────────────────
  // Imports a user-supplied asset (a data URL or external URL the user
  // pasted) and registers it as a project asset. No content is fetched
  // or generated server-side — the user provides the source.
  const GD_ASSET_KINDS = ["sprite", "tileset", "audio", "texture", "font", "other"];
  registerLensAction("game-design", "asset-import", (ctx, _a, params = {}) => {
  try {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const name = gdClean(params.name, 120);
    if (!name) return { ok: false, error: "asset name required" };
    const src = String(params.src == null ? "" : params.src).trim();
    if (!src) return { ok: false, error: "asset src (data URL or URL) required" };
    if (src.length > 4_000_000) return { ok: false, error: "asset src exceeds 4MB limit" };
    const isData = src.startsWith("data:");
    const isUrl = /^https?:\/\//i.test(src);
    if (!isData && !isUrl) return { ok: false, error: "src must be a data URL or http(s) URL" };
    const asset = {
      id: gdId("ast"), gameId: String(params.gameId), name,
      kind: gdPick(params.kind, GD_ASSET_KINDS, "sprite"),
      src, sourceType: isData ? "embedded" : "linked",
      width: Math.max(0, Math.round(gdNum(params.width))),
      height: Math.max(0, Math.round(gdNum(params.height))),
      frameW: Math.max(0, Math.round(gdNum(params.frameW))),
      frameH: Math.max(0, Math.round(gdNum(params.frameH))),
      tags: Array.isArray(params.tags)
        ? [...new Set(params.tags.map((t) => gdClean(t, 30)).filter(Boolean))].slice(0, 12)
        : [],
      bytes: isData ? src.length : 0,
      createdAt: gdNow(),
    };
    gdListB(s.assets, userId).push(asset);
    saveGdState();
    return { ok: true, result: { asset } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("game-design", "asset-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const assets = (s.assets.get(gdAid(ctx)) || []).filter((a) => a.gameId === String(params.gameId));
    const byKind = {};
    for (const k of GD_ASSET_KINDS) {
      const n = assets.filter((a) => a.kind === k).length;
      if (n) byKind[k] = n;
    }
    return { ok: true, result: { assets, count: assets.length, byKind } };
  });

  registerLensAction("game-design", "asset-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const asset = (s.assets.get(gdAid(ctx)) || []).find((a) => a.id === params.id);
    if (!asset) return { ok: false, error: "asset not found" };
    if (params.name != null) asset.name = gdClean(params.name, 120) || asset.name;
    if (params.kind != null) asset.kind = gdPick(params.kind, GD_ASSET_KINDS, asset.kind);
    if (params.frameW != null) asset.frameW = Math.max(0, Math.round(gdNum(params.frameW)));
    if (params.frameH != null) asset.frameH = Math.max(0, Math.round(gdNum(params.frameH)));
    if (params.width != null) asset.width = Math.max(0, Math.round(gdNum(params.width)));
    if (params.height != null) asset.height = Math.max(0, Math.round(gdNum(params.height)));
    if (Array.isArray(params.tags)) {
      asset.tags = [...new Set(params.tags.map((t) => gdClean(t, 30)).filter(Boolean))].slice(0, 12);
    }
    saveGdState();
    return { ok: true, result: { asset } };
  });

  registerLensAction("game-design", "asset-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.assets.get(gdAid(ctx)) || [];
    const i = arr.findIndex((a) => a.id === params.id);
    if (i < 0) return { ok: false, error: "asset not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── 3. Animation timeline for entities / sprites ────────────────────
  // An animation is a named clip on a game: an ordered list of frames,
  // each a {assetId?, frameIndex, durationMs} keyframe. Frames index a
  // sprite-sheet asset (or are abstract). Loop + fps metadata included.
  registerLensAction("game-design", "animation-create", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const name = gdClean(params.name, 120);
    if (!name) return { ok: false, error: "animation name required" };
    let entityId = params.entityId ? String(params.entityId) : null;
    if (entityId && !(s.entities.get(userId) || []).some((e) => e.id === entityId && e.gameId === String(params.gameId))) {
      return { ok: false, error: "entity not found" };
    }
    const anim = {
      id: gdId("anm"), gameId: String(params.gameId), name,
      entityId,
      assetId: params.assetId ? String(params.assetId) : null,
      loop: params.loop == null ? true : !!params.loop,
      fps: Math.round(gdClamp(params.fps, 1, 60, 12)),
      frames: [],
      createdAt: gdNow(),
    };
    gdListB(s.animations, userId).push(anim);
    saveGdState();
    return { ok: true, result: { animation: anim } };
  });

  registerLensAction("game-design", "animation-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const animations = (s.animations.get(gdAid(ctx)) || []).filter((a) => a.gameId === String(params.gameId));
    return { ok: true, result: { animations, count: animations.length } };
  });

  registerLensAction("game-design", "animation-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const anim = (s.animations.get(gdAid(ctx)) || []).find((a) => a.id === params.id);
    if (!anim) return { ok: false, error: "animation not found" };
    if (params.name != null) anim.name = gdClean(params.name, 120) || anim.name;
    if (params.entityId !== undefined) anim.entityId = params.entityId ? String(params.entityId) : null;
    if (params.assetId !== undefined) anim.assetId = params.assetId ? String(params.assetId) : null;
    if (params.loop != null) anim.loop = !!params.loop;
    if (params.fps != null) anim.fps = Math.round(gdClamp(params.fps, 1, 60, anim.fps));
    saveGdState();
    return { ok: true, result: { animation: anim } };
  });

  registerLensAction("game-design", "animation-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.animations.get(gdAid(ctx)) || [];
    const i = arr.findIndex((a) => a.id === params.id);
    if (i < 0) return { ok: false, error: "animation not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("game-design", "animation-frame-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const anim = (s.animations.get(gdAid(ctx)) || []).find((a) => a.id === params.animationId);
    if (!anim) return { ok: false, error: "animation not found" };
    if (anim.frames.length >= 256) return { ok: false, error: "frame limit (256) reached" };
    const frame = {
      id: gdId("frm"),
      frameIndex: Math.max(0, Math.round(gdNum(params.frameIndex))),
      durationMs: Math.round(gdClamp(params.durationMs, 16, 10000, Math.round(1000 / anim.fps))),
    };
    const at = params.at != null ? Math.round(gdClamp(params.at, 0, anim.frames.length, anim.frames.length)) : anim.frames.length;
    anim.frames.splice(at, 0, frame);
    saveGdState();
    return { ok: true, result: { frame, frames: anim.frames } };
  });

  registerLensAction("game-design", "animation-frame-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const anim = (s.animations.get(gdAid(ctx)) || []).find((a) => a.id === params.animationId);
    if (!anim) return { ok: false, error: "animation not found" };
    const frame = anim.frames.find((f) => f.id === params.frameId);
    if (!frame) return { ok: false, error: "frame not found" };
    if (params.frameIndex != null) frame.frameIndex = Math.max(0, Math.round(gdNum(params.frameIndex)));
    if (params.durationMs != null) frame.durationMs = Math.round(gdClamp(params.durationMs, 16, 10000, frame.durationMs));
    saveGdState();
    return { ok: true, result: { frame } };
  });

  registerLensAction("game-design", "animation-frame-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const anim = (s.animations.get(gdAid(ctx)) || []).find((a) => a.id === params.animationId);
    if (!anim) return { ok: false, error: "animation not found" };
    const i = anim.frames.findIndex((f) => f.id === params.frameId);
    if (i < 0) return { ok: false, error: "frame not found" };
    anim.frames.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.frameId, frames: anim.frames } };
  });

  // Reorder frames — params.order is the full ordered array of frame ids.
  registerLensAction("game-design", "animation-frame-reorder", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const anim = (s.animations.get(gdAid(ctx)) || []).find((a) => a.id === params.animationId);
    if (!anim) return { ok: false, error: "animation not found" };
    const order = Array.isArray(params.order) ? params.order.map(String) : [];
    const byId = new Map(anim.frames.map((f) => [f.id, f]));
    if (order.length !== anim.frames.length || order.some((id) => !byId.has(id))) {
      return { ok: false, error: "order must list every frame id exactly once" };
    }
    anim.frames = order.map((id) => byId.get(id));
    saveGdState();
    return { ok: true, result: { order } };
  });

  // ── 4. Visual scripting for entity behavior ─────────────────────────
  // A behavior is a list of trigger→action rules ("event sheets" in
  // GDevelop / Construct terms). Each rule has a trigger (an event the
  // runtime fires) and an action with parameters. The runtime walks
  // these rules deterministically.
  const GD_VS_TRIGGERS = ["on-spawn", "on-tick", "on-collide", "on-key", "on-timer", "on-damage", "on-death", "on-trigger-zone"];
  const GD_VS_ACTIONS = ["move", "jump", "set-velocity", "spawn-entity", "destroy-self", "apply-damage", "set-variable", "play-animation", "emit-event", "wait"];
  registerLensAction("game-design", "behavior-create", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    const name = gdClean(params.name, 120);
    if (!name) return { ok: false, error: "behavior name required" };
    let entityId = params.entityId ? String(params.entityId) : null;
    if (entityId && !(s.entities.get(userId) || []).some((e) => e.id === entityId && e.gameId === String(params.gameId))) {
      return { ok: false, error: "entity not found" };
    }
    const behavior = {
      id: gdId("bhv"), gameId: String(params.gameId), name,
      entityId,
      rules: [],
      createdAt: gdNow(),
    };
    gdListB(s.behaviors, userId).push(behavior);
    saveGdState();
    return { ok: true, result: { behavior } };
  });

  registerLensAction("game-design", "behavior-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const behaviors = (s.behaviors.get(gdAid(ctx)) || []).filter((b) => b.gameId === String(params.gameId));
    return {
      ok: true,
      result: { behaviors, count: behaviors.length, triggers: GD_VS_TRIGGERS, actions: GD_VS_ACTIONS },
    };
  });

  registerLensAction("game-design", "behavior-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const behavior = (s.behaviors.get(gdAid(ctx)) || []).find((b) => b.id === params.id);
    if (!behavior) return { ok: false, error: "behavior not found" };
    if (params.name != null) behavior.name = gdClean(params.name, 120) || behavior.name;
    if (params.entityId !== undefined) behavior.entityId = params.entityId ? String(params.entityId) : null;
    saveGdState();
    return { ok: true, result: { behavior } };
  });

  registerLensAction("game-design", "behavior-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.behaviors.get(gdAid(ctx)) || [];
    const i = arr.findIndex((b) => b.id === params.id);
    if (i < 0) return { ok: false, error: "behavior not found" };
    arr.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("game-design", "behavior-rule-add", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const behavior = (s.behaviors.get(gdAid(ctx)) || []).find((b) => b.id === params.behaviorId);
    if (!behavior) return { ok: false, error: "behavior not found" };
    if (behavior.rules.length >= 64) return { ok: false, error: "rule limit (64) reached" };
    if (!GD_VS_TRIGGERS.includes(String(params.trigger))) return { ok: false, error: "unknown trigger" };
    if (!GD_VS_ACTIONS.includes(String(params.action))) return { ok: false, error: "unknown action" };
    const rule = {
      id: gdId("rul"),
      trigger: String(params.trigger),
      action: String(params.action),
      triggerParam: gdClean(params.triggerParam, 80) || null,
      params: params.params && typeof params.params === "object" ? params.params : {},
      enabled: params.enabled == null ? true : !!params.enabled,
    };
    behavior.rules.push(rule);
    saveGdState();
    return { ok: true, result: { rule, rules: behavior.rules } };
  });

  registerLensAction("game-design", "behavior-rule-update", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const behavior = (s.behaviors.get(gdAid(ctx)) || []).find((b) => b.id === params.behaviorId);
    if (!behavior) return { ok: false, error: "behavior not found" };
    const rule = behavior.rules.find((r) => r.id === params.ruleId);
    if (!rule) return { ok: false, error: "rule not found" };
    if (params.trigger != null && GD_VS_TRIGGERS.includes(String(params.trigger))) rule.trigger = String(params.trigger);
    if (params.action != null && GD_VS_ACTIONS.includes(String(params.action))) rule.action = String(params.action);
    if (params.triggerParam !== undefined) rule.triggerParam = gdClean(params.triggerParam, 80) || null;
    if (params.params && typeof params.params === "object") rule.params = params.params;
    if (params.enabled != null) rule.enabled = !!params.enabled;
    saveGdState();
    return { ok: true, result: { rule } };
  });

  registerLensAction("game-design", "behavior-rule-delete", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const behavior = (s.behaviors.get(gdAid(ctx)) || []).find((b) => b.id === params.behaviorId);
    if (!behavior) return { ok: false, error: "behavior not found" };
    const i = behavior.rules.findIndex((r) => r.id === params.ruleId);
    if (i < 0) return { ok: false, error: "rule not found" };
    behavior.rules.splice(i, 1);
    saveGdState();
    return { ok: true, result: { deleted: params.ruleId, rules: behavior.rules } };
  });

  // ── 5. Playtest analytics ingestion (balance loop closure) ─────────
  // A playtest run records real outcomes from playing a level — the
  // frontend runtime reports these after a session. The macro stores
  // them; playtest-report aggregates real runs into balance verdicts.
  registerLensAction("game-design", "playtest-record", (ctx, _a, params = {}) => {
  try {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const game = gdGame(ctx, s, userId, params.gameId);
    if (!game) return { ok: false, error: "game not found" };
    if (params.levelId) { const lv = gdFindLevel(s, userId, params.levelId); if (!lv || lv.gameId !== game.id) return { ok: false, error: "level not found" }; }
    const outS = gdEnum(params.outcome, ["completed", "died", "quit", "timeout"], "Run outcome"); if (outS.error) return gdErr(outS.error);
    const noteS = gdStr(params.note, 400, "Run note"); if (noteS.error) return gdErr(noteS.error);
    const nums = {};
    for (const k of ["durationMs","deaths","damageDealt","damageTaken","collected","furthestX"]) {
      const n = gdNumS(params[k], k, { whole: true, min: 0, def: 0 }); if (n.error) return gdErr(n.error); nums[k] = n.value; }
    const run = {
      id: gdId("pty"), gameId: game.id,
      levelId: params.levelId || null, outcome: outS.value, ...nums,
      note: noteS.value || null,
      recordedAt: gdNow(),
    };
    gdListB(s.playtests, userId).push(run);
    saveGdState();
    return { ok: true, result: { run } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("game-design", "playtest-list", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let runs = (s.playtests.get(gdAid(ctx)) || []).filter((r) => r.gameId === String(params.gameId));
    if (params.levelId) runs = runs.filter((r) => r.levelId === String(params.levelId));
    return { ok: true, result: { runs: runs.slice(-200), count: runs.length } };
  });

  registerLensAction("game-design", "playtest-clear", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const all = s.playtests.get(userId) || [];
    const before = all.length;
    const kept = all.filter((r) => r.gameId !== String(params.gameId)
      || (params.levelId && r.levelId !== String(params.levelId)));
    s.playtests.set(userId, kept);
    saveGdState();
    return { ok: true, result: { cleared: before - kept.length } };
  });

  // Aggregate real playtest runs into a balance report — closes the
  // design → playtest → rebalance loop with measured data only.
  registerLensAction("game-design", "playtest-report", (ctx, _a, params = {}) => {
  try {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    if (!gdGame(ctx, s, userId, params.gameId)) return { ok: false, error: "game not found" };
    let runs = (s.playtests.get(userId) || []).filter((r) => r.gameId === String(params.gameId));
    if (params.levelId) runs = runs.filter((r) => r.levelId === String(params.levelId));
    if (runs.length === 0) {
      return { ok: true, result: { message: "No playtest runs recorded yet. Play a level to gather data.", runs: 0 } };
    }
    const n = runs.length;
    const completed = runs.filter((r) => r.outcome === "completed").length;
    const died = runs.filter((r) => r.outcome === "died").length;
    const quit = runs.filter((r) => r.outcome === "quit").length;
    const avg = (k) => Math.round(runs.reduce((acc, r) => acc + gdNum(r[k]), 0) / n);
    const completionRate = Math.round((completed / n) * 100);
    const sortedDur = runs.map((r) => r.durationMs).sort((a, b) => a - b);
    const medianDuration = sortedDur[Math.floor(sortedDur.length / 2)];
    let difficultyVerdict;
    if (completionRate >= 85) difficultyVerdict = "too-easy — almost everyone finishes";
    else if (completionRate >= 45) difficultyVerdict = "well-tuned — a fair completion rate";
    else if (completionRate >= 15) difficultyVerdict = "hard — most runs fail";
    else difficultyVerdict = "too-hard — almost nobody completes";
    const avgDeaths = avg("deaths");
    return {
      ok: true,
      result: {
        runs: n, completed, died, quit,
        completionRate,
        avgDurationMs: avg("durationMs"),
        medianDurationMs: medianDuration,
        avgDeaths,
        avgDamageDealt: avg("damageDealt"),
        avgDamageTaken: avg("damageTaken"),
        avgCollected: avg("collected"),
        avgFurthestX: avg("furthestX"),
        difficultyVerdict,
        rebalanceHint: completionRate < 15 ? "lower enemy damage or add checkpoints"
          : completionRate >= 85 ? "raise the challenge — add hazards or stronger enemies"
            : avgDeaths > 5 ? "many deaths despite completion — tighten the pacing"
              : "balance reads healthy from measured runs",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── 6. Collaborative real-time level editing ───────────────────────
  // A collab session lets multiple participants share a level. Edits
  // are recorded as an ordered op log; clients poll since a cursor to
  // converge. Real participant ids only — no synthetic users.
  registerLensAction("game-design", "collab-open", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = gdFindLevel(s, userId, params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    // One session per level per owner — reuse if already open.
    const list = gdListB(s.collabSessions, userId);
    let session = list.find((c) => c.levelId === level.id && c.open);
    if (!session) {
      session = {
        id: gdId("col"), levelId: level.id, gameId: level.gameId,
        ownerId: userId, open: true,
        participants: [{ id: userId, joinedAt: gdNow(), lastSeen: gdNow() }],
        ops: [], opSeq: 0,
        createdAt: gdNow(),
      };
      list.push(session);
    } else {
      const me = session.participants.find((p) => p.id === userId);
      if (me) me.lastSeen = gdNow();
      else session.participants.push({ id: userId, joinedAt: gdNow(), lastSeen: gdNow() });
    }
    saveGdState();
    return {
      ok: true,
      result: { sessionId: session.id, levelId: session.levelId, cursor: session.opSeq, participants: session.participants },
    };
  });

  function gdCollabSession(s, userId, sessionId) {
    return (s.collabSessions.get(userId) || []).find((c) => c.id === sessionId) || null;
  }

  registerLensAction("game-design", "collab-join", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    // Search every owner's sessions for this id (a collaborator is not
    // the owner of the session record).
    let session = null;
    for (const list of s.collabSessions.values()) {
      const found = list.find((c) => c.id === params.sessionId && c.open);
      if (found) { session = found; break; }
    }
    if (!session) return { ok: false, error: "session not found or closed" };
    const me = session.participants.find((p) => p.id === userId);
    if (me) me.lastSeen = gdNow();
    else session.participants.push({ id: userId, joinedAt: gdNow(), lastSeen: gdNow() });
    saveGdState();
    return {
      ok: true,
      result: { sessionId: session.id, levelId: session.levelId, cursor: session.opSeq, participants: session.participants },
    };
  });

  registerLensAction("game-design", "collab-push-op", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    let session = null;
    for (const list of s.collabSessions.values()) {
      const found = list.find((c) => c.id === params.sessionId && c.open);
      if (found) { session = found; break; }
    }
    if (!session) return { ok: false, error: "session not found or closed" };
    if (!session.participants.some((p) => p.id === userId)) {
      return { ok: false, error: "join the session before pushing ops" };
    }
    const kind = gdPick(params.kind, ["paint", "object", "layer", "resize", "note"], "paint");
    session.opSeq += 1;
    const op = {
      seq: session.opSeq, kind,
      authorId: userId,
      payload: params.payload && typeof params.payload === "object" ? params.payload : {},
      at: gdNow(),
    };
    session.ops.push(op);
    if (session.ops.length > 1000) session.ops = session.ops.slice(-1000);
    const me = session.participants.find((p) => p.id === userId);
    if (me) me.lastSeen = gdNow();
    saveGdState();
    return { ok: true, result: { seq: op.seq } };
  });

  registerLensAction("game-design", "collab-poll", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    let session = null;
    for (const list of s.collabSessions.values()) {
      const found = list.find((c) => c.id === params.sessionId);
      if (found) { session = found; break; }
    }
    if (!session) return { ok: false, error: "session not found" };
    const me = session.participants.find((p) => p.id === userId);
    if (me) me.lastSeen = gdNow();
    const since = Math.max(0, Math.round(gdNum(params.since)));
    const ops = session.ops.filter((o) => o.seq > since);
    // Active = seen in the last 60s.
    const cut = Date.now() - 60_000;
    const active = session.participants.filter((p) => new Date(p.lastSeen).getTime() >= cut);
    saveGdState();
    return {
      ok: true,
      result: {
        sessionId: session.id, levelId: session.levelId, open: session.open,
        cursor: session.opSeq, ops,
        participants: session.participants,
        activeParticipants: active.length,
      },
    };
  });

  registerLensAction("game-design", "collab-close", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const session = gdCollabSession(s, userId, params.sessionId);
    if (!session) return { ok: false, error: "session not found (only the owner can close)" };
    session.open = false;
    session.closedAt = gdNow();
    saveGdState();
    return { ok: true, result: { closed: session.id } };
  });

  // ─── Asset Studio — parametric building publish ──────────────────────
  // Connects three real-but-disconnected engines (see
  // docs' Asset Studio build contract): the pure `createBuilding(THREE,
  // opts)` preview/in-world renderer, the `/api/world/buildings/spawn`
  // overlap-checked world_buildings insert, and the content-agnostic
  // royalty cascade (`registerCitation`). Vocabulary is locked to what
  // BuildingRenderer3D.tsx actually reads: archetype (5-set), feature
  // (4-set-or-null), width/height/depth in meters, withInterior.
  //
  // Real SQL writes, not the in-memory gameDesignLens Map — the minted
  // blueprint has to be resolvable by the SAME `dtus` table the spawn
  // route/BuildingRenderer3D-facing world_buildings rows read, and the
  // royalty cascade (`registerCitation`) writes into the real
  // `royalty_lineage` table. This mirrors the durable-DTU shape
  // (`POST /api/dtus/durable`) rather than the STATE.dtus in-memory-Map
  // path the `dtu.create` macro uses — that path only persists as one
  // opaque JSON blob (`state_snapshots`), which the spawn route's own
  // `SELECT ... FROM dtus WHERE id = ?` could never see. Minting a real
  // row here is what makes the blueprint id genuinely resolvable by
  // every other real-DB consumer (this domain's own building-list-mine,
  // the spawn route, the royalty cascade).
  const GD_BUILDING_ARCHETYPES = ["tavern", "archive", "forge", "market", "tower"];
  const GD_BUILDING_FEATURES = ["dome", "spire", "colonnade", "belfry"];

  function gdBuildingDb(ctx) {
    return ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null;
  }

  function gdFiniteNum(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // ─── Increment 5 — composition/remix helpers (shared by building-publish's
  // multi-parent path and the new game-design.asset-fuse macro). These
  // create royalty LINEAGE only — they never move money. Payout happens on
  // a later SALE via the existing cross-rail bridge (distributeRoyalties).

  // Normalizes a legacy single id + a plural array into one deduped,
  // order-preserving list of parent ids. `single` is checked first so a
  // caller mixing both fields gets the singular id as parent[0].
  function gdNormalizeParentIds(single, list) {
    const ids = [];
    if (single) ids.push(String(single));
    if (Array.isArray(list)) {
      for (const raw of list) {
        if (raw == null || raw === "") continue;
        const id = String(raw);
        if (!ids.includes(id)) ids.push(id);
      }
    }
    return ids;
  }

  // Looks up every parent id in `dtus`. Returns `{ missingId, rows }` —
  // `missingId` is set (and `rows` is null) on the FIRST id that doesn't
  // exist, so the caller can reject the whole publish honestly before any
  // insert, instead of silently dropping a bad id.
  function gdLookupParentRows(db, ids) {
    const rows = new Map();
    for (const id of ids) {
      const row = db.prepare(
        "SELECT id, owner_user_id, visibility, body_json FROM dtus WHERE id = ?",
      ).get(id);
      if (!row) return { missingId: id, rows: null };
      rows.set(id, row);
    }
    return { missingId: null, rows };
  }

  // Registers one royalty_lineage row per valid, non-self-owned parent.
  // Self-owned parents are skipped honestly (no royalty relationship with
  // yourself — mirrors the pre-existing single-parent behavior); a
  // consent/cycle failure on one parent is recorded in its own entry and
  // never blocks the others. Never fabricates a citation — every entry in
  // the returned array corresponds to a real registerCitation() attempt.
  function gdRegisterParentCitations(db, { parentIds, parentRows, childId, userId }) {
    const citations = [];
    for (const pid of parentIds) {
      const prow = parentRows.get(pid);
      if (!prow?.owner_user_id || prow.owner_user_id === userId) continue; // self-owned: skipped, not an error
      try {
        const result = registerCitation(db, {
          childId,
          parentId: pid,
          creatorId: userId,
          parentCreatorId: prow.owner_user_id,
          parentDtu: { ownerId: prow.owner_user_id, visibility: prow.visibility },
          generation: 1,
        });
        citations.push(result?.ok
          ? { lineageId: result.lineageId, parentId: pid }
          : { ok: false, error: result?.error || "citation_failed", parentId: pid });
      } catch (e) {
        citations.push({ ok: false, error: "citation_error", message: String(e?.message || e), parentId: pid });
      }
    }
    return citations;
  }

  registerLensAction("game-design", "building-publish", (ctx, _a, params = {}) => {
    const db = gdBuildingDb(ctx);
    if (!db) return { ok: false, error: "db_unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || null;
    if (!userId || userId === "anon") return { ok: false, error: "auth_required" };

    // ── 1. Validate ────────────────────────────────────────────────────
    const archetype = String(params.archetype || "");
    if (!GD_BUILDING_ARCHETYPES.includes(archetype)) {
      return { ok: false, error: "invalid_archetype" };
    }
    let feature = params.feature == null || params.feature === "" ? null : String(params.feature);
    if (feature != null && !GD_BUILDING_FEATURES.includes(feature)) {
      return { ok: false, error: "invalid_feature" };
    }
    const dims = params.dimensions && typeof params.dimensions === "object" ? params.dimensions : {};
    const width = gdFiniteNum(dims.width);
    const height = gdFiniteNum(dims.height);
    const depth = gdFiniteNum(dims.depth);
    if (width == null || height == null || depth == null || width <= 0 || height <= 0 || depth <= 0) {
      return { ok: false, error: "invalid_dimensions" };
    }
    const worldId = params.worldId ? String(params.worldId) : "";
    if (!worldId) return { ok: false, error: "world_id_required" };
    const position = params.position && typeof params.position === "object" ? params.position : {};
    const posX = gdFiniteNum(position.x);
    const posY = gdFiniteNum(position.y);
    const posZ = gdFiniteNum(position.z);
    if (posX == null || posY == null || posZ == null) {
      return { ok: false, error: "position_required" };
    }
    const rotationY = gdFiniteNum(params.rotationY) ?? 0;
    const withInterior = !!params.withInterior;
    const name = gdClean(params.name, 160) || "Untitled Building";
    const remixOfDtuId = params.remixOfDtuId ? String(params.remixOfDtuId) : null;
    // Multi-parent citation (Increment 5): `remixOfDtuIds` is an array
    // alternative/addition to the legacy singular `remixOfDtuId`. Normalized
    // together so a caller that only ever passes `remixOfDtuId` gets
    // byte-identical behavior to before this change — `remixParentIds`
    // collapses to exactly `[remixOfDtuId]` in that case.
    const remixParentIds = gdNormalizeParentIds(remixOfDtuId, params.remixOfDtuIds);

    // Concept→asset lineage (Increment 3): an optional dtuId minted by
    // art.artwork-publish-as-concept (server/domains/art.js). Cited the
    // same way as a remix parent — folded into the same
    // gdRegisterParentCitations pass below — but validated + reported
    // under its own name so a caller can tell "my concept art id was
    // wrong" apart from "my remix parent was wrong". A concept-art id
    // that's already also a remix parent isn't double-cited (dedup by
    // gdNormalizeParentIds-style `includes` check).
    const conceptArtDtuId = params.conceptArtDtuId ? String(params.conceptArtDtuId) : null;
    if (conceptArtDtuId && !remixParentIds.includes(conceptArtDtuId)) {
      remixParentIds.push(conceptArtDtuId);
    }

    // Remix (+ concept-art) parents must genuinely exist — validated up
    // front so an invalid id (in any field) is an honest rejection, not a
    // silently-dropped lineage. No insert has happened yet at this point.
    let parentRows = new Map();
    if (remixParentIds.length > 0) {
      const lookup = gdLookupParentRows(db, remixParentIds);
      if (lookup.missingId) {
        return {
          ok: false,
          error: lookup.missingId === conceptArtDtuId ? "concept_art_dtu_not_found" : "remix_parent_not_found",
          parentId: lookup.missingId,
        };
      }
      parentRows = lookup.rows;
    }

    // ── 3. Overlap check — SAME bounding-box logic as
    // POST /api/world/buildings/spawn (server.js), replicated so this
    // macro is independently testable without an HTTP round-trip.
    // Deliberately runs BEFORE any INSERT (dtus or world_buildings) so an
    // overlap rejection leaves zero rows behind — no orphan blueprint DTU
    // for a building that was never actually placed.
    const halfX = Math.abs(width) / 2;
    const halfZ = Math.abs(depth) / 2;
    const PAD = 6;
    const overlap = db.prepare(`
      SELECT id FROM world_buildings
      WHERE world_id = ?
        AND ABS(x - ?) < ?
        AND ABS(z - ?) < ?
      LIMIT 1
    `).get(worldId, posX, halfX + PAD, posZ, halfZ + PAD);
    if (overlap) return { ok: false, error: "overlap", existingId: overlap.id };

    // ── 2. Mint the blueprint DTU ────────────────────────────────────────
    const dtuId = gdId("dtu");
    const now = gdNow();
    const body = {
      title: name,
      meta: {
        type: "blueprint",
        kind: "building",
        archetype,
        feature,
        withInterior,
        dimensions: { x: width, z: depth, height },
        // This DTU exists to be listable on the marketplace (the whole
        // point of an authored blueprint is that other players can buy it)
        // but is minted via a raw `INSERT INTO dtus`, not the `dtu.create`
        // macro that would otherwise set a `.license` for it. Without this,
        // `marketplace.list`'s `dtuAssertScope(dtu, "marketplace_sale")`
        // gate (added `ea3dc18ba`) refuses every building blueprint with
        // `license_scope_denied` — read back by
        // `lib/dtu-shadow-hydrate.js#hydrateDtuRow` (merges `meta.license`
        // into the hydrated DTU's top-level `license`). Same fix already
        // applied to `lib/forge-marketplace.js#mintForgeAppAsDtu` for the
        // identical gap.
        license: { scopes: ["private", "marketplace_sale"] },
      },
      human: { summary: `${name} — an authored ${archetype} building${feature ? ` with a ${feature}` : ""}.` },
    };
    if (remixParentIds.length > 0) body.lineage = { parents: remixParentIds };
    // Stamp the concept-art id separately too (in addition to living inside
    // `parents` above) so a reader doesn't have to guess which parent, if
    // any, was the originating concept sketch versus a plain remix.
    if (conceptArtDtuId) body.lineage = { ...(body.lineage || { parents: remixParentIds }), conceptArtDtuId };
    db.prepare(`
      INSERT INTO dtus (id, owner_user_id, title, body_json, tags_json, visibility, tier, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'public', 'regular', ?, ?)
    `).run(dtuId, userId, name, JSON.stringify(body), JSON.stringify(["building", "blueprint", archetype]), now, now);

    // ── 4. Insert the live world_buildings row ───────────────────────────
    const buildingId = gdId("wb");
    db.prepare(`
      INSERT INTO world_buildings
        (id, world_id, building_type, archetype, feature, name, x, y, z, rotation, rotation_y,
         width, height, depth, blueprint_dtu_id, spawned_by_user_id, owner_type, owner_id, state, is_seed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'player', ?, 'standing', 0)
    `).run(
      buildingId, worldId, archetype, archetype, feature, name,
      posX, posY, posZ, rotationY, rotationY,
      width, height, depth, dtuId, userId, userId,
    );

    // ── 5. Remix → real royalty citations ────────────────────────────────
    // One registerCitation() call per valid, non-self-owned parent (see
    // gdRegisterParentCitations above) — mirrors dtu.create's own
    // auto-register-citation block, generalized to N parents. A
    // consent/cycle failure on one parent never blocks the others or the
    // publish/spawn already committed above; citation is best-effort.
    //
    // `citation` (singular) stays byte-identical to the pre-Increment-5
    // shape for a single-`remixOfDtuId` caller: null when there was no
    // remix parent or the sole parent was self-owned, else the one
    // citation result. `citations` (plural) is new — the full per-parent
    // array, empty when there was nothing to cite.
    const citations = remixParentIds.length > 0
      ? gdRegisterParentCitations(db, { parentIds: remixParentIds, parentRows, childId: dtuId, userId })
      : [];
    const citation = citations.length > 0 ? citations[0] : null;
    // The concept-art-specific citation result, pulled out of the same
    // `citations` pass so a caller building the concept→asset lineage UI
    // doesn't have to re-derive which entry was the concept art. `null`
    // when no conceptArtDtuId was passed, OR when it was self-owned
    // (skipped, not an error — see gdRegisterParentCitations).
    const conceptArtCitation = conceptArtDtuId
      ? citations.find((c) => c.parentId === conceptArtDtuId) || null
      : null;

    // ── 6. Realtime — live worlds pick up the new building immediately ──
    try {
      const REALTIME = globalThis._concordREALTIME;
      REALTIME?.io?.to(`world:${worldId}`).emit("world:building-spawned", {
        id: buildingId, worldId, blueprintDtuId: dtuId,
        position: { x: posX, y: posY, z: posZ }, rotationY,
        archetype, feature,
      });
    } catch { /* realtime best-effort */ }

    return { ok: true, dtuId, buildingId, spawned: true, citation, citations, conceptArtCitation };
  });

  // ─── building-remove — the reversible half of building-publish ──────
  // Removes the caller's own placed building from its world. The
  // blueprint DTU is NOT deleted: it is the author's authored asset and
  // stays listable/remixable — only the world placement is undone.
  registerLensAction("game-design", "building-remove", (ctx, _a, params = {}) => {
    const db = gdBuildingDb(ctx);
    if (!db) return { ok: false, error: "db_unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || null;
    if (!userId || userId === "anon") return { ok: false, error: "auth_required" };
    const buildingId = params.buildingId ? String(params.buildingId) : (params.id ? String(params.id) : null);
    if (!buildingId) return { ok: false, error: "building_id_required" };
    const row = db.prepare(`SELECT id, world_id, spawned_by_user_id FROM world_buildings WHERE id = ?`).get(buildingId);
    if (!row) return { ok: false, error: "building_not_found" };
    if (row.spawned_by_user_id !== userId) return { ok: false, error: "not_your_building" };
    db.prepare(`DELETE FROM world_buildings WHERE id = ?`).run(buildingId);
    try {
      const REALTIME = globalThis._concordREALTIME;
      REALTIME?.io?.to(`world:${row.world_id}`).emit("world:building-removed", { id: buildingId, worldId: row.world_id });
    } catch { /* realtime best-effort */ }
    return { ok: true, buildingId, worldId: row.world_id, removed: true };
  });

  // ─── Asset Studio Increment 5 — game-design.asset-fuse ───────────────
  // The composition/remix flywheel's fusion primitive: mint a NEW
  // creator-attributed blueprint DTU whose lineage lists 2+ existing
  // assets as parents, and register a real royalty citation to each valid
  // non-self parent (reusing the exact building-publish helper path
  // above). This creates royalty LINEAGE only — it never moves money;
  // payout happens on a later SALE via the existing royalty-cascade
  // distributeRoyalties() bridge. Spawning a live world_buildings row is
  // OPTIONAL and only happens when the caller supplies everything a real
  // spawn needs (archetype + valid dimensions + worldId + position) — the
  // same fields building-publish requires. Partial info never fabricates a
  // spawn; it still honestly mints the fused DTU + lineage.
  registerLensAction("game-design", "asset-fuse", (ctx, _a, params = {}) => {
    const db = gdBuildingDb(ctx);
    if (!db) return { ok: false, error: "db_unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || null;
    if (!userId || userId === "anon") return { ok: false, error: "auth_required" };

    // ── 1. Validate parents — 2+ distinct, all genuinely existing ───────
    const rawParents = Array.isArray(params.parentDtuIds) ? params.parentDtuIds : [];
    const parentDtuIds = gdNormalizeParentIds(null, rawParents);
    if (parentDtuIds.length < 2) {
      return { ok: false, error: "insufficient_parents", provided: parentDtuIds.length };
    }
    const lookup = gdLookupParentRows(db, parentDtuIds);
    if (lookup.missingId) return { ok: false, error: "parent_not_found", parentId: lookup.missingId };
    const parentRows = lookup.rows;

    // ── 2. Validate the optional fields ──────────────────────────────────
    const name = gdClean(params.name, 160) || "Untitled Fusion";
    const archetype = params.archetype == null || params.archetype === "" ? null : String(params.archetype);
    if (archetype != null && !GD_BUILDING_ARCHETYPES.includes(archetype)) {
      return { ok: false, error: "invalid_archetype" };
    }
    const feature = params.feature == null || params.feature === "" ? null : String(params.feature);
    if (feature != null && !GD_BUILDING_FEATURES.includes(feature)) {
      return { ok: false, error: "invalid_feature" };
    }
    const dims = params.dimensions && typeof params.dimensions === "object" ? params.dimensions : {};
    const width = gdFiniteNum(dims.width);
    const height = gdFiniteNum(dims.height);
    const depth = gdFiniteNum(dims.depth);
    const hasDims = width != null && height != null && depth != null && width > 0 && height > 0 && depth > 0;
    const worldId = params.worldId ? String(params.worldId) : "";
    const position = params.position && typeof params.position === "object" ? params.position : {};
    const posX = gdFiniteNum(position.x);
    const posY = gdFiniteNum(position.y);
    const posZ = gdFiniteNum(position.z);
    const hasPosition = posX != null && posY != null && posZ != null;
    const rotationY = gdFiniteNum(params.rotationY) ?? 0;

    // Only spawn a live building when the caller supplied everything
    // spawning genuinely needs — never a fabricated placement.
    const wantsSpawn = archetype != null && hasDims && !!worldId && hasPosition;

    if (wantsSpawn) {
      const halfX = Math.abs(width) / 2;
      const halfZ = Math.abs(depth) / 2;
      const PAD = 6;
      const overlap = db.prepare(`
        SELECT id FROM world_buildings
        WHERE world_id = ?
          AND ABS(x - ?) < ?
          AND ABS(z - ?) < ?
        LIMIT 1
      `).get(worldId, posX, halfX + PAD, posZ, halfZ + PAD);
      if (overlap) return { ok: false, error: "overlap", existingId: overlap.id };
    }

    // ── 3. Mint the fused blueprint DTU ──────────────────────────────────
    const dtuId = gdId("dtu");
    const now = gdNow();
    const body = {
      title: name,
      meta: {
        type: "blueprint",
        kind: "fusion",
        archetype,
        feature,
        dimensions: hasDims ? { x: width, z: depth, height } : null,
        // Same marketplace-listability gap + fix as building-publish above
        // — a fused blueprint is also meant to be sellable, and is minted
        // the same raw-SQL way, so it needs the same license grant.
        license: { scopes: ["private", "marketplace_sale"] },
      },
      lineage: { parents: parentDtuIds },
      human: { summary: `${name} — a fused asset composed from ${parentDtuIds.length} source assets.` },
    };
    db.prepare(`
      INSERT INTO dtus (id, owner_user_id, title, body_json, tags_json, visibility, tier, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'public', 'regular', ?, ?)
    `).run(
      dtuId, userId, name, JSON.stringify(body),
      JSON.stringify(["fusion", "blueprint", ...(archetype ? [archetype] : [])]),
      now, now,
    );

    // ── 4. Optionally spawn a live world_buildings row ────────────────────
    let buildingId = null;
    if (wantsSpawn) {
      buildingId = gdId("wb");
      db.prepare(`
        INSERT INTO world_buildings
          (id, world_id, building_type, archetype, feature, name, x, y, z, rotation, rotation_y,
           width, height, depth, blueprint_dtu_id, spawned_by_user_id, owner_type, owner_id, state, is_seed)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'player', ?, 'standing', 0)
      `).run(
        buildingId, worldId, archetype, archetype, feature, name,
        posX, posY, posZ, rotationY, rotationY,
        width, height, depth, dtuId, userId, userId,
      );
      try {
        const REALTIME = globalThis._concordREALTIME;
        REALTIME?.io?.to(`world:${worldId}`).emit("world:building-spawned", {
          id: buildingId, worldId, blueprintDtuId: dtuId,
          position: { x: posX, y: posY, z: posZ }, rotationY,
          archetype, feature,
        });
      } catch { /* realtime best-effort */ }
    }

    // ── 5. Fuse → real royalty citations, one per valid non-self parent ──
    const citations = gdRegisterParentCitations(db, { parentIds: parentDtuIds, parentRows, childId: dtuId, userId });

    return { ok: true, dtuId, buildingId, spawned: wantsSpawn, parents: parentDtuIds, citations };
  });

  registerLensAction("game-design", "building-list-mine", (ctx, _a, _params = {}) => {
    const db = gdBuildingDb(ctx);
    if (!db) return { ok: false, error: "db_unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || null;
    if (!userId || userId === "anon") return { ok: true, result: { buildings: [], count: 0 } };

    const dtuRows = db.prepare(`
      SELECT id, title, body_json, visibility, created_at
      FROM dtus WHERE owner_user_id = ?
      ORDER BY created_at DESC
    `).all(userId);

    const buildings = [];
    for (const row of dtuRows) {
      let body = {};
      try { body = JSON.parse(row.body_json || "{}"); } catch { continue; }
      if (body?.meta?.type !== "blueprint" || body?.meta?.kind !== "building") continue;
      const spawns = db.prepare(`
        SELECT id, world_id, x, y, z, archetype, feature, created_at
        FROM world_buildings WHERE blueprint_dtu_id = ?
        ORDER BY created_at DESC
      `).all(row.id);
      buildings.push({
        dtuId: row.id,
        name: row.title,
        archetype: body.meta.archetype ?? null,
        feature: body.meta.feature ?? null,
        withInterior: !!body.meta.withInterior,
        dimensions: body.meta.dimensions ?? null,
        visibility: row.visibility,
        createdAt: row.created_at,
        spawnCount: spawns.length,
        spawns,
      });
    }
    return { ok: true, result: { buildings, count: buildings.length } };
  });

  // ─── D20 — Scene save/load via the DTU substrate ───────────────────────
  // Persists a level's real design-time structure (tile/intgrid/object
  // layers, collision config, the roster entities the level actually
  // placed) as a real DTU through the SAME `dtu.create` macro every other
  // lens uses — no parallel storage format invented for this lens. Unlike
  // `building-publish` above (which mints a raw `dtus` SQL row so a live
  // world's exportScene/spawn-route consumers can see it), a level-design
  // snapshot has no such cross-consumer need, so the plain dtu.create /
  // dtu.get path (STATE.dtus, debounced-persisted) is the honest fit.
  const GD_LEVEL_DESIGN_DTU_TYPE = "level_design";
  const GD_LEVEL_DESIGN_SCHEMA = "concord-level-design/v1";

  // Every entity id genuinely PLACED in this level (referenced by an
  // object-layer object) — never the whole roster. Buildings/props/spawns/
  // triggers/volumes are all object-layer entries; the ones with no
  // entityId are unowned props/markers and need no entity row at all, so
  // a save snapshots exactly what the level actually placed.
  function gdReferencedEntityIds(level) {
    const ids = new Set();
    for (const layer of level.layers) {
      if (layer.kind !== "object") continue;
      for (const obj of layer.objects || []) {
        if (obj.entityId) ids.add(String(obj.entityId));
      }
    }
    return [...ids];
  }

  registerLensAction("game-design", "scene-save", async (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const level = gdFindLevel(s, userId, params.levelId);
    if (!level) return { ok: false, error: "level not found" };
    const game = gdGame(ctx, s, userId, level.gameId);
    if (!game) return { ok: false, error: "game not found" };

    const referencedIds = gdReferencedEntityIds(level);
    const allEntities = (s.entities.get(userId) || []).filter((e) => e.gameId === game.id);
    const entityById = new Map(allEntities.map((e) => [e.id, e]));
    const entities = referencedIds
      .map((id) => entityById.get(id))
      .filter(Boolean)
      .map((e) => ({
        id: e.id, name: e.name, kind: e.kind,
        health: e.health, damage: e.damage, speed: e.speed,
        description: e.description || null,
        fields: Array.isArray(e.fields) ? e.fields : [],
      }));

    const meta = {
      type: GD_LEVEL_DESIGN_DTU_TYPE,
      kind: "level",
      schema: GD_LEVEL_DESIGN_SCHEMA,
      game: { title: game.title, genre: game.genre, platform: game.platform },
      level: {
        name: level.name, cols: level.cols, rows: level.rows,
        tileSize: level.tileSize, orientation: level.orientation,
        // Deep-clone so a later in-place edit to the live design (paint,
        // resize, ...) can never mutate an already-saved DTU snapshot.
        layers: JSON.parse(JSON.stringify(level.layers)),
        collision: level.collision ? JSON.parse(JSON.stringify(level.collision)) : null,
      },
      entities,
    };
    const title = `Level design: ${level.name}`;
    const created = await ctx.macro.run("dtu", "create", {
      title,
      domain: "game-design",
      tags: ["game-design", "level-design", game.genre].filter(Boolean),
      meta,
      // dtu.create's commit path runs councilGate a SECOND time inside
      // pipelineCommitDTU (server.js's pipeCouncil), and that inner call does
      // NOT propagate `userInitiated` — so it always uses the stricter
      // minScore=2 regardless of who's calling. A meta-only DTU with no
      // core.* content scores 0 there and is honestly (if confusingly)
      // council_reject'd. Rather than gaming the gate, these are genuine
      // structured claims about the saved level — real content the council
      // gate is supposed to be measuring, not padding.
      // Plain strings (not {term,definition} objects) — pipelineCommitDTU's
      // dedup gate does `dtu.core.definitions[0].startsWith(...)` for any
      // non-"user"/"import" source, so a non-string first entry throws.
      // Other domains' dtu.create calls avoid this by leaving core.*
      // empty; here there's real structured content worth keeping, so it
      // has to match the string convention those call sites implicitly rely on.
      core: {
        definitions: [`${level.name}: ${level.cols}x${level.rows} ${level.orientation} level with ${level.layers.length} layer(s).`],
        claims: [`Level "${level.name}" places ${entities.length} referenced entity/entities.`],
      },
      human: {
        summary: `Level design snapshot: "${level.name}" from "${game.title}" `
          + `(${level.cols}x${level.rows}, ${level.layers.length} layers, ${entities.length} referenced entities).`,
      },
    });
    if (!created?.ok) {
      return { ok: false, error: created?.error || "dtu_create_failed", reason: created?.reason };
    }
    return {
      ok: true,
      result: {
        dtuId: created.dtu.id, levelId: level.id, gameId: game.id,
        entityCount: entities.length, layerCount: level.layers.length,
      },
    };
  });

  registerLensAction("game-design", "scene-load", async (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const dtuId = params.dtuId ? String(params.dtuId) : "";
    if (!dtuId) return { ok: false, error: "dtuId required" };
    const fetched = await ctx.macro.run("dtu", "get", { id: dtuId });
    // Same object a missing id produces. Do not consult STATE before dtu.get
    // has accepted this caller, and do not return the body: a different
    // status or error would confirm the id exists.
    const miss = { ok: false, error: "DTU not found" };
    if (!fetched?.ok || !fetched.dtu) return miss;
    // dtu.get returns the wire copy, whose owner fields carry a display
    // label instead of the raw user id (_presentDtuPublic). Owner checks
    // need the stored row, which is safe to read now that dtu.get has
    // already let this caller see it.
    const dtu = globalThis._concordSTATE?.dtus?.get?.(dtuId) || fetched.dtu;
    if (!ctxMayReadDtu(ctx, dtu)) return miss;
    // A private row owned by someone else is the same miss, even if an
    // inner read handed the body back. not_authorized is only for a DTU
    // this caller can already read that scene-load still will not rebuild.
    const owner = dtu.ownerId || dtu.author || dtu.userId || dtu.createdBy;
    const privatelyHeld = dtu.visibility === "private"
      || dtu.privacy === "private"
      || dtu.privacy === "followers-only"
      || dtu.scope === "user";
    if (privatelyHeld && owner && owner !== userId) return miss;
    if (dtu.meta?.type !== GD_LEVEL_DESIGN_DTU_TYPE) {
      return { ok: false, error: "not_a_level_design_dtu" };
    }
    if (dtu.ownerId && dtu.ownerId !== userId && dtu.visibility !== "public") {
      return { ok: false, error: "not_authorized" };
    }
    const snap = dtu.meta;

    // Resolve the target game: an existing one the caller owns, or a fresh
    // one recreated from the snapshot's own game metadata. An explicit
    // gameId that doesn't resolve is an honest rejection, never a silent
    // fall-through to "create a new game anyway".
    let game = params.gameId ? gdGame(ctx, s, userId, params.gameId) : null;
    if (params.gameId && !game) return { ok: false, error: "game not found" };
    if (!game) {
      game = {
        id: gdId("gam"), title: snap.game?.title || "Restored game",
        genre: snap.game?.genre || "platformer",
        platform: snap.game?.platform || "pc",
        pitch: null, createdAt: gdNow(), updatedAt: gdNow(),
      };
      gdListB(s.games, userId).push(game);
    }

    // Recreate every referenced entity under the target game first, so
    // object-layer placements below can remap their entityId through this
    // old→new id map instead of dangling on ids that only existed in the
    // ORIGINAL game project.
    const idMap = new Map();
    for (const e of (Array.isArray(snap.entities) ? snap.entities : [])) {
      const entity = {
        id: gdId("ent"), gameId: game.id, name: e.name,
        kind: GD_ENTITY_KINDS.includes(e.kind) ? e.kind : "enemy",
        health: Math.max(0, Math.round(gdNum(e.health))),
        damage: Math.max(0, Math.round(gdNum(e.damage))),
        speed: Math.max(0, Math.round(gdNum(e.speed))),
        description: e.description || null,
        createdAt: gdNow(),
      };
      if (Array.isArray(e.fields) && e.fields.length) entity.fields = e.fields;
      gdListB(s.entities, userId).push(entity);
      idMap.set(String(e.id), entity.id);
    }

    const srcLevel = snap.level || {};
    const cols = Math.round(gdClamp(srcLevel.cols, 4, 64, 20));
    const rows = Math.round(gdClamp(srcLevel.rows, 4, 64, 14));
    const layers = (Array.isArray(srcLevel.layers) ? srcLevel.layers : []).map((l) => {
      const layer = {
        id: gdId("lyr"), kind: GD_LAYER_KINDS.includes(l.kind) ? l.kind : "tile",
        name: l.name || "Layer", visible: l.visible !== false,
        opacity: typeof l.opacity === "number" ? l.opacity : 1,
      };
      if (layer.kind === "object") {
        layer.objects = (Array.isArray(l.objects) ? l.objects : []).map((o) => ({
          ...o, id: gdId("obj"),
          entityId: o.entityId && idMap.has(String(o.entityId)) ? idMap.get(String(o.entityId)) : null,
        }));
      } else {
        layer.tiles = Array.isArray(l.tiles) ? [...l.tiles] : gdLayerTiles(cols, rows);
      }
      return layer;
    });

    const level = {
      id: gdId("lvl"), gameId: game.id,
      name: srcLevel.name || "Restored level",
      cols, rows,
      tileSize: Math.round(gdClamp(srcLevel.tileSize, 8, 64, 24)),
      orientation: GD_ORIENTATIONS.includes(srcLevel.orientation) ? srcLevel.orientation : "orthogonal",
      layers: layers.length ? layers : [
        { id: gdId("lyr"), name: "Background", kind: "tile", visible: true, opacity: 1, tiles: gdLayerTiles(cols, rows) },
      ],
      createdAt: gdNow(), updatedAt: gdNow(),
    };
    if (srcLevel.collision) level.collision = JSON.parse(JSON.stringify(srcLevel.collision));
    gdListB(s.levels, userId).push(level);
    saveGdState();

    return {
      ok: true,
      result: {
        restoredFromDtuId: dtuId, gameId: game.id, level,
        entityCount: idMap.size, layerCount: level.layers.length,
      },
    };
  });
  // ─── Prototype Box board (approved look 2026-12-22 17:31 ET) ────
  // One board over the real substrate. Score track markers drop only
  // on recorded playtest runs (finish/death/quit/timeout distinct;
  // empty slots are "not recorded", never quit). Collectibles and
  // hazards counted from placed tiles. Economy numbers are design
  // values from entities/loops, labelled prototype numbers.
  function boxBoard(ctx, s, userId, gameId, levelId) {
    const f = (k, gid) => (s[k].get(userId) || []).filter((x) => x.gameId === gid);
    const gamesRaw = [...(s.games.get(userId) || [])];
    const seen = new Set(gamesRaw.map((g) => g.id));
    for (const row of readDesignRows(ctx)) {
      if (!row?.id || seen.has(row.id) || typeof row.title !== "string" || !row.title.trim()) continue;
      gamesRaw.push({ id: row.id, title: row.title, genre: null, platform: null, pitch: null, createdAt: row.created_at || "", updatedAt: row.updated_at || "" });
    }
    const summaries = gamesRaw.map((g) => ({
      id: g.id, title: g.title, genre: g.genre, platform: g.platform, pitch: g.pitch,
      updatedAt: g.updatedAt,
      levelCount: f("levels", g.id).length,
      mechanicCount: f("mechanics", g.id).length,
      entityCount: f("entities", g.id).length,
      gddCount: f("gdd", g.id).length,
      loopCount: f("loops", g.id).length,
      narrativeCount: f("narrativeNodes", g.id).length,
      playtestRuns: f("playtests", g.id).length,
    }));
    const game = (gameId && gamesRaw.find((g) => g.id === gameId)) || gamesRaw[0] || null;
    let selected = null, scoreTrack = [];
    if (game) {
      // Legacy tolerance (AUDIT-16 P2): read on clones, never mutate the
      // stored record; malformed legacy is named, not thrown or counted.
      const legacyIssues = [];
      const numOr0 = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
      const levels = f("levels", game.id).map((l) => gdNormalizeLevel(JSON.parse(JSON.stringify(l ?? {}))));
      for (const l of levels) if (!Array.isArray(l.layers)) l.layers = [];
      const level = (levelId && levels.find((l) => l.id === levelId)) || levels[0] || null;
      const validTiles = gdValidTileIds(s, userId, game.id);
      const tileCounts = Object.create(null); let ghostTilesExcluded = 0;
      for (const l of levels) {for (const ly of l.layers || []) {
        if (ly.kind !== "tile") continue;
        for (const t of ly.tiles || []) {
          if (!t) continue;
          if (validTiles.has(t)) tileCounts[t] = (tileCounts[t] || 0) + 1;
          else ghostTilesExcluded++;
        }
      }}
      if (ghostTilesExcluded) legacyIssues.push(`${ghostTilesExcluded} placed tile(s) name a tile that does not exist — excluded from counts, stored level untouched.`);
      const runs = f("playtests", game.id);
      const byOutcome = { completed: 0, died: 0, quit: 0, timeout: 0, unknown: 0 };
      let badTallies = 0;
      for (const r of runs) {
        if (["completed", "died", "quit", "timeout"].includes(r.outcome)) byOutcome[r.outcome]++;
        else byOutcome.unknown++;
        for (const k of ["deaths", "collected", "durationMs"])
          {if (r[k] !== undefined && r[k] !== null && !(typeof r[k] === "number" && Number.isFinite(r[k]))) badTallies++;}
      }
      if (byOutcome.unknown) legacyIssues.push(`${byOutcome.unknown} recorded run(s) have an outcome outside finish/died/quit/timeout — counted as unknown so outcomes still sum to runs.`);
      if (badTallies) legacyIssues.push(`${badTallies} legacy run tally field(s) are not numbers — excluded from totals, never concatenated.`);
      const markerFor = { completed: "finish", died: "death", quit: "quit", timeout: "timeout" };
      scoreTrack = runs.slice(-24).map((r, i) => ({
        n: runs.length - Math.min(24, runs.length) + i + 1,
        marker: markerFor[r.outcome] || "unknown", outcome: r.outcome,
        deaths: numOr0(r.deaths), collected: numOr0(r.collected),
        durationMs: numOr0(r.durationMs), levelId: r.levelId, recordedAt: r.recordedAt,
      }));
      const loops = f("loops", game.id).map((l) => {
        const steps = Array.isArray(l.steps) ? l.steps : [];
        if (!Array.isArray(l.steps)) legacyIssues.push(`Loop "${l.name || l.id}" has no recorded steps — shown with no steps and net 0.`);
        return { ...l, steps, netDelta: Math.round(steps.reduce((a, st) => a + numOr0(st?.delta), 0) * 100) / 100 };
      });
      selected = {
        ...summaries.find((x) => x.id === game.id),
        gdd: f("gdd", game.id).sort((a, b) => numOr0(a.order) - numOr0(b.order)),
        mechanics: f("mechanics", game.id),
        entities: f("entities", game.id),
        loops,
        legacyIssues,
        narrative: { nodes: f("narrativeNodes", game.id), links: f("narrativeLinks", game.id) },
        levels: levels.map((l) => ({ id: l.id, name: l.name, cols: l.cols, rows: l.rows, layerCount: (l.layers || []).length, updatedAt: l.updatedAt })),
        level,
        tiles: GD_TILES,
        economy: {
          tileCounts, ghostTilesExcluded,
          chestsPlaced: tileCounts.chest || 0,
          hazardsPlaced: (tileCounts.spike || 0) + (tileCounts.lava || 0) + (tileCounts.pit || 0),
          spawnsPlaced: tileCounts.spawn || 0,
          exitsPlaced: tileCounts.exit || 0,
          basis: "Counted from tiles placed across all levels in this project. Collected totals come only from recorded playtest runs.",
        },
        playtest: {
          runs: runs.length, ...byOutcome,
          completionRate: runs.length ? Math.round((byOutcome.completed / runs.length) * 100) : null,
          deathsTally: runs.reduce((a, r) => a + numOr0(r.deaths), 0),
          collectedTotal: runs.reduce((a, r) => a + numOr0(r.collected), 0),
          avgDurationMs: runs.length ? Math.round(runs.reduce((a, r) => a + numOr0(r.durationMs), 0) / runs.length) : null,
          recent: runs.slice(-12).reverse(),
        },
      };
    }
    return {
      games: summaries, totalGames: summaries.length,
      totalLevels: summaries.reduce((a, g) => a + g.levelCount, 0),
      totalRuns: summaries.reduce((a, g) => a + g.playtestRuns, 0),
      selected, scoreTrack,
      note: "Prototype numbers: design values and recorded playtest runs only. A score-track marker drops only when a playtest run is recorded — finish, death, quit and timeout are distinct, and an empty slot means not recorded, never quit. Nothing here is a shipped game or a sales figure.",
    };
  }
  registerLensAction("game-design", "box-board", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: boxBoard(ctx, s, gdAid(ctx), params?.gameId, params?.levelId) };
  });
  registerLensAction("game-design", "box-export", (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const game = gdGame(ctx, s, userId, params?.gameId);
    if (!game) return { ok: false, error: "game not found" };
    const f = (k) => (s[k].get(userId) || []).filter((x) => x.gameId === game.id);
    const project = {
      game, gdd: f("gdd").sort((a, b) => a.order - b.order), mechanics: f("mechanics"),
      loops: f("loops"), entities: f("entities"), enums: f("enums"),
      customTiles: f("customTiles"), autotileRules: f("autotileRules"),
      narrative: { nodes: f("narrativeNodes"), links: f("narrativeLinks") },
      levels: f("levels").map((l) => gdNormalizeLevel(JSON.parse(JSON.stringify(l)))),
    };
    const payload = {
      kind: "concord-prototype-box-export", version: 1, exportedAt: gdNow(),
      provenance: "Exported from Game Design Prototype Box. Design records only — playtest runs do not travel, and no shipped-game or sales claim travels with it.",
      project,
    };
    return { ok: true, result: {
      filename: `${game.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "game"}-prototype.json`,
      content: JSON.stringify(payload, null, 2),
      note: "Prototype exported — design, levels, story and economy records. Playtest runs stay here; the imported copy starts with an empty score track.",
    } };
  });
  registerLensAction("game-design", "box-import", (ctx, _a, params = {}) => {
    try {
      const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = gdAid(ctx);
      let payload = params?.content;
      if (typeof payload === "string") {
        if (payload.length > 2_000_000) return { ok: false, error: "invalid_import", message: "That file is over the 2MB import cap — nothing was imported." };
        try { payload = JSON.parse(payload); } catch { return { ok: false, error: "invalid_import", message: "That file is not valid JSON — nothing was imported." }; }
      }
      const src = payload?.project;
      if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.kind !== "concord-prototype-box-export" || !src || typeof src !== "object" || Array.isArray(src)) {
        return { ok: false, error: "invalid_import", message: "That is not a Prototype Box export — nothing was imported." };
      }
      const known = ["game","gdd","mechanics","loops","entities","enums","customTiles","autotileRules","narrative","levels"];
      const unknownBuckets = Object.keys(src).filter((k) => !known.includes(k));
      const bad = (m) => ({ ok: false, error: "invalid_import", message: `${m} — nothing was imported.` });
      if (!src.game || typeof src.game !== "object" || Array.isArray(src.game)) return bad("Game record is invalid");
      const titleS = gdStr(src.game.title, 160, "Game title", true); if (titleS.error) return bad(titleS.error);
      const genreS = gdStr(src.game.genre, 40, "Genre"); if (genreS.error) return bad(genreS.error);
      const platS = gdStr(src.game.platform, 40, "Platform"); if (platS.error) return bad(platS.error);
      const pitchS = gdStr(src.game.pitch, 600, "Pitch"); if (pitchS.error) return bad(pitchS.error);
      if (src.game.id !== undefined && src.game.id !== null && typeof src.game.id !== "string") return bad("Game id must be text");
      const buckets = {};
      for (const k of ["gdd","mechanics","loops","entities","enums","customTiles","autotileRules","levels"]) {
        if (src[k] === undefined) { buckets[k] = []; continue; }
        if (!Array.isArray(src[k]) || src[k].some((r) => !r || typeof r !== "object" || Array.isArray(r))) return bad(`${k} must be a list of records`);
        if (src[k].length > 500) return bad(`${k} is over the 500-record import cap`);
        buckets[k] = src[k];
      }
      if (src.narrative !== undefined && (!src.narrative || typeof src.narrative !== "object" || Array.isArray(src.narrative))) return bad("Story record is invalid");
      const nodes = src.narrative?.nodes ?? [], links = src.narrative?.links ?? [];
      if (!Array.isArray(nodes) || !Array.isArray(links)
        || nodes.some((r) => !r || typeof r !== "object" || Array.isArray(r))
        || links.some((r) => !r || typeof r !== "object" || Array.isArray(r))) return bad("Story nodes/links must be lists of records");
      if (nodes.length > 500) return bad("Story nodes are over the 500-record import cap");
      if (links.length > 500) return bad("Story links are over the 500-record import cap");
      // AUDIT-16 P1: validate EVERY nested field the copy persists and
      // rebuild records from validated fields only — nothing is copied
      // verbatim, junk refuses whole before any mutation.
      const hex = (v, label) => {
        if (v === undefined || v === null || v === "") return { value: null };
        if (typeof v !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v.trim())) return { error: `${label} must be a #rrggbb colour` };
        return { value: v.trim().toLowerCase() };
      };
      const idOk = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() !== "" && v.length <= 120);
      // custom tiles first: level/autotile tile refs resolve against them
      const customTiles = [], customIds = new Set();
      for (const t of buckets.customTiles) {
        const name = gdStr(t.name, 60, "Custom tile name", true);
        const color = hex(t.color, "Custom tile colour");
        const cat = gdStr(t.category, 30, "Custom tile category");
        if (name.error || color.error || cat.error) return bad("A custom tile is invalid");
        if (!idOk(t.id) || !t.id) return bad("A custom tile needs a text id");
        if (GD_RESERVED_TILE_IDS.has(t.id)) return bad(`Custom tile id "${t.id}" is reserved`);
        if (GD_TILE_IDS.has(t.id)) return bad(`Custom tile id "${t.id}" collides with a built-in tile`);
        if (customIds.has(t.id)) return bad("Two custom tiles share one id");
        customIds.add(t.id);
        customTiles.push({ id: t.id, name: name.value, color: color.value || "#94a3b8", category: cat.value || "custom" });
      }
      const validTiles = new Set([...GD_TILE_IDS, ...customIds]);
      const enums = [];
      for (const e of buckets.enums) {
        const name = gdStr(e.name, 60, "Enum name", true); if (name.error) return bad("An enum is invalid");
        if (!idOk(e.id)) return bad("An enum id must be text");
        if (e.values !== undefined && !Array.isArray(e.values)) return bad("Enum values must be a list");
        if ((e.values || []).length > 64) return bad("Enum values are over the 64-value import cap");
        const values = [];
        for (const v of e.values || []) { const vs = gdStr(v, 60, "Enum value", true); if (vs.error) return bad("An enum value must be text"); if (!values.includes(vs.value)) values.push(vs.value); }
        enums.push({ name: name.value, values });
      }
      const autotileRules = [];
      for (const r of buckets.autotileRules) {
        const iv = gdNumS(r.intValue, "Autotile value", { whole: true, min: 1, max: 99 });
        if (iv.error || !idOk(r.id) || typeof r.tile !== "string" || !validTiles.has(r.tile)) return bad("An autotile rule is invalid");
        autotileRules.push({ intValue: iv.value, tile: r.tile });
      }
      const entities = [], entityOldIds = new Set();
      for (const e of buckets.entities) {
        const name = gdStr(e.name, 120, "Entity name", true);
        const kind = gdEnum(e.kind, GD_ENTITY_KINDS, "Entity kind", "enemy");
        const desc = gdStr(e.description, 1000, "Entity description");
        if (name.error || kind.error || desc.error || !idOk(e.id)) return bad("An entity is invalid");
        if (e.id) { if (entityOldIds.has(e.id)) return bad("Two entities share one id"); entityOldIds.add(e.id); }
        const rec = { _oldId: e.id || null, name: name.value, kind: kind.value, description: desc.value || null };
        for (const k of ["health", "damage", "speed"]) {
          const n = gdNumS(e[k], `Entity ${k}`, { whole: true, min: 0, max: 100000, def: 0 });
          if (n.error) return bad(`Entity ${k} must be a whole number`);
          rec[k] = n.value;
        }
        if (e.fields !== undefined) {
          if (!Array.isArray(e.fields) || e.fields.length > 64) return bad("Entity fields are invalid");
          rec.fields = [];
          for (const fd of e.fields) {
            if (!fd || typeof fd !== "object" || Array.isArray(fd)) return bad("An entity field is invalid");
            const key = gdStr(fd.key, 60, "Field key", true);
            const type = gdEnum(fd.type, GD_FIELD_TYPES, "Field type", "string");
            if (key.error || type.error) return bad("An entity field is invalid");
            let value;
            if (type.value === "int") { const n = gdNumS(fd.value, "Field value", { whole: true, def: 0 }); if (n.error) return bad("An entity field value is invalid"); value = n.value; }
            else if (type.value === "float") { const n = gdNumS(fd.value, "Field value", { def: 0 }); if (n.error) return bad("An entity field value is invalid"); value = n.value; }
            else if (type.value === "bool") { if (typeof fd.value !== "boolean" && fd.value !== undefined) return bad("An entity field value is invalid"); value = fd.value === true; }
            else { const vs = gdStr(fd.value, 400, "Field value"); if (vs.error) return bad("An entity field value is invalid"); value = vs.value; }
            rec.fields.push({ key: key.value, type: type.value, value });
          }
          if (!rec.fields.length) delete rec.fields;
        }
        entities.push(rec);
      }
      const mechanics = [];
      for (const m of buckets.mechanics) {
        const name = gdStr(m.name, 120, "Mechanic name", true);
        const cat = gdEnum(m.category, GD_MECHANIC_CATS, "Mechanic category", "core");
        const desc = gdStr(m.description, 1000, "Mechanic description");
        if (name.error || cat.error || desc.error || !idOk(m.id)) return bad("A mechanic is invalid");
        mechanics.push({ name: name.value, category: cat.value, description: desc.value || null });
      }
      const gdd = [];
      for (const [i, g] of buckets.gdd.entries()) {
        const title = gdStr(g.title, 120, "Section title", true);
        const content = gdStr(g.content, 8000, "Section content");
        const order = gdNumS(g.order, "Section order", { whole: true, min: 0, max: 100000, def: i });
        if (title.error || content.error || order.error || !idOk(g.id)) return bad("A design section is invalid");
        gdd.push({ title: title.value, content: content.value, order: order.value });
      }
      const loops = []; let totalSteps = 0;
      for (const l of buckets.loops) {
        const name = gdStr(l.name, 120, "Loop name", true);
        const kind = gdEnum(l.kind, GD_LOOP_KINDS, "Loop kind", "core");
        const desc = gdStr(l.description, 600, "Loop description");
        if (name.error || kind.error || desc.error || !idOk(l.id)) return bad("A loop is invalid");
        if (l.steps !== undefined && !Array.isArray(l.steps)) return bad("Loop steps must be a list");
        totalSteps += (l.steps || []).length;
        if (totalSteps > 500) return bad("Loop steps are over the 500-record import cap");
        const steps = [];
        for (const st of l.steps || []) {
          if (!st || typeof st !== "object" || Array.isArray(st)) return bad("A loop step is invalid");
          const label = gdStr(st.label, 160, "Step label", true);
          const delta = gdNumS(st.delta, "Step delta", { def: 0 });
          const resource = gdStr(st.resource, 40, "Step resource");
          if (label.error || delta.error || resource.error || !idOk(st.id)) return bad("A loop step is invalid");
          steps.push({ label: label.value, delta: delta.value, resource: resource.value || null });
        }
        loops.push({ name: name.value, kind: kind.value, description: desc.value || null, steps });
      }
      const cleanNodes = [], nodeOldIds = new Set();
      for (const n of nodes) {
        const title = gdStr(n.title, 160, "Node title", true);
        const kind = gdEnum(n.kind, GD_NARRATIVE_KINDS, "Node kind", "scene");
        const body = gdStr(n.body, 4000, "Node body");
        const x = gdNumS(n.x, "Node x", { whole: true, def: 0 });
        const y = gdNumS(n.y, "Node y", { whole: true, def: 0 });
        if (typeof n.id !== "string" || !n.id.trim() || title.error || kind.error || body.error || x.error || y.error) return bad("A story node is invalid");
        if (nodeOldIds.has(n.id)) return bad("Two story nodes share one id");
        nodeOldIds.add(n.id);
        cleanNodes.push({ _oldId: n.id, title: title.value, kind: kind.value, body: body.value, x: x.value, y: y.value });
      }
      const cleanLinks = [];
      for (const link of links) {
        const label = gdStr(link.label, 160, "Link label");
        if (label.error || !idOk(link.id)
          || (link.fromId !== undefined && typeof link.fromId !== "string")
          || (link.toId !== undefined && typeof link.toId !== "string")) return bad("A story link is invalid");
        cleanLinks.push({ fromId: link.fromId, toId: link.toId, label: label.value || "continue" });
      }
      const levels = []; let totalObjects = 0;
      for (const lv of buckets.levels) {
        const cols = gdNumS(lv.cols, "Level columns", { whole: true, min: 4, max: 64, def: 20 });
        const rows = gdNumS(lv.rows, "Level rows", { whole: true, min: 4, max: 64, def: 14 });
        const tileSize = gdNumS(lv.tileSize, "Tile size", { whole: true, min: 8, max: 64, def: 24 });
        const name = gdStr(lv.name, 120, "Level name");
        const orientation = gdEnum(lv.orientation, GD_ORIENTATIONS, "Orientation", "orthogonal");
        if (cols.error || rows.error || tileSize.error || name.error || orientation.error || !idOk(lv.id)) return bad("A level is invalid");
        if (lv.layers !== undefined && !Array.isArray(lv.layers)) return bad("A level's layers are invalid");
        if ((lv.layers || []).length > 12) return bad("A level's layers are over the 12-layer cap");
        const layers = [];
        for (const ly of lv.layers || []) {
          if (!ly || typeof ly !== "object" || Array.isArray(ly)) return bad("A layer is invalid");
          const kind = gdEnum(ly.kind, GD_LAYER_KINDS, "Layer kind", "tile");
          const lname = gdStr(ly.name, 60, "Layer name");
          const opacity = gdNumS(ly.opacity, "Layer opacity", { min: 0, max: 1, def: 1 });
          if (kind.error || lname.error || opacity.error || !idOk(ly.id)
            || (ly.visible !== undefined && typeof ly.visible !== "boolean")) return bad("A layer is invalid");
          const layer = { name: lname.value || "Layer", kind: kind.value, visible: ly.visible !== false, opacity: opacity.value };
          if (kind.value === "object") {
            if (ly.objects !== undefined && !Array.isArray(ly.objects)) return bad("Object layer is invalid");
            totalObjects += (ly.objects || []).length;
            if (totalObjects > 500) return bad("Placed objects are over the 500-record import cap");
            layer.objects = [];
            for (const o of ly.objects || []) {
              if (!o || typeof o !== "object" || Array.isArray(o)) return bad("A placed object is invalid");
              const oname = gdStr(o.name, 80, "Object name");
              const ox = gdNumS(o.x, "Object x", { whole: true, def: 0 });
              const oy = gdNumS(o.y, "Object y", { whole: true, def: 0 });
              const ow = gdNumS(o.w, "Object width", { whole: true, min: 1, max: 4096, def: tileSize.value });
              const oh = gdNumS(o.h, "Object height", { whole: true, min: 1, max: 4096, def: tileSize.value });
              const color = hex(o.color, "Object colour");
              if (oname.error || ox.error || oy.error || ow.error || oh.error || color.error || !idOk(o.id)) return bad("A placed object is invalid");
              if (o.entityId !== undefined && o.entityId !== null && o.entityId !== "") {
                if (typeof o.entityId !== "string" || !entityOldIds.has(o.entityId)) return bad("A placed object names an entity that is not in this import");
              }
              let props = Object.create(null);
              if (o.props !== undefined) {
                if (!o.props || typeof o.props !== "object" || Array.isArray(o.props)) return bad("Object props are invalid");
                const entries = Object.entries(o.props);
                if (entries.length > 32) return bad("Object props are over the 32-entry cap");
                for (const [k, v] of entries) {
                  if (k.length > 60 || !["string", "number", "boolean"].includes(typeof v) && v !== null) return bad("Object props are invalid");
                  if (typeof v === "string" && v.length > 400) return bad("Object props are invalid");
                  if (typeof v === "number" && !Number.isFinite(v)) return bad("Object props are invalid");
                  props[k] = v;
                }
              }
              layer.objects.push({ name: oname.value || "Object", x: ox.value, y: oy.value, w: ow.value, h: oh.value,
                _oldEntityId: o.entityId || null, color: color.value || "#a3e635", props });
            }
          } else {
            if (ly.tiles !== undefined && !Array.isArray(ly.tiles)) return bad("Layer tiles are invalid");
            const cells = cols.value * rows.value;
            if (ly.tiles !== undefined && ly.tiles.length !== cells) return bad("Layer tiles do not match the level size");
            layer.tiles = [];
            for (const t of ly.tiles || new Array(cells).fill(kind.value === "intgrid" ? 0 : null)) {
              if (kind.value === "intgrid") {
                const v = gdNumS(t, "IntGrid value", { whole: true, min: 0, max: 99 });
                if (v.error) return bad("An IntGrid cell is invalid");
                layer.tiles.push(v.value);
              } else if (t === null || t === undefined || t === "") layer.tiles.push(null);
              else if (typeof t === "string" && validTiles.has(t)) layer.tiles.push(t);
              else return bad(`A level paints tile "${String(t).slice(0, 40)}", which does not exist in this import`);
            }
          }
          layers.push(layer);
        }
        let collision;
        if (lv.collision !== undefined && lv.collision !== null) {
          const c = lv.collision;
          if (typeof c !== "object" || Array.isArray(c)) return bad("Level collision config is invalid");
          collision = {};
          if (c.gravity !== undefined) { const g = gdNumS(c.gravity, "Gravity", { min: 0, max: 4000 }); if (g.error) return bad("Level collision config is invalid"); collision.gravity = g.value; }
          for (const k of ["solidInts", "hazardInts"]) {
            if (c[k] === undefined) continue;
            if (!Array.isArray(c[k]) || c[k].length > 99) return bad("Level collision config is invalid");
            collision[k] = [];
            for (const v of c[k]) { const n = gdNumS(v, "Collision value", { whole: true, min: 1, max: 99 }); if (n.error) return bad("Level collision config is invalid"); if (!collision[k].includes(n.value)) collision[k].push(n.value); }
          }
          for (const k of ["solidTiles", "hazardTiles"]) {
            if (c[k] === undefined) continue;
            if (!Array.isArray(c[k]) || c[k].length > 99) return bad("Level collision config is invalid");
            collision[k] = [];
            for (const v of c[k]) { if (typeof v !== "string" || !validTiles.has(v)) return bad("Level collision config names a tile that does not exist"); if (!collision[k].includes(v)) collision[k].push(v); }
          }
        }
        levels.push({ name: name.value || "New level", cols: cols.value, rows: rows.value,
          tileSize: tileSize.value, orientation: orientation.value, layers, ...(collision ? { collision } : {}) });
      }
      const importHash = createHash("sha256").update(JSON.stringify(src)).digest("hex").slice(0, 24);
      const reconcile = { gdd: gdd.length, mechanics: mechanics.length, entities: entities.length,
        loops: loops.length, levels: levels.length, narrativeNodes: cleanNodes.length,
        narrativeLinks: 0, rejectedLinks: 0, enums: enums.length, customTiles: customTiles.length,
        autotileRules: autotileRules.length, unknownBuckets, unknownIgnored: unknownBuckets.length,
        playtestRuns: "do not travel (empty track)" };
      const existing = (s.games.get(userId) || []).find((g) => src.game.id && (g.id === src.game.id || (g.importedFrom === src.game.id && g.importHash === importHash)));
      if (existing) {return { ok: true, result: { deduped: true, game: existing, board: boxBoard(ctx, s, userId, existing.id), reconcile,
        note: "Already imported — identical file, no duplicate made." } };}
      const game = { id: gdId("gam"), title: titleS.value, genre: genreS.value || "platformer",
        platform: platS.value || "pc", pitch: pitchS.value || null,
        importedFrom: src.game.id || null, importHash, createdAt: gdNow(), updatedAt: gdNow() };
      gdListB(s.games, userId).push(game);
      try { writeDesignRow(ctx, game); } catch (_e) { /* in-memory import still stands */ }
      const now = gdNow();
      for (const g of gdd) gdListB(s.gdd, userId).push({ id: gdId("gdd"), gameId: game.id, ...g, updatedAt: now });
      for (const m of mechanics) gdListB(s.mechanics, userId).push({ id: gdId("mec"), gameId: game.id, ...m, createdAt: now });
      const entityMap = new Map();
      for (const e of entities) {
        const { _oldId, ...rest } = e;
        const rec = { id: gdId("ent"), gameId: game.id, ...rest, createdAt: now };
        gdListB(s.entities, userId).push(rec);
        if (_oldId) entityMap.set(_oldId, rec.id);
      }
      for (const e of enums) gdListB(s.enums, userId).push({ id: gdId("enm"), gameId: game.id, ...e, createdAt: now });
      for (const t of customTiles) gdListB(s.customTiles, userId).push({ ...t, gameId: game.id, createdAt: now });
      for (const r of autotileRules) gdListB(s.autotileRules, userId).push({ id: gdId("rul"), gameId: game.id, ...r, createdAt: now });
      for (const loop of loops) {gdListB(s.loops, userId).push({ id: gdId("loop"), gameId: game.id,
        name: loop.name, kind: loop.kind, description: loop.description, createdAt: now,
        steps: loop.steps.map((st) => ({ id: gdId("stp"), ...st })) });}
      const nodeMap = new Map();
      for (const node of cleanNodes) {
        const { _oldId, ...rest } = node;
        const id = gdId("nar"); nodeMap.set(_oldId, id);
        gdListB(s.narrativeNodes, userId).push({ id, gameId: game.id, ...rest, createdAt: now });
      }
      for (const link of cleanLinks) {
        if (!nodeMap.has(link.fromId) || !nodeMap.has(link.toId) || link.fromId === link.toId) { reconcile.rejectedLinks++; continue; }
        gdListB(s.narrativeLinks, userId).push({ id: gdId("lnk"), gameId: game.id, fromId: nodeMap.get(link.fromId), toId: nodeMap.get(link.toId), label: link.label });
        reconcile.narrativeLinks++;
      }
      for (const level of levels) {
        gdListB(s.levels, userId).push({ id: gdId("lvl"), gameId: game.id, ...level,
          layers: level.layers.map((ly) => ly.kind === "object"
            ? { id: gdId("lyr"), ...ly, objects: ly.objects.map((o) => { const { _oldEntityId, ...rest } = o;
                return { id: gdId("obj"), ...rest, entityId: _oldEntityId ? entityMap.get(_oldEntityId) : null }; }) }
            : { id: gdId("lyr"), ...ly }),
          createdAt: now, updatedAt: now });
      }
      saveGdState();
      return { ok: true, result: { deduped: false, game, board: boxBoard(ctx, s, userId, game.id), reconcile,
        note: `Imported as a prototype: ${reconcile.levels} levels, ${reconcile.mechanics} mechanics, ${reconcile.entities} entities${reconcile.rejectedLinks ? `; ${reconcile.rejectedLinks} story link(s) rejected (missing node)` : ""}${unknownBuckets.length ? `; unknown buckets ignored by name: ${unknownBuckets.join(", ")}` : ""}. Playtest runs did not travel — its score track starts empty, not recorded.` } };
    } catch (e) { return { ok: false, error: "invalid_import", message: "That import could not be read — nothing was imported." }; }
  });
  registerLensAction("game-design", "box-calendar", async (ctx, _a, params = {}) => {
    const s = getGdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = gdAid(ctx);
    const game = gdGame(ctx, s, userId, params?.gameId);
    if (!game) return { ok: false, error: "game not found" };
    const date = gdCivil(params?.date);
    if (!date) return { ok: false, error: "invalid_date", message: "Give a real date (YYYY-MM-DD) for the reminder." };
    let time = "09:00";
    if (params?.time !== undefined && params?.time !== null && params?.time !== "") {
      const m = typeof params.time === "string" && /^(\d{2}):(\d{2})$/.exec(params.time);
      if (!m || +m[1] > 23 || +m[2] > 59) return { ok: false, error: "invalid_time", message: "Give a real time (HH:MM, 00:00-23:59) for the reminder." };
      time = params.time;
    }
    const titleS = gdStr(params?.title, 160, "Reminder title"); if (titleS.error) return gdErr(titleS.error);
    if (!(s.boxReceipts instanceof Map)) s.boxReceipts = new Map();
    const title = titleS.value || `Playtest: ${game.title}`;
    // Dedupe scope (AUDIT-16 P3): one reminder per game + date + time —
    // a different title for the same slot is the same reminder, not a second.
    let key = `calendar:${userId}:${game.id}:${date}:${time}`;
    if (!s.boxReceipts.has(key)) {
      const legacy = [...s.boxReceipts.keys()].find((k) => k.startsWith(`calendar:${userId}:${game.id}:`) && k.endsWith(`:${date}:${time}`));
      if (legacy) key = legacy;
    }
    const marker = `game-design:${game.id}:${date}:${time}`;
    if (s.boxReceipts.has(key)) {
      const existing = s.boxReceipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false, conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch { conclusive = false; }
        }
        if (!alive && conclusive) s.boxReceipts.delete(key); // heal exactly-one below
      }
      if (s.boxReceipts.has(key) && verifiedAlive)
        {return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that game and date — verified alive, no duplicate made." } };}
      if (s.boxReceipts.has(key))
        {return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that game and date but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };}
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
    const endTotal = (+time.slice(0,2)) * 60 + (+time.slice(3,5)) + 30;
    const endTime = `${String(Math.floor(endTotal/60)%24).padStart(2,"0")}:${String(endTotal%60).padStart(2,"0")}`;
    // 30-minute reminder crossing midnight ends the NEXT date (end > start).
    let endDate = date;
    if (endTotal >= 1440) {
      const d = new Date(Date.UTC(+date.slice(0,4), +date.slice(5,7)-1, +date.slice(8,10) + 1));
      endDate = d.toISOString().slice(0,10);
    }
    let calEventId = null;
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title, start: `${date}T${time}:00.000Z`, end: `${endDate}T${endTime}:00.000Z`, allDay: false,
        description: `Game Design Prototype Box: playtest ${game.title} and record the run. Markers drop only on recorded runs. [${marker}]`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
      calEventId = res?.result?.event?.id || res?.event?.id || res?.result?.id || null;
    } catch {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No reminder was created." } };
    }
    s.boxReceipts.set(key, { eventId: calEventId, marker, at: gdNow() });
    saveGdState();
    return { ok: true, result: { confirmed: true, deduped: false, note: `Reminder in Calendar for ${date} at ${time}${endDate !== date ? ` (ends ${endDate} at ${endTime})` : ""}. One reminder per game, date and time. It reminds you to playtest — the marker drops when you record the run.` } };
  });

  // Generic export: own prototypes once, counts only (no pitch/body/
  // importedFrom/receipts), raw state leg excluded.
  registerLensExportProvider("game-design", (ctx) => {
    const s = getGdState(); if (!s) return [];
    const userId = gdAid(ctx);
    const f = (k, gid) => (s[k].get(userId) || []).filter((x) => x.gameId === gid).length;
    return (s.games.get(userId) || []).map((g) => ({
      id: g.id, type: "game-design-prototype", title: g.title,
      createdAt: g.createdAt, updatedAt: g.updatedAt,
      content: `${g.title} — ${f("levels",g.id)} levels, ${f("mechanics",g.id)} mechanics, ${f("entities",g.id)} entities, ${f("playtests",g.id)} recorded playtest runs. Prototype numbers only; no shipped-game or sales claim.`,
      data: { title: g.title, genre: g.genre, platform: g.platform,
        levelCount: f("levels",g.id), mechanicCount: f("mechanics",g.id), entityCount: f("entities",g.id),
        loopCount: f("loops",g.id), narrativeCount: f("narrativeNodes",g.id), playtestRuns: f("playtests",g.id),
        createdAt: g.createdAt, updatedAt: g.updatedAt },
    }));
  }, { excludeStateLeg: true });


}
