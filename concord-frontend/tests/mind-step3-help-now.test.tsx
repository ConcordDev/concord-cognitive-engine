// Mind step 3 (dossier issue 2): Get help now opens in one tap, shows the
// lines and the safety plan, and is on every current Mind screen.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string) => a === 'crisis-hotlines'
    ? { data: { result: { hotlines: { primary: { name: '988 Suicide and Crisis Lifeline', phone: '988' } } } } }
    : { data: { result: { plan: { sections: { warning: ['not sleeping'] } }, sections: [{ key: 'warning', label: 'Warning signs' }] } } }),
}));

import { GetHelpNow } from '@/components/mind/GetHelpNow';

describe('Get help now', () => {
  it('one tap opens lines and the safety plan; Escape closes it', async () => {
    render(<GetHelpNow />);
    fireEvent.click(screen.getByRole('button', { name: /get help now/i }));
    await waitFor(() => expect(screen.getByText(/Call 988/)).toBeTruthy());
    expect(screen.getByText(/not sleeping/)).toBeTruthy();
    expect(screen.getByText(/open now/i)).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('focus starts in the sheet; a tap outside closes it, a tap inside does not', async () => {
    render(<GetHelpNow />);
    fireEvent.click(screen.getByRole('button', { name: /get help now/i }));
    const sheet = screen.getByRole('dialog');
    expect(sheet).toHaveFocus();
    fireEvent.click(await screen.findByText(/not sleeping/));
    expect(screen.getByRole('dialog')).toBe(sheet);
    fireEvent.click(sheet);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('button is at least 44px tall', () => {
    render(<GetHelpNow />);
    expect(screen.getByTestId('get-help-now').className).toMatch(/min-h-\[44px\]/);
  });
  it('is mounted in Mind', () => {
    // Mind step 11 (changed on purpose): mental-health, meditation and wellness redirect to Mind.
    const mind = fs.readFileSync(path.join(__dirname, '..', 'components', 'mind', 'MindApp.tsx'), 'utf8');
    expect(mind).toContain('<GetHelpNow />');

  });
});
