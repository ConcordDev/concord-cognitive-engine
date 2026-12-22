import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: Array<{ action: string }> = [];
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

vi.mock('@/components/healthcare/EpicAskBar', () => ({ EpicAskBar: () => <div>ask-bar</div> }));
vi.mock('@/components/healthcare/HealthcareDashboard', () => ({ HealthcareDashboard: ({ onJumpTo }: { onJumpTo: (n: string) => void }) => <button onClick={() => onJumpTo('patients')}>dashboard-stub</button> }));
vi.mock('@/components/healthcare/PatientsPanel', () => ({ PatientsPanel: ({ onSelect }: { onSelect: (id: string) => void }) => <button onClick={() => onSelect('pat_1')}>patients-stub</button> }));
vi.mock('@/components/healthcare/PatientChartPanel', () => ({ PatientChartPanel: ({ patientId }: { patientId: string }) => <div>chart-{patientId}</div> }));
vi.mock('@/components/healthcare/OrdersPanel', () => ({ OrdersPanel: () => <div>orders-stub</div> }));
vi.mock('@/components/healthcare/CareManagementPanel', () => ({ CareManagementPanel: () => <div>care-stub</div> }));
vi.mock('@/components/healthcare/AIScribePanel', () => ({ AIScribePanel: () => <div>scribe-stub</div> }));
vi.mock('@/components/healthcare/InboxPanel', () => ({ InboxPanel: () => <div>inbox-stub</div> }));
vi.mock('@/components/healthcare/RefillsPanel', () => ({ RefillsPanel: () => <div>refills-stub</div> }));
vi.mock('@/components/healthcare/SmartPhrasesPanel', () => ({ SmartPhrasesPanel: () => <div>phrases-stub</div> }));
vi.mock('@/components/healthcare/CodeLookup', () => ({ CodeLookup: () => <div>codes-stub</div> }));
vi.mock('@/components/healthcare/TelehealthPanel', () => ({ TelehealthPanel: () => <div>telehealth-stub</div> }));
vi.mock('@/components/healthcare/ResultsReleasePanel', () => ({ ResultsReleasePanel: () => <div>results-stub</div> }));
vi.mock('@/components/healthcare/DeviceDataPanel', () => ({ DeviceDataPanel: () => <div>devices-stub</div> }));
vi.mock('@/components/healthcare/InsurancePanel', () => ({ InsurancePanel: () => <div>insurance-stub</div> }));
vi.mock('@/components/healthcare/RecordSharingPanel', () => ({ RecordSharingPanel: () => <div>sharing-stub</div> }));
vi.mock('@/components/healthcare/CdsOrderCheckPanel', () => ({ CdsOrderCheckPanel: () => <div>cds-stub</div> }));
vi.mock('@/components/healthcare/ProtocolsPanel', () => ({ ProtocolsPanel: () => <div>protocols-stub</div> }));
vi.mock('@/components/healthcare/ClinicDay', () => ({ ClinicDay: () => <div>schedule-stub</div> }));
vi.mock('@/components/healthcare/ClinicalArtifactsPanel', () => ({ ClinicalArtifactsPanel: () => <div>artifacts-stub</div> }));
vi.mock('@/components/healthcare/ImmunizationsPanel', () => ({ ImmunizationsPanel: () => <div>imm-stub</div> }));
vi.mock('@/components/healthcare/HealthcareActionPanel', () => ({ HealthcareActionPanel: () => <div>actions-stub</div> }));
vi.mock('@/components/healthcare/EncountersPanel', () => ({ EncountersPanel: () => <div>encounters-stub</div> }));
vi.mock('@/components/panel-polish', () => ({ PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { EpicSection } from '@/components/healthcare/EpicSection';

function clickNav(label: string) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
}

beforeEach(() => {
  calls.length = 0;
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: { action?: string }) => {
    calls.push({ action: spec?.action || '' });
    if (spec?.action === 'dashboard-summary') {
      return { data: { ok: true, result: { patientCount: 2, inboxUnread: 1, pendingRefills: 3, unsignedNotes: 4 } } };
    }
    if (spec?.action === 'patients-detail') {
      return { data: { ok: true, result: { patient: { id: 'pat_1', firstName: 'Ada', lastName: 'Lynn', mrn: 'MRN-1' } } } };
    }
    return { data: { ok: true, result: {} } };
  });
});

describe('clinic section', () => {
  it('asks for a patient, then opens the chart after a pick, and walks the desk tabs', async () => {
    render(<EpicSection />);
    expect(await screen.findByText('dashboard-stub')).toBeTruthy();
    clickNav('Chart');
    expect(await screen.findByText(/Pick a patient first/)).toBeTruthy();
    fireEvent.click(screen.getByText('Open Patients →'));
    fireEvent.click(await screen.findByText('patients-stub'));
    expect(await screen.findByText('chart-pat_1')).toBeTruthy();

    const tabs: Array<[string, string]> = [
      ['Orders', 'orders-stub'],
      ['Order Check', 'cds-stub'],
      ['Care', 'care-stub'],
      ['Encounters', 'encounters-stub'],
      ['Telehealth', 'telehealth-stub'],
      ['Results', 'results-stub'],
      ['Device Data', 'devices-stub'],
      ['Insurance', 'insurance-stub'],
      ['Record Share', 'sharing-stub'],
      ['Protocols', 'protocols-stub'],
      ['Schedule', 'schedule-stub'],
      ['Inbox', 'inbox-stub'],
      ['Refills', 'refills-stub'],
      ['AI Scribe', 'scribe-stub'],
      ['SmartPhrases', 'phrases-stub'],
      ['ICD-10', 'codes-stub'],
      ['Records desk', 'artifacts-stub'],
      ['Immunizations', 'imm-stub'],
      ['Lookups', 'actions-stub'],
    ];
    for (const [label, stub] of tabs) {
      clickNav(label);
      expect(await screen.findByText(stub)).toBeTruthy();
    }
    clickNav('Reports');
    expect(await screen.findByText(/Headline metrics live on the Dashboard tab/)).toBeTruthy();
    fireEvent.click(screen.getByText('Patients → Chart'));
    expect(await screen.findByText('patients-stub')).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.action === 'dashboard-summary')).toBe(true));
    expect(calls.some((c) => c.action === 'patients-detail')).toBe(true);
  });

  it('without a patient, order-entry tabs ask to pick one first', async () => {
    render(<EpicSection />);
    await screen.findByText('dashboard-stub');
    for (const label of ['Orders', 'Order Check', 'Care', 'Encounters', 'Telehealth', 'Results', 'Device Data', 'Insurance', 'Record Share']) {
      clickNav(label);
      expect(await screen.findByText(/Pick a patient first/)).toBeTruthy();
    }
  });
});
