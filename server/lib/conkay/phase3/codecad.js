// server/lib/conkay/phase3/codecad.js
//
// ConKay Phase 3 lane B — Code+CAD.
//
// A parametric script DTU: declared parameters (name, unit, dimension,
// allowed range) and declared outputs, each output an arithmetic
// expression over the parameters. The DTU is bound by hash to a design
// revision (+ design digest when the caller has one, e.g. nextgen
// store designDigest); when the design moves on, the binding is stale
// and running is refused until the script is re-bound deliberately.
//
// NO arbitrary code execution, ever: expressions go through the safe
// evaluator below — numbers, declared parameter names, + - * / % ^
// and parentheses only. There is no eval, no Function, no property
// access, no function calls, no strings, no assignment. An identifier
// that is not a declared parameter is refused by name, so "process",
// "constructor", "sqrt(...)" and friends never reach an interpreter
// because there isn't one.
//
// Safety envelope: parameter values outside their declared range are
// refused (not clamped); outputs must be finite, inside any declared
// output range, and pass dimension sanity (a length/mass/volume/area
// output of zero or less is a refusal, not a part).
//
// Firmware output is a labelled skeleton text only: not flashable, no
// toolchain claim, constants + TODOs for a human to finish.

import crypto from "node:crypto";
import { parseUnit, dimensionName } from "../units/universal.js";

const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: (Array.isArray(errors) ? errors : [errors]).join("; "),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});

/** Deterministic JSON (keys sorted recursively) — same shape as nextgen/store. */
export function canonicalStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(",")}}`;
}
export const sha256Hex = (text) => crypto.createHash("sha256").update(String(text)).digest("hex");

// ------------------------------------------------- safe expression eval ---

const MAX_EXPR_CHARS = 500;
const MAX_TOKENS = 200;
const MAX_DEPTH = 32;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Names that are refused even if someone declares them as a parameter:
// they read as code, not as a dimension, and a script DTU is not code.
// Compared lower-cased, so valueOf / __defineGetter__ etc. are caught in
// any casing. The Object.prototype names are reserved because parameter
// values are collected into plain objects: __proto__ assignment mutates
// the prototype instead of storing a value, and valueOf/toString/
// constructor/__defineGetter__ shadow inherited members.
const RESERVED = new Set([
  "eval", "function", "constructor", "prototype", "__proto__", "process",
  "require", "import", "global", "globalthis", "this", "new", "return",
  "if", "else", "while", "for", "var", "let", "const", "class", "delete",
  "typeof", "instanceof", "void", "yield", "await", "async",
  "__definegetter__", "__definesetter__", "__lookupgetter__",
  "__lookupsetter__", "valueof", "tostring", "hasownproperty",
]);

function tokenize(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(expr.slice(i));
      if (!m) return { ok: false, error: `bad number at position ${i}` };
      // 1e999 is Infinity in JS; Infinity ^ 0 launders back to a finite
      // 1, so a non-finite literal is refused at the token, not at eval.
      if (!Number.isFinite(Number(m[0]))) {
        return { ok: false, error: `numeric literal ${m[0]} is not finite — refused, not laundered through ^ 0 or similar` };
      }
      tokens.push({ type: "num", value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(expr.slice(i));
      tokens.push({ type: "ident", value: m[0] });
      i += m[0].length;
      continue;
    }
    if (expr.startsWith("**", i)) { tokens.push({ type: "op", value: "^" }); i += 2; continue; }
    if ("+-*/%^(),".includes(c)) { tokens.push({ type: "op", value: c }); i++; continue; }
    // Everything else — quotes, brackets, dots, semicolons, =, <, >, &,
    // |, !, ?, :, $, backticks — is not arithmetic. Refuse, naming it.
    return { ok: false, error: `character ${JSON.stringify(c)} at position ${i} is not arithmetic — expressions are numbers, declared parameters and + - * / % ^ ( ) only` };
  }
  return { ok: true, tokens };
}

/**
 * Parse an arithmetic expression into an AST.
 * Grammar: expr := term (('+'|'-') term)*; term := factor (('*'|'/'|'%') factor)*;
 * factor := unary ('^' factor)? (right-assoc); unary := ('-'|'+') unary | atom;
 * atom := number | identifier | '(' expr ')'.
 * An identifier followed by '(' is a call and is refused as such.
 * Returns { ok, ast, identifiers } or { ok:false, error }.
 */
export function parseExpression(expr) {
  if (typeof expr !== "string" || !expr.trim()) return { ok: false, error: "expression must be a non-empty string" };
  if (expr.length > MAX_EXPR_CHARS) return { ok: false, error: `expression over ${MAX_EXPR_CHARS} characters — split it into named outputs` };
  const t = tokenize(expr);
  if (!t.ok) return t;
  if (t.tokens.length > MAX_TOKENS) return { ok: false, error: `expression over ${MAX_TOKENS} tokens` };
  const tokens = t.tokens;
  const identifiers = new Set();
  let pos = 0;
  const peek = () => tokens[pos];
  const fail = (error) => { throw new Error(error); };

  function parseExpr(depth) {
    let node = parseTerm(depth);
    while (peek()?.type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = tokens[pos++].value;
      node = { kind: "bin", op, left: node, right: parseTerm(depth) };
    }
    return node;
  }
  function parseTerm(depth) {
    let node = parseFactor(depth);
    while (peek()?.type === "op" && ["*", "/", "%"].includes(peek().value)) {
      const op = tokens[pos++].value;
      node = { kind: "bin", op, left: node, right: parseFactor(depth) };
    }
    return node;
  }
  function parseFactor(depth) {
    const base = parseUnary(depth);
    if (peek()?.type === "op" && peek().value === "^") {
      pos++;
      return { kind: "bin", op: "^", left: base, right: parseFactor(depth) };
    }
    return base;
  }
  function parseUnary(depth) {
    if (depth > MAX_DEPTH) fail(`expression nested over ${MAX_DEPTH} deep`);
    if (peek()?.type === "op" && (peek().value === "-" || peek().value === "+")) {
      const op = tokens[pos++].value;
      return { kind: "unary", op, arg: parseUnary(depth + 1) };
    }
    return parseAtom(depth);
  }
  function parseAtom(depth) {
    const tok = peek();
    if (!tok) fail("expression ends mid-way");
    if (tok.type === "num") { pos++; return { kind: "num", value: tok.value }; }
    if (tok.type === "ident") {
      pos++;
      if (peek()?.type === "op" && peek().value === "(") {
        fail(`function call "${tok.value}(...)" refused — expressions are arithmetic over declared parameters only, no calls`);
      }
      if (RESERVED.has(tok.value.toLowerCase())) fail(`identifier "${tok.value}" is reserved and refused`);
      identifiers.add(tok.value);
      return { kind: "ident", name: tok.value };
    }
    if (tok.type === "op" && tok.value === "(") {
      pos++;
      const node = parseExpr(depth + 1);
      if (!(peek()?.type === "op" && peek().value === ")")) fail("missing closing parenthesis");
      pos++;
      return node;
    }
    fail(`unexpected "${tok.value}" in expression`);
  }

  try {
    const ast = parseExpr(0);
    if (pos !== tokens.length) return { ok: false, error: `unexpected "${tokens[pos].value}" after end of expression` };
    return { ok: true, ast, identifiers: [...identifiers] };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function evalAst(node, values) {
  switch (node.kind) {
    case "num":
      if (!Number.isFinite(node.value)) throw new Error("numeric literal is not finite");
      return node.value;
    case "ident": {
      if (!Object.prototype.hasOwnProperty.call(values, node.name)) {
        throw new Error(`unknown parameter "${node.name}" — only declared parameters may appear in an expression`);
      }
      const v = values[node.name];
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`parameter "${node.name}" has no finite value`);
      return v;
    }
    case "unary": return node.op === "-" ? -evalAst(node.arg, values) : evalAst(node.arg, values);
    case "bin": {
      const l = evalAst(node.left, values);
      const r = evalAst(node.right, values);
      let out;
      if (node.op === "+") out = l + r;
      else if (node.op === "-") out = l - r;
      else if (node.op === "*") out = l * r;
      else if (node.op === "/") { if (r === 0) throw new Error("division by zero"); out = l / r; }
      else if (node.op === "%") { if (r === 0) throw new Error("modulo by zero"); out = l % r; }
      else if (node.op === "^") out = l ** r;
      else throw new Error(`unknown operator ${node.op}`);
      if (!Number.isFinite(out)) throw new Error(`expression result is not finite (${l} ${node.op} ${r})`);
      return out;
    }
    default: throw new Error("bad expression node");
  }
}

/**
 * Evaluate an arithmetic expression over declared parameters.
 * values: { paramName: finiteNumber } — in the parameter's declared unit.
 * Unknown identifiers, calls and non-arithmetic characters are refused.
 */
export function evaluateExpression(expr, values = {}) {
  const parsed = parseExpression(expr);
  if (!parsed.ok) return { ok: false, error: "expression_refused", message: parsed.error };
  for (const name of parsed.identifiers) {
    if (!Object.prototype.hasOwnProperty.call(values, name)) {
      return { ok: false, error: "expression_refused", message: `unknown parameter "${name}" — only declared parameters may appear in an expression` };
    }
  }
  try {
    const value = evalAst(parsed.ast, values);
    if (!Number.isFinite(value)) return { ok: false, error: "expression_refused", message: "expression result is not finite" };
    return { ok: true, value, identifiers: parsed.identifiers };
  } catch (e) {
    return { ok: false, error: "expression_refused", message: e.message };
  }
}

// ------------------------------------------------ dimension algebra ---
//
// Track the SI exponent vector [m, kg, s, A, K, mol, USD] through an
// expression and compare it with the declared output dimension, so
// `mass + time` can never be labelled mm. Rules:
//   + - %   operands must share a dimension (kg + s refuses);
//   * /     vectors add / subtract (length·length = area);
//   ^       a dimensioned base needs a numeric-literal exponent so the
//           resulting dimension is known statically (length^2 = area,
//           length^ratio refuses — the dimension would vary at run time).
// A literal-only subexpression is dimension-flexible: `length + 5` and
// `length * width + 10` read the constant in the surrounding declared
// unit, and a constant-only output is a constant in its declared unit.
// A declared ratio parameter is NOT flexible — it is committed
// dimensionless, so `length + ratio` refuses.

const ZERO_VEC = [0, 0, 0, 0, 0, 0, 0];
const vecEq = (a, b) => a.every((x, i) => Math.abs(x - b[i]) <= 1e-9);
const vecName = (v) => (vecEq(v, ZERO_VEC) ? "ratio (dimensionless)" : dimensionName(v));
const MAX_DIM_EXPONENT = 12;

function dimOfAst(node, paramVecs) {
  switch (node.kind) {
    case "num": return { vec: ZERO_VEC.slice(), flexible: true, constVal: node.value };
    case "ident": {
      const vec = paramVecs.get(node.name);
      if (!vec) throw new Error(`unknown parameter "${node.name}"`);
      return { vec: vec.slice(), flexible: false, constVal: null };
    }
    case "unary": {
      const a = dimOfAst(node.arg, paramVecs);
      return { ...a, constVal: a.flexible ? (node.op === "-" ? -a.constVal : a.constVal) : null };
    }
    case "bin": {
      const l = dimOfAst(node.left, paramVecs);
      const r = dimOfAst(node.right, paramVecs);
      const flexible = l.flexible && r.flexible;
      let constVal = null;
      if (flexible) {
        if (node.op === "+") constVal = l.constVal + r.constVal;
        else if (node.op === "-") constVal = l.constVal - r.constVal;
        else if (node.op === "*") constVal = l.constVal * r.constVal;
        else if (node.op === "/") constVal = l.constVal / r.constVal;
        else if (node.op === "%") constVal = l.constVal % r.constVal;
        else if (node.op === "^") constVal = l.constVal ** r.constVal;
        if (!Number.isFinite(constVal)) throw new Error("constant subexpression is not finite");
      }
      let vec;
      if (node.op === "+" || node.op === "-" || node.op === "%") {
        if (!l.flexible && !r.flexible && !vecEq(l.vec, r.vec)) {
          throw new Error(
            `dimension mismatch: cannot ${node.op === "+" ? "add" : node.op === "-" ? "subtract" : "take modulo of"} `
            + `${vecName(l.vec)} and ${vecName(r.vec)}`);
        }
        vec = l.flexible ? r.vec.slice() : l.vec.slice();
      } else if (node.op === "*") {
        vec = l.vec.map((x, i) => x + r.vec[i]);
      } else if (node.op === "/") {
        vec = l.vec.map((x, i) => x - r.vec[i]);
      } else if (node.op === "^") {
        if (!r.flexible && !vecEq(r.vec, ZERO_VEC)) {
          throw new Error(`dimension mismatch: exponent must be dimensionless, got ${vecName(r.vec)}`);
        }
        if (l.flexible) {
          vec = ZERO_VEC.slice(); // dimensionless base, any dimensionless exponent
        } else if (vecEq(l.vec, ZERO_VEC)) {
          vec = ZERO_VEC.slice(); // ratio ^ ratio stays ratio
        } else {
          if (!r.flexible) {
            throw new Error("dimension of a power of a dimensioned quantity is only known for a numeric-literal exponent (e.g. length ^ 2) — a parameter exponent refuses");
          }
          if (Math.abs(r.constVal) > MAX_DIM_EXPONENT) {
            throw new Error(`exponent ${r.constVal} on a dimensioned quantity is absurd (cap ±${MAX_DIM_EXPONENT})`);
          }
          vec = l.vec.map((x) => x * r.constVal);
        }
      } else {
        throw new Error(`unknown operator ${node.op}`);
      }
      if (vec.some((x) => !Number.isFinite(x) || Math.abs(x) > MAX_DIM_EXPONENT)) {
        throw new Error(`dimension exponent out of sane range [${vec.join(",")}]`);
      }
      return { vec, flexible, constVal };
    }
    default: throw new Error("bad expression node");
  }
}

/**
 * Dimension-check one output expression against its declared output.
 * params/outputs are declarations ({ name, unit, dim }); vectors come
 * from the units, so a tampered/legacy declaration is checked against
 * what its units actually say. Returns { ok, vec, dim } or refusal.
 */
export function checkExpressionDimension(expr, params, output) {
  const parsed = parseExpression(expr);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const paramVecs = new Map();
  for (const p of params || []) {
    const u = parseUnit(p?.unit ?? "");
    if (!u.ok) return { ok: false, error: `parameter ${p?.name}: ${u.error}` };
    paramVecs.set(p.name, u.vec);
  }
  const outUnit = parseUnit(output?.unit ?? "");
  if (!outUnit.ok) return { ok: false, error: `output ${output?.name}: ${outUnit.error}` };
  let got;
  try {
    got = dimOfAst(parsed.ast, paramVecs);
  } catch (e) {
    return { ok: false, error: e.message };
  }
  if (!got.flexible && !vecEq(got.vec, outUnit.vec)) {
    return {
      ok: false,
      error: `dimension mismatch: expression is ${vecName(got.vec)} [${got.vec.join(",")}], `
        + `declared output ${output.name} is ${output.dim} (${output.unit}) [${outUnit.vec.join(",")}] — refused, not relabelled`,
    };
  }
  return { ok: true, vec: got.vec, dim: vecName(got.vec), constant: got.flexible };
}

// ------------------------------------------------------- script DTU ---

function checkPortDecl(decl, at, errors, { needRange = false } = {}) {
  if (!decl || typeof decl !== "object") { errors.push(`${at} must be an object`); return null; }
  const name = typeof decl.name === "string" ? decl.name.trim() : "";
  if (!IDENT_RE.test(name)) errors.push(`${at}.name must be an identifier (letters, digits, underscore)`);
  else if (RESERVED.has(name.toLowerCase())) errors.push(`${at}.name "${name}" is reserved and refused`);
  const unit = typeof decl.unit === "string" ? decl.unit.trim() : "";
  const dim = typeof decl.dim === "string" ? decl.dim.trim() : "";
  if (!unit) errors.push(`${at}.unit is required (a bare number is never read as SI)`);
  if (!dim) errors.push(`${at}.dim is required (e.g. "length", "mass", "ratio")`);
  let parsedUnit = null;
  if (unit) {
    parsedUnit = parseUnit(unit);
    if (!parsedUnit.ok) errors.push(`${at}.unit: ${parsedUnit.error}`);
    else if (dim && parsedUnit.dim !== dim) {
      errors.push(`${at}: unit "${unit}" is a ${parsedUnit.dim}, not the declared dim "${dim}"`);
    }
  }
  const hasMin = decl.min != null, hasMax = decl.max != null;
  if (needRange && (!hasMin || !hasMax)) {
    errors.push(`${at} needs both min and max — the safety envelope is declared, not assumed`);
  }
  if (hasMin && !Number.isFinite(decl.min)) errors.push(`${at}.min must be a finite number (in ${unit || "the declared unit"})`);
  if (hasMax && !Number.isFinite(decl.max)) errors.push(`${at}.max must be a finite number (in ${unit || "the declared unit"})`);
  if (hasMin && hasMax && Number.isFinite(decl.min) && Number.isFinite(decl.max) && decl.min > decl.max) {
    errors.push(`${at}: min ${decl.min} is above max ${decl.max}`);
  }
  return { name, unit, dim, min: hasMin ? decl.min : null, max: hasMax ? decl.max : null, factor: parsedUnit?.factor ?? null };
}

/**
 * Create a parametric script DTU bound to a design revision.
 * createScriptDtu({ id, title, designId, revision, designDigest?,
 *   params: [{ name, unit, dim, min, max, default?, defaultSource? }],
 *   outputs: [{ name, unit, dim, expr, min?, max? }] })
 * Param/output values are in each declaration's own unit. The binding
 * hash covers design id + revision + digest + the full declaration, so
 * editing the script or moving the design both break the binding.
 */
export function createScriptDtu({ id, title, designId, revision, designDigest = null, params, outputs } = {}) {
  const errors = [];
  if (typeof id !== "string" || !id.trim()) errors.push("id is required");
  if (typeof designId !== "string" || !designId.trim()) errors.push("designId is required — a script DTU is bound to a design");
  if (!Number.isInteger(revision) || revision < 0) errors.push("revision must be a non-negative integer (0 = base IR)");
  if (designDigest != null && (typeof designDigest !== "string" || !/^[0-9a-f]{64}$/i.test(designDigest))) {
    errors.push("designDigest, when given, must be a sha256 hex digest");
  }
  if (!Array.isArray(params) || !params.length) errors.push("params must be a non-empty array");
  if (!Array.isArray(outputs) || !outputs.length) errors.push("outputs must be a non-empty array");
  if (errors.length) return invalid(errors);

  const cleanParams = params.map((p, i) => {
    const c = checkPortDecl(p, `params[${i}]`, errors, { needRange: true });
    if (p?.default != null) {
      if (!Number.isFinite(p.default)) errors.push(`params[${i}].default must be a finite number`);
      else if (c && c.min != null && (p.default < c.min || p.default > c.max)) {
        errors.push(`params[${i}].default ${p.default} is outside its own envelope [${c.min}, ${c.max}] ${c.unit}`);
      }
      if (!p.defaultSource) errors.push(`params[${i}]: a default must carry defaultSource (labelled default, never silent)`);
    }
    return c && { ...c, default: p.default ?? null, defaultSource: p.defaultSource ?? null };
  });
  const paramNames = new Set();
  for (const p of cleanParams) {
    if (!p) continue;
    if (paramNames.has(p.name)) errors.push(`duplicate parameter "${p.name}"`);
    paramNames.add(p.name);
  }

  const cleanOutputs = outputs.map((o, i) => {
    const c = checkPortDecl(o, `outputs[${i}]`, errors);
    const parsed = parseExpression(o?.expr);
    if (!parsed.ok) errors.push(`outputs[${i}] (${o?.name || "?"}): ${parsed.error}`);
    else {
      let undeclared = false;
      for (const name of parsed.identifiers) {
        if (!paramNames.has(name)) {
          undeclared = true;
          errors.push(`outputs[${i}] (${o.name}): expression uses undeclared parameter "${name}"`);
        }
      }
      if (!undeclared && c && cleanParams.every(Boolean)) {
        const dimCheck = checkExpressionDimension(o.expr, cleanParams, c);
        if (!dimCheck.ok) errors.push(`outputs[${i}] (${o.name}): ${dimCheck.error}`);
      }
    }
    return c && { ...c, expr: o.expr, identifiers: parsed.ok ? parsed.identifiers : [] };
  });
  const outNames = new Set();
  for (const o of cleanOutputs) {
    if (!o) continue;
    if (outNames.has(o.name)) errors.push(`duplicate output "${o.name}"`);
    outNames.add(o.name);
    if (paramNames.has(o.name)) errors.push(`output "${o.name}" shadows a parameter of the same name`);
  }
  if (errors.length) return invalid(errors);

  const declaration = {
    id: id.trim(), title: typeof title === "string" ? title : id.trim(),
    designId: designId.trim(), revision, designDigest,
    params: cleanParams, outputs: cleanOutputs,
  };
  const bindingHash = sha256Hex(canonicalStringify(declaration));
  return {
    ok: true,
    dtu: {
      kind: "conkay.parametric-script", ...declaration,
      binding: { designId: declaration.designId, revision, designDigest, hash: bindingHash },
      note: "Expression-only parametric script. No code runs: outputs are arithmetic over declared parameters inside a declared envelope.",
    },
  };
}

/** The exact declaration createScriptDtu hashed, re-extracted from a DTU. */
function declarationOf(dtu) {
  return {
    id: dtu?.id, title: dtu?.title, designId: dtu?.designId,
    revision: dtu?.revision, designDigest: dtu?.designDigest ?? null,
    params: dtu?.params, outputs: dtu?.outputs,
  };
}

/**
 * Recompute the binding hash over the canonical declaration and compare
 * with the stored hash. Editing params (envelope, default), outputs
 * (expression, range), title/id/design/revision/digest after creation
 * breaks the hash — the original hash no longer vouches for the edited
 * declaration, so run/firmware refuse instead of running the tamper
 * under the old receipt. (A hash is not a signature: someone who also
 * recomputes the hash has deliberately re-bound, which is exactly the
 * act checkBinding's revision/digest comparison then judges.)
 */
export function verifyBindingHash(dtu) {
  const claimed = dtu?.binding?.hash;
  if (!dtu?.binding || typeof claimed !== "string" || !claimed) {
    return { ok: false, error: "binding_hash_mismatch", reason: "script DTU carries no binding hash — declaration is unverified, refusing" };
  }
  if (dtu.binding.designId !== dtu.designId
    || dtu.binding.revision !== dtu.revision
    || (dtu.binding.designDigest ?? null) !== (dtu.designDigest ?? null)) {
    return { ok: false, error: "binding_hash_mismatch", reason: "binding block disagrees with the declaration (designId/revision/designDigest) — tampered or corrupt DTU, refusing" };
  }
  const recomputed = sha256Hex(canonicalStringify(declarationOf(dtu)));
  if (recomputed !== claimed.toLowerCase()) {
    return {
      ok: false, error: "binding_hash_mismatch", recomputedHash: recomputed, bindingHash: claimed,
      reason: "binding hash mismatch: the declaration (params/outputs/title/design binding) was edited after createScriptDtu hashed it — refusing to run the edited script under the original binding; re-create/re-bind deliberately",
    };
  }
  return { ok: true, bindingHash: claimed };
}

/**
 * Re-validate a stored declaration at run/firmware time: port shapes,
 * reserved names, envelopes, expression identifiers and dimension
 * algebra. Catches legacy DTUs created before a rule existed (and
 * re-hashed edits) that the hash alone cannot. Returns fresh port
 * declarations with factors recomputed from the units.
 */
function validateStoredDeclaration(dtu) {
  const errors = [];
  if (!Array.isArray(dtu?.params) || !dtu.params.length) errors.push("params must be a non-empty array");
  if (!Array.isArray(dtu?.outputs) || !dtu.outputs.length) errors.push("outputs must be a non-empty array");
  if (errors.length) return { errors, params: [], outputs: [] };
  const params = dtu.params.map((p, i) => {
    const c = checkPortDecl(p, `params[${i}]`, errors, { needRange: true });
    if (p?.default != null) {
      if (!Number.isFinite(p.default)) errors.push(`params[${i}].default must be a finite number`);
      else if (c && c.min != null && (p.default < c.min || p.default > c.max)) {
        errors.push(`params[${i}].default ${p.default} is outside its own envelope [${c.min}, ${c.max}] ${c.unit}`);
      }
      if (!p.defaultSource) errors.push(`params[${i}]: a default must carry defaultSource (labelled default, never silent)`);
    }
    return c && { ...c, default: p.default ?? null, defaultSource: p.defaultSource ?? null };
  });
  const paramNames = new Set();
  for (const p of params) {
    if (!p) continue;
    if (paramNames.has(p.name)) errors.push(`duplicate parameter "${p.name}"`);
    paramNames.add(p.name);
  }
  const outputs = dtu.outputs.map((o, i) => {
    const c = checkPortDecl(o, `outputs[${i}]`, errors);
    const parsed = parseExpression(o?.expr);
    if (!parsed.ok) errors.push(`outputs[${i}] (${o?.name || "?"}): ${parsed.error}`);
    else {
      let undeclared = false;
      for (const name of parsed.identifiers) {
        if (!paramNames.has(name)) {
          undeclared = true;
          errors.push(`outputs[${i}] (${o.name}): expression uses undeclared parameter "${name}"`);
        }
      }
      if (!undeclared && c && params.every(Boolean)) {
        const dimCheck = checkExpressionDimension(o.expr, params, c);
        if (!dimCheck.ok) errors.push(`outputs[${i}] (${o.name}): ${dimCheck.error}`);
      }
    }
    return c && { ...c, expr: o.expr, identifiers: parsed.ok ? parsed.identifiers : [] };
  });
  const outNames = new Set();
  for (const o of outputs) {
    if (!o) continue;
    if (outNames.has(o.name)) errors.push(`duplicate output "${o.name}"`);
    outNames.add(o.name);
    if (paramNames.has(o.name)) errors.push(`output "${o.name}" shadows a parameter of the same name`);
  }
  return { errors, params, outputs };
}

/**
 * Is this DTU still bound to the design's current state?
 * checkBinding(dtu, { revision, designDigest? }) — stale when the
 * revision moved, or when both digests are known and differ. The
 * binding hash is recomputed first: a tampered declaration is
 * binding_hash_mismatch, never "bound". When either digest is omitted
 * the result carries digestUnchecked: true — the receipt must say the
 * digest leg was not checked, not imply it was.
 */
export function checkBinding(dtu, { revision, designDigest = null } = {}) {
  const digestUnchecked = !(dtu?.binding?.designDigest && designDigest);
  if (!dtu?.binding) return { ok: false, stale: true, digestUnchecked, reason: "not a bound script DTU" };
  const hash = verifyBindingHash(dtu);
  if (!hash.ok) return { ok: false, stale: true, error: hash.error, digestUnchecked, reason: hash.reason };
  if (!Number.isInteger(revision)) return { ok: false, stale: true, digestUnchecked, reason: "current revision not stated — binding cannot be verified" };
  if (revision !== dtu.binding.revision) {
    return { ok: true, stale: true, digestUnchecked, reason: `design is at revision ${revision}, script is bound to revision ${dtu.binding.revision} — re-bind deliberately after reviewing the change` };
  }
  if (dtu.binding.designDigest && designDigest && dtu.binding.designDigest !== designDigest) {
    return { ok: true, stale: true, digestUnchecked, reason: "design digest changed at the same revision number — content moved under the binding" };
  }
  return { ok: true, stale: false, digestUnchecked, reason: "bound to current revision" + (digestUnchecked ? " (digest not checked)" : " and digest") };
}

// Dimensions where zero/negative is never a physical part.
const POSITIVE_DIMS = new Set(["length", "area", "volume", "mass", "density", "temperature"]);

/**
 * Run a script DTU inside its envelope.
 * runScript(dtu, { values: { param: numberInDeclaredUnit },
 *                  currentRevision, currentDigest? })
 * Refuses (never clamps, never defaults silently): binding-hash
 * mismatch (declaration edited after creation), stale binding,
 * dimension-mismatched expression, missing parameter without a
 * labelled default, value outside the declared range, non-finite or
 * out-of-range or dimension-absurd output. The receipt flags
 * digestUnchecked when either digest was omitted.
 */
export function runScript(dtu, { values = {}, currentRevision, currentDigest = null } = {}) {
  if (!dtu?.binding || !Array.isArray(dtu.params)) return invalid("not a script DTU from createScriptDtu");
  const binding = checkBinding(dtu, { revision: currentRevision, designDigest: currentDigest });
  if (binding.error === "binding_hash_mismatch") {
    return { ok: false, error: "binding_hash_mismatch", message: binding.reason, binding, digestUnchecked: binding.digestUnchecked };
  }
  if (binding.stale) return { ok: false, error: "stale_binding", message: binding.reason, binding, digestUnchecked: binding.digestUnchecked };
  const decl = validateStoredDeclaration(dtu);
  if (decl.errors.length) return invalid(decl.errors);

  const errors = [];
  const used = {};
  const provenance = [];
  for (const name of Object.keys(values || {})) {
    if (!decl.params.some((p) => p.name === name)) errors.push(`unknown parameter "${name}" — declared: ${decl.params.map((p) => p.name).join(", ")}`);
  }
  for (const p of decl.params) {
    let v = values?.[p.name];
    let from = "stated";
    if (v == null) {
      if (p.default != null) { v = p.default; from = `default: ${p.defaultSource}`; }
      else { errors.push(`missing parameter ${p.name} (${p.unit}, envelope [${p.min}, ${p.max}]) — ask, don't assume`); continue; }
    }
    if (typeof v !== "number" || !Number.isFinite(v)) { errors.push(`parameter ${p.name} must be a finite number in ${p.unit}`); continue; }
    if (v < p.min || v > p.max) {
      errors.push(`parameter ${p.name} = ${v} ${p.unit} is outside its safety envelope [${p.min}, ${p.max}] ${p.unit} — refused, not clamped`);
      continue;
    }
    used[p.name] = v;
    provenance.push({ param: p.name, value: v, unit: p.unit, from });
  }
  if (errors.length) return invalid(errors);

  const outputs = {};
  for (const o of decl.outputs) {
    const r = evaluateExpression(o.expr, used);
    if (!r.ok) return { ok: false, error: "expression_refused", message: `output ${o.name}: ${r.message}` };
    const v = r.value;
    if (POSITIVE_DIMS.has(o.dim) && !(v > 0)) {
      return invalid(`output ${o.name} = ${v} ${o.unit}: a ${o.dim} of zero or less is not a part — check parameters against the envelope`);
    }
    if (o.min != null && v < o.min) return invalid(`output ${o.name} = ${v} ${o.unit} is below its declared minimum ${o.min} ${o.unit}`);
    if (o.max != null && v > o.max) return invalid(`output ${o.name} = ${v} ${o.unit} is above its declared maximum ${o.max} ${o.unit}`);
    const si = o.factor != null ? v * o.factor : null;
    if (si != null && !Number.isFinite(si)) return invalid(`output ${o.name}: SI value is not finite — refused`);
    outputs[o.name] = { value: v, unit: o.unit, dim: o.dim, si, expr: o.expr };
  }
  return {
    ok: true, designId: dtu.designId, revision: dtu.revision,
    bindingHash: dtu.binding.hash, digestUnchecked: binding.digestUnchecked,
    params: provenance, outputs,
    note: "Computed by the safe expression evaluator inside the declared envelope; no code was executed."
      + (binding.digestUnchecked ? " Design digest was not checked (omitted on one side)." : ""),
  };
}

/**
 * Firmware skeleton text for a script DTU. Labelled not-flashable:
 * constants from the declaration, TODOs where behaviour would go.
 * This generates text for a human to finish — it is not firmware,
 * has no toolchain, target or safety claim.
 *
 * The binding hash is recomputed first (a tampered declaration gets no
 * skeleton under the original binding), the declaration is
 * re-validated (dimension algebra included), and EVERY interpolated
 * string is comment-sanitised: comment terminators (star-slash), CR
 * and LF are stripped from target / id / title / designId /
 * defaultSource / names / units / expressions, so no field can break
 * out of its comment and inject code into the skeleton text.
 */
const commentSafe = (value) => {
  let s = String(value ?? "").replace(/[\r\n]+/g, " ");
  // Loop: removing one terminator can re-form another ("**//" → "*/").
  while (s.includes("*/")) s = s.replace(/\*\//g, "");
  return s;
};

export function firmwareSkeleton(dtu, { target = "unspecified MCU", currentDigest = null } = {}) {
  if (!dtu?.binding) return invalid("not a script DTU from createScriptDtu");
  const hash = verifyBindingHash(dtu);
  const digestUnchecked = !(dtu.binding.designDigest && currentDigest);
  if (!hash.ok) {
    return { ok: false, error: "binding_hash_mismatch", message: hash.reason, digestUnchecked };
  }
  if (!digestUnchecked && dtu.binding.designDigest !== currentDigest) {
    return { ok: false, error: "stale_binding", message: "design digest changed — content moved under the binding", digestUnchecked };
  }
  const decl = validateStoredDeclaration(dtu);
  if (decl.errors.length) return invalid(decl.errors);
  const safeTarget = commentSafe(target);
  const lines = [
    "/* ============================================================",
    " * NOT FLASHABLE — generated skeleton, do not deploy.",
    ` * Source: parametric script DTU "${commentSafe(dtu.id)}" bound to design`,
    ` * ${commentSafe(dtu.designId)} revision ${dtu.revision} (binding ${commentSafe(String(dtu.binding.hash).slice(0, 16))}…).`,
    ` * Title: ${commentSafe(dtu.title)}`,
    ` * Target stated by requester: ${safeTarget} (unverified).`,
    " * No toolchain, pin map, timing or safety behaviour is implied.",
    " * A human must implement, review and test every TODO below.",
    " * ============================================================ */",
    "",
    "#include <stdint.h>",
    "#include <stdbool.h>",
    "",
    "/* Declared parameters (values in the stated unit; envelope = the",
    " * script DTU safety envelope — enforce it on any input path). */",
  ];
  for (const p of decl.params) {
    lines.push(`/* ${commentSafe(p.name)}: ${commentSafe(p.dim)}, ${commentSafe(p.unit)}, envelope [${p.min}, ${p.max}]${p.default != null ? `, default ${p.default} (${commentSafe(p.defaultSource)})` : ", no default"} */`);
    lines.push(`static const double PARAM_${p.name.toUpperCase()}_MIN = ${p.min}; /* ${commentSafe(p.unit)} */`);
    lines.push(`static const double PARAM_${p.name.toUpperCase()}_MAX = ${p.max}; /* ${commentSafe(p.unit)} */`);
  }
  lines.push("", "/* Declared outputs (arithmetic over parameters in the DTU; the",
    " * expressions are reproduced as comments, not compiled logic). */");
  for (const o of decl.outputs) {
    lines.push(`/* ${commentSafe(o.name)} [${commentSafe(o.unit)}] = ${commentSafe(o.expr)} */`);
  }
  lines.push(
    "",
    "/* TODO(human): sensor/actuator pin map and electrical limits. */",
    "/* TODO(human): input validation against the envelopes above. */",
    "/* TODO(human): fail-safe state on out-of-envelope or stale data. */",
    "/* TODO(human): watchdog, timing budget, and test evidence. */",
    "",
    "int main(void) {",
    "    /* TODO(human): initialise hardware. Nothing here runs yet. */",
    "    for (;;) {",
    "        /* TODO(human): read inputs, check envelopes, act, or fail safe. */",
    "    }",
    "}",
    "",
  );
  return {
    ok: true, flashable: false,
    label: "NOT FLASHABLE — skeleton text only, no firmware behaviour",
    target: safeTarget, bindingHash: dtu.binding.hash, digestUnchecked,
    text: lines.join("\n"),
  };
}
