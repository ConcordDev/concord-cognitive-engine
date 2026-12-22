/**
 * Passage-comment plumbing for the Writing lenses (selection maths only, no
 * markup or styling — each lens draws its own comment UI).
 */

export interface PassageAnchor { start: number; end: number; quote: string }
export type AnchorState = 'ok' | 'moved' | 'changed' | 'none';
export interface PassageComment {
  id: string; body: string; authorId?: string; authorName?: string;
  createdAt?: string; anchor?: PassageAnchor | null; anchorState?: AnchorState;
  canDelete?: boolean; kind?: string;
}

/** The comment's anchor, or null when it is on a passage that was changed. */
export function liveRange(c: PassageComment): PassageAnchor | null {
  if (!c.anchor || c.anchorState === 'changed' || c.anchorState === 'none') return null;
  return c.anchor.start >= 0 ? c.anchor : null;
}

export function anchorLabel(c: PassageComment): string {
  if (!c.anchor || !c.anchor.quote) return 'On the whole piece';
  if (c.anchorState === 'changed') return 'On a passage that was changed';
  return 'On the passage';
}

export function commentTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

/** Offsets of the current selection inside `container`, whose textContent must equal the text. */
export function selectionWithin(container: HTMLElement | null): PassageAnchor | null {
  if (!container || typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
  const pre = document.createRange();
  pre.selectNodeContents(container);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  const quote = range.toString();
  if (!quote.trim()) return null;
  return { start, end: start + quote.length, quote };
}

/** Split text into plain and highlighted pieces for one active range. */
export function highlightSegments(text: string, range: PassageAnchor | null): { text: string; mark: boolean }[] {
  if (!range || range.end > text.length || text.slice(range.start, range.end) !== range.quote) {
    return [{ text, mark: false }];
  }
  return [
    { text: text.slice(0, range.start), mark: false },
    { text: text.slice(range.start, range.end), mark: true },
    { text: text.slice(range.end), mark: false },
  ].filter((s) => s.text.length > 0);
}
