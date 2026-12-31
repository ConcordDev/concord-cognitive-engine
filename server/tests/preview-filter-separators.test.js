// Live-typing preview filter: separator-start and glued scheme forms.
// Split out of c-d1d2-fix.test.js: these cases feed long values one character
// at a time, and together in one file they ran past the per-file time limit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPreviewFilter, stripPreviewSecrets } from "../lib/chat/preview-filter.js";

describe("preview filter: separators and glued schemes", () => {
  it("preview fix20: CLI quoted-span reparse, separator-glue head, perf", () => {
    // (1) Separator-start ambiguous span content: strip's
    // assignment pattern consumes the inner value first, then
    // the span token reparses unclosed over NEEDLEONE. Small
    // chunks used to emit the assignment reading and preview
    // NEEDLEONE whole. Exact strip equality at every split.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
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
        for (const needle of ["NEEDLEONE", PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    for (const text of [
      `-apikey":"": NEEDLEONE" ${VIS} rest`,
      `--apikey":"": NEEDLEONE" ${VIS} rest`,
      `-api_key":"": NEEDLEONE" ${VIS} rest`,
      `-token":"": NEEDLEONE" ${VIS} rest`,
      `-password":"": NEEDLEONE" ${VIS} rest`,
      `-apikey':'': NEEDLEONE' ${VIS} rest`,
      `-apikey":"x": NEEDLEONE" ${VIS} rest`,
      `-apikey":""= NEEDLEONE" ${VIS} rest`,
      `--"apikey":"": NEEDLEONE" ${VIS} rest`,
      `-apikey" : "": NEEDLEONE" ${VIS} rest`,
      `-apikey"="x"= NEEDLEONE" ${VIS} rest`,
      `-apikey"=> "x": NEEDLEONE" ${VIS} rest`,
      `-apikey"->"x": NEEDLEONE" ${VIS} rest`,
      `-apikey" :x": NEEDLEONE" ${VIS} rest`,
      `-apikey":"" : NEEDLEONE" ${VIS} rest`,
      `-apikey":"" , NEEDLEONE" ${VIS} rest`,
      // controls: no closing token (NEEDLEONE shows), backtick,
      // no-space glue, spaced definite CLI value
      `-apikey":"": NEEDLEONE ${VIS} rest`,
      "-apikey`:``: NEEDLEONE` " + VIS + " rest",
      `-apikey":"":NEEDLEONE" ${VIS} rest`,
      `--apikey ":"": NEEDLEONE" ${VIS} rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      for (let i = 0; i <= text.length; i++) {
        const out = [];
        const f = createPreviewFilter((t) => out.push(t));
        f.push(text.slice(0, i));
        f.push(text.slice(i));
        f.end();
        assert.equal(out.join(""), stripped,
          `split ${i}: ${text} stream=${out.join("")}`);
      }
      for (const size of [1, 7, 20, 32, 64, 0]) {
        assert.equal(run(text, size), stripped,
          `chunk${size}: ${text} stream=${run(text, size)}`);
      }
    }
    // Over-cap separator-start spans: inner value first, span
    // terminator (or its absence at end) resolves the rest.
    const H = "NEEDLEONE".repeat(300);
    for (const text of [
      `-apikey":"": ${H}" ${VIS} rest`,
      `-apikey":"": ${H} ${VIS} rest`,
      `--"apikey":"": ${H}" ${VIS} rest`,
      `-apikey":"x": ${H}" ${VIS} rest`,
      `-apikey":x": ${H}" ${VIS} rest`,
      `-apikey":"x" ${H}" ${VIS} rest`,
      `-apikey":${H}" ${VIS} rest`,
      `-apikey":${H} ${VIS} rest`,
      `-apikey":"${H}": NEEDLEONE" ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // (3) Separator-glued junk over-cap inner: the assignment
    // head strip shows (keyword word in quoted junk + quote +
    // separator) must not be discarded with the redaction.
    // All separator glues x inner forms, keyword words, and
    // inner lengths around the cap threshold.
    const P = PAIR.repeat(300);
    for (const glue of ["':", "'=", "':=", "'->", "'=>", "'::",
        "'==", "': =", "' :", ":", "="]) {
      for (const inner of [
        `--token "alpha ${P} "`, `Bearer "alpha ${P} "`,
        `password="alpha ${P} "`, `token="alpha ${P} "`,
        `--token alpha${P}`, `Bearer alpha${P}`,
        `password=alpha${P}`,
      ]) {
        agree(`pre x='beta ${SEC} ${glue}${inner} ${VIS} rest`,
          [7, 64]);
      }
    }
    for (const word of ["OUTERSECRETVALUE", "OUTERPASSWORDVALUE",
        "OUTERTOKENVALUE", "OUTERAPIKEYVALUE", "OUTERBEARERVALUE",
        "OUTERAUTHORIZATIONVALUE", "OUTERCREDENTIALVALUE"]) {
      const text =
        `pre x='beta ${word} ':--token "alpha ${P} " ${VIS} rest`;
      const stripped = stripPreviewSecrets(text);
      for (const size of [1, 7, 64, 0]) {
        assert.equal(run(text, size).includes(word),
          stripped.includes(word), `${word} chunk${size}`);
      }
    }
    for (const reps of [0, 50, 100, 130, 140, 150, 200, 300]) {
      agree("pre x='beta " + SEC + " ':--token \"alpha " +
        PAIR.repeat(reps) + `" ${VIS} rest`, [1, 7, 64, 0]);
    }
    // (2) Repeated governing-context chain must not re-walk
    // quadratically per drain (was 6.5-13.7s at x100, 20s at
    // x200; parent ~0.35s). Generous bound, exact output.
    const unit = `Bearer ",token="beta x "--token "alpha y " `;
    run(unit.repeat(5), 64); // warm up JIT / regex compile
    for (const [reps, size] of [[100, 64], [100, 0], [200, 64]]) {
      const text = unit.repeat(reps) + VIS;
      const started = Date.now();
      const joined = run(text, size);
      const elapsed = Date.now() - started;
      assert.equal(joined, stripPreviewSecrets(text),
        `perf x${reps} chunk${size} output`);
      assert.ok(elapsed < 4000,
        `perf x${reps} chunk${size}: ${elapsed}ms`);
    }
  });
  it("preview fix21: separator-start scheme inner, glued Bearer", () => {
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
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
        for (const needle of ["NEEDLEONE", PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // (1) Separator-start span whose inner value is a scheme +
    // quoted pair: strip's span grammar nests the scheme pair,
    // so the pair content and NEEDLEONE hide until the span
    // terminator. Over the cap the post-inner span scan used to
    // close at the pair opening and preview the pair whole.
    for (const reps of [130, 134, 140, 300]) {
      for (const scheme of ["Bearer", "Basic", "Digest", "Token"]) {
        agree(`-apikey":"": ${scheme} "${PAIR.repeat(reps)}" ` +
          `NEEDLEONE" ${VIS} rest`, [1, 7, 64, 0]);
      }
    }
    const P = PAIR.repeat(140);
    for (const text of [
      `--apikey":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-token":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `--"apikey":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `--'apikey":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"x": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey""= Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"":Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      // tails: no NEEDLEONE, no span terminator, end at pair close
      `-apikey":"": Bearer "${P}" ${VIS} rest`,
      `-apikey":"": Bearer "${P}" NEEDLEONE ${VIS} rest`,
      `-apikey":"": Bearer "${P}"`,
      // controls: inner CLI / assignment / unquoted scheme forms
      `-apikey":"": --token "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"": token="${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"": Bearer ${P} NEEDLEONE" ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // (2) Keyword glued to Bearer by a hyphen run: strip's
    // Bearer pattern matches after the hyphens, but the hold
    // extension did not, so the head emitted alone and the
    // token previewed whole. Exact strip equality, every
    // key / glue / case, plus over-cap token and quoted forms.
    for (const key of ["api_key", "token", "password", "secret",
        "authorization", "access_token", "x"]) {
      for (const glue of ["--", "---"]) {
        for (const bearer of ["Bearer", "bearer"]) {
          const text = `${key}${glue}${bearer} ${SEC} rest`;
          for (const size of [1, 7, 64, 0]) {
            assert.equal(run(text, size), stripPreviewSecrets(text),
              `chunk${size}: ${text} stream=${run(text, size)}`);
          }
        }
      }
    }
    const glued = `api_key--Bearer ${SEC} rest`;
    for (let i = 0; i <= glued.length; i++) {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      f.push(glued.slice(0, i));
      f.push(glued.slice(i));
      f.end();
      assert.equal(out.join(""), stripPreviewSecrets(glued),
        `split ${i}: stream=${out.join("")}`);
    }
    agree(`api_key--Bearer ${PAIR.repeat(300)} rest`, [1, 7, 64, 0]);
    agree(`api_key--bearer "${PAIR.repeat(300)}" ${VIS} rest`,
      [1, 7, 64, 0]);
    agree(`token---Bearer ${PAIR.repeat(300)} ${VIS} rest`,
      [1, 7, 64, 0]);
    agree(`api_key--Bearer Bearer "${P}" ${VIS} rest`, [1, 7, 64, 0]);
  });
  it("preview fix22: long separator run, one-pair span, pair perf", () => {
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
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
        for (const needle of ["FIRSTPAIR", "SECONDPAIR", "NEEDLEONE",
            SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // (1) Long separator / segment run glued to Bearer: the
    // flag-tail hold emits the segment before the run, leaving
    // a bare hyphen run + Bearer whose extension / over-cap
    // parse must still read as a Bearer context, at every
    // chunk alignment. Exact strip equality.
    for (const n of [1530, 1900, 2100]) {
      const text = `api_key${"-".repeat(n)}Bearer ${SEC} ${VIS}`;
      for (const size of [0, 512, 64, 7]) {
        assert.equal(run(text, size), stripPreviewSecrets(text),
          `hyphens x${n} chunk${size}`);
      }
    }
    for (const text of [
      `well${"-".repeat(1900)}Bearer ${SEC} ${VIS}`,
      `${"x--".repeat(700)}Bearer ${SEC} ${VIS}`,
      `api_key${"-".repeat(1900)}bearer ${SEC} ${VIS}`,
      `api_key${"-".repeat(1900)}Bearer "${SEC}" ${VIS}`,
      `api_key${"-_".repeat(950)}Bearer ${SEC} ${VIS}`,
      `api_key${"-x".repeat(950)}-Bearer ${SEC} ${VIS}`,
      `api_key${"-".repeat(1900)}Bearer ${"z".repeat(3000)} ${VIS}`,
    ]) {
      for (const size of [0, 512, 64, 7]) {
        assert.equal(run(text, size), stripPreviewSecrets(text),
          `chunk${size}: ${text.slice(0, 40)}`);
      }
    }
    // (2) Pair-span grammar nests ONE designated pair: after
    // a scheme / --token / content-start pair, the next pair
    // opening closes the span (second pair + NEEDLEONE show
    // in the separator-start form; the glued token hides and
    // NEEDLEONE shows in the designated form). A non-scheme
    // CLI pair is not a designated pair and closes the span
    // at its opening. Assignment pairs are an earlier strip
    // pattern: they repeat, and neither consume nor need the
    // designated allowance.
    const X = "x".repeat(2100);
    const Y = "y".repeat(60);
    const firsts = {
      bearer: `Bearer "FIRSTPAIR ${X}"`,
      cliToken: `--token "FIRSTPAIR ${X}"`,
      cliPass: `--password "FIRSTPAIR ${X}"`,
      basic: `Basic "FIRSTPAIR ${X}"`,
      assign: `password="FIRSTPAIR ${X}"`,
      start: `"FIRSTPAIR ${X}"`,
    };
    const seconds = {
      bearer: `Bearer "SECONDPAIR ${Y}"`,
      cliToken: `--token "SECONDPAIR ${Y}"`,
      cliPass: `--password "SECONDPAIR ${Y}"`,
      basic: `Basic "SECONDPAIR ${Y}"`,
      assign: `password="SECONDPAIR ${Y}"`,
    };
    for (const outer of [
      (a, b) => `-apikey":"": ${a} ${b} NEEDLEONE" ${VIS}`,
      (a, b) => `--"api_key " ${a} ${b} NEEDLEONE" ${VIS}`,
    ]) {
      for (const first of Object.values(firsts)) {
        for (const second of Object.values(seconds)) {
          agree(outer(first, second), [0, 64]);
        }
      }
    }
    agree(`-apikey":"": Bearer "FIRSTPAIR ${X}" ` +
      `Bearer "SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [1]);
    // Cap crosses inside the second pair; junk between pairs.
    agree(`-apikey":"": Bearer "FIRSTPAIR short" ` +
      `Bearer "SECONDPAIR ${X}" NEEDLEONE" ${VIS}`, [0, 64, 7, 1]);
    agree(`--"api_key " Bearer "FIRSTPAIR short" ` +
      `--token "SECONDPAIR ${X}" NEEDLEONE" ${VIS}`, [0, 64, 7]);
    agree(`-apikey":"": Bearer "FIRSTPAIR ${X}" some junk words ` +
      `Bearer "SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64, 7]);
    // Repeated small inner pairs: assignment pairs repeat
    // inside the span (NEEDLEONE hides, as strip reads it);
    // scheme pairs close the span at the second pair and the
    // rest resolves as ordinary text, in linear time.
    for (const outer of ['-apikey":"": ', '--"api_key " ']) {
      agree(`${outer}${'password="abc" '.repeat(50)}NEEDLEONE" ${VIS}`,
        [64, 7]);
      agree(`${outer}${'password="abc"'.repeat(50)} NEEDLEONE" ${VIS}`,
        [64, 7]);
    }
    run(`-apikey":"": ${'Bearer "abc" '.repeat(5)}NEEDLEONE" ${VIS}`,
      64); // warm up JIT / regex compile
    for (const reps of [500, 1000, 2000]) {
      const text = `-apikey":"": ${'Bearer "abc" '.repeat(reps)}` +
        `NEEDLEONE" ${VIS}`;
      const started = Date.now();
      const joined = run(text, 64);
      const elapsed = Date.now() - started;
      assert.equal(joined.includes("NEEDLEONE"),
        stripPreviewSecrets(text).includes("NEEDLEONE"),
        `scheme pairs x${reps} NEEDLEONE`);
      assert.ok(joined.includes(VIS), `scheme pairs x${reps} visible`);
      assert.ok(elapsed < 4000, `scheme pairs x${reps}: ${elapsed}ms`);
    }
  });
  it("preview fix23: separator-start consumed pair, second pair", () => {
    const VIS = "VISIBLETAIL";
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
        for (const needle of ["FIRSTPAIR", "SECONDPAIR", "NEEDLEONE",
            VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    const Y = "y".repeat(60);
    // Canonical: separator-start content is consumed by the
    // assignment reparse first, then the span reparses over
    // the remainder and closes at the second (non-scheme)
    // pair opening; strip's later CLI pattern then redacts
    // the token glued to that closing token, so SECONDPAIR
    // hides while NEEDLEONE shows. Over the cap (first
    // content >= 1908) the stream previewed SECONDPAIR.
    const canonical = (n) => `--"api_key " :Bearer ` +
      `"FIRSTPAIR ${"x".repeat(n)}" --password ` +
      `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`;
    for (const size of [0, 1, 7, 64]) {
      const joined = run(canonical(2100), size);
      assert.ok(!joined.includes("SECONDPAIR"), `canonical chunk${size}`);
      assert.ok(joined.includes("NEEDLEONE"), `canonical chunk${size}`);
      assert.ok(joined.includes(VIS), `canonical chunk${size}`);
    }
    // Cap threshold both sides, both outers: the plain
    // designated first pair (Bearer directly) already had
    // the glued-token reparse; the separator-start first
    // pair must match it exactly.
    for (const n of [1907, 1908, 2100]) {
      const X = "x".repeat(n);
      agree(canonical(n), [0, 64, 7]);
      agree(`--"api_key " Bearer "FIRSTPAIR ${X}" --password ` +
        `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64, 7]);
    }
    // First-prefix matrix: separator-start forms trigger
    // the consumed-pair reading; plain / punctuated Bearer
    // and colon+junk forms are the parity controls.
    const X = "x".repeat(2100);
    const firsts = [
      `:Bearer "FIRSTPAIR ${X}"`, `: Bearer "FIRSTPAIR ${X}"`,
      `=Bearer "FIRSTPAIR ${X}"`, `::Bearer "FIRSTPAIR ${X}"`,
      `-> Bearer "FIRSTPAIR ${X}"`, `:Basic "FIRSTPAIR ${X}"`,
      `:token "FIRSTPAIR ${X}"`, `: "FIRSTPAIR ${X}"`,
      `Bearer "FIRSTPAIR ${X}"`, `(Bearer "FIRSTPAIR ${X}"`,
      `-Bearer "FIRSTPAIR ${X}"`, `;Bearer "FIRSTPAIR ${X}"`,
      `,Bearer "FIRSTPAIR ${X}"`, `:junk Bearer "FIRSTPAIR ${X}"`,
    ];
    const seconds = [
      `--password "SECONDPAIR ${Y}"`, `--api_key "SECONDPAIR ${Y}"`,
      `"SECONDPAIR ${Y}"`, `junk "SECONDPAIR ${Y}"`,
      `--token "SECONDPAIR ${Y}"`, `Bearer "SECONDPAIR ${Y}"`,
      `password="SECONDPAIR ${Y}"`,
    ];
    for (const first of firsts) {
      for (const second of seconds) {
        agree(`--"api_key " ${first} ${second} NEEDLEONE" ${VIS}`,
          [0, 64]);
      }
    }
    // Single-quote and backtick outers, separator-start and
    // plain first pair alike.
    for (const q of ["'", "`"]) {
      for (const first of [`:Bearer ${q}FIRSTPAIR ${X}${q}`,
          `Bearer ${q}FIRSTPAIR ${X}${q}`]) {
        for (const second of [`--password ${q}SECONDPAIR ${Y}${q}`,
            `${q}SECONDPAIR ${Y}${q}`]) {
          agree(`--${q}api_key ${q} ${first} ${second} ` +
            `NEEDLEONE${q} ${VIS}`, [0, 64, 7]);
        }
      }
    }
    // Glued tail after the span closing token hides under
    // the same CLI reparse; a bare-adjacent outer (no space
    // head) has no reparse and SECONDPAIR shows, as strip.
    agree(`--"api_key " :Bearer "FIRSTPAIR ${X}" NEEDLEONE"${VIS} rest`,
      [0, 64, 7]);
    agree(`--api_key" :Bearer "FIRSTPAIR ${X}" --password ` +
      `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64]);
    agree(`-apikey":"": Bearer "FIRSTPAIR ${X}" --password ` +
      `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64]);
    // Assignment pairs repeat inside the span in linear
    // time: dead inner contexts must not rescan the whole
    // retained tail at every pair boundary.
    run(`-apikey":"": ${'password="abc" '.repeat(5)}NEEDLEONE" ${VIS}`,
      64); // warm up JIT / regex compile
    const text = `-apikey":"": ${'password="abc" '.repeat(8000)}` +
      `NEEDLEONE" ${VIS}`;
    const started = Date.now();
    const joined = run(text, 64);
    const elapsed = Date.now() - started;
    assert.equal(joined.includes("NEEDLEONE"),
      stripPreviewSecrets(text).includes("NEEDLEONE"),
      "assignment pairs x8000 NEEDLEONE");
    assert.ok(joined.includes(VIS), "assignment pairs x8000 visible");
    assert.ok(elapsed < 4000, `assignment pairs x8000: ${elapsed}ms`);
  });
});
