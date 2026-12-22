/**
 * Streamed Ask: POST /api/concord-code/ask/stream (server/routes/concord-code.js).
 * The answer arrives as the model writes it. The server sends
 *   context { contextFiles }   delta { text }   done { ok, result | error, message }
 * and `done` is the same result the non-streaming code.codebase-chat returns.
 *
 * When the route is off (404, CONCORD_CODE_ASK_STREAM unset) or answers with
 * anything but an event stream, this returns { streamed: false } and the
 * caller uses the non-streaming Ask. Only a request that never reached the
 * server falls back; once a stream has started, its end is reported as it is.
 */

import { csrfFetch } from '@/lib/api/csrf-fetch';

export interface AskLink { label: string; href: string }
export interface AskNotice { provider?: string; message: string; action?: AskLink }
export type AskDone =
  | { ok: true; result: { reply: string; contextFiles?: string[]; byoHint?: AskNotice } }
  | { ok: false; error: string; message: string; byoLimit?: AskNotice };

export interface AskInput { projectId: string; message: string; history?: { role: string; content: string }[]; mentionedFiles?: string[] }
export interface AskHandlers { onContext?: (c: { contextFiles?: string[] }) => void; onDelta?: (text: string) => void; signal?: AbortSignal }

export const ASK_STREAM_URL = '/api/concord-code/ask/stream';

/** A link the server sent, kept only when it stays inside this app. */
export function safeLink(a: unknown): AskLink | undefined {
  if (!a || typeof a !== 'object') return undefined;
  const { label, href } = a as { label?: unknown; href?: unknown };
  if (typeof label !== 'string' || typeof href !== 'string') return undefined;
  if (!href.startsWith('/') || href.startsWith('//')) return undefined;
  return { label, href };
}

function readDone(raw: unknown): AskDone {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (d.ok === true && d.result && typeof d.result === 'object') {
    const r = d.result as Record<string, unknown>;
    const hint = r.byoHint && typeof r.byoHint === 'object' ? (r.byoHint as Record<string, unknown>) : null;
    return {
      ok: true,
      result: {
        reply: typeof r.reply === 'string' ? r.reply : '',
        contextFiles: Array.isArray(r.contextFiles) ? r.contextFiles.map(String) : undefined,
        ...(hint && typeof hint.message === 'string' ? { byoHint: { message: hint.message, action: safeLink(hint.action) } } : {}),
      },
    };
  }
  const lim = d.byoLimit && typeof d.byoLimit === 'object' ? (d.byoLimit as Record<string, unknown>) : null;
  return {
    ok: false,
    error: typeof d.error === 'string' ? d.error : 'failed',
    message: typeof d.message === 'string' && d.message ? d.message : typeof d.error === 'string' ? d.error.replace(/_/g, ' ') : 'The answer failed.',
    ...(lim && typeof lim.message === 'string' ? { byoLimit: { message: lim.message, action: safeLink(lim.action) } } : {}),
  };
}

export async function askStream(
  input: AskInput,
  h: AskHandlers = {},
  fetchImpl: typeof fetch = csrfFetch as typeof fetch,
): Promise<{ streamed: false } | { streamed: true; done: AskDone }> {
  let res: Response;
  try {
    res = await fetchImpl(ASK_STREAM_URL, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(input),
      signal: h.signal,
    });
  } catch {
    if (h.signal?.aborted) return { streamed: true, done: { ok: false, error: 'cancelled', message: 'Stopped.' } };
    return { streamed: false };
  }
  if (res.status !== 200 || !/text\/event-stream/.test(res.headers.get('content-type') || '') || !res.body) return { streamed: false };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let done: AskDone | null = null;
  const handle = (block: string) => {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (!data.length) return; // a keep-alive comment
    let payload: unknown;
    try { payload = JSON.parse(data.join('\n')); } catch { return; }
    const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
    if (event === 'delta' && typeof p.text === 'string') h.onDelta?.(p.text);
    else if (event === 'context') h.onContext?.({ contextFiles: Array.isArray(p.contextFiles) ? p.contextFiles.map(String) : undefined });
    else if (event === 'done') done = readDone(payload);
  };
  try {
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        handle(buf.slice(0, i));
        buf = buf.slice(i + 2);
      }
    }
    if (buf.trim()) handle(buf);
  } catch {
    if (h.signal?.aborted) return { streamed: true, done: { ok: false, error: 'cancelled', message: 'Stopped.' } };
    return { streamed: true, done: done ?? { ok: false, error: 'stream_broken', message: 'The connection dropped before the answer finished.' } };
  }
  return { streamed: true, done: done ?? { ok: false, error: 'stream_ended', message: 'The connection closed before the answer finished.' } };
}
