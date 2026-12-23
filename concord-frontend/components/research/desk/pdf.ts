/** pdf.js, loaded only when a PDF is opened or added. */
import type { PDFDocumentProxy } from 'pdfjs-dist';

export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  return pdfjs.getDocument({ data, isEvalSupported: false }).promise;
}

const squash = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Every DOI and arXiv number printed on the first page, in order. */
export function identifiersIn(text: string): string[] {
  const dois = text.match(/\b10\.\d{4,9}\/[^\s"<>]+/g) || [];
  const arxiv = [...text.matchAll(/arXiv:\s*(\d{4}\.\d{4,5})/gi)].map((m) => m[1]);
  return [...new Set([...arxiv, ...dois.map((d) => d.replace(/[.,;:)\]}]+$/, ''))])].slice(0, 4);
}

/** A page often prints other papers' DOIs, so the record counts only if its title is printed here too. */
export const titleIsOnPage = (title: string, text: string) => { const t = squash(title); return t.length >= 12 && squash(text).includes(t.slice(0, 80)); };

export async function firstPageText(file: File): Promise<string> {
  try {
    const doc = await openPdf(await file.arrayBuffer());
    try { const c = await (await doc.getPage(1)).getTextContent(); return c.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(' '); } finally { void doc.destroy(); }
  } catch { return ''; }
}
