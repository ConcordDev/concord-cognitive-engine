// Live-typing preview filter: escaped quotes around a plain quoted pair.
// Split out of c-d1d2-fix.test.js: these cases feed long values one character
// at a time, and together in one file they ran past the per-file time limit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPreviewFilter, stripPreviewSecrets } from "../lib/chat/preview-filter.js";

describe("preview filter: escaped token around a plain pair", () => {
  it("escaped token + plain pair agree strip/stream", () => {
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
    // escaped token + plain pair, every definite context, closed
    // and unclosed, over cap: pair and secret hide in both strip
    // and stream; visible rest survives only when closed.
    const pairForms = [
      ['\\"', '"'], ["\\'", "'"], ["\\`", bt(1)], ["\\`", bt(4)],
      ['\\\\"', '"'], ['\\\\"', '\\"'],
    ];
    // A same-level escaped pair is not content: its opening token
    // is the closing delimiter, in strip and stream alike; the
    // span contexts below pin that visibility agreement.
    const spanPairForms = [...pairForms, ['\\"', '\\"']];
    const definite = [
      (o, p, c) => `pre --api_key ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre api_key=${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre Bearer ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --api_key Bearer ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre Authorization: Bearer ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
    ];
    for (const make of definite) {
      for (const [open, pair] of pairForms) {
        for (const closing of [`${open} `, ""]) {
          const text = make(open, pair, closing);
          const stripped = stripPreviewSecrets(text);
          assert.ok(!stripped.includes("SECRETVALUE") && !stripped.includes(A),
            `strip esc+pair ${JSON.stringify(open)}/${JSON.stringify(pair)} ` +
            `closed=${!!closing}: ${stripped.slice(0, 160)}`);
          assert.equal(stripped.includes("visible rest"), !!closing,
            `strip esc+pair visible closed=${!!closing}: ${stripped.slice(0, 160)}`);
          for (const size of [1, 7, 64, 0]) {
            const joined = run(text, size);
            assert.ok(!joined.includes("SECRETVALUE") && !joined.includes(A),
              `esc+pair ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
            assert.equal(joined.includes("visible rest"), !!closing,
              `esc+pair visible chunk${size} closed=${!!closing}: ${joined.slice(0, 160)}`);
          }
        }
      }
    }
    // ambiguous / diff / bare-adjacent counterparts: stream
    // visibility of secret, pair and visible rest matches strip
    // exactly, closed and unclosed.
    const spanContexts = [
      (o, p, c) => `pre --"api_key" ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --"api_key ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --'api_key ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --api_key${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
    ];
    for (const make of spanContexts) {
      for (const [open, pair] of spanPairForms) {
        for (const closing of [`${open} `, ""]) {
          const text = make(open, pair, closing);
          const stripped = stripPreviewSecrets(text);
          for (const size of [7, 64, 0]) {
            const joined = run(text, size);
            for (const needle of ["SECRETVALUE", A, "visible rest"]) {
              assert.equal(joined.includes(needle), stripped.includes(needle),
                `span esc+pair ${needle} ${text.slice(0, 40)} chunk${size}: ` +
                `strip=${stripped.slice(0, 120)} stream=${joined.slice(0, 120)}`);
            }
          }
        }
      }
    }
    // plain token + escaped pair: definite single-backtick value
    // treats \` as embedded content like the plain quote forms;
    // ambiguous/diff span forms match strip visibility.
    for (const text of [
      `pre --api_key ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre api_key=${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre Bearer ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre --api_key " alpha \\"${A}\\" SECRETVALUE bravo " visible rest`,
      `pre Bearer " alpha \\"${A}\\" SECRETVALUE bravo " visible rest`,
    ]) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip plain+esc: ${text.slice(0, 50)}`);
      for (const size of [1, 7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE") && !joined.includes(A),
          `plain+esc ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `plain+esc visible chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // Ambiguous/diff single-backtick span with an inner escaped
    // pair away from content start / scheme: secret, pair and
    // visible visibility agree (strip hides the pair through
    // sequential pattern reparse; the stream post-token swallow
    // emulates it — see the fix14 pin below).
    for (const text of [
      `pre --api_key${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre --${bt(1)}api_key ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre --"api_key ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      for (const size of [7, 64, 0]) {
        const joined = run(text, size);
        for (const needle of ["SECRETVALUE", "visible rest"]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `span plain+esc ${needle} chunk${size}: ` +
            `strip=${stripped.slice(0, 120)} stream=${joined.slice(0, 120)}`);
        }
      }
    }
    // short forms: the chosen escaped-span semantics in strip
    // exacts, and stream agreement at every split chunking
    assert.equal(
      stripPreviewSecrets('pre --api_key \\" "alpha" SECRETVALUE bravo visible rest'),
      "pre --api_key [redacted]");
    assert.equal(
      stripPreviewSecrets('pre --api_key \\" "alpha" SECRETVALUE \\" visible rest'),
      "pre --api_key [redacted] visible rest");
    assert.equal(
      stripPreviewSecrets('pre api_key=\\" alpha "bravo" charlie \\" visible rest'),
      "pre api_key=[redacted] visible rest");
    assert.equal(
      stripPreviewSecrets(`pre api_key=${bs(2)}" ${bs(1)}"alpha${bs(1)}" SECRETVALUE ${bs(2)}" visible rest`),
      "pre api_key=[redacted] visible rest");
    for (const text of [
      'pre --api_key \\" "alpha" SECRETVALUE bravo visible rest',
      'pre api_key=\\" "alpha" SECRETVALUE \\" visible rest',
      'pre Bearer \\" "alpha" SECRETVALUE bravo visible rest',
      'pre Bearer " alpha bravo " visible rest',
    ]) {
      for (const size of [1, 7, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE") && !joined.includes("alpha"),
          `short esc/bearer chunk${size}: ${joined}`);
      }
    }
  });
});
