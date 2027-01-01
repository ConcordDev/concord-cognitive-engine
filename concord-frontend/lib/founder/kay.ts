/**
 * What Kay does with plain words on the founder's screens, typed here or heard by the Mac app.
 * She reads what the screens already hold, opens them, and keeps the to-do list. She never
 * starts anything that needs a fingerprint: she opens the screen where the founder can.
 */
import { lineOf } from './ring';
import type { Screen, Today, Todo } from './types';
import { clock, headline, many, usd } from './words';

export interface Heard { say: string; screen?: Screen; focus?: string; add?: string; tick?: Todo }

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}$&]+/gu, ' ').trim();
const SMALL = new Set(['the', 'a', 'an', 'to', 'my', 'of', 'and', 'for', 'is', 'im', 'i', 'with', 'co', 'about', 'it', 'on', 'list', 'done']);
const wordsOf = (s: string) => plain(s).split(' ').filter((w) => w.length > 1 && !SMALL.has(w));
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** The one thing these words name, or none when they fit nothing or more than one. */
function pick<T>(said: string, things: T[], nameOf: (t: T) => string): T | null {
  const words = wordsOf(said);
  const scored = things.map((t) => ({ t, hits: wordsOf(nameOf(t)).filter((w) => words.includes(w)).length })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits);
  return scored.length && scored[0].hits > (scored[1]?.hits ?? 0) ? scored[0].t : null;
}

const ADD = /^(?:please )?(?:add|put|remind me to|remember to|i need to|note)\s+(.+?)(?:\s+(?:to|on)\s+(?:my|the)\s+(?:to[\s-]?dos?(?: list)?|list))?[.!]?$/i;
const MEANS_ADD = /^(?:please )?(?:add|put|note)\b/i;

export function hear(raw: string, today: Today | null, todos: Todo[], now: number): Heard {
  const text = raw.trim().replace(/^(?:hey|ok|okay|hi)?[\s,]*(?:con)?kay\b[\s,.!]*/i, '').trim();
  const said = plain(text);
  const open = todos.filter((t) => !t.done);

  const adding = ADD.exec(text);
  if (adding && (!MEANS_ADD.test(text) || /\b(?:to[\s-]?dos?|list)\b/i.test(text) || !/\b(?:operator|client|device)\b/i.test(text))) {
    const what = adding[1].trim();
    return { say: `Added “${what.charAt(0).toUpperCase()}${what.slice(1)}” to your list.`, add: what.charAt(0).toUpperCase() + what.slice(1) };
  }
  if (/\b(?:done with|finished|tick|check off|cross off|i did|mark)\b/.test(said)) {
    const t = pick(text, open, (x) => x.text);
    return t ? { say: `Ticked off “${t.text}”.`, tick: t } : { say: 'Which one? Say a few words from it.', screen: 'today' };
  }
  if (/\bto ?dos?\b|\bmy list\b/.test(said)) return { say: open.length ? `You have ${many(open.length, 'thing')} to do: ${list(open.slice(0, 5).map((t) => t.text))}${open.length > 5 ? ', and more' : ''}.` : 'Your list is clear.', screen: 'today' };

  // Anything that moves money or changes access opens the screen and stops there.
  if (/\b(?:refund|send (?:the )?shares?|pay (?:the )?operators?)\b/.test(said)) return { say: "I've opened the screen. That needs your fingerprint.", screen: /refund/.test(said) ? 'money' : 'operators' };

  if (!today) return { say: "I haven't loaded today's numbers yet. Try again in a moment." };
  const client = /\bclients\b/.test(said) ? null : pick(text, today.clients, (c) => c.name);
  if (client) return { say: `${client.name}: ${lineOf(client, now).replace(/^./, (c) => c.toLowerCase())}.`, screen: 'clients', focus: client.id };
  if (/\bclients?\b/.test(said)) {
    const c = today.clients, on = c.filter((x) => x.ready).length, waiting = c.filter((x) => x.waiting), setup = c.filter((x) => x.on && !x.ready).length;
    if (!c.length) return { say: "You don't have any clients yet.", screen: 'clients' };
    return { say: `${many(c.length, 'client')}, ${on} set up. ${waiting.length ? `${list(waiting.slice(0, 3).map((x) => x.name))} ${waiting.length === 1 ? 'has' : 'have'} someone waiting.` : 'Nobody is waiting.'}${setup ? ` ${setup} still being set up.` : ''}`, screen: 'clients' };
  }
  if (/\b(?:how much|money|stripe|payouts?|sales|sold|revenue|made|make|earn|earned|bank|payments?)\b/.test(said)) {
    const m = today.money;
    if (m.state !== 'on') return { say: m.state === 'off' ? "Stripe isn't connected on the server, so there are no numbers." : "Stripe isn't answering right now.", screen: 'money' };
    return { say: `${usd(m.today.in, m.currency)} in today, ${usd(m.week.in, m.currency)} in the last seven days. ${usd(m.available, m.currency)} is ready for your bank.`, screen: 'money' };
  }
  if (/\b(?:people|users?|sign ?ups?|signed up|joined|visitors?)\b/.test(said)) return { say: `${many(today.users.today, 'person', 'people')} joined today. ${many(today.users.all, 'account')} in all.`, screen: 'people' };
  if (/\boperators?\b/.test(said)) return { say: 'Here are your operators.', screen: 'operators' };
  if (/\b(?:services?|jobs?|audits?)\b/.test(said)) return { say: 'Here are your services.', screen: 'services' };
  if (/\b(?:system|server|backups?|errors?|machines?|health|site)\b/.test(said)) {
    const b = today.system.backup;
    return { say: `${today.system.errors ? many(today.system.errors, 'error') : 'No errors'} in the last day. ${b?.last ? `The last backup was at ${clock(b.last)}${b.healthy ? '' : ', which is too long ago'}.` : "I can't see a backup."}`, screen: 'system' };
  }
  if (!said || /\b(?:dashboard|today|status|brief|briefing|whats up|whats new|needs? me|waiting|home|time to work|morning|anything)\b/.test(said)) {
    const n = today.needs;
    return { say: n.length ? `${headline(n.length)}. ${n.slice(0, 3).map((x) => x.text).join('. ')}.` : 'Nothing needs you right now.', screen: 'today' };
  }
  return { say: "I don't know that one yet. Try “client status”, “how much today”, or “add call the bank to my list”." };
}
