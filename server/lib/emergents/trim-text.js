// Keep a citizen's words whole. Long text ends at its last full sentence inside
// the limit; with no sentence end to use, at a word, marked with an ellipsis.
export function trimToSentence(text, max) {
  const s = String(text ?? "").trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  let end = 0;
  for (const m of head.matchAll(/[.!?…]["'”’)\]]*(?=\s)|[。！？]/g)) end = m.index + m[0].length;
  // A stop at the very edge: the next character says whether it ends a sentence.
  const edge = /[.!?…]["'”’)\]]*$/.exec(head);
  if (edge && /\s/.test(s[max])) end = max;
  if (end >= max / 4) return head.slice(0, end);
  const words = /\s/.test(s[max - 1]) ? head.trimEnd() : head.slice(0, max - 1).replace(/\s+\S*$/, "");
  return words.length >= max / 4 ? `${words.replace(/[,;:\s]+$/, "")}…` : `${head.slice(0, max - 1)}…`;
}

/** How much is kept of an observation, a dream and a message (each inside what the quality gate allows). */
export const KEEP = { observation: 1200, dream: 1000, message: 600 };
