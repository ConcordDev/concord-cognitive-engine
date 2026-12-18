import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
import { LiveTimer } from '@/components/consulting/LiveTimer';

const running = { engagementId: 'e1', engagementName: 'Strategy', note: 'deck', startedAt: Date.now() - 6 * 3600000 };

function mount(stopImpl: (p: Record<string, unknown>) => unknown) {
  lensRun.mockImplementation((_d: string, action: string, p: Record<string, unknown>) => {
    if (action === 'timer-status') return Promise.resolve({ data: { ok: true, result: { running: true, timer: running } } });
    if (action === 'timer-stop') return Promise.resolve({ data: stopImpl(p) });
    return Promise.resolve({ data: { ok: true, result: null } });
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onLogged = vi.fn();
  render(<QueryClientProvider client={qc}><LiveTimer engagements={[{ id: 'e1', name: 'Strategy' }]} onLogged={onLogged} /></QueryClientProvider>);
  return onLogged;
}

describe('LiveTimer idle cap', () => {
  beforeEach(() => lensRun.mockReset());

  it('a long timer asks how many hours, logs only that, and shows the logged line', async () => {
    const onLogged = mount((p) => p.confirmHours == null
      ? { ok: false, error: 'timer_needs_confirm', elapsedHours: 6 }
      : { ok: true, result: { entry: { hours: p.confirmHours, note: 'deck' } } });
    fireEvent.click(await screen.findByText(/Stop & Log/));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(/Still working/);
    expect(onLogged).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Hours worked'), { target: { value: '2.5' } });
    fireEvent.click(screen.getByText('Log these hours'));
    await waitFor(() => expect(screen.getByTestId('timer-logged')).toHaveTextContent('Logged 2.5 h to Strategy — deck'));
    expect(lensRun).toHaveBeenCalledWith('consulting', 'timer-stop', { confirmHours: 2.5 });
    expect(onLogged).toHaveBeenCalledTimes(1);
  });
});
