import { speakableText } from '@/lib/chat/read-aloud';

/** The owner's Mac app puts this on the page. A browser doesn't have it, so there it's typing only. */
export interface MacKay { postMessage: (m: { say?: string; listen?: boolean }) => void }
export const macKay = (): MacKay | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as { webkit?: { messageHandlers?: { kay?: MacKay } } }).webkit?.messageHandlers?.kay);

/** The app says it has heard something by sending this to the page, with the words in `detail.text`. */
export const HEARD = 'concord:kay-heard';

/** The start of an answer, short enough to listen to: whole sentences, no markup. The rest is on screen. */
export function spokenAnswer(md: string, limit = 320): string {
  // Tables and headings are for reading. A list item becomes a sentence of its own.
  const lines = String(md || '').replace(/```[\s\S]*?```/g, ' ').split('\n')
    .filter((l) => !/^\s*(?:\||#{1,6}\s|-{3,}\s*$)/.test(l))
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
    .map((l) => (/[.!?:;,]["')\]]*$/.test(l) ? l : `${l}.`));
  const text = speakableText(lines.join(' '));
  if (text.length <= limit) return text;
  let out = '';
  // A full stop ends a sentence only before a space, so 2.5 mm stays whole.
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    if (out && out.length + s.length + 1 > limit) break;
    out = out ? `${out} ${s}` : s;
  }
  if (out.length > limit) out = `${out.slice(0, limit).replace(/\s+\S*$/, '')}.`;
  return `${out} The rest is on screen.`;
}
