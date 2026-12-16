// FIX-export-008 pin — the request sanitizer's default 10,000-char
// cut silently truncated the export lens's record-run payloads
// (retained export files came back as cut ciphertext / invalid
// JSON on re-download). The cure follows the FIX-neuro-007
// precedent in server.js: a scoped maxLength exception for the
// single domain+action that legitimately carries a file as data —
// export / record-run — never a raise of the global default.
// Pristine behaviour: no such exception exists in server.js.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = fs.readFileSync(path.join(here, "..", "server.js"), "utf8");

describe("FIX-export-008 sanitizer exception", () => {
  it("server.js scopes a maxLength exception to export record-run", () => {
    assert.ok(serverJs.includes('req.body.domain === "export"'), "the exception is scoped to the export domain");
    assert.ok(serverJs.includes('"record-run"'), "the exception is scoped to the record-run action");
    const idx = serverJs.indexOf('req.body.domain === "export"');
    const window = serverJs.slice(idx, idx + 400);
    assert.ok(window.includes("maxLength = 5_000_000"), "the exception raises the limit for that action only");
  });

  it("the retention cap in the export domain stays the domain's own", () => {
    const domain = fs.readFileSync(path.join(here, "..", "domains", "exportdomain.js"), "utf8");
    assert.ok(domain.includes("2_000_000"), "the domain still caps retained payloads itself");
  });
});
