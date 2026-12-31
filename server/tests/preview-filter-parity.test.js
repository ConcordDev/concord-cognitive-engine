// Live-typing preview filter: streamed text and the full-text strip agree.
// Split out of c-d1d2-fix.test.js: these cases feed long values one character
// at a time, and together in one file they ran past the per-file time limit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPreviewFilter, stripPreviewSecrets } from "../lib/chat/preview-filter.js";

describe("preview filter: strip and stream parity", () => {
  it("preview separator reparse, prose inner guard, long segment, pair content agree", () => {
    // Fix14 auditor send-back. (1) Spaced-quote content starting
    // with a separator: strip's sequential patterns reparse the
    // quote as the value opening and hide the quoted span; the
    // stream separator parse swallowed only the first token.
    // (2) Prose-release inner guard: a head context merely
    // ending the head was read as consuming the inner context,
    // but strip sequential consumption pairs double Bearer
    // (first consumes second, inner fresh). (3) Long compound
    // segment keyword split at the 1024 word-start bound.
    // (4) Pair content in ambiguous/diff spans: strip's CLI
    // reparse hides the glued pair token. (5) my-bearer Bearer
    // and myBearer splits are prose to strip and must show.
    const A = "A".repeat(3000);
    const B = "Bearer";
    const PC = "PAIRSECRETVALUE".repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const agree = (text, sizes, needles = ["SECRETVALUE", A, "visible"]) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of needles) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle.slice(0, 12)} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // (1) separator-prefix content, every context/token/separator
    for (const ctx of [B, "my_bearer", "my-bearer", '"bearer ',
        "--api_key", '--"api_key', "api_key Bearer",
        "Authorization: Bearer", "--api_key Bearer"]) {
      for (const tok of ['"', "'", "`", "```", '\\"', "\\'", "\\`"]) {
        agree(`pre ${ctx} ${tok} =x ${A} SECRETVALUE ${tok} visible rest`,
          [64]);
      }
    }
    for (const sep of [":x", "=>x", "->x", "= x", "==x", ": x"]) {
      agree(`pre ${B} " ${sep} ${A} SECRETVALUE " visible rest`, [7, 64]);
      agree(`pre --api_key \` ${sep} ${A} SECRETVALUE \` visible rest`,
        [64]);
    }
    agree(`pre ${B} " =x ${A} SECRETVALUE " visible rest`, [1, 7, 64, 0]);
    // prose / definite-separator controls stay exact
    for (const text of [
      `pre api_key " =x ${A} SECRETVALUE " visible rest`,
      `pre myBearer " =x ${A} SECRETVALUE " visible rest`,
      `pre "bearer" " =x ${A} SECRETVALUE " visible rest`,
      `pre ${B} = "alpha ${A} SECRETVALUE" visible rest`,
      `pre --"api_key" = "alpha ${A} SECRETVALUE" visible rest`,
      `pre ${B} " = "alpha ${A} SECRETVALUE" visible rest`,
    ]) agree(text, [7, 64, 0]);
    // (2) double/triple Bearer outer + inner contexts
    for (const text of [
      `pre ${B} ${B} " alpha password="bravo ${A} SECRETVALUE" visible`,
      `pre api_key " alpha ${B} ${B} ${B} "bravo ${A} SECRETVALUE" visible`,
      `pre ${B} ${B} ${B} " alpha ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} " alpha --token ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} ${B} " alpha --token ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} ${B} " alpha password="bravo ${A} SECRETVALUE" visible`,
      `pre ${B} ${B} " alpha --"api_key " alpha ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} ${B} " alpha --"api_key " alpha ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} " alpha ${A} SECRETVALUE " visible`,
    ]) agree(text, [1, 7, 64, 0]);
    // (3) long compound segment keyword, chunk7 alignment
    for (const n of [1019, 1020, 1021, 2000]) {
      const p = "a".repeat(n);
      agree(`pre ${p}_bearer " alpha ${A} SECRETVALUE " visible`, [1, 7, 64]);
      agree(`pre ${p}_api_key=${A} SECRETVALUE visible`, [1, 7, 64]);
      agree(`pre ${p}_mypassword=${A} SECRETVALUE visible`, [7, 64]);
    }
    // (4) pair content: diff/ambiguous hide the pair token,
    // bare-adjacent shows it; escaped-bt pair in single-bt spans
    // at content start / scheme / after alpha; same-level
    // escaped pair unclosed.
    const pairNeedles = ["PAIRSECRETVALUE", "SECRETVALUE", "visible"];
    for (const text of [
      `pre --"api_key \` alpha \`${PC}\` SECRETVALUE bravo \` visible`,
      `pre --"api_key " alpha "${PC}" SECRETVALUE bravo " visible`,
      `pre --api_key\` alpha \`${PC}\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \` \\\`${PC}\\\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \` Bearer \\\`${PC}\\\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \` alpha \\\`${PC}\\\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \\" alpha \\"${PC}\\" SECRETVALUE bravo visible`,
      `pre --"api_key \\" \\"${PC}\\" SECRETVALUE bravo visible`,
    ]) agree(text, [7, 64, 0], pairNeedles);
    // inner definite pair inside a quoted span: assignment/CLI
    // patterns redact it first, so the outer span closes after
    // it; a separator outer (same assignment pattern, leftmost)
    // and an inner Bearer pair show the secret instead.
    for (const text of [
      `pre ${B} " password="bravo ${A} SECRETVALUE" " visible rest`,
      `pre --api_key " password="bravo ${A} SECRETVALUE" " visible rest`,
      `pre --"api_key" " password="bravo ${A} SECRETVALUE" visible rest`,
      `pre Authorization: ${B} " password="bravo ${A} SECRETVALUE" " visible rest`,
      `pre ${B} " ${B} "bravo ${A} SECRETVALUE" " visible rest`,
    ]) agree(text, [7, 64]);
    // (5) safe inconsistency: prose to strip shows whole
    agree(`pre my-bearer ${B} " alpha ${A} SECRETVALUE " visible`, [1, 7, 64, 0]);
    agree(`pre myBearer " alpha ${A} SECRETVALUE " visible`, [1, 7, 64, 0]);
    // repeated Bearer parity over a long run
    agree(`pre ${`${B} `.repeat(4000)}" alpha ${A} SECRETVALUE " visible`,
      [64]);
    agree(`pre ${`${B} `.repeat(3999)}" alpha ${A} SECRETVALUE " visible`,
      [64]);
  });
  it("preview pair content parity at every escaped-quote level", () => {
    // Fix15 auditor send-back: a designated inner pair (content
    // start or after a Bearer scheme) inside an ambiguous /
    // bare-adjacent span with NO outer closing token leaked its
    // content at even escaped-quote levels (2, 4, 6) while strip
    // hid it under the closing-key reading. The ambiguous-suffix
    // reconstruction replaced the outer token with a plain quote,
    // flipping the pair token's parity so strip reparsed it as a
    // plain span terminator. Reconstruction must preserve the
    // outer token (level, char, spacing) at every level/head/
    // start/closing combination. Also: my-bearer spaced-quote
    // over cap lost its preserved prefix vs strip.
    const PC = "PAIRSECRETVALUE".repeat(300);
    const A = "A".repeat(3000);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of ["PAIRSECRETVALUE", "SECRETVALUE", "visible"]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical even-level form, every chunking incl. random
    const tok2 = `${"\\".repeat(2)}"`;
    agree(`pre --"api_key ${tok2} ${tok2}${PC}${tok2} SECRETVALUE visible rest`,
      [1, 3, 7, 64, 0, -1]);
    agree(`pre --api_key${tok2} Bearer ${tok2}${PC}${tok2} SECRETVALUE visible rest`,
      [1, 3, 7, 64, 0, -1]);
    // levels 0-8 x heads x starts x outer closing, chunk64
    for (let level = 0; level <= 8; level++) {
      const tok = `${"\\".repeat(level)}"`;
      for (const head of [
        `pre --"api_key ${tok}`,
        `pre --"api_key${tok}`,
        `pre --api_key${tok}`,
      ]) {
        for (const start of [" ", "", " Bearer ", " alpha "]) {
          for (const closing of [` ${tok}`, ""]) {
            agree(`${head}${start}${tok}${PC}${tok} SECRETVALUE${closing} visible rest`,
              [64]);
          }
        }
      }
    }
    // other quote chars at even levels, content-start and scheme
    for (const q of ["'", "`"]) {
      for (const level of [2, 4, 6]) {
        const tok = `${"\\".repeat(level)}${q}`;
        agree(`pre --${q}api_key ${tok} ${tok}${PC}${tok} SECRETVALUE visible rest`,
          [7, 64]);
        agree(`pre --api_key${tok} Bearer ${tok}${PC}${tok} SECRETVALUE visible rest`,
          [7, 64]);
      }
    }
    // my-bearer prefix exactness over cap (secret/visible agreed,
    // the preserved compound prefix was lost)
    for (const text of [
      `pre my-bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre config.bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre "my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre my-bearer " =x ${A} SECRETVALUE " visible rest`,
    ]) {
      for (const size of [7, 64]) {
        assert.equal(run(text, size), stripPreviewSecrets(text),
          `my-bearer exact chunk${size}: ${text.slice(0, 40)}`);
      }
    }
  });
  it("preview different-level pair and inner assignment agree strip", () => {
    // Fix16 auditor send-back: a designated pair at a LOWER
    // escaped-quote level than the outer span token
    // (--"api_key\\"\"PAIR…\" SECRET \\" visible, 1<=Lp<Lo<=8,
    // outer token glued to the key, glued/alpha content start,
    // outer closing present) leaked pair + secret at every
    // chunking over and under the cap while strip hid both:
    // the ambiguous hold / pair-span content units could not
    // consume a shorter-run token, so the tail released as
    // prose before the outer closing landed. A shorter-run
    // token is embedded span content, as strip's ordinary span
    // already classified it. Also: an inner assignment quoted
    // value inside an unquoted CLI / Bearer token
    // (--api_key password='alpha …') leaked past the first
    // space inside the inner quote, including when the cap
    // crossed in the outer token before the inner context
    // arrived; strip's assignment pattern runs first, so the
    // swallow switches to the inner terminator. Needles are
    // non-overlapping.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    const tok = (n, q) => `${"\\".repeat(n)}${q}`;
    // canonical over-cap and under-cap, every chunking
    agree(`pre --"api_key${tok(2, '"')}${tok(1, '"')}${PAIR.repeat(300)}` +
      `${tok(1, '"')} ${SEC} ${tok(2, '"')} ${VIS} rest`,
      [1, 3, 7, 64, 0, -1]);
    agree(`pre --"api_key${tok(2, '"')}${tok(1, '"')}${PAIR}` +
      `${tok(1, '"')} ${SEC} ${tok(2, '"')} ${VIS} rest`,
      [1, 3, 7, 64, 0, -1]);
    // Lp<Lo matrix: all quote chars, glued heads, all starts,
    // outer closing present, under and over cap, chunk64
    for (const q of ['"', "'", "`"]) {
      for (let lo = 1; lo <= 8; lo++) {
        for (let lp = 1; lp < lo; lp++) {
          for (const head of [`--${q}api_key${tok(lo, q)}`,
              `--api_key${tok(lo, q)}`]) {
            for (const start of ["", " ", " Bearer ", "alpha "]) {
              for (const pairBody of [PAIR, PAIR.repeat(200)]) {
                agree(`pre ${head}${start}${tok(lp, q)}${pairBody}` +
                  `${tok(lp, q)} ${SEC} ${tok(lo, q)} ${VIS} rest`, [64]);
              }
            }
          }
        }
      }
    }
    // outer closing absent: closing-key reading governs
    for (const q of ['"', "'", "`"]) {
      for (const [lo, lp] of [[2, 1], [3, 1], [3, 2], [8, 7]]) {
        for (const head of [`--${q}api_key${tok(lo, q)}`,
            `--api_key${tok(lo, q)}`]) {
          for (const start of ["", " ", " Bearer ", "alpha "]) {
            for (const pairBody of [PAIR, PAIR.repeat(200)]) {
              agree(`pre ${head}${start}${tok(lp, q)}${pairBody}` +
                `${tok(lp, q)} ${SEC} ${VIS} rest`, [64]);
            }
          }
        }
      }
    }
    // controls: Lp>=Lo, plain outer/pair, spaced head, cross-char
    for (const [lo, lp] of [[0, 0], [0, 1], [1, 0], [2, 2], [1, 2], [3, 5]]) {
      for (const head of [`--"api_key${tok(lo, '"')}`,
          `--api_key${tok(lo, '"')}`, `--"api_key ${tok(lo, '"')}`]) {
        for (const start of ["", " ", " Bearer ", "alpha "]) {
          for (const closing of [` ${tok(lo, '"')}`, ""]) {
            agree(`pre ${head}${start}${tok(lp, '"')}${PAIR.repeat(200)}` +
              `${tok(lp, '"')} ${SEC}${closing} ${VIS} rest`, [64]);
          }
        }
      }
    }
    for (const [q1, q2] of [['"', "'"], ["'", '"'], ['"', "`"], ["`", '"']]) {
      for (const [lo, lp] of [[2, 1], [1, 2], [0, 1], [1, 0]]) {
        agree(`pre --${q1}api_key${tok(lo, q1)}${tok(lp, q2)}` +
          `${PAIR.repeat(200)}${tok(lp, q2)} ${SEC} ${tok(lo, q1)} ${VIS} rest`,
          [7, 64]);
      }
    }
    // inner assignment quoted value in an unquoted outer token
    const H = PAIR.repeat(300);
    agree(`pre --api_key password=\\\\'--token ${H} \\\\\\\\' ${VIS} rest`,
      [1, 7, 64, 0, -1]);
    for (const text of [
      `pre --api_key password='alpha ${H} ' ${VIS} rest`,
      `pre Bearer password='alpha ${H} ' ${VIS} rest`,
      `pre --api_key "password"='alpha ${H} ' ${VIS} rest`,
      `pre --api_key password = 'alpha ${H} ' ${VIS} rest`,
      `pre --api_key password=Bearer 'alpha ${H} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} 'SECRETGLUED ${VIS} rest`,
      `pre --api_key password='alpha ${H} ${VIS} rest`,
      `pre --api_key password='x' ${H} ${VIS} rest`,
      `pre --api_key alpha='beta ${H} ' ${VIS} rest`,
      `pre api_key=password='alpha ${H} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},password='alpha ${H} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},"password"='alpha ${H} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
  });
  it("preview glued second and third inner assignments agree strip", () => {
    // Fix17 auditor send-back (fix16 regression): a second inner
    // assignment glued to the first inner value's closing quote
    // (--api_key password='alpha <cap> ',token='beta SECRET ')
    // leaked the second value at every chunking while strip hid
    // both and the parent did not leak. The glued remainder
    // swallowed as an unquoted token with no inner watch re-armed,
    // so it ended at the first space inside the second quoted
    // value. The post-inner glued token must re-arm the inner
    // watch recursively: a further inner quoted value switches
    // the swallow to its terminator, whose glued remainder
    // re-arms again (third, fourth, …). Needles non-overlapping;
    // agree() also pins the controls strip shows whole.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const THIRD = "THIRDSECRETVALUE";
    const FOURTH = "FOURTHSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const H = PAIR.repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, THIRD, FOURTH, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical, every chunking; second value also over the cap
    agree(`pre --api_key password='alpha ${H} ',token='beta ${SEC} ' ` +
      `${VIS} rest`, [1, 3, 7, 64, 0, -1]);
    agree(`pre --api_key password='alpha ${H} ',token='beta ${H} ${SEC} ' ` +
      `${VIS} rest`, [7, 64]);
    // outers: Bearer, cap crossed in filler before the first
    // inner, filler between the inners, quoted outer, ambiguous
    // span post-token
    for (const text of [
      `pre Bearer password='alpha ${H} ',token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},password='alpha ${H} ',` +
        `token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',${"a".repeat(2101)},` +
        `token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key "password='alpha ${H} ',token='beta ${SEC} '" ` +
        `${VIS} rest`,
      `pre --"api_key "alpha ${H} ",token='beta ${SEC} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
    // glue / separator shapes between and inside the inners
    for (const text of [
      `pre --api_key password='alpha ${H} ';token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} 'token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token = 'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',"token"='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token:'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=>'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=Bearer 'beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} ',alpha=beta,token='beta ${SEC} ' ` +
        `${VIS} rest`,
    ]) agree(text, [7, 64]);
    // quote chars: second inner double / backtick / backtick-run /
    // escaped, first inner backtick / backtick-run / escaped
    for (const text of [
      `pre --api_key password='alpha ${H} ',token="beta ${SEC} " ${VIS} rest`,
      "pre --api_key password='alpha " + H + " ',token=`beta " + SEC +
        " ` " + VIS + " rest",
      "pre --api_key password='alpha " + H + " ',token=``beta " + SEC +
        " `` " + VIS + " rest",
      `pre --api_key password='alpha ${H} ',token=\\'beta ${SEC} \\' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=\\"beta ${SEC} \\" ` +
        `${VIS} rest`,
      "pre --api_key password=`alpha " + H + " `,token='beta " + SEC +
        " ' " + VIS + " rest",
      "pre --api_key password=``alpha " + H + " ``,token='beta " + SEC +
        " ' " + VIS + " rest",
      `pre --api_key password=\\'alpha ${H} \\',token='beta ${SEC} ' ` +
        `${VIS} rest`,
    ]) agree(text, [7, 64]);
    // junk segment glue before the second key: the candidate
    // segment walk absorbs dots/underscores into the key start,
    // so the inner watch must also try the segment start strip
    // matches at (…token=, …dbPassword=, …-token=), including a
    // first inner behind cap-crossing filler
    for (const text of [
      `pre --api_key password='alpha ${H} '...token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} '._token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} '...dbPassword='beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} '...-token='beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)}...password='alpha ${H} ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} '...tokenValue='beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} '${"x".repeat(70)}.token=` +
        `'beta ${SEC} ' ${VIS} rest`,
      // control: a glued run past the prefix bound is not a key
      // and strip shows the tail; the watch must not invent one
      `pre --api_key password='alpha ${H} '${"x".repeat(70)}password=` +
        `'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},${"x".repeat(70)}password=` +
        `'beta ${SEC} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
    // third and fourth glued inners recurse the same way
    agree(`pre --api_key password='alpha ${H} ',token='beta ${SEC} ',` +
      `secret='gamma ${THIRD} ' ${VIS} rest`, [1, 7, 64, 0, -1]);
    agree(`pre --api_key password='alpha ${H} ',token="beta ${SEC} ";` +
      "secret=`gamma " + THIRD + " `,password='delta " + FOURTH +
      ` ' ${VIS} rest`, [7, 64]);
    // second inner unclosed: hides to end, as strip reads it
    agree(`pre --api_key password='alpha ${H} ',token='beta ${SEC} ` +
      `${VIS} rest`, [7, 64]);
    // controls strip shows: spaced second is a fresh assignment
    // (hidden), plain glued / unquoted second / non-secret second
    // / earlier unquoted secret assignment show the tail whole
    for (const text of [
      `pre --api_key password='alpha ${H} ' token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} 'SECRETGLUED ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=beta${SEC} ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',alpha='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',alpha='beta gamma',` +
        `token='beta ${SEC} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
    // earliest unquoted assignment governs the glued token at
    // every chunking, even when it is chunked away before the
    // later candidate arrives
    agree(`pre --api_key password='alpha ${H} ',password=beta,` +
      `token='beta ${SEC} ' ${VIS} rest`, [1, 7, 64]);
  });
  it("preview quoted-outer inner assignment and glued partial keys agree strip", () => {
    // Fix18 auditor send-back: (1) a quoted Bearer / CLI outer
    // containing an inner assignment plus an over-cap quoted
    // assignment (Bearer ',token='beta SEC 'password="alpha H ")
    // leaked SEC + H at every chunking while strip hid both:
    // strip's assignment pattern runs first and redacts the inner
    // values, leaving the outer quote unclosed, but the stream
    // closed the outer span at the inner value's opening quote
    // (glued after junk, so no inner-starter boundary matched)
    // and released the glued remainder. The span scan must
    // resolve the inner context sequentially: an active inner
    // assignment / CLI quoted value nests, a candidate inside an
    // earlier assignment's unquoted or different-quote value is
    // consumed without nesting. (2) A glued second key that is
    // only a partial/plural suffix (tokens=, tokenh=, …) overhid
    // the tail strip shows: the separator had landed, so the
    // closed-key grammar governs, not the open fragment grammar.
    // (3) A hyphen long-run glued second (x65-password=) overhid
    // at small chunkings: the fragment fast path retained only
    // the segment after the hyphen, discarding the run that
    // makes strip's lookbehind reject that segment start.
    // Needles are non-overlapping (SEC also pins the prose-release
    // sentinel, which must not collide with OUTERSECRETVALUE).
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const H = PAIR.repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical quoted-outer inner + over-cap second, every chunking
    agree(`Bearer ',token='beta ${SEC} 'password="alpha ${H} "`,
      [1, 3, 7, 64, 0, -1]);
    // outer quote chars, CLI outer, non-secret second, space
    // before the second, junk glue before the inner key, and the
    // fuzz family shape (assignment junk before _password=)
    for (const text of [
      `Bearer ",token="beta ${SEC} "password='alpha ${H} '`,
      "Bearer `,token=`beta " + SEC + " `password=\"alpha " + H + " \"",
      `pre --api_key ',token='beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
      `Bearer ',token='beta ${SEC} 'x="alpha ${H} "`,
      `Bearer ',token='beta ${SEC} ' password="alpha ${H} "`,
      `Bearer ';token='beta ${SEC} ';password="alpha ${H} "`,
      `Bearer "alpha=beta._password="alpha ${H} " ${VIS} rest`,
      // assignment wholly inside the quoted outer, at content
      // start: outer quote stays open after it, VIS hides; a
      // closed-quoted key crossing the outer quote shows VIS
      `Bearer "password = "beta ${SEC} "password="alpha ${H} " ${VIS} rest`,
      `Bearer "password="alpha ${H} " ${VIS} rest`,
      `pre --api_key "password='alpha ${H} ' ${VIS} rest`,
      `Bearer "password"='alpha ${H} ' ${VIS} rest`,
      `Bearer ',tokenvalue='beta ${SEC} 'password="alpha ${H} "`,
      // controls strip shows SEC: partial/plural inner key and a
      // hyphen long-run inner key are not assignments, so the
      // outer span closes at their quote; the over-cap second
      // assignment still hides H
      `Bearer ',tokens='beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
      `Bearer ',${"x".repeat(65)}-password='beta ${SEC} '` +
        `password="alpha ${H} " ${VIS} rest`,
      // earliest assignment governs: candidate inside an unquoted
      // value (token=password="…) is consumed without nesting, so
      // the outer closes at the value's closing quote and VIS
      // shows; candidate inside a different-quote value likewise
      `Bearer "token=password="alpha ${H} " ${VIS} rest`,
      `Bearer ' token="alpha ${H} ' ${SEC} " ' ${VIS} rest`,
      // prose-release remainder: SEC shows, over-cap password
      // value hides (sentinel must not collide with SEC)
      `beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // glued second partial/plural keys strip shows whole
    for (const key of ["tokens", "passwords", "secrets", "tokenh",
        "tokenva", "passwordh", "tokenbase6"]) {
      agree(`pre --api_key password='alpha ${H} ',${key}='beta ${SEC} ' ` +
        `${VIS} rest`, [1, 7, 64, 0]);
    }
    // glued second known-suffix keys strip hides
    for (const key of ["tokenvalue", "passwordhash", "tokenvalues"]) {
      agree(`pre --api_key password='alpha ${H} ',${key}='beta ${SEC} ' ` +
        `${VIS} rest`, [7, 64]);
    }
    // hyphen long-run glued second strip shows at every chunking;
    // short hyphen run and underscore/dot long runs are real keys
    for (const glue of [`${"x".repeat(65)}-`, `${"x".repeat(100)}-`]) {
      agree(`pre --api_key password='alpha ${H} ',${glue}password=` +
        `'beta ${SEC} ' ${VIS} rest`, [1, 3, 7, 64, 0]);
    }
    for (const glue of [`${"x".repeat(64)}-`, `${"x".repeat(65)}_`,
        `${"x".repeat(65)}.`]) {
      agree(`pre --api_key password='alpha ${H} ',${glue}password=` +
        `'beta ${SEC} ' ${VIS} rest`, [1, 7, 64]);
    }
  });
  it("preview glued CLI/Bearer sequential contexts agree strip", () => {
    // Fix19 auditor send-back: (1) a glued CLI / Bearer quoted
    // value after non-key quoted junk (x='beta SEC '--token
    // "alpha H ") leaked H at every chunking: the held tail
    // started at the junk keyword word, prose release read it
    // as a space-form key, and its inner-context search only
    // tried the maximal quote walk-back start, not the flag /
    // Bearer word start. Authorization / api_key=Bearer forms
    // reach the same prose release after their outer span
    // closes at the inner assignment quote. (2) A same-quote
    // inner CLI inside a quoted Bearer outer after an inner
    // assignment pair (Bearer ",token="beta SEC "--token
    // "alpha H ") released VIS strip hides: the hold split at
    // --token, losing the outer quote strip's sequential
    // redactions leave unclosed. Closed-quoted / unquoted
    // governing values and a strip-oracle governing-context
    // check now extend the hold. (3) Soup shapes of the same
    // sequential class: separator-start quoted content whose
    // assignment value token crosses the closing quote
    // (--api_key `:{`H …), and a keyword candidate inside a
    // governing unquoted token (authorization: ]SEC--api_key
    // …). Glued-second / inner-watch contexts extend to CLI /
    // Bearer quoted values by strip pattern rank: assignment
    // inside a CLI token, assignment / CLI / Bearer inside a
    // Bearer token, same-rank inner contexts consumed not
    // nested.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const H = PAIR.repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical glued CLI after junk, every chunking
    agree(`pre x='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      [1, 7, 64, 0]);
    for (const text of [
      `pre x='beta ${SEC} 'Bearer "alpha ${H} " ${VIS} rest`,
      `pre x="beta ${SEC} "--token 'alpha ${H} ' ${VIS} rest`,
      "pre x='beta " + SEC + " '--token `alpha " + H + " ` " + VIS + " rest",
      `pre x='beta ${SEC} '--"token" "alpha ${H} " ${VIS} rest`,
      `Authorization: Bearer ',token='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      `api_key=Bearer ',token='beta ${SEC} 'Bearer "alpha ${H} " ${VIS} rest`,
      // controls: spaced / comma / semicolon glue, secret first
      // assignment, glued assignment second
      `pre x='beta ${SEC} ' --token "alpha ${H} " ${VIS} rest`,
      `pre x='beta ${SEC} ',--token "alpha ${H} " ${VIS} rest`,
      `pre x='beta ${SEC} ';--token "alpha ${H} " ${VIS} rest`,
      `pre password='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      `pre x='beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
    ]) agree(text, [7, 64, 0]);
    // canonical same-quote inner CLI in quoted Bearer outer
    agree(`Bearer ",token="beta ${SEC} "--token "alpha ${H} " ${VIS} rest`,
      [1, 7, 64, 0]);
    for (const text of [
      `Bearer ",token="beta ${SEC} " --token "alpha ${H} " ${VIS} rest`,
      `Bearer ',token='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      `Bearer ",token="beta ${SEC} "password="alpha ${H} " ${VIS} rest`,
      `Bearer ",token="beta ${SEC} "Bearer "alpha ${H} " ${VIS} rest`,
      // short forms resolve whole, not only over the cap
      `Bearer ",token="beta ${SEC} "--token "alpha beta " ${VIS} rest`,
      `--api_key \`:{` + `abc ${SEC} ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // glued-second / inner CLI and Bearer by outer rank: Bearer
    // outer hides, CLI outer token absorbs the flag / Bearer
    // word and the quoted value shows
    for (const text of [
      `pre Bearer password='alpha ${H} ',--token "beta ${SEC} " ${VIS} rest`,
      `pre Bearer password='alpha ${H} ',Bearer "beta ${SEC} " ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',--token "beta ${SEC} " ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',Bearer "beta ${SEC} " ${VIS} rest`,
      `pre Bearer x,--token "alpha ${H} " ${VIS} rest`,
      `pre Bearer x,Bearer "alpha ${H} " ${VIS} rest`,
      `pre --api_key x,--token "alpha ${H} " ${VIS} rest`,
      `pre --api_key x,Bearer "alpha ${H} " ${VIS} rest`,
      // same-rank inner contexts are consumed, not nested
      `x,--token "Bearer "alpha ${H} " ${SEC} " ${VIS} rest`,
      `x,password="token="alpha ${H} " ${SEC} " ${VIS} rest`,
      `x,Bearer "--token "alpha ${H} " ${VIS} rest`,
      `x,--token "password="alpha ${H} " ${VIS} rest`,
    ]) agree(text, [7, 64, 0]);
    // soup minimized shapes, every chunking
    agree("--api_key `:{`" + H, [1, 7, 64, 0]);
    agree(`authorization: ]${SEC}--api_key ";`, [1, 7, 64, 0]);
    agree(`--password [${SEC} Bearer "`, [1, 7, 64, 0]);
    for (const text of [
      "--api_key `:{`abc " + SEC + " " + VIS + " rest",
      "--api_key `:{ " + H + " ` " + VIS + " rest",
      `Bearer ":{abc"def ${SEC} ${VIS} rest`,
      `Bearer ":{ abc" ${SEC} ${VIS} rest`,
      `authorization: ]${SEC} rest`,
      `--password [${SEC} rest`,
    ]) agree(text, [7, 64, 0]);
  });
});
