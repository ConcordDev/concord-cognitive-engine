// server/lib/provider-error.js
//
// Safe error strings for calls to external model providers (BYOK, platform,
// free-cloud, video). A provider's response body, an exception's message
// and a request URL can all carry a credential (a key echoed back, a
// ?key= URL inside a fetch error) or a user's prompt, and these error
// strings travel to callers, chat replies and logs. So none of that text is
// ever used: the string is built only from the provider name, the HTTP
// status and a fixed category.
//
// Shape: "<provider>_<status>: <category>", which keeps the "_<status>:"
// form the retry and cooldown checks match on (platform-providers.js,
// free-cloud-router-extended.js).

const CATEGORY = Object.freeze({
  400: "bad_request",
  401: "auth_failed",
  402: "payment_required",
  403: "forbidden",
  404: "not_found",
  408: "timeout",
  409: "conflict",
  413: "request_too_large",
  422: "bad_request",
  429: "rate_limited",
});

const SAFE_NAME = /[^a-z0-9_-]/gi;
const name = (provider) => String(provider || "provider").replace(SAFE_NAME, "").slice(0, 32) || "provider";

/** An HTTP failure from a provider, without its body. */
export function providerHttpError(provider, status) {
  const s = Number.isInteger(Number(status)) ? Number(status) : 0;
  const category = CATEGORY[s] || (s >= 500 ? "provider_unavailable" : "error");
  return `${name(provider)}_${s}: ${category}`;
}

/** A thrown failure (timeout, DNS, TLS, reset), without its message. */
export function providerExceptionError(provider, err) {
  const n = String(err?.name || "");
  const kind = n === "TimeoutError" || n === "AbortError" ? "timeout" : "network_error";
  return `${name(provider)}_${kind}`;
}
