'use client';
// The signed-in person's saved bots, with a way back into each one.
import { useCallback, useEffect, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';

export interface SavedBot {
  id: string; name: string; greeting?: string; hoursText?: string; fallbackText?: string;
  faqs?: { question: string; answer: string }[]; assignees?: string[];
  channels?: Partial<Record<'telegram' | 'discord' | 'sms', { enabled?: boolean; targetId?: string }>>;
}

/** Remounted per account (key={ownerId}), so one person's list never shows for another. */
export default function YourBots({ currentId, savedCount, onOpen, onNew }: {
  currentId: string; savedCount: number; onOpen: (bot: SavedBot) => void; onNew: () => void;
}) {
  const [bots, setBots] = useState<SavedBot[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const live = useRef(true);
  const load = useCallback(async () => {
    setIsLoading(true);
    setError('');
    let found: SavedBot[] | undefined;
    try {
      const r = await lensRun('bot_builder', 'list', {});
      found = (r.data?.result as { bots?: SavedBot[] } | null)?.bots;
    } catch { /* reported below */ }
    if (!live.current) return;
    if (Array.isArray(found)) setBots(found);
    else setError('Your saved bots could not be loaded.');
    setIsLoading(false);
  }, []);
  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, [load, savedCount]);

  return (
    <section aria-label="Your bots" aria-busy={isLoading} className="space-y-2">
      <h2 className="font-semibold">Your bots</h2>
      {isLoading && bots.length === 0 && <p role="status" className="text-sm">Loading your bots…</p>}
      {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        <span>{error}</span>
        <button type="button" onClick={() => void load()} className="min-h-[44px] rounded-lg border px-4">Try again</button>
      </div>}
      {!isLoading && !error && bots.length === 0
        && <p className="text-sm text-neutral-500">None saved yet. Fill in the form and save your first one.</p>}
      {bots.length > 0 && <ul className="grid gap-2 sm:grid-cols-2">
        {bots.map((bot) => <li key={bot.id}>
          <button type="button" aria-pressed={bot.id === currentId} onClick={() => onOpen(bot)}
            className="w-full min-h-[44px] rounded-lg border px-4 py-2 text-left transition-colors hover:border-blue-600 aria-pressed:border-blue-600">
            <span className="block font-medium">{bot.name}</span>
            <span className="block text-sm text-neutral-500">
              {Object.entries(bot.channels || {}).filter(([, c]) => c?.enabled).map(([k]) => CHANNEL_NAMES[k] || k).join(', ') || 'No channels on'}
            </span>
          </button>
        </li>)}
      </ul>}
      {currentId && <button type="button" onClick={onNew} className="min-h-[44px] rounded-lg border px-4 text-sm">Start a new bot</button>}
    </section>
  );
}
const CHANNEL_NAMES: Record<string, string> = { telegram: 'Telegram', discord: 'Discord', sms: 'SMS' };
