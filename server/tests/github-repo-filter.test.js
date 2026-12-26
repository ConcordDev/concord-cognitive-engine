// GitHub trending/topic lists sit on the front of Code and other apps for
// every member. Adult, DRM-circumvention, piracy and malware repos are
// dropped; ordinary projects stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isBlockedRepo, filterPublicRepos } from "../lib/github-repo-filter.js";

const repo = (full_name, description, topics) => ({ full_name, description, topics });

test("drops the two repos the walk found on Code's front page", () => {
  assert.equal(isBlockedRepo(repo("someone/gen-ai", "Completely uncensored AI image & video generator for adults (18+). Try it at example.com")), true);
  assert.equal(isBlockedRepo(repo("someone/resign", "Installs Apple FairPlay credentials to permanently sign delisted iOS apps")), true);
});

test("drops adult, DRM, piracy and malware topics", () => {
  for (const r of [
    repo("x/a", "A tool", ["nsfw"]),
    repo("x/b", "Remove DRM from ebooks"),
    repo("x/c", "Windows activation bypass and keygen"),
    repo("x/d", "Discord token grabber"),
    repo("x/e-ransomware-kit", "research"),
  ]) assert.equal(isBlockedRepo(r), true, r.full_name);
});

test("keeps ordinary projects, including ones that only mention nearby words", () => {
  for (const r of [
    repo("vercel/next.js", "The React Framework", ["react", "ssr"]),
    repo("ollama/ollama", "Get up and running with large language models"),
    repo("x/drm-kms-docs", "Linux DRM/KMS graphics driver notes"),          // Direct Rendering Manager
    repo("x/age-gate", "Node 18 + TypeScript starter"),
    repo("x/crack-detection", "Detect cracks in concrete from photos"),
  ]) assert.equal(isBlockedRepo(r), false, r.full_name);
});

test("filterPublicRepos reports how many were hidden", () => {
  const r = filterPublicRepos([repo("a/ok", "fine"), repo("b/bad", "porn generator")]);
  assert.deepEqual(r.items.map((x) => x.full_name), ["a/ok"]);
  assert.equal(r.hidden, 1);
  assert.deepEqual(filterPublicRepos(undefined), { items: [], hidden: 0 });
});
