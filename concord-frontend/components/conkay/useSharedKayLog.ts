'use client';

import { useCallback, useEffect, useRef } from 'react';
import { lensRun } from '@/lib/api/client';

/** What the saved conversation keeps of a message (engineering.workspaceLog-*). */
interface StoredMessage { id: string; role: 'user' | 'assistant'; text: string; at?: string }
interface PopupMessage { id: string; role: 'user' | 'assistant'; content: string }

/**
 * Kay in the pop-up and Kay on the ConKay page are one conversation: the
 * pop-up opens on the account's saved one and adds to it. Each message is saved
 * once, after it is final. Signed out, or when the saved one can't be read,
 * the pop-up works on its own and saves nothing.
 */
export function useSharedKayLog<M extends PopupMessage>({ open, running, messages, setMessages }: {
  open: boolean; running: boolean; messages: M[]; setMessages: (update: (prev: M[]) => M[]) => void;
}) {
  const saved = useRef(new Set<string>());
  const readable = useRef(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void lensRun<{ messages: StoredMessage[] }>({ domain: 'engineering', action: 'workspaceLog-get', input: {}, background: true }).then((r) => {
      const log = r?.data?.result?.messages;
      if (!live || !r.data.ok || !Array.isArray(log)) return;
      readable.current = true;
      for (const m of log) saved.current.add(m.id);
      setMessages((prev) => {
        const mine = new Map(prev.map((m) => [m.id, m]));
        const known = new Set(log.map((m) => m.id));
        // A message this pop-up wrote keeps its pictures and models; the saved copy is text only.
        return [...log.map((m) => mine.get(m.id) ?? ({ id: m.id, role: m.role, content: m.text } as M)), ...prev.filter((m) => !known.has(m.id))];
      });
    }).catch(() => { /* unreadable: carry on unsaved */ });
    return () => { live = false; };
  }, [open, setMessages]);

  const save = useCallback(() => {
    const fresh = messages.filter((m) => m.content.trim() && !saved.current.has(m.id)).slice(0, 20);
    if (!readable.current || !fresh.length) return;
    for (const m of fresh) saved.current.add(m.id);
    const at = new Date().toISOString();
    const undo = () => { for (const m of fresh) saved.current.delete(m.id); };
    void lensRun({ domain: 'engineering', action: 'workspaceLog-append', background: true, input: { messages: fresh.map((m) => ({ id: m.id, role: m.role, text: m.content, at })) } })
      .then((r) => { if (!r?.data?.ok) undo(); }).catch(undo);
  }, [messages]);
  useEffect(() => { if (!running) save(); }, [running, save]);
}
