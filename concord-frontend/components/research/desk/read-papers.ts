/** Reads the words of a paper's PDF, page by page, and keeps them so Ask can quote them. */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { call } from './data';
import { openPdf } from './pdf';

export interface ReadState { id: string; title: string; pages: number | null; hasText: boolean }
const SEND_AT = 150_000; // letters in one request

/** @returns what went wrong, or null */
export async function readPages(id: string, pdf: PDFDocumentProxy, signal?: AbortSignal): Promise<string | null> {
  let from = 1; let held: string[] = []; let size = 0; let words = 0;
  for (let n = 1; n <= pdf.numPages; n += 1) {
    if (signal?.aborted) return 'Stopped.';
    const content = await (await pdf.getPage(n)).getTextContent();
    const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('');
    held.push(text); size += text.length; words += text.trim().length;
    const done = n === pdf.numPages;
    if (done || size >= SEND_AT || held.length >= 100) {
      const r = await call('paper-text-save', { referenceId: id, from, pages: held, done });
      if (!r.ok) return r.error || 'The words weren’t saved.';
      from = n + 1; held = []; size = 0;
    }
  }
  return words ? null : 'This PDF is pictures of pages, so there are no words to read.';
}

/** Fetch one paper's PDF and read it. */
export async function readPaper(id: string, signal: AbortSignal): Promise<string | null> {
  let pdf: PDFDocumentProxy | null = null;
  try {
    const res = await fetch(`/api/research/references/${encodeURIComponent(id)}/pdf`, { credentials: 'include', signal });
    if (!res.ok) return (await res.json().catch(() => null))?.error || 'The PDF couldn’t be opened.';
    pdf = await openPdf(await res.arrayBuffer());
    return await readPages(id, pdf, signal);
  } catch (e) {
    return signal.aborted ? 'Stopped.' : (e as Error)?.name === 'PasswordException' ? 'This PDF is locked with a password.' : 'The PDF couldn’t be opened.';
  } finally { void pdf?.destroy(); }
}

/** Read a paper that is already open, unless it has been read. Never in the way: Ask offers it again if this fails. */
export async function readOnce(id: string, pdf: PDFDocumentProxy, signal: AbortSignal) {
  try {
    const r = await call<{ papers: ReadState[] }>('paper-text-status');
    if (signal.aborted || !r.ok || r.result?.papers.find((p) => p.id === id)?.pages !== null) return;
    await readPages(id, pdf, signal);
  } catch { /* the reader was closed */ }
}
