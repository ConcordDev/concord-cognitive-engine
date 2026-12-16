/**
 * P0 (treasury audit, live d04af5b998): Stripe must turn on when the key is
 * in .env. server.js loads .env (tryLoadDotenv) only after its static
 * imports have been evaluated, and lib/stripe.js + economy/stripe.js computed
 * STRIPE_ENABLED at import, so a real key in .env left payments off. The
 * flag is now read on every call. A missing or placeholder key is still the
 * off switch.
 *
 * Each case runs in a fresh process to reproduce the real boot order:
 * import the money modules first, load .env second.
 *
 * Run: node --test server/tests/economy/coin-p0-stripe-env-lazy.test.js
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function bootOrder(envFileContents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stripe-env-"));
  const envPath = path.join(dir, ".env");
  fs.writeFileSync(envPath, envFileContents);
  const env = { ...process.env, NODE_ENV: "test" };
  delete env.STRIPE_SECRET_KEY;
  try {
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", `
      // 1. static imports first, as in server.js
      const lib = await import("./lib/stripe.js");
      const econ = await import("./economy/stripe.js");
      const flag = (m) => (typeof m.stripeEnabled === "function" ? m.stripeEnabled() : m.STRIPE_ENABLED);
      const before = { lib: flag(lib), econ: flag(econ) };
      // 2. then .env, as tryLoadDotenv does
      const dotenv = await import("dotenv");
      dotenv.config({ path: ${JSON.stringify(envPath)}, quiet: true });
      const after = { lib: flag(lib), econ: flag(econ), client: !!(await econ.getStripe()) };
      console.log(JSON.stringify({ before, after }));
    `], { cwd: SERVER_DIR, env, encoding: "utf8" });
    return JSON.parse(out.trim().split("\n").pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("P0: STRIPE_ENABLED is read lazily", () => {
  it("a real-shaped key in .env turns Stripe on after the modules were imported", () => {
    const r = bootOrder("STRIPE_SECRET_KEY=sk_test_lazyEnvCheck1234567890\n");
    assert.deepEqual(r.before, { lib: false, econ: false }, "no key yet at import");
    assert.equal(r.after.lib, true, "lib/stripe.js sees the .env key");
    assert.equal(r.after.econ, true, "economy/stripe.js sees the .env key");
    assert.equal(r.after.client, true, "getStripe() builds a client");
  });

  it("no key in .env leaves Stripe off (the intended off switch)", () => {
    const r = bootOrder("SOME_OTHER_VAR=1\n");
    assert.deepEqual(r.after, { lib: false, econ: false, client: false });
  });

  it("a placeholder key in .env leaves Stripe off", () => {
    const r = bootOrder("STRIPE_SECRET_KEY=sk_REPLACE_ME_NOT_A_REAL_KEY\n");
    assert.deepEqual(r.after, { lib: false, econ: false, client: false });
  });

  it("no money module keeps an import-time STRIPE_ENABLED constant", () => {
    for (const f of ["lib/stripe.js", "economy/stripe.js", "economy/routes.js", "economy/index.js"]) {
      const src = fs.readFileSync(path.join(SERVER_DIR, f), "utf8");
      assert.doesNotMatch(src, /\bSTRIPE_ENABLED\b/, f);
    }
  });
});
