import type { Metadata } from 'next';
import DownloadPage from '@/components/download/DownloadPage';
import { validateReturnTo } from '@/lib/return-to';

export const metadata: Metadata = {
  title: 'Download Concord',
  description:
    'Install the Concord progressive web app on iPhone, iPad, Mac, Windows, Linux, or Android, or continue in the browser.',
  appleWebApp: {
    capable: true,
    title: 'Concord',
    statusBarStyle: 'black-translucent',
  },
};

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function Page({ searchParams }: Props) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const rawPair = Array.isArray(params.pair) ? params.pair[0] : params.pair;
  const pairCode = typeof rawPair === 'string' && rawPair.length <= 24 ? rawPair : '';
  return <DownloadPage nextPath={validateReturnTo(rawNext)} pairCode={pairCode} />;
}
