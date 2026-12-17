/**
 * hr-stub-pdf — a one-page pay stub PDF. A calculation, not a payment record:
 * it says so on the page.
 */
import PDFDocument from "pdfkit";

const usd = (n) => (n == null ? "not included" : `$${Number(n).toFixed(2)}`);

export function buildStubPdf({ stub, run, companyName }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 54 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fontSize(18).text("Pay stub (calculated)", { align: "left" });
    if (companyName) doc.fontSize(10).fillColor("#555").text(companyName);
    doc.moveDown().fillColor("#000").fontSize(11);
    doc.text(`Employee: ${stub.employeeName}`);
    doc.text(`Period: ${run.periodStart} to ${run.periodEnd}`);
    doc.text(`Pay date: ${run.payDate}`);
    doc.text(`Pay type: ${stub.payType === "hourly" ? "Hourly" : "Salary"}`);
    if (stub.payType === "hourly") {
      doc.text(`Regular hours: ${stub.regularHours}   Overtime hours: ${stub.overtimeHours}   Rate: ${usd(stub.rate)}`);
    }
    doc.moveDown();
    const row = (label, value) => { doc.text(`${label}:  ${value}`); };
    row("Gross pay", usd(stub.grossPay));
    row("Federal income tax", usd(stub.federalTax));
    row("State tax", stub.stateTax == null ? "not included" : usd(stub.stateTax));
    row("Social Security", usd(stub.socialSecurity));
    row("Medicare", usd(stub.medicare));
    doc.moveDown(0.5).fontSize(13);
    row("Net (calculated)", usd(stub.netPay));
    doc.moveDown().fontSize(9).fillColor("#555").text(run.disclaimer || "Estimates from IRS tables. Check with your payroll provider before paying. Nothing here moves money.");
    doc.end();
  });
}
