/**
 * Recipe import strips script/style content before handing page text to
 * the extractor. Tag names are case-insensitive in HTML — uppercase or
 * mixed-case SCRIPT/STYLE blocks must not leak through.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { jsonLdBodies, stripHtmlForRecipeText } from "../domains/food.js";

describe("stripHtmlForRecipeText", () => {
  it("drops uppercase and mixed-case SCRIPT/STYLE blocks", () => {
    const html = [
      "<html><head><STYLE>.x{color:red}</STYLE></head><body>",
      "<SCRIPT>window.secret = 1</SCRIPT>",
      "<ScRiPt type='text/javascript'>hidden()</sCrIpT >",
      "<style>body{display:none}</StYlE>",
      "<h1>Tomato Soup</h1><p>Simmer tomatoes.</p>",
      "</body></html>",
    ].join("");
    const text = stripHtmlForRecipeText(html);
    assert.match(text, /Tomato Soup/);
    assert.match(text, /Simmer tomatoes/);
    assert.doesNotMatch(text, /secret|hidden|color:red|display:none/i);
  });

  it("drops an unclosed uppercase script block to end of input", () => {
    const text = stripHtmlForRecipeText("<p>Visible</p><SCRIPT>never closed");
    assert.match(text, /Visible/);
    assert.doesNotMatch(text, /never closed/);
  });

  it("caps the extracted text", () => {
    const text = stripHtmlForRecipeText(`<p>${"a".repeat(20000)}</p>`);
    assert.ok(text.length <= 6000);
  });
});

describe("jsonLdBodies", () => {
  it("extracts JSON-LD bodies regardless of tag case", () => {
    const html = [
      '<SCRIPT TYPE="application/ld+json">{"@type":"Recipe","name":"Soup"}</SCRIPT>',
      "<script type='application/ld+json'>{\"@type\":\"WebPage\"}</ScRiPt >",
      '<script type="text/javascript">not json-ld</script>',
    ].join("");
    const bodies = jsonLdBodies(html);
    assert.equal(bodies.length, 2);
    assert.equal(JSON.parse(bodies[0]).name, "Soup");
    assert.equal(JSON.parse(bodies[1])["@type"], "WebPage");
  });

  it("accepts type spacing, charset, and unquoted values; ignores data-type", () => {
    const html = [
      '<script data-type="application/ld+json">{"name":"No"}</script>',
      '<script type = "application/ld+json; charset=utf-8">{"name":"Yes"}</script>',
      "<script type=application/ld+json>{\"name\":\"Also\"}</script>",
      '<script data-x="a>b" type="application/ld+json">{"name":"Quoted"}</script>',
    ].join("");
    assert.deepEqual(jsonLdBodies(html).map((b) => JSON.parse(b).name), ["Yes", "Also", "Quoted"]);
  });

  it("drops self-closing-form script/style bodies (the slash is ignored in HTML)", () => {
    const html = "<p>Visible</p><script/>window.secret = 2</script><style/>.y{color:blue}</style><p>After</p>";
    const text = stripHtmlForRecipeText(html);
    assert.match(text, /Visible/);
    assert.match(text, /After/);
    assert.doesNotMatch(text, /secret|color:blue/i);
  });

  it("ignores JSON-LD inside comments and textarea/title/style raw text", () => {
    const ld = (name) => `<script type="application/ld+json">{"name":"${name}"}</script>`;
    const html = [
      `<!-- ${ld("Comment")} -->`,
      `<textarea>${ld("Textarea")}</textarea>`,
      `<title>${ld("Title")}</title>`,
      `<style>${ld("Style")}</style>`,
      ld("Real"),
    ].join("");
    assert.deepEqual(jsonLdBodies(html).map((b) => JSON.parse(b).name), ["Real"]);
  });

  it("accepts the script/type= form", () => {
    const html = '<script/type="application/ld+json">{"name":"Slash"}</script>'
      + "<p>Soup</p><script/>hidden()</script>";
    assert.deepEqual(jsonLdBodies(html).map((b) => JSON.parse(b).name), ["Slash"]);
    assert.doesNotMatch(stripHtmlForRecipeText(html), /hidden/);
  });

  it("terminates on many unclosed script tags", () => {
    const html = "<SCRIPT>".repeat(5000) + "x".repeat(5000);
    assert.deepEqual(jsonLdBodies(html), []);
    assert.doesNotMatch(stripHtmlForRecipeText(html), /x{100}/);
  });
});

describe("jsonLdBodies inert contexts (pass 2)", () => {
  const ld = (name) => `<script type="application/ld+json">{"name":"${name}"}</script>`;
  const names = (html) => jsonLdBodies(html).map((b) => JSON.parse(b).name);

  it("a close-tag lookalike does not end a raw-text block", () => {
    const html = `<textarea></textareax>${ld("Textarea")}</textarea>`
      + `<style></style-foo>${ld("Style")}</style>`
      + `<template></templatex>${ld("Template")}</template>`
      + ld("Real");
    assert.deepEqual(names(html), ["Real"]);
  });

  it("script spelled inside a quoted attribute of a normal tag is inert", () => {
    const html = `<div data-x="${ld("Attr").replaceAll('"', "'")}">text</div>`
      + `<a title='x ${ld("Attr2")} y'>link</a>`
      + ld("Real");
    assert.deepEqual(names(html), ["Real"]);
  });

  it("type= inside a quoted attribute value is not the type attribute", () => {
    const html = `<script data-x=" type=application/ld+json ">{"name":"No"}</script>`
      + `<script data-x='type="application/ld+json"'>{"name":"No2"}</script>`
      + `<script type="text/javascript" type="application/ld+json">{"name":"FirstWins"}</script>`
      + ld("Real");
    assert.deepEqual(names(html), ["Real"]);
  });

  it("plaintext, noscript, bogus comments and CDATA hide script text", () => {
    assert.deepEqual(names(`<noscript>${ld("Noscript")}</noscript>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<?php echo "${ld("Bogus")}"; ?>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<!doctype html [ ${ld("Bogus2")} ]>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<![CDATA[${ld("Cdata")}]]>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<p>Soup</p><plaintext>${ld("Plain")}`), []);
    assert.deepEqual(names(`</ x>${ld("Real")}`), ["Real"]);
  });

  it("abrupt and incorrectly-closed comments end the comment", () => {
    assert.deepEqual(names(`<!-->${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<!--->${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<!-- hidden --!>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<!-- ${ld("Hidden")} -->${ld("Real")}`), ["Real"]);
  });

  it("extractReadableText skips textarea and template (nested included)", () => {
    const html = "<p>Visible soup</p>"
      + `<textarea>${ld("Textarea")} secret notes</textarea>`
      + "<template><p>Template text</p><template><p>Inner</p></template><p>Still template</p></template>"
      + "<p>After</p>";
    const text = stripHtmlForRecipeText(html);
    assert.match(text, /Visible soup/);
    assert.match(text, /After/);
    assert.doesNotMatch(text, /Textarea|secret notes|Template text|Inner|Still template/);
  });
});

describe("ASCII whitespace and foreign-content CDATA (pass 3)", () => {
  const ld = (name) => `<script type="application/ld+json">{"name":"${name}"}</script>`;
  const names = (html) => jsonLdBodies(html).map((b) => JSON.parse(b).name);
  const NBSP = "\u00a0"; const VT = "\u000b";

  it("NBSP/VT are not tag whitespace: they join the tag or attribute name", () => {
    // <script<NBSP>type=...> is an unknown element in a browser, not a script.
    assert.deepEqual(names(`<script${NBSP}type="application/ld+json">{"name":"No"}</script>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<script${VT}type="application/ld+json">{"name":"No"}</script>${ld("Real")}`), ["Real"]);
    // type<NBSP>= is not the type attribute; type=<NBSP>value is not the MIME.
    assert.deepEqual(names(`<script type${NBSP}="application/ld+json">{"name":"No"}</script>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<script type=${NBSP}application/ld+json>{"name":"No"}</script>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<script type="application/ld+json${NBSP}">{"name":"No"}</script>${ld("Real")}`), ["Real"]);
    // A close tag spelled with NBSP does not end the raw-text block.
    assert.deepEqual(names(`<textarea></textarea${NBSP}>${ld("Hidden")}</textarea>${ld("Real")}`), ["Real"]);
    // Form feed IS HTML whitespace and still separates.
    assert.deepEqual(names(`<script\ftype="application/ld+json">{"name":"FF"}</script>`), ["FF"]);
  });

  it("readable text: NBSP/VT script lookalikes are not script elements", () => {
    const text = stripHtmlForRecipeText(`<p>Soup</p><script${NBSP}>visible words</script${NBSP}><p>After</p>`);
    assert.match(text, /visible words/);
    const closed = stripHtmlForRecipeText(`<script>secret</script${NBSP}>still secret</script><p>After</p>`);
    assert.doesNotMatch(closed, /secret/);
    assert.match(closed, /After/);
  });

  it("CDATA in svg/math foreign content runs to ]]>, hiding markup inside", () => {
    assert.deepEqual(names(`<svg><![CDATA[${ld("SvgCdata")}]]></svg>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<math><![CDATA[${ld("MathCdata")}]]></math>${ld("Real")}`), ["Real"]);
    // A ">" inside the CDATA does not end it; only ]]> does.
    assert.deepEqual(names(`<svg><![CDATA[a > b ${ld("Hidden")} ]]></svg>${ld("Real")}`), ["Real"]);
    // Script directly in foreign content is not an HTML data block.
    assert.deepEqual(names(`<svg>${ld("SvgScript")}</svg>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<math><annotation-xml encoding="text/html">${ld("Integration")}</annotation-xml></math>`), ["Integration"]);
    assert.deepEqual(names(`<svg><foreignObject>${ld("ForeignObject")}</foreignObject></svg>`), ["ForeignObject"]);
    // CDATA inside a template's svg cannot close the template early.
    assert.deepEqual(names(`<template><svg><![CDATA[</template>${ld("Hidden")}]]></svg></template>${ld("Real")}`), ["Real"]);
    // Self-closing foreign script/style close immediately.
    assert.deepEqual(names(`<svg><script/>${ld("Hidden")}</svg>${ld("Real")}`), ["Real"]);
    assert.deepEqual(names(`<svg><style/></svg>${ld("Real")}`), ["Real"]);
    // Breakout element leaves foreign content; a following script is HTML again.
    assert.deepEqual(names(`<svg><p>text</p>${ld("Breakout")}</svg>`), ["Breakout"]);
  });

  it("readable text: foreign CDATA is text, not markup", () => {
    const text = stripHtmlForRecipeText(
      `<p>Soup</p><svg><text><![CDATA[Tomato <b>Soup</b>]]></text></svg><p>After</p>`);
    assert.match(text, /Tomato <b>Soup<\/b>/);
    assert.match(text, /After/);
    const hidden = stripHtmlForRecipeText(
      `<svg><![CDATA[</svg><script>secret</script>]]></svg><p>Visible</p>`);
    assert.match(hidden, /Visible/);
    // The script spelled inside CDATA never becomes a script element, so
    // text after the CDATA is still parsed as page text.
    const selfClosed = stripHtmlForRecipeText(`<svg><script/><text>Visible</text></svg><p>After</p>`);
    assert.match(selfClosed, /Visible/);
    assert.match(selfClosed, /After/);
    const after = stripHtmlForRecipeText(`<svg><![CDATA[x > y]]></svg><p>Visible</p>`);
    assert.match(after, /Visible/);
  });
});

describe("extractReadableText attribute-aware foreign tracking (pass 4)", () => {
  it("annotation-xml encoding decides integration from the actual attributes", () => {
    // encoding=text/html is an HTML integration point: CDATA there is
    // a bogus comment (hidden), not foreign CDATA text.
    const integration = stripHtmlForRecipeText(
      `<math><annotation-xml encoding="text/html"><![CDATA[secret]]>visible</annotation-xml></math>`);
    assert.doesNotMatch(integration, /secret/);
    assert.match(integration, /visible/);
    // Case/space-insensitive encoding value, unquoted form included.
    const unquoted = stripHtmlForRecipeText(
      `<math><annotation-xml encoding=TEXT/HTML><![CDATA[secret]]>visible</annotation-xml></math>`);
    assert.doesNotMatch(unquoted, /secret/);
    assert.match(unquoted, /visible/);
    // Duplicate attributes keep the first value: a MathML encoding
    // first means no integration point, so CDATA stays literal text.
    const firstWins = stripHtmlForRecipeText(
      `<math><annotation-xml encoding="application/mathml+xml" encoding="text/html"><![CDATA[shown]]></annotation-xml></math>`);
    assert.match(firstWins, /shown/);
    // No encoding at all: still foreign, CDATA is text.
    const foreign = stripHtmlForRecipeText(
      `<math><annotation-xml><![CDATA[shown]]></annotation-xml></math>`);
    assert.match(foreign, /shown/);
  });

  it("font breakout depends on color/face/size attributes being present", () => {
    const breakout = stripHtmlForRecipeText(
      `<svg><font color="red"><![CDATA[secret]]>visible</font></svg>`);
    assert.doesNotMatch(breakout, /secret/);
    assert.match(breakout, /visible/);
    const noAttrs = stripHtmlForRecipeText(
      `<svg><font><![CDATA[shown]]></font></svg>`);
    assert.match(noAttrs, /shown/);
    // Attribute spelled inside a quoted value is not an attribute.
    const quoted = stripHtmlForRecipeText(
      `<svg><font data-x=" color=red "><![CDATA[shown]]></font></svg>`);
    assert.match(quoted, /shown/);
  });

  it("self-closing detection follows the tokenizer, not the last two bytes", () => {
    // An unquoted attribute value swallows the slash: a=b/ is the
    // value, the foreign script stays open and its body is dropped.
    const unquotedSlash = stripHtmlForRecipeText(
      `<svg><script a=b/>secret</script><text>visible</text></svg>`);
    assert.doesNotMatch(unquotedSlash, /secret/);
    assert.match(unquotedSlash, /visible/);
    // A slash after a quoted value really is self-closing.
    const quotedSlash = stripHtmlForRecipeText(
      `<svg><script a="b"/>visible</svg>`);
    assert.match(quotedSlash, /visible/);
    // Slash separated from > by space is reconsumed, not self-closing.
    const spacedSlash = stripHtmlForRecipeText(
      `<svg><script / >secret</script><text>visible</text></svg>`);
    assert.doesNotMatch(spacedSlash, /secret/);
    assert.match(spacedSlash, /visible/);
    // foreignObject with an unquoted-slash value stays open as an
    // integration point: CDATA inside it is a bogus comment.
    const integration = stripHtmlForRecipeText(
      `<svg><foreignObject a=b/><![CDATA[secret]]>visible</foreignObject></svg>`);
    assert.doesNotMatch(integration, /secret/);
    assert.match(integration, /visible/);
    // A quoted value containing "/>" does not end the tag early.
    const quotedGt = stripHtmlForRecipeText(
      `<svg><foo a="x/>y"><![CDATA[shown]]></foo></svg>`);
    assert.match(quotedGt, /shown/);
  });
});
