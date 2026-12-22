/** Invoice PDF for a client: firm header, client, matter, entries, total, due date. */
import PDFDocument from "pdfkit";

const money = (n) => `$${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Standard PDF fonts are Latin-1: swap what they can't draw instead of printing garbage.
// eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
const latin = (t) => String(t ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/[^\x00-\xff]/g, "?");

/**
 * @param {object} invoice  the stored invoice (lineItems, subtotal, tax, total, issuedAt, dueAt, number, matterName, clientName)
 * @param {{name?:string,address?:string,phone?:string,email?:string}} firm
 * @param {{name?:string,address?:string}} client
 * @returns {Promise<Buffer>}
 */
export function buildInvoicePdf(invoice, firm = {}, client = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 54, info: { Title: `Invoice ${invoice.number}` } });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.font("Times-Bold").fontSize(20).text(latin(firm.name || "Your firm"), { align: "left" });
    doc.font("Times-Roman").fontSize(10);
    for (const l of [firm.address, firm.phone, firm.email].filter(Boolean)) doc.text(latin(l));
    doc.moveDown(1.5);

    doc.font("Times-Bold").fontSize(16).text(`Invoice ${latin(invoice.number)}`);
    doc.font("Times-Roman").fontSize(10)
      .text(`Issued: ${invoice.issuedAt}`)
      .text(`Due: ${invoice.dueAt}`)
      .moveDown(0.8);
    doc.font("Times-Bold").text("Bill to");
    doc.font("Times-Roman").text(latin(client.name || invoice.clientName || ""));
    if (client.address) doc.text(latin(client.address));
    doc.moveDown(0.5).font("Times-Bold").text("Matter").font("Times-Roman").text(latin(invoice.matterName || "")).moveDown(1);

    const x0 = doc.page.margins.left;
    const cols = [x0, x0 + 70, x0 + 330, x0 + 390, x0 + 460]; // date, description, hours, rate, amount
    const header = () => {
      doc.font("Times-Bold").fontSize(10);
      const y = doc.y;
      doc.text("Date", cols[0], y).text("Description", cols[1], y).text("Hours", cols[2], y).text("Rate", cols[3], y).text("Amount", cols[4], y);
      doc.moveTo(x0, doc.y + 2).lineTo(x0 + 504, doc.y + 2).strokeColor("#999").stroke();
      doc.moveDown(0.6).font("Times-Roman");
    };
    header();
    for (const li of invoice.lineItems || []) {
      if (doc.y > doc.page.height - 140) { doc.addPage(); header(); }
      const y = doc.y;
      const descH = doc.heightOfString(latin(li.description || ""), { width: 250 });
      doc.text(li.date || "", cols[0], y, { width: 66 });
      doc.text(latin(li.description || ""), cols[1], y, { width: 250 });
      doc.text(Number(li.hours || 0).toFixed(1), cols[2], y, { width: 55 });
      doc.text(money(li.rate), cols[3], y, { width: 65 });
      doc.text(money(li.amount), cols[4], y, { width: 70 });
      doc.y = y + Math.max(descH, 12) + 4;
    }
    doc.moveDown(0.5);
    const right = (label, value, bold) => {
      const y = doc.y;
      doc.font(bold ? "Times-Bold" : "Times-Roman").text(label, cols[3] - 40, y, { width: 100 }).text(value, cols[4], y, { width: 70 });
      doc.moveDown(0.3);
    };
    right("Subtotal", money(invoice.subtotal));
    if (Number(invoice.tax) > 0) right(`Tax (${Math.round((invoice.taxRate || 0) * 10000) / 100}%)`, money(invoice.tax));
    right("Total due", money(invoice.total), true);
    doc.moveDown(1.5).font("Times-Roman").fontSize(9).fillColor("#555")
      .text(`Payment due by ${invoice.dueAt}. Please reference ${latin(invoice.number)}.`, x0, doc.y, { width: 504 });
    doc.end();
  });
}
