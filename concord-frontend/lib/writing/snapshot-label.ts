// Snapshot names arrive from the server as "Snapshot 2026-12-17T12:53" (UTC).
// Show the writer's own clock instead; custom names are left alone.
const DEFAULT_NAME = /^Snapshot( \d{4}-\d\d-\d\dT\d\d:\d\d)?$/;

export function snapshotLabel(sn: { title: string; takenAt?: string }, locale?: string): string {
  if (!DEFAULT_NAME.test(sn.title || '')) return sn.title;
  const d = sn.takenAt ? new Date(sn.takenAt) : null;
  if (!d || Number.isNaN(d.getTime())) return 'Snapshot';
  return `Snapshot · ${d.toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}

// Turn a base64 body from the server into a real file download.
export function downloadBase64(base64: string, mime: string, fileName: string): void {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
