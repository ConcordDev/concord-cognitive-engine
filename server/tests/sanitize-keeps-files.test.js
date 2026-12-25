// A photo sent through /api/lens/run used to be cut at 10,000 characters by the request
// sanitizer: it saved, said so, and never opened again. Long prose is still cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../server.js", import.meta.url), "utf8"), from = src.indexOf("const isFileData"), body = src.slice(from, src.indexOf("// Strip prompt-injection", from));
const sanitize = new Function(`${body}; return sanitizeString;`)(); // eslint-disable-line no-new-func -- the real function, lifted from a file that boots a server when imported
const photo = `data:image/jpeg;base64,${"Ab1/".repeat(50_000)}AA==`;

test("a photo arrives whole on the shared action route", () => { assert.equal(sanitize(photo, { keepFiles: true }), photo); assert.equal(sanitize("Ab1/".repeat(5000), { keepFiles: true }).length, 20_000); });
test("prose, and base64 with anything hidden in it, is still cut", () => {
  assert.equal(sanitize("long words ".repeat(2000), { keepFiles: true }).length, 10_000);
  assert.equal(sanitize(`${photo}<script>`, { keepFiles: true }).length, 10_000);
  assert.equal(sanitize(photo).length, 10_000);
});
test("only the shared action route asks for it", () => { assert.equal(src.match(/keepFiles: /g).length, 1); assert.match(src, /keepFiles: reqPath === "\/api\/lens\/run"/); });
