#!/usr/bin/env node
// Example 2 — the bring-your-own-key (BYOK) shape, as a local TEST flow.
//
// Concord lets a user run their own model key per brain slot instead of
// the platform brain (docs/BYOK_PROVIDERS.md). The real flow, server-side:
// the key is checked with one small real completion before anything is
// saved, stored encrypted under a per-user derived key, only ever shown
// as a masked preview, and routed only for that user.
//
// This example runs the local, checkable parts of that shape with a FAKE
// test key and no network:
//   1. List the providers the server actually offers
//      (server/lib/byo-keys.js listAvailableProviders).
//   2. Mask the fake key the way the settings page would (previewOf).
//   3. Encrypt it for a test user and decrypt it back
//      (server/lib/byo-crypto.js) under an EPHEMERAL test secret set
//      in-process; a different user id must not be able to open it.
//   4. With that "agent identity" established, run a deterministic tool
//      call and verify its Ed25519-signed receipt (ephemeral TEST key),
//      same as example 1.
//
// What this does NOT do: call any provider. No real key exists here, and
// the repo's own tests stub the network for provider calls — see
// docs/BYOK_PROVIDERS.md ("None of these providers was called with a real
// key from this repository's tests"). Checking a real key against a real
// provider is the operator/user's step in the live product.
//
//   node examples/bring-your-agent/byok-test-flow.mjs
//
// Money: nothing here buys, sells, or pays out. Money is off.

import { pathToFileURL } from "node:url";
import { listAvailableProviders } from "../../server/lib/byo-keys.js";
import { previewOf, encryptKey, decryptKey } from "../../server/lib/byo-crypto.js";
import { runRecipe } from "../../server/lib/chat/tool-recipes/index.js";
import {
  signWithEphemeralTestKey,
  verifySignedReceipt,
  tamperReceipt,
} from "./receipt-test-kit.mjs";

// Obviously fake. Never put a real key in an example, a repo, or a chat.
const FAKE_TEST_KEY = "sk-test-FAKE-0000000000000000abcd";
const TEST_USER = "test-user-bring-your-agent";
const OTHER_USER = "test-user-someone-else";

export async function runExample() {
  const steps = [];

  // 1) Providers the server offers today (ids only — names/models live in
  //    the registry; the count is whatever the code says, not a claim).
  const { providers } = listAvailableProviders();
  const ids = providers.map((p) => p.id);
  if (!ids.length) throw new Error("no BYOK providers registered");
  steps.push(`providers offered by server code: ${ids.join(", ")}`);

  // 2) Masked preview — the full key is never shown back.
  const preview = previewOf(FAKE_TEST_KEY);
  if (preview.includes("FAKE") || preview.length >= FAKE_TEST_KEY.length) {
    throw new Error(`preview leaks the key: ${preview}`);
  }
  steps.push(`fake test key preview (masked): ${preview}`);

  // 3) Per-user encryption round-trip under an ephemeral test secret.
  //    byo-crypto derives from JWT_SECRET; in production that is the
  //    operator's server secret. Here the test secret is forced for
  //    this step even if one is already set, so the fake key is never
  //    encrypted under a real secret; the env is restored after.
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "ephemeral-test-secret-for-example-only";
  try {
    const encrypted = await encryptKey(TEST_USER, FAKE_TEST_KEY);
    const opened = await decryptKey(TEST_USER, encrypted);
    if (opened !== FAKE_TEST_KEY) throw new Error("decrypt round-trip did not return the test key");
    steps.push("key encrypted for test user and decrypted back (ephemeral test secret)");

    const openedByOther = await decryptKey(OTHER_USER, encrypted);
    if (openedByOther === FAKE_TEST_KEY) throw new Error("another user opened the key — that must never happen");
    steps.push("same ciphertext does not open under a different user id");
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }

  // 4) The agent does work and proves it: deterministic tool call +
  //    signed receipt verification (ephemeral TEST signing key).
  const run = runRecipe("unit_conversion", { value: 2, from: "kN", to: "N" });
  if (run.ok !== true || run.result.value !== 2000) throw new Error(`recipe failed: ${JSON.stringify(run).slice(0, 300)}`);
  steps.push(`agent tool call: unit_conversion 2 kN -> ${run.result.value} ${run.result.unit} (passed=${run.passed} verified=${run.verified})`);

  const { signed, publicKeys, keyId } = signWithEphemeralTestKey(run.receipt);
  const { server, offline } = verifySignedReceipt(signed, publicKeys);
  if (!server.valid || !offline.valid) throw new Error("signed receipt did not verify");
  steps.push(`Ed25519 signed receipt verified (TEST key ${keyId}; server + offline verifier agree)`);

  const tampered = verifySignedReceipt(tamperReceipt(signed), publicKeys);
  if (tampered.server.valid || tampered.offline.valid) throw new Error("tampered receipt verified — that must never happen");
  steps.push(`tampered copy rejected (reason=${tampered.server.reason})`);

  return { steps, providerIds: ids, preview, run, signed, publicKeys };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("bring-your-agent example 2 — BYOK-shaped local TEST flow (fake key, no network)");
  const { steps } = await runExample();
  for (const s of steps) console.log(`  ✓ ${s}`);
  console.log("done: key shape checked locally, tool ran, receipt verified. No provider was called; money off.");
}
