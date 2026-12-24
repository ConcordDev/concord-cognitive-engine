import { shareCard } from '@/lib/shell/share-card';

export const runtime = 'nodejs';

/** The picture for a shared link to Concord itself. */
export const GET = () => shareCard();
