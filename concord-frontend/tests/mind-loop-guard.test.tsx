// Mind loop guard (found in the browser check: ~440 refetches in 9 s). Was: Mind step 11: /lenses/mind with five places; the old routes redirect; the
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/mind/CheckIn', () => ({ CheckIn: () => <div data-testid="checkin" /> }));
vi.mock('@/components/mind/JournalPanel', () => ({ JournalPanel: () => <div data-testid="journal" /> }));
vi.mock('@/components/mind/WorksheetsPanel', () => ({ WorksheetsPanel: () => <div data-testid="worksheets" /> }));
vi.mock('@/components/mind/PractisePlayer', () => ({ PractisePlayer: () => <div data-testid="sit" /> }));
vi.mock('@/components/mind/CopingPanel', () => ({ CopingPanel: () => null }));
vi.mock('@/components/mind/GetHelpNow', () => ({ GetHelpNow: () => <button>Get help now</button> }));
vi.mock('@/components/meditation/BreathingVisual', () => ({ BreathingVisual: () => null }));
vi.mock('@/components/meditation/MeditationStudio', () => ({ MeditationStudio: () => null }));
vi.mock('@/components/meditation/CoursesPanel', () => ({ CoursesPanel: () => null }));
vi.mock('@/components/meditation/SoundscapePlayer', () => ({ SoundscapePlayer: () => null }));
vi.mock('@/components/meditation/InsightsPanel', () => ({ InsightsPanel: () => null }));
vi.mock('@/components/mind/PatternsPanel', () => ({ PatternsPanel: () => null }));
vi.mock('@/components/mental-health/MhMoodPanel', () => ({ MhMoodPanel: () => null }));
vi.mock('@/components/mental-health/MhFactorsPanel', () => ({ MhFactorsPanel: () => null }));
vi.mock('@/components/mental-health/MhRemindersPanel', () => ({ MhRemindersPanel: () => null }));
vi.mock('@/components/mental-health/MhReportPanel', () => ({ MhReportPanel: () => null }));
vi.mock('@/components/mental-health/MhSafetyPlanPanel', () => ({ MhSafetyPlanPanel: () => null }));
vi.mock('@/components/mental-health/MhCompanionPanel', () => ({ MhCompanionPanel: () => null }));
vi.mock('@/components/mental-health/CrisisPanel', () => ({ CrisisPanel: () => null }));
vi.mock('@/components/mental-health/MentalHealthActionPanel', () => ({ MentalHealthActionPanel: () => null }));
vi.mock('@/components/health/MedlinePlusPanel', () => ({ MedlinePlusPanel: () => null }));
const run = vi.fn(async () => ({ data: { ok: true, result: { series: [] } } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => (run as (...x: unknown[]) => unknown)(...a) }));

import { MindApp } from '@/components/mind/MindApp';
vi.mock('recharts', () => ({ ResponsiveContainer: () => null, BarChart: () => null, Bar: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null, CartesianGrid: () => null }));

describe('Mind app does not refetch in a loop', () => {
  it('loads sleep history a handful of times, not endlessly', async () => {
    render(<MindApp />);
    await new Promise((r) => setTimeout(r, 600));
    const sleepCalls = run.mock.calls.filter((c) => (c as unknown[])[1] === 'sleep-history').length;
    const migrateCalls = run.mock.calls.filter((c) => (c as unknown[])[1] === 'mind-migrate').length;
    expect(sleepCalls).toBeLessThanOrEqual(3);
    expect(migrateCalls).toBeLessThanOrEqual(4);
    // The stand-in replies have no board, so the screen says so and stays up.
    expect(screen.getByText(/could not reach its records just now/)).toBeTruthy();
  });
});
