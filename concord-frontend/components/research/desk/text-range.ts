/**
 * Highlights are kept as character positions in a page's text, so they stay
 * put at any zoom. These two turn a selection into positions and back.
 */

const textNodes = (root: Node): Text[] => {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  while (walk.nextNode()) out.push(walk.currentNode as Text);
  return out;
};

export interface Offsets { start: number; end: number; text: string }

/** Where a selection sits in this page's text, or null when it is empty or elsewhere. */
export function offsetsOf(root: HTMLElement, range: Range): Offsets | null {
  if (range.collapsed || !range.intersectsNode(root)) return null;
  const clip = document.createRange();
  clip.selectNodeContents(root);
  if (range.compareBoundaryPoints(Range.START_TO_START, clip) > 0) clip.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, clip) < 0) clip.setEnd(range.endContainer, range.endOffset);
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(clip.startContainer, clip.startOffset);
  const start = before.toString().length;
  const raw = clip.toString();
  const text = readable(root, clip);
  return text ? { start, end: start + raw.length, text } : null;
}

/** PDF lines are separate boxes with no space between them; put one back, and rejoin a word cut by a hyphen. */
function readable(root: HTMLElement, range: Range): string {
  const parts: string[] = [];
  for (const node of textNodes(root)) {
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.data.length;
    const piece = node.data.slice(from, to);
    if (!piece) continue;
    const brk = node.parentElement?.nextElementSibling?.tagName === 'BR';
    parts.push(brk ? `${piece}\n` : piece);
  }
  return parts.join('').replace(/(\p{Ll})-\n(?=\p{Ll})/gu, '$1').replace(/\s+/g, ' ').trim();
}

/** The range for saved positions, or null if this page's text no longer reaches that far. */
export function rangeAt(root: HTMLElement, start: number, end: number): Range | null {
  if (!(end > start)) return null;
  const range = document.createRange();
  let at = 0; let opened = false;
  for (const node of textNodes(root)) {
    const next = at + node.data.length;
    if (!opened && start < next) { range.setStart(node, start - at); opened = true; }
    if (opened && end <= next) { range.setEnd(node, end - at); return range; }
    at = next;
  }
  return null;
}

/** The range for a passage known only by its words: a highlight made before positions were kept. */
export function rangeOfWords(root: HTMLElement, quote: string): Range | null {
  const want = quote.replace(/\s+/g, '').toLowerCase();
  if (want.length < 8) return null; // too short to be sure which one was meant
  let have = ''; const at: number[] = []; let seen = 0;
  for (const node of textNodes(root)) {
    for (let i = 0; i < node.data.length; i += 1) { const c = node.data[i].toLowerCase(); if (/\s/.test(c) || c.length !== 1) continue; have += c; at.push(seen + i); }
    seen += node.data.length;
  }
  const i = have.indexOf(want);
  return i < 0 ? null : rangeAt(root, at[i], at[i + want.length - 1] + 1);
}
