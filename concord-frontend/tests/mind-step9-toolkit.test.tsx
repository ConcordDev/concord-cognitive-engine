// Mind step 9: the Toolkit has no free-text recipient, no Mint, no Publish, no
// mood-series box and no State/Year-driven public card.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })) } },
}));

import { MentalHealthActionPanel } from '@/components/mental-health/MentalHealthActionPanel';

describe('Toolkit reference panel', () => {
  it('offers lookups only: no recipient, series, mint or publish', async () => {
    const { container } = render(<MentalHealthActionPanel />);
    expect(screen.getByRole('button', { name: /Crisis lines/ })).toBeTruthy();
    const inputs = [...container.querySelectorAll('input')].map((i) => i.getAttribute('aria-label'));
    expect(inputs.sort()).toEqual(['State', 'Year']);
    expect(container.textContent).not.toMatch(/recipient|Mint|Publish|series/i);
  });
});
