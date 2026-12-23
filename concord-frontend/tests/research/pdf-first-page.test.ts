import { expect, it, vi } from 'vitest';
const lib = vi.hoisted(() => ({ getDocument: vi.fn(), GlobalWorkerOptions: { workerSrc: '' } }));
vi.mock('pdfjs-dist', () => lib);
import { firstPageText, openPdf } from '@/components/research/desk/pdf';

const file = new File(['%PDF'], 'a.pdf');
it('reads the first page with its line ends, and lets go of the file after', async () => {
  const destroy = vi.fn();
  lib.getDocument.mockReturnValue({ promise: Promise.resolve({ destroy, getPage: async (n: number) => ({ getTextContent: async () => ({ items: [{ str: `Page ${n}`, hasEOL: true }, { type: 'mark' }, { str: 'arXiv:1706.03762', hasEOL: false }] }) }) }) });
  expect(await firstPageText(file)).toBe('Page 1\n  arXiv:1706.03762'); expect(destroy).toHaveBeenCalledTimes(1);
});
it('gives no text for a file that is not a PDF, so nothing is guessed from it', async () => {
  lib.getDocument.mockReturnValue({ promise: Promise.reject(new Error('Invalid PDF')) }); expect(await firstPageText(file)).toBe('');
});
it('never lets a PDF run code', async () => {
  lib.getDocument.mockReturnValue({ promise: Promise.resolve('doc') }); await openPdf(new ArrayBuffer(1));
  expect(lib.getDocument.mock.lastCall![0]).toMatchObject({ isEvalSupported: false }); expect(lib.GlobalWorkerOptions.workerSrc).toContain('pdf.worker.min.mjs');
});
