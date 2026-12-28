// server/lib/sms-provisioning.js
// Env-configured SMS provisioning (Twilio / Telnyx) + A2P 10DLC
// payload builders. Safety shape:
//  - Dry-run by default: nothing is provisioned unless
//    SMS_PROVISIONING_ENABLED=true AND provider credentials exist.
//  - Credentials come from env only, are never logged or returned;
//    error messages name missing variables, never values.
//  - fetch is injectable so tests mock every provider call.
import { createHmac, timingSafeEqual, verify as cryptoVerify } from "node:crypto";

export function smsConfig(env = process.env) {
  const provider = ["twilio", "telnyx"].includes(env.SMS_PROVIDER)
    ? env.SMS_PROVIDER : null;
  const required = provider === "twilio"
    ? ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"]
    : provider === "telnyx" ? ["TELNYX_API_KEY"] : ["SMS_PROVIDER"];
  const missing = required.filter((k) => !env[k]);
  return {
    provider, missing,
    enabled: env.SMS_PROVISIONING_ENABLED === "true",
    configured: Boolean(provider) && missing.length === 0,
  };
}

const e164 = (v) => /^\+[1-9]\d{6,14}$/.test(String(v || ""));

/** Plan (dry-run) or execute number provisioning. Mock fetch in tests. */
export async function provisionNumber({ env = process.env, fetchFn = fetch,
  areaCode, country = "US" } = {}) {
  const cfg = smsConfig(env);
  if (!cfg.configured) return { ok: false, reason: "not_configured", missing: cfg.missing };
  if (!/^\d{3}$/.test(String(areaCode || ""))) return { ok: false, reason: "bad_area_code" };
  const plan = { provider: cfg.provider, action: "provision_number", areaCode, country };
  if (!cfg.enabled) return { ok: true, dryRun: true, plan };
  if (cfg.provider === "twilio") {
    const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
    const res = await fetchFn(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/IncomingPhoneNumbers.json`,
      { method: "POST", headers: { Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ AreaCode: areaCode }) });
    if (!res.ok) return { ok: false, reason: "provider_error", status: res.status };
    const body = await res.json();
    return { ok: true, dryRun: false, number: body.phone_number, sid: body.sid };
  }
  const res = await fetchFn("https://api.telnyx.com/v2/number_orders", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.TELNYX_API_KEY}`,
      "Content-Type": "application/json" },
    body: JSON.stringify({ phone_numbers: [{ area_code: areaCode, country_code: country }] }),
  });
  if (!res.ok) return { ok: false, reason: "provider_error", status: res.status };
  const body = await res.json();
  return { ok: true, dryRun: false, orderId: body?.data?.id ?? null };
}

/** Send is likewise gated; mocked in tests, never live by default. */
export async function sendSms({ env = process.env, fetchFn = fetch, to, from, body } = {}) {
  const cfg = smsConfig(env);
  if (!cfg.configured) return { ok: false, reason: "not_configured", missing: cfg.missing };
  if (!e164(to) || !e164(from)) return { ok: false, reason: "bad_number" };
  if (!String(body || "").trim()) return { ok: false, reason: "empty_body" };
  if (!cfg.enabled) return { ok: true, dryRun: true, plan: { provider: cfg.provider, to, from } };
  // Live send paths mirror provisionNumber's auth shapes.
  if (cfg.provider === "twilio") {
    const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
    const res = await fetchFn(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
      { method: "POST", headers: { Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: to, From: from, Body: String(body).slice(0, 1600) }) });
    return res.ok ? { ok: true, dryRun: false } : { ok: false, reason: "provider_error", status: res.status };
  }
  const res = await fetchFn("https://api.telnyx.com/v2/messages", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.TELNYX_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ to, from, text: String(body).slice(0, 1600) }),
  });
  return res.ok ? { ok: true, dryRun: false } : { ok: false, reason: "provider_error", status: res.status };
}

// ── A2P 10DLC ────────────────────────────────────────────────────────
export function buildBrandRegistration(input = {}) {
  const errors = [];
  const req = (k, max = 200) => {
    const v = typeof input[k] === "string" ? input[k].trim().slice(0, max) : "";
    if (!v) errors.push(`${k}_required`);
    return v;
  };
  const brand = {
    legalName: req("legalName"), entityType: req("entityType", 40),
    // Tax id is validated for shape only and must be handled by the
    // operator's secure store; it is never logged by this module.
    taxId: req("taxId", 20), street: req("street"), city: req("city", 80),
    region: req("region", 40), postalCode: req("postalCode", 20),
    country: /^[A-Z]{2}$/.test(input.country || "") ? input.country : "US",
    contactEmail: req("contactEmail"),
  };
  if (brand.taxId && !/^\d{2}-?\d{7}$/.test(brand.taxId)) errors.push("taxId_shape");
  if (brand.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(brand.contactEmail)) {
    errors.push("contactEmail_shape");
  }
  return errors.length ? { ok: false, errors } : { ok: true, brand };
}

export function buildCampaignRegistration(input = {}) {
  const errors = [];
  const useCase = ["MARKETING", "MIXED", "CUSTOMER_CARE", "ACCOUNT_NOTIFICATION",
    "DELIVERY_NOTIFICATION", "TWO_FACTOR"].includes(input.useCase)
    ? input.useCase : null;
  if (!useCase) errors.push("useCase_invalid");
  const samples = (Array.isArray(input.sampleMessages) ? input.sampleMessages : [])
    .map((s) => String(s).trim().slice(0, 320)).filter(Boolean);
  if (!samples.length) errors.push("sampleMessages_required");
  if (!input.optInDescription?.trim()) errors.push("optInDescription_required");
  if (input.optOut !== true) errors.push("optOut_must_be_supported");
  const campaign = { useCase, sampleMessages: samples.slice(0, 5),
    optInDescription: String(input.optInDescription || "").trim().slice(0, 500),
    helpMessage: String(input.helpMessage || "Reply HELP for help.").slice(0, 320),
    optOutMessage: String(input.optOutMessage || "Reply STOP to opt out.").slice(0, 320) };
  return errors.length ? { ok: false, errors } : { ok: true, campaign };
}

// ── Webhook signatures ───────────────────────────────────────────────
export function verifyTwilioSignature({ authToken, url, params = {}, signature }) {
  if (!authToken || !signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = createHmac("sha1", authToken).update(data).digest("base64");
  const a = Buffer.from(expected), b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyTelnyxSignature({ publicKeyPem, timestamp, rawBody, signatureB64 }) {
  if (!publicKeyPem || !signatureB64) return false;
  try {
    return cryptoVerify(null, Buffer.from(`${timestamp}|${rawBody}`),
      publicKeyPem, Buffer.from(signatureB64, "base64"));
  } catch { return false; }
}
