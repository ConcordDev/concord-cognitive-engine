import type { Metadata } from 'next';
import DoorPage from '@/components/events/box/DoorPage';

export const metadata: Metadata = { title: 'The door', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function Page() { return <DoorPage />; }
