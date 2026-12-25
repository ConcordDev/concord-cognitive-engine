/**
 * My Meds keeps a standing warning for a known drug pair on one person's list
 * (warfarin + aspirin), read from the drugs' FDA labels. One person's medicine
 * is never paired with another person's.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

let meds: Array<Record<string, unknown>> = [];
let checkFails = false;
const checks: string[][] = [];
const lensRunMock = vi.fn(async (domain: string, action: string, input: Record<string, unknown> = {}) => {
  if (domain === 'healthcare' && action === 'people-list') {
    return { data: { ok: true, result: { people: [{ id: 'p_self', kind: 'self', displayName: 'Dizzy' }, { id: 'p_kid', kind: 'dependent', displayName: 'Sam' }] } } };
  }
  if (action === 'med-list') return { data: { ok: true, result: { medications: meds } } };
  if (action === 'today-doses') return { data: { ok: true, result: { doses: [] } } };
  if (action === 'adherence-report') return { data: { ok: true, result: { overall: null, perMed: [] } } };
  if (action === 'drugInteractionCheck') {
    const names = (input.medications as string[]).map((n) => n.toLowerCase());
    checks.push(names);
    if (checkFails) return { data: { ok: false, error: 'openfda unreachable' } };
    const both = names.includes('warfarin') && names.includes('aspirin');
    return { data: { ok: true, result: { interactions: both ? [{ drug1: 'warfarin', drug2: 'aspirin', sentence: 'Antiplatelet agents can increase the risk of bleeding.', labelName: 'Warfarin Sodium', labelDate: '2024-01-01' }] : [] } } };
  }
  return { data: { ok: true, result: {} } };
});

vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: null })) },
  lensRun: (...args: unknown[]) => lensRunMock(...(args as [string, string, Record<string, unknown>])),
  isForbidden: () => false,
}));
vi.mock('@/components/ui', () => ({ ErrorState: () => null }));

import { RxMedicationsPanel } from '../RxMedicationsPanel';

const med = (id: string, name: string, personId: string | null) => ({ id, name, strength: null, form: 'tablet', quantity: 10, refillsRemaining: 1, archived: false, personId, hasSchedule: false });

describe('My Meds — standing drug-pair warning', () => {
  beforeEach(() => { meds = []; checks.length = 0; checkFails = false; });

  it('shows the label warning for warfarin + aspirin on Sam\'s list', async () => {
    meds = [med('m1', 'warfarin', 'p_kid'), med('m2', 'aspirin', 'p_kid'), med('m3', 'lisinopril', null)];
    render(<RxMedicationsPanel onChange={() => {}} />);
    const w = await screen.findByTestId('rx-pair');
    expect(w.textContent).toMatch(/warfarin \+ aspirin \(for Sam\)\. The Warfarin Sodium label says: “Antiplatelet agents can increase the risk of bleeding\.”/);
  });

  it('does not pair one person\'s medicine with another person\'s', async () => {
    meds = [med('m1', 'warfarin', 'p_kid'), med('m2', 'aspirin', null)];
    render(<RxMedicationsPanel onChange={() => {}} />);
    await screen.findAllByTestId('rx-whose');
    await new Promise((r) => setTimeout(r, 20));
    expect(checks).toEqual([]);
    expect(screen.queryByTestId('rx-pair')).toBeNull();
  });

  it('says so when the labels could not be read, instead of implying the list is fine', async () => {
    checkFails = true;
    meds = [med('m1', 'warfarin', null), med('m2', 'aspirin', null)];
    render(<RxMedicationsPanel onChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/has not been checked for pairs/)).toBeInTheDocument());
    expect(screen.queryByTestId('rx-pair')).toBeNull();
  });
});
