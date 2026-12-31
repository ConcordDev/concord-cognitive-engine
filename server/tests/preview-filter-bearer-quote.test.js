// Live-typing preview filter: spaced Bearer quotes over the hold cap.
// Split out of c-d1d2-fix.test.js: these cases feed long values one character
// at a time, and together in one file they ran past the per-file time limit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPreviewFilter, stripPreviewSecrets } from "../lib/chat/preview-filter.js";

describe("preview filter: spaced Bearer quotes", () => {
  it("Bearer spaced quote over cap and escaped token + plain pair agree strip/stream", () => {
    // Defect 1: standalone Bearer + quoted value whose content is
    // whitespace-separated from the opening token, over the hold
    // cap. The generic space-prefix parse consumed the value quote
    // as a closing key quote, so the over-cap swallow ran unquoted
    // and emitted the secret after the first content word. Every
    // token, spaced or adjacent content, must hide the secret and
    // keep the visible rest, at every chunking.
    // Defect 2: an escaped-quote value containing a plain
    // same-char pair. Strip read the escaped token as a bare
    // unquoted token and showed pair + secret; the stream swallow
    // hid everything. Chosen semantics (leak-safe, both sides):
    // the escaped delimiter opens the value span and plain /
    // shorter-run / embedded quote runs inside are content; only
    // a closing-class run ends it. Visible rest survives exactly
    // when a closing delimiter follows the secret.
    const bt = (n) => "`".repeat(n);
    const bs = (n) => "\\".repeat(n);
    const A = "A".repeat(3000);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const tokens = ['"', "'", bt(1), bt(4), bt(100),
      '\\"', "\\'", "\\`", '\\\\"', "\\\\'", "\\\\`"];
    for (const tok of tokens) {
      for (const sp of [" ", ""]) {
        const text = `pre Bearer ${tok}${sp}alpha ${A} SECRETVALUE ${tok} visible rest`;
        assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
          `strip bearer ${JSON.stringify(tok)} sp=${sp.length}`);
        for (const size of [1, 7, 64, 0]) {
          const joined = run(text, size);
          assert.ok(!joined.includes("SECRETVALUE"),
            `bearer ${JSON.stringify(tok)} sp=${sp.length} chunk${size}: ${joined.slice(0, 160)}`);
          assert.ok(joined.includes("visible rest"),
            `bearer visible ${JSON.stringify(tok)} chunk${size}: ${joined.slice(0, 160)}`);
        }
      }
    }
    // Bearer variants and content starts, spaced content, over cap
    for (const text of [
      `pre bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre BEARER " alpha ${A} SECRETVALUE " visible rest`,
      `pre BeArEr\t" alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer\n\n" alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer    " alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer " x ${A} SECRETVALUE " visible rest`,
      `pre Bearer " 9 ${A} SECRETVALUE " visible rest`,
      String.raw`pre Bearer " \x ${A} SECRETVALUE " visible rest`,
      `pre my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre "bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre "my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre Authorization Bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre --api_key Bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Bearer " alpha ${A} SECRETVALUE " visible rest`,
    ]) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip bearer variant: ${text.slice(0, 50)}`);
      for (const size of [1, 7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `bearer variant ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `bearer variant visible chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // keyword + space forms strip reads as prose stay prose over
    // the cap too (no partial head redaction, no swallowed quote):
    // only a bearer-form key or a Bearer scheme makes the space
    // form a secret; Basic/Digest/Token standalone, a non-Bearer
    // scheme after a key, a quoted bearer key and double Bearer
    // are prose to strip, so the stream must show them whole.
    for (const text of [
      `pre api_key " alpha ${A} SECRETVALUE " visible rest`,
      `pre password " alpha ${A} SECRETVALUE " visible rest`,
      `pre Token " alpha ${A} SECRETVALUE " visible rest`,
      `pre Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre Digest " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Digest " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Token " alpha ${A} SECRETVALUE " visible rest`,
      `pre Authorization Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre "bearer" " alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer Bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre myBearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre bearer_token " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key ${A} SECRETVALUE visible rest`,
      `pre password ${A} SECRETVALUE visible rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      assert.ok(stripped.includes("SECRETVALUE"),
        `strip prose space: ${text.slice(0, 50)}`);
      for (const size of [7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(joined.includes("SECRETVALUE"),
          `prose space ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `prose space visible chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes(A),
          `prose space whole chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // keyword-space prose containing a definite secret context:
    // releasing the prose must not split that context from its
    // value at the release boundary
    for (const text of [
      `pre password " alpha --token ${A} SECRETVALUE " visible rest`,
      `pre api_key " alpha password="bravo ${A} SECRETVALUE" visible rest`,
      `pre api_key " alpha Bearer "bravo ${A} SECRETVALUE" visible rest`,
      `pre api_key Basic " alpha password=${A} SECRETVALUE " visible rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      for (const size of [7, 64, 0]) {
        const joined = run(text, size);
        for (const needle of ["SECRETVALUE", A, "visible rest"]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `prose inner context ${needle.slice(0, 10)} chunk${size}: ` +
            `strip=${stripped.slice(0, 120)} stream=${joined.slice(0, 120)}`);
        }
      }
    }
  });
});
