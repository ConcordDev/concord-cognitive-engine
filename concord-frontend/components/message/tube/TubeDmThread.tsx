'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import { useSmartPolling } from '@/hooks/useSmartPolling';
import { plainSendError } from '@/components/message/sendErrors';
import { Runs, type Bubble } from './shared';
import { TubeComposer } from './Composer';

interface Raw { id: string; fromUserId: string; content: string; createdAt?: string | number }

export function TubeDmThread({
  conversationId, otherUserId, otherName, myId, onActivity,
}: {
  conversationId: string; otherUserId: string; otherName: string; myId?: string | null; onActivity?: () => void;
}) {
  const [server, setServer] = useState<Bubble[]>([]);
  const [pending, setPending] = useState<Bubble[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/api/social/dm/${encodeURIComponent(conversationId)}`);
      const list = (r.data?.messages ?? []) as Raw[];
      setServer(list.map((m) => ({
        id: m.id, fromId: m.fromUserId, fromName: m.fromUserId === myId ? 'You' : otherName,
        body: m.content, ts: new Date(m.createdAt ?? Date.now()).getTime(), state: 'sent' as const,
      })));
      void api.post(`/api/social/dm/${encodeURIComponent(conversationId)}/read`).catch(() => {});
    } catch { /* the next poll tries again */ } finally { setLoaded(true); }
  }, [conversationId, myId, otherName]);

  useEffect(() => { void load(); }, [load]);
  useSmartPolling(load, 4000, { enabled: true, immediate: false });
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [server.length, pending.length]);

  async function send(text: string): Promise<boolean> {
    setError(null);
    const temp: Bubble = { id: `tmp_${Date.now()}`, fromId: myId || 'me', fromName: 'You', body: text, ts: Date.now(), state: 'sending' };
    setPending((p) => [...p, temp]);
    try {
      const r = await api.post('/api/social/dm', { toUserId: otherUserId, content: text, conversationId }, { inlineError: true });
      if (r.data?.ok === false) throw new Error(r.data?.error || 'failed');
      await load();
      setPending((p) => p.filter((x) => x.id !== temp.id));
      onActivity?.();
      return true;
    } catch (e: unknown) {
      const ax = e as { response?: { data?: { error?: string } }; message?: string };
      setPending((p) => p.filter((x) => x.id !== temp.id));
      setError(plainSendError(ax.response?.data?.error ?? ax.message));
      return false;
    }
  }

  const items = [...server, ...pending];
  return (
    <>
      <div className="tube-scroll" aria-live="polite" aria-busy={!loaded}>
        <div className="tube-spacer" />
        {loaded && items.length === 0 && <p className="tube-empty">No messages yet. Say hello to {otherName}.</p>}
        <Runs items={items} myId={myId} />
        <div ref={endRef} />
      </div>
      <TubeComposer placeholder={`Message ${otherName}`} onSend={send} error={error} />
    </>
  );
}
