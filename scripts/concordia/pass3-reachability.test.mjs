// Concordia Pass 3 pin, Pass 4/5/6 hardened (RE-AUDIT-3/4/5):
// consumer reachability + master-flag + HUD gate.
// Hardening: block+line comments AND string/char literals stripped
// (length-preserving) before parsing; a call site counts only inside
// a reachable method span (Update/OnGUI/HitScan/Refresh/Send/Start/
// Awake/OnEnable/FixedUpdate/LateUpdate — panel button handlers live
// inside OnGUI) and never inside an if(false)/while(false) dead
// branch; SystemConsumerLines must be CALLED from ConcordiaHUD.OnGUI
// and its lines array must carry all six model lines; Visible toggle
// asserted inside ConcordiaHUD.Update with F10 + MasterOn in the same
// method block; Vendor Buy call site + newSparksBalance parse/shown +
// 402 branch + storefront record-only asserted.
// Fail-before demonstrated Pass 4: hardened pin fails on Pass 2 head
// tree (CONCORDIA_PIN_ROOT fixture) and on a dead-branch fixture
// (TrackQuest call moved into if(false) + comment/string mentions).
// C# compile remains proof-blocked-runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { concordiaSystemCatalog, dispatchConcordiaSystem }
  from "../../server/lib/concordia-integration-index.js";

const ROOT = process.env.CONCORDIA_PIN_ROOT
  ? path.resolve(process.env.CONCORDIA_PIN_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const S = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/";

// Length-preserving strip: block comments, line comments, regular /
// verbatim / interpolated strings, char literals -> spaces (newlines
// kept), so offsets and brace matching stay valid and a mention in a
// comment or string can never count as a call site.
function stripCs(src) {
  const out = src.split("");
  const blank = (a, b) => {
    for (let i = a; i < b && i < out.length; i++)
      if (out[i] !== "\n") out[i] = " ";
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1] || "";
    if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      blank(i, stop); i = stop;
    } else if (c === "/" && n === "/") {
      let stop = src.indexOf("\n", i);
      if (stop < 0) stop = src.length;
      blank(i, stop); i = stop;
    } else if ((c === "@" || c === "$") && n === '"'
        || c === "$" && n === "@" && src[i + 2] === '"'
        || c === "@" && n === "$" && src[i + 2] === '"') {
      // Verbatim / interpolated-verbatim: ends at unescaped "" pair end.
      let j = src.indexOf('"', i) + 1;
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') { j += 2; continue; }
          j++; break;
        }
        j++;
      }
      blank(i, j); i = j;
    } else if (c === '"' || (c === "$" && n === '"')) {
      let j = c === "$" ? i + 2 : i + 1;
      while (j < src.length && src[j] !== "\n") {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === '"') { j++; break; }
        j++;
      }
      blank(i, j); i = j;
    } else if (c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== "\n") {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "'") { j++; break; }
        j++;
      }
      // Only blank plausible char literals (short), not apostrophes
      // in already-stripped comment space.
      if (j - i <= 6) { blank(i, j); i = j; } else i++;
    } else i++;
  }
  return out.join("");
}

function braceSpan(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return [openIdx, i];
  }
  return [openIdx, text.length];
}

const REACHABLE = ["Update", "OnGUI", "HitScan", "Refresh", "Send",
  "Start", "Awake", "OnEnable", "FixedUpdate", "LateUpdate"];

// Spans of reachable method bodies in stripped text.
function reachableSpans(text) {
  const spans = [];
  const re = new RegExp("\\b(" + REACHABLE.join("|")
    + ")\\s*\\([^)]*\\)\\s*\\{", "g");
  for (const m of text.matchAll(re)) {
    // Skip call sites masquerading as declarations: a declaration has
    // a return type / modifier before the name on the same statement.
    const before = text.slice(Math.max(0, m.index - 80), m.index);
    if (/[.=]\s*$/.test(before.trimEnd().slice(-2))) continue;
    if (!/\b(void|bool|Task|IEnumerator|async|public|private|protected|internal|static|override)\b[^;{}]*$/.test(before)
        && !/^\s*$/.test(before.split("\n").pop())) continue;
    const open = m.index + m[0].length - 1;
    spans.push({ method: m[1], span: braceSpan(text, open) });
  }
  return spans;
}

// Pass 6 (RE-AUDIT-5): principled structural reachability analysis.
// Constant folding: recursive-descent evaluation of boolean/integer
// expressions (parentheses, !, unary -, &&, ||, comparisons,
// arithmetic) with an environment for for-loop initializers, so
// (false), false||false, 1==0||false, !true&&true, for(i=0;i<0;)
// are all constant-false, not fixture-listed strings. Gate analysis:
// MasterOn and F10 must appear as POSITIVE top-level conjuncts, so
// !MasterOn, MasterOn==false, and (MasterOn&&F10)||x all fail.
// Dominance: a small statement parser (block/if/else/loops/try/
// switch/simple) decides whether a return/throw is guaranteed to
// execute before a target index — nested unconditional blocks and
// returns inside the gated block cut reachability; a return inside
// a sibling conditional does not; both-branches-exit does.
// APPROXIMATION LIMITS (named, not proof): this is not a compiler
// or full CFG. It does not model goto/labels, exceptions beyond
// try/catch/finally shape, loop break/continue dataflow beyond the
// constant-true check, contradictory non-gate guards, aliasing,
// lambdas/local functions as separate flow, virtual dispatch,
// reflection, or preprocessor directives. C# compile remains
// proof-blocked-runner.
function evalConstant(expr, env = {}) {
  const tokens = [];
  const re = /\s*(?:(\d+(?:\.\d+)?|\.\d+)[fFdDmM]?|(true|false)\b|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)|(==|!=|<=|>=|&&|\|\||[()!<>+\-*/%]))/y;
  let i = 0;
  while (i < expr.length) {
    if (/^\s+$/.test(expr.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(expr);
    if (!m) return { known: false };
    i = re.lastIndex;
    if (m[1] !== undefined) tokens.push({ t: "num", v: Number(m[1]) });
    else if (m[2] !== undefined) tokens.push({ t: "bool", v: m[2] === "true" });
    else if (m[3] !== undefined) tokens.push({ t: "id", v: m[3] });
    else tokens.push({ t: "op", v: m[4] });
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = (v) => { if (peek()?.v === v) { pos++; return true; } return false; };
  const unk = { known: false };
  function parseOr() {
    let l = parseAnd();
    while (eat("||")) {
      const r = parseAnd();
      if (l.known && l.value === true) l = { known: true, value: true };
      else if (l.known && r.known) l = { known: true, value: !!(l.value || r.value) };
      else if (r.known && r.value === true) l = { known: true, value: true };
      else l = unk;
    }
    return l;
  }
  function parseAnd() {
    let l = parseEq();
    while (eat("&&")) {
      const r = parseEq();
      if (l.known && l.value === false) l = { known: true, value: false };
      else if (r.known && r.value === false) l = { known: true, value: false };
      else if (l.known && r.known) l = { known: true, value: !!(l.value && r.value) };
      else l = unk;
    }
    return l;
  }
  function parseEq() {
    let l = parseRel();
    for (;;) {
      if (eat("==")) { const r = parseRel();
        l = l.known && r.known ? { known: true, value: l.value === r.value } : unk; }
      else if (eat("!=")) { const r = parseRel();
        l = l.known && r.known ? { known: true, value: l.value !== r.value } : unk; }
      else return l;
    }
  }
  function parseRel() {
    let l = parseAdd();
    for (;;) {
      const op = ["<=", ">=", "<", ">"].find((o) => peek()?.v === o);
      if (!op) return l;
      pos++;
      const r = parseAdd();
      if (!(l.known && r.known
          && typeof l.value === "number" && typeof r.value === "number")) l = unk;
      else l = { known: true, value:
        { "<": l.value < r.value, ">": l.value > r.value,
          "<=": l.value <= r.value, ">=": l.value >= r.value }[op] };
    }
  }
  function parseAdd() {
    let l = parseMul();
    for (;;) {
      if (eat("+")) { const r = parseMul();
        l = l.known && r.known ? { known: true, value: l.value + r.value } : unk; }
      else if (eat("-")) { const r = parseMul();
        l = l.known && r.known ? { known: true, value: l.value - r.value } : unk; }
      else return l;
    }
  }
  function parseMul() {
    let l = parseUnary();
    for (;;) {
      if (eat("*")) { const r = parseUnary();
        l = l.known && r.known ? { known: true, value: l.value * r.value } : unk; }
      else if (eat("/")) { const r = parseUnary();
        l = l.known && r.known && r.value !== 0
          ? { known: true, value: l.value / r.value } : unk; }
      else if (eat("%")) { const r = parseUnary();
        l = l.known && r.known && r.value !== 0
          ? { known: true, value: l.value % r.value } : unk; }
      else return l;
    }
  }
  function parseUnary() {
    if (eat("!")) { const v = parseUnary();
      return v.known ? { known: true, value: !v.value } : unk; }
    if (eat("-")) { const v = parseUnary();
      return v.known && typeof v.value === "number"
        ? { known: true, value: -v.value } : unk; }
    if (eat("+")) return parseUnary();
    return parsePrimary();
  }
  function parsePrimary() {
    const tok = tokens[pos++];
    if (!tok) return unk;
    if (tok.v === "(") { const v = parseOr(); eat(")"); return v; }
    if (tok.t === "num" || tok.t === "bool") return { known: true, value: tok.v };
    if (tok.t === "id" && Object.hasOwn(env, tok.v))
      return { known: true, value: env[tok.v] };
    return unk;
  }
  if (!tokens.length) return unk;
  const v = parseOr();
  return pos === tokens.length ? v : unk;
}
const constValue = (expr, env) => {
  const v = evalConstant(expr, env);
  return v.known ? v.value : undefined;
};
const isConstantFalse = (cond, env) => constValue(cond, env) === false;
const isConstantTrue = (cond, env) => constValue(cond, env) === true;

function splitTopLevel(expr, op) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < expr.length; i++) {
    if ("([{".includes(expr[i])) depth++;
    else if (")]}".includes(expr[i])) depth--;
    else if (depth === 0 && expr.startsWith(op, i)) {
      parts.push(expr.slice(start, i)); start = i + op.length; i += op.length - 1;
    }
  }
  parts.push(expr.slice(start));
  return parts;
}
function stripOuterParens(expr) {
  let e = expr.trim();
  while (e.startsWith("(") && e.endsWith(")")) {
    let depth = 0, wraps = true;
    for (let i = 0; i < e.length; i++) {
      if (e[i] === "(") depth++;
      else if (e[i] === ")" && --depth === 0 && i < e.length - 1) wraps = false;
    }
    if (!wraps) break;
    e = e.slice(1, -1).trim();
  }
  return e;
}
// Positive gate: MasterOn AND F10 as positive top-level conjuncts.
// Negated / equality-false / OR-wrapped forms do not count.
function positiveGate(cond) {
  const conjuncts = [];
  const flatten = (e) => {
    const parts = splitTopLevel(stripOuterParens(e), "&&");
    if (parts.length === 1) conjuncts.push(stripOuterParens(parts[0]));
    else parts.forEach(flatten);
  };
  flatten(cond);
  const norm = conjuncts.map((c) => c.replace(/\s+/g, ""));
  const master = norm.some((c) =>
    /^(?:[A-Za-z_]\w*\.)*MasterOn(?:==true|!=false)?$/.test(c)
    || /^(?:true==|false!=)(?:[A-Za-z_]\w*\.)*MasterOn$/.test(c));
  const f10 = norm.some((c) =>
    /^(?:[A-Za-z_]\w*\.)*Input\.GetKeyDown\(KeyCode\.F10\)(?:==true|!=false)?$/.test(c)
    || /^(?:true==|false!=)(?:[A-Za-z_]\w*\.)*Input\.GetKeyDown\(KeyCode\.F10\)$/.test(c));
  return master && f10;
}
// Contradictory ancestor guard for the toggle: MasterOn/F10 negated
// or equality-false as a top-level conjunct of an enclosing if.
function negatedGate(cond) {
  const conjuncts = [];
  const flatten = (e) => {
    const parts = splitTopLevel(stripOuterParens(e), "&&");
    if (parts.length === 1) conjuncts.push(stripOuterParens(parts[0]));
    else parts.forEach(flatten);
  };
  flatten(cond);
  return conjuncts.some((c0) => {
    const c = c0.replace(/\s+/g, "");
    return /^!(?:\(?(?:[A-Za-z_]\w*\.)*MasterOn\)?)$/.test(c)
      || /^(?:[A-Za-z_]\w*\.)*MasterOn(?:==false|!=true)$/.test(c)
      || /^!(?:\(?(?:[A-Za-z_]\w*\.)*Input\.GetKeyDown\(KeyCode\.F10\)\)?)$/.test(c)
      || /^(?:[A-Za-z_]\w*\.)*Input\.GetKeyDown\(KeyCode\.F10\)(?:==false|!=true)$/.test(c);
  });
}

// ---- statement parser (structural approximation, limits above) ----
function findParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return text.length - 1;
}
function parseBlockContents(text, start, end) {
  const children = [];
  let i = start;
  while (i < end) {
    while (i < end && /[\s;]/.test(text[i])) i++;
    if (i >= end) break;
    const node = parseStatement(text, i, end);
    if (!node || node.end <= i) break;
    children.push(node);
    i = node.end;
  }
  return { kind: "block", start, end, children };
}
function parseStatement(text, start, limit) {
  let i = start;
  while (i < limit && /\s/.test(text[i])) i++;
  const kw = (text.slice(i, limit).match(/^[A-Za-z_]\w*/) || [""])[0];
  const afterKw = i + kw.length;
  const skipWs = (j) => { while (j < limit && /\s/.test(text[j])) j++; return j; };
  if (text[i] === "{") {
    const span = braceSpan(text, i);
    const inner = parseBlockContents(text, i + 1, Math.min(span[1], limit));
    return { kind: "block", start: i, end: Math.min(span[1] + 1, limit),
      children: inner.children };
  }
  if (kw === "if" || kw === "while" || kw === "for" || kw === "foreach"
      || kw === "switch" || kw === "lock" || kw === "fixed") {
    const open = skipWs(afterKw);
    if (text[open] !== "(") return parseSimple(text, i, limit);
    const close = findParen(text, open);
    const header = text.slice(open + 1, close);
    const body = parseStatement(text, close + 1, limit);
    if (kw === "if") {
      let elseNode = null, end = body.end;
      const j = skipWs(body.end);
      if (/^else\b/.test(text.slice(j, limit))) {
        elseNode = parseStatement(text, j + 4, limit);
        end = elseNode.end;
      }
      return { kind: "if", start: i, end, cond: header,
        then: body, else: elseNode };
    }
    if (kw === "for") {
      const parts = splitTopLevel(header, ";");
      const env = {};
      let cond = header;
      if (parts.length === 3) {
        cond = parts[1];
        for (const decl of splitTopLevel(parts[0], ",")) {
          const m = decl.match(/([A-Za-z_]\w*)\s*=\s*(.+)$/);
          if (m) { const v = constValue(m[2], env);
            if (v !== undefined) env[m[1]] = v; }
        }
      }
      return { kind: "loop", start: i, end: body.end, cond, env, body };
    }
    if (kw === "while")
      return { kind: "loop", start: i, end: body.end, cond: header, body };
    if (kw === "foreach" || kw === "switch")
      return { kind: "conditional", start: i, end: body.end, body };
    return { kind: "wrapper", start: i, end: body.end, children: [body] };
  }
  if (kw === "do") {
    const body = parseStatement(text, afterKw, limit);
    let j = skipWs(body.end);
    let cond = "";
    if (/^while\b/.test(text.slice(j, limit))) {
      const open = skipWs(j + 5);
      if (text[open] === "(") {
        const close = findParen(text, open);
        cond = text.slice(open + 1, close);
        j = close + 1;
      }
    }
    if (text[skipWs(j)] === ";") j = skipWs(j) + 1;
    return { kind: "do", start: i, end: j, cond, body };
  }
  if (kw === "try") {
    const tryBlock = parseStatement(text, afterKw, limit);
    const catches = [];
    let finallyBlock = null, j = skipWs(tryBlock.end);
    while (/^catch\b/.test(text.slice(j, limit))) {
      let k = skipWs(j + 5);
      if (text[k] === "(") k = findParen(text, k) + 1;
      const c = parseStatement(text, k, limit);
      catches.push(c); j = skipWs(c.end);
    }
    if (/^finally\b/.test(text.slice(j, limit))) {
      finallyBlock = parseStatement(text, j + 7, limit);
      j = finallyBlock.end;
    }
    return { kind: "try", start: i, end: j, tryBlock, catches, finallyBlock };
  }
  if (kw === "checked" || kw === "unchecked" || kw === "unsafe") {
    const j = skipWs(afterKw);
    if (text[j] === "{") {
      const inner = parseStatement(text, j, limit);
      return { kind: "wrapper", start: i, end: inner.end, children: [inner] };
    }
  }
  if (kw === "using") {
    const j = skipWs(afterKw);
    if (text[j] === "(") {
      const close = findParen(text, j);
      const body = parseStatement(text, close + 1, limit);
      return { kind: "wrapper", start: i, end: body.end, children: [body] };
    }
  }
  return parseSimple(text, i, limit);
}
function parseSimple(text, start, limit) {
  let paren = 0, bracket = 0;
  for (let i = start; i < limit; i++) {
    const c = text[i];
    if (c === "(") paren++;
    else if (c === ")") paren--;
    else if (c === "[") bracket++;
    else if (c === "]") bracket--;
    else if (c === "{" && paren === 0 && bracket === 0) {
      const span = braceSpan(text, i);
      const head = text.slice(start, i);
      // Local function declaration: body brace ends the statement.
      if (!head.includes("=")
          && /\b(?:void|bool|string|int|float|Task|IEnumerator)\s+\w+\s*\([^)]*\)\s*$/.test(head))
        return { kind: "simple", start, end: Math.min(span[1] + 1, limit) };
      i = span[1]; // lambda / object / array initializer: skip body
    } else if (c === ";" && paren === 0 && bracket === 0)
      return { kind: "simple", start, end: i + 1 };
    else if (c === "}" && paren === 0 && bracket === 0)
      return { kind: "simple", start, end: i };
  }
  return { kind: "simple", start, end: limit };
}
function childNodes(node) {
  if (!node) return [];
  if (node.children) return node.children;
  if (node.kind === "if") return [node.then, node.else].filter(Boolean);
  if (node.body) return [node.body];
  if (node.kind === "try")
    return [node.tryBlock, ...node.catches, node.finallyBlock].filter(Boolean);
  return [];
}
function collectDead(node, dead = []) {
  if (!node) return dead;
  if (node.kind === "if") {
    const v = constValue(node.cond);
    if (v === false) { dead.push([node.then.start, node.then.end]);
      collectDead(node.else, dead); }
    else if (v === true) {
      if (node.else) dead.push([node.else.start, node.else.end]);
      collectDead(node.then, dead);
    } else { collectDead(node.then, dead); collectDead(node.else, dead); }
    return dead;
  }
  if (node.kind === "loop" && isConstantFalse(node.cond, node.env)) {
    dead.push([node.body.start, node.body.end]);
    return dead;
  }
  for (const c of childNodes(node)) collectDead(c, dead);
  return dead;
}
function guaranteedExit(node, text) {
  if (!node) return false;
  if (node.kind === "simple")
    return /^(return|throw)\b/.test(text.slice(node.start, node.end).trim());
  if (node.kind === "block" || node.kind === "wrapper")
    return node.children.some((c) => guaranteedExit(c, text));
  if (node.kind === "if") {
    const v = constValue(node.cond);
    if (v === true) return guaranteedExit(node.then, text);
    if (v === false) return node.else ? guaranteedExit(node.else, text) : false;
    return !!node.else && guaranteedExit(node.then, text)
      && guaranteedExit(node.else, text);
  }
  if (node.kind === "loop") {
    if (!isConstantTrue(node.cond, node.env)) return false;
    if (!guaranteedExit(node.body, text)) return false;
    const bodyText = text.slice(node.body.start, node.body.end);
    const exitAt = bodyText.search(/\b(return|throw)\b/);
    const breakAt = bodyText.search(/\b(break|continue)\b/);
    return breakAt < 0 || (exitAt >= 0 && exitAt < breakAt);
  }
  if (node.kind === "do") return guaranteedExit(node.body, text);
  if (node.kind === "try") {
    if (node.finallyBlock && guaranteedExit(node.finallyBlock, text)) return true;
    return guaranteedExit(node.tryBlock, text)
      && node.catches.every((c) => guaranteedExit(c, text));
  }
  return false;
}
// True when a return/throw is guaranteed to execute before target
// within this method node (dominance approximation, limits above).
function exitDominatesBefore(node, target, text) {
  if (!node || target < node.start || target >= node.end) return false;
  if (node.kind === "block" || node.kind === "wrapper") {
    for (const child of node.children) {
      if (target >= child.start && target < child.end)
        return exitDominatesBefore(child, target, text);
      if (child.end <= target && guaranteedExit(child, text)) return true;
      if (child.start > target) break;
    }
    return false;
  }
  if (node.kind === "if") {
    if (target >= node.then.start && target < node.then.end)
      return constValue(node.cond) === false
        || exitDominatesBefore(node.then, target, text);
    if (node.else && target >= node.else.start && target < node.else.end)
      return constValue(node.cond) === true
        || exitDominatesBefore(node.else, target, text);
    return false;
  }
  if (node.body && target >= node.body.start && target < node.body.end)
    return exitDominatesBefore(node.body, target, text);
  if (node.kind === "try") {
    for (const c of childNodes(node))
      if (target >= c.start && target < c.end)
        return exitDominatesBefore(c, target, text);
  }
  return false;
}
function collectIfs(node, out = []) {
  if (!node) return out;
  if (node.kind === "if") out.push(node);
  for (const c of childNodes(node)) collectIfs(c, out);
  return out;
}
// Ancestor if-conditions enclosing target (for contradictory guards).
function ancestorConds(node, target, acc = []) {
  if (!node || target < node.start || target >= node.end) return null;
  if (node.kind === "if") {
    if (target >= node.then.start && target < node.then.end)
      return ancestorConds(node.then, target, [...acc, node.cond])
        ?? [...acc, node.cond];
    if (node.else && target >= node.else.start && target < node.else.end)
      return ancestorConds(node.else, target, [...acc, "!(" + node.cond + ")"])
        ?? [...acc, "!(" + node.cond + ")"];
    return acc;
  }
  for (const c of childNodes(node)) {
    if (target >= c.start && target < c.end)
      return ancestorConds(c, target, acc) ?? acc;
  }
  return acc;
}

function csFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = dir + e.name;
    if (e.isDirectory()) out.push(...csFiles(p + "/"));
    else if (e.name.endsWith(".cs")) out.push(p);
  }
  return out;
}
const FILES = csFiles(S).map((p) => {
  const text = stripCs(read(p));
  return { path: p, text, reach: reachableSpans(text) };
});
const fileOf = (suffix) => FILES.find((f) => f.path.endsWith(suffix));
const inSpan = (idx, span) => idx >= span[0] && idx <= span[1];

// Parsed method node + dead ranges, cached on the span record.
function methodInfo(file, info) {
  const span = info.span ?? info;
  if (!span.node) {
    span.node = parseBlockContents(file.text, span[0] + 1, span[1]);
    span.node.start = span[0]; span.node.end = span[1] + 1;
    span.dead = collectDead(span.node);
  }
  return span;
}
function indexReachable(file, info, idx) {
  methodInfo(file, info.span ?? info);
  const node = (info.span ?? info).node;
  const dead = (info.span ?? info).dead;
  return !dead.some((d) => idx >= d[0] && idx < d[1])
    && !exitDominatesBefore(node, idx, file.text);
}

// Reachable external call sites of `name(`: inside a reachable method
// span, outside constant-false dead branches, not dominated by a
// guaranteed return/throw, not the declaration. Panel methods may be
// called from their own panel OnGUI (button handler); every other
// consumer must be called from a different file than its definition.
function reachableCalls(name, definingSuffix, allowOwnPanel = false) {
  const hits = [];
  const re = new RegExp("\\b" + name + "\\s*\\(", "g");
  for (const f of FILES) {
    const own = f.path.endsWith(definingSuffix);
    if (own && !allowOwnPanel) continue;
    for (const m of f.text.matchAll(re)) {
      const before = f.text.slice(Math.max(0, m.index - 60), m.index);
      if (/\b(public|private|protected|internal|static|async|Task|void|bool|string)\s+[\w<>\[\]]*\s*$/.test(before)
        && !before.includes(".") && !before.includes("=")
        && !before.includes("return") && !before.includes("(")
        && !before.includes("_ =")) continue; // declaration
      const ctx = f.reach.find((r) => inSpan(m.index, r.span));
      if (!ctx) continue;
      if (!indexReachable(f, ctx, m.index)) continue;
      if (own && ctx.method !== "OnGUI") continue;
      hits.push(f.path.replace(S, "") + ":" + ctx.method);
    }
  }
  return hits;
}

// Method body span + parsed node by name in one file (stripped text).
function methodSpan(file, name) {
  const re = new RegExp("\\b" + name + "\\s*\\([^)]*\\)\\s*\\{", "g");
  for (const m of file.text.matchAll(re)) {
    const before = file.text.slice(Math.max(0, m.index - 80), m.index);
    if (/[.=]\s*$/.test(before.trimEnd().slice(-2))) continue;
    const open = m.index + m[0].length - 1;
    const span = braceSpan(file.text, open);
    const info = { span, body: file.text.slice(span[0], span[1] + 1) };
    methodInfo(file, info);
    info.node = info.span.node; info.dead = info.span.dead;
    return info;
  }
  return null;
}
// Synthetic-source helpers: same analysis the real assertions use.
function syntheticMethod(src, name) {
  const file = { path: "synthetic.cs", text: stripCs(src) };
  const info = methodSpan(file, name);
  return info ? { file, info } : null;
}
function toggleReachable(src) {
  const found = syntheticMethod(src, "Update");
  if (!found) return false;
  const { file, info } = found;
  const gated = collectIfs(info.node).filter((n) => positiveGate(n.cond));
  const toggles = [...file.text.matchAll(/\.Visible\s*=\s*!\s*\w+\.Visible/g)]
    .map((m) => m.index).filter((idx) => inSpan(idx, info.span));
  return toggles.length >= 1 && toggles.every((idx) =>
    gated.some((g) => idx >= g.then.start && idx < g.then.end)
    && indexReachable(file, info, idx)
    && !(ancestorConds(info.node, idx) || []).some(negatedGate));
}
function callReachable(src, method, name) {
  const found = syntheticMethod(src, method);
  if (!found) return false;
  const { file, info } = found;
  const re = new RegExp("\\b" + name + "\\s*\\(", "g");
  return [...file.text.matchAll(re)].some((m) =>
    inSpan(m.index, info.span) && indexReachable(file, info, m.index));
}
function buyReachable(src) {
  const gui = syntheticMethod(src, "OnGUI");
  const buy = syntheticMethod(src, "Buy");
  if (!gui || !buy) return false;
  if (!callReachable(src, "OnGUI", "Buy")) return false;
  const tokens = [/Regex\.Match\(/, /bal\.Success/,
    /bal\.Groups\[1\]\.Value/, /Status\s*=\s*r\.status == 402/];
  return tokens.every((re) => {
    const m = buy.file.text.slice(buy.info.span[0], buy.info.span[1]).match(re);
    return !!m && indexReachable(buy.file, buy.info,
      buy.info.span[0] + m.index);
  });
}
function linesReachable(src) {
  return callReachable(src, "OnGUI", "SystemConsumerLines");
}

const CONSUMERS = [
  ["TrackQuest", "Aura/ConcordiaSystemConsumers.cs", false],
  ["ReportQuest", "Aura/ConcordiaSystemConsumers.cs", false],
  ["CombatStrike", "Aura/ConcordiaSystemConsumers.cs", false],
  ["ClassifyRest", "Aura/ConcordiaSystemConsumers.cs", false],
  ["FetchQuestJournal", "Aura/ConcordiaSystemConsumers.cs", false],
  ["RefreshViaSystem", "Aura/VendorPanel.cs", true],
  ["QuoteViaSystem", "Aura/VendorPanel.cs", true],
  ["RecordIntentViaSystem", "Aura/StorefrontPanel.cs", true],
];

test("every named consumer reachable from Update/OnGUI/gameplay method", () => {
  const report = {};
  for (const [name, def, ownPanel] of CONSUMERS) {
    let hits = reachableCalls(name, def, ownPanel);
    if (!ownPanel)
      hits = hits.filter((p) => !p.startsWith("Aura/VendorPanel.cs")
        && !p.startsWith("Aura/StorefrontPanel.cs")
        && !p.startsWith("Aura/ConcordiaSystemConsumers.cs"));
    report[name] = hits;
    assert.ok(hits.length >= 1,
      `${name} unreachable in reachable method (${JSON.stringify(report)})`);
  }
});

test("panel Visible toggle in HUD.Update same block F10+MasterOn; model lines called from OnGUI", () => {
  const hud = fileOf("ConcordiaHUD.cs");
  const panel = fileOf("Aura/ConcordiaSystemPanel.cs");
  const vendor = fileOf("Aura/VendorPanel.cs");
  const store = fileOf("Aura/StorefrontPanel.cs");
  assert.ok(hud && panel && vendor && store);
  const update = methodSpan(hud, "Update");
  assert.ok(update, "HUD.Update span");
  assert.match(update.body, /_relockCursorWhenFree/);
  // Pass 6 (RE-AUDIT-5): toggle inside a POSITIVE MasterOn+F10
  // conjunct gate (negated/equality-false/OR forms fail), every
  // toggle so gated, none in a constant-false dead branch, none
  // dominated by a guaranteed return/throw at any nesting depth,
  // no contradictory negated-gate ancestor.
  const gated = collectIfs(update.node).filter((n) => positiveGate(n.cond));
  assert.ok(gated.length >= 1, "positive F10+MasterOn gate in Update");
  const toggles = [...hud.text.matchAll(/\.Visible\s*=\s*!\s*\w+\.Visible/g)]
    .map((m) => m.index)
    .filter((idx) => inSpan(idx, update.span));
  assert.ok(toggles.length >= 1, "Visible toggle in Update");
  for (const idx of toggles) {
    assert.ok(gated.some((g) => idx >= g.then.start && idx < g.then.end),
      "Visible toggle outside positive F10+MasterOn gate at " + idx);
    assert.ok(indexReachable(hud, update, idx),
      "Visible toggle dead-branch/exit-dominated at " + idx);
    assert.ok(!(ancestorConds(update.node, idx) || []).some(negatedGate),
      "Visible toggle under contradictory negated gate at " + idx);
  }
  // HUD tracker TrackQuest call specifically (panel call site must
  // not mask a dead/exit-dominated HUD call).
  const trackCalls = [...hud.text.matchAll(/\bTrackQuest\s*\(/g)]
    .map((m) => m.index).filter((idx) => inSpan(idx, update.span));
  assert.ok(trackCalls.length >= 1, "TrackQuest call in HUD.Update");
  assert.ok(trackCalls.some((idx) => indexReachable(hud, update, idx)),
    "HUD TrackQuest call dead-branch/exit-dominated unreachable");
  // SystemConsumerLines CALLED from OnGUI, call itself reachable
  // (not constant-false dead, not exit-dominated).
  const ongui = methodSpan(hud, "OnGUI");
  assert.ok(ongui, "HUD.OnGUI span");
  const linesCalls = [...hud.text.matchAll(/\bSystemConsumerLines\s*\(/g)]
    .map((m) => m.index).filter((idx) => inSpan(idx, ongui.span));
  assert.ok(linesCalls.some((idx) => indexReachable(hud, ongui, idx)),
    "SystemConsumerLines call in OnGUI unreachable/dead");
  const lines = methodSpan(hud, "SystemConsumerLines");
  assert.ok(lines, "SystemConsumerLines span");
  assert.match(lines.body, /MasterOn/);
  for (const line of ["VendorLine", "StorefrontLine", "QuestLine",
    "CombatLine", "RestLine", "PlayerLine"])
    assert.match(lines.body,
      new RegExp("ConcordiaSystemConsumers\\." + line),
      line + " not in SystemConsumerLines array");
  assert.match(lines.body, /GUI\.Label\([\s\S]{0,200}lines\[i\]/);
  // Panel lines rendered in panel OnGUI body.
  const panelGui = methodSpan(panel, "OnGUI");
  assert.ok(panelGui, "panel OnGUI span");
  for (const line of ["VendorLine", "QuestLine", "CombatLine", "RestLine"])
    assert.match(panelGui.body,
      new RegExp("ConcordiaSystemConsumers\\." + line),
      line + " not rendered in panel OnGUI");
  for (const [name, f] of [["VendorPanel", vendor], ["StorefrontPanel", store]]) {
    const gui = methodSpan(f, "OnGUI");
    assert.ok(gui, name + " OnGUI span");
    assert.match(gui.body, /GUILayout\.Button/, name + " buttons in OnGUI");
    assert.match(f.text, /public bool Visible/, name + " Visible");
  }
});

test("Vendor Buy reachable + balance shown + 402 honest; storefront record-only", () => {
  const vendor = fileOf("Aura/VendorPanel.cs");
  const gui = methodSpan(vendor, "OnGUI");
  const buyCalls = [...vendor.text.matchAll(/\bBuy\s*\(/g)]
    .map((m) => m.index).filter((idx) => inSpan(idx, gui.span));
  assert.ok(buyCalls.some((idx) => indexReachable(vendor, gui, idx)),
    "Buy call in VendorPanel.OnGUI unreachable/dead/exit-dominated");
  const buy = methodSpan(vendor, "Buy");
  assert.ok(buy, "Buy span");
  // Balance parse + shown + 402 branch: each token occurrence must
  // itself be reachable inside Buy (not constant-false dead, not
  // exit-dominated) — a dead balance-parse branch fails here.
  for (const [label, re] of [
      ["Regex.Match", /Regex\.Match\(/],
      ["bal.Success", /bal\.Success/],
      ["bal.Groups[1].Value", /bal\.Groups\[1\]\.Value/],
      ["r.status == 402", /r\.status == 402/],
      ["Status = r.status == 402", /Status = r\.status == 402/],
      ["EscapeDataString(npcId)", /Uri\.EscapeDataString\(npcId\)/],
      ["Escape(itemId)", /ConcordiaSystemClient\.Escape\(itemId\)/]]) {
    const hits = [...vendor.text.matchAll(new RegExp(re.source, "g"))]
      .map((m) => m.index).filter((idx) => inSpan(idx, buy.span));
    assert.ok(hits.some((idx) => indexReachable(vendor, buy, idx)),
      label + " unreachable/dead inside Buy");
  }
  const vendorRaw = read(S + "Aura/VendorPanel.cs");
  assert.match(vendorRaw, /newSparksBalance/);
  assert.match(vendorRaw, /Sparks balance/);
  assert.match(vendorRaw, /not enough Sparks/);
  // Storefront record-only: intent input carries artifactId only, no
  // buyer identity field; line names no-coin-moved on recordOnly.
  const consumers = read(S + "Aura/ConcordiaSystemConsumers.cs");
  const intent = consumers.slice(consumers.indexOf("RecordStorefrontIntent"));
  assert.match(intent.slice(0, 900), /artifactId/);
  assert.doesNotMatch(intent.slice(0, 900), /buyerId|userId|price/);
  assert.match(consumers, /no coin moved \(money off\)/);
  const store = fileOf("Aura/StorefrontPanel.cs");
  assert.match(methodSpan(store, "OnGUI").body, /\bRecordIntentViaSystem\s*\(/);
});

test("HUD debug SystemLine gated behind master flag (flag-off legacy)", () => {
  const hud = fileOf("ConcordiaHUD.cs");
  assert.doesNotMatch(hud.text,
    /AuraCompositionLine\) \+ [^;]*ConcordiaSystemConsumers\.SystemLine/);
  // MasterOn conditional in the same statement region as SystemLine.
  const idx = hud.text.indexOf("ConcordiaSystemConsumers.SystemLine");
  assert.ok(idx >= 0);
  assert.match(hud.text.slice(Math.max(0, idx - 300), idx + 100), /MasterOn/);
});

test("gateway enforces master flag server-side (executed)", async () => {
  const catalog = concordiaSystemCatalog();
  assert.equal(catalog.length, 136);
  const entry = catalog.find((s) => s.id === "hub-vendors");
  assert.ok(entry);
  const base = { db: null, userId: "TEST-u1", worldId: "concordia-hub",
    system: "hub-vendors", action: "catalog", input: {} };
  // Per-system on, master off, gateway path -> flag_off naming master.
  const masterOff = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true, flags: { [entry.flag]: true } });
  assert.equal(masterOff.ok, false);
  assert.equal(masterOff.reason, "flag_off");
  assert.equal(masterOff.flag, "cf.net.systemClient");
  // Master on, per-system off -> flag_off naming per-system flag.
  const perOff = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true, flags: { "cf.net.systemClient": true } });
  assert.equal(perOff.ok, false);
  assert.equal(perOff.reason, "flag_off");
  assert.equal(perOff.flag, entry.flag);
  // Both off -> master named first.
  const bothOff = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true, flags: {} });
  assert.equal(bothOff.flag, "cf.net.systemClient");
  // Both on -> real op executes.
  const bothOn = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true,
    flags: { "cf.net.systemClient": true, [entry.flag]: true } });
  assert.equal(bothOn.ok, true, JSON.stringify(bothOn).slice(0, 200));
  // Spoof + money guards unchanged under master enforcement.
  const spoof = await dispatchConcordiaSystem({ db: null, userId: "TEST-u1",
    worldId: "concordia-hub", system: "crime-heat", action: "event",
    input: { entityId: "victim", userId: "victim", kind: "theft" },
    requireMasterFlag: true,
    flags: { "cf.net.systemClient": true,
      [catalog.find((s) => s.id === "crime-heat").flag]: true } });
  if (spoof.ok) assert.notEqual(spoof.entityId, "victim");
  // Gateway code actually passes requireMasterFlag + gates catalog.
  const gw = read("server/lib/godot-gateway.js");
  assert.match(gw, /requireMasterFlag:\s*true/);
  assert.match(gw, /concordia:systems[\s\S]{0,600}cf\.net\.systemClient/);
});

test("probe kinds: inventory set-equal code sets, construct definition pinned", () => {
  const kinds = read(S + "Aura/ConcordiaAuraComposition.Kinds.cs");
  const inv = read("docs/concordia/CLIENT-ADOPTION-INVENTORY.csv")
    .trim().split("\n").slice(1)
    .map((l) => l.split(","));
  assert.equal(inv.length, 189);
  const invConst = new Set(inv.filter((r) => r[3] === "descriptor-const")
    .map((r) => r[0]));
  const constBlock = kinds.slice(kinds.indexOf("DescriptorConstTickets"),
    kinds.indexOf("};", kinds.indexOf("DescriptorConstTickets")));
  const codeConst = new Set([...constBlock.matchAll(/"([A-Z][A-Z0-9-]*)"/g)]
    .map((m) => m[1]));
  assert.deepEqual([...codeConst].sort(), [...invConst].sort(),
    "DescriptorConstTickets drift vs inventory");
  // Construct definition: labelled construct-property rows are exactly
  // the KindOf special-case set; construct+call lambdas labelled
  // method-invoke are documented in Kinds.cs (definition pinned).
  const invConstruct = inv.filter((r) => r[3] === "construct-property")
    .map((r) => r[0]).sort();
  assert.deepEqual(invConstruct, ["SY-C22", "SY-G08"]);
  assert.match(kinds, /construct\+call|construct \+ call/i);
  // Lambda-shape drift: parse descriptor lambdas; a descriptor-const
  // ticket whose lambda calls a method (identifier '(' not preceded
  // by new/typeof) or a method-invoke ticket whose lambda has no
  // call at all fails — KindOf cannot silently drift from lambdas.
  const phaseText = [1, 2, 3, 4, 5].map((n) =>
    read(S + `Aura/ConcordiaAuraComposition.Phase${n}.cs`)).join("\n");
  const lambdas = new Map();
  for (const m of phaseText.matchAll(/D\("([A-Z][A-Z0-9-]*)",/g)) {
    const seg = phaseText.slice(m.index, m.index + 700);
    const arrow = seg.indexOf("=>");
    if (arrow < 0) continue;
    const tail = seg.slice(arrow + 2);
    const end = tail.search(/,\s*(?:true|false)\)/);
    if (end < 0) continue;
    lambdas.set(m[1], tail.slice(0, end));
  }
  assert.ok(lambdas.size >= 180, "parsed lambdas " + lambdas.size);
  const kindOf = new Map(inv.map((r) => [r[0], r[3]]));
  const drift = [];
  for (const [ticket, lambda] of lambdas) {
    const kind = kindOf.get(ticket);
    if (!kind || kind === "library") continue;
    const calls = [...lambda.matchAll(/(?<![\w.])([A-Z]\w*)\s*\(/g)]
      .map((x) => x[1]).filter((x) => x !== "new");
    const memberCalls = [...lambda.matchAll(/\.([A-Z]\w*)\s*\(/g)]
      .map((x) => x[1]).filter((x) => x !== "ToString");
    const hasCall = calls.length + memberCalls.length > 0;
    if (kind === "descriptor-const" && hasCall)
      drift.push(ticket + " const-but-calls " + lambda.slice(0, 60));
    if (kind === "method-invoke" && !hasCall)
      drift.push(ticket + " invoke-but-no-call " + lambda.slice(0, 60));
  }
  assert.deepEqual(drift, [], drift.join("\n"));
});

// Pass 6 (RE-AUDIT-5): adversarial fixtures for every residual shape
// the re-audit executed past the Pass 5 pin, plus prior fixtures.
// Each mutation must be DETECTED by the same helpers the real
// assertions use; legitimate shapes pass. Approximation limits are
// named in the parser header — this pin is structural, not proof.
test("adversarial: negated gate / nested exit / compound constant-false detected", () => {
  const gatedShape = `void Update() {
    if (Aura.ConcordiaSystemClient.MasterOn
        && Input.GetKeyDown(KeyCode.F10)) {
      if (sysPanel != null) { sysPanel.Visible = !sysPanel.Visible; }
    }
    TrackQuest(entry, pos);
  }`;
  assert.equal(toggleReachable(gatedShape), true, "gated shape passes");
  assert.equal(callReachable(gatedShape, "Update", "TrackQuest"), true);
  // Legitimate variants pass: equality-true forms, conditional
  // return, else-of-inner-null toggle still inside the gate.
  assert.equal(toggleReachable(gatedShape.replace(
    "Aura.ConcordiaSystemClient.MasterOn\n        && Input.GetKeyDown(KeyCode.F10)",
    "Aura.ConcordiaSystemClient.MasterOn == true && Input.GetKeyDown(KeyCode.F10) != false")),
    true, "equality-true gate forms pass");
  assert.equal(toggleReachable(gatedShape.replace("void Update() {",
    "void Update() { if (!player) return;")), true,
    "conditional return does not cut reachability");
  assert.equal(toggleReachable(`void Update() {
    if (MasterOn && Input.GetKeyDown(KeyCode.F10)) {
      if (sysPanel == null) EnsurePanels();
      else sysPanel.Visible = !sysPanel.Visible;
    } }`), true, "else-of-inner-null toggle inside gate passes");

  // Negated / inverted / OR-wrapped gates must fail.
  for (const [label, cond] of [
      ["negated MasterOn", "!MasterOn && Input.GetKeyDown(KeyCode.F10)"],
      ["MasterOn==false", "MasterOn == false && Input.GetKeyDown(KeyCode.F10)"],
      ["negated F10", "MasterOn && !Input.GetKeyDown(KeyCode.F10)"],
      ["F10==false", "MasterOn && Input.GetKeyDown(KeyCode.F10) == false"],
      ["OR-wrapped gate", "(MasterOn && Input.GetKeyDown(KeyCode.F10)) || true"],
      ["MasterOn only", "MasterOn"],
      ["F10 only", "Input.GetKeyDown(KeyCode.F10)"],
      ["contradictory ancestor", null]]) {
    const src = cond === null
      ? `void Update() { if (!MasterOn) {
           if (MasterOn && Input.GetKeyDown(KeyCode.F10))
             sysPanel.Visible = !sysPanel.Visible; } }`
      : `void Update() { if (${cond}) {
           sysPanel.Visible = !sysPanel.Visible; } }`;
    assert.equal(toggleReachable(src), false, label + " must fail");
  }
  // Ungated / extra ungated toggle (prior fixtures).
  assert.equal(toggleReachable(`void Update() {
    if (MasterOn && Input.GetKeyDown(KeyCode.F10)) { EnsurePanels(); }
    sysPanel.Visible = !sysPanel.Visible; }`), false, "ungated toggle");
  assert.equal(toggleReachable(gatedShape.replace("TrackQuest(entry, pos);",
    "other.Visible = !other.Visible; TrackQuest(entry, pos);")), false,
    "extra ungated toggle");

  // Guaranteed exit at any nesting depth before toggle/call fails:
  // top-level, nested unconditional block, inside gated block,
  // both-branches exit, constant-true loop exit. Sibling conditional
  // return does not cut.
  for (const [label, src] of [
      ["top return", gatedShape.replace("void Update() {",
        "void Update() { return;")],
      ["top throw", gatedShape.replace("void Update() {",
        "void Update() { throw new Exception();")],
      ["nested block return", gatedShape.replace("void Update() {",
        "void Update() { { return; }")],
      ["nested block throw", gatedShape.replace("void Update() {",
        "void Update() { { { throw new Exception(); } }")],
      ["return inside gated block", gatedShape.replace(
        "if (sysPanel != null)",
        "return; if (sysPanel != null)")],
      ["both-branches return", gatedShape.replace("void Update() {",
        "void Update() { if (player) return; else return;")],
      ["while(true) return", gatedShape.replace("void Update() {",
        "void Update() { while (true) { return; }")]]) {
    assert.equal(toggleReachable(src), false, label + " before toggle");
    // Return inside the gated block cuts the toggle; TrackQuest after
    // the block stays reachable on the gate-false path.
    assert.equal(callReachable(src, "Update", "TrackQuest"),
      label === "return inside gated block",
      label + " TrackQuest reachability");
  }
  assert.equal(callReachable(gatedShape.replace("void Update() {",
    "void Update() { if (player) return;"), "Update", "TrackQuest"), true,
    "sibling conditional return does not cut TrackQuest");

  // Compound / parenthesized constant-false dead consumers fail;
  // constant-true and real conditions pass.
  for (const cond of ["false", "!true", "(false)", "false || false",
      "1 == 0 || false", "!true && true", "false && MasterOn",
      "1 == 0", "0 == 1", "1 != 1", "false == true", "0 > 1",
      "2 <= 1", "(1 + 1) == 3", "!(2 > 1)"]) {
    const src = `void Update() { if (${cond}) { TrackQuest(e, p); } }`;
    assert.equal(callReachable(src, "Update", "TrackQuest"), false,
      `if (${cond}) TrackQuest must be dead`);
  }
  for (const head of ["while (false)", "while (1 == 0)",
      "for (int i = 0; i < 0; i++)", "for (i = 0; i < 0; i++)",
      "for (; false;)"]) {
    const src = `void Update() { ${head} { TrackQuest(e, p); } }`;
    assert.equal(callReachable(src, "Update", "TrackQuest"), false,
      head + " TrackQuest must be dead");
  }
  for (const cond of ["true", "1 == 1", "MasterOn", "x > 0",
      "false || MasterOn", "(1 + 1) == 2"]) {
    const src = `void Update() { if (${cond}) { TrackQuest(e, p); } }`;
    assert.equal(callReachable(src, "Update", "TrackQuest"), true,
      `if (${cond}) TrackQuest must stay reachable`);
  }
  // Else branch of constant-true is dead; else of constant-false live.
  assert.equal(callReachable(
    "void Update() { if (true) { } else { TrackQuest(e, p); } }",
    "Update", "TrackQuest"), false, "else of if(true) dead");
  assert.equal(callReachable(
    "void Update() { if (false) { } else { TrackQuest(e, p); } }",
    "Update", "TrackQuest"), true, "else of if(false) live");

  // Dead Buy call / dead balance parse / dead SystemConsumerLines.
  const vendorShape = `
    void OnGUI() {
      if (GUILayout.Button("Buy") && !_busy) { _ = Buy(_npcId, _itemId, 1); }
    }
    async Task<long> Buy(string npcId, string itemId, int quantity) {
      var r = await ConcordRest.Post("/api/npc-shop/"
        + Uri.EscapeDataString(npcId) + "/buy",
        ConcordiaSystemClient.Escape(itemId));
      var bal = Regex.Match(r.body, "x");
      Status = r.status == 402 ? "not enough"
        : "bought" + (bal.Success ? bal.Groups[1].Value : "");
      return r.status;
    }`;
  assert.equal(buyReachable(vendorShape), true, "vendor shape passes");
  assert.equal(buyReachable(vendorShape.replace('_ = Buy(_npcId, _itemId, 1);',
    'if (false) { _ = Buy(_npcId, _itemId, 1); }')), false,
    "if(false) Buy call must fail");
  assert.equal(buyReachable(vendorShape.replace(
    'var bal = Regex.Match(r.body, "x");',
    'Match bal = null; if (false) { bal = Regex.Match(r.body, "x"); }')),
    false, "dead balance-parse branch must fail");
  assert.equal(buyReachable(vendorShape.replace(
    'Status = r.status == 402',
    'if ((false)) { Status = r.status == 402')),
    false, "dead 402/status branch must fail");
  const hudShape = `void OnGUI() { SystemConsumerLines(w, h); }`;
  assert.equal(linesReachable(hudShape), true, "lines shape passes");
  assert.equal(linesReachable(
    "void OnGUI() { if (false) { SystemConsumerLines(w, h); } }"),
    false, "if(false) SystemConsumerLines must fail");
  assert.equal(linesReachable(
    "void OnGUI() { { return; } SystemConsumerLines(w, h); }"),
    false, "nested return before SystemConsumerLines must fail");
});
