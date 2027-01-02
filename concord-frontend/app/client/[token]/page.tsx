'use client';

import { useParams } from 'next/navigation';
import { ClientPage } from '@/components/client-page/ClientPage';

export default function Page() {
  const params = useParams<{ token: string }>();
  return <ClientPage token={String(params?.token || '')} />;
}
