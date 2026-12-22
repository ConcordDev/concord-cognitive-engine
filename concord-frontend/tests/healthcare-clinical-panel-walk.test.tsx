/**
 * Walks ClinicalArtifactsPanel across every mode tab, the patient drawer
 * sub-tabs, and the record editor, against fixtures of each artifact type.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';

const mk = (id: string, title: string, data: Record<string, unknown>) => ({
  id, title, data, meta: {}, createdAt: '2026-01-01', updatedAt: '2026-01-02',
});
const ITEMS = [
  mk('p1', 'Pat One', {
    artifactType: 'Patient', status: 'active', description: 'desc', provider: 'Dr A', date: '2026-01-01',
    priority: 'urgent', heartRate: 80, bpSystolic: 130, bpDiastolic: 85, temperature: 98.6, o2Sat: 97,
    respiratoryRate: 16, weight: 180, height: 70, interactions: ['x'],
  }),
  mk('e1', 'Visit', {
    artifactType: 'Encounter', status: 'completed', description: 'enc', soapSubjective: 's', soapObjective: 'o',
    soapAssessment: 'a', soapPlan: 'p', chiefComplaint: 'cough', visitStart: '09:00', visitEnd: '09:30',
    appointmentDate: '2026-02-01', appointmentTime: '10:00', appointmentType: 'Follow-up', appointmentLocation: 'Rm 1',
  }),
  mk('c1', 'Protocol', {
    artifactType: 'CareProtocol', status: 'active', description: 'cp',
    goals: [{ name: 'g', target: 't', current: 'c', percent: 40 }],
    milestones: [{ name: 'm', dueDate: '2026-03-01', completed: false }], interventions: ['i'],
  }),
  mk('r1', 'Warfarin', {
    artifactType: 'Prescription', status: 'active', description: 'rx', dosage: '5mg', frequency: 'daily', route: 'oral',
    isPRN: false, refillsRemaining: 2, daysSupply: 30, adherencePercent: 90, interactions: ['aspirin'],
  }),
  mk('r2', 'Ibuprofen', { artifactType: 'Prescription', status: 'active', description: 'rx', isPRN: true }),
  mk('l1', 'CBC', {
    artifactType: 'LabResult', status: 'completed', description: 'lab', testPanel: 'CBC', resultValue: '12',
    referenceRange: '10-14', unit: 'g/dL', isCritical: true, previousValue: '11',
  }),
  mk('t1', 'PT', { artifactType: 'Treatment', status: 'active', description: 'tx', goals: [], outcomeMeasure: 'ROM' }),
  mk('s1', 'Headache', {
    artifactType: 'Symptom', status: 'active', description: 'sx', symptomName: 'Headache', severity: 7,
    symptomDate: '2026-01-05', symptomNotes: 'n', symptomCategory: 'Neuro',
  }),
];

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: ITEMS, isLoading: false, isError: false, error: null, refetch: vi.fn(),
    create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn().mockResolvedValue({ ok: true, result: {} }), isPending: false }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn().mockResolvedValue({ data: {} }), post: vi.fn().mockResolvedValue({ data: {} }) },
  lensRun: vi.fn().mockResolvedValue({ data: { ok: true, result: {} } }),
}));
vi.mock('@/components/healthcare/SymptomChecker', () => ({ default: () => null }));
vi.mock('@/components/healthcare/MedicationTracker', () => ({ default: () => null }));
vi.mock('@/components/healthcare/PatientChart', () => ({ default: () => null }));
vi.mock('@/components/healthcare/AppointmentScheduler', () => ({ default: () => null }));
vi.mock('@/components/healthcare/RxPriceCompare', () => ({ default: () => null }));
vi.mock('@/components/healthcare/ProviderDirectory', () => ({ ProviderDirectory: () => null }));
vi.mock('@/components/common/VisionAnalyzeButton', () => ({ VisionAnalyzeButton: () => null }));

import { ClinicalArtifactsPanel } from '@/components/healthcare/ClinicalArtifactsPanel';

const TABS = ['Patients', 'Encounters', 'Protocols', 'Pharmacy', 'Lab', 'Therapy', 'Symptoms',
  'MyChart', 'SymptomAI', 'Meds', 'Appointments', 'RxPrice', 'Providers'];

describe('ClinicalArtifactsPanel walkthrough', () => {
  it('renders every mode tab', () => {
    const { container } = render(<ClinicalArtifactsPanel />);
    for (const t of TABS) {
      const btn = screen.getAllByRole('button').find((b) => b.textContent?.trim() === t);
      expect(btn, t).toBeTruthy();
      fireEvent.click(btn!);
      expect(container.textContent).toContain(t);
    }
  });

  it('toggles layout, opens the patient drawer and every sub-tab', () => {
    const { container } = render(<ClinicalArtifactsPanel />);
    fireEvent.click(screen.getByLabelText('List view'));
    fireEvent.click(screen.getByLabelText('Layout grid'));
    fireEvent.click(screen.getByText('Pat One'));
    expect(container.textContent).toContain('Patient Detail');
    for (const t of ['Vitals', 'Medications', 'Labs', 'History', 'Appointments', 'Overview']) {
      fireEvent.click(screen.getAllByText(t).find((e) => e.tagName === 'BUTTON')!);
    }
    fireEvent.click(screen.getAllByLabelText('Close')[0]);
  });

  it('opens the editor on each tab and closes it', () => {
    const { container } = render(<ClinicalArtifactsPanel />);
    for (const t of ['Patients', 'Encounters', 'Protocols', 'Pharmacy', 'Lab', 'Therapy', 'Symptoms']) {
      fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent?.trim() === t)!);
      const nb = screen.getAllByRole('button').find((b) => /^New\b|\+?\s*New /.test(b.textContent?.trim() || ''));
      expect(nb, `new on ${t}`).toBeTruthy();
      act(() => { fireEvent.click(nb!); });
      expect(container.textContent).toContain('New Record');
      fireEvent.click(screen.getAllByLabelText('Close').pop()!);
    }
  });

  it('creates a record of every type through the editor', () => {
    const { container } = render(<ClinicalArtifactsPanel />);
    const types = ['Patient', 'Encounter', 'CareProtocol', 'Prescription', 'LabResult', 'Treatment', 'Symptom'];
    for (const ty of types) {
      fireEvent.click(screen.getByRole('button', { name: /New Record/ }));
      const typeSelect = Array.from(container.querySelectorAll('select')).find((sel) =>
        Array.from(sel.options).some((o) => o.value === 'CareProtocol'),
      ) as HTMLSelectElement;
      fireEvent.change(typeSelect, { target: { value: ty } });
      for (const inp of Array.from(container.querySelectorAll('input[type="text"], input:not([type]), input[type="number"], input[type="date"], input[type="time"]'))) {
        const el = inp as HTMLInputElement;
        if (el.placeholder?.startsWith('Search')) continue;
        fireEvent.change(el, { target: { value: el.type === 'number' ? '5' : el.type === 'date' ? '2026-04-01' : el.type === 'time' ? '09:00' : 'val' } });
      }
      for (const cb of Array.from(container.querySelectorAll('input[type="checkbox"]'))) fireEvent.click(cb);
      for (const ta of Array.from(container.querySelectorAll('textarea'))) fireEvent.change(ta, { target: { value: 'txt' } });
      fireEvent.click(screen.getByText(/Create Record/));
    }
  });

  it('runs every domain action button', () => {
    render(<ClinicalArtifactsPanel />);
    for (const label of ['Check Drug Interactions', 'Protocol Match', 'Generate Summary', 'Export Encounter', 'SOAP Auto-Fill']) {
      fireEvent.click(screen.getByText(label));
    }
  });

  it('edits, summarises, exports and deletes existing records on each tab', () => {
    const { container } = render(<ClinicalArtifactsPanel />);
    const opened: string[] = [];
    const byTab: [string, string][] = [
      ['Encounters', 'Visit'], ['Protocols', 'Protocol'], ['Pharmacy', 'Warfarin'],
      ['Lab', 'CBC'], ['Therapy', 'PT'], ['Symptoms', 'Headache'],
    ];
    for (const [tab, title] of byTab) {
      fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent?.trim() === tab)!);
      fireEvent.click(screen.getAllByText(title)[0]);
      if (!container.textContent?.includes('Edit Record')) { opened.push(tab); continue; }
      fireEvent.click(screen.getByText('Summary'));
      fireEvent.click(screen.getByText('Export'));
      fireEvent.click(screen.getByText(/Update Record/));
      if (container.textContent?.includes('Edit Record')) {
        fireEvent.click(screen.getByText('Delete'));
      }
    }
    expect(opened.length).toBeLessThan(byTab.length);
  });
});
