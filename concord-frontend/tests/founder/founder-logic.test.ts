import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { founderLetsIn } from '@/lib/founder/gate';
import { hear } from '@/lib/founder/kay';
import { arcsOf, labelAt, lineOf, MOST_ARCS, path as arcPath } from '@/lib/founder/ring';
import { onThisDevice, readerName } from '@/lib/founder/touch';
import type { RingClient, Today, Todo } from '@/lib/founder/types';
import { ago, bytes, dayName, forHowLong, greeting, headline, usd } from '@/lib/founder/words';

const NOW = 1_800_000_000;
const c = (id: string, more: Partial<RingClient> = {}): RingClient => ({ id, name: `Shop ${id}`, on: true, ready: true, done: 3, steps: 3, missing: null, waiting: 0, waiting_kind: null, waiting_since: null, people: 2, ...more });
const many = (n: number, more = {}) => Array.from({ length: n }, (_, i) => c(String(i + 100), more));

describe('the ring', () => {
  it('puts the worst first, then set-ups, then the ones running, and lights each as far as it has got', () => {
    const arcs = arcsOf([c('ok'), c('new', { on: false, ready: false, done: 0, missing: 'paid' }), c('half', { ready: false, done: 2, missing: 'owner' }), c('wait', { waiting: 2, waiting_kind: 'question', waiting_since: NOW - 4800 }), c('angry', { waiting: 1, waiting_kind: 'complaint', waiting_since: NOW - 60 }), c('fire', { waiting: 1, waiting_kind: 'emergency', waiting_since: NOW - 30 })], NOW);
    expect(arcs.map((a) => [a.key, a.tone, +a.fill.toFixed(2)])).toEqual([['fire', 'wait', 1], ['angry', 'wait', 1], ['wait', 'wait', 1], ['half', 'setup', 0.67], ['ok', 'on', 1], ['new', 'off', 0]]);
    expect(arcs.map((a) => a.line)).toEqual(['Urgent, moments', 'Complaint, 1 min', '2 waiting, 1 h 20 min', 'Owner not connected', '2 people this week', 'Not paid yet']);
  });
  it('goes all the way round without touching, for one client or a hundred', () => {
    for (const n of [1, 2, 9, 12, 13, 36, 37, 100]) {
      const arcs = arcsOf(many(n), NOW);
      expect(arcs.length).toBeLessThanOrEqual(MOST_ARCS);
      arcs.forEach((a, i) => { expect(a.to).toBeGreaterThan(a.from); expect(a.from).toBeGreaterThan(i ? arcs[i - 1].to : 0); });
      expect(arcs.at(-1)!.to).toBeLessThan(360);
    }
    expect(arcPath(3, 357)).toContain(' 0 1 1 ');
  });
  it('keeps every client who is waiting when there are too many to draw, and says how many are fine', () => {
    const arcs = arcsOf([...many(60), c('wait', { waiting: 1 })], NOW);
    expect(arcs.map((a) => a.name)).toEqual(['Shop wait', '60 clients']);
  });
  it('labels never sit on top of each other with twelve clients', () => {
    const spots = arcsOf(many(12), NOW).map((a) => labelAt(a.from, a.to));
    for (let i = 0; i < spots.length; i += 1) for (let j = i + 1; j < spots.length; j += 1) if (spots[i].side === spots[j].side) expect(Math.abs(spots[i].y - spots[j].y)).toBeGreaterThan(40);
  });
  it('says so when it was a quiet week', () => expect(lineOf(c('x', { people: 0 }), NOW)).toBe('Quiet this week'));
});

describe('words', () => {
  it('says money, time and counts plainly', () => {
    expect([usd(30000), usd(86550), usd(-500)]).toEqual(['$300', '$865.50', '-$5']);
    expect([forHowLong(NOW - 30, NOW), forHowLong(NOW - 720, NOW), forHowLong(NOW - 4800, NOW), forHowLong(NOW - 7200, NOW), forHowLong(NOW - 90000, NOW), ago(NOW, NOW)]).toEqual(['moments', '12 min', '1 h 20 min', '2 h', '1 day', 'just now']);
    expect([headline(0), headline(1), headline(3), headline(12)]).toEqual(['Nothing needs you', 'One thing needs you', 'Three things need you', '12 things need you']);
    expect([3, 9, 13, 20].map((h) => greeting(new Date(2027, 0, 1, h)))).toEqual(['Good evening', 'Good morning', 'Good afternoon', 'Good evening']);
    expect(dayName('2027-01-12')).toBe('Jan 12');
    expect([bytes(512), bytes(2.5e9), bytes(2e11)]).toEqual(['512 bytes', '2.3 GB', '186 GB']);
  });
  it('calls the reader what each device calls it', () => {
    expect([readerName('Macintosh'), readerName('Windows NT 10.0'), readerName('iPhone'), readerName('Linux')]).toEqual(['Touch ID', 'Windows Hello', 'Face ID or Touch ID', 'your fingerprint']);
    vi.stubGlobal('navigator', { userAgent: 'Windows NT 10.0' });
    expect(onThisDevice('Turn on Touch ID first.')).toBe('Turn on Windows Hello first.');
    vi.unstubAllGlobals();
  });
});

describe('what Kay hears', () => {
  const todos: Todo[] = [{ id: '1', text: 'Call the accountant about sales tax', done: false, at: 1 }, { id: '2', text: 'Call the bank', done: false, at: 2 }, { id: '3', text: 'Order a charger', done: true, at: 3 }];
  const today = { at: NOW, money: { state: 'off' }, users: { today: 1, all: 10, open_now: 0 }, clients: [c('1', { name: 'Maple Auto Repair', waiting: 1, waiting_kind: 'complaint', waiting_since: NOW - 720 }), c('2', { name: 'Harbor Yoga' })], system: { backup: null, errors: 2 }, todos, needs: [] } as unknown as Today;
  const k = (s: string, t: Today | null = today) => hear(s, t, todos, NOW);
  it('opens the right screen for the way people really ask', () => {
    for (const [said, screen] of [['Hey Kay', 'today'], ['ConKay, time to work', 'today'], ["what's up", 'today'], ['Hey Kay, show me my to-dos', 'today'], ['client status', 'clients'], ['how are my clients doing?', 'clients'], ['how much did we make today', 'money'], ['any sign-ups today?', 'people'], ['open operators', 'operators'], ['show me the services', 'services'], ['is the server okay', 'system']]) expect([said, k(said).screen]).toEqual([said, screen]);
  });
  it('finds one client by name, and reads the list back', () => {
    expect(k("how's Maple Auto doing")).toEqual({ say: 'Maple Auto Repair: complaint, 12 min.', screen: 'clients', focus: '1' });
    expect(k('what is on my list').say).toBe('You have 2 things to do: Call the accountant about sales tax and Call the bank.');
  });
  it('adds and ticks to-dos, and asks when it could mean two', () => {
    expect(k('remind me to send the invoice').add).toBe('Send the invoice');
    expect(k('add pay the electric bill to my to-do list').add).toBe('Pay the electric bill');
    expect(k('add buy stamps').add).toBe('Buy stamps');
    expect(k('I finished the accountant one').tick?.id).toBe('1');
    expect(k('mark call done').tick).toBeUndefined();
    expect(k('tick off order a charger').tick).toBeUndefined();
  });
  it('never does anything that needs a fingerprint: it only opens the screen', () => {
    for (const said of ['refund Maple Auto', 'pay the operators', 'send the shares', 'add an operator', 'remove the client Harbor Yoga']) { const h = k(said); expect(h.add).toBeUndefined(); expect(h.tick).toBeUndefined(); expect(h.screen).toBeDefined(); }
    expect(k('refund Maple Auto').say).toMatch(/needs your fingerprint/);
  });
  it('admits what it does not know', () => {
    expect(k('sing me a song').say).toMatch(/don't know that one yet/);
    expect(k('client status', null).say).toMatch(/haven't loaded/);
    expect(k('how much today').say).toMatch(/Stripe isn't connected/);
    expect(k('any backups?').say).toBe("2 errors in the last day. I can't see a backup.");
  });
});

describe('the door', () => {
  it('lets in only a clear yes from the server', async () => {
    const say = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await founderLetsIn('a=1', say(200, { ok: true }))).toBe(true);
    for (const f of [say(403, { ok: false }), say(200, { ok: false }), say(200, null), say(500, { ok: true }), vi.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch]) expect(await founderLetsIn('a=1', f)).toBe(false);
    const never = say(200, { ok: true });
    expect(await founderLetsIn('', never)).toBe(false);
    expect(never).not.toHaveBeenCalled();
  });
  it('keeps the founder’s tools out of every public page', () => {
    const root = process.cwd(), bad: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) { if (!['components/founder', 'lib/founder', 'app/admin/founder', 'node_modules'].includes(p) && e.name !== 'node_modules') walk(p); } else if (/\.(ts|tsx|json)$/.test(e.name) && /(?:@\/(?:components|lib)\/founder\b|\/api\/founder\b)/.test(fs.readFileSync(path.join(root, p), 'utf8'))) bad.push(p);
      }
    };
    for (const d of ['app', 'components', 'lib', 'hooks', 'store']) if (fs.existsSync(path.join(root, d))) walk(d);
    expect(bad).toEqual([]);
  });
});
