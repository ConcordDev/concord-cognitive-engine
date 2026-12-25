/**
 * Lets the server tell a person from a tab somebody left open.
 *
 * Open pages keep asking for news, so requests alone would keep background AI
 * at full pace all night (server/lib/background-ai.js). After five minutes with
 * no touch, key or scroll in any Concord tab, a cookie says so; the next one
 * clears it. It holds nothing about the person and changes nothing they see.
 */
export const AWAY_AFTER_MS = 5 * 60_000;
const LAST = 'concord:last-input';
const INPUTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

const mark = (away: boolean) => {
  document.cookie = `concord_away=1; path=/; SameSite=Lax; max-age=${away ? 86_400 : 0}`;
};

export function installAwayMark(): () => void {
  let seen = 0;
  const read = () => {
    try {
      return Math.max(seen, Number(localStorage.getItem(LAST)) || 0);
    } catch {
      return seen;
    }
  };
  const onInput = () => {
    const now = Date.now();
    if (now - seen < 10_000) return;
    seen = now;
    try {
      localStorage.setItem(LAST, String(now));
    } catch {
      /* private window: this tab still knows */
    }
    mark(false);
  };
  onInput();
  // Other tabs count too: whoever was touched last decides.
  const timer = setInterval(() => mark(Date.now() - read() >= AWAY_AFTER_MS), 30_000);
  for (const e of INPUTS) window.addEventListener(e, onInput, { passive: true, capture: true });
  return () => {
    clearInterval(timer);
    for (const e of INPUTS) window.removeEventListener(e, onInput, { capture: true });
  };
}
