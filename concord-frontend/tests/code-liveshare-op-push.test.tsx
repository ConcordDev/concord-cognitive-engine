import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

/**
 * #2711 follow-up: Proof's Live Share is the consumer of the server's `liveshare:op`.
 * A push for this session triggers liveshare-poll (which checks participation);
 * the push itself carries no file content. Pushes for other sessions are ignored.
 */
const calls: { action: string; input: Record<string, unknown> }[] = [];
const handlers = new Map<string, (d: unknown) => void>();
const joined: string[] = [];
const left: string[] = [];

vi.mock('@/components/code/proof/proofApi', () => ({
  ago: () => 'now',
  languageOf: () => 'javascript',
  readFiles: async () => new Map<string, string>(),
  code: async (action: string, input: Record<string, unknown> = {}) => {
    calls.push({ action, input });
    if (action === 'liveshare-join') return { ok: true, result: { session: { code: 'ABC123', name: 'S', participantCount: 2 } } };
    if (action === 'liveshare-poll') return { ok: true, result: { session: { code: 'ABC123', name: 'S', participantCount: 2 }, ops: [], nextSince: 1 } };
    return { ok: true, result: { snippets: [], snapshots: [], configs: [], catalog: [], extensions: [] } };
  },
}));
vi.mock('@/lib/realtime/socket', () => ({
  joinRoom: (r: string) => { joined.push(r); },
  leaveRoom: (r: string) => { left.push(r); },
  subscribe: (event: string, cb: (d: unknown) => void) => { handlers.set(event, cb); return () => handlers.delete(event); },
}));

import { LibraryPane } from '@/components/code/proof/LibraryPane';

afterEach(() => { cleanup(); calls.length = 0; handlers.clear(); joined.length = 0; left.length = 0; });

const ps = { buffers: [], active: null, project: { name: 'P' } } as never;
const agent = { add: vi.fn() } as never;

describe('Live Share push consumer', () => {
  it('joins the session room, polls on a liveshare:op for this session only, and leaves on Leave', async () => {
    render(<LibraryPane ps={ps} projectId="p1" agent={agent} selection="" onInsert={() => {}} runTarget={null} setRunTarget={() => {}} />);
    fireEvent.change(screen.getByLabelText('Session code'), { target: { value: 'abc123' } });
    fireEvent.click(screen.getByText('Join'));
    await screen.findByTestId('pf-share-code');
    await waitFor(() => expect(joined).toEqual(['code:liveshare:ABC123']));
    const push = handlers.get('liveshare:op');
    expect(push).toBeTypeOf('function');

    push!({ code: 'OTHER1', seq: 4 });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.filter((c) => c.action === 'liveshare-poll')).toHaveLength(0);

    push!({ code: 'ABC123', seq: 5 });
    await waitFor(() => expect(calls.filter((c) => c.action === 'liveshare-poll')).toHaveLength(1));

    fireEvent.click(screen.getByText('Leave'));
    await waitFor(() => expect(left).toEqual(['code:liveshare:ABC123']));
    expect(handlers.has('liveshare:op')).toBe(false);
  });
});
