// Which questions get a research pass, and what gets searched and read (PR-F9).
import test from "node:test";
import assert from "node:assert/strict";
import { isResearchAsk, planSearches, pickPages } from "../lib/chat/research-pass.js";
import { chatAgentRoute } from "../lib/chat/agent-route.js";

test("only questions that need several sources qualify", () => {
  const yes = [
    "What caused the 2008 financial crisis, how did the US government respond, and what changed in banking rules afterwards?",
    "Compare heat pumps and gas furnaces on running cost and emissions in cold climates",
    "What does the research say about creatine and memory?",
    "Is intermittent fasting better than calorie counting? with sources",
  ];
  const no = [
    "yo", "What is the capital of France?", "What's the capital of France and what's its population?", "who won the game last night and who do they play next",
    "What's the weather and what should I wear today?", "What should I do about my job, and how do I tell my boss I want to leave early this month?",
    "bitcoin price", "how do i make banana bread", "compare cats and dogs", "write me a poem about rain and how it falls",
  ];
  const picked = (p) => isResearchAsk(p, chatAgentRoute(p));
  assert.deepEqual(yes.filter((p) => !picked(p)), []);
  assert.deepEqual(no.filter(picked), []);
  assert.equal(isResearchAsk(yes[0], "compute"), false);
});

test("searches cover each part and stay on the subject", () => {
  assert.deepEqual(planSearches("Compare heat pumps and gas furnaces on running cost and emissions in cold climates"), [
    "heat pumps running cost and emissions in cold climates",
    "gas furnaces running cost and emissions in cold climates",
    "heat pumps vs gas furnaces running cost and emissions in cold climates",
  ]);
  const one = planSearches("What does the research say about creatine and memory? Cite sources.");
  assert.equal(one.length, 3);
  assert.ok(one.every((q) => /creatine and memory/.test(q) && !/cite/i.test(q)), JSON.stringify(one));
});

test("pages: every search gets a turn, one per site, nothing unreadable", () => {
  const call = (...urls) => ({ result: JSON.stringify({ results: urls.map((url) => ({ url, title: "creatine memory", snippet: "" })) }) });
  assert.deepEqual(
    pickPages([call("https://www.youtube.com/watch?v=1", "https://a.example/1", "https://a.example/2"), call("https://b.example/1", "javascript:alert(1)"), { result: "cut off {" }], "creatine memory"),
    ["https://b.example/1", "https://a.example/1"],
  );
});
