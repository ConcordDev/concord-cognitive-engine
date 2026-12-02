// domain-assistant-lens-grounding.test.mjs — FIX-frontier-005 repair
// (Pair 1 Batch 1, Review 3 REOPEN): "Ask about Frontier" described
// Concord Link Frontier — a different lens — and none of Frontier's ten
// engines. Root cause: the in-lens assistant's specialist prefix carried
// the lens's NAME and nothing else, so the answering layer
// free-associated the name (the link lens's keywords even include
// 'frontier'). The registry already holds each lens's description of
// record — frontier's names all ten engines — it simply never reached
// the prompt. The cure grounds the prefix in getLensById(domain).
// DOMAIN_ASSISTANT_PATH overrides the component path.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const P = process.env.DOMAIN_ASSISTANT_PATH
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "concord-frontend", "components", "common", "DomainAssistant.tsx");
const src = fs.readFileSync(P, "utf8");

describe("FIX-frontier-005 — Ask is grounded in the lens's own registry description", () => {
  it("the registry lookup is wired into the assistant", () => {
    assert.ok(src.includes("import { getLensById } from '@/lib/lens-registry';"));
    assert.ok(src.includes("const lensEntry = getLensById(domain);"));
  });
  it("the description rides the specialist prefix, with the anti-collision clause", () => {
    assert.ok(src.includes("on Concord is: ${lensEntry.description}"));
    assert.ok(src.includes("not a similarly named lens, world, or feature"));
  });
  it("a lens with no registry match keeps the old prefix (no regression)", () => {
    assert.ok(src.includes("lensEntry?.description"));
    assert.ok(src.includes("const systemPrefix = `You are a ${domainLabel} specialist.${grounding} `;"));
  });
});
