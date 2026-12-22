// Pure helpers for a page-list row (S6): what the row shows, derived from the
// page's own text and the server's own updatedAt stamp.

export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** First non-empty line of the page, trimmed. Empty string when there is no text. */
export function firstLine(body: string): string {
  for (const line of body.split('\n')) {
    const t = line.trim();
    if (t) return t;
  }
  return '';
}

/** "Edited 17 Dec, 14:05" in the reader's own locale and time zone; '' when the server gave no stamp. */
export function editedLabel(iso: string | undefined | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  return `Edited ${day}, ${time}`;
}

/** Split text around the first case-insensitive occurrence of q (plain string search, no RegExp). */
export function splitAround(text: string, q: string): [string, string, string] {
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return [text, '', ''];
  return [text.slice(0, at), text.slice(at, at + q.length), text.slice(at + q.length)];
}
