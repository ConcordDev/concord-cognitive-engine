/** /client/[token]: a client reads and signs, writes, and asks for a call, and is only told what the server confirmed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useParams: () => ({ token: 'tok' }) }));
import Page from '@/app/client/[token]/page';

const paper = { id: 'p1', title: 'Service agreement', body: '# The deal\n## 1. Price\n- **Setup:** $250\n- Hosting: $20\n1. First\n2. Second\nThat is all.', fingerprint: 'ab12', status: 'waiting', signed_at: null, signer: null, role: null };
const view = (more = {}) => ({ ok: true, business: 'Maple Bakery', agreements: [paper], welcome: { title: 'Welcome', body: 'Glad you are here.' }, messages: [], calls: [], ...more });
let now: ReturnType<typeof view> | { ok: false; error: string }, said: { ok: boolean; error?: string }, status: number, sent: [string, Record<string, unknown>][];
beforeEach(() => {
  now = view(); said = { ok: true }; status = 200; sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return { ok: now.ok, status: now.ok ? 200 : 404, json: async () => now };
    const step = url.split('/').pop() as string;
    if (step !== 'opened') sent.push([step, JSON.parse(String(init.body))]);
    return { ok: said.ok, status, json: async () => said };
  }));
});
afterEach(() => vi.unstubAllGlobals());
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('a client page', () => {
  it('shows the whole agreement and signs the words on screen', async () => {
    render(<Page />);
    await screen.findByText('Next: read and sign your agreement.', { exact: false });
    for (const t of ['The deal', '1. Price', 'Setup:', 'Hosting: $20', 'First', 'Second', 'That is all.', 'Glad you are here.']) expect(screen.getByText(t)).toBeTruthy();
    expect(button('Sign agreement').disabled).toBe(true);
    type('Your full name', 'Ana Reyes'); type('Your role at the business', 'Owner'); fireEvent.click(screen.getByRole('checkbox'));
    now = view({ agreements: [{ ...paper, status: 'signed', signed_at: 1_800_000_000, signer: 'Ana Reyes', role: 'Owner' }] });
    fireEvent.click(button('Sign agreement'));
    await screen.findByText(/Signed by Ana Reyes, Owner on/);
    expect(sent).toEqual([['sign', { id: 'p1', fingerprint: 'ab12', name: 'Ana Reyes', role: 'Owner', agree: true }]]);
    expect(screen.queryByRole('button', { name: 'Sign agreement' })).toBeNull();
  });

  it('says so when the agreement was replaced, and never claims it was signed', async () => {
    render(<Page />); await screen.findByText('The deal');
    type('Your full name', 'Ana Reyes'); fireEvent.click(screen.getByRole('checkbox'));
    said = { ok: false, error: 'agreement_replaced' }; status = 409;
    fireEvent.click(button('Sign agreement'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/replaced with a newer one/); expect(screen.queryByText(/Signed by/)).toBeNull();
  });

  it('sends a message, and keeps the words when it fails', async () => {
    render(<Page />); await screen.findByText('No messages yet. Ask anything.');
    type('Your message', 'When do we start?'); said = { ok: false }; status = 429; fireEvent.click(button('Send message'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many tries/); expect((screen.getByLabelText('Your message') as HTMLTextAreaElement).value).toBe('When do we start?');
    said = { ok: true }; status = 200; now = view({ messages: [{ id: 1, sender: 'client', body: 'When do we start?', created_at: 1_800_000_000 }, { id: 2, sender: 'owner', body: 'Monday.', created_at: 1_800_000_100 }] });
    fireEvent.click(button('Send message')); await screen.findByText('Monday.'); expect(screen.getByText(/^The owner, /)).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText('Your message') as HTMLTextAreaElement).value).toBe(''));
  });

  it('asks for a call and shows when it is', async () => {
    render(<Page />); await screen.findByText('Strategy call');
    type('What do you want to work out?', 'Three shops'); type('Times that suit you, with your time zone', 'Tuesday'); type('Phone or email to reach you', '555-0100');
    now = view({ calls: [{ call_id: 'c1', topic: 'Three shops', times: 'Tuesday', status: 'set', set_for: 'Tuesday 3 PM', place: 'We call you' }, { call_id: 'c2', topic: 'Hours', times: 'Friday', status: 'asked', set_for: null, place: null }] });
    fireEvent.click(button('Ask for a call')); await screen.findByText('Tuesday 3 PM'); expect(screen.getByText('We call you')).toBeTruthy(); expect(screen.getByText(/You asked for: Friday/)).toBeTruthy();
    expect(sent[0]).toEqual(['call', { topic: 'Three shops', times: 'Tuesday', reach: '555-0100' }]);
  });

  it('a dead link and a lost connection each say what happened', async () => {
    now = { ok: false, error: 'link_not_found' }; const { unmount } = render(<Page />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/no longer works/); unmount();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); })); render(<Page />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/No connection/);
  });
});
