/** Save a base64 file a legal macro returned (PDF, etc.) through the browser's own download. */
export function downloadBase64(body: string, fileName: string, mime: string): void {
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "1 time entry", "3 time entries". */
export function entryCount(n: number): string {
  return `${n} time ${n === 1 ? 'entry' : 'entries'}`;
}
