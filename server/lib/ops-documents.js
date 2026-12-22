/**
 * ops-documents — packing slip and purchase order PDFs from saved records.
 * Both say plainly that they are a printout of what is saved here, not a
 * carrier label and not a signed order.
 */
import PDFDocument from "pdfkit";

function render(draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 54, compress: false });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    draw(doc);
    doc.end();
  });
}

const day = (v) => {
  if (v === null || v === undefined || v === "") return "not set";
  const d = new Date(typeof v === "number" || /^\d+$/.test(String(v)) ? Number(v) : v);
  return Number.isNaN(d.getTime()) ? "not set" : d.toISOString().slice(0, 10);
};
const num = (v) => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const money = (v) => (num(v) == null ? "not set" : `$${num(v).toFixed(2)}`);

function table(doc, head, rows, widths) {
  const x0 = doc.page.margins.left;
  let y = doc.y;
  const line = (cells, bold) => {
    let x = x0;
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10);
    cells.forEach((c, i) => { doc.text(String(c), x, y, { width: widths[i] - 6, lineBreak: false, ellipsis: true }); x += widths[i]; });
    y += 16;
  };
  line(head, true);
  doc.moveTo(x0, y - 3).lineTo(x0 + widths.reduce((a, b) => a + b, 0), y - 3).strokeColor("#999").stroke();
  rows.forEach((r) => line(r, false));
  doc.x = x0;
  doc.y = y + 4;
  doc.font("Helvetica");
}

export function buildPackingSlipPdf({ shipment, companyName }) {
  return render((doc) => {
    doc.fontSize(20).text("Packing slip");
    if (companyName) doc.fontSize(10).fillColor("#555").text(companyName);
    doc.moveDown().fillColor("#000").fontSize(11);
    doc.text(`Shipment: ${shipment.reference}`);
    doc.text(`Direction: ${shipment.direction === "inbound" ? "Inbound" : "Outbound"}`);
    if (shipment.poNumber) doc.text(`Purchase order: ${shipment.poNumber}`);
    doc.text(`Ship from: ${shipment.origin || "not set"}`);
    doc.text(`Ship to: ${shipment.destination || "not set"}`);
    if (shipment.consignee) doc.text(`Consignee: ${shipment.consignee}`);
    doc.text(`Carrier: ${shipment.carrier || "not set"}${shipment.trackingNumber ? `   Tracking: ${shipment.trackingNumber}` : ""}`);
    doc.text(`Weight: ${shipment.weightLbs ? `${shipment.weightLbs} lb` : "not set"}   Mode: ${shipment.mode}`);
    doc.text(`Created: ${day(shipment.createdAt)}   Expected: ${day(shipment.estimatedDelivery || (shipment.etaAt ? new Date(shipment.etaAt).toISOString() : null))}`);
    doc.moveDown();
    const items = shipment.items || [];
    if (items.length === 0) doc.text("No line items were recorded on this shipment.");
    else table(doc, ["SKU", "Description", "Qty"], items.map((i) => [i.sku || "", i.description || "", i.quantity]), [90, 340, 60]);
    doc.moveDown().fontSize(9).fillColor("#555").text("A printout of the shipment saved in Concord. It is not a carrier label or a customs document.");
  });
}

export function buildPurchaseOrderPdf({ po, companyName }) {
  return render((doc) => {
    doc.fontSize(20).text(`Purchase order ${po.poNumber}`);
    if (companyName) doc.fontSize(10).fillColor("#555").text(companyName);
    doc.moveDown().fillColor("#000").fontSize(11);
    doc.text(`Supplier: ${po.supplier || "not set"}`);
    doc.text(`Stage: ${po.stage}`);
    if (po.approvedBy) doc.text(`Approved by: ${po.approvedBy}${po.approvedAt ? ` on ${day(po.approvedAt)}` : ""}`);
    doc.text(`Needed by: ${day(po.dueAt)}`);
    doc.moveDown();
    const unit = num(po.unitCost) > 0 ? num(po.unitCost) : null; // 0 means no price was entered
    const total = unit == null ? null : unit * Number(po.quantity);
    table(doc, ["SKU", "Item", "Qty", "Received", "Unit", "Line total"],
      [[po.sku || "", po.item || "", po.quantity, po.receivedQty || 0, money(unit), money(total)]],
      [70, 170, 45, 65, 65, 75]);
    doc.moveDown().fontSize(9).fillColor("#555").text("A printout of the order saved in Concord. It is not a signed contract and has not been sent to the supplier.");
  });
}
