/** Operations step 3 (dossier S13): a machine with no readings shows "No data yet", not 0%. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const post = vi.fn(async () => ({
  data: { ok: true, result: { source: 'entered-by-hand', notes: null, machines: [
    { id: 'SAW-1', name: 'Bandsaw', status: 'idle', availability: null, performance: null, quality: null, oee: null },
  ] } },
}));
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: unknown[]) => post(...(a as [])) } }));

import { OEEDashboard } from './OEEDashboard';

describe('OEE board with no readings', () => {
  it('says No data yet and never prints 0%', async () => {
    render(<OEEDashboard />);
    expect(await screen.findByText('Bandsaw')).toBeInTheDocument();
    expect(screen.getByText('No data yet')).toBeInTheDocument();
    expect(screen.queryByText('0%')).toBeNull();
  });
});
