'use client';

import { useParams } from 'next/navigation';
import SharedSoundView from '@/components/share/SharedSoundView';

export default function Page() {
  const params = useParams<{ token: string }>();
  return <SharedSoundView token={(params?.token as string) || ''} />;
}
