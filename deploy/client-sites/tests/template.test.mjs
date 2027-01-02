import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { buildAllClients, loadClientConfig } from "../template/lib.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const OUT = path.join(ROOT, ".test-output");
before(() => {
  fs.rmSync(OUT, { recursive: true, force: true });
  buildAllClients(ROOT, OUT);
});
after(() => fs.rmSync(OUT, { recursive: true, force: true }));

describe("client-site template", () => {
  it("builds the Tiya reference with a viewer, chat slot and booking fallback", () => {
    const page = fs.readFileSync(path.join(OUT, "tiya", "index.html"), "utf8");
    assert.match(page, /data-viewer/);
    assert.match(page, /class="chat-embed-slot"/);
    assert.match(page, /src="https:\/\/concord-os\.org\/embed\/chat\.js"/);
    assert.match(page, /href="https:\/\/concord-os\.org\/book\/DEMO_TIYA_TOKEN">Book a time/);
    assert.doesNotMatch(page, /<script(?![^>]*src=)[^>]*>/);
    assert.doesNotMatch(page, /<style(?:\s|>)/);
  });

  it("creates the alternate sample by changing only data config", () => {
    for (const file of ["brand.json", "media.json", "catalog.json", "agent.json"]) {
      assert.equal(
        fs.readFileSync(path.join(ROOT, "clients", "tiya", file), "utf8"),
        fs.readFileSync(path.join(ROOT, "clients", "tiya-alternate", file), "utf8"),
        file,
      );
    }
    assert.notEqual(
      fs.readFileSync(path.join(ROOT, "clients", "tiya", "data.json"), "utf8"),
      fs.readFileSync(path.join(ROOT, "clients", "tiya-alternate", "data.json"), "utf8"),
    );
    for (const file of ["site.css", "site.js", "brand.css", "assets/tiya-hero.svg", "assets/tiya-object.svg"]) {
      assert.equal(
        fs.readFileSync(path.join(OUT, "tiya", file), "utf8"),
        fs.readFileSync(path.join(OUT, "tiya-alternate", file), "utf8"),
        file,
      );
    }
  });

  it("ships only the common embed, no payment switch, and a default-off web booking flag", () => {
    const config = loadClientConfig(ROOT, "tiya");
    assert.equal(config.agent.embed_url, "https://concord-os.org/embed/chat.js");
    assert.equal(config.agent.web_booking_enabled, false);
    assert.equal(config.agent.stripe_connect_onboarding_path, "/api/stripe/connect/onboard");
    assert.equal(JSON.stringify(config.agent).includes("CONCORD_MONEY_LIVE"), false);
    assert.equal(config.agent.allowed_websites.includes(config.data.domain), true);
  });

  it("passes the existing locked-down publisher for every sample", () => {
    const env = { ...process.env, CLIENT_SITES_DIR: path.join(OUT, ".published") };
    for (const client of ["tiya", "tiya-alternate"]) {
      execFileSync("python3", [path.join(ROOT, "sites.py"), "put", path.join(OUT, client), `https://${client}.example`], {
        cwd: ROOT,
        env,
        stdio: "pipe",
      });
    }
  });
});
