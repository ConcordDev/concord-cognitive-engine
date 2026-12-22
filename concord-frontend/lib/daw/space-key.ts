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

/** A slider. Space does nothing on one (arrows move it), so it never keeps Space. */
export function isSlider(el: HTMLElement): boolean {
  if (el.tagName === 'INPUT') return (el as HTMLInputElement).type === 'range';
  return el.getAttribute('role') === 'slider';
}

/** A button or link, which Space would press on key-up. */
function isPressable(el: HTMLElement): boolean {
  return el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button';
}

/** True when Space on this target should start or stop the song. */
export function spacePlaysFrom(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return true;
  if (el.isContentEditable) return false;
  if (isSlider(el)) return true;
  if (isToggleControl(el)) return !focusVisible(el);
  return !(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
}

/**
 * When Space plays, move focus off a control that was clicked, so its key-up
 * doesn't also tick it or press it (a clicked Play button would otherwise
 * start and stop at once).
 */
export function blurAfterSpace(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (isToggleControl(el)) return true;
  if (isPressable(el)) return !focusVisible(el);
  return false;
}
