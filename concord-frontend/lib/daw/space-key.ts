/**
 * Space is the studio's play key. A checkbox, radio or switch that got focus
 * from a mouse click would otherwise swallow it and toggle instead, so those
 * hand Space to the transport. One reached with Tab (focus is visible) keeps
 * Space, so keyboard users can still tick it.
 */
const TOGGLE_INPUT_TYPES = new Set(['checkbox', 'radio']);

function focusVisible(el: HTMLElement): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true; // Unknown support: keep the control's own behaviour.
  }
}

export function isToggleControl(el: HTMLElement): boolean {
  if (el.tagName === 'INPUT') return TOGGLE_INPUT_TYPES.has((el as HTMLInputElement).type);
  return el.getAttribute('role') === 'switch' || el.getAttribute('role') === 'checkbox';
}

/** True when Space on this target should start or stop the song. */
export function spacePlaysFrom(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return true;
  if (el.isContentEditable) return false;
  if (isToggleControl(el)) return !focusVisible(el);
  return !(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
}
