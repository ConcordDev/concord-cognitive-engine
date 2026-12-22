/** Hand a file the server produced to the browser: text as UTF-8, or base64 for a PDF. */
export function saveFile(fileName: string, mime: string, body: string, base64 = false): void {
  const bytes = base64 ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(body);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export interface ServerFile { fileName: string; mime: string; text?: string; base64?: string }

export function saveServerFile(f: ServerFile | null | undefined): boolean {
  if (!f || (f.text == null && !f.base64)) return false;
  if (f.base64) saveFile(f.fileName, f.mime, f.base64, true);
  else saveFile(f.fileName, f.mime, f.text || '');
  return true;
}
