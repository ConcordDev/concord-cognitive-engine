/** Small pure helpers for the Almanac calendar — kept separate so the
 *  wording/format rules are unit-testable without mounting the grid. */

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Sunday-start week containing `date`. */
export function weekDatesOf(date: Date): Date[] {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate() - date.getDay());
  return Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

/** "Dec 20 – 26, 2026"; across months "Nov 29 – Dec 5, 2026";
 *  across years "Dec 27, 2026 – Jan 2, 2027". */
export function weekRangeLabel(date: Date): string {
  const [first, , , , , , last] = weekDatesOf(date);
  const f = `${MONTH_SHORT[first.getMonth()]} ${first.getDate()}`;
  if (first.getFullYear() !== last.getFullYear()) {
    return `${f}, ${first.getFullYear()} – ${MONTH_SHORT[last.getMonth()]} ${last.getDate()}, ${last.getFullYear()}`;
  }
  if (first.getMonth() !== last.getMonth()) {
    return `${f} – ${MONTH_SHORT[last.getMonth()]} ${last.getDate()}, ${last.getFullYear()}`;
  }
  return `${f} – ${last.getDate()}, ${last.getFullYear()}`;
}

/** Save confirmation in plain words — calendar name, never an internal id. */
export function savedToSentence(calendarName?: string | null): string {
  const name = String(calendarName || '').trim();
  return name ? `Saved to ${name}.` : 'Saved to your calendar.';
}

export type InviteDelivery = 'notice' | 'email' | 'copy';

/** What actually happened to an invite, in plain words. */
export function deliveryLabel(delivery?: string | null): string {
  if (delivery === 'notice') return 'Notice sent in Concord';
  if (delivery === 'email') return 'Emailed with a calendar file';
  if (delivery === 'copy') return 'Copy the invite link to send it yourself';
  return 'Invite created';
}

/** RSVP as the owner sees it — read-only, with when the guest answered. */
export function rsvpLabel(rsvp?: string | null, respondedAt?: string | null): string {
  const word = rsvp === 'accepted' ? 'Accepted'
    : rsvp === 'declined' ? 'Declined'
    : rsvp === 'tentative' ? 'Tentative'
    : 'No answer yet';
  if (!respondedAt || word === 'No answer yet') return word;
  const d = new Date(respondedAt);
  if (Number.isNaN(d.getTime())) return word;
  return `${word} · ${d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}

/** A slot instant rendered in the viewer's own zone, zone named. */
export function slotLabelInZone(startUtc: string, timeZone: string): string {
  const d = new Date(startUtc);
  if (Number.isNaN(d.getTime())) return startUtc;
  const time = d.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
  const zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
    .formatToParts(d).find((p) => p.type === 'timeZoneName')?.value || timeZone;
  return `${time} ${zone}`;
}

export const EVENT_CATEGORIES = ['Personal', 'Work', 'Family'] as const;

/** Copies text and says whether it worked, so nothing claims "copied" when the browser refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
