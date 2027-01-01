// The no-login ConKay demo surface (GB-1726): the vessel burst check and
// the chemistry equilibrium solve shipped as demo routes (PRs #2697,
// #2797) but the auth bypass and the request-admission lane only named
// the older demo paths — anonymous calls to /vessel and
// /chem/equilibrium returned 401 AUTH_REQUIRED while /beam was admitted,
// so a no-login walker could not reach the proven routes.
//
// This pin exercises both lists at their seams: the auth bypass regex is
// extracted from server.js and compiled (the invariants-suite pattern —
// server.js itself boots the whole server), and classifyRequest is
// imported directly. On the base code the vessel/chem legs fail on both.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { classifyRequest, PRIORITY } from "../lib/request-admission.js";

const SERVER_JS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server.js");
const serverText = readFileSync(SERVER_JS, "utf8");
const bypassLine = serverText.split("\n").find((l) => l.includes('req.method === "GET"') && l.includes("conkay") && l.includes("return next()"));
assert.ok(bypassLine, "the demo auth bypass line exists in server.js");
const bypassMatch = bypassLine.match(/(\/\^[\s\S]*?\$)\/\.test\(req\.path\)/);
assert.ok(bypassMatch, "the demo auth bypass regex is extractable");
const bypassRe = new RegExp(bypassMatch[1].slice(1));
const admitted = (p) => bypassRe.test(p);

describe("no-login ConKay demo paths (GB-1726)", () => {
  it("the auth bypass admits the full demo surface, exactly", () => {
    for (const p of [
      "/api/conkay/demo/materials",
      "/api/conkay/demo/beam",
      "/api/conkay/demo/sweep",
      "/api/conkay/demo/designs",
      "/api/conkay/demo/vessel",
      "/api/conkay/demo/chem/equilibrium",
      "/api/conkay/demo/chem/equilibrium/sheet",
      "/api/conkay/demo/sculpts",
      "/api/conkay/demo/sculpts/phone-stand",
    ]) assert.equal(admitted(p), true, `${p} is admitted anonymously`);
  });

  it("the auth bypass still refuses everything else under and around the prefix", () => {
    for (const p of [
      "/api/conkay/demo",
      "/api/conkay/demo/admin",
      "/api/conkay/demo/vessel/extra",
      "/api/conkay/demo/chem",
      "/api/conkay/demo/sculpts/phone-stand/extra",
      "/api/conkay/demo/sculpts/",
      "/api/conkay/demo/chem/equilibrium/extra",
      "/api/conkay/workbench",
      "/api/conkay/demo/materials/../server",
    ]) assert.equal(admitted(p), false, `${p} stays behind auth`);
  });

  it("request admission puts the new demo paths in the protected lane, and nothing else moves", () => {
    for (const p of ["/api/conkay/demo/vessel", "/api/conkay/demo/chem/equilibrium", "/api/conkay/demo/chem/equilibrium/sheet", "/api/conkay/demo/sculpts", "/api/conkay/demo/sculpts/phone-stand"]) {
      assert.equal(classifyRequest({ path: p }), PRIORITY.PROTECTED, `${p} is protected-lane`);
    }
    assert.equal(classifyRequest({ path: "/api/conkay/workbench" }), PRIORITY.SHEDDABLE, "a non-demo conkay path stays sheddable for anonymous traffic");
    assert.equal(classifyRequest({ path: "/api/conkay/demo/beam" }), PRIORITY.PROTECTED, "the older demo paths are unmoved");
  });
});
