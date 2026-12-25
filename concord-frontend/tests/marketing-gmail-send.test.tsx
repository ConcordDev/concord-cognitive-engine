import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));
import { MarketingGmailSendPanel } from '@/components/marketing/MarketingGmailSendPanel';

/** Real email leaves from this panel, so it may only say "sent" when the server does. */
let answers: Record<string, unknown>;
const ok = (result: unknown) => ({ ok: true, result }), no = (error: string) => ({ ok: false, error });
const calls = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action);
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
const open = async () => { render(<MarketingGmailSendPanel campaignId="c1" campaignName="Spring open day" />); await waitFor(() => expect(calls('profile')).toHaveLength(1)); };
const send = () => fireEvent.click(screen.getByTestId('gmail-send-btn'));

beforeEach(() => {
  answers = { 'campaign-gmail-send-history': ok({ sends: [] }), profile: ok({ profile: { emailAddress: 'ana@example.com' } }) };
  lensRun.mockReset().mockImplementation(async (_d: string, action: string) => { const a = answers[action]; if (a instanceof Error) throw a; return { data: a }; });
});
afterEach(cleanup);

describe('sending a campaign from Gmail', () => {
  it('names the account and sends nothing without a recipient and a message', async () => {
    await open(); expect(await screen.findByText('ana@example.com')).toBeTruthy(); expect(screen.getByText(/^No sends yet/)).toBeTruthy();
    send(); expect(screen.getByTestId('gmail-send-error').textContent).toBe('Add at least one recipient.');
    type('gmail-send-recipients', 'a@x.com'); send(); expect(screen.getByTestId('gmail-send-error').textContent).toBe('Write the email body before sending.');
    expect(calls('campaign-send-gmail')).toHaveLength(0);
  });
  it('shows who it reached, who it did not and why, and what the cap left out', async () => {
    await open(); const many = Array.from({ length: 21 }, (_, i) => `p${i}@x.com`); type('gmail-send-recipients', many.join('\n')); expect(screen.getByText(/only the first 20 will be sent/)).toBeTruthy(); type('gmail-send-body', ' Come along ');
    answers['campaign-send-gmail'] = ok({ id: 's1', at: '2026-12-25T10:00:00Z', requested: 21, attempted: 2, sent: 1, failed: 1, capped: true, cap: 20, note: 'Delivery only.', results: [{ to: 'p0@x.com', status: 'sent' }, { to: 'p1@x.com', status: 'failed', reason: 'invalid_address' }] });
    answers['campaign-gmail-send-history'] = ok({ sends: [{ id: 's1', at: '2026-12-25T10:00:00Z', sent: 1, failed: 1, requested: 21, attempted: 2 }] });
    send(); const said = await screen.findByTestId('gmail-send-result');
    expect(said.textContent).toMatch(/1 sent · 1 failed of 2 attempted \(capped at 20 of 21 requested\)/); expect(said.textContent).toContain('(invalid_address)');
    expect(calls('campaign-send-gmail')[0][2]).toEqual({ campaignId: 'c1', recipients: many, subject: 'Spring open day', body: 'Come along' });
    await waitFor(() => expect(screen.getByTestId('gmail-send-history').textContent).toMatch(/1 sent, 1 failed/));
  });
  it('asks to connect instead of claiming a send, and says when that cannot start', async () => {
    answers.profile = no('gmail_not_connected'); answers.connect = ok({}); await open(); fireEvent.click(await screen.findByTestId('gmail-send-connect-btn')); await waitFor(() => expect(calls('connect')[0][2]).toEqual({ redirect: '/' }));
    type('gmail-send-recipients', 'a@x.com'); type('gmail-send-body', 'Hi'); answers['campaign-send-gmail'] = no('no_token'); send();
    await waitFor(() => expect(calls('campaign-send-gmail')).toHaveLength(1)); expect(await screen.findByTestId('gmail-send-not-connected')).toBeTruthy(); expect(screen.queryByTestId('gmail-send-result')).toBeNull();
  });
  it('reports a refusal or a lost connection, never a success', async () => {
    await open(); type('gmail-send-recipients', 'a@x.com'); type('gmail-send-body', 'Hi'); answers['campaign-send-gmail'] = no('rate_limited'); send(); await waitFor(() => expect(screen.getByTestId('gmail-send-error').textContent).toBe('rate_limited'));
    answers['campaign-send-gmail'] = new Error('offline'); send(); await waitFor(() => expect(screen.getByTestId('gmail-send-error').textContent).toBe('network_error')); expect(screen.queryByTestId('gmail-send-result')).toBeNull();
  });
});
