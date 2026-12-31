// @env-config-ok: intentional external URL references
// server/lib/byo-compat-adapters.js
//
// Bring-your-own-key adapters for the OpenAI-compatible providers that
// byo-providers.js did not cover, plus the endpoints a user supplies:
//
//   together       https://api.together.xyz/v1/chat/completions
//   deepseek       https://api.deepseek.com/chat/completions
//   cohere         https://api.cohere.ai/compatibility/v1/chat/completions
//   azure_openai   <user's resource>/openai/v1/chat/completions, api-key header
//   custom_openai  <user's base URL>/chat/completions, Bearer key
//   local_openai   <user's Ollama / LM Studio server>/chat/completions, key optional
//
// The three user-supplied endpoints go through the SSRF guard
// (lib/ssrf-guard.js): https only, no credentials or query in the URL, every
// resolved address public, the connection pinned to the address that was
// checked, redirects re-checked hop by hop. So a base URL can never make the
// server reach localhost, the LAN, or a cloud metadata service. A model
// server on the user's own machine or LAN is therefore not reachable from
// here; that case is the browser-direct design in docs/BYOK_PROVIDERS.md.
//
// Errors are built from the provider name, the HTTP status and a fixed
// category only (same "<provider>_<status>: <category>" shape as
// lib/provider-error.js), never from the response body, an exception
// message or the URL, any of which can carry the key or the prompt.

import { validateSafeFetchUrl, fetchWithPinnedIp } from "./ssrf-guard.js";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

const FIXED_ENDPOINTS = Object.freeze({
  together: "https://api.together.xyz/v1/chat/completions",
  deepseek: "https://api.deepseek.com/chat/completions",
  cohere: "https://api.cohere.ai/compatibility/v1/chat/completions",
});

/** Providers whose endpoint comes from the user's base_url. */
export const BASE_URL_PROVIDERS = Object.freeze(new Set(["azure_openai", "custom_openai", "local_openai"]));
/** Providers that may be saved without an API key. */
export const KEY_OPTIONAL_PROVIDERS = Object.freeze(new Set(["local_openai"]));

const AZURE_HOST = /\.(openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/i;

const CATEGORY = {
  400: "bad_request", 401: "auth_failed", 402: "payment_required", 403: "forbidden",
  404: "not_found", 408: "timeout", 409: "conflict", 413: "request_too_large",
  422: "bad_request", 429: "rate_limited",
};
function httpError(provider, status) {
  const s = Number(status) || 0;
  return `${provider}_${s}: ${CATEGORY[s] || (s >= 500 ? "provider_unavailable" : "error")}`;
}
function exceptionError(provider, err) {
  const n = String(err?.name || "");
  return `${provider}_${n === "TimeoutError" || n === "AbortError" ? "timeout" : "network_error"}`;
}
const fail = (error) => ({ ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0, error });

/**
 * Check a user-supplied base URL without contacting it beyond DNS.
 * Returns the normalised base (no trailing slash) or a fixed reason.
 * @returns {Promise<{ok:true, baseUrl:string} | {ok:false, reason:string}>}
 */
export async function checkBaseUrl(provider, raw) {
  if (!BASE_URL_PROVIDERS.has(provider)) return { ok: false, reason: "base_url_not_used" };
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, reason: "base_url_required" };
  if (raw.length > 512) return { ok: false, reason: "base_url_too_long" };
  let u;
  try { u = new URL(raw.trim()); } catch { return { ok: false, reason: "base_url_invalid" }; }
  if (u.protocol !== "https:") return { ok: false, reason: "base_url_must_be_https" };
  if (u.username || u.password) return { ok: false, reason: "base_url_has_credentials" };
  if (u.search || u.hash) return { ok: false, reason: "base_url_has_query" };
  if (provider === "azure_openai" && !AZURE_HOST.test(u.hostname)) return { ok: false, reason: "base_url_not_azure" };
  const check = await validateSafeFetchUrl(u.toString(), { allowHttp: false });
  if (!check.ok) return { ok: false, reason: "base_url_blocked" };
  return { ok: true, baseUrl: `${u.origin}${u.pathname.replace(/\/+$/, "")}` };
}

function endpointFor(provider, baseUrl) {
  if (provider === "azure_openai") return `${baseUrl}/openai/v1/chat/completions`;
  return `${baseUrl}/chat/completions`;
}

// Fixed provider endpoints, as literal URLs (the raw-fetch-egress detector
// only accepts a literal address outside the SSRF guard).
function fetchFixed(provider, init) {
  switch (provider) {
    case "together": return fetch("https://api.together.xyz/v1/chat/completions", init);
    case "deepseek": return fetch("https://api.deepseek.com/chat/completions", init);
    case "cohere": return fetch("https://api.cohere.ai/compatibility/v1/chat/completions", init);
    default: throw new Error("no_fixed_endpoint");
  }
}

function parseArgs(raw) {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

/** Keep the tool-call links a multi-step tool conversation needs. */
export function toolAwareMessage(m) {
  return {
    role: m.role, content: m.content,
    ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}),
    ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
  };
}

function parseCompletion(j) {
  const msg = j?.choices?.[0]?.message || {};
  const usage = j?.usage || {};
  return {
    ok: true,
    text: typeof msg.content === "string" ? msg.content : "",
    toolCalls: (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).map((tc, i) => ({
      id: tc?.id || `tc_${i}`, name: tc?.function?.name || "", args: parseArgs(tc?.function?.arguments),
    })),
    tokensIn: Number(usage.prompt_tokens) || 0,
    tokensOut: Number(usage.completion_tokens) || 0,
  };
}

/**
 * One chat completion against an OpenAI-compatible endpoint.
 * @param {object} args
 * @param {string} args.provider
 * @param {string} [args.apiKey]
 * @param {string} args.modelId
 * @param {string} [args.baseUrl]   required for BASE_URL_PROVIDERS
 * @param {Array<{role,content}>} args.messages
 * @param {object} [args.opts]
 */
export async function compatChat({ provider, apiKey, modelId, baseUrl, messages, opts = {} }) {
  const userEndpoint = BASE_URL_PROVIDERS.has(provider);
  if (!userEndpoint && !FIXED_ENDPOINTS[provider]) return fail(`unknown_provider_${provider}`);
  if (!apiKey && !KEY_OPTIONAL_PROVIDERS.has(provider)) return fail("missing_api_key");
  if (!modelId) return fail(`no_default_model_for_${provider}`);

  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    if (provider === "azure_openai") headers["api-key"] = apiKey;
    else headers.Authorization = `Bearer ${apiKey}`;
  }
  const body = JSON.stringify({
    model: modelId,
    messages: (messages || []).map(toolAwareMessage),
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 2048,
    stream: false,
    // Opt-in: many self-chosen endpoints reject a request that has tools.
    ...(opts.sendTools && opts.tools?.length ? { tools: opts.tools, tool_choice: opts.toolChoice || "auto" } : {}),
  });
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    let res;
    if (userEndpoint) {
      const base = await checkBaseUrl(provider, baseUrl);
      if (!base.ok) return fail(`${provider}_${base.reason}`);
      const check = await validateSafeFetchUrl(endpointFor(provider, base.baseUrl), { allowHttp: false });
      if (!check.ok) return fail(`${provider}_base_url_blocked`);
      res = await fetchWithPinnedIp(check, {
        method: "POST", headers, body, timeoutMs, maxBytes: MAX_RESPONSE_BYTES, signal: opts.signal,
      });
    } else {
      res = await fetchFixed(provider, {
        method: "POST", headers, body,
        signal: opts.signal ?? AbortSignal.timeout(timeoutMs),
      });
    }
    if (!res.ok) return fail(httpError(provider, res.status));
    let j;
    try { j = await res.json(); } catch { return fail(`${provider}_${res.status}: bad_response`); }
    return parseCompletion(j);
  } catch (err) {
    if (String(err?.code || "").startsWith("SSRF_")) return fail(`${provider}_base_url_blocked`);
    return fail(exceptionError(provider, err));
  }
}
