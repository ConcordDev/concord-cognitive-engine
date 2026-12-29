// server/lib/engineering/calc-sheet-pdf.js
//
// Mathcad-style signed calc sheet PDF. Rendered with pdfkit (the repo's PDF
// library), uncompressed so the text layer is inspectable, with fixed
// metadata dates: the same receipt renders byte-identical output.
//
// The signature is the calc receipt's Ed25519 attestation (issued through
// lib/receipts/declarations.js — this module never signs). The receipt
// carries the FULL printed field set inside the signed bytes (title,
// material + source, SI and imperial inputs, equations, results incl.
// allowable force, checks, verdict, assumptions, out-of-scope), and the
// sheet is rendered from the receipt alone: a caller-supplied sheet that
// disagrees with the signed receipt on any printed field is refused, never
// rendered. The full receipt is embedded as a base64 block so the PDF is
// self-verifying offline: verifyCalcSheetPdf extracts it, checks the
// Ed25519 signature, re-renders the sheet from that receipt alone, and
// byte-compares the whole file. The renderer is deterministic (fixed
// metadata dates, uncompressed), so any deviation at all — an edited or
// inserted printed line in any text-showing operator form, marked-content
// replacement text, an annotation or overlay, a metadata edit, even a
// whitespace byte — fails verification. Text extraction is used only to
// locate the embedded receipt, never to judge what is printed: an
// extractor that misses an operator form must not be able to hide text.
import PDFDocument from "pdfkit";
import { verifyAttestation } from "../receipts/attest.js";

// Standard PDF fonts are Latin-1.
const latin = (t) => String(t ?? "")
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-")
  .replace(/σ/g, "sigma").replace(/π/g, "pi").replace(/·/g, ".")
  .replace(/²/g, "2").replace(/³/g, "3").replace(/±/g, "+/-")
  // eslint-disable-next-line no-control-regex -- non-Latin-1 characters are the thing being matched
  .replace(/[^\x00-\xff]/g, "?");

const RECEIPT_BEGIN = "CONCORD-RECEIPT-BASE64-BEGIN";
const RECEIPT_END = "CONCORD-RECEIPT-BASE64-END";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isStr = (v) => typeof v === "string";
const isStrList = (v) => Array.isArray(v) && v.every(isStr);

/**
 * Reconstruct the printable sheet from the signed receipt alone. Returns
 * null when the receipt does not carry the full signed field set (e.g. a
 * receipt issued before imperial inputs / equations were signed): such a
 * receipt is never dressed up as a fully verified sheet.
 */
export function sheetFromReceipt(receipt) {
  const inp = receipt?.inputs;
  const res = receipt?.results;
  const basis = receipt?.designBasis;
  if (!inp || typeof inp !== "object" || !res || typeof res !== "object") return null;
  if (!isStr(inp.title) || !isStr(inp.material)) return null;
  if (!(inp.materialId === null || isStr(inp.materialId))) return null;
  if (!(inp.materialSource === null || isStr(inp.materialSource))) return null;
  for (const k of ["yieldStrengthMPa", "yieldStrengthKsi", "forceN", "forceLbf", "areaMm2", "areaIn2"]) {
    if (!isNum(inp[k])) return null;
  }
  if (!(inp.requiredSafetyFactor === null || isNum(inp.requiredSafetyFactor))) return null;
  if (!basis || !isStr(basis.kind) || !isStrList(basis.equations)) return null;
  for (const k of ["stressMPa", "stressKsi"]) if (!isNum(res[k])) return null;
  for (const k of ["safetyFactor", "allowableForceN"]) {
    if (!(res[k] === null || isNum(res[k]))) return null;
  }
  if (!Array.isArray(res.checks) || !res.checks.every((c) => c && isStr(c.name) && isStr(c.status) && isStr(c.detail))) return null;
  if (!receipt.verdict || !isStr(receipt.verdict.status) || !isStr(receipt.verdict.text)) return null;
  if (!isStrList(receipt.assumptions) || !isStrList(receipt.outOfScope)) return null;
  return {
    kind: basis.kind,
    title: inp.title,
    inputs: {
      material: inp.material, materialId: inp.materialId, materialSource: inp.materialSource,
      yieldStrengthMPa: inp.yieldStrengthMPa, yieldStrengthKsi: inp.yieldStrengthKsi,
      forceN: inp.forceN, forceLbf: inp.forceLbf,
      areaMm2: inp.areaMm2, areaIn2: inp.areaIn2,
      requiredSafetyFactor: inp.requiredSafetyFactor,
    },
    equations: basis.equations,
    results: {
      stressMPa: res.stressMPa, stressKsi: res.stressKsi,
      safetyFactor: res.safetyFactor, allowableForceN: res.allowableForceN,
    },
    checks: res.checks.map((c) => ({ name: c.name, status: c.status, detail: c.detail })),
    verdict: { status: receipt.verdict.status, basis: receipt.verdict.text },
    assumptions: receipt.assumptions,
    outOfScope: receipt.outOfScope,
  };
}

const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * First printed field on which `sheet` disagrees with the signed receipt,
 * or null when the sheet matches the full signed field set. Extra sheet
 * fields (signed flags, the embedded receipt the UI round-trips) are not
 * printed and are ignored. A verdict demoted by the declaration gate
 * (PASS -> WARN outside the reference envelope, basis prefixed) is the one
 * sanctioned difference: the printed verdict is the receipt's.
 */
export function calcSheetSheetMismatch(sheet, receipt) {
  const signed = sheetFromReceipt(receipt);
  if (!signed) return "receipt";
  if (!sheet || typeof sheet !== "object") return "sheet";
  if (sheet.kind !== signed.kind) return "kind";
  if (sheet.title !== signed.title) return "title";
  for (const k of Object.keys(signed.inputs)) {
    if ((sheet.inputs?.[k] ?? null) !== signed.inputs[k]) return `inputs.${k}`;
  }
  if (!sameJson(sheet.equations, signed.equations)) return "equations";
  for (const k of Object.keys(signed.results)) {
    if ((sheet.results?.[k] ?? null) !== signed.results[k]) return `results.${k}`;
  }
  if (!sameJson(sheet.checks, signed.checks)) return "checks";
  const demoted = receipt.referenceCheck?.status === "outside_reference_envelope"
    && signed.verdict.status === "WARN" && sheet.verdict?.status === "PASS"
    && isStr(sheet.verdict?.basis) && signed.verdict.basis.endsWith(sheet.verdict.basis);
  if (!demoted && (sheet.verdict?.status !== signed.verdict.status || sheet.verdict?.basis !== signed.verdict.basis)) {
    return "verdict";
  }
  if (!sameJson(sheet.assumptions, signed.assumptions)) return "assumptions";
  if (!sameJson(sheet.outOfScope, signed.outOfScope)) return "outOfScope";
  return null;
}

/** Lines printed on the sheet, in order, derived from the receipt alone. */
export function calcSheetLines(receipt) {
  const sheet = sheetFromReceipt(receipt);
  if (!sheet) throw new TypeError("receipt does not carry the full signed calc-sheet field set; re-run the calc sheet to issue a current receipt");
  const r = sheet.results;
  const inp = sheet.inputs;
  const sig = receipt?.signature || {};
  const lines = [
    { text: latin(sheet.title), size: 18, bold: true },
    { text: "Concord engineering calc sheet - deterministic, signed", size: 10 },
    { text: "", size: 10 },
    { text: "Inputs", size: 13, bold: true },
    { text: `Material: ${latin(inp.material)}`, size: 10 },
    ...(inp.materialSource
      ? [{ text: `Material source: ${latin(inp.materialSource)}`, size: 9 }] : []),
    { text: `Yield strength: ${inp.yieldStrengthMPa} MPa (${inp.yieldStrengthKsi} ksi)`, size: 10 },
    { text: `Force F: ${inp.forceN} N (${inp.forceLbf} lbf)`, size: 10 },
    { text: `Area A: ${inp.areaMm2} mm2 (${inp.areaIn2} in2)`, size: 10 },
    ...(inp.requiredSafetyFactor != null
      ? [{ text: `Required safety factor: ${inp.requiredSafetyFactor}`, size: 10 }] : []),
    { text: "", size: 10 },
    { text: "Equations", size: 13, bold: true },
    ...sheet.equations.map((e) => ({ text: latin(e), size: 10, mono: true })),
    { text: "", size: 10 },
    { text: "Results", size: 13, bold: true },
    { text: `Stress sigma: ${r.stressMPa} MPa (${r.stressKsi} ksi)`, size: 11 },
    { text: `Safety factor: ${r.safetyFactor === null ? "infinite (no load)" : r.safetyFactor}`, size: 11 },
    ...(r.allowableForceN != null
      ? [{ text: `Allowable force at required SF: ${r.allowableForceN} N`, size: 10 }] : []),
    { text: "", size: 10 },
    { text: "Checks", size: 13, bold: true },
    ...sheet.checks.map((c) => ({ text: `${c.status} - ${latin(c.name)}: ${latin(c.detail)}`, size: 10 })),
    { text: `Verdict: ${sheet.verdict.status}`, size: 12, bold: true },
    { text: latin(sheet.verdict.basis), size: 9 },
    { text: "", size: 10 },
    { text: "Assumptions and scope", size: 13, bold: true },
    ...sheet.assumptions.map((a) => ({ text: `- ${latin(a)}`, size: 9 })),
    { text: `Out of scope: ${sheet.outOfScope.join(", ")}`, size: 9 },
    { text: "", size: 10 },
    { text: "Signature (Ed25519 calc receipt)", size: 13, bold: true },
    { text: `Receipt schema: ${receipt?.receiptSchema || "-"}`, size: 9, mono: true },
    { text: `Solver: ${receipt?.solver?.id || "-"} ${receipt?.solver?.version || ""}`, size: 9, mono: true },
    ...(receipt?.referenceCheck?.status
      ? [{ text: `Reference check: ${receipt.referenceCheck.status}`, size: 9, mono: true }] : []),
    { text: `Issued: ${receipt?.issuedAt || "-"}`, size: 9, mono: true },
    { text: `Key ID: ${sig.keyId || receipt?.issuer?.keyId || "-"}`, size: 9, mono: true },
    { text: `Receipt digest (SHA-256): ${sig.digest || "-"}`, size: 8, mono: true },
    { text: `Verify: POST the embedded receipt to ${receipt?.verification?.verifyUrl || "https://concord-os.org/api/receipts/verify"}`, size: 9 },
    { text: "The full signed receipt is embedded below (base64). Any change to this", size: 9 },
    { text: "PDF, whitespace and metadata included, fails verification.", size: 9 },
  ];
  return lines;
}

/**
 * Render the signed receipt to a deterministic PDF buffer. The printed
 * sheet comes from the receipt alone; a supplied sheet is only checked
 * against it. Throws on a missing/unsigned/incomplete receipt or a sheet
 * that disagrees with the signed field set on any printed field.
 */
export function renderCalcSheetPdf({ sheet, receipt } = {}) {
  if (!receipt || !receipt.signature?.signature) throw new TypeError("a signed calc receipt is required");
  const verdict = verifyAttestation(receipt);
  if (!verdict.valid) throw new TypeError(`receipt does not verify: ${verdict.reason || "invalid"}`);
  const signed = sheetFromReceipt(receipt);
  if (!signed) throw new TypeError("receipt does not carry the full signed calc-sheet field set; re-run the calc sheet to issue a current receipt");
  if (sheet !== undefined) {
    const mismatch = calcSheetSheetMismatch(sheet, receipt);
    if (mismatch) throw new TypeError(`sheet ${mismatch} does not match the signed receipt; refusing to render`);
  }
  const embedded = Buffer.from(JSON.stringify(receipt), "utf8").toString("base64");
  const embeddedLines = embedded.match(/.{1,88}/g) || [];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "LETTER", margin: 54, compress: false,
      info: {
        Title: latin(signed.title),
        Author: "Concord engineering",
        CreationDate: new Date(0), ModDate: new Date(0),
      },
    });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    for (const line of calcSheetLines(receipt)) {
      if (doc.y > doc.page.height - doc.page.margins.bottom - 24) doc.addPage();
      doc.font(line.bold ? "Helvetica-Bold" : line.mono ? "Courier" : "Helvetica")
        .fontSize(line.size).text(line.text || " ");
    }
    doc.moveDown(0.6);
    doc.font("Courier").fontSize(7).text(RECEIPT_BEGIN);
    for (const l of embeddedLines) {
      if (doc.y > doc.page.height - doc.page.margins.bottom - 16) doc.addPage();
      doc.font("Courier").fontSize(7).text(l);
    }
    doc.font("Courier").fontSize(7).text(RECEIPT_END);
    doc.end();
  });
}

/**
 * Text runs this extractor can see (Tj literals + TJ hex fragments, the
 * forms pdfkit emits). Used to locate the embedded receipt and for
 * inspection only — verification does not trust it to account for every
 * printed glyph; see verifyCalcSheetPdf.
 */
export function extractCalcSheetPdfText(buffer) {
  const raw = Buffer.isBuffer(buffer) ? buffer.toString("latin1") : String(buffer || "");
  const out = [];
  // pdfkit emits [<hex> 0] TJ per text run (WinAnsi bytes as hex).
  for (const m of raw.matchAll(/\[((?:<[0-9a-fA-F\s]+>|-?\d+(?:\.\d+)?|\s)+)\]\s*TJ/g)) {
    let line = "";
    for (const h of m[1].matchAll(/<([0-9a-fA-F\s]+)>/g)) {
      const hex = h[1].replace(/\s+/g, "");
      for (let i = 0; i + 1 < hex.length; i += 2) line += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    }
    if (line) out.push(line);
  }
  for (const m of raw.matchAll(/\((?:\\.|[^()\\])*\)\s*Tj/g)) {
    const inner = m[0].slice(1, m[0].lastIndexOf(")"));
    out.push(inner.replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n").replace(/\\r/g, "\r"));
  }
  return out.join("\n");
}

/**
 * Verify a calc-sheet PDF, fail-closed: embedded receipt present, Ed25519
 * signature valid, receipt carries the full signed field set, and the file
 * is byte-identical to a fresh deterministic render from that receipt
 * alone. Byte comparison accounts for every content-stream operator and
 * structure (TJ/Tj literal, hex and mixed, ' and " operators, ActualText
 * marked content, annotations, form XObjects, overlays) and for metadata,
 * without trusting a text extractor to enumerate them. It is deliberately
 * stricter than a printed-text comparison: a whitespace-only change also
 * fails, and the sheet says so. Async because pdfkit renders as a stream.
 * Returns { valid, reason?, detail?, receipt? }.
 */
export async function verifyCalcSheetPdf(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer
    : buffer instanceof Uint8Array ? Buffer.from(buffer)
    : Buffer.from(String(buffer ?? ""), "latin1");
  const text = extractCalcSheetPdfText(bytes);
  const begin = text.indexOf(RECEIPT_BEGIN);
  const end = text.indexOf(RECEIPT_END);
  if (begin < 0 || end < 0 || end <= begin) return { valid: false, reason: "embedded_receipt_missing" };
  const b64 = text.slice(begin + RECEIPT_BEGIN.length, end).replace(/[^A-Za-z0-9+/=]/g, "");
  let receipt;
  try {
    receipt = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch {
    return { valid: false, reason: "embedded_receipt_malformed" };
  }
  const verdict = verifyAttestation(receipt);
  if (!verdict.valid) return { valid: false, reason: verdict.reason || "signature_invalid", receipt };
  if (!sheetFromReceipt(receipt)) return { valid: false, reason: "receipt_missing_signed_fields", receipt };
  let expected;
  try {
    expected = await renderCalcSheetPdf({ receipt });
  } catch (e) {
    return { valid: false, reason: "pdf_rerender_failed", detail: String(e?.message || e), receipt };
  }
  if (!bytes.equals(expected)) {
    let at = 0;
    while (at < Math.min(bytes.length, expected.length) && bytes[at] === expected[at]) at++;
    return {
      valid: false, reason: "pdf_bytes_mismatch", receipt,
      detail: `PDF is not byte-identical to the deterministic render of its signed receipt `
        + `(first difference at byte ${at}; ${bytes.length} bytes vs ${expected.length} expected)`,
    };
  }
  return { valid: true, receipt };
}
