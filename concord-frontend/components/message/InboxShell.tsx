'use client';

/**
 * InboxShell — Gmail / Front 3-pane inbox silhouette.
 *
 * Label rail + thread list + reading pane. Drop-in for /lenses/message
 * or any inbox-shaped lens. Threads carry from/subject/snippet/time
 * just like every email client; the caller renders the actual
 * reading pane via children so message body / quote chain / forward
 * controls stay caller-owned.
 *
 * The reading-pane header's Reply/Forward/Archive row used to be pure
 * scaffolding — three buttons with no onClick at all (the file used to
 * carry an explicit `@ghost-click-ok` opt-out for the dead-click
 * detector). Found during a UX-polish audit: `message/page.tsx` never
 * wired them, and one of the three (Archive) has no real backend
 * capability for DM conversations to wire to at all
 * (`/api/social/dm/*` only has send/list/get/delete-message/mark-read —
 * verified by reading `server.js`, no archive route exists). Fixed by
 * making all three **opt-in**: each only renders if the caller supplies
 * a real handler, so a lens with a genuine capability gets a genuine
 * button and a lens without one doesn't render a dead one. `message`
 * wires real Reply (focuses the existing inline reply composer) and
 * Forward (pre-fills the real compose flow with a quoted excerpt);
 * Archive is intentionally omitted there until a real backend flag
 * exists — an honest gap, not a fabricated button.
 */

import React, { useCallback } from 'react';
import { Virtuoso } from 'react-virtuoso';
import {
  Inbox, Send, Star, Archive, Trash2, Tag, Clock,
  Paperclip, Reply, Forward,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface InboxThread {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  timestamp: string;
  unread?: boolean;
  starred?: boolean;
  hasAttachment?: boolean;
  labels?: string[];
}

export interface InboxLabel {
  id: string;
  label: string;
  count?: number;
  icon?: 'inbox' | 'sent' | 'starred' | 'archive' | 'trash' | 'tag' | 'snoozed';
}

export interface InboxShellProps {
  labels: InboxLabel[];
  threads: InboxThread[];
  activeLabelId?: string;
  activeThreadId?: string;
  onSelectLabel?: (label: InboxLabel) => void;
  onSelectThread?: (thread: InboxThread) => void;
  /** Reading-pane header actions — opt-in. Omit any of these and that
   *  button doesn't render, rather than rendering a dead click target. */
  onReply?: (thread: InboxThread) => void;
  onForward?: (thread: InboxThread) => void;
  onArchive?: (thread: InboxThread) => void;
  /** Reading pane content for the selected thread. */
  children: React.ReactNode;
  /** Render the reading-pane children even with no thread selected —
   *  the compose surface lives in the children and must be reachable
   *  from a fresh inbox (FIX-message-001: with no thread selected the
   *  children never mounted, so 'New message' flipped state that had
   *  no visual effect). */
  showChildrenWithoutThread?: boolean;
  /** Sits above the thread list (message requests). */
  banner?: React.ReactNode;
  /** Small print under the empty reading pane. */
  emptyNote?: React.ReactNode;
  className?: string;
}

const LABEL_ICONS = {
  inbox: Inbox,
  sent: Send,
  starred: Star,
  archive: Archive,
  trash: Trash2,
  tag: Tag,
  snoozed: Clock,
} as const;

export function InboxShell({
  labels,
  threads,
  activeLabelId,
  activeThreadId,
  onSelectLabel,
  onSelectThread,
  onReply,
  onForward,
  onArchive,
  children,
  showChildrenWithoutThread,
  banner,
  emptyNote,
  className,
}: InboxShellProps) {
  const activeThread = threads.find((t) => t.id === activeThreadId);
  // A heavy DM user can accumulate hundreds of conversations; this list
  // used to render every <li> unconditionally into the DOM regardless of
  // scroll position. Virtualized with the same react-virtuoso already
  // proven for the chat lens's message thread (app/lenses/chat/page.tsx) —
  // reusing it here instead of adding a second windowing library.
  const renderThreadRow = useCallback(
    (_index: number, t: InboxThread) => {
      const active = t.id === activeThreadId;
      return (
        <button
          type="button"
          onClick={() => onSelectThread?.(t)}
          className={cn(
            'w-full text-left pl-3 pr-4 py-2.5 border-b border-lattice-border/60 border-l-2 transition-colors duration-100',
            'hover:bg-white/[0.03]',
            t.unread ? 'border-l-neon-blue' : 'border-l-transparent',
            active && 'bg-neon-blue/[0.06]',
          )}
        >
          <div className="flex items-baseline gap-2 mb-0.5">
            <span className={cn(
              'flex-1 truncate text-sm',
              t.unread ? 'font-semibold text-white' : 'text-gray-300'
            )}>
              {t.from}
            </span>
            {t.starred && <Star className="w-3 h-3 text-amber-400 fill-current shrink-0" />}
            {t.hasAttachment && <Paperclip className="w-3 h-3 text-gray-400 shrink-0" />}
            <span className="text-[11px] text-gray-400 font-mono tabular-nums whitespace-nowrap">
              {new Date(t.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
            </span>
          </div>
          <div className={cn(
            'truncate text-sm',
            t.unread ? 'font-medium text-gray-100' : 'text-gray-400'
          )}>
            {t.subject}
          </div>
          <div className="truncate text-xs text-gray-400 mt-0.5">{t.snippet}</div>
          {t.labels && t.labels.length > 0 && (
            <div className="mt-1 flex gap-1 flex-wrap">
              {t.labels.slice(0, 3).map((l) => (
                <span
                  key={l}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-lattice-elevated border border-lattice-border text-gray-400"
                >
                  {l}
                </span>
              ))}
            </div>
          )}
        </button>
      );
    },
    [activeThreadId, onSelectThread]
  );

  return (
    <div className={cn('flex h-full bg-lattice-void text-gray-100', className)}>
      {/* Label rail */}
      <aside className="w-56 shrink-0 border-r border-lattice-border py-3 px-2">
        <ul className="space-y-0.5">
          {labels.map((label) => {
            const Icon = label.icon ? LABEL_ICONS[label.icon] : Tag;
            const active = label.id === activeLabelId;
            return (
              <li key={label.id}>
                <button
                  type="button"
                  onClick={() => onSelectLabel?.(label)}
                  className={cn(
                    'w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-sm transition-colors duration-100',
                    active
                      ? 'bg-neon-blue/10 text-neon-blue font-medium'
                      : 'text-gray-400 hover:bg-white/5 hover:text-gray-200'
                  )}
                >
                  <Icon className="w-4 h-4 flex-shrink-0" />
                  <span className="flex-1 text-left truncate">{label.label}</span>
                  {label.count !== undefined && (
                    <span className={cn(
                      'text-[11px] font-mono tabular-nums',
                      active ? 'text-neon-blue' : 'text-gray-400'
                    )}>{label.count}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Thread list — Virtuoso owns its own scroll container, so no
          overflow-y-auto here (would fight its internal scroller). */}
      <section className="flex w-96 shrink-0 flex-col border-r border-lattice-border bg-lattice-surface">
        {banner ? <div className="shrink-0 px-3 pt-3">{banner}</div> : null}
        <div className="min-h-0 flex-1">
          <Virtuoso
            data={threads}
            style={{ height: '100%' }}
            itemContent={renderThreadRow}
          />
        </div>
      </section>

      {/* Reading pane */}
      <main className="flex-1 overflow-y-auto bg-lattice-void">
        {activeThreadId || showChildrenWithoutThread ? (
          <div className="max-w-4xl mx-auto px-8 py-6">
            {(activeThreadId && (onReply || onForward || onArchive)) && (
              <div className="flex items-center gap-2 mb-6 border-b border-lattice-border pb-3">
                {onReply && (
                  <button
                    type="button"
                    data-testid="inbox-header-reply"
                    onClick={() => activeThread && onReply(activeThread)}
                    className="inline-flex items-center gap-1 text-sm text-gray-300 px-3 py-1.5 rounded hover:bg-white/5 hover:text-white transition-colors duration-100"
                  >
                    <Reply className="w-3.5 h-3.5" /> Reply
                  </button>
                )}
                {onForward && (
                  <button
                    type="button"
                    data-testid="inbox-header-forward"
                    onClick={() => activeThread && onForward(activeThread)}
                    className="inline-flex items-center gap-1 text-sm text-gray-300 px-3 py-1.5 rounded hover:bg-white/5 hover:text-white transition-colors duration-100"
                  >
                    <Forward className="w-3.5 h-3.5" /> Forward
                  </button>
                )}
                {onArchive && (
                  <button
                    type="button"
                    data-testid="inbox-header-archive"
                    onClick={() => activeThread && onArchive(activeThread)}
                    className="inline-flex items-center gap-1 text-sm text-gray-300 px-3 py-1.5 rounded hover:bg-white/5 hover:text-white transition-colors duration-100"
                  >
                    <Archive className="w-3.5 h-3.5" /> Archive
                  </button>
                )}
              </div>
            )}
            {children}
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center gap-4 px-8 text-center text-sm text-gray-400">
            <span className="italic">Select a thread to read.</span>
            {emptyNote}
          </div>
        )}
      </main>
    </div>
  );
}

export default InboxShell;
