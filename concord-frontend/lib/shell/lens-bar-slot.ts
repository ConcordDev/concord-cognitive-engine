/**
 * Where a lens mounts its own strip in the shell's lens bar ("the bar
 * belongs to the lens"). The Topbar registers its slot element here; a
 * lens renders <LensBarSlot> and its children are portalled into it.
 *
 * A tiny external store rather than context, so a lens deep in the tree
 * needs no provider and the Topbar can remount without losing the strip.
 */

let slotEl: HTMLElement | null = null;
const listeners = new Set<() => void>();

export function setLensBarSlot(el: HTMLElement | null): void {
  if (slotEl === el) return;
  slotEl = el;
  listeners.forEach((l) => l());
}

export function getLensBarSlot(): HTMLElement | null {
  return slotEl;
}

export function subscribeLensBarSlot(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
