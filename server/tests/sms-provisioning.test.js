import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { smsConfig, provisionNumber, sendSms, buildBrandRegistration,
  buildCampaignRegistration, verifyTwilioSignature, verifyTelnyxSignature }
  from "../lib/sms-provisioning.js";

const twilioEnv = { SMS_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "ACtest",
  TWILIO_AUTH_TOKEN: "secret-token" };

test("config: missing names only, dry-run default makes no call", async () => {
  assert.deepEqual(smsConfig({}).missing, ["SMS_PROVIDER"]);
  let called = 0;
  const r = await provisionNumber({ env: twilioEnv, areaCode: "845",
    fetchFn: async () => { called++; } });
  assert.equal(r.dryRun, true); assert.equal(called, 0);
  assert.ok(!JSON.stringify(r).includes("secret-token"));
  const s = await sendSms({ env: twilioEnv, to: "+18455550100", from: "+18455550101",
    body: "hi", fetchFn: async () => { called++; } });
  assert.equal(s.dryRun, true); assert.equal(called, 0);
});

test("enabled + mocked fetch: twilio and telnyx shapes, no live calls", async () => {
  const seen = [];
  const mock = async (url, opts) => { seen.push([url, opts]);
    return { ok: true, status: 201, json: async () => ({ phone_number: "+18455550100", sid: "PN1", data: { id: "ord1" } }) }; };
  const r = await provisionNumber({ env: { ...twilioEnv, SMS_PROVISIONING_ENABLED: "true" },
    areaCode: "845", fetchFn: mock });
  assert.equal(r.number, "+18455550100");
  assert.match(seen[0][1].headers.Authorization, /^Basic /);
  const t = await provisionNumber({ env: { SMS_PROVIDER: "telnyx", TELNYX_API_KEY: "k",
    SMS_PROVISIONING_ENABLED: "true" }, areaCode: "845", fetchFn: mock });
  assert.equal(t.orderId, "ord1");
});

test("a2p builders validate shape and required opt-out", () => {
  assert.equal(buildBrandRegistration({ legalName: "Example LLC", entityType: "PRIVATE_PROFIT",
    taxId: "12-3456789", street: "1 Main", city: "Town", region: "NY",
    postalCode: "10001", contactEmail: "a@example.com" }).ok, true);
  assert.equal(buildBrandRegistration({ legalName: "X" }).ok, false);
  assert.equal(buildCampaignRegistration({ useCase: "CUSTOMER_CARE",
    sampleMessages: ["Your appointment is tomorrow."], optInDescription: "Web form checkbox",
    optOut: true }).ok, true);
  assert.equal(buildCampaignRegistration({ useCase: "CUSTOMER_CARE",
    sampleMessages: ["x"], optInDescription: "y" }).ok, false);
});

test("webhook signatures: twilio hmac and telnyx ed25519", () => {
  const params = { Body: "hi", From: "+1" };
  const url = "https://example.com/hook";
  const sig = createHmac("sha1", "tok").update(url + "BodyhiFrom+1").digest("base64");
  assert.equal(verifyTwilioSignature({ authToken: "tok", url, params, signature: sig }), true);
  assert.equal(verifyTwilioSignature({ authToken: "tok", url, params, signature: "bad" }), false);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const raw = '{"data":1}', ts = "1700000000";
  const signature = sign(null, Buffer.from(`${ts}|${raw}`), privateKey).toString("base64");
  assert.equal(verifyTelnyxSignature({ publicKeyPem: pem, timestamp: ts, rawBody: raw, signatureB64: signature }), true);
  assert.equal(verifyTelnyxSignature({ publicKeyPem: pem, timestamp: ts, rawBody: "tampered", signatureB64: signature }), false);
});
