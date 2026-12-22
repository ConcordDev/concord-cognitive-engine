import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));
vi.mock('@/components/healthcare/HealthcareKeepMenu', () => ({ HealthcareKeepMenu: () => null }));

import { PatientChartPanel } from '@/components/healthcare/PatientChartPanel';

const PATIENT = {
  id: 'pat_1', mrn: 'MRN-1001', firstName: 'Ada', lastName: 'Lynn', dob: '1990-01-01', sex: 'F',
  phone: '555-0100', email: 'ada@example.com', insurancePlan: 'Plan A', insuranceMemberId: 'M1',
  address: '1 Main', emergencyContact: '', preferredPharmacy: '',
};

const CHART = {
  patient: PATIENT,
  problems: [{ id: 'pb1', name: 'Hypertension', icd10: 'I10', status: 'active', onsetDate: '2020-01-01', resolvedDate: null }],
  allergies: [{ id: 'al1', allergen: 'Penicillin', kind: 'drug', severity: 'severe', reaction: 'Hives' }],
  nkda: null,
  vitals: [{ id: 'v1', recordedAt: '2026-12-18T10:00:00Z', systolic: 120, diastolic: 80, heartRate: 72, tempF: 98.6, spo2: 98, weightLb: 140, heightIn: 65, bmi: 23.3, flags: [] }],
  labs: [{ id: 'lb1', test: 'glucose', value: 400, unit: 'mg/dL', refLow: 70, refHigh: 140, flag: 'critical_high', collectedAt: '2026-12-18T10:00:00Z' }],
  immunizations: [{ id: 'im1', vaccine: 'Tdap', manufacturer: 'Sanofi', lotNumber: 'L1', administeredAt: '2020-01-01' }],
  encounters: [{ id: 'e1', number: 'E-1', encounterType: 'office_visit', encounteredAt: '2026-12-18T10:00:00Z', chiefComplaint: 'Cough', status: 'open', signedAt: null }],
  photoNotes: [],
};

function actionOf(a: unknown, b?: unknown): string {
  if (typeof a === 'string') return String(b || '');
  return ((a || {}) as { action?: string }).action || '';
}

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (a: unknown, b?: unknown) => {
    const action = actionOf(a, b);
    if (action === 'patients-detail') return { data: { ok: true, result: CHART } };
    if (action === 'labs-known-tests') return { data: { ok: true, result: { tests: [{ test: 'glucose', unit: 'mg/dL', low: 70, high: 140 }] } } };
    if (action === 'icd10-search') return { data: { ok: true, result: { matches: [{ code: 'I10', description: 'Hypertension' }] } } };
    if (action === 'med-list') return { data: { ok: true, result: { medications: [] } } };
    if (action === 'refill-list') return { data: { ok: true, result: { refills: [] } } };
    return { data: { ok: true, result: {} } };
  });
});

describe('PatientChartPanel remaining tabs', () => {
  it('walks problems, allergies, meds, labs, immunizations and encounters', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<PatientChartPanel patientId="pat_1" />);
    expect(await screen.findByText('Lynn, Ada')).toBeTruthy();
    expect(screen.getByText(/SEVERE · Penicillin/)).toBeTruthy();
    expect(screen.getByText(/critical high · glucose/)).toBeTruthy();

    fireEvent.click(screen.getByText('Resolve'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'problems-update')).toBe(true));

    fireEvent.click(screen.getByText('Add problem'));
    fireEvent.change(screen.getByPlaceholderText('Problem (e.g. Hypertension) *'), { target: { value: 'Asthma' } });
    fireEvent.change(screen.getByPlaceholderText('Search ICD-10 (live NLM lookup)'), { target: { value: 'hy' } });
    fireEvent.click(await screen.findByText('Hypertension'));
    fireEvent.change(screen.getByPlaceholderText('Notes'), { target: { value: 'childhood' } });
    fireEvent.click(screen.getByText('Save problem'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'problems-add')).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /Allergies/i }));
    fireEvent.click(screen.getByText('remove'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'allergies-delete')).toBe(true));
    fireEvent.click(screen.getByText('Add allergy'));
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Allergen *'), { target: { value: 'Latex' } });
    fireEvent.change(screen.getByLabelText('Allergy type'), { target: { value: 'environmental' } });
    fireEvent.change(screen.getByPlaceholderText('Reaction (e.g. hives, anaphylaxis)'), { target: { value: 'Rash' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'allergies-add')).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /Medications/i }));
    expect(await screen.findByText(/No medicines on this person's list yet/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Labs/i }));
    expect(screen.getByText('400 mg/dL')).toBeTruthy();
    fireEvent.click(screen.getByText('Record lab'));
    expect(screen.getByText(/Reference range: 70–140/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Value *'), { target: { value: '110' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'labs-record')).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /Immunizations/i }));
    expect(screen.getByText('Tdap')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Encounters/i }));
    expect(screen.getByText(/office visit: Cough/)).toBeTruthy();
  });

  it('edits demographics and records vitals', async () => {
    render(<PatientChartPanel patientId="pat_1" />);
    await screen.findByText('Lynn, Ada');
    fireEvent.click(screen.getByLabelText('Edit patient'));
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '555-0199' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '2 Main' } });
    fireEvent.change(screen.getByLabelText('Insurance plan'), { target: { value: 'Plan B' } });
    fireEvent.change(screen.getByLabelText('Member ID'), { target: { value: 'M2' } });
    fireEvent.change(screen.getByLabelText('Emergency contact'), { target: { value: 'Bea' } });
    fireEvent.change(screen.getByLabelText('Preferred pharmacy'), { target: { value: 'Corner Rx' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'patients-update')).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /Vitals/i }));
    fireEvent.click(screen.getByText('Record vitals'));
    const numbers = screen.getAllByRole('spinbutton');
    fireEvent.change(numbers[0], { target: { value: '118' } });
    fireEvent.click(screen.getByText('Record'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'vitals-record')).toBe(true));
  });

  it('marks and undoes no-known-allergies on an empty list, and says when the chart is missing', async () => {
    lensRun.mockImplementation(async (a: unknown, b?: unknown) => {
      const action = actionOf(a, b);
      if (action === 'patients-detail') return { data: { ok: true, result: { ...CHART, allergies: [], nkda: null, problems: [], labs: [], immunizations: [], encounters: [], vitals: [] } } };
      if (action === 'labs-known-tests') return { data: { ok: true, result: { tests: [] } } };
      return { data: { ok: true, result: {} } };
    });
    const { unmount } = render(<PatientChartPanel patientId="pat_1" />);
    await screen.findByText('Lynn, Ada');
    fireEvent.click(screen.getByRole('button', { name: /Allergies/i }));
    fireEvent.click(screen.getByText('Mark no known allergies'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'allergies-nkda-set')).toBe(true));
    unmount();

    lensRun.mockImplementation(async (a: unknown, b?: unknown) => {
      const action = actionOf(a, b);
      if (action === 'patients-detail') return { data: { ok: true, result: { ...CHART, allergies: [], nkda: { at: '2026-12-01T00:00:00Z', by: 'clinician' } } } };
      if (action === 'labs-known-tests') return { data: { ok: true, result: { tests: [] } } };
      return { data: { ok: true, result: {} } };
    });
    const second = render(<PatientChartPanel patientId="pat_1" />);
    await screen.findByText('Lynn, Ada');
    fireEvent.click(screen.getByRole('button', { name: /Allergies/i }));
    expect(await screen.findByText(/No known allergies/)).toBeTruthy();
    fireEvent.click(screen.getByText('Undo'));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => actionOf(c[0], c[1]) === 'allergies-nkda-clear')).toBe(true));
    second.unmount();

    lensRun.mockImplementation(async () => ({ data: { ok: true, result: null } }));
    render(<PatientChartPanel patientId="missing" />);
    expect(await screen.findByText('Patient not found.')).toBeTruthy();
  });
});
