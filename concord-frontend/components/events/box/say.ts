/** What the box office works with, and how it is written out. Used by the server's own pages too, so nothing here needs a browser. */
export type Room = 'lobby' | 'page' | 'guests' | 'door' | 'floor' | 'show' | 'office';
export type Kind = 'wedding' | 'party' | 'gig' | 'theatre' | 'conference' | 'workshop' | 'sports' | 'market' | 'custom';
export type Theme = 'garden' | 'confetti' | 'poster' | 'marquee' | 'clean' | 'awning' | 'plain';
export type Layout = 'photo-top' | 'split' | 'ticket-stub' | 'letter-board';
export type Reply = 'yes' | 'maybe' | 'no' | 'waiting';
export interface Place { label: string | null; lat: number; lng: number; tz?: string | null }
export interface Person { name: string; meal: string | null }
export interface Look { theme: Theme; layout: Layout; type: string; colour: string; headline: string; line: string; blurb: string; access: string | null; photo: { id: string; by: string | null; alt: string | null } | null }
export interface Design extends Look { access: string; showMap: boolean; showDay: boolean; showCount: boolean; plusOnes: number; meals: string[]; askAccess: boolean; questions: { id: string; text: string }[]; maybe: boolean }
/** What a guest is shown. The server makes it for the preview and for the real page. */
export interface Page {
  event: { name: string; kind: Kind; day: string | null; start: string | null; end: string | null; venue: string | null; address: string | null; place: Place | null; host: string | null; tz: string; startsAt: number | null; cancelled: boolean };
  design: Look; ask: { plusOnes: number; meals: string[]; access: boolean; questions: { id: string; text: string }[]; maybe: boolean; replyBy: string | null };
  day: { title: string; time: string; end: string | null; minutes: number; where: string | null }[]; coming: number | null; full: boolean; queue: boolean; closed: string | null;
}
export interface Ticket { name: string; email: string | null; reply: Reply; size: number; people: Person[]; access: string | null; answers: Record<string, string>; note: string | null; code: string | null; inLine: number | null; arrived: number; tables: string[]; noMail: boolean }
export interface Guest { id: string; name: string; email: string | null; reply: Reply; size: number; people: Person[]; access: string | null; answers: Record<string, string>; note: string | null; code: string; queued: boolean; arrived: number; arrivedAt: string | null; source: string; seats: { id: string; label: string; n: number }[]; seated: number; link: string | null; noMail: boolean }
export interface Table { id: string; label: string; seats: number; shape: 'round' | 'square' | 'rectangle'; x: number; y: number; people: { name: string; guestId: string | null }[] }
export interface Row { id: string; title: string; time: string | null; end: string | null; minutes: number; where: string | null; who: string | null; note: string | null; backstage: boolean; at: number | null; next: boolean }
export interface Vendor { id: string; name: string; role: string; cost: number; spent: number; booked: boolean; contact: string | null; arrives: string | null }
export interface Line { id: string; what: string; planned: number; spent: number; paid: boolean }
export interface Brief { id: string; name: string; kind: Kind; day: string | null; start: string | null; venue: string | null; coming: number; places: number | null; page: string | null; state: 'off' | 'past' | 'today' | 'ahead' }
export interface Board {
  today: string; events: Brief[]; kinds: Record<Kind, { name: string }>;
  event: Brief & { end: string | null; address: string | null; place: Place | null; host: string | null; replyBy: string | null; queueOn: boolean; tz: string; startsAt: number | null; endsAt: number | null; calendar: { eventId: string } | null; doorKey: string | null };
  design: Design; published: boolean; publishedAt: string | null; changed: boolean; preview: Page;
  counts: { parties: number; coming: number; maybe: number; no: number; unanswered: number; queue: number; arrived: number; places: number | null; left: number | null };
  guests: Guest[]; meals: Record<string, number>; tables: Table[]; show: Row[]; tasks: { id: string; title: string; due: string | null; done: boolean }[]; vendors: Vendor[];
  money: { currency: string | null; lines: Line[]; planned: number; spent: number; limit: number | null };
  messages: { id: string; subject: string; body: string; to: string; sent: number; of: number; at: string; why: string | null; copy: string[] }[];
  checks: { id: string; text: string; room: Room; open: string | null }[]; next: { text: string; why: string; room: Room | null; open: string | null };
}

/** The person's own date, not the server's. */
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
export const day = (iso: string, more: Intl.DateTimeFormatOptions = { weekday: 'short' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC', ...more });
export const clock = (t: string) => new Date(`2000-01-01T${t}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const num = (v: FormDataEntryValue | null) => { const s = String(v ?? '').trim(); return s === '' ? null : Number(s); };
export const money = (n: number, currency: string | null) => n.toLocaleString(undefined, currency ? { style: 'currency', currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const when = (b: { day: string | null; start: string | null }) => [b.day ? day(b.day) : 'No date yet', b.start && clock(b.start)].filter(Boolean).join(', ');
/** "19:30" on the clock where the event is. */
export const nowThere = (tz: string, at = Date.now()) => { try { return new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }); } catch { return new Date(at).toTimeString().slice(0, 5); } };
export const dayThere = (tz: string, at = Date.now()) => { try { return new Date(at).toLocaleDateString('en-CA', { timeZone: tz }); } catch { return new Date(at).toISOString().slice(0, 10); } };
export const REPLIES: Record<Reply, string> = { yes: 'Coming', maybe: 'Maybe', no: 'Can’t make it', waiting: 'No answer yet' };
