import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PWA_DOWNLOAD_URL,
  pwaDownloadQrSvg,
} from "../lib/pwa-download.js";
import {
  _resetTier2RegistryForTests,
  PAIR_START_LIMIT,
  PAIR_TTL_MS,
  startPairing,
} from "../lib/concord-local/tier2-registry.js";

describe("PWA download assets and pairing", () => {
  it("serves a real SVG QR for the canonical public download URL", () => {
    assert.equal(PWA_DOWNLOAD_URL, "https://concord-os.org/download?from=qr");
    const svg = pwaDownloadQrSvg();
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(svg, /<path d="M/);
    assert.ok(svg.includes("viewBox="));
  });

  it("issues five-minute, single-live pairing codes", () => {
    _resetTier2RegistryForTests();
    const first = startPairing({ userId: "download-user", now: 1_000_000 });
    const second = startPairing({ userId: "download-user", now: 1_001_000 });
    assert.equal(PAIR_TTL_MS, 5 * 60_000);
    assert.equal(Date.parse(first.expiresAt), 1_000_000 + 5 * 60_000);
    assert.notEqual(first.code, second.code);
  });

  it("rate-limits code generation by signed-in user", () => {
    _resetTier2RegistryForTests();
    for (let index = 0; index < PAIR_START_LIMIT; index += 1) {
      assert.equal(startPairing({ userId: "download-user", now: 2_000_000 + index }).ok, true);
    }
    const limited = startPairing({ userId: "download-user", now: 2_000_010 });
    assert.equal(limited.status, 429);
    assert.equal(limited.code, "pairing_rate_limited");
    assert.equal(startPairing({ userId: "other-user", now: 2_000_010 }).ok, true);
  });
});
