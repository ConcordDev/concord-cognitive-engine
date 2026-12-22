import { lensRun } from '@/lib/api/client';

/** Ask a lens action for a PDF and hand it to the browser. Returns an error message, or null when saved. */
export async function downloadPdf(domain: string, action: string, input: Record<string, unknown>): Promise<string | null> {
  const r = await lensRun({ domain, action, input });
  const res = r.data?.result as { fileName: string; mime: string; base64: string } | undefined;
  if (r.data?.ok === false || !res?.base64) return (r.data?.message as string) || (r.data?.error as string) || 'Could not make the PDF.';
  const bytes = Uint8Array.from(atob(res.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: res.mime }));
  const a = document.createElement('a');
  a.href = url; a.download = res.fileName;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  return null;
}
