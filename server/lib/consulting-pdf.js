/**
 * consulting-pdf — invoice and proposal PDFs from the stored records. Every figure is the record's
 * own number (already rounded to the cent); nothing is recomputed here, so the page can't disagree
 * with the screen. No payment instructions: Concord does not take payments.
 */
import PDFDocument from "pdfkit";

const usd = (n) => `$${Number(n || 0).toFixed(2)}`;

function render(draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 54 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    draw(doc);
    doc.end();
  });
}

/** The exact figure strings printed on the invoice page — one function, used by the page and by tests. */
export function invoiceFigures(inv) {
  return {
    lines: (inv.lineItems || []).map((l) => usd(l.amount)),
    subtotal: usd(inv.subtotal),
    tax: inv.tax ? usd(inv.tax) : null,
    total: usd(inv.total),
  };
}

export function buildInvoicePdf(inv) {
  const f = invoiceFigures(inv);
  return render((doc) => {
    doc.fontSize(20).text(`Invoice ${inv.number}${inv.status === "draft" ? " (draft)" : ""}`);
    doc.moveDown(0.5).fontSize(11).fillColor("#333");
    doc.text(`Client: ${inv.client}`);
    doc.text(`Engagement: ${inv.engagementName}`);
    if (inv.issuedAt) doc.text(`Issued: ${String(inv.issuedAt).slice(0, 10)}`);
    doc.text(`Due: ${inv.dueDate}`);
    doc.moveDown().fillColor("#000");
    doc.fontSize(10).text("Date        Hours   Rate        Amount     Description");
    doc.moveDown(0.3);
    for (const l of inv.lineItems || []) {
      doc.text(`${String(l.date).padEnd(11)} ${String(l.hours).padEnd(7)} ${usd(l.rate).padEnd(11)} ${f.lines[(inv.lineItems || []).indexOf(l)].padEnd(10)} ${l.note || ""}`);
    }
    doc.moveDown().fontSize(11);
    doc.text(`Subtotal: ${f.subtotal}`);
    if (inv.tax) doc.text(`Tax (${Math.round((inv.taxRate || 0) * 10000) / 100}%): ${f.tax}`);
    doc.fontSize(14).text(`Total: ${f.total}`);
    doc.moveDown().fontSize(9).fillColor("#555").text("Made with Concord. Concord does not take payments; pay the sender directly.");
  });
}

export function buildProposalPdf(p) {
  return render((doc) => {
    doc.fontSize(20).text(p.title);
    doc.moveDown(0.5).fontSize(11).fillColor("#333");
    doc.text(`Prepared for: ${p.client}`);
    if (p.value) doc.text(`Proposed value: ${usd(p.value)}`);
    if (p.signature) doc.text(`Accepted by ${p.signature.signerName || "the client"} on ${String(p.signature.signedAt || "").slice(0, 10)}`);
    doc.fillColor("#000");
    for (const sec of p.sections || []) {
      if (!sec.content || !String(sec.content).trim()) continue;
      doc.moveDown().fontSize(13).text(String(sec.key).replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()));
      doc.fontSize(11).text(String(sec.content));
    }
  });
}
