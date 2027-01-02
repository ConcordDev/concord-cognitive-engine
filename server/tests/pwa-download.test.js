import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PWA_DOWNLOAD_URL,
  pwaDownloadQrSvg,
} from "../lib/pwa-download.js";
import {
  _resetPwaPairingForTests,
  consumePwaPairing,
  issuePwaPairing,
  PWA_PAIR_CLAIM_LIMIT,
  PWA_PAIR_ISSUE_LIMIT,
  PWA_PAIR_TTL_MS,
} from "../lib/pwa-pairing.js";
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

  it("PWA phone sign-in codes expire in five minutes and work once", () => {
    _resetPwaPairingForTests();
    const issued = issuePwaPairing({ userId: "phone-user", now: 10_000 });
    assert.equal(PWA_PAIR_TTL_MS, 5 * 60_000);
    assert.equal(consumePwaPairing({
      code: issued.code, source: "phone", now: 10_001,
    }).userId, "phone-user");
    assert.equal(consumePwaPairing({
      code: issued.code, source: "phone", now: 10_002,
    }).code, "invalid_pairing_code");

    const expiring = issuePwaPairing({ userId: "other-user", now: 20_000 });
    assert.equal(consumePwaPairing({
      code: expiring.code, source: "phone", now: 20_000 + PWA_PAIR_TTL_MS + 1,
    }).code, "invalid_pairing_code");
  });

  it("minting a new PWA code invalidates the prior live code", () => {
    _resetPwaPairingForTests();
    const first = issuePwaPairing({ userId: "phone-user", now: 1_000 });
    const second = issuePwaPairing({ userId: "phone-user", now: 1_001 });
    assert.equal(consumePwaPairing({ code: first.code, source: "phone", now: 1_002 }).ok, false);
    assert.equal(consumePwaPairing({ code: second.code, source: "phone", now: 1_003 }).userId, "phone-user");
  });

  it("rate-limits PWA sign-in code issuance by signed-in user", () => {
    _resetPwaPairingForTests();
    for (let index = 0; index < PWA_PAIR_ISSUE_LIMIT; index += 1) {
      assert.equal(issuePwaPairing({ userId: "phone-user", now: 30_000 + index }).ok, true);
    }
    assert.equal(
      issuePwaPairing({ userId: "phone-user", now: 30_010 }).code,
      "pairing_rate_limited",
    );
    assert.equal(issuePwaPairing({ userId: "other-user", now: 30_010 }).ok, true);
  });

  it("rate-limits invalid claims per source without blocking a valid code", () => {
    _resetPwaPairingForTests();
    for (let index = 0; index < PWA_PAIR_CLAIM_LIMIT; index += 1) {
      assert.equal(consumePwaPairing({
        code: "ZZZZ-ZZZZ-ZZZZ", source: "shared-nat", now: 40_000 + index,
      }).ok, false);
    }
    assert.equal(
      consumePwaPairing({ code: "WRNG-WRNG-WRNG", source: "shared-nat", now: 40_020 }).status,
      429,
    );
    const valid = issuePwaPairing({ userId: "phone-user", now: 40_021 });
    assert.equal(
      consumePwaPairing({ code: valid.code, source: "shared-nat", now: 40_022 }).userId,
      "phone-user",
    );
  });
});
