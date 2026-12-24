/** Files a person keeps in an app: uploads to their own private storage, and spreadsheets out and in. */

export function saveFile(name: string, rows: (string | number | null | undefined)[][]) {
  // A leading = + - @ would run as a formula when the file is opened in a spreadsheet.
  const cell = (v: string | number | null | undefined) => (typeof v === 'number' ? String(v) : `"${(/^[=+\-@\t]/.test(v || '') ? `'${v}` : v || '').replace(/"/g, '""')}"`);
  const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

/** Reads a spreadsheet saved as CSV: the first line names the columns. Quoted commas, quotes and line breaks are kept. */
export function readCsv(input: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  const text = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === ',') { rows[rows.length - 1].push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; rows[rows.length - 1].push(cell); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows[rows.length - 1].push(cell);
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  return (body || []).map((r) => Object.fromEntries((head || []).map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const csrf = (): Record<string, string> => { const m = document.cookie.match(/csrf_token=([^;]+)/); return m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {}; };
export const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Sends a PDF or photo to the person's own private storage, then lets `keep` record it. If recording fails the file is taken back. */
export async function keepFile(file: File, title: string, keep: (mediaId: string) => Promise<unknown>, tag: string) {
  if (!FILE_TYPES.includes(file.type)) throw new Error('Choose a PDF or a photo (JPEG, PNG, WebP or GIF).');
  const q = new URLSearchParams({ title, filename: file.name, mediaType: file.type.startsWith('image/') ? 'image' : 'document', privacy: 'private', tier: 'regular', tags: tag });
  let res: Response;
  try { res = await fetch(`/api/media/upload-raw?${q}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': file.type, ...csrf() }, body: file }); }
  catch { throw new Error('The upload was interrupted. Check your connection and try again.'); }
  const body = (await res.json().catch(() => ({}))) as { mediaDTU?: { id?: string }; error?: string; message?: string };
  const id = body.mediaDTU?.id;
  if (!res.ok || !id) throw new Error(res.status === 413 ? 'That file is too large to upload.' : body.message || body.error || 'The upload failed. Try again.');
  try { await keep(id); }
  catch (e) { await fetch(`/api/media/${id}`, { method: 'DELETE', credentials: 'include', headers: csrf() }).catch(() => {}); throw e; }
}

