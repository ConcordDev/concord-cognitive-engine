/**
 * Contract export (Legal dossier step 10): a PDF and a Word (.docx) file of one
 * contract, clean or with tracked changes against an earlier version.
 *
 * Tracked changes are real Word revisions (<w:ins>/<w:del>), so Word shows them
 * for accept/reject. Clause order is the stored order; the round-trip test
 * unzips the file and reads the text back in order.
 */
import PDFDocument from "pdfkit";
import AdmZip from "adm-zip";

// eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
const latin = (t) => String(t ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/[^\x00-\xff]/g, "?");
const xml = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function headerLines(c) {
  const rows = [
    ["Counterparty", c.counterparty],
    ["Type", c.type],
    ["Value", Number(c.value) > 0 ? `$${Number(c.value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""],
    ["Effective", c.effectiveDate],
    ["Expires", c.expiryDate],
    ["Renews", c.renewalDate],
    ["Governing jurisdiction", c.jurisdiction],
  ];
  return rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
}

/** ops: [{op:'same'|'add'|'remove', text}] from law-line-diff, or null for a clean copy. */
export function buildContractPdf(contract, ops = null) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 64, info: { Title: latin(contract.title) } });
    const chunks = [];
    doc.on("data", (d) => chunks.push(d));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font("Times-Bold").fontSize(18).text(latin(contract.title));
    doc.font("Times-Roman").fontSize(10);
    for (const l of headerLines(contract)) doc.text(latin(l));
    if (ops) doc.moveDown(0.5).font("Times-Italic").text("Tracked changes: added text is underlined, removed text is struck through.");
    doc.moveDown(1).font("Times-Roman").fontSize(11);
    if (ops) {
      for (const o of ops) {
        const line = latin(o.text || " ");
        if (o.op === "add") doc.fillColor("#1d6b3a").text(line, { underline: true });
        else if (o.op === "remove") doc.fillColor("#a32020").text(line, { strike: true });
        else doc.fillColor("#000000").text(line);
      }
    } else {
      for (const cl of contract.clauses || []) {
        doc.fillColor("#000000").font("Times-Bold").text(latin(cl.title)).font("Times-Roman").text(latin(cl.text)).moveDown(0.8);
      }
    }
    doc.end();
  });
}

const para = (inner) => `<w:p>${inner}</w:p>`;
const run = (t, bold = false) => `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;

export function buildContractDocx(contract, ops = null, author = "Concord") {
  const body = [];
  body.push(para(run(contract.title, true)));
  for (const l of headerLines(contract)) body.push(para(run(l)));
  const when = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  let rev = 1;
  if (ops) {
    for (const o of ops) {
      if (o.op === "add") body.push(para(`<w:ins w:id="${rev++}" w:author="${xml(author)}" w:date="${when}">${run(o.text)}</w:ins>`));
      else if (o.op === "remove") body.push(para(`<w:del w:id="${rev++}" w:author="${xml(author)}" w:date="${when}"><w:r><w:delText xml:space="preserve">${xml(o.text)}</w:delText></w:r></w:del>`));
      else body.push(para(run(o.text)));
    }
  } else {
    for (const cl of contract.clauses || []) {
      body.push(para(run(cl.title, true)));
      body.push(para(run(cl.text)));
    }
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join("")}</w:body></w:document>`;
  const zip = new AdmZip();
  zip.addFile("[Content_Types].xml", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`));
  zip.addFile("_rels/.rels", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`));
  zip.addFile("word/document.xml", Buffer.from(documentXml));
  return zip.toBuffer();
}
