// Lock's "local first" / "cloud is opt-in" lines tell the truth about where
// the shared AI runs, instead of reading "enforced" by construction.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sharedAiRunsInCloud } from "../lib/brain-config.js";
import { withCloudTruth, lockStatusSummary, auditChecksFromInvariants } from "../lib/sovereignty-record.js";

const LIST = [
  { id: "local-first-default", name: "LOCAL_FIRST_DEFAULT", status: "enforced", description: "Local processing is the default" },
  { id: "no-ads", name: "NO_ADS", status: "enforced", description: "No ads" },
  { id: "cloud-llm-opt-in-only", name: "CLOUD_LLM_OPT_IN_ONLY", status: "enforced", description: "Cloud is opt-in" },
];

describe("sharedAiRunsInCloud", () => {
  it("is true for a cloud-hosted model tag or a non-http endpoint", () => {
    assert.equal(sharedAiRunsInCloud({ conscious: { url: "http://ollama:11434", model: "some-model:cloud" } }), true);
    assert.equal(sharedAiRunsInCloud({ conscious: { url: "http://ollama:11434", model: "qwen2.5:7b" }, conkay: { url: "http://ollama:11434", model: "gpt-oss:120b-cloud" } }), true);
    assert.equal(sharedAiRunsInCloud({ utility: { url: "cloudflare://workers-ai", model: "@cf/x" } }), true);
  });
  it("is false when every chat slot is a local model", () => {
    assert.equal(sharedAiRunsInCloud({ conscious: { url: "http://ollama-conscious:11434", model: "concord-conscious:latest" }, utility: { url: "http://localhost:11436", model: "qwen2.5:3b" } }), false);
    assert.equal(sharedAiRunsInCloud({}), false);
  });
});

describe("withCloudTruth", () => {
  it("marks only the two local-only lines as warning, with the reason, while the AI is in the cloud", () => {
    const out = withCloudTruth(LIST, true);
    assert.deepEqual(out.map((i) => i.status), ["warning", "enforced", "warning"]);
    assert.match(out[0].description, /^Not in effect right now: Concord's shared AI runs on a cloud model from an outside provider/);
    assert.equal(out[1].description, "No ads");
    assert.equal(lockStatusSummary(out, null).enforcementRatePct, 33);
    assert.deepEqual(auditChecksFromInvariants(out).map((c) => c.passed), [false, true, false]);
  });
  it("leaves the list alone when the AI is local", () => {
    assert.deepEqual(withCloudTruth(LIST, false), LIST);
  });
});
