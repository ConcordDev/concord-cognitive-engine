import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';

const auth = vi.hoisted(() => ({ userId: 'user-a' }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: auth.userId ? { id: auth.userId } : null,
    isLoading: false, isAuthenticated: Boolean(auth.userId),
    logout: async () => {}, refresh: async () => {} }),
}));
vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';
import BotBuilder from '@/components/bot-builder/BotBuilder';
import StatusPage from '@/components/status/StatusPage';

const lensRunMock = vi.mocked(lensRun);
const noBots = { data: { ok: true, result: { ok: true, bots: [] } } };
const okBot = { data: { ok: true, result: { ok: true, bot: { id: 'b1' } } } };

beforeEach(() => {
  localStorage.clear();
  auth.userId = 'user-a';
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (domain: string) => domain === 'client_status'
    ? { data: { ok: true, result: { state: 'operational', servicesTotal: 2,
        servicesUp: 2, servicesDown: 0, servicesUnknown: 0, checkedAt: null } } }
    : okBot);
});

describe('bot builder + status', () => {
  it('secret fields are password inputs and the owner-scoped draft excludes them', () => {
    render(<BotBuilder />);
    fireEvent.click(screen.getByLabelText(/Telegram/));
    const token = screen.getByLabelText(/Telegram bot token/) as HTMLInputElement;
    expect(token.type).toBe('password');
    fireEvent.change(token, { target: { value: 'tok-secret' } });
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Shop' } });
    expect(localStorage.getItem('bot-builder-draft-v1:user-a')).not.toContain('tok-secret');
    expect(localStorage.getItem('bot-builder-draft-v1')).toBeNull();
    expect(screen.getByText(/No questions yet/)).toBeTruthy();
  });
  it('save persists botId in the owner draft; clear-secret offered for the saved bot', async () => {
    render(<BotBuilder />);
    fireEvent.click(screen.getByLabelText(/Telegram/));
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Shop' } });
    fireEvent.click(screen.getByText('Save bot'));
    expect(await screen.findByText(/Bot saved/)).toBeTruthy();
    const draft = JSON.parse(localStorage.getItem('bot-builder-draft-v1:user-a') || '{}');
    expect(draft.botId).toBe('b1');
    expect(screen.getByText('Clear stored Telegram token')).toBeTruthy();
  });
  it('another account never inherits the draft; legacy unscoped draft is discarded', () => {
    localStorage.setItem('bot-builder-draft-v1:user-a', JSON.stringify(
      { botId: 'b1', name: 'Alices Shop', telegram: true }));
    localStorage.setItem('bot-builder-draft-v1', JSON.stringify(
      { botId: 'legacy', name: 'Legacy Shop' }));
    auth.userId = 'user-b';
    render(<BotBuilder />);
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(/Clear stored/)).toBeNull();
    expect(localStorage.getItem('bot-builder-draft-v1')).toBeNull();
    // Alice's draft is untouched, just not shown to Bob.
    expect(localStorage.getItem('bot-builder-draft-v1:user-a')).toContain('Alices Shop');
  });
  it('forbidden on save clears draft, botId, and form instead of looping', async () => {
    localStorage.setItem('bot-builder-draft-v1:user-a', JSON.stringify(
      { botId: 'someone-elses', name: 'Not Mine', telegram: true }));
    lensRunMock.mockImplementation(async () =>
      ({ data: { ok: true, result: { ok: false, reason: 'forbidden' } } }));
    render(<BotBuilder />);
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('Not Mine');
    fireEvent.click(screen.getByText('Save bot'));
    expect(await screen.findByText(/different account.*draft was cleared/)).toBeTruthy();
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('');
    expect(localStorage.getItem('bot-builder-draft-v1:user-a')).toBeNull();
    expect(screen.queryByText(/Clear stored/)).toBeNull();
  });
  it('clear-secret success also clears the typed field so save cannot resurrect it', async () => {
    render(<BotBuilder />);
    fireEvent.click(screen.getByLabelText(/Telegram/));
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Shop' } });
    fireEvent.click(screen.getByText('Save bot'));
    expect(await screen.findByText(/Bot saved/)).toBeTruthy();
    const token = screen.getByLabelText(/Telegram bot token/) as HTMLInputElement;
    fireEvent.change(token, { target: { value: 'typed-new-token' } });
    fireEvent.click(screen.getByText('Clear stored Telegram token'));
    expect(await screen.findByText(/Stored Telegram token cleared/)).toBeTruthy();
    expect(token.value).toBe('');
  });
  it('switching A->B never adopts A unsaved typing into B draft', () => {
    const { rerender } = render(<BotBuilder />);
    // A types but never saves: no botId, draft only under A's key.
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Alices Shop' } });
    fireEvent.change(screen.getByLabelText('FAQ question'), { target: { value: 'Hours?' } });
    fireEvent.change(screen.getByLabelText('Test message'), { target: { value: 'when open?' } });
    auth.userId = 'user-b';
    rerender(<BotBuilder />);
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('FAQ question') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Test message') as HTMLInputElement).value).toBe('');
    expect(localStorage.getItem('bot-builder-draft-v1:user-b')).toBeNull();
    expect(localStorage.getItem('bot-builder-draft-v1:user-a')).toContain('Alices Shop');
  });
  it('anon typing before auth resolves is adopted by the first sign-in only', () => {
    auth.userId = '';
    const { rerender } = render(<BotBuilder />);
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Typed Anon' } });
    auth.userId = 'user-a';
    rerender(<BotBuilder />);
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('Typed Anon');
    expect(localStorage.getItem('bot-builder-draft-v1:user-a')).toContain('Typed Anon');
  });
  it('owner switch clears faq, preview, and test message from the prior account', async () => {
    lensRunMock.mockImplementation(async (_domain: string, action: string) =>
      action === 'preview-answer'
        ? { data: { ok: true, result: { ok: true, answer: 'Open 9-5' } } }
        : okBot);
    const { rerender } = render(<BotBuilder />);
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Shop' } });
    fireEvent.click(screen.getByText('Save bot'));
    expect(await screen.findByText(/Bot saved/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('FAQ question'), { target: { value: 'Hours?' } });
    fireEvent.change(screen.getByLabelText('FAQ answer'), { target: { value: '9-5' } });
    fireEvent.change(screen.getByLabelText('Test message'), { target: { value: 'when open?' } });
    fireEvent.click(screen.getByText('Preview'));
    expect(await screen.findByText('Open 9-5')).toBeTruthy();
    auth.userId = 'user-b';
    rerender(<BotBuilder />);
    expect((screen.getByLabelText('FAQ question') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('FAQ answer') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Test message') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('Open 9-5')).toBeNull();
    expect(screen.queryByText(/Bot saved/)).toBeNull();
  });
  it('forbidden clear also clears faq and test message', async () => {
    localStorage.setItem('bot-builder-draft-v1:user-a', JSON.stringify(
      { botId: 'someone-elses', name: 'Not Mine' }));
    lensRunMock.mockImplementation(async () =>
      ({ data: { ok: true, result: { ok: false, reason: 'forbidden' } } }));
    render(<BotBuilder />);
    fireEvent.change(screen.getByLabelText('FAQ question'), { target: { value: 'Hours?' } });
    fireEvent.change(screen.getByLabelText('Test message'), { target: { value: 'when open?' } });
    fireEvent.click(screen.getByText('Save bot'));
    expect(await screen.findByText(/different account.*draft was cleared/)).toBeTruthy();
    expect((screen.getByLabelText('FAQ question') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Test message') as HTMLInputElement).value).toBe('');
  });
  it('async save resolving after an account switch touches nothing of the new account', async () => {
    let resolveSave: (v: typeof okBot) => void = () => {};
    lensRunMock.mockImplementation((_domain: string, action: string) => action === 'save'
      ? new Promise((resolve) => { resolveSave = resolve; }) : Promise.resolve(noBots));
    const { rerender } = render(<BotBuilder />);
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Alices Shop' } });
    fireEvent.click(screen.getByText('Save bot'));
    auth.userId = 'user-b';
    rerender(<BotBuilder />);
    await act(async () => { resolveSave(okBot); });
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(/Bot saved/)).toBeNull();
    expect(screen.queryByText(/Clear stored/)).toBeNull();
    expect(localStorage.getItem('bot-builder-draft-v1:user-b') || '').not.toContain('b1');
  });
  it('async preview resolving after an account switch shows nothing', async () => {
    const { rerender } = render(<BotBuilder />);
    fireEvent.change(screen.getByLabelText(/Bot name/), { target: { value: 'Shop' } });
    fireEvent.click(screen.getByText('Save bot'));
    expect(await screen.findByText(/Bot saved/)).toBeTruthy();
    let resolvePreview: (v: unknown) => void = () => {};
    lensRunMock.mockImplementation((_domain: string, action: string) => action === 'preview-answer'
      ? new Promise((resolve) => { resolvePreview = resolve as typeof resolvePreview; }) : Promise.resolve(noBots));
    fireEvent.change(screen.getByLabelText('Test message'), { target: { value: 'when open?' } });
    fireEvent.click(screen.getByText('Preview'));
    auth.userId = 'user-b';
    rerender(<BotBuilder />);
    await act(async () => {
      resolvePreview({ data: { ok: true, result: { ok: true, answer: 'Open 9-5' } } });
    });
    expect(screen.queryByText('Open 9-5')).toBeNull();
    expect((screen.getByLabelText('Test message') as HTMLInputElement).value).toBe('');
  });
  it('lists saved bots and opens one for editing, keeping its answers', async () => {
    lensRunMock.mockImplementation(async (_domain: string, action: string) => action === 'list'
      ? { data: { ok: true, result: { ok: true, bots: [{ id: 'b7', name: 'Corner Shop', hoursText: '9-5',
          faqs: [{ question: 'Parking?', answer: 'Out back', keywords: [] }], assignees: ['Ann', 'Bo'],
          channels: { telegram: { enabled: true }, sms: { enabled: false, targetId: '' } } }] } } }
      : okBot);
    render(<BotBuilder />);
    fireEvent.click(await screen.findByRole('button', { name: /Corner Shop.*Telegram/ }));
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('Corner Shop');
    expect((screen.getByLabelText(/Assignees/) as HTMLInputElement).value).toBe('Ann, Bo');
    expect(screen.getByText('Parking?')).toBeTruthy();
    fireEvent.click(screen.getByText('Save bot'));
    expect(await screen.findByText(/Bot saved/)).toBeTruthy();
    expect(lensRunMock).toHaveBeenCalledWith('bot_builder', 'save', expect.objectContaining({ id: 'b7' }));
    fireEvent.click(screen.getByText('Start a new bot'));
    expect((screen.getByLabelText(/Bot name/) as HTMLInputElement).value).toBe('');
  });
  it('says when the list cannot be loaded, and retries', async () => {
    lensRunMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(noBots);
    render(<BotBuilder />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText(/None saved yet/)).toBeTruthy();
  });
  it('status page shows aggregate state', async () => {
    render(<StatusPage />);
    expect(await screen.findByText('All systems operational')).toBeTruthy();
    expect(screen.getByText(/2 of 2 services up/)).toBeTruthy();
  });
});
