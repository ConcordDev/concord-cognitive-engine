/**
 * FIX-mental-health-009 — Mind at 390px. The content column carries bottom
 * padding (pb-28) so the last content clears the floating button, and the
 * first thing on screen is the check-in. Rewritten for the Mind app (step 11);
 * the old page and its "Find a coping strategy" button no longer exist.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/mind/CheckIn', () => ({ CheckIn: () => <div>check-in form</div> }));
vi.mock('@/components/mind/JournalPanel', () => ({ JournalPanel: () => null }));
vi.mock('@/components/mind/WorksheetsPanel', () => ({ WorksheetsPanel: () => null }));
vi.mock('@/components/mind/PractisePlayer', () => ({ PractisePlayer: () => null }));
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
vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })) }));

import { MindApp } from '@/components/mind/MindApp';

describe('Mind at 390px', () => {
  it('pads the content column so the floating button never covers the last content', () => {
    const { container } = render(<MindApp />);
    const content = container.querySelector('[data-lens-theme="mind"]');
    expect(content).toBeTruthy();
    expect(content!.className).toContain('pb-28');
  });
  it('opens on the check-in with Get help now in the header', () => {
    render(<MindApp />);
    expect(screen.getByText('How are you right now?')).toBeTruthy();
    expect(screen.getByText('check-in form')).toBeTruthy();
    expect(screen.getByText('Get help now')).toBeTruthy();
  });
});
