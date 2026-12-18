'use client';

/**
 * InboxPanel — Concord DM inbox (Gmail/Slack idiom).
 * Extracted from lenses/message/page.tsx during lens consolidation.
 * Wires /api/social/dm/* + sent-message artifacts. Preserve all macros.
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { Virtuoso } from 'react-virtuoso';
import { RecipientSearchInput } from '@/components/message/RecipientSearchInput';
import { SafetyBar, MESSAGES_PRIVACY_LINE } from '@/components/message/SafetyBar';
import { MessageRequests } from '@/components/message/MessageRequests';
import { ThreadLabelBar } from '@/components/message/ThreadLabelBar';
import { InboxShell, type InboxThread } from '@/components/message/InboxShell';
import { api } from '@/lib/api/client';
import { useArtifacts, useCreateArtifact } from '@/lib/hooks/use-lens-artifacts';
import { Skeleton, EmptyState, ErrorState } from '@/components/ui';
import { ds } from '@/lib/design-system';
import { Loader2, Send, MailPlus } from 'lucide-react';
import { useLensCommand } from '@/hooks/useLensCommand';

interface Conversation {
  id: string;
  participantIds?: string[];
  otherUserId?: string;
  otherDisplayName?: string;
  lastMessage?: { content?: string; at?: string | number };
  unreadCount?: number;
  starred?: boolean;
}

interface Message {
  id: string;
  fromUserId: string;
  content: string;
  createdAt?: string | number;
  read?: boolean;
}

export const MESSAGE_COMPOSE_EVENT = 'message:compose';
let messageComposePending = false;

/** Open the composer, even when the inbox panel is not mounted yet —
 *  the page's 'New message' button switches views first, and a bare
 *  event dispatched before this panel mounts is lost (FIX-message-001).
 *  Same pending-flag shape as feed's requestFeedCompose. */
export function requestMessageCompose() {
  messageComposePending = true;
  window.dispatchEvent(new CustomEvent(MESSAGE_COMPOSE_EVENT));
}

/** One plain sentence for a refused send, never a raw code. */
export function plainSendError(raw?: string | null): string {
  const t = String(raw || '').toLowerCase().replace(/_/g, ' ');
  if (!t) return 'That did not send. Try again.';
  if (t.includes('yourself')) return "You can't message yourself. Pick someone else.";
  if (t.includes('block')) return "You can't message this person.";
  if (t.includes('not found') || t.includes('no such user')) return "We couldn't find that person.";
  if (t.includes('rate') || t.includes('too many')) return 'Slow down a little, then try again.';
  return 'That did not send. Try again.';
}

export function InboxPanel() {
  const [activeLabelId, setActiveLabelId] = useState('inbox');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingConvos, setLoadingConvos] = useState(false);
  const [convoError, setConvoError] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [composing, setComposing] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [replying, setReplying] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  const sentLog = useArtifacts<{ to: string; at: string }>('message', { type: 'sent-message', limit: 5 });
  const recordSent = useCreateArtifact<{ to: string; at: string }>('message');

  const refreshConversations = useCallback(async () => {
    setLoadingConvos(true);
    setConvoError(null);
    try {
      const r = await api.get('/api/social/dm/conversations');
      const list = (r.data?.conversations ?? r.data ?? []) as Conversation[];
      setConversations(Array.isArray(list) ? list : []);
    } catch (e: unknown) {
      type AxiosLike = { response?: { data?: { error?: string } }; message?: string };
      const ax = e as AxiosLike;
      setConversations([]);
      setConvoError(ax.response?.data?.error ?? ax.message ?? 'Could not load conversations.');
    } finally {
      setLoadingConvos(false);
    }
  }, []);

  const loadMessages = useCallback(async (conversationId: string) => {
    setLoadingMessages(true);
    try {
      const r = await api.get(`/api/social/dm/${encodeURIComponent(conversationId)}`);
      const list = (r.data?.messages ?? r.data?.items ?? r.data ?? []) as Message[];
      setMessages(Array.isArray(list) ? list : []);
      api.post(`/api/social/dm/${encodeURIComponent(conversationId)}/read`).catch(() => {});
    } catch {
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => { refreshConversations(); }, [refreshConversations]);
  useEffect(() => {
    if (activeConversationId) loadMessages(activeConversationId);
  }, [activeConversationId, loadMessages]);

  async function sendMessage() {
    setSendError(null);
    if (!composeTo.trim() || !composeBody.trim()) {
      setSendError('Recipient + body required.');
      return;
    }
    setSending(true);
    try {
      const r = await api.post('/api/social/dm', {
        toUserId: composeTo.trim(),
        content: composeBody.trim(),
      }, { inlineError: true });
      if (r.data?.ok === false) {
        setSendError(plainSendError(r.data?.error));
      } else {
        recordSent.mutate({
          type: 'sent-message',
          title: `to ${composeTo.trim()}`,
          data: { to: composeTo.trim(), at: new Date().toISOString() },
          meta: { tags: ['message', 'dm'], status: 'completed', visibility: 'private' },
        });
        setComposeTo(''); setComposeBody('');
        setComposing(false);
        refreshConversations();
      }
    } catch (e: unknown) {
      type AxiosLike = { response?: { data?: { error?: string } }; message?: string };
      const ax = e as AxiosLike;
      setSendError(plainSendError(ax.response?.data?.error ?? ax.message));
    } finally {
      setSending(false);
    }
  }

  const sendReply = useCallback(async () => {
    setReplyError(null);
    const conv = conversations.find((c) => c.id === activeConversationId);
    const to = conv?.otherUserId
      ?? (conv?.participantIds || []).find((id) => id);
    const body = replyBody.trim();
    if (!to || !body) {
      setReplyError(!to ? 'No recipient resolved for this thread.' : 'Body required.');
      return;
    }
    setReplying(true);
    try {
      const r = await api.post('/api/social/dm', {
        toUserId: to,
        content: body,
        conversationId: activeConversationId ?? undefined,
      }, { inlineError: true });
      if (r.data?.ok === false) {
        setReplyError(plainSendError(r.data?.error));
      } else {
        recordSent.mutate({
          type: 'sent-message',
          title: `to ${to}`,
          data: { to, at: new Date().toISOString() },
          meta: { tags: ['message', 'dm', 'reply'], status: 'completed', visibility: 'private' },
        });
        setReplyBody('');
        if (activeConversationId) loadMessages(activeConversationId);
        refreshConversations();
      }
    } catch (e: unknown) {
      type AxiosLike = { response?: { data?: { error?: string } }; message?: string };
      const ax = e as AxiosLike;
      setReplyError(plainSendError(ax.response?.data?.error ?? ax.message));
    } finally {
      setReplying(false);
    }
  }, [activeConversationId, conversations, replyBody, recordSent, loadMessages, refreshConversations]);

  const renderMessageItem = useCallback((_index: number, m: Message) => (
    <div
      key={m.id}
      className="border border-lattice-border rounded-lg p-3 sm:p-5 bg-lattice-surface mb-2"
    >
      <div className="text-xs font-mono text-gray-400 mb-1">{m.fromUserId}</div>
      <div className="text-sm text-gray-200 whitespace-pre-wrap">{m.content}</div>
      {m.createdAt && (
        <div className="text-[10px] font-mono tabular-nums text-gray-400 mt-1">
          {typeof m.createdAt === 'number'
            ? new Date(m.createdAt).toLocaleString()
            : new Date(m.createdAt).toLocaleString()}
        </div>
      )}
    </div>
  ), []);

  const focusReply = useCallback(() => {
    if (!activeConversationId) return;
    requestAnimationFrame(() => (document.getElementById('msg-reply-textarea') as HTMLTextAreaElement | null)?.focus());
  }, [activeConversationId]);

  const forwardThread = useCallback((thread: InboxThread) => {
    setComposeTo('');
    setComposeBody(
      `\n\n---------- Forwarded message ----------\nFrom: ${thread.from}\nSubject: ${thread.subject}\n\n${thread.snippet}`
    );
    setComposing(true);
  }, []);

  useEffect(() => {
    const open = () => { messageComposePending = false; setComposing(true); };
    if (messageComposePending) open();
    window.addEventListener(MESSAGE_COMPOSE_EVENT, open);
    return () => window.removeEventListener(MESSAGE_COMPOSE_EVENT, open);
  }, []);

  // FIX-message-007: Escape did nothing in the composer — it stayed
  // open with focus in the body, and Cancel was the only way out.
  // Escape now does exactly what Cancel does: close the composer,
  // clear any send error, and KEEP the draft (composeTo/composeBody
  // are untouched, so reopening the composer shows the text again) —
  // the ticket's "Esc closes, with draft kept" branch.
  useEffect(() => {
    if (!composing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setComposing(false); setSendError(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [composing]);

  useLensCommand(
    [
      { id: 'goto-inbox',   keys: 'g i', description: 'Inbox',   category: 'navigation', action: () => setActiveLabelId('inbox') },
      { id: 'goto-starred', keys: 'g s', description: 'Starred', category: 'navigation', action: () => setActiveLabelId('starred') },
      { id: 'goto-sent',    keys: 'g t', description: 'Sent',    category: 'navigation', action: () => setActiveLabelId('sent') },
      { id: 'compose',      keys: 'c',   description: 'Compose', category: 'actions',    action: () => setComposing(true) },
      { id: 'reply',        keys: 'r',   description: 'Reply to thread', category: 'actions', action: focusReply },
    ],
    { lensId: 'message' }
  );

  const allThreads: InboxThread[] = useMemo(() => {
    return conversations.map((c) => ({
      id: c.id,
      from: c.otherDisplayName ?? c.otherUserId ?? 'Unknown',
      subject: c.lastMessage?.content?.slice(0, 80) ?? '(no recent message)',
      snippet: c.lastMessage?.content ?? '',
      timestamp: c.lastMessage?.at
        ? (typeof c.lastMessage.at === 'number'
          ? new Date(c.lastMessage.at).toISOString()
          : new Date(c.lastMessage.at).toISOString())
        : new Date().toISOString(),
      unread: (c.unreadCount ?? 0) > 0,
      starred: !!c.starred,
      labels: ['inbox'],
    }));
  }, [conversations]);

  const threads: InboxThread[] = useMemo(() => {
    if (activeLabelId === 'starred') return allThreads.filter((t) => t.starred);
    if (activeLabelId === 'sent')    return [];
    if (activeLabelId === 'archive' || activeLabelId === 'trash') return [];
    return allThreads;
  }, [allThreads, activeLabelId]);

  const activeThread = threads.find((t) => t.id === activeConversationId);
  const activeOtherUserId = conversations.find((c) => c.id === activeConversationId)?.otherUserId;

  return (
    <div className="h-[calc(100vh-10rem)]">
      <InboxShell
        banner={<MessageRequests onChanged={refreshConversations} />}
        emptyNote={<p className="max-w-prose text-xs text-gray-500 not-italic" data-testid="privacy-line">{MESSAGES_PRIVACY_LINE}</p>}
        labels={[
          { id: 'inbox',   label: 'Inbox',   count: threads.filter((t) => t.unread).length, icon: 'inbox' },
          { id: 'starred', label: 'Starred', count: threads.filter((t) => t.starred).length, icon: 'starred' },
          { id: 'snoozed', label: 'Snoozed', icon: 'snoozed' },
          { id: 'sent',    label: 'Sent',    count: sentLog.data?.artifacts?.length ?? 0, icon: 'sent' },
          { id: 'archive', label: 'Archive', icon: 'archive' },
          { id: 'trash',   label: 'Trash',   icon: 'trash' },
        ]}
        activeLabelId={activeLabelId}
        threads={threads}
        activeThreadId={activeConversationId ?? undefined}
        onSelectLabel={(label) => setActiveLabelId(label.id)}
        onSelectThread={(t) => setActiveConversationId(t.id)}
        onReply={focusReply}
        onForward={forwardThread}
        showChildrenWithoutThread={composing}
      >
        {composing ? (
          <article className="space-y-3">
            <h1 className="text-xl font-semibold text-white">New message</h1>
            <RecipientSearchInput value={composeTo} onChange={setComposeTo} />
            <textarea
              aria-label="Message body"
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              rows={6}
              placeholder="Body…"
              className={`${ds.textarea} text-sm`}
            />
            {sendError && <p role="alert" className="text-xs text-red-400">{sendError}</p>}
            <div className="flex items-center gap-2">
              <button
                onClick={sendMessage}
                disabled={sending}
                className={`${ds.btnPrimary} px-3 py-1.5 text-xs inline-flex items-center gap-1`}
              >
                {sending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                Send
              </button>
              <button
                onClick={() => { setComposing(false); setSendError(null); }}
                className={`${ds.btnSecondary} px-3 py-1.5 text-xs`}
              >
                Cancel
              </button>
            </div>
          </article>
        ) : loadingMessages ? (
          <div className="space-y-3 not-prose" aria-busy="true">
            <Skeleton variant="line" width="40%" height="1.25rem" />
            <Skeleton variant="block" height="4rem" />
            <Skeleton variant="block" height="4rem" className="w-3/4" />
            <Skeleton variant="block" height="4rem" />
          </div>
        ) : activeThread ? (
          <article className="prose dark:prose-invert max-w-none">
            <header className="mb-4 not-prose">
              <h1 className="text-xl font-semibold text-white">{activeThread.subject}</h1>
              <div className="text-sm text-gray-400 mt-1">
                From <span className="text-gray-300">{activeThread.from}</span>
                {' · '}
                <span className="font-mono tabular-nums text-gray-400">{new Date(activeThread.timestamp).toLocaleString()}</span>
              </div>
              <ThreadLabelBar threadId={activeThread.id} className="mt-2" />
              {activeOtherUserId && (
                <SafetyBar userId={activeOtherUserId} name={activeThread.from} onBlocked={() => { setActiveConversationId(null); void refreshConversations(); }} />
              )}
            </header>
            {messages.length === 0 ? (
              <p className="text-gray-300">{activeThread.snippet}</p>
            ) : (
              <div className="not-prose">
                <Virtuoso
                  data={messages}
                  style={{ height: 'min(60vh, 640px)' }}
                  followOutput="smooth"
                  initialTopMostItemIndex={messages.length - 1}
                  itemContent={renderMessageItem}
                />
              </div>
            )}

            <div className="mt-4 not-prose border-t border-lattice-border pt-4">
              <div className="text-xs text-gray-400 mb-2 flex items-center justify-between">
                <span>
                  Replying to <span className="text-gray-300 font-medium">{activeThread.from}</span>
                </span>
                <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-lattice-elevated border border-lattice-border text-gray-400">⌘⏎ send</kbd>
              </div>
              <textarea
                id="msg-reply-textarea"
                aria-label="Reply body"
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendReply(); } }}
                rows={3}
                placeholder="Write a reply…"
                disabled={replying}
                className={`${ds.textarea} text-sm`}
              />
              {replyError && <p className="text-xs text-red-400 mt-1">{replyError}</p>}
              <div className="flex items-center gap-2 mt-2">
                <button
                  onClick={sendReply}
                  disabled={replying || !replyBody.trim()}
                  className={`${ds.btnPrimary} px-3 py-1.5 text-xs inline-flex items-center gap-1`}
                >
                  {replying ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                  {replying ? 'Sending…' : 'Reply'}
                </button>
                {replyBody && (
                  <button
                    onClick={() => { setReplyBody(''); setReplyError(null); }}
                    disabled={replying}
                    className="px-3 py-1.5 text-xs text-gray-400 hover:text-white transition-colors"
                  >
                    Discard
                  </button>
                )}
              </div>
            </div>
          </article>
        ) : loadingConvos ? (
          <div className="not-prose divide-y divide-lattice-border/60" aria-busy="true">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="py-2.5 space-y-1.5">
                <div className="flex items-center gap-2">
                  <Skeleton variant="line" width="35%" height="0.9rem" />
                  <Skeleton variant="line" width="3rem" height="0.7rem" className="ml-auto" />
                </div>
                <Skeleton variant="line" width="70%" height="0.9rem" />
                <Skeleton variant="line" width="55%" height="0.75rem" />
              </div>
            ))}
          </div>
        ) : convoError ? (
          <ErrorState
            message={convoError}
            title="Couldn't load conversations."
            onRetry={refreshConversations}
            retrying={loadingConvos}
          />
        ) : conversations.length === 0 ? (
          <EmptyState
            icon={<MailPlus className="h-5 w-5" />}
            title="No messages yet."
            description="Your direct messages will show up here. Start a conversation to begin."
            action={{ label: 'Compose', onClick: () => setComposing(true) }}
          />
        ) : (
          <p className="text-sm text-gray-400">Select a conversation from the inbox.</p>
        )}

      </InboxShell>
    </div>
  );
}
