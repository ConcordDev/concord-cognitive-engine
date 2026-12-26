/**
 * Allergies on My Health: recorded on the person's own page, "No known
 * allergies" is a choice someone makes (an empty list never reads as none),
 * and a medicine that matches a recorded allergy gets a review notice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { allergyHits } from '@/lib/health/allergy-match';

type Call = { domain: string; action: string; input: Record<string, unknown> };
const calls: Call[] = [];
let allergies: Array<{ id: string; allergen: string; reaction?: string; severity?: string }> = [];
let nkda: { at: string } | null = null;
let listFails = false;
let meds: Array<Record<string, unknown>> = [];

vi.mock('@/lib/api/client', () => {
  const run = async (domain: string, action: string, input: Record<string, unknown>) => {
    calls.push({ domain, action, input });
    if (action === 'people-list') return { data: { ok: true, result: { people: [{ id: 'p1', kind: 'dependent', displayName: 'Sam', dob: '2019-05-01' }] } } };
    if (action === 'med-list') return { data: { ok: true, result: { medications: meds } } };
    if (action === 'med-add') { meds = [...meds, { id: 'm9', name: input.name, quantity: 0, refillsRemaining: 0 }]; return { data: { ok: true, result: { medication: { id: 'm9', name: input.name } } } }; }
    if (action === 'allergies-list' && listFails) throw new Error('offline');
    if (action === 'allergies-list') return { data: { ok: true, result: { allergies, nkda } } };
    if (action === 'allergies-add') { allergies = [...allergies, { id: `a${allergies.length + 1}`, allergen: String(input.allergen), reaction: String(input.reaction || ''), severity: String(input.severity) }]; nkda = null; return { data: { ok: true, result: {} } }; }
    if (action === 'allergies-nkda-set') { nkda = { at: '2026-12-25T12:00:00Z' }; return { data: { ok: true, result: { nkda } } }; }
    if (action === 'vaccines-due') return { data: { ok: true, result: { supported: false, message: 'n/a' } } };
    return { data: { ok: true, result: {} } };
  };
  return {
    lensRun: vi.fn((a: unknown, b?: string, c?: Record<string, unknown>) =>
      typeof a === 'string' ? run(a, b as string, c || {}) : run((a as Call).domain, (a as Call).action, (a as Call).input)),
  };
});

import { MyHealth } from '@/components/healthcare/MyHealth';

describe('allergyHits', () => {
  it('flags a penicillin-family medicine against a penicillin allergy, and a direct name match', () => {
    expect(allergyHits(['Amoxicillin'], [{ allergen: 'Penicillin' }])[0].why).toMatch(/Amoxicillin is a penicillin/);
    expect(allergyHits(['Bactrim DS'], [{ allergen: 'sulfa drugs' }])).toHaveLength(1);
    expect(allergyHits(['ibuprofen 200 mg'], [{ allergen: 'Ibuprofen' }])).toHaveLength(1);
  });
  it('leaves unrelated medicines alone', () => {
    expect(allergyHits(['Lisinopril', 'Metformin'], [{ allergen: 'Penicillin' }, { allergen: 'peanuts' }])).toEqual([]);
    expect(allergyHits(['Amoxicillin'], [])).toEqual([]);
  });
});

describe('My Health — allergies', () => {
  beforeEach(() => { calls.length = 0; allergies = []; nkda = null; meds = []; listFails = false; });

  it('says allergies are not recorded yet, and No known allergies is an explicit choice', async () => {
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByText(/Allergies not recorded yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'No known allergies' }));
    expect(await screen.findByText(/No known allergies, recorded 2026-12-25/)).toBeTruthy();
    expect(calls.some((c) => c.action === 'allergies-nkda-set' && c.input.patientId === 'p1')).toBe(true);
  });

  it('records a penicillin allergy, then adding amoxicillin shows a review notice', async () => {
    render(<MyHealth onOpenChart={() => {}} />);
    await screen.findByText(/Allergies not recorded yet/);
    fireEvent.change(screen.getByLabelText('Allergic to'), { target: { value: 'Penicillin' } });
    fireEvent.change(screen.getByLabelText('Reaction'), { target: { value: 'hives' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record allergy' }));
    expect(await screen.findByText(/Penicillin — hives/)).toBeTruthy();
    expect(calls.find((c) => c.action === 'allergies-add')?.input).toMatchObject({ patientId: 'p1', allergen: 'Penicillin', reaction: 'hives' });

    // Amoxicillin is now on the list; the next save reloads the page's lists.
    meds = [{ id: 'm1', name: 'Amoxicillin', quantity: 0, refillsRemaining: 0 }];
    fireEvent.change(screen.getByLabelText('Allergic to'), { target: { value: 'Peanuts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record allergy' }));
    const hit = await screen.findByTestId('mh-allergy-hit');
    expect(hit.textContent).toMatch(/Amoxicillin is a penicillin, and an allergy to Penicillin is recorded/);
  });

  it('a list that fails to load never reads as "not recorded", and says medicines were not checked', async () => {
    listFails = true;
    render(<MyHealth onOpenChart={() => {}} />);
    expect(await screen.findByText(/Allergies could not be loaded, so medicines have not been checked/)).toBeTruthy();
    expect(screen.queryByText(/Allergies not recorded yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'No known allergies' })).toBeNull();
    listFails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Allergies not recorded yet/)).toBeTruthy();
  });
});
