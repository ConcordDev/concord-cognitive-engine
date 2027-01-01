'use client';
import { useEffect, useRef, useState } from 'react';
import { HEARD, macKay, spokenAnswer } from '@/lib/mac-kay';
import type { WsMessage } from './useWorkshopController';

/**
 * The Workshop's side of the owner's Mac app. Words the app heard are sent as
 * if typed, and each answer to them goes back to be said out loud. Only what
 * was asked by voice is spoken. The app waits for the mark below, which shows
 * only once the saved conversation is back (`ready`), so words aren't lost.
 * In a browser this does nothing.
 */
export function MacEars({ messages, busy, ready, send }: { messages: WsMessage[]; busy: boolean; ready: boolean; send: (text: string) => void }) {
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(!!macKay()), []);
  const latest = useRef({ messages, send });
  useEffect(() => { latest.current = { messages, send }; }, [messages, send]);
  /** Messages that were here before the words, or have been said. Null when nothing asked by voice is open. */
  const known = useRef<Set<string> | null>(null);
  const answered = useRef(false);

  useEffect(() => {
    if (!mac || !ready) return;
    const heard = (e: Event) => {
      const words = String((e as CustomEvent<{ text?: string }>).detail?.text || '').trim().slice(0, 2000);
      if (!words) return;
      known.current ??= new Set(latest.current.messages.filter((m) => !m.pending).map((m) => m.id));
      answered.current = false;
      latest.current.send(words);
    };
    window.addEventListener(HEARD, heard);
    return () => window.removeEventListener(HEARD, heard);
  }, [mac, ready]);

  useEffect(() => {
    const seen = known.current;
    if (!seen) return;
    for (const m of messages) {
      if (m.role !== 'assistant' || m.pending || seen.has(m.id) || !m.text.trim()) continue;
      seen.add(m.id);
      answered.current = true;
      macKay()?.postMessage({ say: spokenAnswer(m.text) });
    }
    // All of it is answered: what is typed next is not read out.
    if (answered.current && !busy && !messages.some((m) => m.pending || (m.queued && !m.cancelled))) known.current = null;
  }, [messages, busy]);

  return mac && ready ? <span hidden data-kay-listens /> : null;
}
