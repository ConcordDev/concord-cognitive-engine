import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const macro = vi.fn();
vi.mock('@/components/world/concordia-hud/panels/_macro', () => ({ macro: (...a: unknown[]) => macro(...a), readActiveWorldId: () => 'concordia-hub' }));
import { CouncilPanel } from '@/components/world/concordia-hud/panels/CouncilPanel';

const answers = (over: Record<string, unknown> = {}) => macro.mockImplementation(async (_d: string, name: string) => ({
  open_sessions: { ok: true, sessions: [] },
  list: { ok: true, kingdoms: [{ id: 'mine', name: 'My own', founded: true }, { id: 'north', name: 'Northmarch' }] },
  submit_petition: { ok: true, sessionId: 'cs_1', waiting: true },
  list_petitions: { ok: true, petitions: [{ id: 'p1', topic: 'Mend the bridge', resolution: null }] },
  ...over,
})[name]);

const file = async () => {
  render(<CouncilPanel />);
  const box = await screen.findByLabelText('Petition topic');
  fireEvent.change(box, { target: { value: 'Mend the bridge' } });
  fireEvent.click(screen.getByRole('button', { name: 'File' }));
};

describe('CouncilPanel', () => {
  beforeEach(() => macro.mockReset());

  it('files a petition with a realm when no council is sitting', async () => {
    answers();
    await file();
    expect(await screen.findByText(/council of Northmarch will open a session/)).toBeTruthy();
    expect(macro).toHaveBeenCalledWith('realm_council', 'submit_petition', { realmId: 'north', topic: 'Mend the bridge' });
    expect(await screen.findByText('Mend the bridge')).toBeTruthy();
    expect(screen.queryByText('My own')).toBeNull();
  });

  it('says so when a petition is refused, and keeps what was typed', async () => {
    answers({ submit_petition: { ok: false, reason: 'no_user' } });
    await file();
    expect(await screen.findByText('Sign in to file a petition.')).toBeTruthy();
    expect((screen.getByLabelText('Petition topic') as HTMLInputElement).value).toBe('Mend the bridge');
  });
});
