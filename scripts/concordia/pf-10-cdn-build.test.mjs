// PF-10 pin: serve builds from CDN — substrate landed in main
// (lib/unity-build-url.ts resolver wired into WorldUnityShell
// CANDIDATE_SRCS; route names gzip/brotli Content-Encoding). This pin
// EXECUTES the resolver (Node type-stripping) proving: env unset =
// exactly the pre-PF-10 same-origin list; CDN base inserts
// <base>index.html before fallback; invalid bases refused to fallback;
// override still wins; compression naming preserved in route+lib.
// Browser loads build <sha> from a real CDN: proof-blocked-runner
// (needs a published build + store, Q2).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { unityPlayerCandidatesFromEnv, resolveUnityBuildBaseUrl } =
  await import(path.join(ROOT, "concord-frontend/lib/unity-build-url.ts"));
describe("PF-10 serve builds from CDN", () => {
  it("env unset = unchanged same-origin list", () => {
    assert.deepEqual(unityPlayerCandidatesFromEnv({}), ["/unity-client/index.html"]);
    assert.deepEqual(unityPlayerCandidatesFromEnv(
      { NEXT_PUBLIC_UNITY_BUILD_BASE_URL: "  " }), ["/unity-client/index.html"]);
  });
  it("CDN base inserts build index before fallback, slash normalised", () => {
    assert.deepEqual(unityPlayerCandidatesFromEnv(
      { NEXT_PUBLIC_UNITY_BUILD_BASE_URL: "https://cdn.example/builds/abc123" }),
      ["https://cdn.example/builds/abc123/index.html", "/unity-client/index.html"]);
    assert.equal(resolveUnityBuildBaseUrl(
      { NEXT_PUBLIC_UNITY_BUILD_BASE_URL: "https://cdn.example/builds/abc123/" }),
      "https://cdn.example/builds/abc123/");
  });
  it("explicit override wins; invalid bases refused to fallback", () => {
    assert.deepEqual(unityPlayerCandidatesFromEnv({
      NEXT_PUBLIC_UNITY_WEBGL_URL: "https://override.example/index.html",
      NEXT_PUBLIC_UNITY_BUILD_BASE_URL: "https://cdn.example/builds/abc/" }),
      ["https://override.example/index.html",
       "https://cdn.example/builds/abc/index.html", "/unity-client/index.html"]);
    for (const bad of ["ftp://cdn.example/", "https://u:p@cdn.example/",
      "https://cdn.example/?x=1", "https://cdn.example/#frag", "not a url", "/relative/path"])
      assert.equal(resolveUnityBuildBaseUrl({ NEXT_PUBLIC_UNITY_BUILD_BASE_URL: bad }), null, bad);
  });
  it("shell wired to resolver; compression naming gzip/br preserved", () => {
    const shell = fs.readFileSync(path.join(ROOT,
      "concord-frontend/components/world/WorldUnityShell.tsx"), "utf8");
    assert.match(shell, /import \{ unityPlayerCandidates \} from '@\/lib\/unity-build-url'/);
    assert.match(shell, /const CANDIDATE_SRCS = unityPlayerCandidates\(\)/);
    const route = fs.readFileSync(path.join(ROOT,
      "concord-frontend/app/unity-client/[...path]/route.ts"), "utf8");
    assert.match(route, /headers\['Content-Encoding'\] = compression === 'gzip' \? 'gzip' : 'br'/);
    const lib = fs.readFileSync(path.join(ROOT, "concord-frontend/lib/unity-web-files.ts"), "utf8");
    assert.match(lib, /body\[0\] === 0x1f && body\[1\] === 0x8b/); // gzip magic
    assert.match(lib, /return 'brotli'/);
  });
});
