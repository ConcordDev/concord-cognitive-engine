/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * PersistentChatRail — the conversations it has to get right: a reply over the
 * socket, a reply over HTTP, a failed reply, the two questions the server can
 * ask back, and the free-AI meter above the input.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({
  listeners: {} as Record<string, Array<(d: unknown) => void>>,
  connected: false,
  emit: vi.fn(),
  post: vi.fn(),
  toast: vi.fn(),
}));
const on = vi.hoisted(() => (e: string, cb: (d: unknown) => void) => { (h.listeners[e] ||= []).push(cb); });
const off = vi.hoisted(() => (e: string, cb: (d: unknown) => void) => { h.listeners[e] = (h.listeners[e] || []).filter((f) => f !== cb); });

vi.mock('@/hooks/useSocket', () => ({ useSocket: () => ({ on, off, emit: h.emit, isConnected: h.connected }) }));
vi.mock('@/hooks/useSessionId', () => ({ useSessionId: () => 's-1', resetSessionId: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post: h.post, get: vi.fn(async () => ({ data: {} })) } }));
vi.mock('@/lib/guest', () => ({ useGuest: () => false, useGuestAction: () => vi.fn(), useRestoredDraft: () => null }));
vi.mock('@/hooks/useConversationMemory', () => {
  const memory = { stats: null, isCompressing: false, forceCompress: vi.fn(), refreshStats: vi.fn() };
  return { useConversationMemory: () => memory };
});
vi.mock('@/components/chat/useCrossLensMemory', () => {
  const memory = { trail: [], totalLensCount: 1, memoryPreserved: true, recordMessage: vi.fn(), toggleMemoryPreserved: vi.fn(), clearTrail: vi.fn() };
  return { useCrossLensMemory: () => memory };
});
vi.mock('@/components/chat/useChatProactive', () => {
  const proactive = { proactiveMessages: [], resetIdleTimer: vi.fn(), addDTUNotification: vi.fn(), dismissProactive: vi.fn(), dismissAll: vi.fn() };
  return { useChatProactive: () => proactive };
});
vi.mock('@/components/sovereignty/SovereigntyPrompt', () => ({
  SovereigntyPrompt: (p: Record<string, unknown>) => {
    const answer = Object.values(p).find((v) => typeof v === 'function') as (c: string, r: boolean) => void;
    return <button onClick={() => answer('sync_temp', false)}>use global knowledge</button>;
  },
}));
vi.mock('@/components/pipeline/PipelineProgress', () => ({
  PipelineProgress: ({ executionId, onComplete }: { executionId: string; onComplete: () => void }) => (
    <button onClick={onComplete}>finish {executionId}</button>
  ),
}));

import { PersistentChatRail } from '@/components/chat/PersistentChatRail';
import { useUIStore } from '@/store/ui';

const fire = (event: string, data: unknown) => act(() => { (h.listeners[event] || []).forEach((cb) => cb(data)); });
const navigate = vi.fn();
const show = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <PersistentChatRail currentLens="healthcare" onToggle={vi.fn()} onLensNavigate={navigate} />
  </QueryClientProvider>,
);
function say(text: string) {
  const box = document.querySelector('textarea') as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
beforeEach(() => {
  h.listeners = {};
  h.connected = false;
  for (const f of [h.emit, h.post, h.toast, navigate]) f.mockReset();
  h.post.mockResolvedValue({ data: {} });
  useUIStore.setState({ addToast: h.toast });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('over the socket', () => {
  it('sends the message once and shows each stage, then the reply', async () => {
    h.connected = true;
    show();
    say('what is a dtu');
    expect(h.emit).toHaveBeenCalledWith('chat:message', { sessionId: 's-1', prompt: 'what is a dtu', lens: 'healthcare' });
    expect(h.post).not.toHaveBeenCalled();
    expect(screen.getByText('Thinking')).toBeInTheDocument();

    fire('chat:status', { sessionId: 's-1', status: 'queued', queue: { position: 3, estimatedWaitMs: 4000 } });
    expect(screen.getByText(/You're #3 in queue/)).toHaveTextContent('~4s wait');
    fire('chat:status', { sessionId: 's-1', status: 'searching' });
    expect(screen.getByText('Searching the web...')).toBeInTheDocument();
    fire('chat:web_results', { sessionId: 's-1', results: [{ title: 'A page', source: 'example.org', snippet: '' }] });
    expect(screen.getByText('example.org: A page')).toBeInTheDocument();
    fire('chat:token', { sessionId: 's-1', token: 'A small ' });
    fire('chat:token', { sessionId: 's-1', token: 'record' });
    expect(screen.getByText(/A small record/)).toBeInTheDocument();
    fire('chat:tool_result', { sessionId: 's-1', tool: 'search', ok: false, result: 'nothing found' });
    expect(screen.getByText(/search: Error: nothing found/)).toBeInTheDocument();

    fire('chat:complete', {
      sessionId: 's-1', response: 'Short.', dtuCount: 2,
      dtuSources: [{ id: 'd1', title: 'First note', tier: 'mega', score: 0.8, sources: { queryMatch: true } }],
      lensRecommendation: { domain: 'fitness', reason: 'x', confidence: 1, suggestedAction: 'meal-plan' },
    });
    expect(screen.getByText('Short.')).toBeInTheDocument();
    expect(screen.queryByText(/A small record/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('1 DTU source used'));
    expect(screen.getByText('First note')).toBeInTheDocument();
    expect(screen.getByText('80%')).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Open fitness lens/));
    expect(navigate).toHaveBeenCalledWith('fitness');
  });

  it("ignores another conversation's reply", () => {
    h.connected = true;
    show();
    fire('chat:complete', { sessionId: 'someone-else', response: 'not for you' });
    expect(screen.queryByText('not for you')).not.toBeInTheDocument();
  });
});

describe('over HTTP', () => {
  it('shows the reply, and the error when there is none', async () => {
    h.post.mockResolvedValueOnce({ data: { response: 'Hello.' } });
    show();
    say('hi');
    expect(await screen.findByText('Hello.')).toBeInTheDocument();
    h.post.mockRejectedValueOnce(new Error('server is down'));
    say('again');
    expect(await screen.findByText('Error: server is down')).toBeInTheDocument();
    expect(screen.queryByText('Thinking')).not.toBeInTheDocument();
  });

  it('does not send an empty message', () => {
    show();
    say('   ');
    expect(h.post).not.toHaveBeenCalled();
  });

  it('asks before using global knowledge, then answers the original question', async () => {
    h.post.mockResolvedValueOnce({ data: { type: 'sovereignty_prompt', globalDTUIds: ['g1'] } });
    show();
    say('rare question');
    h.post.mockResolvedValueOnce({ data: { content: 'Answered with g1.' } });
    fireEvent.click(await screen.findByText('use global knowledge'));
    expect(await screen.findByText('Answered with g1.')).toBeInTheDocument();
    expect(h.post).toHaveBeenLastCalledWith('/api/chat/sovereignty-resolve', {
      sessionId: 's-1', choice: 'sync_temp', globalDTUIds: ['g1'], originalPrompt: 'rare question', lens: 'healthcare', remember: false,
    });
  });

  const PIPELINE = { type: 'pipeline_prompt', pipelineId: 'p1', description: 'New baby', message: 'Set this up?', steps: [{ lens: 'legal', action: 'name-form', order: 1 }] };

  it('runs a pipeline only after a yes, and says when it is done', async () => {
    h.post.mockResolvedValueOnce({ data: PIPELINE });
    show();
    say('we had a baby');
    expect(await screen.findByText('Set this up?')).toBeInTheDocument();
    expect(h.post).toHaveBeenCalledTimes(1);
    h.post.mockResolvedValueOnce({ data: { execution: { id: 'e7' } } });
    fireEvent.click(screen.getByText('Run pipeline'));
    fireEvent.click(await screen.findByText('finish e7'));
    expect(screen.getByText(/Pipeline complete! New baby/)).toBeInTheDocument();
  });

  it('says so when the pipeline cannot start, and Skip runs nothing', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.post.mockResolvedValueOnce({ data: PIPELINE });
    show();
    say('we had a baby');
    h.post.mockRejectedValueOnce(new Error('no'));
    fireEvent.click(await screen.findByText('Run pipeline'));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ type: 'error', message: 'Failed to run pipeline' }));
    h.post.mockResolvedValueOnce({ data: PIPELINE });
    say('once more');
    fireEvent.click(await screen.findByText('Skip'));
    expect(screen.queryByText('Set this up?')).not.toBeInTheDocument();
    expect(h.post).toHaveBeenCalledTimes(3);
    quiet.mockRestore();
  });

  it('starts a new conversation only after a confirm', async () => {
    h.post.mockResolvedValueOnce({ data: { response: 'Hello.' } });
    show();
    say('hi');
    await screen.findByText('Hello.');
    fireEvent.click(screen.getByLabelText('New conversation'));
    expect(screen.getByText('Hello.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Confirm new conversation'));
    await waitFor(() => expect(screen.queryByText('Hello.')).not.toBeInTheDocument());
  });
});

describe('free AI meter', () => {
  it('tells a person who has run out that every app still works', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      url === '/api/ai-allowance'
        ? { ok: true, status: 200, json: async () => ({ ok: true, percentLeft: 0, out: true, message: null, resetsAt: '2026-01-02T00:00:00Z', usingOwnKey: false }) }
        : { ok: false, status: 404, json: async () => ({}) }
    )));
    show();
    expect(await screen.findByTestId('ai-left-out')).toHaveTextContent('Every app still works without it.');
  });
});
