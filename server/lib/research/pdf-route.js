// server/lib/research/pdf-route.js
//
// Sends an open-access PDF to the in-app reader from Concord's own address.
// The page's security policy blocks other sites, so the reader can't open
// arxiv.org itself.
//
// The link comes from the person's own library, so it is treated as hostile:
// the SSRF guard checks every hop, the size is capped, the bytes must be a
// PDF, and the response can't run anything.

import { fetchPublicUrl } from "../public-fetch.js";

export const PDF_MAX_BYTES = 40 * 1024 * 1024;
export const PDF_MAX_OPEN = 4; // each is held in memory while it downloads
const PDF_TIMEOUT_MS = 45_000;
const UPLOAD = /^\/api\/artifact\/[\w-]+(?:\/(?:download|stream))?$/;

const refuse = (status, reason, message) => ({ ok: false, status, reason, message });

/** Download a PDF. Resolves to { ok: true, bytes } or a refusal in plain words. */
export async function fetchPdf(url) {
  try {
    const res = await fetchPublicUrl(url, {
      headers: { Accept: "application/pdf", "User-Agent": "ConcordOS/5.0 (+https://concord-os.org)" },
      maxBytes: PDF_MAX_BYTES, timeoutMs: PDF_TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    // The PDF spec lets "%PDF-" sit anywhere in the first 1 KB.
    if (!bytes.subarray(0, 1024).includes("%PDF-")) {
      return refuse(415, "not_a_pdf", "The link for this paper opened a web page, not a PDF. Upload the PDF to read it here.");
    }
    return { ok: true, bytes };
  } catch (e) {
    if (e?.code === "SSRF_BODY_TOO_LARGE") return refuse(413, "too_big", "This PDF is over 40 MB. Open it in a new tab.");
    if (e?.code === "SSRF_BLOCKED" && !/DNS lookup failed|did not resolve/.test(e.message)) {
      return refuse(400, "blocked", "This link can't be opened here.");
    }
    return refuse(502, "source_down", "The site that hosts this PDF didn't answer. Try again in a minute.");
  }
}

/**
 * GET handler. `resolve(userId, referenceId)` answers like the
 * research.reference-pdf action, so only the caller's own references resolve.
 */
export function createPdfRoute(resolve) {
  let open = 0;
  return async function pdfRoute(req, res) {
    const send = (r) => res.status(r.status).json({ ok: false, error: r.message, reason: r.reason });
    if (open >= PDF_MAX_OPEN) return send(refuse(503, "busy", "Lots of papers are opening right now. Try again in a moment."));
    open += 1;
    try {
      const found = await resolve(req.user.id, String(req.params.id || ""));
      if (!found?.ok) return send(refuse(404, "not_found", "That reference isn't in your library."));
      const { pdfUrl, reason, message } = found.result || {};
      if (!pdfUrl) return send(refuse(404, reason || "no_pdf", message || "There's no PDF for this reference yet."));
      if (UPLOAD.test(pdfUrl)) return res.redirect(307, pdfUrl); // already on this site, with its own access check
      const pdf = await fetchPdf(pdfUrl);
      if (!pdf.ok) return send(pdf);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'inline; filename="paper.pdf"');
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.setHeader("Cache-Control", "private, max-age=3600");
      return res.end(pdf.bytes);
    } catch {
      return res.headersSent ? res.destroy() : send(refuse(500, "failed", "This paper couldn't be opened. Try again."));
    } finally {
      open -= 1;
    }
  };
}
