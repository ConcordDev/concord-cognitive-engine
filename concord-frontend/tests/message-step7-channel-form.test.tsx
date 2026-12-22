import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
const get = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('@/components/message/SlackShell', () => ({ ChannelIcon: () => null }));
import { ChannelList } from '@/components/message/ChannelList';

describe('New channel form (step 7)', () => {
  it('creates a channel with a topic and the people you added', async () => {
    lensRun.mockImplementation(async (arg: { action: string }) => {
      if (arg.action === 'channels-list') return { data: { ok: true, result: { channels: [] } } };
      return { data: { ok: true, result: { channel: { id: 'ch1' } } } };
    });
    get.mockResolvedValue({ data: { users: [{ id: 'u-bea', username: 'bea', handle: 'bea', displayName: 'Bea Lopez' }] } });
    render(<ChannelList activeId={null} onSelect={() => {}} />);
    await waitFor(() => expect(screen.getByTitle('New channel')).toBeTruthy());
    fireEvent.click(screen.getByTitle('New channel'));
    fireEvent.change(screen.getByLabelText('Channel name'), { target: { value: 'launch' } });
    fireEvent.change(screen.getByLabelText('Channel topic'), { target: { value: 'Q1 launch' } });
    fireEvent.change(screen.getByLabelText('Recipient search'), { target: { value: 'be' } });
    fireEvent.click(await screen.findByRole('option', { name: /Bea Lopez/ }, { timeout: 2000 }));
    expect(screen.getByLabelText('People added').textContent).toContain('Bea Lopez');
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => {
      const call = lensRun.mock.calls.find((c) => c[0].action === 'channels-create');
      expect(call?.[0].input).toMatchObject({ name: 'launch', topic: 'Q1 launch', participants: ['u-bea'] });
    });
  });
});
