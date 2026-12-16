// #2711 follow-up: the Code Live Share debugger/terminal relay is retired.
// The Proof rebuild (861613b40) removed every client that sent or read
// liveshare:debug:* and liveshare:terminal:*, so the server must not keep a
// relay for them: an unread relay is a room any signed-in socket with the code
// could push terminal input into, with nothing on the other end.
// If a real UI brings these back, it brings its own consumer and a new test.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RETIRED = /["'`]liveshare:(debug|terminal):[a-z-]+["'`]/;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "tests" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(m?js|tsx?)$/.test(e.name)) out.push(p);
  }
  return out;
}

test("no server source relays liveshare:debug:* or liveshare:terminal:*", () => {
  const hits = walk(path.join(root, "server")).filter((f) => RETIRED.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(hits.map((f) => path.relative(root, f)), []);
  assert.equal(fs.existsSync(path.join(root, "server/lib/code-liveshare-bus.js")), false);
});

test("and no frontend code sends or reads them (so nothing was cut off)", () => {
  const dirs = ["components", "app", "lib", "hooks"].map((d) => path.join(root, "concord-frontend", d)).filter((d) => fs.existsSync(d));
  const hits = dirs.flatMap((d) => walk(d)).filter((f) => RETIRED.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(hits.map((f) => path.relative(root, f)), []);
});
