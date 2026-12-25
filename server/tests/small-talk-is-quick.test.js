// One chat message could stop the server: the small-talk pattern took
// exponential time on "yo" followed by many "oky".
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as route from "../lib/chat/agent-route.js";

const ROUTE = fileURLToPath(new URL("../lib/chat/agent-route.js", import.meta.url));

test("a message built to be slow is answered at once", () => {
  // In its own process: a runaway pattern cannot be interrupted from inside.
  const code = `
    const m = await import(${JSON.stringify(ROUTE)});
    for (const s of ["y" + "ooky".repeat(40) + "#", "he" + "yyokhe".repeat(40) + "#", "ha".repeat(200) + "#", "whats\\t" + "good\\tbrowhats\\t".repeat(30) + "#"]) m.needsToolByDefault(s);
    process.exit(0);`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { timeout: 20_000, encoding: "utf8" });
  assert.equal(r.error?.code, undefined, "timed out: the check never finished");
  assert.equal(r.status, 0, r.stderr);
});

test("the same messages count as small talk as before", async () => {
  const { isSmallTalk } = await import("../lib/chat/small-talk.js").catch(() => ({}));
  if (!isSmallTalk) return assert.fail("lib/chat/small-talk.js is missing");
  for (const s of ["yo", "Yooo!!", "what's up", "whats good bro", "good morning, fam", "thank you!", "ok cool", "hahaha", "Okay. Thanks."]) assert.equal(isSmallTalk(s), true, s);
  for (const s of ["", "?!", "good", "what's", "what's up with the server", "yo explain MEGA consolidation", "no more tea"]) assert.equal(isSmallTalk(s), false, s);
  assert.equal(route.needsToolByDefault("yo"), false);
});
