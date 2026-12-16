// Pull-3 FE pins (CB-1451 REOPENED slice, B7):
//  - FIX-finance-005: SnapshotModal refuses in words — a negative field names
//    itself and an all-empty form says so, with Record disabled in both cases
//    (the pristine modal enabled Record and let the server silently clamp).
//  - FIX-fitness-005 (HR leg): HeartRateZones discloses the server's clamp —
//    age 3035 renders "zones are calculated for age 100" (the pristine panel
//    showed the clamped zones with no word).
//  - FIX-fitness-005 (distance leg): StravaActivitiesPanel refuses a negative
//    distance in words before dispatch (the pristine panel sent it and the
//    server's bare "invalid_input" code was rendered to the user).
//  - FIX-foundry-001: FoundryCanvas's 3-pane grid collapses to one column
//    under md (source pin — the canvas needs a live drag/drop rig to render;
//    the pristine source carries the fixed 16rem/1fr/18rem tracks at 390px).
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SnapshotModal } from '@/components/finance/SnapshotModal';
import { HeartRateZones } from '@/components/fitness/HeartRateZones';
import { StravaActivitiesPanel } from '@/components/fitness/StravaActivitiesPanel';

const lensRunCalls: { domain: string; action: string }[] = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => {
    const first = args[0] as { domain?: string; action?: string } | string;
    const domain = typeof first === 'string' ? first : first?.domain || '';
    const action = typeof first === 'string' ? (args[1] as string) : first?.action || '';
    lensRunCalls.push({ domain, action });
    if (domain === 'fitness' && action === 'hr-zones') {
      return Promise.resolve({ data: { ok: true, result: { zones: [] } } });
    }
    if (domain === 'fitness' && action === 'activity-list') {
      return Promise.resolve({ data: { ok: true, result: { activities: [], totalDistanceKm: 0 } } });
    }
    return Promise.resolve({ data: { ok: true, result: { ok: true } } });
  },
}));
vi.mock('@/hooks/useMacroDispatchFeedback', () => ({
  useMacroDispatchFeedback: () => ({ status: 'idle', error: null, dispatch: vi.fn(async () => ({})) }),
}));
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/viz/MapView', () => ({ MapView: () => null }));

describe('FIX-finance-005 — SnapshotModal validation', () => {
  it('refuses empty and negative input in words, with Record disabled', async () => {
    render(<SnapshotModal onClose={() => {}} onRecorded={() => {}} />);
    const record = await screen.findByRole('button', { name: /Record snapshot/ });
    expect(screen.getByText('Enter at least one value to record a snapshot.')).toBeTruthy();
    expect((record as HTMLButtonElement).disabled).toBe(true);
    const cash = document.querySelectorAll('input')[0];
    fireEvent.change(cash, { target: { value: '-5' } });
    expect(screen.getByText("Cash can't be negative.")).toBeTruthy();
    expect((record as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(cash, { target: { value: '100' } });
    expect(screen.queryByText("Cash can't be negative.")).toBeNull();
    expect(screen.queryByText('Enter at least one value to record a snapshot.')).toBeNull();
    expect((record as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('FIX-fitness-005 — HeartRateZones clamp disclosure', () => {
  it('names the age actually used when the entered age is out of range', async () => {
    render(<HeartRateZones />);
    const age = document.getElementById('fitness-age') as HTMLInputElement;
    fireEvent.change(age, { target: { value: '3035' } });
    expect(await screen.findByText(/zones are calculated for age 100/)).toBeTruthy();
    fireEvent.change(age, { target: { value: '30' } });
    expect(screen.queryByText(/zones are calculated for age/)).toBeNull();
  });
});

describe('FIX-fitness-005 — activity distance validation', () => {
  it('refuses a negative distance in words and never dispatches activity-create', async () => {
    lensRunCalls.length = 0;
    render(<StravaActivitiesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Log activity/ }));
    const distance = document.getElementById('fitness-distance-km') as HTMLInputElement;
    const duration = document.getElementById('fitness-duration-min') as HTMLInputElement;
    fireEvent.change(distance, { target: { value: '-1' } });
    fireEvent.change(duration, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: /Save activity/ }));
    expect(await screen.findByText('Distance must be 0 or more.')).toBeTruthy();
    expect(lensRunCalls.some((c) => c.action === 'activity-create')).toBe(false);
  });
});

describe('FIX-foundry-001 — canvas grid collapses under md', () => {
  it('carries the responsive single-column class, not the fixed 3-track grid', () => {
    const src = readFileSync(resolve(process.cwd(), 'components/foundry/FoundryCanvas.tsx'), 'utf8');
    expect(src).toContain('grid-cols-1');
    expect(src).toContain('md:grid-cols-[16rem_1fr_18rem]');
    expect(src).not.toContain('grid flex-1 grid-cols-[16rem_1fr_18rem] overflow-hidden');
  });
});
