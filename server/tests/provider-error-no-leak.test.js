// Provider credentials and provider text never reach callers or logs
// (2026-12-03). Google keys travel in the x-goog-api-key header, never the
// URL; a provider's error body, an exception message and a request URL are
// never copied into the error string, which is "<provider>_<status>:
// <category>" (the shape the retry checks match on). Every key is a dummy.
import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import { providerChat } from "../lib/byo-providers.js";
import { providerHttpError, providerExceptionError } from "../lib/provider-error.js";
import { startVideoGeneration, pollVideoStatus } from "../lib/video-gen.js";
import { freeCloudProviderChat } from "../lib/free-cloud-router-extended.js";

const KEY = "test-secret-key-DO-NOT-LEAK-12345";
const PROMPT = "my private prompt text 98765";
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = { ...process.env };
const msgs = [{ role: "user", content: PROMPT }];
let calls;

// A provider that misbehaves as badly as possible: it echoes the key, the
// URL and the prompt back in its error body.
function echoingFetch(status) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {} });
    const body = JSON.stringify({ error: { message: `bad key ${KEY} for ${url} prompt=${PROMPT}` } });
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  };
}
function throwingFetch(name = "TypeError") {
  return async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {} });
    const e = new Error(`request to ${url}?key=${KEY} failed: ${PROMPT}`);
    e.name = name;
    throw e;
  };
}
const leaks = (s) => [KEY, PROMPT, "http"].filter((x) => String(s ?? "").includes(x));

beforeEach(() => { calls = []; process.env.CLOUDFLARE_ACCOUNT_ID = "acct-test"; });
after(() => { globalThis.fetch = ORIGINAL_FETCH; process.env = { ...ORIGINAL_ENV }; });

describe("provider errors carry no provider text, URL or key", () => {
  const PROVIDERS = ["openai", "anthropic", "xai", "groq", "mistral", "google", "openrouter", "cloudflare"];

  it("an HTTP error body that echoes the key, URL and prompt is never copied", async () => {
    for (const status of [400, 401, 403, 429, 500]) {
      globalThis.fetch = echoingFetch(status);
      for (const provider of PROVIDERS) {
        const r = await providerChat({ provider, apiKey: KEY, slot: "conscious", modelId: "m", messages: msgs });
        assert.equal(r.ok, false, provider);
        assert.deepEqual(leaks(r.error), [], `${provider} ${status}: ${r.error}`);
        assert.match(r.error, new RegExp(`^${provider}_${status}: [a-z_]+$`), provider);
      }
    }
  });

  it("a thrown error whose message holds the URL, key and prompt is never copied", async () => {
    for (const [name, kind] of [["TypeError", "network_error"], ["TimeoutError", "timeout"]]) {
      globalThis.fetch = throwingFetch(name);
      for (const provider of PROVIDERS) {
        const r = await providerChat({ provider, apiKey: KEY, slot: "conscious", modelId: "m", messages: msgs });
        assert.equal(r.error, `${provider}_${kind}`, provider);
      }
    }
  });

  it("the status shape the retry and cooldown checks read is kept", () => {
    assert.match(providerHttpError("groq", 429), /_(429|402|503):/);
    assert.match(providerHttpError("gemini", 503), /_(429|503):/);
    assert.match(providerHttpError("gemini", 401), /_401:/);
    assert.equal(providerExceptionError("x y/z", { name: "AbortError" }), "xyz_timeout");
  });
});

describe("Google keys go in a header, never the URL", () => {
  it("Gemini chat", async () => {
    globalThis.fetch = echoingFetch(500);
    await providerChat({ provider: "google", apiKey: KEY, slot: "conscious", modelId: "gemini-x", messages: msgs });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url.includes(KEY), false, calls[0].url);
    assert.equal(calls[0].url.includes("key="), false);
    assert.equal(calls[0].headers["x-goog-api-key"], KEY);
  });

  it("Veo video start and poll", async () => {
    process.env.GOOGLE_API_KEY = KEY;
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), headers: init.headers || {} });
      if (String(url).includes(":generateVideo")) return new Response(JSON.stringify({ name: "operations/abc" }), { status: 200 });
      return new Response(JSON.stringify({ done: true, error: { message: `failed ${KEY} ${PROMPT}` } }), { status: 200 });
    };
    const started = await startVideoGeneration({ db: null, userId: null, provider: "google", prompt: PROMPT });
    assert.equal(started.ok, true);
    const polled = await pollVideoStatus(started.jobId);
    assert.equal(calls.length, 2);
    for (const c of calls) {
      assert.equal(c.url.includes(KEY) || c.url.includes("key="), false, c.url);
      assert.equal(c.headers["x-goog-api-key"], KEY);
    }
    assert.deepEqual(leaks(JSON.stringify(polled)), [], JSON.stringify(polled));
  });

  it("video provider errors carry no provider text", async () => {
    globalThis.fetch = echoingFetch(401);
    for (const provider of ["openai", "google", "runway"]) {
      process.env.OPENAI_API_KEY = KEY; process.env.GOOGLE_API_KEY = KEY; process.env.RUNWAY_API_KEY = KEY;
      const r = await startVideoGeneration({ db: null, userId: null, provider, prompt: PROMPT });
      assert.equal(r.ok, false);
      assert.deepEqual(leaks(r.error), [], r.error);
    }
  });
});

describe("free-cloud chain: callers and logs see no provider text", () => {
  it("the returned error, the attempts list and every log line are clean", async () => {
    process.env.CONCORD_HIGH_POWER_ALLOWLIST = "*";
    process.env.GEMINI_API_KEY = KEY;
    for (const k of ["OPENROUTER_API_KEY", "CEREBRAS_API_KEY", "GROQ_API_KEY", "MISTRAL_API_KEY", "CLOUDFLARE_API_TOKEN"]) delete process.env[k];
    process.env.CONCORD_FREE_CLOUD_RETRY_MS = "0";
    globalThis.fetch = echoingFetch(401);
    const logged = [];
    const orig = { out: process.stdout.write, err: process.stderr.write, log: console.log, warn: console.warn, error: console.error, info: console.info };
    const capture = (chunk) => { logged.push(String(chunk)); return true; };
    process.stdout.write = capture; process.stderr.write = capture;
    console.log = console.warn = console.error = console.info = (...a) => logged.push(a.map(String).join(" "));
    let r;
    try {
      r = await freeCloudProviderChat({ db: null, userId: "u1", slot: "conscious", messages: msgs, opts: { timeoutMs: 2000 } });
    } finally {
      process.stdout.write = orig.out; process.stderr.write = orig.err;
      Object.assign(console, { log: orig.log, warn: orig.warn, error: orig.error, info: orig.info });
    }
    assert.equal(r.ok, false);
    assert.ok(calls.length >= 1, "the provider was called");
    assert.deepEqual(leaks(JSON.stringify(r)).filter((x) => x !== "http"), [], JSON.stringify(r));
    assert.deepEqual(logged.filter((l) => l.includes(KEY) || l.includes(PROMPT)), []);
  });
});
