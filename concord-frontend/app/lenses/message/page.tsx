'use client';

/**
 * Messages: one desk for everyone you talk to. Chats (people, groups and channels
 * in a single list), Gmail, saved/search, and labels. The look is "The Pneumatic
 * Tube": frosted grey, capsule bubbles, one violet for every action.
 */

import { useEffect, useState } from 'react';
import { MessagesSquare, Wrench, Tags, Mail } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { cn } from '@/lib/utils';
import { TubeDesk } from '@/components/message/tube/TubeDesk';
import { WorkbenchPanel } from '@/components/message/WorkbenchPanel';
import { LabelManagerPanel } from '@/components/message/LabelManagerPanel';
import { MailClient } from '@/components/mail/client/MailClient';

type MessageView = 'chats' | 'workbench' | 'labels' | 'gmail';

const VIEWS: { id: MessageView; label: string; keys: string; hint: string; icon: typeof MessagesSquare }[] = [
  { id: 'chats', label: 'Chats', keys: '1', hint: 'People, groups and channels', icon: MessagesSquare },
  { id: 'workbench', label: 'Saved & search', keys: '2', hint: 'Saved · search · voice', icon: Wrench },
  { id: 'labels', label: 'Labels', keys: '3', hint: 'Label manager', icon: Tags },
  { id: 'gmail', label: 'Gmail', keys: '4', hint: 'Your Gmail inbox and player mail', icon: Mail },
];

export default function MessageLensPage() {
  useLensNav('message');
  useLensIdentity('message');
  const { isLive, lastUpdated } = useRealtimeLens('message');
  const [active, setActive] = useState<MessageView>('chats');
  const [composeSignal, setComposeSignal] = useState(0);
  // The old Mail page and the Gmail sign-in return land here with ?view=gmail.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('view') === 'gmail') setActive('gmail');
  }, []);

  useLensCommand(
    [
      ...VIEWS.map((v) => ({
        id: `view-${v.id}`,
        keys: v.keys,
        description: `${v.label} — ${v.hint}`,
        category: 'navigation' as const,
        action: () => setActive(v.id),
      })),
      { id: 'new-message', keys: 'c', description: 'New message', category: 'actions' as const, action: () => { setActive('chats'); setComposeSignal((n) => n + 1); } },
    ],
    { lensId: 'message' },
  );

  return (
    <LensShell lensId="message" asMain={false}>
      <div data-lens-theme="message" className="relative min-h-full px-3 pb-24 pt-4 sm:px-8 sm:pt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <nav className="no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="Message views">
            {VIEWS.map((v) => {
              const Icon = v.icon;
              const on = active === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setActive(v.id)}
                  aria-current={on ? 'page' : undefined}
                  title={`${v.hint} (${v.keys})`}
                  className={cn(
                     'inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-[14px] transition-colors',
                    on ? 'bg-white/10 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {v.label}
                  <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/40 sm:inline-block">{v.keys}</kbd>
                </button>
              );
            })}
          </nav>
          <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
        </div>

        {/* No exit animation: the view changes in the same frame as the tab (FIX-messages-004). */}
        {active === 'chats' && <TubeDesk composeSignal={composeSignal} />}
        {active === 'gmail' && <MailClient />}
        {active === 'workbench' && <WorkbenchPanel />}
        {active === 'labels' && <LabelManagerPanel />}

        <CrossLensRecentsPanel lensId="message" sinceDays={7} limit={6} hideWhenEmpty className="mt-6" />
      </div>
    </LensShell>
  );
}
