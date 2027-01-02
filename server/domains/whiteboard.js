// server/domains/whiteboard.js
//
// Content-engine bridge: publish-as-blueprint registers a CRDT canvas
// board as a building-interior layout DTU. The board's elements (lines,
// shapes, sticky notes positioned with x/y/width/height) are translated
// into a building-prop manifest. procedural-buildings.ts#attachInteriorDecor
// queries evo_assets for the highest-quality blueprint per archetype +
// faction match. Marketplace canon picks winners.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { createArtifactAcl, registerArtifactOwnerResolver } from "../lib/artifact-acl.js";
import fs from "node:fs";
import * as fsp from "node:fs/promises";
import path from "node:path";
import { callVision, callVisionUrl, visionPromptForDomain } from "../lib/vision-inference.js";
import { registerAsset } from "../lib/evo-asset/registry.js";
import { isSafePathSegment, isWithinRoot } from "../lib/safe-path.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

const BLUEPRINT_ARCHETYPES = new Set(["tavern", "archive", "forge", "market", "tower"]);
const SNAPSHOT_FORMATS = new Set(["json-snap", "svg-raster"]);
const BLUEPRINT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

const DATA_DIR = process.env.DATA_DIR
  || (fs.existsSync("/workspace/concord-data") ? "/workspace/concord-data" : path.join(process.cwd(), "data"));
const LENS_BLUEPRINT_ROOT = path.join(DATA_DIR, "lens-assets", "whiteboard-blueprints");

function decodeSvgDataUrl(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const m = dataUrl.match(/^data:image\/svg\+xml;base64,(.+)$/);
  if (!m) return null;
  try {
    const buf = Buffer.from(m[1], "base64");
    if (!buf.length || buf.length > BLUEPRINT_MAX_BYTES) return null;
    return { buf, ext: "svg", mimeType: "image/svg+xml" };
  } catch {
    return null;
  }
}

function serialiseBoardToBlueprintJson(scene, themeOverrides) {
  const elements = Array.isArray(scene?.elements) ? scene.elements : [];
  const decor = [];
  for (const el of elements) {
    if (!el || typeof el !== "object") continue;
    const x = Number(el.x) || 0;
    const y = Number(el.y) || 0;
    const w = Number(el.width)  || Number(el.w) || 60;
    const h = Number(el.height) || Number(el.h) || 60;
    const kind = String(el.kind || el.type || "shape").toLowerCase();
    decor.push({
      kind,
      x, y, w, h,
      rotation: Number(el.rotation) || 0,
      color: typeof el.fillColor === "string" ? el.fillColor : null,
      label: typeof el.text === "string" ? el.text.slice(0, 80) : null,
    });
  }
  return {
    schemaVersion: 1,
    decor,
    themeOverrides: themeOverrides && typeof themeOverrides === "object" ? themeOverrides : null,
    elementCount: decor.length,
  };
}

export default function registerWhiteboardActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // S1 (one board store): the Analyze macros historically read only the
  // artifact envelope, so they reported zeros for every board whose
  // canvas lives in the board store (main-canvas boards are DTUs whose
  // scenes mirror into this store under their DTU id). Resolve elements
  // board-first: any id the caller carries (params.boardId, the
  // artifact's own board link, the artifact id) that names a stored
  // board wins — including an honestly empty board — and the artifact
  // payload is only the fallback for calls with no board behind them.
  function resolveAnalyzeElements(s, userId, artifact, params) {
    const candidates = [params?.boardId, artifact?.data?.boardId, artifact?.data?.whiteboardId, artifact?.id];
    for (const cand of candidates) {
      if (typeof cand !== "string" || !cand) continue;
      const hit = findBoardForUser(s, userId, cand);
      if (hit) return Array.isArray(hit.board.scene?.elements) ? hit.board.scene.elements : [];
    }
    return artifact?.data?.elements || [];
  }

  registerLensAction("whiteboard", "vision", async (ctx, artifact, _params) => {
    const { imageB64, imageUrl } = artifact.data || {};
    if (!imageB64 && !imageUrl) return { ok: false, error: "imageB64 or imageUrl required" };
    const prompt = visionPromptForDomain("whiteboard");
    return imageUrl ? callVisionUrl(imageUrl, prompt) : callVision(imageB64, prompt);
  });
  registerLensAction("whiteboard", "shapeDetect", (ctx, artifact, _params) => {
    const s = getWhiteboardState();
    const elements = s ? resolveAnalyzeElements(s, wbActor(ctx), artifact, _params) : (artifact.data?.elements || []);
    if (elements.length === 0) return { ok: true, result: { message: "Add whiteboard elements to analyze shapes." } };
    const classified = elements.map((el, i) => {
      const x = parseFloat(el.x) || 0, y = parseFloat(el.y) || 0;
      const w = parseFloat(el.width) || parseFloat(el.w) || 0;
      const h = parseFloat(el.height) || parseFloat(el.h) || 0;
      const type = el.type || (w === h && w > 0 ? "square" : w > 0 && h > 0 ? "rectangle" : el.radius ? "circle" : el.points ? "polygon" : "unknown");
      const area = type === "circle" ? Math.round(Math.PI * Math.pow(parseFloat(el.radius) || w / 2, 2)) : Math.round(w * h);
      return { id: el.id || `el-${i}`, type, x, y, width: w, height: h, area, boundingBox: { minX: x, minY: y, maxX: x + w, maxY: y + h } };
    });
    const byType = {};
    classified.forEach(c => { byType[c.type] = (byType[c.type] || 0) + 1; });
    const totalArea = classified.reduce((s, c) => s + c.area, 0);
    return { ok: true, result: { totalElements: elements.length, shapeDistribution: byType, elements: classified, totalArea, avgArea: Math.round(totalArea / elements.length), canvasBounds: { minX: Math.min(...classified.map(c => c.boundingBox.minX)), minY: Math.min(...classified.map(c => c.boundingBox.minY)), maxX: Math.max(...classified.map(c => c.boundingBox.maxX)), maxY: Math.max(...classified.map(c => c.boundingBox.maxY)) } } };
  });

  registerLensAction("whiteboard", "layoutOptimize", (ctx, artifact, _params) => {
    const s = getWhiteboardState();
    const elements = s ? resolveAnalyzeElements(s, wbActor(ctx), artifact, _params) : (artifact.data?.elements || []);
    const gridSize = parseInt(artifact.data?.gridSize) || 20;
    if (elements.length === 0) return { ok: true, result: { message: "Add elements to optimize layout." } };
    const overlaps = [];
    for (let i = 0; i < elements.length; i++) {
      for (let j = i + 1; j < elements.length; j++) {
        const a = elements[i], b = elements[j];
        const ax = parseFloat(a.x) || 0, ay = parseFloat(a.y) || 0, aw = parseFloat(a.width || a.w) || 50, ah = parseFloat(a.height || a.h) || 50;
        const bx = parseFloat(b.x) || 0, by = parseFloat(b.y) || 0, bw = parseFloat(b.width || b.w) || 50, bh = parseFloat(b.height || b.h) || 50;
        if (ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by) {
          overlaps.push({ element1: a.id || `el-${i}`, element2: b.id || `el-${j}` });
        }
      }
    }
    const snapped = elements.map((el, i) => {
      const x = parseFloat(el.x) || 0;
      const y = parseFloat(el.y) || 0;
      return { id: el.id || `el-${i}`, originalX: x, originalY: y, snappedX: Math.round(x / gridSize) * gridSize, snappedY: Math.round(y / gridSize) * gridSize, moved: Math.round(x / gridSize) * gridSize !== x || Math.round(y / gridSize) * gridSize !== y };
    });
    const movedCount = snapped.filter(s => s.moved).length;
    return { ok: true, result: { totalElements: elements.length, overlaps: overlaps.length, overlapPairs: overlaps.slice(0, 20), gridSize, elementsSnapped: movedCount, suggestions: snapped.filter(s => s.moved), alignmentScore: Math.round(((elements.length - movedCount) / elements.length) * 100) } };
  });

  registerLensAction("whiteboard", "clusterGroup", (ctx, artifact, _params) => {
    const s = getWhiteboardState();
    const elements = s ? resolveAnalyzeElements(s, wbActor(ctx), artifact, _params) : (artifact.data?.elements || []);
    const threshold = parseFloat(artifact.data?.threshold) || 100;
    if (elements.length === 0) return { ok: true, result: { message: "Add elements to detect clusters." } };
    const positions = elements.map((el, i) => ({
      id: el.id || `el-${i}`, x: parseFloat(el.x) || 0, y: parseFloat(el.y) || 0, cluster: -1,
    }));
    // Simple proximity-based clustering
    let clusterId = 0;
    positions.forEach(p => {
      if (p.cluster >= 0) return;
      p.cluster = clusterId;
      const queue = [p];
      while (queue.length > 0) {
        const current = queue.shift();
        positions.forEach(other => {
          if (other.cluster >= 0) return;
          const dist = Math.sqrt(Math.pow(current.x - other.x, 2) + Math.pow(current.y - other.y, 2));
          if (dist <= threshold) { other.cluster = clusterId; queue.push(other); }
        });
      }
      clusterId++;
    });
    const clusters = {};
    positions.forEach(p => {
      if (!clusters[p.cluster]) clusters[p.cluster] = { elements: [], centerX: 0, centerY: 0 };
      clusters[p.cluster].elements.push(p.id);
    });
    Object.values(clusters).forEach(c => {
      const els = positions.filter(p => c.elements.includes(p.id));
      c.centerX = Math.round(els.reduce((s, e) => s + e.x, 0) / els.length);
      c.centerY = Math.round(els.reduce((s, e) => s + e.y, 0) / els.length);
    });
    const clusterList = Object.entries(clusters).map(([id, data]) => ({
      clusterId: parseInt(id), elementCount: data.elements.length, center: { x: data.centerX, y: data.centerY }, elements: data.elements,
    })).sort((a, b) => b.elementCount - a.elementCount);
    return { ok: true, result: { totalElements: elements.length, clusterCount: clusterList.length, threshold, clusters: clusterList, singletons: clusterList.filter(c => c.elementCount === 1).length } };
  });

  registerLensAction("whiteboard", "exportPrep", (ctx, artifact, _params) => {
    const s = getWhiteboardState();
    const elements = s ? resolveAnalyzeElements(s, wbActor(ctx), artifact, _params) : (artifact.data?.elements || []);
    const layers = artifact.data?.layers || [{ name: "default", elements: elements.map((_, i) => `el-${i}`) }];
    if (elements.length === 0) return { ok: true, result: { message: "Add elements to prepare for export." } };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const manifest = elements.map((el, i) => {
      const x = parseFloat(el.x) || 0, y = parseFloat(el.y) || 0;
      const w = parseFloat(el.width || el.w) || 50, h = parseFloat(el.height || el.h) || 50;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w); maxY = Math.max(maxY, y + h);
      return { id: el.id || `el-${i}`, type: el.type || "shape", layer: el.layer || "default", position: { x, y }, size: { w, h } };
    });
    const canvasWidth = maxX - minX;
    const canvasHeight = maxY - minY;
    const byLayer = {};
    manifest.forEach(m => { byLayer[m.layer] = (byLayer[m.layer] || 0) + 1; });
    return { ok: true, result: { totalElements: elements.length, canvas: { x: minX, y: minY, width: Math.round(canvasWidth), height: Math.round(canvasHeight), aspectRatio: canvasHeight > 0 ? `${Math.round(canvasWidth / canvasHeight * 100) / 100}:1` : "N/A" }, layers: Object.entries(byLayer).map(([name, count]) => ({ name, elementCount: count })), exportFormats: ["PNG", "SVG", "PDF", "JSON"], manifest: manifest.slice(0, 50), recommendations: [canvasWidth > 4000 || canvasHeight > 4000 ? "Large canvas — consider splitting for high-res export" : null, elements.length > 200 ? "Many elements — SVG export recommended over raster" : null].filter(Boolean) } };
  });

  // ─── 2026 parity — Miro/FigJam/Excalidraw/Mural ──

  function getWhiteboardState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.whiteboardLens) STATE.whiteboardLens = {};
    if (!STATE.whiteboardLens.boards)        STATE.whiteboardLens.boards        = new Map(); // userId -> Map<id, board>
    if (!STATE.whiteboardLens.votes)         STATE.whiteboardLens.votes         = new Map(); // userId -> Map<boardId, Map<elementId, Set<voterId>>>
    if (!STATE.whiteboardLens.sharedBoards)  STATE.whiteboardLens.sharedBoards  = new Map(); // boardId -> { id, title, scene, ownerId, participants: Set<userId>, createdAt, updatedAt }
    if (!STATE.whiteboardLens.sharedVotes)   STATE.whiteboardLens.sharedVotes   = new Map(); // boardId -> Map<elementId, Set<voterId>>
    if (!STATE.whiteboardLens.timers)        STATE.whiteboardLens.timers        = new Map(); // boardId -> { endsAt, durationSec, label, startedBy, startedAt }
    return STATE.whiteboardLens;
  }
  function saveWhiteboardState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  // Coerce a shared board's `participants` to a Set and write it back.
  // STATE persistence (state.json round-trip) serializes the Set as a plain
  // array, so a board restored after a save has `participants: string[]` —
  // every `b.participants.has/.add/.delete/.size` call site would then throw
  // ("b.participants?.has is not a function"). Normalizing on read fixes all
  // of them and makes subsequent mutations stick.
  function wbParticipants(b) {
    if (!b) return new Set();
    if (b.participants instanceof Set) return b.participants;
    let arr = [];
    if (Array.isArray(b.participants)) arr = b.participants;
    else if (b.participants && typeof b.participants === "object") arr = Object.keys(b.participants);
    b.participants = new Set(arr.filter(Boolean).map(String));
    return b.participants;
  }
  function wbActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  // ── S14 follow-up: platform ACL adoption (kind "whiteboard-board") ──
  // Membership and permission levels for boards live in the ONE
  // platform model (server/lib/artifact-acl.js, PR #1789) — never a
  // lens-local shape. The domain registers the kind's owner resolver
  // and reaches a manager over the app's SQLite handle, resolved the
  // way lib/public-actor.js resolves it (ctx.db, then STATE.db, then
  // the process global), so grants land in the same artifact_grants
  // table the platform manager reads.
  const WB_BOARD_KIND = "whiteboard-board";
  function wbBoardOwner(boardId) {
    const s = getWhiteboardState();
    if (!s || !boardId) return null;
    for (const [uid, map] of s.boards) {
      if (map.get(boardId)) return uid;
    }
    const shared = s.sharedBoards.get(boardId);
    if (shared) return shared.ownerId || null;
    return null;
  }
  registerArtifactOwnerResolver(WB_BOARD_KIND, (id) => wbBoardOwner(String(id || "")));
  let _wbAcl = null;
  let _wbAclDb = null;
  function wbAcl(ctx) {
    const db = ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null;
    if (!db) return null;
    if (_wbAcl && _wbAclDb === db) return _wbAcl;
    try { _wbAcl = createArtifactAcl(db, {}); _wbAclDb = db; } catch (_e) { return null; }
    return _wbAcl;
  }
  function wbUsername(ctx, userId) {
    const db = ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null;
    if (!db || !userId) return null;
    try {
      const row = db.prepare("SELECT username FROM users WHERE id = ?").get(userId);
      return row?.username ? String(row.username) : null;
    } catch (_e) { return null; }
  }
  function wbDb(ctx) { return ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null; }
  // A participant/grantee name is only a person if the account exists.
  // Resolve by id first, then username (case-insensitive); invented ids
  // resolve to null and callers refuse rather than counting ghosts.
  function wbResolveUser(ctx, raw) {
    if (typeof raw !== "string") return null;
    const v = raw.trim(); if (!v) return null;
    const db = wbDb(ctx); if (!db) return null;
    const queries = [
      ["SELECT id, username FROM users WHERE id = ? AND COALESCE(is_active, 1) = 1", "SELECT id, username FROM users WHERE lower(username) = lower(?) AND COALESCE(is_active, 1) = 1"],
      ["SELECT id, username FROM users WHERE id = ?", "SELECT id, username FROM users WHERE lower(username) = lower(?)"],
    ];
    for (const [byId, byName] of queries) {
      try {
        const row = db.prepare(byId).get(v) || db.prepare(byName).get(v);
        return row ? { id: String(row.id), username: row.username ? String(row.username) : null } : null;
      } catch (_e) { /* older users table without is_active: retry plain */ }
    }
    return null;
  }
  function wbUserExists(ctx, id) {
    const db = wbDb(ctx); if (!db) return null; // unknown: caller keeps legacy count
    try { return !!db.prepare("SELECT id FROM users WHERE id = ?").get(String(id)); } catch (_e) { return null; }
  }
  // Strict text field for legacy paths too: non-strings and over-long
  // values refuse — never coerced to "[object Object]", never truncated.
  function wbStrictText(v, max, label) {
    if (v == null) return { value: "" };
    if (typeof v !== "string") return { error: `${label} must be text — nothing was changed.` };
    const value = v.trim();
    if (value.length > max) return { error: `${label} is over ${max} characters — refused rather than truncated; nothing was changed.` };
    return { value };
  }
  // Participants who are real accounts. Known ghosts (pre-validation
  // invented ids) never appear in lists or counts; when the account
  // store is unavailable existence is unknown and ids stand (the
  // glassParticipantCount precedent), but naming new people below
  // fails closed rather than minting unverifiable participants.
  function wbRealParticipants(ctx, b) {
    // The owner is a real participant by construction and always counts.
    return Array.from(wbParticipants(b)).filter((id) => id === b.ownerId || wbUserExists(ctx, id) !== false);
  }
  // The name on a comment, reaction or cursor is the account's own. The body
  // used to win, so anyone on a board could sign as somebody else.
  function wbActorName(ctx, userId) {
    return String(wbUsername(ctx, userId) || ctx?.actor?.displayName || ctx?.actor?.name || ctx?.actor?.username || userId).slice(0, 80);
  }
  // Mutating call sites that resolve a board through findBoardForUser
  // refuse a view-only grantee with the reason stated; owners, shared
  // participants and edit grantees pass (null = no refusal).
  function wbWriteRefusal(lookup) {
    if (lookup && lookup.scope === "granted" && lookup.level !== "edit") {
      return { ok: false, error: "This board is shared with you view-only — editing needs an edit grant from the owner." };
    }
    return null;
  }

  function nextWbId(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function nowIsoWb() { return new Date().toISOString(); }

  // ── Templates (6 starters) ──

  const TEMPLATES = {
    swot: {
      name: "SWOT analysis",
      elements: [
        { kind: "frame", label: "Strengths",     x: 0,   y: 0,   w: 400, h: 300 },
        { kind: "frame", label: "Weaknesses",    x: 400, y: 0,   w: 400, h: 300 },
        { kind: "frame", label: "Opportunities", x: 0,   y: 300, w: 400, h: 300 },
        { kind: "frame", label: "Threats",       x: 400, y: 300, w: 400, h: 300 },
      ],
    },
    retro: {
      name: "Sprint retrospective",
      elements: [
        { kind: "frame", label: "Start",    x: 0,   y: 0, w: 300, h: 500 },
        { kind: "frame", label: "Stop",     x: 300, y: 0, w: 300, h: 500 },
        { kind: "frame", label: "Continue", x: 600, y: 0, w: 300, h: 500 },
      ],
    },
    journey: {
      name: "Customer journey map",
      elements: [
        { kind: "frame", label: "Awareness",     x: 0,   y: 0, w: 240, h: 400 },
        { kind: "frame", label: "Consideration", x: 240, y: 0, w: 240, h: 400 },
        { kind: "frame", label: "Purchase",      x: 480, y: 0, w: 240, h: 400 },
        { kind: "frame", label: "Retention",     x: 720, y: 0, w: 240, h: 400 },
        { kind: "frame", label: "Advocacy",      x: 960, y: 0, w: 240, h: 400 },
      ],
    },
    mindmap: {
      name: "Mind map",
      elements: [
        { kind: "ellipse", label: "Central topic", x: 400, y: 200, w: 200, h: 100 },
      ],
    },
    crazy8s: {
      name: "Crazy 8s (8-cell sketch grid)",
      elements: Array.from({ length: 8 }, (_, i) => ({
        kind: "rectangle",
        label: `Idea ${i + 1}`,
        x: (i % 4) * 250,
        y: Math.floor(i / 4) * 200,
        w: 240,
        h: 190,
      })),
    },
    brainstorm: {
      name: "Brainstorm cluster",
      elements: [
        { kind: "frame", label: "Ideas",     x: 0,   y: 0, w: 400, h: 600 },
        { kind: "frame", label: "Themes",    x: 400, y: 0, w: 400, h: 600 },
        { kind: "frame", label: "Next steps", x: 800, y: 0, w: 400, h: 600 },
      ],
    },
  };

  registerLensAction("whiteboard", "templates-list", (_ctx, _artifact, _params = {}) => {
    return { ok: true, result: { templates: Object.entries(TEMPLATES).map(([id, t]) => ({ id, name: t.name, elementCount: t.elements.length })) } };
  });

  registerLensAction("whiteboard", "template-load", (_ctx, _artifact, params = {}) => {
    const id = String(params.id || "");
    const t = TEMPLATES[id];
    if (!t) return { ok: false, error: `unknown template: ${id}` };
    return { ok: true, result: { template: { id, ...t } } };
  });

  // ── Board snapshots (per-user persistence) ──

  registerLensAction("whiteboard", "board-list", (ctx, _artifact, _params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const map = s.boards.get(userId);
    if (!map) return { ok: true, result: { boards: [] } };
    const boards = Array.from(map.values())
      .filter((b) => !b.deletedAt)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map(({ scene, ...meta }) => ({ ...meta, elementCount: Array.isArray(scene?.elements) ? scene.elements.length : 0 }));
    return { ok: true, result: { boards } };
  });

  registerLensAction("whiteboard", "board-save", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    // A board id becomes a FILENAME downstream (publish-as-blueprint writes
    // `<boardId>.blueprint.json` / `<boardId>.preview.svg`), so an id is a
    // path segment whether or not this handler thinks of it that way. Taking
    // `params.id` verbatim here was the first half of a traversal: an id of
    // `../../../x` was stored happily, satisfied the board-exists lookup on
    // the way back out, and escaped the blueprint root on write. Ids minted
    // by nextWbId are `board_<base36>_<base36>`, which passes cleanly.
    const id = params.id ? String(params.id) : nextWbId("board");
    if (!isSafePathSegment(id)) {
      return { ok: false, error: "board id must contain only letters, digits, '.', '_' or '-'" };
    }
    // S14 follow-up: saving an id that belongs to someone else's
    // board goes through the platform ACL — an edit grantee writes
    // the owner's board, a view grantee is refused as read-only, and
    // no grant means the board does not exist to the caller (never a
    // silent same-id copy in the caller's own map).
    let targetUserId = userId;
    if (params.id && !s.boards.get(userId)?.has(id)) {
      const ownerId = wbBoardOwner(id);
      if (ownerId && ownerId !== userId) {
        const acl = wbAcl(ctx);
        const level = acl ? acl.levelFor(WB_BOARD_KIND, id, userId) : null;
        if (level === "edit") targetUserId = ownerId;
        else if (level === "view") return { ok: false, error: "This board is shared with you view-only — the owner can raise your access to edit." };
        else return { ok: false, error: "not found" };
      }
    }
    if (!s.boards.has(targetUserId)) s.boards.set(targetUserId, new Map());
    const existing = s.boards.get(targetUserId).get(id);
    // S3: a save that carries no scene/title is a metadata write (the
    // kept-DTU linkage below) — it must not erase the stored canvas or
    // rename the board to the default. New boards still get defaults.
    if (params.title != null && typeof params.title !== "string") return { ok: false, error: "Board title must be text — nothing was saved." };
    if (typeof params.title === "string" && params.title.trim().length > 80) return { ok: false, error: "Board title is over 80 characters — refused rather than truncated; nothing was saved." };
    const title = params.title != null ? (params.title.trim() || "Untitled board") : (existing?.title || "Untitled board");
    const scene = params.scene && typeof params.scene === "object" ? params.scene : (existing?.scene || { elements: [], appState: {} });
    const board = {
      id, title, scene,
      // S1 (one board store): main-canvas boards mirror into this store
      // under their DTU id with origin 'canvas'; the tag is what lets the
      // Collab list keep them out of the Shape editor (different element
      // model) while every list, Analyze macro and summary reads them.
      origin: typeof params.origin === "string" ? params.origin : (existing?.origin || "collab"),
      dtuId: typeof params.dtuId === "string" ? params.dtuId : (existing?.dtuId || null),
      // S3 (honest save): the kept report DTU is a version chain on the
      // board record — the linkage persists here, not in a component,
      // so Thread/publish gates survive view switches and reloads.
      keptDtuId: typeof params.keptDtuId === "string" ? params.keptDtuId : (existing?.keptDtuId || null),
      keptVersion: Number.isFinite(params.keptVersion) ? params.keptVersion : (existing?.keptVersion || 0),
      keptAt: typeof params.keptAt === "string" ? params.keptAt : (existing?.keptAt || null),
      keptSceneHash: typeof params.keptSceneHash === "string" ? params.keptSceneHash : (existing?.keptSceneHash || null),
      // S2: trash state is carried, never dropped — only board-restore
      // clears it. A save (the Studio mirror above all) must not be
      // able to resurrect a board the user deleted.
      deletedAt: existing?.deletedAt || null,
      createdAt: existing?.createdAt || nowIsoWb(),
      updatedAt: nowIsoWb(),
    };
    s.boards.get(targetUserId).set(id, board);
    saveWhiteboardState();
    return { ok: true, result: targetUserId === userId ? { board } : { board, access: { level: "edit", ownerId: targetUserId } } };
  });

  registerLensAction("whiteboard", "board-load", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const map = s.boards.get(userId);
    if (map && map.has(id) && !map.get(id).deletedAt) return { ok: true, result: { board: map.get(id) } };
    // S14 follow-up: a platform-ACL grantee loads the owner's board
    // with their level attached; everyone else keeps the plain
    // "not found" — a board they cannot see does not exist to them.
    const lookup = findBoardForUser(s, userId, id);
    if (lookup && lookup.scope === 'granted') {
      return { ok: true, result: { board: lookup.board, access: { level: lookup.level, ownerId: lookup.ownerId } } };
    }
    return { ok: false, error: "not found" };
  });

  registerLensAction("whiteboard", "board-delete", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const map = s.boards.get(userId);
    if (!map || !map.has(id) || map.get(id).deletedAt) return { ok: false, error: "not found" };
    // S2: delete is SOFT and funnels through deletedAt — board-list,
    // board-load, duplicate and findBoardForUser all stop seeing the
    // board at once, and board-restore can bring it back whole.
    map.get(id).deletedAt = nowIsoWb();
    saveWhiteboardState();
    return { ok: true, result: { deleted: id, soft: true } };
  });

  registerLensAction("whiteboard", "board-restore", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const map = s.boards.get(userId);
    if (!map || !map.has(id)) return { ok: false, error: "not found" };
    if (!map.get(id).deletedAt) return { ok: false, error: "board is not in trash" };
    map.get(id).deletedAt = null;
    saveWhiteboardState();
    return { ok: true, result: { restored: id } };
  });

  registerLensAction("whiteboard", "boards-trash-list", (ctx, _artifact, _params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const map = s.boards.get(userId);
    if (!map) return { ok: true, result: { boards: [] } };
    const boards = Array.from(map.values())
      .filter((b) => b.deletedAt)
      .sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime())
      .map(({ scene, ...meta }) => ({ ...meta, elementCount: Array.isArray(scene?.elements) ? scene.elements.length : 0 }));
    return { ok: true, result: { boards } };
  });

  registerLensAction("whiteboard", "board-delete-permanent", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const map = s.boards.get(userId);
    if (!map || !map.has(id)) return { ok: false, error: "not found" };
    if (!map.get(id).deletedAt) return { ok: false, error: "board is not in trash" };
    map.delete(id);
    // The per-board buckets go with it — frames, this user's comments,
    // votes and any running timer keyed by the board id.
    if (s.frames) s.frames.delete(id);
    if (s.timers) s.timers.delete(id);
    if (s.votes) s.votes.delete(id);
    if (s.comments) s.comments.delete(id);
    if (s.glassBoards) s.glassBoards.delete(id);
    if (s.presence) s.presence.delete(id);
    saveWhiteboardState();
    return { ok: true, result: { deleted: id, permanent: true } };
  });

  registerLensAction("whiteboard", "board-duplicate", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const srcId = String(params.id || "");
    const map = s.boards.get(userId);
    if (!map || !map.has(srcId) || map.get(srcId).deletedAt) return { ok: false, error: "not found" };
    const src = map.get(srcId);
    const titleCheck = wbStrictText(params.title, 80, "Board title");
    if (titleCheck.error) return { ok: false, error: titleCheck.error };
    const title = titleCheck.value || `${src.title} (copy)`;
    if (title.length > 80) return { ok: false, error: "That board title is too long to add \"(copy)\" within 80 characters — name the duplicate explicitly; nothing was duplicated." };
    const id = nextWbId("board");
    const board = {
      id,
      title,
      scene: JSON.parse(JSON.stringify(src.scene || { elements: [], appState: {} })),
      createdAt: nowIsoWb(),
      updatedAt: nowIsoWb(),
    };
    map.set(id, board);
    saveWhiteboardState();
    return { ok: true, result: { board } };
  });


  // ── S14 follow-up: platform-ACL membership (invite / access / revoke) ──
  // The share dialog's real sharing: the owner grants a named account
  // view or edit on THIS board through the platform model; the access
  // list is the model's grant list; revoke is the model's revoke.
  // ACL denial codes become sentences here, at the surface.
  function wbAclErrorText(code) {
    switch (code) {
      case "not_owner": return "Only the board's owner can change who has access.";
      case "artifact_not_found": return "Board not found.";
      case "self_grant": return "You already own this board.";
      case "invalid_level": return "Access level must be 'view' or 'edit'.";
      case "no_active_grant": return "That person has no access to revoke.";
      case "invalid_input": return "A person and a board are required.";
      default: return "Sharing is unavailable right now.";
    }
  }

  registerLensAction("whiteboard", "board-grant", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const acl = wbAcl(ctx); if (!acl) return { ok: false, error: "Sharing is unavailable right now." };
    const boardId = String(params.boardId || params.id || "");
    if (typeof params.granteeId !== "string" || !params.granteeId.trim()) return { ok: false, error: "A person and a board are required." };
    const grantee = wbResolveUser(ctx, params.granteeId);
    if (!grantee) return { ok: false, error: `No account named "${params.granteeId.trim()}" — nobody was granted access.` };
    const r = acl.grant({ kind: WB_BOARD_KIND, id: boardId, granteeId: grantee.id, level: String(params.level || ""), byUserId: userId });
    if (!r.ok) return { ok: false, error: wbAclErrorText(r.error) };
    return { ok: true, result: { grant: { granteeId: r.grant.granteeId, username: wbUsername(ctx, r.grant.granteeId), level: r.grant.level, grantedAt: r.grant.createdAt }, updated: !!r.updated } };
  });

  registerLensAction("whiteboard", "board-revoke", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const acl = wbAcl(ctx); if (!acl) return { ok: false, error: "Sharing is unavailable right now." };
    const boardId = String(params.boardId || params.id || "");
    const granteeId = wbResolveUser(ctx, params.granteeId)?.id || String(params.granteeId || "");
    const r = acl.revoke({ kind: WB_BOARD_KIND, id: boardId, granteeId, byUserId: userId });
    if (!r.ok) return { ok: false, error: wbAclErrorText(r.error) };
    return { ok: true, result: { revoked: true, granteeId } };
  });

  registerLensAction("whiteboard", "board-access", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const acl = wbAcl(ctx); if (!acl) return { ok: false, error: "Sharing is unavailable right now." };
    const boardId = String(params.boardId || params.id || "");
    const level = acl.levelFor(WB_BOARD_KIND, boardId, userId);
    if (!level) return { ok: false, error: "Board not found." };
    const out = { level, ownerId: wbBoardOwner(boardId) };
    if (level === "owner") {
      const listed = acl.listGrants(WB_BOARD_KIND, boardId, userId);
      out.grants = (listed.ok ? listed.grants : []).map((g) => ({
        granteeId: g.granteeId, username: wbUsername(ctx, g.granteeId), level: g.level, grantedAt: g.createdAt,
      }));
    }
    return { ok: true, result: out };
  });

  registerLensAction("whiteboard", "board-shared-with-me", (ctx, _artifact, _params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const acl = wbAcl(ctx); if (!acl) return { ok: true, result: { boards: [] } };
    const listed = acl.listSharedWith(userId);
    const boards = [];
    for (const g of listed.ok ? listed.grants : []) {
      if (g.artifactKind !== WB_BOARD_KIND) continue;
      const board = s.boards.get(g.ownerId)?.get(g.artifactId) || s.sharedBoards.get(g.artifactId) || null;
      if (!board || board.deletedAt) continue;
      boards.push({
        id: g.artifactId, title: board.title || "Untitled board",
        ownerId: g.ownerId, ownerName: wbUsername(ctx, g.ownerId),
        level: g.level, updatedAt: board.updatedAt || null,
      });
    }
    return { ok: true, result: { boards } };
  });

  // ── Meeting timer (Miro-shape, board-scoped) ──

  registerLensAction("whiteboard", "timer-start", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const boardId = String(params.boardId || "");
    if (!boardId) return { ok: false, error: "boardId required" };
    const lookup = findBoardForUser(s, wbActor(ctx), boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const refusal = wbWriteRefusal(lookup); if (refusal) return refusal;
    const labelCheck = wbStrictText(params.label, 60, "Timer label");
    if (labelCheck.error) return { ok: false, error: labelCheck.error };
    if (params.minutes != null && (typeof params.minutes !== "number" || !Number.isFinite(params.minutes))) {
      return { ok: false, error: "Timer minutes must be a number — nothing was started." };
    }
    const minutes = Math.max(0.25, Math.min(120, params.minutes ?? 5));
    const durationSec = Math.round(minutes * 60);
    const timer = {
      endsAt: new Date(Date.now() + durationSec * 1000).toISOString(),
      durationSec,
      label: labelCheck.value || "Meeting timer",
      startedBy: wbActor(ctx),
      startedAt: nowIsoWb(),
    };
    s.timers.set(boardId, timer);
    saveWhiteboardState();
    return { ok: true, result: { boardId, timer } };
  });

  registerLensAction("whiteboard", "timer-get", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const boardId = String(params.boardId || "");
    if (!findBoardForUser(s, wbActor(ctx), boardId)) return { ok: true, result: { active: false } };
    const timer = s.timers.get(boardId);
    if (!timer) return { ok: true, result: { active: false } };
    const remainingMs = new Date(timer.endsAt).getTime() - Date.now();
    if (remainingMs <= 0) {
      return { ok: true, result: { active: false, expired: true, label: timer.label } };
    }
    return {
      ok: true,
      result: {
        active: true,
        label: timer.label,
        endsAt: timer.endsAt,
        durationSec: timer.durationSec,
        remainingSec: Math.round(remainingMs / 1000),
      },
    };
  });

  registerLensAction("whiteboard", "timer-stop", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, wbActor(ctx), boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const refusal = wbWriteRefusal(lookup); if (refusal) return refusal;
    s.timers.delete(boardId);
    saveWhiteboardState();
    return { ok: true, result: { active: false } };
  });

  // ── Voting sessions ──

  registerLensAction("whiteboard", "vote-cast", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const elementId = String(params.elementId || "");
    if (!boardId || !elementId) return { ok: false, error: "boardId and elementId required" };
    // S8: a vote must land on a real element of a real board the
    // caller can see — any id pair tallied before (a vote on a fake
    // board/element counted in the review).
    const voteLookup = findBoardForUser(s, userId, boardId);
    if (!voteLookup) return { ok: false, error: "board not found" };
    const voteElements = Array.isArray(voteLookup.board.scene?.elements) ? voteLookup.board.scene.elements : [];
    if (!voteElements.some((el) => el && el.id === elementId)) return { ok: false, error: "element not found on this board" };
    if (!s.votes.has(userId)) s.votes.set(userId, new Map());
    const boardVotes = s.votes.get(userId);
    if (!boardVotes.has(boardId)) boardVotes.set(boardId, new Map());
    const elementVotes = boardVotes.get(boardId);
    if (!elementVotes.has(elementId)) elementVotes.set(elementId, new Set());
    elementVotes.get(elementId).add(userId);
    saveWhiteboardState();
    return { ok: true, result: { boardId, elementId, voteCount: elementVotes.get(elementId).size } };
  });

  registerLensAction("whiteboard", "vote-tally", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const boardVotes = s.votes.get(userId)?.get(boardId);
    if (!boardVotes) return { ok: true, result: { tally: [], total: 0 } };
    // S8: prune phantom entries (elements voted on before cast-side
    // validation existed, or since removed from the scene).
    const tallyLookup = findBoardForUser(s, userId, boardId);
    const liveIds = tallyLookup ? new Set((Array.isArray(tallyLookup.board.scene?.elements) ? tallyLookup.board.scene.elements : []).map((el) => el?.id)) : new Set();
    const tally = Array.from(boardVotes.entries())
      .filter(([elementId]) => liveIds.has(elementId))
      .map(([elementId, voters]) => ({ elementId, count: voters.size }))
      .sort((a, b) => b.count - a.count);
    const total = tally.reduce((s2, t) => s2 + t.count, 0);
    return { ok: true, result: { tally, total } };
  });

  // ── Shared boards (real-time multiplayer collab) ──
  //
  // Per-user boards above (board-save/load/list/delete) remain the
  // private workspace. A shared board lives in STATE.whiteboardLens
  // .sharedBoards and is identified by its `id` — any participant
  // can read/write its scene, with last-write-wins semantics and
  // realtime broadcast via socket.io to room `whiteboard:${id}`.
  // Votes on shared boards are aggregated across all participants
  // (not per-user as on private boards).

  function sharedBoardSummary(ctx, b) {
    const participants = wbRealParticipants(ctx, b);
    return {
      id: b.id, title: b.title, ownerId: b.ownerId,
      participants,
      participantCount: participants.length,
      elementCount: Array.isArray(b.scene?.elements) ? b.scene.elements.length : 0,
      createdAt: b.createdAt, updatedAt: b.updatedAt,
    };
  }

  registerLensAction("whiteboard", "share-board", (ctx, _artifact, params = {}) => {
  try {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    // Either promote an existing private board, or create a new
    // shared board outright (params.scene + params.title).
    // Title is validated on every path, including promote (where the
    // private board's title is carried) — never coerced or truncated.
    const titleCheck = wbStrictText(params.title, 80, "Board title");
    if (titleCheck.error) return { ok: false, error: titleCheck.error };
    if (params.id != null && typeof params.id !== "string") return { ok: false, error: "Board id must be text — nothing was shared." };
    if (params.sharedId != null && (typeof params.sharedId !== "string" || !isSafePathSegment(params.sharedId))) {
      return { ok: false, error: "Shared board id must contain only letters, digits, '.', '_' or '-' — nothing was shared." };
    }
    let scene, title, sourcePrivateId;
    if (params.id) {
      sourcePrivateId = params.id;
      const ownerMap = s.boards.get(userId);
      const priv = ownerMap?.get(sourcePrivateId);
      if (!priv || priv.deletedAt) return { ok: false, error: "private board not found" };
      scene = priv.scene; title = priv.title;
    } else {
      scene = params.scene && typeof params.scene === "object" ? params.scene : { elements: [], appState: {} };
      title = titleCheck.value || "Untitled shared board";
    }
    const sharedId = params.sharedId || nextWbId("shared");
    // Re-sharing under an id is for its owner. For anyone else this used to
    // replace the board, scene and people included, with their own.
    const takenBy = wbBoardOwner(sharedId);
    if (takenBy && takenBy !== userId) return { ok: false, error: "That board id is already in use." };
    // Named recipients are granted access immediately (real invite, not a
    // link they still need to separately "join") — added as participants
    // right away so `shared-list` surfaces the board for them without
    // requiring a manual join-shared call first. Every named person is
    // resolved against real accounts exactly like glass-share: invented
    // names refuse naming them, nobody is added, no copy is made.
    // An empty/absent list is the owner-only session copy the UI makes.
    if (params.userIds != null && (!Array.isArray(params.userIds) || params.userIds.some((u) => typeof u !== "string"))) {
      return { ok: false, error: "Participant user ids must be text — nobody was added." };
    }
    const named = [...new Set((params.userIds || []).map((u) => u.trim()).filter(Boolean))];
    if (named.length > 50) return { ok: false, error: "Share with at most 50 participants at a time — nobody was added." };
    const invited = []; const unknown = [];
    for (const name of named) {
      const user = wbResolveUser(ctx, name);
      if (user) { if (user.id !== userId && !invited.includes(user.id)) invited.push(user.id); }
      else unknown.push(name);
    }
    if (unknown.length) return { ok: false, error: `No account named ${unknown.map((u) => `"${u}"`).join(", ")} — nobody was added. Share with a real user id or username.` };
    const existing = s.sharedBoards.get(sharedId);
    let board;
    if (existing && existing.ownerId === userId) {
      // Owner re-share updates title/scene and ADDS people; existing
      // real participants are never silently removed, ghosts pruned.
      const participants = wbParticipants(existing);
      for (const id of [...participants]) { if (wbUserExists(ctx, id) === false) participants.delete(id); }
      participants.add(userId);
      invited.forEach((u) => participants.add(u));
      existing.title = title; existing.scene = scene;
      if (sourcePrivateId) existing.sourcePrivateId = sourcePrivateId;
      existing.updatedAt = nowIsoWb();
      board = existing;
    } else {
      board = {
        id: sharedId, title, scene, ownerId: userId,
        participants: new Set([userId, ...invited]),
        createdAt: nowIsoWb(), updatedAt: nowIsoWb(),
        sourcePrivateId,
      };
      s.sharedBoards.set(sharedId, board);
    }
    saveWhiteboardState();
    return { ok: true, result: { board: sharedBoardSummary(ctx, board), sharedWith: invited.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("whiteboard", "shared-list", (ctx, _artifact, _params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boards = [];
    for (const b of s.sharedBoards.values()) {
      if (wbParticipants(b).has(userId)) boards.push(sharedBoardSummary(ctx, b));
    }
    boards.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return { ok: true, result: { boards } };
  });

  registerLensAction("whiteboard", "join-shared", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const b = s.sharedBoards.get(id);
    if (b && b.ownerId !== userId && !wbParticipants(b).has(userId)) {
      return { ok: false, error: "not_a_member" };
    }
    if (!b) {
      // S10: the collab hook joins on mount for EVERY open board,
      // shared or not, and broadcasts cursor/scene on activity.
      // For the caller's own unshared board that is a quiet no-op,
      // not an error — erroring flooded the shell's issue counter
      // while the user simply worked on a private board. Ids that
      // exist nowhere keep the hard error.
      if (findBoardForUser(s, userId, id)) return { ok: true, result: { shared: false } };
      return { ok: false, error: "shared board not found" };
    }
    wbParticipants(b).add(userId);
    saveWhiteboardState();
    return { ok: true, result: { board: { ...sharedBoardSummary(ctx, b), scene: b.scene } } };
  });

  registerLensAction("whiteboard", "leave-shared", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const b = s.sharedBoards.get(id);
    if (!b) {
      // S10: the collab hook joins on mount for EVERY open board,
      // shared or not, and broadcasts cursor/scene on activity.
      // For the caller's own unshared board that is a quiet no-op,
      // not an error — erroring flooded the shell's issue counter
      // while the user simply worked on a private board. Ids that
      // exist nowhere keep the hard error.
      if (findBoardForUser(s, userId, id)) return { ok: true, result: { shared: false } };
      return { ok: false, error: "shared board not found" };
    }
    wbParticipants(b).delete(userId);
    saveWhiteboardState();
    return { ok: true, result: { id, remainingParticipants: wbRealParticipants(ctx, b).length } };
  });

  // broadcast-scene — persist + realtime fan-out via the io that
  // server.js stashes on globalThis._concordREALTIME (best-effort;
  // no realtime in tests means the macro still updates STATE).
  registerLensAction("whiteboard", "broadcast-scene", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const b = s.sharedBoards.get(id);
    if (!b) {
      // S10: the collab hook joins on mount for EVERY open board,
      // shared or not, and broadcasts cursor/scene on activity.
      // For the caller's own unshared board that is a quiet no-op,
      // not an error — erroring flooded the shell's issue counter
      // while the user simply worked on a private board. Ids that
      // exist nowhere keep the hard error.
      if (findBoardForUser(s, userId, id)) return { ok: true, result: { shared: false } };
      return { ok: false, error: "shared board not found" };
    }
    if (!wbParticipants(b).has(userId)) return { ok: false, error: "not a participant" };
    if (!params.scene || typeof params.scene !== "object") return { ok: false, error: "scene required" };
    b.scene = params.scene;
    b.updatedAt = nowIsoWb();
    saveWhiteboardState();
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`whiteboard:${id}`).emit("whiteboard:scene-update", {
        boardId: id, userId, elementCount: Array.isArray(params.scene.elements) ? params.scene.elements.length : 0,
        ts: Date.now(),
      });
    } catch (_e) { /* realtime is best-effort */ }
    return { ok: true, result: { id, updatedAt: b.updatedAt } };
  });

  // broadcast-cursor — ephemeral, not persisted; pure realtime ping
  // so other participants see a live cursor. Position is { x, y } in
  // board coordinates.
  registerLensAction("whiteboard", "broadcast-cursor", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const b = s.sharedBoards.get(id);
    if (!b) {
      // S10: the collab hook joins on mount for EVERY open board,
      // shared or not, and broadcasts cursor/scene on activity.
      // For the caller's own unshared board that is a quiet no-op,
      // not an error — erroring flooded the shell's issue counter
      // while the user simply worked on a private board. Ids that
      // exist nowhere keep the hard error.
      if (findBoardForUser(s, userId, id)) return { ok: true, result: { shared: false } };
      return { ok: false, error: "shared board not found" };
    }
    if (!wbParticipants(b).has(userId)) return { ok: false, error: "not a participant" };
    const x = Number(params.x);
    const y = Number(params.y);
    if (!isFinite(x) || !isFinite(y)) return { ok: false, error: "x, y required" };
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`whiteboard:${id}`).emit("whiteboard:cursor", {
        boardId: id, userId, x, y, ts: Date.now(),
      });
    } catch (_e) { /* best effort */ }
    return { ok: true, result: { id, userId, x, y } };
  });

  // ── Shared-board voting (aggregated across all participants) ──

  registerLensAction("whiteboard", "shared-vote-cast", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || params.boardId || "");
    const elementId = String(params.elementId || "");
    const b = s.sharedBoards.get(id);
    if (!b) return { ok: false, error: "shared board not found" };
    if (!wbParticipants(b).has(userId)) return { ok: false, error: "not a participant" };
    if (!elementId) return { ok: false, error: "elementId required" };
    if (!s.sharedVotes.has(id)) s.sharedVotes.set(id, new Map());
    const boardVotes = s.sharedVotes.get(id);
    if (!boardVotes.has(elementId)) boardVotes.set(elementId, new Set());
    boardVotes.get(elementId).add(userId);
    saveWhiteboardState();
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`whiteboard:${id}`).emit("whiteboard:vote-cast", {
        boardId: id, elementId, voterId: userId,
        voteCount: boardVotes.get(elementId).size,
        ts: Date.now(),
      });
    } catch (_e) { /* best effort */ }
    return { ok: true, result: { boardId: id, elementId, voteCount: boardVotes.get(elementId).size } };
  });

  registerLensAction("whiteboard", "shared-vote-tally", (ctx, _artifact, params = {}) => {
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || params.boardId || "");
    const b = s.sharedBoards.get(id);
    if (!b) return { ok: false, error: "shared board not found" };
    if (!wbParticipants(b).has(userId)) return { ok: false, error: "not a participant" };
    const boardVotes = s.sharedVotes.get(id);
    if (!boardVotes) return { ok: true, result: { tally: [], total: 0 } };
    const tally = Array.from(boardVotes.entries())
      .map(([elementId, voters]) => ({ elementId, count: voters.size }))
      .sort((a, b) => b.count - a.count);
    const total = tally.reduce((s2, t) => s2 + t.count, 0);
    return { ok: true, result: { tally, total } };
  });

  // ═══════════════════════════════════════════════════════════════
  //  Miro + FigJam 2026 parity — AI cluster, AI summarize+action items,
  //  AI generate board from prompt, comments per element, expanded templates.
  // ═══════════════════════════════════════════════════════════════

  function ensureCommentsBucket(s) {
    if (!s.comments) s.comments = new Map(); // boardId -> Map<elementId, Array<Comment>>
    return s.comments;
  }

  // Look up a board the caller owns OR is a participant in (so shared boards work too).
  function findBoardForUser(s, userId, boardId) {
    const own = s.boards.get(userId)?.get(boardId);
    if (own && !own.deletedAt) return { board: own, scope: 'own' };
    const shared = s.sharedBoards.get(boardId);
    if (shared && (shared.ownerId === userId || wbParticipants(shared).has(userId))) {
      return { board: shared, scope: 'shared' };
    }
    // S14 follow-up: a platform-ACL grant on someone else's personal
    // board is visibility too — reads see the board through this one
    // gate like every other surface, and mutating call sites check
    // the level (wbWriteRefusal) before writing.
    const acl = wbAcl(null);
    if (acl) {
      const level = acl.levelFor(WB_BOARD_KIND, boardId, userId);
      if (level === 'view' || level === 'edit') {
        const ownerId = wbBoardOwner(boardId);
        const board = ownerId ? s.boards.get(ownerId)?.get(boardId) : null;
        if (board && !board.deletedAt) return { board, scope: 'granted', level, ownerId };
      }
    }
    return null;
  }

  // Tiny BFS clusterer over text similarity (token overlap). Deterministic without brain.
  function clusterShapesByText(shapes, maxThemes = 6) {
    const stickies = shapes.filter(sh => (sh.kind === 'sticky' || sh.type === 'notecard') && (sh.text || '').trim());
    if (stickies.length < 2) return [];
    function tokens(t) { return new Set(String(t || '').toLowerCase().split(/[\s,.;:!?]+/).filter(w => w.length >= 3)); }
    const tokSets = new Map(stickies.map(sh => [sh.id, tokens(sh.text)]));
    function jaccard(a, b) { if (!a.size || !b.size) return 0; let inter = 0; for (const x of a) if (b.has(x)) inter++; const union = a.size + b.size - inter; return inter / union; }
    const visited = new Set();
    const clusters = [];
    const THRESHOLD = 0.2;
    for (const sh of stickies) {
      if (visited.has(sh.id)) continue;
      const queue = [sh.id];
      const members = [];
      while (queue.length) {
        const cur = queue.shift();
        if (visited.has(cur)) continue;
        visited.add(cur);
        members.push(cur);
        const curTok = tokSets.get(cur);
        for (const other of stickies) {
          if (visited.has(other.id)) continue;
          if (jaccard(curTok, tokSets.get(other.id)) >= THRESHOLD) queue.push(other.id);
        }
      }
      // Top-3 most common tokens form the theme label.
      const wordCounts = new Map();
      for (const id of members) for (const t of tokSets.get(id)) wordCounts.set(t, (wordCounts.get(t) || 0) + 1);
      const themeWords = Array.from(wordCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w);
      clusters.push({ theme: themeWords.join(' / ') || 'untitled cluster', memberIds: members, size: members.length });
    }
    clusters.sort((a, b) => b.size - a.size);
    return clusters.slice(0, maxThemes);
  }

  registerLensAction("whiteboard", "ai-cluster-stickies", async (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const shapes = Array.isArray(lookup.board.scene?.elements) ? lookup.board.scene.elements : [];
    const stickies = shapes.filter(sh => sh.kind === 'sticky' || sh.type === 'notecard');
    if (stickies.length < 2) return { ok: true, result: { clusters: [], source: 'deterministic', message: "Need at least 2 sticky notes to cluster." } };

    const deterministic = clusterShapesByText(shapes);
    const brain = ctx?.llm?.chat;
    if (typeof brain !== 'function') return { ok: true, result: { clusters: deterministic, source: 'deterministic' } };

    // Brain enhancement: ask for theme labels for the deterministic groupings (don't let the brain invent new shapes).
    try {
      const stickyMap = new Map(stickies.map(sh => [sh.id, sh.text || '']));
      const groupsText = deterministic.map((c, i) => `Group ${i + 1}: ${c.memberIds.map(id => `"${(stickyMap.get(id) || '').slice(0, 80)}"`).join(', ')}`).join('\n');
      const r = await brain({
        messages: [
          { role: 'system', content: "You name brainstorming sticky-note clusters. Output ONLY JSON: {\"themes\":[\"label1\",\"label2\",...]} with one label per group, ≤ 4 words each. Use only the sticky note text provided — do not invent items." },
          { role: 'user', content: groupsText },
        ],
        temperature: 0.3, maxTokens: 400,
      });
      const text = String(r?.content || r?.text || '').trim();
      const parsed = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      if (Array.isArray(parsed.themes)) {
        for (let i = 0; i < deterministic.length && i < parsed.themes.length; i++) {
          deterministic[i].theme = String(parsed.themes[i] || deterministic[i].theme).slice(0, 60);
        }
        return { ok: true, result: { clusters: deterministic, source: 'brain' } };
      }
    } catch (_e) { /* best-effort: ignore */ }
    return { ok: true, result: { clusters: deterministic, source: 'deterministic_after_brain_error' } };
  });

  registerLensAction("whiteboard", "ai-summarize-board", async (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const shapes = Array.isArray(lookup.board.scene?.elements) ? lookup.board.scene.elements : [];
    if (shapes.length === 0) return { ok: true, result: { summary: "(board is empty)", actionItems: [], source: 'deterministic' } };
    const stickies = shapes.filter(sh => (sh.kind === 'sticky' || sh.type === 'notecard') && sh.text);
    const frames = shapes.filter(sh => sh.kind === 'rect' || sh.kind === 'frame' || sh.type === 'rectangle' || sh.type === 'section');
    const transcript = stickies.map(sh => `· ${sh.text}`).join('\n');

    function deterministic() {
      const summary = `Board "${lookup.board.title || 'untitled'}" has ${shapes.length} element(s) (${stickies.length} sticky notes${frames.length ? `, ${frames.length} frame${frames.length === 1 ? '' : 's'}` : ''}).`;
      // Extract any imperative-looking sticky as a candidate action item.
      const items = stickies
        .filter(sh => /\b(do|build|ship|fix|need|should|must|todo|to do|next step|action)\b/i.test(sh.text))
        .slice(0, 10)
        .map(sh => ({ text: sh.text.trim().slice(0, 200), owner: ((sh.text.match(/@(\w+)/) || [])[1]) || null, sourceShapeId: sh.id }));
      return { summary, actionItems: items };
    }

    const brain = ctx?.llm?.chat;
    const base = deterministic();
    if (typeof brain !== 'function') return { ok: true, result: { ...base, source: 'deterministic' } };
    // An empty transcript gives the brain nothing to summarize — it
    // answers with fragments. The deterministic summary is the truth.
    if (!transcript.trim()) return { ok: true, result: { ...base, source: 'deterministic' } };
    try {
      const r = await brain({
        messages: [
          { role: 'system', content: "Summarize this brainstorming board in 2-3 short sentences and extract action items. Output ONLY JSON: {\"summary\":\"...\",\"actionItems\":[{\"text\":\"...\",\"owner\":\"@name or null\"}]}. Use only the sticky note text provided." },
          { role: 'user', content: transcript.slice(0, 8000) },
        ],
        temperature: 0.2, maxTokens: 1000,
      });
      const text = String(r?.content || r?.text || '').trim();
      const parsed = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      return {
        ok: true,
        result: {
          summary: String(parsed.summary || base.summary).slice(0, 2000),
          actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.slice(0, 10).map(x => ({ text: String(x.text || ''), owner: x.owner || null })) : base.actionItems,
          source: 'brain',
        },
      };
    } catch (_e) {
      return { ok: true, result: { ...base, source: 'deterministic_after_brain_error' } };
    }
  });

  // AI generate a starter board from a prompt — Miro/FigJam 2026 hero.
  registerLensAction("whiteboard", "ai-generate-board", async (ctx, _a, params = {}) => {
    const prompt = String(params.prompt || "").trim();
    if (!prompt) return { ok: false, error: "prompt required" };
    const kind = ['brainstorm','retro','okr','user_journey','flowchart','swot'].includes(params.kind) ? params.kind : 'brainstorm';

    function deterministicScaffold() {
      // Build a real scene of sticky notes / frames based on kind.
      const elements = [];
      let id = 0;
      const next = () => `gen_${Date.now().toString(36)}_${id++}`;
      const stickyAt = (x, y, color, text) => ({ id: next(), kind: 'sticky', x, y, w: 180, h: 120, color, text });
      const frameAt = (x, y, w, h, label) => ({ id: next(), kind: 'rect', x, y, w, h, color: '#0d1117', text: label });
      if (kind === 'retro') {
        elements.push(frameAt(0, 0, 360, 600, 'Went well'));
        elements.push(frameAt(360, 0, 360, 600, 'Could improve'));
        elements.push(frameAt(720, 0, 360, 600, 'Action items'));
        elements.push(stickyAt(20, 60, '#bbf7d0', `Re: ${prompt} — what worked`));
        elements.push(stickyAt(380, 60, '#fef08a', `Re: ${prompt} — what got in the way`));
        elements.push(stickyAt(740, 60, '#fbcfe8', `Re: ${prompt} — next step`));
      } else if (kind === 'okr') {
        elements.push(frameAt(0, 0, 720, 200, 'Objective'));
        elements.push(stickyAt(20, 60, '#bae6fd', prompt));
        elements.push(frameAt(0, 220, 360, 380, 'Key result 1'));
        elements.push(frameAt(360, 220, 360, 380, 'Key result 2'));
      } else if (kind === 'user_journey') {
        const stages = ['Awareness','Consideration','Decision','Onboarding','Use','Retention'];
        stages.forEach((label, i) => {
          elements.push(frameAt(i * 220, 0, 200, 360, label));
          elements.push(stickyAt(i * 220 + 10, 60, '#fed7aa', `${label}: re ${prompt}`));
        });
      } else if (kind === 'flowchart') {
        ['Start','Step 1','Step 2','Decision','End'].forEach((label, i) => {
          elements.push(stickyAt(i * 200, 100, '#bae6fd', `${label} — ${prompt}`));
        });
      } else if (kind === 'swot') {
        elements.push(frameAt(0, 0, 360, 300, 'Strengths'));
        elements.push(frameAt(360, 0, 360, 300, 'Weaknesses'));
        elements.push(frameAt(0, 300, 360, 300, 'Opportunities'));
        elements.push(frameAt(360, 300, 360, 300, 'Threats'));
        elements.push(stickyAt(20, 60, '#bbf7d0', prompt));
      } else {
        // brainstorm fallback — 6 sticky notes in a grid
        const colors = ['#fef08a', '#fbcfe8', '#bae6fd', '#bbf7d0', '#fed7aa', '#d1d5db'];
        for (let i = 0; i < 6; i++) {
          elements.push(stickyAt((i % 3) * 200, Math.floor(i / 3) * 160, colors[i % colors.length], i === 0 ? prompt : `Idea ${i + 1}`));
        }
      }
      return { elements, appState: { kind, generatedFrom: prompt } };
    }

    const base = deterministicScaffold();
    const brain = ctx?.llm?.chat;
    if (typeof brain !== 'function') return { ok: true, result: { scene: base, kind, source: 'deterministic' } };
    try {
      const r = await brain({
        messages: [
          { role: 'system', content: `You are a workshop facilitator. Given a topic, suggest 6-10 brainstorm sticky-note bullet points. Output ONLY JSON: {"stickies":["text1","text2","..."]}. Each text ≤ 120 chars. Use only the topic provided.` },
          { role: 'user', content: `Topic: ${prompt}\nFormat: ${kind}` },
        ],
        temperature: 0.5, maxTokens: 800,
      });
      const text = String(r?.content || r?.text || '').trim();
      const parsed = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      if (Array.isArray(parsed.stickies)) {
        const colors = ['#fef08a', '#fbcfe8', '#bae6fd', '#bbf7d0', '#fed7aa', '#d1d5db'];
        const enhanced = parsed.stickies.slice(0, 12).map((t, i) => ({
          id: `gen_${Date.now().toString(36)}_${i}`,
          kind: 'sticky',
          x: (i % 4) * 200,
          y: Math.floor(i / 4) * 160,
          w: 180, h: 120,
          color: colors[i % colors.length],
          text: String(t).slice(0, 120),
        }));
        // Replace deterministic stickies with brain output; keep any frames from deterministic.
        const frames = base.elements.filter(e => e.kind === 'rect');
        return { ok: true, result: { scene: { elements: [...frames, ...enhanced], appState: { kind, generatedFrom: prompt } }, kind, source: 'brain' } };
      }
    } catch (_e) { /* best-effort: ignore */ }
    return { ok: true, result: { scene: base, kind, source: 'deterministic_after_brain_error' } };
  });

  // ── Comments per element ─────────────────────────────────────

  registerLensAction("whiteboard", "comments-list", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const elementId = params.elementId ? String(params.elementId) : null;
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const cBucket = ensureCommentsBucket(s);
    // Comments are stored per-board (not per-viewer) so they're shared.
    if (!cBucket.has(boardId)) cBucket.set(boardId, new Map());
    const elementMap = cBucket.get(boardId);
    if (elementId) {
      return { ok: true, result: { comments: elementMap.get(elementId) || [] } };
    }
    const all = {};
    for (const [eid, list] of elementMap) all[eid] = list;
    return { ok: true, result: { comments: all } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("whiteboard", "comments-add", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const elementId = String(params.elementId || "");
    const body = String(params.body || "").trim();
    if (!boardId || !elementId || !body) return { ok: false, error: "boardId + elementId + body required" };
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const wbRefusal = wbWriteRefusal(lookup); if (wbRefusal) return wbRefusal;
    const cBucket = ensureCommentsBucket(s);
    if (!cBucket.has(boardId)) cBucket.set(boardId, new Map());
    const elementMap = cBucket.get(boardId);
    if (!elementMap.has(elementId)) elementMap.set(elementId, []);
    const comment = {
      id: nextWbId('cmt'),
      boardId, elementId,
      authorId: userId,
      authorName: wbActorName(ctx, userId),
      body,
      createdAt: nowIsoWb(),
      resolved: false,
    };
    elementMap.get(elementId).push(comment);
    saveWhiteboardState();
    return { ok: true, result: { comment } };
  });

  registerLensAction("whiteboard", "comments-resolve", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const id = String(params.id || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const wbRefusal = wbWriteRefusal(lookup); if (wbRefusal) return wbRefusal;
    const cBucket = ensureCommentsBucket(s);
    const elementMap = cBucket.get(boardId);
    if (!elementMap) return { ok: false, error: "comment not found" };
    for (const list of elementMap.values()) {
      const c = list.find(x => x.id === id);
      if (c) { c.resolved = true; c.resolvedAt = nowIsoWb(); saveWhiteboardState(); return { ok: true, result: { comment: c } }; }
    }
    return { ok: false, error: "comment not found" };
  });

  registerLensAction("whiteboard", "comments-delete", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const id = String(params.id || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const cBucket = ensureCommentsBucket(s);
    const elementMap = cBucket.get(boardId);
    if (!elementMap) return { ok: false, error: "comment not found" };
    for (const list of elementMap.values()) {
      const i = list.findIndex(x => x.id === id);
      if (i >= 0) {
        if (list[i].authorId !== userId) return { ok: false, error: "only author can delete" };
        list.splice(i, 1);
        saveWhiteboardState();
        return { ok: true, result: { deleted: true } };
      }
    }
    return { ok: false, error: "comment not found" };
  });

  // ── Export ────────────────────────────────────────────────────

  registerLensAction("whiteboard", "board-export-json", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const cBucket = ensureCommentsBucket(s);
    const elementMap = cBucket.get(boardId) || new Map();
    const commentsObj = {};
    for (const [eid, list] of elementMap) commentsObj[eid] = list;
    return {
      ok: true,
      result: {
        export: {
          format: 'concord-whiteboard/v1',
          board: {
            id: lookup.board.id,
            title: lookup.board.title,
            scene: lookup.board.scene,
            createdAt: lookup.board.createdAt,
            updatedAt: lookup.board.updatedAt,
          },
          comments: commentsObj,
          exportedAt: nowIsoWb(),
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══════════════════════════════════════════════════════════════
  //  2026 parity backlog — CRDT ops, raster export, frames,
  //  connectors, embeds, presentation mode, reactions / live cursors.
  // ═══════════════════════════════════════════════════════════════

  // ── [M] Live CRDT/OT multiplayer — operation log ──────────────
  //
  // Instead of clobbering with full-scene snapshots, every edit is an
  // append-only operation against a board. Each op carries a Lamport
  // clock (monotonically increasing per board, bumped past any
  // remote clock the client has seen). `ops-since` lets a client pull
  // only what it is missing; `ops-apply` folds an op into the
  // authoritative scene with last-writer-wins-per-element semantics
  // keyed on (elementId, clock) so concurrent edits to *different*
  // elements never conflict and edits to the *same* element resolve
  // deterministically by the higher clock. This is a real OT/CRDT
  // substrate, not a snapshot broadcast.

  function ensureOpsBucket(s) {
    if (!s.opLog) s.opLog = new Map();   // boardId -> { clock, ops: [] }
    return s.opLog;
  }

  // Fold an op array onto a starting element array, LWW per element.
  function foldOps(elements, ops) {
    const byId = new Map(elements.map(e => [e.id, { el: e, clock: 0 }]));
    for (const op of ops) {
      if (op.type === 'add' || op.type === 'update') {
        if (!op.element || !op.element.id) continue;
        const prev = byId.get(op.element.id);
        if (!prev || op.clock >= prev.clock) {
          byId.set(op.element.id, { el: op.element, clock: op.clock });
        }
      } else if (op.type === 'delete') {
        const prev = byId.get(op.elementId);
        if (prev && op.clock >= prev.clock) byId.delete(op.elementId);
        else if (!prev) byId.set(op.elementId, { el: null, clock: op.clock, tombstone: true });
      }
    }
    return Array.from(byId.values()).filter(v => v.el !== null && !v.tombstone).map(v => v.el);
  }

  // DET-C dead-event-listener sweep (batch 9) — RESOLVED (follow-up pass).
  // 'ops-apply'/'ops-since' below implement a genuine, tested, fine-grained
  // operational-transform-style collab protocol (per-element add/update/
  // delete ops with a monotonic clock + compaction). It previously had zero
  // frontend caller — the collab hook only ever used the simpler full-scene
  // 'broadcast-scene' (-> 'whiteboard:scene-update') last-write-wins push.
  // Wired additively, not as a replacement: concord-frontend/hooks/
  // useWhiteboardCollab.ts now exposes `broadcastOps()` (POSTs to
  // 'ops-apply') and subscribes to 'whiteboard:ops', folding incoming ops
  // into `remoteScene` with the same LWW-per-element rule `foldOps` below
  // applies; concord-frontend/components/whiteboard/CollabBoardSection.tsx's
  // `onCanvasChange` diffs the shape array on every edit and calls
  // `broadcastOps` with the changed elements, alongside (not instead of) the
  // existing `broadcastScene` full-snapshot push. See
  // server/tests/whiteboard-domain-parity.test.js and
  // server/tests/depth/whiteboard-behavior.test.js for the backend contract
  // this wiring now actually exercises end-to-end.
  registerLensAction("whiteboard", "ops-apply", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const wbRefusal = wbWriteRefusal(lookup); if (wbRefusal) return wbRefusal;
    const ops = Array.isArray(params.ops) ? params.ops : [];
    if (ops.length === 0) return { ok: false, error: "ops array required" };
    const remoteClock = Number(params.knownClock) || 0;
    const log = ensureOpsBucket(s);
    if (!log.has(boardId)) log.set(boardId, { clock: 0, ops: [] });
    const entry = log.get(boardId);
    entry.clock = Math.max(entry.clock, remoteClock);
    const accepted = [];
    for (const raw of ops) {
      const type = raw.type;
      if (type !== 'add' && type !== 'update' && type !== 'delete') continue;
      if ((type === 'add' || type === 'update') && (!raw.element || !raw.element.id)) continue;
      if (type === 'delete' && !raw.elementId) continue;
      entry.clock += 1;
      const op = {
        clock: entry.clock,
        type,
        elementId: type === 'delete' ? String(raw.elementId) : String(raw.element.id),
        element: type === 'delete' ? null : raw.element,
        authorId: userId,
        ts: Date.now(),
      };
      entry.ops.push(op);
      accepted.push(op);
    }
    // Keep the op log bounded — once it gets long, compact it into the
    // scene and drop everything older than the last 500 ops.
    if (entry.ops.length > 1000) {
      const keep = entry.ops.slice(-500);
      const compacted = foldOps([], entry.ops.slice(0, -500));
      lookup.board.scene = { ...(lookup.board.scene || {}), elements: foldOps(compacted, []) };
      entry.ops = keep;
    }
    // Refold the authoritative scene from a clean base + all ops.
    lookup.board.scene = {
      ...(lookup.board.scene || { appState: {} }),
      elements: foldOps([], entry.ops),
    };
    lookup.board.updatedAt = nowIsoWb();
    saveWhiteboardState();
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`whiteboard:${boardId}`).emit("whiteboard:ops", {
        boardId, ops: accepted, clock: entry.clock, authorId: userId, ts: Date.now(),
      });
    } catch (_e) { /* realtime best-effort */ }
    return { ok: true, result: { boardId, clock: entry.clock, accepted: accepted.length, ops: accepted } };
  });

  registerLensAction("whiteboard", "ops-since", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const since = Number(params.sinceClock) || 0;
    const log = ensureOpsBucket(s);
    const entry = log.get(boardId);
    if (!entry) {
      // No op history — return the current scene as the baseline.
      return { ok: true, result: { boardId, clock: 0, ops: [], scene: lookup.board.scene || { elements: [] } } };
    }
    const ops = entry.ops.filter(o => o.clock > since);
    return { ok: true, result: { boardId, clock: entry.clock, ops, baselineNeeded: since === 0, scene: since === 0 ? lookup.board.scene : undefined } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [M] Raster export — PNG / SVG / PDF render plan ──────────
  //
  // The browser produces the final raster (Canvas.toDataURL / SVG
  // serialise), but the server computes the deterministic render plan:
  // tight content bounds, page tiling for very large boards, DPI
  // scaling, and a draw-order list. This makes the export identical
  // across clients and gives the PDF path real page geometry.

  registerLensAction("whiteboard", "export-raster-plan", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const format = ['png', 'svg', 'pdf'].includes(String(params.format).toLowerCase())
      ? String(params.format).toLowerCase() : 'png';
    const scale = Math.max(1, Math.min(4, Number(params.scale) || 2));
    const _pad = Number(params.padding);
    const padding = Math.max(0, Math.min(200, Number.isFinite(_pad) ? _pad : 40));
    const elements = Array.isArray(lookup.board.scene?.elements) ? lookup.board.scene.elements : [];
    if (elements.length === 0) {
      return { ok: true, result: { format, empty: true, message: "Board has no elements to export." } };
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const el of elements) {
      const x = Number(el.x) || 0, y = Number(el.y) || 0;
      const w = Number(el.w ?? el.width) || (el.kind === 'sticky' ? 120 : 40);
      const h = Number(el.h ?? el.height) || (el.kind === 'sticky' ? 80 : 30);
      if (Array.isArray(el.points) && el.points.length) {
        for (const p of el.points) {
          minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
        }
      } else {
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x + w); maxY = Math.max(maxY, y + h);
      }
    }
    const contentW = Math.round(maxX - minX);
    const contentH = Math.round(maxY - minY);
    const bounds = { x: Math.round(minX - padding), y: Math.round(minY - padding), width: contentW + padding * 2, height: contentH + padding * 2 };
    const pixelW = bounds.width * scale;
    const pixelH = bounds.height * scale;
    // PDF page tiling — A4 landscape at 96dpi is ~1123×794 board units.
    const pages = [];
    if (format === 'pdf') {
      const PAGE_W = 1123, PAGE_H = 794;
      const cols = Math.max(1, Math.ceil(bounds.width / PAGE_W));
      const rows = Math.max(1, Math.ceil(bounds.height / PAGE_H));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          pages.push({ index: r * cols + c, x: bounds.x + c * PAGE_W, y: bounds.y + r * PAGE_H, width: PAGE_W, height: PAGE_H });
        }
      }
    }
    // Draw order: frames/sections first (background), then everything else.
    const drawOrder = [...elements]
      .map((el, i) => ({ id: el.id || `el_${i}`, kind: el.kind || el.type || 'shape', layer: (el.kind === 'frame' || el.kind === 'section') ? 0 : 1, index: i }))
      .sort((a, b) => a.layer - b.layer || a.index - b.index);
    return {
      ok: true,
      result: {
        format, scale, bounds,
        pixelDimensions: { width: pixelW, height: pixelH },
        elementCount: elements.length,
        drawOrder,
        pages: format === 'pdf' ? pages : undefined,
        warnings: [
          pixelW > 16384 || pixelH > 16384 ? "Raster exceeds 16384px — browsers may cap; reduce scale or split." : null,
          format === 'pdf' && pages.length > 1 ? `Board spans ${pages.length} PDF pages.` : null,
        ].filter(Boolean),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [S] Frames / sections ────────────────────────────────────
  //
  // A frame is a named rectangular region. Elements whose centre falls
  // inside a frame's bounds are considered members. Frames give large
  // boards structure and back the presentation mode below.

  function ensureFramesBucket(s) {
    if (!s.frames) s.frames = new Map(); // boardId -> Map<frameId, frame>
    return s.frames;
  }

  function frameMembers(scene, frame) {
    const elements = Array.isArray(scene?.elements) ? scene.elements : [];
    const out = [];
    for (const el of elements) {
      const x = Number(el.x) || 0, y = Number(el.y) || 0;
      const w = Number(el.w ?? el.width) || 0;
      const h = Number(el.h ?? el.height) || 0;
      const cx = x + w / 2, cy = y + h / 2;
      if (cx >= frame.x && cx <= frame.x + frame.w && cy >= frame.y && cy <= frame.y + frame.h) {
        out.push(el.id);
      }
    }
    return out;
  }

  registerLensAction("whiteboard", "frame-create", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const label = String(params.label || "Frame").slice(0, 60);
    const x = Number(params.x) || 0, y = Number(params.y) || 0;
    const w = Math.max(40, Number(params.w) || 600);
    const h = Math.max(40, Number(params.h) || 400);
    const fb = ensureFramesBucket(s);
    if (!fb.has(boardId)) fb.set(boardId, new Map());
    const frame = {
      id: nextWbId('frame'), boardId, label, x, y, w, h,
      order: fb.get(boardId).size,
      createdAt: nowIsoWb(),
    };
    fb.get(boardId).set(frame.id, frame);
    saveWhiteboardState();
    return { ok: true, result: { frame: { ...frame, memberIds: frameMembers(lookup.board.scene, frame) } } };
  });

  registerLensAction("whiteboard", "frame-list", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const fb = ensureFramesBucket(s);
    const map = fb.get(boardId);
    const frames = map
      ? Array.from(map.values()).sort((a, b) => a.order - b.order)
        .map(f => ({ ...f, memberIds: frameMembers(lookup.board.scene, f) }))
      : [];
    return { ok: true, result: { frames } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("whiteboard", "frame-update", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const fb = ensureFramesBucket(s);
    const map = fb.get(boardId);
    const frame = map?.get(String(params.id || ""));
    if (!frame) return { ok: false, error: "frame not found" };
    if (params.label !== undefined) frame.label = String(params.label).slice(0, 60);
    if (params.x !== undefined) frame.x = Number(params.x) || 0;
    if (params.y !== undefined) frame.y = Number(params.y) || 0;
    if (params.w !== undefined) frame.w = Math.max(40, Number(params.w) || frame.w);
    if (params.h !== undefined) frame.h = Math.max(40, Number(params.h) || frame.h);
    if (params.order !== undefined) frame.order = Number(params.order) || 0;
    saveWhiteboardState();
    return { ok: true, result: { frame: { ...frame, memberIds: frameMembers(lookup.board.scene, frame) } } };
  });

  registerLensAction("whiteboard", "frame-delete", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const fb = ensureFramesBucket(s);
    const map = fb.get(boardId);
    const id = String(params.id || "");
    if (!map || !map.has(id)) return { ok: false, error: "frame not found" };
    map.delete(id);
    saveWhiteboardState();
    return { ok: true, result: { deleted: id } };
  });

  // ── [S] Connectors / arrows between shapes with auto-routing ──
  //
  // A connector binds two element ids. Routing computes anchor points
  // on the nearest edges of the bound shapes and an orthogonal
  // (Manhattan) waypoint path so the arrow elbows cleanly instead of
  // cutting through geometry — the Miro/FigJam auto-route behaviour.

  function ensureConnectorsBucket(s) {
    if (!s.connectors) s.connectors = new Map(); // boardId -> Map<id, connector>
    return s.connectors;
  }

  function shapeBox(el) {
    const x = Number(el.x) || 0, y = Number(el.y) || 0;
    const w = Number(el.w ?? el.width) || (el.kind === 'sticky' ? 120 : 40);
    const h = Number(el.h ?? el.height) || (el.kind === 'sticky' ? 80 : 30);
    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
  }

  // Pick the edge anchor on `a` facing `b`, and route an orthogonal path.
  function routeConnector(a, b) {
    const dx = b.cx - a.cx, dy = b.cy - a.cy;
    let start, end;
    if (Math.abs(dx) >= Math.abs(dy)) {
      start = { x: dx >= 0 ? a.x + a.w : a.x, y: a.cy };
      end   = { x: dx >= 0 ? b.x : b.x + b.w, y: b.cy };
    } else {
      start = { x: a.cx, y: dy >= 0 ? a.y + a.h : a.y };
      end   = { x: b.cx, y: dy >= 0 ? b.y : b.y + b.h };
    }
    // Orthogonal waypoints — mid-point elbow.
    const waypoints = [start];
    if (start.x !== end.x && start.y !== end.y) {
      if (Math.abs(dx) >= Math.abs(dy)) {
        const midX = (start.x + end.x) / 2;
        waypoints.push({ x: midX, y: start.y }, { x: midX, y: end.y });
      } else {
        const midY = (start.y + end.y) / 2;
        waypoints.push({ x: start.x, y: midY }, { x: end.x, y: midY });
      }
    }
    waypoints.push(end);
    const length = waypoints.reduce((sum, p, i) => i === 0 ? 0 : sum + Math.abs(p.x - waypoints[i - 1].x) + Math.abs(p.y - waypoints[i - 1].y), 0);
    return { start, end, waypoints, length: Math.round(length) };
  }

  function resolveConnectorRoute(scene, conn) {
    const elements = Array.isArray(scene?.elements) ? scene.elements : [];
    const a = elements.find(e => e.id === conn.fromId);
    const b = elements.find(e => e.id === conn.toId);
    if (!a || !b) return { ...conn, route: null, unresolved: true };
    return { ...conn, route: routeConnector(shapeBox(a), shapeBox(b)), unresolved: false };
  }

  registerLensAction("whiteboard", "connector-create", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const fromId = String(params.fromId || "");
    const toId = String(params.toId || "");
    if (!fromId || !toId) return { ok: false, error: "fromId and toId required" };
    if (fromId === toId) return { ok: false, error: "connector cannot bind a shape to itself" };
    const elements = Array.isArray(lookup.board.scene?.elements) ? lookup.board.scene.elements : [];
    if (!elements.some(e => e.id === fromId)) return { ok: false, error: "fromId not on board" };
    if (!elements.some(e => e.id === toId)) return { ok: false, error: "toId not on board" };
    const cb = ensureConnectorsBucket(s);
    if (!cb.has(boardId)) cb.set(boardId, new Map());
    const connector = {
      id: nextWbId('conn'), boardId, fromId, toId,
      label: String(params.label || "").slice(0, 60),
      style: ['arrow', 'line', 'dashed'].includes(params.style) ? params.style : 'arrow',
      color: typeof params.color === 'string' ? params.color.slice(0, 24) : '#7dd3fc',
      createdAt: nowIsoWb(),
    };
    cb.get(boardId).set(connector.id, connector);
    saveWhiteboardState();
    return { ok: true, result: { connector: resolveConnectorRoute(lookup.board.scene, connector) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("whiteboard", "connector-list", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const cb = ensureConnectorsBucket(s);
    const map = cb.get(boardId);
    const connectors = map
      ? Array.from(map.values()).map(c => resolveConnectorRoute(lookup.board.scene, c))
      : [];
    return { ok: true, result: { connectors } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("whiteboard", "connector-delete", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const cb = ensureConnectorsBucket(s);
    const map = cb.get(boardId);
    const id = String(params.id || "");
    if (!map || !map.has(id)) return { ok: false, error: "connector not found" };
    map.delete(id);
    saveWhiteboardState();
    return { ok: true, result: { deleted: id } };
  });

  // ── [M] Embeds — images, links, documents, video on the canvas ──
  //
  // An embed is a positioned canvas object pointing at external
  // content. Link embeds are enriched with title/description from the
  // page itself (free, keyless oEmbed-style fetch); image / video /
  // document embeds carry the source URL and dimensions. Embeds live
  // alongside scene elements but are tracked separately so the canvas
  // can render them with the right widget.

  function ensureEmbedsBucket(s) {
    if (!s.embeds) s.embeds = new Map(); // boardId -> Map<id, embed>
    return s.embeds;
  }

  function classifyEmbedUrl(url) {
    const u = url.toLowerCase();
    if (/\.(png|jpe?g|gif|webp|svg)(\?|$)/.test(u)) return 'image';
    if (/\.(mp4|webm|mov)(\?|$)/.test(u) || /youtube\.com|youtu\.be|vimeo\.com/.test(u)) return 'video';
    if (/\.(pdf|docx?|xlsx?|pptx?|csv)(\?|$)/.test(u)) return 'document';
    return 'link';
  }

  registerLensAction("whiteboard", "embed-add", async (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const url = String(params.url || "").trim();
    if (!url) return { ok: false, error: "url required" };
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: "url must be http(s)" };
    const kind = ['image', 'video', 'document', 'link'].includes(params.kind)
      ? params.kind : classifyEmbedUrl(url);
    const embed = {
      id: nextWbId('embed'), boardId, url, kind,
      title: String(params.title || "").slice(0, 200),
      description: "",
      x: Number(params.x) || 0,
      y: Number(params.y) || 0,
      w: Math.max(40, Number(params.w) || (kind === 'video' ? 320 : kind === 'image' ? 240 : 280)),
      h: Math.max(40, Number(params.h) || (kind === 'video' ? 180 : kind === 'image' ? 180 : 120)),
      addedBy: userId,
      createdAt: nowIsoWb(),
    };
    // Enrich link embeds with page metadata (free, keyless).
    if (kind === 'link' && !embed.title) {
      try {
        const { cachedFetchJson } = await import("../lib/external-fetch.js");
        const meta = await cachedFetchJson(
          `https://api.microlink.io/?url=${encodeURIComponent(url)}`,
          { ttlMs: 6 * 60 * 60 * 1000 },
        );
        const data = meta?.data || {};
        if (data.title) embed.title = String(data.title).slice(0, 200);
        if (data.description) embed.description = String(data.description).slice(0, 400);
        if (data.image?.url) embed.previewImage = String(data.image.url);
      } catch (_e) { /* enrichment is best-effort */ }
    }
    if (!embed.title) embed.title = url;
    const eb = ensureEmbedsBucket(s);
    if (!eb.has(boardId)) eb.set(boardId, new Map());
    eb.get(boardId).set(embed.id, embed);
    saveWhiteboardState();
    return { ok: true, result: { embed } };
  });

  registerLensAction("whiteboard", "embed-list", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const eb = ensureEmbedsBucket(s);
    const map = eb.get(boardId);
    const embeds = map ? Array.from(map.values()) : [];
    return { ok: true, result: { embeds } };
  });

  registerLensAction("whiteboard", "embed-update", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const eb = ensureEmbedsBucket(s);
    const embed = eb.get(boardId)?.get(String(params.id || ""));
    if (!embed) return { ok: false, error: "embed not found" };
    if (params.x !== undefined) embed.x = Number(params.x) || 0;
    if (params.y !== undefined) embed.y = Number(params.y) || 0;
    if (params.w !== undefined) embed.w = Math.max(40, Number(params.w) || embed.w);
    if (params.h !== undefined) embed.h = Math.max(40, Number(params.h) || embed.h);
    if (params.title !== undefined) embed.title = String(params.title).slice(0, 200);
    saveWhiteboardState();
    return { ok: true, result: { embed } };
  });

  registerLensAction("whiteboard", "embed-delete", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const eb = ensureEmbedsBucket(s);
    const map = eb.get(boardId);
    const id = String(params.id || "");
    if (!map || !map.has(id)) return { ok: false, error: "embed not found" };
    map.delete(id);
    saveWhiteboardState();
    return { ok: true, result: { deleted: id } };
  });

  // ── [S] Presentation mode — step through frames as slides ─────
  //
  // Builds an ordered slide deck from the board's frames. Each slide
  // captures a frame's bounds (the camera target) plus its current
  // members, so the front-end can pan/zoom to each frame in turn.

  registerLensAction("whiteboard", "presentation-build", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const fb = ensureFramesBucket(s);
    const map = fb.get(boardId);
    if (!map || map.size === 0) {
      return { ok: true, result: { slides: [], slideCount: 0, message: "No frames yet — add frames to build a presentation." } };
    }
    const frames = Array.from(map.values()).sort((a, b) => a.order - b.order);
    const slides = frames.map((f, i) => ({
      index: i,
      frameId: f.id,
      title: f.label,
      camera: { x: f.x, y: f.y, width: f.w, height: f.h },
      memberIds: frameMembers(lookup.board.scene, f),
    }));
    return { ok: true, result: { boardId, slides, slideCount: slides.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [S] Reactions / live cursors with name labels ────────────
  //
  // Reactions are ephemeral emoji bursts pinned to a board position;
  // a presence ping records a participant's named cursor. Both are
  // realtime-broadcast and stored only briefly (presence is wiped on
  // a TTL so stale cursors disappear).

  function ensurePresenceBucket(s) {
    if (!s.presence) s.presence = new Map(); // boardId -> Map<userId, presence>
    return s.presence;
  }
  const REACTION_EMOJI = ['👍', '❤️', '🎉', '🔥', '😂', '👀', '💡', '✅', '❓', '🚀'];

  registerLensAction("whiteboard", "reaction-send", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const emoji = String(params.emoji || "");
    if (!REACTION_EMOJI.includes(emoji)) return { ok: false, error: "unsupported emoji" };
    const x = Number(params.x);
    const y = Number(params.y);
    if (!isFinite(x) || !isFinite(y)) return { ok: false, error: "x, y required" };
    const reaction = {
      id: nextWbId('rxn'), boardId, emoji, x, y,
      authorId: userId,
      authorName: wbActorName(ctx, userId),
      ts: Date.now(),
    };
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`whiteboard:${boardId}`).emit("whiteboard:reaction", reaction);
    } catch (_e) { /* best effort */ }
    return { ok: true, result: { reaction, palette: REACTION_EMOJI } };
  });

  registerLensAction("whiteboard", "presence-ping", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const x = Number(params.x);
    const y = Number(params.y);
    if (!isFinite(x) || !isFinite(y)) return { ok: false, error: "x, y required" };
    const pb = ensurePresenceBucket(s);
    if (!pb.has(boardId)) pb.set(boardId, new Map());
    const presence = {
      userId,
      name: wbActorName(ctx, userId).slice(0, 40),
      color: typeof params.color === 'string' ? params.color.slice(0, 24) : '#7dd3fc',
      x, y,
      updatedAt: Date.now(),
    };
    pb.get(boardId).set(userId, presence);
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`whiteboard:${boardId}`).emit("whiteboard:presence", { boardId, ...presence });
    } catch (_e) { /* best effort */ }
    return { ok: true, result: { presence } };
  });

  registerLensAction("whiteboard", "presence-list", (ctx, _a, params = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boardId = String(params.boardId || "");
    const lookup = findBoardForUser(s, userId, boardId);
    if (!lookup) return { ok: false, error: "board not found" };
    const pb = ensurePresenceBucket(s);
    const map = pb.get(boardId);
    const TTL = 30_000; // 30s — stale cursors disappear.
    const now = Date.now();
    const active = [];
    if (map) {
      for (const [uid2, p] of map) {
        if (now - p.updatedAt > TTL) { map.delete(uid2); continue; }
        active.push(p);
      }
    }
    return { ok: true, result: { boardId, participants: active, selfId: userId } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Workspace summary ────────────────────────────────────────

  registerLensAction("whiteboard", "workspace-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const boards = s.boards.get(userId);
    // S9: counts describe the live workspace — trashed boards (S2) are
    // excluded, and stickies are counted in BOTH element models
    // (Collab kind 'sticky', sketch type 'notecard').
    const liveBoards = boards ? [...boards.values()].filter((b) => !b.deletedAt) : [];
    const boardCount = liveBoards.length;
    let elementCount = 0;
    let stickyCount = 0;
    for (const b of liveBoards) {
      const els = Array.isArray(b.scene?.elements) ? b.scene.elements : [];
      elementCount += els.length;
      stickyCount += els.filter((el) => el.kind === 'sticky' || el.type === 'notecard').length;
    }
    let sharedCount = 0;
    for (const board of s.sharedBoards.values()) {
      if (board.ownerId === userId || wbParticipants(board).has(userId)) sharedCount++;
    }
    const cBucket = ensureCommentsBucket(s);
    let openCommentCount = 0;
    // (The bucket is keyed by boardId — every comments-* macro reads
    // and writes it that way; only live boards' comments count here.)
    for (const b of liveBoards) {
      const elementMap = cBucket.get(b.id);
      if (elementMap) for (const list of elementMap.values()) openCommentCount += list.filter(c => !c.resolved).length;
    }
    return {
      ok: true,
      result: {
        boardCount,
        elementCount,
        stickyCount,
        sharedCount,
        openCommentCount,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Content-engine bridge: publish a board as a building-interior blueprint ──
  //
  // Flow:
  //   1. Player composes a CRDT canvas — shapes positioned with x/y/w/h.
  //   2. Client picks an archetype (tavern/archive/forge/market/tower)
  //      and submits the board (snapshot of `scene.elements`) plus an
  //      optional rasterised SVG preview.
  //   3. Macro serialises the board to a deterministic blueprint JSON
  //      (decor[] with kind/x/y/w/h/rotation/color/label) and writes
  //      it to disk. Optional SVG preview lives alongside.
  //   4. Registers in evo_assets with kind='blueprint', source='authored',
  //      sourceId='blueprint:<archetype>:<userId>:<boardId>'.
  //   5. procedural-buildings.ts#attachInteriorDecor queries evo_assets
  //      ranked by evolution_score; winning blueprint overrides the
  //      built-in procedural decor. Marketplace canon picks winners.
  //
  // Auth required. Idempotent on (source, sourceId).
  registerLensAction("whiteboard", "publish-as-blueprint", async (ctx, _a, params = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, error: "db unavailable" };
    const userId = wbActor(ctx);
    if (!userId || userId === "anon") {
      return { ok: false, error: "authentication required to publish a blueprint" };
    }
    const archetype = String(params.archetype || "").toLowerCase();
    if (!BLUEPRINT_ARCHETYPES.has(archetype)) {
      return { ok: false, error: `archetype must be one of: ${[...BLUEPRINT_ARCHETYPES].join(", ")}` };
    }
    const snapshotFormat = String(params.snapshotFormat || "json-snap").toLowerCase();
    if (!SNAPSHOT_FORMATS.has(snapshotFormat)) {
      return { ok: false, error: `snapshotFormat must be one of: ${[...SNAPSHOT_FORMATS].join(", ")}` };
    }
    const boardId = params.boardId ? String(params.boardId).slice(0, 64) : null;
    if (!boardId) return { ok: false, error: "boardId required" };
    // Second half of the traversal guard. `board-save` now rejects unsafe ids
    // at creation, but this handler must not DEPEND on that: boards persisted
    // before the fix, or reached by any future write path, would otherwise
    // still flow into a filename here. A length cap is not a path check.
    if (!isSafePathSegment(boardId, { maxLength: 64 })) {
      return { ok: false, error: "boardId must contain only letters, digits, '.', '_' or '-'" };
    }

    // Locate the board in user state
    const s = getWhiteboardState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const board = s.boards?.get(userId)?.get(boardId);
    if (!board) return { ok: false, error: "board not found" };

    // Always serialise to deterministic JSON; optional SVG raster is a
    // companion preview.
    const blueprint = serialiseBoardToBlueprintJson(board.scene, params.themeOverrides);
    const jsonBuf = Buffer.from(JSON.stringify(blueprint, null, 2));
    if (jsonBuf.length > BLUEPRINT_MAX_BYTES) {
      return { ok: false, error: `blueprint JSON exceeds ${BLUEPRINT_MAX_BYTES / 1024 / 1024} MB` };
    }

    let svgBuf = null;
    if (snapshotFormat === "svg-raster") {
      const svg = decodeSvgDataUrl(params.svgDataUrl);
      if (!svg) {
        return { ok: false, error: "svgDataUrl must be a base64 data:image/svg+xml URL (≤5 MB)" };
      }
      svgBuf = svg.buf;
    }

    const sourceId = `blueprint:${archetype}:${userId}:${boardId}`;
    const dir = path.join(LENS_BLUEPRINT_ROOT, archetype, userId);
    const jsonName = `${boardId}.blueprint.json`;
    const svgName  = `${boardId}.preview.svg`;
    const jsonPath = path.join(dir, jsonName);
    const svgPath  = path.join(dir, svgName);

    // Third layer, and the only one that is structural rather than
    // input-shaped: verify the RESOLVED targets actually land inside the
    // blueprint root. `path.join` does not contain — `path.join(root, "../x")`
    // resolves outside it — so this catches any future path component
    // (archetype, userId, a new suffix) that stops being safe without anyone
    // remembering to re-check it here.
    for (const p of [jsonPath, svgPath]) {
      if (!isWithinRoot(LENS_BLUEPRINT_ROOT, p)) {
        return { ok: false, error: "resolved blueprint path escapes the blueprint root" };
      }
    }

    try {
      // Async fs — blueprint JSON + ≤5 MB SVG writes must not block the event loop.
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(jsonPath, jsonBuf);
      if (svgBuf) await fsp.writeFile(svgPath, svgBuf);
    } catch (err) {
      return { ok: false, error: `failed to write blueprint files: ${err?.message || err}` };
    }

    let assetResult;
    try {
      assetResult = registerAsset(db, {
        kind: "blueprint",
        source: "authored",
        sourceId,
        localPath: jsonPath,
        category: `interior:${archetype}`,
        tags: ["whiteboard", "blueprint", archetype, `creator:${userId}`, `board:${boardId}`],
        qualityLevel: 1,
      });
    } catch (err) {
      await fsp.unlink(jsonPath).catch(() => { /* idempotent */ });
      if (svgBuf) await fsp.unlink(svgPath).catch(() => { /* idempotent */ });
      return { ok: false, error: `failed to register blueprint: ${err?.message || err}` };
    }

    return {
      ok: true,
      result: {
        assetId: assetResult.id,
        created: assetResult.created,
        sourceId,
        archetype,
        boardId,
        elementCount: blueprint.elementCount,
        previewIncluded: !!svgBuf,
        resolveUrl: `/api/evo-asset/resolve?source=authored&sourceId=${encodeURIComponent(sourceId)}`,
      },
    };
  });

  // Coverage indicator: which archetypes does this player's portfolio
  // currently cover? Used by the publish dialog to show a "you've
  // published 2/5 interiors" badge.
  registerLensAction("whiteboard", "published-blueprint-coverage", (ctx, _a, _params = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, error: "db unavailable" };
    const userId = wbActor(ctx);
    if (!userId || userId === "anon") {
      return { ok: false, error: "authentication required" };
    }
    const archetypes = {};
    for (const a of BLUEPRINT_ARCHETYPES) {
      const row = db.prepare(`
        SELECT id, quality_level, evolution_score
        FROM evo_assets
        WHERE source = 'authored'
          AND kind = 'blueprint'
          AND category = ?
          AND source_id LIKE ?
          AND archived_at IS NULL
        ORDER BY evolution_score DESC, rowid DESC
        LIMIT 1
      `).get(`interior:${a}`, `blueprint:${a}:${userId}:%`);
      archetypes[a] = row
        ? { assetId: row.id, qualityLevel: row.quality_level, evolutionScore: row.evolution_score }
        : null;
    }
    return { ok: true, result: { userId, archetypes } };
  });
  // ═══════════════════════════════════════════════════════════════
  //  The Glass Wall (approved look 2026-12-22) — glass-* macros over
  //  the existing boards/sharedBoards substrate. Explicit save only;
  //  dots appear only when a vote is recorded; winner is the unique
  //  tally maximum; presence is real TTL pings, aggregate only.
  // ═══════════════════════════════════════════════════════════════
  const GLASS_KINDS = ["sticky", "shape", "rectangle", "ellipse", "diamond", "text", "frame"];
  const GLASS_COLORS = ["yellow", "blue", "pink", "green", "white", "grey"];
  // Pen strokes drawn on the glass ("ink"): a box on the canvas and the
  // stroke's points relative to that box, in one of four ink colours.
  // Ink carries no words, so it is never a vote option or a card.
  const GLASS_INK_COLORS = ["graphite", "teal", "coral", "blue"];
  const GLASS_INK_MAX_POINTS = 2000;
  function glassInkCheck(el) {
    const x = Number(el.x), y = Number(el.y), w = Number(el.w), h = Number(el.h);
    if (![x, y, w, h].every(Number.isFinite) || x < -2000 || x > 4000 || y < -2000 || y > 4000 || w < 1 || w > 4000 || h < 1 || h > 4000) {
      return { error: "Pen stroke position/size is out of range — nothing was saved." };
    }
    if (!Array.isArray(el.points) || el.points.length < 2) return { error: "A pen stroke needs at least two points — nothing was saved." };
    if (el.points.length > GLASS_INK_MAX_POINTS) return { error: `A pen stroke holds at most ${GLASS_INK_MAX_POINTS} points — refused rather than thinned; nothing was saved.` };
    const points = [];
    for (const pt of el.points) {
      if (!Array.isArray(pt) || pt.length !== 2) return { error: "Every pen point must be [x, y] — nothing was saved." };
      const px = Number(pt[0]), py = Number(pt[1]);
      if (!Number.isFinite(px) || !Number.isFinite(py) || px < -1 || py < -1 || px > w + 1 || py > h + 1) {
        return { error: "A pen point lies outside its stroke's box — nothing was saved." };
      }
      points.push([Math.round(px * 10) / 10, Math.round(py * 10) / 10]);
    }
    const color = el.color == null ? "graphite" : el.color;
    if (!GLASS_INK_COLORS.includes(color)) return { error: `Unknown ink colour "${String(color)}" — nothing was saved.` };
    return { value: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), color, points } };
  }
  const GLASS_NOTE = "Dots appear only when a vote is recorded. Edits save on their own a few seconds after you stop.";
  function glassStore(s) {
    if (!s.glassBoards) s.glassBoards = new Map(); // boardId -> {versions,comments,votes,timer,receipts}
    return s.glassBoards;
  }
  function glassRec(s, boardId) {
    const store = glassStore(s);
    if (!store.has(boardId)) store.set(boardId, { versions: [], comments: [], votes: {}, timer: null, receipts: { cards: {}, calendar: [] } });
    const rec = store.get(boardId);
    if (!Array.isArray(rec.versions)) rec.versions = [];
    if (!Array.isArray(rec.comments)) rec.comments = [];
    if (!rec.votes || typeof rec.votes !== "object") rec.votes = {};
    if (!rec.receipts) rec.receipts = { cards: {}, calendar: [] };
    if (!rec.receipts.cards) rec.receipts.cards = {};
    if (!Array.isArray(rec.receipts.calendar)) rec.receipts.calendar = [];
    return rec;
  }
  function glassClean(v, max = 200) { return String(v ?? "").trim().slice(0, max); }
  // Strict string field: non-strings and over-long values refuse —
  // never coerced to "[object Object]", never silently truncated.
  function glassStr(v, max, label, required = false) {
    if (v == null) return required ? { error: `${label} required — nothing was changed.` } : { value: "" };
    if (typeof v !== "string") return { error: `${label} must be text — nothing was changed.` };
    const value = v.trim();
    if (value.length > max) return { error: `${label} is over ${max} characters — refused rather than truncated; nothing was changed.` };
    if (required && !value) return { error: `${label} required — nothing was changed.` };
    return { value };
  }
  // An element the Glass Wall cannot represent losslessly (stroke
  // points, connector endpoints, blank legacy sticky, unknown kind or
  // extra geometry) is legacy-preserved: shown read-only, carried
  // through every glass save/version/export byte-for-byte untouched.
  const GLASS_EL_KEYS = new Set(["id", "kind", "type", "lane", "text", "label", "x", "y", "w", "h", "width", "height", "color"]);
  const GLASS_INK_KEYS = new Set(["id", "kind", "lane", "text", "x", "y", "w", "h", "color", "points"]);
  function glassIsLegacy(el) {
    if (!el || typeof el !== "object" || Array.isArray(el)) return true;
    if (el.kind === "ink") {
      // A Glass Wall pen stroke is editable glass, not a legacy stroke.
      if (Object.keys(el).some((k) => !GLASS_INK_KEYS.has(k))) return true;
      if (typeof el.id !== "string" || !/^[A-Za-z0-9._-]+$/.test(el.id)) return true;
      if (el.lane != null && el.lane !== "sketch" && el.lane !== "clean") return true;
      return !!glassInkCheck(el).error;
    }
    if (Object.keys(el).some((k) => !GLASS_EL_KEYS.has(k))) return true;
    const kindRaw = typeof (el.kind || el.type) === "string" ? String(el.kind || el.type).toLowerCase() : "";
    if (kindRaw !== "notecard" && !GLASS_KINDS.includes(kindRaw)) return true;
    const text = el.text ?? el.label;
    if (typeof text !== "string" || !text.trim() || text.trim().length > 500) return true;
    if (el.lane != null && el.lane !== "sketch" && el.lane !== "clean") return true;
    if (el.color != null && !GLASS_COLORS.includes(el.color)) return true;
    if (typeof el.id !== "string" || !/^[A-Za-z0-9._-]+$/.test(el.id)) return true;
    const x = Number(el.x), y = Number(el.y), w = Number(el.w ?? el.width), h = Number(el.h ?? el.height);
    if (![x, y, w, h].every(Number.isFinite) || x < -2000 || x > 4000 || y < -2000 || y > 4000 || w < 40 || w > 1200 || h < 30 || h > 1200) return true;
    return false;
  }
  function glassRawElements(board) { return Array.isArray(board?.scene?.elements) ? board.scene.elements : []; }
  // Legacy flags in board context: a duplicate-id occurrence after the
  // first is also legacy-preserved (the glass save set cannot hold two
  // elements under one id losslessly). View ids are unique: id-less,
  // invalid-id or duplicate legacy elements get a stable synthetic
  // view id (legacy_el_<position>) that never collides with a real
  // element id, so the detail payload the UI sends back on rename/save
  // is recognised and dropped as placeholders, originals untouched.
  function glassLegacyInfo(board) {
    const raw = glassRawElements(board);
    const rawIds = new Set(raw.map((el) => (typeof el?.id === "string" ? el.id : null)).filter(Boolean));
    const seen = new Set(); const assigned = new Set();
    return raw.map((el, i) => {
      const rawId = typeof el?.id === "string" && el.id ? el.id : null;
      const duplicate = !!rawId && seen.has(rawId);
      if (rawId) seen.add(rawId);
      const legacy = glassIsLegacy(el) || duplicate;
      let viewId = rawId;
      if (!viewId || duplicate || !/^[A-Za-z0-9._-]+$/.test(viewId)) {
        viewId = `legacy_el_${i + 1}`;
        while (rawIds.has(viewId) || assigned.has(viewId)) viewId += "_kept";
      }
      assigned.add(viewId);
      return { legacy, viewId };
    });
  }
  function glassElements(board) {
    const info = glassLegacyInfo(board);
    return glassRawElements(board).map((el, i) => {
      const legacy = info[i].legacy;
      const kindRaw = String(el?.kind || el?.type || "shape").toLowerCase();
      if (kindRaw === "ink" && !legacy) {
        return { id: info[i].viewId, kind: "ink", lane: el.lane === "clean" ? "clean" : "sketch", text: "",
          x: Number(el.x), y: Number(el.y), w: Number(el.w), h: Number(el.h), color: el.color || "graphite",
          points: JSON.parse(JSON.stringify(el.points)), legacy: false };
      }
      const kind = kindRaw === "notecard" ? "sticky" : GLASS_KINDS.includes(kindRaw) ? kindRaw : "shape";
      const view = {
        id: info[i].viewId,
        kind,
        lane: el?.lane === "clean" ? "clean" : "sketch",
        text: typeof (el?.text ?? el?.label) === "string" ? String(el.text ?? el.label).slice(0, 500) : "",
        x: Number.isFinite(Number(el?.x)) ? Number(el.x) : 0,
        y: Number.isFinite(Number(el?.y)) ? Number(el.y) : 0,
        w: Number.isFinite(Number(el?.w ?? el?.width)) && Number(el?.w ?? el?.width) > 0 ? Number(el.w ?? el.width) : 180,
        h: Number.isFinite(Number(el?.h ?? el?.height)) && Number(el?.h ?? el?.height) > 0 ? Number(el.h ?? el.height) : 110,
        color: GLASS_COLORS.includes(el?.color) ? el.color : "yellow",
        legacy,
      };
      if (legacy) {
        view.legacyKind = kindRaw;
        for (const k of ["points", "fromId", "toId", "from", "to", "stroke", "strokeWidth"]) {
          if (el && el[k] !== undefined) view[k] = JSON.parse(JSON.stringify(el[k]));
        }
      }
      return view;
    });
  }
  // Export shape: legacy elements as their original payload, glass
  // elements as the glass view — nothing is flattened away.
  function glassExportElements(board) {
    const views = glassElements(board);
    const info = glassLegacyInfo(board);
    return glassRawElements(board).map((el, i) => info[i].legacy ? JSON.parse(JSON.stringify(el)) : views[i]);
  }
  function glassValidateElements(raw) {
    if (!Array.isArray(raw)) return { error: "elements must be a list" };
    if (raw.length > 300) return { error: "A board holds at most 300 elements in the Glass Wall." };
    const seen = new Set(); const out = []; let defaultsApplied = 0;
    for (const el of raw) {
      if (!el || typeof el !== "object" || Array.isArray(el)) return { error: "Every element must be an object — nothing was saved." };
      const kind = typeof el.kind === "string" ? el.kind.toLowerCase() : "";
      if (kind === "ink") {
        if (el.lane != null && el.lane !== "sketch" && el.lane !== "clean") return { error: `Unknown lane "${String(el.lane)}" — nothing was saved.` };
        if (el.id != null && typeof el.id !== "string") return { error: "Element id must be text — nothing was saved." };
        if (typeof el.id === "string" && el.id.trim().length > 80) return { error: "Element id is over 80 characters — refused rather than truncated; nothing was saved." };
        const inkId = (typeof el.id === "string" && el.id.trim()) || nextWbId("el");
        if (!/^[A-Za-z0-9._-]+$/.test(inkId)) return { error: "Element ids may use letters, digits, dot, underscore and dash only." };
        if (seen.has(inkId)) return { error: `Duplicate element id "${inkId}" — nothing was saved.` };
        seen.add(inkId);
        const ink = glassInkCheck(el);
        if (ink.error) return { error: ink.error };
        out.push({ id: inkId, kind: "ink", lane: el.lane === "clean" ? "clean" : "sketch", text: "", ...ink.value });
        continue;
      }
      if (!GLASS_KINDS.includes(kind)) return { error: `Unknown element kind "${kind}" — nothing was saved.` };
      if (el.lane != null && el.lane !== "sketch" && el.lane !== "clean") return { error: `Unknown lane "${String(el.lane)}" — nothing was saved.` };
      if (el.color != null && !GLASS_COLORS.includes(el.color)) return { error: `Unknown colour "${String(el.color)}" — nothing was saved.` };
      if (el.lane == null || el.color == null) defaultsApplied++;
      const rawText = el.text ?? el.label;
      if (typeof rawText !== "string") return { error: "Element words must be text — nothing was saved." };
      if (rawText.trim().length > 500) return { error: "Element words are over 500 characters — refused rather than truncated; nothing was saved." };
      const text = rawText.trim();
      if (!text) return { error: "Every element needs words — blank stickies and shapes are refused, nothing was saved." };
      if (el.id != null && typeof el.id !== "string") return { error: "Element id must be text — nothing was saved." };
      if (typeof el.id === "string" && el.id.trim().length > 80) return { error: "Element id is over 80 characters — refused rather than truncated; nothing was saved." };
      const id = (typeof el.id === "string" && el.id.trim()) || nextWbId("el");
      if (!/^[A-Za-z0-9._-]+$/.test(id)) return { error: "Element ids may use letters, digits, dot, underscore and dash only." };
      if (seen.has(id)) return { error: `Duplicate element id "${id}" — nothing was saved.` };
      seen.add(id);
      const x = Number(el.x), y = Number(el.y), w = Number(el.w), h = Number(el.h);
      if (![x, y, w, h].every(Number.isFinite) || x < -2000 || x > 4000 || y < -2000 || y > 4000 || w < 40 || w > 1200 || h < 30 || h > 1200) {
        return { error: "Element position/size is out of range — nothing was saved." };
      }
      out.push({ id, kind, lane: el.lane === "clean" ? "clean" : "sketch", text, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), color: GLASS_COLORS.includes(el.color) ? el.color : "yellow" });
    }
    return { elements: out, defaultsApplied };
  }
  // People who can open = real accounts only. Invented participant ids
  // from before validation never inflate the count or vote denominator.
  function glassParticipantCount(ctx, board) {
    const ids = new Set();
    if (board.participants) for (const id of wbParticipants(board)) ids.add(String(id));
    const ownerId = board.ownerId || wbBoardOwner(board.id);
    if (ownerId) ids.add(String(ownerId));
    const acl = ctx ? wbAcl(ctx) : null;
    if (acl && ownerId) {
      try {
        const listed = acl.listGrants(WB_BOARD_KIND, board.id, ownerId);
        if (listed.ok) for (const g of listed.grants) ids.add(String(g.granteeId));
      } catch (_e) { /* count stands without grants */ }
    }
    if (!ids.size) return 1;
    let n = 0;
    for (const id of ids) { const exists = wbUserExists(ctx, id); if (exists !== false) n++; }
    return Math.max(n, 1);
  }
  function glassBoardView(s, board, scope, ctx) {
    const els = glassElements(board);
    const rec = glassRec(s, board.id);
    return {
      id: board.id, title: board.title, scope: scope || "own",
      elementCount: els.length,
      legacyCount: els.filter((e) => e.legacy).length,
      stickyCount: els.filter((e) => e.kind === "sticky" && !e.legacy).length,
      sketchCount: els.filter((e) => e.lane === "sketch").length,
      cleanCount: els.filter((e) => e.lane === "clean").length,
      versionCount: rec.versions.length,
      openComments: rec.comments.filter((c) => !c.resolved).length,
      totalVotes: Object.keys(rec.votes).length,
      participantCount: glassParticipantCount(ctx, board),
      createdAt: board.createdAt, updatedAt: board.updatedAt,
      deletedAt: board.deletedAt || null,
    };
  }
  function glassTally(s, board, ctx) {
    const els = glassElements(board).filter((e) => e.kind === "sticky" && !e.legacy);
    const rec = glassRec(s, board.id);
    const counts = {};
    for (const elementId of Object.values(rec.votes)) counts[elementId] = (counts[elementId] || 0) + 1;
    const options = els.map((e) => ({ elementId: e.id, text: e.text, votes: counts[e.id] || 0 }))
      .sort((a, b) => b.votes - a.votes || a.text.localeCompare(b.text));
    const totalVotes = options.reduce((n, o) => n + o.votes, 0);
    const max = options.length ? options[0].votes : 0;
    const leaders = options.filter((o) => o.votes === max && max > 0);
    const participantCount = glassParticipantCount(ctx, board);
    return {
      options, totalVotes,
      winner: leaders.length === 1 ? leaders[0] : null,
      tied: leaders.length > 1 ? leaders.map((o) => o.elementId) : [],
      participantCount,
      basis: `One vote per person; changing your vote moves it. ${totalVotes} voted of ${Math.max(participantCount, totalVotes)} people who can open this board. Bars sum to ${totalVotes}.`,
    };
  }
  // Serialize async transfers per key so concurrent make-cards /
  // calendar calls cannot both pass the receipt check.
  const glassLocks = new Map();
  async function glassLocked(key, fn) {
    while (glassLocks.has(key)) await glassLocks.get(key).catch(() => {});
    let release; const p = new Promise((r) => { release = r; });
    glassLocks.set(key, p);
    try { return await fn(); } finally { glassLocks.delete(key); release(); }
  }
  function glassLookup(s, userId, id, write) {
    const lookup = findBoardForUser(s, userId, id);
    if (!lookup) return { error: "board not found" };
    if (write) { const refusal = wbWriteRefusal(lookup); if (refusal) return { error: refusal.error }; }
    return lookup;
  }
  function glassCall(ctx, key, params) {
    const fn = globalThis.__concordLensActions?.get?.(key);
    return typeof fn === "function" ? fn(ctx, { id: null, data: params, meta: {} }, params) : null;
  }

  registerLensAction("whiteboard", "glass-board", (ctx, _a, _p = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const mine = [...(s.boards.get(userId)?.values() || [])];
    const boards = mine.filter((b) => !b.deletedAt).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)).map((b) => glassBoardView(s, b, "own", ctx));
    const trash = mine.filter((b) => b.deletedAt).map((b) => glassBoardView(s, b, "own", ctx));
    const sharedBoards = [...s.sharedBoards.values()]
      .filter((b) => b.ownerId === userId || wbParticipants(b).has(userId))
      .map((b) => glassBoardView(s, b, b.ownerId === userId ? "shared-owner" : "shared", ctx));
    const sharedWithMe = [];
    const acl = wbAcl(ctx);
    if (acl) {
      const listed = acl.listSharedWith(userId);
      for (const g of listed.ok ? listed.grants : []) {
        const board = s.boards.get(g.ownerId)?.get(g.artifactId);
        if (board && !board.deletedAt) sharedWithMe.push({ ...glassBoardView(s, board, "granted", ctx), level: g.level });
      }
    }
    return { ok: true, result: {
      boards, trash, sharedBoards, sharedWithMe,
      templates: Object.entries(TEMPLATES).map(([id, t]) => ({ id, name: t.name, elementCount: t.elements.length, labels: t.elements.map((e) => e.label) })),
      aggregate: {
        boards: boards.length, trash: trash.length, sharedBoards: sharedBoards.length, sharedWithMe: sharedWithMe.length,
        elements: boards.reduce((n, b) => n + b.elementCount, 0),
        stickies: boards.reduce((n, b) => n + b.stickyCount, 0),
        openComments: boards.reduce((n, b) => n + b.openComments, 0),
        votes: boards.reduce((n, b) => n + b.totalVotes, 0),
        sharedElements: sharedBoards.reduce((n, b) => n + b.elementCount, 0),
        sharedVotes: sharedBoards.reduce((n, b) => n + b.totalVotes, 0),
        sharedWithMeElements: sharedWithMe.reduce((n, b) => n + b.elementCount, 0),
        sharedWithMeVotes: sharedWithMe.reduce((n, b) => n + b.totalVotes, 0),
        basis: "Headline counts are your live boards only; trashed boards counted separately; shared boards and boards shared with you are listed apart with their own element/vote counts, never folded into the headline.",
      },
      note: GLASS_NOTE,
    } };
  });

  registerLensAction("whiteboard", "glass-detail", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), false);
    if (lookup.error) return { ok: false, error: lookup.error };
    const board = lookup.board; const rec = glassRec(s, board.id);
    const pb = ensurePresenceBucket(s); const pmap = pb.get(board.id);
    let present = 0;
    if (pmap) { const now = Date.now(); for (const [uid, p] of pmap) { if (now - p.updatedAt > 30000) pmap.delete(uid); else present++; } }
    let grants = null;
    const acl = wbAcl(ctx);
    if (acl && lookup.scope === "own") {
      const listed = acl.listGrants(WB_BOARD_KIND, board.id, userId);
      if (listed.ok) grants = listed.grants.map((g) => ({ granteeId: g.granteeId, username: wbUsername(ctx, g.granteeId), level: g.level, grantedAt: g.createdAt }));
    }
    return { ok: true, result: {
      board: { ...glassBoardView(s, board, lookup.scope, ctx), elements: glassElements(board), level: lookup.level || (lookup.scope === "own" ? "owner" : "edit") },
      versions: rec.versions.map((v, i) => ({ id: v.id, version: `v${rec.versions.length - i}`, label: v.label, elementCount: v.elements.length, createdAt: v.createdAt })),
      comments: rec.comments.map((c) => ({ id: c.id, elementId: c.elementId, body: c.body, resolved: c.resolved, createdAt: c.createdAt, mine: c.authorId === userId })),
      openComments: rec.comments.filter((c) => !c.resolved).length,
      resolvedComments: rec.comments.filter((c) => c.resolved).length,
      tally: glassTally(s, board, ctx),
      myVote: rec.votes[userId] || null,
      timer: rec.timer && new Date(rec.timer.endsAt).getTime() > Date.now() ? rec.timer : null,
      presentCount: present,
      grants,
      cardsReceipts: Object.values(rec.receipts.cards),
      note: "Current canvas is not a version until you save one. Presence counts only real pings from the last 30 seconds.",
    } };
  });

  registerLensAction("whiteboard", "glass-create", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const titleCheck = glassStr(params.title, 80, "Board title", true);
    if (titleCheck.error) return { ok: false, error: titleCheck.error === "Board title required — nothing was changed." ? "Board title required — no silent Untitled boards." : titleCheck.error };
    const title = titleCheck.value;
    if (params.templateId != null && typeof params.templateId !== "string") return { ok: false, error: "Template must be text — nothing was created." };
    const mine = [...(s.boards.get(userId)?.values() || [])].filter((b) => !b.deletedAt);
    if (mine.some((b) => b.title.toLowerCase() === title.toLowerCase())) return { ok: false, error: `A board named "${title}" already exists.` };
    let elements = [];
    let note = "Board created empty on the server. Nothing is pre-written for you.";
    if (params.templateId) {
      const t = TEMPLATES[String(params.templateId)];
      if (!t) return { ok: false, error: `unknown template: ${params.templateId}` };
      elements = t.elements.map((e) => ({ id: nextWbId("el"), kind: GLASS_KINDS.includes(e.kind) ? e.kind : "frame", lane: "sketch", text: e.label, x: Math.round(e.x / 2), y: Math.round(e.y / 2), w: Math.max(120, Math.round(e.w / 2)), h: Math.max(90, Math.round(e.h / 2)), color: "white" }));
      note = `Board created from the ${t.name} template — scaffold labels only, no ideas were written for you.`;
    }
    if (!s.boards.has(userId)) s.boards.set(userId, new Map());
    const board = { id: nextWbId("board"), title, scene: { elements, appState: {} }, origin: "glass", dtuId: null, keptDtuId: null, keptVersion: 0, keptAt: null, keptSceneHash: null, deletedAt: null, createdAt: nowIsoWb(), updatedAt: nowIsoWb() };
    s.boards.get(userId).set(board.id, board);
    saveWhiteboardState();
    return { ok: true, result: { board: glassBoardView(s, board, "own", ctx), note } };
  });

  registerLensAction("whiteboard", "glass-save", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const board = lookup.board;
    if (!Array.isArray(params.elements)) return { ok: false, error: "elements must be a list" };
    // Legacy elements are outside the glass save set: placeholders for
    // them in the payload are dropped, the originals carried untouched
    // whether the payload names them or not. Rename never destroys.
    const existingRaw = glassRawElements(board);
    const legacyInfo = glassLegacyInfo(board);
    const legacyRaw = existingRaw.filter((e, i) => legacyInfo[i].legacy);
    const legacyViewIds = new Set(legacyInfo.filter((x) => x.legacy).map((x) => x.viewId));
    const incoming = params.elements.filter((e) => !(e && typeof e === "object" && (e.legacy === true || legacyViewIds.has(String(e.id ?? "")))));
    const checked = glassValidateElements(incoming);
    if (checked.error) return { ok: false, error: checked.error };
    let title = null;
    if (params.title != null) {
      const titleCheck = glassStr(params.title, 80, "Board title", true);
      if (titleCheck.error) return { ok: false, error: titleCheck.error };
      title = titleCheck.value;
      if (title.toLowerCase() !== String(board.title).toLowerCase()) {
        const ownerId = lookup.scope === "own" ? userId : (board.ownerId || lookup.ownerId || wbBoardOwner(board.id));
        const ownerBoards = ownerId ? [...(s.boards.get(ownerId)?.values() || [])].filter((b) => !b.deletedAt && b.id !== board.id && b.id !== board.sourcePrivateId) : [];
        const ownerShared = ownerId ? [...s.sharedBoards.values()].filter((b) => b.ownerId === ownerId && b.id !== board.id && b.sourcePrivateId !== board.id) : [];
        if ([...ownerBoards, ...ownerShared].some((b) => String(b.title).toLowerCase() === title.toLowerCase())) {
          return { ok: false, error: `A board named "${title}" already exists — nothing was saved.` };
        }
      }
    }
    const byId = new Map(checked.elements.map((e) => [e.id, e]));
    const merged = [];
    existingRaw.forEach((raw, i) => {
      if (legacyInfo[i].legacy) merged.push(JSON.parse(JSON.stringify(raw)));
      else if (byId.has(String(raw.id))) { merged.push(byId.get(String(raw.id))); byId.delete(String(raw.id)); }
    });
    for (const el of byId.values()) merged.push(el);
    if (title != null) board.title = title;
    board.scene = { ...(board.scene || {}), elements: merged, appState: board.scene?.appState || {} };
    board.updatedAt = nowIsoWb();
    saveWhiteboardState();
    const view = glassBoardView(s, board, lookup.scope, ctx);
    const legacyNote = legacyRaw.length ? ` ${legacyRaw.length} legacy element${legacyRaw.length === 1 ? "" : "s"} from the old canvas kept as-is, untouched by this save.` : "";
    const defaultsNote = checked.defaultsApplied ? ` ${checked.defaultsApplied} element${checked.defaultsApplied === 1 ? "" : "s"} had no lane/colour and took the named defaults (sketch lane, yellow).` : "";
    return { ok: true, result: { board: view, elementCount: view.elementCount, stickyCount: view.stickyCount, legacyCount: legacyRaw.length, savedAt: board.updatedAt,
      note: `Saved on the server (${board.updatedAt.slice(0, 10)}): ${view.elementCount} elements, ${view.stickyCount} stickies.${legacyNote}${defaultsNote} Edits save on their own a few seconds after you stop.` } };
  });

  registerLensAction("whiteboard", "glass-version-save", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const labelCheck = glassStr(params.label, 80, "Version label");
    if (labelCheck.error) return { ok: false, error: labelCheck.error };
    const rec = glassRec(s, lookup.board.id);
    const elsNow = glassElements(lookup.board);
    const rawNow = JSON.parse(JSON.stringify(glassRawElements(lookup.board)));
    const latest = rec.versions[0];
    if (latest && latest.title === lookup.board.title && JSON.stringify(latest.rawElements ?? latest.elements) === JSON.stringify(latest.rawElements ? rawNow : elsNow)) {
      return { ok: true, result: { version: { id: latest.id, version: `v${rec.versions.length}`, label: latest.label, elementCount: latest.elements.length, createdAt: latest.createdAt }, deduped: true,
        note: "That exact canvas is already the latest version — no duplicate version was pasted." } };
    }
    const version = { id: nextWbId("ver"), label: labelCheck.value || "Saved version", title: lookup.board.title, elements: elsNow, rawElements: rawNow, createdAt: nowIsoWb() };
    rec.versions.unshift(version); rec.versions = rec.versions.slice(0, 50);
    saveWhiteboardState();
    return { ok: true, result: { version: { id: version.id, version: `v${rec.versions.length}`, label: version.label, elementCount: version.elements.length, createdAt: version.createdAt },
      note: `Version v${rec.versions.length} saved on the server — restore keeps a Before-restore copy first.` } };
  });

  registerLensAction("whiteboard", "glass-version-restore", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const board = lookup.board; const rec = glassRec(s, board.id);
    const target = rec.versions.find((v) => v.id === String(params.versionId || ""));
    if (!target) return { ok: false, error: "version not found" };
    if (lookup.scope === "own" && target.title.toLowerCase() !== board.title.toLowerCase()) {
      const clash = [...(s.boards.get(userId)?.values() || [])].some((b) => !b.deletedAt && b.id !== board.id && b.title.toLowerCase() === target.title.toLowerCase());
      if (clash) return { ok: false, error: `A live board named "${target.title}" already exists — rename it first; nothing was restored.` };
    }
    rec.versions.unshift({ id: nextWbId("ver"), label: "Before restore", title: board.title, elements: glassElements(board), rawElements: JSON.parse(JSON.stringify(glassRawElements(board))), createdAt: nowIsoWb() });
    rec.versions = rec.versions.slice(0, 50);
    board.title = target.title;
    board.scene = { ...(board.scene || {}), elements: JSON.parse(JSON.stringify(target.rawElements ?? target.elements)), appState: board.scene?.appState || {} };
    board.updatedAt = nowIsoWb();
    saveWhiteboardState();
    return { ok: true, result: {
      board: { ...glassBoardView(s, board, lookup.scope, ctx), elements: glassElements(board) },
      versions: rec.versions.map((v, i) => ({ id: v.id, version: `v${rec.versions.length - i}`, label: v.label, elementCount: v.elements.length, createdAt: v.createdAt })),
      note: `Restored "${target.label}". The canvas it replaced was kept as Before restore.` } };
  });

  registerLensAction("whiteboard", "glass-comment-add", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const bodyCheck = glassStr(params.body, 1000, "Comment words", true);
    if (bodyCheck.error) return { ok: false, error: bodyCheck.error };
    const body = bodyCheck.value;
    if (params.elementId != null && typeof params.elementId !== "string") return { ok: false, error: "Comment element must be text." };
    const elementId = params.elementId ? String(params.elementId) : null;
    if (elementId && !glassElements(lookup.board).some((e) => e.id === elementId)) return { ok: false, error: "element not found on this board" };
    const rec = glassRec(s, lookup.board.id);
    const dupe = rec.comments.find((c) => !c.resolved && c.authorId === userId && c.body === body && (c.elementId || null) === elementId);
    if (dupe) {return { ok: true, result: { comment: { id: dupe.id, elementId, body, resolved: false, createdAt: dupe.createdAt }, deduped: true,
      note: "That exact open comment is already on the board — no duplicate was added." } };}
    const comment = { id: nextWbId("cmt"), elementId, body, resolved: false, authorId: userId, createdAt: nowIsoWb() };
    rec.comments.push(comment);
    saveWhiteboardState();
    return { ok: true, result: { comment: { id: comment.id, elementId, body, resolved: false, createdAt: comment.createdAt },
      note: "Comment recorded on the board. Nobody is notified from here." } };
  });

  registerLensAction("whiteboard", "glass-comment-resolve", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const rec = glassRec(s, lookup.board.id);
    const comment = rec.comments.find((c) => c.id === String(params.commentId || ""));
    if (!comment) return { ok: false, error: "comment not found" };
    comment.resolved = params.resolved !== false;
    saveWhiteboardState();
    return { ok: true, result: { commentId: comment.id, resolved: comment.resolved,
      openComments: rec.comments.filter((c) => !c.resolved).length,
      note: comment.resolved ? "Comment marked resolved — the words stay on the board." : "Comment reopened." } };
  });

  registerLensAction("whiteboard", "glass-vote", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const elementId = String(params.elementId || "");
    const el = glassElements(lookup.board).find((e) => e.id === elementId);
    if (!el) return { ok: false, error: "element not found on this board" };
    if (el.legacy) return { ok: false, error: "That element is kept as-is from the old canvas and is not a vote option — add a glass sticky to vote on." };
    if (el.kind !== "sticky") return { ok: false, error: "Workshop votes land on stickies — shapes and frames are not vote options." };
    const rec = glassRec(s, lookup.board.id);
    rec.votes[userId] = elementId;
    saveWhiteboardState();
    const tally = glassTally(s, lookup.board, ctx);
    return { ok: true, result: { ...tally, myVote: elementId,
      note: `Vote recorded for "${el.text}". One vote per person — voting again moves your dot, it never doubles it.` } };
  });

  registerLensAction("whiteboard", "glass-timer-start", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const labelCheck = glassStr(params.label, 60, "Timer label");
    if (labelCheck.error) return { ok: false, error: labelCheck.error };
    const minutes = Number(params.minutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240) return { ok: false, error: "Timer runs 1–240 minutes." };
    const rec = glassRec(s, lookup.board.id);
    rec.timer = { label: labelCheck.value || "Workshop timer", minutes: Math.round(minutes), startedAt: nowIsoWb(), endsAt: new Date(Date.now() + Math.round(minutes) * 60000).toISOString() };
    saveWhiteboardState();
    return { ok: true, result: { timer: rec.timer, note: `Timer running until ${rec.timer.endsAt.slice(11, 16)} UTC — remaining time is derived from that server end time, not animated.` } };
  });

  registerLensAction("whiteboard", "glass-timer-stop", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    glassRec(s, lookup.board.id).timer = null;
    saveWhiteboardState();
    return { ok: true, result: { timer: null, note: "Timer stopped and cleared." } };
  });

  registerLensAction("whiteboard", "glass-cluster", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), false);
    if (lookup.error) return { ok: false, error: lookup.error };
    const stickies = glassElements(lookup.board).filter((e) => e.kind === "sticky" && !e.legacy);
    const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "your", "you"]);
    const words = (t) => [...new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !stop.has(w)))];
    const groups = [];
    for (const st of stickies) {
      const ws = words(st.text);
      const group = groups.find((g) => g.words.some((w) => ws.includes(w)));
      if (group) { group.members.push({ elementId: st.id, text: st.text }); group.words = [...new Set([...group.words, ...ws])]; }
      else groups.push({ words: ws, members: [{ elementId: st.id, text: st.text }] });
    }
    const tally = glassTally(s, lookup.board, ctx);
    const summaryDraft = stickies.length
      ? `${stickies.length} stickies on "${lookup.board.title}". ${tally.winner ? `Leading by recorded votes: "${tally.winner.text}" (${tally.winner.votes} of ${tally.totalVotes}).` : tally.totalVotes ? "Votes are tied — no winner is claimed." : "No votes recorded yet."} Groups by shared words: ${groups.map((g) => g.members.map((m) => `"${m.text}"`).join(", ")).join(" · ")}.`
      : `No stickies on "${lookup.board.title}" yet — nothing to summarise.`;
    return { ok: true, result: {
      groups: groups.map((g) => ({ sharedWords: g.words.slice(0, 5), members: g.members })),
      summaryDraft,
      note: "Grouped by shared words on this server — deterministic word overlap, not AI. Check before using; nothing was moved or saved. The summary is a draft quoting your stickies and recorded votes; it joins the board only if you add it and save.",
    } };
  });

  registerLensAction("whiteboard", "glass-make-cards", async (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const nameCheck = glassStr(params.projectName, 120, "Project name");
    if (nameCheck.error) return { ok: false, error: nameCheck.error };
    const board = lookup.board;
    return glassLocked(`cards:${board.id}`, async () => {
    const rec = glassRec(s, board.id);
    const tally = glassTally(s, board, ctx);
    if (!tally.winner) return { ok: false, error: tally.totalVotes ? "Votes are tied — cards are made from a unique winner, so no winner is invented here." : "No votes recorded yet — dots appear only when a vote is recorded, and cards follow the winner." };
    let healed = false;
    const existing = rec.receipts.cards[tally.winner.elementId];
    if (existing) {
      // Re-verify the receipt against Projects before claiming the ref.
      const listed = await glassCall(ctx, "projects.task-list", { projectId: existing.project?.id });
      const tasks = listed?.result?.tasks;
      if (listed?.ok && Array.isArray(tasks)) {
        if (tasks.some((task) => task.id === existing.task?.id)) {
          return { ok: true, result: { ...existing, deduped: true, note: `Already in Projects as ${existing.task.ref} — re-verified against Projects just now; sending again made no duplicate card.` } };
        }
        delete rec.receipts.cards[tally.winner.elementId];
        healed = true;
      } else {
        return { ok: true, result: { ...existing, deduped: true, note: `Already recorded as Projects card ${existing.task.ref} — Projects could not be re-verified just now, so no duplicate was risked.` } };
      }
    }
    const projectName = nameCheck.value;
    if (!projectName) return { ok: false, error: "Name the Projects project the card should land in." };
    let project = null; let projectNote = "";
    const listed = await glassCall(ctx, "projects.project-list", {});
    project = (listed?.result?.projects || []).find((p) => String(p.name).toLowerCase() === projectName.toLowerCase()) || null;
    if (project) projectNote = `used your existing project "${project.name}"`;
    else {
      const created = await glassCall(ctx, "projects.project-create", { name: projectName, description: `Cards from Whiteboard board "${board.title}".` });
      if (created?.ok && created.result?.project) { project = created.result.project; projectNote = `created project "${projectName}"`; }
    }
    if (!project) return { ok: false, error: "Projects did not confirm a project — no card was made and nothing is claimed." };
    const taskRes = await glassCall(ctx, "projects.task-create", {
      projectId: project.id, title: tally.winner.text,
      description: `From Whiteboard (The Glass Wall) board "${board.title}" (${board.id}), winning sticky ${tally.winner.elementId} with ${tally.winner.votes} of ${tally.totalVotes} recorded workshop votes. The board keeps the original; this card is the follow-up.`,
      labels: ["whiteboard"],
    });
    if (!taskRes?.ok || !taskRes.result?.task) return { ok: false, error: "Projects did not confirm the card — nothing is claimed as sent." };
    const receipt = { elementId: tally.winner.elementId, text: tally.winner.text, votes: tally.winner.votes, totalVotes: tally.totalVotes,
      project: { id: project.id, name: project.name, key: project.key || null },
      task: { id: taskRes.result.task.id, ref: taskRes.result.task.ref, title: taskRes.result.task.title }, sentAt: nowIsoWb() };
    rec.receipts.cards[tally.winner.elementId] = receipt;
    saveWhiteboardState();
    return { ok: true, result: { ...receipt, deduped: false, healed,
      note: `${healed ? "The earlier Projects card was gone, so the winner was sent again: " : ""}Winner "${tally.winner.text}" is now Projects card ${receipt.task.ref} (${projectNote}). The sticky stays on the board; sending again will not duplicate it.` } };
    });
  });

  registerLensAction("whiteboard", "glass-calendar", async (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), true);
    if (lookup.error) return { ok: false, error: lookup.error };
    const date = typeof params.date === "string" ? params.date.trim() : "";
    const titleCheck = glassStr(params.title, 120, "Session title");
    if (titleCheck.error) return { ok: false, error: titleCheck.error };
    const title = titleCheck.value || `Workshop: ${lookup.board.title}`;
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const civil = dm && (() => { const dt = new Date(Date.UTC(+dm[1], +dm[2] - 1, +dm[3])); return dt.getUTCFullYear() === +dm[1] && dt.getUTCMonth() === +dm[2] - 1 && dt.getUTCDate() === +dm[3]; })();
    if (!civil) return { ok: false, error: "Session date must be a real YYYY-MM-DD date." };
    // Local session time: the caller names wall-clock time + its UTC
    // offset; the block is stored at the true instant, not fixed 09:00Z.
    let time = "09:00"; let tzOffsetMinutes = 0; let localNamed = false;
    if (params.time != null) {
      if (typeof params.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(params.time.trim())) {
        return { ok: false, error: "Session time must be a real HH:MM local time." };
      }
      time = params.time.trim(); localNamed = true;
    }
    if (params.tzOffsetMinutes != null) {
      if (!Number.isInteger(params.tzOffsetMinutes) || params.tzOffsetMinutes < -720 || params.tzOffsetMinutes > 840) {
        return { ok: false, error: "Timezone offset must be whole minutes between -720 and 840." };
      }
      tzOffsetMinutes = params.tzOffsetMinutes; localNamed = true;
    }
    const [hh, mm] = time.split(":").map(Number);
    const startMs = Date.UTC(+dm[1], +dm[2] - 1, +dm[3], hh, mm) + tzOffsetMinutes * 60000;
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(startMs + 3600000).toISOString();
    const rec = glassRec(s, lookup.board.id);
    const key = `${date}|${time}|${tzOffsetMinutes}|${title.toLowerCase()}`;
    const legacyKey = `${date}|${title.toLowerCase()}`;
    const marker = `whiteboard-glass:${lookup.board.id}:${key}`;
    return glassLocked(`calendar:${lookup.board.id}:${key}`, async () => {
    let existing = rec.receipts.calendar.find((r) => r.key === key || (time === "09:00" && tzOffsetMinutes === 0 && r.key === legacyKey));
    if (existing) {
      const search = globalThis.__concordLensActions?.get?.("calendar.events-search");
      if (search) {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await search(ctx, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (sr?.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => e.id === existing.eventId)) alive = true;
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch (_e) { conclusive = false; }
        }
        if (!alive && conclusive) { rec.receipts.calendar = rec.receipts.calendar.filter((r) => r !== existing); existing = null; }
      }
      if (existing) return { ok: true, result: { confirmed: true, deduped: true, eventId: existing.eventId, note: "Already in Calendar for that date and title — no duplicate session was made." } };
    }
    const r = await glassCall(ctx, "calendar.events-create", { title, description: `Whiteboard workshop on board "${lookup.board.title}" (${lookup.board.id}). [${marker}]`, start: startIso, end: endIso, allDay: false });
    const eventId = r?.result?.event?.id || r?.result?.id || null;
    if (!r?.ok || !eventId) return { ok: true, result: { confirmed: false, deduped: false, note: "Calendar did not confirm — this session is record-only here and no reminder is claimed." } };
    rec.receipts.calendar.push({ key, date, time, tzOffsetMinutes, title, eventId, marker, sentAt: nowIsoWb() });
    saveWhiteboardState();
    return { ok: true, result: { confirmed: true, deduped: false, eventId, start: startIso,
      note: `Session block in Calendar on ${date} at ${time} ${localNamed ? "your local time" : "UTC"} (${startIso.slice(11, 16)} UTC). No push reminder is claimed.` } };
    });
  });

  registerLensAction("whiteboard", "glass-share", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const id = String(params.id || "");
    const priv = s.boards.get(userId)?.get(id);
    if (!priv || priv.deletedAt) return { ok: false, error: "private board not found — only the owner promotes a board to shared" };
    if (!Array.isArray(params.userIds) || params.userIds.some((u) => typeof u !== "string")) {
      return { ok: false, error: "Participant user ids must be text — nobody was added." };
    }
    const named = [...new Set(params.userIds.map((u) => u.trim()).filter(Boolean))];
    if (!named.length) return { ok: false, error: "Name at least one participant user id — sharing with nobody changes nothing." };
    if (named.length > 50) return { ok: false, error: "Share with at most 50 participants at a time — nobody was added." };
    const resolved = []; const unknown = [];
    for (const name of named) {
      const user = wbResolveUser(ctx, name);
      if (user) { if (user.id !== userId && !resolved.includes(user.id)) resolved.push(user.id); }
      else unknown.push(name);
    }
    if (unknown.length) return { ok: false, error: `No account named ${unknown.map((u) => `"${u}"`).join(", ")} — nobody was added. Share with a real user id or username.` };
    if (!resolved.length) return { ok: false, error: "Name at least one other participant — sharing with only yourself changes nothing." };
    const invited = resolved;
    const existingShared = [...s.sharedBoards.values()].find((b) => b.sourcePrivateId === id && b.ownerId === userId);
    if (existingShared) {
      const participants = wbParticipants(existingShared);
      for (const id of [...participants]) { if (wbUserExists(ctx, id) === false) participants.delete(id); }
      participants.add(userId);
      invited.forEach((u) => participants.add(u));
      existingShared.updatedAt = nowIsoWb();
      saveWhiteboardState();
      return { ok: true, result: { sharedBoard: glassBoardView(s, existingShared, "shared-owner", ctx), participantCount: glassParticipantCount(ctx, existingShared),
        note: `${glassParticipantCount(ctx, existingShared)} people can open and edit the shared copy, including you. Participants were added immediately — this is a real grant, not a link. The shared copy was not overwritten from your private original, so shared edits stand.` } };
    }
    const shared = { id: nextWbId("shared"), title: priv.title, scene: JSON.parse(JSON.stringify(priv.scene || { elements: [] })), ownerId: userId,
      participants: new Set([userId, ...invited]), createdAt: nowIsoWb(), updatedAt: nowIsoWb(), sourcePrivateId: id };
    s.sharedBoards.set(shared.id, shared);
    saveWhiteboardState();
    return { ok: true, result: { sharedBoard: glassBoardView(s, shared, "shared-owner", ctx), participantCount: glassParticipantCount(ctx, shared),
      note: `${glassParticipantCount(ctx, shared)} people can open and edit the shared copy, including you. Participants were added immediately — this is a real grant, not a link. Nobody is notified from here. The private original stays yours.` } };
  });

  registerLensAction("whiteboard", "glass-presence", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), false);
    if (lookup.error) return { ok: false, error: lookup.error };
    const pb = ensurePresenceBucket(s);
    if (!pb.has(lookup.board.id)) pb.set(lookup.board.id, new Map());
    pb.get(lookup.board.id).set(userId, { userId, name: glassClean(ctx?.actor?.displayName || ctx?.actor?.username || "You", 40), color: "#0e7c66", x: Number(params.x) || 0, y: Number(params.y) || 0, updatedAt: Date.now() });
    const now = Date.now(); let present = 0;
    for (const [uid, p] of pb.get(lookup.board.id)) { if (now - p.updatedAt > 30000) pb.get(lookup.board.id).delete(uid); else present++; }
    return { ok: true, result: { presentCount: present, note: `${present} here by real pings in the last 30 seconds — stale cursors disappear, nobody is invented.` } };
  });

  registerLensAction("whiteboard", "glass-duplicate", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const src = s.boards.get(userId)?.get(String(params.id || ""));
    if (!src || src.deletedAt) return { ok: false, error: "board not found" };
    let title = `${src.title} copy`; let n = 2;
    const mine = [...(s.boards.get(userId)?.values() || [])].filter((b) => !b.deletedAt);
    while (mine.some((b) => b.title.toLowerCase() === title.toLowerCase())) { title = `${src.title} copy ${n++}`; }
    if (title.length > 80) return { ok: false, error: "That board title is too long to add \"copy\" within 80 characters — rename the board shorter first; nothing was duplicated." };
    const board = { id: nextWbId("board"), title, scene: JSON.parse(JSON.stringify(src.scene || { elements: [] })), origin: "glass", dtuId: null, keptDtuId: null, keptVersion: 0, keptAt: null, keptSceneHash: null, deletedAt: null, createdAt: nowIsoWb(), updatedAt: nowIsoWb() };
    s.boards.get(userId).set(board.id, board);
    saveWhiteboardState();
    return { ok: true, result: { board: glassBoardView(s, board, "own", ctx), note: `Duplicated as "${title}" with its elements. Votes, comments and versions stay with the original.` } };
  });

  registerLensAction("whiteboard", "glass-delete", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const board = s.boards.get(userId)?.get(String(params.id || ""));
    if (!board || board.deletedAt) return { ok: false, error: "board not found" };
    if (typeof params.confirmTitle !== "string" || params.confirmTitle !== board.title) return { ok: false, error: "Type the exact board title to move it to trash — nothing was deleted." };
    board.deletedAt = nowIsoWb();
    saveWhiteboardState();
    return { ok: true, result: { deleted: board.id, note: `"${board.title}" is in trash with its elements, votes and versions. Restore brings it back whole; shared copies are separate and unchanged.` } };
  });

  registerLensAction("whiteboard", "glass-restore", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const board = s.boards.get(userId)?.get(String(params.id || ""));
    if (!board) return { ok: false, error: "board not found" };
    if (!board.deletedAt) return { ok: false, error: "board is not in trash" };
    const clash = [...(s.boards.get(userId)?.values() || [])].some((b) => !b.deletedAt && b.id !== board.id && String(b.title).toLowerCase() === String(board.title).toLowerCase());
    if (clash) return { ok: false, error: `A live board named "${board.title}" already exists — rename it first; this board stays in trash.` };
    board.deletedAt = null;
    saveWhiteboardState();
    return { ok: true, result: { restored: board.id, note: `"${board.title}" restored from trash whole.` } };
  });

  /** Delete a trashed board for good. Only from trash, and only with its exact title typed. */
  registerLensAction("whiteboard", "glass-purge", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const mine = s.boards.get(userId);
    const board = mine?.get(String(params.id || ""));
    if (!board) return { ok: false, error: "board not found" };
    if (!board.deletedAt) return { ok: false, error: "Move the board to trash first; only trashed boards can be deleted for good." };
    if (typeof params.confirmTitle !== "string" || params.confirmTitle !== board.title) return { ok: false, error: "Type the exact board title to delete it for good. Nothing was deleted." };
    mine.delete(board.id);
    saveWhiteboardState();
    return { ok: true, result: { purged: board.id, note: `"${board.title}" is deleted for good, with its elements, votes and versions. Shared copies are separate and unchanged.` } };
  });

  registerLensAction("whiteboard", "glass-search", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const queryCheck = glassStr(params.query, 120, "Search words", true);
    if (queryCheck.error) return { ok: false, error: queryCheck.error };
    const q = queryCheck.value.toLowerCase();
    const results = [];
    const seenBoards = new Set();
    const buckets = [];
    for (const b of [...(s.boards.get(userId)?.values() || [])].filter((b) => !b.deletedAt)) buckets.push([b, "own"]);
    for (const b of [...s.sharedBoards.values()].filter((b) => b.ownerId === userId || wbParticipants(b).has(userId))) {
      buckets.push([b, b.ownerId === userId ? "shared-owner" : "shared"]);
    }
    const acl = wbAcl(ctx);
    if (acl) {
      const listed = acl.listSharedWith(userId);
      for (const g of listed.ok ? listed.grants : []) {
        if (g.artifactKind !== WB_BOARD_KIND) continue;
        const board = s.boards.get(g.ownerId)?.get(g.artifactId);
        if (board && !board.deletedAt) buckets.push([board, "granted"]);
      }
    }
    for (const [board, scope] of buckets) {
      if (seenBoards.has(board.id)) continue;
      seenBoards.add(board.id);
      if (board.title.toLowerCase().includes(q)) results.push({ boardId: board.id, boardTitle: board.title, kind: "board", text: board.title, matchedIn: "title", scope });
      for (const el of glassElements(board)) {
        if (el.text.toLowerCase().includes(q)) results.push({ boardId: board.id, boardTitle: board.title, kind: el.kind, elementId: el.id, text: el.text, matchedIn: "element", scope });
      }
    }
    return { ok: true, result: { results: results.slice(0, 50), count: results.length,
      note: `Showing ${Math.min(results.length, 50)} of ${results.length} matches across your boards, shared boards, and boards shared with you.` } };
  });

  registerLensAction("whiteboard", "glass-export", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const lookup = glassLookup(s, userId, String(params.id || ""), false);
    if (lookup.error) return { ok: false, error: lookup.error };
    const board = lookup.board; const rec = glassRec(s, board.id);
    const payload = {
      provenance: "Provenance: Whiteboard (The Glass Wall) export — operator records from Concord. Participant and voter identities are excluded; vote totals are aggregates.",
      exportedAt: nowIsoWb(),
      board: { title: board.title, createdAt: board.createdAt, updatedAt: board.updatedAt, elements: glassExportElements(board) },
      versions: rec.versions.map((v, i) => ({ version: `v${rec.versions.length - i}`, label: v.label, createdAt: v.createdAt, elements: v.rawElements ?? v.elements })),
      comments: rec.comments.map((c) => ({ elementId: c.elementId, body: c.body, resolved: c.resolved, createdAt: c.createdAt })),
      tally: (() => { const t = glassTally(s, board, ctx); return { options: t.options, totalVotes: t.totalVotes, winner: t.winner, basis: t.basis }; })(),
    };
    return { ok: true, result: { filename: `whiteboard-${board.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`, content: JSON.stringify(payload, null, 2),
      note: "Export downloaded with provenance. Participant and voter identities are excluded." } };
  });

  registerLensAction("whiteboard", "glass-import", (ctx, _a, params = {}) => {
    const s = getWhiteboardState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = wbActor(ctx);
    const rows = Array.isArray(params.rows) ? params.rows : [];
    if (!rows.length) return { ok: false, error: "Import needs at least one board row." };
    if (!s.boards.has(userId)) s.boards.set(userId, new Map());
    const mine = [...s.boards.get(userId).values()].filter((b) => !b.deletedAt);
    let imported = 0, deduped = 0, defaultsApplied = 0; const rejected = [];
    rows.forEach((row, i) => {
      if (i >= 200) { rejected.push({ row: i + 1, reason: "Import holds at most 200 boards at a time" }); return; }
      if (!row || typeof row !== "object" || typeof row.title !== "string") { rejected.push({ row: i + 1, reason: "Board title must be text" }); return; }
      if (row.title.trim().length > 80) { rejected.push({ row: i + 1, reason: "Board title is over 80 characters — refused rather than truncated" }); return; }
      const title = row.title.trim();
      if (!title) { rejected.push({ row: i + 1, reason: "Board title required" }); return; }
      if (row.elements != null && !Array.isArray(row.elements)) { rejected.push({ row: i + 1, reason: "Elements must be a list" }); return; }
      if (mine.some((b) => b.title.toLowerCase() === title.toLowerCase())) { deduped++; return; }
      const rawEls = Array.isArray(row.elements) ? row.elements.map((e) => (e && typeof e === "object" ? { ...e, id: undefined } : e)) : [];
      const checked = glassValidateElements(rawEls);
      if (checked.error) { rejected.push({ row: i + 1, reason: checked.error }); return; }
      defaultsApplied += checked.defaultsApplied || 0;
      const board = { id: nextWbId("board"), title, scene: { elements: checked.elements, appState: {} }, origin: "glass-import", dtuId: null, keptDtuId: null, keptVersion: 0, keptAt: null, keptSceneHash: null, deletedAt: null, createdAt: nowIsoWb(), updatedAt: nowIsoWb() };
      s.boards.get(userId).set(board.id, board);
      mine.push(board); imported++;
    });
    saveWhiteboardState();
    return { ok: true, result: { imported, deduped, rejected,
      note: `Imported boards carry no votes, comments or versions — those start empty and are never invented.${defaultsApplied ? ` ${defaultsApplied} imported element${defaultsApplied === 1 ? "" : "s"} had no lane/colour and took the named defaults (sketch lane, yellow).` : ""}` } };
  });


  // Full-collector export: own + shared boards exactly once with
  // versions/comments/tally/calendar/cards summaries; voter,
  // participant and grantee identities masked; raw state leg excluded.
  registerLensExportProvider("whiteboard", (ctx) => {
    const s = getWhiteboardState();
    if (!s) return [];
    const userId = wbActor(ctx);
    const rows = [];
    const own = [...(s.boards.get(userId)?.values() || [])];
    const shared = [...s.sharedBoards.values()].filter((b) => b.ownerId === userId || wbParticipants(b).has(userId));
    const granted = [];
    const acl = wbAcl(ctx);
    if (acl) {
      const listed = acl.listSharedWith(userId);
      for (const g of listed.ok ? listed.grants : []) {
        if (g.artifactKind !== WB_BOARD_KIND) continue;
        const board = s.boards.get(g.ownerId)?.get(g.artifactId);
        if (board && !board.deletedAt) granted.push(board);
      }
    }
    const seenIds = new Set();
    for (const board of [...own, ...shared, ...granted]) {
      if (seenIds.has(board.id)) continue;
      seenIds.add(board.id);
      const scope = own.includes(board) ? "own" : shared.includes(board) ? (board.ownerId === userId ? "shared-owner" : "shared") : "granted";
      const view = glassBoardView(s, board, scope, ctx);
      rows.push({ id: board.id, type: "board", title: board.title,
        content: glassElements(board).map((e) => e.text).join("\n"),
        data: { scope, deletedAt: board.deletedAt || null, elements: glassExportElements(board),
          elementCount: view.elementCount, stickyCount: view.stickyCount,
          participantCount: view.participantCount, createdAt: board.createdAt, updatedAt: board.updatedAt } });
      const rec = s.glassBoards?.get?.(board.id);
      if (!rec) continue;
      (rec.versions || []).forEach((v, i) => rows.push({ id: v.id, type: "version", title: v.label,
        content: (v.elements || []).map((e) => e.text).join("\n"),
        data: { boardId: board.id, version: `v${rec.versions.length - i}`, label: v.label, title: v.title, elements: v.rawElements ?? v.elements, createdAt: v.createdAt } }));
      for (const c of rec.comments || []) {rows.push({ id: c.id, type: "comment", title: board.title, content: c.body,
        data: { boardId: board.id, elementId: c.elementId, body: c.body, resolved: c.resolved, createdAt: c.createdAt } });}
      const t = glassTally(s, board, ctx);
      if (t.totalVotes > 0) {rows.push({ id: `tally-${board.id}`, type: "tally-summary", title: board.title,
        content: `${t.totalVotes} recorded votes; winner ${t.winner ? t.winner.text : "none (tie)"} (voter identities excluded)`,
        data: { boardId: board.id, options: t.options, totalVotes: t.totalVotes, winner: t.winner, basis: t.basis } });}
      for (const r of rec.receipts?.calendar || []) {rows.push({ id: `calendar-${board.id}-${r.key}`, type: "calendar-link",
        title: r.title, content: "Confirmed in Calendar", data: { boardId: board.id, date: r.date, eventId: r.eventId, sentAt: r.sentAt } });}
      for (const r of Object.values(rec.receipts?.cards || {})) {rows.push({ id: `cards-${board.id}-${r.elementId}`, type: "cards-receipt",
        title: r.text, content: `Projects card ${r.task?.ref || ""}`, data: { boardId: board.id, text: r.text, votes: r.votes, totalVotes: r.totalVotes, project: r.project, task: r.task, sentAt: r.sentAt } });}
    }
    return rows;
  }, { excludeStateLeg: true });

}
