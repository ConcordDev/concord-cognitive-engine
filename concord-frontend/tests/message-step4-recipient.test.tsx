import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { useState } from 'react';

const get = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a) } }));
import { RecipientSearchInput } from '@/components/message/RecipientSearchInput';

function Harness() {
  const [v, setV] = useState('');
  return <><RecipientSearchInput value={v} onChange={setV} /><output data-testid="val">{v}</output></>;
}

describe('Recipient search (step 4)', () => {
  it('shows avatar-less initial, name and @handle; picking makes a name chip, not an id', async () => {
    get.mockResolvedValue({ data: { users: [{ id: 'uuid-1', username: 'dana_k', handle: 'dana_k', displayName: 'Dana Kim', avatarUrl: null }] } });
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Recipient search'), { target: { value: 'da' } });
    const opt = await screen.findByRole('option', { name: /Dana Kim/ }, { timeout: 2000 });
    expect(opt.textContent).toContain('@dana_k');
    expect(opt.textContent).not.toContain('uuid-1');
    fireEvent.click(opt);
    const chip = screen.getByTestId('recipient-chip');
    expect(chip.textContent).toContain('Dana Kim');
    expect(chip.textContent).not.toContain('uuid-1');
    expect(screen.getByTestId('val').textContent).toBe('uuid-1');
    fireEvent.click(screen.getByLabelText('Remove Dana Kim'));
    expect(screen.getByTestId('val').textContent).toBe('');
  });
  it('a new query never shows the old rows while it loads', async () => {
    get.mockResolvedValueOnce({ data: { users: [{ id: 'a', username: 'dana', displayName: 'Dana' }] } });
    render(<Harness />);
    const input = screen.getByLabelText('Recipient search');
    fireEvent.change(input, { target: { value: 'da' } });
    await screen.findByRole('option', { name: /Dana/ }, { timeout: 2000 });
    get.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.change(input, { target: { value: 'dan' } });
    expect(screen.queryByRole('option')).toBeNull();
    await waitFor(() => expect(screen.getByText('Searching…')).toBeTruthy(), { timeout: 2000 });
  });
});
