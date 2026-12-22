/** One plain sentence for a refused send, never a raw code. */
export function plainSendError(raw?: string | null): string {
  const t = String(raw || '').toLowerCase().replace(/_/g, ' ');
  if (!t) return 'That did not send. Try again.';
  if (t.includes('yourself')) return "You can't message yourself. Pick someone else.";
  if (t.includes('block')) return "You can't message this person.";
  if (t.includes('not found') || t.includes('no such user')) return "We couldn't find that person.";
  if (t.includes('rate') || t.includes('too many')) return 'Slow down a little, then try again.';
  return 'That did not send. Try again.';
}
