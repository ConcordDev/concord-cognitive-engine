// FIX-fitness-013 — Finish + Goals & Gear form fields carry accessible names.
//
// Review 5 re-walk 2026-12-08 (dossier 8453, confirming governing SPLIT 6977),
// B8 live premise 2026-12-08 18:56–18:59 EST (Tester, desktop): the Finish
// weight and reps inputs and the Goals & Gear metric/period/kind selects
// had NO accessible name; the Finish age input's only name was the cryptic
// "age-2"; the RIR spinbutton, resting-HR and avg-HR textboxes carried only
// their values ("2" / "60" / "130") as names. A screen reader announces
// nothing — or just a number — for fields a sighted user reads from the
// column headers and labels beside them.
//
// Root causes, all in the same two files:
//  - WorkoutFinishPanel: the set weight/reps inputs have no aria-label and
//    no associated <label> (the "Weight (kg)" / "Reps" headers are plain
//    spans); the RIR / resting-HR / avg-HR inputs carry aria-label set to
//    their VALUE ("2" / "60" / "130"); the "Age (HR zones)" / "Resting HR
//    (zones)" / "Avg HR (this workout)" <label> elements have no htmlFor
//    and do not wrap their inputs, so they are not associated.
//  - StravaGoalsPanel: the metric / period / kind selects have no
//    aria-label, while their sibling inputs (Target, Name, Retire at km)
//    already carry descriptive aria-labels.
//
// Fix (follows the files' own idiom): descriptive aria-labels on the set
// inputs and the three selects; htmlFor association for the three HR
// inputs (their visible labels already say exactly the right thing),
// with the value-as-label aria-labels removed (aria-label overrides a
// <label>, so they had to go for the association to take effect).
//
// The HR zones fields (AGE / RESTING HR / METHOD) and the training-partner
// search ("Training partner") already carried proper names — they are the
// guards that the cure does not disturb them.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
const runDomainMock = vi.fn(async () => ({ data: { ok: true, result: { ok: true } } }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  api: { post: vi.fn(async () => ({ ok: true })) },
  apiHelpers: { lens: { runDomain: (...args: unknown[]) => runDomainMock(...args) } },
}));
vi.mock('@/lib/lens-state-persistence', () => ({
  useLensStatePersistence: () => ({ restore: () => ({}), persist: vi.fn() }),
}));

import { WorkoutFinishPanel } from '@/components/fitness/WorkoutFinishPanel';
import { StravaGoalsPanel } from '@/components/fitness/StravaGoalsPanel';

beforeEach(() => {
  lensRunMock.mockReset();
  runDomainMock.mockClear();
  // StravaGoalsPanel refresh: goal-list / personal-records / gear-list.
  lensRunMock.mockImplementation(() =>
    Promise.resolve({ data: { ok: true, result: { goals: [], records: [], gear: [] } } }),
  );
});

describe('FIX-fitness-013 — unlabeled Finish + Goals & Gear fields', () => {
  it('Finish set inputs carry descriptive names, not empty or value-only ones', async () => {
    render(<WorkoutFinishPanel />);
    // Default state renders one lift (Squat) with one set: reps 5, rir 2.
    expect(screen.getByRole('spinbutton', { name: 'Weight (kg)' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Reps' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'RIR' })).toBeInTheDocument();
    // The old value-only names must be gone: no spinbutton is named "2".
    expect(screen.queryByRole('spinbutton', { name: '2' })).not.toBeInTheDocument();
  });

  it('Finish HR inputs take their names from their visible labels', async () => {
    render(<WorkoutFinishPanel />);
    // Default age is "30"; the cryptic "age-2" name must be gone.
    expect(screen.getByRole('textbox', { name: 'Age (HR zones)' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'age-2' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Resting HR (zones)' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '60' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Avg HR (this workout)' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '130' })).not.toBeInTheDocument();
  });

  it('Goals & Gear selects carry descriptive names', async () => {
    render(<StravaGoalsPanel />);
    await waitFor(() => expect(screen.queryByText('Loading')).not.toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Metric' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Period' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Gear kind' })).toBeInTheDocument();
  });

  it('guards: the already-working names are unchanged', async () => {
    render(<WorkoutFinishPanel />);
    // Training-partner search keeps its placeholder-derived name.
    expect(screen.getByRole('textbox', { name: 'Training partner' })).toBeInTheDocument();
  });
});
