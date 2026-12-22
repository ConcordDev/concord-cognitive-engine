// server/lib/writing-compile.js
//
// Binary manuscript builders for the Writing lens: DOCX (OOXML zip), EPUB 3
// (zip with OPF + nav) and PDF, plus the poetry chapbook PDF. Pure functions:
// they take already-owner-checked sections/poems and return Buffers. No DB,
// no ctx, no network.
//
// Section shape: { heading, scenes: [{ title, synopsis, content }] }

import crypto from "node:crypto";
import AdmZip from "adm-zip";
import PDFDocument from "pdfkit";

export const BINARY_FORMATS = ["docx", "epub", "pdf"];

export const BINARY_MIME = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  epub: "application/epub+zip",
  pdf: "application/pdf",
};

// XML 1.0 forbids most C0 controls; Word and epubcheck both reject them.
// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
export function xmlText(v) {
  return String(v == null ? "" : v)
    .replace(XML_BAD, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const paragraphs = (text) => String(text || "").split(/\n\n+/).map((p) => p.replace(/\s+$/g, "")).filter((p) => p.trim());

export function safeFileStem(title, fallback = "manuscript") {
  return String(title || "").replace(/[^a-z0-9]+/gi, "-").toLowerCase().replace(/^-|-$/g, "") || fallback;
}

// ── DOCX ───────────────────────────────────────────────────────────────
const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function wPara(style, text) {
  const lines = String(text == null ? "" : text).replace(XML_BAD, "").split("\n");
  const runs = lines.map((ln, i) =>
    `${i > 0 ? "<w:r><w:br/></w:r>" : ""}<w:r><w:t xml:space="preserve">${xmlText(ln)}</w:t></w:r>`).join("");
  return `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${runs}</w:p>`;
}

const DOCX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:before="2400" w:after="480"/></w:pPr><w:rPr><w:b/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:pageBreakBefore/><w:spacing w:before="480" w:after="240"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="160"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:i/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
</w:styles>`;

export function buildDocx({ title, logline, sections, includeSynopsis = false }) {
  const body = [wPara("Title", title)];
  if (logline) body.push(wPara("", logline));
  for (const sec of sections) {
    body.push(wPara("Heading1", sec.heading));
    for (const sc of sec.scenes) {
      body.push(wPara("Heading2", sc.title || "Untitled scene"));
      if (includeSynopsis && sc.synopsis) body.push(wPara("", sc.synopsis));
      for (const p of paragraphs(sc.content)) body.push(wPara("", p));
    }
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const zip = new AdmZip();
  const add = (name, text) => zip.addFile(name, Buffer.from(text, "utf8"));
  add("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  add("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  add("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  add("word/document.xml", documentXml);
  add("word/styles.xml", DOCX_STYLES);
  return zip.toBuffer();
}

// ── EPUB 3 ─────────────────────────────────────────────────────────────
// A stable urn:uuid so recompiling the same project yields the same identifier.
export function stableUuid(seed) {
  const h = crypto.createHash("sha1").update(String(seed)).digest("hex");
  const variant = ((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

const XHTML_NS = 'xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"';
function xhtmlDoc(title, bodyInner, lang) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html ${XHTML_NS} lang="${xmlText(lang)}" xml:lang="${xmlText(lang)}">
<head><meta charset="utf-8"/><title>${xmlText(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${bodyInner}
</body>
</html>`;
}

export function buildEpub({ title, author, logline, sections, includeSynopsis = false, identitySeed, language = "en", modified = new Date() }) {
  if (!sections.length) throw new Error("nothing to compile");
  const uuid = stableUuid(identitySeed || title);
  const stamp = modified.toISOString().replace(/\.\d{3}Z$/, "Z");
  const chapters = sections.map((sec, i) => {
    const inner = [`<h1>${xmlText(sec.heading)}</h1>`];
    sec.scenes.forEach((sc, j) => {
      inner.push(`<h2>${xmlText(sc.title || "Untitled scene")}</h2>`);
      if (includeSynopsis && sc.synopsis) inner.push(`<p class="synopsis"><em>${xmlText(sc.synopsis)}</em></p>`);
      const ps = paragraphs(sc.content);
      if (!ps.length) inner.push(`<p class="empty">[empty scene]</p>`);
      for (const p of ps) inner.push(`<p>${xmlText(p).replace(/\n/g, "<br/>")}</p>`);
      if (j < sec.scenes.length - 1) inner.push(`<hr class="scene-break"/>`);
    });
    return { id: `ch${i + 1}`, file: `ch${i + 1}.xhtml`, heading: sec.heading, xhtml: xhtmlDoc(sec.heading, inner.join("\n"), language) };
  });
  const titlePage = xhtmlDoc(title,
    `<h1 class="book-title">${xmlText(title)}</h1>${author ? `\n<p class="byline">${xmlText(author)}</p>` : ""}${logline ? `\n<p class="synopsis"><em>${xmlText(logline)}</em></p>` : ""}`, language);
  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html ${XHTML_NS} lang="${xmlText(language)}" xml:lang="${xmlText(language)}">
<head><meta charset="utf-8"/><title>Contents</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>
${chapters.map((c) => `<li><a href="${c.file}">${xmlText(c.heading)}</a></li>`).join("\n")}
</ol></nav>
</body>
</html>`;
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${xmlText(language)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">urn:uuid:${uuid}</dc:identifier>
<dc:title>${xmlText(title)}</dc:title>
<dc:language>${xmlText(language)}</dc:language>${author ? `\n<dc:creator>${xmlText(author)}</dc:creator>` : ""}
<meta property="dcterms:modified">${stamp}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="titlepage" href="title.xhtml" media-type="application/xhtml+xml"/>
${chapters.map((c) => `<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`).join("\n")}
</manifest>
<spine>
<itemref idref="titlepage"/>
${chapters.map((c) => `<itemref idref="${c.id}"/>`).join("\n")}
</spine>
</package>`;
  const css = `body{font-family:serif;line-height:1.55}h1,h2{font-weight:bold}h2{font-style:italic}.book-title,.byline{text-align:center}hr.scene-break{border:0;text-align:center;margin:1.5em 0}hr.scene-break::after{content:"* * *"}.synopsis{color:#555}`;
  const zip = new AdmZip(undefined, { noSort: true });
  const add = (name, text) => zip.addFile(name, Buffer.from(text, "utf8"));
  // The EPUB container spec: `mimetype` is the first entry and is stored, not deflated.
  add("mimetype", "application/epub+zip");
  zip.getEntry("mimetype").header.method = 0; // stored, not deflated
  add("META-INF/container.xml", `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  add("OEBPS/content.opf", opf);
  add("OEBPS/nav.xhtml", nav);
  add("OEBPS/style.css", css);
  add("OEBPS/title.xhtml", titlePage);
  for (const c of chapters) add(`OEBPS/${c.file}`, c.xhtml);
  return zip.toBuffer();
}

// ── PDF ────────────────────────────────────────────────────────────────
// pdfkit's built-in fonts are WinAnsi (cp1252). Anything outside that set is
// replaced with "?" and COUNTED, so the caller can say so instead of silently
// dropping a writer's characters.
const CP1252_EXTRA = new Set([
  0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017D,
  0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x017E, 0x0178,
]);
export function winAnsi(text) {
  let substituted = 0;
  let out = "";
  for (const ch of String(text == null ? "" : text)) {
    const cp = ch.codePointAt(0);
    if (cp === 0x0A || cp === 0x09 || (cp >= 0x20 && cp <= 0x7E) || (cp >= 0xA0 && cp <= 0xFF) || CP1252_EXTRA.has(cp)) out += ch;
    else if (cp === 0x0D) continue;
    else if (cp < 0x20 || (cp >= 0x7F && cp < 0xA0)) continue; // control characters carry no glyph
    else { out += "?"; substituted += 1; }
  }
  return { text: out, substituted };
}

function renderPdf(draw, info) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 72, info });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try { draw(doc); doc.end(); } catch (e) { reject(e); }
  });
}

export async function buildPdf({ title, author, logline, sections, includeSynopsis = false }) {
  let substituted = 0;
  const t = (s) => { const r = winAnsi(s); substituted += r.substituted; return r.text; };
  const buffer = await renderPdf((doc) => {
    doc.font("Times-Bold").fontSize(28).text(t(title), { align: "center" }, 200);
    if (author) doc.moveDown(0.6).font("Times-Roman").fontSize(14).text(t(author), { align: "center" });
    if (logline) doc.moveDown(1).font("Times-Italic").fontSize(12).text(t(logline), { align: "center" });
    for (const sec of sections) {
      doc.addPage();
      doc.font("Times-Bold").fontSize(20).text(t(sec.heading));
      doc.moveDown(0.8);
      sec.scenes.forEach((sc) => {
        doc.font("Times-BoldItalic").fontSize(14).text(t(sc.title || "Untitled scene"));
        doc.moveDown(0.4);
        if (includeSynopsis && sc.synopsis) doc.font("Times-Italic").fontSize(11).text(t(sc.synopsis)).moveDown(0.4);
        for (const p of paragraphs(sc.content)) {
          doc.font("Times-Roman").fontSize(12).text(t(p), { align: "left", lineGap: 3 });
          doc.moveDown(0.6);
        }
        doc.moveDown(0.6);
      });
    }
  }, { Title: t(title), ...(author ? { Author: t(author) } : {}), Producer: "Concord" });
  return { buffer, substituted };
}

// Chapbook: a title page, then one poem per page with its line breaks kept.
export async function buildChapbookPdf({ title, author, poems }) {
  let substituted = 0;
  const t = (s) => { const r = winAnsi(s); substituted += r.substituted; return r.text; };
  const buffer = await renderPdf((doc) => {
    doc.font("Times-Italic").fontSize(30).text(t(title), { align: "center" }, 240);
    doc.moveDown(0.8).font("Times-Roman").fontSize(14).text(t(author ? `poems by ${author}` : `${poems.length} poems`), { align: "center" });
    for (const poem of poems) {
      doc.addPage();
      doc.font("Times-Italic").fontSize(18).text(t(poem.title), { align: "left" });
      doc.moveDown(0.8);
      doc.font("Times-Roman").fontSize(12);
      // One call per line: pdfkit would otherwise reflow runs of text.
      for (const line of String(poem.body || "").replace(/\r/g, "").split("\n")) {
        if (!line.trim()) { doc.moveDown(0.9); continue; }
        doc.text(t(line), { align: "left", lineGap: 2 });
      }
    }
  }, { Title: t(title), ...(author ? { Author: t(author) } : {}), Producer: "Concord" });
  return { buffer, substituted };
}
