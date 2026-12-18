// Mind step 11: /lenses/mind with five places; the old routes redirect; the
// first screen is the check-in; every place stays mounted; no streak language
// anywhere in what Mind mounts (step 4's rule, held after the old screens left).
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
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
vi.mock('@/components/mental-health/MhCalendarPanel', () => ({ MhCalendarPanel: () => null }));
vi.mock('@/components/mental-health/MhMoodPanel', () => ({ MhMoodPanel: () => null }));
vi.mock('@/components/mental-health/MhSleepPanel', () => ({ MhSleepPanel: () => null }));
vi.mock('@/components/mental-health/MhFactorsPanel', () => ({ MhFactorsPanel: () => null }));
vi.mock('@/components/mental-health/MhRemindersPanel', () => ({ MhRemindersPanel: () => null }));
vi.mock('@/components/mental-health/MhReportPanel', () => ({ MhReportPanel: () => null }));
vi.mock('@/components/mental-health/MhSafetyPlanPanel', () => ({ MhSafetyPlanPanel: () => null }));
vi.mock('@/components/mental-health/MhCompanionPanel', () => ({ MhCompanionPanel: () => null }));
vi.mock('@/components/mental-health/CrisisPanel', () => ({ CrisisPanel: () => null }));
vi.mock('@/components/mental-health/MentalHealthActionPanel', () => ({ MentalHealthActionPanel: () => null }));
vi.mock('@/components/health/MedlinePlusPanel', () => ({ MedlinePlusPanel: () => null }));
const run = vi.fn(async () => ({ data: { ok: true, result: {} } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => (run as (...x: unknown[]) => unknown)(...a) }));

import { MindApp } from '@/components/mind/MindApp';

const root = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

describe('Mind app', () => {
  it('has five places, opens on Today, and keeps every place mounted', () => {
    const { container } = render(<MindApp />);
    const places = [...container.querySelectorAll('[data-place]')];
    expect(places.map((p) => p.getAttribute('data-place'))).toEqual(['today', 'journal', 'practise', 'patterns', 'help']);
    expect(places[0].hasAttribute('hidden')).toBe(false);
    for (const p of places.slice(1)) expect(p.hasAttribute('hidden')).toBe(true);
    expect(container.querySelector('[data-testid="journal"]')).toBeTruthy(); // mounted though hidden
    expect(container.querySelector('[data-testid="sit"]')).toBeTruthy();
  });
  it('brings older Meditation and Wellness rows into the one store on open', () => {
    render(<MindApp />);
    expect(run).toHaveBeenCalledWith('mental-health', 'mind-migrate', {});
  });
  it('mental-health and meditation redirect to /lenses/mind', () => {
    for (const l of ['mental-health', 'meditation']) {
      const s = read(`app/lenses/${l}/page.tsx`);
      expect(s).toContain("redirect('/lenses/mind')");
    }
    expect(read('app/lenses/mind/page.tsx')).toContain('<MindApp />');
  });
  it('no streak or flame language in anything Mind mounts', () => {
    const files = ['components/mind', 'components/meditation', 'components/mental-health'].flatMap((d) =>
      fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.tsx')).map((f) => `${d}/${f}`));
    for (const f of files) expect(read(f), f).not.toMatch(/streak|flame/i);
  });
});
