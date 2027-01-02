import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AfterPayment } from '@/components/payment/AfterPayment';

export const metadata: Metadata = { title: 'Your payment', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ how: string }> }) {
  const { how } = await params;
  if (how !== 'done' && how !== 'stopped') notFound();
  return <AfterPayment how={how} />;
}
