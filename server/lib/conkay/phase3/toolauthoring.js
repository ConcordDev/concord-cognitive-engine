// server/lib/conkay/phase3/toolauthoring.js
//
// ConKay Phase 3 lane B — governed tool-authoring.
//
// A user declares a solver: typed ports (name / dim / unit, the
// compose/chain.js port shape), one arithmetic expression per output
// over the input names, and a reference saying where the formula came
// from. The sandbox is the codecad safe expression evaluator —
// arithmetic over declared inputs only, no eval, no calls, no
// undeclared identifiers. There is no other execution path.
//
// Governance is the point:
//   draft → in_review → approved → (revoked | superseded by a revision)
//                     ↘ rejected → (revise → new draft version)
// An unapproved, rejected, revoked or superseded tool NEVER runs:
// runTool refuses it as NOT_COMPUTED naming its state, and toCheck()
// (the compose-chain adapter) returns a check whose run() refuses the
// same way, so a chain step on an unapproved tool is NOT_COMPUTED,
// never a number. Approval requires a named approver different from
// the author. Revocation is immediate and recorded. Every transition
// is kept in the version's history.
//
// Approved tools join compose checks: toCheck() returns the exact
// { title, solver, reference, inputs, outputs, run(v) } shape
// compose/chain.js CHECKS entries use (run receives SI values by port
// name; conversion to/from each port's declared unit happens here via
// the unit factor), so plug dimension checks, provenance and gating
// apply to authored tools exactly as to built-in checks. Registration
// into the live CHECKS map is the caller's deliberate act — this
// module does not mutate the shared registry.
//
// Persistence: serialize()/hydrate() round-trip the registry through
// the durable STATE store (lib/conkay/durable/state-store.js), with
// validateToolRecord re-checking declaration hashes and the governance
// history on hydrate — a forged approval does not survive a restart.
// A bare registry with no store attached still says in-memory.

import { parseUnit, parseAmount } from "../units/universal.js";
import { parseExpression, evaluateExpression, canonicalStringify, sha256Hex } from "./codecad.js";

const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: (Array.isArray(errors) ? errors : [errors]).join("; "),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});
const notComputed = (reason, extra = {}) => ({ ok: false, status: "NOT_COMPUTED", reason, ...extra });

// Identity comparison is case-insensitive: "Alice" approving alice's
// tool is self-approval, not a second human.
const sameIdentity = (a, b) =>
  typeof a === "string" && typeof b === "string" &&
  a.trim().toLowerCase() === b.trim().toLowerCase();

// Views handed out are deep copies, frozen: mutating a returned tool
// must never reach the registry record (an approved tool edited via a
// returned reference, hash unchanged, is the defect this closes).
const deepFreeze = (v) => {
  if (v && typeof v === "object") { for (const x of Object.values(v)) deepFreeze(x); Object.freeze(v); }
  return v;
};
const frozenCopy = (v) => deepFreeze(structuredClone(v));

// Outputs that are physical magnitudes: zero or negative is not a
// part, a mass or a duration — NOT_COMPUTED, never PASS. (Signed
// quantities — force, velocity, voltage, ratio… — are not listed.)
const POSITIVE_DIMS = new Set(["length", "area", "volume", "mass", "time", "frequency", "density", "temperature", "amount"]);

// Dimension algebra over the unit exponent vectors [m,kg,s,A,K,mol,USD]:
// numbers are dimensionless, + - % need equal dims, * / add/subtract
// exponents, ^ scales by a constant dimensionless exponent. Returns
// { vec } or { error } naming the mismatch. An expression whose dim
// is not the declared output dim never declares, and never runs.
const ZERO_VEC = [0, 0, 0, 0, 0, 0, 0];
const vecEq = (a, b) => a.every((x, i) => x === b[i]);
function constNumber(node) {
  if (node.kind === "num") return node.value;
  if (node.kind === "unary") { const v = constNumber(node.arg); return v == null ? null : node.op === "-" ? -v : v; }
  if (node.kind === "bin") {
    const l = constNumber(node.left), r = constNumber(node.right);
    if (l == null || r == null) return null;
    if (node.op === "+") return l + r;
    if (node.op === "-") return l - r;
    if (node.op === "*") return l * r;
    if (node.op === "/") return r === 0 ? null : l / r;
    if (node.op === "%") return r === 0 ? null : l % r;
    if (node.op === "^") return l ** r;
  }
  return null;
}
function inferDim(node, inputVecs) {
  if (node.kind === "num") return { vec: ZERO_VEC };
  if (node.kind === "ident") {
    const v = inputVecs.get(node.name);
    return v ? { vec: v } : { error: `uses undeclared input "${node.name}"` };
  }
  if (node.kind === "unary") return inferDim(node.arg, inputVecs);
  if (node.kind === "bin") {
    const l = inferDim(node.left, inputVecs);
    if (l.error) return l;
    if (node.op === "^") {
      const e = constNumber(node.right);
      if (e == null || !Number.isFinite(e)) {
        return { error: "exponent must be a constant dimensionless number — a variable exponent has no fixed dimension" };
      }
      return { vec: l.vec.map((x) => x * e) };
    }
    const r = inferDim(node.right, inputVecs);
    if (r.error) return r;
    if (["+", "-", "%"].includes(node.op)) {
      if (!vecEq(l.vec, r.vec)) {
        return { error: `cannot ${node.op === "%" ? "take modulo of" : node.op === "+" ? "add" : "subtract"} different dimensions ([${l.vec}] vs [${r.vec}]) — bare constants carry no unit` };
      }
      return { vec: l.vec };
    }
    if (node.op === "*") return { vec: l.vec.map((x, i) => x + r.vec[i]) };
    if (node.op === "/") return { vec: l.vec.map((x, i) => x - r.vec[i]) };
  }
  return { error: "bad expression node" };
}
/** Dim-check one output expression against its declared port. */
function checkExpressionDim(expr, output, inputs) {
  const parsed = parseExpression(expr);
  if (!parsed.ok) return parsed.error;
  const inferred = inferDim(parsed.ast, new Map(inputs.map((p) => [p.name, p.vec || ZERO_VEC])));
  if (inferred.error) return inferred.error;
  if (!vecEq(inferred.vec, output.vec || ZERO_VEC)) {
    return `expression dimension [${inferred.vec}] is not the declared output dim "${output.dim}" ([${output.vec || ZERO_VEC}]) — dimension-blind formulas are refused`;
  }
  return null;
}

export const TOOL_STATES = ["draft", "in_review", "approved", "rejected", "revoked", "superseded"];
const ID_RE = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/; // namespaced, e.g. custom.bracket-shear
const PORT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function checkPorts(ports, at, errors) {
  if (!Array.isArray(ports) || !ports.length) { errors.push(`${at} must be a non-empty array of ports`); return []; }
  const seen = new Set();
  return ports.map((p, i) => {
    const where = `${at}[${i}]`;
    const name = typeof p?.name === "string" ? p.name.trim() : "";
    if (!PORT_RE.test(name)) errors.push(`${where}.name must be an identifier`);
    if (seen.has(name)) errors.push(`${where}: duplicate port "${name}"`);
    seen.add(name);
    const unit = typeof p?.unit === "string" ? p.unit.trim() : "";
    const dim = typeof p?.dim === "string" ? p.dim.trim() : "";
    if (!unit) errors.push(`${where}.unit is required (a bare number is never read as SI)`);
    if (!dim) errors.push(`${where}.dim is required (e.g. "force", "length", "ratio")`);
    let factor = null;
    let vec = null;
    if (unit) {
      const u = parseUnit(unit);
      if (!u.ok) errors.push(`${where}.unit: ${u.error}`);
      else {
        factor = u.factor;
        vec = [...u.vec];
        if (dim && u.dim !== dim) errors.push(`${where}: unit "${unit}" is a ${u.dim}, not the declared dim "${dim}"`);
        if (u.offset) errors.push(`${where}: offset unit "${unit}" (temperature-style) cannot be a tool port — use an absolute unit`);
      }
    }
    return { name, dim, unit, required: p?.required !== false, factor, vec };
  });
}

/**
 * Validate a tool declaration without registering it.
 * declareTool({ id, title, author, reference, inputs, outputs,
 *               expressions: { outputName: "arithmetic over inputs" } })
 * Returns { ok, tool } with the declaration normalised + hashed, or
 * invalid with every problem named. State starts at "draft".
 */
export function declareTool({ id, title, author, reference, inputs, outputs, expressions } = {}) {
  const errors = [];
  if (typeof id !== "string" || !ID_RE.test(id.trim())) {
    errors.push('id must be namespaced lowercase, e.g. "custom.bracket-shear" (authored tools never shadow built-in solver ids)');
  }
  if (typeof author !== "string" || !author.trim()) errors.push("author is required (governance needs a named author)");
  if (typeof reference !== "string" || !reference.trim()) {
    errors.push("reference is required — where does this formula come from? (textbook, standard, test data…)");
  }
  const cleanInputs = checkPorts(inputs, "inputs", errors);
  const cleanOutputs = checkPorts(outputs, "outputs", errors);
  const inputNames = new Set(cleanInputs.map((p) => p.name));
  for (const o of cleanOutputs) {
    if (inputNames.has(o.name)) errors.push(`output "${o.name}" shadows an input of the same name`);
  }
  if (!expressions || typeof expressions !== "object" || Array.isArray(expressions)) {
    errors.push("expressions must be an object { outputName: expression }");
  }
  const cleanExpr = {};
  if (expressions && typeof expressions === "object") {
    for (const o of cleanOutputs) {
      const expr = expressions[o.name];
      if (typeof expr !== "string" || !expr.trim()) {
        errors.push(`expressions.${o.name} is required — every declared output needs its arithmetic`);
        continue;
      }
      const parsed = parseExpression(expr);
      if (!parsed.ok) { errors.push(`expressions.${o.name}: ${parsed.error}`); continue; }
      for (const name of parsed.identifiers) {
        if (!inputNames.has(name)) errors.push(`expressions.${o.name}: uses undeclared input "${name}"`);
      }
      const dimError = checkExpressionDim(expr, o, cleanInputs);
      if (dimError) errors.push(`expressions.${o.name}: ${dimError}`);
      cleanExpr[o.name] = expr;
    }
    for (const name of Object.keys(expressions)) {
      if (!cleanOutputs.some((o) => o.name === name)) {
        errors.push(`expressions.${name} has no declared output port`);
      }
    }
  }
  if (errors.length) return invalid(errors);
  const declaration = {
    id: id.trim(), title: typeof title === "string" && title.trim() ? title.trim() : id.trim(),
    author: author.trim(), reference: reference.trim(),
    inputs: cleanInputs, outputs: cleanOutputs, expressions: cleanExpr,
  };
  return {
    ok: true,
    tool: deepFreeze({
      ...declaration,
      declarationHash: sha256Hex(canonicalStringify(declaration)),
      screening: true,
      note: "Authored expression-only solver. Screening-level until its reference and approval say otherwise; no code runs.",
    }),
  };
}

/**
 * Validate a persisted tool record { id, versions: [{tool, version,
 * state, history}] } for durable hydrate. Every version's declaration
 * must re-declare cleanly with the same hash, versions must be
 * 1..N in order, and the history must be a legal governance path:
 * draft first, approval only from in_review by a non-author, no
 * resurrection after revoke/reject. A hand-edited "approved" state
 * with no matching history is refused — approval is a recorded act,
 * not a field someone can flip in the snapshot.
 */
export function validateToolRecord(record) {
  const bad = (reason) => ({ ok: false, reason });
  if (!record || typeof record !== "object" || Array.isArray(record)) return bad("tool record must be an object");
  if (typeof record.id !== "string" || !ID_RE.test(record.id)) return bad("tool record id is not a namespaced tool id");
  if (!Array.isArray(record.versions) || !record.versions.length) return bad(`tool ${record.id}: versions required`);
  const LEGAL = {
    draft: ["in_review"],
    in_review: ["approved", "rejected"],
    approved: ["revoked", "superseded"],
    rejected: [], revoked: [], superseded: [],
  };
  for (const [i, v] of record.versions.entries()) {
    if (!v || v.version !== i + 1) return bad(`tool ${record.id}: versions must be 1..N in order (index ${i})`);
    if (!TOOL_STATES.includes(v.state)) return bad(`tool ${record.id} v${v.version}: unknown state ${v.state}`);
    const d = declareTool(v.tool || {});
    if (!d.ok) return bad(`tool ${record.id} v${v.version}: declaration no longer validates (${d.message})`);
    if (d.tool.id !== record.id) return bad(`tool ${record.id} v${v.version}: declaration id mismatch`);
    if (d.tool.declarationHash !== v.tool.declarationHash) {
      return bad(`tool ${record.id} v${v.version}: declaration hash does not recompute — tampered`);
    }
    if (!Array.isArray(v.history) || !v.history.length || v.history[0].state !== "draft") {
      return bad(`tool ${record.id} v${v.version}: history must start at draft`);
    }
    let cur = "draft";
    for (const h of v.history.slice(1)) {
      if (!LEGAL[cur]?.includes(h.state)) {
        return bad(`tool ${record.id} v${v.version}: illegal governance transition ${cur} -> ${h.state}`);
      }
      if (h.state === "approved") {
        if (typeof h.by !== "string" || !h.by.trim()) return bad(`tool ${record.id} v${v.version}: approval has no approver`);
        if (sameIdentity(h.by, v.tool.author)) return bad(`tool ${record.id} v${v.version}: approver is the author — self-approval in history`);
      }
      cur = h.state;
    }
    if (cur !== v.state) return bad(`tool ${record.id} v${v.version}: state ${v.state} does not match history end ${cur}`);
  }
  const approved = record.versions.filter((v) => v.state === "approved");
  if (approved.length > 1) return bad(`tool ${record.id}: ${approved.length} approved versions — approval supersedes the older`);
  return { ok: true };
}

/**
 * Governed registry (in-memory unless hydrated from / serialized to
 * the durable STATE store). Versions are immutable once declared;
 * revising creates the next version as a fresh draft. Only the latest
 * approved, non-revoked version may run.
 */
export function createToolRegistry({ now = () => new Date().toISOString(), persistence = "in-memory" } = {}) {
  const tools = new Map(); // id -> { versions: [record], }
  const seam = persistence === "state-snapshot"
    ? "durable via STATE snapshot (conkayLens.tools); hydrate re-validates declaration hashes + governance history"
    : "in-memory only — attach the durable STATE store (lib/conkay/durable/state-store.js) for approvals to survive a restart";

  const record = (id, version) => {
    const entry = tools.get(id);
    if (!entry) return null;
    if (version == null) return entry.versions[entry.versions.length - 1];
    return entry.versions.find((v) => v.version === version) || null;
  };
  const view = (r) => r && frozenCopy({
    id: r.tool.id, title: r.tool.title, version: r.version, state: r.state,
    author: r.tool.author, reference: r.tool.reference,
    inputs: r.tool.inputs, outputs: r.tool.outputs, expressions: r.tool.expressions,
    declarationHash: r.tool.declarationHash, screening: true,
    history: r.history,
  });
  // Recompute the declaration hash from the live record at run time:
  // if the record was tampered with by any path, it does not run.
  const hashIntact = (r) => {
    const { id, title, author, reference, inputs, outputs, expressions } = r.tool;
    return sha256Hex(canonicalStringify({ id, title, author, reference, inputs, outputs, expressions })) === r.tool.declarationHash;
  };
  const runnableRecord = (id) => {
    const entry = tools.get(id);
    if (!entry) return null;
    const approved = entry.versions.filter((v) => v.state === "approved");
    return approved.length ? approved[approved.length - 1] : null;
  };
  // Shared run core (registry run + compose check): hash, dimension
  // algebra re-checked, positive-magnitude outputs enforced.
  // inUnit: values in each input port's declared unit.
  const evaluateOutputs = (r, inUnit) => {
    if (!hashIntact(r)) {
      return { notComputed: `tool_declaration_tampered:${r.tool.id}@v${r.version} — declaration hash does not recompute; refusing to run` };
    }
    const outputs = {};
    for (const o of r.tool.outputs) {
      const dimError = checkExpressionDim(r.tool.expressions[o.name], o, r.tool.inputs);
      if (dimError) return { notComputed: `tool_dimension_mismatch:${r.tool.id}.${o.name}: ${dimError}` };
      const res = evaluateExpression(r.tool.expressions[o.name], inUnit);
      if (!res.ok) return { notComputed: `tool_expression_refused:${r.tool.id}.${o.name}: ${res.message}` };
      if (POSITIVE_DIMS.has(o.dim) && !(res.value > 0)) {
        return { notComputed: `tool_output_not_positive:${r.tool.id}.${o.name} computed ${res.value} ${o.unit} — a ${o.dim} of zero or less is not a result` };
      }
      outputs[o.name] = { value: res.value, unit: o.unit, dim: o.dim, si: res.value * o.factor };
    }
    return { outputs };
  };
  const transition = (r, state, by, note) => {
    r.state = state;
    r.history.push({ state, by: by ?? null, note: note ?? null, at: now() });
  };

  const registry = {
    persistence,
    seam,

    /** Declare a new tool (version 1, draft) or fail if the id exists. */
    declare(declaration) {
      const d = declareTool(declaration);
      if (!d.ok) return d;
      if (tools.has(d.tool.id)) {
        return invalid(`tool "${d.tool.id}" already exists — revise() it for a new version instead of redeclaring`);
      }
      const r = { tool: d.tool, version: 1, state: "draft", history: [] };
      transition(r, "draft", d.tool.author, "declared");
      tools.set(d.tool.id, { versions: [r] });
      return { ok: true, tool: view(r), persistence, seam };
    },

    get(id, version) {
      const r = record(id, version);
      return r ? { ok: true, tool: view(r) } : { ok: false, error: "not_found", message: `tool ${id}${version ? ` v${version}` : ""} not found` };
    },

    list() {
      return {
        ok: true, persistence, seam,
        tools: [...tools.values()].map((e) => view(e.versions[e.versions.length - 1])),
      };
    },

    submitForReview(id, { by } = {}) {
      const r = record(id);
      if (!r) return { ok: false, error: "not_found", message: `tool ${id} not found` };
      if (r.state !== "draft") return invalid(`tool ${id} v${r.version} is ${r.state}, only a draft can be submitted for review`);
      transition(r, "in_review", by ?? r.tool.author, "submitted for review");
      return { ok: true, tool: view(r) };
    },

    approve(id, { approver, note } = {}) {
      const r = record(id);
      if (!r) return { ok: false, error: "not_found", message: `tool ${id} not found` };
      if (r.state !== "in_review") return invalid(`tool ${id} v${r.version} is ${r.state}, only an in_review tool can be approved`);
      if (typeof approver !== "string" || !approver.trim()) return invalid("approver is required — approval is a named human act");
      if (sameIdentity(approver, r.tool.author)) return invalid("approver must differ from the author — no self-approval (identity compare is case-insensitive)");
      transition(r, "approved", approver.trim(), note ?? "approved");
      // Any older approved version is superseded by this approval.
      for (const v of tools.get(id).versions) {
        if (v !== r && v.state === "approved") transition(v, "superseded", approver.trim(), `superseded by v${r.version}`);
      }
      return { ok: true, tool: view(r) };
    },

    reject(id, { by, note } = {}) {
      const r = record(id);
      if (!r) return { ok: false, error: "not_found", message: `tool ${id} not found` };
      if (r.state !== "in_review") return invalid(`tool ${id} v${r.version} is ${r.state}, only an in_review tool can be rejected`);
      if (typeof by !== "string" || !by.trim()) return invalid("by is required — rejection is a named act with a reason");
      if (typeof note !== "string" || !note.trim()) return invalid("note is required — say why, so the revision can fix it");
      transition(r, "rejected", by.trim(), note.trim());
      return { ok: true, tool: view(r) };
    },

    /**
     * Immediate revocation. Approved versions are revoked AND any
     * pending in_review revision is rejected in the same act — a
     * revision submitted before the revocation must not be approved
     * afterwards and resurrect the tool. It never runs again.
     */
    revoke(id, { by, note } = {}) {
      const r = record(id);
      if (!r) return { ok: false, error: "not_found", message: `tool ${id} not found` };
      if (typeof by !== "string" || !by.trim()) return invalid("by is required — revocation is a named act");
      if (typeof note !== "string" || !note.trim()) return invalid("note is required — say why it is revoked");
      let revoked = 0, rejectedInReview = 0;
      for (const v of tools.get(id).versions) {
        if (v.state === "approved") { transition(v, "revoked", by.trim(), note.trim()); revoked++; }
        else if (v.state === "in_review") { transition(v, "rejected", by.trim(), `revoked: ${note.trim()}`); rejectedInReview++; }
      }
      if (!revoked && !rejectedInReview) return invalid(`tool ${id} has no approved or in-review version to revoke (latest is ${r.state})`);
      return { ok: true, tool: view(record(id)), revokedVersions: revoked, rejectedInReviewVersions: rejectedInReview };
    },

    /**
     * New version from a revised declaration (same id). Starts as a
     * draft: a revision is never approved by inheritance. The prior
     * approved version keeps running until the revision is approved
     * (then it is superseded) or revoked.
     */
    revise(id, declaration) {
      const entry = tools.get(id);
      if (!entry) return { ok: false, error: "not_found", message: `tool ${id} not found` };
      const d = declareTool({ ...declaration, id });
      if (!d.ok) return d;
      const r = { tool: d.tool, version: entry.versions.length + 1, state: "draft", history: [] };
      transition(r, "draft", d.tool.author, `revision of v${entry.versions.length}`);
      entry.versions.push(r);
      return { ok: true, tool: view(r), persistence, seam };
    },

    /** The version allowed to run: frozen view of latest approved, or null. */
    runnable(id) {
      const r = runnableRecord(id);
      return r ? view(r) : null;
    },

    /**
     * Run an approved tool. values: { port: "500 N" | {value, unit} |
     * numberInDeclaredUnit }. Unapproved/rejected/revoked/unknown →
     * NOT_COMPUTED naming the state; the expression is never evaluated.
     */
    run(id, { values = {}, version, actor = null } = {}) {
      const entry = tools.get(id);
      if (!entry) return notComputed(`tool_unknown:${id} — no such authored tool`);
      const r = version != null ? record(id, version) : runnableRecord(id) ?? record(id);
      if (!r) return notComputed(`tool_unknown:${id}@v${version}`);
      if (r.state !== "approved") {
        return notComputed(`tool_not_approved:${id}@v${r.version} is ${r.state} — unapproved tools never run`, { state: r.state, version: r.version });
      }
      const errors = [];
      const inUnit = {};
      const provenance = [];
      for (const name of Object.keys(values || {})) {
        if (!r.tool.inputs.some((p) => p.name === name)) errors.push(`unknown input "${name}" — declared: ${r.tool.inputs.map((p) => p.name).join(", ")}`);
      }
      for (const p of r.tool.inputs) {
        const raw = values?.[p.name];
        if (raw == null) {
          if (p.required) errors.push(`missing input ${p.name} (${p.dim}, ${p.unit}) — ask, don't assume`);
          continue;
        }
        if (typeof raw === "number") {
          if (!Number.isFinite(raw)) { errors.push(`input ${p.name} must be finite`); continue; }
          if (p.dim !== "ratio") {
            errors.push(`input ${p.name}: bare number ${raw} has no unit — write "${raw} ${p.unit}"`);
            continue;
          }
          inUnit[p.name] = raw;
          provenance.push({ port: p.name, display: `${raw} ${p.unit}`, from: "stated" });
          continue;
        }
        const parsed = parseAmount(raw, { expectDim: p.dim });
        if (!parsed.ok) { errors.push(`input ${p.name}: ${parsed.error} (port expects ${p.dim} in ${p.unit})`); continue; }
        if (POSITIVE_DIMS.has(p.dim) && parsed.si < 0) {
          errors.push(`input ${p.name}: negative ${p.dim} (${parsed.display}) is not a physical magnitude`);
          continue;
        }
        inUnit[p.name] = parsed.si / p.factor;
        provenance.push({ port: p.name, display: parsed.display, from: raw?.source || "stated" });
      }
      if (errors.length) return invalid(errors);
      const evaluated = evaluateOutputs(r, inUnit);
      if (evaluated.notComputed) return notComputed(evaluated.notComputed, { version: r.version });
      return {
        ok: true, status: "PASS", screening: true, runBy: actor ?? null,
        solver: { id, version: r.version, author: r.tool.author, reference: r.tool.reference, declarationHash: r.tool.declarationHash },
        inputs: provenance, outputs: evaluated.outputs,
        note: "Authored expression-only solver, approved version; screening-level.",
      };
    },

    /** Persisted shape: [{ id, versions }] deep copies. */
    serialize() {
      return [...tools.entries()].map(([id, e]) => structuredClone({ id, versions: e.versions }));
    },

    /**
     * Hydrate persisted records, validated. Refused records are named
     * and never enter the registry. Returns { accepted, refused }.
     */
    hydrate(records) {
      const accepted = [], refused = [];
      for (const record of records || []) {
        const v = validateToolRecord(record);
        if (!v.ok) { refused.push({ id: record?.id ?? null, reason: v.reason }); continue; }
        tools.set(record.id, { versions: structuredClone(record.versions) });
        accepted.push(record.id);
      }
      return { ok: refused.length === 0, accepted, refused };
    },

    /**
     * Compose-chain adapter: a CHECKS-shaped entry for compose/chain.js.
     * run(v) receives SI values by port name (chain convention) and
     * returns { outputs: { name: siValue } } or { notComputed }.
     * State is checked at run time, so revoking after the check was
     * handed out still stops it. Registering into CHECKS is the
     * caller's deliberate act.
     */
    toCheck(id) {
      const entry = tools.get(id);
      if (!entry) return null;
      // Advertise the RUNNABLE (approved) record's ports — never a
      // newer draft's ports while executing the approved version.
      // With nothing approved, advertise the latest and refuse at run.
      // The check is a snapshot of that version: if it is later
      // superseded or revoked, run() refuses rather than silently
      // executing a different version than the ports it advertised.
      const base = runnableRecord(id) ?? record(id);
      const baseVersion = base.version;
      const ports = (list) => frozenCopy(list.map(({ name, dim, unit, required }) => ({ name, dim, unit, required })));
      return {
        title: base.tool.title,
        solver: id,
        version: baseVersion,
        reference: `${base.tool.reference} (authored tool v${baseVersion}, expression-only, screening)`,
        inputs: ports(base.tool.inputs),
        outputs: ports(base.tool.outputs),
        run: (v) => {
          const r = record(id, baseVersion);
          if (!r || r.state !== "approved") {
            return { notComputed: `tool_not_approved:${id}@v${baseVersion} is ${r?.state ?? "missing"} — unapproved tools never run` };
          }
          const inUnit = {};
          for (const p of r.tool.inputs) {
            if (v?.[p.name] == null) {
              if (p.required) return { notComputed: `missing input ${p.name}` };
              continue;
            }
            if (typeof v[p.name] !== "number" || !Number.isFinite(v[p.name])) {
              return { notComputed: `input ${p.name} must be a finite SI number` };
            }
            if (POSITIVE_DIMS.has(p.dim) && v[p.name] < 0) {
              return { notComputed: `input ${p.name}: negative ${p.dim} (${v[p.name]} SI) is not a physical magnitude` };
            }
            inUnit[p.name] = v[p.name] / p.factor;
          }
          const evaluated = evaluateOutputs(r, inUnit);
          if (evaluated.notComputed) return { notComputed: evaluated.notComputed };
          const outputs = {};
          for (const [name, o] of Object.entries(evaluated.outputs)) outputs[name] = o.si;
          return { outputs, notes: [`authored tool ${id} v${r.version} (approved, screening): ${r.tool.reference}`] };
        },
      };
    },
  };
  return registry;
}

/**
 * Plug compatibility, mirroring compose/chain.js: an output may plug
 * into a downstream port only when dimensions match — refused, never
 * converted across dimensions. targetPort: { name, dim, unit }.
 */
export function validatePlug(tool, outputName, targetPort) {
  const out = tool?.outputs?.find((o) => o.name === outputName);
  if (!out) return { ok: false, error: `tool ${tool?.id || "?"} has no output "${outputName}"` };
  if (!targetPort?.dim) return { ok: false, error: "target port needs a dim" };
  if (out.dim !== targetPort.dim) {
    return { ok: false, error: `incompatible plug — ${tool.id}.${outputName} is ${out.dim} (${out.unit}) but port ${targetPort.name || "?"} expects ${targetPort.dim} (${targetPort.unit || "?"}); refused, not converted` };
  }
  return { ok: true, from: `${tool.id}.${outputName}`, dim: out.dim, note: "dimensions match; chain converts units and records provenance" };
}
