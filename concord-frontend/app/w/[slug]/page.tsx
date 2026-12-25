import type { Metadata } from 'next';
import SharedWorkout from '@/components/fitness/platform/SharedWorkout';
import { many, type SharedWorkoutPage } from '@/components/fitness/platform/say';
import { dtuBackendBase } from '@/lib/dtu/public-fetch';

type Props = { params: Promise<{ slug: string }> };
async function look(slug: string): Promise<SharedWorkoutPage | null | undefined> {
  try { const r = await fetch(`${dtuBackendBase()}/api/public-share/workout/${encodeURIComponent(slug)}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }); return r.ok ? (await r.json()).result.workout : r.status === 404 ? null : undefined; } catch { return undefined; }
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params, w = await look(slug); if (!w) return { title: 'A workout', robots: { index: false } };
  const description = `${many(w.lifts.length, 'exercise')}${w.by ? ` from ${w.by}` : ''}: ${w.lifts.slice(0, 4).map((l) => l.name).join(', ')}`, images = [`/w/${slug}/card.png`];
  return { title: w.name, description, robots: { index: false }, openGraph: { title: w.name, description, type: 'website', images }, twitter: { card: 'summary_large_image', title: w.name, description, images } };
}
export default async function Page({ params }: Props) { const { slug } = await params; return <SharedWorkout slug={slug} w={await look(slug)} />; }
