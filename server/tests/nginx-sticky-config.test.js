// CB-1507 item 4 — the sticky-routing config proposal. The repo mirror
// of the live Mac fragment (infra/nginx/concord-sticky-5080.conf) keys
// its sticky upstream on the concord_auth session cookie via core
// nginx `hash ... consistent`, replacing ip_hash. The desk applies
// the file to the live path; this pin only guards the proposal's
// shape so a later edit cannot quietly regress it.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const conf = fs.readFileSync(path.join(repoRoot, "infra/nginx/concord-sticky-5080.conf"), "utf8");
const upstreamBlock = (name) => {
  const start = conf.indexOf(`upstream ${name} {`);
  assert.ok(start >= 0, `upstream ${name} exists`);
  return conf.slice(start, conf.indexOf("}", start));
};

describe("concord-sticky-5080.conf (CB-1507 item 4 proposal)", () => {
  it("the sticky upstream hashes the session cookie, consistently — no ip_hash", () => {
    const sticky = upstreamBlock("concord_sticky");
    assert.ok(sticky.includes("hash $concord_sticky_key consistent;"), "cookie-keyed consistent hash");
    assert.ok(!/^\s*ip_hash;/m.test(conf), "no ip_hash directive remains anywhere in the proposal");
    assert.ok(sticky.includes("server 127.0.0.1:5050;") && sticky.includes("server 127.0.0.1:5051;"),
      "both backends remain in the sticky upstream");
  });
  it("cookieless requests fall back to the client address, never the empty string", () => {
    assert.ok(conf.includes("map $cookie_concord_auth $concord_sticky_key {"), "the key map exists");
    const mapStart = conf.indexOf("map $cookie_concord_auth");
    const map = conf.slice(mapStart, conf.indexOf("}", mapStart));
    assert.ok(map.includes('""') && map.includes("$remote_addr"), "empty cookie maps to $remote_addr");
    assert.ok(map.includes("default $cookie_concord_auth;"), "a present cookie keys on itself");
  });
  it("the round-robin upstream and the sticky locations keep their shape", () => {
    const rr = upstreamBlock("concord_rr");
    assert.ok(!rr.includes("hash") && !rr.includes("ip_hash"), "concord_rr stays plain round-robin");
    for (const loc of ["location /socket.io/ {", "location /api/chat/ {", "location /unity-ws {", "location /godot-ws {"]) {
      assert.ok(conf.includes(loc), `${loc} still routes`);
    }
    assert.ok(conf.includes("proxy_pass http://concord_sticky;"), "the sticky locations use the sticky upstream");
  });
});
