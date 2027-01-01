import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })), apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })) } }, api: { get: vi.fn(), post: vi.fn() } }));
import * as mod from '@/components/manufacturing/ManufacturingActionPanel';

describe('Operations shop-floor bench', () => {
  it('labels its boxes in plain words, with no action ids', () => {
    const Panel = ((mod as Record<string, unknown>).ManufacturingActionPanel ?? (mod as Record<string, unknown>).default) as React.ComponentType;
    render(<Panel />);
    expect(screen.getByLabelText('Safety: hours worked and incidents')).toBeTruthy();
    expect(screen.getByLabelText('Work orders to schedule')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/scheduleOptimize|Private shift DTU|Incidents JSON/);
  });
});
