/**
 * Client agents use Concord's public calculators, and may only state numbers
 * the business, the customer or a calculator supplied.
 *
 * Run: node --test server/tests/ops-agent-tools.test.js
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerMath from "../domains/math.js";
import { createOpsAgentAnswerer } from "../lib/ops-agent-gateway.js";
import { AGENT_TOOLS, createOpsAgentTools, numbersIn, plainArithmetic, unsupportedNumbers } from "../lib/ops-agent-tools.js";
import { describeAnonymousTool, runAnonymousTool } from "../lib/mcp-server-host.js";
import { providerChat } from "../lib/byo-providers.js";

const handlers = new Map();
registerMath((domain, name, fn) => handlers.set(`${domain}.${name}`, fn));
let ran;
const runMacro = async (domain, name, input, ctx) => {
  ran.push({ domain, name, ctx });
  return handlers.get(`${domain}.${name}`)(ctx, { data: input }, input);
};
const tools = createOpsAgentTools({ runMacro, anonymousCtx: () => ({ actor: null }) });
beforeEach(() => { ran = []; });

const ENV = {
  OPS_AGENT_PRIMARY_PROVIDER: "openrouter", OPS_AGENT_PRIMARY_API_KEY: "k", OPS_AGENT_PRIMARY_MODEL: "m", OPS_AGENT_PRIMARY_HOST: "some-host",
  OPS_AGENT_PRIMARY_USD_IN_PER_M: "1", OPS_AGENT_PRIMARY_USD_OUT_PER_M: "1",
};
const ASK = {
  business: { name: "Shop", type: "shop", hours: { summary: "9 to 17:30" } },
  question: "How much for two chairs with the 15% discount?", knowledge: ["A chair is $49.99."],
};
const call = (args, name = "concord_math", id = "c1") => ({ ok: true, text: "", toolCalls: [{ id, name, args }], tokensIn: 10, tokensOut: 5 });
const say = (text) => ({ ok: true, text, toolCalls: [], tokensIn: 10, tokensOut: 5 });
function agent(replies, { env = ENV, ...rest } = {}) {
  const seen = [];
  const answerer = createOpsAgentAnswerer({ env, tools, ...rest, chat: async (req) => {
    seen.push(structuredClone(req)); const r = replies[Math.min(seen.length, replies.length) - 1];
    return typeof r === "function" ? r(req) : r;
  } });
  return { answerer, seen };
}

describe("tool access", () => {
  it("offers only public tools that need no sign-in and write nothing", () => {
    assert.deepEqual(tools.specs.map((s) => s.function.name), AGENT_TOOLS.map((n) => n.replaceAll(".", "_")));
    for (const s of tools.specs) assert.match(s.function.name, /^[a-zA-Z0-9_-]{1,64}$/);
  });
  it("refuses sign-in, write, provisioning and solver tools even when asked by name", async () => {
    for (const name of ["concord.dtu.create", "concord.event_timeline.recent", "concord.ops.business.list", "concord.solver.solve", "nope"]) {
      assert.equal(describeAnonymousTool(name), null, name);
      assert.equal((await runAnonymousTool(name, {}, { runMacro, ctx: {} })).error, "tool_not_public", name);
      assert.match((await tools.run(name.replaceAll(".", "_"), {}, [])).text, /unknown_tool/);
    }
    assert.match((await tools.run("concord_lens_run", { domain: "dtu", action: "create", params: {} }, [])).text, /action_not_allowlisted/);
    assert.equal(ran.length, 0);
  });
  it("checks arguments before running", async () => {
    assert.match((await tools.run("concord_math", { expression: "" }, [])).text, /invalid_arguments/);
    assert.equal(ran.length, 0);
  });
});

describe("numbers", () => {
  it("reads sums the way people write them", async () => {
    assert.equal(plainArithmetic("$1,200 x 3"), "1200*3");
    assert.equal(plainArithmetic("(2+3) × 4 ÷ 2"), "(2+3)*4 / 2");
    assert.equal(plainArithmetic("x + 3"), "x + 3");
    assert.match((await tools.run("concord_math", { expression: "$49.99 x 3", operation: "simplify" }, [49.99, 3])).text, /"149\.97"/);
  });
  it("won't calculate with a number nobody supplied, but takes percentages and names", async () => {
    const no = await tools.run("concord_math", { expression: "49.99*7" }, [49.99]);
    assert.equal(no.ok, false); assert.match(no.text, /number_not_supplied.*: 7\./);
    assert.equal((await tools.run("concord_math", { expression: "49.99*0.85" }, [49.99, 15])).ok, true);
    assert.doesNotMatch((await tools.run("concord_recipes_run", { recipe: "beam_sizing", inputs: { material: "aluminum-6061-t6" } }, [])).text, /number_not_supplied/);
  });
  it("spots an invented number and allows rounding, words, times and list markers", () => {
    const known = [...numbersIn("Two chairs at $1,049.99, open until 17:30"), 127.4745];
    assert.deepEqual(unsupportedNumbers("1. It's $127.47 for 2, open until 5:30.", known), []);
    assert.deepEqual(unsupportedNumbers("That's $1,049.99 or $900.", known), ["900"]);
    assert.deepEqual(unsupportedNumbers("$127.48", known), ["127.48"]);
    assert.deepEqual(unsupportedNumbers("Open at 8:00 AM", numbersIn("8am to 6pm")), []);
    assert.deepEqual(unsupportedNumbers("Open at 7:00 AM", numbersIn("8am to 6pm")), ["7"]);
  });
});

describe("answering with tools", () => {
  it("works out a total with the calculator and keeps the tool-call links", async () => {
    const a = agent([call({ expression: "2*49.99*0.85", operation: "simplify" }), say("Two chairs come to $84.98.")]);
    const costs = [];
    assert.deepEqual(await a.answerer({ ...ASK, onCost: (m) => costs.push(m) }), { answer: "Two chairs come to $84.98." });
    assert.deepEqual(costs, [15, 15]);
    const [, , assistant, tool] = a.seen[1].messages;
    assert.equal(assistant.tool_calls[0].id, "c1"); assert.equal(tool.tool_call_id, "c1"); assert.match(tool.content, /84\.983/);
    assert.equal(ran[0].ctx.actor, null);
  });
  it("sends an invented total back once, then gives up instead of saying it", async () => {
    const fixed = agent([say("That's $80."), call({ expression: "2*49.99*0.85" }), say("That's $84.98.")]);
    assert.equal((await fixed.answerer(ASK)).answer, "That's $84.98.");
    assert.match(fixed.seen[1].messages.at(-1).content, /80 is not in/);
    const stubborn = agent([say("That's $80.")]);
    assert.equal(await stubborn.answerer(ASK), null); assert.equal(stubborn.seen.length, 2);
  });
  it("lets the model reword a refused answer once, and never sends the refused one", async () => {
    const acceptable = (t) => !/booked/.test(t);
    const a = agent([say("We open at 9. You're booked!"), say("We open at 9.")]);
    assert.equal((await a.answerer({ ...ASK, acceptable })).answer, "We open at 9.");
    assert.match(a.seen[1].messages.at(-1).content, /"You're booked!"/);
    const stubborn = agent([say("You're booked!")]);
    assert.equal(await stubborn.answerer({ ...ASK, acceptable }), null); assert.equal(stubborn.seen.length, 2);
  });
  it("stops after four calls, and the last may not ask for a tool", async () => {
    const a = agent([call({ expression: "49.99*2" })]);
    assert.equal(await a.answerer(ASK), null);
    assert.equal(a.seen.length, 4); assert.equal(a.seen[3].opts.toolChoice, "none"); assert.equal(ran.length, 3);
  });
  it("stops when time runs out", async () => {
    let t = 0;
    const a = agent([() => { t += 39_500; return call({ expression: "49.99*2" }); }], { now: () => t });
    assert.equal(await a.answerer(ASK), null); assert.equal(a.seen.length, 1);
  });
  it("never costs more than the amount held first", async () => {
    const big = "é".repeat(1000);
    const a = agent([() => ({ ...call({ expression: "49.99*2", big }), tokensIn: 0 })]);
    let spent = 0; await a.answerer({ ...ASK, onCost: (m) => { spent += m; } });
    assert.ok(spent > 0 && spent <= a.answerer.worstCaseMicros(ASK), `${spent} vs ${a.answerer.worstCaseMicros(ASK)}`);
  });
  it("pins one host that keeps nothing; other providers work as before, without tools", async () => {
    const a = agent([say("ESCALATE")]); await a.answerer(ASK);
    assert.deepEqual(a.seen[0].opts.routing, { data_collection: "deny", zdr: true, order: ["some-host"], allow_fallbacks: false });
    const b = agent([say("That's $80.")], { env: { ...ENV, OPS_AGENT_PRIMARY_PROVIDER: "mistral" } });
    assert.equal((await b.answerer(ASK)).answer, "That's $80.");
    assert.equal(b.seen[0].opts.tools, undefined); assert.equal(b.seen[0].opts.routing, undefined);
  });
});

describe("what is sent over the wire", () => {
  const original = globalThis.fetch;
  afterEach(() => { globalThis.fetch = original; });
  it("keeps tool links and routing in the request body", async () => {
    let body;
    globalThis.fetch = async (_url, init) => { body = JSON.parse(init.body); return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }], usage: {} }) }; };
    const tool_calls = [{ id: "c1", type: "function", function: { name: "concord_math", arguments: "{}" } }];
    await providerChat({ provider: "openrouter", apiKey: "k", modelId: "m", messages: [{ role: "assistant", content: "", tool_calls }, { role: "tool", tool_call_id: "c1", content: "4" }], opts: { routing: { zdr: true }, tools: tools.specs } });
    assert.deepEqual(body.messages, [{ role: "assistant", content: "", tool_calls }, { role: "tool", content: "4", tool_call_id: "c1" }]);
    assert.deepEqual(body.provider, { zdr: true }); assert.equal(body.tools.length, tools.specs.length);
  });
  it("custom endpoints get tools only when asked, and tool calls are read back", async () => {
    const bodies = [];
    globalThis.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ choices: [{ message: { content: null, tool_calls: [{ id: "a", function: { name: "concord_math", arguments: '{"expression":"1+1"}' } }, { function: { name: "bad", arguments: "{oops" } }] } }], usage: {} }) };
    };
    const send = (opts) => providerChat({ provider: "deepseek", apiKey: "k", modelId: "m", messages: [{ role: "tool", tool_call_id: "c1", content: "4" }], opts });
    await send({ tools: tools.specs });
    const r = await send({ tools: tools.specs, sendTools: true });
    assert.equal(bodies[0].tools, undefined); assert.equal(bodies[1].tools.length, tools.specs.length);
    assert.equal(bodies[1].messages[0].tool_call_id, "c1");
    assert.deepEqual(r.toolCalls, [{ id: "a", name: "concord_math", args: { expression: "1+1" } }, { id: "tc_1", name: "bad", args: {} }]);
  });
});
