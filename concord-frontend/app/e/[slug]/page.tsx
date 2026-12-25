import type { Metadata } from 'next';
import PublicEvent from '@/components/events/box/PublicEvent';
import { clock, day, type Page as EventPage } from '@/components/events/box/say';
import { dtuBackendBase } from '@/lib/dtu/public-fetch';

type Props = { params: Promise<{ slug: string }> };
async function look(slug: string): Promise<EventPage | null> {
  try { const r = await fetch(`${dtuBackendBase()}/api/public-share/event/${encodeURIComponent(slug)}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }); return r.ok ? (await r.json()).result : null; } catch { return null; }
}
/** What the link looks like in a message: the event's own words and picture. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params, p = await look(slug); if (!p) return { title: 'An invitation', robots: { index: false } };
  const { event: e, design: d } = p, title = d.headline || e.name, description = [e.cancelled ? 'Called off' : [e.day && day(e.day, { weekday: 'long' }), e.start && clock(e.start)].filter(Boolean).join(', '), e.venue, d.line].filter(Boolean).join('. ');
  const image = d.photo ? `/api/public-share/event/${slug}/photo?v=${d.photo.id}` : `/e/${slug}/card.png`;
  return { title, description, robots: { index: false }, referrer: 'no-referrer', openGraph: { title, description, type: 'website', images: [{ url: image }] }, twitter: { card: 'summary_large_image', title, description, images: [image] } };
}
export default async function Page({ params }: Props) { return <PublicEvent slug={(await params).slug} />; }
