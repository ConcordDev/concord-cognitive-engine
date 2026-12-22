// Mind step 12: body measurements live in Fitness, not Mind. Mood and sleep
// stay in Mind. Wellness redirects to Mind.
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const calls: Array<[string, Record<string, unknown>]> = [];
vi.mock('@/components/wellness/WearableImportPanel', () => ({ WearableImportPanel: () => <div>wearable import</div> }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string, p: Record<string, unknown>) => {
    calls.push([a, p]);
    if (a === 'metrics-list') return { data: { ok: true, result: { metrics: [{ id: 'm1', type: 'weight_kg', value: 80, date: '2026-12-01' }] } } };
    return { data: { ok: true, result: {} } };
  }),
}));
import { BodyLog } from '@/components/fitness/BodyLog';

const root = path.resolve(__dirname, '..');
const walk = (d: string): string[] => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.tsx')).map((f) => `${d}/${f}`);
const MIND_FILES = [...walk('components/mind'), ...walk('components/meditation'), ...walk('components/mental-health')];

describe('body measurements', () => {
  it('none of Mind mounts a body measurement', () => {
    const files = MIND_FILES.filter((f) => !f.includes('/MentalHealthSection') && !f.includes('MeditationPanels'));
    for (const f of files) expect(fs.readFileSync(path.join(root, f), 'utf8'), f).not.toMatch(/weight_kg|body_fat_pct|systolic|diastolic|recovery-score|workouts-log/);
  });
  it('wellness redirects to Mind', () => {
    expect(fs.readFileSync(path.join(root, 'app/lenses/wellness/page.tsx'), 'utf8')).toContain("redirect('/lenses/mind')");
  });
  it('Fitness has a Body tab that mounts the body log', () => {
    const s = fs.readFileSync(path.join(root, 'components/fitness/FitnessApp.tsx'), 'utf8');
    expect(s).toContain("activeTab === 'Body'");
    expect(s).toContain('<BodyLog />');
  });
  it('logs a reading, lists it, and refuses a non-number', async () => {
    render(<BodyLog />);
    await screen.findByText(/80/);
    fireEvent.click(screen.getByText('Save'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Enter a number/);
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '79.5' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(calls.some(([a, p]) => a === 'metrics-log' && p.type === 'weight_kg' && p.value === 79.5)).toBe(true));
    expect(await screen.findByRole('status')).toBeTruthy();
  });
});
