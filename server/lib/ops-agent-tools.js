// server/lib/ops-agent-tools.js
//
// Concord's public calculators for operator-provisioned business agents, plus
// the number check that lets a small model answer safely: it may only state a
// number that is in the business's facts, the customer's message, or a tool
// result, and may only calculate with numbers it was given.
//
// Tools run as an anonymous /mcp caller would, so a customer's message can
// never reach a write, a sign-in tool, or another account. Tools that search
// other people's records or write answers with a language model are left out:
// a shop's assistant must not repeat a stranger's text as the shop's own.

import { describeAnonymousTool, runAnonymousTool } from "./mcp-server-host.js";

export const AGENT_TOOLS = Object.freeze([
  "concord.math",
  "concord.lens.discover",
  "concord.lens.run",
  "concord.recipes.list",
  "concord.recipes.run",
]);
const CALCULATES = new Set(["concord.math", "concord.lens.run", "concord.recipes.run"]);
export const MAX_RESULT_BYTES = 6000;

// ── Numbers ─────────────────────────────────────────────────────────

const WORD_NUMBERS = {
  half: 0.5, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, dozen: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};
const NUMBER_RE = /\d[\d,]*(?:\.\d+)?|\.\d+/g;
const toNumber = (raw) => Number(raw.replace(/,/g, ""));

/** Every number a text supplies, including small number words and 24-hour times. */
export function numbersIn(text) {
  const s = String(text || "");
  const out = (s.match(NUMBER_RE) || []).map(toNumber);
  for (const word of s.toLowerCase().match(/[a-z]+/g) || []) if (Object.hasOwn(WORD_NUMBERS, word)) out.push(WORD_NUMBERS[word]);
  for (const [, hour] of s.matchAll(/\b(1[3-9]|2[0-3]):[0-5]\d\b/g)) out.push(Number(hour) - 12);
  return out;
}

const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Numbers stated in an answer that no source supplies. Rounding a source is fine. */
export function unsupportedNumbers(answer, known) {
  const body = String(answer || "").replace(/^\s*\d+[.)]\s+/gm, "") // list markers
    .replace(/\b(\d{1,2}):00\b/g, "$1"); // 8:00 is 8
  return [...new Set(body.match(NUMBER_RE) || [])].filter((raw) => {
    const n = toNumber(raw);
    const step = 10 ** -(raw.split(".")[1]?.length || 0);
    return !known.some((k) => near(k, n) || Math.abs(k - n) <= step / 2 + 1e-9);
  });
}

/** Calculator inputs that were never supplied. Percentages may arrive as 0.15, 0.85 or 1.15. */
function unsuppliedInputs(args, known) {
  const ok = (n) => [0, 1, 2, 100].includes(n)
    || known.some((k) => near(k, n) || near(k / 100, n) || near(1 - k / 100, n) || near(1 + k / 100, n));
  // Values only, skipping digits inside names such as "steel-a36" or "kinematics-1d".
  const values = (v) => (v && typeof v === "object" ? Object.values(v).flatMap(values) : [String(v ?? "")]);
  const raws = values(args).flatMap((v) => v.replace(/[A-Za-z_]+(?:-?\w*\d\w*)+/g, " ").match(NUMBER_RE) || []);
  return [...new Set(raws)].filter((raw) => !ok(toNumber(raw)));
}

// ── Tools ───────────────────────────────────────────────────────────

/** "$1,200 x 3" is a sum, not algebra with a variable called x. */
export function plainArithmetic(expression) {
  return String(expression || "")
    .replace(/[$£€]/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/(\d|\))\s*[x×]\s*(?=[\d(.])/gi, "$1*")
    .replace(/÷/g, "/");
}

const refuse = (error, message) => ({ ok: false, error, message });

/**
 * @param {object} deps
 * @param {(domain: string, name: string, input: object, ctx: object) => Promise<object>} deps.runMacro
 * @param {() => object} deps.anonymousCtx - context of a caller who is not signed in
 */
export function createOpsAgentTools({ runMacro, anonymousCtx }) {
  const byWireName = new Map();
  const specs = [];
  for (const name of AGENT_TOOLS) {
    const tool = describeAnonymousTool(name);
    if (!tool) continue;
    const wire = name.replaceAll(".", "_"); // providers refuse dots in tool names
    byWireName.set(wire, name);
    const description = name === "concord.math"
      ? "Exact arithmetic and algebra. For totals, discounts, tax or area pass expression like '3*49.99*0.85' and operation 'simplify'."
      : tool.description;
    specs.push({ type: "function", function: { name: wire, description, parameters: tool.parameters } });
  }

  /** Returns the text the model reads. `known` is every number supplied so far. */
  async function run(wireName, args, known) {
    const name = byWireName.get(wireName);
    let result;
    if (!name) result = refuse("unknown_tool", "Use only the tools listed.");
    else {
      const input = name === "concord.math" ? { ...args, expression: plainArithmetic(args?.expression) } : args || {};
      const missing = CALCULATES.has(name) ? unsuppliedInputs(input, known) : [];
      if (missing.length) {
        result = refuse("number_not_supplied", `Not in the business facts or the customer's message: ${missing.join(", ")}. Use only supplied numbers.`);
      } else {
        try { result = await runAnonymousTool(name, input, { runMacro, ctx: anonymousCtx() }); }
        catch { result = refuse("tool_failed", "That calculation did not run."); }
      }
    }
    const text = JSON.stringify(result ?? null);
    return Buffer.byteLength(text) > MAX_RESULT_BYTES
      ? { ok: false, text: JSON.stringify(refuse("result_too_large", "Ask for something narrower.")) }
      : { ok: result?.ok === true, text };
  }

  return { specs, run };
}
