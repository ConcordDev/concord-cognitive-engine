import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { FounderApp } from '@/components/founder/FounderApp';
import { founderLetsIn } from '@/lib/founder/gate';

export const metadata: Metadata = { title: 'Dashboard', robots: { index: false, follow: false } };

/** The founder's private screens. Everyone else gets the same "not found" as any address that isn't there. */
export default async function FounderPage() {
  if (!(await founderLetsIn((await cookies()).toString()))) notFound();
  return <FounderApp />;
}
