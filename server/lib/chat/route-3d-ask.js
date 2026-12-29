// Which 3D tool a chat turn should run when the model picked generate_image
// for a 3D/CAD ask. Engineered objects go to conkay_design (no GPU wait).
// Free-form objects go to generate_3d.

import { conceptKind } from "../conkay/concept-assembly.js";
import { ROBOT_RE, designTextParams } from "../conkay/robot-assembly.js";

const ENGINEERED_RE = /\b(?:cad|stl|beam|bracket|stand|truss|gear\s*box|gearbox|enclosure|robot|furniture|shelf|table|chair|cantilever|shaft|column|plate|frame|housing|mechanism|linkage|actuator|assembly|cars?|vehicles?|automobiles?|trucks?)\b/i;

// An object the user actually named. Bare "cad" / "stl" / "3d" do not count:
// "a 3d cad of a dragon" is still a creature.
const ENGINEERED_OBJECT_RE = /\b(?:beams?|brackets?|stands?|trusses?|gear\s*-?\s*box(?:es)?|gearboxes|enclosures?|furnitures?|shel(?:f|ves)|bookshel(?:f|ves)|bookcases?|tables?|desks?|chairs?|stools?|cantilevers?|shafts?|columns?|plates?|frames?|housings?|mechanisms?|linkages?|actuators?|assemblies|assembly|robots?|robotics?|droids?|androids?|humanoids?|cars?|vehicles?|automobiles?|trucks?|(?:phone|tablet|ipad|mobile)\s*(?:stand|holder|dock|cradle)s?)\b/i;

// Creatures, characters, statues, plants. A box layout is not one of these.
const ORGANIC_SUBJECT_RE = /\b(?:dragons?|creatures?|monsters?|beasts?|animals?|dinosaurs?|birds?|fish(?:es)?|insects?|plants?|trees?|flowers?|characters?|statues?|sculptures?|figurines?|busts?|phoenix(?:es)?|unicorns?|wol(?:f|ves)|lions?|tigers?|horses?|dogs?|cats?|owls?|snakes?|fairies|fairy|elves|elf)\b/i;

const GPU_FAIL_REASONS = new Set([
  "timeout", "gpu_busy", "gpu_wrong_model", "concept_failed", "mesh_failed",
  "local_gpu_unreachable", "generation_error", "weights_missing", "empty_mesh",
  "glb_parse_failed", "health_timeout", "loading", "not_image", "not_mesh",
  "mesh_budget", "provider_unavailable", "not_configured", "daily_cap",
  "vision_unavailable", "no_python_env", "provider_error",
]);

export const THREE_D_BUSY_REPLY = "3D generation is busy right now. Try again in a minute.";
export const THREE_D_UNAVAILABLE_REPLY = "3D generation is unavailable right now. Try again in a minute.";
/** Deadline fired while the pod was working. Not the same as the card being busy. */
export const THREE_D_TIMEOUT_REPLY_USER = "3D generation timed out before the model finished. Try again in a moment.";
/** Turn does not have enough time left to finish a remote generation. */
export const MESH_BUDGET_REPLY = "This reply doesn't have enough time left to finish the 3D mesh. Try again in a moment.";
/** JSON chat is ~85s. A remote generation does not fit; streaming does. */
export const JSON_MESH_BUDGET_REPLY = "This reply doesn't have enough time to finish the 3D model. Use the streaming chat, or try again.";

/** Creature, character, statue, or plant, and not a part the user also named. */
export function isOrganic3dAsk(text) {
  const p = String(text || "");
  if (!ORGANIC_SUBJECT_RE.test(p)) return false;
  if (ENGINEERED_OBJECT_RE.test(p) || ROBOT_RE.test(p)) return false;
  return true;
}

/** Engineered / CAD-ish 3D ask (robot, car, part, mechanism, furniture the user named). */
export function isEngineered3dAsk(text) {
  const p = String(text || "").trim();
  if (!p || isOrganic3dAsk(p)) return false;
  return ENGINEERED_RE.test(p) || !!conceptKind(p) || ROBOT_RE.test(p);
}

/**
 * The user asked for a GPU mesh or an organic look, not only a CAD layout.
 * Organic subjects (dragon, statue, creature) are a separate path: they go
 * to generate_3d and never get a layout substituted.
 */
export function wantsExplicitMeshLook(text) {
  const p = String(text || "");
  if (/\b(?:organic|sculpted|realistic|photoreal(?:istic)?)\s+look\b/i.test(p)) return true;
  if (/\blooks?\s+(?:organic|sculpted|realistic|photoreal(?:istic)?)\b/i.test(p)) return true;
  if (/\bsculpted(?:\s+look)?\b|\btrellis\b/i.test(p)) return true;
  if (/\b(?:realistic|photoreal(?:istic)?|free[- ]form|organic)\s+(?:3[- ]?d\s+)?mesh\b/i.test(p)) return true;
  if (/\b(?:generate|make|render|create|want|give|show)\b[^.]{0,48}\bmesh\b/i.test(p)) return true;
  return false;
}

/** A 3D ask that must not be answered with a stand-in layout. */
export function isFreeform3dAsk(text) {
  const p = String(text || "").trim();
  if (!p) return false;
  if (isOrganic3dAsk(p)) return true;
  if (/\b(?:3[- ]?d|cad|stl|mesh|printable)\b/i.test(p) && !isEngineered3dAsk(p)) return true;
  return false;
}

const KIND_CHECKS = [
  ["phone-stand", /\b(?:phone|tablet|ipad|mobile)\s*(?:stand|holder|dock|cradle)s?\b|\bstand\s+for\s+(?:my\s+|a\s+)?(?:phone|tablet)\b/i],
  ["gearbox", /\bgear\s*-?\s*box|\bgear\s+(?:train|reducer|reduction)\b|\bspeed reducer\b/i],
  ["truss", /\btruss/i],
  ["shelf", /\b(?:shelf|shelves|bookshelf|bookcase)s?\b/i],
  ["table", /\b(?:table|desk|workbench)s?\b/i],
  ["chair", /\b(?:chair|stool|seat)s?\b/i],
  ["enclosure", /\b(?:enclosure|project box|electronics box|housing)s?\b/i],
  ["i-beam", /\bi[-\s]?beams?\b|\bbeams?\b|\bcantilevers?\b/i],
  ["bracket", /\bbrackets?\b/i],
  ["beam", /\bbeams?\b|\bcantilevers?\b/i],
  ["car", /\b(?:cars?|vehicles?|automobiles?|trucks?)\b/i],
  ["shaft", /\bshafts?\b/i],
  ["column", /\bcolumns?\b/i],
  ["plate", /\bplates?\b/i],
];

/**
 * True when this layout kind is the object the user named.
 * A bookshelf does not match a dragon, a robot, or a car.
 */
export function conceptMatchesAsk(kind, userText) {
  const blob = String(kind || "").toLowerCase();
  const text = String(userText || "");
  if (!blob.trim() || !text.trim()) return false;
  if (/robot/.test(blob)) return ROBOT_RE.test(text);
  for (const [name, re] of KIND_CHECKS) {
    if (blob.includes(name)) return re.test(text);
  }
  const token = blob.split(/[^a-z0-9]+/).find((w) => w.length > 2 && w !== "concept" && w !== "assembly" && w !== "model");
  if (!token) return false;
  return new RegExp(`\\b${token}s?\\b`, "i").test(text);
}

/**
 * True when handing the user this layout would substitute a different object
 * (a bookshelf for a dragon, a shelf for a robot). A plain sizing ask with no
 * 3D/CAD wording is left alone. No user text means no substitution to judge.
 */
export function layoutWouldSubstitute(userText, kind) {
  const user = String(userText || "").trim();
  if (!user) return false;
  if (isOrganic3dAsk(user) || isFreeform3dAsk(user)) return !conceptMatchesAsk(kind, user);
  if (!isEngineered3dAsk(user)) return false;
  if (!/\b(?:3[- ]?d|cad|stl|mesh|printable)\b/i.test(user)) return false;
  if (!(ENGINEERED_OBJECT_RE.test(user) || ROBOT_RE.test(user) || conceptKind(user))) return false;
  return !conceptMatchesAsk(kind, user);
}

/**
 * What the user reads when generate_3d did not return a mesh. Capped,
 * rejected and not-configured failures keep their own honest sentence;
 * a deadline and a budget skip keep theirs.
 */
export function plain3dFailureReply(failure, { transport } = {}) {
  const reason = String(failure?.reason || "");
  const err = String(failure?.error || "");
  if (reason === "gpu_busy" || reason === "loading") return THREE_D_BUSY_REPLY;
  if (reason === "mesh_budget" || failure?.skippedMesh) {
    if (transport === "json" || /streaming chat/i.test(err)) return JSON_MESH_BUDGET_REPLY;
    if (err && !/\bbusy\b/i.test(err)) return err;
    return MESH_BUDGET_REPLY;
  }
  if (reason === "timeout" || reason === "health_timeout") {
    if (err && !/\bbusy\b/i.test(err) && !/aborted due to timeout/i.test(err)) return err;
    return THREE_D_TIMEOUT_REPLY_USER;
  }
  if (err && !/\bbusy\b/i.test(err)) return err;
  return THREE_D_UNAVAILABLE_REPLY;
}

/**
 * @returns {{ tool: "conkay_design", params: { text: string } } | { tool: "generate_3d", params: { prompt: string } } | null}
 */
export function toolFor3dAsk(text) {
  const p = String(text || "").trim();
  if (!p) return null;
  if (isEngineered3dAsk(p)) {
    return { tool: "conkay_design", params: designTextParams(p) };
  }
  return { tool: "generate_3d", params: { prompt: p.slice(0, 600) } };
}

/**
 * When free-form 3D generation fails on an engineered ask, build the local
 * layout instead of ending the turn with no model. The seed is the user's
 * own sentence. A tool prompt that names a stock object (a bookshelf) is
 * never used. Creatures, characters, statues, and plants stay a plain failure.
 * @returns {{ tool: "conkay_design", params: { text: string } } | null}
 */
export function fallbackDesignCall(userText, _toolPrompt, failure) {
  if (!failure || failure.ok) return null;
  const reason = String(failure.reason || "");
  const err = String(failure.error || "");
  const failed = GPU_FAIL_REASONS.has(reason) || /timed?\s*out|unavailable|busy|loading|\bgpu\b/i.test(`${reason} ${err}`);
  if (!failed) return null;
  const user = String(userText || "").trim();
  // The user decides. "generate a 3d model of a dragon" must not become a
  // bookshelf because the model's prompt copied one from a tool description.
  if (!user || isOrganic3dAsk(user) || isFreeform3dAsk(user) || !isEngineered3dAsk(user)) return null;
  return { tool: "conkay_design", params: designTextParams(user) };
}


// Sizes the person stated, in mm ("900 mm", "3 ft", "36 in", "1.2 m").
const SIZE_UNITS = [
  [/^(?:mm|millimet(?:re|er)s?)$/i, 1], [/^(?:cm|centimet(?:re|er)s?)$/i, 10], [/^(?:m|met(?:re|er)s?)$/i, 1000],
  [/^(?:in|inch(?:es)?|")$/i, 25.4], [/^(?:ft|feet|foot|')$/i, 304.8],
];
export function statedSizesMm(text) {
  const out = [];
  const re = /(\d+(?:\.\d+)?)\s*(mm|millimet(?:re|er)s?|cm|centimet(?:re|er)s?|met(?:re|er)s?|m|inch(?:es)?|in|feet|foot|ft|"|')(?![a-z])/gi;
  let m;
  while ((m = re.exec(String(text || "")))) {
    const f = SIZE_UNITS.find(([r]) => r.test(m[2]));
    const mm = f ? Number(m[1]) * f[1] : NaN;
    if (Number.isFinite(mm) && mm > 0) out.push(mm);
  }
  return out;
}

/**
 * A stock concept layout that matches none of the sizes the person gave
 * (live 2026-12-10: "a 900 mm wall shelf on two brackets" came back as an
 * 800 x 1200 x 300 mm bookcase). Showing it would present a design the
 * person did not ask for.
 */
export function layoutIgnoresSizes(userText, bbox) {
  const sizes = statedSizesMm(userText);
  if (!sizes.length || !bbox) return false;
  const extents = [bbox.length, bbox.height, bbox.width].map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (!extents.length) return false;
  return !sizes.some((s) => extents.some((e) => Math.abs(e - s) <= Math.max(10, s * 0.05)));
}
