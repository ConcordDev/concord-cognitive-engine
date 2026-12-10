/**
 * Streamed Ask in the Code lens Agent pane: the answer appears as the model
 * writes it; when the server has streaming off (404) the one-shot Ask runs;
 * limit and Private-mode notices carry their in-app link.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { askStream, safeLink } from '@/components/code/proof/askStream';
import { AgentPane, type AgentApi } from '@/components/code/proof/AgentPane';
import type { ProjectState } from '@/components/code/proof/useProject';

const enc = new TextEncoder();
const sse = (events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');

/** A Response whose body is pushed by the test, piece by piece. */
function pushStream() {
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c; } });
  return {
    response: new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    push: (s: string) => ctl.enqueue(enc.encode(s)),
    close: () => ctl.close(),
  };
}

describe('askStream', () => {
  it('parses context, deltas split across chunks, and done', async () => {
    const text = sse([['context', { contextFiles: ['src/a.ts'] }], ['delta', { text: 'Hel' }], ['delta', { text: 'lo' }], ['done', { ok: true, result: { reply: 'Hello', contextFiles: ['src/a.ts'] } }]]);
    const chunks = [text.slice(0, 9), text.slice(9, 40), text.slice(40)];
    const body = new ReadableStream<Uint8Array>({ start(c) { for (const k of chunks) c.enqueue(enc.encode(k)); c.close(); } });
    const fetchImpl = vi.fn(async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }));
    const deltas: string[] = [];
    let files: string[] | undefined;
    const r = await askStream({ projectId: 'p', message: 'q' }, { onDelta: (d) => deltas.push(d), onContext: (c) => { files = c.contextFiles; } }, fetchImpl as unknown as typeof fetch);
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(files).toEqual(['src/a.ts']);
    expect(r).toEqual({ streamed: true, done: { ok: true, result: { reply: 'Hello', contextFiles: ['src/a.ts'] } } });
  });

  it('streaming off on the server (404) → not streamed, so the caller uses the one-shot Ask', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'ask_stream_off' }), { status: 404, headers: { 'Content-Type': 'application/json' } }));
    expect(await askStream({ projectId: 'p', message: 'q' }, {}, fetchImpl as unknown as typeof fetch)).toEqual({ streamed: false });
  });

  it('a stream that ends without done is reported, not treated as an answer', async () => {
    const fetchImpl = vi.fn(async () => new Response(sse([['delta', { text: 'part' }]]), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    const r = await askStream({ projectId: 'p', message: 'q' }, {}, fetchImpl as unknown as typeof fetch);
    expect(r).toEqual({ streamed: true, done: { ok: false, error: 'stream_ended', message: 'The connection closed before the answer finished.' } });
  });

  it('keeps only in-app links from the server', () => {
    expect(safeLink({ label: 'x', href: '/lenses/byo-keys' })).toEqual({ label: 'x', href: '/lenses/byo-keys' });
    expect(safeLink({ label: 'x', href: 'https://evil.example' })).toBeUndefined();
    expect(safeLink({ label: 'x', href: '//evil.example' })).toBeUndefined();
  });
});

describe('Agent pane Ask', () => {
  const realFetch = globalThis.fetch;
  const ps = { active: null, saveAll: async () => {} } as unknown as ProjectState;
  const agent = { proposals: [], add: vi.fn(), accept: vi.fn(), discard: vi.fn(), writeTests: vi.fn() } as unknown as AgentApi;
  beforeEach(() => {
    lensRun.mockReset();
    lensRun.mockImplementation(async (_d: string, action: string) => (action === 'agent-tasks-list' ? { data: { ok: true, result: { tasks: [] } } } : { data: { ok: false, error: 'unexpected' } }));
  });
  afterEach(() => { globalThis.fetch = realFetch; });

  const ask = (q: string) => {
    fireEvent.change(screen.getByTestId('pf-agent-input'), { target: { value: q } });
    fireEvent.click(screen.getByTestId('pf-agent-go'));
  };

  it('shows the answer as it streams, then the final answer with its files and the Private-mode notice', async () => {
    const s = pushStream();
    globalThis.fetch = vi.fn(async () => s.response) as unknown as typeof fetch;
    render(<AgentPane ps={ps} projectId="p1" agent={agent} onOpenProposal={() => {}} />);
    ask('What does login do?');
    await act(async () => { s.push(sse([['context', { contextFiles: ['src/auth.js'] }], ['delta', { text: 'It checks ' }]])); });
    await waitFor(() => expect(screen.getByTestId('pf-ask-streaming').textContent).toContain('It checks'));
    expect(screen.getByTestId('pf-ask-stop')).toBeTruthy();
    await act(async () => {
      s.push(sse([['delta', { text: 'the user.' }], ['done', { ok: true, result: { reply: 'It checks the user.', contextFiles: ['src/auth.js'], byoHint: { provider: 'anthropic', message: 'You have a key saved, but Private mode keeps every model call on Concord\'s brain.', action: { label: 'Change brain mode', href: '/lenses/byo-keys' } } } }]]));
      s.close();
    });
    await waitFor(() => expect(screen.queryByTestId('pf-ask-streaming')).toBeNull());
    expect(screen.getByText('It checks the user.')).toBeTruthy();
    expect(screen.getByText('src/auth.js')).toBeTruthy();
    const notice = screen.getByTestId('pf-ask-notice');
    expect(notice.textContent).toContain('Private mode keeps every model call');
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('/lenses/byo-keys');
    expect(lensRun.mock.calls.some((c) => c[1] === 'codebase-chat')).toBe(false);
  });

  it('streaming off: falls back to the one-shot Ask, and an over-limit error links to the limits', async () => {
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'agent-tasks-list') return { data: { ok: true, result: { tasks: [] } } };
      return { data: { ok: false, error: 'byo_limit', message: "You're over your cap.", byoLimit: { message: "You're over your cap.", action: { label: 'Change your limits', href: '/lenses/byo-keys' } } } };
    });
    render(<AgentPane ps={ps} projectId="p1" agent={agent} onOpenProposal={() => {}} />);
    ask('q');
    await waitFor(() => expect(screen.getByText("Could not answer: You're over your cap.")).toBeTruthy());
    expect(lensRun.mock.calls.some((c) => c[1] === 'codebase-chat')).toBe(true);
    expect(screen.getByTestId('pf-ask-notice').querySelector('a')?.getAttribute('href')).toBe('/lenses/byo-keys');
  });

  it('Stop cancels a streaming answer and says so', async () => {
    const s = pushStream();
    globalThis.fetch = vi.fn(async (_u: unknown, init?: RequestInit) => {
      init?.signal?.addEventListener('abort', () => { try { s.close(); } catch { /* closed */ } });
      return s.response;
    }) as unknown as typeof fetch;
    render(<AgentPane ps={ps} projectId="p1" agent={agent} onOpenProposal={() => {}} />);
    ask('q');
    await act(async () => { s.push(sse([['delta', { text: 'partial' }]])); });
    await waitFor(() => expect(screen.getByTestId('pf-ask-streaming').textContent).toContain('partial'));
    await act(async () => { fireEvent.click(screen.getByTestId('pf-ask-stop')); });
    await waitFor(() => expect(screen.queryByTestId('pf-ask-streaming')).toBeNull());
    expect(screen.getByText(/partial/).textContent).toMatch(/partial\s+\((Stopped\.|The connection closed before the answer finished\.)\)/);
  });
});
