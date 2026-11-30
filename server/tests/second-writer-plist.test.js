// CB-1507 item 8 — the second-writer launchd example. The pin holds
// the safety shape: its own port (5052, unclaimed elsewhere), its
// own instance number, the save-owner guard ON with a STABLE owner
// id (a pid-derived id would look foreign after the first
// crash-restart), and placeholders unfilled (an example is the
// off-by-default flag — nothing runs until the desk fills, installs
// and loads it).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const launchd = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../infra/launchd");
const read = (name) => fs.readFileSync(path.join(launchd, name), "utf8");
const w2 = read("com.concord.backend-w2.plist.example");

function envValue(xml, key) {
  const m = xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`));
  return m ? m[1] : null;
}

describe("second-writer plist example", () => {
  it("has its own label, port and instance", () => {
    assert.ok(w2.includes("<string>com.concord.backend-w2</string>"));
    assert.equal(envValue(w2, "PORT"), "5052");
    assert.equal(envValue(w2, "NODE_APP_INSTANCE"), "2");
  });
  it("runs with the save-owner guard on and a stable owner id", () => {
    assert.equal(envValue(w2, "CONCORD_SAVE_OWNER_GUARD"), "1");
    assert.equal(envValue(w2, "CONCORD_SAVE_OWNER_ID"), "writer-2");
  });
  it("ships unfilled: placeholders only, no real paths or secrets", () => {
    assert.ok(w2.includes("PLACEHOLDER_REPO/server/server.js"));
    assert.ok(!w2.includes("/Users/"), "no filled-in home paths in an example");
  });
  it("port 5052 is claimed by no other launchd example, and the neighbours keep theirs", () => {
    assert.equal(envValue(read("com.concord.backend.plist.example"), "PORT"), "5050");
    assert.equal(envValue(read("com.concord.backend-i1.plist.example"), "PORT"), "5051");
    for (const name of fs.readdirSync(launchd)) {
      if (name === "com.concord.backend-w2.plist.example") continue;
      assert.notEqual(envValue(read(name), "PORT"), "5052", `${name} must not claim 5052`);
    }
  });
  it("carries the memory figure and the first-load checklist in its header", () => {
    assert.ok(w2.includes("1.35 GB"), "the real-Mac idle RSS figure is stated");
    assert.ok(w2.includes("FIRST-LOAD CHECKLIST"), "the desk records w2's own RSS at first load");
  });
});
